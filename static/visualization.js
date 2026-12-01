/* Process map and transcript consume the same events as the game engine. */
window.GameVisuals = (() => {
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const $ = s => document.querySelector(s);
  const name = (s, id) => id === 0 ? 'Команда' : s.agents[id - 1].name;
  const mapNames = {2:'Партнёры', 10:'Логистика'};
  const status = {waiting:'Ожидает входящие данные',ready:'Ваш ход',working:'Работает',approval:'Ждёт решения капитана',done:'Работа завершена'};
  const points = {1:[140,125], 2:[380,125], 3:[620,125], 5:[860,125], 6:[1100,125],
                  4:[620,365], 7:[860,365], 8:[1100,365], 9:[860,605], 10:[620,605], 0:[380,605]};
  const board={width:1240,height:890},halfWidth=96,cardTop=-39;
  let selectedStep = null;
  let routePaths=new Map();
  function rounded(points,radius=12){
    let d=`M${points[0][0]} ${points[0][1]}`;
    for(let i=1;i<points.length-1;i++){
      const p=points[i-1],c=points[i],n=points[i+1],before=Math.hypot(c[0]-p[0],c[1]-p[1]),after=Math.hypot(n[0]-c[0],n[1]-c[1]);
      const r=Math.min(radius,before/2,after/2);
      d+=` L${c[0]+(p[0]-c[0])*r/before} ${c[1]+(p[1]-c[1])*r/before} Q${c[0]} ${c[1]} ${c[0]+(n[0]-c[0])*r/after} ${c[1]+(n[1]-c[1])*r/after}`;
    }
    return d+` L${points.at(-1)[0]} ${points.at(-1)[1]}`;
  }
  function route(from,to,expanded){
    const [ax,ay]=points[from], [bx,by]=points[to];
    const direction=Math.sign(bx-ax);
    const bottom=ay+(expanded.has(from)?145:39);
    if(ay===by && Math.abs(ax-bx)===240){
      return rounded([[ax+halfWidth*direction,ay],[bx-halfWidth*direction,by]]);
    }
    if(ay===by){
      return rounded([[ax,ay+cardTop],[ax,53],[bx,53],[bx,by+cardTop]]);
    }
    if(from===10&&to===2){
      return rounded([[ax-halfWidth,ay],[500,ay],[500,by],[bx+halfWidth,by]]);
    }
    if(ay<by){
      const offset=direction*48;
      const lane=ay+171+direction*13;
      const start=[ax+offset,bottom], end=[bx-offset,by+cardTop];
      return start[0]===end[0]?rounded([start,end]):rounded([start,[start[0],lane],[end[0],lane],end]);
    }
    const offset=direction*28+24;
    const lane=by+171+direction*13;
    const start=[ax-offset,ay+cardTop], end=[bx+offset,by+(expanded.has(to)?145:39)];
    return start[0]===end[0]?rounded([start,end]):rounded([start,[start[0],lane],[end[0],lane],end]);
  }
  function packet(e,s){return `<rect x="-180" y="-32" width="360" height="68" rx="12"/><text y="-10">${h(name(s,e.data.from))} → ${h(name(s,e.data.to))}</text><text class="packet-text" y="13">${h(e.data.label)}</text><text class="packet-caption" y="28">Шаг ${e.step}</text>`}
  function summary(a,o) {
    return ({1:'Поздравить партнёров',2:o.quantity?`${o.quantity} шт. · резерв ${o.reserve}`:'Рассчитать тираж',
      3:o.paid?`Оплачено ${o.paid.toLocaleString('ru-RU')} ₽`:'Лимит, оплата и договоры',
      4:o.version?`Макет ${o.design} · ${o.version}`:'КП и макет',
      5:o.marketing_approved?'Макет утверждён':'Заявка и согласование',
      6:o.number?'Заказ передан в производство':'Собрать КП и оформить заказ',
      7:o.boxes?`${o.quantity} шт. · ${o.boxes} коробок`:'КП, выпуск и упаковка',
      8:'КП на доставку',9:o.accepted?`Принято ${o.accepted} шт.`:'Передать партию логистике',
      10:o.delivered?`Доставлено ${o.delivered} партнёрам`:'Доставка и отчёт'})[a.id];
  }
  let activeGame=null, seen=new Set(), movers=[], snapshot=null, previousFrame=performance.now();
  const ns='http://www.w3.org/2000/svg';
  function makeMover(e,s){
    const layer=$('#motion-layer');
    const route=routePaths.get(`${e.data.from}-${e.data.to}`);
    if(!layer||!route)return;
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',route);
    path.setAttribute('fill','none');path.setAttribute('stroke','none');layer.appendChild(path);
    const person=document.createElementNS(ns,'g');person.setAttribute('class','running-agent');person.setAttribute('aria-label',`${name(s,e.data.from)} передаёт информацию: ${e.text}`);
    const c=['#607aa8','#6e9e88','#ae9765','#a58bb4','#6c9d9c','#7b8da4','#c29a6a','#6c9eaf','#859f79','#b98c94'][e.data.from-1];
    person.innerHTML=`<ellipse cx="0" cy="26" rx="22" ry="6" fill="#45674a28"/><g class="runner-body"><path class="run-leg left-leg" d="M-5 7L-13 23" stroke="#475d51" stroke-width="7" stroke-linecap="round"/><path class="run-leg right-leg" d="M5 7L14 23" stroke="#475d51" stroke-width="7" stroke-linecap="round"/><path d="M-15 5Q-15-20 0-20Q15-20 15 5Z" fill="${c}"/><circle cy="-31" r="11" fill="#f1cfaf"/><path d="M-11-32Q-12-46 0-45Q12-45 11-31L6-38Q0-34-8-38Z" fill="#595147"/><circle cx="-4" cy="-31" r="1.1"/><circle cx="4" cy="-31" r="1.1"/><path class="run-arm" d="M-12-12L-23-2M12-12L24-20" stroke="${c}" stroke-width="7" stroke-linecap="round"/><rect x="17" y="-34" width="20" height="26" rx="3" fill="#fff" stroke="#5c967a" stroke-width="1.5"/><path d="M21-26H32M21-21H32M21-16H29" stroke="#86ad96" stroke-width="1.5"/></g>`;
    const bubble=document.createElementNS(ns,'g');bubble.setAttribute('class','moving-message');bubble.style.display='none';
    bubble.innerHTML=packet(e,s);
    layer.appendChild(person);layer.appendChild(bubble);
    movers.push({event:e,path,person,bubble,length:path.getTotalLength(),progress:0});
  }
  function animate(now){
    const delta=Math.min(100,now-previousFrame);previousFrame=now;
    const paused=snapshot&&!snapshot.running&&!snapshot.complete;
    let relayout=false;
    const visible=movers.slice(-3);
    if(snapshot)for(const m of [...movers]){
      if(!paused)m.progress+=delta/Math.max(650,2800/snapshot.config.speed);
      const p=m.path.getPointAtLength(m.length*Math.min(1,m.progress));
      m.person.setAttribute('transform',`translate(${p.x},${p.y})`);
      const slot=visible.indexOf(m);
      m.bubble.style.display=slot<0?'none':'';
      if(slot>=0)m.bubble.setAttribute('transform',`translate(${[220,620,1020][slot]},841)`);
      m.person.classList.toggle('paused',paused);
      const stride=Math.sin(m.progress*45)*9;
      m.person.querySelector('.left-leg').setAttribute('d',`M-5 7L${-8+stride} 23`);
      m.person.querySelector('.right-leg').setAttribute('d',`M5 7L${8-stride} 23`);
      if(m.progress>=1){m.path.remove();m.person.remove();m.bubble.remove();movers=movers.filter(x=>x!==m);relayout=true}
    }
    if(relayout&&snapshot)graph(snapshot);
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
  function graph(s) {
    const sent=s.events.filter(e=>e.kind==='transfer');
    if(activeGame!==s.id){activeGame=s.id;selectedStep=null;seen=new Set(s.events.map(e=>e.id));movers=[];if($('#motion-layer'))$('#motion-layer').innerHTML=''}
    const step = s.steps[(selectedStep ?? s.step) - 1];
    const live = selectedStep === null;
    const involved=new Set(s.agents.filter(a=>['working','approval'].includes(a.status)).map(a=>a.id));
    const links=new Map(step.routes.map(r=>[`${r.from}-${r.to}`,{...r,step:step.number}]));
    const relevant = e => live || e.step === selectedStep;
    for(const e of [...movers.map(m=>m.event),...sent.filter(e=>!seen.has(e.id))]){
      if(!relevant(e))continue;
      involved.add(e.data.from);involved.add(e.data.to);
      const key=`${e.data.from}-${e.data.to}`;
      if(!links.has(key))links.set(key,{...e.data,step:e.step});
    }
    let svg=`<svg class="process-svg" viewBox="0 0 ${board.width} ${board.height}" role="group" aria-label="Передачи между отделами на шаге ${step.number}"><defs><marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M1 1L9 5L1 9" fill="none" stroke="#bbcddd" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></marker><marker id="flow-arrow-done" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M1 1L9 5L1 9" fill="none" stroke="#7aa9d4" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>`;
    routePaths=new Map();
    for(const [key,{from,to,label,step:number}] of links){
      const path=route(from,to,involved);
      routePaths.set(key,path);
      const done=sent.some(e=>e.step===number&&e.data.from===from&&e.data.to===to);
      svg+=`<path id="edge-${key}" d="${path}" data-from="${from}" data-to="${to}" class="flow-edge ${done?'sent':''}" marker-end="url(#flow-arrow${done?'-done':''})"><title>${h(label)}</title></path>`;
    }
    const compactStatus={waiting:'Ожидает',ready:'Ваш ход',working:'Работает',approval:'Нужно решение',done:'Готово'};
    for(const a of s.agents){
      const [x,y]=points[a.id],expanded=involved.has(a.id);
      const human=window.avatar(a).replace('<svg viewBox=','<svg x="-84" y="-29" width="53" height="56" viewBox=');
      const label=a.id===9?'<tspan x="-21" y="-13">Клиентский</tspan><tspan x="-21" y="2">сервис</tspan>':h(mapNames[a.id]??a.name);
      const outgoing=sent.findLast(e=>e.data.from===a.id);
      const dialogue=s.events.findLast(e=>e.kind==='dialogue'&&e.table===a.id);
      const note=a.status==='approval'?['Решение капитана','Подтвердите оплату и оформление договоров.']:a.status==='working'?['Работа помощника',dialogue?.text??a.task]:['Передача результата',outgoing?.data.label??a.task];
      svg+=`<g class="flow-node agent ${a.status} ${expanded?'expanded':'collapsed'}" data-agent="${a.id}" tabindex="0" role="button" aria-label="Стол ${a.id}: ${h(a.name)}, ${status[a.status]}" transform="translate(${x},${y})"><rect class="node-card" x="-96" y="-39" width="192" height="${expanded?184:78}" rx="14"/>${human}<text class="node-number" x="78" y="-22">${String(a.id).padStart(2,'0')}</text><text class="node-name" x="-21" y="-4">${label}</text><text class="node-status" x="-21" y="${a.id===9?22:17}">${h(compactStatus[a.status])}</text>${expanded?`<path class="map-card-divider" d="M-80 36H80"/><text class="node-summary" y="54">${h(summary(a,s.order))}</text><foreignObject x="-84" y="65" width="168" height="67"><div xmlns="http://www.w3.org/1999/xhtml" class="map-explanation"><b>${h(note[0])}</b><span>${h(note[1])}</span></div></foreignObject>`:''}</g>`;
    }
    svg+=`<g class="map-finish ${s.complete?'complete':''}" transform="translate(380,605)"><rect class="node-card" x="-96" y="-39" width="192" height="78" rx="14"/><circle cx="-69" cy="0" r="15"/><text class="finish-icon" x="-69" y="6">${s.complete?'✓':'◇'}</text><text x="-43" y="-5" class="finish-title">Отчёт о доставке</text><text x="-43" y="16" class="finish-detail">${s.complete?s.order.delivered+' партнёров · резерв '+s.order.reserve:'Результат команды'}</text></g><path class="map-dock-divider" d="M34 780H1206"/><text x="40" y="799" class="map-stage-heading">ОБМЕН РЕЗУЛЬТАТАМИ</text>`;
    const hasMotion=movers.length>0||sent.some(e=>relevant(e)&&!seen.has(e.id));
    if(!hasMotion)svg+=sent.filter(relevant).slice(-3).map((e,i)=>`<g class="moving-message recent-map-message" transform="translate(${[220,620,1020][i]},841)">${packet(e,s)}</g>`).join('');
    svg+='</svg>';
    if(!$('#map-base'))$('#process-map').innerHTML=`<div id="map-base"></div><svg id="motion-layer" class="motion-layer" viewBox="0 0 ${board.width} ${board.height}" aria-hidden="true"></svg>`;
    $('#map-base').innerHTML=svg;snapshot=s;
    for(const m of movers){const r=routePaths.get(`${m.event.data.from}-${m.event.data.to}`);if(r){m.path.setAttribute('d',r);m.length=m.path.getTotalLength()}}
    for(const e of s.events)if(!seen.has(e.id)){seen.add(e.id);if(e.kind==='transfer'&&relevant(e))makeMover(e,s)}
  }
  function conversation(e,s){
    const from=e.data?.from??e.table??0;
    const to=e.data?.to??null;
    const kind=e.kind==='transfer'?'ПЕРЕДАЧА РЕЗУЛЬТАТА':e.kind==='dialogue'?'РАБОТА АГЕНТА':e.kind==='ingress'?'ВХОДЯЩИЙ ЗАПРОС':e.data?.synthetic?'ЭМУЛЯЦИЯ РЕШЕНИЯ':'РЕШЕНИЕ ЧЕЛОВЕКА';
    return `<article class="agent-message-row ${e.kind}"><div class="speaker-badge">${from===0?'Ч':String(from).padStart(2,'0')}</div><div class="message-content"><div class="message-route"><b>${h(name(s,from))}</b>${to!==null?`<span>→</span><b>${h(name(s,to))}</b>`:''}<time>${new Date(e.time*1000).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</time></div><p>${h(e.text)}</p><span class="message-kind">${e.step?`ШАГ ${e.step} · `:''}${kind} · СИНТЕТИКА</span></div></article>`;
  }
  function render(s){
    graph(s);
    const step = s.steps[(selectedStep ?? s.step) - 1];
    const picker = $('#map-step');
    if (!picker.options.length) {
      picker.innerHTML = '<option value="">Текущий шаг</option>' +
        s.steps.map(x=>`<option value="${x.number}">${x.number}. ${h(x.title)}</option>`).join('');
    }
    picker.value = selectedStep ?? '';
    $('#map-step-label').textContent = `Шаг ${step.number} из ${s.steps.length} · ${step.title}`;
    const active=s.agents.filter(a=>a.status==='working');
    const gate=s.agents[s.approval_table-1].status==='approval';
    $('#now-doing').classList.toggle('hidden',s.complete);
    if(s.complete)$('#now-doing').innerHTML='';
    else $('#now-doing').innerHTML=`<span class="live-dot"></span><div><b id="game-status">${!s.started?'Начните с задачи человека':!s.running?'Прогон на паузе':gate?'Решение ведущего':active.length?active.map(a=>a.name).join(' + '):'Ожидание поручения'}</b><span>${!s.started?'Откройте GigaCoWork своего стола или запустите пример совместной работы.':gate?(s.config.auto_approve?'В этом автопоказе решение капитана воспроизводится по сценарию.':'Подтвердите оплату и заключение договоров.'):active.length?s.steps[s.step-1].title:'Все результаты и сообщения сохраняются в журнале.'}</span></div>`;
    if(gate)$('#now-doing').insertAdjacentHTML('beforeend',`<button data-scene-approve class="button primary-button" ${s.order.total>s.config.budget?'disabled':''}>${s.order.total>s.config.budget?'Лимит превышен':`Согласовать ${s.order.total.toLocaleString('ru-RU')} ₽`}</button>`);
    const messages=s.events.filter(e=>['transfer','dialogue','human','ingress'].includes(e.kind));
    $('#conversation-preview').innerHTML=messages.slice(-3).map(e=>conversation(e,s)).join('')||'<div class="empty">Запустите автопрогон — здесь появится переписка с конкретными результатами.</div>';
    const filter=$('#conversation-filter');
    if(filter.options.length===1)filter.innerHTML+=[0,...s.agents.map(a=>a.id)].map(n=>`<option value="${n}">${h(name(s,n))}</option>`).join('');
    const value=filter.value;
    $('#conversation-list').innerHTML=messages.filter(e=>value==='all'||e.table===Number(value)||e.data?.from===Number(value)||e.data?.to===Number(value)).map(e=>conversation(e,s)).join('')||'<div class="empty">Пока нет сообщений. Запустите игру или выберите другой стол.</div>';
    document.querySelectorAll('[data-speed]').forEach(el=>el.classList.toggle('active',Number(el.dataset.speed)===s.config.speed));
    $('#flow-pause').disabled=!s.started||s.complete;
    $('#flow-pause').textContent=s.running?'Ⅱ Пауза':'▶ Продолжить';
    $('#quick-demo').textContent=s.complete?'↺ Повторить автопрогон':s.started?'↺ Повторить совместную работу':'▶ Показать совместную работу';
  }
  $('#map-step').addEventListener('change',e=>{
    selectedStep=e.target.value?Number(e.target.value):null;
    for(const m of movers){m.path.remove();m.person.remove();m.bubble.remove()}
    movers=[];
    if(snapshot)render(snapshot);
  });
  return {render};
})();
