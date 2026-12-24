import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const code = readFileSync('worker.js','utf8') +
  '\nexport { PACKS, startResultOffer, buyerDiscountPct, creditQuote, priceKey, priceReport, priceOrder, buy, packsKb };';
const w = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
// Воспроизводим закрытый тест на исторической базовой цене.
Object.assign(w.PACKS.p1,{stars:79,rub:79,lavaRub:79});
const db = new Map();
const env = { PRICE_TEST_V1:'on', LAVA_API_KEY:'fake', LAVA_OFFER_IDS:'{"p1":"one","p5":"five"}',
  RATE_LIMIT: {
    async get(k) { return db.get(k)?.value ?? null; },
    async put(k,value,{metadata}={}) { db.set(k,{name:k,value,metadata}); },
    async list({prefix}) { return {keys:[...db.values()].filter(x=>x.name.startsWith(prefix)),list_complete:true}; }
  }
};
const put = env.RATE_LIMIT.put;
await put('lavadyn:one','1');
await put('lavadyn:five','1');
let requests=[];
globalThis.fetch=async (url,opts)=>{
  const body=JSON.parse(opts.body);
  requests.push({url,body});
  return Response.json(url.includes('lava.top') ? {paymentUrl:'test'} : {ok:true,result:'test'});
};
const ids={};
for(let i=100;i<150;i++) ids[parseInt((await w.priceKey(i))[0],16)<8?'A':'B']=i;
const order=async(pack,method,expectedAmount)=> (await w.buy({json:async()=>({token:'test',pack,method,expectedAmount})},env)).json();
const now=Date.now();
Date.now=()=>now;
for(const [arm,id] of Object.entries(ids)){
  const ts=await w.startResultOffer(env,id,1);
  assert.equal(await w.startResultOffer(env,id,1),ts);
  const pct=arm==='A'?20:0;
  assert.deepEqual((await w.creditQuote(env,id)).creditPct,{p1:pct,p5:20});
  const kb=w.packsKb('rub','ru',20,0,pct);
  const one=arm==='A'?63:79;
  assert(kb.inline_keyboard.some(([b])=>b.callback_data==='pay:p1:rub:'+one && b.text.includes(one+'₽')));
  await put('sess:test',JSON.stringify({id}));
  for(const [pack,price] of [['p1',one],['p5',119]]){
    for(const method of ['rub','sbp','stars']){
      const response=await order(pack,method,price);
      assert.equal(response.link,'test');
      const {url,body}=requests.at(-1);
      if(method==='stars')assert.equal(body.prices[0].amount,price);
      else {
        assert.equal(url,'https://gate.lava.top/api/v3/invoice');
        assert.equal(body.amount,price);
        assert.equal(body.paymentMethod,method==='sbp'?'SBP':undefined);
      }
    }
  }
  const count=requests.length;
  assert.equal((await order('p1','rub',1)).error,'price_changed');
  assert.equal(requests.length,count);
  await put('pendingDiscount:'+id,'25');
  assert.deepEqual((await w.creditQuote(env,id)).creditPct,{p1:25,p5:25});
  db.delete('pendingDiscount:'+id);
  await put('refby:'+id,'ref');
  await put('ref:ref',JSON.stringify({buyerPct:10}));
  assert.equal(await w.buyerDiscountPct(env,id,'p1'),Math.max(10,pct));
  db.delete('refby:'+id);
  await w.priceOrder(env,{tgid:id,pack:'p1',id:'order'+id,currency:'RUB',amount:one});
}
assert.equal(Object.keys(ids).length,2);
assert.match(await w.priceReport(env),/полных 7 дней 0/);
await w.startResultOffer(env,200);
assert.equal(await w.buyerDiscountPct(env,200,'p1'),20);
env.PRICE_TEST_V1='followup';
await w.startResultOffer(env,201,1);
assert.equal(await w.buyerDiscountPct(env,201,'p1'),20);
assert.equal(await w.buyerDiscountPct(env,ids.B,'p1'),0);
Date.now=()=>now+31*60000;
assert.deepEqual((await w.creditQuote(env,ids.A)).creditPct,{p1:0,p5:0});
assert.equal((await order('p5','rub',119)).error,'price_changed');
await put('lavadyn:one','0');
assert.equal((await order('p1','rub',79)).error,'invoice');
Date.now=()=>now+7*86400000;
await w.priceOrder(env,{tgid:ids.A,pack:'p5',id:'late',currency:'RUB',amount:149});
const report=await w.priceReport(env);
assert.match(report,/A · выдано 1, полных 7 дней 1[^]*RUB 63.00[^]*B · выдано 1, полных 7 дней 1[^]*RUB 79.00/);
assert(!report.includes('p5 1'));
console.log('price experiment OK');
const app=readFileSync('app.js','utf8');
const pricing=app.match(/    function payPrice\([\s\S]*?\n    }/)[0];
const quote=new Function('st','offerPrice','rawPrice','offerPct',pricing+';return payPrice;');
for(const pct of [0,20]){
  const price=quote({creditPct:{p1:pct,p5:20}},(v,p)=>Math.round(v*(100-p)/100),p=>p,20);
  assert.equal(price('p1',79,'rub'),pct?63:79);
  assert.equal(price('p5',149,'sbp'),119);
}
const methods=app.match(/    function showMethods\([\s\S]*?\n    }/)[0];
assert(!methods.includes('st.creditPct'));
const buyBlock=app.slice(app.indexOf('function buyPack('),app.indexOf('fmStep("invoice_ok")'));
assert(buyBlock.indexOf('price_changed')>=0 && buyBlock.indexOf('price_changed')<buyBlock.indexOf('d.error || !d.link'));
