import fs from 'fs';
const src = fs.readFileSync(new URL("./worker.js", import.meta.url), 'utf8');
const cut = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
const code = cut('async function orCredits', 'async function checkOpenRouterBalance') + cut('async function orText', '// Вызывается раз в час');
const kv = new Map();
const env = { OPENROUTER_API_KEY: 'x', RATE_LIMIT: { get: async (k) => kv.get(k) ?? null } };
const day = (d) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
kv.set(`orused:${day(0)}`, '100'); kv.set(`orused:${day(1)}`, '96'); kv.set(`orused:${day(7)}`, '72'); kv.set(`fn:${day(1)}:result`, '356');
globalThis.fetch = async () => ({ json: async () => ({ data: { total_credits: 150, total_usage: 101.5 } }) });
const orText = new Function(code + '; return orText;')();
const t = await orText(env); console.log(t);
if (!t.includes('Осталось: $48.50') || !t.includes('Сегодня (с 00 UTC): $1.50') || !t.includes('Вчера: $4.00') || !t.includes('7 дней: $29.50')) throw new Error('bad');
console.log('ok');

// Вечерняя сводка: деньги за 24 часа по валютам и тарифам, старые покупки не попадают.
{
  const d = src.slice(src.indexOf('async function digestText'), src.indexOf('async function eveningDigest'));
  const now = Date.now();
  const list = [{ ts: now - 3600e3, currency: 'RUB', amount: 79, pack: 'p1' }, { ts: now - 7200e3, currency: 'XTR', amount: 142, pack: 'p5' },
    { ts: now - 1800e3, currency: 'RUB', amount: 79, pack: 'p1' }, { ts: now - 30 * 3600e3, currency: 'RUB', amount: 999, pack: 'm1' }];
  const kv2 = new Map([['digest:orused', '97.5']]);
  const env2 = { OPENROUTER_API_KEY: 'x', RATE_LIMIT: { get: async (k) => kv2.get(k) ?? null, put: async (k, v) => kv2.set(k, v) } };
  const fn = new Function('getList', 'orCredits', d + '; return digestText;')(async () => list, async () => ({ total: 150, used: 101.5 }));
  const t = await fn(env2, false); console.log(t);
  if (!t.includes('Покупок: 3 · 158 ₽ + 142 ⭐') || !t.includes('p1 ×2, p5 ×1') || !t.includes('осталось $48.50 · за сутки −$4.00') || kv2.get('digest:orused') !== '101.5') throw new Error('digest bad');
  console.log('digest ok');
}
