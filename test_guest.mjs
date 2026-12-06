// Покупка без Telegram (06.12.2026): гостевой id, способы оплаты гостя, перенос покупок при
// привязке Telegram и начисление опоздавшего вебхука на Telegram-аккаунт. Запуск: node test_guest.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

const worker = fs.readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const fn = (name) => {
  const i = worker.search(new RegExp(`^(async )?function ${name}\\(`, 'm'));
  assert.ok(i >= 0, `нет функции ${name}`);
  let depth = 0, j = worker.indexOf('{', i);
  for (; j < worker.length; j++) { if (worker[j] === '{') depth++; else if (worker[j] === '}' && --depth === 0) break; }
  return worker.slice(i, j + 1);
};

// Фейковый KV.
const store = new Map();
const KV = {
  get: async (k) => (store.has(k) ? store.get(k) : null),
  put: async (k, v) => { store.set(k, String(v)); },
  delete: async (k) => { store.delete(k); },
};
const env = { RATE_LIMIT: KV, LAVA_API_KEY: 'x', LAVA_OFFER_IDS: '{}', CRYPTOBOT_TOKEN: 'y' };

const src = ['lavaConfigured', 'enabledMethods', 'isGuestId', 'guestMethods', 'guestPackOk', 'payeeId', 'getSession', 'mergeGuest'].map(fn).join('\n');
const W = new Function('console', src + '\nreturn { isGuestId, guestMethods, guestPackOk, payeeId, mergeGuest };')({ log() {} });

// id гостя не путается с Telegram.
assert.ok(W.isGuestId('g0123456789abcdef'));
for (const bad of [123456789, '123456789', 'g123', 'G0123456789abcdef', 'g0123456789abcdeg']) assert.ok(!W.isGuestId(bad), `не гость: ${bad}`);

// Гостю — без звёзд; тарифы — только анализы и безлимит.
assert.deepEqual(W.guestMethods(env), ['rub', 'sbp', 'crypto']);
assert.ok(W.guestPackOk({ type: 'credits' }) && W.guestPackOk({ type: 'unlim' }));
assert.ok(!W.guestPackOk({ type: 'guide' }) && !W.guestPackOk({ type: 'guidepdf' }) && !W.guestPackOk(undefined));

// Email гостя в Lava распознаётся вебхуком.
const lavaRe = new RegExp(worker.match(/const m = \/(\^tg\(.+?\)@)\/\.exec\(upd\.buyer/)[1]);
assert.equal(lavaRe.exec('tgg0123456789abcdef@facerate.ru')[1], 'g0123456789abcdef');
assert.equal(lavaRe.exec('tg555@facerate.ru')[1], '555');
assert.ok(!lavaRe.test('tgevil@facerate.ru'));

// src покупки с меткой варианта не выбрасывается.
const srcRe = new RegExp(worker.match(/put\(`buysrc:\$\{sess\.id\}`, \/(.+?)\/\.test/)[1]);
for (const ok of ['site', 'site:d1', 'site:g1', 'site:d0:g0', 'mini']) assert.ok(srcRe.test(ok), `принимает ${ok}`);
for (const bad of ['site:g2', 'site:g1:d1', 'evil']) assert.ok(!srcRe.test(bad), `режет ${bad}`);

// Перенос: анализы складываются, безлимит берётся больший, статус покупателя переезжает.
const gid = 'g00000000000000aa', gtok = 'guest-token', tg = 777;
const future = Date.now() + 3600e3;
store.set(`sess:${gtok}`, JSON.stringify({ id: gid, guest: true }));
store.set(`credits:${gid}`, '5'); store.set(`credits:${tg}`, '2');
store.set(`unlim:${gid}`, String(future)); store.set(`everBought:${gid}`, '1');
await W.mergeGuest(env, gtok, tg);
assert.equal(store.get(`credits:${tg}`), '7');
assert.equal(store.get(`unlim:${tg}`), String(future));
assert.equal(store.get(`everBought:${tg}`), '1');
assert.ok(!store.has(`credits:${gid}`) && !store.has(`sess:${gtok}`), 'гость погашен');
// Повтор (двойной поллинг) ничего не удваивает: сессии гостя уже нет.
await W.mergeGuest(env, gtok, tg);
assert.equal(store.get(`credits:${tg}`), '7');
// Опоздавший платёж гостя уходит на Telegram-аккаунт, обычный id не трогается.
assert.equal(await W.payeeId(env, gid), '777');
assert.equal(await W.payeeId(env, 'g00000000000000bb'), 'g00000000000000bb');
assert.equal(await W.payeeId(env, 555), 555);
// Гость не может «привязаться» к другому гостю.
store.set('sess:t2', JSON.stringify({ id: 'g00000000000000cc', guest: true })); store.set('credits:g00000000000000cc', '3');
await W.mergeGuest(env, 't2', 'g00000000000000dd');
assert.equal(store.get('credits:g00000000000000cc'), '3');

// Воркер: гостю не предлагают подписку, Telegram про гостя не спрашивают, привязка — в authPoll.
assert.match(worker, /else if \(!subscribed && !isGuestId\(tgid\)\)/);
assert.match(fn('isSubscribed'), /if \(isGuestId\(tgid\)\) return false;/);
assert.match(fn('authPoll'), /mergeGuest\(env, String\(body\.guest\), user\.id\)/);
assert.match(fn('buy'), /isGuestId\(sess\.id\) && \(!guestPackOk\(pack\) \|\| !guestMethods\(env\)\.includes\(method\)\)/);
for (const s of ['gp_show', 'gp_pay', 'auth_ok_g', 'gp_link']) assert.ok(worker.includes(`['${s}',`), `шаг ${s} в FUNNEL_STEPS`);

// Сайт: гостю — без гейта подписки, токен гостя едет в поллинг входа, мини-апп не участвует.
assert.equal((app.match(/!st\.subscribed && !st\.guest/g) || []).length, 2, 'оба места гейта подписки пропускают гостя');
assert.match(app, /body: JSON\.stringify\(\{ code: code, guest: guestToken\(\) \}\)/);
assert.match(app, /function guestPayOn\(\) \{\s*if \(TG_MINI\) return false;/);

console.log('гость: все проверки пройдены');
