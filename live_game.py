"""Orchestrate the existing game scenario using results submitted by MCP agents."""
import math
import time
from functools import cached_property
from threading import Condition

from business_data import sources
from scenario import APPROVAL_REQUEST, APPROVAL_STEP, APPROVAL_TABLE, COMPLETE_MESSAGE, DEFAULT_BRIEF, LAST_STEP, ROLES, STEPS
from server import Game, GameError

PRESENCE_SECONDS = 120
POLL_SECONDS = 10

# Expected structured fields by (step, table). All tasks also return a summary.
# The shared order is updated only after the agent submits fields that pass the checks.
FIELDS = {
    (2, 2): {'base': 'Число уникальных получателей', 'reserve': 'Резерв, шт.', 'quantity': 'Тираж с резервом, шт.'},
    (3, 3): {'budget': 'Свободный лимит, ₽'},
    (6, 4): {'design': 'Идентификатор макета', 'version': 'Версия макета', 'design_cost': 'Стоимость дизайна, ₽'},
    (6, 7): {'production_cost': 'Стоимость тиража с упаковкой, ₽'},
    (6, 8): {'delivery_cost': 'Стоимость доставки, ₽'},
    (8, 5): {'approved_version': 'Утверждённая версия макета'},
    (9, 6): {'total': 'Сумма трёх КП, ₽'},
    (10, 3): {'paid': 'Сумма учебной оплаты, ₽', 'contracts': 'Число учебных договоров'},
    (11, 6): {'number': 'Номер заказа'},
    (12, 7): {'produced': 'Выпущенный тираж, шт.', 'boxes': 'Число коробок (до 20 изделий в каждой)'},
    (13, 9): {'accepted': 'Принято изделий, шт.'},
    (14, 8): {'delivered': 'Число доставленных подарков', 'remaining': 'Остаток, шт.'},
}
TEXT_FIELDS = {'design', 'version', 'approved_version', 'number'}


