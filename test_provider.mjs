// Пин провайдера и seed. Жалобы «одно фото рейтит по-разному» шли отсюда: у Gemini пина не было,
// и «Google» против «Google AI Studio» давали разницу в 1.1 балла на одном фото (замер 28.09.2026).
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const w = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const pick = (re) => { const m = w.match(re); assert.ok(m, 'не нашёл: ' + re); return m[0]; };

const buildBodySrc = pick(/  const buildBody = \(attempt\) => \{[\s\S]*?\n  \};/);
const build = new Function('model', 'isTeaser', 'stable', 'sessionId', 'messages', 'backupMessages = messages', `
  const MODEL_MAIN = 'google/gemini-3.7-flash';
  ${buildBodySrc}
  return (attempt) => JSON.parse(buildBody(attempt));
`);

const gem = build('google/gemini-3.7-flash', false, true, 's', []);
const gemOld = build('google/gemini-3.7-flash', false, false, 's', []);   // старый app.js без stable
const grok = build('x-ai/grok-4.3', false, true, 's', []);

assert.deepEqual(gem(0).provider, { order: ['google-ai-studio'], allow_fallbacks: true }, 'Gemini пинится на AI Studio');
assert.deepEqual(gemOld(0).provider, gem(0).provider, 'пин не зависит от флага stable: старый кэш тоже должен быть стабилен');
assert.deepEqual(grok(0).provider, { order: ['xai'], allow_fallbacks: true }, 'у запасной модели свой пин');
assert.equal(gem(0).provider.allow_fallbacks, true, 'фолбэк оставлен: падение бэкенда не должно превращаться в ошибку');

// seed есть на КАЖДОЙ попытке и у каждой свой
const seeds = [0, 1, 2, 3].map((a) => gem(a).seed);
assert.ok(seeds.every((s) => typeof s === 'number'), 'seed есть на всех четырёх попытках: ' + seeds);
assert.equal(new Set(seeds).size, 4, 'у каждой попытки свой seed, иначе ретрай упрётся в тот же пустой ответ');
assert.equal(gem(0).seed, build('google/gemini-3.7-flash', false, true, 's', [])(0).seed, 'одна и та же попытка — тот же seed');
assert.equal(gem(0).temperature, 0, 'температура 0');

// отдельная оценка лиц дуэли — с тем же пином, иначе дуэль и анализ разъедутся
const duel = pick(/^async function rateFacesSeparately[\s\S]*?^\}/m);
assert.match(duel, /google-ai-studio/, 'дуэль пинится так же');
assert.match(w, /console\.log\('AI ok'[^)]*provider: data\.provider/, 'провайдер пишется в лог для разбора жалоб');

