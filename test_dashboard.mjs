import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
const code=readFileSync('worker.js','utf8');
const worker=(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).default;
const api='https://test.invalid/admin-stats';
const page=await (await worker.fetch(new Request(api),{})).text();
const js=page.split('<script>')[1].split('</script>')[0];
new Script(js);
assert.match(js,/startOverview\(d,stats\)/);
let batches=0, calls=0;
const env={ADMIN_STATS_TOKEN:'test-only',RATE_LIMIT:{
 async get(keys){
  assert(Array.isArray(keys)&&keys.length<=100);
  batches++;
  return new Map(keys.map(k=>[k,k.startsWith('fnsrc:')?'{"direct":42}':k.endsWith(':visit')?'100':null]));
 },
 async list(){return {list_complete:true,keys:[]};}
}};
const post=(view,token='test-only')=>worker.fetch(new Request(api+'/data',{method:'POST',body:JSON.stringify({view,token,days:7})}),env);
for (const view of ['overview','yandex'])assert.equal((await post(view,'wrong')).status,403);
assert.equal(batches,0);
const res=await post('overview');
assert.equal(res.status,200);
assert.match(res.headers.get('Cache-Control'),/no-store/);
const stats=await res.json();
assert.equal(stats.days.length,56);
assert.equal(stats.days[0].visit,100);
assert.equal(stats.days[0].sources.direct,42);
assert.equal(stats.days[0].cost,null);
assert.equal(batches,11);
assert.equal((await (await post('yandex')).json()).metrika.state,'off');
env.FACERATE_METRIKA_TOKEN='fake-m';
env.FACERATE_WEBMASTER_TOKEN='fake-w';
globalThis.fetch=async (url,options)=>{
 calls++;
 assert.equal(options.headers.Authorization,'OAuth '+(url.includes('metrika')?'fake-m':'fake-w'));
 if(url.includes('metrika'))return Response.json({totals:[10,9,22],data:[{dimensions:[{name:'Поиск'}],metrics:[10,9,22]}]});
 if(url.endsWith('/user'))return Response.json({user_id:11});
 if(url.endsWith('/hosts'))return Response.json({hosts:[{host_id:'https:facerate.ru:443'}]});
 return Response.json({queries:[{query_text:'example',indicators:{TOTAL_SHOWS:100,TOTAL_CLICKS:12,AVG_SHOW_POSITION:2}}]});
};
const ya=await (await post('yandex')).json();
assert.equal(calls,4);
assert.deepEqual(ya.webmaster.rows[0],['example',100,12,2]);
assert.deepEqual(ya.metrika.rows[0],['Поиск',10,9,22]);
assert(!JSON.stringify(ya).includes('fake-'));
globalThis.fetch=async()=>new Response('',{status:403});
assert.equal((await (await post('yandex')).json()).webmaster.state,'access');
console.log('dashboard endpoints OK');
assert.equal((await post('main','wrong')).status,403);
let callsKV=0;
env.RATE_LIMIT={
 async list({prefix}){return {keys:prefix==='ref:'?Array.from({length:220},(_,i)=>({name:'ref:'+i})):[{name:'promo:test'}],list_complete:true};},
 async get(key){
  if(typeof key==='string')return key==='payoutqueue'?'["one"]':'[]';
  assert(key.length<=100);callsKV++;
  return new Map(key.map(k=>[k,'{"mediaPct":20,"revenueRub":500,"pct":10}']));
 }
};
const main=await (await post('main')).json();
assert.equal(main.refs.length,220);
assert.equal(main.refs[0].payout,50);
assert.equal(main.promos[0].earned,100);
assert.equal(main.payouts.length,1);
assert.equal(callsKV,3);
assert.match(js,/hashchange', showDetail/);
assert(!js.includes("el('numbers').textContent=''"));
