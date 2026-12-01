"""Synthetic business game. Python 3.12+, no third-party runtime dependencies."""
import argparse
import copy
import json
import math
import os
import sqlite3
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from scenario import (
    APPROVAL_REQUEST, APPROVAL_STEP, APPROVAL_TABLE, COMPLETE_MESSAGE, DEFAULT_BRIEF,
    LAST_STEP, ROLES, STEPS, process, transfers,
)
from business_data import sources, partners

ROOT = Path(__file__).parent
SCENARIO_VERSION = 3
STEP_SECONDS = 6


class GameError(Exception):
    pass

class Game:
    mode = 'synthetic'

    def __init__(self, db_path):
        self.lock = threading.RLock()
        self.db = sqlite3.connect(db_path, check_same_thread=False)
        self.db.execute('CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
        row = self.db.execute('SELECT data FROM snapshot WHERE id=1').fetchone()
        saved = json.loads(row[0]) if row else None
        if saved and saved.get('mode', 'synthetic') != self.mode:
            self.db.close()
            raise GameError('Для живой игры и демо используйте разные базы SQLite.')
        if saved and saved.get('scenario_version') != SCENARIO_VERSION:
            # Preserve the old run under a separate ID because its completed actions
            # cannot be replayed as approvals or deliveries in the new scenario.
            self.db.execute('INSERT OR IGNORE INTO snapshot VALUES (?, ?)', (-saved.get('scenario_version', 0), row[0]))
            saved = None
        self.state = saved or self.fresh()
        # Live timers do not survive a restart. Resume explicitly from the UI.
        if self.state['running']:
            self.state['running'] = False
            self.event('system', 'Сервер перезапущен. Нажмите «Продолжить», чтобы возобновить цепочку.')
        self.save()

    @staticmethod
    def fresh():
        return {'scenario_version': SCENARIO_VERSION, 'step': 1, 'steps': process(), 'finished': [],
                'approval_table': APPROVAL_TABLE, 'id': uuid.uuid4().hex[:8], 'revision': 0, 'running': False, 'started': False,
                'complete': False, 'auto': True, 'approval': False, 'config': {'reserve': 10, 'budget': 80000, 'design': 'A', 'speed': 1, 'auto_approve': False},
                'order': {}, 'agents': [{'id': i, 'name': r[0], 'task': r[1], 'key': r[2], 'status': 'waiting', 'output': None,
                'instruction': f'Ты — агент роли «{r[0]}». {r[1]}. Используй демо-бриф и передай структурированный результат следующей роли.'}
                for i, r in enumerate(ROLES, 1)], 'events': [], 'messages': [], 'receipts': {}}

    def save(self):
        self.state['revision'] += 1
        self.db.execute('INSERT OR REPLACE INTO snapshot VALUES (1, ?)', (json.dumps(self.state, ensure_ascii=False),))
        self.db.commit()

    def event(self, kind, text, table=None, data=None):
        self.state['events'].append({'id': len(self.state['events']) + 1, 'time': time.time(), 'kind': kind, 'step': self.state['step'] if self.state['started'] else None, 'text': text, 'table': table, 'data': data})

    def snapshot(self):
        with self.lock:
            return copy.deepcopy(self.state)

    def configure(self, payload):
        with self.lock:
            if self.state['started'] and set(payload) - {'speed', 'auto_approve'}:
                raise GameError('Параметры заказа фиксируются при запуске. Скорость можно менять во время игры.')
            config = dict(self.state['config'])
            for key, value in payload.items():
                if key == 'reserve' and type(value) is int and value in (5, 10): config[key] = value
                elif key == 'budget' and type(value) is int and 10000 <= value <= 1000000: config[key] = value
                elif key == 'design' and value in ('A', 'B', 'C'): config[key] = value
                elif key == 'speed' and type(value) in (int, float) and value in (1, 2, 4, 8, 16): config[key] = value
                elif key == 'auto_approve' and type(value) is bool: config[key] = value
                else: raise GameError('Некорректный параметр: ' + key)
            anchor = self.state.get('paused_at') or time.time()
            ratio = self.state['config']['speed'] / config['speed']
            for agent in self.state['agents']:
                if agent.get('due') is not None: agent['due'] = anchor + max(0, agent['due'] - anchor) * ratio
            if self.state.get('approval_due') is not None:
                self.state['approval_due'] = anchor + max(0, self.state['approval_due'] - anchor) * ratio
            self.state['config'] = config
            self.save()

    def ready(self, i):
        return i in STEPS[self.state['step'] - 1][1] and i not in self.state['finished']

    def message(self, payload):
        with self.lock:
            table = payload.get('table_id')
            text = payload.get('text', '')
            if type(table) is not int or not 1 <= table <= len(ROLES): raise GameError(f'table_id: целое число от 1 до {len(ROLES)}')
            if not isinstance(text, str) or not text.strip() or len(text) > 4000: raise GameError('Текст: от 1 до 4000 символов')
            key = payload.get('request_id')
            if key is not None and (not isinstance(key, str) or not 1 <= len(key) <= 100): raise GameError('Некорректный request_id')
            if key and key in self.state['receipts']: return self.state['receipts'][key]
            text = text.strip()
            if not self.state['started'] and table != 1: raise GameError('Сначала запустите поручение со стола 1')
            a = self.state['agents'][table-1]
            if self.state['complete']: raise GameError('Игра завершена. Создайте новую игру.')
            if self.state['started'] and (a.get('requested') or not self.ready(table)): raise GameError('Стол ожидает входящие данные или уже завершил работу')
            if not self.state['started']:
                self.state['started'] = True
                self.state['running'] = True
                self.state['order'] = {'brief': text, 'gift': 'Новогодний шар с логотипом', 'deadline': '10 декабря 2026', 'address': 'Адреса партнёров из демо-реестра'}
                self.event('system', 'Заказ принят. Гендиректор запускает компанию.', 1)
            self.state['messages'].append({'table': table, 'text': text, 'time': time.time(), 'source': payload.get('source', 'terminal')})
            a['requested'] = True
            result = {'accepted': True, 'game_id': self.state['id'], 'table_id': table}
            if key: self.state['receipts'][key] = result
            self.event('message', text, table)
            self.event('ingress', 'Участник → чат GigaCoWork (эмуляция) → API → оркестратор: поручение принято.', table, {'from': 0, 'to': table, 'source': payload.get('source', 'terminal')})
            self.save()
            return result

    def action(self, payload):
        with self.lock:
            name = payload.get('action')
            if name == 'reset':
                self.state = self.fresh()
                self.save()
                return
            if name == 'set-mode':
                if self.state['started']: raise GameError('Режим уже зафиксирован')
                self.state['auto'] = payload.get('auto', True) is not False
                self.save()
                return
            if name == 'start':
                if self.state['started']: raise GameError('Заказ уже запущен')
                self.state['auto'] = payload.get('auto', True) is not False
                return self.message({'table_id': 1, 'text': DEFAULT_BRIEF, 'source': 'demo'})
            if name == 'pause':
                if self.state['running']: self.state['paused_at'] = time.time()
                self.state['running'] = False
            elif name == 'resume':
                if not self.state['started'] or self.state['complete']: raise GameError('Нет активного заказа')
                if self.state.get('paused_at'):
                    elapsed = time.time() - self.state.pop('paused_at')
                    for agent in self.state['agents']:
                        if agent.get('due') is not None: agent['due'] += elapsed
                    if self.state.get('approval_due') is not None: self.state['approval_due'] += elapsed
                self.state['running'] = True
            elif name == 'approve':
                self.approve(bool(payload.get('synthetic')), time.time())
            else: raise GameError('Неизвестное действие')
            self.save()

    def start_task(self, table, now):
        agent = self.state['agents'][table - 1]
        note = STEPS[self.state['step'] - 1][1][table][0]
        agent.update(status='working', due=now + STEP_SECONDS / self.state['config']['speed'])
        self.event('agent', 'В работе: ' + self.state['steps'][self.state['step'] - 1]['title'].lower(), table)
        self.event('dialogue', note, table)

    def approve(self, synthetic, now):
        if self.state['agents'][APPROVAL_TABLE - 1]['status'] != 'approval':
            raise GameError('Согласование пока не требуется')
        if self.state['order']['total'] > self.state['config']['budget']:
            raise GameError('Смета превышает лимит. Начните новую игру с достаточным бюджетом.')
        self.state['approval'] = True
        self.state.pop('approval_due', None)
        text = 'Демо-капитан подтвердил оплату и договоры.' if synthetic else 'Капитан подтвердил оплату и договоры.'
        self.event('human', text, APPROVAL_TABLE, {'from': 0, 'to': APPROVAL_TABLE, 'synthetic': synthetic})
        self.start_task(APPROVAL_TABLE, self.state.get('paused_at') or now)

    def output(self, step, table):
        o, c = self.state['order'], self.state['config']
        if step == 1:
            return {'Подарок': o['gift'], 'Получатели': 'Партнёры компании', 'Срок доставки': o['deadline']}
        if step == 2:
            records = [r['recipient_id'] for r in partners() if r['selected']]
            base = len(set(records))
            reserve = math.ceil(base * c['reserve'] / 100)
            o.update(base=base, reserve=reserve, quantity=base + reserve)
            return {'Записей': len(records), 'Исключено дублей': len(records)-base, 'Получателей': base, 'Резерв': reserve, 'Тираж': o['quantity']}
        if step == 3:
            return {'Тираж': o['quantity'], 'Свободный лимит, ₽': c['budget']}
        if step == 4:
            return {'Заявка': 'Дизайн, производство и доставка', 'Тираж': o['quantity'], 'Лимит заявки, ₽': c['budget']}
        if step == 5:
            return {'Запросов КП отправлено': 3}
        if step == 6:
            price = sources()['price']
            if table == 4:
                color = next(d['color'] for d in sources()['designs'] if d['id'] == c['design'])
                o.update(design=c['design'], version='v1.0', color=color, design_cost=0)
                return {'Макет': o['design'], 'Версия': o['version'], 'Цвет': color, 'Дизайн': 'Включён в комплект'}
            if table == 7:
                o['production_cost'] = o['quantity'] * (price['ball'] + price['pack'])
                return {'КП на производство, ₽': o['production_cost'], 'Тираж по КП': o['quantity']}
            o['delivery_cost'] = price['delivery']
            return {'КП на доставку, ₽': o['delivery_cost'], 'Компаний': o['base']}
        if step == 7:
            return {'КП собрано': 3, 'Макет на согласовании': f'{o["design"]} · {o["version"]}'}
        if step == 8:
            o['marketing_approved'] = True
            return {'Маркетинг утвердил': f'{o["design"]} · {o["version"]}'}
        if step == 9:
            o['total'] = o['design_cost'] + o['production_cost'] + o['delivery_cost']
            return {'Пакет финансов': 'Три КП и утверждённый макет', 'Полная смета, ₽': o['total']}
        if step == 10:
            o.update(paid=o['total'], contracts={'Дизайн-студия': 'Оформлен', 'Производство': 'Оформлен', 'Логистика': 'Оформлен'})
            return {'Договоров оформлено': len(o['contracts']), 'Оплачено, ₽': o['paid']}
        if step == 11:
            o['number'] = 'ZH-' + self.state['id'].upper()
            return {'Заказ': o['number'], 'Тираж заказа': o['quantity'], 'Макет для печати': o['version']}
        if step == 12:
            o['boxes'] = math.ceil(o['quantity'] / 20)
            return {'Изготовлено': o['quantity'], 'Коробок': o['boxes'], 'Партия передана': 'Клиентскому сервису'}
        if step == 13:
            o['accepted'] = o['quantity']
            return {'Принято': o['accepted'], 'Коробок': o['boxes'], 'Передано логистике': 'Партия, реестр партнёров и договор'}
        o['delivered'] = o['base']
        return {'Партнёров получили подарки': o['delivered'], 'Остаток в резерве': o['accepted'] - o['delivered'],
                'Недоставленных отправлений': 0, 'Итоговый отчёт': 'Доставка подтверждена'}

    def tick(self, now=None):
        now = time.time() if now is None else now
        with self.lock:
            s = self.state
            if not s['running'] or s['complete']:
                return
            changed = False
            step = s['step']
            title, tasks = STEPS[step - 1]
            for table in tasks:
                agent = s['agents'][table - 1]
                if agent['status'] != 'working' or agent['due'] > now:
                    continue
                result = self.output(step, table)
                agent['output'] = {**(agent['output'] or {}), **result}
                agent['status'] = 'done' if LAST_STEP[table] == step else 'waiting'
                agent.pop('due')
                s['finished'].append(table)
                self.event('result', 'Результат готов: ' + title.lower(), table, result)
                for transfer in transfers(step, table, s['order'], s['config']['budget']):
                    self.event('transfer', transfer['text'], table, transfer)
                changed = True
            if len(s['finished']) == len(tasks):
                if step == len(STEPS):
                    s.update(complete=True, running=False)
                    self.event('complete', COMPLETE_MESSAGE)
                    self.save()
                    return
                step += 1
                s.update(step=step, finished=[])
                tasks = STEPS[step - 1][1]
            for table in tasks:
                agent = s['agents'][table - 1]
                if table in s['finished'] or agent['status'] not in ('waiting', 'ready'):
                    continue
                if agent['status'] == 'waiting':
                    agent['status'] = 'ready'
                    changed = True
                if s['auto'] or agent.get('requested'):
                    if step == APPROVAL_STEP and not s['approval']:
                        agent['status'] = 'approval'
                        s['approval_due'] = now + 3 / s['config']['speed']
                        self.event('human', APPROVAL_REQUEST, table, {'from': table, 'to': 0})
                    else:
                        self.start_task(table, now)
                    changed = True
            if (s['agents'][APPROVAL_TABLE - 1]['status'] == 'approval' and s['config']['auto_approve']
                    and now >= s['approval_due'] and s['order']['total'] <= s['config']['budget']):
                self.approve(True, now)
                changed = True
            if changed:
                self.save()

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def respond(self, code, data):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code); self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store'); self.send_header('Content-Length', str(len(body)))
        self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        path = self.path.split('?')[0]
        if path == '/api/state': return self.respond(200, self.server.game.snapshot())
        if path == '/api/health': return self.respond(200, {'ok': True, 'mode': 'synthetic'})
        files = {'/': ('index.html','text/html'), '/app.js': ('app.js','text/javascript'), '/style.css': ('style.css','text/css'), '/architecture.svg': ('architecture.svg','image/svg+xml'), '/visualization.js': ('visualization.js','text/javascript'), '/cowork.js': ('cowork.js','text/javascript'), '/guide.js': ('guide.js','text/javascript'), '/process.svg': ('process.svg','image/svg+xml'), '/request.svg': ('request.svg','image/svg+xml'), '/states.svg': ('states.svg','image/svg+xml'), '/hero-team.png': ('hero-team.png','image/png'), '/business-data.js': ('business-data.js','text/javascript'), '/workbench.js': ('workbench.js','text/javascript')}
        if path not in files: return self.respond(404, {'error': 'Не найдено'})
        name, mime = files[path]; body = (ROOT/'static'/name).read_bytes()
        self.send_response(200); self.send_header('Content-Type', mime+'; charset=utf-8'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_POST(self):
        try:
            length = int(self.headers.get('Content-Length', 0))
            if not 0 < length <= 20000: return self.respond(413, {'error': 'Некорректный размер запроса'})
            if self.path == '/api/integrations/gigacowork':
                token = os.environ.get('GAME_WEBHOOK_TOKEN')
                if not token: return self.respond(503, {'error': 'Внешний адаптер не включён: задайте GAME_WEBHOOK_TOKEN'})
                import hmac
                if not hmac.compare_digest(self.headers.get('Authorization',''), 'Bearer '+token): return self.respond(401, {'error': 'Неверный токен'})
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict): raise GameError('Ожидается JSON-объект')
            if self.path in ('/api/messages', '/api/integrations/gigacowork'):
                payload['source'] = 'gigacowork' if 'integrations' in self.path else 'terminal'
                result = self.server.game.message(payload)
            elif self.path == '/api/action': result = self.server.game.action(payload)
            elif self.path == '/api/config': result = self.server.game.configure(payload)
            else: return self.respond(404, {'error': 'Не найдено'})
            self.respond(200, result or {'ok': True})
        except (GameError, ValueError, TypeError) as e: self.respond(400, {'error': str(e)})


def main():
    parser = argparse.ArgumentParser(); parser.add_argument('--port', type=int, default=8000); parser.add_argument('--host', default='127.0.0.1'); parser.add_argument('--db', default=str(ROOT/'.local/game.sqlite3')); args = parser.parse_args()
    Path(args.db).parent.mkdir(parents=True, exist_ok=True)
    game = Game(args.db)
    server = ThreadingHTTPServer((args.host, args.port), Handler); server.game = game
    def worker():
        while True:
            game.tick(); time.sleep(.25)
    threading.Thread(target=worker, daemon=True).start()
    print(f'Zero Human Company · http://{args.host}:{args.port}', flush=True)
    server.serve_forever()

if __name__ == '__main__': main()
