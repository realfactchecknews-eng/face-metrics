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
  const sample=['HARMONY: 6.0 -- Трети лица сбалансированы.','DIMORPHISM: 5.0','ANGULARITY: 5.1 -- Линия скул плавная.','SKIN: 5.0','HAIR: 5.0','MOUTH: 5.0','EYES: 5.0','SYMMETRY: 5.0','NOSE: 5.0','EARS: 5.0','ОБЩИЙ_ВЕРДИКТ:','Спокойные пропорции.'].join('\n');
  const tip='Попробуй убрать чёлку в сторону, чтобы открыть линию бровей.';
  const draw=async(t,teaser=true)=>p.evaluate(({s,t,teaser})=>{
    renderAIReport(s,true,teaser,t);
    return window._fmParsed.overall
  },{s:sample,t,teaser});
  const base=await draw(undefined);
  assert.equal(await p.locator('#frInsight').count(),0);
  assert.equal(await draw(tip),base);
  assert.equal(await p.locator('#frInsight .fr-tip-text').innerText(),tip);
  assert.equal(await p.evaluate(()=>_fmParsed.categories.length),2);
  assert.equal(await p.locator('#frInsight').count(),1);
  await p.locator('#frInsight').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await p.waitForTimeout(600);
  assert(await p.locator('#frInsight').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await p.locator('#frInsight summary').click();
  assert.match(await p.innerText('#frInsight details'),/32%/);
  await p.locator('#frInsight .link').click();
  await p.waitForSelector('#frStandardSample[open]');
  assert.equal(await p.locator('#frStandardSample section').count(),8);
  assert(await p.locator('#frStandardSample').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await p.locator('#frStandardSample header button').click();
  await p.waitForSelector('#frStandardSample',{state:'detached'});
  assert.equal(await p.locator('#frInsight .fr-tip-text').innerText(),tip);
  assert.equal(await draw(''),base);assert.equal(await p.locator('.fr-tip-text').count(),0);
  assert.equal(await draw(undefined,false),base);
  assert.equal(await p.locator('#frInsight').count(),0);
  assert.equal(await p.evaluate(()=>_fmParsed.categories.length),8);
  assert.deepEqual(errors,[]);console.log('PASS free preview',width);await p.close();
 }
 }finally{await b.close()}
})()
