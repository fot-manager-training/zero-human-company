// Loaded only in the GitHub Pages build. The server version uses the HTTP API.
(() => {
  const data = window.ZH_DEMO_DATA;
  const key = 'zh-company-browser-demo-v5';
  const copy = value => JSON.parse(JSON.stringify(value));
  const fresh = () => ({ ...copy(data.template), id: crypto.randomUUID().slice(0, 8) });
  let game;
  try { game = JSON.parse(localStorage.getItem(key)); } catch {}
  if (!game || game.scenario_version !== data.template.scenario_version) game = fresh();
  // Resume explicitly after reloading, matching the server's restart semantics.
  game.running = false;
  const currentStep = () => game.steps[game.step - 1];
  const approvalAgent = () => game.agents[game.approval_table - 1];
  const ready = id => currentStep().tables.includes(id) && !game.finished.includes(id);
  const save = () => {
    game.revision++;
    try { localStorage.setItem(key, JSON.stringify(game)); } catch {}
  };
  const event = (kind, text, table = null, result = null) => game.events.push({ id: game.events.length + 1, time: Date.now() / 1000, kind, step: game.started ? game.step : null, text, table, data: result });
  const ensure = (condition, text) => { if (!condition) throw Error(text); };
  function message(payload) {
    const id = payload.table_id, text = payload.text;
    ensure(Number.isInteger(id) && id >= 1 && id <= game.agents.length, `Выберите стол от 1 до ${game.agents.length}`);
    ensure(typeof text === 'string' && text.trim() && text.length <= 4000, 'Введите сообщение до 4000 символов');
    if (payload.request_id && game.receipts[payload.request_id]) return game.receipts[payload.request_id];
    ensure(!game.complete, 'Игра завершена. Создайте новую игру.');
    const agent = game.agents[id - 1];
    if (!game.started) {
      ensure(id === 1, 'Сначала отправьте поручение со стола 1');
      game.started = true; game.running = true;
      game.order = { brief: text.trim(), gift: 'Новогодний шар с логотипом', deadline: '10 декабря 2026', address: 'Адреса партнёров из демо-реестра' };
      event('system', 'Заказ принят. Гендиректор запускает компанию.', 1);
    } else ensure(!agent.requested && ready(id), 'Стол ожидает входящие данные или уже завершил работу');
    agent.requested = true;
    game.messages.push({ table: id, text: text.trim(), time: Date.now() / 1000, source: 'terminal' });
    event('message', text.trim(), id);
    event('ingress', 'Участник → чат GigaCoWork (эмуляция) → API → оркестратор: поручение принято.', id, {from: 0, to: id});
    const response = { accepted: true, game_id: game.id, table_id: id };
    if (payload.request_id) game.receipts[payload.request_id] = response;
    save(); return response;
  }
  function task(step, table) {
    return data.variants[String(game.config.reserve) + game.config.design][step - 1][table];
  }
  function startTask(agent, now) {
    agent.status = 'working';
    agent.due = now + data.step_seconds / game.config.speed;
    event('agent', 'В работе: ' + currentStep().title.toLowerCase(), agent.id);
    event('dialogue', task(game.step, agent.id).note, agent.id);
  }
  function finishTask(agent) {
    const {output, changes, messages} = copy(task(game.step, agent.id));
    Object.assign(game.order, changes);
    if (game.step === 3) output['Свободный лимит, ₽'] = game.config.budget;
    if (game.step === 4) output['Лимит заявки, ₽'] = game.config.budget;
    if (game.step === 11) output['Заказ'] = game.order.number = 'ZH-' + game.id.toUpperCase();
    agent.output = {...agent.output, ...output};
    agent.status = data.last_step[agent.id] === game.step ? 'done' : 'waiting';
    delete agent.due;
    game.finished.push(agent.id);
    event('result', 'Результат готов: ' + currentStep().title.toLowerCase(), agent.id, output);
    for (const transfer of messages) {
      transfer.text = transfer.text.replace('{budget}', game.config.budget).replace(/ZH-[A-Z0-9]+/g, () => game.order.number);
      event('transfer', transfer.text, agent.id, transfer);
    }
  }
  function tick() {
    if (!game.running || game.complete) return;
    const now = Date.now() / 1000;
    let changed = false;
    for (const id of currentStep().tables) {
      const agent = game.agents[id - 1];
      if (agent.status === 'working' && agent.due <= now) {
        finishTask(agent);
        changed = true;
      }
    }
    if (game.finished.length === currentStep().tables.length) {
      if (game.step === game.steps.length) {
        game.complete = true;
        game.running = false;
        event('complete', data.complete_message);
        save();
        return;
      }
      game.step++;
      game.finished = [];
    }
    for (const id of currentStep().tables) {
      const agent = game.agents[id - 1];
      if (game.finished.includes(id) || !['waiting', 'ready'].includes(agent.status)) continue;
      if (agent.status === 'waiting') {
        agent.status = 'ready';
        changed = true;
      }
      if (!game.auto && !agent.requested) continue;
      if (game.step === data.approval_step && !game.approval) {
        agent.status = 'approval';
        game.approval_due = now + 3 / game.config.speed;
        event('human', data.approval_request, id, {from: id, to: 0});
      } else {
        startTask(agent, now);
      }
      changed = true;
    }
    if (approvalAgent().status === 'approval' && game.config.auto_approve && now >= game.approval_due && game.order.total <= game.config.budget) {
      approve(true, now);
      changed = true;
    }
    if (changed) save();
  }
  function approve(synthetic = false, now = Date.now() / 1000) {
    const agent = approvalAgent();
    ensure(agent.status === 'approval', 'Согласование пока не требуется');
    ensure(game.order.total <= game.config.budget, 'Смета превышает лимит. Создайте новую игру.');
    game.approval = true;
    delete game.approval_due;
    const text = synthetic ? 'Демо-капитан подтвердил оплату и договоры.' : 'Капитан подтвердил оплату и договоры.';
    event('human', text, agent.id, {from: 0, to: agent.id, synthetic});
    startTask(agent, game.paused_at || now);
  }
  window.gameTransport = async (path, options = {}) => {
    try {
      const p = options.body ? JSON.parse(options.body) : {};
      let result;
      if (path === '/api/state') result = copy(game);
      else if (path === '/api/config') {
        ensure(!game.started || Object.keys(p).every(k => ['speed', 'auto_approve'].includes(k)), 'Параметры заказа зафиксированы. Скорость можно менять.');
        const valid = { reserve: [5, 10].includes(p.reserve), budget: Number.isInteger(p.budget) && p.budget >= 10000 && p.budget <= 1000000, design: ['A', 'B', 'C'].includes(p.design), speed: [1, 2, 4, 8, 16].includes(p.speed), auto_approve: typeof p.auto_approve === 'boolean' };
        for (const k of Object.keys(p)) ensure(valid[k], 'Некорректный параметр: ' + k);
        const anchor = game.paused_at || Date.now() / 1000;
        const ratio = game.config.speed / (p.speed || game.config.speed);
        for (const a of game.agents) if (a.due !== undefined) a.due = anchor + Math.max(0, a.due - anchor) * ratio;
        if (game.approval_due !== undefined) game.approval_due = anchor + Math.max(0, game.approval_due - anchor) * ratio;
        Object.assign(game.config, p); save();
      } else if (path === '/api/messages') result = message(p);
      else if (path === '/api/action') {
        if (p.action === 'reset') game = fresh();
        else if (p.action === 'start') {
          ensure(!game.started, 'Заказ уже запущен'); game.auto = p.auto !== false;
          result = message({ table_id: 1, text: data.brief });
        } else if (p.action === 'set-mode') {
          ensure(!game.started, 'Режим уже зафиксирован'); game.auto = p.auto !== false;
        } else if (p.action === 'pause') { if (game.running) game.paused_at = Date.now() / 1000; game.running = false; }
        else if (p.action === 'resume') {
          ensure(game.started && !game.complete, 'Нет активного заказа');
          if (game.paused_at) {
            const elapsed = Date.now() / 1000 - game.paused_at;
            for (const a of game.agents) if (a.due !== undefined) a.due += elapsed;
            if (game.approval_due !== undefined) game.approval_due += elapsed;
            delete game.paused_at;
          }
          game.running = true;
        } else if (p.action === 'approve') {
          approve(!!p.synthetic);
        } else throw Error('Неизвестное действие');
        save();
      } else throw Error('В браузерном демо этот API недоступен');
      return { ok: true, json: async () => result || { ok: true } };
    } catch (error) { return { ok: false, json: async () => ({ error: error.message }) }; }
  };
  save();
  setInterval(tick, 250);
})();
