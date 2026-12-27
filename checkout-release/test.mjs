import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new DatabaseSync(':memory:');
db.exec(readFileSync('checkout-release/schema.sql','utf8'));
const src=readFileSync('worker.js','utf8')+'\nexport {grantFirstPurchaseBonus,creditQuote,upSource,upBalance,upSpend,chargeQuota,upgradeRoute,handlePayment,lavaWebhook,upInfo,checkoutV2};';
const w=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
const kv=new Map([['lavadyn:five','1']]);
const env={CHECKOUT_V2:'on',CHECKOUT_DB:{prepare(sql){
 const st=db.prepare(sql);return {bind(...args){return {first:()=>st.get(...args),all:()=>({results:st.all(...args)}),run:()=>st.run(...args)}}}
}},RATE_LIMIT:{get:async k=>kv.get(k)||null,put:async(k,v)=>kv.set(k,v),delete:async k=>kv.delete(k)},
 LAVA_OFFER_IDS:'{"p5":"five"}',LAVA_API_KEY:'fake',LAVA_WEBHOOK_LOGIN:'test',LAVA_WEBHOOK_PASS:'mock'};
let calls=0,body;
global.fetch=async (url,options)=>{
 calls++;body=JSON.parse(options.body);
 return Response.json(url.includes('telegram.org')?{ok:true,result:'https://t.me/mock'}:{id:'contract-'+calls,paymentUrl:'https://example.invalid/invoice'});
};
let now=Date.now();Date.now=()=>now;
assert(!w.checkoutV2({...env,PRICE_TEST_V1:'on'}));
assert(!w.checkoutV2({...env,CHECKOUT_V2:'off'}));
const req=async(token,id,action='open',method,expectedAmount)=>(await w.upgradeRoute({json:()=>({token,id,action,method,expectedAmount})},env)).json();
for(const [user,method,amount] of [[11,'rub',69],[12,'sbp',63],[13,'stars',69],[14,'rub',79],[15,'rub',69],[16,'sbp',69],[17,'rub',63]]){
 const currency=method==='stars'?'XTR':'RUB',token='demo'+user;
 kv.set('sess:'+token,JSON.stringify({id:user}));kv.set('credits:'+user,'1');
 if(user===12)kv.set('resoffer:'+user,String(now+600000)+':A');
 await w.upSource(env,user,'a'+user,amount,currency);
 if(amount===69)assert(await w.grantFirstPurchaseBonus(env,user));
 if(user===14)kv.set('pendingDiscount:'+user,'20');
 const q={tgid:user,credits:1,mode:'paid',kind:'report',cost:1,today:'today'};
 await w.chargeQuota(env,q);const id=q.upgradeId;assert.ok(id);
 assert.equal((await req('bad',id)).error,'auth');
 assert.equal((await req('demo11',user===11?'bad':id)).offer,null);
 const offer=(await req(token,id)).offer;
 if(user===14){assert.equal(offer,null);continue}
 const due=amount===63?56:80;
 assert.equal(offer.due,due);
 if(amount===69){
  assert.equal(offer.total,149);
  assert.equal((await req(token,id,'buy',method,50)).offer.due,80);
  assert.equal((await w.creditQuote(env,user)).creditPct.p5,20);
 }
 now+=599999;assert.equal((await req(token,id)).offer.until,offer.until);
 if(user===15){now++;assert.equal((await req(token,id,'buy',method,due)).offer,null);continue}
 const prev=calls;
 await req(token,id,'buy',method,1);assert.equal(calls,prev);
 await Promise.all([1,2].map(()=>req(token,id,'buy',method,due)));assert.equal(calls,prev+1);
 assert.ok((await req(token,id)).offer.link);
 now+=720000;
 let send;
 if(method==='stars'){
  assert.equal(body.prices[0].amount,due);
  send=n=>w.handlePayment(env,{from:{id:user},successful_payment:{invoice_payload:body.payload,total_amount:n,currency,telegram_payment_charge_id:'test'}},'ru')
 }else{
  assert.equal(body.amount,due);assert.equal(body.paymentMethod,method==='sbp'?'SBP':undefined);
  const event={eventType:'payment.success',contractId:'contract-'+calls,buyer:{email:body.email},currency};
  send=n=>w.lavaWebhook(new Request('https://example.invalid',{method:'POST',headers:{authorization:'Basic '+btoa('test:mock')},body:JSON.stringify({...event,amount:n})}),env)
 }
 await send(1);assert.equal(await w.upBalance(env,user),0);
 await Promise.all([send(due),send(due)]);assert.equal(await w.upBalance(env,user),4);
 await w.upSpend(env,user,2);await send(due);assert.equal(await w.upBalance(env,user),2);
 await w.upSpend(env,user,2);await assert.rejects(w.upSpend(env,user,1));
 assert.equal((await req(token,id)).offer.state,'paid');
 if(amount===69)assert.equal((await w.creditQuote(env,user)).creditPct.p5,20);
}
// An offer already shown at 50 before rollout keeps that quote.
kv.set('sess:legacy',JSON.stringify({id:99}));await w.grantFirstPurchaseBonus(env,99);
const old=crypto.randomUUID();
db.prepare('INSERT INTO fr_upgrade(id,owner,origin,paid,five,currency,created,used,opened) VALUES(?,?,?,?,?,?,?,?,?)').run(old,'99','old',69,149,'RUB',now,now,now);
assert.equal((await req('legacy',old)).offer.due,50);
console.log('PASS Worker / D1 SQL, invoice races, signed-in ownership, Lava, Stars, expiry, replay');
