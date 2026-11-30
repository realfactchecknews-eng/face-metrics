// Рекламная рассылка /adcast (30.11.2026): пачки по минутам, без дублей, без отписавшихся и EN.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const w = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const pick = (re) => { const m = w.match(re); assert.ok(m, 'не нашёл: ' + re); return m[0]; };
const src = ['ADCAST_CRON', 'ADCAST_BATCH', 'ADCAST_GROUP'].map((c) => pick(new RegExp(`^const ${c} = .*$`, 'm'))).join('\n')
  + '\n' + ['adcastKb', 'adcastStatus', 'adcastTick', 'adcastClick'].map((f) => pick(new RegExp(`^(async )?function ${f}\\([\\s\\S]*?\\n\\}`, 'm'))).join('\n');

const kv = new Map(), sent = [];
const env = { RATE_LIMIT: {
  get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); },
} };
let now = 0;
const tgApi = async (_e, method, b) => { sent.push({ method, ...b }); return { ok: b.chat_id !== 'blocked' }; };
const api = new Function('tgApi', 'setTimeout', 'Date', 'Response', `${src}; return { adcastTick, adcastClick, ADCAST_BATCH, ADCAST_CRON };`)(
  tgApi, (f) => f(), { now: () => now }, Object.assign(function (b, o) { return { status: o.status }; }, { redirect: (u, s) => ({ u, s }) }));

assert.equal(api.ADCAST_CRON, '* * * * *');
assert.match(readFileSync(new URL('./wrangler.toml', import.meta.url), 'utf8'), /"\* \* \* \* \*"/, 'крон в wrangler.toml');

const B = api.ADCAST_BATCH;
const ids = Array.from({ length: B + 5 }, (_, i) => String(1000 + i));
ids[3] = 'blocked';
kv.set('nomail:1001', '1'); kv.set('lang:1002', 'en');
const job = { id: 'j1', from: 42, mid: 7, btn: 'Курс', url: 'https://example.ru/x', status: 'run', total: ids.length, startAt: 60000, batches: 2 };
kv.set('bc:job', JSON.stringify(job)); kv.set('bc:ids:j1', JSON.stringify(ids));

now = 30000; await api.adcastTick(env);
assert.equal(sent.length, 0, 'до старта ничего не шлём');

now = 60000 + 10; await api.adcastTick(env);
const first = sent.filter((x) => x.method === 'copyMessage');
assert.equal(first.length, B - 2, 'пачка без отписавшегося и EN');
assert.ok(!first.some((x) => x.chat_id === '1001' || x.chat_id === '1002'));
assert.equal(first[0].reply_markup.inline_keyboard[0][0].url, 'https://api.facerate.online/go/j1', 'кнопка через счётчик');
assert.equal(first[0].reply_markup.inline_keyboard[1][0].callback_data, 'nomail', 'есть отписка');
assert.deepEqual(JSON.parse(kv.get('bc:r:j1:0')), { sent: B - 3, fail: 1, skip: 2 });

now = 60000 + 30000; await api.adcastTick(env);
assert.equal(sent.length, first.length, 'та же минута — пачку не повторяем');

now = 120000 + 5; await api.adcastTick(env);
assert.equal(sent.length, first.length + 5, 'вторая пачка — остаток');

now = 180000 + 5; await api.adcastTick(env);
assert.equal(JSON.parse(kv.get('bc:job')).status, 'done', 'после последней пачки рассылка закрыта');
const report = sent.at(-1);
assert.equal(report.method, 'sendMessage'); assert.equal(report.chat_id, 42);
assert.match(report.text, /Доставлено: 202\nНе доставлено[^:]*: 1\nПропущено[^:]*: 2/, report.text);

const n = sent.length; now = 240000; await api.adcastTick(env);
assert.equal(sent.length, n, 'закрытая рассылка больше ничего не шлёт');

let r = await api.adcastClick(env, 'j1'); await api.adcastClick(env, 'j1');
assert.deepEqual(r, { u: 'https://example.ru/x', s: 302 });
assert.equal(kv.get('bc:clk:j1'), '2', 'клики считаются');
r = await api.adcastClick(env, 'nope'); assert.equal(r.status, 404, 'чужой id — 404');
console.log('adcast: все проверки прошли');
