import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync('worker.js','utf8')+'\nexport {buy,creditQuote,startResultOffer,packsKb,buyerDiscountPct};';
const w=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
const store=new Map([['lavadyn:one','1'],['lavadyn:five','1']]);
const env={CHECKOUT_V2:'on',PRICE_TEST_V1:'off',LAVA_API_KEY:'fake',LAVA_OFFER_IDS:'{"p1":"one","p5":"five"}',CRYPTOBOT_TOKEN:'fake',YUKASSA_PROVIDER_TOKEN:'fake',
 RATE_LIMIT:{get:async k=>store.get(k)??null,put:async(k,v)=>store.set(k,v)}};
let count=0,last;
globalThis.fetch=async(url,opt)=>{
 count++;last=JSON.parse(opt.body);
 return Response.json(url.includes('lava.top')?{paymentUrl:'ok'}:{ok:true,result:url.includes('crypt.bot')?{pay_url:'ok'}:'ok'});
};
for(const id of [123,'g1234567890abcdef']){
 store.set('sess:test',JSON.stringify({id}));
 for(const phase of ['regular','offer','legacy']){
  if(phase==='offer')await w.startResultOffer(env,id,1);
  if(phase==='legacy')store.set('resoffer:'+id,String(Date.now()+900000));
  const q=await w.creditQuote(env,id);
  assert.equal(q.listPct,phase==='regular'?0:20);
  assert.equal(await w.buyerDiscountPct(env,id,'h1'),q.listPct);
  for(const [pack,price] of [['p1',phase==='legacy'?63:69],['p5',phase==='legacy'?119:149]]){
   for(const method of ['rub','sbp','crypto','stars','yukassa']){
    const m=method==='yukassa'?'rub':method;
    const kb=w.packsKb(m,'ru',q.listPct,0,q.creditPct.p1,q.creditPct.p5);
    assert(kb.inline_keyboard.some(([b])=>b.callback_data==='pay:'+pack+':'+m+':'+price));
    const order=async expectedAmount=>(await w.buy({json:()=>({token:'test',pack,method:m,expectedAmount})},method==='yukassa'?{...env,LAVA_API_KEY:''}:env)).json();
    const before=count;
    if(typeof id==='string'&&['stars','yukassa'].includes(method)){
     assert.equal((await order(price)).error,'guest');assert.equal(count,before);continue;
    }
    assert.equal((await order(price-1)).error,'price_changed');assert.equal(count,before);
    assert.equal((await order(price)).link,'ok');
    assert.equal(count,before+1);
    if(method==='yukassa'||method==='stars'){
     assert.equal(last.prices[0].amount,method==='stars'?price:price*100);
     assert.equal(last.currency,method==='stars'?'XTR':'RUB');
    }else{
     assert.equal(Number(last.amount),price);
     assert.equal(last.fiat||last.currency,'RUB');
     assert.equal(last.paymentMethod,method==='sbp'?'SBP':undefined);
    }
   }
  }
 }
}
console.log('PASS',count,'mock invoices, guest restrictions, stale prices, Telegram menu');
