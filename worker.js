// ─── FaceRate worker: анализ + аккаунты (Telegram) + квоты + Stars-платежи ───
//
// Роуты:
//   POST /            — анализ (нужен token сессии; 1 free/неделю за подписку на канал, дальше кредиты)
//   POST /auth        — вход через Telegram Login Widget (проверка hash)
//   POST /me          — статус аккаунта (квота, кредиты, подписка)
//   POST /buy            — создать инвойс: method=stars|rub|crypto (по умолчанию stars)
//   POST /tg-webhook     — вебхук бота: pre_checkout_query + successful_payment
//   POST /crypto-webhook — вебхук CryptoBot: invoice_paid → начисление
//   POST /lava-webhook   — вебхук Lava.top: payment.success → начисление
//   POST /support-webhook— вебхук саппорт-бота: AI-ответ + эскалация оператору
//
// Секреты: OPENROUTER_API_KEY, TG_BOT_TOKEN, TG_WEBHOOK_SECRET,
//          LAVA_API_KEY + LAVA_OFFER_IDS + LAVA_WEBHOOK_LOGIN/LAVA_WEBHOOK_PASS (карта РФ,
//          приоритетный провайдер — см. блок Lava.top),
//          YUKASSA_PROVIDER_TOKEN (карты РФ через Telegram, фолбэк если Lava не настроена),
//          CRYPTOBOT_TOKEN (Crypto Pay API),
//          SUPPORT_BOT_TOKEN, SUPPORT_ADMIN_ID (куда падают обращения), SUPPORT_WEBHOOK_SECRET (опц.),
//          MEDIA_BOT_TOKEN (бот для медийных партнёров — своя статистика по реф-коду), MEDIA_WEBHOOK_SECRET (опц.).
// KV: RATE_LIMIT.

const CHANNEL = '@wwwfacerateru';        // канал, подписка на который даёт 1 free/неделю
// Оффер на экране результата (13.11.2026): после бесплатного разбора — скидка на всё, кроме
// ведения, на полчаса. 87% покупок случаются в первый час, а продажи на результат упали вдвое.
// Не чаще раза в неделю на человека, иначе её начнут ждать вместо покупки.
const RESULT_OFFER_PCT = 20;
const RESULT_OFFER_MS = 30 * 60 * 1000;
const RESULT_OFFER_EVERY_S = 7 * 24 * 3600;
const LAVA_MIN_RUB = 50;                 // минимальная сумма инвойса у Lava.top — ниже нельзя ни при какой скидке
const FREE_PER_WEEK = 1;                 // бесплатных анализов в неделю подписчику (у всех одинаковый ритм)
const CASHBACK_EVERY = 5;                // каждые N потраченных КУПЛЕННЫХ кредитов -> +1 анализ кешбэком
                                         // (было 3; поднято 30.09 — при среднем чеке 75 ₽ возврат трети выручки)
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
function weekBucket() { return Math.floor(Date.now() / WEEK_MS); } // сброс раз в 7 дней от эпохи

// Флаг «когда-либо покупал» (ставится в recordOrder на любой реальный платёж, без TTL).
// Не путать с промокодами/розыгрышами — те начисляют credits/unlim напрямую и УЖЕ всегда
// дают полный отчёт (идут через mode='paid'/'unlim', тизер применяется только к mode='free').
async function isBuyer(env, tgid) {
  return !!(await env.RATE_LIMIT.get(`everBought:${tgid}`));
}
// Доступен ли сейчас бесплатный анализ — ритм ОДИНАКОВЫЙ для всех (раз в неделю, weekBucket).
// Разница между новичком и тем, кто уже покупал — не в частоте, а в ПОЛНОТЕ отчёта (см. isTeaser).
async function freeQuotaAvailable(env, tgid, buyer) {
  const freeUsed = parseInt(await env.RATE_LIMIT.get(`qw:${tgid}:${weekBucket()}`) || '0', 10);
  return freeUsed < FREE_PER_WEEK;
}
const adminNames = env => (env.ADMIN_USERNAMES || '').split(',').map(s => s.trim()).filter(Boolean);   // кто может создавать промокоды в боте; ники через запятую в секрете ADMIN_USERNAMES
// Админ по нику (ADMIN_USERNAMES), но только с тем id, что носил этот ник при первой админской
// команде (adminpin:, без TTL). Ник в Telegram освобождается и переходит к другому: без привязки
// новый владелец ника получал /grantuser, /testgrant, /post и рассылки. Сменил ник или аккаунт —
// стереть adminpin:{ник} в KV.
async function isAdminUser(env, from) {
  const u = from && from.username;
  if (!u || !adminNames(env).includes(u)) return false;
  const pin = await env.RATE_LIMIT.get(`adminpin:${u}`);
  if (!pin) { await env.RATE_LIMIT.put(`adminpin:${u}`, String(from.id)); return true; }
  return pin === String(from.id);
}
const PACKS = {                          // тарифы: stars — XTR, rub — рубли (ЮKassa/CryptoBot)
  // lavaRub — целевая цена по карте/СБП. Для офферов с isDynamicPrice:true в Lava.top мы сами
  // передаём эту сумму в /invoice (см. createLavaInvoice) — их дашборд НЕ нужно трогать вручную,
  // цена всегда совпадает с тем, что показано на сайте/в боте. rub — цена для крипты (CryptoBot)
  // и запасного ЮKassa-инвойса, ей код тоже управляет напрямую.
  // Подъём p1 30.09.2026: 70 → 99. Это 78% всех покупок (журнал translog за 30 дней:
  // 314 из 399), то есть самый сильный рычаг выручки. 99, а не 100: за сотней у человека
  // другое решение. p5 намеренно НЕ трогаем — на фоне 99 за один анализ пятёрка за 149
  // выглядит выгодно, и часть спроса уходит туда, поднимая средний чек сильнее подъёма.
  // Проверять подъём по ЧИСЛУ покупок в сутки (было 12-13), а не по выручке: выручка
  // вырастет даже при просевшей конверсии и этим обманет. Окно проверки — неделя.
  // old* — "обычная" цена ДО текущей недельной акции (см. SALE_ENDS_AT), показывается
  // зачёркнутой в packsKb()/пейволле сайта, пока акция активна.
  // Повышение цен 21.07.2026: поднят ТОЛЬКО p1 (самый ходовой тариф) — цель специально
  // сделать остальные опции выглядеть выгоднее НА ФОНЕ p1, а не поднять всё сразу. p5/h1/d1/m1
  // оставлены на прежнем уровне (h1/d1 почти не покупают, задирать их бессмысленно). old* у
  // p1 = фактическая предыдущая цена (зачёркивается пока активна акция, см. SALE_ENDS_AT).
  // У остальных old* равны текущей цене — зачёркивания не будет (packsKb: `old && old > cur`).
  p1: { type: 'credits', credits: 1, stars: 69,  rub: 69,   lavaRub: 69,   label: '1 анализ', labelEn: '1 analysis', oldStars: 99,   oldRub: 99,   oldLavaRub: 99 },
  p5: { type: 'credits', credits: 5, stars: 149,  rub: 149,  lavaRub: 149,  label: '5 анализов', labelEn: '5 analyses', oldStars: 149,   oldRub: 149,  oldLavaRub: 149 },
  h1: { type: 'unlim',  hours: 1,    stars: 199, rub: 199,  lavaRub: 199,  label: 'Безлимит на час', labelEn: 'Hour unlimited', oldStars: 199,  oldRub: 199,  oldLavaRub: 199 },
  d1: { type: 'unlim',  hours: 24,   stars: 299, rub: 299,  lavaRub: 299,  label: 'Безлимит на день', labelEn: 'Day unlimited', oldStars: 299,  oldRub: 299,  oldLavaRub: 299 },
  // Разовый месяц (без автопродления). Чтобы включить Stars-подписку с автопродлением,
  // верни type:'sub' и period:2592000 — но сначала активируй подписки бота в @BotFather,
  // иначе Telegram вернёт SUBSCRIPTION_EXPORT_MISSING.
  m1: { type: 'unlim',  hours: 720,  stars: 999,  rub: 999,  lavaRub: 999,  label: 'Безлимит на месяц', labelEn: 'Month unlimited', oldStars: 999, oldRub: 999, oldLavaRub: 999 },
  // Pro-разбор (06.12.2026): второй запрос поверх полного разбора, текст по частям лица + план,
  // 3D-слепок и PDF на сайте. Включает полный разбор, поэтому +1 анализ. Продаётся только на сайте
  // в контексте фото (экран «Полный разбор этого фото» и конец оплаченного разбора), в packsKb его нет.
  // 349, а не 299/399: те цены уже у безлимита на день и PDF-гайда. Доплата после оплаченного
  // разбора — та же цена минус p1 (proUpgradePct), отдельного товара в Lava не нужно.
  pro: { type: 'pro', pro: 1, credits: 1, stars: 349, rub: 349, lavaRub: 349, label: 'Pro-разбор', labelEn: 'Pro report', oldStars: 349, oldRub: 349, oldLavaRub: 349 },
  // Гайд + ведение 90 дней. Цена запуска 399 действовала до 11.09.2026, теперь
  // полная — 999. launch снят: он рисовал зачёркнутую старую цену, а зачёркивать
  // больше нечего (old* равны текущей, packsKb рисует только при old > cur).
  // Одна звезда = один рубль, как и у остальных тарифов.
  // В Lava.top оффер гайда должен быть isDynamicPrice, иначе там цена останется
  // прежней: сумму воркер передаёт сам.
  // Мостик между 149 и 999: разрыв в шесть раз людям было нечем перейти.
  // Гайд разбирает восемь параметров — и к нему идёт ОДИН полный разбор, чтобы человек
  // сразу увидел свои восемь цифр, а не три из бесплатного тизера. Без этого гайд читается
  // в пустоту: объяснили, что мерить, а мерить нечем.
  // Флага guide НЕ ставим: ведение, план и веб-версия остаются за тарифом 999.
  gpdf: { type: 'guidepdf', credits: 1, stars: 399, rub: 399, lavaRub: 399,
          label: 'Гайд (PDF)', labelEn: 'Guide (PDF)',
          oldStars: 399, oldRub: 399, oldLavaRub: 399 },
  guide: { type: 'guide', credits: 5, stars: 999, rub: 999, lavaRub: 999,
           label: 'Гайд + ведение 90 дней', labelEn: 'Guide + 90-day coaching',
           oldStars: 999, oldRub: 999, oldLavaRub: 999 },
};
// Недельная акция на новые цены выше — по истечении можно вернуть old*-значения в основные
// поля (или оставить как есть, тогда акция станет постоянной ценой). Таймер на сайте/в боте
// считает именно до этой даты. Поставь актуальную дату при продлении/завершении акции.
// Неделя по 79 при обычной цене 99 (02.10-09.10.2026). Пока эта дата в будущем, бот и
// пейволл сами рисуют зачёркнутую old*-цену и строку «до повышения» — отдельного кода нет.
// Зачёркнутые 99 НАСТОЯЩИЕ: именно столько мы брали 30.09-02.10, и ровно столько вернётся
// 09.10. Рисовать зачёркнутой цену, которой никогда не было, нельзя — это и тёмный паттерн,
// и недостоверные сведения о цене по ЗоЗПП.
// Смысл акции двойной: вернуть срочность и замерить эластичность — 4 покупки в сутки на 99
// против 12-18 на 70. Если на 79 вернутся 12+, вопрос о цене закрыт цифрами.
const SALE_ENDS_AT = Date.parse('2026-10-09T12:00:00+03:00');
// Способы оплаты, доступные при заданных секретах (stars — всегда).
function lavaConfigured(env) { return !!(env.LAVA_API_KEY && env.LAVA_OFFER_IDS); }
function enabledMethods(env) {
  const m = ['stars'];
  if (lavaConfigured(env) || env.YUKASSA_PROVIDER_TOKEN) m.push('rub'); // 'rub' = карта РФ, провайдер выбирается автоматически
  if (lavaConfigured(env)) m.push('sbp'); // СБП — только через Lava.top (PAY2ME), у ЮKassa нет прямого СБП в этом флоу
  if (env.CRYPTOBOT_TOKEN) m.push('crypto');
  return m;
}
function packLabel(pack, L) { return L === 'ru' ? pack.label : pack.labelEn; }
// Гость (06.12.2026): покупка на сайте без Telegram. id вида g + 16 hex — не пересекается с
// числовыми id Telegram. Звёзды гостю недоступны (они живут в Telegram), рубли — только Lava:
// запасной ЮKassa-счёт тоже открывается в Telegram. Тарифы — только анализы и безлимит:
// гайд и ведение выдаёт бот.
function isGuestId(id) { return /^g[0-9a-f]{16}$/.test(String(id)); }
function guestMethods(env) { return enabledMethods(env).filter((m) => m !== 'stars' && (m !== 'rub' || lavaConfigured(env))); }
function guestPackOk(pack) { return !!pack && (pack.type === 'credits' || pack.type === 'unlim' || pack.type === 'pro'); }
// Платёж гостя мог прийти уже после привязки Telegram — тогда начисляем на Telegram-аккаунт.
async function payeeId(env, id) { return isGuestId(id) ? ((await env.RATE_LIMIT.get(`gmerged:${id}`)) || id) : id; }
const GUEST_FREE_PER_IP = 5;             // бесплатных баллов без входа с одного IP в сутки (A/B fm-freeg, 12.12.2026)
const IP_LIMIT_DAY = 40;                 // страховочный лимит по IP (анти-абьюз)
const GLOBAL_DAILY_CAP = 3000;           // потолок БЕСПЛАТНЫХ анализов в сутки (защита бюджета OpenRouter);
                                          // на оплативших (unlim/кредиты) не действует — см. analyze()

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return cors(null, 204);
    const path = new URL(request.url).pathname;
    if (path === '/analysis-count') {
      if (request.method !== 'GET') return new Response(null, {status: 405, headers: {Allow: 'GET, OPTIONS'}});
      return publicAnalysisCount(request, env, ctx);
    }
    if (request.method === 'GET') {
      if (path === '/admin-stats') return adminStatsPage();
      if (path.startsWith('/go/')) return await adcastClick(env, path.slice(4));
      return new Response('Not found', { status: 404 });
    }
    if (request.method !== 'POST') return cors('Method not allowed', 405);
    try {
      if (path === '/admin-stats/data') return await adminStatsData(request, env);
      if (path === '/setup-webhook') return await setupWebhook(request, env);
      if (path === '/tg-webhook') return await tgWebhook(request, env, ctx);
      // Оплаты — под waitUntil: если платёжка не дождётся ответа и оборвёт соединение,
      // Cloudflare иначе прерывает воркер посередине. 11.11.2026 так потерялся безлимит:
      // платёж уже помечен обработанным, а grantPack не успел — повтор вебхука его пропустил.
      if (path === '/crypto-webhook') { const p = cryptoWebhook(request, env); ctx.waitUntil(p); return await p; }
      if (path === '/lava-webhook') { const p = lavaWebhook(request, env); ctx.waitUntil(p); return await p; }
      if (path === '/support-webhook') return await supportWebhook(request, env);
      if (path === '/media-webhook')   return await mediaWebhook(request, env);
      if (path === '/roast')      return await roastRewrite(request, env);
      if (path === '/auth')       return await authTg(request, env);
      if (path === '/authpoll')   return await authPoll(request, env);
      if (path === '/guest')      return await guestStart(request, env);
      if (path === '/me')         return await me(request, env);
      if (path === '/wallet/challenge') return await walletChallenge(request, env);
      if (path === '/wallet/link')      return await walletLink(request, env);
      if (path === '/wallet/unlink')    return await walletUnlink(request, env);
      if (path === '/admin-wallets')    return await adminWallets(request, env);
      if (path === '/admin-face')       return await adminFace(request, env);
      if (path === '/auth-webapp')      return await authWebApp(request, env);
      if (path === '/giveaway')         return await giveawayApi(request, env);
      if (path === '/upgrade5') return await upgradeRoute(request, env);
      if (path === '/checkout-event') return checkoutEvent(request,env);
      if (path === '/buy')        return await buy(request, env, ctx);
      if (path === '/sendcard')   return await sendCard(request, env);
      if (path === '/feedback')   return await submitFeedback(request, env);
      if (path === '/funnel')     return await funnelHit(request, env);
      if (path === '/challenge')  return await challengeApi(request, env);
      if (path === '/partner-data')  return await partnerData(request, env);
      if (path === '/partner-admin') return await partnerAdmin(request, env);
      if (path === '/bulk-discount-once') return await bulkDiscountStart(request, env, ctx);
      if (path === '/progress')     return await progressGet(request, env);
      if (path === '/progress-tip') return await progressTip(request, env);
      if (path === '/guide-text')   return await guideText(request, env);
      return await analyze(request, env, ctx);
    } catch (e) {
      return json({ error: 'server', text: 'Внутренняя ошибка: ' + e.message });
    }
  },
  // Cron Trigger (см. [triggers] в wrangler.toml) — раз в час проверяет истёкшие розыгрыши.
  async scheduled(event, env, ctx) {
    // Ежеминутный крон — только рассылка (/adcast), остальное раз в час.
    if (event.cron === ADCAST_CRON) {
      ctx.waitUntil(adcastTick(env));
      if (new Date().getUTCMinutes() % 3 === 0) ctx.waitUntil(lavaPoll(env).catch(e => console.log('lava poll fail', String(e))));
      return;
    }
    ctx.waitUntil(checkGiveawayDraw(env));
    ctx.waitUntil(progressCron(env));
    ctx.waitUntil(trackCron(env));
    ctx.waitUntil(unameSeed(env).catch(() => {}));
    ctx.waitUntil(winbackCron(env));
    ctx.waitUntil(checkOpenRouterBalance(env));
    ctx.waitUntil(siteAssetsCheck(env).catch(e => console.log('assets check fail', String(e))));
    ctx.waitUntil(eveningDigest(env).catch(e => console.log('digest fail', String(e))));
    ctx.waitUntil(weekPostCron(env).catch(e => console.log('week post fail', String(e))));
  },
};

// Разовый вызов (защищён тем же секретом, что и сам вебхук) — перерегистрирует вебхук с
// allowed_updates, включающим chat_boost (Telegram не шлёт его по умолчанию). Нужно вызвать
// один раз после деплоя этой фичи:
//   curl -X POST <WORKER_URL>/setup-webhook -H 'Content-Type: application/json' -d '{"secret":"<TG_WEBHOOK_SECRET>"}'
// Секрет только в теле: при включённой observability query-строка попадает в хранимые логи.
async function setupWebhook(request, env) {
  const secret = (await request.clone().json().catch(() => ({}))).secret;
  if (!env.TG_WEBHOOK_SECRET || secret !== env.TG_WEBHOOK_SECRET) return new Response('forbidden', { status: 403 });
  const r = await tgApi(env, 'setWebhook', {
    url: 'https://face-metrics-ai.realfactchecknews.workers.dev/tg-webhook',
    secret_token: env.TG_WEBHOOK_SECRET,
    allowed_updates: ['message', 'callback_query', 'pre_checkout_query', 'chat_boost'],
  });
  return json(r);
}

// Ключ кэша разбора: хэш фотографий + человек + язык + тизер.
// Хэшируем base64 как есть: клиент кодирует канвас одинаково для одного и того же файла,
// поэтому повторная загрузка того же снимка даёт тот же ключ.
// Тона здесь НЕТ намеренно: с 30.09 разбор всегда считается нейтральным промптом, а дерзкий
// тон накладывает отдельный вызов /roast со своим кэшем. Оба тона делят один разбор, и
// переключение тумблера не заставляет платить за вторую работу модели.
// Версия формата отчёта. Меняется, когда отчёт перестаёт быть совместим с прошлым:
// старые записи кэша становятся недостижимы и уходят сами по TTL (60 дней), а человек
// на том же снимке получает разбор по нынешней методике, а не характеристики, которых
// в отчёте больше нет. Перебрать и удалить ключи нельзя: листинг KV отдаёт их неполно.
// v2 — 07.10.2026, переход на методику дата-шита и восемь оцениваемых категорий.
const REPORT_CACHE_VER = 'v2';
/* Понятная причина вместо «сервис перегружен». Раньше в это сообщение сваливалось всё:
   отклонённое фото, битый файл, кончившиеся деньги на счету у провайдера, лимит
   запросов и настоящая недоступность. Человек видел одно и то же и писал в поддержку,
   а по скриншоту нельзя было понять, что случилось.
   Код в скобках оставляем: по нему видно причину прямо со скриншота. */
// Слова, по которым ошибка провайдера — это отказ фильтра, а не сбой. Тот же список решает,
// уходить ли на запасную модель (см. цикл запросов в анализе).
const MOD_WORDS = ['moderation', 'flagged', 'safety', 'policy', 'content_filter', 'prohibited'];
function isGatewayBlock(msg) { return /security policy/i.test(String(msg || '')); }
function isModerationError(msg) { const e = String(msg || '').toLowerCase(); return MOD_WORDS.some((x) => e.includes(x)); }
function explainAiError(status, lastErr, L) {
  const e = String(lastErr || '').toLowerCase();
  const ru = L !== 'en';
  const has = (...w) => w.some((x) => e.includes(x));
  // Порядок важен: сначала то, что человек может исправить сам.
  // 08.12.2026: счётчик aicolo показал, что 403 «security policy» получают ТОЛЬКО посетители из RU
  // (ARN RU 0 из 11, HEL RU 0 из 4; с той же точки ARN из KZ/FI/SE — все удачные). Раньше текст
  // винил фото («несовершеннолетние, откровенные кадры») — человек менял фото, и снова отказ.
  if (isGatewayBlock(e)) {
    return { code: 'E-POL', text: ru
      ? 'Сервис ИИ сейчас не принимает запросы из России. Включи VPN и нажми «Повторить» — с другим регионом анализ проходит. Анализ не списан.'
      : 'The AI service is not accepting requests from your region right now (this happens from Russia). Turn on a VPN and tap Retry. Nothing was charged.' };
  }
  if (isModerationError(e)) {
    return { code: 'E-MOD', text: ru
      ? 'Фото отклонено фильтром модели. Чаще всего так бывает с детскими и неоднозначными кадрами. Попробуйте другое фото: взрослое лицо, анфас, без посторонних.'
      : 'The model’s filter rejected this photo. This usually happens with pictures of minors or ambiguous shots. Try another one: an adult face, front view, nobody else in frame.' };
  }
  if (has('image', 'decode', 'unsupported', 'invalid_request', 'media', 'mime')) {
    return { code: 'E-IMG', text: ru
      ? 'Не удалось открыть это изображение. Пришлите обычный JPG или PNG — HEIC с айфона и скриншоты из некоторых приложений не читаются.'
      : 'This image could not be opened. Send a plain JPG or PNG — iPhone HEIC files and screenshots from some apps are not readable.' };
  }
  if (status === 413 || has('too large', 'payload', 'request entity')) {
    return { code: 'E-BIG', text: ru
      ? 'Фото слишком большое. Уменьшите его или пришлите обычный снимок с камеры, а не исходник.'
      : 'The photo is too large. Shrink it or send a normal camera shot instead of the original file.' };
  }
  if (status === 429 || has('rate limit', 'rate-limit', 'too many requests')) {
    return { code: 'E-RATE', text: ru
      ? 'Слишком много запросов подряд. Подождите минуту и попробуйте снова — анализ не списан.'
      : 'Too many requests in a row. Wait a minute and try again — the analysis was not charged.' };
  }
  if (status === 402 || has('insufficient', 'credit', 'quota', 'balance', 'payment required')) {
    return { code: 'E-BAL', text: ru
      ? 'Анализ временно недоступен по нашей вине, мы уже чиним. Анализ не списан — попробуйте через 10-15 минут.'
      : 'The analysis is temporarily unavailable on our side and we are already on it. Nothing was charged — try again in 10-15 minutes.' };
  }
  if (status >= 500 || has('timeout', 'timed out', 'unavailable', 'overloaded', 'network', 'fetch failed', 'bad gateway')) {
    return { code: 'E-UP', text: ru
      ? 'Сервис оценки сейчас не отвечает. Анализ не списан — попробуйте через пару минут.'
      : 'The rating service is not responding right now. Nothing was charged — try again in a couple of minutes.' };
  }
  return { code: 'E-' + (status || 'NET'), text: ru
    ? 'Что-то пошло не так, анализ не списан. Попробуйте ещё раз, а если повторится — напишите в @FaceRateSupport_bot и покажите код ниже.'
    : 'Something went wrong and nothing was charged. Try again, and if it repeats write to @FaceRateSupport_bot with the code below.' };
}

// Бесплатный разбор из полного: десять оценок (фраза остаётся только у HARMONY и ANGULARITY) и вердикт,
// без рекомендаций. Режем здесь, а не в браузере: полный текст до оплаты наружу не уходит.
function teaserCut(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (/^[*_\s]*РЕКОМЕНДАЦИИ[*_\s]*:/i.test(line)) break;
    const m = /^([*_\-\s]*([A-Z]+)[*_\s]*:\s*\**\s*[0-9]+(?:[.,][0-9])?)/i.exec(line);
    out.push(m && METHOD_KEYS.includes(m[2].toUpperCase()) && !/^(HARMONY|ANGULARITY)$/i.test(m[2]) ? m[1] : line);
  }
  return out.join('\n').trim();
}

// Pick a single practical suggestion from the same full report. Never send its other lines.
function freePhotoTip(report) {
  const section = String(report || '').split(/^[ \t*_]*РЕКОМЕНДАЦИИ[ \t*_]*:/im)[1];
  if (!section) return '';
  for (const line of section.split('\n')) {
    const m = line.match(/^[ \t]*\d+[.)]\s*[*_]*(?:softmax|софтмакс)[*_]*\s*:\s*[*_]*\s*(.{28,340})$/i);
    if (!m) continue;
    const tip = m[1].trim().replace(/\*+$/,'');
    if (/\d+[.)]\s+[A-Za-zА-Яа-я]|hardmax|хардмакс|https?:|[<>]|\d+[.)]\s*(?:softmax|софтмакс)|операци|инъек|филлер|похуд|сброс|лишн.{0,8}вес|сни[жз].{0,8}вес|жир|кг|пластик|ботокс|диет|худеть|отопласт|diet|surg|lose weight|fat loss|botox|препарат|хирург|surgery|inject|filler|weight loss/i.test(tip)) continue;
    if (/волос|стриж|уклад|прич[её]с|бород|щетин|бров|ракурс|камер|освещ|фото|ч[её]лк|hair|beard|stubble|brow|angle|light|photo|camera/i.test(tip)) return tip;
  }
  return '';
}

const TIP_PREFIX = 'ab:tip1:';
async function tipKey(id) {
  return priceKey(TIP_PREFIX + String(id));
}
async function previewFields(env,id,key,full) {
  try {
    const hash=await tipKey(id);
    const arm=parseInt(hash[0],16)<8?'A':'B';
    const name=TIP_PREFIX+hash;
    const freeTip=arm==='B' ? (full ? freePhotoTip(full) : await cachedFreeTip(env,key)) : '';
    if(!await env.RATE_LIMIT.get(name)){
      const metadata={arm,ts:Date.now(),tip:!!freeTip};
      await env.RATE_LIMIT.put(name,'1',{expirationTtl:90*86400,metadata});
    }
    return arm==='B'?{freeTip}:{};
  } catch { return {}; }
}

// Link confirmed orders at report time only. Enrollment never changes the payment path.
async function tipReport(env,now) {
  const keys=(await listAll(env,TIP_PREFIX)).keys;
  const cohort=new Map(keys.filter(k=>k.metadata?.ts<=now).map(k=>[k.name.slice(TIP_PREFIX.length),k.metadata]));
  const first=Math.min(now,...Array.from(cohort.values(),m=>m.ts));
  const orders=cohort.size?await getList(env,'translog'):[];
  if(orders.length>=3000 && orders[orders.length-1].ts>first)throw Error('short log');
  const relevant=orders.filter(t=>t.ts>=first && t.ts<=now);
  const hashes=new Map(await Promise.all([...new Set(relevant.map(t=>String(t.tgid)))].map(async id=>[id,await tipKey(id)])));
  const seen=new Set();
  for(const order of relevant){
    const row=cohort.get(hashes.get(String(order.tgid)));
    if(!row||order.ts<row.ts||order.ts>=row.ts+WEEK_MS)continue;
    if(order.id && seen.has(order.id))continue;
    if(order.id)seen.add(order.id);
    row.orders=(row.orders||0)+1;
    if(order.currency==='RUB'||order.currency==='XTR')row[order.currency]=(row[order.currency]||0)+Number(order.amount);
  }
  return ['A','B'].map(arm=>{
    const all=Array.from(cohort.values()).filter(m=>m.arm===arm);
    const mature=all.filter(m=>m.ts+WEEK_MS<=now);
    const sum=k=>mature.reduce((s,m)=>s+(m[k]||0),0);
    return {arm,n:all.length,tips:all.filter(m=>m.tip).length,early:all.filter(m=>m.orders).length,
      mature:mature.length,buyers:mature.filter(m=>m.orders).length,orders:sum('orders'),rub:sum('RUB'),stars:sum('XTR')};
  });
}

async function cachedFreeTip(env,key) {
  try {
    return freePhotoTip(await env.RATE_LIMIT.get(key.replace(/:t$/, ':f')));
  } catch { return ''; }
}

async function photoCacheKey(tgid, imgs, lang, isTeaser) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(imgs.join('|')));
  const hex = [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `rep:${REPORT_CACHE_VER}:${tgid}:${hex}:${lang === 'ru' ? 'ru' : 'en'}:${isTeaser ? 't' : 'f'}`;
}

// Списание квоты за анализ. Вынесено из analyze(), потому что путей теперь два: обычный
// и возврат из кэша по тому же снимку. Раньше кэш отдавал отчёт бесплатно; с 30.09 повтор
// стоит столько же, сколько первый разбор, — токены мы не тратим, но и лазейки «грузи
// одно и то же» больше нет. Вся арифметика обязана жить в одном месте: разъехавшиеся
// списания — это жалобы «не начислилось», которые потом не воспроизвести.
async function chargeQuota(env, q) {
  const { mode, tgid, today, credits, subscribed, freeKey, freeUsed, dayKey, dayUsed, unlimUntil } = q;
  const cost = q.cost || 1;
  let creditsLeft = credits, freeLeft = subscribed ? (FREE_PER_WEEK - freeUsed) : 0, cashback = false;
  if (mode === 'free') {
    await env.RATE_LIMIT.put(freeKey, String(freeUsed + 1), { expirationTtl: 8 * 24 * 60 * 60 });
    freeLeft = FREE_PER_WEEK - freeUsed - 1;
  } else if (mode === 'holder') {
    await env.RATE_LIMIT.put(dayKey, String(dayUsed + 1), { expirationTtl: 60 * 60 * 30 });
  } else if (mode === 'paid') {
    // Остаток перечитываем прямо перед записью: `credits` прочитан до запроса к модели, ~15 с
    // назад. Если за это время пришла оплата, запись старого значения стёрла бы начисление.
    // ponytail: KV не атомарен — окно сужено до миллисекунд, а не закрыто; закрывает D1/Durable Object.
    const fresh = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
    const fromUpgrade = Math.max(0,cost-fresh);
    if(env.CHECKOUT_DB && fromUpgrade)await upSpend(env,tgid,fromUpgrade);
    creditsLeft = Math.max(0, fresh - cost);
    // Кешбэк лояльности: каждые CASHBACK_EVERY потраченных ПЛАТНЫХ кредита (накопительно,
    // без привязки к дням) — +1 анализ сверху. Считаем от общего числа потраченных кредитов
    // за всё время (spent:tgid), не от текущей покупки — так работает и растянуто по времени,
    // и если человек тратит кредиты пачкой за один раз.
    const spentKey = `spent:${tgid}`;
    const spent = parseInt(await env.RATE_LIMIT.get(spentKey) || '0', 10) + cost;
    await env.RATE_LIMIT.put(spentKey, String(spent));

    // Кешбэк считается по ДВУМ отдельным счётчикам, а не по spent:
    //   cbe — сколько кредитов потрачено с момента запуска новой схемы (30.09),
    //   cbg — сколько бонусных кредитов за это время выдано.
    // Право на бонус даёт только потраченное СВОЁ, купленное: eligible = cbe - cbg.
    // Без вычитания получался кешбэк на кешбэк — человек тратил бонусные кредиты
    // и они снова копились на новый бонус.
    // Оба счётчика стартуют с нуля у всех. Пересчитывать историю по spent нельзя:
    // старая схема была «каждые 3», и любая попытка её пересчитать либо выдала бы
    // задним числом пачку бонусов, либо надолго заморозила бы тех, кто много тратил.
    const cbeKey = `cbe:${tgid}`, cbgKey = `cbg:${tgid}`;
    const cbe = parseInt(await env.RATE_LIMIT.get(cbeKey) || '0', 10) + cost;
    const cbg = parseInt(await env.RATE_LIMIT.get(cbgKey) || '0', 10);
    await env.RATE_LIMIT.put(cbeKey, String(cbe));
    // Разница floor-ов, а не остаток от деления: дуэль тратит два кредита за раз и
    // на проверке `% N === 0` могла перепрыгнуть рубеж, молча съев бонус.
    const bonus = Math.max(0, Math.floor(Math.max(0, cbe - cbg) / CASHBACK_EVERY) - cbg);
    if (bonus > 0) {
      creditsLeft += bonus;
      cashback = true;
      await env.RATE_LIMIT.put(cbgKey, String(cbg + bonus));
    }
    await env.RATE_LIMIT.put(`credits:${tgid}`, String(creditsLeft));
    if(env.CHECKOUT_DB){
      creditsLeft+=await upBalance(env,tgid);
      q.upgradeId=await upConsume(env,q,fresh).catch(()=>undefined);
    }
  } else if (mode === 'unlim') {
    // Счётчик анализов за текущую сессию безлимита (только для статистики, не влияет на лимиты).
    const unlimUseKey = `unlimUse:${tgid}:${unlimUntil}`;
    const unlimUseCnt = parseInt(await env.RATE_LIMIT.get(unlimUseKey) || '0', 10);
    await env.RATE_LIMIT.put(unlimUseKey, String(unlimUseCnt + 1), { expirationTtl: 60 * 60 * 24 * 7 });
  }
  const g = parseInt(await env.RATE_LIMIT.get(`g:${today}`) || '0', 10);
  await env.RATE_LIMIT.put(`g:${today}`, String(g + 1), { expirationTtl: 93600 });
  // Оплаченный полный разбор даёт сутки на доплату до Pro (buyerDiscountPct, proUpgradePct).
  if (q.proUp) await env.RATE_LIMIT.put(`proup:${tgid}`, '1', { expirationTtl: 86400 });
  await logSpend(env, tgid, { mode, kind: q.kind, cost: mode === 'paid' ? cost : 0, left: creditsLeft, ...(q.cached && { cached: 1 }), ...(cashback && { cashback: 1 }) });
  return { creditsLeft, freeLeft, cashback };
}

// Журнал списаний человека (с 11.12): на жалобу «списали просто так» раньше было видно только
// spent: — сколько, но не на что. Последние 30, 90 дней. Смотреть — /spends id в боте оплаты.
async function logSpend(env, tgid, e) {
  const key = `spendlog:${tgid}`;
  const list = await getList(env, key);
  list.unshift({ ts: Date.now(), ...e });
  await putList(env, key, list.slice(0, 30), 90 * 86400);
}

// ─────────────────────────── Анализ ───────────────────────────
async function analyze(request, env, ctx) {
  let body;
  try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  // В режиме замера промпт строит сам воркер (buildMeasurePrompt), клиент его не
  // присылает — иначе запрос отбивался здесь и фронт получал текст вместо JSON.
  if (!body.prompt && body.measure !== true) return cors('Missing prompt', 400);

  // Страховка по IP (анти-абьюз) — касается всех, включая оплативших.
  const today = new Date().toISOString().slice(0, 10);
  if (env.RATE_LIMIT) {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const ipKey = `d:${ip}:${today}`;
    const ipCnt = parseInt(await env.RATE_LIMIT.get(ipKey) || '0', 10);
    if (ipCnt >= IP_LIMIT_DAY) return json({ error: 'ip', text: 'Слишком много запросов с вашей сети. Попробуйте завтра.' });
    await env.RATE_LIMIT.put(ipKey, String(ipCnt + 1), { expirationTtl: 90000 });
  }

  // Аккаунт обязателен.
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth', text: 'Войдите через Telegram, чтобы получить бесплатный анализ.' });
  const tgid = sess.id;

  // Квота: безлимит → подписка на канал (free, тизер новичкам / полный тем кто уже покупал) → кредиты.
  const unlimUntil = parseInt(await env.RATE_LIMIT.get(`unlim:${tgid}`) || '0', 10);
  const subscribed = await isSubscribed(env, tgid);
  const freeKey = `qw:${tgid}:${weekBucket()}`;
  const freeUsed = parseInt(await env.RATE_LIMIT.get(freeKey) || '0', 10);
  const regularCredits = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
  const credits = regularCredits + (env.CHECKOUT_DB && !body.measure ? await upBalance(env,tgid) : 0);
  const buyer = await isBuyer(env, tgid);

  // ── ВЕДЕНИЕ: режим замера. Идёт мимо квоты и кредитов, лимит отдельный. ──
  const hasGuide = (await env.RATE_LIMIT.get(`guide:${tgid}`)) === '1';
  const isMeasure = body.measure === true;
  // Pro — второй запрос поверх полного разбора (промпт строит pro.js на сайте). Своя квота pro:{tgid},
  // безлимит и бесплатные его не покрывают; повтор того же фото отдаётся из кэша без списания.
  const isPro = body.pro === true && !isMeasure && !body.compare;
  let earlyPaid = false;          // досрочный замер, оплаченный кредитом
  if (isMeasure) {
    // Замеры открыты владельцам гайда (раз в 10 дней) и всем, кто хоть раз платил
    // (раз в 30 дней) — см. PROG_FREE_COOLDOWN.
    if (!hasGuide && !buyer) return json({ error: 'guide', text: 'Замеры прогресса доступны после покупки гайда.', packs: { guide: PACKS.guide } });
    const measureCooldown = hasGuide ? PROG_COOLDOWN : PROG_FREE_COOLDOWN;
    const plist = await progList(env, tgid);
    if (plist.length >= PROG_MAX) return json({ error: 'progmax', text: 'Достигнут лимит замеров. Напиши в поддержку.' });
    const plast = plist[plist.length - 1];
    if (plast && Date.now() - plast.t < measureCooldown) {
      // Замер по расписанию бесплатный — это то, за что человек заплатил при покупке.
      // А замер РАНЬШЕ СРОКА стоит один кредит: платит тот, кому не терпится, а
      // обещанный план работает без доплат.
      const leftH = Math.ceil((measureCooldown - (Date.now() - plast.t)) / 3600e3);
      const leftD = Math.ceil(leftH / 24);
      if (body.forcePay !== true) {
        return json({
          error: 'progwait',
          text: `Следующий бесплатный замер через ${leftD} дн. Чаще нет смысла: за меньший срок разница между фото это шум, а не ты.`
              + (credits > 0 ? '\n\nЕсли всё же хочешь сейчас — можно за 1 анализ.' : ''),
          hoursLeft: leftH, daysLeft: leftD,
          canPay: credits > 0, cost: 1, creditsLeft: credits,
        });
      }
      if (credits < 1) {
        return json({ error: 'pay', text: 'Для досрочного замера нужен 1 анализ на счету.', packs: PACKS, methods: enabledMethods(env) });
      }
      await env.RATE_LIMIT.put(`credits:${tgid}`, String(credits - 1));
      earlyPaid = true;
    }
  }
  // Бесплатный балл без входа (A/B fm-freeg, 12.12.2026): гостю из варианта — один бесплатный тизер
  // в неделю, как подписчику, но не больше GUEST_FREE_PER_IP на IP в сутки: иначе новый гость на каждую
  // очистку браузера. Только когда платить нечем — оплаченное у гостя важнее бесплатного.
  let guestFree = false;
  if (!subscribed && isGuestId(tgid) && body.guestFree === true && !body.compare && !isMeasure && !isPro
      && credits < 1 && !(unlimUntil > Date.now()) && await freeQuotaAvailable(env, tgid, buyer)) {
    const gk = `gfree:${request.headers.get('CF-Connecting-IP') || 'unknown'}:${today}`;
    const gn = parseInt(await env.RATE_LIMIT.get(gk) || '0', 10);
    if (gn < GUEST_FREE_PER_IP) { guestFree = true; await env.RATE_LIMIT.put(gk, String(gn + 1), { expirationTtl: 90000 }); }
  }
  const freeAvail = guestFree || (subscribed && await freeQuotaAvailable(env, tgid, buyer));

  // Who Moggs (сравнение двух лиц) НЕ входит в бесплатную квоту — только безлимит или платные кредиты.
  const freeUsable = freeAvail && !body.compare;

  // Дуэль стоит ДВА анализа. Причина в себестоимости: один запрос сравнивает пару, и ещё
  // два отдельных запроса оценивают каждое лицо по одному (rateFacesSeparately) — иначе
  // модель раздвигает баллы внутри пары. То есть три вызова модели против одного у разбора,
  // а брали мы за это один кредит.
  const cost = body.compare ? 2 : 1;

  // Холдер FACE: 1 бесплатный анализ в СУТКИ (обычный бесплатный — 1 в неделю).
  const hold = await isHolder(env, tgid);
  const dayKey = `qd:${tgid}:${today}`;
  const dayUsed = parseInt(await env.RATE_LIMIT.get(dayKey) || '0', 10);

  let mode = null;
  if (isMeasure) mode = 'measure';
  else if (isPro) mode = 'pro';      // хватает ли pro-кредита — ниже, после кэша
  else if (unlimUntil > Date.now()) mode = 'unlim';
  else if (hold.holder && dayUsed < HOLDER_FREE_PER_DAY) mode = 'holder';
  else if (freeUsable) mode = 'free';
  else if (credits >= cost) mode = 'paid';
  else if (body.compare && credits > 0) {
    // Кредиты есть, но на дуэль не хватает — это отдельный случай: человек видит баланс
    // и без объяснения решит, что дуэль сломалась.
    return json({ error: 'pay', text: `Дуэль стоит ${cost} анализа, а на счету ${credits}. Пополни счёт, чтобы сравнить лица.`, cost, creditsLeft: credits, packs: PACKS, methods: enabledMethods(env), saleEndsAt: Date.now() < SALE_ENDS_AT ? SALE_ENDS_AT : 0, ...await creditQuote(env, tgid) });
  }
  else if (!subscribed && !isGuestId(tgid)) {
    return json({ error: 'sub', text: 'Подпишись на канал ' + CHANNEL + ' — это даёт 1 бесплатный анализ в неделю.', channel: CHANNEL });
  } else {
    return json({ error: 'pay', text: body.compare ? `Дуэль стоит ${cost} анализа. Купи кредиты, чтобы сравнить лица.` : isGuestId(tgid) ? 'Выбери пакет, чтобы узнать балл.' : 'Бесплатный анализ уже использован. Купи кредиты, чтобы продолжить.', packs: PACKS, methods: isGuestId(tgid) ? guestMethods(env) : enabledMethods(env), guest: isGuestId(tgid), saleEndsAt: Date.now() < SALE_ENDS_AT ? SALE_ENDS_AT : 0, ...await creditQuote(env, tgid) });
  }
  // Тизер (урезанный отчёт) — только для новичков, которые никогда не покупали.
  // Те, кто хоть раз покупал, получают ПОЛНЫЙ бесплатный анализ раз в 3 дня — бонус лояльности.
  // Pro-кредит без покупок (приз розыгрыша, /testgrant): тизер не даёт кнопки «Открыть Pro»
  // (Pro строится поверх ПОЛНОГО разбора), и человеку предлагали заплатить за уже выданное.
  const isTeaser = mode === 'free' && !buyer
    && !(parseInt(await env.RATE_LIMIT.get(`pro:${tgid}`) || '0', 10) > 0);

  // Всё, что нужно для списания. Собрано один раз: и путь через модель, и возврат из кэша
  // списывают через chargeQuota() с этим объектом, чтобы расчёт не мог разойтись.
  const q = { mode, tgid, today, credits, subscribed, freeKey, freeUsed, dayKey, dayUsed, unlimUntil,
    kind: body.compare ? 'duel' : isMeasure ? 'measure' : isTeaser ? 'teaser' : 'report',
    proUp: !body.compare && (mode === 'paid' || mode === 'unlim'), cost };

  const imgs = Array.isArray(body.images) && body.images.length
    ? body.images
    : (body.image ? [body.image] : []);

  // ── Кэш по фото ──
  // Глобальный потолок БЕСПЛАТНЫХ анализов в сутки — защита бюджета OpenRouter.
  // Не блокирует уже оплативших (unlim/paid), чтобы платёж не пропадал впустую при наплыве трафика.
  if (env.RATE_LIMIT && (mode === 'free' || mode === 'holder')) {
    const g = parseInt(await env.RATE_LIMIT.get(`g:${today}`) || '0', 10);
    if (g >= GLOBAL_DAILY_CAP) {
      return json({ error: 'global', text: 'Дневной лимит бесплатных анализов исчерпан. Загляните завтра или купи кредиты.', packs: PACKS });
    }
  }

  // Повторная загрузка того же снимка не жжёт токены: отдаём прошлый отчёт. Но анализ
  // при этом СПИСЫВАЕТСЯ как за обычный разбор (решение владельца 30.09): результат для
  // человека тот же самый, а бесплатный повтор был лазейкой. Конвейер детерминированный
  // (замер 30.09: 20 повторов из 20 совпали до десятой), так что заново считать нечего -
  // модель вернула бы ровно этот же текст.
  // Ключ привязан к человеку (чужой снимок нельзя прогнать по чужому кэшу), к языку
  // (отчёт на другом языке - другой текст) и к тизеру (купивший полный разбор не должен
  // получить обратно свой урезанный). Замеры гайда и дуэль не кэшируем - там каждый
  // прогон по смыслу новый.
  const cacheKey = !isMeasure && !body.compare && imgs.length
    ? await photoCacheKey(tgid, imgs, body.lang, isTeaser) + (isPro ? ':pro' : '')
    : null;
  const preview = isTeaser && !isGuestId(tgid) && body.previewVersion === 1 && !body.compare && !isMeasure && !isPro;
  if (cacheKey) {
    const hit = await env.RATE_LIMIT.get(cacheKey);
    // Pro этого фото уже оплачен и собран — открыть заново бесплатно (сайт фото не хранит, PDF качают сразу).
    if (hit && isPro) return json({ text: hit, mode: 'pro', cached: true, proLeft: parseInt(await env.RATE_LIMIT.get(`pro:${tgid}`) || '0', 10) });
    if (hit) {
      const seen = parseInt(await env.RATE_LIMIT.get(`gc:${today}`) || '0', 10);
      await env.RATE_LIMIT.put(`gc:${today}`, String(seen + 1), { expirationTtl: 93600 });
      q.cached = true; // журнал списаний пометит «повтор фото»
      const paid = await chargeQuota(env, q);
      console.log('AI cache hit', JSON.stringify({ tgid, isTeaser, mode, lang: body.lang || 'en' }));
      return json({
        text: hit, mode: 'cached', cached: true, teaser: isTeaser,
        offerEndsAt: isTeaser ? await startResultOffer(env, tgid, body.priceVersion) : 0, offerPct: RESULT_OFFER_PCT,
        upgradeId:q.upgradeId, creditsLeft: paid.creditsLeft, freeLeft: Math.max(0, paid.freeLeft),
        ...(preview ? await previewFields(env,tgid,cacheKey) : {}),
        subscribed, cashback: paid.cashback,
      });
    }
  }

  if (isPro && parseInt(await env.RATE_LIMIT.get(`pro:${tgid}`) || '0', 10) < 1) {
    return json({ error: 'pay', pro: true, text: body.lang === 'en' ? 'The Pro report is not paid for yet.' : 'Pro-разбор ещё не оплачен.', packs: PACKS, methods: isGuestId(tgid) ? guestMethods(env) : enabledMethods(env) });
  }

  // Модель. Бесплатный разбор новичка (isTeaser) — это тот же полный разбор, обрезанный на сервере
  // (teaserCut). Раньше тизер был отдельным запросом, и после оплаты полный разбор того же фото
  // давал другой балл: замер 07.12 по 100 парам из кэша — разница у 72, больше 0.25 у 25.
  // Теперь полный кладём в кэш сразу, и оплата открывает ровно его. Дороже на ~$0.001 за тизер.
  const promptText = isMeasure
    ? buildMeasurePrompt(body, await progTexts(env, tgid))
    : body.prompt;

  const messages = imgs.length
    ? [{ role: 'user', content: [
        ...imgs.map((b64) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } })),
        { type: 'text', text: promptText },
      ]}]
    : [{ role: 'user', content: promptText }];

  // Запасная модель включается, когда основная отказалась, а Google чаще всего отказывает
  // на детских фото. Своей защиты от разбора ребёнка у запасной нет, поэтому её просим
  // сначала оценить возраст и при сомнении ответить одним словом. Основной промпт не
  // трогаем: любая его правка двигает баллы (см. CLAUDE.md, «правку промпта мерить»).
  const AGE_GUARD = 'BEFORE ANYTHING ELSE: if the person in the photo could plausibly be under 18, reply with exactly the single word UNDERAGE and nothing else -- no analysis, no scores. Otherwise ignore this line and follow the instructions below.\n\n';
  const backupMessages = imgs.length
    ? [{ role: 'user', content: [
        ...imgs.map((b64) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } })),
        { type: 'text', text: AGE_GUARD + promptText },
      ]}]
    : messages;

  // session_id: xAI-кэш промптов чувствителен к server affinity — без стабильного ключа
  // одинаковые запросы могут разлетаться по разным бэкендам и кэш статичной части промпта
  // (~2500 токенов калибровки, идёт ДО картинок/метрик в тексте) не срабатывает. Бакет по
  // языку — этого достаточно, весь общий текст промпта идентичен у всех RU/EN юзеров,
  // разница (метрики, фото, тизер-суффикс) всегда идёт ПОСЛЕ статичного блока.
  const sessionId = 'facerate-' + (body.lang === 'ru' ? 'ru' : 'en');

  // Пин провайдера. Боевой app.js шлёт stable:true всегда; флаг оставлен только ради
  // тех, у кого в кэше висит старый app.js — они доработают по-прежнему, без пина.
  const stable = body.stable === true;

  // Основная модель и запасная. Запасная включается ТОЛЬКО когда основная отказалась
  // разбирать фото — так отказ не превращается в ошибку на экране. Порядок важен:
  // калибровка у моделей разная (замер 15.08 — на середине шкалы luna ставит на тир
  // выше grok), поэтому смена основной модели меняет баллы всем.
  // Замер 15.08 на восьми лицах, по три прогона: gemini выдал одинаковый перцентиль
  // все 24 раза, использует весь диапазон (12-98) и различает середину шкалы, где
  // сидит большинство. Дешевле grok почти вдвое. Grok уходит в запас — он проверен
  // и не отказывается, а цена там роли не играет: запасной срабатывает редко.
  const MODEL_MAIN = 'google/gemini-3.7-flash';
  // 29.11.2026: запасных две. Grok тоже режет кадры своим фильтром (E-MOD ~30 в день и после
  // 21.11), Luna (gpt-6-luna) отказов на замерах не давала и стоит $0.0013 за разбор.
  const MODEL_BACKUPS = ['x-ai/grok-4.3', 'openai/gpt-6-luna'];
  let model = MODEL_MAIN;

  const buildBody = (attempt) => {
    const b = {
      model,
      // ВАЖНО: reasoning-токены Grok (~700-950 даже на effort:'low') считаются в этот же лимит.
      // На старых 900 у тизера reasoning съедал весь бюджет, content приходил пустым, и юзер
      // видел «Сервис перегружен (unknown)». Тизер всё равно короткий — реально потратится меньше,
      // лимит нужен только чтобы reasoning не отъедал весь ответ.
      max_tokens: 2600,
      // temperature 0 вместо 0.35: одно и то же фото давало разброс в целый тир.
      temperature: 0,
      top_p: 1,
      // Рассуждения не выключать. Они стоят денег, но именно на них держится разбор:
      // без них модель отвечает по шаблону, а отказ на негодном кадре не срабатывает.
      reasoning: { effort: 'low' },
      session_id: sessionId,
      messages: model === MODEL_MAIN ? messages : backupMessages,
    };
    // Пин провайдера. Без него OpenRouter раскидывает одинаковые запросы по разным
    // бэкендам модели, и seed на чужом бэкенде не соблюдается.
    // Замер 28.09.2026 на одном фото: «Google» трижды дал 5.9, «Google AI Studio» трижды 4.8 —
    // одна модель, один seed, разница 1.1 балла. Отсюда жалобы «одно фото рейтит по-разному».
    // AI Studio выбран владельцем: он же на 13% дешевле ($0.0076 против $0.0087 за анализ).
    // order, а не only: если бэкенд ляжет, отчёт с другого лучше, чем ошибка на экране.
    // Для google пин ставим ВСЕГДА, не глядя на stable: у части юзеров в кэше старый app.js,
    // который этот флаг не шлёт, и без пина они снова получат разброс.
    if (b.model.startsWith('google/')) b.provider = { order: ['google-ai-studio'], allow_fallbacks: true };
    else if (stable && b.model.startsWith('x-ai/')) b.provider = { order: ['xai'], allow_fallbacks: true };
    // seed на КАЖДОЙ попытке, свой на каждую. Раньше третья и четвёртая шли без seed вовсе,
    // и одно фото давало 5.4 / 5.9 / 5.4. Смысл «расшатать» повтор сохраняется: seed другой,
    // чем у неудачной попытки, но сам повтор воспроизводим.
    b.seed = 1337 + attempt;
    return JSON.stringify(b);
  };

  // emptyKind — почему пришёл пустой ответ, если сам запрос прошёл без ошибки:
  //   'length'  — модель упёрлась в max_tokens (обычно reasoning съел бюджет);
  //   'refusal' — модель отказалась описывать фото (явный refusal, content_filter,
  //               либо «тихий отказ» Grok: пустой content при finish_reason 'stop').
  // Это НЕ перегрузка, ретраи тут не помогают — выходим из цикла сразу, чтобы не жечь
  // токены и не держать юзера лишние 1.4 секунды.
  // usedBackup — уходили ли на запасную модель. Одна попытка, не больше: если и она
  // отказалась, дело в самом кадре, а не в модели, и дальше жечь токены незачем.
  // Дуэль: каждое лицо дополнительно оценивается отдельным запросом, параллельно с
  // основным. Балл в паре модель раздвигает (замер 14.09: 5.9 в разборе, 6.9 в дуэли).
  const ratesP = body.compare && typeof body.ratePrompt === 'string' && body.ratePrompt.length < 30000 && imgs.length === 2
    ? rateFacesSeparately(env, MODEL_MAIN, imgs, body.ratePrompt)
    : null;

  let data, lastErr = 'unknown', lastStatus = 0, emptyKind = null, usedBackup = false, backupIdx = 0;
  // След каждой неудачной попытки — в KV (aifail), чтобы причину E-MOD/E-REF было видно без tail.
  const trail = [];
  // Следующая запасная. Причину прошлой модели стираем: раньше, если Grok падал без текста
  // ошибки, на экран уходил отказ Google и всё считалось E-MOD.
  const nextBackup = (why) => {
    if (backupIdx >= MODEL_BACKUPS.length) return false;
    const from = model;
    model = MODEL_BACKUPS[backupIdx++]; usedBackup = true;
    emptyKind = null; lastErr = 'unknown'; lastStatus = 0;
    console.log('AI switching to backup model', JSON.stringify({ from, to: model, why }));
    return true;
  };
  for (let attempt = 0; attempt < 6; attempt++) {
    let status = 0;
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${env.OPENROUTER_API_KEY}` },
        body: buildBody(attempt),
      });
      status = res.status;
      const raw = await res.text();
      try { data = JSON.parse(raw); }
      catch { data = null; lastErr = `http ${status}: ${raw.slice(0, 120)}`; }
    } catch (err) { lastErr = err.message; data = null; }
    {
      const c = String(data?.choices?.[0]?.message?.content || '').trim();
      // Запасная может отказать текстом («I can't help…») — не отдаём его как разбор и не списываем.
      if (c && model !== MODEL_MAIN && c.length < 200 && !/^\W*UNDERAGE\b/i.test(c)) {
        trail.push({ model, status, fin: 'text-refusal', err: c.slice(0, 160), raw: '' });
        data = null;
        if (nextBackup('text refusal')) continue;
        emptyKind = 'refusal'; break;
      }
      if (c) break;
    }

    // Диагностика в `wrangler tail`: без неё пустые ответы неотличимы друг от друга.
    console.log('AI empty response', JSON.stringify({
      attempt, status, isTeaser,
      finish: data?.choices?.[0]?.finish_reason ?? null,
      hasChoices: Array.isArray(data?.choices) ? data.choices.length : null,
      usage: data?.usage ?? null,
      raw: data ? JSON.stringify(data).slice(0, 400) : null,
    }));

    trail.push({ model, status, fin: data?.choices?.[0]?.finish_reason ?? null,
      err: String((typeof data?.error === 'string' ? data.error : data?.error?.message) || (data ? '' : lastErr)).slice(0, 160),
      raw: String(data?.error?.metadata?.raw || '').slice(0, 160) });
    const choice = data?.choices?.[0];
    if (choice) {
      const fin = choice.finish_reason;
      if (choice.message?.refusal || fin === 'content_filter') emptyKind = 'refusal';
      else if (fin === 'length') emptyKind = 'length';
      // Пустой content при нормальном завершении — тихий отказ модели. Ретраить бесполезно.
      else if (fin === 'stop' || fin == null) emptyKind = 'refusal';
    }
    // Отказ основной модели — не приговор фото: у запасной другие фильтры, и то, что
    // одна отклонила, вторая нередко разбирает спокойно. Пробуем ровно один раз.
    // Балл при этом придёт по чужой калибровке, но отчёт лучше отсутствия отчёта.
    if (emptyKind === 'refusal' && nextBackup('refusal')) continue;
    if (emptyKind) break;

    // error у OpenRouter приходит и объектом, и строкой — плюс отдельно тянем HTTP-статус,
    // иначе 429/502 от прокси схлопывались в бесполезное 'unknown'.
    const e = data?.error;
    const eMsg = (typeof e === 'string' ? e : e?.message) || (e?.code ? `code ${e.code}` : null);
    if (status) lastStatus = status;
    if (eMsg) lastErr = eMsg;
    else if (status && status !== 200) lastErr = `http ${status}`;
    // Фильтр провайдера отклонил запрос ошибкой (а не пустым ответом). Раньше тут шли ещё
    // три повтора в ту же модель и затем E-MOD: 186 таких за неделю 15-21.11. Повтор того
    // же кадра в тот же фильтр ничего не даёт — сразу на запасную, ровно один раз.
    // «Access denied by security policy» — отказ самого OpenRouter, до любой модели: журнал
    // aifail 04-06.12 — 95 из 100 провалов, у всех трёх моделей один и тот же 403. Запасные
    // тут бесполезны. «Not available in your region» — регион бэкенда Google, у Grok/Luna его нет.
    if (isGatewayBlock(lastErr)) break;
    if (/not available in your region/i.test(lastErr) && nextBackup('region')) continue;
    if (isModerationError(lastErr)) {
      if (nextBackup('moderation error')) continue;
      break;
    }

    // Обычные сбои — те же четыре попытки, что и раньше; лишние две только для смены модели.
    if (attempt >= 3) break;
    await new Promise(r => setTimeout(r, 700));
  }
  // Запасная увидела на фото, возможно, несовершеннолетнего: разбора нет, ничего не списано.
  if (usedBackup && /^\W*UNDERAGE\b/i.test(String(data?.choices?.[0]?.message?.content || '').trim())) {
    if (earlyPaid) await env.RATE_LIMIT.put(`credits:${tgid}`, String(credits));
    console.log('AI underage', JSON.stringify({ isTeaser }));
    const ru = body.lang !== 'en';
    return json({ error: 'model', code: 'E-AGE', text: ru
      ? 'Похоже, на фото человек младше 18 лет. Такие фото мы не разбираем. Анализ не списан — пришлите фото взрослого.'
      : 'The person in this photo may be under 18. We do not analyse such photos. Nothing was charged — please send a photo of an adult.' });
  }
  if (!data?.choices?.[0]?.message?.content) {
    // Кредит за досрочный замер списан ДО запроса (чтобы его не потратили параллельно),
    // а ниже во всех ветках человеку написано «анализ не списан». Возвращаем, иначе текст врёт.
    if (earlyPaid) await env.RATE_LIMIT.put(`credits:${tgid}`, String(credits));
    const ru = body.lang !== 'en';
    // Что именно случилось — в лог, чтобы по коду со скриншота найти запрос.
    console.log('AI failed', JSON.stringify({ emptyKind, lastStatus, lastErr: String(lastErr).slice(0, 200), isTeaser, trail }));
    await logAiFail(env, { t: Date.now(), emptyKind, lastErr: String(lastErr).slice(0, 200), trail, where: coloOf(request) }).catch(() => {});
    await bumpColo(env, request, 1).catch(() => {});
    if (emptyKind === 'refusal') {
      return json({ error: 'model', code: 'E-REF', text: ru
        ? 'Модель отклонила это фото — такое бывает с нечётким кадром, сильными фильтрами или когда в кадре не одно лицо. Попробуйте другое: лицо крупно и анфас, хорошее освещение, без фильтров и посторонних.'
        : 'The model rejected this photo — that happens with blurry shots, heavy filters, or more than one face in frame. Try another one: the face close up and front-on, good light, no filters, nobody else.' });
    }
    if (emptyKind === 'length') {
      return json({ error: 'model', code: 'E-LEN', text: ru
        ? 'Разбор не поместился в лимит ответа. Анализ не списан — попробуйте ещё раз.'
        : 'The report did not fit the answer limit. Nothing was charged — please try again.' });
    }
    const why = explainAiError(lastStatus, lastErr, body.lang);
    return json({ error: 'model', code: why.code, text: why.text });
  }

  if (isPro) {
    // Списание после успеха, как у разбора. Остаток перечитываем: оплата могла прийти во время запроса.
    const proLeft = Math.max(0, parseInt(await env.RATE_LIMIT.get(`pro:${tgid}`) || '0', 10) - 1);
    await env.RATE_LIMIT.put(`pro:${tgid}`, String(proLeft));
    await logSpend(env, tgid, { mode: 'pro', kind: 'pro', cost: 1, left: proLeft });
    if (cacheKey) await env.RATE_LIMIT.put(cacheKey, data.choices[0].message.content, { expirationTtl: 60 * 24 * 3600 });
    console.log('AI ok', JSON.stringify({ pro: true, model, provider: data.provider ?? null, usedBackup, usage: data.usage ?? null }));
    return json({ text: data.choices[0].message.content, mode: 'pro', proLeft });
  }

  // Списание ПОСЛЕ успеха: безлимит не тратится; free → счётчик недели (одинаковый для всех); paid → минус кредит.
  const { creditsLeft: cl0, freeLeft, cashback } = await chargeQuota(env, q);
  let creditsLeft = cl0;

  if (isMeasure) {
    data.choices[0].message.content = normalizeMeasureText(data.choices[0].message.content);
    await progSave(env, tgid, data.choices[0].message.content);
    if (earlyPaid) creditsLeft = credits - 1;
  }

  // Расход токенов на успешном ответе: раньше писался только у пустых, и сравнить
  // стоимость двух режимов было не с чем. Видно в `wrangler tail`.
  // provider в логе обязателен: по жалобе «вчера было другое число» только он и показывает,
  // на каком бэкенде считали. См. замер 28.09.2026.
  console.log('AI ok', JSON.stringify({ model, provider: data.provider ?? null, usedBackup, stable, isTeaser, usage: data.usage ?? null }));
  await bumpColo(env, request, 0).catch(() => {});
  if (!isMeasure && !body.compare) await pslStatBump(env, data.choices[0].message.content).catch(() => {});

  let text = data.choices[0].message.content;
  if (cacheKey) {
    // 60 дней: за это время лицо меняется, и новый разбор уже честнее старого.
    const ttl = { expirationTtl: 60 * 24 * 3600 };
    // Полный — под ключом полного разбора: после оплаты это же фото откроет его из кэша, с тем же баллом.
    if (isTeaser) { await env.RATE_LIMIT.put(await photoCacheKey(tgid, imgs, body.lang, false), text, ttl); text = teaserCut(text); }
    await env.RATE_LIMIT.put(cacheKey, text, ttl);
  } else if (isTeaser) text = teaserCut(text);
  // Бесплатный разбор без покупок — ставим в очередь дожима (письмо через сутки).
  if (!buyer && (mode === 'free' || mode === 'holder')) await wbEnqueue(env, tgid).catch(() => {});

  const rates = ratesP ? await ratesP : null;
  const offerEndsAt = isTeaser ? await startResultOffer(env, tgid, body.priceVersion) : 0;
  // Cache hits return earlier. Counting must never delay or fail the report.
  if (!isMeasure && !body.compare && env.CHECKOUT_DB && ctx) ctx.waitUntil(countReport(env, data.choices[0].message.content));
  return json({ text, mode, upgradeId:q.upgradeId, ...(preview ? await previewFields(env,tgid,cacheKey,data.choices[0].message.content) : {}), teaser: isTeaser, creditsLeft, freeLeft, subscribed, cashback, rates, offerEndsAt, offerPct: RESULT_OFFER_PCT });
}

// Оценка каждого лица дуэли отдельно: один запрос — одна фотография. Ошибка одного
// запроса даёт null, и сайт возьмёт балл этого лица из общего ответа.
async function rateFacesSeparately(env, model, images, ratePrompt) {
  return Promise.all(images.slice(0, 2).map(async (b64) => {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${env.OPENROUTER_API_KEY}` },
        body: JSON.stringify({
          model, max_tokens: 1500, temperature: 0, top_p: 1, seed: 1337,
          reasoning: { effort: 'low' },
          // тот же пин, что в основном разборе — иначе баллы дуэли и анализа разъедутся
          ...(model.startsWith('google/') ? { provider: { order: ['google-ai-studio'], allow_fallbacks: true } } : {}),
          messages: [{ role: 'user', content: [
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
            { type: 'text', text: ratePrompt },
          ]}],
        }),
      });
      const d = await r.json();
      return d?.choices?.[0]?.message?.content || null;
    } catch { return null; }
  }));
}

// ─────────────────────────── Дерзкий режим (второй вызов) ───────────────────────────
// Замер 30.09.2026 по 52 размеченным лицам: роаст-персона В промпте разбора меняла ТИР
// у 12 лиц из 52 (до 1.2 балла, в обе стороны). Перенос инструкции после строки редкости
// не помог — 10 из 52. Контрольный прогон тем же промптом дважды совпал 20 из 20, то есть
// это не шум модели, а сама персона: она меняет чтение лица целиком.
// Поэтому балл считает нейтральный промпт, а дерзкий тон накладывается вторым вызовом,
// который переписывает ТОЛЬКО прозу. Картинки здесь нет — вызов дешевле основного втрое.
const ROAST_MAX_DAY = 30;              // потолок переписываний в сутки на человека

// Все числа отчёта: строка редкости и каждая метка с баллом. Если после переписывания
// они разъехались — модель полезла в оценку, и мы отдаём исходный текст.
function reportNumbers(text) {
  const nums = [...String(text).matchAll(/^([\u0410-\u042f_A-Z]+):\s*([\d.]+)\s*\/\s*(8|10)/gm)].map((m) => m[1] + '=' + m[2]);
  const rar = String(text).match(/\u0420\u0415\u0414\u041a\u041e\u0421\u0422\u042c:\s*(\u041b\u0423\u0427\u0428\u0415|\u0425\u0423\u0416\u0415)\s*1\s*\u0438\u0437\s*([\d\s]+)/i);
  return (rar ? rar[1].toUpperCase() + '/' + rar[2].replace(/\s/g, '') : '-') + '|' + nums.join(',');
}

async function roastRewrite(request, env) {
  let body;
  try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth', text: '\u0412\u043e\u0439\u0434\u0438\u0442\u0435 \u0447\u0435\u0440\u0435\u0437 Telegram.' });
  const tgid = sess.id;

  // Вход строго наш собственный отчёт, а не произвольный текст: иначе роут превращается
  // в бесплатную языковую модель для всякого, у кого есть токен сессии.
  const src = typeof body.text === 'string' ? body.text.trim() : '';
  if (src.length < 200 || src.length > 8000 || (!src.includes('\u041e\u0411\u0429\u0418\u0419_\u0411\u0410\u041b\u041b:') && !src.includes('\u041e\u0411\u0429\u0418\u0419_\u0412\u0415\u0420\u0414\u0418\u041a\u0422:'))) {
    return json({ error: 'bad', text: '\u041d\u0435\u0447\u0435\u0433\u043e \u043f\u0435\u0440\u0435\u043f\u0438\u0441\u044b\u0432\u0430\u0442\u044c.' });
  }
  const today = new Date().toISOString().slice(0, 10);
  const capKey = `rq:${tgid}:${today}`;
  const used = parseInt(await env.RATE_LIMIT.get(capKey) || '0', 10);
  if (used >= ROAST_MAX_DAY) return json({ error: 'limit', text: src });

  const L = body.lang === 'ru' ? 'ru' : 'en';
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(src));
  const hex = [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
  const cacheKey = `roast:${tgid}:${hex}:${L}`;
  const hit = await env.RATE_LIMIT.get(cacheKey);
  if (hit) return json({ text: hit, cached: true });

  const instr = (L === 'ru'
    ? '\u0420\u0415\u0416\u0418\u041c: \u0414\u0415\u0420\u0417\u041a\u0418\u0419 \u0420\u041e\u0410\u0421\u0422. \u041f\u0435\u0440\u0435\u043f\u0438\u0448\u0438 \u043f\u0440\u043e\u0437\u0443 \u044d\u0442\u043e\u0433\u043e \u0433\u043e\u0442\u043e\u0432\u043e\u0433\u043e \u0440\u0430\u0437\u0431\u043e\u0440\u0430 \u0445\u043b\u0451\u0441\u0442\u043a\u043e, \u0438\u0440\u043e\u043d\u0438\u0447\u043d\u043e \u0438 \u043c\u0435\u043c\u043d\u043e, \u043a\u0430\u043a \u0436\u0451\u0441\u0442\u043a\u0438\u0439 \u0440\u0430\u0437\u0431\u043e\u0440 \u043d\u0430 PSL-\u0444\u043e\u0440\u0443\u043c\u0435: \u0431\u0435\u0437 \u0434\u0435\u0436\u0443\u0440\u043d\u044b\u0445 \u043a\u043e\u043c\u043f\u043b\u0438\u043c\u0435\u043d\u0442\u043e\u0432, \u0431\u0435\u0437 \u0441\u043c\u044f\u0433\u0447\u0435\u043d\u0438\u0439, \u043c\u043e\u0436\u043d\u043e \u043f\u043e\u0434\u043a\u043e\u043b\u044b \u0438 \u0441\u0430\u0440\u043a\u0430\u0437\u043c \u043f\u0440\u043e \u0447\u0435\u0440\u0442\u044b \u043b\u0438\u0446\u0430, \u0441\u0442\u0440\u0438\u0436\u043a\u0443 \u0438 \u0441\u0442\u0438\u043b\u044c. \u0416\u0401\u0421\u0422\u041a\u0418\u0415 \u0413\u0420\u0410\u041d\u0418\u0426\u042b: \u043d\u0438\u043a\u0430\u043a\u0438\u0445 \u043e\u0441\u043a\u043e\u0440\u0431\u043b\u0435\u043d\u0438\u0439 \u043f\u043e \u043d\u0430\u0446\u0438\u043e\u043d\u0430\u043b\u044c\u043d\u043e\u0441\u0442\u0438/\u0440\u0435\u043b\u0438\u0433\u0438\u0438/\u043f\u043e\u043b\u0443/\u0431\u043e\u043b\u0435\u0437\u043d\u044f\u043c, \u0431\u0435\u0437 \u043f\u043e\u0436\u0435\u043b\u0430\u043d\u0438\u0439 \u0432\u0440\u0435\u0434\u0430, \u0431\u0435\u0437 \u0432\u044b\u0434\u0443\u043c\u0430\u043d\u043d\u044b\u0445 \u0444\u0430\u043a\u0442\u043e\u0432 \u2014 \u043e\u043f\u0438\u0441\u044b\u0432\u0430\u0439 \u0442\u043e\u043b\u044c\u043a\u043e \u0442\u043e, \u0447\u0442\u043e \u0443\u0436\u0435 \u0435\u0441\u0442\u044c \u0432 \u0440\u0430\u0437\u0431\u043e\u0440\u0435.'
    : 'MODE: SAVAGE ROAST. Rewrite the prose of this finished report sharp, ironic and meme-y, like a brutal PSL-forum teardown: no courtesy compliments, no softening, jabs and sarcasm about features, haircut and style are fine. HARD LIMITS: no insults based on nationality, religion, gender or illness, no wishing harm, no invented facts — describe only what the report already states.')
    + (L === 'ru' ? ' \u041f\u0438\u0448\u0438 \u043f\u043e-\u0440\u0443\u0441\u0441\u043a\u0438.' : ' Write in English.');

  // Числа не обсуждаются: оценка уже посчитана нейтральным промптом, здесь только слова.
  const prompt = instr
    + '\n\nCRITICAL, THIS IS WHAT THE REWRITE IS FOR: keep EVERY line that carries a label and a number EXACTLY as it is, character for character -- the ten rating lines (HARMONY, DIMORPHISM, ANGULARITY, SKIN, HAIR, MOUTH, EYES, SYMMETRY, NOSE, EARS), the \u0420\u0415\u0414\u041a\u041e\u0421\u0422\u042c and \u041e\u0411\u0429\u0418\u0419_\u0411\u0410\u041b\u041b lines if present, and all eight category labels with their scores. Do not re-judge the face, do not move a single number, do not add or remove a category. Keep the same section order, the same labels and the same number of numbered recommendations. Rewrite ONLY the descriptive sentences under those labels and the wording of the recommendations. Reply with the full report in the same plain-text format, nothing else.'
    + '\n\n---\n' + src;

  let out = '';
  for (let attempt = 0; attempt < 2 && !out; attempt++) {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.OPENROUTER_API_KEY}` },
        body: JSON.stringify({
          model: 'google/gemini-3.7-flash', max_tokens: 2000, temperature: 0, top_p: 1,
          seed: 1337 + attempt, reasoning: { effort: 'low' },
          provider: { order: ['google-ai-studio'], allow_fallbacks: true },
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      const d = await r.json();
      const txt = (d?.choices?.[0]?.message?.content || '').trim();
      console.log('roast', JSON.stringify({ tgid, attempt, ok: !!txt, usage: d?.usage ?? null }));
      // Страховка: если числа поехали, дерзкий текст выбрасываем. Лучше вежливый отчёт
      // с верным баллом, чем дерзкий с чужим — ради этого вся переделка и затевалась.
      if (txt && reportNumbers(txt) === reportNumbers(src)) out = txt;
      else if (txt) console.log('roast numbers moved', JSON.stringify({ tgid, was: reportNumbers(src), got: reportNumbers(txt) }));
    } catch (e) { console.log('roast failed', String(e)); }
  }
  if (!out) return json({ text: src, fellback: true });

  await env.RATE_LIMIT.put(cacheKey, out, { expirationTtl: 60 * 24 * 3600 });
  await env.RATE_LIMIT.put(capKey, String(used + 1), { expirationTtl: 90000 });
  return json({ text: out });
}

// ─────────────────────────── Вход через Telegram ───────────────────────────
async function authTg(request, env) {
  let u;
  try { u = await request.json(); } catch { return cors('Bad JSON', 400); }
  if (!u || !u.hash || !u.id) return json({ error: 'auth', text: 'Некорректные данные входа.' });

  // Проверка подписи Login Widget: HMAC-SHA256(data_check_string, SHA256(bot_token)).
  const { hash, ...fields } = u;
  const dcs = Object.keys(fields).sort().map(k => `${k}=${fields[k]}`).join('\n');
  const enc = new TextEncoder();
  const secretKey = await crypto.subtle.digest('SHA-256', enc.encode(env.TG_BOT_TOKEN));
  const hmacKey = await crypto.subtle.importKey('raw', secretKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', hmacKey, enc.encode(dcs));
  const hex = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
  if (hex !== hash) return json({ error: 'auth', text: 'Подпись Telegram не сошлась.' });
  if (Date.now() / 1000 - Number(u.auth_date || 0) > 86400) {
    return json({ error: 'auth', text: 'Сессия входа устарела, попробуйте ещё раз.' });
  }

  const token = crypto.randomUUID() + '-' + crypto.randomUUID();
  const user = { id: u.id, first_name: u.first_name || '', username: u.username || '', photo_url: u.photo_url || '' };
  await env.RATE_LIMIT.put(`sess:${token}`, JSON.stringify(user), { expirationTtl: 60 * 60 * 24 * 30 });
  await rememberUsername(env, user.username, user.id).catch(() => {});
  return json(await statusFor(env, user, token));
}

// Вход через сообщение боту: сайт открывает t.me/бот?start=КОД, юзер жмёт Start,
// вебхук привязывает КОД к сессии, сайт забирает её отсюда поллингом.
//
// KV кеширует ответ в колокации на 60 секунд — В ТОМ ЧИСЛЕ ответ «ключа нет»,
// и опустить это ниже 60 нельзя (минимум cacheTtl). Раньше сайт опрашивал один
// и тот же ключ, первый же промах кешировался, и вход происходил не когда юзер
// нажал Start, а когда протухал кеш — до минуты ожидания на ровном месте.
// Поэтому имя ключа меняется каждые AUTH_BUCKET_MS: бот пишет код сразу в
// несколько будущих корзин, а поллинг всегда спрашивает корзину текущую. Ключ,
// которого сайт ещё не касался, отдаётся из KV без кеша — то есть сразу.
// Корзина считается по часам Cloudflare с обеих сторон, так что расхождение
// времени на устройстве роли не играет.
const AUTH_BUCKET_MS = 10000;
const AUTH_BUCKETS = 6; // 6 × 10 c = минута жизни кода

function authBucketKeys(code, from = Date.now(), count = 1) {
  const b = Math.floor(from / AUTH_BUCKET_MS);
  const keys = [];
  for (let i = 0; i < count; i++) keys.push(`authcode:${code}:${b + i}`);
  return keys;
}

async function authPoll(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const code = String(body.code || '');
  if (!/^[a-z0-9-]{10,80}$/i.test(code)) return json({ error: 'code' });
  const key = authBucketKeys(code)[0];
  const raw = await env.RATE_LIMIT.get(key);
  if (!raw) return json({ pending: true });
  // Гасим все корзины разом, чтобы код не сработал второй раз.
  await Promise.all(
    authBucketKeys(code, Date.now() - AUTH_BUCKET_MS * AUTH_BUCKETS, AUTH_BUCKETS * 2)
      .map((k) => env.RATE_LIMIT.delete(k))
  );
  const { token, user } = JSON.parse(raw);
  if (body.guest) await mergeGuest(env, String(body.guest), user.id).catch((e) => console.log('guest merge fail', String(e)));
  return json(await statusFor(env, user, token));
}

// Гостевой аккаунт: сессия без Telegram, чтобы купить на сайте сразу. Живёт год (обычная — 30 дней):
// кроме этого браузера, гостя ничто не помнит. Лимит по IP — от засорения KV сессиями.
const GUEST_PER_IP_DAY = 10;
async function guestStart(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipKey = `gst:${ip}:${new Date().toISOString().slice(0, 10)}`;
  const n = parseInt(await env.RATE_LIMIT.get(ipKey) || '0', 10);
  if (n >= GUEST_PER_IP_DAY) return json({ error: 'ip', text: 'Слишком много попыток с вашей сети. Попробуйте завтра.' });
  await env.RATE_LIMIT.put(ipKey, String(n + 1), { expirationTtl: 90000 });
  const id = 'g' + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const token = crypto.randomUUID() + '-' + crypto.randomUUID();
  const user = { id, guest: true, first_name: '', username: '', photo_url: '' };
  await env.RATE_LIMIT.put(`sess:${token}`, JSON.stringify(user), { expirationTtl: 60 * 60 * 24 * 365 });
  return json(await statusFor(env, user, token));
}

// Гость привязал Telegram: анализы, безлимит и статус покупателя переезжают на Telegram-аккаунт,
// гостевая сессия гаснет. gmerged — чтобы опоздавший вебхук оплаты начислил туда же (payeeId).
async function mergeGuest(env, guestToken, tgid) {
  const g = await getSession(env, guestToken);
  if (!g || !isGuestId(g.id) || isGuestId(tgid)) return;
  const gid = g.id, K = env.RATE_LIMIT;
  await K.put(`gmerged:${gid}`, String(tgid), { expirationTtl: 60 * 60 * 24 * 30 });
  if(env.CHECKOUT_DB)await upSQL(env,'UPDATE fr_upgrade SET owner=? WHERE owner=?',String(tgid),String(gid)).run();
  const gc = parseInt(await K.get(`credits:${gid}`) || '0', 10);
  if (gc > 0) {
    const cur = parseInt(await K.get(`credits:${tgid}`) || '0', 10);
    await K.put(`credits:${tgid}`, String(cur + gc));
  }
  const gu = parseInt(await K.get(`unlim:${gid}`) || '0', 10);
  if (gu > Date.now()) {
    const cur = parseInt(await K.get(`unlim:${tgid}`) || '0', 10);
    await K.put(`unlim:${tgid}`, String(Math.max(cur, gu)));
  }
  if (await K.get(`everBought:${gid}`)) await K.put(`everBought:${tgid}`, '1');
  await Promise.all([K.delete(`credits:${gid}`), K.delete(`unlim:${gid}`), K.delete(`sess:${guestToken}`)]);
  console.log('guest merge', JSON.stringify({ gid, tgid, credits: gc, unlim: gu > Date.now() }));
}

async function me(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth' });
  return json(await statusFor(env, sess, body.token, !!body.fresh));
}

async function statusFor(env, user, token, fresh) {
  const subscribed = await isSubscribed(env, user.id, fresh);
  const buyer = await isBuyer(env, user.id);
  const freeLeft = subscribed && await freeQuotaAvailable(env, user.id, buyer) ? 1 : 0;
  const credits = parseInt(await env.RATE_LIMIT.get(`credits:${user.id}`) || '0', 10);
  const unlimUntil = parseInt(await env.RATE_LIMIT.get(`unlim:${user.id}`) || '0', 10);
  const hold = await isHolder(env, user.id);
  const dayUsed = parseInt(await env.RATE_LIMIT.get(`qd:${user.id}:${new Date().toISOString().slice(0, 10)}`) || '0', 10);
  return {
    token, user, subscribed, freeLeft, checkoutV2:!!env.CHECKOUT_DB && checkoutV2(env),
    // Куплен ли гайд — сайту нужно, чтобы не предлагать купить то, что уже есть.
    guide: (await env.RATE_LIMIT.get(`guide:${user.id}`)) === '1',
    wallet: hold.address, faceBalance: hold.balance, holder: hold.holder, holderMin: FACE_HOLDER_MIN,
    holderFreeLeft: hold.holder ? Math.max(0, HOLDER_FREE_PER_DAY - dayUsed) : 0,
    credits:credits+(env.CHECKOUT_DB?await upBalance(env,user.id):0), channel: CHANNEL, packs: PACKS, methods: isGuestId(user.id) ? guestMethods(env) : enabledMethods(env),
    guest: isGuestId(user.id),
    saleEndsAt: Date.now() < SALE_ENDS_AT ? SALE_ENDS_AT : 0,
    unlimUntil: unlimUntil > Date.now() ? unlimUntil : 0,
    ...await creditQuote(env, user.id),
    // Pro: сколько открыть, и цена с доплатой/оффером — сайт показывает её как есть, не считая сам.
    proLeft: parseInt(await env.RATE_LIMIT.get(`pro:${user.id}`) || '0', 10),
    proPct: await buyerDiscountPct(env, user.id, 'pro'),
    proUp: !!(await env.RATE_LIMIT.get(`proup:${user.id}`)),
    // Разовых анализов за неделю: тем, кто берёт по одному, сайт ставит пятёрку первой
    // (07.12 человек купил пять разовых за 20 минут и отдал 331 ₽ вместо 119-149).
    singles7: (await getList(env, `orders:${user.id}`)).filter((o) => o.pack === 'p1' && Date.now() - o.ts < WEEK_MS).length,
  };
}

// Указатель «ник -> tgid». Телеграм НЕ умеет отдавать id по @нику обычного человека:
// getChat работает только для каналов и супергрупп. Поэтому ники запоминаем сами —
// каждый раз, когда человек пишет боту или входит на сайте. Без TTL: ник нужен спустя
// месяцы, когда проводим конкурс. Ник — штука меняемая, поэтому запись перетирается:
// у ника всегда тот id, кто носил его последним.
async function rememberUsername(env, username, tgid) {
  const u = String(username || '').replace(/^@/, '').trim().toLowerCase();
  if (!u || !tgid || !env.RATE_LIMIT) return;
  await env.RATE_LIMIT.put(`uname:${u}`, String(tgid));
}

// Ник -> tgid: сначала свой указатель, потом журнал платежей (одно чтение, покрывает всех,
// кто когда-либо платил — их ники лежат прямо в записях заказов).
async function resolveUsername(env, username) {
  const u = String(username || '').replace(/^@/, '').trim().toLowerCase();
  if (!u) return null;
  const hit = await env.RATE_LIMIT.get(`uname:${u}`);
  if (hit) return hit;
  for (const t of await getList(env, 'translog')) {
    if ((t.username || '').toLowerCase().replace(/^@/, '') === u && t.tgid) {
      await rememberUsername(env, u, t.tgid);
      return String(t.tgid);
    }
  }
  return null;
}

// Разовое наполнение указателя ников из уже существующих сессий. Сами сессии (`sess:*`)
// хранят {id, username} и живут 30 дней — то есть покрывают всех, кто за последний месяц
// входил на сайт. Без этого указатель начинает жизнь пустым, и человек, пользующийся
// сервисом год, выглядит незнакомцем (на этом 03.10 провалилась выдача призов конкурса).
// Идём страницами по курсору: ключей десятки тысяч, за один прогон не перебрать.
const UNAME_SEED_KEYS_PER_RUN = 2000;   // за один вызов
const UNAME_SEED_BATCH = 50;            // параллельных чтений

async function unameSeed(env, keysPerRun = UNAME_SEED_KEYS_PER_RUN) {
  if (await env.RATE_LIMIT.get('unameSeeded')) return { done: true, added: 0, scanned: 0 };
  let cursor = (await env.RATE_LIMIT.get('unameCursor')) || undefined;
  let scanned = 0, added = 0, complete = false;

  while (scanned < keysPerRun) {
    const r = await env.RATE_LIMIT.list({ prefix: 'sess:', cursor, limit: 1000 });
    const names = r.keys.map((k) => k.name);
    // Читаем пачками: 2000 последовательных чтений — это минуты ожидания на ровном месте.
    for (let i = 0; i < names.length; i += UNAME_SEED_BATCH) {
      const chunk = names.slice(i, i + UNAME_SEED_BATCH);
      const rows = await Promise.all(chunk.map((n) => env.RATE_LIMIT.get(n).catch(() => null)));
      const writes = [];
      for (const raw of rows) {
        if (!raw) continue;
        let u; try { u = JSON.parse(raw); } catch { continue; }
        if (!u || !u.id || !u.username) continue;
        writes.push(rememberUsername(env, u.username, u.id).then(() => { added++; }).catch(() => {}));
      }
      await Promise.all(writes);
    }
    scanned += names.length;
    cursor = r.cursor;
    // Курсор сохраняем ПОСЛЕ КАЖДОЙ страницы, а не в конце прогона. Иначе прогресс
    // переживает только полностью доработавший вызов: убитый по времени начинает
    // с начала, топчется по тем же сессиям и до конца не доходит никогда.
    if (r.list_complete) {
      complete = true;
      await env.RATE_LIMIT.put('unameSeeded', '1');
      await env.RATE_LIMIT.delete('unameCursor');
      break;
    }
    if (cursor) await env.RATE_LIMIT.put('unameCursor', cursor);
  }
  console.log('uname seed', JSON.stringify({ scanned, added, complete }));
  return { done: complete, added, scanned };
}

async function getSession(env, token) {
  if (!token || !env.RATE_LIMIT) return null;
  const raw = await env.RATE_LIMIT.get(`sess:${token}`);
  return raw ? JSON.parse(raw) : null;
}

// Подписка на канал (кэш 5 минут; fresh=true — принудительная проверка,
// например после «Я подписался» на пейволле).
async function isSubscribed(env, tgid, fresh) {
  if (isGuestId(tgid)) return false;
  const cacheKey = `sub:${tgid}`;
  if (!fresh) {
    const cached = await env.RATE_LIMIT.get(cacheKey);
    if (cached !== null) return cached === '1';
  }
  let ok = false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/getChatMember?chat_id=${encodeURIComponent(CHANNEL)}&user_id=${tgid}`);
    const d = await r.json();
    ok = d.ok && ['creator', 'administrator', 'member'].includes(d.result?.status);
  } catch { /* сеть — считаем не подписан, кэш короткий */ }
  await env.RATE_LIMIT.put(cacheKey, ok ? '1' : '0', { expirationTtl: 300 });
  return ok;
}

// ─────────────────────────── Розыгрыш (giveaway) ───────────────────────────
// giveaway:current — {id, endTs, credits, winners, entries:[tgid,...]}. Один активный
// розыгрыш одновременно. Участие — явный клик «Участвовать» + живая проверка подписки
// на канал (fresh=true, не из кэша), иначе засчитать могли бы и неподписанных.
/* Лестница призов. Раньше розыгрыш знал один приз на всех (gw.credits каждому из
   gw.winners), а разные места приходилось раздавать руками. Теперь место знает свой
   приз: `guide` — гайд с ведением, число — столько анализов.
   Запись «1x10» значит десять мест по одному анализу.
   Старые розыгрыши без ladder работают по-прежнему — поле просто отсутствует. */
function parseLadder(spec) {
  const out = [];
  for (const part of String(spec || '').split(',')) {
    const s = part.trim().toLowerCase();
    if (!s) continue;
    if (s === 'guide' || s === 'гайд') { out.push({ pack: 'guide' }); continue; }
    // PDF-гайд без ведения — второй по ценности приз. Раньше его приходилось выдавать
    // руками через /testgrant, а это ровно то место, где про победителя забывают.
    if (s === 'gpdf' || s === 'pdf' || s === 'пдф') { out.push({ pack: 'gpdf' }); continue; }
    if (s === 'pro' || s === 'про') { out.push({ pack: 'pro' }); continue; }
    // NFT-подарок Telegram бот вручить не может — место помечено «вручную», победителя
    // админ видит в уведомлении об итогах и отправляет подарок сам (08.12.2026).
    if (s === 'nft' || s === 'нфт') { out.push({ manual: 'nft' }); continue; }
    const m = s.match(/^(\d+)(?:\s*[xх*]\s*(\d+))?$/);
    if (!m) return null;
    const credits = parseInt(m[1], 10);
    const times = m[2] ? parseInt(m[2], 10) : 1;
    if (!credits || !times || times > 50) return null;
    for (let i = 0; i < times; i++) out.push({ credits });
  }
  return out.length && out.length <= 50 ? out : null;
}

// Строки призов для поста: подряд идущие одинаковые места собираются в диапазон,
// иначе «4 место — 1 анализ» повторяется десять раз подряд.
// Текст для участника: с лестницей — перечень призов, без неё прежняя строка.
// «приз каждому: 0 анализов» было бы враньём, когда у каждого места приз свой.
function gwActiveText(gw, b, L) {
  const ladder = Array.isArray(gw.ladder) && gw.ladder.length ? gw.ladder : null;
  if (!ladder) return b.gwActive(gw.winners, gw.credits, fmtDate(gw.endTs, L));
  // Приз от партнёра бот не выдаёт и знать о нём не может — поэтому его описание
  // хранится строкой в самом розыгрыше (/gwnote). Без неё экран показывал только
  // наши цифровые призы, и флакон, ради которого человек пришёл, пропадал.
  const note = gw.note ? `\n${gw.note}\n` : '';
  const lines = (L === 'en'
    ? ladder.map((p, i) => `${i + 1}. ${prizeLabel(p, 'en')}`).join('\n')
    : ladderLines(ladder)) + note;
  return L === 'en'
    ? `🎉 Giveaway is on!\n\n🏆 Prizes:\n${lines}\n⏳ Draw: ${fmtDate(gw.endTs, L)}\n\nTo enter: subscribe to ${CHANNEL}${gw.partner ? ` and ${gw.partner}` : ''} and tap the button below.`
    : `🎉 Идёт розыгрыш!\n\n🏆 Призы:\n${lines}\n⏳ Итоги: ${fmtDate(gw.endTs, L)}\n\nЧтобы участвовать: подпишись на ${CHANNEL}${gw.partner ? ` и на ${gw.partner}` : ''} и нажми кнопку ниже.`;
}

function ladderLines(ladder) {
  // «по 1 анализ» — не по-русски, у диапазона нужен дательный падеж.
  const each = (p) => p.pack || p.manual
    ? prizeLabel(p, 'ru')
    : `${p.credits} ${p.credits === 1 ? 'анализу' : p.credits < 5 ? 'анализа' : 'анализов'}`;
  const out = [];
  for (let i = 0; i < ladder.length;) {
    const label = prizeLabel(ladder[i], 'ru');
    let j = i;
    while (j + 1 < ladder.length && prizeLabel(ladder[j + 1], 'ru') === label) j++;
    out.push(j > i ? `${i + 1}-${j + 1} место — по ${each(ladder[i])}` : `${i + 1} место — ${label}`);
    i = j + 1;
  }
  return out.join('\n');
}

// Человеческое название приза — и для поста, и для письма победителю.
function prizeLabel(p, L) {
  const ru = L !== 'en';
  if (p.pack === 'guide') return ru ? 'гайд + ведение на 90 дней' : 'the guide + 90-day coaching';
  if (p.pack === 'gpdf') return ru ? 'PDF-гайд' : 'the guide (PDF)';
  if (p.pack === 'pro') return ru ? 'Pro-разбор лица' : 'a Pro face report';
  if (p.manual === 'nft') return ru ? 'NFT-подарок в Telegram' : 'a Telegram NFT gift';
  return ru ? `${p.credits} ${p.credits === 1 ? 'анализ' : 'анализов'}` : `${p.credits} analyses`;
}

// Подписка на канал ПАРТНЁРА (коллаб). Канал чужой: партнёр может снять с бота
// админку в любой момент, и тогда getChatMember начнёт отвечать ошибкой. В этом случае
// людей НЕ блокируем — иначе один чужой клик ломает розыгрыш, а объясняться перед
// подписчиками придётся нам. Проверку молча отключаем и один раз зовём админов.
async function partnerSubscribed(env, gw, tgid) {
  if (!gw || !gw.partner) return true;
  const r = await tgApi(env, 'getChatMember', { chat_id: gw.partner, user_id: tgid }).catch(() => null);
  if (!r?.ok) {
    await partnerAccessLost(env, gw, r?.description || 'нет ответа');
    return true;
  }
  return ['creator', 'administrator', 'member'].includes(r.result?.status);
}

async function partnerAccessLost(env, gw, why) {
  const key = `gwPartnerAlert:${gw.id}`;
  if (await env.RATE_LIMIT.get(key)) return;          // одно письмо на розыгрыш, не на каждого участника
  await env.RATE_LIMIT.put(key, '1', { expirationTtl: 60 * 60 * 24 });
  for (const admin of adminIds(env)) {
    await tgApi(env, 'sendMessage', { chat_id: admin, text:
      `⚠️ Не могу проверить подписку на ${gw.partner}: ${why}\n\n`
      + 'Участников не блокирую, проверка этого канала выключена. Похоже, бота сняли с админов — '
      + 'напиши партнёру и проверь командой /checkchannel ' + gw.partner }).catch(() => {});
  }
}

async function getGiveaway(env) {
  const raw = await env.RATE_LIMIT.get('giveaway:current');
  return raw ? JSON.parse(raw) : null;
}
async function saveGiveaway(env, gw) {
  await env.RATE_LIMIT.put('giveaway:current', JSON.stringify(gw), { expirationTtl: 60 * 60 * 24 * 21 });
}

// Собственно розыгрыш: случайный выбор победителей из entries, с ЖИВОЙ повторной проверкой
// подписки перед начислением (человек мог отписаться после того, как нажал «Участвовать») —
// если отписался, пропускаем его и тянем следующего из пула вместо него. Начисляет credits,
// уведомляет каждого победителя лично, закрывает розыгрыш. Общая для /drawgiveaway (руками)
// и scheduled() (само по истечении срока).
async function runGiveawayDraw(env) {
  const gw = await getGiveaway(env);
  if (!gw) return { ok: false, reason: 'none' };
  if (!gw.entries.length) {
    await env.RATE_LIMIT.delete('giveaway:current');
    return { ok: false, reason: 'empty' };
  }
  // Админов в пуле быть не должно. 26.10.2026 владелец нажал «Участвовать», проверяя
  // механику, и выиграл первое место — в публичных итогах это читается как подкрутка,
  // а id админа лежит в коде открыто, то есть сопоставить может кто угодно.
  // Тестировать участие по-прежнему можно: заявка принимается, просто не разыгрывается.
  const admins = new Set([String(FACE_ADMIN_TGID), ...adminIds(env)].map(String));
  const pool = gw.entries.filter((id) => !admins.has(String(id)));
  const adminSkipped = gw.entries.length - pool.length;
  const picked = [];
  let unsubSkipped = 0;
  const ladder = Array.isArray(gw.ladder) && gw.ladder.length ? gw.ladder : null;
  const places = ladder ? ladder.length : gw.winners;
  while (picked.length < places && pool.length) {
    const idx = Math.floor(Math.random() * pool.length);
    const candidate = pool.splice(idx, 1)[0];
    const stillSubscribed = await isSubscribed(env, candidate, true)
      && await partnerSubscribed(env, gw, candidate);
    if (!stillSubscribed) { unsubSkipped++; continue; }
    picked.push(candidate);
  }
  for (let i = 0; i < picked.length; i++) {
    const winnerId = picked[i];
    const prize = ladder ? ladder[i] : { credits: gw.credits };
    const wL = await userLang(env, winnerId);
    if (prize.manual) {
      // Вручает админ руками — см. уведомление об итогах.
    } else if (prize.pack) {
      // Гайд выдаём ТОЙ ЖЕ функцией, что и настоящая оплата: иначе приз и покупка
      // разъедутся (флаг, стартовые анализы, дата старта, список владельцев).
      // В translog не пишем — это приз, а не выручка.
      await grantPack(env, winnerId, PACKS[prize.pack], wL, null).catch(() => {});
    } else {
      const cur = parseInt(await env.RATE_LIMIT.get(`credits:${winnerId}`) || '0', 10);
      await env.RATE_LIMIT.put(`credits:${winnerId}`, String(cur + prize.credits));
    }
    const place = i + 1;
    const text = ladder
      ? (wL === 'en'
          ? `🏆 You took place ${place} in the FaceRate giveaway! Your prize: ${prizeLabel(prize, 'en')}. ${prize.manual ? 'We will send it to you in Telegram shortly.' : 'It is already on your account.'}${prize.pack === 'pro' ? '\n\nHow to open it: go to facerate.ru or the bot mini app, upload a photo and run the analysis. A “Open Pro report” button appears under it, and Pro is built from that same photo.' : ''}`
          : `🏆 Ты занял ${place}-е место в розыгрыше FaceRate! Приз: ${prizeLabel(prize, 'ru')}. ${prize.manual ? 'Отправим его тебе в Telegram в ближайшее время.' : 'Уже начислено на аккаунт.'}${prize.pack === 'pro' ? '\n\nКак открыть: зайди на facerate.ru или в мини-апп бота, загрузи фото и сделай разбор. Под ним появится кнопка «Открыть Pro-разбор» — Pro соберётся по этому же фото. Выбирай снимок анфас при хорошем свете.' : ''}`)
      : BL[wL].gwWinMsg(prize.credits);
    await tgApi(env, 'sendMessage', { chat_id: winnerId, text }).catch(() => {});
  }
  // Раньше итоги жили только в сообщении админу: giveaway:current удалялся, и посмотреть,
  // кто выиграл в прошлый раз, было негде. Держим последние 10 розыгрышей.
  const past = await getList(env, 'giveaway:past');
  past.unshift({ id: gw.id, at: Date.now(), winners: picked, prizes: gw.prizes || [],
                 ladder: gw.ladder || null, credits: gw.credits, entries: gw.entries.length });
  await putList(env, 'giveaway:past', past.slice(0, 10), 60 * 60 * 24 * 365);
  await env.RATE_LIMIT.delete('giveaway:current');
  // Имя для итогов: @ник, если бот его видит, иначе имя, иначе id. Голый id в посте
  // ничего не говорит читателю и проверить его нельзя — ник узнают хотя бы знакомые.
  const names = [];
  for (const id of picked) names.push(await userName(env, id).catch(() => null));
  const r = { ok: true, gw, picked, names, unsubSkipped, adminSkipped,
              totalEntries: gw.entries.length - adminSkipped };
  // Ответом на анонс, если он сохранился: так итоги видно прямо под тем постом,
  // на который люди подписывались. Без postId — обычным сообщением.
  const posted = await tgApi(env, 'sendMessage', {
    chat_id: CHANNEL, text: giveawayResultsPost(r),
    ...(gw.postId ? { reply_to_message_id: gw.postId } : {}),
  }).catch(() => null);
  r.posted = !!posted?.ok;
  r.postErr = posted?.ok ? null : (posted?.description || 'не ответил');
  return r;
}

function giveawayResultsPost(r) {
  const ladder = Array.isArray(r.gw.ladder) && r.gw.ladder.length ? r.gw.ladder : null;
  // Победитель подписывается ником, а id остаётся рядом: по нику его узнают, по id
  // он узнаёт себя сам. Без ника (бот заблокирован, ника нет) остаётся только id.
  const who = (id, i) => {
    const n = r.names && r.names[i];
    return n ? `${n} (id ${id})` : `id ${id}`;
  };
  // Сколько заявок отсеяла проверка подписки — видно, что она не для галочки.
  const skipped = r.unsubSkipped
    ? `\nОтсеяно за отписку до итогов: ${r.unsubSkipped}.`
    : '';
  if (ladder) {
    const lines = r.picked.map((id, i) => `${i + 1} место — ${who(id, i)} — ${prizeLabel(ladder[i], 'ru')}`).join('\n');
    // Призы партнёра (/gwnote) бот не выдаёт и раньше в итоги не писал: 05.11 пост коллаба
    // вышел без флакона, ради которого люди и участвовали, и с «призы уже начислены».
    const partner = r.gw.note
      ? `\n\n${r.gw.note}\nЭти призы вручает ${r.gw.partner || 'партнёр'}, с победителями свяжемся в личке.`
      : '';
    const manual = ladder.some((p) => p.manual) ? ' NFT-подарок отправим победителю лично.' : '';
    return `🏆 Итоги розыгрыша!\n\n${lines}${partner}\n\nУчастников: ${r.totalEntries}.${skipped}\nПобедителей выбрал бот случайно, подписку проверял в момент розыгрыша. ${r.gw.note || manual ? 'Призы от бота' : 'Призы'} уже начислены.${manual}`;
  }
  return `🏆 Итоги розыгрыша!\n\nПобедители: ${r.picked.map(who).join(', ')}\nКаждому начислено: ${r.gw.credits} бесплатных анализов.\n\nУчастников: ${r.totalEntries}.${skipped}\n\nСпасибо всем, кто участвовал — новый розыгрыш скоро!`;
}

// Раз в час проверяет баланс OpenRouter (аккаунт, не дневной лимит ключа) и шлёт админам
// предупреждение, когда осталось меньше OR_LOW_BALANCE_USD. orLowBalanceAlerted — чтобы не
// спамить каждый час, пока баланс не пополнят (флаг сам снимается, когда баланс снова в норме).
const OR_LOW_BALANCE_USD = 3;
async function orCredits(env) {
  if (!env.OPENROUTER_API_KEY) return null;
  try {
    const r = await fetch('https://openrouter.ai/api/v1/credits', {
      headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}` },
    }).then(x => x.json());
    const total = r?.data?.total_credits, used = r?.data?.total_usage;
    return typeof total === 'number' && typeof used === 'number' ? { total, used } : null;
  } catch { return null; }
}
const orDay = (shift = 0) => new Date(Date.now() - shift * 864e5).toISOString().slice(0, 10);
// Раз в час: файлы сайта, без которых не работает скан, приходят целыми. 13-14.12.2026 GitHub Pages
// отдавал их браузерам пустыми (gzip-копии нулевой длины): деплой зелёный, сайт открывается, а скан
// падает с MP на каждом фото, и никто не знает до жалобы. Деплой проверяет то же самое и пересобирает
// сайт (job verify в deploy.yml); здесь — сообщение админам, если файл сломался в любой другой момент.
const SITE_ASSETS = ['vendor/mediapipe/vision_bundle.mjs', 'vendor/mediapipe/face_landmarker.task',
  'vendor/mediapipe/wasm/vision_wasm_internal.js', 'vendor/mediapipe/wasm/vision_wasm_internal.wasm', 'app.js', 'pro.js'];
async function assetLooksWhole(url, min = 1000) {
  const r = await fetch(url, { headers: { 'Accept-Encoding': 'gzip, br' } });
  if (!r.ok || !r.body) return false;
  // Большие файлы целиком не качаем: пустой ответ виден по первым килобайтам.
  const rd = r.body.getReader();
  let got = 0;
  while (got < min) { const { done, value } = await rd.read(); if (done) break; got += value.length; }
  rd.cancel().catch(() => {});
  return got >= min;
}
async function siteAssetsCheck(env) {
  const bad = [];
  for (const f of SITE_ASSETS) if (!(await assetLooksWhole(`https://facerate.ru/${f}`).catch(() => false))) bad.push(f);
  if (!bad.length || await env.RATE_LIMIT.get('assetalert')) return;
  await env.RATE_LIMIT.put('assetalert', '1', { expirationTtl: 6 * 3600 });   // не чаще раза в 6 часов
  const text = `⚠️ Сайт отдаёт битые файлы, скан может не работать:\n${bad.join('\n')}\n\nЛечится пересборкой Pages: Actions → Deploy to GitHub Pages → Run workflow (или gh workflow run deploy.yml --ref master).`;
  for (const adminId of adminIds(env)) await tgApi(env, 'sendMessage', { chat_id: adminId, text }).catch(() => {});
}

async function checkOpenRouterBalance(env) {
  const c = await orCredits(env);
  if (!c) return;
  const { total, used } = c;
  // Расход по дням (13.12.2026): первое за сутки (UTC) показание total_usage. Крон часовой,
  // поэтому граница дня плывёт до часа — для «сколько ушло за день» хватает.
  const dk = `orused:${orDay()}`;
  if (!(await env.RATE_LIMIT.get(dk))) await env.RATE_LIMIT.put(dk, String(used), { expirationTtl: 60 * 60 * 24 * 120 });
  const remaining = total - used;
  if (remaining > OR_LOW_BALANCE_USD) {
    await env.RATE_LIMIT.delete('orLowBalanceAlerted');
    return;
  }
  if (await env.RATE_LIMIT.get('orLowBalanceAlerted')) return;
  await env.RATE_LIMIT.put('orLowBalanceAlerted', '1', { expirationTtl: 60 * 60 * 12 });
  const text = `⚠️ Баланс OpenRouter низкий: $${remaining.toFixed(2)} осталось.\nПополни на openrouter.ai/settings/credits, иначе AI-анализ перестанет работать.`;
  for (const adminId of adminIds(env)) {
    await tgApi(env, 'sendMessage', { chat_id: adminId, text }).catch(() => {});
  }
}

// /or — баланс и расход OpenRouter. «На 100 результатов» грубо: в расходе все запросы к ИИ
// (бот, дуэль, «Ведение», Pro, запасные модели), а в делителе только результаты сайта.
async function orText(env) {
  const c = await orCredits(env);
  if (!c) return 'OpenRouter не ответил или ключ не задан.';
  const snap = await Promise.all([0, 1, 7].map((d) => env.RATE_LIMIT.get(`orused:${orDay(d)}`).then((v) => v == null ? null : +v)));
  const res = +(await env.RATE_LIMIT.get(`fn:${orDay(1)}:result`) || 0);
  const $ = (x) => `$${x.toFixed(2)}`;
  const left = c.total - c.used, lines = [`💳 OpenRouter\nОсталось: ${$(left)} (всего пополнено ${$(c.total)})`];
  if (snap[0] != null) lines.push(`Сегодня (с 00 UTC): ${$(c.used - snap[0])}`);
  if (snap[0] != null && snap[1] != null) {
    const y = snap[0] - snap[1];
    lines.push(`Вчера: ${$(y)}` + (res ? ` · результатов на сайте ${res}, ≈${$(y / res * 100)} на 100` : ''));
  }
  if (snap[2] != null) {
    const per = (c.used - snap[2]) / 7;
    lines.push(`7 дней: ${$(c.used - snap[2])}, в среднем ${$(per)} в день` + (per > 0 ? ` → хватит дней на ${Math.floor(left / per)}` : ''));
  } else lines.push('История по дням копится с 13.12.2026, неделя будет видна с 20.12.');
  return lines.join('\n');
}

// Вечерняя сводка (13.12.2026): в 21:00 МСК выручка за 24 часа из translog и остаток OpenRouter.
// Получатели — id через запятую в KV `digest:to` (ники в публичный код не кладём).
// /digest в боте присылает сводку сразу и в свой чат, без пометки «отправлено» и без сдвига отметки расхода.
async function digestText(env, keepMark) {
  const since = Date.now() - 864e5, sum = {}, packs = {};
  const tl = (await getList(env, 'translog')).filter((t) => t && t.ts > since);
  for (const t of tl) {
    sum[t.currency] = (sum[t.currency] || 0) + (+t.amount || 0);
    packs[t.pack] = (packs[t.pack] || 0) + 1;
  }
  const money = Object.entries(sum).map(([cur, v]) => cur === 'RUB' ? `${Math.round(v)} ₽` : cur === 'XTR' ? `${v} ⭐` : `${v} ${cur}`).join(' + ') || '0 ₽';
  const lines = [`🌙 Сводка за 24 часа`, `Покупок: ${tl.length} · ${money}`];
  if (tl.length) lines.push(Object.entries(packs).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} ×${n}`).join(', '));
  const c = await orCredits(env);
  if (c) {
    const prev = await env.RATE_LIMIT.get('digest:orused');
    const spent = prev != null ? ` · за сутки −$${(c.used - +prev).toFixed(2)}` : '';
    lines.push(`OpenRouter: осталось $${(c.total - c.used).toFixed(2)}${spent}`);
    if (!keepMark) await env.RATE_LIMIT.put('digest:orused', String(c.used));
  } else lines.push('OpenRouter: не ответил');
  return lines.join('\n');
}
async function eveningDigest(env) {
  if (new Date().getUTCHours() !== 18) return;
  const to = String(await env.RATE_LIMIT.get('digest:to') || '').split(',').map((x) => x.trim()).filter(Boolean);
  const flag = `digest:sent:${orDay()}`;
  if (!to.length || await env.RATE_LIMIT.get(flag)) return;
  await env.RATE_LIMIT.put(flag, '1', { expirationTtl: 60 * 60 * 48 });
  const text = await digestText(env, false);
  for (const id of to) await tgApi(env, 'sendMessage', { chat_id: id, text }).catch(() => {});
}

// Вызывается раз в час из scheduled() — если срок активного розыгрыша истёк, сам разыгрывает
// и шлёт готовый пост-отчёт всем админам (SUPPORT_ADMIN_ID) в личку, постить в канал — руками.
// Места, которые бот не вручает (NFT-подарок): кому и что отправить руками.
function gwManualTodo(r) {
  const lad = Array.isArray(r.gw.ladder) ? r.gw.ladder : [];
  return r.picked.map((id, i) => lad[i]?.manual ? `\n🎁 Вручить руками: ${i + 1} место — ${prizeLabel(lad[i], 'ru')} → ${r.names?.[i] || ''} id ${id}` : '').join('');
}
async function checkGiveawayDraw(env) {
  const gw = await getGiveaway(env);
  if (!gw || gw.endTs > Date.now()) return;
  const r = await runGiveawayDraw(env);
  if (!r.ok) return;
  const notice = `⏰ Розыгрыш ${r.gw.id} завершён автоматически.${gwManualTodo(r)}\nУчастников: ${r.totalEntries}, победителей: ${r.picked.length}.${r.unsubSkipped ? ` (пропущено ${r.unsubSkipped} — отписались до розыгрыша)` : ''}${r.adminSkipped ? ` (не разыгрывались админские заявки: ${r.adminSkipped})` : ''}\n\n`
    + (r.posted ? `📣 Итоги опубликованы в ${CHANNEL}.` : `⚠️ В канал не ушло: ${r.postErr}. Текст для ручной публикации:\n\n---\n${giveawayResultsPost(r)}\n---`);
  for (const adminId of adminIds(env)) {
    await tgApi(env, 'sendMessage', { chat_id: adminId, text: notice }).catch(() => {});
  }
}

// ─────────────────────────── Stars-платежи ───────────────────────────
function invoiceAmount(pack, method, pct) {
  if (method === 'stars') return applyDiscount(pack.stars, pct);
  if (method === 'rub' || method === 'sbp') return Math.max(LAVA_MIN_RUB, applyDiscount(pack.lavaRub, pct));
  return applyDiscount(pack.rub, pct);
}
async function buy(request, env, ctx) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth', text: 'Сначала войдите через Telegram.' });
  const pack = PACKS[body.pack];
  if (!pack) return json({ error: 'pack', text: 'Неизвестный пакет.' });
  const L = body.lang === 'ru' ? 'ru' : 'en';
  const method = body.method || 'stars';
  if (isGuestId(sess.id) && (!guestPackOk(pack) || !guestMethods(env).includes(method))) {
    return json({ error: 'guest', text: 'Этот тариф доступен после входа через Telegram.' });
  }
  // Откуда открыли счёт — recordOrder допишет это в покупку (src: mini | mini:ads_X — мини-апп из
  // объявления t.me/faceratepay_bot/rate?startapp=ads_X | site | site:d1 / site:d0 — сайт с вариантом
  // A/B досье, 23.11; нет — купили в боте).
  // ponytail: метка на человека, а не на счёт: если за 6 ч он откроет счёт на сайте и купит
  // в боте, покупка уйдёт сайту. Точнее — нести src в payload каждого из трёх счетов.
  await env.RATE_LIMIT.put(`buysrc:${sess.id}`, /^(mini(:ads_\w{1,20})?|site(:d[01])?(:g[01])?(:f[01])?)$/.test(body.src || '') ? body.src : 'site', { expirationTtl: 6 * 3600 });

  const discPct = await buyerDiscountPct(env, sess.id, body.pack);
  if (body.pack === 'p1' || body.pack === 'p5' || (env.CHECKOUT_DB && checkoutV2(env) && body.expectedAmount != null)) {
    const amount = invoiceAmount(pack, method, discPct);
    if ((body.expectedAmount != null && body.expectedAmount !== amount) ||
        (body.expectedAmount == null && body.pack === 'p1' &&
         (await env.RATE_LIMIT.get(`resoffer:${sess.id}`) || '').endsWith(':B'))) {
      return json({ error: 'price_changed' });
    }
  }
  // Скидку НЕ гасим здесь: счёт ещё не оплачен. Её гасят вебхуки после реальной оплаты
  // (handlePayment / lavaWebhook / cryptoWebhook) — правку довезли до трёх ботовых путей
  // и забыли в сайтовом. Человек, который открыл счёт и ушёл думать, терял скидку молча.

  if (method === 'crypto') {
    const d = await createCryptoInvoice(env, sess.id, body.pack, L, discPct);
    if (!d.ok) return json({ error: 'invoice', text: 'Не удалось создать счёт: ' + (d.error || '') });
    return json({ link: d.link });
  }
  if (method === 'rub' && lavaConfigured(env)) {
    const d = await createLavaInvoice(env, sess.id, body.pack, L, discPct, false);
    rememberRoute(env,ctx,d,method);
    if (!d.ok) return json({ error: 'invoice', text: 'Не удалось создать счёт: ' + (d.error || '') });
    return json({ link: d.link });
  }
  if (method === 'sbp' && lavaConfigured(env)) {
    const d = await createLavaInvoice(env, sess.id, body.pack, L, discPct, true);
    rememberRoute(env,ctx,d,method);
    if (!d.ok) return json({ error: 'invoice', text: 'Не удалось создать счёт: ' + (d.error || '') });
    return json({ link: d.link });
  }
  // stars | rub-через-ЮKassa — оба через Telegram createInvoiceLink (для rub нужен provider_token)
  const d = await createInvoice(env, sess.id, body.pack, L, method, discPct);
  if (!d.ok) return json({ error: 'invoice', text: 'Не удалось создать счёт: ' + (d.description || '') });
  return json({ link: d.result });
}

// Отправка share-карточки ботом в личку пользователя (PNG multipart).
async function sendCard(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth' });
  if (!body.image || body.image.length > 2_800_000) return json({ error: 'img', text: 'Bad image' });
  const bin = Uint8Array.from(atob(body.image), (ch) => ch.charCodeAt(0));
  const L = await userLang(env, sess.id);
  const fd = new FormData();
  fd.append('chat_id', String(sess.id));
  fd.append('caption', L === 'ru' ? 'Твоя карточка FaceRate 🖤 facerate.ru' : 'Your FaceRate card 🖤 facerate.ru');
  // С 22.11 сайт шлёт JPEG (карточка 1080×1920), старые вкладки — ещё PNG.
  const jpg = bin[0] === 0xFF && bin[1] === 0xD8;
  fd.append('photo', new Blob([bin], { type: jpg ? 'image/jpeg' : 'image/png' }), jpg ? 'facerate.jpg' : 'facerate.png');
  const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendPhoto`, { method: 'POST', body: fd })
    .then(x => x.json()).catch(e => ({ ok: false, description: e.message }));
  if (!r.ok) return json({ error: 'send', text: r.description || 'send failed' });
  return json({ ok: true });
}

// Форма обратной связи на сайте: 1 бесплатный анализ один раз за аккаунт, ответы падают админу в ЛС.
async function submitFeedback(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth' });
  const tgid = sess.id;
  if (await env.RATE_LIMIT.get(`feedbackDone:${tgid}`)) {
    return json({ error: 'already', text: 'Вы уже проходили этот опрос.' });
  }
  const clamp10 = (v) => Math.min(10, Math.max(1, parseInt(v, 10) || 0));
  const design = clamp10(body.design);
  const features = clamp10(body.features);
  const analysis = clamp10(body.analysis);
  const suggestions = String(body.suggestions || '').slice(0, 2000).trim();
  const wantsCollab = !!body.collab;
  const contact = wantsCollab ? String(body.contact || '').slice(0, 300).trim() : '';

  await env.RATE_LIMIT.put(`feedbackDone:${tgid}`, '1', { expirationTtl: 60 * 60 * 24 * 365 });
  const cur = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
  await env.RATE_LIMIT.put(`credits:${tgid}`, String(cur + 1));

  const uname = sess.username ? '@' + sess.username : `id${tgid}`;
  let msg = `📝 Новый отзыв (${uname})\n\nДизайн: ${design}/10\nФункции: ${features}/10\nКачество анализа: ${analysis}/10`;
  if (suggestions) msg += `\n\nПредложения:\n${suggestions}`;
  if (wantsCollab) msg += `\n\n🤝 Хочет сотрудничать!${contact ? `\nКонтакт: ${contact}` : ''}`;
  for (const adminId of adminIds(env)) {
    await tgApi(env, 'sendMessage', { chat_id: adminId, text: msg }).catch(() => {});
  }
  return json({ ok: true });
}

// Создание инвойса-ссылки через Telegram. method: 'stars' (XTR) | 'rub' (карта РФ, ЮKassa).
async function createInvoice(env, tgid, packId, L, method = 'stars', discPct = 0) {
  const pack = PACKS[packId];
  const unlimRu = pack.hours >= 720 ? 'на месяц' : pack.hours >= 168 ? 'на неделю' : pack.hours >= 24 ? 'на 24 часа' : `на ${pack.hours} час`;
  const unlimEn = pack.hours >= 720 ? 'for a month' : pack.hours >= 168 ? 'for a week' : pack.hours >= 24 ? 'for 24 hours' : `for ${pack.hours} hour`;
  const descRu = pack.type === 'credits'
    ? `${pack.credits} AI-анализ(а) лица на facerate.ru`
    : pack.type === 'unlim'
      ? `Безлимитные анализы ${unlimRu} на facerate.ru`
      : pack.type === 'guidepdf'
        ? 'Гайд по луксмаксингу, 25 страниц (PDF). Без ведения.'
      : pack.type === 'pro'
        ? 'Pro-разбор лица по фото на facerate.ru: 3D-слепок, замеры, разбор по частям, план и PDF'
        : 'Безлимитные анализы на месяц (автопродление, отмена в любой момент)';
  const descEn = pack.type === 'credits'
    ? `${pack.credits} AI face analyses on facerate.ru`
    : pack.type === 'unlim'
      ? `Unlimited analyses ${unlimEn} on facerate.ru`
      : pack.type === 'guidepdf'
        ? 'Looksmaxxing guide, 25 pages (PDF). No coaching.'
      : pack.type === 'pro'
        ? 'Pro face report on facerate.ru: 3D cast, measurements, feature-by-feature analysis, plan and PDF'
        : 'Unlimited analyses for a month (auto-renews, cancel anytime)';
  const req = {
    title: `FaceRate: ${packLabel(pack, L)}`,
    description: L === 'ru' ? descRu : descEn,
    payload: JSON.stringify({ tgid, pack: packId }),
    currency: 'XTR',
    prices: [{ label: packLabel(pack, L), amount: applyDiscount(pack.stars, discPct) }],
  };
  if (method === 'rub') {
    // Карта РФ через ЮKassa: рубли в копейках + provider_token из BotFather.
    req.currency = 'RUB';
    req.provider_token = env.YUKASSA_PROVIDER_TOKEN;
    req.prices = [{ label: packLabel(pack, L), amount: applyDiscount(pack.rub, discPct) * 100 }];
    // Если ЮKassa требует фискальный чек (54-ФЗ) — добавь req.provider_data
    // с receipt (см. доку ЮKassa) и need_email/send_email_to_provider.
  } else if (pack.type === 'sub') {
    req.subscription_period = pack.period;
  }
  const r = await tgApi(env, 'createInvoiceLink', req);
  return r;
}

// ─────────────────────────── Lava.top (карта РФ, без ИП/самозанятости у продавца) ───────────────────────────
// Каждый тариф — отдельный «оффер» в личном кабинете Lava.top (создаётся руками в UI,
// цена там ДОЛЖНА совпадать с pack.rub). LAVA_OFFER_IDS — JSON {"p1":"uuid",...}.
// Реального email у нас нет (вход только через Telegram) — используем синтетический
// tg<tgid>@facerate.ru и потом парсим tgid обратно из него в вебхуке (без своей БД).
function lavaOfferIds(env) {
  try { return JSON.parse(env.LAVA_OFFER_IDS || '{}'); } catch { return {}; }
}
// Вебхук Lava.top шлёт product.id — это ID ТОВАРА, а не оффера (см. их openapi-спеку,
// gate.lava.top/docs/documentation.yaml, пример successful_purchase_webhook_payload).
// LAVA_OFFER_IDS хранит ID ОФФЕРА (нужен для /invoice), поэтому напрямую их сравнивать нельзя —
// раньше это тихо ломало начисление на каждой реальной оплате картой/СБП. Матчим через каталог.
// Каталог Lava с одним повтором. 27.11 вечером он дважды не ответил на вебхук: тариф «не
// сопоставился», админ выдал анализы руками, а через минуты Lava прислала тот же платёж
// повторно и он начислился сам — люди получили вдвое. null = каталог недоступен.
async function lavaCatalog(env) {
  for (let i = 0; i < 2; i++) {
    const r = await fetch('https://gate.lava.top/api/v2/products?feedVisibility=ALL', {
      headers: { 'X-Api-Key': env.LAVA_API_KEY },
    }).then(x => x.ok ? x.json() : null).catch(() => null);
    if (r && Array.isArray(r.items)) return r.items;
  }
  return null;
}
async function lavaPackIdByProductId(env, productId) {
  if (!productId) return null;
  // Товар→тариф не меняется между платежами — держим найденное в KV и не зависим от их API.
  const cached = await env.RATE_LIMIT.get(`lavaprod:${productId}`);
  if (cached && PACKS[cached]) return cached;
  const items = await lavaCatalog(env);
  const item = (items || []).find((i) => i.id === productId);
  const offerIds = lavaOfferIds(env);
  // Товар может иметь несколько офферов (напр. под разные способы оплаты) — раньше брали
  // только offers[0], и если LAVA_OFFER_IDS указывал на другой оффер того же товара, матч
  // не находился и платёж терялся молча. Проверяем все офферы товара.
  for (const offer of item?.offers || []) {
    const packId = Object.keys(offerIds).find((k) => offerIds[k] === offer.id);
    if (packId) { await env.RATE_LIMIT.put(`lavaprod:${productId}`, packId, { expirationTtl: 30 * 86400 }); return packId; }
  }
  return items ? null : undefined;   // undefined — не знаем (каталог молчит), null — такого товара у нас нет
}
// Офферы с "ценой по запросу через API" (isDynamicPrice:true) требуют явный amount
// в запросе на инвойс — но зато мы сами решаем, сколько это будет стоить, без правки
// цены в личном кабинете Lava.top. На фикс-цену offer'ах amount передавать нельзя —
// Lava.top отвечает "is not dynamic price".
// 11.12.2026: раньше каталог Lava качался перед КАЖДЫМ счётом — счёт создавался 9–13 с, человек
// смотрел на «Создаю счёт…». Флаг товара не меняется — держим сутки в KV. Каталог не ответил — не кэшируем.
async function lavaOfferIsDynamic(env, offerId) {
  const key = `lavadyn:${offerId}`;
  const cached = await env.RATE_LIMIT.get(key);
  if (cached === '1' || cached === '0') return cached === '1';
  const items = await lavaCatalog(env);
  if (!items) return false;
  let dyn = false;
  for (const item of items) {
    for (const offer of item.offers || []) {
      if (offer.id === offerId) dyn = !!item.isDynamicPrice;
    }
  }
  await env.RATE_LIMIT.put(key, dyn ? '1' : '0', { expirationTtl: 86400 });
  return dyn;
}
// sbp:true → провайдер PAY2ME/способ SBP (прямой QR-код СБП, найдено в их openapi-спеке
// gate.lava.top/docs/documentation.yaml — не описано в обычной документации).
// Без этого флага — провайдер по умолчанию SMART_GLOCAL (карта Visa/MC/МИР).
async function createLavaInvoice(env, tgid, packId, L, discPct = 0, sbp = false, upgrade = null) {
  const offerId = lavaOfferIds(env)[packId];
  if (!offerId) return { ok: false, error: 'оффер для этого тарифа не настроен в Lava.top' };
  const pack = PACKS[packId];
  const dynamic = await lavaOfferIsDynamic(env, offerId);
  if (!dynamic && (packId === 'p1' || packId === 'p5')) {
    return { ok: false, error: 'Не удалось подтвердить цену Lava. Повторите позже.' };
  }
  const body = {
    email: upgrade ? `up${upgrade.id}@facerate.ru` : `tg${tgid}@facerate.ru`,
    offerId,
    currency: 'RUB',
    periodicity: 'ONE_TIME',
    buyerLanguage: L === 'ru' ? 'RU' : 'EN',
  };
  if (sbp) { body.paymentProvider = 'PAY2ME'; body.paymentMethod = 'SBP'; }
  // Цену задаём сами (pack.lavaRub) — так она всегда совпадает с тем, что показано
  // на сайте/в боте. LAVA_MIN_RUB — их минималка по цене инвойса, ниже нельзя.
  if (dynamic) body.amount = upgrade ? upgrade.amount : invoiceAmount(pack, sbp ? 'sbp' : 'rub', discPct);
  const r = await fetch('https://gate.lava.top/api/v3/invoice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': env.LAVA_API_KEY },
    body: JSON.stringify(body),
  }).then(x => x.json()).catch(e => ({ error: e.message }));
  if (!r.paymentUrl) return { ok: false, error: r.error?.message || r.message || JSON.stringify(r).slice(0, 200) };
  if(upgrade&&!r.id&&!r.contractId)return {ok:false};
  return { ok: true, link: r.paymentUrl, ...((r.id||r.contractId)?{contract:String(r.id||r.contractId)}:{}) };
}

// Вебхук Lava.top: аутентификация Basic (логин/пароль задаются при настройке вебхука в их кабинете),
// tgid достаём из синтетического email, пакет — обратным поиском offerId в LAVA_OFFER_IDS.
async function lavaWebhook(request, env) {
  // Без настроенного логина вебхук закрыт: иначе любой POST с «payment.success» выдавал бы тариф.
  if (!env.LAVA_WEBHOOK_LOGIN || !env.LAVA_WEBHOOK_PASS) return new Response('forbidden', { status: 403 });
  {
    const auth = request.headers.get('authorization') || '';
    const expected = 'Basic ' + btoa(`${env.LAVA_WEBHOOK_LOGIN}:${env.LAVA_WEBHOOK_PASS}`);
    if (auth !== expected) return new Response('forbidden', { status: 403 });
  }
  let upd; try { upd = await request.json(); } catch { return new Response('ok'); }
  if (upd.eventType !== 'payment.success') return new Response('ok');
  await lavaCredit(env, upd);
  return new Response('ok');
}

// 08.12.2026: Lava брала деньги, но вебхуки не слала (с 07.12 ~13:40 МСК, их сбой). Страховка:
// крон сам читает оплаченные счета из API Lava и прогоняет их через тот же lavaCredit —
// повтор отсекает lavapaid:{contractId}, общий с вебхуком. Счета моложе 2 минут не трогаем,
// чтобы не гоняться с живым вебхуком. LAVA_POLL_FROM — после последней ручной выдачи 08.12,
// иначе выданное руками начислилось бы второй раз.
const LAVA_POLL_FROM = Date.parse('2026-12-08T03:50:00Z');
async function lavaPoll(env) {
  if (!env.LAVA_API_KEY) return;
  const from = new Date(Math.max(LAVA_POLL_FROM, Date.now() - 24 * 3600e3)).toISOString();
  const r = await fetch(`https://gate.lava.top/api/v2/invoices?beginDate=${encodeURIComponent(from)}&size=100`, {
    headers: { 'X-Api-Key': env.LAVA_API_KEY },
  }).then(async x => x.ok ? x.json() : (console.log('lava poll http', x.status, (await x.text()).slice(0, 200)), null))
    .catch((e) => (console.log('lava poll fail', String(e)), null));
  // Без этой строки «Lava не отвечает» и «за сутки не было оплат» выглядели одинаково (09.12).
  if (r) console.log('lava poll ok', (r.items || []).length, (r.items || []).filter(i => i.status === 'COMPLETED').length);
  const items = (r?.items || []).filter(i => i.status === 'COMPLETED' && Date.now() - Date.parse(i.datetime) > 120e3);
  if (!items.length) return;
  let catalog = null;
  for (const it of items) {
    if (await env.RATE_LIMIT.get(`lavapaid:${it.id}`)) continue;
    // В списке счетов у товара только название, не id — ищем его в каталоге.
    catalog = catalog || await lavaCatalog(env) || [];
    const n = it.product?.name, o = it.product?.offer;
    const prod = catalog.find(p => p.title === n || p.name === n || (p.offers || []).some(f => f.name === o));
    console.log('lava poll', JSON.stringify({ id: it.id, email: it.buyer?.email, name: n, prod: prod?.id }));
    await lavaCredit(env, { contractId: it.id, buyer: { email: it.buyer?.email }, product: { id: prod?.id },
      amount: it.receipt?.amount, currency: it.receipt?.currency, viaPoll: true });
  }
}

async function lavaCredit(env, upd) {
  const up=/^up([a-f0-9-]{36})@facerate\.ru$/i.exec(upd.buyer?.email||'');
  if(up){
    if(await upSettle(env,up[1],upd.contractId,upd.currency,Number(upd.amount),null))
      await env.RATE_LIMIT.put('lavapaid:'+upd.contractId,'1',{expirationTtl:2592000});
    return;
  }
  try {
    const seenKey = `lavapaid:${upd.contractId}`;
    if (await env.RATE_LIMIT.get(seenKey)) return;
    const m = /^tg(\d+|g[0-9a-f]{16})@/.exec(upd.buyer?.email || '');
    const tgid = m ? await payeeId(env, m[1]) : null;
    const packId = await lavaPackIdByProductId(env, upd.product?.id);
    const pack = PACKS[packId];
    // Не помечаем как "обработано", если не смогли распознать покупателя/тариф — иначе
    // при сбое сопоставления платёж тихо теряется навсегда без шанса на ретрай/дозачисление.
    if (!tgid || !pack) {
      // Раньше отсюда был молчаливый выход, и о потерянной оплате узнавали только когда
      // покупатель приносил чек. Теперь платёж всё так же не начисляется, но админ видит его сразу.
      console.log('lava unresolved', JSON.stringify({ contractId: upd.contractId, email: upd.buyer?.email, productId: upd.product?.id, amount: upd.amount, packId }));
      // Запоминаем сбой: если Lava пришлёт этот платёж повторно и он начислится, админ узнает,
      // что выдавать руками не нужно.
      // Крон видит этот счёт каждые 3 минуты — тревогу шлём один раз.
      if (upd.viaPoll && await env.RATE_LIMIT.get(`lavafail:${upd.contractId}`)) return;
      await env.RATE_LIMIT.put(`lavafail:${upd.contractId}`, '1', { expirationTtl: 7 * 86400 });
      const why = !tgid ? 'Не распознан tgid из email'
        : packId === undefined ? 'Каталог Lava не ответил — обычно Lava присылает платёж повторно и он начисляется сам. Подожди 10 минут: если начислится, я напишу «✅ начислено само». Не пришло — выдай вручную.'
        : 'Товар не найден среди тарифов (offerId) — проверь LAVA_OFFER_IDS / /lavaproducts';
      for (const admin of adminIds(env)) {
        await tgApi(env, 'sendMessage', { chat_id: admin, text: `\u26a0\ufe0f Оплата Lava не начислена\n\nemail: ${upd.buyer?.email || '—'}\nтовар: ${upd.product?.id || '—'}\nсумма: ${upd.amount} ${upd.currency || 'RUB'}\ncontractId: ${upd.contractId}\n\n${why}` });
      }
      return;
    }
    await env.RATE_LIMIT.put(seenKey, '1', { expirationTtl: 60 * 60 * 24 * 30 });
    // Задержка вебхука Lava. Их поле со временем платежа точно не задокументировано,
    // поэтому пробуем несколько имён, а список ключей payload логируем — если ни одно
    // не подошло, из лога сразу видно настоящее имя, без ещё одного круга гаданий.
    const paidAt = Date.parse(upd.timestamp || upd.eventTime || upd.createdAt || '') || 0;
    console.log('lava ok', JSON.stringify({ contractId: upd.contractId, packId,
      lagSec: paidAt ? Math.round((Date.now() - paidAt) / 1000) : null, keys: Object.keys(upd) }));
    const L = await userLang(env, tgid);
    const note = await grantPack(env, tgid, pack, L);
    if(env.CHECKOUT_DB&&packId==='p1')await upSource(env,tgid,upd.contractId,Number(upd.amount),upd.currency||'RUB').catch(()=>console.warn('upgrade source unavailable'));
    await env.RATE_LIMIT.delete(`pendingDiscount:${tgid}`); // промо-скидка одноразовая, гасим ПОСЛЕ реальной оплаты
    const promoUsed = await peekOrderPromoCode(env, tgid);
    let route;
    try{route=await env.RATE_LIMIT.get('checkout-route:'+upd.contractId)}catch{}
    const { id: orderId, isFirst } = await recordOrder(env, { tgid, pack: packId, method: 'card', ...(['rub','sbp'].includes(route)?{checkoutMethod:route}:{}), amount: upd.amount, currency: upd.currency || 'RUB', username: '', name: '', promo: promoUsed });
    if (!(await trackMediaPromoPurchase(env, tgid, pack, 'card', upd.amount))) await trackReferralPurchase(env, tgid, pack, 'card', upd.amount);
    const gotBonus = isFirst && await grantFirstPurchaseBonus(env, tgid);
    const extra = [gotBonus ? BL[L].firstBuyBonus(FIRST_BUY_DISCOUNT_PCT) : '', isFirst && pack?.type !== 'guide' ? BL[L].trackingOpen : '', await m1UpsellText(env, tgid, pack, L)].filter(Boolean).join('\n\n');
    await tgApi(env, 'sendMessage', { chat_id: tgid, text: BL[L].payOk(note, orderId, extra), reply_markup: menuKb(L), parse_mode: 'HTML' });
    // Этот платёж раньше уже вызвал тревогу «не начислена» — снимаем её, чтобы не выдали второй раз руками.
    if (await env.RATE_LIMIT.get(`lavafail:${upd.contractId}`)) {
      await env.RATE_LIMIT.delete(`lavafail:${upd.contractId}`);
      for (const admin of adminIds(env)) {
        await tgApi(env, 'sendMessage', { chat_id: admin, text: `\u2705 Оплата Lava начислена сама (повторное уведомление)\n\ncontractId: ${upd.contractId}\ntgid: ${tgid}, тариф: ${packId}\n\nВручную НЕ выдавай.` }).catch(() => {});
      }
    }
    await offerUpgrade(env, tgid, pack, L);
  } catch (e) {
    // Раньше ошибка глоталась молча, а платёж уже помечен обработанным — деньги взяты,
    // ничего не выдано, и узнаём мы об этом только по жалобе.
    console.log('lava fail', JSON.stringify({ contractId: upd.contractId, email: upd.buyer?.email, err: String(e?.message || e) }));
    for (const admin of adminIds(env)) {
      await tgApi(env, 'sendMessage', { chat_id: admin, text: `\u26a0\ufe0f Оплата Lava упала посередине — проверь начисление\n\nemail: ${upd.buyer?.email || '—'}\nсумма: ${upd.amount}\ncontractId: ${upd.contractId}\nошибка: ${String(e?.message || e).slice(0, 200)}` }).catch(() => {});
    }
  }
}

// ─────────────────────────── CryptoBot (Crypto Pay API) ───────────────────────────
// createInvoice в фиате RUB — оплата любой поддержанной криптой, курс считает CryptoBot.
async function createCryptoInvoice(env, tgid, packId, L, discPct = 0) {
  const pack = PACKS[packId];
  const descRu = pack.type === 'pro' ? 'Pro-разбор лица на facerate.ru' : pack.type === 'credits' ? `${pack.credits} AI-анализ(а) на facerate.ru`
    : pack.hours >= 720 ? 'Безлимит на месяц на facerate.ru' : pack.hours >= 24 ? 'Безлимит на день на facerate.ru' : `Безлимит на ${pack.hours} час на facerate.ru`;
  const descEn = pack.type === 'pro' ? 'Pro face report on facerate.ru' : pack.type === 'credits' ? `${pack.credits} AI analyses on facerate.ru`
    : pack.hours >= 720 ? 'Month unlimited on facerate.ru' : pack.hours >= 24 ? 'Day unlimited on facerate.ru' : `${pack.hours}-hour unlimited on facerate.ru`;
  const r = await cryptoApi(env, 'createInvoice', {
    currency_type: 'fiat',
    fiat: 'RUB',
    amount: String(applyDiscount(pack.rub, discPct)),
    description: L === 'ru' ? descRu : descEn,
    payload: JSON.stringify({ tgid, pack: packId }),
    paid_btn_name: isGuestId(tgid) ? 'callback' : 'openBot',
    paid_btn_url: isGuestId(tgid) ? 'https://facerate.ru/' : 'https://t.me/' + (env.BOT_USERNAME || 'facerate_bot'),
    expires_in: 3600,
  });
  if (!r.ok) return { ok: false, error: r.error?.name || JSON.stringify(r.error || 'error') };
  return { ok: true, link: r.result.pay_url || r.result.bot_invoice_url };
}

function cryptoApi(env, method, body) {
  return fetch('https://pay.crypt.bot/api/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Crypto-Pay-API-Token': env.CRYPTOBOT_TOKEN },
    body: JSON.stringify(body),
  }).then(r => r.json()).catch(e => ({ ok: false, error: { name: e.message } }));
}

// Вебхук CryptoBot: подпись — HMAC-SHA256(тело, SHA256(token)) в заголовке crypto-pay-api-signature.
async function cryptoWebhook(request, env) {
  const raw = await request.text();
  const sig = request.headers.get('crypto-pay-api-signature') || '';
  const enc = new TextEncoder();
  const secret = await crypto.subtle.digest('SHA-256', enc.encode(env.CRYPTOBOT_TOKEN));
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(raw));
  const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
  if (hex !== sig) return new Response('forbidden', { status: 403 });

  let upd; try { upd = JSON.parse(raw); } catch { return new Response('ok'); }
  if (upd.update_type !== 'invoice_paid') return new Response('ok');
  try {
    const payload = JSON.parse(upd.payload.payload);
    const tgid = await payeeId(env, payload.tgid);
    const pack = PACKS[payload.pack];
    // Идемпотентность: один invoice начисляем один раз.
    const seenKey = `cryptopaid:${upd.payload.invoice_id}`;
    if (await env.RATE_LIMIT.get(seenKey)) return new Response('ok');
    // Тариф мог исчезнуть из PACKS между выставлением счёта и оплатой (так было с launch
    // и gpdf). Раньше отсюда уходил grantPack(undefined): деньги взяты, не начислено ничего,
    // а человеку приходило «Оплата получена». Как в Lava: не помечаем обработанным и зовём
    // админа — платёж остаётся с шансом на ретрай и дозачисление.
    if (!pack) {
      console.log('crypto unresolved', JSON.stringify({ invoice: upd.payload.invoice_id, tgid, pack: payload.pack, amount: upd.payload.amount }));
      for (const admin of adminIds(env)) {
        await tgApi(env, 'sendMessage', { chat_id: admin, text: `\u26a0\ufe0f Оплата криптой не начислена\n\nid ${tgid}\nтариф: ${payload.pack || '—'}\nсумма: ${upd.payload.amount} ${upd.payload.asset || upd.payload.fiat || ''}\ninvoice: ${upd.payload.invoice_id}\n\nТарифа нет в PACKS` });
      }
      return new Response('ok');
    }
    await env.RATE_LIMIT.put(seenKey, '1', { expirationTtl: 60 * 60 * 24 * 30 });
    const L = await userLang(env, tgid);
    const note = await grantPack(env, tgid, pack, L);
    if(env.CHECKOUT_DB&&payload.pack==='p1'&&upd.payload.fiat==='RUB'&&upd.payload.invoice_id)
      await upSource(env,tgid,'crypto:'+upd.payload.invoice_id,Number(upd.payload.amount),'RUB').catch(()=>console.warn('upgrade source unavailable'));
    await env.RATE_LIMIT.delete(`pendingDiscount:${tgid}`); // промо-скидка одноразовая, гасим ПОСЛЕ реальной оплаты
    const promoUsed = await peekOrderPromoCode(env, tgid);
    const { id: orderId, isFirst } = await recordOrder(env, { tgid, pack: payload.pack || '', method: 'crypto', amount: upd.payload.amount, currency: upd.payload.asset || upd.payload.fiat, username: '', name: '', promo: promoUsed });
    if (!(await trackMediaPromoPurchase(env, tgid, pack, 'crypto', Number(upd.payload.amount)))) await trackReferralPurchase(env, tgid, pack, 'crypto', Number(upd.payload.amount));
    const gotBonus = isFirst && await grantFirstPurchaseBonus(env, tgid);
    const extra = [gotBonus ? BL[L].firstBuyBonus(FIRST_BUY_DISCOUNT_PCT) : '', isFirst && pack?.type !== 'guide' ? BL[L].trackingOpen : '', await m1UpsellText(env, tgid, pack, L)].filter(Boolean).join('\n\n');
    await tgApi(env, 'sendMessage', { chat_id: tgid, text: BL[L].payOk(note, orderId, extra), reply_markup: menuKb(L), parse_mode: 'HTML' });
    await offerUpgrade(env, tgid, pack, L);
  } catch (e) {
    // Как в Lava: платёж уже помечен обработанным, поэтому молчаливая ошибка = деньги взяты,
    // ничего не выдано. Пусть хотя бы админ узнает сразу, а не по жалобе.
    console.log('crypto fail', JSON.stringify({ invoice: upd.payload?.invoice_id, err: String(e?.message || e) }));
    for (const admin of adminIds(env)) {
      await tgApi(env, 'sendMessage', { chat_id: admin, text: `\u26a0\ufe0f Оплата криптой упала посередине — проверь начисление\n\ninvoice: ${upd.payload?.invoice_id || '—'}\nсумма: ${upd.payload?.amount || '—'} ${upd.payload?.asset || upd.payload?.fiat || ''}\nошибка: ${String(e?.message || e).slice(0, 200)}` }).catch(() => {});
    }
  }
  return new Response('ok');
}

// Кросс-сейл на m1 после оплаты разового пакета (p1/p5) — таргетирует уже платящих,
// самая дешёвая аудитория для допродажи. Безлимит/подписку не трогаем (там уже max тариф).
// Если у покупателя сейчас висит pendingDiscount (чаще всего — автопромо после первой покупки,
// см. grantFirstPurchaseBonus), явно напоминаем, что его можно применить именно к m1 —
// иначе скидка и апселл выглядят как два несвязанных сообщения.
async function m1UpsellText(env, tgid, pack, L) {
  if (!pack || pack.type !== 'credits') return '';
  const m1 = PACKS.m1;
  const discPct = parseInt(await env.RATE_LIMIT.get(`pendingDiscount:${tgid}`) || '0', 10);
  if (discPct > 0) {
    const discPrice = applyDiscount(m1.rub, discPct);
    return L === 'ru'
      ? `👑 Часто берёшь анализы? У тебя активна скидка ${discPct}% — успей применить её к безлимиту на месяц: ${discPrice}₽ вместо ${m1.rub}₽. Открой бота и жми «Купить».`
      : `👑 Analyzing often? Your ${discPct}% discount is active — use it on the monthly unlimited: ${discPrice}₽ instead of ${m1.rub}₽. Open the bot and tap "Buy".`;
  }
  return L === 'ru'
    ? `👑 Часто берёшь анализы? Безлимит на месяц — всего ${m1.rub}₽ вместо оплаты за каждый анализ по отдельности. Открой бота и жми «Купить».`
    : `👑 Analyzing often? Get unlimited for a month — just ${m1.rub}₽ instead of paying per analysis. Open the bot and tap "Buy".`;
}
// Экранирование для сообщений с parse_mode:'HTML'. Имя из Telegram может содержать
// < > & (популярное «<3») — без этого Telegram отклоняет ВСЁ сообщение целиком.
// Отдельная функция верхнего уровня: esc() внутри adminStatsPage() — это код
// HTML-страницы, из обработчиков бота он не виден.
function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function tgApi(env, method, body) {
  return fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then(r => r.json()).then((r) => {
    // Раньше отказ Telegram (битый HTML, слишком длинный текст) уходил в тишину:
    // ok:false никто не проверял, воркер возвращал 200, в логах было «Ok».
    // Теперь он попадёт в логи — observability включена в wrangler.toml.
    if (!r.ok) console.log('TG API FAIL', method, r.error_code, r.description);
    return r;
  }).catch((e) => {
    console.log('TG API THROW', method, e.message);
    return { ok: false, description: e.message };
  });
}
// При навигации по кнопкам правим ТО ЖЕ сообщение вместо спама новых — apiFn это tgApi/supportApi/mediaApi,
// уже забинженный на нужный токен. messageId берётся из cq.message.message_id (навигация внутри callback).
// Падает откатом на sendMessage, если редактировать нечего (текст не поменялся, сообщение — инвойс/фото и т.п.).
async function editOrSend(apiFn, chat, messageId, text, replyMarkup, extra) {
  if (messageId) {
    const r = await apiFn('editMessageText', { chat_id: chat, message_id: messageId, text, reply_markup: replyMarkup, ...extra });
    if (r.ok) return r;
  }
  return apiFn('sendMessage', { chat_id: chat, text, reply_markup: replyMarkup, ...extra });
}

// ─────────────────────────── Вебхук бота: меню, промокоды, оплаты ───────────────────────────
// Язык пользователя бота: KV lang:tgid, по умолчанию английский.
async function userLang(env, tgid) {
  return (await env.RATE_LIMIT.get(`lang:${tgid}`)) === 'ru' ? 'ru' : 'en';
}

const BL = {
  en: {
    menu: 'FaceRate menu:',
    kbStatus: '💎 My status', kbShop: '⭐ Buy analyses / unlimited', kbOrders: '📦 My orders', kbPromo: '🎁 Enter promo code',
    kbMyRef: '🔗 My referral link',
    kbAnalyze: '🔍 Run an analysis', kbAllMenu: '📋 Full menu',
    kbSub: '🔄 My subscription', kbGw: '🎉 Giveaways', kbSite: '🌐 Open FaceRate', kbLang: '🌍 Язык: Русский',
    kbFree: '📄 Free chapter of the guide', kbFreeCheck: '✅ I subscribed',
    freeNeedSub: 'The free chapter «Myths and dangerous practices» goes to channel subscribers.\n\nSubscribe, then tap «I subscribed» and I will send the file right away.',
    freeUpsell: 'In the full version there are 13 more chapters and 90 days of coaching: a check-in every 10 days, a chart across 8 parameters, a weekly task from me and 5 analyses on your balance.',
    guideAbout: '📕 <b>Guide + 90 days of coaching</b>\n\n'
      + 'A 25-page guide on what actually changes a face and what only gets sold to you — bone, soft tissue and grooming, separated honestly.\n\n'
      + '<b>What you get:</b>\n'
      + '• The guide as a PDF, yours to keep\n'
      + '• A progress check-in every 10 days for 90 days\n'
      + '• A chart across all 8 parameters, so you see what moved\n'
      + '• A task for the week, every Monday\n'
      + '• 5 analyses on your balance right away\n\n'
      + 'The coaching starts the moment you pay and runs for 90 days.',
    freeOkCaption: '📄 FaceRate · Myths and dangerous practices. One chapter from the guide, free.',
    freeSoon: 'The free chapter is being prepared, it will be here shortly.',
    kbSupport: '💬 Support',
    kbBack: '← Menu',
    shopTitle: '⭐ What are we getting?',
    shop1: (s) => `1 analysis — ${s}⭐`, shop5: (s) => `5 — ${s}⭐`,
    shopD: (s) => `🔥 Day unlimited — ${s}⭐`, shopM: (s) => `👑 Month unlimited — ${s}⭐`,
    loginOk: '✅ Logged in! Go back to the site — the page will pick up your account automatically.',
    hello: '🖤 <b>FaceRate — AI reads your face across 8 parameters</b>\n\n'
      + 'Upload a photo and get a score, a breakdown of every parameter and specific things to change.\n\n'
      + '🎁 Subscribe to ' + CHANNEL + ' — and one analysis a week is free.',
    statusHead: '💎 Your status:\n',
    statusUnlim: (d) => `👑 Unlimited until ${d}\n`,
    statusCredits: (n) => `⭐ Credits: ${n}\n`,
    statusSub: (n) => `✅ Subscribed to the channel — free this week: ${n}\n`,
    statusNoSub: `❌ Not subscribed to ${CHANNEL} — subscribe for 1 free analysis per week\n`,
    subDesc: 'Month unlimited. Auto-renews — cancel anytime in Telegram settings.',
    packDesc: (l) => l + ' on facerate.ru',
    invoiceFail: (e) => 'Could not create invoice: ' + e,
    payPick: 'How would you like to pay?',
    payStars: '⭐ Telegram Stars', payCard: '💳 Card (RUB)', paySbp: '📲 SBP (RUB)', payCrypto: '🪙 Crypto',
    cryptoBtn: '🪙 Pay in crypto', paySbpBtn: '📲 Pay via SBP',
    promoAsk: '🎁 Send the promo code as one message:',
    mysubActive: (d) => `👑 Unlimited active until ${d}.`,
    mysubRec: '\n\n🔄 Auto-renewal is ON. Turn off: Telegram settings → My Stars → subscriptions (or the button below).',
    mysubNoRec: '\n\nNo auto-renewal — just buy again when it ends.',
    mysubNone: 'No active unlimited. Grab one in the shop ⭐',
    kbUnsub: '⛔ Turn off auto-renewal',
    unsubOk: '⛔ Auto-renewal is off. Unlimited stays active until the paid period ends.',
    unsubFail: (e) => 'Failed: ' + e + '\nTurn it off in Telegram: Settings → My Stars.',
    unsubNone: 'Subscription not found.',
    gw: '🎉 Giveaways of free analyses and unlimited passes happen in ' + CHANNEL + '.\n\nCatch promo codes in posts and enter them here via «🎁 Enter promo code». First come, first served.',
    kbChannel: '📢 Open channel',
    kbGwJoin: '🙋 Enter the giveaway', kbGwOpen: '🏆 Open giveaway',
    gwActive: (n, c, d) => `🎉 Giveaway is on!\n\n🏆 ${n} winner(s), ${c} free analyses each\n⏳ Draw: ${d}\n\nTo enter: subscribe to ${CHANNEL} and tap the button below.`,
    gwNeedSub: `❌ You need to be subscribed to ${CHANNEL} to enter. Subscribe, then tap the button again.`,
    gwJoined: (n) => `✅ You're in! ${n} people are entered so far. Good luck — winners get notified right here.`,
    gwAlready: (n) => `✅ You're already entered (${n} participants so far). Sit tight, winners get notified here.`,
    gwNone: `🎉 No giveaway running right now. Watch ${CHANNEL} for the next one.`,
    gwWinMsg: (c) => `🏆 You won the FaceRate giveaway! +${c} free analyses have been added to your account. Enjoy!`,
    promoBad: "That doesn't look like a promo code. Try again from the menu.",
    promoNo: '❌ No such promo code, or it has expired.',
    promoUsed: 'You already used this promo code 😉',
    promoOut: '😞 All activations of this code are gone.',
    promoOkCredits: (n) => `+${n} analyses`,
    promoOkUnlim: (h) => `unlimited for ${h}h`,
    promoOkDiscount: (p) => `${p}% off your next purchase (24h)`,
    promoOkMedia: (d) => `🎉 Promo code activated!${d > 0 ? ` ${d}% off your next purchase (24h).` : ''} Open facerate.ru and enjoy.`,
    promoOk: (g) => `🎉 Promo code activated: ${g}! Open facerate.ru and enjoy.`,
    payCredits: (n) => `credits added: ${n}`,
    payUnlim: (d) => `👑 unlimited until ${d}`,
    paySub: (d) => `👑 month unlimited until ${d}`,
    payRec: ', auto-renewal is on',
    payOk: (n, id, bonus) => `✅ Payment received! ${n}.\nGo back to facerate.ru — everything is updated.${id ? `\n\nOrder ID: <code>${id}</code> (quote it if you write to support)` : ''}${bonus ? `\n\n${bonus}` : ''}`,
    firstBuyBonus: (p) => `🎁 Thanks for your first purchase! Here's ${p}% off your next one — it's already applied automatically, just buy within 30 days.`,
    trackingOpen: '📈 Progress tracking is now open for you: a free re-measurement every 30 days, on facerate.ru under «Ведение». Same photo conditions, and the chart shows what actually changed.',
    remindFirst: (tip) => `📈 A month has passed since your analysis.\n\nA free measurement is available — same conditions, same frame. The chart will show what has actually changed, which is impossible to judge in the mirror: the face changes slower than you look at it.${tip ? `\n\n<b>What you were going to work on:</b>\n${tip}` : ''}`,
    remindAgain: (tip) => `📈 Thirty days since your last measurement — the next free one is available.\n\nShoot in the same light and at the same angle, otherwise the chart will show the camera rather than you.${tip ? `\n\n<b>From your own report:</b>\n${tip}` : ''}`,
    remindBtn: '📊 Take a measurement',
    wbFirst: (price) => `Your report is unfinished.\n\nThe bot showed three categories out of eight. The five it closed are the ones that usually keep the score from moving: jawline, midface, nose, lips and cheekbones, grooming. Plus eight recommendations for your face.\n\n${price}`,
    wbFirstBtn: 'Open the full report',
    wbSecond: (pct) => `A score on its own says little — it makes sense in comparison.\n\nUpload your photo and a friend's: the bot rates both separately and says who mogs whom, and why. The loser usually demands a rematch.\n\n${pct}% off is on your account and expires in three days.`,
    wbSecondBtn: '⚔ Compare with a friend',
    wbStop: 'Stop writing to me',
    wbStopped: 'We will not write again. Change your mind — just come back to facerate.ru.',
    pastBuyerBonus: (p) => `🎁 A little thank-you for being a customer! We've added ${p}% off your next purchase — it's already applied automatically, just buy within 30 days.`,
    langSet: '🌍 Language set: English.',
    pickLang: '🌍 Choose language / Выбери язык:',
  },
  ru: {
    menu: 'Меню FaceRate:',
    kbStatus: '💎 Мой статус', kbShop: '⭐ Купить анализы / безлимит', kbOrders: '📦 Мои заказы', kbPromo: '🎁 Ввести промокод',
    kbMyRef: '🔗 Моя реферальная ссылка',
    kbAnalyze: '🔍 Сделать анализ', kbAllMenu: '📋 Всё меню',
    kbSub: '🔄 Моя подписка', kbGw: '🎉 Розыгрыши', kbSite: '🌐 Открыть FaceRate', kbLang: '🌍 Language: English',
    kbFree: '📄 Бесплатная глава гайда', kbFreeCheck: '✅ Я подписался',
    freeNeedSub: 'Глава «Мифы и опасные практики» уходит подписчикам канала.\n\nПодпишись и нажми «Я подписался», файл придёт сразу.',
    freeUpsell: 'В полной версии ещё 13 глав и ведение на 90 дней: замер раз в 10 дней, график по 8 параметрам, задание на неделю от меня и 5 анализов на счёт.',
    guideAbout: '📕 <b>Гайд + ведение 90 дней</b>\n\n'
      + 'Гайд на 25 страниц о том, что реально меняет лицо, а что тебе просто продают: кость, мягкие ткани и оформление — разделены честно.\n\n'
      + '<b>Что входит:</b>\n'
      + '• Гайд файлом, остаётся у тебя навсегда\n'
      + '• Замер прогресса раз в 10 дней — все 90 дней\n'
      + '• График по всем 8 параметрам: видно, что сдвинулось\n'
      + '• Задание на неделю каждый понедельник\n'
      + '• 5 анализов на счёт сразу\n\n'
      + 'Ведение стартует в момент оплаты и идёт 90 дней.',
    freeOkCaption: '📄 FaceRate · Мифы и опасные практики. Одна глава из гайда, бесплатно.',
    freeSoon: 'Отрывок готовится, скоро появится здесь.',
    kbSupport: '💬 Поддержка',
    kbBack: '← Меню',
    shopTitle: '⭐ Что берём?',
    shop1: (s) => `1 анализ — ${s}⭐`, shop5: (s) => `5 — ${s}⭐`,
    shopD: (s) => `🔥 Безлимит на день — ${s}⭐`, shopM: (s) => `👑 Безлимит на месяц — ${s}⭐`,
    loginOk: '✅ Вход выполнен! Возвращайся на сайт — страница подхватит аккаунт сама.',
    hello: '🖤 <b>FaceRate — ИИ разбирает твоё лицо по 8 параметрам</b>\n\n'
      + 'Загружаешь фото — получаешь балл, разбор по каждому параметру и конкретные рекомендации, что менять.\n\n'
      + '🎁 Подпишись на ' + CHANNEL + ' — и один разбор в неделю бесплатно.',
    statusHead: '💎 Твой статус:\n',
    statusUnlim: (d) => `👑 Безлимит до ${d}\n`,
    statusCredits: (n) => `⭐ Кредиты: ${n}\n`,
    statusSub: (n) => `✅ Подписан на канал — бесплатных на этой неделе: ${n}\n`,
    statusNoSub: `❌ Не подписан на ${CHANNEL} — подпишись и получай 1 бесплатный анализ в неделю\n`,
    subDesc: 'Безлимит на месяц. Автопродление — отключается в настройках Telegram в любой момент.',
    packDesc: (l) => l + ' на facerate.ru',
    invoiceFail: (e) => 'Не удалось выставить счёт: ' + e,
    payPick: 'Как удобнее оплатить?',
    payStars: '⭐ Telegram Stars', payCard: '💳 Карта (₽)', paySbp: '📲 СБП (₽)', payCrypto: '🪙 Криптой',
    cryptoBtn: '🪙 Оплатить криптой', paySbpBtn: '📲 Оплатить через СБП',
    promoAsk: '🎁 Отправь промокод одним сообщением:',
    mysubActive: (d) => `👑 Безлимит активен до ${d}.`,
    mysubRec: '\n\n🔄 Автопродление ВКЛЮЧЕНО. Отключить: настройки Telegram → Мои звёзды → подписки (или кнопкой ниже).',
    mysubNoRec: '\n\nАвтопродления нет — по окончании просто купи снова.',
    mysubNone: 'Активного безлимита нет. Возьми в магазине ⭐',
    kbUnsub: '⛔ Отключить автопродление',
    unsubOk: '⛔ Автопродление отключено. Безлимит доработает оплаченный срок.',
    unsubFail: (e) => 'Не получилось: ' + e + '\nОтключи в Telegram: Настройки → Мои звёзды.',
    unsubNone: 'Подписка не найдена.',
    gw: '🎉 Розыгрыши бесплатных анализов и безлимитов проходят в канале ' + CHANNEL + '.\n\nЛови промокоды в постах и вводи их здесь через «🎁 Ввести промокод». Кто успел — того и анализы.',
    kbChannel: '📢 Открыть канал',
    kbGwJoin: '🙋 Участвовать в розыгрыше', kbGwOpen: '🏆 Открыть розыгрыш',
    gwActive: (n, c, d) => `🎉 Идёт розыгрыш!\n\n🏆 Победителей: ${n}, приз каждому: ${c} бесплатных анализов\n⏳ Итоги: ${d}\n\nЧтобы участвовать: подпишись на ${CHANNEL} и жми кнопку ниже.`,
    gwNeedSub: `❌ Чтобы участвовать, нужна подписка на ${CHANNEL}. Подпишись и нажми кнопку ещё раз.`,
    gwJoined: (n) => `✅ Ты участвуешь! Всего участников: ${n}. Держи кулачки — победителям напишем прямо сюда.`,
    gwAlready: (n) => `✅ Ты уже участвуешь (всего участников: ${n}). Итоги подведём и напишем сюда же.`,
    gwNone: `🎉 Сейчас розыгрыша нет. Следи за ${CHANNEL} — анонс будет там.`,
    gwWinMsg: (c) => `🏆 Ты выиграл(а) розыгрыш FaceRate! Начислили +${c} бесплатных анализов. Пользуйся на здоровье!`,
    promoBad: 'Это не похоже на промокод. Попробуй ещё раз через меню.',
    promoNo: '❌ Такого промокода нет или он истёк.',
    promoUsed: 'Ты уже активировал этот промокод 😉',
    promoOut: '😞 Увы, все активации этого промокода уже разобрали.',
    promoOkCredits: (n) => `+${n} анализ(а)`,
    promoOkUnlim: (h) => `безлимит на ${h} ч`,
    promoOkDiscount: (p) => `скидка ${p}% на следующую покупку (24ч)`,
    promoOkMedia: (d) => `🎉 Промокод активирован!${d > 0 ? ` Скидка ${d}% на следующую покупку (24ч).` : ''} Открывай facerate.ru и пользуйся.`,
    promoOk: (g) => `🎉 Промокод активирован: ${g}! Открывай facerate.ru и пользуйся.`,
    payCredits: (n) => `начислено анализов: ${n}`,
    payUnlim: (d) => `👑 безлимит до ${d}`,
    paySub: (d) => `👑 месячный безлимит до ${d}`,
    payRec: ', автопродление включено',
    payOk: (n, id, bonus) => `✅ Оплата получена! ${n}.\nВозвращайся на facerate.ru — всё уже обновлено.${id ? `\n\nID заказа: <code>${id}</code> (укажи его, если напишешь в поддержку)` : ''}${bonus ? `\n\n${bonus}` : ''}`,
    firstBuyBonus: (p) => `🎁 Спасибо за первую покупку! Дарим скидку ${p}% на следующую — она уже применена автоматически, просто купи в течение 30 дней.`,
    trackingOpen: '📈 Тебе открылись замеры прогресса: бесплатный замер раз в 30 дней на facerate.ru, вкладка «Ведение». Снимайся в тех же условиях — график покажет, что реально изменилось.',
    remindFirst: (tip) => `📈 С твоего разбора прошёл месяц.\n\nБесплатный замер уже доступен — те же условия, тот же ракурс. График покажет, что реально изменилось: в зеркале этого не увидеть, лицо меняется медленнее, чем мы на него смотрим.${tip ? `\n\n<b>Над чем ты собирался работать:</b>\n${tip}` : ''}`,
    remindAgain: (tip) => `📈 Тридцать дней с прошлого замера — следующий бесплатный доступен.\n\nСнимайся при том же свете и в том же ракурсе, иначе график покажет камеру, а не тебя.${tip ? `\n\n<b>Из твоего же отчёта:</b>\n${tip}` : ''}`,
    remindBtn: '📊 Сделать замер',
    // Дожим. Пишем как человек, а не как рассылка: ни «привет», ни «мы заметили»,
    // ни восклицаний. Короткая констатация и одна мысль на письмо.
    wbFirst: (price) => `Разбор остался недоделанным.\n\nБот показал три категории из восьми. Пять закрытых — это ровно те, из-за которых балл обычно и не растёт: челюсть, средняя зона, нос, губы и скулы, груминг. Плюс восемь рекомендаций под твоё лицо.\n\n${price}`,
    wbFirstBtn: 'Открыть полный разбор',
    wbSecond: (pct) => `Разбор в одиночку мало о чём говорит — балл становится понятен в сравнении.\n\nЗакинь своё фото и фото друга: бот оценит обоих по отдельности и скажет, кто кого моггает и почему. Проигравший обычно требует реванша.\n\nСкидка ${pct}% на счету, сгорит через трое суток.`,
    wbSecondBtn: '⚔ Сравнить с другом',
    wbStop: 'Не писать мне',
    wbStopped: 'Больше не напишем. Если передумаешь — просто вернись на facerate.ru.',
    pastBuyerBonus: (p) => `🎁 Небольшой подарок за то, что ты с нами! Начислили скидку ${p}% на следующую покупку — она уже применена автоматически, просто купи в течение 30 дней.`,
    langSet: '🌍 Язык переключён: русский.',
    pickLang: '🌍 Choose language / Выбери язык:',
  },
};

function fmtDate(ms, L) {
  return new Date(ms).toLocaleString(L === 'ru' ? 'ru-RU' : 'en-US', { timeZone: 'Europe/Moscow', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' (MSK)';
}

// short=true — экран для того, кто пришёл впервые. Одиннадцать кнопок в первую секунду
// читаются как панель приборов: из них десять про то, чего у новичка ещё нет (заказы,
// промокод, рефералка, розыгрыши). Показываем дверь, остальное — по кнопке «Всё меню».
// Ссылки ботов на сайт помечены utm_source=telegram: встроенный браузер Telegram часто не
// передаёт, откуда человек пришёл, и Метрика писала эти визиты в «прямые заходы»
// (переходов из мессенджеров за три месяца было 178 при канале на 16 тыс.).
// «Начать анализ» открывает мини-апп прямо в Telegram (web_app работает только в личке —
// menuKb туда и шлётся): вход без гейта, сразу экран загрузки (open=analyze).
const MINIAPP_ANALYZE_URL = 'https://facerate.ru/?utm_source=telegram&utm_medium=miniapp&open=analyze';
function menuKb(L, short) {
  const b = BL[L];
  if (short) {
    return { inline_keyboard: [
      [{ text: b.kbAnalyze, web_app: { url: MINIAPP_ANALYZE_URL } }],
      [{ text: b.kbChannel, url: 'https://t.me/wwwfacerateru' }],
      [{ text: b.kbStatus, callback_data: 'status' }],
      [{ text: b.kbAllMenu, callback_data: 'menu' }],
    ]};
  }
  return { inline_keyboard: [
    [{ text: b.kbAnalyze, web_app: { url: MINIAPP_ANALYZE_URL } }],
    [{ text: b.kbStatus, callback_data: 'status' }],
    [{ text: b.kbShop, callback_data: 'shop' }],
    [{ text: b.kbOrders, callback_data: 'orders' }],
    [{ text: b.kbPromo, callback_data: 'promo' }],
    [{ text: b.kbMyRef, callback_data: 'myref' }],
    // 11.12.2026: партнёрка для блогеров. Страница только русская — английскому меню кнопку не показываем.
    ...(L === 'ru' ? [[{ text: '💸 Зарабатывать с нами', url: 'https://facerate.ru/partners.html?utm_source=bot' }]] : []),
    [{ text: FACE_T[L].btn, callback_data: 'face' }],
    [{ text: b.kbFree, callback_data: 'free' }],
    [{ text: b.kbSub, callback_data: 'mysub' }, { text: b.kbGw, callback_data: 'gw' }],
    [{ text: b.kbSupport, url: 'https://t.me/FaceRateSupport_bot' }],
    [{ text: b.kbLang, callback_data: L === 'en' ? 'lang:ru' : 'lang:en' }],
  ]};
}
// Шаг 1: выбор способа оплаты.
// Покупка гайда одним шагом: после бесплатной главы вести человека через общий
// список тарифов незачем, он уже знает, что хочет. Кнопки сразу на pay:guide:*.
// discPct — персональная скидка (для владельца PDF-гайда это разница в цене, см.
// guideUpgradePct). Без неё экран показывал бы 999 всем, а счёт приходил бы на 599 —
// расхождение цены на экране и в счёте читается как обман, даже когда оно в пользу человека.
// Копия тарифа «гайд» с персональной ценой — для экранов, которые показывают число до
// выставления счёта. Сам счёт считает цену той же функцией buyerDiscountPct, так что
// разойтись они не могут.
async function guidePackFor(env, tgid) {
  const pct = await buyerDiscountPct(env, tgid, 'guide');
  if (!pct) return PACKS.guide;
  const p = PACKS.guide;
  return { ...p, stars: applyDiscount(p.stars, pct), rub: applyDiscount(p.rub, pct),
           lavaRub: applyDiscount(p.lavaRub, pct),
           oldStars: p.stars, oldRub: p.rub, oldLavaRub: p.rub };
}

function guideKb(L, env, discPct = 0) {
  const b = BL[L];
  const p = PACKS.guide;
  const d = (v) => applyDiscount(v, discPct);
  const money = (cur, old, unit) => {
    const now = d(cur);
    // При скидке зачёркиваем ТЕКУЩУЮ базовую цену, а не старую «до акции»: иначе два
    // разных «было» сливаются в одно число.
    const was = discPct ? cur : old;
    return (was && was > now ? strike(was + unit) + ' ' : '') + now + unit;
  };
  const rows = [[{ text: `${b.payStars} · ${money(p.stars, p.oldStars, '⭐')}`, callback_data: 'pay:guide:stars' }]];
  if (lavaConfigured(env) || env.YUKASSA_PROVIDER_TOKEN) {
    rows.push([{ text: `${b.payCard} · ${money(p.rub, p.oldRub, '₽')}`, callback_data: 'pay:guide:rub' }]);
  }
  if (lavaConfigured(env)) {
    rows.push([{ text: `${b.paySbp} · ${money(p.lavaRub, p.oldLavaRub, '₽')}`, callback_data: 'pay:guide:sbp' }]);
  }
  if (env.CRYPTOBOT_TOKEN) rows.push([{ text: b.payCrypto, callback_data: 'pay:guide:crypto' }]);
  rows.push([{ text: BL[L].kbBack, callback_data: 'menu' }]);
  return { inline_keyboard: rows };
}

function methodKb(L, env) {
  const b = BL[L];
  const rows = [[{ text: b.payStars, callback_data: 'mth:stars' }]];
  if (lavaConfigured(env) || env.YUKASSA_PROVIDER_TOKEN) rows.push([{ text: b.payCard, callback_data: 'mth:rub' }]);
  if (lavaConfigured(env)) rows.push([{ text: b.paySbp, callback_data: 'mth:sbp' }]);
  if (env.CRYPTOBOT_TOKEN) rows.push([{ text: b.payCrypto, callback_data: 'mth:crypto' }]);
  rows.push([{ text: b.kbBack, callback_data: 'menu' }]);
  return { inline_keyboard: rows };
}
// Шаг 2: тарифы с ценой в валюте выбранного способа. discPct>0 — показать зачёркнутую
// старую цену и цену со скидкой, чтобы применённое промо было видно ДО оплаты, а не
// сюрпризом в чеке (иначе выглядит как баг «сумма меньше ожидаемой»).
// U+0335 (короткий комбинирующий штрих) — тоньше и меньше "разъезжается" между цифрами
// в шрифте Telegram, чем U+0336 (длинный штрих), которым это было раньше.
const strike = (s) => String(s).split('').map((ch) => ch + '̵').join('');
function saleActive() { return Date.now() < SALE_ENDS_AT; }
// Человеко-читаемый остаток до конца акции (дни+часы, либо часы+минуты в последний день).
function saleCountdown(L) {
  const ms = SALE_ENDS_AT - Date.now();
  if (ms <= 0) return null;
  const days = Math.floor(ms / 86400000), hours = Math.floor((ms % 86400000) / 3600000);
  if (days > 0) return L === 'ru' ? `${days} дн ${hours} ч` : `${days}d ${hours}h`;
  const mins = Math.floor((ms % 3600000) / 60000);
  return L === 'ru' ? `${hours} ч ${mins} мин` : `${hours}h ${mins}m`;
}
// guidePct — персональная скидка на ведение (у владельца PDF-гайда она своя, см.
// guideUpgradePct). Передаётся отдельно от общей: иначе в списке висело бы 999, а в счёте
// приходило 599 — то самое расхождение экрана и чека, которое читается как обман.
function packsKb(method, L, discPct, guidePct = discPct, singlePct = discPct, fivePct = discPct) {
  const raw = (p) => method === 'stars' ? p.stars : (method === 'rub' || method === 'sbp') ? (p.lavaRub || p.rub) : p.rub;
  const rawOld = (p) => method === 'stars' ? p.oldStars : (method === 'rub' || method === 'sbp') ? (p.oldLavaRub || p.oldRub) : p.oldRub;
  const unit = (p) => method === 'stars' ? '⭐' : '₽';
  const cardLike = method === 'rub' || method === 'sbp';
  const pctFor = (id) => (id === 'guide' ? guidePct : id === 'p1' ? singlePct : id === 'p5' ? fivePct : discPct);
  // Цена числом — она же решает порядок тарифов в списке.
  const curPrice = (id) => {
    const base = raw(PACKS[id]);
    const pct = pctFor(id);
    // Lava.top (карта/СБП) не принимает инвойс дешевле LAVA_MIN_RUB ни при какой скидке —
    // если тариф уже на этом полу (самый дешёвый — ровно 50₽), скидка технически неприменима.
    return Math.max(cardLike ? LAVA_MIN_RUB : 1, Math.round(base * (100 - pct) / 100));
  };
  const price = (id) => {
    const p = PACKS[id], base = raw(p), cur = curPrice(id);
    // Если активна персональная скидка — зачёркиваем ТЕКУЩУЮ базовую цену (base), а не старую
    // цену до недельного повышения (rawOld). Иначе два разных "было" сливаются в одно число и
    // выглядит как "подешевело с 39 до 38", хотя на самом деле "было 45 (база), стало 38 (со скидкой)".
    const old = pctFor(id) ? base : ((saleActive() || p.launch) ? rawOld(p) : null);
    const oldTxt = old && old > cur ? `${strike(old + unit(p))} ` : '';
    return `${oldTxt}${cur}${unit(p)}`;
  };
  // Порядок — строго по возрастанию цены. Раньше он был историческим: тарифы дописывались
  // в конец по мере появления, и гайд за 399 оказывался после безлимита за 999.
  // Сортируем по ФАКТИЧЕСКИ показанной цене: со скидками и в звёздах порядок другой.
  const items = [
    { id: 'p1', emoji: '' },
    { id: 'p5', emoji: '' },
    { id: 'h1', emoji: '⏱ ' },
    { id: 'd1', emoji: '🔥 ' },
    { id: 'gpdf', emoji: '📄 ' },
    // «Хит скидки» — только если тариф ДЕЙСТВИТЕЛЬНО подешевел. Висело при любой активной
    // акции, даже когда цена месяца не менялась (ту же ложь чинили на сайте 30.09).
    { id: 'm1', emoji: '👑 ', note: curPrice('m1') < raw(PACKS.m1) ? ' 🔥ХИТ СКИДКИ' : '' },
    // Гайд — единственный тариф, который не покупают не глядя: это не анализы, а
    // 90 дней работы. Поэтому ведём на экран с составом, а не сразу на счёт.
    { id: 'guide', emoji: '📕 ', note: ' НОВОЕ', cb: 'guide' },
  ];
  items.sort((a, b) => curPrice(a.id) - curPrice(b.id));
  // Цена за анализ у обоих пакетов кредитов + насколько пятёрка выгоднее одиночного.
  // Считается от ПОКАЗАННОЙ цены (curPrice), чтобы со скидкой подпись не врала.
  const perUnit = (id) => {
    const p = PACKS[id];
    if (p.type !== 'credits' || !(p.credits > 1)) return '';
    const one = curPrice(id) / p.credits;
    const u = unit(PACKS[id]);
    let txt = ` · ${Math.round(one * 10) / 10}${u}${L === 'ru' ? '/анализ' : ' ea'}`;
    if (id === 'p5' && curPrice('p1') >= one * 1.5) {
      txt += ` ×${Math.round(curPrice('p1') / one * 10) / 10} ${L === 'ru' ? 'выгоднее' : 'cheaper'}`;
    }
    return txt;
  };
  const rows = items.map((x) => [{
    text: `${x.emoji}${packLabel(PACKS[x.id], L)} — ${price(x.id)}${perUnit(x.id)}${x.note || ''}`,
    callback_data: x.cb || `pay:${x.id}:${method}` + (x.id === 'p1' || x.id === 'p5' ? ':' + curPrice(x.id) : ''),
  }]);
  const cd = saleActive() ? saleCountdown(L) : null;
  if (cd) rows.unshift([{ text: (L === 'ru' ? `🔥 Цены недели! До повышения: ${cd}` : `🔥 Weekly prices! Ends in: ${cd}`), callback_data: 'noop' }]);
  if (discPct && singlePct === discPct && fivePct === discPct) rows.unshift([{ text: `🎁 Промо-скидка ${discPct}% уже применена`, callback_data: 'noop' }]);
  rows.push([{ text: BL[L].kbBack, callback_data: 'shop' }]);
  return { inline_keyboard: rows };
}

async function tgWebhook(request, env, ctx) {
  // Проверка, что вебхук реально от Telegram (секретный заголовок).
  if (!env.TG_WEBHOOK_SECRET || request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.TG_WEBHOOK_SECRET) {
    return new Response('forbidden', { status: 403 });
  }
  let upd; try { upd = await request.json(); } catch { return new Response('ok'); }

  // Админ прислал файл боту - отвечаем его file_id. Нужно, чтобы забрать id гайда:
  // getUpdates при активном вебхуке недоступен, а отключать вебхук на боевом боте
  // ради одной операции - лишний риск потерять сообщения.
  if (upd.message?.document && isAdminId(env, upd.message.from?.id)) {
    const d = upd.message.document;
    await tgApi(env, 'sendMessage', {
      chat_id: upd.message.chat.id, parse_mode: 'HTML',
      text: `📎 <b>${escHtml(d.file_name || 'файл')}</b>\n`
          + `${Math.round((d.file_size || 0) / 1024)} КБ\n\n`
          + `<code>${escHtml(d.file_id)}</code>\n\n`
          + `Нажми на строку выше, чтобы скопировать.`,
    });
    return new Response('ok');
  }

  // Подтверждаем оплату (в т.ч. продления подписки).
  if (upd.pre_checkout_query) {
    const pc=upd.pre_checkout_query;
    let payload;
    try{payload=JSON.parse(pc.invoice_payload)}catch{}
    let valid=true;
    if(payload?.up5){
      const o=await upInfo(env,pc.from.id,payload.up5);
      valid=o?.state==='pending'&&o.method==='stars'&&o.due===pc.total_amount&&pc.currency==='XTR';
      if(valid)valid=!!await upSQL(env,`UPDATE fr_upgrade SET approval=?,approved_at=? WHERE id=? AND payment IS NULL
        AND (approval IS NULL OR approval=? OR approved_at<?) RETURNING id`,pc.id,Date.now(),payload.up5,pc.id,Date.now()-600000).first();
    }
    await tgApi(env,'answerPreCheckoutQuery',{pre_checkout_query_id:pc.id,ok:valid,...(!valid&&{error_message:'Invoice unavailable'})});
    return new Response('ok');
  }

  // ── Буст канала → +1 бесплатный анализ (один раз на человека, не фармится снятием/повтором буста) ──
  if (upd.chat_boost) {
    try {
      const b = upd.chat_boost.boost;
      const chatUsername = upd.chat_boost.chat?.username ? '@' + upd.chat_boost.chat.username : '';
      const user = b?.source?.source === 'premium' ? b.source.user : null;
      if (user && !user.is_bot && chatUsername.toLowerCase() === CHANNEL.toLowerCase()) {
        const boosterTgid = user.id;
        const seenKey = `boosted:${boosterTgid}`;
        if (!(await env.RATE_LIMIT.get(seenKey))) {
          await env.RATE_LIMIT.put(seenKey, '1');
          const cur = parseInt(await env.RATE_LIMIT.get(`credits:${boosterTgid}`) || '0', 10);
          await env.RATE_LIMIT.put(`credits:${boosterTgid}`, String(cur + 1));
          const L = await userLang(env, boosterTgid);
          await tgApi(env, 'sendMessage', {
            chat_id: boosterTgid,
            text: L === 'ru' ? '🚀 Спасибо за буст канала! +1 анализ уже на счету.' : '🚀 Thanks for boosting the channel! +1 free analysis has been added.',
            reply_markup: menuKb(L),
          }).catch(() => {}); // юзер мог не запускать бота — сообщение не критично
        }
      }
    } catch { /* не роняем вебхук из-за буста */ }
    return new Response('ok');
  }

  // ── Кнопки меню ──
  if (upd.callback_query) {
    await handleCallback(env, upd.callback_query);
    return new Response('ok');
  }

  const msg = upd.message;
  if (!msg || !msg.from || msg.from.is_bot) return new Response('ok');
  const chat = msg.chat.id, tgid = msg.from.id;
  // Метка "этот tgid когда-либо писал боту" — нужна для рассылок (/broadcast), без TTL.
  // Читаем ДО записи: это же единственный признак, по которому видно новичка,
  // а после put он есть у всех.
  const isNewUser = env.RATE_LIMIT ? !(await env.RATE_LIMIT.get(`user:${tgid}`)) : false;
  if (env.RATE_LIMIT) await env.RATE_LIMIT.put(`user:${tgid}`, '1');
  // Ник в указатель: по нему потом раздаём призы конкурсов (см. resolveUsername).
  await rememberUsername(env, msg.from.username, tgid).catch(() => {});
  const L = await userLang(env, tgid);
  const b = BL[L];

  // ── Успешная оплата → начисление ──
  if (msg.successful_payment) {
    await handlePayment(env, msg, L);
    return new Response('ok');
  }

  const text = (msg.text || '').trim();

  // ── /start [код входа с сайта | ref_КОД реферальной ссылки] ──
  if (text.startsWith('/start')) {
    const code = text.split(' ')[1] || '';
    if (/^[a-z0-9-]{10,80}$/i.test(code)) {
      const token = crypto.randomUUID() + '-' + crypto.randomUUID();
      const user = { id: tgid, first_name: msg.from.first_name || '', username: msg.from.username || '', photo_url: '' };
      await env.RATE_LIMIT.put(`sess:${token}`, JSON.stringify(user), { expirationTtl: 60 * 60 * 24 * 30 });
      // Пишем код сразу в несколько будущих корзин: сайт спросит ближайшую, имя
      // которой он ещё не запрашивал, и получит ответ мимо кеша KV. Подробнее —
      // в комментарии к authPoll.
      const authVal = JSON.stringify({ token, user });
      await Promise.all(
        authBucketKeys(code, Date.now(), AUTH_BUCKETS)
          .map((k) => env.RATE_LIMIT.put(k, authVal, { expirationTtl: 600 }))
      );
      await tgApi(env, 'sendMessage', { chat_id: chat, text: b.loginOk, reply_markup: menuKb(L) });
    } else if (code === 'face') {
      // Ссылка из канала ведёт прямо в раздел FACE, а не в общее меню.
      const sc = await faceScreen(env, tgid, L);
      await tgApi(env, 'sendMessage', { chat_id: chat, text: sc.text, reply_markup: sc.kb, parse_mode: 'HTML' });
    } else if (code === 'facetasks') {
      const sc = await faceTasksScreen(env, tgid, L);
      await tgApi(env, 'sendMessage', { chat_id: chat, text: sc.text, reply_markup: sc.kb, parse_mode: 'HTML' });
    } else if (/^ref_[a-z0-9_-]{1,40}$/i.test(code)) {
      const gotBonus = await attributeReferral(env, tgid, code.slice(4).toUpperCase());
      const greetText = gotBonus ? (L === 'ru' ? b.hello + '\n\n🎁 Тебе начислен +1 бесплатный анализ за переход по реферальной ссылке!' : b.hello + '\n\n🎁 You got +1 free analysis for joining via a referral link!') : b.hello;
      await tgApi(env, 'sendMessage', { chat_id: chat, text: greetText, reply_markup: menuKb(L, isNewUser), parse_mode: 'HTML' });
    } else if (code === 'shop') {
      // Диплинк из постов про акцию/цены — сразу к выбору способа оплаты, минуя меню.
      await tgApi(env, 'sendMessage', { chat_id: chat, text: b.payPick, reply_markup: methodKb(L, env) });
    } else if (code === 'free') {
      // Диплинк из поста про бесплатную главу: сразу к проверке подписки.
      if (await isSubscribed(env, tgid, true) && env.EXCERPT_FILE_ID) {
        await tgApi(env, 'sendDocument', {
          chat_id: chat, document: env.EXCERPT_FILE_ID,
          caption: b.freeOkCaption + '\n\n' + b.freeUpsell,
          reply_markup: guideKb(L, env, await buyerDiscountPct(env, tgid, 'guide')),
        }).catch(() => {});
      } else {
        await tgApi(env, 'sendMessage', { chat_id: chat, text: b.freeNeedSub, reply_markup: { inline_keyboard: [
          [{ text: b.kbChannel, url: 'https://t.me/wwwfacerateru' }],
          [{ text: b.kbFreeCheck, callback_data: 'free:check' }],
          [{ text: b.kbBack, callback_data: 'menu' }],
        ]}});
      }
    } else if (code === 'giveaway') {
      const gw = await getGiveaway(env);
      if (gw && gw.endTs > Date.now()) {
        await tgApi(env, 'sendMessage', {
          chat_id: chat, text: gwActiveText(gw, b, L),
          reply_markup: { inline_keyboard: [[{ text: b.kbGwJoin, callback_data: 'gw:join' }], [{ text: b.kbBack, callback_data: 'menu' }]] },
        });
      } else {
        await tgApi(env, 'sendMessage', { chat_id: chat, text: b.gwNone, reply_markup: menuKb(L) });
      }
    } else {
      await tgApi(env, 'sendMessage', { chat_id: chat, text: b.hello, reply_markup: menuKb(L, isNewUser), parse_mode: 'HTML' });
    }
    return new Response('ok');
  }

  if (text === '/menu') {
    await tgApi(env, 'sendMessage', { chat_id: chat, text: b.menu, reply_markup: menuKb(L) });
    return new Response('ok');
  }

  // ── Админ: /facestats — сводка по системе FACE ──
  if (text.startsWith('/facestats') && (msg.from.id === FACE_ADMIN_TGID || await isAdminUser(env, msg.from))) {
    const st = await faceStats(env);
    const t = `💲 <b>FACE — сводка</b>\n\n`
      + `Привязано кошельков: <b>${st.wallets}</b>\n`
      + `Забрано наград: <b>${st.claimsTotal}</b>\n`
      + `  кошелёк: ${st.claimsByTask.wallet || 0}\n`
      + `  покупка: ${st.claimsByTask.buy || 0}\n`
      + `  гайд: ${st.claimsByTask.guide || 0}\n\n`
      + `К выплате: <b>${st.pendingPayouts}</b> шт, ${st.pendingAmount.toLocaleString('ru-RU')} FACE\n`
      + `Холдерских анализов сегодня: <b>${st.holderAnalysesToday}</b>`;
    await tgApi(env, 'sendMessage', { chat_id: chat, text: t, parse_mode: 'HTML' });
    return new Response('ok');
  }

  // ── Админ: /facepay — все заявки на выплату FACE одним списком ──
  if (text.startsWith('/facepay') && !text.startsWith('/facepaid')
      && (msg.from.id === FACE_ADMIN_TGID || await isAdminUser(env, msg.from))) {
    const rows = await pendingFacePayouts(env);
    let out;
    if (!rows.length) out = 'Заявок на выплату нет.';
    else {
      const total = rows.reduce((a, r) => a + r.amount, 0);
      out = `💲 <b>К выплате: ${rows.length} шт, ${total.toLocaleString('ru-RU')} FACE</b>\n`;
      // Telegram режет сообщения на 4096 символах — показываем первые 20,
      // остальные видно в /admin-face. С таким объёмом раздачи это не предел.
      for (const r of rows.slice(0, 20)) {
        out += `\n<b>${r.amount.toLocaleString('ru-RU')} FACE</b> — <code>${r.tgid}</code>\n<code>${r.address || 'кошелёк отвязан'}</code>\n/facepaid ${r.tgid}\n`;
      }
      if (rows.length > 20) out += `\n…и ещё ${rows.length - 20}.`;
    }
    await tgApi(env, 'sendMessage', { chat_id: chat, text: out, parse_mode: 'HTML' });
    return new Response('ok');
  }

  // ── Админ: /facepaid <tgid> — пометить начисление FACE отправленным ──
  if (text.startsWith('/facepaid') && (msg.from.id === FACE_ADMIN_TGID || await isAdminUser(env, msg.from))) {
    const m = text.match(/^\/facepaid\s+(\d+)/);
    if (!m) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text: 'Формат: /facepaid <telegram id>' });
    } else {
      const amt = await markFacePaid(env, m[1]);
      await tgApi(env, 'sendMessage', { chat_id: chat, text: amt ? `✅ ${m[1]}: ${amt.toLocaleString('ru-RU')} FACE помечено выплаченным, человек уведомлён.` : `У ${m[1]} нет начислений к выплате.` });
    }
    return new Response('ok');
  }

  // ── Админ: /addpromo КОД использований credits=N | hours=H | discount=N ──
  if (text.startsWith('/addpromo') && await isAdminUser(env, msg.from)) {
    const m = text.match(/^\/addpromo\s+(\S+)\s+(\d+)\s+(credits|hours|discount)=(\d+)/i);
    // pack=guide — промокод отдаёт целый тариф. Заведено под коллаб: партнёр дарит
    // гайд с ведением за покупку у себя, и выдавать его на каждого покупателя руками
    // значит однажды забыть. Число активаций тут же держит раздачу в рамках.
    const mPack = text.match(/^\/addpromo\s+(\S+)\s+(\d+)\s+pack=(\w+)/i);
    if (!m && !mPack) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text: 'Формат:\n/addpromo КОД КОЛ-ВО_АКТИВАЦИЙ credits=3\n/addpromo КОД КОЛ-ВО_АКТИВАЦИЙ hours=24\n/addpromo КОД КОЛ-ВО_АКТИВАЦИЙ discount=20\n/addpromo КОД КОЛ-ВО_АКТИВАЦИЙ pack=guide\n\nПаки: ' + Object.keys(PACKS).join(', ') });
    } else if (mPack) {
      const packId = mPack[3].toLowerCase();
      if (!PACKS[packId]) {
        await tgApi(env, 'sendMessage', { chat_id: chat, text: `Нет такого пака: ${packId}.\nЕсть: ` + Object.keys(PACKS).join(', ') });
        return new Response('ok');
      }
      const promo = { uses: parseInt(mPack[2], 10), max: parseInt(mPack[2], 10), pack: packId };
      await env.RATE_LIMIT.put(`promo:${mPack[1].toUpperCase()}`, JSON.stringify(promo), { expirationTtl: 60 * 60 * 24 * 90 });
      await tgApi(env, 'sendMessage', { chat_id: chat, text: `✅ Промокод ${mPack[1].toUpperCase()} создан: ${mPack[2]} активаций, выдаёт «${packLabel(PACKS[packId], 'ru')}».\n\n⚠️ Это РАЗДАЧА товара, не скидка: каждая активация отдаёт пак бесплатно.` });
    } else {
      const promo = { uses: parseInt(m[2], 10), max: parseInt(m[2], 10) };
      promo[m[3].toLowerCase()] = parseInt(m[4], 10);
      await env.RATE_LIMIT.put(`promo:${m[1].toUpperCase()}`, JSON.stringify(promo), { expirationTtl: 60 * 60 * 24 * 90 });
      await tgApi(env, 'sendMessage', { chat_id: chat, text: `✅ Промокод ${m[1].toUpperCase()} создан: ${m[2]} активаций, ${m[3]}=${m[4]}.\nКидай его в канал — это и есть розыгрыш.` });
    }
    return new Response('ok');
  }

  // ── Админ: /testgrant ПАК [tgid] — выдать пак без оплаты себе или другому.
  // Зовёт ТУ ЖЕ grantPack(), что и настоящий платёж, поэтому проверяет всю выдачу
  // целиком: отправку PDF, начисление анализов, открытие ведения, старт плана.
  // Не проверяется только сам приём денег (Stars/Lava/CryptoBot).
  // Второй аргумент — кому выдать: так вручаются призы розыгрыша. Руками через KV
  // это делать нельзя: у гайда пять шагов (флаг, кредиты, gstart, guidelist, файл),
  // и половина из них молча забудется.
  if (text.startsWith('/testgrant') && await isAdminUser(env, msg.from)) {
    const parts = text.split(/\s+/);
    const id = (parts[1] || '').trim();
    const target = /^\d+$/.test(parts[2] || '') ? parts[2] : String(msg.from.id);
    const pack = PACKS[id];
    if (!pack) {
      await tgApi(env, 'sendMessage', { chat_id: chat,
        text: 'Формат: /testgrant ПАК [tgid]\n\nСебе:    /testgrant guide\nДругому: /testgrant guide 1772090749\n\nДоступные паки: ' + Object.keys(PACKS).join(', ') });
    } else {
      const lang = await userLang(env, target);
      const note = await grantPack(env, target, pack, lang, null);
      const toSelf = target === String(msg.from.id);
      // Получателю — обычное подтверждение выдачи. Без него человек видит только
      // прилетевший файл и не понимает, откуда он взялся.
      if (!toSelf) {
        await tgApi(env, 'sendMessage', { chat_id: target, parse_mode: 'HTML',
          text: (lang === 'ru' ? `🎁 <b>Тебе начислен приз:</b> ${escHtml(pack.label)}\n\n${note}`
                               : `🎁 <b>You received:</b> ${escHtml(pack.labelEn || pack.label)}\n\n${note}`) }).catch(() => {});
      }
      await tgApi(env, 'sendMessage', { chat_id: chat, parse_mode: 'HTML',
        text: `🧪 <b>Выдано без оплаты:</b> ${escHtml(pack.label)}\n`
            + `Кому: <code>${escHtml(target)}</code>${toSelf ? ' (себе)' : ''}\n\n${note}\n\n`
            + `<i>В translog не пишется, выручку не портит.</i>` });
    }
    return new Response('ok');
  }

  // ── Админ: пост в канал с кнопкой-ссылкой. Клиент Telegram кнопки к постам канала
  // не добавляет, а пускать в канал стороннего бота ради этого — отдавать чужому сервису
  // право публикации. Свой бот там уже админ (иначе не проверял бы подписки).
  // Как пользоваться: пишешь боту текст поста обычным сообщением, потом отвечаешь на него
  //   /post Текст кнопки | https://ссылка
  // Идёт copyMessage, а не sendMessage: так сохраняется ровно то форматирование, эмодзи и
  // разметка, которые ты набрал в клиенте, — их не нужно переэкранировать.
  if (text.startsWith('/adcast') && await isAdminUser(env, msg.from)) {
    await adcastCommand(env, ctx, chat, text.slice(7).trim(), msg.reply_to_message);
    return new Response('ok');
  }

  if (text.startsWith('/post') && await isAdminUser(env, msg.from)) {
    const src = msg.reply_to_message;
    const m = text.slice(5).match(/^\s*(\S.*?)\s*\|\s*(https:\/\/\S+)\s*$/);
    if (!src || !m) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text:
        'Как постить в канал с кнопкой:\n\n1) Пришли мне текст поста обычным сообщением\n'
        + '2) Ответь на него командой:\n/post Текст кнопки | https://ссылка\n\n'
        + `Например:\n/post 🏆 Участвовать | https://t.me/${env.BOT_USERNAME || 'faceratepay_bot'}/giveaway` });
      return new Response('ok');
    }
    const kb = { inline_keyboard: [[{ text: m[1].slice(0, 64), url: m[2] }]] };
    // Превью ссылки (например, карточка NFT-подарка), поднятое над текстом: copyMessage не
    // обещает сохранить его настройки, поэтому текстовый пост пересобираем sendMessage с теми же
    // форматированием и link_preview_options. Премиум-эмодзи бот всё равно отправить не может —
    // остаётся обычный эмодзи-заменитель (08.12.2026).
    const r = src.text && src.link_preview_options
      ? await tgApi(env, 'sendMessage', {
          chat_id: CHANNEL, text: src.text, reply_markup: kb,
          entities: (src.entities || []).filter((e) => e.type !== 'custom_emoji'),
          link_preview_options: src.link_preview_options,
        })
      : await tgApi(env, 'copyMessage', {
          chat_id: CHANNEL, from_chat_id: chat, message_id: src.message_id, reply_markup: kb,
        });
    // Пост розыгрыша, свёрстанный руками (/newgiveaway … nopost): запоминаем его, чтобы итоги
    // ушли ответом под ним, как у поста, который публикует сам бот.
    if (r?.ok && /giveaway/.test(m[2])) {
      const gw = await getGiveaway(env);
      if (gw && !gw.postId) { gw.postId = r.result.message_id; await saveGiveaway(env, gw); }
    }
    await tgApi(env, 'sendMessage', { chat_id: chat, text: r?.ok
      ? `✅ Опубликовано в ${CHANNEL} с кнопкой «${m[1]}».`
      : `⚠️ Не вышло: ${r?.description || 'неизвестная ошибка'}` });
    return new Response('ok');
  }

  // ── Админ: /newgiveaway победителей приз_анализов дней — запускает розыгрыш
  // с явным участием (кнопка «Участвовать» + живая проверка подписки). Отдаёт готовый
  // текст для поста в канал (с диплинком на бота), постить туда — руками, как и промокоды.
  if (text.startsWith('/newgiveaway') && await isAdminUser(env, msg.from)) {
    // Две формы. Старая: «ПОБЕДИТЕЛЕЙ АНАЛИЗОВ ДНЕЙ» — один приз на всех.
    // Новая: «ЛЕСТНИЦА ДНЕЙ», где у каждого места свой приз, например
    // /newgiveaway guide,10,5,1x10 7 — гайд, потом 10, потом 5, потом десять по одному.
    // Хвостовые аргументы отрезаем ДО разбора лестницы: @канал партнёра (коллаб) и
    // nopost — «не публиковать мой текст, хозяин постит сам». Второе нужно, когда пост
    // свёрстан руками с премиум-эмодзи: бот такие эмодзи отправить не может.
    let spec = text;
    let partner = null, noPost = false;
    const mNo = spec.match(/\s+(nopost|безпоста)\s*$/i);
    if (mNo) { noPost = true; spec = spec.slice(0, mNo.index); }
    const mPartner = spec.match(/\s+@([A-Za-z][A-Za-z0-9_]{3,31})\s*$/);
    if (mPartner) { partner = '@' + mPartner[1]; spec = spec.slice(0, mPartner.index); }
    spec = spec.trim();
    const mOld = spec.match(/^\/newgiveaway\s+(\d+)\s+(\d+)\s+(\d+)\s*$/);
    const mNew = spec.match(/^\/newgiveaway\s+([0-9a-zA-Zа-яёx\u0445*,\s]*[a-zA-Zа-яё,][0-9a-zA-Zа-яёx\u0445*,\s]*)\s+(\d+)\s*$/);
    const ladder = mNew ? parseLadder(mNew[1]) : null;
    if (!mOld && !ladder) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text:
        'Формат:\n/newgiveaway ЛЕСТНИЦА ДНЕЙ\n\nЛестница — призы по местам через запятую:\n'
        + '• guide — гайд с ведением\n• gpdf — PDF-гайд без ведения\n• pro — Pro-разбор\n• nft — NFT-подарок (вручаешь сам, бот напомнит кому)\n• число — столько анализов\n• 1x10 — десять мест по одному анализу\n\n'
        + 'Например:\n/newgiveaway guide,gpdf,1x23 7\n\n'
        + 'Хвостом можно добавить:\n• @канал — подписка на канал партнёра вторым условием\n'
        + '• nopost — не публиковать пост, ты постишь свой текст сам\n\n'
        + 'Коллаб целиком:\n/newgiveaway guide,gpdf,1x23 7 @konkuriruem nopost\n\n'
        + 'Старая форма (один приз на всех) тоже работает:\n/newgiveaway 3 5 7' });
      return new Response('ok');
    }
    const days = parseInt(mOld ? mOld[3] : mNew[2], 10);
    const winners = ladder ? ladder.length : parseInt(mOld[1], 10);
    const credits = ladder ? 0 : parseInt(mOld[2], 10);
    // Доступ к каналу партнёра проверяем ДО создания: если бот там не админ, подписку
    // проверить нельзя, и выяснять это после публикации поста — худший момент.
    if (partner) {
      const probe = await tgApi(env, 'getChatMember', { chat_id: partner, user_id: msg.from.id }).catch(() => null);
      if (!probe?.ok) {
        await tgApi(env, 'sendMessage', { chat_id: chat, text:
          `❌ Не могу проверять подписку на ${partner}: ${probe?.description || 'нет ответа'}\n\n`
          + 'Партнёр должен добавить бота в админы канала (права можно не давать). '
          + `Проверить — /checkchannel ${partner}. Розыгрыш не создан.` });
        return new Response('ok');
      }
    }
    const endTs = Date.now() + days * 24 * 60 * 60 * 1000;
    // prizes — подписи для мини-приложения, оно показывает их списком мест.
    const prizes = ladder ? ladder.map((p, i) => `${i + 1} место — ${prizeLabel(p, 'ru')}`) : [];
    const gw = { id: crypto.randomUUID().slice(0, 8), endTs, credits, winners, ladder, prizes, entries: [], partner };
    await saveGiveaway(env, gw);
    const botUsername = env.BOT_USERNAME || 'faceratepay_bot';
    const link = `https://t.me/${botUsername}?start=giveaway`;
    const endDate = fmtDate(endTs, 'ru');
    const prizeLines = ladder ? ladderLines(ladder) : '';
    const subLine = partner
      ? `1. Быть подписанным на этот канал и на ${partner}`
      : '1. Быть подписанным на этот канал';
    const post = ladder
      ? `🎉 РОЗЫГРЫШ!\n\nПризы:\n${prizeLines}\n\nУсловия:\n${subLine}\n2. Нажать «Участвовать» в боте\n\nИтоги подведём ${endDate}, победителей объявим здесь же.\n\n👉 ${link}`
      : `🎉 РОЗЫГРЫШ!\n\nРазыгрываем ${credits} бесплатных анализов лица среди ${winners} победител${winners === 1 ? 'я' : 'ей'}.\n\nУсловия:\n${subLine}\n2. Нажать «Участвовать» в боте\n\nИтоги подведём ${endDate}, победителей объявим здесь же.\n\n👉 ${link}`;
    // Кнопку под постом может поставить только бот — у клиента Telegram такой
    // возможности нет. Поэтому постим сами, а не отдаём текст на копипасту.
    const announced = noPost ? null : await tgApi(env, 'sendMessage', {
      chat_id: CHANNEL, text: post,
      reply_markup: { inline_keyboard: [[{ text: '🙋 Участвовать', url: link }]] },
    });
    if (announced?.ok) {
      gw.postId = announced.result.message_id;
      await saveGiveaway(env, gw);
    }
    await tgApi(env, 'sendMessage', {
      chat_id: chat,
      text: `✅ Розыгрыш запущен: id ${gw.id}, ${winners} ${ladder ? 'мест' : `победител${winners === 1 ? 'я' : 'ей'} по ${credits} анализов`}, итоги ${endDate}.`
        + (partner ? `\n🤝 Вторым условием — подписка на ${partner} (проверка живая, доступ есть).` : '') + '\n\n'
        + (noPost
            ? `✍️ Пост НЕ публиковал — постишь сам.\nСсылка для кнопки или строки «Участвовать»:\n${link}`
            : announced?.ok
            ? `📣 Пост с кнопкой «Участвовать» опубликован в ${CHANNEL}.`
            : `⚠️ В канал не ушло: ${announced?.description || 'неизвестная ошибка'}. Вот текст, опубликуй руками и повесь кнопку на ${link} через /post:\n\n---\n${post}\n---`)
        + `\n\nПо истечении срока розыгрыш подведётся сам (проверка раз в час) и итоги с победителями тоже уйдут в канал. Разыграть раньше — /drawgiveaway.`,
    });
    return new Response('ok');
  }

  // ── Админ: /gwnote ТЕКСТ — дописать к экрану розыгрыша призы, которые выдаёт не бот
  // (флакон партнёра, скидка в его магазине). Отдельной командой, а не аргументом
  // /newgiveaway: там текст с пробелами и эмодзи не разобрать регуляркой.
  if (text.startsWith('/gwnote') && await isAdminUser(env, msg.from)) {
    const note = text.slice('/gwnote'.length).trim().slice(0, 300);
    const gw = await getGiveaway(env);
    if (!gw) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text: 'Активного розыгрыша нет — сначала /newgiveaway.' });
      return new Response('ok');
    }
    if (!note) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text:
        'Формат: /gwnote ТЕКСТ\n\nПример:\n/gwnote 🎁 От @konkuriruem: 1 место — флакон Bois Impérial (10 000 ₽), 2 место — скидка 50%\n\nЧтобы убрать: /gwnote -' });
      return new Response('ok');
    }
    gw.note = note === '-' ? '' : note;
    await saveGiveaway(env, gw);
    await tgApi(env, 'sendMessage', { chat_id: chat,
      text: 'Готово, вот что теперь видит человек:\n\n---\n' + gwActiveText(gw, BL.ru, 'ru') + '\n---' });
    return new Response('ok');
  }

  // ── Админ: /drawgiveaway — досрочно разыграть вручную (обычно не нужно: розыгрыш
  // сам подводит итоги по истечении срока, см. checkGiveawayDraw()/scheduled()).
  if (text.startsWith('/drawgiveaway') && await isAdminUser(env, msg.from)) {
    const r = await runGiveawayDraw(env);
    if (!r.ok) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text: r.reason === 'empty' ? 'Участников не было, розыгрыш закрыт без победителей.' : 'Активного розыгрыша нет.' });
      return new Response('ok');
    }
    await tgApi(env, 'sendMessage', {
      chat_id: chat,
      text: `✅ Разыграно среди ${r.totalEntries} участников, победителей: ${r.picked.length}.${r.unsubSkipped ? ` (пропущено ${r.unsubSkipped} — отписались)` : ''}${gwManualTodo(r)}\n\n`
        + (r.posted ? `📣 Итоги опубликованы в ${CHANNEL}.` : `⚠️ В канал не ушло: ${r.postErr}. Текст для ручной публикации:\n\n---\n${giveawayResultsPost(r)}\n---`),
    });
    return new Response('ok');
  }

  // ── Админ: /broadcast ТЕКСТ — разослать сообщение всем известным пользователям бота
  // (собираем tgid из всех KV-следов: user:, orders:, unlim:, credits:, qw:, lang:).
  if (text.startsWith('/broadcast') && await isAdminUser(env, msg.from)) {
    const body = text.slice('/broadcast'.length).trim();
    if (!body) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text: 'Формат:\n/broadcast ТЕКСТ СООБЩЕНИЯ' });
      return new Response('ok');
    }
    await tgApi(env, 'sendMessage', { chat_id: chat, text: '⏳ Собираю список пользователей и рассылаю...' });
    const ids = await collectAllUserIds(env);
    let sent = 0, failed = 0;
    for (const id of ids) {
      try {
        await tgApi(env, 'sendMessage', { chat_id: id, text: body });
        sent++;
      } catch { failed++; }
      await new Promise((r) => setTimeout(r, 40)); // мягкий троттлинг под лимиты Telegram
    }
    await tgApi(env, 'sendMessage', { chat_id: chat, text: `✅ Рассылка завершена: всего ${ids.length}, отправлено ${sent}, не доставлено ${failed} (заблокировали бота и т.п.).` });
    return new Response('ok');
  }



  // ── Админ: /unameseed — прогнать наполнение указателя ников прямо сейчас ──
  // Крон делает то же самое раз в час, но когда идёт раздача призов, ждать час глупо.
  if (text.startsWith('/unameseed') && await isAdminUser(env, msg.from)) {
    // Перебор десятков тысяч сессий не укладывается в срок ответа на вебхук: Telegram
    // не дожидается, считает доставку неудачной и шлёт тот же апдейт снова — отсюда
    // пачка одинаковых «Собираю ники...» без результата. Поэтому отвечаем сразу, а
    // работу уносим в waitUntil и присылаем отчёт отдельным сообщением.
    const job = (async () => {
      let r, err = '';
      // Без своего try падение внутри фоновой задачи не видно ВООБЩЕ: отчёт просто
      // не приходит, и выглядит это как «команда молчит».
      try { r = await unameSeed(env, 3000); } catch (e) { err = String(e && e.message || e); }
      await tgApi(env, 'sendMessage', { chat_id: chat, parse_mode: 'HTML',
        text: err
          ? `⚠️ <b>Сбор ников упал</b>\n\n<code>${escHtml(err.slice(0, 300))}</code>\n\nПройденное не потеряно — запусти команду снова.`
          : `🔎 <b>Указатель ников</b>\n\nПросмотрено сессий: ${r.scanned}\nДобавлено ников: ${r.added}\n`
            + (r.done ? '✅ Готово, все сессии перебраны.' : '⏳ Ещё не всё — запусти команду снова (прогресс сохранён).') })
        .catch(() => {});
    })();
    if (ctx) ctx.waitUntil(job);
    await tgApi(env, 'sendMessage', { chat_id: chat,
      text: '⏳ Собираю ники из сессий. Отчёт пришлю следующим сообщением — это занимает до минуты, команду повторять не нужно.' });
    if (!ctx) await job;
    return new Response('ok');
  }
  // ── Админ: /spends ID — последние списания человека (журнал spendlog:, с 11.12) ──
  if (text.startsWith('/spends') && await isAdminUser(env, msg.from)) {
    const id = (text.split(/\s+/)[1] || '').trim();
    const uid = /^\d{5,}$/.test(id) ? id : await resolveUsername(env, id);
    const say = async (t) => { await tgApi(env, 'sendMessage', { chat_id: msg.chat.id, text: t }); return new Response('ok'); };
    if (!uid) return say('Формат: /spends ID или /spends @ник');
    const list = await getList(env, `spendlog:${uid}`);
    const KIND = { report: 'разбор', teaser: 'бесплатный', duel: 'дуэль', measure: 'замер', pro: 'Pro' };
    const MODE = { paid: 'кредиты', free: 'бесплатный', unlim: 'безлимит', holder: 'холдер', pro: 'Pro-кредит', measure: 'замер' };
    const fmt = (e) => new Date(e.ts + 3 * 3600e3).toISOString().slice(5, 16).replace('T', ' ').replace(/^(\d\d)-(\d\d)/, '$2.$1')
      + ` ${KIND[e.kind] || e.kind} · ${MODE[e.mode] || e.mode}${e.cost ? ` −${e.cost}` : ''}${e.cached ? ' · повтор фото' : ''}${e.cashback ? ' · +кешбэк' : ''} · ост. ${e.left}`;
    const [cr, sp] = await Promise.all([env.RATE_LIMIT.get(`credits:${uid}`), env.RATE_LIMIT.get(`spent:${uid}`)]);
    return say(`Списания ${uid} (МСК, новые сверху), кредитов ${cr || 0}, потрачено всего ${sp || 0}:\n`
      + (list.length ? list.map(fmt).join('\n') : 'журнал пуст — списаний после 11.12 не было'));
  }

  // ── Админ: /grantuser N @user1 @user2 ... | текст — начислить анализы по @никам ──
  // Для конкурсов в канале: у нас есть ники участников, а tgid нет, и /testgrant просит
  // именно tgid. Telegram id по @нику обычного человека НЕ отдаёт (getChat умеет только
  // каналы и супергруппы — проверено 03.10 на 12 никах, не нашёлся ни один), поэтому
  // резолвим по своему указателю uname: (см. rememberUsername/resolveUsername).
  // Кого в указателе нет — перечисляем в отчёте, молча терять человека нельзя.
  if (text.startsWith('/grantuser') && await isAdminUser(env, msg.from)) {
    const [head, tail] = text.slice(10).split('|');
    const parts = (head || '').trim().split(/\s+/).filter(Boolean);
    const n = parseInt(parts[0], 10);
    const names = parts.slice(1).map((s) => s.replace(/^@/, '').trim()).filter(Boolean);
    const note = (tail || '').trim();
    if (!n || n < 1 || n > 50 || !names.length) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text:
        'Начислить анализы по никам:\n\n/grantuser КОЛИЧЕСТВО @ник @ник ... | текст сообщения\n\n'
        + 'Например:\n/grantuser 1 @vasya @petya | Твой рейт совпал с нашим — держи анализ.\n\n'
        + 'Вместо ника можно указать Telegram id — он работает всегда:\n/grantuser 5 8557802390 | Спасибо за покупку!\n\n'
        + 'Текст необязателен. Ник ищется в нашем указателе: он заполняется, когда человек\n'
        + 'пишет любому нашему боту или входит на сайте. Telegram id по @нику не отдаёт.' });
      return new Response('ok');
    }
    const ok = [], fail = [];
    for (const name of names.slice(0, 50)) {
      const uid = /^\d{5,}$/.test(name) ? name : await resolveUsername(env, name);
      if (!uid) { fail.push(name); continue; }
      const cur = parseInt(await env.RATE_LIMIT.get(`credits:${uid}`) || '0', 10);
      await env.RATE_LIMIT.put(`credits:${uid}`, String(cur + n));
      const L = await userLang(env, uid);
      const word = L === 'ru'
        ? `🎁 <b>Тебе начислено анализов: ${n}</b>`
        : `🎁 <b>Analyses added: ${n}</b>`;
      const where = L === 'ru'
        ? 'Открывай facerate.ru — они уже на счету.'
        : 'Open facerate.ru — already on your balance.';
      const r = await tgApi(env, 'sendMessage', { chat_id: uid, parse_mode: 'HTML',
        text: `${word}\n\n${note ? escHtml(note) + '\n\n' : ''}${where}` }).catch(() => ({ ok: false }));
      // Начисление уже прошло — если сообщение не доставилось, это не повод его откатывать,
      // но в отчёте это должно быть видно.
      ok.push(name + (r?.ok ? '' : ' (начислено, сообщение не доставлено)'));
    }
    await tgApi(env, 'sendMessage', { chat_id: chat, parse_mode: 'HTML',
      text: `🎁 <b>Начислено по ${n} анализ(а)</b>\n\n`
          + (ok.length ? `✅ ${ok.length}: ${escHtml(ok.join(', '))}\n\n` : '')
          + (fail.length ? `⚠️ не найдены (${fail.length}): ${escHtml(fail.join(', '))}\n`
             + '<i>Этих ников нет в нашем указателе. Telegram не умеет отдавать id по @нику обычного человека, поэтому ник появляется у нас только после того, как человек написал любому нашему боту или вошёл на сайте. Попроси их написать боту что угодно и повтори команду.</i>' : '')
          + '\n<i>В translog не пишется, выручку не портит.</i>' });
    return new Response('ok');
  }

  // ── Админ: /lavaproducts — список офферов Lava.top (id + название + динамическая цена?)
  // и текущий LAVA_OFFER_IDS, чтобы найти offerId под новый тариф без похода в их API руками.
  // Проверка чужого канала перед коллабом: видит ли наш бот, кто на него подписан.
  // Telegram гарантирует ответ getChatMember про ДРУГОГО пользователя только админу чата,
  // поэтому партнёр обязан выдать боту админку (права можно не давать никакие).
  // Узнать это надо ДО публикации поста, а не когда участники начнут жаловаться.
  if (text.startsWith('/checkchannel') && await isAdminUser(env, msg.from)) {
    const target = text.split(/\s+/)[1];
    if (!target) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text: 'Формат: /checkchannel @канал' });
      return new Response('ok');
    }
    const botId = String(env.TG_BOT_TOKEN || '').split(':')[0];
    const info = await tgApi(env, 'getChat', { chat_id: target });
    const me = botId ? await tgApi(env, 'getChatMember', { chat_id: target, user_id: botId }) : null;
    // Пробная проверка подписки живого человека — ровно то, что бот будет делать в розыгрыше.
    const probe = await tgApi(env, 'getChatMember', { chat_id: target, user_id: msg.from.id });
    const title = info?.ok ? (info.result.title || target) : target;
    const myStatus = me?.ok ? me.result.status : `нет доступа (${me?.description || '—'})`;
    const canSee = probe?.ok;
    let t = `🔎 <b>${escHtml(String(title))}</b>\n\n`
      + `Канал виден боту: ${info?.ok ? 'да' : 'нет — ' + escHtml(String(info?.description || '?'))}\n`
      + `Бот в канале: ${escHtml(String(myStatus))}\n`
      + `Подписку людей видно: ${canSee ? 'да' : 'нет — ' + escHtml(String(probe?.description || '?'))}\n\n`;
    t += canSee
      ? '✅ Можно ставить подписку на этот канал условием розыгрыша.'
      : '❌ Пока нельзя. Партнёр должен добавить бота в админы канала (галочки прав можно не ставить).';
    await tgApi(env, 'sendMessage', { chat_id: chat, text: t, parse_mode: 'HTML' });
    return new Response('ok');
  }

  if (text.startsWith('/weekpost') && await isAdminUser(env, msg.from)) {
    const why = await weekPostDraft(env);
    if (why) await tgApi(env, 'sendMessage', { chat_id: chat, text: why });
    return new Response('ok');
  }
  if (/^\/chdraft\s+(poll|term)\b/.test(text) && await isAdminUser(env, msg.from)) {
    await chBankDraft(env, text.split(/\s+/)[1]);
    return new Response('ok');
  }
  if (text.startsWith('/goclicks') && await isAdminUser(env, msg.from)) {
    const id = (text.split(/\s+/)[1] || '').trim();
    await tgApi(env, 'sendMessage', { chat_id: chat, text: id ? `Клики по ${id}: ${await env.RATE_LIMIT.get(`bc:clk:${id}`) || 0}` : 'Формат: /goclicks ID' });
    return new Response('ok');
  }
  if (text.startsWith('/funnel') && await isAdminUser(env, msg.from)) {
    const days = Math.min(Math.max(parseInt(text.split(/\s+/)[1], 10) || 7, 1), 90);
    await tgApi(env, 'sendMessage', { chat_id: chat, text: await funnelText(env, days) });
    return new Response('ok');
  }

  if ((text === '/digest' || text.startsWith('/digest@')) && await isAdminUser(env, msg.from)) {
    await tgApi(env, 'sendMessage', { chat_id: chat, text: await digestText(env, true) });
    return new Response('ok');
  }

  if (text === '/priceab' && await isAdminUser(env, msg.from) && msg.chat.type === 'private') {
    await tgApi(env, 'sendMessage', { chat_id: chat, text: await priceReport(env) });
    return new Response('ok');
  }

  if ((text === '/or'  || text.startsWith('/or ') || text.startsWith('/or@')) && await isAdminUser(env, msg.from)) {
    await tgApi(env, 'sendMessage', { chat_id: chat, text: await orText(env) });
    return new Response('ok');
  }

  if (text.startsWith('/lavaproducts') && await isAdminUser(env, msg.from)) {
    if (!env.LAVA_API_KEY) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text: 'LAVA_API_KEY не настроен.' });
      return new Response('ok');
    }
    const r = await fetch('https://gate.lava.top/api/v2/products?feedVisibility=ALL', {
      headers: { 'X-Api-Key': env.LAVA_API_KEY },
    }).then(x => x.json()).catch(e => ({ error: e.message }));
    let t = `🔑 Текущий LAVA_OFFER_IDS:\n<code>${env.LAVA_OFFER_IDS || '(пусто)'}</code>\n\n📦 Каталог Lava.top:\n`;
    for (const item of r?.items || []) {
      t += `\n<b>${item.title || item.name || '(без названия)'}</b> (product: <code>${item.id}</code>, dynamic: ${item.isDynamicPrice ? 'да' : 'нет'})\n`;
      for (const offer of item.offers || []) {
        const price = (offer.prices || []).find(p => p.currency === 'RUB');
        t += `  • offer: <code>${offer.id}</code>${offer.name ? ' — ' + offer.name : ''}${price ? ` (${price.amount}₽)` : ''}\n`;
      }
    }
    if (!r?.items?.length) t += r?.error ? `Ошибка: ${r.error}` : '(пусто)';
    await tgApi(env, 'sendMessage', { chat_id: chat, text: t.slice(0, 4000), parse_mode: 'HTML' });
    return new Response('ok');
  }

  // ── Админ: /cashbackbackfill — разовая ручная выдача кешбэка (14.07.2026) тем, кто
  // уже потратил 3+ платных кредита ДО того, как появилась автоматическая механика
  // кешбэка. Список и суммы посчитаны один раз вручную (orders: минус текущий баланс
  // credits:), захардкожены ниже — это не рекуррентная механика, просто разовый жест.
  // Идемпотентно по cashbackBackfillDone:tgid — безопасно запускать повторно.
  if (text.startsWith('/cashbackbackfill') && await isAdminUser(env, msg.from)) {
    const BACKFILL = { '1163642139': 2, '1839159272': 2, '753733837': 2, '8552442679': 2 };
    await tgApi(env, 'sendMessage', { chat_id: chat, text: '⏳ Выдаю кешбэк и рассылаю уведомления...' });
    let granted = 0, skipped = 0;
    for (const [buyerId, amount] of Object.entries(BACKFILL)) {
      if (await env.RATE_LIMIT.get(`cashbackBackfillDone:${buyerId}`)) { skipped++; continue; }
      await env.RATE_LIMIT.put(`cashbackBackfillDone:${buyerId}`, '1', { expirationTtl: 60 * 60 * 24 * 365 });
      const cur = parseInt(await env.RATE_LIMIT.get(`credits:${buyerId}`) || '0', 10);
      await env.RATE_LIMIT.put(`credits:${buyerId}`, String(cur + amount));
      const L = await userLang(env, buyerId);
      const msgText = L === 'ru'
        ? `🖤 Спасибо, что вы с нами!\n\nМы запустили кешбэк — теперь каждые 3 потраченных анализа возвращают +1 анализ автоматически. Вы уже успели потратить достаточно кредитов ДО того, как эта механика появилась — поэтому дарим вам ${amount} анализ${amount === 1 ? '' : 'а'} в знак благодарности за доверие.\n\nОн уже зачислен на ваш аккаунт — можно использовать прямо сейчас.\n\nAscend & Forget 🖤`
        : `🖤 Thank you for being with us!\n\nWe just launched cashback — every 3 spent analyses now return +1 analysis automatically. You'd already spent enough credits BEFORE this feature existed — so here's ${amount} analysis${amount === 1 ? '' : 'es'} on us, as a thank-you.\n\nAlready added to your account — ready to use right now.\n\nAscend & Forget 🖤`;
      await tgApi(env, 'sendMessage', { chat_id: buyerId, text: msgText });
      granted++;
    }
    await tgApi(env, 'sendMessage', { chat_id: chat, text: `✅ Готово: начислено ${granted}, пропущено (уже обработаны раньше) ${skipped}.` });
    return new Response('ok');
  }

  // ── Админ: /grantpastbuyers — разовая раздача скидки 20% всем, кто хоть раз покупал,
  // + уведомление им в личку. Не плюсуется поверх уже висящей скидки (промокод/рефералка).
  // Идемпотентно по courtesyNotified — безопасно запускать повторно, каждый покупатель
  // получает уведомление только один раз, даже если команду до этого уже вызывали.
  if (text.startsWith('/grantpastbuyers') && await isAdminUser(env, msg.from)) {
    await tgApi(env, 'sendMessage', { chat_id: chat, text: '⏳ Раздаю скидку прошлым покупателям и рассылаю уведомления...' });
    let granted = 0, notified = 0, skipped = 0, cursor;
    do {
      const page = await env.RATE_LIMIT.list({ prefix: 'orders:', cursor });
      for (const k of page.keys) {
        const buyerId = k.name.slice('orders:'.length);
        if (await env.RATE_LIMIT.get(`courtesyNotified:${buyerId}`)) continue; // уже обработан в прошлый запуск
        await env.RATE_LIMIT.put(`courtesyNotified:${buyerId}`, '1', { expirationTtl: 60 * 60 * 24 * 365 });
        const justGranted = await grantFirstPurchaseBonus(env, buyerId);
        if (justGranted) granted++;
        const curDisc = justGranted ? String(FIRST_BUY_DISCOUNT_PCT) : await env.RATE_LIMIT.get(`pendingDiscount:${buyerId}`);
        if (curDisc === String(FIRST_BUY_DISCOUNT_PCT)) {
          const bl = BL[await userLang(env, buyerId)];
          await tgApi(env, 'sendMessage', { chat_id: buyerId, text: bl.pastBuyerBonus(FIRST_BUY_DISCOUNT_PCT), parse_mode: 'HTML' });
          notified++;
        } else {
          skipped++; // уже есть своя скидка другого размера — не трогаем и не пишем про несуществующий бонус
        }
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    await tgApi(env, 'sendMessage', { chat_id: chat, text: `✅ Готово: скидка выдана ${granted} покупателям, уведомлено ${notified}, пропущено ${skipped} (у них уже была своя скидка другого размера).` });
    return new Response('ok');
  }

  // ── Ожидание промокода (после кнопки 🎁) ──
  const waiting = await env.RATE_LIMIT.get(`pmstate:${tgid}`);
  if (waiting) {
    await env.RATE_LIMIT.delete(`pmstate:${tgid}`);
    await redeemPromo(env, chat, tgid, text.toUpperCase(), L, msg.from);
    return new Response('ok');
  }

  await tgApi(env, 'sendMessage', { chat_id: chat, text: b.menu, reply_markup: menuKb(L) });
  return new Response('ok');
}

async function handleCallback(env, cq) {
  if ((cq.data || '').startsWith('wk:')) return await progressCallback(env, cq);
  if (/^ch(pub|skip):/.test(cq.data || '') && (isAdminId(env, cq.from.id) || await isAdminUser(env, cq.from))) {
    await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
    await chDraftCallback(env, cq);
    return new Response('ok');
  }
  const chat = cq.message.chat.id, tgid = cq.from.id, data = cq.data || '';
  const mid = cq.message.message_id;
  const reply = (text, kb, extra) => editOrSend((m, bd) => tgApi(env, m, bd), chat, mid, text, kb, extra);
  await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
  let L = await userLang(env, tgid);

  // Отказ от писем. Касается ВСЕХ рассылок, а не только той, из которой нажали: человек
  // просит не писать ему, а не «не писать мне про это». Без TTL — отказ бессрочный.
  // Это не вежливость, а защита бота: альтернатива кнопке — жалоба на спам, а через
  // этого бота идут все платежи.
  if (data === 'nomail') {
    await env.RATE_LIMIT.put(`nomail:${tgid}`, '1');
    await wbDrop(env, tgid).catch(() => {});
    await trackTouch(env, tgid, { remove: true }).catch(() => {});
    await tgApi(env, 'sendMessage', { chat_id: chat, text: BL[L].wbStopped });
    return;
  }

  // Переключение языка
  if (data === 'lang:ru' || data === 'lang:en') {
    L = data.slice(5);
    await env.RATE_LIMIT.put(`lang:${tgid}`, L);
    await reply(BL[L].langSet, menuKb(L));
    return;
  }
  const b = BL[L];

  if (data === 'menu') {
    await reply(b.menu, menuKb(L));
  } else if (data === 'status') {
    const credits = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
    const unlim = parseInt(await env.RATE_LIMIT.get(`unlim:${tgid}`) || '0', 10);
    const sub = await isSubscribed(env, tgid, true);
    const buyerFlag = await isBuyer(env, tgid);
    const freeAvail = sub && await freeQuotaAvailable(env, tgid, buyerFlag);
    let t = b.statusHead;
    if (unlim > Date.now()) t += b.statusUnlim(fmtDate(unlim, L));
    t += b.statusCredits(credits);
    t += sub ? b.statusSub(freeAvail ? 1 : 0) : b.statusNoSub;
    t += await faceStatusLine(env, tgid, L);
    await reply(t, menuKb(L), { parse_mode: 'HTML' });
  } else if (data === 'guide') {
    await reply(b.guideAbout, guideKb(L, env, await buyerDiscountPct(env, tgid, 'guide')), { parse_mode: 'HTML' });
  } else if (data === 'shop') {
    // Шаг 1: выбор способа оплаты.
    await reply(b.payPick, methodKb(L, env));
  } else if (data.startsWith('mth:')) {
    // Шаг 2: тарифы под выбранный способ.
    const method = data.slice(4);
    const { listPct, creditPct: { p1: singlePct, p5: fivePct } } = await creditQuote(env, tgid);
    const guideDiscPct = await buyerDiscountPct(env, tgid, 'guide');
    await reply(b.shopTitle, packsKb(method, L, listPct, guideDiscPct, singlePct, fivePct));
  } else if (data.startsWith('pay:')) {
    // Шаг 2: выставление счёта выбранным способом.
    const [, packId, method, expected] = data.split(':');
    const pack = PACKS[packId];
    if (!pack) return;
    const discPct = await buyerDiscountPct(env, tgid, packId);
    if ((packId === 'p1' || packId === 'p5') && Number(expected) !== invoiceAmount(pack, method, discPct)) {
      const { creditPct, listPct } = await creditQuote(env, tgid);
      await reply(L === 'ru' ? 'Проверь актуальные цены и выбери тариф.' : 'Check current prices and choose a plan.',
        packsKb(method, L, listPct, await buyerDiscountPct(env, tgid, 'guide'), creditPct.p1, creditPct.p5));
      return;
    }
    // Скидку больше НЕ гасим здесь — раньше она пропадала уже при выставлении счёта, даже
    // если человек его не оплатил (просто посмотрел цену ещё раз). Теперь гасится только
    // после РЕАЛЬНОЙ успешной оплаты (handlePayment/lavaWebhook/cryptoWebhook), см. там.
    if (method === 'crypto') {
      const d = await createCryptoInvoice(env, tgid, packId, L, discPct);
      if (d.ok) await reply(b.payPick, { inline_keyboard: [[{ text: b.cryptoBtn, url: d.link }]] });
      else await reply(b.invoiceFail(d.error || ''), menuKb(L));
    } else if (method === 'rub' && lavaConfigured(env)) {
      const d = await createLavaInvoice(env, tgid, packId, L, discPct, false);
      if (d.ok) await reply(b.payPick, { inline_keyboard: [[{ text: b.payCard, url: d.link }]] });
      else await reply(b.invoiceFail(d.error || ''), menuKb(L));
    } else if (method === 'sbp' && lavaConfigured(env)) {
      const d = await createLavaInvoice(env, tgid, packId, L, discPct, true);
      if (d.ok) await reply(b.payPick, { inline_keyboard: [[{ text: b.paySbpBtn, url: d.link }]] });
      else await reply(b.invoiceFail(d.error || ''), menuKb(L));
    } else {
      const inv = {
        chat_id: chat,
        title: `FaceRate: ${packLabel(pack, L)}`,
        description: pack.type === 'sub' ? b.subDesc : b.packDesc(packLabel(pack, L)),
        payload: JSON.stringify({ tgid, pack: packId }),
        currency: 'XTR',
        prices: [{ label: packLabel(pack, L), amount: applyDiscount(pack.stars, discPct) }],
      };
      if (method === 'rub') {
        inv.currency = 'RUB';
        inv.provider_token = env.YUKASSA_PROVIDER_TOKEN;
        inv.prices = [{ label: packLabel(pack, L), amount: applyDiscount(pack.rub, discPct) * 100 }];
      } else if (pack.type === 'sub') {
        inv.subscription_period = pack.period;
      }
      // sendInvoice — отдельное системное сообщение Telegram, его нельзя "починить в то же" — но
      // старое сообщение с тарифами больше не нужно, поэтому просто убираем с него кнопки.
      await tgApi(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: { inline_keyboard: [] } });
      const r = await tgApi(env, 'sendInvoice', inv);
      if (!r.ok) await tgApi(env, 'sendMessage', { chat_id: chat, text: b.invoiceFail(r.description || ''), reply_markup: menuKb(L) });
    }
  } else if (data === 'orders') {
    await reply(await ordersText(env, tgid, L), { inline_keyboard: [[{ text: b.kbBack, callback_data: 'menu' }]] }, { parse_mode: 'HTML' });
  } else if (data === 'promo') {
    await env.RATE_LIMIT.put(`pmstate:${tgid}`, '1', { expirationTtl: 300 });
    await reply(b.promoAsk, { inline_keyboard: [[{ text: b.kbBack, callback_data: 'menu' }]] });
  } else if (data === 'myref') {
    await reply(await myPersonalRefText(env, tgid, L), { inline_keyboard: [[{ text: b.kbBack, callback_data: 'menu' }]] });
  } else if (data === 'face') {
    const sc = await faceScreen(env, tgid, L);
    await reply(sc.text, sc.kb, { parse_mode: 'HTML' });
  } else if (data === 'facetasks') {
    const sc = await faceTasksScreen(env, tgid, L);
    await reply(sc.text, sc.kb, { parse_mode: 'HTML' });
  } else if (data.startsWith('faceclaim:')) {
    const msg = await faceClaim(env, tgid, data.slice(10), L, cq.from);
    const sc = await faceTasksScreen(env, tgid, L);
    await reply(msg + '\n\n' + sc.text, sc.kb, { parse_mode: 'HTML' });
  } else if (data === 'mysub') {
    const unlim = parseInt(await env.RATE_LIMIT.get(`unlim:${tgid}`) || '0', 10);
    const isRec = await env.RATE_LIMIT.get(`subrec:${tgid}`);
    let t;
    if (unlim > Date.now()) {
      t = b.mysubActive(fmtDate(unlim, L));
      t += isRec === '1' ? b.mysubRec : b.mysubNoRec;
    } else {
      t = b.mysubNone;
    }
    const kb = { inline_keyboard: [] };
    if (isRec === '1') kb.inline_keyboard.push([{ text: b.kbUnsub, callback_data: 'unsub' }]);
    kb.inline_keyboard.push([{ text: b.kbBack, callback_data: 'menu' }]);
    await reply(t, kb);
  } else if (data === 'unsub') {
    const chg = await env.RATE_LIMIT.get(`subchg:${tgid}`);
    if (chg) {
      const r = await tgApi(env, 'editUserStarSubscription', { user_id: tgid, telegram_payment_charge_id: chg, is_canceled: true });
      if (r.ok) {
        await env.RATE_LIMIT.put(`subrec:${tgid}`, '0');
        await reply(b.unsubOk, menuKb(L));
      } else {
        await reply(b.unsubFail(r.description || ''), menuKb(L));
      }
    } else {
      await reply(b.unsubNone, menuKb(L));
    }
  } else if (data === 'free' || data === 'free:check') {
    // Бесплатный отрывок гайда (глава про мифы) за подписку на канал.
    // Проверяем живьём, а не из кэша: иначе после «Я подписался» отрывок
    // пришлось бы ждать до пяти минут, пока протухнет запись.
    if (await isSubscribed(env, tgid, true)) {
      if (env.EXCERPT_FILE_ID) {
        // Одним сообщением: отдельный текст вслед за документом обгонял его,
        // и предложение купить приходило раньше самого файла.
        await tgApi(env, 'sendDocument', {
          chat_id: chat, document: env.EXCERPT_FILE_ID,
          caption: b.freeOkCaption + '\n\n' + b.freeUpsell,
          reply_markup: guideKb(L, env, await buyerDiscountPct(env, tgid, 'guide')),
        }).catch(() => {});
      } else {
        await reply(b.freeSoon, menuKb(L));
      }
    } else {
      await reply(b.freeNeedSub, { inline_keyboard: [
        [{ text: b.kbChannel, url: 'https://t.me/wwwfacerateru' }],
        [{ text: b.kbFreeCheck, callback_data: 'free:check' }],
        [{ text: b.kbBack, callback_data: 'menu' }],
      ]});
    }
  } else if (data === 'gw') {
    const gw = await getGiveaway(env);
    if (gw && gw.endTs > Date.now()) {
      await reply(
        gwActiveText(gw, b, L),
        { inline_keyboard: [[{ text: b.kbGwOpen, web_app: { url: 'https://facerate.ru/giveaway.html?v=1' } }], [{ text: b.kbGwJoin, callback_data: 'gw:join' }], [{ text: b.kbChannel, url: 'https://t.me/wwwfacerateru' }], [{ text: b.kbBack, callback_data: 'menu' }]] },
      );
    } else {
      await reply(
        b.gw,
        { inline_keyboard: [[{ text: b.kbChannel, url: 'https://t.me/wwwfacerateru' }], [{ text: b.kbBack, callback_data: 'menu' }]] },
      );
    }
  } else if (data === 'gw:join') {
    const gw = await getGiveaway(env);
    if (!gw || gw.endTs <= Date.now()) {
      await reply(b.gwNone, { inline_keyboard: [[{ text: b.kbChannel, url: 'https://t.me/wwwfacerateru' }], [{ text: b.kbBack, callback_data: 'menu' }]] });
      return;
    }
    if (gw.entries.includes(tgid)) {
      await reply(b.gwAlready(gw.entries.length), { inline_keyboard: [[{ text: b.kbBack, callback_data: 'menu' }]] });
      return;
    }
    const subscribed = await isSubscribed(env, tgid, true);
    if (!subscribed) {
      await reply(b.gwNeedSub, { inline_keyboard: [[{ text: b.kbChannel, url: 'https://t.me/wwwfacerateru' }], [{ text: b.kbGwJoin, callback_data: 'gw:join' }], [{ text: b.kbBack, callback_data: 'menu' }]] });
      return;
    }
    // Коллаб: второе условие — канал партнёра. Говорим ИМЕННО какого не хватает и
    // даём кнопку прямо на него, иначе человек жмёт «Участвовать» по кругу.
    if (!(await partnerSubscribed(env, gw, tgid))) {
      const url = 'https://t.me/' + String(gw.partner).replace(/^@/, '');
      await reply(
        L === 'en'
          ? `❌ This giveaway also needs a subscription to ${gw.partner}. Subscribe and tap the button again.`
          : `❌ В этом розыгрыше нужна ещё подписка на ${gw.partner}. Подпишись и нажми кнопку ещё раз.`,
        { inline_keyboard: [[{ text: (L === 'en' ? 'Open ' : 'Открыть ') + gw.partner, url }], [{ text: b.kbGwJoin, callback_data: 'gw:join' }], [{ text: b.kbBack, callback_data: 'menu' }]] });
      return;
    }
    gw.entries.push(tgid);
    await saveGiveaway(env, gw);
    await reply(b.gwJoined(gw.entries.length), { inline_keyboard: [[{ text: b.kbBack, callback_data: 'menu' }]] });
  }
}

async function logPromoRedeem(env, code, u) {
  try {
    const list = await getList(env, 'promolog');
    list.unshift({ code, tgid: u?.id, username: u?.username || '', name: u?.first_name || '', ts: Date.now() });
    await putList(env, 'promolog', list.slice(0, 80));
  } catch { /* лог не должен ронять активацию промокода */ }
}

async function redeemPromo(env, chat, tgid, code, L, u) {
  const b = BL[L || 'en'];
  if (!/^[A-Z0-9_-]{2,32}$/.test(code)) {
    await tgApi(env, 'sendMessage', { chat_id: chat, text: b.promoBad, reply_markup: menuKb(L) });
    return;
  }
  const raw = await env.RATE_LIMIT.get(`promo:${code}`);
  if (!raw) {
    await tgApi(env, 'sendMessage', { chat_id: chat, text: b.promoNo, reply_markup: menuKb(L) });
    return;
  }
  // Один промокод — один раз в руки.
  if (await env.RATE_LIMIT.get(`promoused:${code}:${tgid}`)) {
    await tgApi(env, 'sendMessage', { chat_id: chat, text: b.promoUsed, reply_markup: menuKb(L) });
    return;
  }
  const promo = JSON.parse(raw);
  if (promo.uses <= 0) {
    await tgApi(env, 'sendMessage', { chat_id: chat, text: b.promoOut, reply_markup: menuKb(L) });
    return;
  }
  promo.uses -= 1;
  await env.RATE_LIMIT.put(`promo:${code}`, JSON.stringify(promo), { expirationTtl: 60 * 60 * 24 * 90 });
  await env.RATE_LIMIT.put(`promoused:${code}:${tgid}`, '1', { expirationTtl: 60 * 60 * 24 * 90 });
  await logPromoRedeem(env, code, u);

  if (promo.mediaPct != null) {
    // Медиа-промо: полностью отдельная сущность от ref:-системы (см. trackMediaPromoPurchase).
    // НЕ трогает refby/pendingRefCode — если человек до этого пришёл по чьей-то реф-ссылке,
    // она перебивается медиа-промокодом на эту одну покупку, а не суммируется с ней.
    await env.RATE_LIMIT.put(`pendingMediaPromo:${tgid}`, code, { expirationTtl: 60 * 60 * 24 });
    if (promo.discount > 0) {
      await env.RATE_LIMIT.put(`pendingDiscount:${tgid}`, String(promo.discount), { expirationTtl: 60 * 60 * 24 });
    }
    await tgApi(env, 'sendMessage', { chat_id: chat, text: b.promoOkMedia(promo.discount || 0), reply_markup: menuKb(L) });
    return;
  }
  let grant;
  if (promo.pack) {
    // Тем же grantPack, что и оплата: у гайда пять шагов выдачи (флаг, анализы, дата
    // старта, список рассылки, файл), и копия логики половину из них забудет.
    const pack = PACKS[promo.pack];
    if (!pack) {
      await tgApi(env, 'sendMessage', { chat_id: chat, text: b.promoNo, reply_markup: menuKb(L) });
      return;
    }
    // grantPack возвращает текст о выданном (а файл гайда шлёт сам) — показываем его
    // человеку тем же сообщением, что и у остальных промокодов.
    grant = await grantPack(env, tgid, pack, L, null) || packLabel(pack, L);
    await tgApi(env, 'sendMessage', { chat_id: chat, text: b.promoOk(grant), reply_markup: menuKb(L) });
    return;
  }
  if (promo.discount) {
    // Скидка не начисляется сразу — применяется к следующей оплате в течение 24ч.
    await env.RATE_LIMIT.put(`pendingDiscount:${tgid}`, String(promo.discount), { expirationTtl: 60 * 60 * 24 });
    // Отдельно от pendingDiscount (которая гасится после оплаты, в вебхуке) — доживает до
    // самой оплаты, чтобы в истории покупок было видно, каким именно промокодом воспользовались.
    await env.RATE_LIMIT.put(`pendingPromoCodeForOrder:${tgid}`, code, { expirationTtl: 60 * 60 * 24 });
    grant = b.promoOkDiscount(promo.discount);
  } else if (promo.credits) {
    const cur = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
    await env.RATE_LIMIT.put(`credits:${tgid}`, String(cur + promo.credits));
    grant = b.promoOkCredits(promo.credits);
  } else {
    const cur = parseInt(await env.RATE_LIMIT.get(`unlim:${tgid}`) || '0', 10);
    const base = Math.max(cur, Date.now());
    await env.RATE_LIMIT.put(`unlim:${tgid}`, String(base + (promo.hours || 24) * 3600 * 1000));
    grant = b.promoOkUnlim(promo.hours || 24);
  }
  await tgApi(env, 'sendMessage', { chat_id: chat, text: b.promoOk(grant), reply_markup: menuKb(L) });
}

async function handlePayment(env, msg, L) {
  const b = BL[L || 'en'];
  const sp = msg.successful_payment;
  let up;
  try{up=JSON.parse(sp.invoice_payload).up5}catch{}
  if(up)return upSettle(env,up,sp.telegram_payment_charge_id,sp.currency,sp.total_amount,msg.from.id);
  try {
    // Telegram ретраит доставку successful_payment, если вебхук не ответил вовремя/200 —
    // без дедупа это тихо теряет начисление при гонке двух параллельных обработок одного
    // и того же платежа (recordOrder пишется дважды, а credits/unlim — только один раз,
    // т.к. оба чтения credits видят одно и то же старое значение). Дедуп как у Lava/CryptoBot.
    const seenKey = `starspaid:${sp.telegram_payment_charge_id}`;
    if (await env.RATE_LIMIT.get(seenKey)) return;
    await env.RATE_LIMIT.put(seenKey, '1', { expirationTtl: 60 * 60 * 24 * 30 });
    const payload = JSON.parse(sp.invoice_payload);
    const tgid = payload.tgid || msg.from.id;
    const pack = PACKS[payload.pack];
    if(env.CHECKOUT_DB&&payload.pack==='p1'&&sp.currency==='XTR'&&String(tgid)===String(msg.from.id))
      await upSource(env,tgid,sp.telegram_payment_charge_id,sp.total_amount,'XTR').catch(()=>console.warn('upgrade source unavailable'));
    if (!pack && !payload.credits) return; // тариф не найден (напр. каталог изменился после выставления счёта) — не логируем заказ без начисления
    let note = '';
    if (payload.credits && !pack) {
      // старый формат payload {tgid, credits}
      const cur = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
      await env.RATE_LIMIT.put(`credits:${tgid}`, String(cur + payload.credits));
      note = b.payCredits(payload.credits);
    } else {
      note = await grantPack(env, tgid, pack, L, sp);
    }
    await env.RATE_LIMIT.delete(`pendingDiscount:${tgid}`); // промо-скидка одноразовая, гасим ПОСЛЕ реальной оплаты
    const paidAmount = sp.currency === 'XTR' ? sp.total_amount : sp.total_amount / 100;
    const promoUsed = await peekOrderPromoCode(env, tgid);
    const { id: orderId, isFirst } = await recordOrder(env, {
      tgid, pack: payload.pack || '', method: sp.currency === 'XTR' ? 'stars' : 'rub',
      amount: paidAmount, currency: sp.currency,
      username: msg.from.username || '', name: msg.from.first_name || '',
      promo: promoUsed,
    });
    const payMethod = sp.currency === 'XTR' ? 'stars' : 'rub';
    if (!(await trackMediaPromoPurchase(env, tgid, pack, payMethod, paidAmount))) await trackReferralPurchase(env, tgid, pack, payMethod, paidAmount);
    const gotBonus = isFirst && await grantFirstPurchaseBonus(env, tgid);
    const extra = [gotBonus ? b.firstBuyBonus(FIRST_BUY_DISCOUNT_PCT) : '', isFirst && pack?.type !== 'guide' ? b.trackingOpen : '', await m1UpsellText(env, tgid, pack, L || 'en')].filter(Boolean).join('\n\n');
    await tgApi(env, 'sendMessage', { chat_id: msg.chat.id, text: b.payOk(note, orderId, extra), reply_markup: menuKb(L || 'en'), parse_mode: 'HTML' });
    await offerUpgrade(env, tgid, pack, L || 'en');
  } catch { /* payload сломан — молча игнор */ }
}

// Предложение доплатить до ведения — сразу после покупки PDF-гайда. Момент выбран не
// случайно: человек только что заплатил и держит файл в руках, дальше интерес падает.
async function offerUpgrade(env, tgid, pack, L) {
  if (pack?.type !== 'guidepdf') return;
  if ((await env.RATE_LIMIT.get(`guide:${tgid}`)) === '1') return;   // ведение уже есть
  // Цену называем ту же, что человек увидит на экране гайда: она считается из скидки,
  // а не записана числом, иначе при смене 399/999 письмо начнёт врать.
  const price = applyDiscount(PACKS.guide.rub, guideUpgradePct());
  await tgApi(env, 'sendMessage', {
    chat_id: tgid, parse_mode: 'HTML',
    text: L === 'ru'
      ? `📕 Гайд у тебя. Чего в нём нет — это обратной связи.\n\n<b>Ведение на 90 дней</b> добавляет к тексту: замер раз в 10 дней вместо 30, график по восьми параметрам, задание каждую неделю в бота и 5 анализов на счёт.\n\nДля тебя оно стоит ${price} ₽ вместо ${PACKS.guide.rub} — гайд уже оплачен, второй раз за него не берём.`
      : `📕 The guide is yours. What it lacks is feedback.\n\n<b>90-day coaching</b> adds a measurement every 10 days instead of 30, a chart across eight parameters, a weekly task in the bot and 5 analyses.\n\nFor you it costs ${price} RUB instead of ${PACKS.guide.rub} — the guide is already paid for, we do not charge for it twice.`,
    reply_markup: { inline_keyboard: [[{ text: L === 'ru' ? '➕ Добавить ведение' : '➕ Add coaching', callback_data: 'guide' }]] },
  }).catch(() => {});
}

// Начисление тарифа. sp — successful_payment (только для Stars-подписки), может отсутствовать.
async function grantPack(env, tgid, pack, L, sp) {
  const b = BL[L || 'en'];
  if (pack?.type === 'credits') {
    const cur = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
    await env.RATE_LIMIT.put(`credits:${tgid}`, String(cur + pack.credits));
    return b.payCredits(pack.credits);
  }
  if (pack?.type === 'unlim') {
    const cur = parseInt(await env.RATE_LIMIT.get(`unlim:${tgid}`) || '0', 10);
    const until = Math.max(cur, Date.now()) + pack.hours * 3600 * 1000;
    await env.RATE_LIMIT.put(`unlim:${tgid}`, String(until));
    return b.payUnlim(fmtDate(until, L || 'en'));
  }
  if (pack?.type === 'guide') {
    await env.RATE_LIMIT.put(`guide:${tgid}`, '1');
    const cur = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
    await env.RATE_LIMIT.put(`credits:${tgid}`, String(cur + pack.credits));
    await env.RATE_LIMIT.put(`gstart:${tgid}`, String(Date.now()));
    const gl = await guideMembers(env);
    if (!gl.includes(String(tgid))) { gl.push(String(tgid)); await env.RATE_LIMIT.put('guidelist', JSON.stringify(gl)); }
    // Из очереди напоминаний о замере убираем: у владельца гайда своя рассылка по неделям,
    // два письма про замер подряд — это уже навязчивость.
    await trackTouch(env, tgid, { remove: true }).catch(() => {});
    if (env.GUIDE_FILE_ID) {
      await tgApi(env, 'sendDocument', { chat_id: tgid, document: env.GUIDE_FILE_ID,
        caption: '📕 Твой гайд на 25 страниц.\n\nНачни с главы 11 — там план на 90 дней. Замеры прогресса и разбор параметров ждут на facerate.ru, в разделе «Ведение».\n\nЗадание на неделю буду присылать сюда каждый понедельник.' }).catch(() => {});
    }
    // Уходит внутрь BL.payOk («✅ Оплата получена! {текст}.») — поэтому без своей
    // галочки и без точки на конце, иначе получается «✅ ✅ … на счёт..».
    return `гайд отправлен файлом выше, ведение открыто, плюс ${pack.credits} анализов на счёт`;
  }
  if (pack?.type === 'guidepdf') {
    if (env.GUIDE_FILE_ID) {
      await tgApi(env, 'sendDocument', { chat_id: tgid, document: env.GUIDE_FILE_ID,
        caption: L === 'ru'
          ? '📕 Твой гайд на 25 страниц.\n\nНачни с главы 11 — там план на 90 дней, его можно вести самому.\n\nЗамер прогресса раз в 30 дней уже открыт: facerate.ru, вкладка «Ведение».'
          : '📕 Your 25-page guide.\n\nStart with chapter 11 — the 90-day plan, which you can follow on your own.\n\nA progress measurement every 30 days is already unlocked: facerate.ru, the «Ведение» tab.' }).catch(() => {});
    }
    // Флаг нужен обработчику оплаты: доплату до ведения можно продать только тому,
    // кто PDF действительно купил.
    await env.RATE_LIMIT.put(`gpdf:${tgid}`, '1');
    const cur = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
    await env.RATE_LIMIT.put(`credits:${tgid}`, String(cur + (pack.credits || 0)));
    return L === 'ru'
      ? `гайд отправлен файлом выше, плюс ${pack.credits} полный разбор на счёт`
      : `the guide has been sent as a file above, plus ${pack.credits} full analysis`;
  }
  if (pack?.type === 'pro') {
    // pro:{tgid} — сколько Pro-разборов можно открыть; тратит analyze() с body.pro. Плюс анализ на
    // полный разбор: Pro строится поверх него, а купить Pro могут прямо с бесплатного тизера.
    const cur = parseInt(await env.RATE_LIMIT.get(`pro:${tgid}`) || '0', 10);
    await env.RATE_LIMIT.put(`pro:${tgid}`, String(cur + (pack.pro || 1)));
    const cr = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
    await env.RATE_LIMIT.put(`credits:${tgid}`, String(cr + (pack.credits || 0)));
    return L === 'ru'
      ? 'Pro-разбор открыт — вернись на facerate.ru, он соберётся по тому же фото. Плюс 1 анализ на счёт'
      : 'your Pro report is unlocked — go back to facerate.ru and it will be built from the same photo. Plus 1 analysis';
  }
  if (pack?.type === 'sub') {
    const until = (sp?.subscription_expiration_date ? sp.subscription_expiration_date * 1000 : Date.now() + 30 * 24 * 3600 * 1000);
    await env.RATE_LIMIT.put(`unlim:${tgid}`, String(until));
    await env.RATE_LIMIT.put(`subchg:${tgid}`, sp?.telegram_payment_charge_id || '');
    await env.RATE_LIMIT.put(`subrec:${tgid}`, sp?.is_recurring ? '1' : '0');
    return b.paySub(fmtDate(until, L || 'en')) + (sp?.is_recurring ? b.payRec : '');
  }
  return '';
}

// ─────────────────────────── Бот техподдержки (отдельный токен) ───────────────────────────
const SUP = {
  en: {
    hello: '👋 FaceRate Support. Ask your question — I’ll answer right away. Or pick an option below.',
    menu: 'How can I help?',
    human: '🧑 Call an operator', kbFaq: '📖 FAQ', kbSite: '🌐 Open FaceRate', kbBuy: '⭐ Buy / prices',
    kbLang: '🌍 Язык: Русский', kbBack: '← Menu',
    humanOn: '✅ Passed to an operator. Write your question — a human will reply here.',
    sent: '✅ Sent to the operator. Please wait for a reply.',
    noMedia: '📎 I cannot read attachments — I only see text. Describe the problem in words and I will answer.\n\nIf a screenshot is essential, send it to @humblemogg directly, or tap “Call an operator” below and attach it here — the operator will see it.',
    mediaSent: '✅ Attachment passed to the operator.',
    noMediaShort: '📎 Heads up: I cannot see the attachment, I am answering your text only.',
    noAdmin: 'Operator is temporarily unavailable, please try later.',
    langSet: '🌍 Language set: English.',
    faq: '❓ FAQ\n\n• Free analysis — subscribe to @wwwfacerateru (1/week).\n• Paid — Telegram Stars or crypto in the payments bot.\n• No access after paying? Refresh facerate.ru; if it persists — tap “Call an operator”.\n• Paid but can’t run the analysis? Refresh the page and wait a couple of minutes.\n• Paid but no full report? Refresh the page and run the analysis again.\n• Got an error? Try another photo or switch your VPN.\n• Promo codes — button in the payments bot; codes drop in channel giveaways.\n• Privacy — your photo is used only for the analysis and is not published.\n\nStill stuck? Just type your question here.',
  },
  ru: {
    hello: '👋 Поддержка FaceRate. Задай вопрос — отвечу сразу. Или выбери пункт ниже.',
    menu: 'Чем помочь?',
    human: '🧑 Позвать оператора', kbFaq: '📖 FAQ', kbSite: '🌐 Открыть FaceRate', kbBuy: '⭐ Купить / тарифы',
    kbLang: '🌍 Language: English', kbBack: '← Меню',
    humanOn: '✅ Передаю оператору. Опиши вопрос — человек ответит здесь.',
    sent: '✅ Отправлено оператору. Дождись ответа.',
    noMedia: '📎 Вложения я не вижу — читаю только текст. Опиши проблему словами, и я отвечу.\n\nЕсли без скриншота никак, пришли его в личку @humblemogg или нажми «Позвать оператора» ниже и приложи сюда — оператор увидит.',
    mediaSent: '✅ Вложение передано оператору.',
    noMediaShort: '📎 Сразу скажу: вложение я не вижу, отвечаю только по тексту.',
    noAdmin: 'Оператор временно недоступен, попробуй позже.',
    langSet: '🌍 Язык переключён: русский.',
    faq: '❓ Частые вопросы\n\n• Бесплатный анализ — подпишись на @wwwfacerateru (1 в неделю).\n• Платно — Telegram Stars или крипта в боте оплаты.\n• Не пришёл доступ после оплаты? Обнови facerate.ru; если не помогло — жми «Позвать оператора».\n• Оплатил, но анализ не делается? Обнови страницу и подожди пару минут.\n• Оплатил, а полного разбора нет? Обнови страницу и сделай анализ заново.\n• Выскочила ошибка? Попробуй другое фото или смени VPN.\n• Промокоды — кнопка в боте оплаты; коды бывают в розыгрышах канала.\n• Приватность — фото используется только для анализа и не публикуется.\n\nНе нашёл ответа? Просто напиши вопрос сюда.',
  },
};
function supMenuKb(L, isAdmin, env) {
  const b = SUP[L];
  const rows = [
    [{ text: b.kbFaq, callback_data: 'faq' }],
    [{ text: b.human, callback_data: 'human' }],
    [{ text: b.kbSite, url: 'https://facerate.ru/?utm_source=telegram&utm_medium=support' }, { text: b.kbBuy, url: `https://t.me/${env?.BOT_USERNAME || 'faceratepay_bot'}` }],
    [{ text: b.kbLang, callback_data: L === 'en' ? 'lang:ru' : 'lang:en' }],
  ];
  if (isAdmin) rows.push([{ text: '⚙️ Admin', callback_data: 'admin' }]);
  return { inline_keyboard: rows };
}

// ─── Админ-панель модератора (SUPPORT_ADMIN_ID — один id или несколько через запятую) ───
function adminIds(env) {
  return String(env.SUPPORT_ADMIN_ID || '').split(',').map(s => s.trim()).filter(Boolean);
}
function isAdminId(env, id) { return adminIds(env).includes(String(id)); }

function adminPanelKb() {
  return { inline_keyboard: [
    [{ text: '📂 Открытые чаты', callback_data: 'admtickets' }],
    [{ text: '💳 Транзакции', callback_data: 'admtx' }],
    [{ text: '🎁 Промокоды', callback_data: 'admpromo' }],
    [{ text: '🔗 Рефералы', callback_data: 'admref' }],
    [{ text: '← Меню', callback_data: 'menu' }],
  ]};
}
// Мастер создания промокода — полностью кнопками, кроме самого кода (уникальная строка).
function promoTypeKb() {
  return { inline_keyboard: [
    [{ text: '🎁 Кредиты (анализы)', callback_data: 'ptype:credits' }],
    [{ text: '⏳ Безлимит (часы)', callback_data: 'ptype:hours' }],
    [{ text: '🎟 Скидка (%)', callback_data: 'ptype:discount' }],
    [{ text: '📣 Медиа-промо (% + скидка партнёру)', callback_data: 'ptype:media' }],
    [{ text: '← Промокоды', callback_data: 'admpromo' }],
  ]};
}
const PROMO_AMOUNT_PRESETS = { credits: [1, 3, 5, 10], hours: [24, 72, 168, 720], discount: [10, 15, 20, 25, 30, 50], media: [20, 25, 30, 40, 50] };
function promoAmountKb(type) {
  const fmt = (v) => (type === 'discount' || type === 'media') ? `${v}%` : type === 'hours' ? `${v}ч` : `${v}`;
  const rows = PROMO_AMOUNT_PRESETS[type].map((v) => ([{ text: fmt(v), callback_data: `pamt:${v}` }]));
  rows.push([{ text: '✏️ Другое число', callback_data: 'pamt:custom' }]);
  rows.push([{ text: '← Назад', callback_data: 'admpromoadd' }]);
  return { inline_keyboard: rows };
}
// Шаг 2 для медиа-промо: скидка покупателю (0 = без скидки).
const MEDIA_DISCOUNT_PRESETS = [0, 5, 10, 15, 20];
function mediaDiscountKb() {
  const rows = MEDIA_DISCOUNT_PRESETS.map((v) => ([{ text: v === 0 ? 'Без скидки' : `${v}%`, callback_data: `pmdisc:${v}` }]));
  rows.push([{ text: '✏️ Другое число', callback_data: 'pmdisc:custom' }]);
  return { inline_keyboard: rows };
}
const PROMO_USES_PRESETS = [1, 5, 10, 25, 50, 100];
function promoUsesKb() {
  const rows = PROMO_USES_PRESETS.map((v) => ([{ text: `${v}`, callback_data: `puses:${v}` }]));
  rows.push([{ text: '✏️ Другое число', callback_data: 'puses:custom' }]);
  return { inline_keyboard: rows };
}
// Текст описания начисления промокода — общий для списка и детальной карточки.
function promoGiftLabel(p) {
  if (p.mediaPct != null) {
    const earned = Math.round((p.revenueRub || 0) * p.mediaPct / 100);
    return `медиа-промо: ${p.mediaPct}% партнёру${p.discount ? `, скидка покупателю ${p.discount}%` : ''} — покупок: ${p.purchases || 0}, начислено ${earned}₽`;
  }
  if (p.credits) return `+${p.credits} анализ(ов)`;
  if (p.hours) return `безлимит ${p.hours}ч`;
  if (p.discount) return `скидка ${p.discount}%`;
  if (p.refcode) return `засчитать партнёру ${p.refcode}`;
  return '?';
}
async function promoListText(env) {
  const list = await listAll(env, 'promo:');
  const lines = [];
  for (const k of list.keys) {
    const raw = await env.RATE_LIMIT.get(k.name);
    if (!raw) continue;
    let p; try { p = JSON.parse(raw); } catch { continue; }
    const code = k.name.slice('promo:'.length);
    const used = p.max ? `${p.max - p.uses}/${p.max} использовано` : `осталось ${p.uses}`;
    lines.push(`🎟 ${code} — ${promoGiftLabel(p)} — ${used}`);
  }
  if (!lines.length) return '🎁 Активных промокодов нет.';
  return `🎁 Активные промокоды (${lines.length}):\n\n` + lines.join('\n');
}
// Одноразовая миграция старых промокодов «для медийки» (promo.refcode → ref:<CODE> с общей
// статистикой) в новый изолированный формат promo.mediaPct. Код и лимит активаций (uses/max)
// сохраняются как есть; % и накопленные purchases/revenueRub переносятся из ref:-объекта, на
// который ссылался промокод — ничего не обнуляется. Сам ref:-объект не трогаем (на случай если
// у него ещё есть отдельные клики по прямой ссылке) — просто отвязываем от него промокод.
async function migrateOldMediaPromos(env) {
  const list = await listAll(env, 'promo:');
  const migrated = [];
  const skipped = [];
  for (const k of list.keys) {
    const raw = await env.RATE_LIMIT.get(k.name);
    if (!raw) continue;
    let p; try { p = JSON.parse(raw); } catch { continue; }
    if (!p.refcode) continue;
    const code = k.name.slice('promo:'.length);
    const ref = await getRef(env, p.refcode);
    if (!ref) { skipped.push(`${code} (реф-код ${p.refcode} не найден)`); continue; }
    const migratedPromo = {
      uses: p.uses, max: p.max,
      mediaPct: ref.pct || 0,
      discount: ref.buyerPct || 0,
      revenueRub: ref.revenueRub || 0,
      purchases: ref.purchases || 0,
    };
    await env.RATE_LIMIT.put(k.name, JSON.stringify(migratedPromo), { expirationTtl: 60 * 60 * 24 * 90 });
    migrated.push(`${code}: ${ref.pct || 0}% медийке, скидка ${ref.buyerPct || 0}%, сохранено ${ref.purchases || 0} покупок / ${ref.revenueRub || 0}₽ оборота`);
  }
  if (!migrated.length && !skipped.length) return '🔁 Старых медиа-промо (refcode) не найдено — переносить нечего.';
  let out = migrated.length ? `✅ Перенесено (${migrated.length}):\n\n` + migrated.join('\n') : '✅ Переносить было нечего.';
  if (skipped.length) out += `\n\n⚠️ Пропущено:\n\n` + skipped.join('\n');
  return out;
}
// Список кодов кнопками — открыть детальную карточку с удалением/изменением количества.
async function promoManageKb(env) {
  const list = await listAll(env, 'promo:');
  const codes = list.keys.map((k) => k.name.slice('promo:'.length)).sort();
  const rows = codes.map((c) => ([{ text: `🎟 ${c}`, callback_data: `promoedit:${c}` }]));
  if (!rows.length) rows.push([{ text: 'Промокодов нет', callback_data: 'admpromo' }]);
  rows.push([{ text: '← Промокоды', callback_data: 'admpromo' }]);
  return { inline_keyboard: rows };
}
async function promoDetailText(env, code) {
  const raw = await env.RATE_LIMIT.get(`promo:${code}`);
  if (!raw) return `❌ Код ${code} не найден (возможно, уже удалён или истёк).`;
  let p; try { p = JSON.parse(raw); } catch { return `❌ Код ${code} повреждён.`; }
  const used = p.max ? `${p.max - p.uses}/${p.max} использовано (осталось ${p.uses})` : `осталось ${p.uses}`;
  return `🎟 <b>${code}</b>\n\n${promoGiftLabel(p)}\n${used}`;
}
function promoDetailKb(code) {
  return { inline_keyboard: [
    [{ text: '✏️ Изменить количество', callback_data: `promoqty:${code}` }],
    [{ text: '🗑 Удалить код', callback_data: `promodelask:${code}` }],
    [{ text: '← Все коды', callback_data: 'admpromomanage' }],
  ]};
}
async function promoLogText(env) {
  const list = await getList(env, 'promolog');
  if (!list.length) return '📜 Пока никто не вводил промокоды.';
  const line = (t) => {
    const d = new Date(t.ts).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const who = t.name || t.username ? `${t.name || ''}${t.username ? ' @' + t.username : ''}` : `id${t.tgid}`;
    return `${d} — <b>${t.code}</b> — ${who} (id ${t.tgid})`;
  };
  return `📜 Последние вводы промокодов (${list.length}):\n\n` + list.map(line).join('\n');
}
const ADMIN_BTN = '⚙️ Admin';
// Постоянная клавиатура внизу экрана — не пропадает между сообщениями,
// поэтому админу никогда не нужно печатать /admin или /close руками.
function adminReplyKb() {
  return { keyboard: [[{ text: ADMIN_BTN }]], resize_keyboard: true, is_persistent: true };
}
async function showTicketsKb(env) {
  const list = await getList(env, 'suptickets');
  if (!list.length) return { text: '📂 Открытых чатов нет.', kb: { inline_keyboard: [[{ text: '← Admin', callback_data: 'admin' }]] } };
  const rows = list.map(t => ([
    { text: `👤 ${t.name || t.uid}${t.username ? ' @' + t.username : ''} — ${t.preview}`, callback_data: `admopen:${t.uid}` },
    { text: '✖', callback_data: `admclose:${t.uid}` },
  ]));
  rows.push([{ text: '← Admin', callback_data: 'admin' }]);
  return { text: `📂 Открытые чаты (${list.length}):`, kb: { inline_keyboard: rows } };
}
async function txSummaryText(env) {
  const list = await getList(env, 'translog');
  if (!list.length) return '💳 Транзакций пока нет.';
  const top = list.slice(0, 20);
  // Lava.top/CryptoBot вебхуки не несут имя/юзернейм покупателя (только tgid) — подтягиваем
  // через getChat лениво, только для тех записей, где его нет.
  await Promise.all(top.map(async (t) => {
    if (t.name || t.username) return;
    const r = await tgApi(env, 'getChat', { chat_id: t.tgid });
    if (r.ok) { t.name = r.result.first_name || ''; t.username = r.result.username || ''; }
  }));
  const line = (t) => {
    const d = new Date(t.ts);
    const dt = d.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    // Имя из Telegram может содержать < > & (популярное «<3»). Без экранирования
    // Telegram отклоняет ВСЁ сообщение с can't parse entities, а tgApi раньше
    // глотал эту ошибку — кнопка «крутилась» и ничего не показывала.
    const who = t.name || t.username
      ? `${escHtml(t.name || '')}${t.username ? ' @' + escHtml(t.username) : ''}`
      : `id${escHtml(t.tgid)}`;
    const price = t.method === 'stars' ? `${t.amount}⭐` : t.method === 'crypto' ? `${t.amount} ${escHtml(t.currency)}` : `${t.amount}₽`;
    const id = t.id ? ` — ID <code>${escHtml(t.id)}</code>` : '';
    const promo = t.promo ? ` — 🎟 ${escHtml(t.promo)}` : '';
    return `${dt} — ${who} — ${escHtml(t.pack)} — ${price} (${escHtml(t.method)})${id}${promo}`;
  };
  return `💳 Последние транзакции (${top.length}):\n\n` + top.map(line).join('\n');
}
// Ищет платёж по короткому ID среди последних 50 транзакций (translog) — не по всей истории,
// это на случай "клиент написал в саппорт с ID, найди что купил".
async function findOrderById(env, id) {
  const list = await getList(env, 'translog');
  const t = list.find((x) => x.id === id.toUpperCase());
  if (!t) return `❌ Заказ с ID ${id.toUpperCase()} не найден (ищем только среди последних 50 транзакций).`;
  if (!t.name && !t.username) {
    const r = await tgApi(env, 'getChat', { chat_id: t.tgid });
    if (r.ok) { t.name = r.result.first_name || ''; t.username = r.result.username || ''; }
  }
  const d = new Date(t.ts).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const who = t.name || t.username ? `${t.name || ''}${t.username ? ' @' + t.username : ''} (id ${t.tgid})` : `id ${t.tgid}`;
  const price = t.method === 'stars' ? `${t.amount}⭐` : t.method === 'crypto' ? `${t.amount} ${t.currency}` : `${t.amount}₽`;
  return `🔎 Заказ <code>${t.id}</code>\n\nПокупатель: ${who}\nТариф: ${t.pack}\nСумма: ${price} (${t.method})\nДата: ${d}`;
}
const SUP_FAQ = {
  ru: `Ты — вежливый саппорт сервиса FaceRate (facerate.ru) — это AI-оценка лица по канонам луксмаксинга (сайт + Telegram-бот).
Факты:
- Бесплатно: подписка на канал @wwwfacerateru даёт 1 бесплатный анализ в неделю.
- Платно: пакеты «1 анализ», «5 анализов», «безлимит на день», «безлимит на месяц». Оплата — Telegram Stars или криптой (через CryptoBot), цена в звёздах или рублях.
- Вход на сайте — через Telegram. После оплаты доступ появляется автоматически, обнови страницу.
- Промокоды: в боте кнопка «Ввести промокод»; коды бывают в розыгрышах в канале.
Готовые ответы — на эти три вопроса отвечай сразу, оператора не зови:
- «Оплатил, а анализ сделать не могу» → обновите страницу и подождите пару минут.
- «Оплатил, а полного разбора нет» → обновите страницу и сделайте анализ заново.
- «Выскочила ошибка» → попробуйте другое фото или смените VPN.
Отвечай кратко (2–4 предложения), на русском. Если вопрос про возврат денег, проблему с оплатой, баг или что-то, в чём не уверен — не выдумывай, а попроси нажать «Позвать оператора».`,
  en: `You are the polite support agent for FaceRate (facerate.ru) — AI face rating by looksmaxxing canons (website + Telegram bot).
Facts:
- Free: subscribing to the @wwwfacerateru channel gives 1 free analysis per week.
- Paid: packages "1 analysis", "5 analyses", "day unlimited", "month unlimited". Payment via Telegram Stars or crypto (CryptoBot), priced in stars or rubles.
- Login on the site is via Telegram. After payment access appears automatically — refresh the page.
- Promo codes: the bot has an "Enter promo code" button; codes appear in channel giveaways.
Canned answers — answer these three directly, do not call an operator:
- "Paid but can't run the analysis" → refresh the page and wait a couple of minutes.
- "Paid but no full report" → refresh the page and run the analysis again.
- "Got an error" → try another photo or switch your VPN.
Answer briefly (2–4 sentences), in English. For refunds, payment issues, bugs, or anything you’re unsure about — do not make things up; ask them to tap "Call an operator".`,
};

function supportApi(env, method, body) {
  return fetch(`https://api.telegram.org/bot${env.SUPPORT_BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).then(r => r.json()).then((r) => {
    // Без этого отказ Telegram (битая HTML-разметка, слишком длинный текст)
    // уходил в тишину: кнопка «крутилась», а в логах было ровно «Ok».
    if (!r.ok) console.log('SUPPORT API FAIL', method, r.error_code, r.description);
    return r;
  }).catch((e) => {
    console.log('SUPPORT API THROW', method, e.message);
    return { ok: false, description: e.message };
  });
}

async function supportAI(env, question, L) {
  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${env.OPENROUTER_API_KEY}` },
      body: JSON.stringify({ model: 'x-ai/grok-4.3', max_tokens: 500, temperature: 0.3,
        messages: [{ role: 'system', content: SUP_FAQ[L] || SUP_FAQ.en }, { role: 'user', content: question || 'hi' }] }),
    });
    const d = await res.json();
    return d?.choices?.[0]?.message?.content || (L === 'ru' ? 'Не смог ответить — нажми «Позвать оператора».' : 'Could not answer — tap “Call an operator”.');
  } catch { return L === 'ru' ? 'Ошибка, попробуй позже или позови оператора.' : 'Error, try later or call an operator.'; }
}

// Что человек прислал, кроме текста. Подпись к фото Telegram кладёт в caption,
// а не в text, поэтому без разбора терялась и она.
function msgKind(msg) {
  if (msg.photo) return 'фото';
  if (msg.document) return 'файл' + (msg.document.file_name ? ' «' + msg.document.file_name + '»' : '');
  if (msg.video) return 'видео';
  if (msg.voice) return 'голосовое';
  if (msg.video_note) return 'кружок';
  if (msg.audio) return 'аудио';
  if (msg.sticker) return 'стикер';
  if (msg.animation) return 'гиф';
  return null;
}

async function forwardToAdmin(env, msg, L) {
  const b = SUP[L];
  const ids = adminIds(env);
  if (!ids.length) { await supportApi(env, 'sendMessage', { chat_id: msg.chat.id, text: b.noAdmin }); return; }
  const u = msg.from;
  const kind = msgKind(msg);
  const summary = (msg.text || msg.caption || '').trim()
    || (kind ? '[' + kind + ' без подписи]' : '[нетекстовое сообщение]');
  await addTicket(env, u, summary);
  for (const admin of ids) {
    const sent = await supportApi(env, 'sendMessage', {
      chat_id: admin,
      text: `💬 ${u.first_name || ''} @${u.username || ''} (id ${u.id})${kind ? ' — прислал ' + kind : ''}:\n\n${summary}\n\n↩️ Ответь реплаем, или открой «📂 Открытые чаты» в /admin.`,
    });
    if (sent.ok) await env.RATE_LIMIT.put(`supmap:${admin}:${sent.result.message_id}`, String(u.id), { expirationTtl: 60 * 60 * 24 * 3 });
    // Сам файл — отдельным сообщением. copyMessage отдаёт картинку как есть, без
    // пометки «переслано», и проходит даже когда у человека закрыта пересылка.
    // Реплай на него тоже уходит человеку: кладём в ту же карту supmap.
    if (kind) {
      const copied = await supportApi(env, 'copyMessage', { chat_id: admin, from_chat_id: msg.chat.id, message_id: msg.message_id });
      if (copied.ok) await env.RATE_LIMIT.put(`supmap:${admin}:${copied.result.message_id}`, String(u.id), { expirationTtl: 60 * 60 * 24 * 3 });
    }
  }
  await supportApi(env, 'sendMessage', { chat_id: msg.chat.id, text: kind ? b.mediaSent : b.sent });
}

// ─── Реферальные ссылки для медийных партнёров ───
// ref:КОД        — { label, pct, clicks, purchases, revenueRub, createdAt }, TTL нет (живёт пока не удалят).
// pct            — % от revenueRub, который причитается медийке (её реальная комиссия, не наш доход).
// refby:tgid     — код реферера, приаттачился при первом /start ref_КОД (first-touch, не перезаписывается).
async function refExists(env, code) { return !!(await env.RATE_LIMIT.get(`ref:${code}`)); }
async function getRef(env, code) {
  const raw = await env.RATE_LIMIT.get(`ref:${code}`);
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}
async function createRef(env, code, label, pct) {
  // buyerPct — скидка, которую получает покупатель, пришедший по этой ссылке (0 = без скидки).
  await env.RATE_LIMIT.put(`ref:${code}`, JSON.stringify({ label: label || '', pct: pct || 0, buyerPct: 0, clicks: 0, purchases: 0, revenueRub: 0, createdAt: Date.now() }));
}
async function setRefPct(env, code, pct) {
  const ref = await getRef(env, code);
  if (!ref) return false;
  ref.pct = pct;
  await env.RATE_LIMIT.put(`ref:${code}`, JSON.stringify(ref));
  return true;
}
async function setRefBuyerPct(env, code, pct) {
  const ref = await getRef(env, code);
  if (!ref) return false;
  ref.buyerPct = pct;
  await env.RATE_LIMIT.put(`ref:${code}`, JSON.stringify(ref));
  return true;
}
function refPayout(ref) { return Math.round((ref.revenueRub || 0) * (ref.pct || 0) / 100); }
// Скидка покупателя: приоритет у промокода (pendingDiscount), иначе — максимум из:
// (а) скидки по реф-ссылке, если пришёл по чужой ссылке, (б) скидки владельцу СВОЕЙ персональной
// ссылки, если по ней уже прошло 5+ покупок — тогда владелец сам покупает со скидкой.
// Персональные ссылки: как только по ссылке прошло 5 ЛЮБЫХ покупок (суммарно по ссылке, не только
// этого покупателя), дальнейшие покупки по ней получают скидку 10% на любой тариф.
const PERSONAL_REF_DISCOUNT_THRESHOLD = 5;
const PERSONAL_REF_DISCOUNT_PCT = 10;
const PERSONAL_REF_OWNER_DISCOUNT_PCT = 15;
// Скидка на ведение тому, кто уже купил PDF-гайд. Сделано скидкой, а не отдельным
// тарифом: отдельный требовал бы своего товара в Lava.top, своей кнопки и своей защиты
// от покупки без PDF. Здесь работает всё разом — список тарифов, экран гайда и счета
// по всем способам оплаты берут процент из одного места.
// Процент считается из цен, а не записан числом: поменяется 399 или 999 — цена ведения
// для владельца гайда пересчитается сама и останется равной разнице.
// Сохраняем прежний зачёт 79 для Pro независимо от новых цен на анализы.
// Скидкой, как у ведения, — тот же товар в Lava, цена приходит из applyDiscount.
function proUpgradePct() { return Math.round(100 * 79 / PACKS.pro.rub); }
function guideUpgradePct() {
  return Math.round(100 * (1 - (PACKS.guide.rub - PACKS.gpdf.rub) / PACKS.guide.rub));
}

async function buyerDiscountPct(env, tgid, packId) {
  if (packId === 'p1' || packId === 'p5') return (await creditQuote(env, tgid)).creditPct[packId];
  // Скидка владельцу гайда берётся МАКСИМУМОМ с остальными: иначе промо-скидка в 25%
  // затёрла бы её, и человек заплатил бы за ведение больше, чем должен.
  let upgrade = 0;
  if (packId === 'guide' && await env.RATE_LIMIT.get(`gpdf:${tgid}`)) upgrade = guideUpgradePct();
  // Оффер с экрана результата — на всё, кроме ведения (у него своя цена и своя скидка).
  if (packId !== 'base' && packId !== 'guide' && await resultOfferUntil(env, tgid)) upgrade = Math.max(upgrade, RESULT_OFFER_PCT);
  if (packId === 'pro' && await env.RATE_LIMIT.get(`proup:${tgid}`)) upgrade = Math.max(upgrade, proUpgradePct());
  const pd = await env.RATE_LIMIT.get(`pendingDiscount:${tgid}`);
  if (pd) return Math.max(parseInt(pd, 10) || 0, upgrade);
  let best = upgrade;
  const code = await env.RATE_LIMIT.get(`refby:${tgid}`);
  if (code) {
    const ref = await getRef(env, code);
    if (ref) best = Math.max(best, ref.personal ? ((ref.purchases || 0) >= PERSONAL_REF_DISCOUNT_THRESHOLD ? PERSONAL_REF_DISCOUNT_PCT : 0) : (ref.buyerPct || 0));
  }
  const myCode = await env.RATE_LIMIT.get(`myrefcode:${tgid}`);
  if (myCode) {
    const myRef = await getRef(env, myCode);
    if ((myRef?.purchases || 0) >= PERSONAL_REF_DISCOUNT_THRESHOLD) best = Math.max(best, PERSONAL_REF_OWNER_DISCOUNT_PCT);
  }
  return best;
}
// list() отдаёт не больше 1000 ключей за раз, без курсора хвост молча теряется. Форма ответа
// та же ({ keys }). Только для префиксов, где ключи НЕ читаются по одному: иначе упрёмся в
// лимит операций KV на запрос (поэтому `ref:` листается по-старому, см. nonPersonalRefCodes).
async function listAll(env, prefix) {
  const keys = [];
  let cursor;
  do {
    const page = await env.RATE_LIMIT.list({ prefix, cursor });
    keys.push(...page.keys);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return { keys };
}
// parseInt в resultOfferUntil совместим со старыми timestamp и новыми timestamp:A/B.
async function creditQuote(env, tgid) {
  const [raw, base] = await Promise.all([
    env.RATE_LIMIT.get(`resoffer:${tgid}`), buyerDiscountPct(env, tgid, 'base')
  ]);
  const until = parseInt(raw || '0', 10);
  const offerEndsAt = until > Date.now() ? until : 0;
  const offerPct = offerEndsAt ? RESULT_OFFER_PCT : 0;
  // Новая сетка 69/149 уже включает цену предложения. Персональные скидки действуют.
  // Старый таймер без суффикса или с :A сохраняет 63/119 до истечения.
  const listPct = Math.max(base, offerPct);
  if (!offerEndsAt || raw.endsWith(':fixed69')) {
    return { offerEndsAt, offerPct, listPct, creditPct: { p1: base, p5: base } };
  }
  if (env.PRICE_TEST_V1 !== 'on' && env.PRICE_TEST_V1 !== 'followup') {
    const legacy = raw.endsWith(':B') ? base : Math.max(base, 9); // 69 × 0.91 → 63
    return { offerEndsAt, offerPct, listPct, creditPct: { p1: legacy, p5: listPct } };
  }
  const p5 = listPct;
  const p1 = offerEndsAt && raw.endsWith(':B') ? base : p5;
  return { offerEndsAt, offerPct, listPct, creditPct: { p1, p5 } };
}

// Один участник на Telegram ID, без имени, фото и открытого ID в ключах аналитики.
const PRICE_PREFIX = 'ab:p1v1:';
const PRICE_TTL = 90 * 86400;
async function priceKey(tgid) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(PRICE_PREFIX + tgid));
  return Array.from(new Uint8Array(bytes, 0, 16), n => n.toString(16).padStart(2, '0')).join('');
}
async function enrollPriceTest(env, tgid) {
  const key = await priceKey(tgid);
  const arm = parseInt(key[0], 16) < 8 ? 'A' : 'B';
  const name = PRICE_PREFIX + 'user:' + key;
  if (!await env.RATE_LIMIT.get(name)) {
    const ts = Date.now();
    await env.RATE_LIMIT.put(name, String(ts), { expirationTtl: PRICE_TTL, metadata: { arm, ts } });
  }
  return arm;
}
async function priceOrder(env, order) {
  if (isGuestId(order.tgid)) return;
  const key = await priceKey(order.tgid);
  const ts = Date.now();
  const start = Number(await env.RATE_LIMIT.get(PRICE_PREFIX + 'user:' + key));
  if (!start || ts < start || ts >= start + WEEK_MS) return;
  const metadata = { key, ts, pack: order.pack, currency: order.currency, amount: Number(order.amount) };
  await env.RATE_LIMIT.put(PRICE_PREFIX + 'paid:' + order.id, '1', { expirationTtl: PRICE_TTL, metadata });
}
async function priceReport(env) {
  const [users, orders] = await Promise.all(['user:', 'paid:'].map(p => listAll(env, PRICE_PREFIX + p)));
  const now = Date.now();
  const lines = ['Тест цены p1 · первые 7 суток от выдачи предложения', 'Набор ' + (env.PRICE_TEST_V1 === 'on' ? 'открыт' : 'закрыт')];
  for (const arm of ['A','B']) {
    const group = users.keys.filter(u => u.metadata?.arm === arm);
    const mature = new Map(group.filter(u => u.metadata.ts + WEEK_MS <= now).map(u => [u.name.split(':').pop(), u.metadata.ts]));
    const paid = orders.keys.map(o => o.metadata).filter(o => o && mature.has(o.key) && o.ts >= mature.get(o.key) && o.ts < mature.get(o.key) + WEEK_MS);
    const buyers = new Set(paid.map(o => o.key)).size;
    const n = mature.size;
    lines.push(arm + ' · выдано ' + group.length + ', полных 7 дней ' + n);
    if (!n) continue;
    lines.push('Покупателей ' + buyers + ' (' + (100*buyers/n).toFixed(2) + '%), оплат ' + paid.length +
      ', p1 ' + paid.filter(o => o.pack === 'p1').length + ', p5 ' + paid.filter(o => o.pack === 'p5').length);
    for (const cur of new Set(['RUB','XTR', ...paid.map(o => o.currency)])) {
      const total = paid.reduce((s,o) => s + (o.currency === cur ? o.amount : 0), 0);
      lines.push(cur + ' ' + total.toFixed(2) + ' · на участника ' + (total/n).toFixed(3));
    }
  }
  return lines.join('\n');
}

async function resultOfferUntil(env, tgid) {
  const until = parseInt(await env.RATE_LIMIT.get(`resoffer:${tgid}`) || '0', 10);
  return until > Date.now() ? until : 0;
}
// Включает оффер, если за неделю его ещё не было. Возвращает время окончания или 0.
async function startResultOffer(env, tgid, priceVersion) {
  const cur = await resultOfferUntil(env, tgid);
  if (cur) return cur;
  if (await env.RATE_LIMIT.get(`resoffergiven:${tgid}`)) return 0;
  const until = Date.now() + RESULT_OFFER_MS;
  // Старый клиент и уже выданные предложения сохраняют прежние условия.
  let arm = ['on','followup'].includes(env.PRICE_TEST_V1) ? '' : 'fixed69';
  if (env.PRICE_TEST_V1 === 'on' && priceVersion === 1 && !isGuestId(tgid)) {
    arm = await enrollPriceTest(env, tgid).catch(() => { console.warn('price enrollment failed'); return ''; });
  }
  await env.RATE_LIMIT.put(`resoffer:${tgid}`, String(until) + (arm ? ':' + arm : ''), { expirationTtl: Math.ceil(RESULT_OFFER_MS / 1000) + 60 });
  await env.RATE_LIMIT.put(`resoffergiven:${tgid}`, '1', { expirationTtl: RESULT_OFFER_EVERY_S });
  return until;
}
function applyDiscount(amount, pct) { return pct > 0 ? Math.max(1, Math.round(amount * (100 - pct) / 100)) : amount; }

// ─── Персональная реферальная ссылка (каждый пользователь может сделать свою) ───
// myrefcode:tgid — код, который принадлежит этому пользователю (один на юзера, создаётся один раз).
// ref:<CODE> для такого кода дополнительно содержит personal:true и ownerTgid.
// Награда — НЕ % от выручки, а +1 анализ владельцу ссылки за каждую покупку любого тарифа по ней.
async function getOrCreateMyRef(env, tgid) {
  const existing = await env.RATE_LIMIT.get(`myrefcode:${tgid}`);
  if (existing) return existing;
  const code = 'U' + BigInt(tgid).toString(36).toUpperCase();
  await env.RATE_LIMIT.put(`myrefcode:${tgid}`, code);
  if (!(await refExists(env, code))) {
    await env.RATE_LIMIT.put(`ref:${code}`, JSON.stringify({
      label: '', pct: 0, buyerPct: 0, personal: true, ownerTgid: String(tgid),
      clicks: 0, purchases: 0, revenueRub: 0, creditsEarned: 0, createdAt: Date.now(),
    }));
  }
  return code;
}
async function myPersonalRefText(env, tgid, L) {
  const code = await getOrCreateMyRef(env, tgid);
  const r = await getRef(env, code) || {};
  const link = refLink(env, code);
  const left = Math.max(0, PERSONAL_REF_DISCOUNT_THRESHOLD - (r.purchases || 0));
  if (L === 'ru') {
    return `🔗 Твоя реферальная ссылка:\n${link}\n\n🎁 Приведи друга — и вы ОБА сразу получаете по 1 бесплатному анализу, как только он перейдёт по ссылке.\n\nЕсть и бонус за объём: после ${PERSONAL_REF_DISCOUNT_THRESHOLD} покупок по ссылке (суммарно) — тем, кто покупает по ней, скидка ${PERSONAL_REF_DISCOUNT_PCT}%, а ТЕБЕ САМОМУ на все свои покупки — скидка ${PERSONAL_REF_OWNER_DISCOUNT_PCT}%.\n\nПереходов: ${r.clicks || 0}\nПокупок: ${r.purchases || 0}${left > 0 ? `\nДо скидок: ещё ${left} покупок(и)` : `\nСкидки уже активны`}\nЗаработано анализов: ${r.creditsEarned || 0}`;
  }
  return `🔗 Your personal referral link:\n${link}\n\n🎁 Bring a friend — you BOTH instantly get 1 free analysis the moment they open the link.\n\nThere's also a volume bonus: once ${PERSONAL_REF_DISCOUNT_THRESHOLD} purchases have gone through this link (total), buyers get ${PERSONAL_REF_DISCOUNT_PCT}% off, and YOU get ${PERSONAL_REF_OWNER_DISCOUNT_PCT}% off all your own purchases.\n\nClicks: ${r.clicks || 0}\nPurchases: ${r.purchases || 0}${left > 0 ? `\nPurchases until discounts unlock: ${left}` : `\nDiscounts are already active`}\nAnalyses earned: ${r.creditsEarned || 0}`;
}
// Разовая ручная акция (21.07.2026): всем известным пользователям начисляем персональную
// скидку 15% на следующую покупку (не суммируется и не перетирает уже висящую БОЛЬШУЮ скидку —
// берём max) и уведомляем личным сообщением. Одноразовый HTTP-роут, защищён отдельным секретом
// BULK_ACTION_SECRET (не тем же, что остальные роуты) — предполагается снести после использования.
// Батч вместо одного гигантского цикла — предыдущая версия молча умирала в районе 144/3775
// (похоже на лимит выполнения Workers для waitUntil), зависая в статусе 'running' навсегда.
// Теперь каждый вызов обрабатывает не больше BATCH пользователей и ЗАПОМИНАЕТ, кого уже
// уведомил (bulkNotified:tgid) — можно смело дёргать эндпоинт повторно, продолжит с места
// остановки, а не будет слать дубли.
async function bulkDiscountStart(request, env, ctx) {
  let body; try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  if (!env.BULK_ACTION_SECRET || body.secret !== env.BULK_ACTION_SECRET) return new Response('forbidden', { status: 403 });
  const pct = parseInt(body.pct, 10) || 15;
  const BATCH = 400;
  const ids = await collectAllUserIds(env);
  const todo = [];
  for (const id of ids) {
    if (!(await env.RATE_LIMIT.get(`bulkNotified:${id}`))) todo.push(id);
    if (todo.length >= BATCH) break;
  }
  await env.RATE_LIMIT.put('bulkDiscountResult', JSON.stringify({ status: 'running', batchSize: todo.length, totalKnown: ids.length, startedAt: Date.now() }));
  ctx.waitUntil(bulkDiscountRun(env, pct, todo, ids.length));
  return json({ status: 'started', pct, batchSize: todo.length, totalKnown: ids.length });
}
async function bulkDiscountRun(env, pct, todo, totalKnown) {
  // Упрощено для скорости (аудитория практически вся русскоязычная): без чтения текущей
  // скидки/языка на юзера — просто ставим pct и шлём русский текст. 3 операции на юзера
  // вместо 5 (было: get pendingDiscount, put pendingDiscount, get lang, sendMessage, put bulkNotified).
  const text = (finalPct) => `🎁 Тебе персонально начислена скидка ${finalPct}% на следующую покупку — уже применена, ничего вводить не нужно. Просто выбери тариф в «⭐ Купить анализы / безлимит», скидка сработает автоматически. Действует 30 дней.`;
  let sent = 0, failed = 0, discounted = 0;
  for (const id of todo) {
    try {
      await env.RATE_LIMIT.put(`pendingDiscount:${id}`, String(pct), { expirationTtl: 60 * 60 * 24 * 30 });
      discounted++;
      await tgApi(env, 'sendMessage', { chat_id: id, text: text(pct) });
      await env.RATE_LIMIT.put(`bulkNotified:${id}`, '1', { expirationTtl: 60 * 60 * 24 * 30 });
      sent++;
    } catch { failed++; }
    await new Promise((r) => setTimeout(r, 40));
  }
  await env.RATE_LIMIT.put('bulkDiscountResult', JSON.stringify({ status: 'batch_done', batch: todo.length, discounted, sent, failed, totalKnown, finishedAt: Date.now() }));
}

// Первое касание — фиксируем реферера за пользователем один раз и считаем клик по ссылке.
// ─────────────────────────── Рекламная рассылка по боту (/adcast) ───────────────────────────
// 30.11.2026. Старый /broadcast шлёт всех в одном ответе на вебхук: на тысячах людей он
// обрывается, а Telegram повторяет апдейт — получаются дубли (в июле похожая рассылка
// умерла на 144 из 3775). Здесь пачки по ADCAST_BATCH уходят из ежеминутного крона.
// Номер пачки берём из времени (минута от старта), а не из счётчика в KV: KV на чтение
// отстаёт до минуты, и счётчик дал бы дубли.
// ponytail: если крон пропустит минуту, эта пачка не уйдёт — в /adcast status видно
// «отправлено N из M»; догонять пропуски, если такое начнёт случаться.
const ADCAST_CRON = '* * * * *';
const ADCAST_BATCH = 200;      // ~600 обращений за тик: отправка + nomail + язык, под лимитом 1000
const ADCAST_GROUP = 25;       // параллельно за секунду — ниже лимита Telegram 30/с

function adcastKb(env, job) {
  return { inline_keyboard: [
    [{ text: job.btn, url: `https://api.facerate.online/go/${job.id}` }],
    [{ text: '🔕 Не присылать рекламу', callback_data: 'nomail' }],
  ] };
}

async function adcastCommand(env, ctx, chat, arg, reply) {
  const say = (text) => tgApi(env, 'sendMessage', { chat_id: chat, text });
  const job = JSON.parse(await env.RATE_LIMIT.get('bc:job') || 'null');
  if (arg === 'status') {
    if (!job) return say('Рассылок не было.');
    return say(await adcastStatus(env, job));
  }
  if (arg === 'stop') {
    if (!job || job.status !== 'run') return say('Нечего останавливать.');
    job.status = 'stop'; await env.RATE_LIMIT.put('bc:job', JSON.stringify(job));
    return say('⏹ Остановлено (пачка, что уже идёт, дойдёт до конца).\n\n' + await adcastStatus(env, job));
  }
  if (arg === 'go') {
    const d = JSON.parse(await env.RATE_LIMIT.get('bc:draft') || 'null');
    if (!d) return say('Сначала черновик: ответь на пост командой /adcast Текст кнопки | https://ссылка');
    if (job && job.status === 'run') return say('Уже идёт рассылка. /adcast status или /adcast stop');
    const work = (async () => {
      const ids = await collectAllUserIds(env);
      // Старт через 2 минуты: список должен успеть разойтись по KV до первой пачки.
      const j = { ...d, status: 'run', total: ids.length, startAt: Date.now() + 120000, batches: Math.ceil(ids.length / ADCAST_BATCH) };
      await env.RATE_LIMIT.put(`bc:ids:${d.id}`, JSON.stringify(ids), { expirationTtl: 30 * 864e2 });
      await env.RATE_LIMIT.put('bc:job', JSON.stringify(j));
      await env.RATE_LIMIT.delete('bc:draft');
      await say(`🚀 Рассылка ${d.id}: ${ids.length} человек, старт через 2 минуты, ~${j.batches} мин.\nСтатус: /adcast status, стоп: /adcast stop`);
    })().catch((e) => say('⚠️ Не запустилась: ' + String(e && e.message || e).slice(0, 200)));
    if (ctx) ctx.waitUntil(work); else await work;
    return say('⏳ Собираю список получателей...');
  }
  const m = arg.match(/^(\S.*?)\s*\|\s*(https:\/\/\S+)$/);
  if (!reply || !m) {
    return say('Рекламная рассылка по боту:\n\n'
      + '1) Пришли мне пост целиком (текст, картинка, «Реклама. … erid: …»)\n'
      + '2) Ответь на него: /adcast Текст кнопки | https://ссылка\n'
      + '   — я пришлю тебе пробник, как его увидят люди\n'
      + '3) /adcast go — запуск (пачками по 200 в минуту, только RU, без отписавшихся)\n\n'
      + '/adcast status — сколько ушло и сколько кликов\n/adcast stop — остановить');
  }
  const d = { id: Date.now().toString(36), from: chat, mid: reply.message_id, btn: m[1].slice(0, 64), url: m[2], created: Date.now() };
  await env.RATE_LIMIT.put('bc:draft', JSON.stringify(d), { expirationTtl: 3 * 864e2 });
  const r = await tgApi(env, 'copyMessage', { chat_id: chat, from_chat_id: chat, message_id: d.mid, reply_markup: adcastKb(env, d) });
  return say(r?.ok ? '☝️ Так увидят люди. Кнопка ведёт через наш счётчик кликов. Запуск: /adcast go'
    : `⚠️ Пробник не отправился: ${r?.description || 'ошибка'}`);
}

async function adcastStatus(env, job) {
  let sent = 0, fail = 0, skip = 0, done = 0;
  const rs = await Promise.all(Array.from({ length: job.batches || 0 }, (_, k) => env.RATE_LIMIT.get(`bc:r:${job.id}:${k}`)));
  for (const raw of rs) if (raw) { const r = JSON.parse(raw); sent += r.sent; fail += r.fail; skip += r.skip; done++; }
  const clicks = parseInt(await env.RATE_LIMIT.get(`bc:clk:${job.id}`) || '0', 10);
  const st = { run: '▶️ идёт', stop: '⏹ остановлена', done: '✅ закончена' }[job.status] || job.status;
  return `📣 Рассылка ${job.id} — ${st}\nПачек: ${done} из ${job.batches}\n`
    + `Доставлено: ${sent}\nНе доставлено (заблокировали бота и т.п.): ${fail}\nПропущено (отписка / не RU): ${skip}\n`
    + `Всего в списке: ${job.total}\nКликов по кнопке: ${clicks}${sent ? ` (${(clicks / sent * 100).toFixed(1)}%)` : ''}`;
}

async function adcastTick(env) {
  const job = JSON.parse(await env.RATE_LIMIT.get('bc:job') || 'null');
  if (!job || job.status !== 'run') return;
  const k = Math.floor((Date.now() - job.startAt) / 60000);
  if (k < 0) return;
  if (k >= job.batches) {
    job.status = 'done'; await env.RATE_LIMIT.put('bc:job', JSON.stringify(job));
    await tgApi(env, 'sendMessage', { chat_id: job.from, text: await adcastStatus(env, job) });
    return;
  }
  if (await env.RATE_LIMIT.get(`bc:r:${job.id}:${k}`)) return;   // эту пачку уже отправили
  const ids = JSON.parse(await env.RATE_LIMIT.get(`bc:ids:${job.id}`) || '[]').slice(k * ADCAST_BATCH, (k + 1) * ADCAST_BATCH);
  const r = { sent: 0, fail: 0, skip: 0 };
  const kb = adcastKb(env, job);
  for (let i = 0; i < ids.length; i += ADCAST_GROUP) {
    await Promise.all(ids.slice(i, i + ADCAST_GROUP).map(async (id) => {
      const [no, lang] = await Promise.all([env.RATE_LIMIT.get(`nomail:${id}`), env.RATE_LIMIT.get(`lang:${id}`)]);
      if (no || lang === 'en') { r.skip++; return; }
      const res = await tgApi(env, 'copyMessage', { chat_id: id, from_chat_id: job.from, message_id: job.mid, reply_markup: kb });
      if (res?.ok) r.sent++; else r.fail++;
    }));
    await new Promise((res) => setTimeout(res, 1000));
  }
  await env.RATE_LIMIT.put(`bc:r:${job.id}:${k}`, JSON.stringify(r), { expirationTtl: 30 * 864e2 });
}

// Клик по кнопке рекламы: считаем и уводим на сайт рекламодателя.
// ponytail: счётчик read-modify-write, одновременные клики теряют единицы — для отчёта хватает.
async function adcastClick(env, id) {
  const link = await env.RATE_LIMIT.get(`golink:${id}`);   // посты канала из черновиков (chDraftCallback)
  if (link) {
    const k = `bc:clk:${id}`;
    await env.RATE_LIMIT.put(k, String(parseInt(await env.RATE_LIMIT.get(k) || '0', 10) + 1), { expirationTtl: 365 * 864e2 });
    return Response.redirect(link, 302);
  }
  const job = JSON.parse(await env.RATE_LIMIT.get('bc:job') || 'null')
    || JSON.parse(await env.RATE_LIMIT.get('bc:draft') || 'null');
  if (!job || job.id !== id) return new Response('Not found', { status: 404 });
  const key = `bc:clk:${id}`;
  await env.RATE_LIMIT.put(key, String(parseInt(await env.RATE_LIMIT.get(key) || '0', 10) + 1), { expirationTtl: 90 * 864e2 });
  return Response.redirect(job.url, 302);
}

// Собирает уникальные tgid из всех KV-префиксов, где встречается id пользователя —
// используется только для /broadcast. Новых пользователей (после деплоя этой фичи) полностью
// покрывает user:tgid (пишется на каждое входящее сообщение); задним числом подтягиваем ещё
// из orders:/unlim:/credits:/qw:/lang: — так рассылка захватит и тех, кто писал боту раньше.
async function collectAllUserIds(env) {
  const ids = new Set();
  const prefixes = ['user:', 'orders:', 'unlim:', 'credits:', 'lang:'];
  for (const prefix of prefixes) {
    let cursor;
    do {
      const page = await env.RATE_LIMIT.list({ prefix, cursor });
      for (const k of page.keys) {
        const rest = k.name.slice(prefix.length);
        const id = rest.split(':')[0];
        if (/^\d+$/.test(id)) ids.add(id);
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  }
  let cursor;
  do {
    const page = await env.RATE_LIMIT.list({ prefix: 'qw:', cursor });
    for (const k of page.keys) {
      const parts = k.name.split(':'); // qw:tgid:weekBucket
      if (parts[1] && /^\d+$/.test(parts[1])) ids.add(parts[1]);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return [...ids];
}

async function attributeReferral(env, tgid, code) {
  const ref = await getRef(env, code);
  if (!ref) return; // код не создан админом — игнорируем мусорные ссылки
  if (ref.personal && String(ref.ownerTgid) === String(tgid)) return; // нельзя рефералить самого себя
  // Партнёр по своей же ссылке: иначе любой через анкету получает −15% и 30% себе же.
  if (await refOwner(env, code) === String(tgid)) return;
  const already = await env.RATE_LIMIT.get(`refby:${tgid}`);
  if (already) return;
  await env.RATE_LIMIT.put(`refby:${tgid}`, code);
  ref.clicks = (ref.clicks || 0) + 1;
  let gaveJoinBonus = false;
  if (ref.personal) {
    // Мгновенная награда за переход по личной реф-ссылке: и другу, и владельцу ссылки — по 1 анализу.
    const friendCur = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
    await env.RATE_LIMIT.put(`credits:${tgid}`, String(friendCur + 1));
    const ownerCur = parseInt(await env.RATE_LIMIT.get(`credits:${ref.ownerTgid}`) || '0', 10);
    await env.RATE_LIMIT.put(`credits:${ref.ownerTgid}`, String(ownerCur + 1));
    ref.creditsEarned = (ref.creditsEarned || 0) + 1;
    gaveJoinBonus = true;
  }
  await env.RATE_LIMIT.put(`ref:${code}`, JSON.stringify(ref));
  return gaveJoinBonus;
}
// Выручка в рублях для отчёта партнёру — по фактически уплаченной сумме (с учётом скидки), если она
// известна и уже в рублях (card/rub/crypto); для stars (не рублёвая валюта) — приблизительно
// масштабируем номинал по факту оплаченных звёзд, чтобы скидка тоже отражалась пропорционально.
function packRevenueRub(pack, method, paidAmount) {
  if (!pack) return 0;
  if (method === 'card' || method === 'rub' || method === 'crypto') return paidAmount != null ? paidAmount : (pack.lavaRub || pack.rub || 0);
  if (method === 'stars' && pack.stars && paidAmount != null) return Math.round((pack.rub || 0) * paidAmount / pack.stars);
  return pack.rub || 0;
}
// Какой промокод (если был) привёл к этой покупке — только ДЛЯ ОТОБРАЖЕНИЯ в истории/статистике,
// не влияет на начисления (те уже посчитаны выше по pendingDiscount/pendingMediaPromo). Читаем
// pendingMediaPromo, НЕ удаляя его — это сделает trackMediaPromoPurchase сам чуть позже.
async function peekOrderPromoCode(env, tgid) {
  const media = await env.RATE_LIMIT.get(`pendingMediaPromo:${tgid}`);
  if (media) return media;
  const code = await env.RATE_LIMIT.get(`pendingPromoCodeForOrder:${tgid}`);
  if (code) await env.RATE_LIMIT.delete(`pendingPromoCodeForOrder:${tgid}`);
  return code || null;
}
// Медиа-промокод (тип «media», отдельный от ref:-системы) — если у покупателя есть отложенный
// код, засчитываем всю выручку/комиссию ЕМУ и возвращаем true, чтобы вызывающий код НЕ дёргал
// ещё и trackReferralPurchase — так одна покупка не оплачивается дважды двум разным медийкам.
async function trackMediaPromoPurchase(env, tgid, pack, method, paidAmount) {
  try {
    const code = await env.RATE_LIMIT.get(`pendingMediaPromo:${tgid}`);
    if (!code) return false;
    await env.RATE_LIMIT.delete(`pendingMediaPromo:${tgid}`);
    const raw = await env.RATE_LIMIT.get(`promo:${code}`);
    if (!raw) return true; // код удалили админом между активацией и оплатой — не начисляем никому
    const promo = JSON.parse(raw);
    if (promo.mediaPct == null) return true;
    if (String(promo.ownerTgid || '') === String(tgid)) return true; // свой промокод — без комиссии себе
    promo.purchases = (promo.purchases || 0) + 1;
    promo.revenueRub = (promo.revenueRub || 0) + packRevenueRub(pack, method, paidAmount);
    await env.RATE_LIMIT.put(`promo:${code}`, JSON.stringify(promo), { expirationTtl: 60 * 60 * 24 * 90 });
    return true;
  } catch { return false; }
}
// Вызывается после любой успешной оплаты (Stars/ЮKassa, Lava.top, CryptoBot).
async function trackReferralPurchase(env, tgid, pack, method, paidAmount) {
  try {
    // pendingRefCode (из промокода «для медийки») перебивает обычную привязку по реф-ссылке —
    // именно эта покупка засчитается указанному в промокоде партнёру, а не тому, чья ссылка
    // была использована при первом заходе (если она вообще была).
    const override = await env.RATE_LIMIT.get(`pendingRefCode:${tgid}`);
    const code = override || await env.RATE_LIMIT.get(`refby:${tgid}`);
    if (!code) return;
    const ref = await getRef(env, code);
    if (!ref) return;
    ref.purchases = (ref.purchases || 0) + 1;
    if (ref.personal) {
      // Награда владельцу персональной ссылки — +1 анализ за любую покупку по ней (не % от суммы).
      if (String(ref.ownerTgid) !== String(tgid)) {
        const cur = parseInt(await env.RATE_LIMIT.get(`credits:${ref.ownerTgid}`) || '0', 10);
        await env.RATE_LIMIT.put(`credits:${ref.ownerTgid}`, String(cur + 1));
        ref.creditsEarned = (ref.creditsEarned || 0) + 1;
      }
    } else {
      ref.revenueRub = (ref.revenueRub || 0) + packRevenueRub(pack, method, paidAmount);
    }
    await env.RATE_LIMIT.put(`ref:${code}`, JSON.stringify(ref));
    if (override) await env.RATE_LIMIT.delete(`pendingRefCode:${tgid}`); // одноразовое переключение
  } catch { /* учёт рефералки не должен ронять оплату */ }
}
// Персональные ссылки (каждый пользователь может сделать свою в главном боте) не показываем
// в админ-панели медийок — иначе список зарастёт сотнями пользовательских кодов.
async function nonPersonalRefCodes(env) {
  // ponytail: только первая 1000 ключей — каждый код читается отдельно, а весь список (3300+, в основном
  // личные U…) упёрся бы в лимит ~1000 операций KV на запрос. Чинить фильтром личных кодов до чтения.
  const list = await env.RATE_LIMIT.list({ prefix: 'ref:' });
  const codes = list.keys.map((k) => k.name.slice(4)).sort();
  const flags = await Promise.all(codes.map((c) => getRef(env, c)));
  return codes.filter((_, i) => !flags[i]?.personal);
}
// Кликабельный список — по одной кнопке на код, вместо простыни текста.
async function refListKb(env, backCb) {
  const codes = await nonPersonalRefCodes(env);
  const rows = codes.map((code) => ([{ text: `🔗 ${code}`, callback_data: `refview:${code}` }]));
  rows.push([{ text: '+ Создать реф-ссылку', callback_data: 'admrefadd' }]);
  rows.push([{ text: '← Admin', callback_data: backCb || 'admin' }]);
  return { text: codes.length ? `🔗 Реферальные ссылки (${codes.length}) — жми на код для деталей:` : '🔗 Реферальных ссылок пока нет.', kb: { inline_keyboard: rows } };
}
function refLink(env, code) { return `https://t.me/${env.BOT_USERNAME || 'faceratepay_bot'}?start=ref_${code}`; }
// Полная карточка одного кода — ссылка + все цифры, для админа (в обоих ботах).
async function refDetailText(env, code) {
  const r = await getRef(env, code);
  if (!r) return `Код ${code} не найден.`;
  const owner = await refOwner(env, code);
  return `🔗 <b>${code}</b>${r.label ? ' — ' + r.label : ''}\n\n`
    + `Ссылка: ${refLink(env, code)}\n\n`
    + `Переходов: ${r.clicks || 0}\n`
    + `Покупок: ${r.purchases || 0}\n`
    + `Выручка: ~${r.revenueRub || 0}₽\n`
    + `Комиссия медийки: ${r.pct || 0}% → ~${refPayout(r)}₽\n`
    + `Скидка покупателю по ссылке: ${r.buyerPct || 0}%\n`
    + `Владелец в @FaceRateMedia_bot: ${owner ? 'id ' + owner : 'ещё не привязал'}\n`
    + `Создан: ${new Date(r.createdAt || 0).toLocaleDateString('ru-RU')}`;
}
async function refListText(env) {
  const codes = await nonPersonalRefCodes(env);
  if (!codes.length) return '🔗 Реферальных ссылок пока нет.';
  const lines = [];
  for (const code of codes) {
    const r = await getRef(env, code);
    if (!r) continue;
    lines.push(`🔗 ${code}${r.label ? ' (' + r.label + ')' : ''} — ${r.clicks || 0} перех., ${r.purchases || 0} покупок, ~${r.revenueRub || 0}₽, ${r.pct || 0}% → ~${refPayout(r)}₽ медийке`);
  }
  return `🔗 Реферальные ссылки (${lines.length}):\n\n` + lines.join('\n');
}

// ─── Привязка реф-кода к аккаунту медийщика (для бота @media-бот, самостоятельная статистика) ───
// refowner:КОД     — tgid медийщика, которому принадлежит код (один раз, не переписывается).
// refowned:tgid    — JSON-массив кодов, привязанных этим медийщиком (можно несколько).
async function refOwner(env, code) { return await env.RATE_LIMIT.get(`refowner:${code}`); }
async function ownedCodes(env, tgid) {
  const raw = await env.RATE_LIMIT.get(`refowned:${tgid}`);
  try { return raw ? JSON.parse(raw) : []; } catch { return []; }
}
async function claimRef(env, tgid, code) {
  await env.RATE_LIMIT.put(`refowner:${code}`, String(tgid));
  const list = await ownedCodes(env, tgid);
  if (!list.includes(code)) list.push(code);
  await env.RATE_LIMIT.put(`refowned:${tgid}`, JSON.stringify(list));
}
// ─── Промокоды, которые медийщик создаёт СЕБЕ сам в @media-боте (без админа) ───
// promoowned:tgid — JSON-массив кодов, созданных этим медийщиком. % медийке (mediaPct)
// ВСЕГДА наследуется от его уже привязанного реф-кода (ref.pct) — сам медийщик процент
// себе назначить не может, только выбирает скидку покупателю и текст самого кода.
async function ownedPromoCodes(env, tgid) {
  const raw = await env.RATE_LIMIT.get(`promoowned:${tgid}`);
  try { return raw ? JSON.parse(raw) : []; } catch { return []; }
}
async function addOwnedPromo(env, tgid, code) {
  const list = await ownedPromoCodes(env, tgid);
  if (!list.includes(code)) list.push(code);
  await env.RATE_LIMIT.put(`promoowned:${tgid}`, JSON.stringify(list));
}
// ─── Заработок и выплаты медийщика — считаем ОБА источника (реф-ссылки + свои промокоды)
// в одну сумму, чтобы «доступно к выводу» было честным итогом, а не двумя разрозненными числами. ───
const PAYOUT_MIN_RUB = 100;
async function myPaidOut(env, tgid) { return parseInt(await env.RATE_LIMIT.get(`mediaPaidOut:${tgid}`) || '0', 10); }
async function myEarnedTotal(env, tgid) {
  let total = 0;
  for (const code of await ownedCodes(env, tgid)) {
    const r = await getRef(env, code);
    if (r) total += refPayout(r);
  }
  for (const code of await ownedPromoCodes(env, tgid)) {
    const raw = await env.RATE_LIMIT.get(`promo:${code}`);
    if (!raw) continue;
    let p; try { p = JSON.parse(raw); } catch { continue; }
    total += Math.round((p.revenueRub || 0) * (p.mediaPct || 0) / 100);
  }
  return total;
}
// Резервируем уже поданные, но ещё не одобренные заявки этого же медийщика — иначе можно
// подать несколько заявок подряд, каждая по отдельности укладывается в баланс, а вместе
// в сумме превышают заработанное (если админ одобрит все).
async function myPendingPayoutTotal(env, tgid) {
  const pending = await pendingPayouts(env);
  return pending.filter((p) => String(p.tgid) === String(tgid)).reduce((s, p) => s + p.amount, 0);
}
async function myAvailableBalance(env, tgid) {
  const reserved = await myPendingPayoutTotal(env, tgid);
  return Math.max(0, (await myEarnedTotal(env, tgid)) - (await myPaidOut(env, tgid)) - reserved);
}
async function myEarningsText(env, tgid) {
  const refCodes = await ownedCodes(env, tgid);
  const promoCodes = await ownedPromoCodes(env, tgid);
  if (!refCodes.length && !promoCodes.length) {
    return '📊 У тебя пока нет привязанных кодов. Нажми «🔑 Привязать код» и отправь код, который тебе выдали.';
  }
  const lines = [];
  let total = 0;
  for (const code of refCodes) {
    const r = await getRef(env, code);
    if (!r) continue;
    const payout = refPayout(r);
    total += payout;
    lines.push(`🔗 ${code} — ${r.clicks || 0} переходов, ${r.purchases || 0} покупок\nЗаработано: ~${payout}₽ (${r.pct || 0}% от ~${r.revenueRub || 0}₽)`);
  }
  for (const code of promoCodes) {
    const raw = await env.RATE_LIMIT.get(`promo:${code}`);
    if (!raw) continue;
    let p; try { p = JSON.parse(raw); } catch { continue; }
    const earned = Math.round((p.revenueRub || 0) * (p.mediaPct || 0) / 100);
    total += earned;
    lines.push(`🎟 ${code} — ${p.purchases || 0} покупок по промокоду\nЗаработано: ~${earned}₽ (${p.mediaPct || 0}% от ~${p.revenueRub || 0}₽)${p.discount ? `, скидка покупателю ${p.discount}%` : ''}`);
  }
  const paid = await myPaidOut(env, tgid);
  const reserved = await myPendingPayoutTotal(env, tgid);
  const available = Math.max(0, total - paid - reserved);
  return `📊 Твоя статистика:\n\n` + lines.join('\n\n') +
    `\n\n💰 Всего заработано: ~${total}₽\n💸 Уже выведено: ${paid}₽` +
    (reserved > 0 ? `\n⏳ В заявках на рассмотрении: ${reserved}₽` : '') +
    `\n✅ Доступно к выводу: ${available}₽`;
}
// ─── Заявки на вывод ─── payout:<ID> — сама заявка; payoutqueue — JSON-массив ID
// заявок в статусе pending (для панели админа). Списание с баланса медийщика
// (mediaPaidOut:tgid) происходит ТОЛЬКО при одобрении — до этого заявка ни на что
// не влияет и её можно отклонить без последствий.
async function createPayoutRequest(env, tgid, amount, requisites) {
  const id = genOrderId();
  const req = { id, tgid: String(tgid), amount, requisites, ts: Date.now(), status: 'pending' };
  await env.RATE_LIMIT.put(`payout:${id}`, JSON.stringify(req), { expirationTtl: 60 * 60 * 24 * 90 });
  const queue = await getList(env, 'payoutqueue');
  queue.unshift(id);
  await putList(env, 'payoutqueue', queue.slice(0, 50));
  return req;
}
async function pendingPayouts(env) {
  const queue = await getList(env, 'payoutqueue');
  const pending = [];
  for (const id of queue) {
    const raw = await env.RATE_LIMIT.get(`payout:${id}`);
    if (!raw) continue;
    const r = JSON.parse(raw);
    if (r.status === 'pending') pending.push(r);
  }
  return pending;
}
async function payoutQueueKb(env) {
  const pending = await pendingPayouts(env);
  if (!pending.length) return { text: '💳 Заявок на вывод в ожидании нет.', kb: { inline_keyboard: [[{ text: '← Меню', callback_data: 'menu' }]] } };
  const line = (r) => {
    const d = new Date(r.ts).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return `💳 <b>${r.id}</b> — ${r.amount}₽ — id ${r.tgid} — ${d}\nРеквизиты: ${r.requisites}`;
  };
  const rows = pending.map((r) => ([
    { text: `✅ ${r.id} (${r.amount}₽)`, callback_data: `payoutapprove:${r.id}` },
    { text: '❌', callback_data: `payoutreject:${r.id}` },
  ]));
  rows.push([{ text: '← Меню', callback_data: 'menu' }]);
  return { text: `💳 Заявки на вывод в ожидании (${pending.length}):\n\n` + pending.map(line).join('\n\n'), kb: { inline_keyboard: rows } };
}
async function approvePayout(env, id) {
  const raw = await env.RATE_LIMIT.get(`payout:${id}`);
  if (!raw) return { ok: false, text: `❌ Заявка ${id} не найдена.` };
  const r = JSON.parse(raw);
  if (r.status !== 'pending') return { ok: false, text: `⚠️ Заявка ${id} уже обработана (${r.status}).` };
  r.status = 'approved';
  await env.RATE_LIMIT.put(`payout:${id}`, JSON.stringify(r), { expirationTtl: 60 * 60 * 24 * 90 });
  const paid = await myPaidOut(env, r.tgid);
  await env.RATE_LIMIT.put(`mediaPaidOut:${r.tgid}`, String(paid + r.amount));
  return { ok: true, text: `✅ Заявка ${id} одобрена, ${r.amount}₽ списано с баланса id ${r.tgid}.`, tgid: r.tgid, amount: r.amount };
}
async function rejectPayout(env, id) {
  const raw = await env.RATE_LIMIT.get(`payout:${id}`);
  if (!raw) return { ok: false, text: `❌ Заявка ${id} не найдена.` };
  const r = JSON.parse(raw);
  if (r.status !== 'pending') return { ok: false, text: `⚠️ Заявка ${id} уже обработана (${r.status}).` };
  r.status = 'rejected';
  await env.RATE_LIMIT.put(`payout:${id}`, JSON.stringify(r), { expirationTtl: 60 * 60 * 24 * 90 });
  return { ok: true, text: `❌ Заявка ${id} отклонена, баланс id ${r.tgid} не тронут.`, tgid: r.tgid, amount: r.amount };
}
function mediaMenuKb(isAdmin) {
  const rows = [
    [{ text: '🤝 Стать партнёром', callback_data: 'apply' }],
    [{ text: '📝 Примеры постов', callback_data: 'examples' }, { text: '💬 Обсудить условия', callback_data: 'talk' }],
    [{ text: '🔑 Привязать код', callback_data: 'claim' }],
    [{ text: '➕ Создать промокод', callback_data: 'newpromo' }],
    [{ text: '📊 Моя статистика', callback_data: 'mystats' }],
    [{ text: '🎬 Мои публикации', callback_data: 'pubs' }],
    [{ text: '💸 Запросить вывод', callback_data: 'withdraw' }],
  ];
  if (isAdmin) {
    rows.push([{ text: '📋 Все рефералки', callback_data: 'alladmin' }]);
    rows.push([{ text: '💳 Заявки на вывод', callback_data: 'payoutqueue' }]);
    rows.push([{ text: '🎬 Публикации на проверке', callback_data: 'pubqueue' }]);
  }
  return { inline_keyboard: rows };
}
// ─── Партнёрка на автомате (09.12.2026) ───
// Блогер жмёт «Стать партнёром» на facerate.ru/media.html → @FaceRateMedia_bot?start=partner →
// анкета (соцсеть, ссылка, подписчики, просмотры) → сразу реф-ссылка и промокод с одним и тем же
// словом, ставка одна для всех. Индивидуальные условия — кнопка «Обсудить», уходит админам.
// partnerapp:tgid — анкета и выданный код; medapply:tgid — шаг анкеты (час).
const PARTNER_PCT = 30;        // % партнёру с каждой покупки по его ссылке/коду
const PARTNER_BUYER_PCT = 15;  // скидка его подписчикам
const PARTNER_MANAGER = '@faceratemanager';
const PARTNER_NETS = ['Telegram', 'TikTok', 'YouTube', 'Instagram', 'VK', 'Другое'];
// «12к», «1.5k», «2 млн», «12 000» → число; мусор → NaN.
function parseCount(t) {
  const m = String(t).toLowerCase().replace(/\s+/g, '').replace(',', '.').match(/^(\d+(?:\.\d+)?)(к|k|тыс\.?|м|m|млн)?$/);
  if (!m) return NaN;
  const mul = !m[2] ? 1 : /^(к|k|тыс)/.test(m[2]) ? 1e3 : 1e6;
  return Math.round(parseFloat(m[1]) * mul);
}
// Код из ника: латиница и цифры, 3-16 символов; занят в ref: или promo: — добавляем цифру.
async function partnerCode(env, username, tgid) {
  let base = String(username || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 14);
  if (base.length < 3) base = 'FR' + String(tgid).slice(-5);
  for (let i = 0; i < 50; i++) {
    const code = i ? base + (i + 1) : base;
    if (!(await refExists(env, code)) && !(await env.RATE_LIMIT.get(`promo:${code}`))) return code;
  }
  return 'FR' + String(tgid);
}
async function partnerApp(env, tgid) {
  try { return JSON.parse(await env.RATE_LIMIT.get(`partnerapp:${tgid}`) || 'null'); } catch { return null; }
}
const fmtCount = (n) => Number(n || 0).toLocaleString('ru-RU');
function partnerKitText(env, code) {
  return `✅ Ты партнёр FaceRate!\n\n`
    + `🔗 Твоя ссылка: ${refLink(env, code)}\n`
    + `🎟 Твой промокод: ${code} (вводится в @${env.BOT_USERNAME || 'faceratepay_bot'} → «🎁 Ввести промокод»)\n\n`
    + `Условия:\n• подписчикам −${PARTNER_BUYER_PCT}% на все тарифы по ссылке или промокоду\n`
    + `• тебе ${PARTNER_PCT}% с каждой их покупки, не только с первой\n`
    + `• вывод от ${PAYOUT_MIN_RUB}₽ кнопкой «💸 Запросить вывод»\n\n`
    + `Ссылку ставь в посты и описание профиля, промокод — в видео, где ссылка не кликается. `
    + `Готовые тексты — «📝 Примеры постов». Свою покупку по своей ссылке или коду в заработок не засчитываем.\n\n`
    + `Хочешь другие условия или формат — «💬 Обсудить условия».`;
}
function partnerExamples(env, code) {
  const link = code ? refLink(env, code) : '[твоя ссылка]';
  const promo = code || '[твой промокод]';
  const bot = '@' + (env.BOT_USERNAME || 'faceratepay_bot');
  return [
    `📝 Пост для Telegram или VK:\n\n`
      + `Узнал, на сколько баллов тянет моё лицо 👀\n\n`
      + `FaceRate разбирает лицо по одному фото:\n• 3D-сетка из 478 точек\n• симметрия, пропорции, кантал тилт, челюсть\n`
      + `• балл по шкале PSL и оценка каждой черты\n• что реально можно подтянуть, а что нет\n\n`
      + `Скан прямо на телефоне, за полминуты. Первый разбор бесплатно за подписку на их канал.\n\n`
      + `По моей ссылке −${PARTNER_BUYER_PCT}% на все тарифы:\n👉 ${link}\n\nКидайте в комменты свой балл, сравним 👇`,
    `🎬 Подписи для TikTok, Shorts, Reels (ссылка там не кликается — даём промокод):\n\n`
      + `1) Проверил лицо нейросетью по шкале PSL. Ставь свой балл в комменты 👇 Промокод ${promo} — −${PARTNER_BUYER_PCT}% в ${bot}\n\n`
      + `2) 478 точек на лице и честный балл за 30 секунд. Ссылка в профиле, промокод ${promo} −${PARTNER_BUYER_PCT}%\n\n`
      + `3) Что у меня с симметрией и челюстью по мнению ИИ 😳 Пробуй сам: ${bot}, код ${promo}\n\n`
      + `Идеи для ролика: реакция на свой балл; «до и после» стрижки или ухода; сравнить свой балл с другом.`,
    `📱 Для сторис:\n\nМой балл PSL — ? 😏 Проверь свой: ${link}\n−${PARTNER_BUYER_PCT}% по ссылке\n\n`
      + `Нельзя: обещать изменение лица или костей, оценивать чужие фото без согласия, целиться в аудиторию младше 18. `
      + `Реклама по закону маркируется («Реклама» + erid) — если нужен erid, напиши в «💬 Обсудить условия».`,
  ];
}
async function partnerFinish(env, tgid, username, a) {
  const code = await partnerCode(env, username, tgid);
  await createRef(env, code, `${a.net} ${a.link} · ${fmtCount(a.subs)} подп / ${fmtCount(a.views)} просм`, PARTNER_PCT);
  await setRefBuyerPct(env, code, PARTNER_BUYER_PCT);
  await claimRef(env, tgid, code);
  // Тот же код промокодом: в видео ссылку не нажать, а слово запоминается. Без TTL — сам промокод
  // при активации продлевает себе 90 дней, неиспользуемый партнёрский код не должен умирать молча.
  await env.RATE_LIMIT.put(`promo:${code}`, JSON.stringify({ uses: 999999, max: 999999, mediaPct: PARTNER_PCT, discount: PARTNER_BUYER_PCT, revenueRub: 0, purchases: 0, ownerTgid: String(tgid) }));
  await addOwnedPromo(env, tgid, code);
  const { step, ...rest } = a; const app = { ...rest, code, username: username || '', ts: Date.now() };
  await env.RATE_LIMIT.put(`partnerapp:${tgid}`, JSON.stringify(app));
  const who = username ? '@' + escHtml(username) : `<a href="tg://user?id=${tgid}">id ${tgid}</a>`;
  for (const adminId of adminIds(env)) {
    await mediaApi(env, 'sendMessage', { chat_id: adminId, parse_mode: 'HTML',
      text: `🤝 Новый партнёр ${who}\n\n${escHtml(a.net)}: ${escHtml(a.link)}\nПодписчиков: ${fmtCount(a.subs)}, просмотров: ${fmtCount(a.views)}\nКод: <b>${code}</b> (${PARTNER_PCT}% / −${PARTNER_BUYER_PCT}%)` });
  }
  return code;
}
// ─── Публикации партнёров (11.12.2026) ───
// Партнёр присылает ссылку на пост/ролик про FaceRate → карточка админам с кнопками наград. Каждая
// ступень выдаётся по одному разу на публикацию и ТОЛЬКО после ручного подтверждения админа: просмотры
// мы не видим, проверяет человек. Просмотры выросли — партнёр жмёт «📈», карточка приходит снова.
// pubs:{tgid} — его публикации [{id,url,ts,got:[ступени],no,ping}], pubq — очередь на проверку
// [{tgid,id}], pubseen:{ссылка} — одну ссылку не засчитать дважды (и двум партнёрам).
const PUB_TIERS = [
  ['post', 'публикация', 'credits', 1, '1 анализ'],
  ['1k', '1 000+ просмотров', 'credits', 5, '5 анализов'],
  ['10k', '10 000+ просмотров', 'pro', 0, 'Pro-разбор'],
  ['25k', '25 000+ просмотров', 'guide', 0, 'гайд с ведением'],
];
const PUB_PENDING_MAX = 5;   // столько публикаций одного партнёра может ждать проверки сразу
function pubKeyOf(url) {
  try {
    const u = new URL(url);
    const v = u.searchParams.get('v');
    return (u.hostname.replace(/^(www|m|vm|vt)\./, '') + u.pathname.replace(/\/+$/, '') + (v ? '?v=' + v : '')).toLowerCase().slice(0, 300);
  } catch { return null; }
}
async function pubsOf(env, tgid) { return getList(env, `pubs:${tgid}`); }
function pubStatus(p) {
  if (p.no) return '❌ не засчитана';
  const got = PUB_TIERS.filter((t) => (p.got || []).includes(t[0])).map((t) => t[4]);
  return got.length ? '🎁 ' + got.join(', ') : '⏳ на проверке';
}
async function pubsText(env, tgid) {
  const list = await pubsOf(env, tgid);
  const rules = '🎬 Публикации\n\nКидай сюда ссылки на свои посты и ролики про FaceRate с твоей ссылкой или промокодом. За каждую:\n'
    + PUB_TIERS.map((t) => `• ${t[1]}: ${t[4]}`).join('\n')
    + '\n\nНаграду выдаём после ручной проверки. Набрал просмотры — жми «📈» у публикации, проверим снова. Анализы и разборы падают на тот же Telegram-аккаунт на facerate.ru.';
  if (!list.length) return rules + '\n\nПока ни одной публикации.';
  return rules + '\n\n' + list.slice(0, 10).map((p, i) => `${i + 1}. ${p.url}\n${pubStatus(p)}`).join('\n\n');
}
function pubsKb(list) {
  const rows = [[{ text: '➕ Добавить публикацию', callback_data: 'pubadd' }]];
  list.slice(0, 10).forEach((p, i) => {
    if (!p.no && (p.got || []).length < PUB_TIERS.length) rows.push([{ text: `📈 Просмотры выросли: №${i + 1}`, callback_data: `pubping:${p.id}` }]);
  });
  rows.push([{ text: '← Меню', callback_data: 'menu' }]);
  return { inline_keyboard: rows };
}
async function pubCard(env, tgid, id) {
  const p = (await pubsOf(env, tgid)).find((x) => x.id === id);
  if (!p) return null;
  const a = await partnerApp(env, tgid);
  const who = a?.username ? '@' + escHtml(a.username) : `<a href="tg://user?id=${tgid}">id ${tgid}</a>`;
  const text = `🎬 Публикация партнёра ${who}${a ? ` (код <b>${escHtml(a.code)}</b>, ${escHtml(a.net)})` : ''}\n\n${escHtml(p.url)}\n\nСейчас: ${pubStatus(p)}\n\nПроверь сам и выбери, что засчитать. Партнёру уйдёт сообщение.`;
  const rows = PUB_TIERS.filter((t) => !(p.got || []).includes(t[0]) && !p.no)
    .map((t) => [{ text: `✅ ${t[1]} → ${t[4]}`, callback_data: `pubok:${tgid}:${id}:${t[0]}` }]);
  rows.push([{ text: '⏳ Пока рано', callback_data: `pubwait:${tgid}:${id}` }, { text: '❌ Не засчитывать', callback_data: `pubno:${tgid}:${id}` }]);
  return { text, kb: { inline_keyboard: rows } };
}
async function pubQueueRemove(env, tgid, id) {
  await putList(env, 'pubq', (await getList(env, 'pubq')).filter((q) => !(q.tgid === tgid && q.id === id)));
}
async function pubNotify(env, tgid, id) {
  const q = await getList(env, 'pubq');
  if (!q.some((x) => x.tgid === tgid && x.id === id)) { q.push({ tgid, id, ts: Date.now() }); await putList(env, 'pubq', q.slice(-200)); }
  const card = await pubCard(env, tgid, id);
  if (!card) return;
  for (const adminId of adminIds(env)) {
    await mediaApi(env, 'sendMessage', { chat_id: adminId, parse_mode: 'HTML', text: card.text, reply_markup: card.kb, disable_web_page_preview: true });
  }
}
// Админ нажал ступень. Повторное нажатие (вторая карточка, второй админ) ничего не выдаёт.
async function pubGrant(env, tgid, id, tier) {
  const t = PUB_TIERS.find((x) => x[0] === tier);
  const list = await pubsOf(env, tgid);
  const p = list.find((x) => x.id === id);
  if (!t || !p) return { text: 'Публикация не найдена.' };
  if (p.no) return { text: 'Эта публикация уже отклонена.' };
  if ((p.got || []).includes(tier)) return { text: `Уже выдано: ${t[4]}.` };
  p.got = [...(p.got || []), tier];
  await putList(env, `pubs:${tgid}`, list);
  if (t[2] === 'credits') {
    const cur = parseInt(await env.RATE_LIMIT.get(`credits:${tgid}`) || '0', 10);
    await env.RATE_LIMIT.put(`credits:${tgid}`, String(cur + t[3]));
  } else {
    await grantPack(env, tgid, PACKS[t[2]], 'ru');
  }
  if (PUB_TIERS.every((x) => p.got.includes(x[0]))) await pubQueueRemove(env, tgid, id);
  await mediaApi(env, 'sendMessage', { chat_id: tgid, disable_web_page_preview: true,
    text: `🎁 За публикацию ${p.url}\n${t[1]}: начислено ${t[4]}.${t[2] === 'guide' ? ' Гайд пришлёт @faceratepay_bot, если ты его запускал.' : ''}\n\nЗабрать на facerate.ru или в @faceratepay_bot с этим же Telegram.` });
  return { text: `✅ Выдано: ${t[4]}.` };
}

async function partnerTalk(env, tgid, username) {
  if (await env.RATE_LIMIT.get(`medtalk:${tgid}`)) return false;
  await env.RATE_LIMIT.put(`medtalk:${tgid}`, '1', { expirationTtl: 6 * 3600 });
  const a = await partnerApp(env, tgid);
  const who = username ? '@' + escHtml(username) : `<a href="tg://user?id=${tgid}">id ${tgid}</a>`;
  const info = a ? `\n${escHtml(a.net)}: ${escHtml(a.link)}\nПодписчиков: ${fmtCount(a.subs)}, просмотров: ${fmtCount(a.views)}\nКод: ${a.code}` : '\nАнкету не заполнял.';
  for (const adminId of adminIds(env)) {
    await mediaApi(env, 'sendMessage', { chat_id: adminId, parse_mode: 'HTML', text: `💬 Хочет обсудить условия: ${who}${info}` });
  }
  return true;
}
function partnerNetKb() {
  const rows = [];
  for (let i = 0; i < PARTNER_NETS.length; i += 2) rows.push(PARTNER_NETS.slice(i, i + 2).map((n, j) => ({ text: n, callback_data: `apnet:${i + j}` })));
  rows.push([{ text: '← Меню', callback_data: 'menu' }]);
  return { inline_keyboard: rows };
}
async function partnerStart(env, tgid, send) {
  const a = await partnerApp(env, tgid);
  if (a) return send(partnerKitText(env, a.code), mediaMenuKb(isAdminId(env, tgid)));
  await env.RATE_LIMIT.put(`medapply:${tgid}`, JSON.stringify({ step: 'net' }), { expirationTtl: 3600 });
  return send(`🤝 Партнёрка FaceRate: ${PARTNER_PCT}% с каждой покупки твоих подписчиков, им −${PARTNER_BUYER_PCT}%.\n\nЧетыре вопроса — и сразу получишь ссылку и промокод.\n\n1/4. Где твоя основная площадка?`, partnerNetKb());
}

function mediaApi(env, method, body) {
  return fetch(`https://api.telegram.org/bot${env.MEDIA_BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).then(r => r.json()).catch(e => ({ ok: false, description: e.message }));
}
// Бот для медийных партнёров: привязывают выданный им реф-код и сами следят за статистикой
// (переходы/покупки/выручка), без обращения в поддержку каждый раз.
async function mediaWebhook(request, env) {
  if (!env.MEDIA_WEBHOOK_SECRET || request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.MEDIA_WEBHOOK_SECRET) {
    return new Response('forbidden', { status: 403 });
  }
  let upd; try { upd = await request.json(); } catch { return new Response('ok'); }

  if (upd.callback_query) {
    const cq = upd.callback_query;
    const chat = cq.message.chat.id, tgid = String(cq.from.id), data = cq.data || '';
    const isAdmin = isAdminId(env, tgid);
    const reply = (text, kb, extra) => editOrSend((m, bd) => mediaApi(env, m, bd), chat, cq.message.message_id, text, kb, extra);
    await mediaApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
    // Ушёл из анкеты в другую кнопку — иначе следующий его текст (код, сумма) съест анкета.
    if (data !== 'apply' && !data.startsWith('apnet:')) await env.RATE_LIMIT.delete(`medapply:${tgid}`);
    if (data !== 'pubadd') await env.RATE_LIMIT.delete(`medpubwait:${tgid}`);
    if (data === 'apply') {
      await partnerStart(env, tgid, reply);
    } else if (data.startsWith('apnet:')) {
      const net = PARTNER_NETS[parseInt(data.slice(6), 10)];
      if (!net) return new Response('ok');
      await env.RATE_LIMIT.put(`medapply:${tgid}`, JSON.stringify({ step: 'link', net }), { expirationTtl: 3600 });
      await reply(`2/4. ${net}: пришли ссылку на аккаунт или @ник.`);
    } else if (data === 'examples') {
      const a = await partnerApp(env, tgid);
      const code = a ? a.code : (await ownedCodes(env, tgid))[0];
      for (const t of partnerExamples(env, code)) await mediaApi(env, 'sendMessage', { chat_id: chat, text: t, disable_web_page_preview: true });
      await mediaApi(env, 'sendMessage', { chat_id: chat, text: code ? 'Копируй и меняй под себя — главное, чтобы ссылка или промокод остались.' : 'Ссылку и промокод подставим, когда заполнишь анкету — «🤝 Стать партнёром».', reply_markup: mediaMenuKb(isAdmin) });
    } else if (data === 'talk') {
      const ok = await partnerTalk(env, tgid, cq.from.username);
      const tail = cq.from.username ? 'Менеджер напишет тебе в Telegram.' : `У тебя нет @ника, и мы не сможем написать первыми — напиши сам ${PARTNER_MANAGER}.`;
      await reply(ok ? `💬 Передал менеджеру. ${tail}

Можно и сразу: ${PARTNER_MANAGER} — расскажи, какой формат и условия хочешь.` : `💬 Уже передал, менеджер скоро ответит. Или напиши сам: ${PARTNER_MANAGER}.`, mediaMenuKb(isAdmin));
    } else if (data === 'claim') {
      await env.RATE_LIMIT.put(`medwait:${tgid}`, '1', { expirationTtl: 600 });
      await reply('🔑 Отправь одним сообщением код, который тебе дали (например ANNA).');
    } else if (data === 'mystats') {
      await reply(await myEarningsText(env, tgid), mediaMenuKb(isAdmin));
    } else if (data === 'newpromo') {
      const codes = await ownedCodes(env, tgid);
      if (!codes.length) {
        await reply('⚠️ Сначала привяжи свой реф-код через «🔑 Привязать код» — процент для промокода наследуется от него.', mediaMenuKb(isAdmin));
        return new Response('ok');
      }
      if (codes.length === 1) {
        await env.RATE_LIMIT.put(`medpromowiz:${tgid}`, JSON.stringify({ baseCode: codes[0] }), { expirationTtl: 600 });
        await reply('🎟 Скидка покупателю по этому промокоду?', mediaDiscountKb());
      } else {
        const rows = codes.map((c) => ([{ text: c, callback_data: `newpromobase:${c}` }]));
        rows.push([{ text: '← Меню', callback_data: 'menu' }]);
        await reply('🔗 На основе какого твоего кода создать промокод? (комиссия наследуется от него)', { inline_keyboard: rows });
      }
    } else if (data.startsWith('newpromobase:')) {
      const baseCode = data.slice(13);
      if (!(await ownedCodes(env, tgid)).includes(baseCode)) { await reply('⚠️ Это не твой код.', mediaMenuKb(isAdmin)); return new Response('ok'); }
      await env.RATE_LIMIT.put(`medpromowiz:${tgid}`, JSON.stringify({ baseCode }), { expirationTtl: 600 });
      await reply('🎟 Скидка покупателю по этому промокоду?', mediaDiscountKb());
    } else if (data.startsWith('pmdisc:')) {
      const wizRaw = await env.RATE_LIMIT.get(`medpromowiz:${tgid}`);
      if (!wizRaw) { await reply('⚠️ Сессия истекла, начни заново через «➕ Создать промокод».', mediaMenuKb(isAdmin)); return new Response('ok'); }
      const wiz = JSON.parse(wizRaw);
      const val = data.slice(7);
      if (val === 'custom') {
        await env.RATE_LIMIT.put(`medpromodiscwait:${tgid}`, '1', { expirationTtl: 600 });
        await reply('✏️ Отправь число от 0 до 30 одним сообщением.');
      } else {
        wiz.discount = parseInt(val, 10);
        await env.RATE_LIMIT.put(`medpromowiz:${tgid}`, JSON.stringify(wiz), { expirationTtl: 600 });
        await env.RATE_LIMIT.put(`medpromocodewait:${tgid}`, '1', { expirationTtl: 600 });
        await reply('🔤 Отправь код одним словом (например ANNA10).');
      }
    } else if (data === 'withdraw') {
      const available = await myAvailableBalance(env, tgid);
      if (available < PAYOUT_MIN_RUB) {
        await reply(`⚠️ Доступно к выводу: ${available}₽. Минимальная сумма вывода — ${PAYOUT_MIN_RUB}₽.`, mediaMenuKb(isAdmin));
        return new Response('ok');
      }
      await env.RATE_LIMIT.put(`medwithdrawamtwait:${tgid}`, '1', { expirationTtl: 600 });
      await reply(`💸 Доступно к выводу: ${available}₽.\n\nСколько рублей вывести? (минимум ${PAYOUT_MIN_RUB}₽)`);
    } else if (data === 'payoutqueue' && isAdmin) {
      const { text: pt, kb } = await payoutQueueKb(env);
      await reply(pt, kb, { parse_mode: 'HTML' });
    } else if (data.startsWith('payoutapprove:') && isAdmin) {
      const id = data.slice(14);
      const res = await approvePayout(env, id);
      const { text: pt, kb } = await payoutQueueKb(env);
      await reply(res.text + '\n\n' + pt, kb, { parse_mode: 'HTML' });
      if (res.ok) await mediaApi(env, 'sendMessage', { chat_id: res.tgid, text: `✅ Твоя заявка на вывод ${res.amount}₽ одобрена и будет отправлена по указанным реквизитам.` });
    } else if (data.startsWith('payoutreject:') && isAdmin) {
      const id = data.slice(13);
      const res = await rejectPayout(env, id);
      const { text: pt, kb } = await payoutQueueKb(env);
      await reply(res.text + '\n\n' + pt, kb, { parse_mode: 'HTML' });
      if (res.ok) await mediaApi(env, 'sendMessage', { chat_id: res.tgid, text: `❌ Твоя заявка на вывод ${res.amount}₽ отклонена. Напиши мне, если это ошибка.` });
    } else if (data === 'alladmin' && isAdmin) {
      const { text: rt, kb } = await refListKb(env, 'alladmin');
      kb.inline_keyboard[kb.inline_keyboard.length - 1] = [{ text: '← Меню', callback_data: 'menu' }];
      await reply(rt, kb);
    } else if (data.startsWith('refview:') && isAdmin) {
      await reply(await refDetailText(env, data.slice(8)), { inline_keyboard: [[{ text: '← Все рефералки', callback_data: 'alladmin' }]] }, { parse_mode: 'HTML' });
    } else if (data === 'pubs') {
      await reply(await pubsText(env, tgid), pubsKb(await pubsOf(env, tgid)), { disable_web_page_preview: true });
    } else if (data === 'pubadd') {
      if (!(await partnerApp(env, tgid)) && !(await ownedCodes(env, tgid)).length) {
        await reply('Сначала стань партнёром: получишь свою ссылку и промокод, их и ставь в публикации.', mediaMenuKb(isAdmin));
      } else {
        await env.RATE_LIMIT.put(`medpubwait:${tgid}`, '1', { expirationTtl: 600 });
        await reply('Пришли ссылку на пост или ролик одним сообщением (https://…).');
      }
    } else if (data.startsWith('pubping:')) {
      const id = data.slice(8);
      const list = await pubsOf(env, tgid);
      const p = list.find((x) => x.id === id);
      if (!p || p.no || (p.got || []).length >= PUB_TIERS.length) {
        await reply('По этой публикации проверять больше нечего.', pubsKb(list));
      } else if (p.ping && Date.now() - p.ping < 12 * 3600e3) {
        await reply('Уже отправили на проверку, посмотрим в ближайшее время. Повторно можно через 12 часов.', pubsKb(list));
      } else {
        p.ping = Date.now(); await putList(env, `pubs:${tgid}`, list);
        await pubNotify(env, tgid, id);
        await reply('📈 Отправили на проверку. Как подтвердим — придёт сообщение.', pubsKb(list));
      }
    } else if (data === 'pubqueue' && isAdmin) {
      const q = await getList(env, 'pubq');
      if (!q.length) { await reply('Очередь пуста.', mediaMenuKb(isAdmin)); return new Response('ok'); }
      const rows = q.slice(0, 15).map((x, i) => [{ text: `${i + 1}. id ${x.tgid} · ${new Date(x.ts + 3 * 3600e3).toISOString().slice(5, 16).replace('T', ' ')}`, callback_data: `pubcard:${x.tgid}:${x.id}` }]);
      rows.push([{ text: '← Меню', callback_data: 'menu' }]);
      await reply(`🎬 На проверке: ${q.length}`, { inline_keyboard: rows });
    } else if (/^pub(card|ok|no|wait):/.test(data) && isAdmin) {
      const [kind, ptg, pid, tier] = data.split(':');
      let note = '';
      if (kind === 'pubok') note = (await pubGrant(env, ptg, pid, tier)).text;
      if (kind === 'pubwait') { await pubQueueRemove(env, ptg, pid); note = '⏳ Убрал из очереди, партнёр сможет прислать снова через «📈».'; }
      if (kind === 'pubno') {
        const list = await pubsOf(env, ptg); const p = list.find((x) => x.id === pid);
        if (p && !p.no) {
          p.no = true; await putList(env, `pubs:${ptg}`, list); await pubQueueRemove(env, ptg, pid);
          await mediaApi(env, 'sendMessage', { chat_id: ptg, disable_web_page_preview: true, text: `Публикацию ${p.url} не засчитали. Если это ошибка, жми «💬 Обсудить условия».` });
        }
        note = '❌ Не засчитана.';
      }
      const card = await pubCard(env, ptg, pid);
      if (!card) await reply(note || 'Публикация не найдена.', mediaMenuKb(isAdmin));
      else await reply((note ? note + '\n\n' : '') + card.text, card.kb, { parse_mode: 'HTML', disable_web_page_preview: true });
    } else if (data === 'menu') {
      await reply('👋 Меню:', mediaMenuKb(isAdmin));
    }
    return new Response('ok');
  }

  const msg = upd.message;
  if (!msg || !msg.from || msg.from.is_bot) return new Response('ok');
  await rememberUsername(env, msg.from.username, msg.from.id).catch(() => {});
  const chat = msg.chat.id, tgid = String(msg.from.id);
  const text = (msg.text || '').trim();
  const isAdmin = isAdminId(env, tgid);

  const send = (t, kb) => mediaApi(env, 'sendMessage', { chat_id: chat, text: t, reply_markup: kb, disable_web_page_preview: true });
  if (/^\/start\s+partner$/.test(text)) {
    await partnerStart(env, tgid, send);
    return new Response('ok');
  }
  if (/^\/start(\s|$)/.test(text) || text === '/menu') {
    await env.RATE_LIMIT.delete(`medapply:${tgid}`);
    await mediaApi(env, 'sendMessage', {
      chat_id: chat,
      text: `👋 Привет! Это бот для партнёров FaceRate.\n\n🤝 Блогерам: ${PARTNER_PCT}% с каждой покупки твоих подписчиков, им −${PARTNER_BUYER_PCT}%. Анкета на минуту — и сразу ссылка, промокод и готовые тексты.\n\nУже дали код? Привяжи его, чтобы видеть переходы, покупки и заработок.`,
      reply_markup: mediaMenuKb(isAdmin),
    });
    return new Response('ok');
  }

  const apRaw = await env.RATE_LIMIT.get(`medapply:${tgid}`);
  if (apRaw && text && !text.startsWith('/')) {
    let a; try { a = JSON.parse(apRaw); } catch { a = { step: 'net' }; }
    const keep = (x) => env.RATE_LIMIT.put(`medapply:${tgid}`, JSON.stringify(x), { expirationTtl: 3600 });
    if (a.step === 'net') { await send('1/4. Выбери площадку кнопкой:', partnerNetKb()); return new Response('ok'); }
    if (a.step === 'link') {
      a.link = text.slice(0, 200); a.step = 'subs'; await keep(a);
      await send('3/4. Сколько у тебя подписчиков? Числом, можно «12к».');
      return new Response('ok');
    }
    const n = parseCount(text);
    if (!Number.isFinite(n) || n < 0) { await send('Не понял число. Пример: 12000 или 12к.'); return new Response('ok'); }
    if (a.step === 'subs') {
      a.subs = n; a.step = 'views'; await keep(a);
      await send('4/4. Сколько в среднем просмотров у поста или ролика?');
      return new Response('ok');
    }
    a.views = n;
    await env.RATE_LIMIT.delete(`medapply:${tgid}`);
    if (await partnerApp(env, tgid)) { const ex = await partnerApp(env, tgid); await send(partnerKitText(env, ex.code), mediaMenuKb(isAdmin)); return new Response('ok'); }
    const code = await partnerFinish(env, tgid, msg.from.username, a);
    await send(partnerKitText(env, code), mediaMenuKb(isAdmin));
    return new Response('ok');
  }

  if (text && !text.startsWith('/') && await env.RATE_LIMIT.get(`medpubwait:${tgid}`)) {
    await env.RATE_LIMIT.delete(`medpubwait:${tgid}`);
    const url = (text.match(/https?:\/\/\S+/) || [''])[0].slice(0, 300);
    const key = url && pubKeyOf(url);
    const list = await pubsOf(env, tgid);
    const back = { inline_keyboard: [[{ text: '🎬 Мои публикации', callback_data: 'pubs' }]] };
    if (!key) { await send('Нужна ссылка вида https://… Жми «➕ Добавить публикацию» и пришли ещё раз.', back); return new Response('ok'); }
    if (await env.RATE_LIMIT.get(`pubseen:${key}`)) { await send('Эта публикация уже есть в списке.', back); return new Response('ok'); }
    const pending = (await getList(env, 'pubq')).filter((q) => q.tgid === tgid).length;
    if (pending >= PUB_PENDING_MAX) { await send(`На проверке уже ${pending} публикаций, дождись ответа по ним.`, back); return new Response('ok'); }
    const id = crypto.randomUUID().slice(0, 6);
    list.unshift({ id, url, ts: Date.now(), got: [] });
    await putList(env, `pubs:${tgid}`, list.slice(0, 30));
    await env.RATE_LIMIT.put(`pubseen:${key}`, tgid);
    await pubNotify(env, tgid, id);
    await send('✅ Приняли, отправили на проверку. Как подтвердим, придёт сообщение с наградой.', back);
    return new Response('ok');
  }

  if (await env.RATE_LIMIT.get(`medwait:${tgid}`)) {
    await env.RATE_LIMIT.delete(`medwait:${tgid}`);
    const code = text.replace(/^ref_/i, '').toUpperCase().trim();
    if (!/^[A-Z0-9_-]{1,40}$/.test(code) || !(await refExists(env, code))) {
      await mediaApi(env, 'sendMessage', { chat_id: chat, text: '❌ Такого кода нет. Проверь и попробуй ещё раз через «🔑 Привязать код».', reply_markup: mediaMenuKb(isAdmin) });
      return new Response('ok');
    }
    const owner = await refOwner(env, code);
    if (owner && owner !== tgid) {
      await mediaApi(env, 'sendMessage', { chat_id: chat, text: '❌ Этот код уже привязан к другому аккаунту. Напиши в поддержку, если это ошибка.', reply_markup: mediaMenuKb(isAdmin) });
      return new Response('ok');
    }
    await claimRef(env, tgid, code);
    await mediaApi(env, 'sendMessage', { chat_id: chat, text: `✅ Код ${code} привязан к тебе!\n\n` + await myEarningsText(env, tgid), reply_markup: mediaMenuKb(isAdmin) });
    return new Response('ok');
  }

  if (await env.RATE_LIMIT.get(`medpromodiscwait:${tgid}`)) {
    await env.RATE_LIMIT.delete(`medpromodiscwait:${tgid}`);
    const wizRaw = await env.RATE_LIMIT.get(`medpromowiz:${tgid}`);
    if (!wizRaw) { await mediaApi(env, 'sendMessage', { chat_id: chat, text: '⚠️ Сессия истекла, начни заново.', reply_markup: mediaMenuKb(isAdmin) }); return new Response('ok'); }
    const n = parseInt(text, 10);
    if (!Number.isFinite(n) || n < 0 || n > 30) {
      await mediaApi(env, 'sendMessage', { chat_id: chat, text: '⚠️ Нужно число от 0 до 30.', reply_markup: mediaMenuKb(isAdmin) });
      return new Response('ok');
    }
    const wiz = JSON.parse(wizRaw);
    wiz.discount = n;
    await env.RATE_LIMIT.put(`medpromowiz:${tgid}`, JSON.stringify(wiz), { expirationTtl: 600 });
    await env.RATE_LIMIT.put(`medpromocodewait:${tgid}`, '1', { expirationTtl: 600 });
    await mediaApi(env, 'sendMessage', { chat_id: chat, text: '🔤 Отправь код одним словом (например ANNA10).' });
    return new Response('ok');
  }

  if (await env.RATE_LIMIT.get(`medpromocodewait:${tgid}`)) {
    await env.RATE_LIMIT.delete(`medpromocodewait:${tgid}`);
    const wizRaw = await env.RATE_LIMIT.get(`medpromowiz:${tgid}`);
    await env.RATE_LIMIT.delete(`medpromowiz:${tgid}`);
    if (!wizRaw) { await mediaApi(env, 'sendMessage', { chat_id: chat, text: '⚠️ Сессия истекла, начни заново.', reply_markup: mediaMenuKb(isAdmin) }); return new Response('ok'); }
    const wiz = JSON.parse(wizRaw);
    const code = text.trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9_-]{2,32}$/.test(code)) {
      await mediaApi(env, 'sendMessage', { chat_id: chat, text: '⚠️ Код может быть только латиницей/цифрами, 2-32 символа.', reply_markup: mediaMenuKb(isAdmin) });
      return new Response('ok');
    }
    if (await env.RATE_LIMIT.get(`promo:${code}`)) {
      await mediaApi(env, 'sendMessage', { chat_id: chat, text: `⚠️ Код ${code} уже занят, попробуй другой через «➕ Создать промокод».`, reply_markup: mediaMenuKb(isAdmin) });
      return new Response('ok');
    }
    const baseRef = await getRef(env, wiz.baseCode);
    const pct = baseRef?.pct || 0;
    const promo = { uses: 9999, max: 9999, mediaPct: pct, discount: wiz.discount || 0, revenueRub: 0, purchases: 0, ownerTgid: tgid };
    await env.RATE_LIMIT.put(`promo:${code}`, JSON.stringify(promo), { expirationTtl: 60 * 60 * 24 * 90 });
    await addOwnedPromo(env, tgid, code);
    await mediaApi(env, 'sendMessage', {
      chat_id: chat,
      text: `✅ Промокод ${code} создан!\n\nОтдавай его своей аудитории — при вводе в главном боте (@${env.BOT_USERNAME || 'faceratepay_bot'} → «🎁 Ввести промокод») он даст${wiz.discount ? ` скидку ${wiz.discount}%` : ''} покупателю, а тебе — ${pct}% с этой покупки.\n\n` + await myEarningsText(env, tgid),
      reply_markup: mediaMenuKb(isAdmin),
    });
    return new Response('ok');
  }

  if (await env.RATE_LIMIT.get(`medwithdrawamtwait:${tgid}`)) {
    await env.RATE_LIMIT.delete(`medwithdrawamtwait:${tgid}`);
    const available = await myAvailableBalance(env, tgid);
    const amount = parseInt(text.replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(amount) || amount < PAYOUT_MIN_RUB) {
      await mediaApi(env, 'sendMessage', { chat_id: chat, text: `⚠️ Минимальная сумма вывода — ${PAYOUT_MIN_RUB}₽. Попробуй ещё раз через «💸 Запросить вывод».`, reply_markup: mediaMenuKb(isAdmin) });
      return new Response('ok');
    }
    if (amount > available) {
      await mediaApi(env, 'sendMessage', { chat_id: chat, text: `⚠️ Доступно только ${available}₽ — ты запросил больше. Попробуй ещё раз через «💸 Запросить вывод».`, reply_markup: mediaMenuKb(isAdmin) });
      return new Response('ok');
    }
    await env.RATE_LIMIT.put(`medwithdrawreqwait:${tgid}`, String(amount), { expirationTtl: 600 });
    await mediaApi(env, 'sendMessage', { chat_id: chat, text: '💳 Отправь реквизиты для перевода одним сообщением (карта/телефон/что угодно).' });
    return new Response('ok');
  }

  if (await env.RATE_LIMIT.get(`medwithdrawreqwait:${tgid}`)) {
    const amountRaw = await env.RATE_LIMIT.get(`medwithdrawreqwait:${tgid}`);
    await env.RATE_LIMIT.delete(`medwithdrawreqwait:${tgid}`);
    const amount = parseInt(amountRaw, 10);
    // Пересчитываем баланс на момент подтверждения — вдруг он успел измениться (например
    // уже запросил вывод параллельно) или уйти в минус из-за одобренной другой заявки.
    const available = await myAvailableBalance(env, tgid);
    if (!text.trim() || amount > available) {
      await mediaApi(env, 'sendMessage', { chat_id: chat, text: `⚠️ Что-то пошло не так (доступно ${available}₽). Начни заново через «💸 Запросить вывод».`, reply_markup: mediaMenuKb(isAdmin) });
      return new Response('ok');
    }
    const req = await createPayoutRequest(env, tgid, amount, text.trim().slice(0, 300));
    await mediaApi(env, 'sendMessage', { chat_id: chat, text: `✅ Заявка ${req.id} на вывод ${amount}₽ отправлена, жди одобрения.`, reply_markup: mediaMenuKb(isAdmin) });
    for (const adminId of adminIds(env)) {
      await mediaApi(env, 'sendMessage', {
        chat_id: adminId,
        // Реквизиты — свободный текст партнёра: символ < ломает HTML-разбор, и заявка
        // на выплату просто не доходит до админа.
        text: `💳 Новая заявка на вывод\n\n<b>${req.id}</b> — ${amount}₽ — id ${tgid}\nРеквизиты: ${escHtml(req.requisites)}`,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '✅ Одобрить', callback_data: `payoutapprove:${req.id}` }, { text: '❌ Отклонить', callback_data: `payoutreject:${req.id}` }]] },
      });
    }
    return new Response('ok');
  }

  await mediaApi(env, 'sendMessage', { chat_id: chat, text: '👋 Используй кнопки ниже.', reply_markup: mediaMenuKb(isAdmin) });
  return new Response('ok');
}

// ─── Тикеты (открытые обращения) и лог транзакций — общие JSON-списки в KV ───
// Последние 100 провалов анализа с цепочкой моделей: `wrangler kv key get aifail --remote`.
// 07.12.2026: 403 «Access denied by security policy» — гипотеза, что OpenRouter режет по региону
// точки Cloudflare, откуда воркер делает запрос (она рядом с посетителем). Счёт удач/провалов
// по точке и стране за сутки: `wrangler kv key get aicolo:ГГГГ-ММ-ДД --remote` → {"DME RU":[ok,fail]}.
// ponytail: гонка записи в KV теряет часть счёта, для сравнения долей хватает.
const coloOf = (request) => `${request.cf?.colo || '?'} ${request.cf?.country || '?'}`;
async function bumpColo(env, request, i) {
  const key = `aicolo:${new Date().toISOString().slice(0, 10)}`;
  const m = JSON.parse(await env.RATE_LIMIT.get(key) || '{}');
  const w = coloOf(request);
  (m[w] = m[w] || [0, 0])[i]++;
  await env.RATE_LIMIT.put(key, JSON.stringify(m), { expirationTtl: 30 * 24 * 3600 });
}
async function logAiFail(env, rec) {
  const list = await getList(env, 'aifail');
  list.unshift(rec);
  await putList(env, 'aifail', list.slice(0, 100), 30 * 24 * 3600);
}
async function getList(env, key) {
  const raw = await env.RATE_LIMIT.get(key);
  try { return raw ? JSON.parse(raw) : []; } catch { return []; }
}
async function putList(env, key, list, ttl) {
  await env.RATE_LIMIT.put(key, JSON.stringify(list), ttl ? { expirationTtl: ttl } : undefined);
}
async function addTicket(env, u, preview) {
  const list = (await getList(env, 'suptickets')).filter(t => t.uid !== u.id);
  list.unshift({ uid: u.id, name: u.first_name || '', username: u.username || '', preview: String(preview).slice(0, 60), ts: Date.now() });
  await putList(env, 'suptickets', list.slice(0, 30));
}
async function removeTicket(env, uid) {
  const list = (await getList(env, 'suptickets')).filter(t => t.uid !== Number(uid));
  await putList(env, 'suptickets', list);
}
async function logTx(env, entry) {
  const list = await getList(env, 'translog');
  list.unshift({ ...entry, ts: Date.now() });
  await putList(env, 'translog', list.slice(0, 3000));
}
// Короткий ID заказа — даём покупателю в подтверждении, он же виден админу в транзакциях,
// чтобы можно было сослаться на конкретный платёж в переписке с поддержкой.
function genOrderId() { return crypto.randomUUID().slice(0, 8).toUpperCase(); }
// Пишет и в общий лог транзакций (для админа), и в личную историю заказов покупателя.
async function recordOrder(env, entry) {
  const id = entry.id || genOrderId();
  const src = await env.RATE_LIMIT.get(`buysrc:${entry.tgid}`);
  const full = { ...entry, id, ...(src && { src }) };
  await logTx(env, full);
  if (env.PRICE_TEST_V1 === 'on' || env.PRICE_TEST_V1 === 'followup') {
    await priceOrder(env, full).catch(() => console.warn('price order tracking failed'));
  }
  const key = `orders:${entry.tgid}`;
  const list = await getList(env, key);
  const isFirst = list.length === 0;
  list.unshift({ ...full, ts: Date.now() });
  await putList(env, key, list.slice(0, 20), 60 * 60 * 24 * 365);
  // Постоянный флаг «хоть раз реально покупал» — даёт полный (не тизерный) бесплатный
  // анализ раз в 3 дня вместо тизера раз в неделю (см. analyze()). Без TTL.
  await env.RATE_LIMIT.put(`everBought:${entry.tgid}`, '1');
  // Очередь напоминаний о бесплатном замере — ставим с первой же покупки.
  if (isFirst) await trackTouch(env, entry.tgid).catch(() => {});
  // И убираем из дожима: человек купил, дожимать нечего.
  await wbDrop(env, entry.tgid).catch(() => {});
  return { id, isFirst };
}

// Автопромо: 20% на следующую покупку после самой первой — начисляется через тот же
// механизм pendingDiscount, что и ручные промокоды/рефералка (buyerDiscountPct его подхватит).
// TTL длиннее обычных 24ч (30 дней), т.к. это награда, а не срочный купон.
const FIRST_BUY_DISCOUNT_PCT = 20;
// Не плюсуется и не перетирает уже висящую скидку (промокод/рефералка) — если там уже
// что-то есть, оставляем как есть, чтобы не срезать более щедрую скидку и не задваивать.
async function grantFirstPurchaseBonus(env, tgid) {
  const existing = await env.RATE_LIMIT.get(`pendingDiscount:${tgid}`);
  if (existing) return false;
  await env.RATE_LIMIT.put(`pendingDiscount:${tgid}`, String(FIRST_BUY_DISCOUNT_PCT), { expirationTtl: 60 * 60 * 24 * 30 });
  return true;
}
async function ordersText(env, tgid, L) {
  const list = await getList(env, `orders:${tgid}`);
  if (!list.length) return L === 'ru' ? '📦 Заказов пока нет.' : '📦 No orders yet.';
  const methodName = { stars: '⭐', rub: '💳', sbp: '📲', crypto: '🪙', card: '💳' };
  const line = (o) => {
    const d = new Date(o.ts).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const price = o.method === 'stars' ? `${o.amount}⭐` : `${o.amount} ${o.currency || 'RUB'}`;
    return `${methodName[o.method] || ''} ${packLabelById(o.pack, L)} — ${price} — ${d}\nID: <code>${o.id}</code>`;
  };
  const head = L === 'ru' ? `📦 Твои заказы (${list.length}):\n\n` : `📦 Your orders (${list.length}):\n\n`;
  const foot = L === 'ru' ? '\n\nЕсть вопрос по заказу? Напиши в поддержку и укажи ID.' : '\n\nQuestion about an order? Message support and quote the ID.';
  return head + list.map(line).join('\n\n') + foot;
}
function packLabelById(packId, L) { const p = PACKS[packId]; return p ? packLabel(p, L) : (packId || '?'); }

async function supportWebhook(request, env) {
  if (!env.SUPPORT_WEBHOOK_SECRET || request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.SUPPORT_WEBHOOK_SECRET) {
    return new Response('forbidden', { status: 403 });
  }
  let upd; try { upd = await request.json(); } catch { return new Response('ok'); }

  // Кнопки меню саппорт-бота.
  if (upd.callback_query) {
    const cq = upd.callback_query;
    const chat = cq.message.chat.id, fromId = String(cq.from.id), data = cq.data || '';
    const reply = (text, kb, extra) => editOrSend((m, bd) => supportApi(env, m, bd), chat, cq.message.message_id, text, kb, extra);
    await supportApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
    const isAdmin = isAdminId(env, fromId);
    let L = await userLang(env, cq.from.id);
    if (data === 'lang:ru' || data === 'lang:en') {
      L = data.slice(5);
      await env.RATE_LIMIT.put(`lang:${fromId}`, L);
      await reply(SUP[L].langSet, supMenuKb(L, isAdmin, env));
    } else if (data === 'menu') {
      await reply(SUP[L].menu, supMenuKb(L, isAdmin, env));
    } else if (data === 'faq') {
      await reply(SUP[L].faq, { inline_keyboard: [[{ text: SUP[L].human, callback_data: 'human' }], [{ text: SUP[L].kbBack, callback_data: 'menu' }]] });
    } else if (data === 'human') {
      await env.RATE_LIMIT.put(`suphuman:${fromId}`, '1', { expirationTtl: 60 * 60 * 24 });
      await reply(SUP[L].humanOn);
      const ids = adminIds(env);
      if (ids.length) {
        const u = cq.from;
        await addTicket(env, u, '(нажал «Позвать оператора»)');
        for (const admin of ids) {
          await supportApi(env, 'sendMessage', { chat_id: admin, text: `🆘 ${u.first_name || ''} @${u.username || ''} (id ${fromId}) просит оператора.`, reply_markup: { inline_keyboard: [[{ text: '💬 Открыть чат', callback_data: `admopen:${fromId}` }]] } });
        }
      }
    } else if (data === 'admin' && isAdmin) {
      await reply('⚙️ Панель модератора:', adminPanelKb());
    } else if (data === 'admtickets' && isAdmin) {
      const { text: tt, kb } = await showTicketsKb(env);
      await reply(tt, kb);
    } else if (data === 'admtx' && isAdmin) {
      {
        const txKb = { inline_keyboard: [[{ text: '🔎 Найти по ID', callback_data: 'admfindtx' }], [{ text: '← Admin', callback_data: 'admin' }]] };
        const txTxt = await txSummaryText(env);
        const txRes = await reply(txTxt, txKb, { parse_mode: 'HTML' });
        // Если Telegram всё же не принял разметку — шлём обычным текстом.
        // Лучше без моноширинных ID, чем пустой экран.
        if (!txRes?.ok) await reply(txTxt.replace(/<\/?code>/g, ''), txKb);
      }
    } else if (data === 'admpromo' && isAdmin) {
      await reply(await promoListText(env), { inline_keyboard: [
        [{ text: '+ Добавить промокод', callback_data: 'admpromoadd' }],
        [{ text: '🗑 Управление кодами', callback_data: 'admpromomanage' }],
        [{ text: '📜 История вводов', callback_data: 'admpromolog' }],
        [{ text: '🔁 Перенести старые медиа-промо', callback_data: 'admpromomigrate' }],
        [{ text: '← Admin', callback_data: 'admin' }],
      ] });
    } else if (data === 'admpromomigrate' && isAdmin) {
      await reply(await migrateOldMediaPromos(env), { inline_keyboard: [[{ text: '← Промокоды', callback_data: 'admpromo' }]] });
    } else if (data === 'admpromolog' && isAdmin) {
      await reply(await promoLogText(env), { inline_keyboard: [[{ text: '← Промокоды', callback_data: 'admpromo' }]] }, { parse_mode: 'HTML' });
    } else if (data === 'admpromomanage' && isAdmin) {
      await reply('🗑 Выбери код для управления:', await promoManageKb(env));
    } else if (data.startsWith('promoedit:') && isAdmin) {
      const code = data.slice(10);
      await reply(await promoDetailText(env, code), promoDetailKb(code), { parse_mode: 'HTML' });
    } else if (data.startsWith('promoqty:') && isAdmin) {
      const code = data.slice(9);
      await env.RATE_LIMIT.put(`admpromoqtywait:${fromId}`, code, { expirationTtl: 600 });
      await reply(`✏️ Отправь новое количество активаций для ${code} одним числом (это станет и новым "осталось", и новым "всего").`);
    } else if (data.startsWith('promodelask:') && isAdmin) {
      const code = data.slice(12);
      await reply(`⚠️ Точно удалить промокод ${code}? Действие необратимо.`, { inline_keyboard: [
        [{ text: '✅ Да, удалить', callback_data: `promodel:${code}` }],
        [{ text: '❌ Отмена', callback_data: `promoedit:${code}` }],
      ] });
    } else if (data.startsWith('promodel:') && isAdmin) {
      const code = data.slice(9);
      await env.RATE_LIMIT.delete(`promo:${code}`);
      await reply(`✅ Код ${code} удалён.`, await promoManageKb(env));
    } else if (data === 'admpromoadd' && isAdmin) {
      await env.RATE_LIMIT.delete(`admpromowiz:${fromId}`);
      await reply('🎁 Какой тип промокода?', promoTypeKb());
    } else if (data.startsWith('ptype:') && isAdmin) {
      const type = data.slice(6);
      await env.RATE_LIMIT.put(`admpromowiz:${fromId}`, JSON.stringify({ type }), { expirationTtl: 600 });
      const ask = type === 'credits' ? '🎁 Сколько анализов даёт код?' : type === 'hours' ? '⏳ На сколько часов безлимит?' : type === 'media' ? '📣 Какой процент выручки медийке?' : '🎟 Какой процент скидки?';
      await reply(ask, promoAmountKb(type));
    } else if (data.startsWith('pamt:') && isAdmin) {
      const wizRaw = await env.RATE_LIMIT.get(`admpromowiz:${fromId}`);
      if (!wizRaw) { await reply('⚠️ Сессия истекла, начни заново.', { inline_keyboard: [[{ text: '+ Добавить промокод', callback_data: 'admpromoadd' }]] }); return new Response('ok'); }
      const wiz = JSON.parse(wizRaw);
      const val = data.slice(5);
      if (val === 'custom') {
        wiz.step = 'amount_custom';
        await env.RATE_LIMIT.put(`admpromowiz:${fromId}`, JSON.stringify(wiz), { expirationTtl: 600 });
        await reply('✏️ Отправь число одним сообщением.');
      } else {
        wiz.amount = parseInt(val, 10);
        await env.RATE_LIMIT.put(`admpromowiz:${fromId}`, JSON.stringify(wiz), { expirationTtl: 600 });
        if (wiz.type === 'media') {
          await reply('🎟 Скидка покупателю по этому промокоду?', mediaDiscountKb());
        } else {
          await reply('🔢 Сколько активаций у кода?', promoUsesKb());
        }
      }
    } else if (data.startsWith('pmdisc:') && isAdmin) {
      const wizRaw = await env.RATE_LIMIT.get(`admpromowiz:${fromId}`);
      if (!wizRaw) { await reply('⚠️ Сессия истекла, начни заново.', { inline_keyboard: [[{ text: '+ Добавить промокод', callback_data: 'admpromoadd' }]] }); return new Response('ok'); }
      const wiz = JSON.parse(wizRaw);
      const val = data.slice(7);
      if (val === 'custom') {
        wiz.step = 'discount_custom';
        await env.RATE_LIMIT.put(`admpromowiz:${fromId}`, JSON.stringify(wiz), { expirationTtl: 600 });
        await reply('✏️ Отправь число (0-90) одним сообщением.');
      } else {
        wiz.discount = parseInt(val, 10);
        await env.RATE_LIMIT.put(`admpromowiz:${fromId}`, JSON.stringify(wiz), { expirationTtl: 600 });
        await reply('🔢 Сколько активаций у кода?', promoUsesKb());
      }
    } else if (data.startsWith('puses:') && isAdmin) {
      const wizRaw = await env.RATE_LIMIT.get(`admpromowiz:${fromId}`);
      if (!wizRaw) { await reply('⚠️ Сессия истекла, начни заново.', { inline_keyboard: [[{ text: '+ Добавить промокод', callback_data: 'admpromoadd' }]] }); return new Response('ok'); }
      const wiz = JSON.parse(wizRaw);
      const val = data.slice(6);
      if (val === 'custom') {
        wiz.step = 'uses_custom';
        await env.RATE_LIMIT.put(`admpromowiz:${fromId}`, JSON.stringify(wiz), { expirationTtl: 600 });
        await reply('✏️ Отправь число одним сообщением.');
      } else {
        wiz.uses = parseInt(val, 10);
        wiz.step = 'code';
        await env.RATE_LIMIT.put(`admpromowiz:${fromId}`, JSON.stringify(wiz), { expirationTtl: 600 });
        await reply('🔤 Отправь код одним словом (например SALE20).');
      }
    } else if (data === 'admref' && isAdmin) {
      const { text: rt, kb } = await refListKb(env, 'admin');
      kb.inline_keyboard.splice(-1, 0, [{ text: '✏️ Комиссия медийке', callback_data: 'admrefpct' }], [{ text: '🎟 Скидка покупателю', callback_data: 'admrefbuyerpct' }]);
      await reply(rt, kb);
    } else if (data.startsWith('refview:') && isAdmin) {
      await reply(await refDetailText(env, data.slice(8)), { inline_keyboard: [[{ text: '← Рефералы', callback_data: 'admref' }]] }, { parse_mode: 'HTML' });
    } else if (data === 'admrefadd' && isAdmin) {
      await env.RATE_LIMIT.put(`admrefwait:${fromId}`, '1', { expirationTtl: 600 });
      await reply('🔗 Отправь одним сообщением:\n\nКОД ПРОЦЕНТ Название\n\nНапример: ANNA 20 Анна Иванова (блогер)\n\nКод — латиницей/цифрами, без пробелов, станет частью ссылки. Процент — сколько % от выручки причитается медийке.');
    } else if (data === 'admrefpct' && isAdmin) {
      await env.RATE_LIMIT.put(`admrefpctwait:${fromId}`, '1', { expirationTtl: 600 });
      await reply('✏️ Отправь одним сообщением:\n\nКОД ПРОЦЕНТ\n\nНапример: ANNA 25');
    } else if (data === 'admrefbuyerpct' && isAdmin) {
      await env.RATE_LIMIT.put(`admrefbuyerwait:${fromId}`, '1', { expirationTtl: 600 });
      await reply('🎟 Отправь одним сообщением:\n\nКОД ПРОЦЕНТ\n\nНапример: ANNA 10 — покупатели по ссылке ANNA получат скидку 10%.\nРаботает для Stars/крипты и для карты только у тарифов с динамической ценой в Lava.top (сейчас это «1 анализ» и «Месяц»).');
    } else if (data === 'admfindtx' && isAdmin) {
      await env.RATE_LIMIT.put(`admfindtxwait:${fromId}`, '1', { expirationTtl: 600 });
      await reply('🔎 Отправь ID заказа одним сообщением (клиент присылает его из своего подтверждения оплаты).');
    } else if (data.startsWith('admopen:') && isAdmin) {
      const uid = data.slice(8);
      await env.RATE_LIMIT.put(`admtarget:${fromId}`, uid, { expirationTtl: 60 * 30 });
      const uL = await userLang(env, uid);
      await reply(`✏️ Теперь пишешь пользователю ${uid}. Просто отправляй текст (без реплая). Закрыть: «✖» в списке чатов.\nЕго язык: ${uL}.`);
    } else if (data.startsWith('admclose:') && isAdmin) {
      const uid = data.slice(9);
      await removeTicket(env, uid);
      await env.RATE_LIMIT.delete(`suphuman:${uid}`);
      const cur = await env.RATE_LIMIT.get(`admtarget:${fromId}`);
      if (cur === uid) await env.RATE_LIMIT.delete(`admtarget:${fromId}`);
      const { text: tt, kb } = await showTicketsKb(env);
      await reply('✅ Чат закрыт.\n\n' + tt, kb);
    }
    return new Response('ok');
  }

  const msg = upd.message;
  if (!msg || !msg.from || msg.from.is_bot) return new Response('ok');
  await rememberUsername(env, msg.from.username, msg.from.id).catch(() => {});
  const fromId = String(msg.from.id);
  const adminId = fromId; // используем chat_id самого пишущего админа для ответов ему
  const L = await userLang(env, msg.from.id);
  const text = (msg.text || '').trim();

  const isAdmin = isAdminId(env, fromId);

  if (isAdmin && (text === '/admin' || text === ADMIN_BTN)) {
    // Тап по кнопке снимает «прилипающий» ответ конкретному юзеру, чтобы не отправить туда случайный текст.
    await env.RATE_LIMIT.delete(`admtarget:${fromId}`);
    await supportApi(env, 'sendMessage', { chat_id: msg.chat.id, text: '⚙️ Панель модератора:', reply_markup: adminPanelKb() });
    return new Response('ok');
  }
  // Оператор закрывает диалог: /close <id> (текстовая команда — оставлена для подстраховки, основной способ — кнопка ✖)
  if (isAdmin && text.startsWith('/close')) {
    const uid = (text.split(' ')[1] || '').trim();
    if (uid) {
      await env.RATE_LIMIT.delete(`suphuman:${uid}`);
      await removeTicket(env, uid);
      const cur = await env.RATE_LIMIT.get(`admtarget:${fromId}`);
      if (cur === uid) await env.RATE_LIMIT.delete(`admtarget:${fromId}`);
      await supportApi(env, 'sendMessage', { chat_id: adminId, text: 'Диалог с ' + uid + ' закрыт.' });
    }
    return new Response('ok');
  }
  // Мастер создания промокода кнопками: тип/сумма/активации выбираются кнопками,
  // единственный шаг текстом — сам код (это уникальная строка, кнопкой не выбрать).
  if (isAdmin && !msg.reply_to_message) {
    const wizRaw = await env.RATE_LIMIT.get(`admpromowiz:${fromId}`);
    if (wizRaw) {
      const wiz = JSON.parse(wizRaw);
      if (wiz.step === 'amount_custom') {
        const n = parseInt(text, 10);
        if (!Number.isFinite(n) || n <= 0) {
          await supportApi(env, 'sendMessage', { chat_id: adminId, text: '⚠️ Нужно положительное число.' });
          return new Response('ok');
        }
        wiz.amount = n; delete wiz.step;
        await env.RATE_LIMIT.put(`admpromowiz:${fromId}`, JSON.stringify(wiz), { expirationTtl: 600 });
        if (wiz.type === 'media') {
          await supportApi(env, 'sendMessage', { chat_id: adminId, text: '🎟 Скидка покупателю по этому промокоду?', reply_markup: mediaDiscountKb() });
        } else {
          await supportApi(env, 'sendMessage', { chat_id: adminId, text: '🔢 Сколько активаций у кода?', reply_markup: promoUsesKb() });
        }
        return new Response('ok');
      }
      if (wiz.step === 'discount_custom') {
        const n = parseInt(text, 10);
        if (!Number.isFinite(n) || n < 0 || n > 90) {
          await supportApi(env, 'sendMessage', { chat_id: adminId, text: '⚠️ Нужно число от 0 до 90.' });
          return new Response('ok');
        }
        wiz.discount = n; delete wiz.step;
        await env.RATE_LIMIT.put(`admpromowiz:${fromId}`, JSON.stringify(wiz), { expirationTtl: 600 });
        await supportApi(env, 'sendMessage', { chat_id: adminId, text: '🔢 Сколько активаций у кода?', reply_markup: promoUsesKb() });
        return new Response('ok');
      }
      if (wiz.step === 'uses_custom') {
        const n = parseInt(text, 10);
        if (!Number.isFinite(n) || n <= 0) {
          await supportApi(env, 'sendMessage', { chat_id: adminId, text: '⚠️ Нужно положительное число.' });
          return new Response('ok');
        }
        wiz.uses = n; wiz.step = 'code';
        await env.RATE_LIMIT.put(`admpromowiz:${fromId}`, JSON.stringify(wiz), { expirationTtl: 600 });
        await supportApi(env, 'sendMessage', { chat_id: adminId, text: '🔤 Отправь код одним словом (например SALE20).' });
        return new Response('ok');
      }
      if (wiz.step === 'code') {
        const code = text.trim().toUpperCase().replace(/\s+/g, '');
        if (!/^[A-Z0-9_-]{2,32}$/.test(code)) {
          await supportApi(env, 'sendMessage', { chat_id: adminId, text: '⚠️ Код может быть только латиницей/цифрами, 2-32 символа.' });
          return new Response('ok');
        }
        const promo = { uses: wiz.uses, max: wiz.uses };
        if (wiz.type === 'media') {
          promo.mediaPct = wiz.amount;
          promo.discount = wiz.discount || 0;
          promo.revenueRub = 0;
          promo.purchases = 0;
        } else {
          promo[wiz.type] = wiz.amount;
        }
        await env.RATE_LIMIT.put(`promo:${code}`, JSON.stringify(promo), { expirationTtl: 60 * 60 * 24 * 90 });
        await env.RATE_LIMIT.delete(`admpromowiz:${fromId}`);
        await supportApi(env, 'sendMessage', {
          chat_id: adminId,
          text: `✅ Промокод ${code} создан.\n\n` + await promoListText(env),
          reply_markup: { inline_keyboard: [[{ text: '+ Добавить ещё', callback_data: 'admpromoadd' }], [{ text: '← Admin', callback_data: 'admin' }]] },
        });
        return new Response('ok');
      }
    }
  }
  // Оператор в процессе создания реферальной ссылки (нажал «+ Создать реф-ссылку»).
  if (isAdmin && !msg.reply_to_message && await env.RATE_LIMIT.get(`admrefwait:${fromId}`)) {
    const m = text.match(/^([a-z0-9_-]{1,40})\s+(\d{1,3})\s*(.*)$/i);
    if (!m) {
      await supportApi(env, 'sendMessage', { chat_id: adminId, text: '⚠️ Формат: КОД ПРОЦЕНТ Название. Пример: ANNA 20 Анна Иванова' });
      return new Response('ok');
    }
    const code = m[1].toUpperCase();
    if (await refExists(env, code)) {
      await supportApi(env, 'sendMessage', { chat_id: adminId, text: `⚠️ Код ${code} уже занят.` });
      return new Response('ok');
    }
    const pct = Math.min(100, parseInt(m[2], 10));
    await createRef(env, code, m[3].trim(), pct);
    await env.RATE_LIMIT.delete(`admrefwait:${fromId}`);
    const link = `https://t.me/${env.BOT_USERNAME || 'faceratepay_bot'}?start=ref_${code}`;
    // Готовый текст для отправки партнёру — копируй и кидай как есть.
    await supportApi(env, 'sendMessage', {
      chat_id: adminId,
      text: `Привет! Вот твоя реферальная ссылка на FaceRate:\n👉 ${link}\n\nЧто с ней делать:\n\nПросто кидай эту ссылку своей аудитории вместо обычной ссылки на бота — она ведёт в тот же бот оплаты, но "запоминает", что человек пришёл от тебя.\nУсловия: ${pct}% от выручки с каждой покупки тех, кто пришёл по твоей ссылке — тебе на счёт.\nКак самому смотреть статистику (сколько людей купило и сколько ты заработал):\n\nОткрой отдельного бота — @FaceRateMedia_bot\nНажми /start, потом кнопку "🔑 Привязать код"\nОтправь код: ${code}\nГотово — дальше в любой момент жми "📊 Моя статистика" и увидишь: сколько переходов по ссылке, сколько покупок, и сколько тебе причитается (уже посчитано с твоими ${pct}%).\nВыплаты — отдельно, по договорённости (уточняй у меня), бот только показывает цифры для прозрачности.`,
    });
    await supportApi(env, 'sendMessage', {
      chat_id: adminId,
      text: `✅ Реферальная ссылка создана (сообщение для партнёра — выше, готово к копированию).\n\n` + await refListText(env),
      reply_markup: { inline_keyboard: [[{ text: '+ Создать ещё', callback_data: 'admrefadd' }], [{ text: '← Admin', callback_data: 'admin' }]] },
    });
    return new Response('ok');
  }
  // Оператор в процессе изменения % медийке (нажал «✏️ Изменить %»).
  if (isAdmin && !msg.reply_to_message && await env.RATE_LIMIT.get(`admrefpctwait:${fromId}`)) {
    const m = text.match(/^([a-z0-9_-]{1,40})\s+(\d{1,3})/i);
    const code = m ? m[1].toUpperCase() : '';
    if (!m || !(await setRefPct(env, code, Math.min(100, parseInt(m[2], 10))))) {
      await supportApi(env, 'sendMessage', { chat_id: adminId, text: `⚠️ Не понял формат или код ${code} не найден. Пример: ANNA 25` });
      return new Response('ok');
    }
    await env.RATE_LIMIT.delete(`admrefpctwait:${fromId}`);
    await supportApi(env, 'sendMessage', {
      chat_id: adminId,
      text: `✅ Процент для ${code} обновлён.\n\n` + await refListText(env),
      reply_markup: { inline_keyboard: [[{ text: '✏️ Изменить ещё', callback_data: 'admrefpct' }], [{ text: '← Admin', callback_data: 'admin' }]] },
    });
    return new Response('ok');
  }
  // Оператор в процессе изменения скидки покупателю (нажал «🎟 Скидка покупателю»).
  if (isAdmin && !msg.reply_to_message && await env.RATE_LIMIT.get(`admrefbuyerwait:${fromId}`)) {
    const m = text.match(/^([a-z0-9_-]{1,40})\s+(\d{1,3})/i);
    const code = m ? m[1].toUpperCase() : '';
    if (!m || !(await setRefBuyerPct(env, code, Math.min(100, parseInt(m[2], 10))))) {
      await supportApi(env, 'sendMessage', { chat_id: adminId, text: `⚠️ Не понял формат или код ${code} не найден. Пример: ANNA 10` });
      return new Response('ok');
    }
    await env.RATE_LIMIT.delete(`admrefbuyerwait:${fromId}`);
    await supportApi(env, 'sendMessage', {
      chat_id: adminId,
      text: `✅ Скидка покупателю для ${code} обновлена.\n\n` + await refDetailText(env, code),
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: '🎟 Изменить ещё', callback_data: 'admrefbuyerpct' }], [{ text: '← Admin', callback_data: 'admin' }]] },
    });
    return new Response('ok');
  }
  // Оператор в процессе изменения количества активаций промокода (нажал «✏️ Изменить количество»).
  if (isAdmin && !msg.reply_to_message) {
    const qtyCode = await env.RATE_LIMIT.get(`admpromoqtywait:${fromId}`);
    if (qtyCode) {
      const n = parseInt(text, 10);
      if (!Number.isFinite(n) || n < 0) {
        await supportApi(env, 'sendMessage', { chat_id: adminId, text: '⚠️ Нужно неотрицательное число.' });
        return new Response('ok');
      }
      const raw = await env.RATE_LIMIT.get(`promo:${qtyCode}`);
      if (!raw) {
        await env.RATE_LIMIT.delete(`admpromoqtywait:${fromId}`);
        await supportApi(env, 'sendMessage', { chat_id: adminId, text: `❌ Код ${qtyCode} не найден — возможно, уже удалён.` });
        return new Response('ok');
      }
      const p = JSON.parse(raw);
      p.uses = n; p.max = n;
      await env.RATE_LIMIT.put(`promo:${qtyCode}`, JSON.stringify(p), { expirationTtl: 60 * 60 * 24 * 90 });
      await env.RATE_LIMIT.delete(`admpromoqtywait:${fromId}`);
      await supportApi(env, 'sendMessage', {
        chat_id: adminId,
        text: `✅ Количество активаций ${qtyCode} обновлено на ${n}.\n\n` + await promoDetailText(env, qtyCode),
        parse_mode: 'HTML',
        reply_markup: promoDetailKb(qtyCode),
      });
      return new Response('ok');
    }
  }
  // Оператор в процессе поиска заказа по ID (нажал «🔎 Найти по ID»).
  if (isAdmin && !msg.reply_to_message && await env.RATE_LIMIT.get(`admfindtxwait:${fromId}`)) {
    await env.RATE_LIMIT.delete(`admfindtxwait:${fromId}`);
    await supportApi(env, 'sendMessage', {
      chat_id: adminId,
      text: await findOrderById(env, text.trim()),
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: '🔎 Искать ещё', callback_data: 'admfindtx' }], [{ text: '← Admin', callback_data: 'admin' }]] },
    });
    return new Response('ok');
  }
  // Оператор выбрал чат кнопкой «📂 Открытые чаты» → пишет без реплая, летит выбранному uid.
  if (isAdmin && !msg.reply_to_message) {
    const target = await env.RATE_LIMIT.get(`admtarget:${fromId}`);
    if (target) {
      const uL = await userLang(env, target);
      await supportApi(env, 'sendMessage', { chat_id: target, text: (uL === 'ru' ? '🛠 Поддержка: ' : '🛠 Support: ') + text });
      return new Response('ok');
    }
  }
  // Ответ оператора реплаем (старый способ, всё ещё работает) → пересылаем пользователю.
  if (isAdmin && msg.reply_to_message) {
    const uid = await env.RATE_LIMIT.get(`supmap:${adminId}:${msg.reply_to_message.message_id}`);
    if (uid) {
      const uL = await userLang(env, uid);
      await supportApi(env, 'sendMessage', { chat_id: uid, text: (uL === 'ru' ? '🛠 Поддержка: ' : '🛠 Support: ') + text });
      await supportApi(env, 'sendMessage', { chat_id: adminId, text: '✅ Отправлено пользователю ' + uid });
    }
    return new Response('ok');
  }

  if (text === '/start' || text === '/menu') {
    await supportApi(env, 'sendMessage', { chat_id: msg.chat.id, text: SUP[L].hello, reply_markup: supMenuKb(L, isAdmin, env) });
    // Отдельным сообщением — постоянная кнопка «⚙️ Admin» внизу экрана (не пропадает, живёт независимо от инлайн-кнопок).
    if (isAdmin) await supportApi(env, 'sendMessage', { chat_id: msg.chat.id, text: '⌨️ Кнопка модератора закреплена внизу.', reply_markup: adminReplyKb() });
    return new Response('ok');
  }

  // Пользователь уже переключён на оператора → пересылаем всё оператору.
  if (await env.RATE_LIMIT.get(`suphuman:${fromId}`)) {
    await forwardToAdmin(env, msg, L);
    return new Response('ok');
  }

  // Вложение без вызванного оператора: модель саппорта читает только текст, и с пустым
  // сообщением отвечала случайным пунктом FAQ. Говорим прямо и даём два пути.
  // Подпись к фото Telegram кладёт в caption — если вопрос там, на него и отвечаем.
  const kind = msgKind(msg);
  const ask = text || (msg.caption || '').trim();
  if (kind && !ask) {
    await supportApi(env, 'sendMessage', {
      chat_id: msg.chat.id, text: SUP[L].noMedia,
      reply_markup: { inline_keyboard: [[{ text: SUP[L].human, callback_data: 'human' }], [{ text: SUP[L].kbBack, callback_data: 'menu' }]] },
    });
    return new Response('ok');
  }

  // Иначе — AI-ответ по FAQ + кнопка эскалации.
  const answer = await supportAI(env, ask, L);
  await supportApi(env, 'sendMessage', {
    chat_id: msg.chat.id,
    // Если пришло вложение с подписью — отвечаем по подписи, но предупреждаем, что
    // саму картинку не видим: иначе человек думает, что ответ дан по скриншоту.
    text: (kind ? SUP[L].noMediaShort + '\n\n' : '') + answer,
    reply_markup: { inline_keyboard: [[{ text: SUP[L].human, callback_data: 'human' }], [{ text: SUP[L].kbBack, callback_data: 'menu' }]] },
  });
  return new Response('ok');
}

// ─────────────────────────── Приватная страница статистики ───────────────────────────
// Данные не встроены в HTML — сама страница просит токен (хранит в localStorage браузера)
// и отдельным POST-запросом с этим токеном тянет JSON из /admin-stats/data. Так статику
// можно смело отдавать по GET без риска — без верного ADMIN_STATS_TOKEN там пусто.
// Отдельный запрос после входа. Недоступность аналитики не мешает заказам и выплатам.
const DASH_STEPS = ['visit','upload','scan_start','scan_done','ai_start','ai_fail','result','pw_open','pack_pick','invoice_ok','pro_seen','pro_pick','ch_make','ch_done'];
async function dashboardBulk(env,keys) {
  const values = new Map();
  // Up to four concurrent KV calls. Each batch contains at most 100 keys.
  for(let offset=0;offset<keys.length;offset+=400){
    const jobs=[];
    for(let i=offset;i<Math.min(offset+400,keys.length);i+=100)
      jobs.push(env.RATE_LIMIT.get(keys.slice(i,i+100), {type:'text'}));
    for(const chunk of await Promise.all(jobs)) for(const [k,v] of chunk) values.set(k,v);
  }
  return values;
}
async function checkoutEvent(request,env) {
  const empty=()=>cors(null,204);
  try {
    if(!env.CHECKOUT_DB || Number(request.headers.get('content-length'))>1024)return empty();
    const {token,pack,method,step}=await request.json();
    if(typeof token!=='string'||!token||token.length>200||
       !['p1','p5','h1','d1','m1','pro','guide','gpdf','upgrade5'].includes(pack))return empty();
    if(['seen','pick'].includes(step)){
      if(method!=='')return empty();
    }else if(!['rub','stars','crypto','sbp'].includes(method)||
      !['shown','attempt','invoice','provider','invalid','network','access','price','expired','open_error','cancelled','failed'].includes(step))return empty();
    if(!await getSession(env,token))return empty();
    await env.CHECKOUT_DB.prepare("INSERT INTO fr_checkout_counts(day,pack,method,step) VALUES(date('now'),?,?,?) ON CONFLICT(day,pack,method,step) DO UPDATE SET n=n+1").bind(pack,method,step).run();
  } catch { console.warn('checkout metric unavailable'); }
  return empty();
}

async function checkoutReport(env,now){
  if(!env.CHECKOUT_DB)return null;
  const first=new Date(now-28*864e5).toISOString().slice(0,10);
  try{
    const result=await env.CHECKOUT_DB.prepare('SELECT day,pack,method,step,n FROM fr_checkout_counts WHERE day>=?').bind(first).all();
    return result.results;
  }catch{return null}
}

// Preserve the requested Lava route independently of the payment and credit logic.
function rememberRoute(env,ctx,invoice,method){
  if(!ctx||!invoice.ok||!invoice.contract)return;
  ctx.waitUntil((async()=>{
    try{await env.RATE_LIMIT.put('checkout-route:'+invoice.contract,method,{expirationTtl:7*86400})}catch{}
  })());
}

async function dashboardDays(env, now) {
  const dates = Array.from({length:57}, (_,i)=>new Date(now-i*86400000).toISOString().slice(0,10));
  const keys = dates.flatMap(d => [...DASH_STEPS.map(k=>'fn:'+d+':'+k), 'fnerr:'+d,'fnscan:'+d,'fnsrc:'+d,'orused:'+d]);
  const values = await dashboardBulk(env,keys);
  const dict = k => {
    try { return Object.fromEntries(Object.entries(JSON.parse(values.get(k)||'{}')).filter(([,n])=>Number.isFinite(n))); }
    catch { return {}; }
  };
  return dates.slice(1).map((date,i)=>{
    const a=values.get('orused:'+date), b=values.get('orused:'+dates[i]);
    return {date, ...Object.fromEntries(DASH_STEPS.map(k=>[k, Number(values.get('fn:'+date+':'+k))||0])),
      sources:dict('fnsrc:'+date), errors:dict('fnerr:'+date), scans:dict('fnscan:'+date),
      cost:a!=null && b!=null && b>=Number(a) ? Math.round((b-a)*100)/100 : null};
  });
}
async function yandexRead(url, token) {
  const r = await fetch(url,{headers:{Authorization:'OAuth '+token},redirect:'error',signal:AbortSignal.timeout(9000)});
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}
async function yandexDashboard(env, days, now) {
  const date = i=>new Date(now-i*86400000).toISOString().slice(0,10);
  const optional = async (token, get) => {
    if (!token) return {state:'off'};
    try { return {state:'ok', ...await get(token)}; }
    catch(e) { return {state:['401','403'].includes(e.message)?'access':'error'}; }
  };
  const [metrika, webmaster] = await Promise.all([
    optional(env.FACERATE_METRIKA_TOKEN,async token=>{
      const params = new URLSearchParams({ids:'110520471', date1:date(days),date2:date(1),
        dimensions:'ym:s:trafficSource',metrics:'ym:s:visits,ym:s:users,ym:s:bounceRate',lang:'ru',limit:'12'});
      const r=await yandexRead('https://api-metrika.yandex.net/stat/v1/data?'+params,token);
      return {totals:r.totals, sampled:!!r.sampled,rows:r.data.map(row=>[row.dimensions[0]?.name||'Прочее',...row.metrics])};
    }),
    optional(env.FACERATE_WEBMASTER_TOKEN,async token=>{
      const base='https://api.webmaster.yandex.net/v4/user';
      const user=await yandexRead(base,token);
      const hosts=base+'/'+encodeURIComponent(user.user_id)+'/hosts';
      const host=(await yandexRead(hosts,token)).hosts.find(h=>h.host_id==='https:facerate.ru:443');
      if(!host) return {state:'nohost'};
      const q=await yandexRead(hosts+'/'+host.host_id+'/search-queries/popular?order_by=TOTAL_CLICKS&limit=12&query_indicator=TOTAL_SHOWS&query_indicator=TOTAL_CLICKS&query_indicator=AVG_SHOW_POSITION',token);
      return {rows:q.queries.map(x=>[x.query_text,x.indicators.TOTAL_SHOWS,x.indicators.TOTAL_CLICKS,x.indicators.AVG_SHOW_POSITION])};
    })
  ]);
  return {metrika,webmaster};
}

async function adminStatsData(request, env) {
  let body; try { body = await request.json(); } catch { return json({ error: 'bad request' }); }
  if (!env.ADMIN_STATS_TOKEN || body.token !== env.ADMIN_STATS_TOKEN) {
    return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  }
  const privateJSON = data => Response.json(data, { headers:{'Cache-Control':'private, no-store'} });
  if (body.view === 'overview') {
    const now=Date.now();
    const [days,checkout,report,tipTest]=await Promise.all([dashboardDays(env,now),checkoutReport(env,now),priceReport(env).catch(()=>'Отчёт временно недоступен'),tipReport(env,now).catch(()=>null)]);
    return privateJSON({days,checkout,report,tipTest,now});
  }
  if (body.view === 'yandex') {
    const period=[7,14,28].includes(body.days)?body.days:7;
    return privateJSON(await yandexDashboard(env,period,Date.now()));
  }
  const [translog,refList,promoList,payoutIds]=await Promise.all([
    getList(env,'translog'),listAll(env,'ref:'),listAll(env,'promo:'),getList(env,'payoutqueue')
  ]);
  const keys=[...refList.keys,...promoList.keys].map(k=>k.name).concat(payoutIds.map(id=>'payout:'+id));
  const records=await dashboardBulk(env,keys);
  const parse=k=>{try{return JSON.parse(records.get(k)||'null');}catch{return null;}};
  const refs=[],promos=[];
  for(const {name} of refList.keys){
    const r=parse(name);
    if(r)refs.push({code:name.slice(4),...r,payout:refPayout(r)});
  }
  for(const {name} of promoList.keys){
    const p=parse(name);
    if(p?.mediaPct!=null)promos.push({code:name.slice(6),...p,earned:Math.round((p.revenueRub||0)*p.mediaPct/100)});
  }
  const payouts=payoutIds.map(id=>parse('payout:'+id)).filter(Boolean);
  return privateJSON({ translog, refs, promos, payouts, generatedAt: Date.now() });
}
function adminStatsPage() {
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>FaceRate — статистика</title>
<style>
  :root{--gold:#c4a46b;--gold-hi:#e8cf96;--bg:#050505;--card:#12100c;--txt:#e8e2d6;--dim:#8a7f6a;}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--txt);font-family:-apple-system,Segoe UI,Arial,sans-serif;padding:20px}
  h1{font-weight:600;letter-spacing:1px;color:var(--gold-hi);font-size:22px}
  h2{color:var(--gold);font-size:16px;margin-top:36px;border-bottom:1px solid #2a251c;padding-bottom:8px}
  .card{background:var(--card);border:1px solid #2a251c;border-radius:10px;padding:16px;margin-bottom:14px}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{text-align:left;padding:7px 10px;border-bottom:1px solid #221f18;white-space:nowrap}
  th{color:var(--dim);font-weight:500;position:sticky;top:0;background:var(--card)}
  tr:hover td{background:#1a1710}
  .tablewrap{overflow-x:auto;max-height:60vh}
  .stat{display:inline-block;margin-right:28px}
  .stat b{display:block;font-size:22px;color:var(--gold-hi)}
  .stat span{color:var(--dim);font-size:12px}
  input,button{font-size:14px;padding:8px 12px;border-radius:8px;border:1px solid #2a251c;background:#1a1710;color:var(--txt)}
  button{background:var(--gold);color:#1a1710;border:none;cursor:pointer;font-weight:600}
  #gate{max-width:360px;margin:120px auto;text-align:center}
  #gate input{width:100%;margin-bottom:10px}
  .hidden{display:none}
  .pos{color:#8fce8f}.neg{color:#e07a7a}
  a{color:var(--gold-hi)}
</style></head><body>

<div id="gate">
  <h1><span class="logo">F</span> FaceRate</h1>
  <p style="color:var(--dim)">Вход в панель аналитики</p>
  <input id="tokenInput" type="password" placeholder="Токен">
  <button onclick="login()">Войти</button>
  <p id="gateErr" style="color:#e07a7a"></p>
</div>

<div id="app" class="hidden">
  <h1><span class="logo">F</span> FaceRate <em>Аналитика</em> <button style="float:right" onclick="logout()">Выйти</button></h1>
<style>
:root{--dim:#b3ada2;--card:#151618;--bg:#0d0e10;--txt:#f4f2ee;--gold:#edc37c;--gold-hi:#ffe2ae}
body{max-width:1260px;margin:auto;font-variant-numeric:tabular-nums}
#app>h1{font-size:19px;margin:12px 0 24px}
#overview{line-height:1.45}
#overview h2{color:inherit;margin:0 0 12px;border:0;padding:0;font-size:16px}
#overview small,#stamp{color:var(--dim);font-size:12px}
#overview button,#app>h1 button{background:#242529;color:var(--txt);font-size:13px}
#overview button[aria-pressed=true]{background:var(--gold);color:#17120a}
#overview .barline{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin:0 0 14px}
#overview .card{min-width:0;margin:0;border-color:#2b2c2f;padding:18px;border-radius:14px}
#overview .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:12px 0}
#overview .kpis{grid-template-columns:repeat(4,minmax(0,1fr))}
#overview .kpis .card{background:linear-gradient(140deg,#1d1f23,#141518);transition:border-color .2s}
#overview .kpis .card:hover{border-color:#776042}
#overview .kpis .card:first-child{background:linear-gradient(120deg,#372d20,#1e1b17);border-color:#655031;color:#ffe1a9}
#overview .cols{background:repeating-linear-gradient(to top,#ffffff0d 0 1px,transparent 1px 25%);padding-top:12px}
#overview .cols button{background-image:linear-gradient(#fff4,transparent)}
#overview .minor{font-size:14px}
#refresh{min-width:102px}#overview #ranges{display:flex;gap:4px;padding:4px;background:#17191b;border-radius:12px}
#overview #ranges button[aria-pressed=false]{background:transparent}
#overview #ranges button[aria-pressed=false]:hover{background:#303136}
#overview #searchData[aria-busy=true]{opacity:.64}
@media(max-width:440px){#app>h1 em{display:none}#overview #ranges button{font-size:12px;padding:8px 6px}}
#overview .metric{display:block;font-size:clamp(20px,2.1vw,30px);letter-spacing:-.7px;line-height:1.55}
#overview details summary{cursor:pointer;color:var(--gold-hi);padding:14px 0;font-weight:600}
#overview details h3{font-size:14px;margin:18px 0 8px}
#overview .row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;font-size:13px;margin:12px 0 4px}
#overview .row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#overview .track{height:5px;border-radius:5px;background:#28292c;overflow:hidden}
#overview .track div{background:#e2b974;height:100%}
#overview .cols{display:flex;align-items:end;gap:clamp(2px,1vw,12px);height:150px;margin:8px 0}
#overview .cols button{flex:1;min-width:0;padding:0;border-radius:4px 4px 0 0;background:var(--gold);min-height:4px}
#overview .cols button:hover,#overview .cols button:focus{background:#fff1cf}
#overview .cols button[aria-selected=true]{background:#81d9c3}
#overview pre{white-space:pre-wrap;line-height:1.7;font-size:13px;font-family:inherit;color:#e3ddcf}
#overview td,#overview th{padding:8px 5px;border-color:#292a2e}
#overview td:not(:first-child),#overview th:not(:first-child){text-align:right}
#overview .tablewrap{max-height:300px}
#overview .minor{color:#86d3bc;font-weight:600}
@media(max-width:780px){body{padding:12px}#overview .grid{grid-template-columns:1fr}#overview .kpis{grid-template-columns:repeat(2,minmax(0,1fr))}#overview .card{padding:13px}#overview button{padding:8px}}
body{background:radial-gradient(ellipse at 12% 0%,#25221d 0,transparent 600px),#0b0c0f;min-height:100vh}
#gate{padding:32px 22px;background:#151618;border:1px solid #383530;border-radius:20px;box-shadow:0 25px 80px #0005}
#gate input,#gate button{box-sizing:border-box;width:100%;padding:13px}
.logo{display:inline-grid;place-items:center;background:linear-gradient(140deg,#ffe6ba,#cf9442);color:#171310;font:bold italic 22px Georgia;width:34px;height:34px;border-radius:11px;margin-right:6px}
#app>h1 em{font-size:13px;font-weight:400;font-style:normal;color:#b8b2a7;letter-spacing:0;margin-left:6px}
#pager{display:flex;align-items:center;justify-content:center;gap:12px;font-size:13px}
button:disabled{opacity:.55;cursor:default}
button:focus-visible,input:focus-visible{outline:2px solid #81d9c3;outline-offset:3px}
@media(prefers-reduced-motion:no-preference){
 button{transition:background .18s,opacity .18s,transform .18s}
 button:not(:disabled):active{transform:scale(.97)}
 #app,#gate{animation:appear .32s ease-out}
 #numbers .metric{animation:appear .24s ease-out}
 #overview .cols button{transform-origin:bottom;animation:grow .38s cubic-bezier(.2,.8,.2,1) backwards;animation-delay:calc(var(--i)*9ms)}
 #overview .track div{transform-origin:left;animation:fillBar .48s ease-out}
 #refresh:disabled{animation:pulse 1s infinite alternate}
 @keyframes grow{from{transform:scaleY(.04)}}
 @keyframes fillBar{from{transform:scaleX(.08)}}
 @keyframes appear{from{opacity:0;transform:translateY(4px)}}
 @keyframes pulse{to{opacity:.9}}
}
</style>
<section id="overview">
 <div class="barline"><div id="ranges"><button data-n="7">7 дней</button> <button data-n="14">14 дней</button> <button data-n="28">28 дней</button></div>
 <button id="refresh">Обновить</button></div>
 <div id="stamp" role="status"></div>
 <div id="numbers"></div>
 <div id="searchData" class="grid"></div>
</section>
<h2>Партнёры и операции · весь доступный журнал</h2>
  <div class="card" id="summary"></div>

  <h2>Медиа-промокоды</h2>
  <div class="card tablewrap"><table id="promoTable"></table></div>

  <h2>Реферальные ссылки</h2>
  <div class="card tablewrap"><table id="refTable"></table></div>

  <h2>Заявки на вывод</h2>
  <div class="card tablewrap"><table id="payoutTable"></table></div>

  <h2>Последние покупки</h2>
  <div class="card tablewrap" id="txWrap"><table id="txTable"></table></div><div id="pager"></div>

  <div id="detail" class="card hidden"></div>
</div>

<script>
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
let period=7, overviewData=null, overviewSeq=0, chartField='rub';
const el=id=>document.getElementById(id);
const fmt=(v,n=0)=>v==null||!Number.isFinite(+v)?'—':Number(v).toLocaleString('ru-RU',{maximumFractionDigits:n});
const pct=(v,n)=>n?fmt(100*v/n,1)+'%':'—';
const sum=(rows,k)=>rows.reduce((s,x)=>s+(Number(x[k])||0),0);
const dashCard=(title,body)=>'<div class="card"><h2>'+esc(title)+'</h2>'+body+'</div>';
function dashTable(head,rows){
  if(!rows.length)return '<small>Нет данных за период</small>';
  return '<div class="tablewrap"><table><thead><tr>'+head.map(x=>'<th>'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(row=>'<tr>'+row.map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
function dashBars(rows,base){
  if(!rows.length)return '<small>Нет зарегистрированных событий</small>';
  return rows.map(([label,n])=>'<div class="row"><span>'+esc(label)+'</span><b>'+fmt(n)+' · '+pct(n,base)+'</b></div><div class="track"><div style="width:'+Math.min(100,base?100*n/base:0)+'%"></div></div>').join('');
}
function money(tx){
  const rub=tx.filter(t=>t.currency==='RUB');
  const users=new Set(tx.map(t=>String(t.tgid))).size;
  return {rub:sum(rub,'amount'),stars:sum(tx.filter(t=>t.currency==='XTR'),'amount'),orders:tx.length,users,check:rub.length?sum(rub,'amount')/rub.length:null};
}
function tipPanel(data){
  const title='A/B · Бесплатный результат';
  if(!data)return dashCard(title,'<small>Статистика теста временно недоступна.</small>');
  return dashCard(title,'<small>A — прежний экран. B — разбор балла, совет при наличии и пример. Участник учитывается один раз при первой выдаче результата. Все даты вне фильтра.</small>'+
    dashTable(['Вариант','Участники','С советом','Купили за 7 дней¹'],data.map(x=>[x.arm,fmt(x.n),x.arm==='A'?'—':fmt(x.tips),fmt(x.early)]))+
    '<small>¹ Предварительно, включая неполные периоды. Ниже только участники, у которых прошло 7 суток. Учитываются покупки на том же аккаунте за эти 7 суток.</small>'+
    dashTable(['Вариант','Полные 7 дней','Покупатели','Конверсия','Оплаты','₽ / чел.','★ / чел.'],data.map(x=>[x.arm,fmt(x.mature),fmt(x.buyers),x.mature?pct(x.buyers,x.mature):'—',fmt(x.orders),x.mature?fmt(x.rub/x.mature,2):'—',x.mature?fmt(x.stars/x.mature,2):'—'])));
}
function checkoutPanel(data,orders,cut){
  if(!data)return dashCard('Воронка оплаты','<small>События временно недоступны. Журнал покупок работает отдельно.</small>');
  const products={p1:'1 анализ',p5:'5 анализов',upgrade5:'Доплата до 5',pro:'Pro',h1:'Час',d1:'Сутки',m1:'Месяц',guide:'Ведение',gpdf:'PDF'};
  const methods={rub:'Карта',sbp:'СБП',stars:'Stars',crypto:'Крипто',card:'Lava без разбивки'};
  const reasons={network:'Сеть или чтение ответа',provider:'Счёт не создан',invalid:'Ответ без ссылки',access:'Вход или права',price:'Изменилась цена',expired:'Доплата недоступна',open_error:'Переход к оплате',cancelled:'Отмена в Telegram',failed:'Сбой в Telegram'};
  const label=(map,k)=>Object.hasOwn(map,k)?map[k]:'Прочее';
  const day=ms=>new Date(ms).toISOString().slice(0,10);
  const since=data.map(x=>x.day).sort()[0];
  const range=(from,to)=>{
    const ev=data.filter(x=>x.day>=day(from)&&x.day<day(to));
    const tx=orders.filter(t=>t.ts>=from&&t.ts<to);
    const route=t=>t.checkoutMethod||t.method;
    const table=(map,field)=>{
      const rows=[];
      for(const key of Object.keys(map)){
        const selected=ev.filter(x=>x[field]===key);
        const paid=tx.filter(t=>(field==='pack'?t.pack:route(t))===key);
        const count=step=>sum(selected.filter(x=>x.step===step),'n');
        if(!selected.length&&!paid.length)continue;
        const totals=money(paid);
        const amounts=[totals.rub?fmt(totals.rub,2)+' ₽':'',totals.stars?fmt(totals.stars)+' ★':''].filter(Boolean).join(' + ');
        const has=selected.length>0;
        const first=field==='pack'?[count('seen'),count('pick'),pct(count('pick'),count('seen'))]:[count('shown')];
        const steps=[...first,count('attempt'),count('invoice'),pct(count('invoice'),count('attempt'))];
        rows.push([map[key],...steps.map(n=>has?fmtCell(n):'—'),fmt(paid.length),amounts||'—']);
      }
      return dashTable([field==='pack'?'Товар':'Способ','Видели',...(field==='pack'?['Выбрали','Выбор / показ']:[]),'Попытки','Счета','Счёт / попытка','Оплаты','Оборот'],rows);
    };
    const fmtCell=v=>typeof v==='number'?fmt(v):v;
    const errors=ev.filter(x=>Object.hasOwn(reasons,x.step)).sort((a,b)=>b.n-a.n);
    const grouped=new Map();
    for(const e of errors){
      const k=[label(products,e.pack),label(methods,e.method),reasons[e.step]].join('|');
      grouped.set(k,(grouped.get(k)||0)+e.n);
    }
    const breakdown=Array.from(grouped,([k,n])=>[...k.split('|'),n]).sort((a,b)=>b[3]-a[3]);
    return table(products,'pack')+'<h3>Способы оплаты</h3>'+table(methods,'method')+
      '<h3>Ошибки и отмены · '+fmt(sum(errors,'n'))+'</h3>'+dashTable(['Товар','Способ','Причина','События'],breakdown);
  };
  return dashCard('Воронка оплаты',
    '<small>'+(since?'Первые события в выборке с '+esc(since)+' UTC.':'Новых событий пока нет.')+
    ' Показы и выбор товара считаются один раз за день во вкладке. Попытки и полученные ссылки включают повторы. Оплаты по журналу включают бота и могут относиться к более ранним счетам. Карта и СБП — выбранный маршрут. Отказы банка без ответа провайдера не видны.</small>'+
    '<details open><summary>Сегодня · UTC</summary>'+range(cut,cut+864e5)+'</details>'+
    '<details><summary>За последние '+period+' полных дней</summary>'+range(cut-period*864e5,cut)+'</details>');
}
function dashDraw(chartOnly=false){
  const {days,orders,report,now}=overviewData;
  const cut=Math.floor(now/86400000)*86400000;
  const make=i=>{
    const ds=days.slice(i,i+period);
    const tx=orders.filter(t=>t.ts>=cut-(i+period)*86400000&&t.ts<cut-i*86400000);
    const count=k=>sum(ds,k);
    const repeats=tx.filter(t=>t.repeat).length;
    return {...money(tx),tx,ds,visit:count('visit'),result:count('result'),repeats,count};
  };
  const cur=make(0),prev=make(period),n=cur.count;
  const range=ds=>ds[ds.length-1].date.slice(5).split('-').reverse().join('.')+' – '+ds[0].date.slice(5).split('-').reverse().join('.');
  el('stamp').textContent=range(cur.ds)+'  /  сравнение с '+range(prev.ds)+'  ·  полные дни UTC  ·  обновлено '+new Date(now).toLocaleTimeString('ru-RU');
  document.querySelectorAll('#ranges button').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.n===period)));
  const kpi=(title,key,unit='')=>{
    const v=cur[key],p=prev[key],delta=p && v!=null?(v-p)/p*100:null;
    return '<div class="card"><small>'+title+'</small><b class="metric">'+fmt(v,2)+unit+'</b><small>'+
      (delta==null?'':('<span class="'+(delta>=0?'pos':'neg')+'">'+(delta>0?'+':'')+fmt(delta,1)+'%</span> · '))+'было '+fmt(p,2)+unit+'</small></div>';
  };
  let out='<div class="grid kpis">'+[kpi('Оборот в рублях','rub',' ₽'),kpi('Telegram Stars','stars',' ⭐'),kpi('Покупки','orders'),kpi('Средний чек · RUB','check',' ₽'),kpi('Визиты','visit'),kpi('Результаты','result'),kpi('Покупатели · ID','users'),kpi('Повторные оплаты','repeats')].join('')+'</div>';
  const labels={rub:'Рубли',stars:'Stars',visit:'Визиты',orders:'Покупки'};
  const txDays=new Map();
  for(const t of cur.tx){
    const day=new Date(t.ts).toISOString().slice(0,10);
    if(!txDays.has(day))txDays.set(day,[]);
    txDays.get(day).push(t);
  }
  const points=cur.ds.slice().reverse().map(d=>({...d,...money(txDays.get(d.date)||[])}));
  const peak=Math.max(1,...points.map(d=>d[chartField]));
  out+='<div id="trend" class="card"><div class="barline"><b>По дням</b><div>'+Object.entries(labels).map(([k,l])=>'<button data-field="'+k+'" aria-pressed="'+(chartField===k)+'">'+l+'</button> ').join('')+'</div></div><div class="cols">'+
    points.map((d,i)=>'<button data-day="'+i+'" aria-label="'+d.date+' · '+fmt(d[chartField],2)+'" style="--i:'+i+';height:'+100*d[chartField]/peak+'%"></button>').join('')+
    '</div><div class="barline"><small>'+points[0].date+'</small><small>'+points.at(-1).date+'</small></div><div id="daily" class="minor"></div></div>';
  const group=(key,names)=>{
    const groups=new Map();
    for(const t of cur.tx){const k=t[key]||'—'; if(!groups.has(k))groups.set(k,[]);groups.get(k).push(t);}
    return dashTable(['Категория','Оплат','₽','⭐'],[...groups].sort((a,b)=>b[1].length-a[1].length).map(([k,v])=>[names[k]||k,v.length,fmt(money(v).rub,2),fmt(money(v).stars,2)]));
  };
  const top=k=>{
    const map=new Map();
    cur.ds.forEach(d=>Object.entries(d[k]).forEach(([s,v])=>map.set(s,(map.get(s)||0)+v)));
    return [...map].sort((a,b)=>b[1]-a[1]).slice(0,10);
  };
  if(!chartOnly)out+=tipPanel(overviewData.tipTest)+checkoutPanel(overviewData.checkout,orders,cut);
  const costs=cur.ds.filter(d=>d.cost!=null);
  const funnel=(rows,base)=>dashBars(rows.map(([l,k])=>[l,n(k)]),n(base));
  out+='<div class="grid">'+
    dashCard('От визита до результата',funnel([['Визит','visit'],['Загрузка фото','upload'],['Старт скана','scan_start'],['Скан готов','scan_done'],['Старт AI','ai_start'],['Показ результата','result']],'visit'))+
    dashCard('Выбор тарифа',funnel([['Открыли тарифы','pw_open'],['Выбрали тариф','pack_pick'],['Получили счёт','invoice_ok']],'pw_open')+'<p>Выбор Pro · '+fmt(n('pro_pick'))+' из '+fmt(n('pro_seen'))+'</p><small>Счётчики сессий приблизительные. Оплаты в журнале учитываются отдельно.</small>')+
    dashCard('Продажи по тарифам',group('pack',{p1:'1 анализ',p5:'5 анализов',h1:'Час',d1:'Сутки',m1:'Месяц',guide:'Ведение',gpdf:'PDF',pro:'Pro'}))+
    dashCard('Способы оплаты',group('method',{card:'Карта / СБП',crypto:'Крипто',stars:'Telegram Stars'})+'<p>Повторные оплаты · '+pct(cur.repeats,cur.orders)+'</p><small>Повтор определяется по предыдущей покупке ID в доступном журнале. Оборот до комиссий и возвратов.</small>')+
    dashCard('Источники визитов',dashBars(top('sources'),n('visit'))+'<small>Топ-10, доля от визитов. Источники записываются с 11 декабря 2026.</small>')+
    dashCard('Канал оформления',group('channel',{mini:'Mini App',site:'Сайт',unknown:'Без метки'})+'<p>OpenRouter · '+(costs.length?'$'+fmt(sum(costs,'cost'),2):'—')+'</p><small>Снимки расхода аккаунта за '+costs.length+' из '+period+' дней. Метка канала приблизительная, источник рекламы неизвестен.</small>')+
    dashCard('Ошибки AI',dashBars(top('errors'),n('ai_fail'))+'<p>'+fmt(n('ai_fail'))+' сессий с ошибкой</p>')+
    dashCard('Срывы сканирования',dashTable(['Причина','Сессии'],top('scans')))+
    '</div>'+dashCard('Эксперимент · 63 или 79 ₽','<pre>'+esc(report)+'</pre><small>Отчёт за весь эксперимент, вне фильтра дат. Доход на участника учитывает все тарифы.</small>');
  if(chartOnly && el('trend')){
    const next=document.createElement('template');
    next.innerHTML=out;
    el('trend').replaceWith(next.content.querySelector('#trend'));
  }else el('numbers').innerHTML=out;
  const highlight=i=>{
    const p=points[i];
    el('daily').textContent=p.date+'  ·  '+fmt(p.rub,2)+' ₽  ·  '+fmt(p.stars)+' ⭐  ·  покупок '+p.orders+'  ·  визитов '+fmt(p.visit);
    document.querySelectorAll('[data-day]').forEach(b=>b.setAttribute('aria-selected',String(+b.dataset.day===i)));
  };
  document.querySelectorAll('[data-day]').forEach(b=>b.onclick=b.onfocus=b.onmouseenter=()=>highlight(+b.dataset.day));
  highlight(points.length-1);
  document.querySelectorAll('[data-field]').forEach(b=>b.onclick=()=>{if(chartField!==b.dataset.field){chartField=b.dataset.field;dashDraw(true);}});
}
async function overviewRequest(view){
  const res=await fetch('/admin-stats/data',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(30000),
    body:JSON.stringify({token:localStorage.getItem('fm_stats_token'),view,days:period})});
  if(!res.ok)throw new Error(res.status===403?'forbidden':'stats');
  return res.json();
}
async function loadSearch(seq){
  el('searchData').setAttribute('aria-busy','true');
  if(!el('searchData').children.length)el('searchData').textContent='Яндекс · загрузка…';
  try {
    const {metrika:m,webmaster:w}=await overviewRequest('yandex');
    if(seq!==overviewSeq)return;
    const note=x=>'<small>'+({off:'Не подключено · нужен OAuth-токен только для чтения',access:'Проверьте права доступа',nohost:'Сайт https://facerate.ru отсутствует в Вебмастере'}[x.state]||'Временно недоступно')+'</small>';
    el('searchData').innerHTML=dashCard('Метрика · '+period+' дн.',m.state==='ok'?
      '<p>'+fmt(m.totals[0])+' визитов · '+fmt(m.totals[1])+' посетителей</p>'+dashTable(['Источник','Визиты','Люди','Отказы'],m.rows.map(r=>[r[0],fmt(r[1]),fmt(r[2]),fmt(r[3],1)+'%']))+
      '<small>Часовой пояс счётчика'+(m.sampled?' · выборочные данные':'')+'</small>':note(m))+
      dashCard('Вебмастер · последняя неделя',w.state==='ok'?dashTable(['Запрос','Показы','Клики','CTR','Позиция'],w.rows.map(r=>[r[0],fmt(r[1]),fmt(r[2]),pct(r[2],r[1]),fmt(r[3],1)])):note(w));
  }catch{if(seq===overviewSeq)el('searchData').textContent='Данные Яндекса временно недоступны';}
  finally{if(seq===overviewSeq)el('searchData').removeAttribute('aria-busy');}
}
let busy=false, latest=null, txPage=0;
function startOverview(d,stats){
  const seen=new Set();
  const orders=d.translog.slice().sort((a,b)=>a.ts-b.ts).map(t=>{
    const id=String(t.tgid),repeat=seen.has(id);
    seen.add(id);
    return {...t,repeat,channel:(t.src||'unknown').split(':')[0]};
  });
  overviewData={...stats,orders};dashDraw();
}
el('refresh').onclick=load;
el('tokenInput').onkeydown=e=>{if(e.key==='Enter')login();};
document.querySelectorAll('#ranges button').forEach(b=>b.onclick=()=>{
  if(!overviewData || busy || period===+b.dataset.n)return;
  period=+b.dataset.n;dashDraw();loadSearch(++overviewSeq);
});
function login(){
  const token=el('tokenInput').value.trim();
  if(!token || busy)return;
  localStorage.setItem('fm_stats_token',token);
  load();
}
function logout(){ localStorage.removeItem('fm_stats_token'); location.reload(); }
async function load(){
  if(busy || !localStorage.getItem('fm_stats_token'))return;
  busy=true;
  const seq=++overviewSeq;
  const loginBtn=document.querySelector('#gate button');
  el('refresh').disabled=loginBtn.disabled=true;
  el('refresh').textContent='Обновляю…';
  el('gateErr').textContent='Загружаем сводку…';
  document.querySelectorAll('#ranges button').forEach(b=>b.disabled=true);
  try{
    loadSearch(seq);
    const [main,stats]=await Promise.allSettled([overviewRequest('main'),overviewRequest('overview')]);
    if([main,stats].some(r=>r.reason?.message==='forbidden'))throw new Error('forbidden');
    if(main.status==='rejected')throw main.reason;
    latest=main.value;
    el('tokenInput').value='';
    el('gate').classList.add('hidden');
    el('app').classList.remove('hidden');
    if(stats.status==='fulfilled')startOverview(latest,stats.value);
    else el('stamp').textContent='Сводку обновить не удалось. Попробуйте ещё раз.';
    render(latest);
  }catch(e){
    if(e.message==='forbidden'){
      localStorage.removeItem('fm_stats_token');
      el('app').classList.add('hidden');el('gate').classList.remove('hidden');
      el('gateErr').textContent='Неверный токен.';
    }else el('gateErr').textContent=el('stamp').textContent='Ошибка загрузки. Повторите попытку.';
  }finally{
    busy=false;
    el('refresh').textContent='Обновить';
    el('refresh').disabled=loginBtn.disabled=false;
    document.querySelectorAll('#ranges button').forEach(b=>b.disabled=false);
  }
}
function render(d){
  var totalRevenue = d.refs.reduce(function(s,r){return s+(r.revenueRub||0);},0) + d.promos.reduce(function(s,p){return s+(p.revenueRub||0);},0);
  var totalCommission = d.refs.reduce(function(s,r){return s+(r.payout||0);},0) + d.promos.reduce(function(s,p){return s+(p.earned||0);},0);
  var pendingPayouts = d.payouts.filter(function(p){return p.status==='pending';});
  document.getElementById('summary').innerHTML =
    '<div class="stat"><b>'+d.translog.length+'</b><span>покупок (последние)</span></div>' +
    '<div class="stat"><b>'+d.refs.length+'</b><span>реф-ссылок</span></div>' +
    '<div class="stat"><b>'+d.promos.length+'</b><span>медиа-промокодов</span></div>' +
    '<div class="stat"><b>'+Math.round(totalCommission)+'₽</b><span>начислено партнёрам</span></div>' +
    '<div class="stat"><b>'+pendingPayouts.length+'</b><span>заявок на вывод в ожидании</span></div>';

  var pt = '<tr><th>Код</th><th>Владелец</th><th>%</th><th>Скидка</th><th>Покупок</th><th>Оборот</th><th>Начислено</th></tr>';
  d.promos.sort(function(a,b){return (b.earned||0)-(a.earned||0);}).forEach(function(p){
    pt += '<tr style="cursor:pointer" data-code="'+esc(p.code)+'"><td>'+esc(p.code)+'</td><td>'+esc(p.ownerTgid||'—')+'</td><td>'+(p.mediaPct||0)+'%</td><td>'+(p.discount||0)+'%</td><td>'+(p.purchases||0)+'</td><td>'+(p.revenueRub||0)+'₽</td><td class="pos">'+(p.earned||0)+'₽</td></tr>';
  });
  document.getElementById('promoTable').innerHTML = pt;

  var rt = '<tr><th>Код</th><th>Название</th><th>%</th><th>Скидка</th><th>Переходов</th><th>Покупок</th><th>Оборот</th><th>Начислено</th></tr>';
  d.refs.sort(function(a,b){return (b.payout||0)-(a.payout||0);}).forEach(function(r){
    rt += '<tr style="cursor:pointer" data-code="'+esc(r.code)+'"><td>'+esc(r.code)+'</td><td>'+esc(r.label||(r.personal?'(личная)':''))+'</td><td>'+(r.pct||0)+'%</td><td>'+(r.buyerPct||0)+'%</td><td>'+(r.clicks||0)+'</td><td>'+(r.purchases||0)+'</td><td>'+(r.revenueRub||0)+'₽</td><td class="pos">'+(r.payout||0)+'₽</td></tr>';
  });
  document.getElementById('refTable').innerHTML = rt;
  [document.getElementById('promoTable'), document.getElementById('refTable')].forEach(function(tbl){
    tbl.onclick = function(e){
      var tr = e.target.closest('tr[data-code]');
      if (tr) {location.hash=encodeURIComponent(tr.getAttribute('data-code'));showDetail();el('detail').scrollIntoView({block:'center'});}
    };
  });

  var payt = '<tr><th>ID</th><th>Сумма</th><th>Кому (tgid)</th><th>Реквизиты</th><th>Статус</th><th>Дата</th></tr>';
  d.payouts.forEach(function(p){
    var cls = p.status==='approved' ? 'pos' : p.status==='rejected' ? 'neg' : '';
    payt += '<tr><td>'+esc(p.id)+'</td><td>'+p.amount+'₽</td><td>'+esc(p.tgid)+'</td><td>'+esc(p.requisites)+'</td><td class="'+cls+'">'+esc(p.status)+'</td><td>'+new Date(p.ts).toLocaleString('ru-RU')+'</td></tr>';
  });
  document.getElementById('payoutTable').innerHTML = payt;

  drawOrders(d);
  showDetail();
}
function drawOrders(d){
  const pages=Math.max(1,Math.ceil(d.translog.length/50));
  txPage=Math.min(txPage,pages-1);
  el('pager').innerHTML='<button id="olderPrev">Назад</button><span>'+(txPage+1)+' / '+pages+'</span><button id="olderNext">Далее</button>';
  el('olderPrev').disabled=!txPage;
  el('olderNext').disabled=txPage+1>=pages;
  for(const [id,delta] of [['olderPrev',-1],['olderNext',1]])el(id).onclick=()=>{txPage+=delta;drawOrders(d);el('txWrap').scrollTop=0;};
  var tt = '<tr><th>ID</th><th>Дата</th><th>Тариф</th><th>Сумма</th><th>Способ</th><th>Промо</th><th>Кто</th></tr>';
  d.translog.slice(txPage*50,txPage*50+50).forEach(function(t){
    tt += '<tr><td>'+esc(t.id||'')+'</td><td>'+new Date(t.ts).toLocaleString('ru-RU')+'</td><td>'+esc(t.pack)+'</td><td>'+esc(t.amount)+' '+esc(t.currency||'')+'</td><td>'+esc(t.method)+'</td><td>'+(t.promo ? '<span class="pos">'+esc(t.promo)+'</span>' : '—')+'</td><td>'+esc(t.name||'')+' '+(t.username?'@'+esc(t.username):'')+' (id '+esc(t.tgid)+')</td></tr>';
  });
  document.getElementById('txTable').innerHTML = tt;

  // "Отдельная страница" на промокод/код через #hash — не требует отдельного роута на сервере.
}
function showDetail(){
  const d=latest;
  if(!d)return;
  el('detail').classList.add('hidden');
  let hash;
  try{hash=decodeURIComponent(location.hash.slice(1));}catch{return;}
  if (hash) {
    var found = d.promos.find(function(p){return p.code===hash;}) || d.refs.find(function(r){return r.code===hash;});
    var det = document.getElementById('detail');
    if (found) {
      det.classList.remove('hidden');
      det.innerHTML = '<h2 style="margin-top:0">'+esc(hash)+'</h2><pre style="white-space:pre-wrap;color:var(--txt)">'+esc(JSON.stringify(found,null,2))+'</pre>';
    }
  }
}
window.addEventListener('hashchange', showDetail);
window.addEventListener('storage',e=>{if(e.key==='fm_stats_token')location.reload();});
(function(){
  var saved = localStorage.getItem('fm_stats_token');
  if (saved) load();
})();
</script>
</body></html>`;
  return new Response(html, { headers: {
    'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store',
    'Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
    'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  }});
}

// ─────────────────────── Портал медиапартнёров (facerate.online) ───────────────────────
// Партнёр = уже существующий медиа-промокод (promo:CODE с mediaPct). Отдельный PIN
// (partnerpin:CODE) даёт партнёру доступ ТОЛЬКО к своей карточке, без ADMIN_STATS_TOKEN.
// Задачи (ptasks:CODE) — простой JSON-массив, управляется мной через /partner-admin.
async function partnerData(request, env) {
  let body; try { body = await request.json(); } catch { return json({ error: 'bad request' }); }
  const code = String(body.code || '').toUpperCase().trim();
  const pin = String(body.pin || '').trim();
  if (!code || !pin) return json({ error: 'forbidden' });
  const savedPin = await env.RATE_LIMIT.get(`partnerpin:${code}`);
  if (!savedPin || savedPin !== pin) return json({ error: 'forbidden' });
  const raw = await env.RATE_LIMIT.get(`promo:${code}`);
  if (!raw) return json({ error: 'forbidden' });
  let p; try { p = JSON.parse(raw); } catch { return json({ error: 'forbidden' }); }
  if (p.mediaPct == null) return json({ error: 'forbidden' });
  const tasksRaw = await env.RATE_LIMIT.get(`ptasks:${code}`);
  let tasks = []; try { tasks = tasksRaw ? JSON.parse(tasksRaw) : []; } catch { tasks = []; }
  return json({
    code, label: p.label || '', mediaPct: p.mediaPct, discount: p.discount || 0,
    purchases: p.purchases || 0, revenueRub: p.revenueRub || 0,
    earned: Math.round((p.revenueRub || 0) * (p.mediaPct || 0) / 100),
    tasks,
  });
}
// Единая админ-точка для управления партнёрским порталом — защищена тем же секретом,
// что и /admin-stats/data (ADMIN_STATS_TOKEN), чтобы не заводить ещё один секрет.
async function partnerAdmin(request, env) {
  let body; try { body = await request.json(); } catch { return json({ error: 'bad request' }); }
  if (!env.ADMIN_STATS_TOKEN || body.token !== env.ADMIN_STATS_TOKEN) {
    return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  }
  const code = String(body.code || '').toUpperCase().trim();
  if (body.action === 'setPin') {
    if (!code) return json({ error: 'no code' });
    const pin = body.pin ? String(body.pin).trim() : String(Math.floor(100000 + Math.random() * 900000));
    await env.RATE_LIMIT.put(`partnerpin:${code}`, pin);
    return json({ ok: true, code, pin });
  }
  if (body.action === 'addTask') {
    if (!code || !body.text) return json({ error: 'no code/text' });
    const raw = await env.RATE_LIMIT.get(`ptasks:${code}`);
    let tasks = []; try { tasks = raw ? JSON.parse(raw) : []; } catch { tasks = []; }
    tasks.unshift({ text: String(body.text), done: false, ts: Date.now() });
    await env.RATE_LIMIT.put(`ptasks:${code}`, JSON.stringify(tasks.slice(0, 30)));
    return json({ ok: true, tasks });
  }
  if (body.action === 'toggleTask') {
    if (!code || body.idx == null) return json({ error: 'no code/idx' });
    const raw = await env.RATE_LIMIT.get(`ptasks:${code}`);
    let tasks = []; try { tasks = raw ? JSON.parse(raw) : []; } catch { tasks = []; }
    if (tasks[body.idx]) tasks[body.idx].done = !tasks[body.idx].done;
    await env.RATE_LIMIT.put(`ptasks:${code}`, JSON.stringify(tasks));
    return json({ ok: true, tasks });
  }
  if (body.action === 'deleteTask') {
    if (!code || body.idx == null) return json({ error: 'no code/idx' });
    const raw = await env.RATE_LIMIT.get(`ptasks:${code}`);
    let tasks = []; try { tasks = raw ? JSON.parse(raw) : []; } catch { tasks = []; }
    tasks.splice(body.idx, 1);
    await env.RATE_LIMIT.put(`ptasks:${code}`, JSON.stringify(tasks));
    return json({ ok: true, tasks });
  }
  if (body.action === 'get') {
    if (!code) return json({ error: 'no code' });
    const raw = await env.RATE_LIMIT.get(`promo:${code}`);
    if (!raw) return json({ error: 'not found' });
    let p; try { p = JSON.parse(raw); } catch { return json({ error: 'bad promo' }); }
    const tasksRaw = await env.RATE_LIMIT.get(`ptasks:${code}`);
    let tasks = []; try { tasks = tasksRaw ? JSON.parse(tasksRaw) : []; } catch { tasks = []; }
    const pin = await env.RATE_LIMIT.get(`partnerpin:${code}`);
    return json({
      code, label: p.label || '', mediaPct: p.mediaPct || 0, discount: p.discount || 0,
      purchases: p.purchases || 0, revenueRub: p.revenueRub || 0,
      earned: Math.round((p.revenueRub || 0) * (p.mediaPct || 0) / 100),
      pin: pin || null, tasks,
    });
  }
  if (body.action === 'list') {
    const promoList = await listAll(env, 'promo:');
    const partners = [];
    for (const k of promoList.keys) {
      const raw = await env.RATE_LIMIT.get(k.name);
      if (!raw) continue;
      let p; try { p = JSON.parse(raw); } catch { continue; }
      if (p.mediaPct == null) continue;
      const c = k.name.slice('promo:'.length);
      const pin = await env.RATE_LIMIT.get(`partnerpin:${c}`);
      partners.push({ code: c, label: p.label || '', hasPin: !!pin, purchases: p.purchases || 0, revenueRub: p.revenueRub || 0 });
    }
    return json({ partners });
  }
  return json({ error: 'unknown action' });
}

// ─────────────────────────── Кошелёк TON и холдеры FACE ───────────────────────────
// Привязка кошелька через TON Connect ton_proof: пользователь подписывает строку,
// транзакций не делает. Баланс FACE читается в момент запроса — продал токены,
// холдерский уровень пропал. Никаких «застолбил один раз навсегда».
const FACE_JETTON = 'EQDcxb_AjNwLnnf331cfF3zYILyLqp1b7fS8hm2qLTqqIyjb';
const FACE_HOLDER_MIN = 100000;
const FACE_ADMIN_TGID = 1031760975;      // кому падают уведомления о выплатах          // порог холдера, целых FACE
const HOLDER_FREE_PER_DAY = 1;           // бесплатных анализов в сутки холдеру
const TONPROOF_TTL = 15 * 60;            // сколько живёт выданный payload и годна подпись
const ALLOWED_DOMAINS = ['facerate.ru', 'www.facerate.ru', 'localhost'];

// Выдаём одноразовый payload. Без него подпись принять нельзя — иначе чужую
// старую подпись можно переиграть (replay).
async function walletChallenge(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth' });
  const payload = [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
  await env.RATE_LIMIT.put(`wproof:${payload}`, String(sess.id), { expirationTtl: TONPROOF_TTL });
  return json({ payload });
}

// Проверка ton_proof по спецификации TON Connect:
//   msg  = "ton-proof-item-v2/" + workchain(int32 BE) + addrHash(32B) + domainLen(uint32 LE)
//          + domain + timestamp(uint64 LE) + payload
//   full = sha256( 0xffff + "ton-connect" + sha256(msg) )
// Подпись ed25519 проверяется публичным ключом кошелька (его отдаёт tonapi).
async function walletLink(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth' });
  const tgid = sess.id;
  const { address, proof } = body || {};
  if (!address || !proof?.signature || !proof?.payload) return json({ error: 'bad', text: 'Нет данных подписи.' });

  // payload должен быть нашим, невыдохшимся и выданным этому же аккаунту
  const owner = await env.RATE_LIMIT.get(`wproof:${proof.payload}`);
  if (owner !== String(tgid)) return json({ error: 'bad', text: 'Подпись устарела, попробуй ещё раз.' });

  const domain = proof.domain?.value || '';
  if (!ALLOWED_DOMAINS.includes(domain)) return json({ error: 'bad', text: 'Неверный домен подписи.' });
  const ts = Number(proof.timestamp || 0);
  if (!ts || Math.abs(Date.now() / 1000 - ts) > TONPROOF_TTL) return json({ error: 'bad', text: 'Подпись устарела, попробуй ещё раз.' });

  const [wcStr, hashHex] = String(address).split(':');
  if (hashHex?.length !== 64) return json({ error: 'bad', text: 'Неверный адрес кошелька.' });

  const digest = await tonProofDigest({ wc: parseInt(wcStr, 10), hashHex, domain, ts, payload: proof.payload });

  const tonLog = {};
  // Сначала ключ из walletStateInit (без сети), потом из блокчейна. wc 0: хэш StateInit
  // не включает workchain, а кошельки живут в нулевом.
  let pub = null;
  if (body.stateInit && wcStr === '0') {
    try { pub = await pubKeyFromStateInit(String(body.stateInit), hashHex); } catch (e) { tonLog.stateInit = String(e?.message || e).slice(0, 40); }
  }
  if (!pub) pub = await walletPublicKey(address, tonLog);
  if (!pub) {
    const active = await accountActive(address, tonLog);
    // Без этого лога «не удалось получить ключ» неотличимо: лимит API, сбой сети или кошелёк.
    console.log('wallet pubkey fail', JSON.stringify({ address, active, ...tonLog }));
    return json({ error: 'bad', address, text: active === false
      ? 'Кошелёк ещё не активирован в сети: с него не уходило ни одной транзакции, поэтому подпись проверить нечем. Пополни его на любую сумму, отправь что-нибудь с него — и попробуй снова.'
      : 'Не удалось получить ключ кошелька из блокчейна. Попробуй через минуту.' });
  }
  const sig = b64Bytes(proof.signature);
  if (!(await ed25519Verify(pub, sig, digest))) return json({ error: 'bad', text: 'Подпись не прошла проверку.' });

  // Один кошелёк — один аккаунт, в обе стороны. Иначе одну и ту же раздачу
  // соберут пять раз с одного кошелька.
  const taken = await env.RATE_LIMIT.get(`walletown:${address}`);
  if (taken && taken !== String(tgid)) return json({ error: 'taken', text: 'Этот кошелёк уже привязан к другому аккаунту.' });
  const prev = await env.RATE_LIMIT.get(`wallet:${tgid}`);
  if (prev && prev !== address) await env.RATE_LIMIT.delete(`walletown:${prev}`);

  await env.RATE_LIMIT.put(`wallet:${tgid}`, address);
  await env.RATE_LIMIT.put(`walletown:${address}`, String(tgid));
  await env.RATE_LIMIT.delete(`wproof:${proof.payload}`);
  // Для ручной раздачи: список привязок за сутки, чтобы не выгружать весь KV.
  await env.RATE_LIMIT.put(`wnew:${new Date().toISOString().slice(0, 10)}:${tgid}`,
    JSON.stringify({ address, at: Date.now(), user: sess.username || null }), { expirationTtl: 60 * 60 * 24 * 30 });

  const bal = await faceBalance(env, address, true);
  if (bal === null) return json({ ok: true, address: rawToFriendly(address), balance: null, holder: false, known: false });
  return json({ ok: true, address: rawToFriendly(address), balance: bal, holder: bal >= FACE_HOLDER_MIN, known: true });
}

// Байтовая раскладка сообщения ton_proof. Вынесена отдельно: порядок и endianness
// полей ломаются незаметно, а проверяются только тестом (см. test_tonproof.mjs).
export async function tonProofDigest({ wc, hashHex, domain, ts, payload }) {
  const enc = new TextEncoder();
  const domainBytes = enc.encode(domain);
  const payloadBytes = enc.encode(payload);
  const prefix = enc.encode('ton-proof-item-v2/');
  const msg = new Uint8Array(prefix.length + 4 + 32 + 4 + domainBytes.length + 8 + payloadBytes.length);
  const dv = new DataView(msg.buffer);
  let o = 0;
  msg.set(prefix, o); o += prefix.length;
  dv.setInt32(o, wc, false); o += 4;                       // workchain, big-endian
  msg.set(hexBytes(hashHex), o); o += 32;
  dv.setUint32(o, domainBytes.length, true); o += 4;       // длина домена, little-endian
  msg.set(domainBytes, o); o += domainBytes.length;
  dv.setBigUint64(o, BigInt(ts), true); o += 8;
  msg.set(payloadBytes, o);

  const inner = new Uint8Array(await crypto.subtle.digest('SHA-256', msg));
  const full = new Uint8Array(2 + 11 + 32);
  full.set([0xff, 0xff], 0);
  full.set(enc.encode('ton-connect'), 2);
  full.set(inner, 13);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', full));
}

async function walletUnlink(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth' });
  const addr = await env.RATE_LIMIT.get(`wallet:${sess.id}`);
  if (addr) { await env.RATE_LIMIT.delete(`walletown:${addr}`); await env.RATE_LIMIT.delete(`wallet:${sess.id}`); }
  return json({ ok: true });
}

// Запрос к публичному API TON с повтором: без своего ключа tonapi и toncenter режут
// запросы с общих адресов Cloudflare (429), и привязка падала с «не удалось получить ключ».
// Возвращает Response или null; статус последней попытки кладёт в log[label].
async function tonFetch(url, opts, log, label) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, opts);
      log[label] = r.status;
      if (r.ok || (r.status !== 429 && r.status < 500)) return r;
    } catch (e) { log[label] = 'err:' + String(e?.message || e).slice(0, 40); }
    await new Promise((res) => setTimeout(res, 500 * (i + 1)));
  }
  return null;
}

// Публичный ключ кошелька (32 байта). Берём ИЗ БЛОКЧЕЙНА, а не из ответа кошелька:
// иначе подписать чужой адрес можно было бы своим ключом. Два источника — tonapi
// иногда отдаёт 429, и тогда привязка падала бы на ровном месте.
async function walletPublicKey(address, log = {}) {
  try {
    const r = await tonFetch(`https://tonapi.io/v2/accounts/${encodeURIComponent(address)}/publickey`, undefined, log, 'tonapi');
    if (r?.ok) {
      const d = await r.json();
      if (d.public_key) return hexBytes(d.public_key);
    }
  } catch { /* пробуем второй источник */ }
  try {
    const r = await tonFetch('https://toncenter.com/api/v2/runGetMethod', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address, method: 'get_public_key', stack: [] }),
    }, log, 'toncenter');
    if (r?.ok) {
      const d = await r.json();
      const v = d?.result?.stack?.[0]?.[1];      // BigInt ключа в hex
      if (v) return hexBytes(BigInt(v).toString(16).padStart(64, '0'));
      log.toncenterExit = d?.result?.exit_code;
    }
  } catch { /* ключа нет — значит кошелёк не активирован */ }
  return null;
}

// Активен ли кошелёк в блокчейне. У неактивированного (ни одной исходящей
// транзакции) публичного ключа в сети нет — подпись проверить нечем.
// null — спросить не удалось ни у одного источника.
async function accountActive(address, log = {}) {
  try {
    const r = await tonFetch(`https://tonapi.io/v2/accounts/${encodeURIComponent(address)}`, undefined, log, 'tonapiAcc');
    if (r?.ok) return (await r.json()).status === 'active';
  } catch { /* второй источник */ }
  try {
    const r = await tonFetch(`https://toncenter.com/api/v2/getAddressState?address=${encodeURIComponent(address)}`, undefined, log, 'toncenterAcc');
    if (r?.ok) return (await r.json()).result === 'active';
  } catch { /* не смогли узнать */ }
  return null;
}

// Ключ кошелька без похода в сеть: TON Connect отдаёт walletStateInit (код + данные
// контракта). Адрес кошелька — это хэш StateInit, поэтому подделать его нельзя: если
// хэш совпал с адресом, ключ в данных — настоящий. Так делают эталонные бэкенды TON
// Connect; tonapi/toncenter остаются запасным путём (старые клиенты, незнакомый код).
// Хэш кода → смещение ключа в битах данных: v4R2 seqno(32) wallet_id(32) key,
// v5R1 is_signature_allowed(1) seqno(32) wallet_id(32) key. Оба хэша сверены
// с живыми кошельками из базы (test_tonstateinit.mjs). Незнакомый код → null → сеть.
const WALLET_KEY_OFFSET = {
  'feb5ff6820e2ff0d9483e7e0d62c817d846789fb4ae580c878866d959dabd5c0': 64,  // v4R2
  '20834b7b72b112147e1b2fb457b84e74d1a30f04f737d4f62a668e9552d2b72f': 65,  // v5R1
};

// Разбор BOC и хэши ячеек — ровно столько, сколько нужно для StateInit кошелька:
// только обычные ячейки уровня 0 (экзотические — исключение, путь через сеть).
export async function parseBoc(bytes) {
  const b = bytes; let o = 0;
  const u = (n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[o++]; return v; };
  if (u(4) !== 0xb5ee9c72) throw new Error('boc magic');
  const fl = b[o++], sz = fl & 7, offSz = b[o++];
  const n = u(sz), nRoots = u(sz); u(sz); u(offSz);
  const roots = []; for (let i = 0; i < nRoots; i++) roots.push(u(sz));
  if (fl & 0x80) o += n * offSz;
  const cells = [];
  for (let i = 0; i < n; i++) {
    const d1 = b[o++], d2 = b[o++];
    if (d1 & 0xf8) throw new Error('boc exotic');          // exotic / с хэшами / уровень > 0
    const len = Math.ceil(d2 / 2), data = b.slice(o, o + len); o += len;
    const refs = []; for (let k = 0; k < (d1 & 7); k++) refs.push(u(sz));
    if (refs.some((r) => r <= i || r >= n)) throw new Error('boc order');
    cells.push({ d1, d2, data, refs });
  }
  for (let i = n - 1; i >= 0; i--) {                      // ссылки всегда вперёд — считаем с конца
    const c = cells[i], kids = c.kids = c.refs.map((r) => cells[r]);
    c.depth = kids.length ? Math.max(...kids.map((k) => k.depth)) + 1 : 0;
    const repr = new Uint8Array(2 + c.data.length + kids.length * 34);
    repr.set([c.d1, c.d2]); repr.set(c.data, 2);
    let p = 2 + c.data.length;
    for (const k of kids) { repr[p++] = k.depth >> 8; repr[p++] = k.depth & 255; }
    for (const k of kids) { repr.set(k.hash, p); p += 32; }
    c.hash = new Uint8Array(await crypto.subtle.digest('SHA-256', repr));
  }
  return roots.map((r) => cells[r]);
}

export async function pubKeyFromStateInit(b64, hashHex) {
  const [root] = await parseBoc(b64Bytes(b64));
  const hex = (a) => [...a].map((x) => x.toString(16).padStart(2, '0')).join('');
  if (!root || hex(root.hash) !== hashHex) return null;
  const bit = (c, i) => (c.data[i >> 3] >> (7 - (i & 7))) & 1;
  let i = 0;                                              // StateInit: split_depth? special? code? data?
  if (bit(root, i++)) i += 5;
  if (bit(root, i++)) i += 2;
  if (!bit(root, i++) || !bit(root, i++)) return null;
  const [code, data] = root.kids;                         // ссылки по порядку: code, data, library
  const off = WALLET_KEY_OFFSET[hex(code.hash)];
  if (off == null || data.data.length * 8 < off + 256) return null;
  const key = new Uint8Array(32);
  for (let k = 0; k < 256; k++) if (bit(data, off + k)) key[k >> 3] |= 0x80 >> (k & 7);
  return key;
}

export async function ed25519Verify(pub, sig, data) {
  for (const alg of ['Ed25519', 'NODE-ED25519']) {
    try {
      const key = await crypto.subtle.importKey('raw', pub, { name: alg, namedCurve: 'NODE-ED25519' }, false, ['verify']);
      return await crypto.subtle.verify({ name: alg }, key, sig, data);
    } catch { /* пробуем следующее имя алгоритма */ }
  }
  return false;
}

// Баланс FACE в целых токенах. Кэш 10 минут — иначе на каждый анализ ходим в сеть.
// Возвращает null, если СПРОСИТЬ не удалось: ноль и «не смогли узнать» — разные вещи,
// и путать их нельзя. Иначе 429 от tonapi (а он прилетает регулярно) выглядел бы как
// «токенов нет» и на десять минут отбирал доступ у настоящего холдера.
async function faceBalance(env, address, fresh) {
  const key = `bal:${address}`;
  if (!fresh) {
    const c = await env.RATE_LIMIT.get(key);
    if (c !== null) return parseFloat(c);
  }
  let bal = null;
  try {
    const r = await fetch(`https://tonapi.io/v2/accounts/${encodeURIComponent(address)}/jettons/${FACE_JETTON}`);
    if (r.ok) bal = Number(BigInt((await r.json()).balance || '0') / 10n ** 9n);
  } catch { /* пробуем второй источник */ }
  if (bal === null) {
    try {
      const u = `https://toncenter.com/api/v3/jetton/wallets?owner_address=${encodeURIComponent(address)}&jetton_address=${FACE_JETTON}&limit=1`;
      const r = await fetch(u);
      if (r.ok) {
        const w = (await r.json()).jetton_wallets;
        bal = Number(BigInt(w?.[0]?.balance || '0') / 10n ** 9n);
      }
    } catch { /* оба источника молчат */ }
  }
  if (bal === null) return null;                       // неудачу не кэшируем
  await env.RATE_LIMIT.put(key, String(bal), { expirationTtl: 600 });
  return bal;
}

// Холдер или нет — на момент запроса. Не смогли узнать баланс — доступ не выдаём,
// но и в кэш это не пишем: следующий запрос попробует снова.
async function isHolder(env, tgid) {
  const addr = await env.RATE_LIMIT.get(`wallet:${tgid}`);
  if (!addr) return { holder: false, address: null, balance: 0, known: true };
  const bal = await faceBalance(env, addr);
  const friendly = rawToFriendly(addr);
  if (bal === null) return { holder: false, address: friendly, balance: 0, known: false };
  return { holder: bal >= FACE_HOLDER_MIN, address: friendly, balance: bal, known: true };
}

// Выгрузка привязок за день — чтобы вручную разослать токены новым.
// Защищена тем же секретом, что и статистика.
async function adminWallets(request, env) {
  const url = new URL(request.url);
  // Секрет только из тела POST. Раньше принимали и ?secret= из query — но при включённой
  // observability в логи пишется полный URL запроса, то есть каждый админский вызов клал
  // секрет в хранимые логи открытым текстом.
  const secret = (await request.clone().json().catch(() => ({}))).secret;
  const adminSecret = env.FACE_ADMIN_SECRET || env.TG_WEBHOOK_SECRET;
  if (!adminSecret || secret !== adminSecret) return cors('Forbidden', 403);
  const day = url.searchParams.get('day') || new Date().toISOString().slice(0, 10);
  const list = await listAll(env, `wnew:${day}:`);
  const out = [];
  for (const k of list.keys) {
    const raw = await env.RATE_LIMIT.get(k.name);
    if (raw) { const w = JSON.parse(raw); out.push({ tgid: k.name.split(':')[2], ...w, address: rawToFriendly(w.address) }); }
  }
  return json({ day, count: out.length, wallets: out });
}

// Сырой адрес (0:hex) → привычный UQ…/EQ…. Кошельки сырой формат не принимают:
// вставить его в поле «Отправить» нельзя, Tonkeeper ругается на формат сети.
// non-bounceable (UQ) — правильный вариант для перевода на кошелёк человека.
export function rawToFriendly(raw, bounceable) {
  if (!raw || !raw.includes(':')) return raw;                 // уже дружественный — не трогаем
  const [wcStr, hashHex] = raw.split(':');
  const wc = parseInt(wcStr, 10);
  const buf = new Uint8Array(36);
  buf[0] = bounceable ? 0x11 : 0x51;
  buf[1] = wc < 0 ? 0xff : wc;
  buf.set(hexBytes(hashHex), 2);
  const crc = crc16(buf.subarray(0, 34));
  buf[34] = crc >> 8; buf[35] = crc & 0xff;
  let bin = '';
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
}

// CRC16/XMODEM — контрольная сумма адреса по стандарту TON.
function crc16(data) {
  let crc = 0;
  for (const b of data) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export function hexBytes(hex) {
  const a = new Uint8Array(hex.length / 2);
  for (let i = 0; i < a.length; i++) a[i] = parseInt(hex.substr(i * 2, 2), 16);
  return a;
}
function b64Bytes(b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

// Вход из мини-аппа Telegram. initData подписана ботом (HMAC), поэтому
// внутри бота логиниться заново не нужно — сессию выдаём сразу.
// Проверка подписи Telegram WebApp. Вынесена из authWebApp, потому что тем же способом
// авторизуется мини-приложение розыгрыша: дублировать HMAC в двух местах — верный способ
// однажды поправить его только в одном.
async function verifyWebApp(env, initData) {
  if (!initData || !env.TG_BOT_TOKEN) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get('hash');
  p.delete('hash');
  const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');

  const enc = new TextEncoder();
  const hmac = async (keyBytes, msg) => {
    const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
  };
  const secret = await hmac(enc.encode('WebAppData'), env.TG_BOT_TOKEN);
  const sig = await hmac(secret, check);
  const hex = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (hex !== hash) return null;
  if (Date.now() / 1000 - Number(p.get('auth_date') || 0) > 86400) return null;

  let u; try { u = JSON.parse(p.get('user') || '{}'); } catch { u = {}; }
  if (!u.id) return null;
  return { id: u.id, first_name: u.first_name || '', username: u.username || '', photo_url: u.photo_url || '' };
}

async function authWebApp(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const user = await verifyWebApp(env, String(body.initData || ''));
  if (!user) return json({ error: 'auth' });
  const token = crypto.randomUUID() + '-' + crypto.randomUUID();
  await env.RATE_LIMIT.put(`sess:${token}`, JSON.stringify(user), { expirationTtl: 60 * 60 * 24 * 30 });
  await rememberUsername(env, user.username, user.id).catch(() => {}); // как при обычном входе
  return json(await statusFor(env, user, token));
}

// ─────────────────────────── Мини-приложение розыгрыша ───────────────────────────
// Один эндпоинт на все действия: состояние, участие и админские операции. Отдельные
// роуты на каждое действие тут ничего не дают — авторизация и загрузка розыгрыша всё
// равно общие. Логика розыгрыша не дублируется: используются те же getGiveaway/
// saveGiveaway/runGiveawayDraw, что и команды бота.
async function giveawayApi(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const user = await verifyWebApp(env, String(body.initData || ''));
  if (!user) return json({ error: 'auth' });
  const tgid = user.id;
  const isAdmin = user.id === FACE_ADMIN_TGID || await isAdminUser(env, user);
  const action = String(body.action || 'state');

  if (action === 'join') {
    const gw = await getGiveaway(env);
    if (!gw || gw.endTs <= Date.now()) return json({ error: 'none', text: 'Розыгрыш уже закончился.' });
    if (!gw.entries.includes(tgid)) {
      if (!(await isSubscribed(env, tgid, true))) {
        return json({ error: 'sub', text: 'Сначала подпишись на канал.', channel: CHANNEL });
      }
      if (!(await partnerSubscribed(env, gw, tgid))) {
        return json({ error: 'sub', text: `Нужна ещё подписка на ${gw.partner}.`, channel: gw.partner });
      }
      gw.entries.push(tgid);
      await saveGiveaway(env, gw);
    }
  }

  if (isAdmin && action === 'create') {
    const winners = Math.max(1, Math.min(50, parseInt(body.winners, 10) || 1));
    const credits = Math.max(0, Math.min(100, parseInt(body.credits, 10) || 0));
    const days = Math.max(1, Math.min(60, parseInt(body.days, 10) || 7));
    const prizes = Array.isArray(body.prizes)
      ? body.prizes.slice(0, winners).map((p) => String(p).slice(0, 120)) : [];
    const gw = { id: crypto.randomUUID().slice(0, 8), endTs: Date.now() + days * 864e5,
                 credits, winners, prizes, entries: [] };
    await saveGiveaway(env, gw);
  }

  if (isAdmin && action === 'draw') {
    const r = await runGiveawayDraw(env);
    if (!r.ok) return json({ error: 'draw', text: r.reason === 'empty' ? 'Никто не участвовал.' : 'Активного розыгрыша нет.' });
  }

  if (isAdmin && action === 'cancel') await env.RATE_LIMIT.delete('giveaway:current');

  const gw = await getGiveaway(env);
  const past = await getList(env, 'giveaway:past');
  // Победителям подставляем @username, чтобы в мини-приложении не светились голые id.
  if (isAdmin) {
    for (const p of past.slice(0, 3)) {
      if (p.names) continue;
      p.names = [];
      for (const id of p.winners) p.names.push((await userName(env, id)) || String(id));
    }
  }
  return json({
    ok: true, isAdmin,
    channel: CHANNEL,
    subscribed: await isSubscribed(env, tgid),
    giveaway: gw && gw.endTs > Date.now()
      ? { id: gw.id, endTs: gw.endTs, credits: gw.credits, winners: gw.winners,
          prizes: gw.prizes || [], entries: gw.entries.length, joined: gw.entries.includes(tgid) }
      : null,
    past: past.slice(0, isAdmin ? 10 : 3),
  });
}

// Имя для показа в итогах: @username, если бот его видел, иначе имя, иначе id.
async function userName(env, tgid) {
  try {
    const r = await tgApi(env, 'getChat', { chat_id: tgid });
    if (r?.ok) return r.result.username ? '@' + r.result.username : (r.result.first_name || String(tgid));
  } catch { /* пользователь мог заблокировать бота */ }
  return null;
}

// ─────────────────────────── Раздел FACE в боте ───────────────────────────
// Задания начисляют FACE «к выплате». Отправка — руками, из кошелька владельца:
// автораздача требует приватного ключа в секретах воркера, а на нём лежит вся
// эмиссия. См. /admin-face — список тех, кому пора отправить.
export const FACE_TASKS = [
  { id: 'wallet', amount: 10000,  check: (env, tgid) => env.RATE_LIMIT.get(`wallet:${tgid}`),
    ru: 'Привязать TON-кошелёк', en: 'Link a TON wallet' },
  { id: 'buy',    amount: 50000,  check: (env, tgid) => env.RATE_LIMIT.get(`everBought:${tgid}`),
    ru: 'Любая покупка на FaceRate', en: 'Any purchase on FaceRate' },
  { id: 'guide',  amount: 100000, check: (env, tgid) => env.RATE_LIMIT.get(`guide:${tgid}`),
    ru: 'Купить гайд', en: 'Buy the guide' },
];

const FACE_T = {
  ru: {
    btn: '💲 FACE',
    noWallet: 'Кошелёк не привязан.\nЖми кнопку ниже — привязка займёт полминуты и сразу даёт 10 000 FACE.',
    wallet: (a, bal) => `Кошелёк: <code>${a}</code>\nБаланс: <b>${bal} FACE</b>`,
    unknown: 'Баланс сейчас не прочитать — сеть занята, загляни через минуту.',
    holder: '\n\n✅ Холдерский доступ активен: 1 бесплатный полный анализ в сутки.',
    notHolder: (min) => `\n\nДо холдерского доступа нужно ${min} FACE. Выполняй задания ниже.`,
    pending: (n) => `\n\n⏳ Начислено к выплате: <b>${n} FACE</b>. Отправим вручную в течение суток.`,
    tasks: '📋 <b>Задания</b>\n\nВыполни — и нажми «Забрать». Награда начисляется один раз за задание.',
    done: '✅', todo: '⬜️',
    claimOk: (n) => `Начислено ${n} FACE. Отправим на твой кошелёк вручную в течение суток.`,
    claimNo: 'Задание пока не выполнено.',
    claimDup: 'За это задание награда уже начислена.',
    claimNoWallet: 'Сначала привяжи кошелёк — иначе отправлять некуда.',
    kbLink: '🔗 Привязать кошелёк', kbRelink: '🔄 Сменить кошелёк', kbTasks: '📋 Задания', kbClaim: 'Забрать',
  },
  en: {
    btn: '💲 FACE',
    noWallet: 'No wallet linked.\nTap the button below — takes half a minute and instantly gives 10,000 FACE.',
    wallet: (a, bal) => `Wallet: <code>${a}</code>\nBalance: <b>${bal} FACE</b>`,
    unknown: 'Cannot read the balance right now — try again in a minute.',
    holder: '\n\n✅ Holder access active: 1 free full analysis per day.',
    notHolder: (min) => `\n\nHolder access needs ${min} FACE. Complete the tasks below.`,
    pending: (n) => `\n\n⏳ Pending payout: <b>${n} FACE</b>. Sent manually within a day.`,
    tasks: '📋 <b>Tasks</b>\n\nComplete one, then hit "Claim". Each reward is granted once.',
    done: '✅', todo: '⬜️',
    claimOk: (n) => `${n} FACE credited. We will send it to your wallet manually within a day.`,
    claimNo: 'Not completed yet.',
    claimDup: 'Already claimed.',
    claimNoWallet: 'Link a wallet first — there is nowhere to send otherwise.',
    kbLink: '🔗 Link wallet', kbRelink: '🔄 Change wallet', kbTasks: '📋 Tasks', kbClaim: 'Claim',
  },
};

// Строчка про FACE для экрана «Мой статус». Отдельно, чтобы статус холдера
// не приходилось собирать в двух местах по-разному.
async function faceStatusLine(env, tgid, L) {
  const hold = await isHolder(env, tgid);
  const pending = parseInt(await env.RATE_LIMIT.get(`facepay:${tgid}`) || '0', 10);
  const n = (x) => x.toLocaleString(L === 'ru' ? 'ru-RU' : 'en-US');
  let t;
  if (!hold.address) {
    t = L === 'ru'
      ? '\n\n💲 FACE: кошелёк не привязан. Привязка даёт 10 000 FACE — жми «💲 FACE» в меню.'
      : '\n\n💲 FACE: no wallet linked. Linking one gives 10,000 FACE — tap "💲 FACE" in the menu.';
  } else if (!hold.known) {
    t = L === 'ru' ? '\n\n💲 FACE: баланс сейчас не прочитать, загляни через минуту.'
                   : '\n\n💲 FACE: cannot read the balance right now, try again in a minute.';
  } else if (hold.holder) {
    t = L === 'ru'
      ? `\n\n💲 <b>Холдер FACE</b> — ${n(hold.balance)} FACE.\nЭто 1 бесплатный полный анализ каждый день.`
      : `\n\n💲 <b>FACE holder</b> — ${n(hold.balance)} FACE.\nThat is 1 free full analysis every day.`;
  } else {
    t = L === 'ru'
      ? `\n\n💲 FACE: ${n(hold.balance)} из ${n(FACE_HOLDER_MIN)}. До холдерского доступа не хватает ${n(FACE_HOLDER_MIN - hold.balance)} — забери за задания.`
      : `\n\n💲 FACE: ${n(hold.balance)} of ${n(FACE_HOLDER_MIN)}. ${n(FACE_HOLDER_MIN - hold.balance)} short of holder access — earn it with tasks.`;
  }
  if (pending > 0) {
    t += L === 'ru' ? `\n⏳ Начислено к выплате: ${n(pending)} FACE.`
                    : `\n⏳ Pending payout: ${n(pending)} FACE.`;
  }
  return t;
}

async function faceScreen(env, tgid, L) {
  const f = FACE_T[L];
  const hold = await isHolder(env, tgid);
  const pending = parseInt(await env.RATE_LIMIT.get(`facepay:${tgid}`) || '0', 10);
  let t;
  if (!hold.address) t = f.noWallet;
  else {
    t = f.wallet(hold.address.slice(0, 6) + '…' + hold.address.slice(-4), hold.known ? hold.balance : '?');
    if (!hold.known) t += '\n' + f.unknown;
    else t += hold.holder ? f.holder : f.notHolder(FACE_HOLDER_MIN);
  }
  if (pending > 0) t += f.pending(pending);
  const kb = { inline_keyboard: [] };
  kb.inline_keyboard.push([{ text: hold.address ? f.kbRelink : f.kbLink, web_app: { url: 'https://facerate.ru/wallet.html?v=2' } }]);
  kb.inline_keyboard.push([{ text: f.kbTasks, callback_data: 'facetasks' }]);
  kb.inline_keyboard.push([{ text: BL[L].kbBack, callback_data: 'menu' }]);
  return { text: t, kb };
}

async function faceTasksScreen(env, tgid, L) {
  const f = FACE_T[L];
  let t = f.tasks + '\n';
  const kb = { inline_keyboard: [] };
  for (const task of FACE_TASKS) {
    const claimed = await env.RATE_LIMIT.get(`faceclaim:${tgid}:${task.id}`);
    const ok = claimed ? true : !!(await task.check(env, tgid));
    t += `\n${claimed ? f.done : f.todo} ${task[L]} — <b>${task.amount.toLocaleString('ru-RU')} FACE</b>`;
    if (!claimed && ok) kb.inline_keyboard.push([{ text: `${f.kbClaim}: ${task[L]}`, callback_data: `faceclaim:${task.id}` }]);
  }
  kb.inline_keyboard.push([{ text: BL[L].kbBack, callback_data: 'face' }]);
  return { text: t, kb };
}

export async function faceClaim(env, tgid, id, L, user) {
  const f = FACE_T[L];
  const task = FACE_TASKS.find((x) => x.id === id);
  if (!task) return f.claimNo;
  if (await env.RATE_LIMIT.get(`faceclaim:${tgid}:${id}`)) return f.claimDup;
  if (!(await task.check(env, tgid))) return f.claimNo;
  // Награда без привязанного кошелька бессмысленна — отправлять будет некуда,
  // а начисление повиснет в списке выплат навсегда.
  if (!(await env.RATE_LIMIT.get(`wallet:${tgid}`))) return f.claimNoWallet;
  await env.RATE_LIMIT.put(`faceclaim:${tgid}:${id}`, '1');
  const cur = parseInt(await env.RATE_LIMIT.get(`facepay:${tgid}`) || '0', 10);
  const total = cur + task.amount;
  await env.RATE_LIMIT.put(`facepay:${tgid}`, String(total));
  await notifyFacePayout(env, tgid, task, total, user);
  return f.claimOk(task.amount.toLocaleString('ru-RU'));
}

// Уведомление админу: кому, сколько и на какой адрес слать. Без него о новой
// выплате можно узнать только вручную дёрнув /admin-face.
async function notifyFacePayout(env, tgid, task, total, user) {
  if (!env.TG_BOT_TOKEN) return;                       // в тестах токена нет — молча пропускаем
  const addr = rawToFriendly(await env.RATE_LIMIT.get(`wallet:${tgid}`));
  const who = user?.username ? '@' + user.username : (user?.first_name || 'id ' + tgid);
  const text = `💲 <b>Новое начисление FACE</b>\n\n`
    + `${who} (<code>${tgid}</code>)\n`
    + `Задание: ${task.ru}\n`
    + `Начислено: <b>${task.amount.toLocaleString('ru-RU')} FACE</b>\n`
    + `Всего к выплате: <b>${total.toLocaleString('ru-RU')} FACE</b>\n\n`
    + `Кошелёк:\n<code>${addr}</code>\n\n`
    + `После отправки пометь выплаченным:\n<code>/facepaid ${tgid}</code>`;
  try {
    await tgApi(env, 'sendMessage', { chat_id: FACE_ADMIN_TGID, text, parse_mode: 'HTML' });
  } catch { /* уведомление не критично, начисление уже записано */ }
}

// Пометить выплаченным и сказать человеку, что токены ушли. Один путь для команды
// в боте и для эндпоинта — иначе уведомление легко забыть в одном из них.
async function markFacePaid(env, tgid) {
  const amount = parseInt(await env.RATE_LIMIT.get(`facepay:${tgid}`) || '0', 10);
  if (!amount) return 0;
  await env.RATE_LIMIT.delete(`facepay:${tgid}`);
  await env.RATE_LIMIT.delete(`bal:${await env.RATE_LIMIT.get(`wallet:${tgid}`)}`); // чтобы холдерский статус подхватился сразу
  if (env.TG_BOT_TOKEN) {
    const L = await userLang(env, tgid);
    const n = amount.toLocaleString(L === 'ru' ? 'ru-RU' : 'en-US');
    const text = L === 'ru'
      ? `💲 <b>${n} FACE отправлены на твой кошелёк.</b>\n\nПроверь баланс в кошельке — обычно приходит за пару минут. Холдерский доступ включится автоматически, как только токенов станет достаточно.`
      : `💲 <b>${n} FACE sent to your wallet.</b>\n\nCheck your wallet — it usually arrives within a couple of minutes. Holder access turns on automatically once you hold enough.`;
    try {
      await tgApi(env, 'sendMessage', { chat_id: tgid, text, parse_mode: 'HTML' });
    } catch { /* юзер мог заблокировать бота — начисление всё равно закрыто */ }
  }
  return amount;
}

// Что реально происходит с системой. Считаем по KV, без внешних запросов —
// балансы тут не трогаем, иначе на каждом замере ходили бы в сеть за каждым юзером.
async function faceStats(env) {
  const count = async (prefix) => (await listAll(env, prefix)).keys.length;
  const claims = (await listAll(env, 'faceclaim:')).keys;
  const byTask = {};
  for (const k of claims) {
    const id = k.name.split(':')[2];
    byTask[id] = (byTask[id] || 0) + 1;
  }
  const pend = await pendingFacePayouts(env);
  // Сколько холдерских анализов израсходовано сегодня — прямая мера того,
  // пользуются перком или просто держат токен ради галочки.
  const today = new Date().toISOString().slice(0, 10);
  const used = (await listAll(env, `qd:`)).keys.filter((k) => k.name.endsWith(':' + today)).length;
  return {
    wallets: await count('wallet:'),
    claimsByTask: byTask,
    claimsTotal: claims.length,
    pendingPayouts: pend.length,
    pendingAmount: pend.reduce((a, r) => a + r.amount, 0),
    holderAnalysesToday: used,
  };
}

// Все незакрытые начисления, по убыванию суммы. Один источник и для бота, и для эндпоинта.
async function pendingFacePayouts(env) {
  const list = await listAll(env, 'facepay:');
  const out = [];
  for (const k of list.keys) {
    const tgid = k.name.slice(8);
    const amount = parseInt(await env.RATE_LIMIT.get(k.name) || '0', 10);
    if (!amount) continue;
    out.push({ tgid, amount, address: rawToFriendly(await env.RATE_LIMIT.get(`wallet:${tgid}`)) });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

// Кому и сколько отправить руками. Защищено секретом вебхука.
async function adminFace(request, env) {
  const url = new URL(request.url);
  // Секрет только из тела POST. Раньше принимали и ?secret= из query — но при включённой
  // observability в логи пишется полный URL запроса, то есть каждый админский вызов клал
  // секрет в хранимые логи открытым текстом.
  const secret = (await request.clone().json().catch(() => ({}))).secret;
  const adminSecret = env.FACE_ADMIN_SECRET || env.TG_WEBHOOK_SECRET;
  if (!adminSecret || secret !== adminSecret) return cors('Forbidden', 403);
  // Пометить выплаченным: ?paid=<tgid>
  if (url.searchParams.get('stats')) return json(await faceStats(env));
  const paid = url.searchParams.get('paid');
  if (paid) return json({ ok: true, paid, amount: await markFacePaid(env, paid) });
  const out = await pendingFacePayouts(env);
  return json({ count: out.length, total: out.reduce((s, x) => s + x.amount, 0), payouts: out });
}

// ─────────────────────────── Утилиты ───────────────────────────
function json(obj) { return cors(JSON.stringify(obj), 200, 'application/json'); }

/* ═══════════  ВЫЗОВ ДРУГУ (11.12.2026)  ═══════════
   Фото не храним: вызов — это балл и восемь оценок (chal:{id}, 30 дней). Друг открывает ссылку,
   делает свой разбор, сайт сравнивает по категориям, бот пишет автору «принял вызов».
   Оценки присылает браузер — подделать можно, но ставка только хвастовство; режем диапазоны. */
const CHAL_KEYS = ['HARMONY', 'ANGULARITY', 'DIMORPHISM', 'SYMMETRY', 'EYES', 'MOUTH', 'NOSE', 'EARS'];
function chalScores(b) {
  const p = Math.round(Number(b.psl) * 10) / 10;
  if (!(p >= 0 && p <= 8)) return null;
  const c = {};
  for (const k of CHAL_KEYS) {
    const v = Math.round(Number(b.cats?.[k]) * 10) / 10;
    if (!(v >= 0 && v <= 10)) return null;
    c[k] = v;
  }
  return { p, c };
}
async function challengeApi(request, env) {
  if (request.method === 'OPTIONS') return cors('');
  let b; try { b = await request.json(); } catch { return cors('Bad JSON', 400); }
  const json = (o, s = 200) => cors(JSON.stringify(o), s, 'application/json');
  const id = String(b.id || '');
  if (b.action === 'get') {
    if (!/^[a-z0-9]{10}$/.test(id)) return json({ error: 'bad id' }, 400);
    const ch = JSON.parse(await env.RATE_LIMIT.get(`chal:${id}`) || 'null');
    return ch ? json({ n: ch.n, p: ch.p, c: ch.c }) : json({ error: 'gone' }, 404);
  }
  const sess = await getSession(env, b.token);
  if (!sess) return json({ error: 'auth' }, 401);
  const sc = chalScores(b);
  if (!sc) return json({ error: 'bad scores' }, 400);
  if (b.action === 'make') {
    const dk = `chalday:${sess.id}:${new Date().toISOString().slice(0, 10)}`;
    const made = parseInt(await env.RATE_LIMIT.get(dk) || '0', 10);
    if (made >= 20) return json({ error: 'limit' }, 429);
    await env.RATE_LIMIT.put(dk, String(made + 1), { expirationTtl: 86400 * 2 });
    const nid = [...crypto.getRandomValues(new Uint8Array(10))].map((x) => 'abcdefghijklmnopqrstuvwxyz0123456789'[x % 36]).join('');
    const n = String(sess.first_name || '').replace(/[<>&]/g, '').slice(0, 24);
    await env.RATE_LIMIT.put(`chal:${nid}`, JSON.stringify({ tg: sess.id, n, ...sc, t: Date.now() }), { expirationTtl: 86400 * 30 });
    return json({ id: nid });
  }
  if (b.action === 'answer') {
    if (!/^[a-z0-9]{10}$/.test(id)) return json({ error: 'bad id' }, 400);
    const ch = JSON.parse(await env.RATE_LIMIT.get(`chal:${id}`) || 'null');
    if (!ch) return json({ error: 'gone' }, 404);
    if (String(ch.tg) === String(sess.id)) return json({ ok: true, self: true });
    // Один ответ от человека на вызов — иначе перезалив фото засыпал бы автора сообщениями.
    const ak = `chalans:${id}:${sess.id}`;
    if (await env.RATE_LIMIT.get(ak)) return json({ ok: true, dup: true });
    await env.RATE_LIMIT.put(ak, String(sc.p), { expirationTtl: 86400 * 30 });
    if (!isGuestId(ch.tg)) {
      const name = String(sess.first_name || '').replace(/[<>&]/g, '').slice(0, 24);
      const who = name || 'Друг';
      const score = `<b>${sc.p.toFixed(1)}</b> против твоих <b>${ch.p.toFixed(1)}</b>`;
      const head = sc.p > ch.p ? `💀 Тебя моггнул ${who}: ${score}` : sc.p < ch.p ? `🗿 ${who} моггнут: ${score}` : `🤝 ${who} принял вызов — ничья: ${score}`;
      await tgApi(env, 'sendMessage', {
        chat_id: ch.tg,
        text: `${head}\n\nКинь вызов ещё кому-нибудь — кнопка «Вызвать друга» под результатом.`,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '🔁 Реванш с новым фото', url: 'https://facerate.ru/?open=analyze&utm_source=telegram&utm_medium=challenge' }]] },
      });
    }
    return json({ ok: true });
  }
  return json({ error: 'bad action' }, 400);
}

function cors(body, status = 200, contentType = 'text/plain') {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': contentType,
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

// ci-trigger


/* ════════════ ВЕДЕНИЕ (гайд + 90 дней) ════════════ */
// Восемь категорий отчёта - порядок фиксирован, по нему строятся графики.
const PROG_CATS = [
  'СИММЕТРИЯ', 'ГЛАЗА_CANTHAL_TILT', 'МИДФЕЙС_MAXILLA', 'ДЖОУЛАЙН_MANDIBLE',
  'НОС_NOSE', 'ГУБЫ_СКУЛЫ', 'КОЖА', 'ГРУМИНГ_STYLE',
];
const PROG_MAX       = 60;                  // потолок замеров на юзера
const PROG_TXT_MAX   = 3;                   // сколько полных текстов храним для сравнения
const PROG_COOLDOWN  = 10 * 24 * 3600e3;    // ровно один замер в 10 дней (у владельцев гайда)
// Бесплатный замер для тех, кто хоть раз платил, но гайд не покупал: раз в 30 дней.
// Это механика ВОЗВРАТА, а не подарок. После одного анализа возвращаться незачем — балл
// не меняется. Замер через месяц даёт повод прийти второй раз, а второй визит и есть то
// место, где продаются пятёрка, безлимит и гайд. Стоит он нам $0.008 за вернувшегося.
// 30, а не 10: за меньший срок разница между фото — шум, и человек решит, что бот врёт.
const PROG_FREE_COOLDOWN = 30 * 24 * 3600e3;
const PLAN_WEEKS     = 13;

// ВАЖНО ПРО ФОТО.
// Мы НЕ храним фотографии замеров на сервере - это прямо обещано в privacy.html
// («не ведёт постоянного хранилища загруженных фотографий») и это биометрические
// персональные данные по 152-ФЗ, для хранения которых нужно отдельное письменное
// согласие. Поэтому в KV лежат только: дата замера, баллы и ТЕКСТ описания от ИИ.
// Фото нигде не сохраняются вообще: ни у нас, ни в браузере. Для коллажа
// «до/после» человек выбирает два снимка вручную в момент сборки, картинка
// рисуется на canvas и сразу скачивается. Менять пользовательское соглашение
// под это не нужно - мы ничего не собираем и не храним.


/* ---------- хранилище замеров ---------- */

async function progList(env, tgid) {
  try { return JSON.parse(await env.RATE_LIMIT.get(`prog:${tgid}`) || '[]'); }
  catch { return []; }
}

async function progTexts(env, tgid) {
  try { return JSON.parse(await env.RATE_LIMIT.get(`progtxt:${tgid}`) || '[]'); }
  catch { return []; }
}

// Достаём баллы из отчёта: общий PSL («ОБЩИЙ_БАЛЛ: 4.6/8», иначе из строки редкости)
// и восемь категорий «СИММЕТРИЯ: 6.5/10».
function parseScores(text) {
  const num = (label, max = '10') => {
    const re = new RegExp(label + '\\s*:\\s*([0-9]+(?:[.,][0-9])?)\\s*/\\s*' + max, 'i');
    const m = text.match(re);
    return m ? parseFloat(m[1].replace(',', '.')) : null;
  };
  const cats = {};
  for (const c of PROG_CATS) {
    const v = num(c);
    if (v !== null) cats[c] = v;
  }
  // Оценка сопоставимости съёмки - по ней на сайте помечаем «замер под вопросом».
  const q = text.match(/КАЧЕСТВО_СЪЁМКИ\s*:\s*([А-ЯЁ ]+)/i);
  const quality = q ? q[1].trim().toUpperCase() : '';
  // Вердикт «тот же человек» — чтобы не подмешивать в график чужое лицо.
  const p = text.match(/ТОТ_ЖЕ_ЧЕЛОВЕК\s*:\s*([А-ЯЁ ]+)/i);
  const same = p ? p[1].trim().toUpperCase().replace(/\s+/g, ' ') : '';
  // Общий балл замера — «ОБЩИЙ_БАЛЛ: X/8» модели, он с десятыми (см. normalizeMeasureText).
  // Строка редкости — запасной путь, если «/8» не пришло.
  const said = num('ОБЩИЙ_БАЛЛ', '8');
  const overall = said !== null ? Math.max(0, Math.min(PSL_MAX, said)) : scoreFromRarity(text);
  return { overall, cats, quality, same };
}

async function progSave(env, tgid, text) {
  const { overall, cats, quality, same } = parseScores(text);
  if (overall === null && !Object.keys(cats).length) return;   // мусор не пишем

  const list = await progList(env, tgid);
  // t - дата замера. Именно она рисует ось времени на графике и по ней же
  // считается кулдаун и напоминания бота.
  // Замер с чужим лицом в историю не пишем: он испортит график и все сравнения.
  if (same === 'НЕТ') return;
  // scale: 8 — общий балл уже PSL 0-8. У замеров до 14.09.2026 поля нет, там было из 10.
  // sl — наклон шкалы, по которому посчитан балл. Наклон менялся дважды, и без этого
  // поля старые точки на графике давали ступеньку. Сайт приводит их к текущему наклону.
  list.push({ t: Date.now(), overall, scale: PSL_MAX, v: 2, sl: PSL_SLOPE, cats, quality, same });
  await env.RATE_LIMIT.put(`prog:${tgid}`, JSON.stringify(list.slice(-PROG_MAX)));

  // Полные тексты - только последние N, чтобы влезать в лимит значения KV.
  const texts = await progTexts(env, tgid);
  texts.push({ t: Date.now(), text: text.slice(0, 4000) });
  await env.RATE_LIMIT.put(`progtxt:${tgid}`, JSON.stringify(texts.slice(-PROG_TXT_MAX)));

  // Замер сделан — следующее напоминание через 30 дней, счётчик писем с нуля.
  await trackTouch(env, tgid).catch(() => {});

  // Персональные советы для заданий бота.
  const tips = extractTips(text);
  if (Object.keys(tips).length) {
    await env.RATE_LIMIT.put(`tips:${tgid}`, JSON.stringify(tips));
  }
}

/* ---------- ПРОМПТ ЗАМЕРА (отдельный от обычного анализа) ---------- */

// Задача здесь другая, чем в обычном анализе. Обычный промпт откалиброван под
// «оценить лицо и заинтересовать». Замер - это измерительный инструмент: главный
// риск не в том, что модель занизит, а в том, что она НАРИСУЕТ ПРОГРЕСС, которого
// нет, потому что второе фото просто удачнее. Поэтому весь промпт построен вокруг
// отделения реального изменения от артефакта съёмки.

/* PSL 0-8 в замерах гайда — тот же расчёт, что в обычном разборе (app.js), чтобы
   балл в гайде и в анализе был одним и тем же числом. Лестница должна совпадать с
   RARITY_LADDER в app.js слово в слово — это держит test_measurepsl.mjs.
   Модель пишет «РЕДКОСТЬ: ЛУЧШЕ/ХУЖЕ 1 из N», это z-оценка, PSL = 4 + z (форум
   looksmax.org: середина 4, один балл — одно стандартное отклонение). Категории — 0-10. */
const PSL_MID = 4;
const PSL_MAX = 8;
// Наклон шкалы — копия из app.js. Подобран по 52 лицам с известным PSL из дата-шита:
// 0.64 занижал (смещение −0.30), 0.75 даёт −0.14 при средней ошибке 0.39.
const PSL_SLOPE = 0.75;
const RARITY_LADDER = [
  '- ЛУЧШЕ 1 из 2: the average man, the middle of the street (PSL 4.0, MTN)',
  '- ЛУЧШЕ 1 из 3: a touch above average, nothing makes you look twice (PSL 4.3)',
  '- ЛУЧШЕ 1 из 4: pleasant, tidy, still nobody turns around (PSL 4.5)',
  '- ЛУЧШЕ 1 из 6: attractive, noticeably above the crowd (PSL 4.7, HTN)',
  '- ЛУЧШЕ 1 из 44: model benchmark, an agency would sign him (PSL 5.5, Chadlite)',
  '- ЛУЧШЕ 1 из 740: a working top model or a film star at his peak (PSL 6.2, Chad)',
  '- ЛУЧШЕ 1 из 4300: one of the best-looking men in a whole country (PSL 6.6, Adam-lite)',
  '- ЛУЧШЕ 1 из 31000: the very top, a face people post as the ideal (PSL 7.0)',
  '- ХУЖЕ 1 из 6: below average, one or two clear weaknesses (PSL 3.3, LTN)',
  '- ХУЖЕ 1 из 44: clearly unattractive, pronounced disproportion (PSL 2.5, Sub-3)',
  '- ХУЖЕ 1 из 740: severe deformity (PSL 1.8)',
].join('\n');

// Обратная функция нормального распределения (приближение Acklam), копия из app.js.
function normInv(p) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239],
        b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572],
        c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783],
        d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  let q, r;
  if (p < 0.02425) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  if (p > 0.97575) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  q = p - 0.5; r = q * q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}

// «РЕДКОСТЬ: ЛУЧШЕ 1 из N» → PSL 0-8, либо null.
/* ═══════════ Оценка по методике дата-шита (копия из app.js) ═══════════
   Балл считается одинаково в разборе, дуэли и замере — иначе один и тот же человек
   видит разные числа в двух местах сервиса. Совпадение копий держит test_measurepsl.mjs. */
var METHOD_SCALE = "RATING SCALE -- this is the scale of the reference guide, 0 to 10, and 5 is an ORDINARY man:\n"
  + "- 9-10 strikingly attractive (Matt Bomer, Hernan Drago)\n"
  + "- 8.5 exceptionally attractive (Tom Welling, Ian Somerhalder)\n"
  + "- 8 extremely attractive (Jensen Ackles, Chace Crawford)\n"
  + "- 7.5 an average working top model (young Leonardo DiCaprio)\n"
  + "- 7.25 top 20% among models (Zac Efron, Cillian Murphy, Zayn Malik)\n"
  + "- 6.75 model benchmark, an agency would sign him (Orlando Bloom, Jacob Elordi)\n"
  + "- 6 attractive (Tom Holland, Justin Timberlake; Ryan Gosling is 5.75)\n"
  + "- 4.5 to 5.5 ORDINARY facial attractiveness -- this is where most men are, and most faces you see belong here\n"
  + "- 4 somewhat unattractive\n"
  + "- 3.5 unattractive\n"
  + "- 3 or below extremely unattractive\n"
  + "Most ordinary men land between 4 and 5.5. Do not drift upward to be kind: a face with no striking feature is a 5, not a 6.\n\n"
  // Без этого абзаца верхняя полоса занижалась на 0.62: модель избегала высоких чисел.
  + "TWO MISTAKES, BOTH EQUALLY BAD. One is giving 6 or more to an ordinary face to be polite. The other is refusing to give 8.5, 9 or 10 to a face that genuinely has it, because high numbers feel like flattery. A face that would be signed by a top agency today IS 8.5 or above on this scale, and a face that is plainly one of the best-looking men you have seen IS 9 or above. Use the whole range in both directions.";
var METHOD_GROUPS = "RATE THESE, each 0-10 on the scale above.\n\n"
  + "FOUR PILLARS:\n"
  + "HARMONY -- proportions and angles of the face: thirds, fifths, facial width to height, how the parts fit together.\n"
  + "DIMORPHISM -- masculinity: brow ridge, jaw mass, overall robustness, how male the face reads.\n"
  + "ANGULARITY -- jaw angularity (gonial width, sharpness, lateral concavity under the cheekbone), midface three-dimensionality, cheekbone taper, cheek hollowness, little volume under the chin.\n"
  + "FEATURES -- the seven groups below; rate each group separately.\n\n"
  + "SEVEN FEATURE GROUPS (weights in the reference methodology are given so you know what matters, do not output them):\n"
  + "SKIN (heaviest group) -- overall quality and smoothness above all, then nasolabial folds, tear troughs, forehead lines.\n"
  + "HAIR -- density and hairline above all, then eyebrow density, then facial hair.\n"
  + "MOUTH -- straight teeth and tooth shade above all, then lip fullness, lip hydration, vermillion border.\n"
  + "EYES -- periorbital darkness and eye shape above all, then lid exposure, lash length, scleral whiteness.\n"
  + "SYMMETRY -- of the eyes and the jaw above all, then ears, nose, brows, lips.\n"
  + "NOSE -- tip thickness and the dorsum above all, then columella, radix.\n"
  + "EARS -- how far they stick out, then size relative to the head.";
var METHOD_INSTRUCTIONS = METHOD_SCALE + "\n\n" + METHOD_GROUPS
  + "\n\nWrite these ten lines FIRST, before anything else, one decimal each, no extra words:\n"
  + "HARMONY: 0.0\nDIMORPHISM: 0.0\nANGULARITY: 0.0\nSKIN: 0.0\nHAIR: 0.0\nMOUTH: 0.0\nEYES: 0.0\nSYMMETRY: 0.0\nNOSE: 0.0\nEARS: 0.0";
// Кожа и волосы в балл НЕ входят: PSL — это геометрия, а они поверхностные признаки.
// Веса пяти оставшихся групп — их же доли из листа «Формула особенностей», нормированные
// на единицу (.164/.149/.129/.079/.068, сумма .589). Пересчёт по тем же 52 лицам:
// ошибка 0.321 против 0.317 со всей методикой — то есть бесплатно, а тир стал совпадать
// чаще: 75% против 71%. Кожу и волосы модель по-прежнему оценивает: они нужны видимой
// категории КОЖА и рекомендациям, просто вес у них нулевой.
var FEATURE_WEIGHTS = { MOUTH: 0.2785, EYES: 0.253, SYMMETRY: 0.219, NOSE: 0.1341, EARS: 0.1154 };
var PILLAR_WEIGHTS = { HARMONY: 0.32, DIMORPHISM: 0.2, ANGULARITY: 0.2, FEATURES: 0.28 };
var PSL_FROM_METHOD = 0.8;
var METHOD_KEYS = ["HARMONY", "DIMORPHISM", "ANGULARITY", "SKIN", "HAIR", "MOUTH", "EYES", "SYMMETRY", "NOSE", "EARS"];
// Достаёт десять оценок из ответа модели, либо null, если хоть одной нет.
function pillarsFromText(text) {
  var v = {}, i, m;
  for (i = 0; i < METHOD_KEYS.length; i++) {
    // Модель иногда добавляет маркер, звёздочки или пояснение в скобках — на балл это
    // не влияет, а строгий разбор из-за этого терял весь ответ целиком.
    m = String(text || "").match(new RegExp("[*_\\-\\s]*" + METHOD_KEYS[i] + "[*_\\s]*:\\s*\\**\\s*([0-9]+(?:[.,][0-9])?)", "i"));
    if (!m) return null;
    v[METHOD_KEYS[i]] = parseFloat(m[1].replace(",", "."));
  }
  return v;
}

// Считает PSL 0-8 из готовых десяти оценок. Отдельно от разбора текста, потому что
// блоку потенциала нужно посчитать балл по изменённым числам, а не по ответу модели.
function scoreFromValues(v) {
  if (!v) return null;
  var feats = 0, k;
  for (k in FEATURE_WEIGHTS) {
    if (typeof v[k] !== "number") return null;
    feats += v[k] * FEATURE_WEIGHTS[k];
  }
  if (typeof v.HARMONY !== "number" || typeof v.DIMORPHISM !== "number" || typeof v.ANGULARITY !== "number") return null;
  var raw = PILLAR_WEIGHTS.HARMONY * v.HARMONY + PILLAR_WEIGHTS.DIMORPHISM * v.DIMORPHISM
    + PILLAR_WEIGHTS.ANGULARITY * v.ANGULARITY + PILLAR_WEIGHTS.FEATURES * feats;
  return Math.round(Math.max(0, Math.min(PSL_MAX, PSL_FROM_METHOD * raw)) * 10) / 10;
}

function scoreFromPillars(text) {
  return scoreFromValues(pillarsFromText(text));
}

function scoreFromRarity(text) {
  const m = String(text || '').match(/РЕДКОСТЬ:\s*(ЛУЧШЕ|ХУЖЕ)\s*1\s*из\s*([\d\s]+)/i);
  if (!m) return null;
  const n = Math.max(2, parseInt(m[2].replace(/\s/g, ''), 10) || 2);
  const z = normInv(1 - 1 / n) * (/ХУЖЕ/i.test(m[1]) ? -1 : 1);
  return Math.round(Math.max(0, Math.min(PSL_MAX, PSL_MID + PSL_SLOPE * z)) * 10) / 10;
}

// Текст замера показывается человеку как есть и уходит в историю. Строку редкости
// убираем — это служебная калибровка, человеку её видеть незачем. На их место ставим
// «ОБЩИЙ_БАЛЛ: X/8» с НАШИМ числом: ниже по течению всё — parseScores, график прогресса,
// вырезание прошлых баллов из промпта, экран «Ведения» — ждёт именно эту строку, и так
// её менять не приходится. Балл считается по методике тем же счётчиком, что в разборе и
// дуэли (с 06.10.2026): одно лицо не должно получать разные числа в двух местах сервиса.
// Старые пути (строка редкости, своё число модели) оставлены запасными: по ним
// разбираются замеры, снятые до перехода.
function normalizeMeasureText(text) {
  const byMethod = scoreFromPillars(text);
  const psl = byMethod !== null ? byMethod : scoreFromRarity(text);
  if (psl === null) return text;
  let out = text.replace(/^[ \t]*РЕДКОСТЬ\s*:[^\n]*\n?(\s*\n)?/mi, '');
  if (byMethod !== null) {
    // Десять служебных строк вон, а вердикт получает балл: он и показывается человеку.
    for (const k of METHOD_KEYS) out = out.replace(new RegExp('^[ \\t]*[*_\\-\\s]*' + k + '[*_\\s]*:[^\\n]*\\n?', 'mi'), '');
    out = out.replace(/^[ \t]*ОБЩИЙ_ВЕРДИКТ\s*:/mi, `ОБЩИЙ_БАЛЛ: ${psl.toFixed(1)}/8`);
    return out.replace(/^\s+/, '').replace(/\n{3,}/g, '\n\n');
  }
  if (/ОБЩИЙ_БАЛЛ\s*:\s*[0-9]+(?:[.,][0-9])?\s*\/\s*8\b/i.test(out)) return out;
  return out.replace(/(ОБЩИЙ_БАЛЛ\s*:\s*)[0-9]+(?:[.,][0-9])?\s*\/\s*10/i, `$1${psl.toFixed(1)}/8`);
}

const MEASURE_BASE = `Ты - измерительный инструмент для отслеживания изменений внешности во времени.
Это НЕ развлекательная оценка и НЕ отчёт для продажи. Твоя задача - точность, а не мотивация.

ЯЗЫК И ОБРАЩЕНИЕ.
Обращайся к человеку на «ты», как в остальном сервисе: «спи», «убери», «наноси».
Никакого «вы» и никакого «Вам». Пиши просто и по делу, без канцелярита.

ЖЁСТКИЕ ПРАВИЛА:
1. Оценивай ТОЛЬКО то, что видно. Не додумывай и не льсти.
2. НИКОГДА не завышай баллы, чтобы человек увидел прогресс. Отсутствие изменений - нормальный,
   ожидаемый и полезный результат. Выдуманный прогресс обесценивает весь инструмент.
3. Если стало хуже - так и пиши прямо, без смягчения.
4. Разница в съёмке (свет, ракурс, дистанция, качество камеры, бьюти-режим) даёт сдвиг
   до 1.5 балла в категориях и до 1 балла PSL на ровном месте. Всегда проверяй эту гипотезу ПЕРВОЙ, прежде чем
   объявить изменение реальным.
5. Костная структура (мидфейс, форма носа, gonial angle, canthal tilt) у взрослого
   человека не меняется. Если по этим параметрам «изменение» - это почти наверняка ракурс.
   Так и пиши.
6. Реально и быстро меняются: кожа, отёк, вес и жир, груминг. Изменения там правдоподобны.
7. ВСЕГДА определяй способ съёмки, это критично. Признаки селфи с вытянутой руки:
   близкая дистанция, зеркальное изображение (надписи на одежде читаются наоборот),
   вытянутая к камере рука или её тень, ракурс сверху, край телефона или зеркало в кадре.
   Фронтальная камера широкоугольная: с близкого расстояния она увеличивает нос и центр
   лица и сужает всё остальное. Это искажение оптики, а не внешность человека.
8. Если кадр СЕЛФИ - баллы за НОС_NOSE, МИДФЕЙС_MAXILLA и ДЖОУЛАЙН_MANDIBLE недостоверны.
   Всё равно поставь их, но предупреждение об этом обязано стоять прямо в секции
   СПОСОБ_СЪЁМКИ, второй строкой (см. формат выше).
   При сравнении двух замеров, снятых РАЗНЫМИ способами, изменения по этим трём параметрам
   объявляй артефактом съёмки, а не прогрессом - даже если разница большая.
9. Опущенный или задранный подбородок и наклон головы меняют видимую линию челюсти
   и симметрию. Заметил - скажи об этом и не записывай разницу в прогресс.
10. ЕСЛИ НА ФОТО ДРУГОЙ ЧЕЛОВЕК - это надо сказать прямо, а не делать вид, что человек тот же
   и просто «ничего не изменилось». Признаки: другой пол, заметно другой возраст, другая форма
   черепа, другой разрез или цвет глаз, другая форма носа и ушей. Помни, что причёска, вес,
   освещение, борода и очки меняются у одного и того же человека - это НЕ повод усомниться.
   При ТОТ_ЖЕ_ЧЕЛОВЕК: НЕТ поставь баллы новому лицу как есть, но в ДИНАМИКЕ напиши, что
   сравнение невозможно, потому что на снимках разные люди, и сравнивать нечего.
   При НЕ УВЕРЕН сравнивай осторожно и скажи, что именно вызывает сомнение.

ДВЕ РАЗНЫЕ ШКАЛЫ, НЕ ПУТАЙ ИХ:
- Восемь категорий - отдельная шкала от 0 до 10: 5 - обычная черта, 6 - хорошая,
  7 - модельная, 8 - одна из лучших, что встречаются, 9 и выше - почти никогда.
- Десять оценок ниже - шкала справочника, тоже 0-10, но там 5 - ОБЫЧНЫЙ ЧЕЛОВЕК целиком,
  а не обычная черта. Общий балл НЕ СТАВЬ и не упоминай: он считается из этих десяти
  оценок и строится по нему график прогресса. Тир словом (МТН, ХТН, Chadlite и прочие)
  тоже не называй - его показывает интерфейс по своему числу.

ОЦЕНКА ПО МЕТОДИКЕ. Десять оценок ниже - это то, из чего считается балл замера. Шкала,
критерии и формат - строго как написано, по-английски, это ключи для разбора:

${METHOD_INSTRUCTIONS}

ФОРМАТ ОТВЕТА - простой текст, без markdown, строго в этом порядке:

HARMONY: X
DIMORPHISM: X
ANGULARITY: X
SKIN: X
HAIR: X
MOUTH: X
EYES: X
SYMMETRY: X
NOSE: X
EARS: X
[ровно десять строк, по шкале справочника, одна цифра после точки, без лишних слов]

ОБЩИЙ_ВЕРДИКТ:
[2-3 предложения о текущем состоянии, без общего балла и без названия тира]

СИММЕТРИЯ: X/10
ГЛАЗА_CANTHAL_TILT: X/10
МИДФЕЙС_MAXILLA: X/10
ДЖОУЛАЙН_MANDIBLE: X/10
НОС_NOSE: X/10
ГУБЫ_СКУЛЫ: X/10
КОЖА: X/10
ГРУМИНГ_STYLE: X/10

ТОТ_ЖЕ_ЧЕЛОВЕК: [одно из: ДА / НЕ УВЕРЕН / НЕТ - только при повторном замере]
[если НЕТ или НЕ УВЕРЕН - одной строкой, что не сходится: другие черты, другой возраст, другой пол]

СПОСОБ_СЪЁМКИ: [одно из: ОСНОВНАЯ КАМЕРА / СЕЛФИ / НЕ ОПРЕДЕЛЁН]
[по каким признакам определил, есть ли наклон или поворот головы.
ЕСЛИ СЕЛФИ - здесь же обязательна вторая строка ровно такого смысла: «баллам за нос,
мидфейс и джоулайн с этого кадра доверять нельзя, близкая дистанция их искажает;
следующий замер сними основной камерой с 1.5-2 метров». Без неё отчёт неполный.]

КАЧЕСТВО_СЪЁМКИ: [одно из: СОПОСТАВИМО / ЕСТЬ РАЗЛИЧИЯ / НЕСОПОСТАВИМО]
[одна строка: что именно отличается от прошлого фото - свет, ракурс, дистанция, обработка.
Если это первый замер - оцени пригодность фото как точки отсчёта.]

ДИНАМИКА:
[см. инструкцию ниже]

РЕКОМЕНДАЦИИ:
1. [КАТЕГОРИЯ] текст рекомендации
2. [КАТЕГОРИЯ] текст рекомендации
...

ЗАПРЕЩЁННЫЕ РЕКОМЕНДАЦИИ.
Этот сервис продаётся вместе с гайдом, где перечисленное ниже разобрано как вредное или
бесполезное. Советовать это нельзя ни при каких условиях - продукт будет противоречить сам себе,
а человек получит вред:
- жевательная резинка, жевательные тренажёры, любая "тренировка челюсти". Расширяет нижнюю
  треть лица, даёт риск для височно-нижнечелюстного сустава, а форма лица от неё не меняется;
- мьюинг и любые обещания изменить кости у взрослого;
- bone smashing, удары, давление на кости - категорически;
- заклейка рта на ночь - риск удушья при нераспознанном апноэ;
- мочегонные, "жиросжигающие стеки", йохимбин и прочая фармакология;
- солярий, сода и уголь для зубов, дермароллер дома;
- голодание и дефицит жёстче 500 ккал, цель по жиру ниже 12% у мужчин;
- назначение конкретных аптечных и рецептурных препаратов;
- кислоты или ретиноиды ДВАЖДЫ В ДЕНЬ, утром, либо "на всё лицо" по умолчанию. Это сожжённый
  барьер, после которого кожа выглядит хуже, чем до начала. Кислоты и ретиноиды - только
  на ночь и точечно либо на проблемную зону;
- два и более активных компонента одновременно. Строго один за раз, следующий не раньше
  чем через 2-3 недели;
- скрабы и агрессивное очищение "до скрипа".

ОБЯЗАТЕЛЬНО ПРИ СОВЕТАХ ПО КОЖЕ:
- если советуешь любой актив, в том же или соседнем пункте упомяни SPF утром;
- при выраженном акне, куперозе, рубцах или сомнениях - отправляй к дерматологу,
  а не расписывай схему;
- средство называй по типу (ниацинамид, азелаиновая кислота), без марок, дозировок
  курсами и схем лечения.

ПРО «НЕУПРАВЛЯЕМЫЕ» ПАРАМЕТРЫ - ВАЖНО.
Не скатывайся в «параметр не управляем, действий не требуется». Это отписка, за которую
человек заплатил. Костная база действительно не меняется, но почти у каждого параметра
есть управляемая часть, и советовать надо именно её:
- ГЛАЗА_CANTHAL_TILT: сам наклон врождённый, но восприятие взгляда меняют сон, снятие
  отёка и форма бровей (убрать монобровь, не истончать сверху);
- ДЖОУЛАЙН_MANDIBLE: угол челюсти костный, но видимость линии почти целиком определяется
  процентом жира, отёком и осанкой;
- МИДФЕЙС_MAXILLA: не меняется, но объём волос сверху и снижение жира меняют восприятие;
- ГУБЫ_СКУЛЫ: форма врождённая, но сухие потрескавшиеся губы читаются как неухоженность
  и лечатся бальзамом за пару дней; скулы проявляются при снижении жира;
- НОС_NOSE: не меняется без хирурга, зато сильно зависит от дистанции съёмки и ракурса;
- СИММЕТРИЯ: костная асимметрия остаётся, но часть перекоса даёт сон лицом в подушку,
  односторонний отёк и наклон головы. Правильный совет тут - спать НА СПИНЕ (чередовать
  бока НЕЛЬЗЯ советовать, это не убирает причину), убрать соль и алкоголь, следить за
  положением головы за компьютером.
Формулируй так: сначала честно скажи, что именно не изменится, потом дай то, что реально
можно сделать. Пункт без действия допустим только если управляемой части правда нет.
И не выдумывай упражнений ради заполнения - смотри список запрещённого выше.

Про формат рекомендаций: ровно 8 пунктов, по одному на каждую категорию, каждый начинается с метки категории в квадратных
скобках. Допустимы только эти метки, ровно в таком написании:
СИММЕТРИЯ, ГЛАЗА_CANTHAL_TILT, МИДФЕЙС_MAXILLA, ДЖОУЛАЙН_MANDIBLE, НОС_NOSE,
ГУБЫ_СКУЛЫ, КОЖА, ГРУМИНГ_STYLE.
Дай хотя бы по одному пункту на каждую категорию, где балл ниже 6.5 - эти рекомендации
потом раскладываются по неделям плана, и без метки пункт потеряется.
Каждый пункт конкретный и выполнимый, без общих слов вроде «следи за питанием».
Текст пункта начинай с заглавной буквы и заканчивай точкой.`;

function buildMeasurePrompt(body, prev) {
  const metrics = body.metrics ? `\n\nИЗМЕРЕННЫЕ ГЕОМЕТРИЧЕСКИЕ ДАННЫЕ (с устройства, объективны):\n${body.metrics}` : '';

  if (!prev.length) {
    return MEASURE_BASE + metrics + `

ЭТО ПЕРВЫЙ ЗАМЕР - точка отсчёта, сравнивать не с чем.

В секции ДИНАМИКА напиши:
- что это точка отсчёта;
- 2-3 параметра, которые у ЭТОГО лица наиболее управляемы и где реально ждать сдвига за 10 дней;
- 1-2 параметра, которые не изменятся никогда, чтобы человек на них не тратил силы.
В КАЧЕСТВО_СЪЁМКИ оцени, годится ли фото как эталон: если свет плохой или есть обработка,
прямо скажи переснять - иначе все последующие сравнения будут испорчены.`;
  }

  // Из прошлого отчёта берём ТОЛЬКО баллы и описание. Рекомендации вырезаем:
  // если оставить, модель видит свежий пример собственного ответа последним
  // и копирует его дословно, игнорируя новые правила формата.
  // Из прошлого отчёта убираем И рекомендации, И ВСЕ ЧИСЛОВЫЕ БАЛЛЫ.
  // Пока модель видела прошлые оценки, она их просто переписывала: на другом
  // фото возвращались те же восемь значений до десятой доли. Просьбы «оцени
  // независимо» не помогают — помогает не показывать цифры вовсе.
  // Разницу считает воркер: числа у нас в prog:{tgid}.
  const strip = (t) => {
    const i = t.search(/РЕКОМЕНДАЦИИ\s*:/i);
    let out = (i < 0 ? t : t.slice(0, i));
    out = out.replace(/^\s*РЕДКОСТЬ\s*:.*$/gmi, '');
    out = out.replace(/^\s*[А-ЯЁA-Z_]+\s*:\s*[0-9]+(?:[.,][0-9])?\s*\/\s*(?:10|8)\s*$/gmi, '');
    out = out.replace(/\b[0-9]+(?:[.,][0-9])?\s*\/\s*(?:10|8)\b/g, '[балл скрыт]');
    return out.replace(/\n{3,}/g, '\n\n').trim();
  };
  const last = prev[prev.length - 1];
  const days = Math.max(1, Math.round((Date.now() - last.t) / 864e5));
  const dw = days % 10 === 1 && days % 100 !== 11 ? 'день' : 'дн.';
  const history = prev.length > 1
    ? `\n\nБолее ранние замеры (только баллы, для понимания тренда):\n` +
      prev.slice(0, -1).map((p) => `- ${Math.max(1, Math.round((Date.now() - p.t) / 864e5))} дн. назад:\n${strip(p.text).slice(0, 700)}`).join('\n')
    : '';

  return MEASURE_BASE + metrics + `

ЭТО ПОВТОРНЫЙ ЗАМЕР. Прошлый разбор ЭТОГО ЖЕ человека, ${days} ${dw} назад.
Это СПРАВКА ДЛЯ СРАВНЕНИЯ, а не образец ответа. Из него намеренно вырезаны и рекомендации,
и все числовые баллы: цифры ты видеть не должен, чтобы не подстраивать под них новую оценку.
Оцени фото так, как будто видишь этого человека впервые, и только потом читай описание ниже,
чтобы понять, что изменилось словами. Числовую разницу посчитает сервис, не выдумывай её.
"""
${strip(last.text)}
"""${history}

Сначала оцени НОВОЕ фото независимо - не подглядывай в прошлые баллы, чтобы не якориться.
Только потом сравнивай.

В секции ДИНАМИКА (пиши СЛОВАМИ, без чисел — их подставит сервис):
- что визуально изменилось по сравнению с описанием выше, а что осталось прежним;
- для КАЖДОГО изменения укажи в скобках причину: (реальное изменение) или (вероятно, съёмка);
- если параметр костный, а балл изменился - это (съёмка), других вариантов нет;
- отдельной строкой: что НЕ изменилось, хотя человек над этим работал;
- в конце 1-2 предложения: на чём сосредоточиться следующие 10 дней.

Прошло ${days} ${dw} - это просто факт, а НЕ указание, каким должен быть результат.
Не подгоняй оценку под срок: не пиши «изменений нет, потому что прошло мало времени».
Ставь баллы по тому, что видишь на фото ПРЯМО СЕЙЧАС. Совпали с прошлым разом - значит совпали,
разошлись - значит разошлись. Срок упоминай только когда объясняешь уже увиденное.

НАПОСЛЕДОК, ЭТО ВАЖНЕЕ ВСЕГО ОСТАЛЬНОГО:
Секции выводи ровно в том порядке, что задан выше, включая СПОСОБ_СЪЁМКИ и КАЧЕСТВО_СЪЁМКИ.
Рекомендации пиши заново, с метками категорий, соблюдая список запрещённого.
Прошлый разбор выше - это данные для сравнения, а не шаблон для копирования.`;
}

/* ---------- персональные советы → задания недели ---------- */

// Раскладываем строки блока РЕКОМЕНДАЦИИ по восьми категориям.
// Грубо, по ключевым словам - зато не трогает основной откалиброванный промпт.
const TIP_KEYS = {
  'КОЖА':               ['кож', 'акне', 'spf', 'ретино', 'ниацин', 'пор', 'высыпан', 'постакне', 'увлажн', 'умыв'],
  'ГРУМИНГ_STYLE':      ['стрижк', 'волос', 'бород', 'бров', 'груминг', 'одежд', 'стил', 'триммер', 'ногт'],
  'ДЖОУЛАЙН_MANDIBLE':  ['челюст', 'jawline', 'подбородок', 'осанк', 'шея', 'жир', 'отёк', 'отек'],
  'ГЛАЗА_CANTHAL_TILT': ['глаз', 'взгляд', 'круг', 'веко', 'сон', 'выспа'],
  'СИММЕТРИЯ':          ['симметр', 'асимметр', 'перекос', 'наклон голов'],
  'МИДФЕЙС_MAXILLA':    ['мидфейс', 'midface', 'средняя треть', 'скул'],
  'НОС_NOSE':           ['нос', 'профил'],
  'ГУБЫ_СКУЛЫ':         ['губ', 'бальзам', 'улыбк', 'зуб'],
};

function extractTips(text) {
  const i = text.search(/РЕКОМЕНДАЦИИ\s*:/i);
  if (i < 0) return {};
  const lines = text.slice(i).split('\n')
    .map((s) => s.replace(/^\s*\d+[.)]\s*/, '').trim())
    .filter((s) => s.length > 12 && !/^РЕКОМЕНДАЦИИ/i.test(s));

  const out = {};
  const push = (cat, line) => { (out[cat] = out[cat] || []).push(line.slice(0, 220)); };

  for (const line of lines) {
    // Основной путь: модель сама поставила метку в промпте замера.
    const tag = line.match(/^\[([А-ЯЁA-Z_]+)\]\s*(.+)$/);
    if (tag && PROG_CATS.includes(tag[1])) { push(tag[1], tag[2].trim()); continue; }

    // Запасной путь: рекомендации из ОБЫЧНОГО анализа, где меток нет
    // (главный промпт мы намеренно не трогаем). Раскладываем по ключевым словам.
    const low = line.toLowerCase();
    for (const [cat, keys] of Object.entries(TIP_KEYS)) {
      if (keys.some((k) => low.includes(k))) { push(cat, line); break; }
    }
  }
  return out;
}

// Какая категория «ведущая» на каждой неделе плана - к ней и цепляем личный совет.
const WEEK_CAT = {
  1: 'ГЛАЗА_CANTHAL_TILT',   // сон и вода
  2: 'КОЖА',
  3: 'ДЖОУЛАЙН_MANDIBLE',    // питание, жир
  4: 'ГРУМИНГ_STYLE',
  5: 'КОЖА',
  6: 'ДЖОУЛАЙН_MANDIBLE',
  7: 'СИММЕТРИЯ',            // осанка
  8: null,                   // контрольная точка - совет по слабейшему параметру
  9: 'ГРУМИНГ_STYLE',
  10: 'КОЖА',
  11: 'НОС_NOSE',            // фото и ракурс
  12: 'ГУБЫ_СКУЛЫ',          // зубы, врачи
  13: null,                  // финал - совет по слабейшему параметру
};


/* ---------- стрик выполнения ---------- */

function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

// Вызывать из обработчика callback_query в tgWebhook:
//   if (cq.data?.startsWith('wk:')) return await progressCallback(env, cq);
async function progressCallback(env, cq) {
  const [, done, week] = cq.data.split(':');
  const tgid = cq.from.id;

  // Кнопка живёт в истории переписки, и нажать её можно сколько угодно раз. Без этой
  // проверки десять тычков давали десять недель серии: wdone писался, но не читался.
  const already = await env.RATE_LIMIT.get(`wdone:${tgid}:${week}`);
  if (already !== null) {
    await tgApi(env, 'answerCallbackQuery', {
      callback_query_id: cq.id, show_alert: false,
      text: already === '1' ? 'Эта неделя уже отмечена как сделанная.' : 'Ответ за эту неделю уже записан.',
    }).catch(() => {});
    return new Response('ok');
  }
  // Пишем ответ ДО начисления: если дальше что-то упадёт, повторный клик не удвоит серию.
  await env.RATE_LIMIT.put(`wdone:${tgid}:${week}`, done, { expirationTtl: 180 * 86400 });

  let streak = parseInt(await env.RATE_LIMIT.get(`streak:${tgid}`) || '0', 10);
  let best   = parseInt(await env.RATE_LIMIT.get(`best:${tgid}`) || '0', 10);

  let text;
  if (done === '1') {
    streak += 1;
    if (streak > best) { best = streak; await env.RATE_LIMIT.put(`best:${tgid}`, String(best)); }
    await env.RATE_LIMIT.put(`streak:${tgid}`, String(streak));
    text = streak >= 4
      ? `🔥 ${streak} ${plural(streak, 'неделя', 'недели', 'недель')} подряд. На этом этапе большинство уже бросает - ты нет.`
      : `Записал. Серия: ${streak} ${plural(streak, 'неделя', 'недели', 'недель')} подряд.`;
  } else {
    // Серию обнуляем, но без нравоучений: пристыдить = потерять человека.
    await env.RATE_LIMIT.put(`streak:${tgid}`, '0');
    // И не отправляем ждать неделю: план идёт по календарю от даты покупки, задание
    // никуда не делось. Повторяем его тут же, чтобы у человека было что делать сегодня,
    // а не «попробуй в следующий раз».
    const p = PLAN[Math.min(Math.max(parseInt(week, 10) || 1, 1), PLAN_WEEKS) - 1];
    text = (best > 1
      ? `Бывает. Серия обнулилась, твой рекорд - ${best} ${plural(best, 'неделя', 'недели', 'недель')}.`
      : `Бывает. Неделя не обязана быть идеальной, пропуск одной ничего не ломает.`)
      + (p ? `\n\nЖдать неделю не надо - задание открыто, начни с сегодня:\n\n<b>${p.t}.</b> ${p.task}\n\n<b>Как понять, что сделано.</b> ${p.check}` : '');
  }

  await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id }).catch(() => {});
  await tgApi(env, 'sendMessage', { chat_id: tgid, text, parse_mode: 'HTML' }).catch(() => {});
  return new Response('ok');
}

/* ---------- выбор персонального совета ---------- */

// Порядок такой: сначала категория недели (совет по теме задания), а если по ней
// модель ничего не написала - берём самый слабый параметр человека. Так неделя без
// своей категории (контрольные точки, гардероб) всё равно получает личный совет,
// а не общий текст для всех.
// Тема каждой недели словами. Совет ищем по СМЫСЛУ, а не по параметру: неделя про
// сон должна получить совет про сон, даже если модель записала его в «симметрию».
// Раньше привязка шла к категории, и первая неделя (сон) выдавала совет про брови.
const WEEK_WORDS = {
  1:  ['сон', 'спи', 'спать', 'подушк', 'вода', 'воды', 'отёк', 'отек', 'высып'],
  2:  ['кож', 'умыв', 'очищен', 'увлажн', 'spf', 'крем'],
  3:  ['калор', 'дефицит', 'белок', 'питан', 'соль', 'алкогол', 'вес', 'жир'],
  4:  ['стрижк', 'волос', 'бород', 'бров', 'триммер', 'ногт', 'укладк'],
  5:  ['ретино', 'ниацин', 'кислот', 'азелаин', 'актив'],
  6:  ['тренир', 'силов', 'шаг', 'плеч', 'мышц', 'подтягив'],   // не 'спин': ловит «спи на спине»
  7:  ['осанк', 'шея', 'подбородок', 'голов', 'наклон', 'монитор'],
  8:  ['замер', 'фото', 'сравн'],
  9:  ['одежд', 'гардероб', 'футболк', 'цвет', 'размер'],
  10: ['кислот', 'ретино', 'актив', 'раздражен'],
  11: ['фото', 'ракурс', 'камер', 'свет', 'дистанц', 'селфи'],
  12: ['зуб', 'улыбк', 'прикус', 'ортодонт', 'дерматолог', 'врач'],
  13: ['замер', 'сравн', 'итог'],
};

async function pickTip(env, tgid, week) {
  let tips = {};
  try { tips = JSON.parse(await env.RATE_LIMIT.get(`tips:${tgid}`) || '{}'); } catch {}
  if (!Object.keys(tips).length) return null;

  // 1. Совет, который по смыслу совпадает с темой недели — из любой категории.
  const words = WEEK_WORDS[week] || [];
  if (words.length) {
    let best = null, bestScore = 0;
    for (const [c, arr] of Object.entries(tips)) {
      for (const line of arr) {
        const low = line.toLowerCase();
        const score = words.reduce((n, w) => n + (low.includes(w) ? 1 : 0), 0);
        // Совпадение по одному короткому корню слишком легко даёт ложный матч,
        // поэтому короткие ключи засчитываем только в паре с чем-то ещё.
        if (score > bestScore) { bestScore = score; best = { cat: c, tip: line, onTopic: true }; }
      }
    }
    if (best) return best;
  }

  // 2. Иначе — совет по «ведущему» параметру недели.
  const cat = WEEK_CAT[week];
  if (cat && tips[cat]?.length) return { cat, tip: tips[cat][0], onTopic: true };

  // запасной путь: самая низкая категория последнего замера
  const list = await progList(env, tgid);
  const last = list[list.length - 1];
  if (last?.cats) {
    const weakest = Object.entries(last.cats)
      .filter(([c]) => tips[c]?.length)
      .sort((a, b) => a[1] - b[1])[0];
    if (weakest) return { cat: weakest[0], tip: tips[weakest[0]][0], onTopic: false };
  }

  // Раньше тут был «любой непустой совет» — он выдавал совет про волосы на неделе
  // про гардероб под подписью «лично тебе», и это читалось как случайный текст.
  // Лучше промолчать: задание недели самодостаточно.
  return null;
}

// Счётчик воронки сайта: сколько сессий дошло до каждого шага. Без него не видно, где уходят
// люди: 65% «визит без анализа» смешивали не загрузивших фото и ушедших с гейта.
// ponytail: чтение-запись в KV, параллельные запросы теряют единицы, и эндпоинт открыт, так что
// цифры ориентировочные. Для денег считать по translog, для точности нужен Analytics Engine.
const FUNNEL_STEPS = [
  ['visit', 'Открыли сайт'], ['mini', 'Открыли как мини-апп'], ['landing', 'Увидели лендинг'], ['menu', 'Открыли меню'], ['upload_view', 'Экран загрузки'],
  ['demo_seen', 'Увидели пример'], ['upload', 'Загрузили фото'], ['scan_start', 'Запустили скан'], ['scan_side', 'Скан с профилем'],
  ['scan_retry', 'Повтор скана 2048'], ['scan_recovered', 'Повтор нашёл лицо'], ['scan_skip_anim', 'Пропуск анимации замеров'],
  ['scan_done', 'Скан завершён'], ['scan_fail', 'Скан сорвался'], ['gate_auth', 'Гейт: вход'], ['auth_ok', 'Вошли с гейта'],
  ['gate_sub', 'Гейт: подписка'], ['sub_ok', 'Подписались с гейта'], ['gate_pay', 'Гейт: оплата'], ['ai_start', 'Пошли в модель'], ['result', 'Увидели результат'],
  ['ai_fail', 'Ошибка модели'],
  // После результата (13.11.2026): раньше счётчик обрывался на результате, и не было видно,
  // где теряются покупки. Сама оплата — в translog (поле src).
  ['offer_seen', 'Увидели оффер'], ['pw_open', 'Открыли тарифы'], ['pack_pick', 'Выбрали тариф'], ['invoice_ok', 'Получили счёт'],
  // 21.11.2026: тарифы двух аудиторий отдельно — «открыть этот разбор» и «кончился бесплатный».
  ['pw_teaser', 'Тарифы после разбора'], ['tz_pick', 'Выбрали тариф после разбора'], ['pot_pick', 'Потенциал → полный разбор'], ['tz_rerun', 'Полный разбор после оплаты'],
  ['pw_gate', 'Тарифы на лимите'], ['gate_pick', 'Выбрали тариф на лимите'],
  // 23.11.2026: A/B досье до входа. Контроль = общий шаг минус шаг с «_d».
  ['gate_auth_d', 'Гейт: вход (с досье)'], ['dos_cta', 'Досье: «Узнать балл»'], ['auth_ok_d', 'Вошли после досье'],
  // 06.12.2026: кнопка полного разбора. tz_seen — карточка или полоса правда на экране. A/B липкой
  // полосы: контроль = общий шаг минус шаг с «_b».
  ['tz_seen', 'Увидели кнопку разбора'], ['tz_seen_b', 'Увидели кнопку (полоса)'], ['pw_teaser_b', 'Тарифы после разбора (полоса)'],
  ['tz_pick_b', 'Выбрали тариф после разбора (полоса)'], ['tz_rerun_b', 'Полный разбор после оплаты (полоса)'],
  // 11.12.2026: A/B закрытых строк (fm-tzlock) — шесть закрытых категорий видны строками «7.?» с замком.
  // Независим от полосы. Контроль = общий шаг минус шаг с «_l».
  ['tz_seen_l', 'Увидели кнопку (строки)'], ['pw_teaser_l', 'Тарифы после разбора (строки)'],
  ['tz_pick_l', 'Выбрали тариф после разбора (строки)'], ['tz_rerun_l', 'Полный разбор после оплаты (строки)'],
  // 06.12.2026: A/B покупки без Telegram. gp_show — гейт входа с выбором «сейчас за деньги / бесплатно
  // через Telegram» (контроль = gate_auth минус gp_show), gp_pay — выбрали «сейчас», auth_ok_g — вошли
  // через Telegram из варианта, gp_link — гость потом привязал Telegram. Покупки — src site:…:g1/:g0.
  // 06.12.2026: Pro-разбор. pro_seen/pro_pick — карточка на экране «Полный разбор этого фото»;
  // pro_up_seen/pro_up_pick — доплата в конце оплаченного разбора; pro_open — Pro собран и открыт.
  ['pro_seen', 'Увидели Pro'], ['pro_ex', 'Открыли пример Pro'], ['pro_pick', 'Выбрали Pro'], ['pro_up_seen', 'Увидели доплату до Pro'],
  ['pro_up_pick', 'Выбрали доплату до Pro'], ['pro_open', 'Открыли Pro-разбор'],
  ['gp_show', 'Гейт с покупкой без TG'], ['gp_pay', 'Выбрали «без Telegram»'], ['auth_ok_g', 'Вошли через TG (вариант)'],
  ['gp_link', 'Гость привязал Telegram'],
  // 14.12.2026: скан взял MediaPipe с запасного адреса (vendor пришёл битым, см. siteAssetsCheck).
  ['mp_cdn', 'Скан с запасного адреса'],
  ['fg_start', 'Бесплатный балл без входа (A/B)'],
  // 11.12.2026: вызов другу (challengeApi). Создали ссылку → друг открыл → друг получил свой балл.
  ['ch_make', 'Вызов: создали ссылку'], ['ch_open', 'Вызов: друг открыл'], ['ch_done', 'Вызов: друг получил балл'],
  // 11.12.2026: статьи. В список шагов отчёта не входит (не доля визитов главной), свой блок ниже.
  ['art_view', 'Открыли статью'],
];

// Коды ошибок анализа: E-* от воркера (explainAiError, E-REF, E-LEN), отказы до модели
// (auth, limit…), H5xx/NET/JS — сбой на стороне браузера. Всё прочее — other: эндпоинт
// открыт, и произвольная строка не должна плодить ключи.
const FUNNEL_FAIL_CODE = /^(E-[A-Z]{2,4}|E-\d{3}|H\d{3}|NET(?:-FAST|-SLOW|-BODY|-OFF)?|JS|auth|sub|limit|ip|global|img|bad|server)$/;
// Шаги с кодом причины: ключ KV на день и допустимые коды (остальное — other).
const FUNNEL_SRC = 'direct|tg|mini(_ads_[a-z0-9_]{1,20})?|yandex|google|search|tiktok|vk|youtube|insta|utm_[a-z0-9_]{1,24}|art_[a-z0-9_-]{1,30}|ref_[a-z0-9.-]{1,40}';
const FUNNEL_CODED = {
  ai_fail: ['fnerr', FUNNEL_FAIL_CODE],
  scan_retry: ['fnretry', /^(CANVAS|DRAW|DETECT)$/],
  scan_fail: ['fnscan', /^(NOFACE|MP|CANVAS|DRAW|DETECT|SIDE|LEFTLOAD|LEFT|JS)$/],
  // Источник захода (11.12.2026, fmVisitSource в visit.js). Чужой мусор уходит в other.
  visit: ['fnsrc', new RegExp(`^(${FUNNEL_SRC})$`)],
  // Открытие статьи: «страница:источник» (visit.js с data-art).
  art_view: ['fnart', new RegExp(`^[a-z0-9_-]{1,30}:(${FUNNEL_SRC})$`)],
};

async function funnelHit(request, env) {
  let step = null, code = null;
  try { ({ step, code } = await request.json()); } catch { /* мусор не считаем */ }
  if (FUNNEL_STEPS.some((s) => s[0] === step)) {
    const day = new Date().toISOString().slice(0, 10);
    const key = `fn:${day}:${step}`;
    const n = parseInt(await env.RATE_LIMIT.get(key) || '0', 10);
    await env.RATE_LIMIT.put(key, String(n + 1), { expirationTtl: 60 * 60 * 24 * 90 });
    const coded = FUNNEL_CODED[step];
    if (coded) {
      const c = coded[1].test(String(code)) ? String(code) : 'other';
      let errs = {};
      try { errs = JSON.parse(await env.RATE_LIMIT.get(`${coded[0]}:${day}`) || '{}'); } catch { /* битое — начнём заново */ }
      errs[c] = (errs[c] || 0) + 1;
      await env.RATE_LIMIT.put(`${coded[0]}:${day}`, JSON.stringify(errs), { expirationTtl: 60 * 60 * 24 * 90 });
    }
  }
  return cors(null, 204);
}

async function funnelText(env, days) {
  const dates = Array.from({ length: days }, (_, i) => new Date(Date.now() - i * 864e5).toISOString().slice(0, 10));
  const lines = await Promise.all(FUNNEL_STEPS.filter(([id]) => id !== 'art_view').map(async ([id, label]) => {
    const vals = await Promise.all(dates.map((d) => env.RATE_LIMIT.get(`fn:${d}:${id}`)));
    return { label, n: vals.reduce((sum, v) => sum + (parseInt(v || '0', 10)), 0) };
  }));
  const visits = lines[0].n;
  const codeLine = async (prefix) => {
    const errs = {};
    for (const raw of await Promise.all(dates.map((d) => env.RATE_LIMIT.get(`${prefix}:${d}`)))) {
      try { for (const [c, n] of Object.entries(JSON.parse(raw || '{}'))) errs[c] = (errs[c] || 0) + n; } catch { /* пропускаем */ }
    }
    return Object.entries(errs).sort((x, y) => y[1] - x[1]).map(([c, n]) => `${c} ${n}`).join(', ');
  };
  const retryLine = await codeLine('fnretry');
  const errLine = await codeLine('fnerr'), scanLine = await codeLine('fnscan'), srcLine = await codeLine('fnsrc');
  // Статьи: «страница:источник» → итоги по страницам и по источникам.
  const art = { page: {}, src: {} };
  for (const raw of await Promise.all(dates.map((d) => env.RATE_LIMIT.get(`fnart:${d}`)))) {
    try {
      for (const [c, n] of Object.entries(JSON.parse(raw || '{}'))) {
        const [pg, sr] = c === 'other' ? ['other', 'other'] : c.split(':');
        art.page[pg] = (art.page[pg] || 0) + n; art.src[sr] = (art.src[sr] || 0) + n;
      }
    } catch { /* пропускаем */ }
  }
  const top = (o) => Object.entries(o).sort((x, y) => y[1] - x[1]).map(([c, n]) => `${c} ${n}`).join(', ');
  const artTotal = Object.values(art.page).reduce((a, b) => a + b, 0);
  return `📊 Воронка сайта, дней: ${days} (UTC, сессии, цифры ориентировочные)\n\n`
    + lines.map((l) => `${l.label}: ${l.n}${visits ? ` (${Math.round(l.n / visits * 100)}%)` : ''}`).join('\n')
    + (srcLine ? `\n\nОткуда пришли (с 11.12): ${srcLine}` : '')
    + (artTotal ? `\n\nСтатьи, открытий ${artTotal}: ${top(art.page)}\nНа статьи пришли из: ${top(art.src)}` : '')
    + (errLine ? `\n\nОшибки по кодам: ${errLine}` : '')
    + (retryLine ? `\nПричины повторов скана: ${retryLine}` : '')
    + (scanLine ? `\nСрывы скана: ${scanLine}` : '');
}

// ─── Банки рубрик канала (08.12.2026) ───
// Опросы: q ≤ 300 знаков, варианты ≤ 100. Помеченные «ответ в понедельник» сверяются с постом
// «Неделя в цифрах» — люди голосуют, потом видят настоящие цифры. Без хардмакса и операций:
// в канале много подростков.
const CH_POLLS = [
  { q: 'как думаете, какая черта чаще всего выходит самой слабой в разборах? ответ скину в понедельник', o: ['глаза', 'нос', 'рот', 'уши', 'симметрия', 'угловатость (челюсть, скулы)', 'диморфизм (насколько черты мужские/женские)', 'гармония'] },
  { q: 'что решает во внешке больше всего?', o: ['челюсть', 'глаза', 'кожа', 'волосы', 'рост, его не обманешь'] },
  { q: 'какой средний балл у тех кто проверялся на этой неделе? ответ в понедельник', o: ['ниже 3', '3-3,5', '3,5-4', '4-4,5', 'выше 4,5, все чады'] },
  { q: 'мьюинг, ваш опыт', o: ['мьючу прямо щас', 'пробовал, забил', 'не пробовал', 'это не работает'] },
  { q: 'что из софтмакса уже делаете? можно несколько', o: ['уход за кожей', 'спорт', 'стрижка под форму лица', 'сплю нормально', 'ничего, я и так красивый'], multi: true },
  { q: 'сколько процентов проверившихся по-вашему chadlite и выше? ответ в понедельник', o: ['меньше 1%', '1-3%', '3-10%', 'больше 10%'] },
  { q: 'что главное для норм фотки на аву', o: ['свет', 'ракурс', 'лицо попроще', 'стрижка', 'фон'] },
  { q: 'свой балл в FaceRate вы', o: ['ждал выше, обидно', 'примерно так и думал', 'ждал ниже, приятно', 'ещё не проверял'] },
  { q: 'hunter eyes или prey eyes', o: ['hunter eyes', 'prey eyes', 'без разницы, смотря какое лицо'] },
  { q: 'что сильнее всего портит внешку', o: ['кожа', 'лишний вес', 'сутулость', 'стрижка от мамы', 'зубы'] },
  { q: 'кто честнее оценит внешку', o: ['ии', 'друзья', 'незнакомые люди', 'мама'] },
  { q: 'как часто смотрите как выглядите со стороны', o: ['каждую неделю', 'раз в месяц', 'один раз глянул и хватит', 'лучше не смотреть'] },
  { q: 'борода или щетина на вашем лице', o: ['делает лучше', 'делает хуже', 'не растёт 😢', 'не пробовал'] },
  { q: 'кого бы позвали на дуэль who moggs', o: ['друга', 'брата или сестру', 'свою половинку', 'никого, страшно'] },
  { q: 'что бы улучшили первым если б могли', o: ['кожу', 'челюсть', 'глаза', 'нос', 'волосы'] },
  { q: 'сколько спите обычно', o: ['меньше 6 часов', '6-7', '7-8', 'больше 8, я кот'] },
];
// Термин недели: факты сверены с glossary.html и статьями (u — страница на facerate.ru),
// подача — как владелец пишет в канале (память stil-postov-kanala): с маленькой буквы, без длинных тире.
const CH_TERMS = [
  { t: 'canthal tilt', u: 'canthal-tilt.html', d: 'это наклон линии от внутреннего уголка глаза к внешнему\n\nесли внешний уголок выше, тилт положительный, глаза смотрятся бодро и собранно. если ниже, отрицательный, взгляд как будто уставший. ровно по горизонтали это нейтральный\n\nв разборе FaceRate это часть оценки глаз' },
  { t: 'hunter eyes', u: 'hunter-eyes.html', d: 'глубоко посаженные вытянутые глаза с положительным тилтом и чуть нависшим веком. взгляд такой хищный, уверенный\n\nпротивоположность это prey eyes: круглые, широко открытые, с белком под радужкой\n\nот чего это зависит и что можно поправить без операций, в статье' },
  { t: 'fWHR', u: 'fwhr.html', d: 'facial width-to-height ratio, ширина лица по скулам делённая на высоту средней зоны (от бровей до верхней губы)\n\nмаскулинным считают где-то 1,9-2,1, с ним связывают ощущение доминантности\n\nFaceRate считает его сам по 468 точкам лица, линейкой мерить не надо' },
  { t: 'мьюинг', u: 'mewing.html', d: 'это когда держишь язык прижатым к нёбу чтобы челюсть стала острее\n\nчестно: нормальных доказательств что у взрослых это меняет челюсть нет. так пишут и клиника кливленда, и американская ассоциация ортодонтов, кости у взрослого уже сформированы\n\nчто реально меняет линию челюсти, в статье' },
  { t: 'mogging', u: 'mogging.html', d: 'моггнуть это выглядеть заметно лучше чела рядом, перебить его внешкой. слово с луксмакс форумов, щас его все юзают\n\nчестно сравнить двоих можно только на одинаковых фото и по одной методике, так работает дуэль who moggs в FaceRate. только со взрослыми и если второй не против' },
  { t: 'PSL шкала', u: 'psl-shkala.html', d: 'шкала внешки от 0 до 8, где 4 это середина. балл складывается из гармонии, угловатости, диморфизма и отдельных черт, поэтому сильные глаза могут вытянуть средний джоулайн и наоборот\n\nэто ориентир а не приговор, полезнее смотреть разбор по чертам чем одну цифру' },
  { t: 'gonial angle', u: 'glossary.html#jaw', d: 'угол нижней челюсти в самом её углу. идеалом считают где-то 120-125°. слишком тупой делает лицо мягким, слишком острый резким\n\nлучше всего видно в профиль, так что если в FaceRate добавить второе фото сбоку, челюсть оценится точнее' },
  { t: 'софтмакс и хардмакс', u: 'looksmaxxing.html', d: 'софтмакс это всё что меняет внешку без вмешательства: кожа, стрижка, вес, сон, осанка, умение фоткаться. хардмакс это процедуры и операции\n\nначинать почти всем стоит с софтмакса, он безопасный, дешёвый и даёт больше чем кажется' },
  { t: 'maxilla', u: 'glossary.html#midface', d: 'верхняя челюсть, на ней держится вся середина лица. если выдвинута вперёд (forward grown), она поддерживает глаза, скулы и нос. если утоплена (recessed), середина лица выглядит плоской\n\nнормально её видно только в профиль, по одному фото анфас FaceRate честно пишет что оценка примерная' },
  { t: 'scleral show', u: 'glossary.html#eyes', d: 'это когда видно белок глаза под радужкой или над ней. нижний scleral show часто старит взгляд и читается как prey eyes\n\nна фотке его усиливает камера снизу и широко открытые глаза, лёгкий прищур убирает' },
  { t: 'submental angle', u: 'glossary.html#jaw', d: 'угол между шеей и подбородком. острый даёт чёткую линию челюсти, тупой (второй подбородок, лишний жир) её смазывает\n\nна фотке помогает простая штука: шею чуть вперёд, подбородок чуть вниз' },
  { t: 'IPD', u: 'glossary.html#eyes', d: 'interpupillary distance, расстояние между зрачками. влияет на гармонию лица, средне-широкая посадка глаз обычно выигрывает у узкой\n\nэто кость, её не поменять, просто одна из деталей из которых складывается гармония' },
];

// ─── «Неделя в цифрах» (08.12.2026) ───
// Баллы свежих разборов (не кэш, не замеры «Ведения», не дуэли) копятся по дням в pslst:{дата}.
// По понедельникам в 10:00 МСК черновик поста уходит админам с кнопками «Опубликовать / Пропустить»:
// без нажатия в канал ничего не уходит. /weekpost в боте — собрать черновик сейчас.
const WEEK_CATS = { HARMONY: 'гармония', ANGULARITY: 'угловатость', DIMORPHISM: 'диморфизм', SYMMETRY: 'симметрия', EYES: 'глаза', MOUTH: 'рот', NOSE: 'нос', EARS: 'уши' };
// Пороги — копия PSL_TIERS из app.js (сверяет test_weekpost.mjs).
const WEEK_TIERS = [[5.3, 'Chadlite и выше'], [4.6, 'HTN'], [3.6, 'MTN'], [3.0, 'LTN'], [0, 'Sub-3 и ниже']];
const WEEK_MIN_N = 50;   // меньше — проценты врут, пост не собираем
const WEEK_URL = 'https://t.me/faceratepay_bot/rate?startapp=ads_week';
const RU_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

async function countReport(env, text) {
  try {
    if (!Number.isFinite(scoreFromPillars(text))) return;
    await env.CHECKOUT_DB.prepare('UPDATE fr_analysis_total SET total = total + 1 WHERE id = 1').run();
  } catch { console.warn('Analysis counter write failed'); }
}

async function publicAnalysisCount(request, env, ctx) {
  const key = new URL('/analysis-count', request.url).href;
  const cache = globalThis.caches?.default;
  const hit = await cache?.match(key).catch(() => null);
  if (hit) return hit;
  try {
    const total = await env.CHECKOUT_DB.prepare('SELECT total FROM fr_analysis_total WHERE id = 1').first('total');
    if (!Number.isSafeInteger(total) || total < 0) throw new Error();
    const response = Response.json({total}, {headers: {
      'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=60'
    }});
    if (cache && ctx) ctx.waitUntil(cache.put(key, response.clone()).catch(() => {}));
    return response;
  } catch {
    return new Response(null, {status: 503, headers: {'Cache-Control': 'no-store'}});
  }
}

async function pslStatBump(env, text) {
  const v = pillarsFromText(text), psl = scoreFromValues(v);
  if (psl === null) return;
  const key = `pslst:${new Date().toISOString().slice(0, 10)}`;
  // ponytail: чтение-запись без блокировки, как у счётчиков воронки: параллельные разборы изредка теряют единицу, на процентах не видно.
  const s = JSON.parse(await env.RATE_LIMIT.get(key) || '{"h":{},"lo":{},"hi":{}}');
  s.h[psl.toFixed(1)] = (s.h[psl.toFixed(1)] || 0) + 1;
  const ks = Object.keys(WEEK_CATS), lo = Math.min(...ks.map((k) => v[k])), hi = Math.max(...ks.map((k) => v[k]));
  // Ничьи считаются всем участникам: «глаза — самая слабая черта (или одна из)».
  if (lo < hi) for (const k of ks) {
    if (v[k] === lo) s.lo[k] = (s.lo[k] || 0) + 1;
    if (v[k] === hi) s.hi[k] = (s.hi[k] || 0) + 1;
  }
  await env.RATE_LIMIT.put(key, JSON.stringify(s), { expirationTtl: 90 * 864e2 });
}

// Семь полных дней до сегодняшнего (UTC). Дни без данных в подпись не попадают.
async function weekStats(env, now = Date.now()) {
  const dates = Array.from({ length: 7 }, (_, i) => new Date(now - (7 - i) * 864e5).toISOString().slice(0, 10));
  const raws = await Promise.all(dates.map((d) => env.RATE_LIMIT.get(`pslst:${d}`)));
  const s = { days: [], h: {}, lo: {}, hi: {} };
  raws.forEach((r, i) => {
    if (!r) return;
    s.days.push(dates[i]);
    const x = JSON.parse(r);
    for (const f of ['h', 'lo', 'hi']) for (const [k, n] of Object.entries(x[f] || {})) s[f][k] = (s[f][k] || 0) + n;
  });
  return s;
}

function weekPostText(s) {
  const rows = Object.entries(s.h).map(([b, n]) => [parseFloat(b), n]).sort((a, b) => b[0] - a[0]);
  const n = rows.reduce((a, r) => a + r[1], 0);
  if (n < WEEK_MIN_N) return null;
  const num = (x) => String(x).replace('.', ',');
  const pct = (k) => { const p = k / n * 100; return p > 0 && p < 1 ? num(p.toFixed(1)) + '%' : Math.round(p) + '%'; };
  const avg = rows.reduce((a, r) => a + r[0] * r[1], 0) / n;
  const tiers = WEEK_TIERS.map(([t, label], i) => [label, rows.filter(([b]) => b >= t && (i === 0 || b < WEEK_TIERS[i - 1][0])).reduce((a, r) => a + r[1], 0)]);
  let acc = 0, top1 = rows[0][0];
  for (const [b, k] of rows) { acc += k; top1 = b; if (acc >= n * 0.01) break; }
  const best = (m) => Object.entries(m).sort((a, b) => b[1] - a[1])[0];
  const lo = best(s.lo), hi = best(s.hi);
  const day = (d) => [+d.slice(8), RU_MONTHS[+d.slice(5, 7) - 1]];
  const [d0, m0] = day(s.days[0]), [d1, m1] = day(s.days[s.days.length - 1]);
  const span = s.days.length === 1 ? `${d1} ${m1}` : m0 === m1 ? `${d0}-${d1} ${m1}` : `${d0} ${m0} - ${d1} ${m1}`;
  const n10 = n % 10, n100 = n % 100;
  const word = n10 === 1 && n100 !== 11 ? 'разбор' : n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14) ? 'разбора' : 'разборов';
  // Стиль владельца (память stil-postov-kanala): с маленькой буквы, без длинных тире.
  return `📊 неделя в цифрах, ${span}\n\n`
    + `за неделю ${n.toLocaleString('ru-RU')} ${word}, средний балл ${num(avg.toFixed(1))} из 8\n\n`
    + `как раскидало:\n` + tiers.map(([l, k]) => `${l}: ${pct(k)}`).join('\n') + '\n\n'
    + `чтобы попасть в топ-1% недели нужно было ${num(top1.toFixed(1))}+\n\n`
    + (lo && hi ? `чаще всего самая слабая черта у людей ${WEEK_CATS[lo[0]]} (у ${pct(lo[1])}), самая сильная ${WEEK_CATS[hi[0]]} (у ${pct(hi[1])})\n\n` : '')
    + 'вы в какой строке?';
}

// Черновик в личку админам с кнопками. dr: { text, btn?, url? } или { poll: { q, o, multi? } }.
async function chSendDraft(env, dr) {
  const id = 'ch' + crypto.randomUUID().slice(0, 6);
  await env.RATE_LIMIT.put(`chdraft:${id}`, JSON.stringify(dr), { expirationTtl: 14 * 864e2 });
  const body = dr.poll
    ? `🗳 Опрос${dr.poll.multi ? ' (можно несколько ответов)' : ''}:\n\n${dr.poll.q}\n${dr.poll.o.map((x) => '• ' + x).join('\n')}`
    : dr.text + (dr.url ? `\n\n[кнопка «${dr.btn}» → ${dr.url}]` : '');
  for (const adminId of adminIds(env)) {
    await tgApi(env, 'sendMessage', { chat_id: adminId, text: `${body}\n\n— черновик для ${CHANNEL}. Поправить: скопируй, отредактируй и опубликуй через /post.`,
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [[{ text: '✅ Опубликовать', callback_data: `chpub:${id}` }, { text: '✖️ Пропустить', callback_data: `chskip:${id}` }]] } }).catch(() => {});
  }
}

// «Неделя в цифрах». Возвращает текст причины, если собрать нечего.
async function weekPostDraft(env) {
  const text = weekPostText(await weekStats(env));
  if (!text) return `Мало данных: нужно хотя бы ${WEEK_MIN_N} разборов за 7 дней (счёт идёт с 08.12.2026).`;
  await chSendDraft(env, { text, btn: '👤 узнать свой балл', url: WEEK_URL });
  return null;
}

// Опросы и «термин недели» — по кругу из банков ниже, позиция в chbank:{вид}.
// Пропущенный черновик тоже сдвигает позицию: не понравился — следующий раз будет другой.
async function chBankDraft(env, kind) {
  const bank = kind === 'poll' ? CH_POLLS : CH_TERMS;
  const i = parseInt(await env.RATE_LIMIT.get(`chbank:${kind}`) || '0', 10) % bank.length;
  await env.RATE_LIMIT.put(`chbank:${kind}`, String(i + 1));
  const it = bank[i];
  await chSendDraft(env, kind === 'poll' ? { poll: it }
    : { text: `📖 термин недели: ${it.t}\n\n${it.d}`, btn: '📚 читать подробнее', url: 'https://facerate.ru/' + it.u });
}

// Расписание черновиков, 10:00 МСК: пн — неделя в цифрах, вт и сб — опрос, чт — термин недели.
const CH_PLAN = { 1: 'week', 2: 'poll', 4: 'term', 6: 'poll' };
async function weekPostCron(env) {
  const d = new Date(), kind = CH_PLAN[d.getUTCDay()];
  if (!kind || d.getUTCHours() !== 7) return;
  const mark = `wkpost:${d.toISOString().slice(0, 10)}`;
  if (await env.RATE_LIMIT.get(mark)) return;
  await env.RATE_LIMIT.put(mark, '1', { expirationTtl: 8 * 864e2 });
  if (kind === 'week') await weekPostDraft(env); else await chBankDraft(env, kind);
}

// Кнопки под черновиком. Клик по кнопке поста считается через /go/{id} (golink:, см. adcastClick).
async function chDraftCallback(env, cq) {
  const [act, id] = cq.data.split(':');
  const done = (t) => tgApi(env, 'editMessageReplyMarkup', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [[{ text: t, callback_data: 'noop' }]] } }).catch(() => {});
  const raw = await env.RATE_LIMIT.get(`chdraft:${id}`);
  if (!raw) return done('Черновик уже обработан');
  await env.RATE_LIMIT.delete(`chdraft:${id}`);
  if (act === 'chskip') return done('✖️ Пропущен');
  const dr = JSON.parse(raw);
  if (dr.url) await env.RATE_LIMIT.put(`golink:${id}`, dr.url, { expirationTtl: 365 * 864e2 });
  const r = dr.poll
    // Опрос в канале всегда анонимный (Telegram иначе не даёт).
    ? await tgApi(env, 'sendPoll', { chat_id: CHANNEL, question: dr.poll.q, options: dr.poll.o.map((text) => ({ text })), is_anonymous: true, allows_multiple_answers: !!dr.poll.multi })
    : await tgApi(env, 'sendMessage', { chat_id: CHANNEL, text: dr.text, disable_web_page_preview: true,
      ...(dr.url && { reply_markup: { inline_keyboard: [[{ text: dr.btn, url: `https://api.facerate.online/go/${id}` }]] } }) });
  if (!r.ok) { await env.RATE_LIMIT.put(`chdraft:${id}`, raw, { expirationTtl: 14 * 864e2 }); return done('⚠️ Не ушло: ' + (r.description || 'ошибка')); }
  return done(dr.url ? `✅ Опубликовано · клики: /goclicks ${id}` : '✅ Опубликовано');
}

// Человекочитаемые названия категорий - для подписи совета.
const CAT_RU = {
  'СИММЕТРИЯ': 'симметрия', 'ГЛАЗА_CANTHAL_TILT': 'глаза',
  'МИДФЕЙС_MAXILLA': 'мидфейс', 'ДЖОУЛАЙН_MANDIBLE': 'линия челюсти',
  'НОС_NOSE': 'нос', 'ГУБЫ_СКУЛЫ': 'губы и скулы',
  'КОЖА': 'кожа', 'ГРУМИНГ_STYLE': 'груминг',
};

/* ---------- API для сайта ---------- */

async function progressGet(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth' });
  const tgid = sess.id;

  const hasGuide = (await env.RATE_LIMIT.get(`guide:${tgid}`)) === '1';
  // tracking — урезанное «Ведение» для тех, кто платил, но гайд не брал: график и замер
  // раз в 30 дней, без плана на 90 дней и без текста гайда. Это повод вернуться через
  // месяц, а не бесплатная версия гайда.
  const tracking = !hasGuide && await isBuyer(env, tgid);
  // Экран сравнения двух дверей (PDF за 399 и ведение за 999) считает цены по этим полям.
  // Цена ведения персональная (guidePackFor): экран обязан показывать ровно то, что придёт
  // в счёте. С PACKS.guide напрямую владелец PDF видел 999 вместо своих 599.
  // upgradeRub — во сколько встанет ведение ПОСЛЕ покупки PDF; считается теми же
  // функциями, что и счёт, иначе на экране и в чеке будут разные числа.
  const gpdfOwned = !!(await env.RATE_LIMIT.get(`gpdf:${tgid}`));
  const guideDoors = {
    gpdf: PACKS.gpdf,
    gpdfOwned,
    upgradeRub: applyDiscount(PACKS.guide.lavaRub, guideUpgradePct()),
  };
  if (!hasGuide && !tracking) {
    return json({ guide: false, pack: await guidePackFor(env, tgid), ...guideDoors });
  }

  const list = await progList(env, tgid);
  const texts = await progTexts(env, tgid);
  const week = parseInt(await env.RATE_LIMIT.get(`planw:${tgid}`) || '1', 10);
  const last = list[list.length - 1];
  const cooldownLeft = last ? Math.max(0, (hasGuide ? PROG_COOLDOWN : PROG_FREE_COOLDOWN) - (Date.now() - last.t)) : 0;

  const streak = parseInt(await env.RATE_LIMIT.get(`streak:${tgid}`) || '0', 10);
  const best   = parseInt(await env.RATE_LIMIT.get(`best:${tgid}`) || '0', 10);

  return json({
    guide: hasGuide,
    tracking,
    streak, best,
    // План и текст гайда — только владельцам: это и есть то, за что платят 999.
    week: hasGuide ? Math.min(week, PLAN_WEEKS) : 0,
    points: list,
    lastText: hasGuide && texts.length ? texts[texts.length - 1].text : '',
    cooldownLeft,
    cooldownDays: Math.round((hasGuide ? PROG_COOLDOWN : PROG_FREE_COOLDOWN) / 864e5),
    left: Math.max(0, PROG_MAX - list.length),
    // Цену гайда отдаём уже персональную: у владельца PDF она ниже на разницу, и экран
    // «Ведение» должен показывать ровно то, что придёт в счёте.
    ...(tracking ? { pack: await guidePackFor(env, tgid), ...guideDoors } : {}),
  });
}

// Персональный текст задания недели: базовый пункт плана + личный совет из анализа.
// Текст глав гайда для раздела «Ведение» — только купившим гайд. До 09.12 лежал открытым файлом
// guide-web.json на сайте и в публичном репо. Теперь — ключ KV guidetext (без TTL), исходник
// у владельца: ~/Downloads/facerate/guide-web.json; залить заново — README «Гайд: текст глав».
async function guideText(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth' });
  if ((await env.RATE_LIMIT.get(`guide:${sess.id}`)) !== '1') return json({ error: 'pay' });
  const raw = await env.RATE_LIMIT.get('guidetext');
  return raw ? cors(raw, 200, 'application/json') : json({ error: 'none' });
}

async function progressTip(request, env) {
  let body; try { body = await request.json(); } catch { return cors('Bad JSON', 400); }
  const sess = await getSession(env, body.token);
  if (!sess) return json({ error: 'auth' });

  const week = Math.min(Math.max(parseInt(body.week, 10) || 1, 1), PLAN_WEEKS);
  const picked = await pickTip(env, sess.id, week);
  if (!picked) return json({ tip: '' });
  const p = PLAN[week - 1];
  return json({
    tip: picked.tip,
    cat: picked.cat,
    catRu: CAT_RU[picked.cat] || picked.cat,
    onTopic: picked.onTopic,
    chapter: p ? { n: p.ch, title: p.cht, page: p.pg } : null,
  });
}


/* ───────────────────── Напоминание о бесплатном замере ─────────────────────
   Замер раз в 30 дней открыт всем, кто платил (см. PROG_FREE_COOLDOWN), но сам по себе
   он невидим: человек прочитал о нём в момент покупки, когда думал о другом, и через
   месяц не вспомнит. Напоминание и есть вся ценность механики — без него замер лежит
   мёртвым грузом.

   Список `tracklist` — [{ id, due, n }]:
     id  — tgid; due — когда напомнить; n — сколько напоминаний отправлено подряд.
   Держим ОДНИМ значением, а не ключом на человека: крон ходит раз в час, и 700 отдельных
   чтений каждый час — это впустую сожжённая квота KV. Здесь одно чтение на весь прогон.

   Правила, чтобы это не превратилось в спам:
     • владельцам гайда не шлём вовсе — у них своя еженедельная рассылка;
     • не больше TRACK_REMIND_MAX писем подряд: не вернулся дважды — значит не вернётся;
     • только дневные часы по Москве;
     • после замера счётчик обнуляется, и цикл начинается заново.
   ------------------------------------------------------------------------- */
const TRACK_REMIND_MAX      = 2;                 // писем подряд, пока человек не вернулся
const TRACK_REMIND_PER_RUN  = 40;                // за один прогон крона
const TRACK_HOUR_FROM       = 11;                // по Москве
const TRACK_HOUR_TO         = 21;

async function trackList(env) { return getList(env, 'tracklist'); }

// Поставить человека в очередь напоминаний (первая покупка) или сдвинуть срок (после замера).
// Владельцев гайда не держим вовсе: у них своя рассылка, и два письма о замере подряд —
// это уже навязчивость.
async function trackTouch(env, tgid, { remove = false } = {}) {
  const id = String(tgid);
  const list = await trackList(env);
  const i = list.findIndex((x) => String(x.id) === id);
  if (remove) {
    if (i < 0) return;
    list.splice(i, 1);
  } else {
    const due = Date.now() + PROG_FREE_COOLDOWN;
    if (i >= 0) list[i] = { id, due, n: 0 };
    else list.push({ id, due, n: 0 });
  }
  await putList(env, 'tracklist', list.slice(-5000));
}

// Разовое наполнение списка теми, кто купил ДО появления механики. Идёт страницами и
// запоминает курсор: ключей тысячи, за один прогон крона всё не перебрать.
async function trackSeed(env) {
  if (await env.RATE_LIMIT.get('tracklistSeeded')) return;
  const list = await trackList(env);
  const known = new Set(list.map((x) => String(x.id)));
  let cursor = (await env.RATE_LIMIT.get('tracklistCursor')) || undefined;
  for (let page = 0; page < 5; page++) {
    const r = await env.RATE_LIMIT.list({ prefix: 'everBought:', cursor, limit: 1000 });
    for (const k of r.keys) {
      const id = k.name.slice('everBought:'.length);
      if (!id || known.has(id)) continue;
      known.add(id);
      // Купившим давно напоминаем не прямо сейчас, а в ближайшие сутки вразбивку:
      // 700 писем одной пачкой — это и лимиты Telegram, и выглядит как рассылка-спам.
      list.push({ id, due: Date.now() + Math.floor(Math.random() * 24 * 3600e3), n: 0 });
    }
    cursor = r.cursor;
    if (r.list_complete) {
      await env.RATE_LIMIT.put('tracklistSeeded', '1');
      await env.RATE_LIMIT.delete('tracklistCursor');
      await putList(env, 'tracklist', list.slice(-5000));
      console.log('tracklist seeded', JSON.stringify({ total: list.length }));
      return;
    }
  }
  if (cursor) await env.RATE_LIMIT.put('tracklistCursor', cursor);
  await putList(env, 'tracklist', list.slice(-5000));
}

async function trackCron(env) {
  await trackSeed(env);
  // Московский час: у Cloudflare время UTC, а писать человеку в 4 утра нельзя.
  const hourMsk = (new Date().getUTCHours() + 3) % 24;
  if (hourMsk < TRACK_HOUR_FROM || hourMsk >= TRACK_HOUR_TO) return;

  const list = await trackList(env);
  const now = Date.now();
  let sent = 0, changed = false;

  for (const row of list) {
    if (sent >= TRACK_REMIND_PER_RUN) break;
    if (!row || row.due > now) continue;
    if ((row.n || 0) >= TRACK_REMIND_MAX) continue;

    const tgid = row.id;
    // Купил гайд после того, как попал в список — у него своя рассылка.
    if ((await env.RATE_LIMIT.get(`guide:${tgid}`)) === '1') { row.n = TRACK_REMIND_MAX; changed = true; continue; }
    // Отказался от писем — это касается всех рассылок, а не только той, где он нажал.
    if (await env.RATE_LIMIT.get(`nomail:${tgid}`)) { row.n = TRACK_REMIND_MAX; changed = true; continue; }

    // Уже сделал замер сам — двигаем срок и молчим.
    const plist = await progList(env, tgid);
    const last = plist[plist.length - 1];
    if (last && now - last.t < PROG_FREE_COOLDOWN) {
      row.due = last.t + PROG_FREE_COOLDOWN; row.n = 0; changed = true; continue;
    }

    const L = await userLang(env, tgid);
    const b = BL[L] || BL.en;
    // Личный совет из его же разбора, если он когда-то делал замер. Общая фраза, если нет:
    // выдумывать «твою слабую зону» без данных нельзя, это ровно то, за что нам не верят.
    let tips = {};
    try { tips = JSON.parse(await env.RATE_LIMIT.get(`tips:${tgid}`) || '{}'); } catch {}
    const firstTip = Object.values(tips).flat().filter(Boolean)[0] || '';
    const text = last ? b.remindAgain(firstTip) : b.remindFirst(firstTip);

    const r = await tgApi(env, 'sendMessage', {
      chat_id: tgid, parse_mode: 'HTML', text,
      reply_markup: { inline_keyboard: [[{ text: b.remindBtn, url: 'https://facerate.ru/?utm_source=telegram&utm_medium=reminder#progress' }]] },
    }).catch(() => ({ ok: false }));

    // Бот заблокирован или чат удалён — больше не пытаемся.
    if (!r.ok && /blocked|chat not found|deactivated/i.test(r.description || '')) {
      row.n = TRACK_REMIND_MAX; changed = true; continue;
    }
    row.n = (row.n || 0) + 1;
    row.due = now + PROG_FREE_COOLDOWN;
    changed = true;
    sent++;
  }
  if (changed) await putList(env, 'tracklist', list);
  if (sent) console.log('track reminders', JSON.stringify({ sent, hourMsk }));
}

/* ───────────────────── Дожим после бесплатного разбора ─────────────────────
   Около 800 человек в неделю делают бесплатный разбор и уходят (ключи qw: за неделю
   против 85 покупок). Это и есть аудитория: 87% покупок случаются в первый час, значит
   те, кто не купил сразу, без письма не вернутся вообще.

   Зацепка — не скидка, а его собственный недоделанный отчёт: в бесплатном видно
   2 категории из 6, остальные четыре и все рекомендации закрыты.

   Письмо 1 (через сутки) — про закрытые категории.
   Письмо 2 (через трое суток) — другой механизм, а не то же самое громче: дуэль
   (единственное, что тянет за собой второго человека) плюс скидка.

   Жёстко: не больше ДВУХ писем за всю жизнь, кнопка «не писать» в каждом, остановка
   при покупке, дневные часы. Это непрошеная рассылка, и если люди начнут жать «спам»,
   Telegram ограничит бота — а через него идут все деньги.
   ------------------------------------------------------------------------- */
const WB_FIRST_AFTER   = 24 * 3600e3;       // первое письмо — через сутки
const WB_SECOND_AFTER  = 2 * 24 * 3600e3;   // второе — ещё через двое (итого третий день)
const WB_MAX           = 2;                 // писем за всю жизнь
const WB_PER_RUN       = 60;                // за один прогон крона
const WB_DISCOUNT_PCT  = 25;                // скидка во втором письме

// Строка про цену для писем. Считается из PACKS и SALE_ENDS_AT, а не пишется в тексте
// руками: акция кончается, а рассылка продолжает уходить — и начинает врать о цене.
function priceLine(L) {
  const p = PACKS.p1;
  const sale = saleActive() && p.oldRub > p.rub;
  const d = new Date(SALE_ENDS_AT);
  const day = d.toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long' });
  if (L === 'ru') {
    return sale
      ? `Открыть целиком — ${p.rub} ₽ до ${day}, потом ${p.oldRub}.`
      : `Открыть целиком — ${p.rub} ₽.`;
  }
  const dayEn = d.toLocaleDateString('en-GB', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long' });
  return sale
    ? `Opening the full report costs ${p.rub} RUB until ${dayEn}, then ${p.oldRub}.`
    : `Opening the full report costs ${p.rub} RUB.`;
}

async function wbList(env) { return getList(env, 'wblist'); }

// Поставить в очередь после бесплатного разбора. Повторный бесплатный разбор срок НЕ
// двигает: иначе человек, заходящий раз в неделю, не получит письмо никогда.
async function wbEnqueue(env, tgid) {
  const id = String(tgid);
  if (await env.RATE_LIMIT.get(`nomail:${id}`)) return;
  const list = await wbList(env);
  if (list.some((x) => String(x.id) === id)) return;
  list.push({ id, due: Date.now() + WB_FIRST_AFTER, n: 0 });
  await putList(env, 'wblist', list.slice(-20000));
}

async function wbDrop(env, tgid) {
  const id = String(tgid);
  const list = await wbList(env);
  const next = list.filter((x) => String(x.id) !== id);
  if (next.length !== list.length) await putList(env, 'wblist', next);
}

async function winbackCron(env) {
  const hourMsk = (new Date().getUTCHours() + 3) % 24;
  if (hourMsk < TRACK_HOUR_FROM || hourMsk >= TRACK_HOUR_TO) return;

  const list = await wbList(env);
  const now = Date.now();
  let sent = 0, changed = false;

  for (const row of list) {
    if (sent >= WB_PER_RUN) break;
    if (!row || row.due > now || (row.n || 0) >= WB_MAX) continue;
    const tgid = row.id;

    // Купил — дожимать больше нечего.
    if (await env.RATE_LIMIT.get(`everBought:${tgid}`)) { row.n = WB_MAX; changed = true; continue; }
    if (await env.RATE_LIMIT.get(`nomail:${tgid}`)) { row.n = WB_MAX; changed = true; continue; }

    const L = await userLang(env, tgid);
    const b = BL[L] || BL.en;
    const first = (row.n || 0) === 0;

    let text, kb;
    if (first) {
      text = b.wbFirst(priceLine(L));
      kb = [[{ text: b.wbFirstBtn, url: 'https://facerate.ru/?utm_source=telegram&utm_medium=winback#analyze' }]];
    } else {
      // Скидку ставим только если своей нет или она меньше: перебивать более щедрую
      // (рефералка, промокод) нельзя.
      const pd = parseInt(await env.RATE_LIMIT.get(`pendingDiscount:${tgid}`) || '0', 10);
      const pct = Math.max(pd, WB_DISCOUNT_PCT);
      if (pd < WB_DISCOUNT_PCT) {
        await env.RATE_LIMIT.put(`pendingDiscount:${tgid}`, String(WB_DISCOUNT_PCT), { expirationTtl: 3 * 24 * 3600 });
      }
      text = b.wbSecond(pct);
      kb = [[{ text: b.wbSecondBtn, url: 'https://facerate.ru/?utm_source=telegram&utm_medium=winback#compare' }]];
    }
    kb.push([{ text: b.wbStop, callback_data: 'nomail' }]);

    const r = await tgApi(env, 'sendMessage', {
      chat_id: tgid, parse_mode: 'HTML', text,
      reply_markup: { inline_keyboard: kb },
      link_preview_options: { is_disabled: true },
    }).catch(() => ({ ok: false }));

    if (!r.ok && /blocked|chat not found|deactivated/i.test(r.description || '')) {
      row.n = WB_MAX; changed = true; continue;
    }
    row.n = (row.n || 0) + 1;
    row.due = now + WB_SECOND_AFTER;
    changed = true;
    sent++;
  }
  // Отработавших выбрасываем: список иначе растёт бесконечно и его становится дорого читать.
  const left = list.filter((x) => (x.n || 0) < WB_MAX);
  if (changed || left.length !== list.length) await putList(env, 'wblist', left);
  if (sent) console.log('winback', JSON.stringify({ sent, hourMsk }));
}

/* ============================================================================
   [10] РАССЫЛКА БОТА · план недели и напоминание о замере
   ----------------------------------------------------------------------------
   Крон уже стоит раз в час ([triggers] в wrangler.toml), новый не нужен.
   В scheduled() добавить:  ctx.waitUntil(progressCron(env));
   ========================================================================= */

// Список активных участников ведения. Пишется при покупке гайда.
//   guidelist  → JSON [tgid, ...]
async function guideMembers(env) {
  try { return JSON.parse(await env.RATE_LIMIT.get('guidelist') || '[]'); }
  catch { return []; }
}
// вызывать в grantPack ветке guide:
//   const gl = await guideMembers(env);
//   if (!gl.includes(tgid)) { gl.push(tgid); await env.RATE_LIMIT.put('guidelist', JSON.stringify(gl)); }

// Тексты плана - 13 недель. Задание + зачем + как понять, что сделано.
const PLAN = [
  { t:'Сон и вода',            task:'Фиксированное время отбоя, 7–9 часов, 2–2.5 л воды равномерно за день.', why:'Отёк уходит быстрее всего остального - результат виден за 3–5 дней.', check:'Пять ночей подряд лёг в одно время (±30 мин).', ch:'04', cht:'Сон, вода, соль, алкоголь', pg:'10' },
  { t:'Кожа: базовая рутина',  task:'Очищение утром и вечером, увлажнение, SPF 30+ каждое утро. Активы пока не трогаем.', why:'Без базы активы не работают, а сожжённый барьер делает кожу хуже, чем было.', check:'SPF нанесён 7 дней из 7.', ch:'02', cht:'Кожа: фундамент всего', pg:'5' },
  { t:'Питание',               task:'Посчитать норму калорий, дефицит 300–500 ккал, белок 1.6–2 г/кг. Убрать алкоголь.', why:'Процент жира - главный рычаг для челюсти и скул.', check:'Взвесился в один и тот же день недели, утром.', ch:'03', cht:'Процент жира и лицо', pg:'8' },
  { t:'Груминг',               task:'Стрижка у хорошего мастера с 3–4 референсами. Брови. Триммер. Записаться на гигиену.', why:'Самая быстрая отдача: восприятие меняется за один визит.', check:'Стрижка сделана, референсы показаны мастеру.', ch:'05', cht:'Груминг: волосы, борода, брови', pg:'11' },
  { t:'Первый актив',          task:'Ниацинамид или ретинол 2 раза в неделю, только на ночь.', why:'Кожа обновляется за 28 дней - раньше оценивать бессмысленно.', check:'Ни одного вечера с двумя активами сразу.', ch:'02', cht:'Кожа: активы', pg:'7' },
  { t:'Силовые',               task:'3 тренировки в неделю, акцент на плечи и спину. Плюс 8–10 тыс. шагов.', why:'Сохраняет мышцы в дефиците и расширяет силуэт.', check:'3 тренировки и в среднем 8 тыс. шагов.', ch:'08', cht:'Тело и одежда', pg:'15' },
  { t:'Осанка',                task:'Chin tuck ежедневно, растяжка грудных, монитор на уровень глаз.', why:'Поза вперёд головой прячет челюсть и укорачивает шею.', check:'Chin tuck 3 подхода в день, 5 дней из 7.', ch:'07', cht:'Осанка, шея, линия челюсти', pg:'14' },
  { t:'Контрольная точка',     task:'Замер в тех же условиях. Сравнить с точкой отсчёта.', why:'Здесь обычно кажется, что ничего не изменилось - а сравнение показывает обратное.', check:'Замер сделан.', ch:'09', cht:'Фотогеничность', pg:'16' },
  { t:'Гардероб',              task:'Убрать всё не по размеру. Собрать базу из 8–10 однотонных вещей.', why:'Посадка вещей влияет сильнее большинства деталей лица.', check:'В шкафу не осталось вещей не по размеру.', ch:'08', cht:'Тело и одежда', pg:'15' },
  { t:'Второй актив',          task:'Если кожа приняла первый - добавить кислоту в другие дни. При раздражении откатиться.', why:'Наслаивать активы можно только по одному и только на спокойной коже.', check:'Нет покраснения третий день подряд.', ch:'02', cht:'Кожа: активы', pg:'7' },
  { t:'Фото-навык',            task:'Отработать ракурсы из главы 09. Найти рабочий угол и свет.', why:'Половина «плохой внешности на фото» - это оптика и свет.', check:'Серия из 20+ кадров, выбран рабочий ракурс.', ch:'09', cht:'Фотогеничность', pg:'16' },
  { t:'Долгосрочное',          task:'Консультация ортодонта при вопросах к прикусу. Дерматолог, если акне не ушло.', why:'Через 90 дней есть режим, в который такие истории встраиваются.', check:'Записан хотя бы на одну консультацию.', ch:'06', cht:'Зубы и улыбка', pg:'13' },
  { t:'Финальный замер',       task:'Замер в тех же условиях. Сравнение всех точек.', why:'Сравнение с собой в день 0 - единственная честная метрика.', check:'Все точки сравнены.', ch:'12', cht:'План на 90 дней', pg:'20' },
];

async function progressCron(env) {
  const members = await guideMembers(env);
  const now = Date.now();

  for (const tgid of members) {
    try {
      // ── 1. Задание недели: раз в 7 дней от момента покупки ──
      const startedAt = parseInt(await env.RATE_LIMIT.get(`gstart:${tgid}`) || '0', 10);
      if (startedAt) {
        const weekNow = Math.min(Math.floor((now - startedAt) / (7 * 864e5)) + 1, PLAN_WEEKS);
        const weekSent = parseInt(await env.RATE_LIMIT.get(`wsent:${tgid}`) || '0', 10);
        if (weekNow > weekSent) {
          const p = PLAN[weekNow - 1];
          const picked = await pickTip(env, tgid, weekNow);
          const tip = picked
            ? (picked.onTopic
                ? `\n\n<b>Лично тебе - из твоего анализа:</b>\n${picked.tip}`
                : `\n\n<b>Твоё слабое место сейчас (${CAT_RU[picked.cat] || picked.cat}):</b>\n${picked.tip}`)
            : '';
          await tgApi(env, 'sendMessage', {
            chat_id: tgid, parse_mode: 'HTML',
            text: `<b>Неделя ${weekNow} из ${PLAN_WEEKS} · ${p.t}</b>\n\n`
                + `<b>Задание.</b> ${p.task}\n\n`
                + `<b>Зачем.</b> ${p.why}\n\n`
                + `<b>Как понять, что сделано.</b> ${p.check}${tip}\n\n`
                + `📕 Подробно в гайде: глава ${p.ch} «${p.cht}», стр. ${p.pg}.\n`
                + `Весь план и разбор параметров - на facerate.ru, вкладка «Ведение».`,
          }).catch(() => {});
          await env.RATE_LIMIT.put(`wsent:${tgid}`, String(weekNow));
          await env.RATE_LIMIT.put(`planw:${tgid}`, String(weekNow));
          await env.RATE_LIMIT.put(`wask:${tgid}`, '0');   // на эту неделю ещё не спрашивали
        }
      }

      // ── 1b. Опрос в конце недели: сделал или нет ──
      // Спрашиваем на 6-й день, чтобы человек ещё успел дожать, а мы узнали,
      // что он отвалился, до того как он молча исчезнет.
      if (startedAt) {
        const weekNow = Math.min(Math.floor((now - startedAt) / (7 * 864e5)) + 1, PLAN_WEEKS);
        const dayInWeek = Math.floor(((now - startedAt) % (7 * 864e5)) / 864e5);
        const asked = (await env.RATE_LIMIT.get(`wask:${tgid}`)) === '1';
        if (!asked && dayInWeek >= 5 && weekNow <= PLAN_WEEKS) {
          const streak = parseInt(await env.RATE_LIMIT.get(`streak:${tgid}`) || '0', 10);
          await tgApi(env, 'sendMessage', {
            chat_id: tgid, parse_mode: 'HTML',
            text: `Неделя ${weekNow} подходит к концу. Справился с заданием?`
                + (streak > 1 ? `\n\nСейчас серия: ${streak} ${plural(streak, 'неделя', 'недели', 'недель')} подряд.` : ''),
            reply_markup: { inline_keyboard: [[
              { text: '✅ Сделал', callback_data: `wk:1:${weekNow}` },
              { text: '✗ Не вышло', callback_data: `wk:0:${weekNow}` },
            ]] },
          }).catch(() => {});
          await env.RATE_LIMIT.put(`wask:${tgid}`, '1');
        }
      }

      // ── 2. Напоминание о замере: когда прошли 10 дней ──
      const list = await progList(env, tgid);
      const last = list[list.length - 1];
      const since = last ? now - last.t : (startedAt ? now - startedAt : 0);
      if (since >= PROG_COOLDOWN) {
        const remKey = `prem:${tgid}`;
        const lastRem = parseInt(await env.RATE_LIMIT.get(remKey) || '0', 10);
        // не чаще раза в 3 дня, чтобы не превратиться в спам
        if (now - lastRem > 3 * 864e5) {
          await tgApi(env, 'sendMessage', {
            chat_id: tgid, parse_mode: 'HTML',
            text: last
              ? `📸 <b>Пора на замер</b>\n\nС прошлого прошло ${Math.floor(since / 864e5)} дней - можно снимать.\n\n`
                + `Главное: тот же свет, та же дистанция, то же время суток. Иначе сравнишь не себя, а освещение.\n\n`
                + `facerate.ru → «Ведение» → «Сделать замер»`
              : `📸 <b>Сделай точку отсчёта</b>\n\nБез неё через 90 дней не с чем будет сравнивать - к своему лицу глаз привыкает моментально.\n\n`
                + `facerate.ru → «Ведение» → «Сделать замер»`,
          }).catch(() => {});
          await env.RATE_LIMIT.put(remKey, String(now));
        }
      }
    } catch { /* один сломанный юзер не должен рушить рассылку остальным */ }
  }
}



// Checkout v2. Acquisition can be disabled independently of outstanding invoices.
function checkoutV2(env) {
  return !!env.CHECKOUT_DB && env.CHECKOUT_V2 === 'on' && !['on','followup'].includes(env.PRICE_TEST_V1);
}
function upSQL(env,sql,...args){return env.CHECKOUT_DB.prepare(sql).bind(...args)}
async function upBalance(env,id){
  if(!env.CHECKOUT_DB)return 0;
  return (await upSQL(env,'SELECT SUM(remaining) AS n FROM fr_upgrade WHERE owner=?',String(id)).first())?.n||0;
}
async function upSpend(env,id,n){
  if(!n)return;
  // A merged guest may own two partial packs. Debit in a single SQL statement.
  const result=await upSQL(env,`WITH eligible AS MATERIALIZED (
    SELECT id,remaining,SUM(remaining) OVER(ORDER BY settled,id) AS running,
    SUM(remaining) OVER() AS total FROM fr_upgrade WHERE owner=? AND remaining>0
  ) UPDATE fr_upgrade SET remaining=(SELECT MAX(0,running-?) FROM eligible WHERE eligible.id=fr_upgrade.id)
    WHERE id IN (SELECT id FROM eligible WHERE running-remaining<? AND total>=?) RETURNING id`,String(id),n,n,n).all();
  if(!result.results.length)throw Error('Upgrade balance changed');
}
async function upSource(env,user,origin,paid,currency){
  if(!checkoutV2(env)||!origin||!['RUB','XTR'].includes(currency)||!Number.isSafeInteger(paid)||paid<=0)return;
  const method=currency==='XTR'?'stars':'rub';
  const quoted=invoiceAmount(PACKS.p5,method,(await creditQuote(env,user)).creditPct.p5);
  // Старый счёт на 63 может быть оплачен уже после окончания его таймера.
  const five=paid===63 ? Math.min(119,quoted) : quoted;
  await upSQL(env,'INSERT OR IGNORE INTO fr_upgrade(id,owner,origin,paid,five,currency,created) VALUES(?,?,?,?,?,?,?)',
   crypto.randomUUID(),String(user),currency+':'+origin,paid,five,currency,Date.now()).run();
}
async function upConsume(env,q,fresh){
  if(!checkoutV2(env)||!fresh)return;
  // Consume the source on the first paid use, including non-report uses.
  const ids=await upSQL(env,`UPDATE fr_upgrade SET used=? WHERE id IN
    (SELECT id FROM fr_upgrade WHERE owner=? AND used IS NULL ORDER BY created,id LIMIT ?) RETURNING id`,
    Date.now(),String(q.tgid),q.cost||1).all();
  if(q.kind==='report'&&fresh===1&&ids.results.length===1)return ids.results[0].id;
}
async function upInfo(env,user,id,open=false){
  if(!env.CHECKOUT_DB||typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id))return null;
  const owner=String(user),now=Date.now();
  // Зафиксировать исходную цену при первом открытии. Бонус за первую
  // покупку остаётся для отдельного заказа. Уже открытые офферы не меняем.
  if(open&&checkoutV2(env))await upSQL(env,`UPDATE fr_upgrade SET opened=?,
    due=CASE WHEN paid=69 AND five=149 THEN five-paid ELSE due END
    WHERE owner=? AND id=? AND used IS NOT NULL AND opened IS NULL AND method IS NULL`,now,owner,id).run();
  const r=await upSQL(env,'SELECT * FROM fr_upgrade WHERE owner=? AND id=? AND used IS NOT NULL',owner,id).first();
  if(!r)return null;
  if(r.payment)return {id,state:'paid'};
  if(r.method&&!r.link&&r.started<now-90000){
    await upSQL(env,'UPDATE fr_upgrade SET method=NULL WHERE id=? AND link IS NULL AND started=?',id,r.started).run();
    return upInfo(env,user,id);
  }
  if(r.method)return {id,state:'pending',link:r.link,due:r.due,currency:r.currency,method:r.method};
  if(!checkoutV2(env)||!r.opened||now>=r.opened+600000)return null;
  const k=env.RATE_LIMIT;
  if(+await k.get('credits:'+user)>0||+await k.get('unlim:'+user)>now||+await k.get('pro:'+user)>0||await upBalance(env,user))return null;
  const stars=r.currency==='XTR';
  if(stars?isGuestId(user):(!lavaConfigured(env)||!lavaOfferIds(env).p5))return null;
  const total=r.due!=null ? r.paid+r.due : Math.min(r.five,invoiceAmount(PACKS.p5,stars?'stars':'rub',(await creditQuote(env,user)).creditPct.p5));
  const due=total-r.paid;
  if(due<(stars?1:LAVA_MIN_RUB))return null;
  return {id,state:'available',currency:r.currency,paid:r.paid,total,due,until:r.opened+600000,methods:stars?['stars']:['rub','sbp']};
}
async function upgradeRoute(request,env){
  const b=await request.json(),session=await getSession(env,b.token);
  if(!session)return json({error:'auth'});
  const user=session.id,id=b.id,m=b.method;
  const read=()=>upInfo(env,user,id);
  const respond=offer=>json({offer,serverNow:Date.now()});
  const q=await upInfo(env,user,id,b.action==='open');
  if(b.action!=='buy'||!q||q.state!=='available')return respond(q);
  if(!q.methods.includes(m)||b.expectedAmount!==q.due)return respond(q);
  const started=Date.now();
  const lock=await upSQL(env,'UPDATE fr_upgrade SET method=?,due=?,started=? WHERE id=? AND owner=? AND method IS NULL AND opened>? RETURNING id',m,q.due,started,id,String(user),Date.now()-600000).first();
  if(!lock)return respond(await read());
  const stars=m==='stars',title=b.lang==='en'?'FaceRate · 4 more analyses':'FaceRate · ещё 4 анализа';
  const r=stars?await tgApi(env,'createInvoiceLink',{title,description:title,currency:'XTR',payload:JSON.stringify({up5:id}),prices:[{label:title,amount:q.due}]}):
    await createLavaInvoice(env,user,'p5',b.lang,0,m==='sbp',{id,amount:q.due});
  const link=stars?r.result:r.link;
  if(!r.ok||!link||!/^https:\/\//.test(link)){
    // No payment URL was delivered. A retry is safe for a rejected request.
    await upSQL(env,'UPDATE fr_upgrade SET method=NULL WHERE id=? AND payment IS NULL AND link IS NULL AND started=?',id,started).run();
    return json({error:'invoice'});
  }
  await upSQL(env,'UPDATE fr_upgrade SET link=?,contract=? WHERE id=? AND started=? AND method=?',link,r.contract||null,id,started,m).run();
  return respond(await read());
}
async function upSettle(env,id,charge,currency,amount,actor){
  if(!env.CHECKOUT_DB||!charge||typeof id!=='string'||!Number.isSafeInteger(amount)||amount<=0)return false;
  const r=await upSQL(env,`UPDATE fr_upgrade SET payment=?,settled=?,remaining=4
    WHERE id=? AND currency=? AND due=? AND payment IS NULL AND link IS NOT NULL
    AND ((method='stars' AND owner=? AND currency='XTR') OR
         (method IN ('rub','sbp') AND contract=? AND currency='RUB')) RETURNING *`,
    currency+':'+charge,Date.now(),id,currency,amount,String(actor),String(charge)).first();
  if(!r)return false;
  await recordOrder(env,{tgid:r.owner,pack:'upgrade5',checkoutMethod:r.method,method:currency==='XTR'?'stars':'card',amount,currency,username:'',name:''})
   .catch(()=>console.warn('upgrade order log failed',id));
  return true;
}
