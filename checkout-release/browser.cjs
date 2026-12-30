const {chromium}=require(process.env.HOME+'/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const b=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--disable-background-networking']});
 try{
 const source=fs.readFileSync('worker.js','utf8')+'\nexport { PACKS };';
 const {PACKS}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 for(const width of [320,390,1280]){
  const p=await b.newPage({viewport:{width,height:820},isMobile:width<600,serviceWorkers:'block'});
  const events=[];const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(3800);
  const st={token:'dummy',user:{id:123},subscribed:true,methods:['rub','sbp','stars','crypto'],packs:PACKS,credits:0,checkoutV2:true};
  let offer={id:'a',due:80,total:149,paid:69,currency:'RUB',state:'available',until:Date.now()+600000,methods:['rub','sbp']};
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),path=u.pathname.slice(1)||'index.html';
   if(u.hostname==='release.invalid'&&/^(assets\/demo-face.json|index.html|app.js|pro.js|sharevideo.js|style.css|assets\/checkout\/[a-z0-9.\/-]+)$/.test(path))return r.fulfill({path});
   if(u.pathname==='/checkout-event'){
    const event=JSON.parse(r.request().postData());
    events.push([event.pack,event.step,event.method].join(':'));
    return r.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*'}})
   }
   if(u.pathname==='/buy')return r.fulfill({json:{error:'invoice'}});
   if(u.pathname==='/me')return r.fulfill({json:st});
   if(u.pathname==='/upgrade5'){
    if(r.request().postDataJSON().action==='buy')offer={...offer,state:'paid'};
    return r.fulfill({json:{offer,serverNow:Date.now()}})
   }
   return r.abort()
  });
  await p.goto('https://release.invalid/#analyze');
  await p.evaluate(s=>{saveAccount(s);renderAccount(s);jumpToAnalysis();for(const id of ['results','analysisView','aiReport'])document.getElementById(id).classList.remove('hidden');showTeaserUpsell()},st);
  const click=async selector=>p.locator(selector).first().click();
  await p.locator('#teaserUpsell .main').scrollIntoViewIfNeeded();
  await p.waitForTimeout(220);
  const pro='#teaserUpsell .fr-pro-preview';
  await p.locator(pro).evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await p.waitForFunction(()=>document.querySelector('#tzBar').classList.contains('tz-bar-off'));
  await p.waitForTimeout(350);
  assert((await p.innerText(pro)).includes(String(PACKS.pro.lavaRub)));
  assert(await p.locator(pro).evaluate(e=>e.scrollWidth<=e.clientWidth));
  await click(pro+' .link');await p.waitForSelector('.fp-exnote');await click('.fp-x');
  await p.waitForTimeout(450);
  await click('#teaserUpsell > .link');await p.waitForSelector('#pwActions .alt');
  assert.match(await p.innerText('#pwTitle'),/Пакеты и Pro/);
  assert.match(await p.innerText('#pwActions'),/149/);
  const five='#pwActions .fr-plan:has(.fr-rate)';
  await p.waitForTimeout(450);
  assert.match(await p.innerText(five),/29,80\s*₽/);
  assert(await p.locator(five).evaluate(b=>b.scrollWidth<=b.clientWidth));
  await click(five);await p.waitForSelector('#pwActions svg');
  assert.match(await p.innerText('#pwActions .main'),/149/);
  await p.waitForTimeout(220);
  await click('#pwClose');await p.waitForTimeout(420);
  await click(pro+' .alt');await p.waitForSelector('#pwActions svg');
  assert(await p.evaluate(()=>_proWanted&&_proAfter&&_pwMode==='teaser'));
  assert.match(await p.innerText('#pwActions'),new RegExp(String(PACKS.pro.lavaRub)));
  await click('#pwClose');await p.waitForTimeout(420);
  assert(await p.evaluate(()=>!_proWanted&&!_proAfter));
  await click('#teaserUpsell .main');await p.waitForSelector('#pwActions svg');
  assert.equal(await p.locator('#pwActions svg').count(),2);
  await click('#pwActions .link');assert.equal(await p.locator('#pwActions svg').count(),4);
  await click('#pwActions .main');
  await p.waitForTimeout(200);
  await click('#pwActions .link');await click('#pwActions .link');
  assert((await p.innerText('#pwTitle')).includes('Pro'));
  await p.locator('#pwActions .alt').last().scrollIntoViewIfNeeded();
  await p.waitForTimeout(250);
  await p.evaluate(()=>{hidePaywall();jumpToAnalysis();for(const id of ['results','analysisView','aiReport'])document.getElementById(id).classList.remove('hidden');FRCheckout.open('a')});
  await p.waitForTimeout(500);
  assert.match(await p.innerText('#frExtra time'),/^09:5[0-9]$/);
  const copy=await p.innerText('#frExtra');
  assert.match(copy,/20\s*₽/);assert.match(copy,/69\s*₽/);assert.match(copy,/149\s*₽/);assert.match(copy,/80\s*₽/);
  assert(await p.locator('#frExtra').evaluate(e=>e.scrollWidth<=e.clientWidth));
  st.proPct=23;
  await p.evaluate(()=>{
   hideTeaserUpsell();
   document.getElementById('aiRecs').classList.remove('hidden');
   _lastReport={text:'mock',images:['mock'],src:{}};
   proAfterReport();
  });
  const upgrade='#frProDetails';
  await p.waitForSelector(upgrade+' .alt');
  await p.locator(upgrade).evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await p.waitForTimeout(500);
  assert(await p.locator(upgrade).evaluate(el=>el.previousElementSibling.id==='aiRecs'&&el.scrollWidth<=el.clientWidth&&!el.querySelector('time,.main')));
  assert.equal(await p.locator('#frExtra time').count(),1);
  assert.match(await p.innerText(upgrade),/269\s*₽/);
  await click(upgrade+' .link');await p.waitForSelector('.fp-exnote');await click('.fp-x');await p.waitForTimeout(400);
  await click(upgrade+' .alt');await p.waitForSelector('#pwActions svg');
  assert.match(await p.innerText('#pwActions .main'),/269\s*₽/);
  assert(await p.evaluate(()=>_pwMode==='pro'&&_proWanted&&!_proAfter&&sessionStorage.getItem('fm-step-pro_up_seen')&&sessionStorage.getItem('fm-step-pro_up_pick')));
  await click('#pwClose');await p.waitForTimeout(420);
  assert.equal(await p.locator('#frExtra time').count(),1);
  await p.locator('#frExtra .main').scrollIntoViewIfNeeded();await p.waitForTimeout(220);
  await click('#frExtra .main');await p.waitForTimeout(220);await click('#frExtra .alt');
  await p.waitForFunction(()=>document.querySelector('#frExtra h2')?.textContent.includes('Начислено'));
  await p.waitForTimeout(200);
  for(const e of ['p1:seen:','p1:pick:','p1:attempt:rub','p1:provider:rub','p5:pick:','pro:seen:','pro:pick:','upgrade5:seen:','upgrade5:pick:','upgrade5:attempt:sbp']){
   assert.equal(events.filter(x=>x===e).length,1,JSON.stringify(events))
  }
  await p.evaluate(s=>{showPaywall('pay',{...s,methods:['stars'],creditPct:{p5:20}},'teaser','packs')},st);
  assert.match(await p.innerText(five),/23,80\s*★/);
  await p.evaluate(()=>hidePaywall());await p.waitForTimeout(420);
  offer={...offer,paid:69,total:119,due:50,state:'available',until:Date.now()+60000};
  await p.evaluate(()=>FRCheckout.open('a'));await p.waitForSelector('#frExtra .fr-up-cost');
  assert.match(await p.innerText('#frExtra'),/12,50\s*₽/);
  offer={...offer,currency:'XTR',methods:['stars'],until:Date.now()+1500};
  await p.evaluate(()=>FRCheckout.open('a'));await p.waitForSelector('#frExtra .fr-up-cost');
  assert.match(await p.innerText('#frExtra'),/12,50\s*★/);
  await p.waitForSelector('#frExtra',{state:'detached'});
  st.methods=['stars'];st.proPct=0;
  await p.evaluate(()=>{document.getElementById('frProDetails').remove();proAfterReport()});
  await p.waitForSelector(upgrade+' .alt');
  assert.match(await p.innerText(upgrade),/349\s*★/);
  assert.equal(await p.locator(upgrade).count(),1);
  await p.evaluate(()=>clearReport());
  assert.equal(await p.locator(upgrade).count(),0);
  assert.deepEqual(errors,[]);console.log('PASS production UI',width);await p.close();
 }
 }finally{await b.close()}
})()
