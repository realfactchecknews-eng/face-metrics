// Публикации партнёров (11.12): награда за ступень выдаётся один раз и только кнопкой админа,
// отклонённая публикация ничего не получает, одна ссылка в разном написании — одна публикация.
import fs from 'fs';
import assert from 'assert';
const w = fs.readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const fnc = (name) => { const i = w.search(new RegExp(`^(async )?function ${name}\\(`, 'm')); return w.slice(i, w.indexOf('\n}\n', i) + 3); };
const cst = (name) => w.match(new RegExp(`^const ${name} = [\\s\\S]*?;\\n`, 'm'))[0];
const store = new Map(), sent = [], granted = [];
const env = { RATE_LIMIT: { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } } };
const api = new Function('mediaApi', 'grantPack', 'PACKS',
  cst('PUB_TIERS') + fnc('getList') + fnc('putList') + fnc('pubKeyOf') + fnc('pubsOf') + fnc('pubStatus') + fnc('pubQueueRemove') + fnc('pubGrant')
  + 'return { pubKeyOf, pubGrant, pubStatus };')(
  async (m, b) => { sent.push(b); return { ok: true }; }, async (e, t, p) => { granted.push(p.t); }, { pro: { t: 'pro' }, guide: { t: 'guide' } });

const k = api.pubKeyOf;
assert.equal(k('https://www.youtube.com/watch?v=abc&t=10'), k('https://m.youtube.com/watch?v=abc'));
assert.equal(k('https://www.tiktok.com/@a/video/1/?is_from_webapp=1'), k('https://tiktok.com/@a/video/1'));
assert.notEqual(k('https://youtube.com/watch?v=a'), k('https://youtube.com/watch?v=b'));
assert.equal(k('не ссылка'), null);

store.set('pubs:7', JSON.stringify([{ id: 'p1', url: 'https://t.me/c/1', got: [] }, { id: 'p2', url: 'https://t.me/c/2', got: [], no: true }]));
store.set('pubq', JSON.stringify([{ tgid: '7', id: 'p1' }]));
store.set('credits:7', '2');
await api.pubGrant(env, '7', 'p1', 'post');
await api.pubGrant(env, '7', 'p1', 'post');                 // второй админ / повторное нажатие
assert.equal(store.get('credits:7'), '3', 'ступень «публикация» выдана один раз');
await api.pubGrant(env, '7', 'p1', '1k');
assert.equal(store.get('credits:7'), '8', '1000+ просмотров даёт 5 анализов');
await api.pubGrant(env, '7', 'p1', '10k'); await api.pubGrant(env, '7', 'p1', '25k');
assert.deepEqual(granted, ['pro', 'guide']);
assert.deepEqual(JSON.parse(store.get('pubq')), [], 'все ступени выданы — из очереди ушла');
const r = await api.pubGrant(env, '7', 'p2', 'post');
assert.match(r.text, /отклонена/);
assert.equal(store.get('credits:7'), '8', 'отклонённая ничего не получает');
assert.equal((await api.pubGrant(env, '7', 'nope', 'post')).text, 'Публикация не найдена.');
assert.equal(sent.length, 4, 'партнёру по сообщению на каждую выданную ступень');
// Награды выдаются только из админской ветки.
assert.match(w, /\/\^pub\(card\|ok\|no\|wait\):\/\.test\(data\) && isAdmin/);
console.log('test_pubs ok');
