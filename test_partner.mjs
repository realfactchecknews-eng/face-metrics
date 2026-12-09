// Партнёрка на автомате: разбор чисел анкеты, код из ника, запрет заработка на своей покупке.
import fs from 'fs';
const src = fs.readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const cut = (name) => { const i = src.indexOf(name); const j = src.indexOf('\n}\n', i); return src.slice(i, j + 2); };
let ok = 0; const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, a, b); process.exit(1); } ok++; };

const parseCount = new Function(cut('function parseCount') + 'return parseCount;')();
eq(parseCount('12000'), 12000, 'plain'); eq(parseCount('12 000'), 12000, 'space');
eq(parseCount('12к'), 12000, 'к'); eq(parseCount('1.5k'), 1500, 'k'); eq(parseCount('1,5 тыс'), 1500, 'тыс');
eq(parseCount('2млн'), 2000000, 'млн'); eq(Number.isNaN(parseCount('много')), true, 'junk');

// partnerCode: латиница из ника, занятый код получает цифру, пустой ник — FR + хвост id.
const taken = new Set(['IVAN', 'PROMOX']);
const env = { RATE_LIMIT: { get: async (k) => (k.startsWith('promo:') && taken.has(k.slice(6))) ? '{}' : null } };
const refExists = async (_e, c) => taken.has(c);
const partnerCode = new Function('refExists', cut('async function partnerCode') + 'return partnerCode;')(refExists);
eq(await partnerCode(env, 'ivan', 1), 'IVAN2', 'taken ref');
eq(await partnerCode(env, 'promo_x', 1), 'PROMOX2', 'taken promo');
eq(await partnerCode(env, 'anna.blog', 1), 'ANNABLOG', 'sanitize');
eq(await partnerCode(env, '', 123456789), 'FR56789', 'no username');

// Защита от «сам себе партнёр»: и по ссылке, и по промокоду.
eq(/if \(await refOwner\(env, code\) === String\(tgid\)\) return;/.test(cut('async function attributeReferral')), true, 'own link not attributed');
eq(/promo\.ownerTgid \|\| ''\) === String\(tgid\)\) return true/.test(cut('async function trackMediaPromoPurchase')), true, 'own promo no commission');
// Ставка одна для всех и попадает и в ссылку, и в промокод.
const fin = cut('async function partnerFinish');
eq(/createRef\(env, code, [^;]+PARTNER_PCT\)/.test(fin) && /mediaPct: PARTNER_PCT, discount: PARTNER_BUYER_PCT/.test(fin) && /setRefBuyerPct\(env, code, PARTNER_BUYER_PCT\)/.test(fin), true, 'same rate in link and promo');
// Кнопка сайта ведёт в анкету.
eq(fs.readFileSync(new URL('./media.html', import.meta.url), 'utf8').includes('t.me/FaceRateMedia_bot?start=partner'), true, 'site button');
eq(/\\\/start\\s\+partner\$/.test(src), true, 'deep link handled');
// Страница для блогеров: в выкладке, кнопка ведёт в анкету, подвал сайта ссылается на неё.
eq(fs.readFileSync(new URL('./.github/workflows/deploy.yml', import.meta.url), 'utf8').includes('partners.html'), true, 'partners.html deployed');
eq(fs.readFileSync(new URL('./partners.html', import.meta.url), 'utf8').includes('t.me/FaceRateMedia_bot?start=partner'), true, 'partners page button');
eq(src.includes('PARTNER_PCT = 30') && fs.readFileSync(new URL('./partners.html', import.meta.url), 'utf8').includes('<b>30%</b>'), true, 'page rate matches bot');
console.log(`test_partner: ${ok} ok`);
