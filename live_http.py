"""Authenticated projection UI and stateless Streamable HTTP MCP endpoint."""
import argparse
import base64
import binascii
import hmac
import json
import os
import re
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from live_game import LiveGame
from scenario import ROLES
from server import GameError, Handler, ROOT

PROTOCOLS = ('2025-11-25', '2025-06-18', '2025-03-26')
STRING = {'type': 'string'}
OBJECT = {'type': 'object'}


def tool(name, description, **properties):
    return {'name': name, 'description': description, 'inputSchema': {
        'type': 'object', 'properties': properties,
        'required': list(properties), 'additionalProperties': False,
    }}


TOOLS = [
    tool('game_register', 'Зарегистрировать готового учебного агента для своего стола и получить game_id.',
         name_on_screen=STRING),
    tool('game_next', 'Дождаться следующей задачи своего стола (до 10 секунд). После waiting снова вызовите game_next.',
         game_id=STRING),
    tool('game_submit', 'Передать результат учебной задачи и сообщения адресатам. Ключи handoffs — номера столов из destinations.',
         game_id=STRING, task_id=STRING, summary=STRING, fields=OBJECT,
         handoffs={'type': 'object', 'additionalProperties': STRING}),
    tool('game_block', 'Приостановить игру и показать ведущему, чего не хватает для выполнения текущей задачи.',
         game_id=STRING, task_id=STRING, reason=STRING),
]
TOOL_SCHEMA = {entry['name']: entry['inputSchema']['properties'] for entry in TOOLS}


def equal(left, right):
    return hmac.compare_digest(left.encode(), right.encode())


