// Бэкап и восстановление KV (RATE_LIMIT) через REST API Cloudflare. Без зависимостей, Node 20+.
//   node kv-backup.mjs dump  > kv.json     — всё ценное: кредиты, покупки, журнал платежей, рефералка…
//   node kv-backup.mjs restore kv.json     — записать обратно (перетирает одноимённые ключи!)
// Нужны CF_API_TOKEN (права Workers KV Storage) и CF_ACCOUNT_ID. Ежедневно гоняет
// .github/workflows/kv-backup.yml: файл шифруется и лежит артефактом 30 дней (README «Бэкап KV»).
// В вывод не печатаем значения: логи Actions в публичном репо видны всем.
import fs from 'fs';

const NS = '252f7860538642e0a684414741893076';
// Не бэкапим то, что восстанавливается само или ничего не стоит: кэш отчётов, сессии (30 дней,
// перелогин), ники (собираются заново), язык, счётчики воронки и лимиты по IP.
const SKIP = new Set(['rep', 'roast', 'sess', 'uname', 'lang', 'fn', 'fnerr', 'fnscan', 'aicolo', 'aifail', 'gst', 'd', 'qd', 'sub', 'g', 'gc']);
// Значение у этих всегда «1» — храним только имена ключей (user: — 80 тыс. адресатов рассылок).
const KEYS_ONLY = new Set(['user']);
const ONLY = process.env.KV_PREFIX || '';   // для проверки: бэкап одного префикса

const base = `https://api.cloudflare.com/client/v4/accounts/${process.env.CF_ACCOUNT_ID}/storage/kv/namespaces/${NS}`;
async function cf(path, init = {}) {
  for (let i = 0; ; i++) {
    const r = await fetch(base + path, { ...init, headers: { Authorization: `Bearer ${process.env.CF_API_TOKEN}`, 'Content-Type': 'application/json' } });
    if (r.status === 429 && i < 5) { await new Promise((ok) => setTimeout(ok, 5000 * (i + 1))); continue; }
    const j = await r.json();
    if (!j.success) throw new Error(`${path.split('?')[0]}: ${JSON.stringify(j.errors)}`);
    return j;
  }
}

async function dump() {
  const keys = [];
  let cursor = '';
  do {
    const j = await cf(`/keys?limit=1000${ONLY ? '&prefix=' + encodeURIComponent(ONLY) : ''}${cursor ? '&cursor=' + cursor : ''}`);
    for (const k of j.result) if (!SKIP.has(k.name.split(':')[0])) keys.push(k);
    cursor = j.result_info?.cursor || '';
  } while (cursor);
  const out = [], fetchKeys = keys.filter((k) => !KEYS_ONLY.has(k.name.split(':')[0]));
  for (const k of keys) if (KEYS_ONLY.has(k.name.split(':')[0])) out.push({ key: k.name, value: '1', ...(k.expiration && { expiration: k.expiration }) });
  for (let i = 0; i < fetchKeys.length; i += 100) {
    const part = fetchKeys.slice(i, i + 100);
    const j = await cf('/bulk/get', { method: 'POST', body: JSON.stringify({ keys: part.map((k) => k.name) }) });
    for (const k of part) {
      const v = j.result.values[k.name];
      if (v != null) out.push({ key: k.name, value: v, ...(k.expiration && { expiration: k.expiration }) });
    }
  }
  if (!out.some((x) => x.key === 'translog') && !ONLY) throw new Error('translog не попал в бэкап');
  process.stdout.write(JSON.stringify(out));
  console.error(`kv-backup: ${out.length} ключей`);
}

async function restore(file) {
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  const now = Date.now() / 1000;
  // Истёкшие ключи не возвращаем; до истечения меньше минуты — API такое не примет.
  const live = rows.filter((r) => !r.expiration || r.expiration > now + 120);
  for (let i = 0; i < live.length; i += 5000) await cf('/bulk', { method: 'PUT', body: JSON.stringify(live.slice(i, i + 5000)) });
  console.error(`kv-restore: записано ${live.length} из ${rows.length}`);
}

const [cmd, arg] = process.argv.slice(2);
if (!process.env.CF_API_TOKEN || !process.env.CF_ACCOUNT_ID) { console.error('нужны CF_API_TOKEN и CF_ACCOUNT_ID'); process.exit(1); }
await (cmd === 'dump' ? dump() : cmd === 'restore' && arg ? restore(arg) : Promise.reject(new Error('dump | restore FILE')));
