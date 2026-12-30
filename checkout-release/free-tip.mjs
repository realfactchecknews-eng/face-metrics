import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const source=readFileSync('worker.js','utf8');
const tip='Попробуй убрать чёлку в сторону, чтобы открыть линию бровей.';
const other='Попробуй другой ракурс при мягком боковом свете.';
const full=['HARMONY: 6.0 -- Трети лица сбалансированы.','DIMORPHISM: 5.0','ANGULARITY: 5.1 -- Линия скул плавная.','SKIN: 5.0','HAIR: 5.0','MOUTH: 5.0 -- Скрыто','EYES: 5.0','SYMMETRY: 5.0','NOSE: 5.0','EARS: 5.0','ОБЩИЙ_ВЕРДИКТ:','Спокойные пропорции.','РЕКОМЕНДАЦИИ:','1. Softmax: '+tip,'2. Softmax: '+other,'6. Hardmax: не показывать'].join('\n');
let calls=0;
const mock=async url=>{
 assert(String(url).includes('openrouter.ai'));
 calls++;
 return Response.json({choices:[{message:{content:full},finish_reason:'stop'}]})
};
const w=new Function('fetch',source.replace('export default {','const worker={').replace(/^export /gm,'')+'\nreturn {tipReport,previewFields,analyze,freePhotoTip,cachedFreeTip,teaserCut};')(mock);
assert.equal(w.freePhotoTip(full),tip);
for(const line of ['Hardmax: '+tip,'Softmax: '+tip+' <img>','Softmax: '+tip+' 2. Softmax: '+other,'Softmax: операция на фото для изменения формы бровей.']){
 assert.equal(w.freePhotoTip('РЕКОМЕНДАЦИИ:\n1. '+line),'');
}
assert.equal(await w.cachedFreeTip({RATE_LIMIT:{get:async()=>{throw Error()}}},'k:t'),'');
const meta=new Map();
const kv=new Map([['sub:124','1'],['sess:valid','{"id":124}']]);
const env={RATE_LIMIT:{get:async k=>kv.get(k)??null,put:async(k,v,opt)=>{kv.set(k,v);if(opt?.metadata)meta.set(k,opt.metadata)},list:async({prefix})=>({list_complete:true,keys:[...meta].filter(([k])=>k.startsWith(prefix)).map(([name,v])=>({name,metadata:{...v}}))}),delete:async k=>kv.delete(k)}};
const analyze=async()=> (await w.analyze(new Request('https://example.invalid/',{method:'POST',body:JSON.stringify({token:'valid',prompt:'mock',images:['dummy'],lang:'ru',stable:true,previewVersion:1})}),env)).json();
const first=await analyze();
assert.equal(first.teaser,true,JSON.stringify(first));
assert.equal(first.freeTip,tip);
assert.equal(first.text,w.teaserCut(full));assert(!JSON.stringify(first).includes(other));
for(const key of kv.keys())if(key.startsWith('qw:'))kv.delete(key);
const again=await analyze();
assert.equal(again.cached,true);assert.equal(again.freeTip,tip);
kv.set('everBought:124','1');kv.set('credits:124','1');
const paid=await analyze();
assert.equal(paid.text,full);assert(!('freeTip' in paid));assert.equal(calls,1);
console.log('PASS single tip, fresh, cached, paid, no extra inference');
assert.deepEqual(await w.previewFields(env,123,'',full),{});
assert.equal(meta.size,2);
const ts=Date.now(),week=7*86400000;
kv.set('translog',JSON.stringify([{id:'one',tgid:'124',ts,amount:'69',currency:'RUB'},{id:'one',tgid:124,ts,amount:'69',currency:'RUB'},{id:'two',tgid:124,ts:ts+1,amount:80,currency:'XTR'},{id:'out',tgid:123,ts:ts+week,amount:149,currency:'RUB'}]));
const early=await w.tipReport(env,ts+100);
assert.equal(early[1].early,1);
assert.equal(early[1].mature,0);
const [a,b]=await w.tipReport(env,ts+week+1);
assert.equal(a.n,1);assert.equal(a.buyers,0);
assert.deepEqual(b,{arm:'B',n:1,tips:1,early:1,mature:1,buyers:1,orders:2,rub:69,stars:80});
assert.deepEqual(await w.previewFields({},124,'',full),{});
console.log('PASS stable A/B, seven-day window, buyer and order deduplication');
