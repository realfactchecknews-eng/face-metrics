// Вызов другу: сервер принимает от браузера только балл 0–8 и восемь оценок 0–10, без фото.
import fs from 'fs';
import assert from 'assert';
const w = fs.readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const a = fs.readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const keys = w.match(/^const CHAL_KEYS = .*$/m)[0];
const fn = w.match(/^function chalScores[\s\S]*?^\}/m)[0];
const chalScores = new Function(keys + '\n' + fn + '\nreturn chalScores;')();
const cats = { HARMONY: 6.2, ANGULARITY: 5.8, DIMORPHISM: 7.1, SYMMETRY: 6.8, EYES: 7.4, MOUTH: 5.5, NOSE: 5.9, EARS: 6.1 };
assert.deepEqual(chalScores({ psl: 5.14, cats }), { p: 5.1, c: cats });
assert.equal(chalScores({ psl: 9, cats }), null, 'балл выше 8 пропущен');
assert.equal(chalScores({ psl: 5, cats: { ...cats, EYES: 11 } }), null, 'оценка выше 10 пропущена');
assert.equal(chalScores({ psl: 5, cats: { ...cats, EYES: undefined } }), null, 'пустая категория пропущена');
assert.equal(chalScores({ psl: 'x', cats }), null);
// Ключи категорий сайта и сервера совпадают — иначе вызов всегда отклоняется.
const site = [...a.match(/var SCORED_CATS = \[[\s\S]*?\];/)[0].matchAll(/key: "([A-Z]+)"/g)].map((m) => m[1]);
assert.deepEqual(site.slice().sort(), JSON.parse(keys.match(/\[.*\]/)[0].replace(/'/g, '"')).sort());
const api = w.match(/^async function challengeApi[\s\S]*?^\}/m)[0];
assert.ok(!/photo|image|img/i.test(api), 'в вызов попало фото');
console.log('вызов другу: все проверки прошли');
