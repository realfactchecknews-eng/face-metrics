// Журнал списаний (11.12): каждое списание попадает в spendlog:{tgid}, новые сверху, не больше 30.
import fs from 'fs';
import assert from 'assert';
const src = fs.readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const cut = (name) => { const i = src.indexOf(`async function ${name}(`); return src.slice(i, src.indexOf('\n}\n', i) + 2); };
const store = new Map();
const env = { RATE_LIMIT: { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); } } };
const fn = new Function(cut('getList') + cut('putList') + cut('logSpend') + 'return logSpend;')();
for (let i = 0; i < 35; i++) await fn(env, 7, { mode: 'paid', kind: i % 2 ? 'duel' : 'report', cost: i % 2 ? 2 : 1, left: i });
const list = JSON.parse(store.get('spendlog:7'));
assert.equal(list.length, 30);
assert.equal(list[0].left, 34);
assert.equal(list[0].kind, 'report'); assert.equal(list[1].kind, 'duel'); assert.equal(list[1].cost, 2);
// Списание пишется во всех трёх местах: общий chargeQuota, возврат из кэша с пометкой, Pro.
assert.match(cut('chargeQuota'), /await logSpend\(env, tgid, \{ mode, kind: q\.kind/);
assert.match(src, /q\.cached = true;[^\n]*\n\s*const paid = await chargeQuota\(env, q\)/);
assert.match(src, /logSpend\(env, tgid, \{ mode: 'pro'/);
assert.match(src, /kind: body\.compare \? 'duel'/);
console.log('test_spendlog ok');
