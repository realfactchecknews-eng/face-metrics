// «4 столпа» в отчёте (29.11.2026): Harmony %, Angularity, Dimorphism, Misc — из тех же чисел,
// что и PSL. Запуск: node test_pillars.mjs
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const app = readFileSync('app.js', 'utf8');
const pick = (re) => { const m = app.match(re); assert.ok(m, 'нет ' + re); return m[0]; };
const f = new Function(`${pick(/var FEATURE_WEIGHTS = \{[^}]*\};/)} ${pick(/var PILLAR_WEIGHTS = \{[^}]*\};/)} ${pick(/^function pillarValues[\s\S]*?^\}/m)} return { pillarValues, FEATURE_WEIGHTS, PILLAR_WEIGHTS };`)();
const p = { HARMONY: 4.5, DIMORPHISM: 4.2, ANGULARITY: 4.1, SKIN: 5, HAIR: 5, MOUTH: 5, EYES: 4.5, SYMMETRY: 5, NOSE: 4.4, EARS: 4.8 };
const v = f.pillarValues(p);
assert.deepStrictEqual([v.harm, v.ang, v.dim], [4.5, 4.1, 4.2], 'столпы — ровно оценки модели');
// Misc = взвешенные черты, те же веса, что в формуле PSL; кожа и волосы не входят.
const misc = Object.entries(f.FEATURE_WEIGHTS).reduce((s, [k, w]) => s + p[k] * w, 0);
assert.strictEqual(v.misc, Math.round(misc * 10) / 10);
assert.strictEqual(f.pillarValues({ ...p, SKIN: 1, HAIR: 1 }).misc, v.misc, 'кожа и волосы не двигают Misc');
assert.ok(Math.abs(Object.values(f.FEATURE_WEIGHTS).reduce((a, b) => a + b, 0) - 1) < 1e-9, 'веса черт в сумме 1 — Misc на шкале 0-10');
assert.strictEqual(f.pillarValues({ HARMONY: 5 }), null, 'старый отчёт без чисел — блока нет');
// Гармония в процентах = HARMONY × 10 (5 — обычный человек → 50%), а не отдельный счёт по точкам.
assert.match(pick(/^function renderPillars[\s\S]*?^\}/m), /Math\.round\(v\.harm \* 10\) \+ "%"/);
// На тизере Misc закрыт; блок вызывается из отчёта.
assert.match(pick(/^function renderPillars[\s\S]*?^\}/m), /isTeaser \? null : v\.misc/);
assert.match(app, /renderPillars\(parsed, isTeaser\);/);
console.log('столпы: все проверки пройдены');