class LiveHandler(Handler):
    def empty(self, code, **headers):
        self.send_response(code)
        for key, value in headers.items():
            self.send_header(key.replace('_', '-'), value)
        self.send_header('Content-Length', '0')
        self.end_headers()

    def origin_check(self, allowed):
        origin = self.headers.get('Origin')
        if origin is not None and origin not in allowed:
            self.respond(403, {'error': 'Недопустимый Origin'})
            return False
        return True

    def player_access(self):
        auth = self.headers.get('Authorization', '')
        if auth.startswith('Basic '):
            try:
                value = base64.b64decode(auth[6:], validate=True).decode('utf-8')
            except (UnicodeError, binascii.Error):
                value = ''
            if equal(value, 'host:' + self.server.host_token):
                return 'host'
            if self.server.viewer_token and equal(value, 'viewer:' + self.server.viewer_token):
                return 'viewer'
        self.empty(401, WWW_Authenticate='Basic realm="Business game", charset="UTF-8"')
        return None

    def table_access(self, auth):
        return next((table for table, token in self.server.table_tokens.items()
                     if equal(auth, 'Bearer ' + token)), None)

    def mcp_unauthorized(self):
        self.empty(401, WWW_Authenticate='Bearer realm="Business game MCP"')

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/mcp':
            if self.origin_check(self.server.mcp_origins):
                self.empty(405, Allow='POST')
            return
        if path == '/api/health':
            return self.respond(200, {'ok': True, 'mode': 'live'})
        role = self.player_access()
        if not role:
            return
        if path == '/api/state':
            return self.respond(200, {**self.server.game.snapshot(), 'operator': role == 'host'})
        if path in ('/admin', '/admin/') and role != 'host':
            return self.respond(403, {'error': 'Пульт доступен ведущему.'})
        live_assets = {'/': ('live.html', 'text/html'), '/admin': ('live.html', 'text/html'),
                       '/admin/': ('live.html', 'text/html'), '/live.js': ('live.js', 'text/javascript'),
                       '/live.css': ('live.css', 'text/css')}
        if path in live_assets:
            asset, mime = live_assets[path]
            body = (ROOT / 'static' / asset).read_bytes()
            if path in ('/admin', '/admin/'):
                body = body.replace(b'data-screen="projection"', b'data-screen="admin"')
            self.send_response(200)
            self.send_header('Content-Type', mime + '; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def do_DELETE(self):
        if urlsplit(self.path).path != '/mcp':
            return self.respond(404, {'error': 'Не найдено'})
        if self.origin_check(self.server.mcp_origins):
            self.empty(405, Allow='POST')

    def body_json(self):
        if self.headers.get_content_type() != 'application/json':
            raise GameError('Требуется Content-Type: application/json')
        length = int(self.headers.get('Content-Length', 0))
        if not 0 < length <= 32000:
            raise GameError('Некорректный размер запроса')
        return json.loads(self.rfile.read(length))

    def do_POST(self):
        path = urlsplit(self.path).path
        if path == '/mcp':
            if not self.origin_check(self.server.mcp_origins):
                return
            auth = self.headers.get('Authorization', '')
            table = self.table_access(auth)
            if auth and table is None:
                return self.mcp_unauthorized()
            return self.mcp_request(table)
        if path not in ('/api/action', '/api/config'):
            return self.respond(404, {'error': 'Не найдено'})
        if not self.origin_check(self.server.ui_origins):
            return
        role = self.player_access()
        if not role:
            return
        if role != 'host':
            return self.respond(403, {'error': 'Действие доступно ведущему.'})
        try:
            payload = self.body_json()
            if not isinstance(payload, dict):
                raise GameError('Ожидается JSON-объект.')
            if path == '/api/action':
                self.server.game.action(payload)
            else:
                self.server.game.configure(payload)
        except (GameError, ValueError, UnicodeError) as error:
            return self.respond(400, {'error': str(error)})
        return self.respond(200, {'ok': True})

    def rpc_error(self, http_status, request_id, code, message):
        self.respond(http_status, {'jsonrpc': '2.0', 'id': request_id, 'error': {'code': code, 'message': message}})

    def mcp_request(self, table):
        version = self.headers.get('MCP-Protocol-Version', PROTOCOLS[-1])
        if version not in PROTOCOLS:
            return self.rpc_error(400, None, -32600, 'Unsupported MCP protocol version')
        try:
            request = self.body_json()
        except (GameError, ValueError, UnicodeError):
            return self.rpc_error(400, None, -32700, 'Expected one JSON-RPC message')
        if not isinstance(request, dict) or request.get('jsonrpc') != '2.0':
            return self.rpc_error(400, None, -32600, 'Invalid JSON-RPC message')
        request_id = request.get('id')
        method = request.get('method')
        if 'id' not in request and isinstance(method, str) and method.startswith('notifications/'):
            return self.empty(202)
        if type(request_id) not in (str, int) or not isinstance(method, str):
            return self.rpc_error(400, None, -32600, 'Invalid JSON-RPC request')
        params = request.get('params', {})
        if not isinstance(params, dict):
            return self.rpc_error(200, request_id, -32602, 'Invalid params')
        if method == 'initialize':
            wanted = params.get('protocolVersion')
            result = {
                'protocolVersion': wanted if wanted in PROTOCOLS else PROTOCOLS[0],
                'capabilities': {'tools': {}},
                'serverInfo': {'name': 'zero-human-company', 'version': '1.0.0'},
            }
        elif method == 'ping':
            result = {}
        elif method == 'tools/list':
            result = {'tools': TOOLS}
        elif method == 'tools/call':
            if table is None:
                return self.mcp_unauthorized()
            name = params.get('name')
            if not isinstance(name, str) or name not in TOOL_SCHEMA:
                return self.rpc_error(200, request_id, -32602, 'Unknown tool')
            arguments = params.get('arguments', {})
            schema = TOOL_SCHEMA[name]
            if (not isinstance(arguments, dict) or arguments.keys() != schema.keys()
                    or any(not isinstance(arguments[key], (str if structure['type'] == 'string' else dict))
                           for key, structure in schema.items())):
                return self.rpc_error(200, request_id, -32602, 'Arguments must match the tool schema')
            try:
                data = self.run_tool(table, name, arguments)
                result = self.tool_result(data)
            except GameError as error:
                result = self.tool_result({'error': str(error)}, is_error=True)
        else:
            return self.rpc_error(200, request_id, -32601, 'Method not found')
        self.respond(200, {'jsonrpc': '2.0', 'id': request_id, 'result': result})

    @staticmethod
    def tool_result(data, is_error=False):
        result = {'content': [{'type': 'text', 'text': json.dumps(data, ensure_ascii=False)}]}
        if is_error:
            result['isError'] = True
        return result

    def run_tool(self, table, name, arguments):
        game = self.server.game
        if name == 'game_register':
            return game.register(table, arguments['name_on_screen'])
        if name == 'game_next':
            return game.next_task(table, **arguments)
        if name == 'game_submit':
            return game.submit(table, **arguments)
        return game.block(table, **arguments)


class LiveServer(ThreadingHTTPServer):
    def __init__(self, address, game, host_token, table_tokens, viewer_token='', public_origin='', mcp_origins=()):
        super().__init__(address, LiveHandler)
        self.game = game
        self.host_token = host_token
        self.table_tokens = table_tokens
        self.viewer_token = viewer_token
        self.ui_origins = {f'http://127.0.0.1:{self.server_port}', f'http://localhost:{self.server_port}'}
        if public_origin:
            self.ui_origins.add(public_origin)
        self.mcp_origins = self.ui_origins | set(mcp_origins)

    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(20)
        return sock, address


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8000)
    parser.add_argument('--db', type=Path, default=ROOT / '.local' / 'live.sqlite3')
    args = parser.parse_args()
    table_tokens = {i: os.environ.get(f'GAME_TABLE_{i}_TOKEN', '') for i in range(1, len(ROLES) + 1)}
    host_token = os.environ.get('GAME_HOST_TOKEN', '')
    viewer_token = os.environ.get('GAME_VIEWER_TOKEN', '')
    tokens = [host_token, *table_tokens.values(), *([viewer_token] if viewer_token else [])]
    if len(set(tokens)) != len(tokens) or any(not re.fullmatch(r'[A-Za-z0-9_-]{32,}', token) for token in tokens):
        parser.error('Задайте разные токены GAME_HOST_TOKEN и GAME_TABLE_1_TOKEN … GAME_TABLE_9_TOKEN (не менее 32 символов A–Z/a–z/0–9/_/-).')
    public_origin = os.environ.get('GAME_PUBLIC_ORIGIN', '').rstrip('/')
    mcp_origins = os.environ.get('GAME_MCP_ORIGINS', '').split()
    if any(not re.fullmatch(r'https://[A-Za-z0-9.-]+(:[0-9]+)?', origin)
           for origin in [*mcp_origins, *([public_origin] if public_origin else [])]):
        parser.error('Укажите HTTPS origins без пути и завершающего слеша.')
    args.db.parent.mkdir(parents=True, exist_ok=True)
    with LiveServer(('127.0.0.1', args.port), LiveGame(args.db), host_token,
                    table_tokens, viewer_token, public_origin, mcp_origins) as server:
        print(f'Бизнес-игра · живой режим · http://127.0.0.1:{server.server_port}', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
