/* Controls and connection status for the live server projection. */
window.LiveGameUI = (() => {
  const agentPrompt = `Работай как агент своего стола в учебной игре. Используй интеграцию «Бизнес-игра · обмен заданиями». Если GigaCoWork добавил к именам инструментов префикс, выбирай инструмент по окончанию имени.
Вызови game_register с именем своего агента и сохрани game_id из ответа. Затем вызывай game_next с этим game_id.
Если status = waiting, снова вызови game_next и жди. Если status = task, выполни instruction по полученным учебным данным и роли. Вызови game_submit с game_id, task_id, summary, fields и handoffs. В fields верни ровно ключи из output_fields. В handoffs используй номера из destinations как строковые ключи. Для каждого адресата напиши отдельное сообщение с тем, что нужно ему для работы. Если список пуст, передай {}. После принятия результата снова вызови game_next.
Если сервер просит исправить поля, перепроверь расчёт и отправь результат для того же task_id. Если игра на паузе, дождись возобновления через game_next. Если данных не хватает для выполнения, вызови game_block с причиной и сообщи капитану. Если status = complete, покажи итог и закончи. Если сервер сообщает, что ID прогона сменился, закончи эту сессию.
Используй только игровой коннектор и учебные данные. Оплата, договоры и доставка здесь учебные.`;
  let selectedRole;

  function setup() {
    document.body.classList.add('live-game');
    document.querySelectorAll('[data-start-table-demo],.demo-player .speed-switch,.gc-demo-controls').forEach(el => {el.hidden = true});
    document.querySelector('button.tab[data-view="cowork"]').textContent = 'Агенты столов';
    document.querySelector('.header-cta').textContent = 'Готовность столов ↗';
    document.querySelector('.human-start').textContent = 'Проверить готовность столов →';
    $('#present-mode').insertAdjacentHTML('beforebegin', '<button id="live-reset" class="button ghost" hidden>Новый прогон</button>');
    $('#quick-demo').onclick = () => $('#live-start-dialog').showModal();
    $('#live-reset').onclick = () => $('#reset-dialog').showModal();
    $('#quick-demo').insertAdjacentHTML('afterend', '<span id="live-readiness" aria-live="polite"></span>');
    $('#company-view').insertAdjacentHTML('beforeend', `<dialog id="live-start-dialog">
      <form id="live-start-form"><h2>Поручение гендиректора</h2>
      <label for="live-brief">Текст для первого стола</label>
      <textarea id="live-brief" rows="4" maxlength="4000" required>Подготовить и доставить новогодние шары с логотипом партнёрам компании к 10 декабря. Количество рассчитать по списку.</textarea>
      <div class="dialog-actions"><button type="button" class="button ghost" id="cancel-live-start">Отмена</button>
      <button type="submit" class="button primary-button">Дать общий пуск</button></div></form></dialog>`);
    $('#cancel-live-start').onclick = () => $('#live-start-dialog').close();
    $('#live-start-form').onsubmit = event => {
      event.preventDefault();
      const submit = event.submitter;
      submit.disabled = true;
      safe(async () => {
        try {
          await api('/api/action', {action:'start', brief:$('#live-brief').value});
          $('#live-start-dialog').close();
        } finally {
          submit.disabled = false;
        }
      });
    };
    $('#cowork-screen').innerHTML = `<section class="live-panel"><h2>Подключение агентов</h2>
      <p>Откройте сохранённого агента своего стола в GigaCoWork и запустите одну задачу с этой командой. Когда все девять агентов обращаются к коннектору, ведущий даёт общий пуск.</p>
      <ol class="live-roster" id="live-roster"></ol>
      <h3 id="live-prompt-title">Команда для чата агента</h3>
      <label class="sr-only" for="live-prompt">Команда для чата агента</label>
      <textarea id="live-prompt" rows="8" readonly></textarea>
      <div class="dialog-actions"><button class="button primary-button" id="copy-agent-prompt">Скопировать команду</button></div>
      </section>`;
    $('#copy-agent-prompt').onclick = () => safe(async () => {
      const field = $('#live-prompt');
      if (!navigator.clipboard) {
        field.focus();
        field.select();
        toast('Текст выделен. Скопируйте его с клавиатуры.');
        return;
      }
      await navigator.clipboard.writeText(field.value);
      toast('Команда скопирована');
    });
    $('#cowork-screen').addEventListener('click', event => {
      const row = event.target.closest('[data-select-live-table]');
      if (row) selectTable(Number(row.dataset.selectLiveTable));
    });
    $('#architecture-view').innerHTML = `<section class="live-panel"><h2>Как агенты передают работу</h2>
      <p>Агент каждого стола обращается к игровому MCP-коннектору за заданием и возвращает результат. Сервер проверяет результат и включает следующий шаг, когда выполнены его зависимости.</p>
      <p>Три подрядчика готовят предложения параллельно. На шаге 10 ведущий подтверждает учебную оплату. Логистика завершает цепочку отчётом директору.</p></section>`;
  }

  function render(s, selected) {
    if (!$('#live-roster')) setup();
    const connected = s.presence.filter(entry => entry.online).length;
    const start = $('#quick-demo');
    start.hidden = !s.operator || s.started;
    start.textContent = '▶ Запустить живой прогон';
    start.disabled = connected !== s.agents.length;
    $('#live-readiness').textContent = s.complete ? 'Прогон завершён' : `На связи ${connected} из ${s.agents.length} столов`;
    $('#live-reset').hidden = !s.operator || !s.started;
    $('#flow-pause').hidden = !s.operator && !s.complete;
    $('#live-roster').innerHTML = s.presence.map(({table,name,online}) =>
      `<li><button type="button" class="button ghost" data-select-live-table="${table}" aria-pressed="${table===selected}">Стол ${table} · ${esc(s.agents[table - 1].name)}</button>
      <span>${online?'На связи':name?'Нет связи':'Не подключён'}${name ? ' · ' + esc(name) : ''}</span></li>`).join('');
    if (selectedRole !== selected) {
      selectedRole = selected;
      $('#live-prompt-title').textContent = `Команда для стола ${selected} · ${s.agents[selected - 1].name}`;
      $('#live-prompt').value = `Ты — агент стола ${selected} «${s.agents[selected - 1].name}». ${agentPrompt}`;
    }
  }

  return {render};
})();
