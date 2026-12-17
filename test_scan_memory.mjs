// Exercise the production detector wrapper without a network or personal photos.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync('app.js', 'utf8');
const wrapper = source.match(/^function detectScanFrame[\s\S]*?^}/m)[0];
function simulate(fault, width = 4032, height = 3024) {
  const events = [], frames = [], detected = [];
  const document = { createElement() {
    const fail = !frames.length || fault === 'permanent';
    const canvas = { getContext() {
      if (fail && fault === 'CANVAS') return null;
      return { drawImage() { if (fail && fault === 'DRAW') throw Error('draw'); } };
    }};
    frames.push(canvas);
    return canvas;
  }};
  const detect = new Function('document','fmStep','let _scanStage;'+wrapper+';return detectScanFrame;')
    (document, (...args) => events.push(args));
  const run = () => detect({naturalWidth:width,naturalHeight:height}, { detect(c) {
    detected.push([c.width,c.height]);
    if (fault === 'permanent' || (fault === 'DETECT' && detected.length === 1)) throw Error('detect');
    return {faceLandmarks:fault === 'NOFACE' ? [] : [[{}]]};
  }});
  return {run,events,frames,detected};
}
for (const fault of ['CANVAS','DRAW','DETECT']) {
  const s = simulate(fault);
  s.run();
  assert.equal(s.frames[0].width,0);
  assert.deepEqual(s.detected.at(-1),[2048,1536]);
  assert.deepEqual(s.events,[['scan_retry',fault],['scan_recovered']]);
}
for (const fault of ['NOFACE',null]) {
  const s = simulate(fault);
  s.run();
  assert.deepEqual(s.detected,[[4032,3024]]);
  assert.deepEqual(s.events,[]);
}
const broken = simulate('permanent',3024,4032);
assert.throws(broken.run,/detect/);
assert.deepEqual(broken.detected,[[3024,4032],[1536,2048]]);
assert.deepEqual(broken.events,[['scan_retry','DETECT']]);
const small = simulate('DETECT',800,600);
assert.throws(small.run,/detect/);
assert.equal(small.frames.length,1);
