/* Explanatory views adapted to this game's ten roles and event contracts. */
window.HowItWorks = (() => {
  const h=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const version=new URL(document.currentScript.src).searchParams.get('v');
  const asset=file=>'./'+file+(version?'?v='+encodeURIComponent(version):'');
  const roles=[
    ['01','Гендиректор','Задача поздравить партнёров','Поручение партнёрскому отделу'],
    ['02','Партнёрский отдел','Поручение и реестр компаний','Тираж без дублей с резервом 10%'],
    ['03','Финансы','Тираж, затем пакет из закупок','Лимит маркетингу, оплата и три договора'],
    ['04','Дизайн-студия','Запрос закупок','КП и макет с номером версии'],
    ['05','Маркетинг','Свободный лимит и макет из закупок','Заявка на подрядчиков и решение по макету'],
    ['06','Закупки','Заявка, три КП, утверждённый макет','Пакет финансов и заказ на производство'],
    ['07','Производство','Запрос КП, договор и заказ','КП и готовая партия для клиентского сервиса'],
    ['08','Логистика · КП','Запрос доставки из закупок','КП на доставку партнёрам'],
    ['09','Клиентский сервис','Партия от производства','Партия, реестр адресатов и договор для логистики'],
    ['10','Логистика · доставка','Партия, адресаты и договор','Подарки партнёрам и итоговый отчёт команде']
  ];
  function figure(file,alt,first=false){return `<figure class="guide-figure"><div class="guide-diagram-scroll"><img class="guide-image ${first?'architecture-image':''}" src="${asset(file)}" alt="${h(alt)}"></div></figure>`}
  function mount(){
    document.querySelector('#architecture-view').innerHTML=`<nav class="guide-nav" aria-label="Разделы объяснения"><a href="#guide-stand" data-guide-jump="guide-stand"><span>01</span> Стенд</a><a href="#guide-process" data-guide-jump="guide-process"><span>02</span> Процесс</a><a href="#guide-request" data-guide-jump="guide-request"><span>03</span> Одно поручение</a><a href="#guide-states" data-guide-jump="guide-states"><span>04</span> Состояния</a></nav>
    <section id="guide-stand" class="guide-section"><div class="guide-section-heading"><span>01 /</span><h2>Из чего состоит <em>стенд</em></h2></div><p class="guide-lead">Команды пишут поручения в GigaCoWork. Движок связывает роли, хранит результаты и отправляет события на большой экран.</p>${figure('architecture.svg','Команды, рабочие пространства GigaCoWork, адаптер, API, оркестратор, проверка результатов и экран',true)}<div class="guide-principles"><article><span>ЧЕЛОВЕК</span><h3>Задаёт направление</h3><p>Формулирует поручение, проверяет ответ и подтверждает оплату и договоры.</p></article><article><span>ИИ-ПОМОЩНИК</span><h3>Готовит результат</h3><p>Использует контекст своего стола, считает и передаёт данные коллегам.</p></article><article><span>ИГРОВОЙ ДВИЖОК</span><h3>Связывает работу</h3><p>Соблюдает зависимости, фиксирует документы и обновляет состояние сцены.</p></article></div></section>
    <section id="guide-process" class="guide-section"><div class="guide-section-heading"><span>02 /</span><h2>14 шагов <em>игры</em></h2></div><p class="guide-lead">Партнёрский отдел передаёт тираж финансам, а финансы дают лимит маркетингу. Закупки собирают три КП и возвращают утверждённый макет финансам для оплаты и договоров. После выпуска клиентский сервис передаёт партию логистике, а логистика отчитывается о доставке партнёрам.</p>${figure('process.svg','14 шагов от поручения гендиректора до отчёта о доставке партнёрам')}<details class="guide-details"><summary>Что получает и передаёт каждый из десяти столов <span>＋</span></summary><div class="guide-table-scroll"><table class="guide-role-table"><thead><tr><th>Стол</th><th>Роль</th><th>Вход</th><th>Результат</th></tr></thead><tbody>${roles.map(r=>'<tr>'+r.map(v=>`<td>${h(v)}</td>`).join('')+'</tr>').join('')}</tbody></table></div></details></section>
    <section id="guide-request" class="guide-section"><div class="guide-section-heading"><span>03 /</span><h2>Одно поручение.<br><em>Весь путь результата.</em></h2></div><p class="guide-lead">На примере финансов видно, что делает команда, что берёт на себя помощник и какие события получает экран.</p>${figure('request.svg','Последовательность одного поручения: команда, помощник, движок, проверка и большой экран')}<details class="guide-details"><summary>Какие данные связывают блоки <span>＋</span></summary><div class="guide-contract-grid"><article><b>Поручение</b><p>Текст, роль стола и уникальный ID запроса. Повторная доставка не создаёт вторую задачу.</p></article><article><b>Результат</b><p>Поля заказа, расчёт, версия макета или статус партии — в структурированном виде.</p></article><article><b>Событие экрана</b><p>Начало работы, готовый результат и передача данных запускают соответствующее действие персонажа.</p></article><article><b>Согласование</b><p>Решение капитана фиксируется отдельно. После него финансы оформляют оплату и договоры. Затем закупки запускают тираж.</p></article></div></details></section>
    <section id="guide-states" class="guide-section"><div class="guide-section-heading"><span>04 /</span><h2>Что происходит<br><em>с помощником на экране</em></h2></div><p class="guide-lead">Состояние связано с ходом задачи. Карточки раскрываются во время работы и общения, а сообщения занимают отдельную полосу.</p>${figure('states.svg','Ожидание, доступная задача, работа, результат, доставка данных и решение человека')}</section>`;
  }
  document.addEventListener('click',e=>{
    const jump=e.target.closest('[data-guide-jump]');if(jump){e.preventDefault();document.getElementById(jump.dataset.guideJump).scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'})}
  });
  return {mount};
})();
window.HowItWorks.mount();
