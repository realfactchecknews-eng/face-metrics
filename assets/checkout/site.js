// Production UI. No development routes, balances or client-side payment confirmations.
window.FRCheckout=(()=>{
 const $=id=>document.getElementById(id);
 const tr=(ru,en)=>lang()==='ru'?ru:en;
 // Count exposure once per UTC day and tab. Invoice outcomes count attempts, including retries.
 const counted=new Set(),watched=new Map();
 let observer;
 function track(pack,step,method='',meta){
  try{
   const token=getAccount()?.token;
   if(!token)return;
   if(['seen','pick','shown'].includes(step)){
    const key=['fr-pay',new Date().toISOString().slice(0,10),pack,step,method].join(':');
    if(counted.has(key))return;
    try{if(sessionStorage.getItem(key))return;sessionStorage.setItem(key,'1')}catch{}
    counted.add(key);
   }
   const payload=JSON.stringify({token,pack,step,method,...(meta||{})});
   fetch(WORKER_URL+'/checkout-event',{method:'POST',body:payload,keepalive:true,credentials:'omit',redirect:'error'}).catch(()=>{});
  }catch{}
 }
 function watch(node,pack,method=''){
  try{
   if(!window.IntersectionObserver)return;
   if(!observer){
    observer=new IntersectionObserver(entries=>{
     for(const e of entries){
      const el=e.target,meta=watched.get(el);
      if(!meta||!el.isConnected){observer.unobserve(el);watched.delete(el);continue}
      if(document.hidden||!e.isIntersecting||e.intersectionRatio<0.5)continue;
      observer.unobserve(el);watched.delete(el);
      for(const event of meta){
       track(...event);
       if(event[0]==='pro'&&!event[2])fmStep(el.closest('#frProDetails')?'pro_up_seen':'pro_seen');
      }
      if(el.closest('#teaserUpsell,#tzBar'))fmStep('offer_seen');
     }
    },{threshold:0.5});
    document.addEventListener('visibilitychange',()=>{
     if(!document.hidden)for(const el of watched.keys()){observer.unobserve(el);observer.observe(el)}
    });
   }
   for(const el of watched.keys())if(!el.isConnected){observer.unobserve(el);watched.delete(el)}
   if(!watched.has(node))watched.set(node,[]);
   watched.get(node).push([pack,method?'shown':'seen',method]);observer.observe(node);
  }catch{}
 }
 function outcome(pack,m,d,meta){
  if(meta&&['pending','missing','closed','paid','status_unknown','unavailable','changed'].includes(d?.error)){
   track(pack,d.error,m,meta);return
  }
  if(meta&&d?.recovered)track(pack,'recovered',m);
  const code=d?.error;
  track(pack,code==='price_changed'?'price':code==='auth'||code==='guest'?'access':code==='invoice'?'provider':code||!d?.link?'invalid':'invoice',m,meta);
 }
 function enable(){
  if($('frCheckoutStyles'))return;
  const css=document.createElement('link');
  css.rel='stylesheet';css.id='frCheckoutStyles';css.href='assets/checkout/site.css?v=5';
  document.head.append(css);
  $('buyWallet').textContent=tr('Тарифы','Plans');
 }
 function button(parent,text,amount,fn,cls='link'){
  const b=document.createElement('button');b.type='button';b.className='fr-btn '+cls;
  b.textContent=text;
  if(amount){const strong=document.createElement('strong');strong.textContent=amount;b.append(strong)}
  b.onclick=()=>fn(b);parent.append(b);return b
 }
 function perAnalysis(total,count,unit){
  const n=total/count;
  const amount=n.toLocaleString(lang()==='ru'?'ru-RU':'en-US',{minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2})+unit;
  return tr('По '+amount+' за анализ',amount+' per analysis')
 }
 function plans({st,actions,title,sub,home,shown,avail,price,choose,balance,guest,paid,teaser,openPacks}){
  enable();
  const unit=m=>m==='stars'?' ★':' ₽';
  const cost=(id,m=shown)=>price(id,st.packs[id],m)+unit(m);
  const name=id=>id==='p1'?tr('Полный разбор','Full report'):tr(st.packs[id].label,st.packs[id].labelEn);
  function page(h,s=''){actions.replaceChildren();title.textContent=h;sub.textContent=s;$('paywall').scrollTop=0}
  function plan(id,cls){
   if(!st.packs[id])return;
   const b=button(actions,name(id),cost(id),()=>choose(id),cls);
   if(id==='p5'||(id==='p1'&&(!teaser||openPacks))){
    b.classList.add('fr-plan');
    const copy=document.createElement('span');
    copy.append(b.firstChild);b.prepend(copy);
    if(id==='p5'){
     const rate=document.createElement('span');rate.className='fr-rate';
     rate.textContent=perAnalysis(price(id,st.packs[id],shown),5,unit(shown));
     b.append(rate)
    }
    const note=document.createElement('span');note.className='fr-benefit';
    note.textContent=id==='p5'
     ?tr('Попробуй разные ракурсы и причёски. Выбери свой лучший снимок.','Try different angles and hairstyles. Pick your favorite photo.')
     :tr('Оценки по 8 категориям и советы для одного фото.','Scores in 8 categories and tips for one photo.');
    b.append(note)
   }
   watch(b,id)
  }
  function more(){
   page(tr('Пакеты и Pro','Packs and Pro'));plan('p5','main');plan('p1','alt');
   if(st.packs.pro&&window.FMPro)watch(button(actions,tr('Pro · измерения и PDF','Pro · measurements and PDF'),cost('pro'),()=>choose('pro'),'alt'),'pro');
   if(st.packs.pro&&window.FMPro?.example&&lang()==='ru')button(actions,'Пример Pro','',proExampleFn());
   button(actions,t('pwBack'),'',openPacks?()=>$('pwClose').click():home)
  }
  if(teaser&&openPacks){more();return}
  if(teaser){
   page(tr('Полный разбор','Full report'),tr('Ещё 6 оценок с пояснениями и 8–9 личных рекомендаций','6 more scores with explanations and 8–9 tips'));
   if(st.credits||st.unlimUntil>Date.now())button(actions,tr('Открыть с баланса','Use balance'),st.unlimUntil>Date.now()?'∞':String(st.credits),balance,'main');
   else plan('p1','main');
   button(actions,tr('Пакеты и Pro','Packs and Pro'),'',more)
  }else{
   page(tr('Выбери пакет','Choose a plan'));
   const first=st.singles7?'p5':'p1';plan(first,'main');plan(first==='p1'?'p5':'p1','alt');
   if(!st.guest)button(actions,tr('Безлимиты','Unlimited plans'),'',()=>{
    page(tr('Безлимиты','Unlimited plans'));['h1','d1','m1'].forEach(id=>plan(id,'alt'));button(actions,t('pwBack'),'',home)
   });
   else {
     const back=button(actions,t('gpFreeShort').replace(TG_IC,'').trim(),'',guest);
     back.insertAdjacentHTML('afterbegin',TG_IC+' ');
   }
  }
  paid()
 }
 function methods({actions,title,sub,id,st,avail,price,buy,back,paid}){
  enable();actions.replaceChildren();
  title.textContent=tr('Способ оплаты','Payment method');sub.textContent=tr(st.packs[id].label,st.packs[id].labelEn);
  function row(m,i){
   const sum=price(id,st.packs[id],m);
   const names={rub:tr('Картой','Card'),sbp:tr('СБП','SBP'),crypto:tr('Криптовалюта','Crypto'),stars:'Telegram Stars'};
   const b=button(actions,names[m],sum+(m==='stars'?' ★':' ₽'),b=>buy(id,b,m,sum),i?'alt':'main');
   watch(b,id,m);
   const path={rub:'M3 5h18v14H3z M3 10h18 M7 15h3',sbp:'M3 8h17l-4-4 M21 16H4l4 4',stars:'M12 2l3 6.5 7 1-5 5 1.2 7-6.2-3.4-6.2 3.4 1.2-7-5-5 7-1z',crypto:'M4 6h16v14H4z M4 6l13-4 M20 11h-6v4h6'}[m];
   b.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+path+'"/></svg>')
  }
  function show(all){
   actions.replaceChildren();avail.slice(0,all?undefined:2).forEach(row);
   if(!all&&avail.length>2)button(actions,tr('Другие способы','Other methods'),'',()=>show(true));
   if(back)button(actions,t('pwBack'),'',back);
   paid();
   if(avail.includes('rub')||avail.includes('sbp')){
    const d=document.createElement('details'),h=document.createElement('summary');h.textContent=tr('Оплата и помощь','Payment and help');d.append(h,document.createTextNode(t('pwTrust')));actions.append(d)
   }
  }
  show(false)
 }
 let dispose;
 function clear(){dispose?.();dispose=null}
 function open(id){
  clear();if(!id||!getAccount())return;
  const panel=document.createElement('section');panel.id='frExtra';panel.className='fr-panel';panel.hidden=true;
  $('pillarsBlock').after(panel);
  const token=getAccount().token;
  let timer,poll,dead=false,busy=false;
  const refresh=()=>{if(!document.hidden&&!dead)request('status')};
  dispose=()=>{dead=true;clearInterval(timer);clearTimeout(poll);document.removeEventListener('visibilitychange',refresh);panel.remove()};
  function render(q,now){
   clearInterval(timer);clearTimeout(poll);panel.replaceChildren();
   if(!q){clear();return}
   enable();panel.hidden=false;
   const h=document.createElement('h2');h.textContent=tr('Ещё 4 анализа','4 more analyses');panel.append(h);
   const desc=document.createElement('p');panel.append(desc);
   const cash=n=>n+(q.currency==='XTR'?' ★':' ₽');
   const pay=(txt,fn,cls)=>button(panel,txt,cash(q.due),fn,cls);
   if(q.state==='paid'){
    h.textContent=tr('Начислено 4 анализа','4 analyses added');refreshAccount();
    button(panel,tr('Следующий анализ','Next analysis'),'',()=>$('resetBtn').click(),'alt');return
   }
   if(q.state==='pending'){
    h.textContent=tr('Проверяем оплату','Checking payment');
    desc.textContent=tr('Если уже оплатил, повторно платить не нужно.','Already paid? Do not pay again.');
    if(q.link)pay(tr('Открыть счёт','Open invoice'),()=>follow(q.link),'alt');
    button(panel,tr('Проверить статус','Check status'),'',refresh);
    if(!document.hidden)poll=setTimeout(refresh,10000);return
   }
   const end=performance.now()+q.until-now;
   const time=document.createElement('time');time.className='fr-time';h.append(time);
   const tick=()=>{
    const n=Math.ceil((end-performance.now())/1000);
    if(n<=0){clearInterval(timer);if(!busy)clear();return}
    time.textContent=String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
   };timer=setInterval(tick,250);tick();
   desc.textContent=tr('А если сменить ракурс, свет или причёску? Попробуй ещё 4 фото и выбери лучшее.','Try a different angle, lighting or hairstyle. Pick your favorite from 4 more photos.');
   const breakdown=document.createElement('div');breakdown.className='fr-up-cost';
   const rate=document.createElement('b'),credit=document.createElement('span');
   rate.textContent=perAnalysis(q.due,4,q.currency==='XTR'?' ★':' ₽');
   credit.textContent=tr('За пакет из 5 уже оплачено '+cash(q.paid)+' из '+cash(q.total)+'.',cash(q.paid)+' of '+cash(q.total)+' paid toward the 5-pack.');
   breakdown.append(rate,credit);panel.append(breakdown);
   const extra=pay(tr('Доплатить за 4','Add 4 more'),b=>{
    track('upgrade5','pick');b.remove();q.methods.forEach((m,i)=>watch(pay(m==='stars'?'Telegram Stars':m==='rub'?tr('Картой','Card'):tr('СБП','SBP'),()=>request('buy',m,q.due),i?'alt':'main'),'upgrade5',m))
   },'main');watch(extra,'upgrade5')
  }
  function follow(link){
   if(!/^https:\/\//.test(link))return;
   const w=tgMini();
   if(w&&w.openInvoice&&link.startsWith('https://t.me/'))w.openInvoice(link,status=>{if(['cancelled','failed'].includes(status))track('upgrade5',status,'stars');refresh()});
   else if(w&&w.openLink)w.openLink(link);
   else location.assign(link)
  }
  async function request(action,method,expectedAmount){
   if(busy||dead||getAccount()?.token!==token)return;
   busy=true;
   let waiting=action==='buy';
   if(waiting)track('upgrade5','attempt',method);
   try{
    const res=await fetch(WORKER_URL+'/upgrade5',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,id,action,method,expectedAmount,lang:lang()})});
    const d=await res.json();if(dead||getAccount()?.token!==token)return;
    if(waiting){
     waiting=false;
     if(!d.error&&!d.offer)track('upgrade5','expired',method);
     else outcome('upgrade5',method,d.error?d:{link:d.offer?.method===method&&d.offer.link});
    }
    if(d.error)throw Error(d.error);
    render(d.offer,d.serverNow);
    if(action==='buy'&&d.offer?.link&&d.offer.method===method)follow(d.offer.link)
   }catch{
    if(waiting)track('upgrade5','network',method);
    if(!dead){clearInterval(timer);panel.replaceChildren();panel.hidden=false;button(panel,tr('Повторить проверку','Retry'),'',()=>request('open'),'alt')}
   }finally{busy=false}
  }
  document.addEventListener('visibilitychange',refresh);request('open')
 }
 function proPrice(data){
   const pack=data.packs?.pro;
   if(!pack||!data.methods?.length)return null;
   const m=(tgMini()?['stars','rub','sbp','crypto']:['rub','sbp','stars','crypto']).find(k=>data.methods.includes(k));
   if(!m)return null;
   const raw=m==='stars'?pack.stars:m==='crypto'?pack.rub:pack.lavaRub||pack.rub;
   return offerPrice(raw,data.proPct||0,m)+(m==='stars'?' ★':' ₽');
 }
 function proBox(){
   const box=document.createElement('section');box.className='fr-pro-preview';
   box.innerHTML='<div class="fr-pro-head"><svg aria-hidden="true" viewBox="0 0 48 58" fill="none" stroke="currentColor" stroke-linejoin="round"><path d="M13 4h30v44H13z" opacity=".4"/><rect x="5" y="10" width="32" height="44" rx="3" fill="#201d17"/><path d="M11 26l3-8 7-3 7 3 3 8-3 9-7 5-7-5zM14 18l7 14 7-14M11 26h20M21 15v25M11 45h20M11 49h12"/></svg><h3></h3></div><p></p>';
   return box
 }
 function paidPro(st,choose){
  const price=proPrice(st);
  if(!price||st.proLeft>0)return;
  enable();
  const box=proBox();box.id='frProDetails';
  box.querySelector('h3').textContent=tr('Pro для этого фото','Pro for this photo');
  box.querySelector('p').textContent=tr('Изучи пропорции на 3D-модели лица и сохрани личный план в PDF.','Explore your proportions on a 3D face model and save your personal plan as a PDF.');
  const buy=button(box,tr('Выбрать Pro','Choose Pro'),price,choose,'alt');
  if(FMPro.example&&lang()==='ru')button(box,'Посмотреть пример Pro','',proExampleFn());
  $('aiRecs').after(box);
  watch(buy,'pro')
 }
 function sampleReport(){
  const ru=lang()==='ru';
  const dialog=document.createElement('dialog');dialog.id='frStandardSample';
  dialog.setAttribute('aria-labelledby','frSampleTitle');
  const add=(parent,tag,text)=>{
   const el=document.createElement(tag);el.textContent=text;parent.append(el);return el
  };
  const top=add(dialog,'header','');
  add(top,'b',tr('Пример полного разбора','Sample full report')).id='frSampleTitle';
  const close=add(top,'button','×');close.type='button';close.setAttribute('aria-label',tr('Закрыть','Close'));close.onclick=()=>dialog.close();
  add(dialog,'p',tr('Учебный пример на условных данных. Твой результат остаётся на странице.','Illustrative data. Your own result stays on the page.'));
  const rows=ru?[
   ['Гармония','Трети лица близки по высоте. Пропорции выглядят сбалансированно.'],
   ['Джоулайн и скулы','Линия челюсти плавная, переход к скулам мягкий.'],
   ['Маскулинность','Надбровные дуги и подбородок умеренно выражены.'],
   ['Симметрия','Брови почти на одном уровне. Небольшой наклон головы влияет на сравнение.'],
   ['Глаза','Тень от чёлки частично скрывает верхнее веко.'],
   ['Губы','Нижняя губа чуть полнее верхней.'],
   ['Нос','Основание носа по ширине близко к расстоянию между внутренними уголками глаз.'],
   ['Уши','Уши прилегают к голове, контур почти скрыт волосами.']
  ]:[
   ['Harmony','The three facial thirds are similar in height.'],
   ['Jawline and cheekbones','A soft jaw contour blends into the cheeks.'],
   ['Masculinity','The brow ridge and chin are moderately defined.'],
   ['Symmetry','The brows are nearly level. A slight tilt affects the comparison.'],
   ['Eyes','The fringe casts a shadow over the upper lids.'],
   ['Lips','The lower lip is slightly fuller.'],
   ['Nose','The nose base is close in width to the space between the inner eye corners.'],
   ['Ears','The ears sit close to the head and are partly covered by hair.']
  ];
  const scores=[5.4,4.7,5,5.6,4.8,5.2,5.2,5];
  const overall=scoreFromValues({HARMONY:5.4,ANGULARITY:4.7,DIMORPHISM:5,SYMMETRY:5.6,EYES:4.8,MOUTH:5.2,NOSE:5.2,EARS:5});
  add(dialog,'h3',overall.toFixed(1)+' / 8 PSL · '+pslTier(overall).label);
  rows.forEach(([name,desc],i)=>{
   const row=add(dialog,'section','');
   add(row,'b',name+' · '+scores[i].toFixed(1)+'/10');add(row,'p',desc)
  });
  add(dialog,'h3',tr('Примеры советов','Selected tips'));
  const tips=add(dialog,'ol','');
  for(const tip of ru?[
   'Попробуй уложить чёлку чуть в сторону. Так на веки попадёт больше света и станет видна линия бровей.',
   'Сними второй кадр у окна с камерой на уровне глаз. Выровняй голову и сравни положение бровей на обоих фото.',
   'Чтобы подчеркнуть плавный контур скул, повернись немного к боковому свету. Сравни с кадром при прямом освещении.'
  ]:[
   'Sweep the fringe to one side to let more light reach the eyelids and reveal the brows.',
   'Try another shot by a window with the camera at eye level. Level your head and compare the brows.',
   'Turn slightly toward side lighting to bring out the cheek contour. Compare with front lighting.'
  ])add(tips,'li',tip);
  button(dialog,tr('Вернуться к результату','Back to my result'),'',()=>dialog.close(),'alt');
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);dialog.showModal();
 }
 function insight(parsed,tip){
  $('frInsight')?.remove();
  if(!parsed?.pillars||!Number.isFinite(parsed.overall)||parsed.categories.length<2)return;
  enable();
  const box=document.createElement('section');box.id='frInsight';
  const add=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;box.append(el);return el};
  const best=parsed.categories.slice(0,2).sort((a,b)=>b.score-a.score)[0];
  const tied=parsed.categories[0].score===parsed.categories[1].score;
  add('small',!tied&&best.score>=5?tr('Сильная сторона','A strength'):tr('По этому снимку','In this photo'));
  add('h3',tied?tr('Две равные оценки','Two equal scores'):best.label+' · '+best.score.toFixed(1)+'/10');
  if(!tied&&best.text)add('p',best.text.replace(/^[-–— ]+/,''));
  else add('p',tr('Гармония и контур лица оцениваются по шкале от 0 до 10.','Harmony and facial contours are scored on a scale of 0 to 10.'));
  if(tip){
   add('small',tr('Что попробовать','One thing to try'));
   add('p',tip).className='fr-tip-text'
  }
  const details=add('details','');
  const summary=document.createElement('summary');summary.textContent=tr('Как получился мой балл?','How is my score calculated?');
  const explanation=document.createElement('p');
  explanation.textContent=tr('PSL — оценка по этому фото от 0 до 8. Гармония даёт 32% итогового балла, контур лица и выраженность черт — по 20%, остальные особенности — 28%. Ракурс может влиять на результат.','PSL scores this photo from 0 to 8. Harmony accounts for 32%, facial contours and dimorphism for 20% each, and other features for 28%. Camera angle can affect the result.');
  details.append(summary,explanation);
  button(box,tr('Посмотреть пример разбора','View sample report'),'',sampleReport,'link');
  $('pillarsBlock').before(box)
 }
 function teaser(st){
  enable();const panel=$('teaserUpsell');panel.classList.add('fr-panel');panel.classList.remove('hidden');
  panel.replaceChildren();
  const head=document.createElement('h2'),note=document.createElement('p');
  head.textContent=tr('Полный разбор','Full report');
  note.textContent=tr('Ещё 6 оценок с пояснениями и 8–9 личных рекомендаций','6 more scores with explanations and 8–9 tips');
  if($('frInsight')){
   const pair=window._fmParsed.categories.slice(0,2);
   const area=pair[0].score>=pair[1].score?tr('гармонии','harmony'):tr('контура лица','facial contours');
   note.textContent=tr('В дополнение к оценке '+area+' открой ещё 6 категорий с пояснениями и все советы для этого фото.','Go beyond '+area+' with 6 more categories, explanations and the full set of tips for this photo.');
  }
  panel.append(head,note);
  const cta=button(panel,t('tzOpen'),'',()=>openTeaserPaywall(true),'main');
  button(panel,tr('Пакеты и Pro','Packs and Pro'),'',()=>openTeaserPaywall('packs'));
  let proBuy;
  function renderPro(data){
   const pack=data.packs?.pro;
   if(!window.FMPro||!pack||!data.methods?.length||data.proLeft>0){
    proBuy?.parentElement.remove();proBuy=null;return;
   }
   const price=proPrice(data);
   if(!price)return;
   if(proBuy){proBuy.querySelector('strong').textContent=price;return}
   const box=proBox();
   box.querySelector('h3').textContent=tr('Pro-разбор','Pro report');
   box.querySelector('p').textContent=tr('Полный разбор, 3D-модель лица, замеры пропорций и личный план в PDF.','Full report, 3D face model, measurements and a personal plan in PDF.');
   panel.append(box);
   proBuy=button(box,tr('Выбрать Pro','Choose Pro'),price,()=>openTeaserPaywall('pro'),'alt');
   watch(proBuy,'pro');
   if(FMPro.example&&lang()==='ru')button(box,'Посмотреть пример Pro','',proExampleFn());
  }
  renderPro(st);
  showTzBar(null);
  tzWatchCard(panel);
  const bar=$('tzBar'),anchor=bar.querySelector('button');
  anchor.onclick=null;
  const direct=anchor.cloneNode(true);anchor.replaceWith(direct);direct.onclick=()=>openTeaserPaywall(true);
  if(!st.credits&&!(st.unlimUntil>Date.now())){watch(cta,'p1');watch(direct,'p1')}
  fetchStatus(false).then(fresh=>{
   if(!fresh.packs||!cta.isConnected||!panel.contains(cta))return;
   renderPro(fresh);
   const stars=fresh.methods.every(m=>m==='stars'),p=fresh.packs.p1;
   const n=offerPrice(stars?p.stars:p.lavaRub,fresh.creditPct?.p1,stars?'stars':'rub');
   const text=fresh.credits||fresh.unlimUntil>Date.now()?tr('Открыть с баланса','Use balance'):t('tzOpen')+' · '+n+(stars?' ★':' ₽');
   cta.textContent=direct.textContent=text;
  }).catch(()=>{});
 }
 return {enable,plans,methods,open,clear,insight,teaser,paidPro,track,watch,outcome};
})();
