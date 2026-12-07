// Бесплатный разбор новичка — обрезка полного (teaserCut в worker.js). Балл обязан совпасть с полным:
// иначе после оплаты человек видит другую цифру (замер 07.12: 72 пары из 100 расходились).
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const w = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const pick = (re) => { const m = w.match(re); assert.ok(m, 'нет в worker.js: ' + re); return m[0]; };
const cut = new Function(pick(/^var METHOD_KEYS = .*$/m) + pick(/^function teaserCut[\s\S]*?^\}/m) + 'return teaserCut;')();
const full = `HARMONY: 5.8 -- Трети ровные.
DIMORPHISM: 4.8 -- Мягкое надбровье.
**ANGULARITY**: 5.3 -- Скулы видны.
SKIN: 6.8
HAIR: 5.8
MOUTH: 6.0 -- Губы полные.
EYES: 5.7/10 -- Открытый взгляд.
SYMMETRY: 5.8 -- Мелкая асимметрия.
NOSE: 5.5 -- Прямая спинка.
EARS: 5.2 -- Прижаты.

ОБЩИЙ_ВЕРДИКТ:
Сильные стороны и слабые.

РЕКОМЕНДАЦИИ:
1. Softmax: стрижка.
6. Hardmax: что-то.`;
const c = cut(full);
assert.ok(!/РЕКОМЕНДАЦИИ|Softmax|Hardmax/.test(c), 'рекомендации не должны уходить бесплатно');
assert.ok(c.includes('ОБЩИЙ_ВЕРДИКТ:\nСильные стороны и слабые.'), 'вердикт остаётся');
assert.ok(c.includes('HARMONY: 5.8 -- Трети ровные.') && c.includes('**ANGULARITY**: 5.3 -- Скулы видны.'), 'две фразы остаются');
for (const [k, v] of [['DIMORPHISM', '4.8'], ['MOUTH', '6.0'], ['EYES', '5.7'], ['SYMMETRY', '5.8'], ['NOSE', '5.5'], ['EARS', '5.2']])
  assert.ok(new RegExp('^' + k + ': ' + v.replace('.', '\\.') + '$', 'm').test(c), k + ' — только число, без фразы');
// Полный разбор после оплаты читается из кэша, а не новым запросом.
assert.match(w, /if \(isTeaser\) \{ await env\.RATE_LIMIT\.put\(await photoCacheKey\(tgid, imgs, body\.lang, false\), text, ttl\); text = teaserCut\(text\); \}/);
assert.ok(!/FREE_TEASER_SUFFIX/.test(w), 'отдельного тизер-запроса больше нет');
console.log('ok teasercut');
