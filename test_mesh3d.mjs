// 3D-сетка: выпрямление головы по матрице и симметрия (faceSymmetry). Исполняем
// настоящие функции из app.js на синтетическом лице.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const a = readFileSync('app.js', 'utf8');
const grab = (re) => { const m = a.match(re); assert.ok(m, 'не нашёл в app.js: ' + re); return m[0]; };
const { mesh3dPoints, faceSymmetry, PAIRS } = new Function(
  grab(/^var MESH3D_SYM_PAIRS = [\s\S]*?;$/m) + '\n' + grab(/^var MESH3D_MID = .*;$/m) + '\n' +
  grab(/^var SYM_UP = .*;$/m) + '\n' + grab(/^var SYM_DEC = .*;/m) + '\n' +
  grab(/^function mesh3dPoints[\s\S]*?^\}/m) + '\n' + grab(/^function faceSymmetry[\s\S]*?^\}/m) +
  '\nreturn { mesh3dPoints, faceSymmetry, PAIRS: MESH3D_SYM_PAIRS };')();

// Симметричное лицо: пары зеркальны относительно X=0, всё прочее на средней линии, зрачки ±30.
function face() {
  const P = Array.from({ length: 478 }, (_, i) => ({ X: 0, Y: (i % 40) - 20, Z: -5 }));
  PAIRS.forEach(([l, r], k) => { const y = k * 3 - 30, x = 10 + (k % 5) * 6; P[l] = { X: -x, Y: y, Z: 0 }; P[r] = { X: x, Y: y, Z: 0 }; });
  P[33] = { X: -30, Y: -10, Z: 0 }; P[263] = { X: 30, Y: -10, Z: 0 }; P[468] = { X: -24, Y: -10, Z: 0 }; P[473] = { X: 24, Y: -10, Z: 0 };
  return P;
}
const asLm = (P) => P.map((q) => ({ x: 500 + q.X, y: 400 + q.Y, z: q.Z }));
const sym = faceSymmetry(asLm(face()), null);
assert.ok(sym.pct >= 99 && !sym.rough, 'ровное лицо должно быть ровнее почти всех, вышло ' + sym.pct);

// Жалоба 06.12: заметный перекос обязан падать в нижнюю четверть, а не оставаться «90%».
// Глаз ниже на 8% межзрачкового (~4 мм): на живых лицах FRLL такой перекос даёт медиану 8%.
const eye = face();
[33, 133, 159, 145].forEach((i) => { eye[i] = { ...eye[i], Y: eye[i].Y + 0.08 * 48 }; });
assert.ok(faceSymmetry(asLm(eye), null).pct < 25, 'опущенный глаз должен ронять симметрию, вышло ' + faceSymmetry(asLm(eye), null).pct);
// Подбородок и низ лица уведены вбок.
const chin = face();
[0, 17, 152, 175, 199].forEach((i) => { chin[i] = { ...chin[i], X: chin[i].X + 0.06 * 48 }; });
assert.ok(faceSymmetry(asLm(chin), null).pct < 25, 'уведённый подбородок должен ронять симметрию');

// Голова повёрнута больше 3.5°: замер раздувается вдвое (calibration/sym) — помечаем.
const yawM = new Float32Array(16); const yw = 10 * Math.PI / 180;
yawM[0] = Math.cos(yw); yawM[2] = -Math.sin(yw); yawM[5] = 1; yawM[8] = Math.sin(yw); yawM[10] = Math.cos(yw); yawM[15] = 1;
assert.equal(faceSymmetry(asLm(face()), yawM).rough, true, 'поворот 10° должен помечаться');

// Выпрямление: голову завалили на 20°, после mesh3dPoints линия глаз снова горизонтальна.
const th = 20 * Math.PI / 180, R = [[Math.cos(th), -Math.sin(th), 0], [Math.sin(th), Math.cos(th), 0], [0, 0, 1]];
const matrix = new Float32Array(16);
for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) matrix[4 * j + i] = R[i][j]; // по столбцам, как у MediaPipe
matrix[15] = 1;
const lm = face().map((q) => {
  const cam = [q.X, -q.Y, -q.Z], r = R.map((row) => row[0] * cam[0] + row[1] * cam[1] + row[2] * cam[2]);
  return { x: 500 + r[0], y: 400 - r[1], z: -r[2] };
});
const tiltBefore = Math.atan2(lm[263].y - lm[33].y, lm[263].x - lm[33].x) * 180 / Math.PI;
const M = mesh3dPoints(lm, matrix);
const tiltAfter = Math.atan2(M.P[263].Y - M.P[33].Y, M.P[263].X - M.P[33].X) * 180 / Math.PI;
assert.ok(Math.abs(tiltBefore) > 15, 'тестовое лицо должно быть завалено');
assert.ok(Math.abs(tiltAfter) < 0.5, 'после выпрямления линия глаз горизонтальна, вышло ' + tiltAfter);
assert.deepEqual(mesh3dPoints(lm, null).P, mesh3dPoints(lm, null).P0, 'без матрицы сетка как на фото');

// Сетка — украшение: её сбой не должен ломать ни гейт, ни отчёт.
assert.match(a, /try \{ renderMeshBlock\(isTeaser, skipSideEffects\); \} catch/, 'сбой сетки ломает отчёт');
assert.match(a, /try \{ renderGateGeo\(\); \} catch/, 'сбой сетки ломает гейт');
// Пример до загрузки фото: эталонная маска целая, рёбра не выходят за точки, при сбое прячется сетка, диалог оставляет подсказку.
const demo = JSON.parse(readFileSync('assets/demo-face.json', 'utf8'));
assert.equal(demo.v.length, 468, 'в эталоне 468 точек');
assert.ok(demo.e.length > 1000 && demo.e.every(([x, y]) => x >= 0 && y < 468 && x !== y), 'рёбра эталона битые');
assert.match(a, /catch\(function \(\) \{\s*var mesh = document\.getElementById\("demoMesh"\);\s*mesh\.hidden = true;\s*document\.getElementById\("demoChips"\)\.textContent = [\s\S]{1,250}Не удалось загрузить 3D-модель/, 'сбой примера — скрыть сетку и показать подсказку в диалоге');
assert.match(a, /try \{ initDemo\(\); \} catch/, 'сбой примера не должен ломать страницу');
console.log('3D-сетка: все проверки прошли');