// Проверка возраста (21.11.2026) уходит только в запасную модель. Основной промпт не меняется:
// любая его правка двигает баллы, а без замера на 52 лицах её не выкатывают.
const MAIN_MSG = [{ role: 'user', content: 'main' }], BACKUP_MSG = [{ role: 'user', content: 'guard+main' }];
assert.deepEqual(build('google/gemini-3.7-flash', false, true, 's', MAIN_MSG, BACKUP_MSG)(0).messages, MAIN_MSG, 'основная модель — без проверки возраста');
assert.deepEqual(build('x-ai/grok-4.3', false, true, 's', MAIN_MSG, BACKUP_MSG)(1).messages, BACKUP_MSG, 'запасная — с проверкой возраста');
assert.match(w, /const AGE_GUARD = '[^']*under 18[^']*UNDERAGE/, 'проверка возраста на месте');
assert.match(w, /usedBackup && \/\^\\W\*UNDERAGE/, 'ответ UNDERAGE превращается в отказ E-AGE');

console.log('пин провайдера: все проверки прошли');

assert.deepEqual(build('openai/gpt-6-luna', false, true, 's', MAIN_MSG, BACKUP_MSG)(0).messages, BACKUP_MSG, 'вторая запасная — тоже с проверкой возраста');

// Цепочка запасных (29.11.2026): Gemini → Grok → Luna. Гоняем сам цикл запросов на подставном fetch.
const loopSrc = pick(/  let data, lastErr = 'unknown'[\s\S]*?\n  \}\n(?=  \/\/ Запасная увидела)/);
const MOD_SRC = pick(/^const MOD_WORDS = .*$/m) + '\n' + pick(/^function isGatewayBlock.*$/m) + '\n' + pick(/^function isModerationError.*$/m);
const runLoop = async (replies) => {
  const seen = [];
  const fetch = async (_u, o) => { const b = JSON.parse(o.body); seen.push(b.model); const r = replies[seen.length - 1] ?? replies.at(-1);
    return { status: r.status || 200, text: async () => JSON.stringify(r.body) }; };
  const f = new Function('fetch', 'setTimeout', 'console', `${MOD_SRC}
    const MODEL_MAIN = 'google/gemini-3.7-flash', MODEL_BACKUPS = ['x-ai/grok-4.3', 'openai/gpt-6-luna'];
    let model = MODEL_MAIN; const isTeaser = false, env = {};
    const buildBody = (attempt) => JSON.stringify({ model, seed: attempt });
    return (async () => { ${loopSrc}; return { data, lastErr, emptyKind, usedBackup, trail }; })();`);
  const r = await f(fetch, (fn) => fn(), { log() {} });
  return { ...r, seen };
};
const ok = { body: { choices: [{ message: { content: 'HARMONY: 5.0 ' + 'x'.repeat(300) }, finish_reason: 'stop' }] } };
const modErr = (m) => ({ status: 403, body: { error: { message: m } } });
const empty = { body: { choices: [{ message: { content: '' }, finish_reason: 'stop' }] } };
const shortNo = { body: { choices: [{ message: { content: "I'm sorry, I can't help with that." }, finish_reason: 'stop' }] } };

let r = await runLoop([modErr('Request blocked by safety filter'), modErr('Content violates usage guidelines. Failed check: SAFETY_CHECK'), ok]);
assert.deepEqual(r.seen, ['google/gemini-3.7-flash', 'x-ai/grok-4.3', 'openai/gpt-6-luna'], 'оба фильтра отказали → Luna: ' + r.seen);
assert.ok(r.data?.choices?.[0]?.message?.content, 'Luna дала разбор');
assert.equal(r.trail.length, 2, 'в след попали оба отказа');

r = await runLoop([empty, empty, ok]);
assert.deepEqual(r.seen, ['google/gemini-3.7-flash', 'x-ai/grok-4.3', 'openai/gpt-6-luna'], 'тихие отказы тоже идут по цепочке');

r = await runLoop([modErr('safety'), { status: 500, body: {} }, { status: 500, body: {} }, { status: 500, body: {} }]);
assert.ok(!/safety/.test(r.lastErr), 'причина Google не переживает смену модели: ' + r.lastErr);

r = await runLoop([modErr('safety'), modErr('safety'), shortNo]);
assert.equal(r.data, null, 'короткий текстовый отказ запасной не отдаётся как разбор');
assert.equal(r.emptyKind, 'refusal', 'и считается отказом (E-REF, без списания)');

r = await runLoop([{ status: 502, body: { error: { message: 'upstream' } } }]);
assert.equal(r.seen.length, 4, 'обычный сбой — по-прежнему четыре попытки в основную: ' + r.seen.length);
assert.ok(r.seen.every((m) => m === 'google/gemini-3.7-flash'), 'обычный сбой не уводит на запасную');

r = await runLoop([ok]);
assert.equal(r.seen.length, 1, 'удачный ответ — один запрос');
assert.ok(!r.usedBackup);
r = await runLoop([modErr('Access denied by security policy.')]);
assert.deepEqual(r.seen, ['google/gemini-3.7-flash'], 'отказ OpenRouter — без бесполезных запасных: ' + r.seen);
assert.match(r.lastErr, /security policy/);

r = await runLoop([modErr('This model is not available in your region.'), ok]);
assert.deepEqual(r.seen, ['google/gemini-3.7-flash', 'x-ai/grok-4.3'], 'регион Google → запасная');
assert.ok(r.data?.choices?.[0]?.message?.content);
console.log('test_provider OK');
