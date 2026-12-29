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
  const copy=await p.innerText('#frExtra');
  assert.match(copy,/20\s*₽/);assert.match(copy,/69\s*₽/);assert.match(copy,/149\s*₽/);assert.match(copy,/80\s*₽/);
  assert(await p.locator('#frExtra').evaluate(e=>e.scrollWidth<=e.clientWidth));
  await p.locator('#frExtra .main').scrollIntoViewIfNeeded();await p.waitForTimeout(220);
  await click('#frExtra .main');await p.waitForTimeout(220);await click('#frExtra .alt');
  await p.waitForFunction(()=>document.querySelector('#frExtra h2')?.textContent.includes('Начислено'));
  await p.waitForTimeout(200);
  for(const e of ['p1:seen:','p1:pick:','p1:attempt:rub','p1:provider:rub','pro:seen:','pro:pick:','upgrade5:seen:','upgrade5:pick:','upgrade5:attempt:sbp']){
   assert.equal(events.filter(x=>x===e).length,1,JSON.stringify(events))
  }
  assert.deepEqual(errors,[]);console.log('PASS production UI',width);await p.close();
 }
 }finally{await b.close()}
})()