class LiveGame(Game):
    mode = 'live'

    def __init__(self, db_path):
        super().__init__(db_path)
        self.changed = Condition(self.lock)
        self.seen = {}

    @staticmethod
    def fresh():
        state = Game.fresh()
        state.update(mode='live', registrations={}, submissions={}, paused_reason=None)
        return state

    @cached_property
    def dataset(self):
        return sources()

    @cached_property
    def recipients(self):
        return [{'id': row['recipient_id'], 'city': row['city']} for row in self.dataset['partners'] if row['selected']]

    def online(self, table):
        return time.monotonic() - self.seen.get(table, -math.inf) < PRESENCE_SECONDS

    def snapshot(self):
        with self.lock:
            state = super().snapshot()
            del state['submissions']
            del state['receipts']
            state['presence'] = [
                {'table': i, 'name': state['registrations'].get(str(i)), 'online': self.online(i)}
                for i in range(1, len(ROLES) + 1)
            ]
            return state

    def configure(self, payload):
        if set(payload) - {'reserve', 'budget', 'design'}:
            raise GameError('В живом режиме доступны настройки бюджета, резерва и макета.')
        return super().configure(payload)

    def action(self, payload):
        with self.changed:
            s = self.state
            name = payload.get('action')
            if payload.get('game_id', s['id']) != s['id']:
                raise GameError('Текущий прогон сменился. Проверьте состояние игры.')
            if name == 'start':
                if s['started']:
                    raise GameError('Заказ уже запущен.')
                missing = [str(i) for i in range(1, len(ROLES) + 1)
                           if str(i) not in s['registrations'] or not self.online(i)]
                if missing:
                    raise GameError('Ждём подключения столов: ' + ', '.join(missing))
                brief = short_text(payload.get('brief', DEFAULT_BRIEF), 4000, 'Поручение')
                s.update(started=True, running=True, order={
                    'brief': brief, 'gift': 'Новогодний шар с логотипом',
                    'deadline': '10 декабря 2026', 'address': 'Учебный реестр партнёров',
                })
                self.event('ingress', brief, 1, {'from': 0, 'to': 1})
                self.open_step()
            elif name == 'approve':
                if not s['running'] or s['agents'][APPROVAL_TABLE - 1]['status'] != 'approval':
                    raise GameError('Согласование сейчас недоступно.')
                if s['order']['total'] > s['config']['budget']:
                    raise GameError('Смета превышает лимит. Учебная оплата заблокирована.')
                s['approval'] = True
                self.event('human', 'Ведущий согласовал учебную оплату и договоры.',
                           APPROVAL_TABLE, {'from': 0, 'to': APPROVAL_TABLE})
                self.open_step()
            elif name == 'pause' and s['running']:
                s['running'] = False
                s['paused_reason'] = 'Ведущий поставил игру на паузу.'
            elif name == 'resume' and s['started'] and not s['complete'] and not s['running']:
                s.update(running=True, paused_reason=None)
            elif name == 'reset':
                self.state = self.fresh()
                self.seen.clear()
            else:
                raise GameError('Действие недоступно в текущем состоянии игры.')
            self.save()
            self.changed.notify_all()

    def open_step(self):
        s = self.state
        step = s['step']
        for table in STEPS[step - 1][1]:
            agent = s['agents'][table - 1]
            if step == APPROVAL_STEP and not s['approval']:
                agent['status'] = 'approval'
                self.event('human', APPROVAL_REQUEST, table, {'from': table, 'to': 0})
            else:
                agent['status'] = 'ready'

    def register(self, table, name):
        name = short_text(name, 100, 'Имя агента')
        with self.changed:
            s = self.state
            roles = s['registrations']
            if roles.get(str(table)) != name:
                roles[str(table)] = name
                self.event('registration', f'Подключился агент «{name}».', table)
                self.save()
            return {'game_id': s['id'], 'table_id': table, 'role': ROLES[table - 1][0]}

    def check_run(self, table, game_id):
        if game_id != self.state['id']:
            raise GameError('ID прогона сменился. Завершите эту задачу агента.')
        if str(table) not in self.state['registrations']:
            raise GameError('Сначала вызовите game_register.')

    def task_id(self, table):
        return f"{self.state['id']}/{self.state['step']}/{table}"

    def next_task(self, table, game_id):
        deadline = time.monotonic() + POLL_SECONDS
        with self.changed:
            while True:
                self.check_run(table, game_id)
                was_online = self.online(table)
                self.seen[table] = time.monotonic()
                if not was_online:
                    self.changed.notify_all()
                s = self.state
                if s['complete']:
                    result = {'status': 'complete'}
                    if table == 1:
                        result['report'] = next(e['text'] for e in reversed(s['events'])
                                                if e['kind'] == 'transfer' and e['data']['to'] == 0)
                    return result
                agent = s['agents'][table - 1]
                if s['running'] and agent['status'] in {'ready', 'working'}:
                    if agent['status'] == 'ready':
                        agent['status'] = 'working'
                        title = STEPS[s['step'] - 1][0]
                        self.event('agent', 'Агент получил задание: ' + title, table)
                        self.save()
                    return self.task(table)
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return {'status': 'waiting', 'reason': self.wait_reason()}
                self.changed.wait(remaining)

    def wait_reason(self):
        s = self.state
        if not s['started']:
            return 'Ждём общего пуска.'
        if not s['running']:
            return s['paused_reason'] or 'Ждём возобновления ведущим.'
        if s['agents'][APPROVAL_TABLE - 1]['status'] == 'approval':
            return 'Ждём решения ведущего по учебной оплате.'
        return 'Ждём результаты других столов.'

    def task(self, table):
        s = self.state
        step = s['step']
        title, tasks = STEPS[step - 1]
        note, routes = tasks[table]
        inputs = [e['data'] for e in s['events'] if e['kind'] == 'transfer' and e['data']['to'] == table]
        data = {
            'order': {k: v for k, v in s['order'].items() if k != 'brief'},
            'budget_limit': s['config']['budget'], 'reserve_percent': s['config']['reserve'],
            'inputs': inputs,
        }
        if table == 1:
            data['brief'] = s['order']['brief']
        if (step, table) == (2, 2):
            data['recipient_rows'] = self.recipients
        if step == 6:
            if table == 4:
                data['design_option'] = next(d for d in self.dataset['designs'] if d['id'] == s['config']['design'])
                data['design_cost'] = 0
            else:
                data['price'] = self.dataset['price']
        if step == APPROVAL_STEP:
            data['host_approved'] = s['approval']
        if step == 14:
            data['recipient_rows'] = list({row['id']: row for row in self.recipients}.values())
        return {
            'status': 'task', 'task_id': self.task_id(table), 'step': step,
            'title': title, 'instruction': note, 'data': data,
            'output_fields': FIELDS.get((step, table), {}),
            'destinations': [
                {'table_id': recipient, 'label': label,
                 'role': ROLES[recipient - 1][0] if recipient else 'Итоговый отчёт ведущему и директору'}
                for recipient, (label, _) in routes.items()
            ],
        }

    def validate(self, table, fields):
        s = self.state
        step, o, c = s['step'], s['order'], s['config']
        required = FIELDS.get((step, table), {})
        if not isinstance(fields, dict) or set(fields) != set(required):
            raise GameError('Ожидаются ровно поля: ' + (', '.join(required) or 'пустой объект {}'))
        for key, value in fields.items():
            if key in TEXT_FIELDS:
                short_text(value, 80, key)
            elif type(value) is not int or not 0 <= value <= 10000000:
                raise GameError(f'{key}: ожидается неотрицательное целое число.')
        prices = self.dataset['price']
        expected = {}
        if step == 2:
            base = len({row['id'] for row in self.recipients})
            reserve = math.ceil(base * c['reserve'] / 100)
            expected = {'base': base, 'reserve': reserve, 'quantity': base + reserve}
        elif step == 3:
            expected = {'budget': c['budget']}
        elif (step, table) == (6, 4):
            expected = {'design': c['design'], 'design_cost': 0}
        elif (step, table) == (6, 7):
            expected = {'production_cost': o['quantity'] * (prices['ball'] + prices['pack'])}
        elif (step, table) == (6, 8):
            expected = {'delivery_cost': prices['delivery']}
        elif step == 8:
            expected = {'approved_version': o['version']}
        elif step == 9:
            expected = {'total': o['design_cost'] + o['production_cost'] + o['delivery_cost']}
        elif step == 10:
            expected = {'paid': o['total'], 'contracts': 3}
        elif step == 12:
            expected = {'produced': o['quantity'], 'boxes': math.ceil(o['quantity'] / 20)}
        elif step == 13:
            expected = {'accepted': o['produced']}
        elif step == 14:
            expected = {'delivered': o['base'], 'remaining': o['accepted'] - o['base']}
        inconsistent = [key for key, value in expected.items() if fields[key] != value]
        if inconsistent:
            raise GameError('Перепроверьте поля по входным данным: ' + ', '.join(inconsistent))

    def submit(self, table, game_id, task_id, summary, fields, handoffs):
        summary = short_text(summary, 1600, 'Результат')
        with self.changed:
            self.check_run(table, game_id)
            s = self.state
            previous = s['submissions'].get(task_id)
            if previous is not None and previous == table:
                return {'status': 'accepted', 'task_id': task_id, 'duplicate': True}
            agent = s['agents'][table - 1]
            if task_id != self.task_id(table) or agent['status'] != 'working':
                raise GameError('Поручение не выдано этому столу или уже устарело.')
            if not s['running']:
                raise GameError('Игра на паузе. Дождитесь возобновления и отправьте результат повторно.')
            step = s['step']
            title, tasks = STEPS[step - 1]
            routes = tasks[table][1]
            if not isinstance(handoffs, dict) or set(handoffs) != {str(i) for i in routes}:
                raise GameError('Отправьте сообщения адресатам из destinations, используя их table_id как ключи.')
            handoffs = {i: short_text(handoffs[str(i)], 1200, 'Текст передачи') for i in routes}
            self.validate(table, fields)

            s['order'].update(fields)
            labels = FIELDS.get((step, table), {})
            output = {labels[key]: value for key, value in fields.items()}
            output[f'Шаг {step} · {title}'] = summary
            agent['output'] = {**(agent['output'] or {}), **output}
            agent['status'] = 'done' if LAST_STEP[table] == step else 'waiting'
            s['finished'].append(table)
            s['submissions'][task_id] = table
            self.seen[table] = time.monotonic()
            self.event('result', summary, table, output)
            self.event('dialogue', summary, table)
            for recipient, (label, _) in routes.items():
                transfer = {'from': table, 'to': recipient, 'label': label, 'text': handoffs[recipient],
                            'step': step, 'fields': fields}
                self.event('transfer', transfer['text'], table, transfer)
            if len(s['finished']) == len(tasks):
                if step == len(STEPS):
                    s.update(complete=True, running=False)
                    self.event('complete', COMPLETE_MESSAGE)
                else:
                    s.update(step=step + 1, finished=[])
                    self.open_step()
            self.save()
            self.changed.notify_all()
            return {'status': 'accepted', 'task_id': task_id}

    def block(self, table, game_id, task_id, reason):
        reason = short_text(reason, 800, 'Причина')
        with self.changed:
            self.check_run(table, game_id)
            s = self.state
            if (not s['running'] or task_id != self.task_id(table)
                    or s['agents'][table - 1]['status'] != 'working'):
                raise GameError('У этого стола нет активной задачи для остановки.')
            s.update(running=False, paused_reason=f'Стол {table}: {reason}')
            self.event('blocked', reason, table)
            self.save()
            self.changed.notify_all()
            return {'status': 'paused'}


def short_text(value, limit, label):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise GameError(f'{label}: ожидается текст длиной от 1 до {limit} символов.')
    return value.strip()
