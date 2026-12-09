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
assert.ok(t.includes('7-13 декабря'), t);
assert.ok(t.includes('за неделю 100 разборов'), t);
assert.ok(t.includes('Chadlite и выше: 2%') && t.includes('HTN: 18%') && t.includes('MTN: 60%') && t.includes('LTN: 15%') && t.includes('Sub-3 и ниже: 5%'), t);
assert.ok(t.includes('нужно было 5,6+'), 'топ-1% из 100 — самый высокий балл: ' + t);
assert.ok(t.includes('слабая черта у людей глаза (у 40%)') && t.includes('самая сильная нос (у 30%)'), t);
assert.equal(weekPostText({ days: ['2026-12-08'], h: { '4.0': 49 }, lo: {}, hi: {} }), null, 'меньше 50 разборов — пост не собираем');

// Счётчик вызывается только для свежих обычных разборов.
assert.ok(/if \(!isMeasure && !body\.compare\) await pslStatBump\(/.test(w), 'pslStatBump должен пропускать замеры и дуэли');
console.log('test_weekpost ok');

// Банки рубрик: лимиты Telegram на опрос и живые ссылки у терминов.
const banks = new Function(pick(/^const CH_POLLS = \[[\s\S]*?^\];/m) + '\n' + pick(/^const CH_TERMS = \[[\s\S]*?^\];/m) + '\nreturn { CH_POLLS, CH_TERMS };')();
for (const p of banks.CH_POLLS) {
  assert.ok(p.q.length <= 300, 'вопрос длиннее 300: ' + p.q);
  assert.ok(p.o.length >= 2 && p.o.length <= 10, 'вариантов 2-10: ' + p.q);
  assert.ok(p.o.every((x) => x.length <= 100), 'вариант длиннее 100: ' + p.q);
}
const deploy = readFileSync(new URL('./.github/workflows/deploy.yml', import.meta.url), 'utf8');
for (const t of banks.CH_TERMS) {
  const [page, anchor] = t.u.split('#');
  assert.ok(deploy.includes(page), 'страницы нет в деплое: ' + page);
  if (anchor) assert.ok(readFileSync(new URL('./' + page, import.meta.url), 'utf8').includes(`id="${anchor}"`), 'нет якоря ' + t.u);
  assert.ok((`📖 Термин недели: ${t.t}\n\n${t.d}`).length < 4096, 'термин длиннее сообщения');
}
console.log('test_weekpost banks ok', banks.CH_POLLS.length, banks.CH_TERMS.length);
// Опрос «самая слабая черта» обязан содержать все восемь категорий: 08.12 чаще всех слабым был
// диморфизм, а его в вариантах не было — правильный ответ нельзя было выбрать.
const weak = banks.CH_POLLS.find((p) => /самой слабой/.test(p.q));
for (const c of ['Глаза', 'Нос', 'Рот', 'Уши', 'Симметрия', 'Угловатость', 'Диморфизм', 'Гармония'])
  assert.ok(weak.o.some((x) => x.startsWith(c.toLowerCase())), 'в опросе нет категории ' + c);

// Длинных тире в текстах канала нет (просьба владельца 09.12, память stil-postov-kanala).
const chanText = [...banks.CH_POLLS.flatMap((p) => [p.q, ...p.o]), ...banks.CH_TERMS.flatMap((x) => [x.t, x.d]), t];
assert.ok(chanText.every((x) => !x.includes('—')), 'в тексте для канала длинное тире: ' + chanText.find((x) => x.includes('—')));
assert.ok(weekPostText({ days: ['2026-12-08'], h: { '4.0': 52 }, lo: {}, hi: {} }).includes('52 разбора'), 'склонение');
assert.ok(weekPostText({ days: ['2026-12-08'], h: { '4.0': 51 }, lo: {}, hi: {} }).includes('51 разбор,'), 'склонение');
assert.ok(weekPostText({ days: ['2026-12-08'], h: { '4.0': 52 }, lo: {}, hi: {} }).startsWith('📊 неделя в цифрах, 8 декабря'), 'один день без «8-8»');
