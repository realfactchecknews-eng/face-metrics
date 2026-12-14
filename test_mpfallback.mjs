// 13-14.12.2026 GitHub Pages отдавал пустой vision_bundle.mjs, скан падал у всех. Если локальная
// MediaPipe не собралась, initFaceLandmarker обязан взять запасной адрес (та же версия, что в vendor).
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const a = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const init = a.match(/^async function initFaceLandmarker\(\)[\s\S]*?^\}/m)[0];
const steps = [];
const run = new Function('buildFaceLandmarker', 'fmStep', 'MP_LOCAL', 'MP_CDN',
  'let faceLandmarker = null;\n' + init + '\nreturn initFaceLandmarker;');
const MP_LOCAL = { lib: 'local' }, MP_CDN = { lib: 'cdn' };
const broken = run(async (src) => { if (src === MP_LOCAL) throw new TypeError("reading 'forVisionTasks'"); return 'fl:' + src.lib; }, (s) => steps.push(s), MP_LOCAL, MP_CDN);
assert.equal(await broken(), 'fl:cdn', 'битый vendor → запасной адрес');
assert.deepEqual(steps, ['mp_cdn'], 'переход на запасной считается в воронке');
const fine = run(async (src) => 'fl:' + src.lib, () => assert.fail('лишний шаг'), MP_LOCAL, MP_CDN);
assert.equal(await fine(), 'fl:local', 'целый vendor → свой адрес');
// Версия запасной библиотеки та же, что лежит в vendor (сверено байт в байт 14.12: 0.10.35).
assert.ok(a.includes('@mediapipe/tasks-vision@0.10.35/vision_bundle.mjs') && a.includes('@mediapipe/tasks-vision@0.10.35/wasm'), 'версия jsDelivr ≠ vendor');
console.log('test_mpfallback ok');
