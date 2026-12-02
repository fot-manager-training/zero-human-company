/* Shared live projection and authenticated event controls. */
(() => {
  const agentPrompt = `Работай как агент своего стола в учебной игре. Используй интеграцию «Бизнес-игра · обмен заданиями». Если GigaCoWork добавил к именам инструментов префикс, выбирай инструмент по окончанию имени.
Вызови game_register с именем своего агента и сохрани game_id из ответа. Затем вызывай game_next с этим game_id.
Если status = waiting, снова вызови game_next и жди. Если status = task, выполни instruction по полученным учебным данным и роли. Вызови game_submit с game_id, task_id, summary, fields и handoffs. В fields верни ровно ключи из output_fields. В handoffs используй номера из destinations как строковые ключи. Для каждого адресата напиши отдельное сообщение с тем, что нужно ему для работы. Если список пуст, передай {}. После принятия результата снова вызови game_next.
Если сервер просит исправить поля, перепроверь расчёт и отправь результат для того же task_id. Если игра на паузе, дождись возобновления через game_next. Если данных не хватает для выполнения, вызови game_block с причиной и сообщи капитану. Если status = complete, покажи итог и закончи. Если сервер сообщает, что ID прогона сменился, закончи эту сессию.
Используй только игровой коннектор и учебные данные. Оплата, договоры и доставка здесь учебные.`;
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
  const amount = new Intl.NumberFormat('ru-RU', {style:'currency', currency:'RUB', maximumFractionDigits:0});
  const timestamp = new Intl.DateTimeFormat('ru-RU', {timeZone:'Europe/Moscow', timeStyle:'medium'});
  const admin = document.body.dataset.screen === 'admin';
  const roleStatuses = {waiting:'ожидает', ready:'задание готово', working:'в работе', approval:'ждёт решения', done:'готово'};
  const eventNames = {registration:'Подключение', ingress:'Поручение', agent:'Агент взял задание',
    result:'Результат', dialogue:'Ответ агента', transfer:'Передача', human:'Согласование',
    blocked:'Блокировка', complete:'Завершение', system:'Система'};
  let state;
  let polling;
  let pending = false;
  let disconnected = true;
  let toastTimer;
  let tableFilter = 'all';

  function toast(text) {
    const node = $('#toast');
    node.textContent = text;
    node.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('show'), 5000);
  }

  function setupAdmin() {
    document.title = 'Пульт ведущего · Бизнес-игра';
    $('.event-title h1').textContent = 'Пульт ведущего';
    $('#event-screen-button').replaceWith(Object.assign(document.createElement('a'), {
      href:'/', target:'_blank', rel:'noopener', className:'button ghost', textContent:'Открыть экран зала',
    }));
    $('.event-board').insertAdjacentHTML('beforebegin', `<section class="event-controls" aria-labelledby="event-run-title">
      <div>
        <h2 id="event-run-title">Управление прогоном</h2>
        <p id="event-stage">Загружаем состояние игры…</p>
        <p id="event-issue" class="event-issue" role="status" hidden></p>
      </div>
      <div class="event-control-actions">
        <button id="live-start" type="button" class="button primary-button" disabled>Запустить игру</button>
        <button id="live-pause" type="button" class="button" hidden>Пауза</button>
        <button id="live-reset" type="button" class="button ghost" hidden>Новый прогон</button>
      </div>
    </section>
    <section id="event-gate" class="event-gate" aria-labelledby="event-gate-title" hidden>
      <div><h2 id="event-gate-title">Финансы ждут согласования</h2><p id="event-gate-info"></p></div>
      <button id="live-approve" type="button" class="button primary-button" disabled>Согласовать учебную оплату</button>
    </section>`);
    $('.event-board').insertAdjacentHTML('beforeend', `<aside class="event-tables" aria-labelledby="event-tables-title">
      <div class="event-panel-heading"><h2 id="event-tables-title">Столы</h2><strong id="live-readiness">— / 9</strong></div>
      <ol id="live-roster"></ol>
    </aside>`);
    $('.event-main').insertAdjacentHTML('beforeend', `<details class="event-journal">
      <summary>Журнал событий</summary>
      <div class="event-log-tools">
        <label for="event-table-filter">Стол <select id="event-table-filter"><option value="all">Все участники</option></select></label>
        <button id="event-export" type="button" class="button ghost" disabled>Скачать JSON</button>
      </div>
      <div id="event-log"></div>
    </details>`);
    document.body.insertAdjacentHTML('beforeend', `<dialog id="live-start-dialog" aria-labelledby="live-start-title">
      <form id="live-start-form"><h2 id="live-start-title">Поручение гендиректора</h2>
        <label for="live-brief">Текст для первого стола</label>
        <textarea id="live-brief" rows="4" maxlength="4000" required>Подготовить и доставить новогодние шары с логотипом партнёрам компании к 10 декабря. Количество рассчитать по списку.</textarea>
        <div class="dialog-actions"><button type="button" class="button ghost" data-close-dialog>Отмена</button>
        <button type="submit" class="button primary-button" id="live-confirm-start">Дать общий пуск</button></div>
      </form>
    </dialog>
    <dialog id="live-reset-dialog" aria-labelledby="live-reset-title">
      <form id="live-reset-form"><h2 id="live-reset-title">Начать новый прогон?</h2>
        <p>Текущий заказ, подключения столов и журнал будут сброшены. Столы повторно отправят команды в GigaCoWork.</p>
        <div class="dialog-actions"><button type="button" class="button ghost" data-close-dialog>Отмена</button>
        <button type="submit" class="button primary-button" id="live-confirm-reset">Начать заново</button></div>
      </form>
    </dialog>
    <dialog id="live-table-dialog" aria-labelledby="live-table-title">
      <h2 id="live-table-title"></h2><p id="live-table-task"></p>
      <label for="live-prompt">Команда для чата агента</label>
      <textarea id="live-prompt" rows="8" readonly></textarea>
      <div class="dialog-actions"><button type="button" class="button ghost" data-close-dialog>Закрыть</button>
      <button type="button" class="button primary-button" id="copy-agent-prompt">Скопировать команду</button></div>
    </dialog>`);
    $('#live-start').onclick = () => $('#live-start-dialog').showModal();
    $('#live-reset').onclick = () => $('#live-reset-dialog').showModal();
    $('#live-start-form').onsubmit = event => {
      event.preventDefault();
      runAction('start', {brief:$('#live-brief').value}, $('#live-start-dialog'));
    };
    $('#live-reset-form').onsubmit = event => {
      event.preventDefault();
      runAction('reset', {}, $('#live-reset-dialog'));
    };
    $('#live-pause').onclick = () => runAction(state.running ? 'pause' : 'resume');
    $('#live-approve').onclick = () => runAction('approve');
    $('#event-table-filter').onchange = event => {
      tableFilter = event.target.value;
      renderLog();
    };
    $('#event-export').onclick = exportLog;
    $('#copy-agent-prompt').onclick = async () => {
      const field = $('#live-prompt');
      try {
        await navigator.clipboard.writeText(field.value);
        $('#copy-agent-prompt').textContent = 'Команда скопирована';
      } catch {
        field.focus();
        field.select();
        $('#copy-agent-prompt').textContent = 'Текст выделен · скопируйте';
      }
    };
  }

  function setupProjection() {
    $('#event-screen-button').hidden = !document.fullscreenEnabled;
    $('#event-screen-button').onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {
        toast('Во весь экран можно перейти через меню браузера.');
      }
    };
    document.addEventListener('fullscreenchange', () => {
      $('#event-screen-button').textContent = document.fullscreenElement ? 'Выйти из полного экрана' : 'Во весь экран';
    });
    document.body.insertAdjacentHTML('beforeend', `<dialog id="live-table-dialog" aria-labelledby="live-table-title">
      <h2 id="live-table-title"></h2><p id="live-table-task"></p>
      <div class="dialog-actions"><button type="button" class="button ghost" data-close-dialog>Закрыть</button></div>
    </dialog>`);
  }

  function openTable(id) {
    const agent = state?.agents[id - 1];
    if (!agent) return;
    $('#live-table-title').textContent = `Стол ${id} · ${agent.name}`;
    $('#live-table-task').textContent = `${agent.task} · ${roleStatuses[agent.status]}`;
    if (admin) {
      $('#live-prompt').value = `Ты — агент стола ${id} «${agent.name}». ${agentPrompt}`;
      $('#copy-agent-prompt').textContent = 'Скопировать команду';
    }
    $('#live-table-dialog').showModal();
  }

  function readyCount() {
    return state.presence.filter(table => table.online).length;
  }

  function renderAdmin() {
    const {started, running, complete, config, order, step, steps, presence, agents} = state;
    const gate = agents[state.approval_table - 1].status === 'approval';
    const current = steps[step - 1];
    const missing = presence.filter(({table,online}) =>
      current.tables.includes(table) && !online && ['ready','working'].includes(agents[table - 1].status));
    const stage = complete ? `Доставлено ${order.delivered} · резерв ${order.remaining} · итог ${amount.format(order.total)}` :
      started ? `Шаг ${step} из ${steps.length} · ${current.title}` :
      `На связи ${readyCount()} из ${agents.length} столов · лимит ${amount.format(config.budget)}`;
    $('#event-stage').textContent = stage;
    const issue = started && !running && !complete ? state.paused_reason || 'Прогон на паузе.' :
      started && !complete && missing.length ? `Нет связи со столами ${missing.map(table => table.table).join(', ')}.` : '';
    $('#event-issue').hidden = !issue;
    $('#event-issue').textContent = issue;
    $('#event-gate').hidden = !gate;
    if (gate) {
      const summary = `Смета ${amount.format(order.total)} · лимит ${amount.format(config.budget)}`;
      $('#event-gate-info').textContent = order.total > config.budget ? summary + ' · Лимит превышен' : summary;
    }
    const items = $('#live-roster');
    const roster = presence.map(({table,name,online}) => {
      const agent = agents[table - 1];
      const status = agent.status === 'done' ? roleStatuses.done :
        online ? (started ? roleStatuses[agent.status] : 'на связи') : name ? 'нет связи' : 'не подключён';
      return `<li><button type="button" data-open-table="${table}">
        <span class="event-table-number">${String(table).padStart(2,'0')}</span>
        <span><strong>${esc(agent.name)}</strong><small>${esc(name || agent.task)}</small></span>
        <span class="event-table-status" data-online="${online}">${status}</span>
      </button></li>`;
    }).join('');
    if (items.dataset.rendered !== roster) {
      const focused = document.activeElement?.dataset.openTable;
      items.innerHTML = roster;
      items.dataset.rendered = roster;
      if (focused && /^\d+$/.test(focused)) items.querySelector(`[data-open-table="${focused}"]`)?.focus({preventScroll:true});
    }
    $('#live-readiness').textContent = `${readyCount()} / ${agents.length}`;
    const filter = $('#event-table-filter');
    if (filter.options.length === 1) {
      filter.insertAdjacentHTML('beforeend', agents.map(({id,name}) => `<option value="${id}">${esc(name)}</option>`).join(''));
    }
    renderLog();
    renderControls();
  }

  function renderControls() {
    if (!admin || !state) return;
    const canAct = state.operator && !pending && !disconnected;
    const started = state.started;
    const mayStart = !started && readyCount() === state.agents.length;
    $('#live-start').hidden = started;
    $('#live-start').disabled = !canAct || !mayStart;
    $('#live-confirm-start').disabled = !canAct || !mayStart;
    $('#live-reset').hidden = !started && !state.presence.some(table => table.name);
    $('#live-reset').disabled = !canAct;
    $('#live-confirm-reset').disabled = !canAct;
    $('#live-pause').hidden = !started || state.complete;
    $('#live-pause').textContent = state.running ? 'Пауза' : 'Продолжить';
    $('#live-pause').disabled = !canAct;
    const gate = state.agents[state.approval_table - 1].status === 'approval';
    $('#live-approve').disabled = !canAct || !gate || !state.running || state.order.total > state.config.budget;
    $('#event-export').disabled = !state.events.length;
  }

  function renderLog() {
    const events = state.events.filter(event => event.kind !== 'dialogue' &&
      (tableFilter === 'all' || [event.table,event.data?.to].includes(Number(tableFilter))));
    $('#event-log').innerHTML = events.slice().reverse().map(event => `<article class="event-log-row">
      <time>${timestamp.format(event.time * 1000)} МСК</time>
      <div><strong>${event.step ? `Шаг ${event.step} · ` : ''}${event.table ? `${esc(state.agents[event.table-1].name)} · ` : ''}${esc(eventNames[event.kind] || event.kind)}</strong>
      <p>${esc(event.text)}</p></div>
    </article>`).join('') || '<p class="empty">Событий пока нет.</p>';
  }

  function exportLog() {
    const objectUrl = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], {type:'application/json'}));
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = `business-game-${state.id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  async function runAction(action, data = {}, dialog) {
    if (disconnected || pending) return;
    pending = true;
    renderControls();
    try {
      const response = await fetch('/api/action', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({action, game_id:state.id, ...data}), signal:AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        throw Error(problem.error || 'Действие не выполнено.');
      }
      if (dialog) dialog.close();
      await polling;
      await refresh();
    } catch (error) {
      toast(error.message);
    } finally {
      pending = false;
      renderControls();
    }
  }

  function refresh() {
    if (polling) return polling;
    polling = (async () => {
      try {
        const response = await fetch('/api/state', {cache:'no-store', signal:AbortSignal.timeout(6000)});
        if (!response.ok) throw Error();
        const next = await response.json();
        const changed = !state || state.id !== next.id || state.revision !== next.revision ||
          (admin && state.presence.some((entry,index) => entry.online !== next.presence[index].online));
        disconnected = false;
        $('#event-connection').textContent = '';
        if (changed) {
          state = next;
          const gate = next.agents[next.approval_table - 1].status === 'approval';
          $('#event-status').textContent = next.complete ? 'Игра завершена' : !next.started ? 'Ожидание запуска' :
            !next.running ? 'Игра на паузе' : gate ? 'Ожидание согласования' : 'Игра идёт';
          window.GameVisuals.render(next);
          if (admin) renderAdmin();
        }
      } catch {
        disconnected = true;
        $('#event-connection').textContent = 'Нет связи с сервером';
      } finally {
        polling = null;
        renderControls();
      }
    })();
    return polling;
  }

  if (admin) setupAdmin(); else setupProjection();
  document.addEventListener('click', event => {
    const table = event.target.closest('[data-open-table],[data-agent]');
    if (table) openTable(Number(table.dataset.openTable || table.dataset.agent));
    event.target.closest('[data-close-dialog]')?.closest('dialog').close();
  });
  document.addEventListener('keydown', event => {
    const agent = event.target.closest('[data-agent]');
    if (agent && ['Enter',' '].includes(event.key)) {
      event.preventDefault();
      openTable(Number(agent.dataset.agent));
    }
  });
  refresh();
  setInterval(refresh, 1000);
})();
