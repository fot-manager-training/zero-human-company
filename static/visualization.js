/* Process map and transcript consume the same events as the game engine. */
window.GameVisuals = (() => {
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const $ = s => document.querySelector(s);
  const name = (s, id) => id === 0 ? 'Команда' : s.agents[id - 1].name;
  const status = {waiting:'Ожидает входящие данные',ready:'Ваш ход',working:'Работает',approval:'Ждёт решения капитана',done:'Работа завершена'};
  const external = new Set([4,7,8]);
  const points = {1:[164,280],2:[435,280],3:[706,280],4:[1036,280],8:[1311,407],
                  9:[164,585],5:[435,585],6:[706,585],7:[1036,599],0:[1311,718]};
  const board={width:1480,height:795},halfWidth=96,cardTop=-39,expandedBottom=107;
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
  const platformColors = {
    inside:['#f5fff9','#a8ccba','#d2ebe0'],
    external:['#f4faff','#a3c4df','#cfe4f4'],
    report:['#f9fcff','#b3c9db','#dce9f2']
  };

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
      surface([[x+2,y+4,19],[x+width-2,y+4,19],[x+width-2,y+4,15+height],[x+2,y+4,15+height]], '#eef7fa') +
      content(x+2, y+4.35, 19, width-4, height-4);
  }
  function trendLine(points,color){
    const d='M'+points.map(point=>iso(...point).map(value=>value.toFixed(1)).join(' ')).join('L');
    return `<path class="screen-trend" d="${d}" pathLength="1" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  function chart(x, y, z, w, h) {
    const grid=[.22,.51,.8].map(row=>wire([[x+3,y,z+h*row],[x+w-3,y,z+h*row]],'#a7c7d7',.7)).join('');
    const bars=[.27,.57,.45,.79,.64,.88].map((v,i)=>{
      const col=x+4+i*(w-8)/6;
      return `<g class="model-bar" style="--delay:${i*150}ms">${surface([[col,y,z+1],[col+5,y,z+1],[col+5,y,z+h*v],[col,y,z+h*v]],i%2?'#448f84':'#ddab62')}</g>`;
    }).join('');
    const trend=trendLine([.24,.42,.38,.68,.60,.95].map((v,i)=>[x+4+i*(w-7)/6,y,z+h*v]),'#9d5736');
    return grid+bars+trend;
  }
  function profiles(x,y,z,w,h) {
    return [0,1,2].map(i => {
      const row=z+h-6-i*7;
      return `<g class="model-profile" style="--delay:${i * -270}ms">${dot(x+6,y,row,1.8,i===0?'#f4b65b':'#6dc8bf')}${wire([[x+12,y,row],[x+w-7-i*4,y,row]], '#6d949e',1)}</g>`;
    }).join('');
  }
  function splitScreen(x,y,z,w,h){
    const width=w*.34;
    return profiles(x,y,z+4,width,h*.87)+chart(x+width+4,y,z,w-width-4,h);
  }
  function plotRoute(x,y,z,w,h) {
    const track=[[x+4,y,z+4],[x+14,y,z+7],[x+22,y,z+4],[x+27,y,z+h-7],[x+w-5,y,z+h-5]];
    return wire([[x+1,y,z+h/2],[x+w-1,y,z+h/2]], '#bfd2dc', 0.8) +
      trendLine(track,'#b26e34') +
      track.filter((_,i)=>i%2===0).map(p=>dot(...p,2,'#529586','model-pulse')).join('');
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
        return screen(-47,-31,93,51,splitScreen) + solid(-26,2,8,49,22,8,ivory) +
          solid(-11,6,16,19,12,1,teal) + solid(27,-1,8,9,9,14,gold);
      case 2:
        return screen(-46,-31,91,51,splitScreen) + solid(-32,5,8,26,17,4,ivory) +
          solid(-32,5,12,25,17,4,teal) + solid(-29,4,16,25,17,2,ivory) + dot(23,21,11,3,'#ffd182','model-pulse');
      case 3:
        return screen(-53,-33,105,59,chart) + solid(-6,9,8,30,10,3,ivory) +
          dot(18,19,11,2.4,'#a6edcf','model-pulse');
      case 4:
        return screen(-49,-32,98,57,(x,y,z,w,h) => {
          const cx=x+w*.32, cy=z+h*.50;
          const [px,py]=iso(cx,y,cy);
          return `<ellipse cx="${px}" cy="${py}" rx="7.5" ry="9.5" fill="#ffc16a" class="model-pulse"/>` +
            wire([[cx-3,y,cy+9],[cx-3,y,cy+13],[cx+3,y,cy+13],[cx+3,y,cy+9]],'#bb7839') +
            chart(x+w*.53,y,z+4,w*.43,h*.77);
        }) + solid(-23,3,8,36,23,3,ivory) +
          wire([[-19,7,12],[-4,17,12],[5,11,12]],'#b77937',2.4,'class="design-stroke"');
      case 5:
        return screen(-45,-31,94,55,chart) +
          [31,23,15].map((w,i) => solid(16+(31-w)/2,4+(31-w)/2,8+i*6,w,w,6,i===1?ivory:gold)).join('');
      case 6:
        return screen(-46,-31,92,51,splitScreen) +
          [0,1,2].map(i => `<g class="model-document" style="--delay:${i*-320}ms">${solid(-29+i*16,6,8,12,16,8+i*3,[gold,ivory,teal][i])}</g>`).join('');
      case 7:
        return solid(-35,4,8,73,18,6,steel) +
          Array.from({length:8},(_,i) => wire([[-32+i*9,5,14.4],[-32+i*9,20,14.4]],'#a9b5b5',1.1)).join('') +
          `<g class="model-conveyor">${parcels([[-20,7,14,10],[2,7,14,10],[24,7,14,10]])}</g>` +
          solid(16,-22,8,13,11,18,ivory) +
          wire([[21,-17,26],[21,-16,48],[9,0,42],[8,1,30]], '#edac51',5) +
          dot(21,-16,48,4,'#ffe2a1') + dot(8,1,29,3,'#8de1c9','model-pulse');
      case 8:
        return screen(-48,-34,94,56,plotRoute) +
          solid(-44,3,8,85,24,2,steel) +
          `<g transform="translate(7,8)"><g class="model-truck">${truck()}</g></g>`;
      case 9:
        return solid(-32,-12,8,63,18,4,steel) +
          solid(-29,-12,12,4,16,31,steel) + solid(25,-12,12,4,16,31,steel) +
          solid(-29,-12,30,58,16,3,steel) +
          parcels([[-18,-9,33,12],[2,-9,33,9],[15,5,8,15],[16,8,20,10]]) +
          `<g class="model-sort">${parcels([[-21,10,8,13]])}</g>`;
      default:
        return '';
    }
  }
  const outfits = [
    ['#45638c','#263e5c','#563e30'],['#4d8f78','#365a63','#4b392f'],
    ['#426d96','#324a68','#442f35'],['#99699b','#56496a','#593926'],
    ['#d58648','#624c62','#513524'],['#5885a3','#3d5c74','#292d37'],
    ['#cb8052','#41646f','#5b3e31'],['#4c918d','#345d66','#544032'],
    ['#638c62','#3f6366','#453935'],['#d58f42','#3c5a6c','#514034']
  ];
  const peopleByStation = {
    1:[16,29,'point','sheet'], 2:[21,23,'desk','sheet'],
    3:[13,25,'desk','tablet'], 4:[14,21,'desk','tablet'],
    5:[4,25,'point','tablet'], 6:[23,25,'sort','folder'],
    7:[-24,24,'sort','box'], 8:[15,27,'sort','box'],
    9:[13,23,'sort','box']
  };
  function carriedObject(kind) {
    if(kind==='box'){
      return '<path d="M-1 0L6-3 13 0 7 3Z" fill="#ffdd9e"/><path d="M-1 0L7 3V11L-1 8Z" fill="#bf7946"/><path d="M7 3L13 0V8L7 11Z" fill="#e2a766"/><path d="M3-2L10 1.5V6.5" fill="none" stroke="#fff0cb" stroke-width="1.3"/>';
    }
    const tablet=kind==='tablet', folder=kind==='folder';
    return `<path d="M0-2L11-4 14 7 3 10Z" fill="${tablet?'#446481':folder?'#ffc565':'#fffdf7'}" stroke="#577187" stroke-width=".75"/><path d="M3 0L10-1.3M4 3L11 1.7M5 6L9 5.2" stroke="${tablet?'#c3eee7':'#6b8795'}" stroke-width=".85" stroke-linecap="round"/>`;
  }
  function figure(id, mode, cargo, person=0) {
    const [top,pants,hair]=outfits[(id+person-1)%outfits.length];
    const skin=(id+person)%3===0?'#c39376':'#efc8a9';
    const cap=id===7||id===9||id===8;
    return `<ellipse cx="0" cy="0" rx="11" ry="3" fill="#294765" opacity=".19"/>
      <g class="figure-body">
        <path class="figure-leg leg-far" d="M-2-12L-3-6-4-1" fill="none" stroke="${pants}" stroke-width="3.7" stroke-linecap="round"/>
        <path class="figure-leg leg-near" d="M3-12L4-6 7-1" fill="none" stroke="${pants}" stroke-width="4" stroke-linecap="round"/>
        <path d="M-6-21Q-5-26 0-25Q7-24 8-20L6-11Q0-8-6-12Z" fill="${top}"/>
        <path d="M-4-25L0-21 4-25" fill="#f3f5f2" opacity=".85"/>
        <rect x="-2" y="-27" width="5" height="4" rx="1" fill="${skin}"/>
        <circle cx="1" cy="-31" r="6.4" fill="${skin}"/>
        ${cap?'<path d="M-5-32Q-6-40 1-39Q8-39 8-33L12-32 10-30-5-31Z" fill="#e0a13d"/>':`<path d="M-5-30Q-8-36-3-38Q4-40 8-34L7-32 4-34-1-32-3-34-3-29Z" fill="${hair}"/>`}
        <circle cx="4.3" cy="-31" r=".7" fill="#3c423f"/>
        <path class="figure-far-arm" d="M5-21L9-17 13-21" fill="none" stroke="${top}" stroke-width="3.4" stroke-linecap="round"/>
        <g class="figure-arm ${mode}">
          <path d="M-3-21L1-16 8-19" fill="none" stroke="${top}" stroke-width="4.4" stroke-linecap="round"/>
          <circle cx="8" cy="-19" r="1.9" fill="${skin}"/>
          <g transform="translate(9,-24)">${carriedObject(cargo)}</g>
        </g>
      </g>`;
  }
  const crewSizes={1:2,2:4,3:5,4:3,5:7,6:8,7:11,8:6,9:9};
  const crewSpots=[
    [64,-8,-1],[-65,-9,1],[39,13,-1],[-47,12,1],[0,27,1],
    [83,-4,-1],[-82,-3,1],[-24,22,1],[25,23,-1],[50,-23,-1]
  ];
  function stationCrew(id, delivered) {
    const pose=peopleByStation[id];
    if(!pose)return '';
    const [x,y,mode,cargo]=pose, [px,py]=iso(x,y,9);
    const facing=[1,4,6,9].includes(id)?-1:1;
    const people=crewSpots.slice(0,crewSizes[id]-1).map(([x,y,direction],i)=>{
      const action=mode==='sort'?'sort':i%3===0?'point':'desk';
      return {x,y,direction,scale:i%2===0?.73:.66,action,cargo,person:i+1};
    });
    people.unshift({x:px,y:py,direction:facing,scale:.91,action:mode,cargo:id===2&&delivered?'box':cargo,person:0});
    const near=people.filter(p=>p.x<0).sort((a,b)=>a.y-b.y);
    const far=people.filter(p=>p.x>=0).sort((a,b)=>a.y-b.y);
    for(const a of near){
      if(!far.length)break;
      const b=far.shift();
      const distance=b.x-a.x;
      if(distance<29)continue;
      const move=Math.min(35,(distance-22)/2);
      const vertical=(b.y-a.y)*.35;
      a.walk={x:move,y:vertical,delay:(a.person%4)*120};
      b.walk={x:-move,y:-vertical,delay:a.walk.delay};
      a.direction=1;
      b.direction=-1;
    }
    return people.sort((a,b)=>a.y-b.y).map(p=>{
      const walk=p.walk;
      const style=walk?` style="--meet-x:${walk.x}px;--meet-y:${walk.y}px;--meet-delay:${walk.delay}ms"`:'';
      return `<g transform="translate(${p.x},${p.y})"><g class="crew-walk${walk?' has-partner':''}"${style}><g transform="scale(${p.direction*p.scale},${p.scale})"><g class="station-person ${p.action}" style="--crew-delay:${p.person*-190}ms">${figure(id,p.action,p.cargo,p.person)}</g></g></g></g>`;
    }).join('');
  }
  const headings=16;
  const vanViews=Array.from({length:headings},(_,index)=>orientedTruck(index));
  function orientedTruck(index) {
    const angle=index*2*Math.PI/headings,c=Math.cos(angle),s=Math.sin(angle);
    const viewX=c+s, viewY=c-s;
    const turn=([x,y,z])=>[x*c-y*s,x*s+y*c,z];
    const side=(points,color)=>surface(points.map(turn),color);
    const wheel=(x,y)=>dot(...turn([x,y,3]),4.6,'#354658')+dot(...turn([x,y,3]),1.75,'#bdc9d4');
    const parts=[];
    function block(x,y,z,w,d,height,colors) {
      const r=x+w,f=y+d,t=z+height, nearX=viewX>0?r:x, nearY=viewY>0?f:y;
      const shape=side([[x,nearY,z],[r,nearY,z],[r,nearY,t],[x,nearY,t]],colors[1])+
        side([[nearX,y,z],[nearX,f,z],[nearX,f,t],[nearX,y,t]],colors[2])+
        side([[x,y,t],[r,y,t],[r,f,t],[x,f,t]],colors[0]);
      parts.push({depth:viewX*(x+w/2)+viewY*(y+d/2),shape});
    }
    block(-29,-9,6,39,18,18,['#fffdf3','#caba9e','#e7d9bb']);
    block(10,-9,6,20,18,14,['#ffce77','#bf7942','#e1a355']);
    const nearY=viewY>0?9.25:-9.25;
    const nearX=30.25;
    const glass=side([[13,nearY,12],[25,nearY,12],[25,nearY,17],[13,nearY,17]],'#456d83')+
      (viewX>0?side([[nearX,-7,11],[nearX,7,11],[nearX,7,16],[nearX,-7,16]],'#507b92'):'');
    const tires=[-20,2,23].map(x=>wheel(x,nearY)).join('');
    const marker=dot(...turn([viewX>0?30.5:-29.5,nearY,8]),1.8,viewX>0?'#fff5b8':'#e4775d');
    return '<ellipse cx="0" cy="4" rx="26" ry="7" fill="#526b83" opacity=".18"/>'+
      parts.sort((a,b)=>a.depth-b.depth).map(p=>p.shape).join('')+glass+tires+marker;
  }
  function truckHeading(dx,dy) {
    const x=(dx/.866+dy/.43)/2,y=(dy/.43-dx/.866)/2;
    return (Math.round(Math.atan2(y,x)*headings/(2*Math.PI))+headings)%headings;
  }
  function scenery(id, delivered=false, active=false) {
    const palette=platformColors[id===0?'report':external.has(id)?'external':'inside'];
    const transform=active?'translate(0,-105) scale(1.18)':'translate(0,-86) scale(.93)';
    return `<g class="station-model${active?' island-expanded':''}" aria-hidden="true" transform="${transform}">
      ${surface([[-66,-51,-7],[69,-51,-7],[69,53,-7],[-66,53,-7]], '#d8e6e8')}
      ${solid(-65,-50,0,130,100,9,palette)}
      ${wire([[-63,46,9.5],[61,46,9.5]],'currentColor',2)}
      ${station(id)}
      ${stationCrew(id,delivered)}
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
  const connectionKey = (a,b) => a<b?`${a}-${b}`:`${b}-${a}`;
  function route(from,to,expanded){
    const left=(id,dy=0)=>[points[id][0]-halfWidth,points[id][1]+dy];
    const right=(id,dy=0)=>[points[id][0]+halfWidth,points[id][1]+dy];
    const top=(id,dx=0)=>[points[id][0]+dx,points[id][1]+cardTop];
    const bottom=(id,dx=0)=>[points[id][0]+dx,points[id][1]+(expanded.has(id)?expandedBottom:39)];
    const key=connectionKey(from,to);
    // Connect through the gaps between the expanded islands as well as their cards.
    const paths={
      '1-2':()=>[right(1),left(2)],
      '2-3':()=>[right(2),left(3)],
      '3-5':()=>[left(3,27),[570,307],[570,601],right(5,16)],
      '5-6':()=>[right(5),left(6)],
      '4-6':()=>[left(4,22),[867,302],[867,562],right(6,-23)],
      '6-7':()=>[right(6),left(7,-14)],
      '6-8':()=>[right(6,29),[900,614],[900,412],left(8,5)],
      '3-6':()=>[right(3,-16),[852,264],[852,577],right(6,-8)],
      '3-4':()=>[right(3),left(4)],
      '3-7':()=>[right(3,27),[836,307],[836,576],left(7,-23)],
      '3-8':()=>[right(3,-23),[886,257],[886,397],left(8,-10)],
      '7-9':()=>[bottom(7,-70),[966,718],[236,718],bottom(9,72)],
      '8-9':()=>[right(8,22),[1446,429],[1446,766],[90,766],bottom(9,-74)],
      '2-8':()=>[left(2,-15),[300,265],[300,18],[1454,18],[1454,407],right(8)],
      '0-8':()=>[top(0),bottom(8)]
    };
    const [x]=points[from], [target]=points[to];
    if(!paths[key])return rounded(x<target?[right(from),left(to)]:[left(from),right(to)]);
    const vertices=paths[key]();
    return rounded(from<to?vertices:vertices.reverse(),key==='2-8'?10:12);
  }
  function summary(a,o,truckOut) {
    return ({1:'Поздравить партнёров',2:o.quantity?`${o.quantity} шт. · резерв ${o.reserve}`:'Рассчитать тираж',
      3:o.paid?`Оплачено ${o.paid.toLocaleString('ru-RU')} ₽`:'Лимит, оплата и договоры',
      4:o.version?`Макет ${o.design} · ${o.version}`:'КП и макет',
      5:o.marketing_approved?'Макет утверждён':'Заявка и согласование',
      6:o.number?'Заказ передан в производство':'Собрать КП и оформить заказ',
      7:o.boxes?`${o.quantity} шт. · ${o.boxes} коробок`:'КП, выпуск и упаковка',
      8:truckOut?'Грузовик в пути':o.delivered?`Доставлено ${o.delivered} партнёрам`:'КП, доставка и отчёт',
      9:o.accepted?`Принято ${o.accepted} шт.`:'Передать партию логистике'})[a.id];
  }
  let activeGame=null, seen=new Set(), movers=[], snapshot=null, previousFrame=performance.now();
  let finishPaused=false;
  const ns='http://www.w3.org/2000/svg';
  const isDelivery = e => e.step===14 && e.data.from===8 && e.data.to===2;
  const isReport = e => e.step===14 && e.data.from===8 && e.data.to===0;
  function makeMover(e){
    if(reducedMotion.matches)return;
    const layer=$('#motion-layer');
    const route=routePaths.get(`${e.data.from}-${e.data.to}`);
    if(!layer||!route)return;
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',route);
    path.setAttribute('visibility','hidden');
    layer.appendChild(path);
    const person=document.createElementNS(ns,'g');
    const delivery=isDelivery(e);
    person.setAttribute('class', delivery?'running-agent delivery-vehicle':'running-agent walking-courier');
    person.innerHTML=delivery
      ? '<g class="vehicle-model"></g>'
      : `<g class="courier-model">${figure(e.data.from,'walk',e.step===12||e.step===13?'box':'sheet')}</g>`;
    layer.appendChild(person);
    const dependency=isReport(e)?movers.find(m=>m.delivery):null;
    const m={event:e,path,person,delivery,dependency,length:path.getTotalLength(),progress:0,heading:null,
      model:person.querySelector(delivery?'.vehicle-model':'.courier-model'),
      body:person.querySelector('.figure-body'),farLeg:person.querySelector('.leg-far'),nearLeg:person.querySelector('.leg-near')};
    person.style.display=dependency?'none':'';
    placeMover(m);
    movers.push(m);
  }
  function placeMover(m){
    const distance=m.length*Math.min(1,m.progress);
    const p=m.path.getPointAtLength(distance);
    const before=m.path.getPointAtLength(Math.max(0,distance-2));
    const after=m.path.getPointAtLength(Math.min(m.length,distance+2));
    const dx=after.x-before.x,dy=after.y-before.y;
    m.person.setAttribute('transform',`translate(${p.x},${p.y})`);
    if(m.delivery){
      const heading=truckHeading(dx,dy);
      if(heading!==m.heading){
        m.heading=heading;
        m.model.innerHTML=vanViews[heading];
      }
      return;
    }
    const facing=Math.abs(dx)>.15?Math.sign(dx):(m.heading??1);
    m.heading=facing;
    m.model.setAttribute('transform',`scale(${1.08*facing},1.08)`);
    const stride=m.progress<1?Math.sin(distance/5)*6:0;
    m.body.setAttribute('transform',`translate(0,${-Math.abs(stride)*.3})`);
    m.farLeg.setAttribute('d',`M-2-12 L${-3+stride*.6} -6 L${-4+stride} -1`);
    m.nearLeg.setAttribute('d',`M3-12 L${4-stride*.6} -6 L${7-stride} -1`);
  }
  function animate(now){
    const delta=Math.min(100,now-previousFrame);previousFrame=now;
    const paused=finishPaused||(snapshot&&!snapshot.running&&!snapshot.complete);
    let relayout=false;
    for(const m of [...movers]){
      if(m.dependency&&m.dependency.progress<1)continue;
      m.person.style.display='';
      const speed=snapshot.config.speed;
      const duration=m.delivery?Math.max(1000,8600/speed):Math.max(780,(2800+Math.min(2600,m.length*4))/speed);
      if(reducedMotion.matches)m.progress=1;
      else if(!paused)m.progress+=delta/duration;
      placeMover(m);
      if(m.progress>=1){
        m.path.remove();m.person.remove();
        movers=movers.filter(x=>x!==m);
        relayout=true;
      }
    }
    if(relayout&&snapshot)graph(snapshot);
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
  function graph(s) {
    const sent=s.events.filter(e=>e.kind==='transfer');
    if(activeGame!==s.id){activeGame=s.id;selectedStep=null;finishPaused=false;seen=new Set(s.events.map(e=>e.id));movers=[];if($('#motion-layer'))$('#motion-layer').innerHTML=''}
    const live = selectedStep === null;
    const relevant = e => live || e.step === selectedStep;
    const unseen=sent.filter(e=>relevant(e)&&!seen.has(e.id));
    const links=new Map();
    for(const step of s.steps)for(const route of step.routes){
      const key=connectionKey(route.from,route.to);
      if(!links.has(key))links.set(key,route);
    }
    const workers=new Set(s.agents.filter(a=>['working','approval'].includes(a.status)).map(a=>a.id));
    const involved=new Set(workers);
    const truckOut=!reducedMotion.matches&&(unseen.some(isDelivery)||movers.some(m=>m.delivery));
    const finalTransfer=!reducedMotion.matches&&(unseen.some(isReport)||movers.some(m=>isReport(m.event)));
    const delivered=s.complete&&!truckOut;
    const reportReady=delivered&&!finalTransfer;
    const inTransit=new Set();
    if(!reducedMotion.matches){
      for(const e of [...movers.map(m=>m.event),...unseen]){
        if(isReport(e)&&truckOut)continue;
        inTransit.add(connectionKey(e.data.from,e.data.to));
        involved.add(e.data.from);
        involved.add(e.data.to);
        workers.add(e.data.from);
      }
    }
    const mapMode=finishPaused||(s.started&&!s.running&&!s.complete)?' scene-paused':'';
    let svg=`<svg class="process-svg${mapMode}" viewBox="0 0 ${board.width} ${board.height}" role="group" aria-label="Карта компании и внешних подрядчиков"><defs>
      <pattern id="floor-grid" width="94" height="48" patternUnits="userSpaceOnUse"><path d="M0 24L47 0 94 24 47 48Z" fill="none" stroke="#c7d9de" stroke-width="1"/></pattern>
      <radialGradient id="floor-color" cx="52%" cy="35%" r="74%"><stop stop-color="#fcfefe"/><stop offset="1" stop-color="#edf3f5"/></radialGradient>
    </defs><g aria-hidden="true">
      <rect width="${board.width}" height="${board.height}" fill="url(#floor-color)"/>
      <rect width="${board.width}" height="795" fill="url(#floor-grid)" opacity=".55"/>
      <rect class="zone-bg zone-bg-inside" x="24" y="24" width="810" height="727" rx="24"/>
      <rect class="zone-bg zone-bg-external" x="898" y="24" width="558" height="745" rx="24"/>
      <circle class="zone-chip inside" cx="58" cy="63" r="6"/>
      <text class="zone-title inside" x="77" y="69">Отделы компании</text>
      <circle class="zone-chip external" cx="932" cy="63" r="6"/>
      <text class="zone-title external" x="951" y="69">Внешние подрядчики</text>
    </g>`;

    routePaths=new Map();
    for(const [key,{from,to}] of links){
      const path=route(from,to,involved);
      routePaths.set(`${from}-${to}`,path);
      routePaths.set(`${to}-${from}`,route(to,from,involved));
      const road=key==='2-8';
      if(road)svg+=`<path class="delivery-road" d="${path}" aria-hidden="true"/>`;
      const kind=external.has(from)||external.has(to)?' cross-link':' inside-link';
      svg+=`<path id="edge-${key}" d="${path}" data-from="${from}" data-to="${to}" class="flow-edge${kind}${inTransit.has(key)?' sent':''}" aria-hidden="true"/>`;
    }
    const compactStatus={waiting:'Ожидает',ready:'Ваш ход',working:'Работает',approval:'Нужно решение',done:'Готово'};
    for(const a of s.agents){
      const [x,y]=points[a.id],expanded=involved.has(a.id);
      const label=h(a.name);
      const outgoing=sent.findLast(e=>e.data.from===a.id);
      const dialogue=s.events.findLast(e=>e.kind==='dialogue'&&e.table===a.id&&(s.mode!=='live'||e.step===s.step));
      const note=a.status==='approval'?['Решение капитана','Подтвердите оплату и оформление договоров.']:a.status==='working'?['Работа помощника',dialogue?.text??a.task]:['Передача результата',outgoing?.data.label??a.task];
      const active=workers.has(a.id), zone=external.has(a.id)?'external':'inside';
      svg+=`<g class="flow-node agent ${zone} ${a.status} ${expanded?'expanded':'collapsed'} ${active?'island-working':''} ${a.id===8&&(truckOut||delivered)?'truck-out':''}" data-agent="${a.id}" data-zone="${zone}" tabindex="0" role="button" aria-label="Стол ${a.id}: ${h(a.name)}, ${zone==='external'?'внешний подрядчик':'отдел компании'}, в команде ${crewSizes[a.id]}, ${status[a.status]}" transform="translate(${x},${y})">
        ${scenery(a.id,delivered,active)}
        <rect class="node-card" x="-96" y="-39" width="192" height="${expanded?146:78}" rx="13"/>
        <text class="node-number" x="80" y="-19">${String(a.id).padStart(2,'0')}</text>
        <text class="node-name" x="-80" y="-15">${label}</text>
        <circle class="station-status-dot" cx="-75" cy="3" r="3.5"/>
        <text class="node-status" x="-65" y="7">${h(compactStatus[a.status])}</text>
        <text class="node-summary" x="-80" y="26">${h(summary(a,s.order,truckOut))}</text>
        ${expanded?`<path class="map-card-divider" d="M-80 37H80"/><foreignObject x="-82" y="46" width="164" height="52"><div xmlns="http://www.w3.org/1999/xhtml" class="map-explanation"><b>${h(note[0])}</b><span>${h(note[1])}</span></div></foreignObject>`:''}</g>`;
    }
    svg+=`<g class="map-finish ${reportReady?'complete':''}" transform="translate(${points[0].join(',')})"><rect class="node-card" x="-96" y="-39" width="192" height="78" rx="13"/><circle cx="-73" cy="-2" r="11"/><text class="finish-icon" x="-73" y="3">${reportReady?'✓':'◇'}</text><text x="-53" y="-8" class="finish-title">Отчёт о доставке</text><text x="-53" y="15" class="finish-detail">${reportReady?s.order.delivered+' партнёров · резерв '+s.order.reserve:delivered?'Отчёт передают':'Ожидает доставку'}</text></g>`;
    svg+='</svg>';
    if(!$('#map-base'))$('#process-map').innerHTML=`<div id="map-base"></div><svg id="motion-layer" class="motion-layer" viewBox="0 0 ${board.width} ${board.height}" aria-hidden="true"></svg>`;
    $('#map-base').innerHTML=svg;snapshot=s;
    for(const m of movers){const r=routePaths.get(`${m.event.data.from}-${m.event.data.to}`);if(r){m.path.setAttribute('d',r);m.length=m.path.getTotalLength()}}
    const outgoing=[...unseen.filter(isDelivery),...unseen.filter(e=>!isDelivery(e))];
    for(const e of outgoing)makeMover(e);
    renderTransfers(s,sent.filter(relevant));
    for(const e of s.events)seen.add(e.id);
    updateMetrics(s,delivered,reportReady);
    updatePauseButton(s);
  }
  function renderTransfers(s,transfers){
    const moving=new Map(movers.map(m=>[m.event.id,m]));
    const recent=transfers.filter(e=>{
      const active=moving.get(e.id);
      return !active?.dependency||active.dependency.progress>=1;
    }).slice(-3);
    const markup=recent.map(e=>{
      const active=moving.has(e.id), label=active&&isDelivery(e)?'Доставка в пути':e.data.label;
      return `<li class="transfer-card${active?' transfer-moving':''}">
        <span class="transfer-step">Шаг ${e.step}${active?' · В пути':''}</span>
        <strong>${h(name(s,e.data.from))} <span aria-label="передаёт">→</span> ${h(name(s,e.data.to))}</strong>
        <span class="transfer-result">${h(label)}</span>
      </li>`;
    }).join('') || '<li class="transfer-empty">Здесь появятся документы, партия и отчёт по мере передачи.</li>';
    const list=$('#transfer-cards');
    if(list.innerHTML!==markup)list.innerHTML=markup;
  }
  function conversation(e,s){
    const from=e.data?.from??e.table??0;
    const to=e.data?.to??null;
    const kind=e.kind==='transfer'?'ПЕРЕДАЧА РЕЗУЛЬТАТА':e.kind==='dialogue'?'РАБОТА АГЕНТА':e.kind==='ingress'?'ВХОДЯЩИЙ ЗАПРОС':e.data?.synthetic?'ЭМУЛЯЦИЯ РЕШЕНИЯ':'РЕШЕНИЕ ЧЕЛОВЕКА';
    return `<article class="agent-message-row ${e.kind}"><div class="speaker-badge">${from===0?'Ч':String(from).padStart(2,'0')}</div><div class="message-content"><div class="message-route"><b>${h(name(s,from))}</b>${to!==null?`<span>→</span><b>${h(name(s,to))}</b>`:''}<time>${new Date(e.time*1000).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</time></div><p>${h(e.text)}</p><span class="message-kind">${e.step?`ШАГ ${e.step} · `:''}${kind}${s.mode==='live'?'':' · СИНТЕТИКА'}</span></div></article>`;
  }
  function updateMetrics(s,delivered,reportReady){
    const completed=reportReady?s.steps.length:s.step-1;
    $('#map-progress').value=completed;
    $('#map-progress').max=s.steps.length;
    $('#map-progress-count').textContent=`${completed} / ${s.steps.length}`;
    const order=s.order;
    $('#map-quantity').textContent=Number.isFinite(order.quantity)?`${order.quantity} шт.`:'—';
    $('#map-quote-count').textContent=`${s.events.filter(e=>e.kind==='transfer'&&e.step===6).length} / 3`;
    $('#map-delivered').textContent=delivered?`${order.delivered} компаний`:s.complete?'В пути':'—';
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
    else $('#now-doing').innerHTML=`<span class="live-dot"></span><div><b id="game-status">${!s.started?(s.mode==='live'?'Готовность к запуску':'Начните с задачи человека'):!s.running?'Прогон на паузе':gate?'Решение ведущего':active.length?active.map(a=>a.name).join(' + '):'Ожидание поручения'}</b><span>${!s.started?(s.mode==='live'?'Общий пуск доступен после подключения девяти столов.':'Откройте GigaCoWork своего стола или запустите пример совместной работы.'):s.paused_reason?h(s.paused_reason):gate?(s.config.auto_approve?'В этом автопоказе решение капитана воспроизводится по сценарию.':'Подтвердите оплату и заключение договоров.'):active.length?s.steps[s.step-1].title:'Все результаты и сообщения сохраняются в журнале.'}</span></div>`;
    if(gate&&(s.mode!=='live'||s.operator))$('#now-doing').insertAdjacentHTML('beforeend',`<button data-scene-approve class="button primary-button" ${s.order.total>s.config.budget||(s.mode==='live'&&!s.running)?'disabled':''}>${s.order.total>s.config.budget?'Лимит превышен':`Согласовать ${s.order.total.toLocaleString('ru-RU')} ₽`}</button>`);
    const messages=s.events.filter(e=>['transfer','dialogue','human','ingress'].includes(e.kind));
    $('#conversation-preview').innerHTML=messages.slice(-3).map(e=>conversation(e,s)).join('')||'<div class="empty">После запуска здесь появятся сообщения между столами.</div>';
    const filter=$('#conversation-filter');
    if(filter.options.length===1)filter.innerHTML+=[0,...s.agents.map(a=>a.id)].map(n=>`<option value="${n}">${h(name(s,n))}</option>`).join('');
    const value=filter.value;
    $('#conversation-list').innerHTML=messages.filter(e=>value==='all'||e.table===Number(value)||e.data?.from===Number(value)||e.data?.to===Number(value)).map(e=>conversation(e,s)).join('')||'<div class="empty">Пока нет сообщений. Запустите игру или выберите другой стол.</div>';
    document.querySelectorAll('[data-speed]').forEach(el=>el.classList.toggle('active',Number(el.dataset.speed)===s.config.speed));
    if(s.mode!=='live')$('#quick-demo').textContent=s.complete?'↺ Повторить автопрогон':s.started?'↺ Повторить совместную работу':'▶ Показать совместную работу';
  }
  function updatePauseButton(s){
    const pause=$('#flow-pause');
    const hasFinishMotion=s.complete&&movers.length>0;
    if(s.complete&&!hasFinishMotion)finishPaused=false;
    pause.disabled=!s.started||(s.complete&&!hasFinishMotion);
    pause.textContent=s.running||(hasFinishMotion&&!finishPaused)?'Ⅱ Пауза':'▶ Продолжить';
  }
  function toggleFinishPause(){
    if(!snapshot?.complete||!movers.length)return false;
    finishPaused=!finishPaused;
    graph(snapshot);
    return true;
  }
  $('#map-step').addEventListener('change',e=>{
    selectedStep=e.target.value?Number(e.target.value):null;
    for(const m of movers){m.path.remove();m.person.remove()}
    movers=[];
    finishPaused=false;
    if(snapshot)render(snapshot);
  });
  return {render,toggleFinishPause};
})();
