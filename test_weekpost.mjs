// «Неделя в цифрах»: пост собирается из счётчиков pslst: и уходит в канал. Проверяем
// пороги тиров (копия PSL_TIERS из app.js), проценты, топ-1% и отказ на малой выборке.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const w = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const a = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const pick = (re) => { const m = w.match(re); assert.ok(m, 'не нашёл в worker.js: ' + re); return m[0]; };
const { weekPostText, WEEK_TIERS } = new Function(
  ['WEEK_CATS', 'WEEK_TIERS', 'WEEK_MIN_N', 'RU_MONTHS'].map((n) => pick(new RegExp('^const ' + n + ' = .*$', 'm'))).join('\n')
  + '\n' + pick(/^function weekPostText[\s\S]*?^\}/m) + '\nreturn { weekPostText, WEEK_TIERS };')();

// Пороги совпадают с сайтом: иначе в канале «MTN» будет не тем MTN, что в отчёте.
const site = [...a.match(/var PSL_TIERS = \[[\s\S]*?\];/)[0].matchAll(/\[([\d.]+),\s*'(\w+)'/g)].map((m) => [+m[1], m[2]]);
const th = (key) => site.find(([, k]) => k === key)[0];
assert.deepEqual(WEEK_TIERS.map((t) => t[0]), [th('chadlite'), th('htn'), th('mtn'), th('ltn'), 0], 'пороги тиров разъехались с PSL_TIERS');

const s = { days: ['2026-12-07', '2026-12-08', '2026-12-13'],
  h: { '5.6': 1, '5.3': 1, '4.8': 18, '3.9': 60, '3.2': 15, '2.6': 5 }, lo: { EYES: 40, NOSE: 10 }, hi: { NOSE: 30, EYES: 2 } };
const t = weekPostText(s);
assert.ok(t.includes('7–13 декабря'), t);
assert.ok(t.includes('Разобрано лиц за неделю: 100.'), t);
assert.ok(t.includes('Chadlite и выше — 2%') && t.includes('HTN — 18%') && t.includes('MTN — 60%') && t.includes('LTN — 15%') && t.includes('Sub-3 и ниже — 5%'), t);
assert.ok(t.includes('начинался с 5,6'), 'топ-1% из 100 — самый высокий балл: ' + t);
assert.ok(t.includes('слабая черта — глаза (у 40%)') && t.includes('сильная — нос (у 30%)'), t);
assert.equal(weekPostText({ days: ['2026-12-08'], h: { '4.0': 49 }, lo: {}, hi: {} }), null, 'меньше 50 разборов — пост не собираем');

// Счётчик вызывается только для свежих обычных разборов.
assert.ok(/if \(!isMeasure && !body\.compare\) await pslStatBump\(/.test(w), 'pslStatBump должен пропускать замеры и дуэли');
console.log('test_weekpost ok');
