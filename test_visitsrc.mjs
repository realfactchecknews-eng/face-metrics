// Источник захода (11.12): visitSource в app.js и фильтр fnsrc в worker.js должны совпадать,
// иначе настоящие источники молча падают в «other».
import fs from 'fs';
import assert from 'assert';
const app = fs.readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const worker = fs.readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const i = app.indexOf('function visitSource()');
const fnSrc = app.slice(i, app.indexOf('\n}\n', i) + 2);
const re = new Function('return ' + /visit: \['fnsrc', (\/.*\/)\]/.exec(worker)[1])();
const run = (o) => new Function('TG_MINI', 'location', 'document', 'isTgInAppBrowser', fnSrc + 'return visitSource();')(
  o.mini || null, { search: o.search || '', hostname: 'facerate.ru' }, { referrer: o.ref || '' }, () => !!o.tg);
const cases = [
  [{}, 'direct'], [{ tg: true }, 'tg'], [{ mini: { start: '' } }, 'mini'], [{ mini: { start: 'ads_Konk1' } }, 'mini_ads_konk1'],
  [{ mini: { start: 'analyze' } }, 'mini'], [{ search: '?utm_source=Telegram&x=1' }, 'utm_telegram'],
  [{ ref: 'https://yandex.ru/search/?text=psl' }, 'yandex'], [{ ref: 'https://ya.ru/' }, 'yandex'],
  [{ ref: 'https://www.google.com/' }, 'google'], [{ ref: 'https://www.google.co.uk/' }, 'google'],
  [{ ref: 'https://t.me/facerate' }, 'tg'], [{ ref: 'https://www.tiktok.com/@x' }, 'tiktok'], [{ ref: 'https://vk.com/wall' }, 'vk'],
  [{ ref: 'https://m.youtube.com/' }, 'youtube'], [{ ref: 'https://duckduckgo.com/' }, 'search'],
  [{ ref: 'https://facerate.ru/fwhr.html' }, 'art_fwhr'], [{ ref: 'https://facerate.ru/' }, 'art_index'],
  [{ ref: 'https://some-blog.example.org/post' }, 'ref_some-blog.example.org'],
];
for (const [o, want] of cases) {
  const got = run(o);
  assert.equal(got, want, JSON.stringify(o));
  assert.ok(re.test(got), `воркер отбросит «${got}» в other`);
}
assert.ok(!re.test('<script>'), 'фильтр пропускает мусор');
assert.match(app, /fmStep\("visit", visitSource\(\)\)/);
console.log('test_visitsrc ok');
