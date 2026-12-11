// Источник захода (11.12): fmVisitSource в visit.js и фильтр FUNNEL_SRC в worker.js должны совпадать,
// иначе настоящие источники молча падают в «other». Статьи подключают visit.js, он есть в деплое.
import fs from 'fs';
import assert from 'assert';
const rd = (f) => fs.readFileSync(new URL('./' + f, import.meta.url), 'utf8');
const vis = rd('visit.js'), worker = rd('worker.js'), app = rd('app.js');
const SRC = /const FUNNEL_SRC = '([^']+)'/.exec(worker)[1];
const reVisit = new RegExp(`^(${SRC})$`), reArt = new RegExp(`^[a-z0-9_-]{1,30}:(${SRC})$`);
const fns = vis.slice(0, vis.indexOf('(function () {'));
const run = (o) => new Function('location', 'document', 'navigator', 'window', fns + 'return fmVisitSource(' + JSON.stringify(o.mini ?? null) + ');')(
  { search: o.search || '', hostname: 'facerate.ru' }, { referrer: o.ref || '' }, { userAgent: o.tg ? 'Telegram-Android' : 'Chrome' }, {});
const cases = [
  [{}, 'direct'], [{ tg: true }, 'tg'], [{ mini: '' }, 'mini'], [{ mini: 'ads_Konk1' }, 'mini_ads_konk1'],
  [{ mini: 'analyze' }, 'mini'], [{ search: '?utm_source=Telegram&x=1' }, 'utm_telegram'],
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
  assert.ok(reVisit.test(got), `воркер отбросит «${got}» в other`);
  assert.ok(reArt.test('kak-sfotografirovatsya:' + got), `статья с «${got}» уйдёт в other`);
}
assert.ok(!reVisit.test('<script>') && !reArt.test('x:<b>'), 'фильтр пропускает мусор');
assert.match(app, /fmStep\("visit", window\.fmVisitSource \? fmVisitSource\(TG_MINI/);
const idx = rd('index.html');
assert.ok(idx.indexOf('visit.js') > 0 && idx.indexOf('visit.js') < idx.indexOf('app.js?v='), 'visit.js грузится до app.js');
assert.match(rd('.github/workflows/deploy.yml'), /app\.js visit\.js/, 'visit.js не попадёт на сайт');
for (const f of fs.readdirSync(new URL('.', import.meta.url)).filter((f) => /\.html$/.test(f) && !/^(_|index|google|yandex|wallet|giveaway|feedback|token|terms|privacy)/.test(f))) {
  assert.match(rd(f), /<script src="visit\.js\?v=\d+" data-art><\/script>/, `${f} без счётчика статей`);
}
console.log('test_visitsrc ok');
