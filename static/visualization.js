/* Process map and transcript consume the same events as the game engine. */
window.GameVisuals = (() => {
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const $ = s => document.querySelector(s);
  const name = (s, id) => id === 0 ? 'Команда' : s.agents[id - 1].name;
  const mapNames = {2:'Партнёры', 10:'Логистика'};
  const status = {waiting:'Ожидает входящие данные',ready:'Ваш ход',working:'Работает',approval:'Ждёт решения капитана',done:'Работа завершена'};
  const points = {1:[140,159], 2:[380,159], 3:[620,159], 5:[860,159], 6:[1100,159],
                  4:[620,405], 7:[860,405], 8:[1100,405], 9:[860,651], 10:[620,651], 0:[380,651]};
  const board={width:1240,height:869},halfWidth=96,cardTop=-39,expandedBottom=107;
  const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
  let selectedStep = null;
  let routePaths=new Map();
  // Orthographic projection of the station geometry onto the map.
  const iso = (x, y, z = 0) => [0.866 * (x - y), 0.43 * (x + y) - z];
  const vertices = points => points.map(p => iso(...p).map(n => n.toFixed(1)).join(',')).join(' ');
  const surface = (points, color) => `<polygon points="${vertices(points)}" fill="${color}"/>`;
  const wire = (points, color, width = 1.5, extra = '') =>
    `<polyline points="${vertices(points)}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
  const ivory = ['#fff0cc', '#9d8e78', '#d2bc9e'];
  const gold = ['#ffcc6d', '#a76524', '#e69540'];
  const teal = ['#9eddd5', '#407e7c', '#63a6a4'];
  const steel = ['#8c9fb3', '#3e4c60', '#5b6e82'];
  const boardColors = ['#334957', '#142934', '#213742'];

  function solid(x, y, z, width, depth, height, colors) {
    const right = x + width, front = y + depth, top = z + height;
    return surface([[x,front,z],[right,front,z],[right,front,top],[x,front,top]], colors[1]) +
      surface([[right,y,z],[right,front,z],[right,front,top],[right,y,top]], colors[2]) +
      surface([[x,y,top],[right,y,top],[right,front,top],[x,front,top]], colors[0]);
  }
  function dot(x, y, z, size, fill, className = '') {
    const [cx, cy] = iso(x, y, z);
    return `<circle class="${className}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${size}" fill="${fill}"/>`;
  }
  function screen(x, y, width, height, content) {
    return solid(x+width/2-5,y-2,8,10,14,9,steel) +
      solid(x,y,17,width,4,height,steel) +
      surface([[x+2,y+4,19],[x+width-2,y+4,19],[x+width-2,y+4,15+height],[x+2,y+4,15+height]], '#112732') +
      content(x+2, y+4.35, 19, width-4, height-4);
  }
  function chart(x, y, z, w, h) {
    const grid = [0.22,0.51,0.8].map(row => wire([[x+3,y,z+h*row],[x+w-3,y,z+h*row]], '#3c5960', 0.7)).join('');
    const bars = [0.27,0.57,0.45,0.79,0.64,0.88].map((v,i) => {
      const col=x+4+i*(w-8)/6;
      return `<g class="model-bar" style="--delay:${i * -140}ms">${surface([[col,y,z+1],[col+4,y,z+1],[col+4,y,z+h*v],[col,y,z+h*v]], i%2?'#62c6bd':'#e5a84e')}</g>`;
    }).join('');
    const trend = wire([0.24,0.42,0.38,0.68,0.60,0.95].map((v,i) => [x+4+i*(w-7)/6,y,z+h*v]), '#ffe9a8');
    return grid+bars+trend;
  }
  function profiles(x,y,z,w,h) {
    return [0,1,2].map(i => {
      const row=z+h-6-i*7;
      return `<g class="model-profile" style="--delay:${i * -270}ms">${dot(x+6,y,row,1.8,i===0?'#f4b65b':'#6dc8bf')}${wire([[x+12,y,row],[x+w-7-i*4,y,row]], '#b6d6d5',1)}</g>`;
    }).join('');
  }
  function plotRoute(x,y,z,w,h) {
    const track=[[x+4,y,z+4],[x+14,y,z+7],[x+22,y,z+4],[x+27,y,z+h-7],[x+w-5,y,z+h-5]];
    return wire([[x+1,y,z+h/2],[x+w-1,y,z+h/2]], '#476670', 0.8) +
      wire(track,'#efbb69',1.8,'class="model-route"') +
      track.filter((_,i)=>i%2===0).map(p=>dot(...p,2,'#b5e5d7','model-pulse')).join('');
  }
  function parcels(positions) {
    return positions.map(([x,y,z,size=12],i)=>solid(x,y,z,size,size,size*0.8,i%2?ivory:gold) +
      wire([[x+size/2,y,z+size*0.8+0.2],[x+size/2,y+size,z+size*0.8+0.2]], '#ffefd3', 1.8)).join('');
  }
  function truck() {
    const wheels = [-17,11,26].map(x => dot(x,13,3,5,'#182630') + dot(x,13.4,3,2,'#aec2c8')).join('');
    return solid(-28,-10,5,60,22,4,steel) +
      solid(-29,-10,9,39,22,20,ivory) +
      solid(10,-10,9,20,22,15,gold) +
      surface([[30,-8,16],[30,9,16],[30,9,22],[30,-8,22]], '#17313c') +
      surface([[13,12.2,17],[25,12.2,17],[25,12.2,22],[13,12.2,22]], '#1a3741') +
      wire([[-21,12.3,17],[0,12.3,17]], '#a46c37',2) + wheels + dot(30,10,12,2,'#fff0ac','model-pulse');
  }
  function station(id) {
    switch (id) {
      case 1:
        return screen(-31,-22,58,29,profiles) + solid(-26,2,8,49,22,8,ivory) +
          solid(-11,6,16,19,12,1,teal) + solid(27,-1,8,9,9,14,gold);
      case 2:
        return screen(-21,-17,48,30,profiles) + solid(-32,5,8,26,17,4,ivory) +
          solid(-32,5,12,25,17,4,teal) + solid(-29,4,16,25,17,2,ivory) + dot(23,21,11,3,'#ffd182','model-pulse');
      case 3:
        return screen(-34,-22,65,41,chart) + solid(-6,9,8,30,10,3,ivory) +
          dot(18,19,11,2.4,'#a6edcf','model-pulse');
      case 4:
        return screen(-29,-18,54,34,(x,y,z,w,h) => {
          const cx=x+w*0.50, cy=z+h*0.48;
          const [px,py]=iso(cx,y,cy);
          return `<ellipse cx="${px}" cy="${py}" rx="7.5" ry="9.5" fill="#ffc16a" class="model-pulse"/>` +
            wire([[cx-3,y,cy+9],[cx-3,y,cy+13],[cx+3,y,cy+13],[cx+3,y,cy+9]],'#ffe6b5') +
            wire([[x+5,y,z+5],[x+14,y,z+5],[x+14,y,z+8]],'#89cfc8');
        }) + solid(-23,3,8,36,23,3,ivory) +
          wire([[-19,7,12],[-4,17,12],[5,11,12]],'#b77937',2.4,'class="design-stroke"');
      case 5:
        return screen(-35,-20,53,35,chart) +
          [31,23,15].map((w,i) => solid(16+(31-w)/2,4+(31-w)/2,8+i*6,w,w,6,i===1?ivory:gold)).join('');
      case 6:
        return screen(-28,-19,52,29,profiles) +
          [0,1,2].map(i => `<g class="model-document" style="--delay:${i*-320}ms">${solid(-29+i*16,6,8,12,16,8+i*3,[gold,ivory,teal][i])}</g>`).join('');
      case 7:
        return solid(-35,4,8,73,18,6,steel) +
          Array.from({length:8},(_,i) => wire([[-32+i*9,5,14.4],[-32+i*9,20,14.4]],'#a9b5b5',1.1)).join('') +
          `<g class="model-conveyor">${parcels([[-20,7,14,10],[2,7,14,10],[24,7,14,10]])}</g>` +
          solid(16,-22,8,13,11,18,ivory) +
          wire([[21,-17,26],[21,-16,48],[9,0,42],[8,1,30]], '#edac51',5) +
          dot(21,-16,48,4,'#ffe2a1') + dot(8,1,29,3,'#8de1c9','model-pulse');
      case 8:
        return screen(-31,-20,61,36,plotRoute) + parcels([[-17,7,8,16],[13,8,8,11]]);
      case 9:
        return solid(-32,-12,8,63,18,4,steel) +
          solid(-29,-12,12,4,16,31,steel) + solid(25,-12,12,4,16,31,steel) +
          solid(-29,-12,30,58,16,3,steel) +
          parcels([[-18,-9,33,12],[2,-9,33,9],[15,5,8,15],[16,8,20,10]]) +
          `<g class="model-sort">${parcels([[-21,10,8,13]])}</g>`;
      case 10:
        return solid(-44,-14,8,85,34,2,steel) +
          wire([[-42,4,10.4],[36,4,10.4]],'#a1aeb7',1,'stroke-dasharray="4 5"') +
          `<g transform="translate(0,-10)"><g class="model-truck">${truck()}</g></g>`;
      default:
        return solid(-24,-18,8,47,37,5,steel) +
          screen(-25,-8,49,26,profiles) + solid(-16,9,8,32,14,3,ivory);
    }
  }
  function scenery(id) {
    return `<g class="station-model" aria-hidden="true" transform="translate(0,-77) scale(.84)">
      ${surface([[-57,-43,-5],[61,-43,-5],[61,47,-5],[-57,47,-5]], '#10191f')}
      ${solid(-53,-42,0,106,84,8,boardColors)}
      ${wire([[-51,38,8.5],[51,38,8.5]],'currentColor',1.8)}
      ${station(id)}
    </g>`;
  }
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
    const bottom=ay+(expanded.has(from)?expandedBottom:39);
    if(ay===by && Math.abs(ax-bx)===240){
      return rounded([[ax+halfWidth*direction,ay],[bx-halfWidth*direction,by]]);
    }
    if(ay===by){
      return rounded([[ax+79,ay+cardTop],[ax+79,7],[bx-79,7],[bx-79,by+cardTop]]);
    }
    if(from===10&&to===2){
      return rounded([[ax-halfWidth,ay],[500,ay],[500,by],[bx+halfWidth,by]]);
    }
    if(direction===0){
      const port=ax+73;
      return ay<by?rounded([[port,bottom],[port,by+cardTop]]):rounded([[port,ay+cardTop],[port,by+(expanded.has(to)?expandedBottom:39)]]);
    }
    if(ay<by){
      const offset=direction*62;
      const lane=ay+171+direction*13;
      const start=[ax+offset,bottom], end=[bx-offset,by+cardTop];
      return start[0]===end[0]?rounded([start,end]):rounded([start,[start[0],lane],[end[0],lane],end]);
    }
    const offset=direction*36+35;
    const lane=by+171+direction*13;
    const start=[ax-offset,ay+cardTop], end=[bx+offset,by+(expanded.has(to)?expandedBottom:39)];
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
    if(reducedMotion.matches)return;
    const layer=$('#motion-layer');
    const route=routePaths.get(`${e.data.from}-${e.data.to}`);
    if(!layer||!route)return;
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',route);
    path.setAttribute('fill','none');path.setAttribute('stroke','none');layer.appendChild(path);
    const person=document.createElementNS(ns,'g');person.setAttribute('class','running-agent');person.setAttribute('aria-label',`${name(s,e.data.from)} передаёт информацию: ${e.text}`);
    const isDelivery = e.data.from===10 && e.data.to===2;
    if(isDelivery)person.classList.add('delivery-vehicle');
    person.innerHTML = isDelivery
      ? `<g transform="scale(-.78,.78) translate(0,-8)">${truck()}</g>`
      : `<g class="data-parcel"><circle r="16" fill="#ffb452" opacity=".18"/><rect x="-7" y="-7" width="14" height="14" rx="3" transform="rotate(45)" fill="#ffcf82"/><path d="M-3 0H3M-3 3H1" stroke="#573e29" stroke-width="1.25" stroke-linecap="round"/></g>`;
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
      if(slot>=0)m.bubble.setAttribute('transform',`translate(${[220,620,1020][slot]},819)`);
      m.person.classList.toggle('paused',paused);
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
    const mapMode=s.started&&!s.running&&!s.complete?' scene-paused':'';
    let svg=`<svg class="process-svg${mapMode}" viewBox="0 0 ${board.width} ${board.height}" role="group" aria-label="Передачи между отделами на шаге ${step.number}"><defs>
      <pattern id="floor-grid" width="94" height="48" patternUnits="userSpaceOnUse"><path d="M0 24L47 0 94 24 47 48Z" fill="none" stroke="#32424c" stroke-width="1"/></pattern>
      <radialGradient id="floor-color" cx="52%" cy="35%" r="74%"><stop stop-color="#26343d"/><stop offset="1" stop-color="#121c24"/></radialGradient>
      <marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1L9 5L1 9" fill="none" stroke="#b48a55" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></marker>
      <marker id="flow-arrow-done" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1L9 5L1 9" fill="none" stroke="#ffd391" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></marker>
    </defs><g aria-hidden="true"><rect width="${board.width}" height="${board.height}" fill="url(#floor-color)"/><rect width="${board.width}" height="763" fill="url(#floor-grid)" opacity=".72"/></g>`;

    routePaths=new Map();
    for(const [key,{from,to,label,step:number}] of links){
      const path=route(from,to,involved);
      routePaths.set(key,path);
      const done=sent.some(e=>e.step===number&&e.data.from===from&&e.data.to===to);
      svg+=`<path class="route-underlay" d="${path}" aria-hidden="true"/><path id="edge-${key}" d="${path}" data-from="${from}" data-to="${to}" class="flow-edge ${done?'sent':''}" marker-end="url(#flow-arrow${done?'-done':''})"><title>${h(label)}</title></path>`;
    }
    const compactStatus={waiting:'Ожидает',ready:'Ваш ход',working:'Работает',approval:'Нужно решение',done:'Готово'};
    for(const a of s.agents){
      const [x,y]=points[a.id],expanded=involved.has(a.id);
      const label=h(mapNames[a.id]??a.name);
      const outgoing=sent.findLast(e=>e.data.from===a.id);
      const dialogue=s.events.findLast(e=>e.kind==='dialogue'&&e.table===a.id);
      const note=a.status==='approval'?['Решение капитана','Подтвердите оплату и оформление договоров.']:a.status==='working'?['Работа помощника',dialogue?.text??a.task]:['Передача результата',outgoing?.data.label??a.task];
      const highlighted=expanded||step.routes.some(r=>r.from===a.id||r.to===a.id);
      svg+=`<g class="flow-node agent ${a.status} ${expanded?'expanded':'collapsed'} ${highlighted?'on-route':''}" data-agent="${a.id}" tabindex="0" role="button" aria-label="Стол ${a.id}: ${h(a.name)}, ${status[a.status]}" transform="translate(${x},${y})">
        ${scenery(a.id)}
        <rect class="node-card" x="-96" y="-39" width="192" height="${expanded?146:78}" rx="13"/>
        <text class="node-number" x="80" y="-19">${String(a.id).padStart(2,'0')}</text>
        <text class="node-name" x="-80" y="-15">${label}</text>
        <circle class="station-status-dot" cx="-75" cy="3" r="3.5"/>
        <text class="node-status" x="-65" y="7">${h(compactStatus[a.status])}</text>
        <text class="node-summary" x="-80" y="26">${h(summary(a,s.order))}</text>
        ${expanded?`<path class="map-card-divider" d="M-80 37H80"/><foreignObject x="-82" y="46" width="164" height="52"><div xmlns="http://www.w3.org/1999/xhtml" class="map-explanation"><b>${h(note[0])}</b><span>${h(note[1])}</span></div></foreignObject>`:''}</g>`;
    }
    svg+=`<g class="map-finish ${s.complete?'complete':''}" transform="translate(${points[0].join(',')})">${scenery(0)}<rect class="node-card" x="-96" y="-39" width="192" height="78" rx="13"/><circle cx="-70" cy="0" r="12"/><text class="finish-icon" x="-70" y="5">${s.complete?'✓':'◇'}</text><text x="-49" y="-6" class="finish-title">Отчёт о доставке</text><text x="-49" y="14" class="finish-detail">${s.complete?s.order.delivered+' партнёров · резерв '+s.order.reserve:'Ожидает доставку'}</text></g>
      <path class="map-dock-divider" d="M34 763H1206"/><text x="40" y="781" class="map-stage-heading">ПЕРЕДАЧИ МЕЖДУ ОТДЕЛАМИ</text>`;

    const hasMotion=movers.length>0||sent.some(e=>relevant(e)&&!seen.has(e.id));
    if(!hasMotion||reducedMotion.matches){
      const recent=sent.filter(relevant).slice(-3);
      svg+=recent.length?recent.map((e,i)=>`<g class="moving-message recent-map-message" transform="translate(${[220,620,1020][i]},819)">${packet(e,s)}</g>`).join('')
        :`<text class="map-empty" x="40" y="819">${live?'Передачи появятся, когда отделы начнут работу.':'На этом шаге пока нет завершённых передач.'}</text>`;
    }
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
    const completed = s.complete ? s.steps.length : s.step - 1;
    $('#map-progress').value = completed;
    $('#map-progress').max = s.steps.length;
    $('#map-progress-count').textContent = `${completed} / ${s.steps.length}`;
    const order=s.order;
    $('#map-quantity').textContent = Number.isFinite(order.quantity)?`${order.quantity} шт.`:'—';
    $('#map-quote-count').textContent = `${s.events.filter(e=>e.kind==='transfer' && e.step===6).length} / 3`;
    $('#map-delivered').textContent = Number.isFinite(order.delivered)?`${order.delivered} компаний`:'—';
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
