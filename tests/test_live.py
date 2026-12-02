import base64
import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from live_game import LiveGame
from live_http import LiveServer
from scenario import ROLES
from server import Game, GameError


class LiveGameTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = self.temp.name + '/game.sqlite3'
        self.game = LiveGame(self.path)
        self.addCleanup(self.game.db.close)
        self.tokens = {i: 'table-token-' + str(i) for i in range(1, len(ROLES) + 1)}
        self.server = LiveServer(('127.0.0.1', 0), self.game, 'lead-token', self.tokens, 'view-token')
        self.url = f'http://127.0.0.1:{self.server.server_port}'
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def request(self, path, body=None, table=None, player=None, extra=None):
        headers = {'Content-Type': 'application/json', **(extra or {})}
        if table:
            headers['Authorization'] = 'Bearer ' + self.tokens[table]
        if player:
            password = {'host': 'lead-token', 'viewer': 'view-token'}[player]
            encoded = base64.b64encode(f'{player}:{password}'.encode()).decode()
            headers['Authorization'] = 'Basic ' + encoded
        data = json.dumps(body).encode() if body is not None else None
        try:
            response = urlopen(Request(self.url + path, data=data, headers=headers), timeout=12)
        except HTTPError as error:
            response = error
        with response:
            payload = response.read()
            if response.headers.get_content_type() == 'text/html':
                return response.status, payload.decode()
            return response.status, json.loads(payload) if payload else None

    def rpc(self, table, method, params=None):
        return self.request('/mcp', {'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params or {}},
                            table=table, extra={'Accept': 'application/json, text/event-stream'})

    def call(self, table, name, **arguments):
        status, response = self.rpc(table, 'tools/call', {'name': name, 'arguments': arguments})
        self.assertEqual(status, 200)
        result = response['result']
        return json.loads(result['content'][0]['text']), result.get('isError', False)

    def test_authentication_and_transport(self):
        self.assertEqual(self.request('/api/health'), (200, {'ok': True, 'mode': 'live'}))
        self.assertEqual(self.rpc(None, 'initialize', {'protocolVersion': '2025-11-25'})[0], 200)
        self.assertEqual(self.rpc(None, 'tools/list')[0], 200)
        self.assertEqual(self.rpc(None, 'tools/call', {'name': 'game_register', 'arguments': {'name_on_screen': 'x'}})[0],
                         401)
        self.assertEqual(self.request('/mcp', {}, extra={'Authorization': 'Bearer invalid'})[0], 401)
        self.assertEqual(self.request('/mcp', {}, table=1, extra={'Origin': 'https://other.invalid'})[0], 403)
        self.assertEqual(self.request('/mcp', table=1)[0], 405)
        self.assertEqual(self.request('/api/state', table=1)[0], 401)
        self.assertEqual(self.request('/api/action', {'action': 'reset'}, player='viewer')[0], 403)
        self.assertEqual(self.request('/api/action', {'action': 'reset'}, player='host',
                                      extra={'Origin': 'https://other.invalid'})[0], 403)
        self.assertEqual(self.request('/api/config', {'auto_approve': True}, player='host')[0], 400)
        for version in ('2025-11-25', '2025-06-18', '2025-03-26'):
            self.assertEqual(self.rpc(1, 'initialize', {'protocolVersion': version})[1]['result']['protocolVersion'],
                             version)
        self.assertEqual(self.request('/mcp', {'jsonrpc': '2.0', 'method': 'notifications/initialized'},
                                      table=1), (202, None))
        _, listing = self.rpc(1, 'tools/list')
        self.assertEqual([x['name'] for x in listing['result']['tools']],
                         ['game_register', 'game_next', 'game_submit', 'game_block'])
        with self.assertRaisesRegex(GameError, 'разные базы'):
            Game(self.path)

    def test_operator_route_and_projection(self):
        self.assertEqual(self.request('/admin')[0], 401)
        self.assertEqual(self.request('/admin', player='viewer')[0], 403)
        status, page = self.request('/admin', player='host')
        self.assertEqual(status, 200)
        self.assertIn('data-screen="admin"', page)
        status, page = self.request('/', player='viewer')
        self.assertEqual(status, 200)
        self.assertIn('data-screen="projection"', page)
        self.assertNotIn('architecture-view', page)
        self.assertEqual(self.request('/architecture.svg', player='host')[0], 404)

        game_id = self.game.snapshot()['id']
        self.assertEqual(self.request('/api/action', {'action': 'reset', 'game_id': game_id}, player='host')[0], 200)
        self.assertEqual(self.request('/api/action', {'action': 'reset', 'game_id': game_id}, player='host')[0], 400)

    def test_nine_mcp_clients_run_the_14_steps(self):
        self.assertEqual(self.request('/api/action', {'action': 'start'}, player='host')[0], 400)
        with ThreadPoolExecutor(max_workers=9) as pool:
            clients = [pool.submit(self.run_table, i) for i in self.tokens]
            with self.game.changed:
                self.assertTrue(self.game.changed.wait_for(lambda: all(self.game.online(i) for i in self.tokens),
                                                           timeout=3))
            self.assertEqual(self.request('/api/action', {'action': 'start'}, player='host')[0], 200)

            with self.game.changed:
                self.assertTrue(self.game.changed.wait_for(lambda: self.game.state['step'] == 10, timeout=5))
                self.assertEqual(self.game.state['agents'][2]['status'], 'approval')
                self.assertNotIn('paid', self.game.state['order'])
            self.assertEqual(self.request('/api/action', {'action': 'approve'}, player='viewer')[0], 403)
            self.assertEqual(self.request('/api/action', {'action': 'approve'}, player='host')[0], 200)
            results = [client.result(timeout=8) for client in clients]

        snapshot = self.request('/api/state', player='viewer')[1]
        self.assertTrue(snapshot['complete'])
        self.assertFalse(snapshot['operator'])
        self.assertEqual(snapshot['step'], 14)
        self.assertEqual({key: snapshot['order'][key] for key in ('quantity', 'total', 'paid', 'delivered', 'remaining')},
                         {'quantity': 110, 'total': 60000, 'paid': 60000, 'delivered': 100, 'remaining': 10})
        self.assertEqual(sum(event['kind'] == 'result' for event in snapshot['events']), 16)
        self.assertEqual(snapshot['order']['number'], 'ПРОВЕРКА-1')
        self.assertIn('Результат 14 для 0', results[0]['report'])

        restored = LiveGame(self.path)
        self.addCleanup(restored.db.close)
        self.assertTrue(restored.snapshot()['complete'])

    def run_table(self, table):
        registration, error = self.call(table, 'game_register', name_on_screen=f'Агент {table}')
        self.assertFalse(error)
        game_id = registration['game_id']
        while True:
            task, error = self.call(table, 'game_next', game_id=game_id)
            self.assertFalse(error, task)
            if task['status'] == 'complete':
                return task
            if task['status'] == 'waiting':
                continue
            step = task['step']
            order = task['data']['order']
            fields = {
                (2, 2): lambda: {'base': len({row['id'] for row in task['data']['recipient_rows']}),
                                 'reserve': 10, 'quantity': 110},
                (3, 3): lambda: {'budget': task['data']['budget_limit']},
                (6, 4): lambda: {'design': task['data']['design_option']['id'], 'version': 'v2', 'design_cost': 0},
                (6, 7): lambda: {'production_cost': 55000},
                (6, 8): lambda: {'delivery_cost': 5000},
                (8, 5): lambda: {'approved_version': order['version']},
                (9, 6): lambda: {'total': order['production_cost'] + order['delivery_cost'] + order['design_cost']},
                (10, 3): lambda: {'paid': order['total'], 'contracts': 3},
                (11, 6): lambda: {'number': 'ПРОВЕРКА-1'},
                (12, 7): lambda: {'produced': order['quantity'], 'boxes': 6},
                (13, 9): lambda: {'accepted': order['produced']},
                (14, 8): lambda: {'delivered': order['base'], 'remaining': order['accepted'] - order['base']},
            }.get((step, table), dict)()
            handoffs = {str(route['table_id']): f"Результат {step} для {route['table_id']}"
                        for route in task['destinations']}
            arguments = {'game_id': game_id, 'task_id': task['task_id'], 'summary': f'Выполнен шаг {step}',
                         'fields': fields, 'handoffs': handoffs}
            if step == 1:
                self.assertTrue(self.call(2, 'game_submit', **arguments)[1])
            if step == 9:
                self.assertTrue(self.call(table, 'game_submit', **{**arguments, 'fields': {'total': 1}})[1])
            result, error = self.call(table, 'game_submit', **arguments)
            self.assertFalse(error, result)
            self.assertEqual(result['status'], 'accepted')
            duplicate, error = self.call(table, 'game_submit', **arguments)
            self.assertFalse(error)
            self.assertTrue(duplicate['duplicate'])
