import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const source = readFileSync('worker.js', 'utf8');
const {worker, countReport, METHOD_KEYS} = new Function(
  source.replace('export default {', 'const worker = {').replace(/^export /gm, '') + '\nreturn {worker,countReport,METHOD_KEYS};'
)();
const db = new DatabaseSync(':memory:');
const migration = readFileSync('analysis-total.sql','utf8');
db.exec(migration);
const env = {CHECKOUT_DB: {prepare(sql) {
  const stmt = db.prepare(sql);
  return {run: () => stmt.run(), first: key => stmt.get()[key]};
}}};
const get = (method='GET', bindings=env) => worker.fetch(new Request('https://example.org/analysis-count',{method}),bindings);
assert.equal((await get('POST')).status,405);
assert.equal((await get('GET',{})).status,503);
const initial = (await (await get()).json()).total;
assert.ok(initial > 0);
await countReport(env,'no score');
const report = METHOD_KEYS.map(key => key + ': 4.0').join('\n');
await Promise.all(Array.from({length:50},()=>countReport(env,report)));
db.exec(migration);
const response = await get();
assert.deepEqual(await response.json(), {total:initial+50});
assert.equal(response.headers.get('access-control-allow-origin'),'*');
assert.match(source,/if \(!isMeasure && !body.compare && env.CHECKOUT_DB && ctx\) ctx.waitUntil\(countReport/);
db.close();
console.log('PASS counter, isolation, migration replay, 50 reports');
