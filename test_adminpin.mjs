// Админ по нику привязан к первому id (adminpin:): ник, перешедший к другому, прав не даёт.
import fs from 'fs';
const src = fs.readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const a = src.indexOf('async function isAdminUser'), b = src.indexOf('\n}\n', a) + 2;
const adminNames = (env) => env.ADMIN_USERNAMES.split(',');
const isAdminUser = new Function('adminNames', `${src.slice(a, b)}; return isAdminUser;`)(adminNames);
const kv = new Map(), env = { ADMIN_USERNAMES: 'boss,helper', RATE_LIMIT: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); } } };
const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } };
ok(await isAdminUser(env, { id: 1, username: 'boss' }), 'первый вход админа');
ok(kv.get('adminpin:boss') === '1', 'ник привязан к id');
ok(await isAdminUser(env, { id: 1, username: 'boss' }), 'тот же id — админ');
ok(!(await isAdminUser(env, { id: 2, username: 'boss' })), 'чужой id с тем же ником — не админ');
ok(!(await isAdminUser(env, { id: 3, username: 'nobody' })), 'не из списка');
ok(!(await isAdminUser(env, { id: 4 })), 'без ника');
ok(!/adminNames\(env\)\.includes\((msg|cq|user)\./.test(src), 'проверка по одному нику вернулась');
console.log('ok test_adminpin');
