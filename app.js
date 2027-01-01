// На localhost можно перенаправить запросы на свой воркер:
//   localStorage.setItem('fmWorker', 'https://<адрес из wrangler dev>')
// На боевом домене подмена игнорируется.
const WORKER_URL = (location.hostname === "localhost" || location.hostname === "127.0.0.1")
  && localStorage.getItem("fmWorker") || "https://api.facerate.online";

// Просим воркер запинить провайдера. Без этого OpenRouter отдаёт одинаковые запросы
// разным бэкендам, и одно фото возвращало разные тиры: 4.8 / 5.6 / 6.5 на пяти прогонах
// против 5.1-5.2 с пином. Флаг остался отдельным, чтобы старый закэшированный app.js
// у кого-то на руках вёл себя ровно как раньше, а не непредсказуемо.
const STABLE_SCORE = true;

// MediaPipe Face Mesh connection groups
const FACE_OVAL  = [[10,338],[338,297],[297,332],[332,284],[284,251],[251,389],[389,356],[356,454],[454,323],[323,361],[361,288],[288,397],[397,365],[365,379],[379,378],[378,400],[400,377],[377,152],[152,148],[148,176],[176,149],[149,150],[150,136],[136,172],[172,58],[58,132],[132,93],[93,234],[234,127],[127,162],[162,21],[21,54],[54,103],[103,67],[67,109],[109,10]];
const LEFT_EYE   = [[263,249],[249,390],[390,373],[373,374],[374,380],[380,381],[381,382],[382,362],[362,398],[398,384],[384,385],[385,386],[386,387],[387,388],[388,466],[466,263]];
const RIGHT_EYE  = [[33,7],[7,163],[163,144],[144,145],[145,153],[153,154],[154,155],[155,133],[133,173],[173,157],[157,158],[158,159],[159,160],[160,161],[161,246],[246,33]];
const LEFT_BROW  = [[276,283],[283,282],[282,295],[295,285],[300,293],[293,334],[334,296],[296,336]];
const RIGHT_BROW = [[46,53],[53,52],[52,65],[65,55],[70,63],[63,105],[105,66],[66,107]];
const LIPS       = [[61,185],[185,40],[40,39],[39,37],[37,0],[0,267],[267,269],[269,270],[270,409],[409,291],[291,375],[375,321],[321,405],[405,314],[314,17],[17,84],[84,181],[181,91],[91,146],[146,61]];
const NOSE       = [[168,6],[6,197],[197,195],[195,5],[5,4],[4,1],[1,2],[2,98],[98,97]];

const MESH_GROUPS = [
  { conns: FACE_OVAL,  alpha: 0.65, lw: 1.2 },
  { conns: LEFT_EYE,  alpha: 0.75, lw: 0.9 },
  { conns: RIGHT_EYE, alpha: 0.75, lw: 0.9 },
  { conns: LEFT_BROW, alpha: 0.60, lw: 0.8 },
  { conns: RIGHT_BROW,alpha: 0.60, lw: 0.8 },
  { conns: LIPS,      alpha: 0.65, lw: 0.9 },
  { conns: NOSE,      alpha: 0.55, lw: 0.7 },
];

const FACTS = [
  "Встань лицом к окну. Ровный свет поможет избежать резких теней.",
  "Держи голову прямо. Даже небольшой наклон меняет видимый угол глаз.",
  "Отойди от камеры и используй таймер. Селфи с близкого расстояния искажает пропорции."
];

const AI_PHASES = [
  "INITIALIZING NEURAL SCAN",
  "DETECTING FACE GEOMETRY",
  "COMPUTING SYMMETRY MATRIX",
  "EVALUATING CANTHAL TILT",
  "ANALYZING MAXILLARY PROJECTION",
  "MEASURING GONIAL VECTORS",
  "CROSS-REFERENCING GOLDEN RATIO",
  "ASSESSING SKIN PHENOTYPE",
  "CALCULATING PSL COEFFICIENTS",
  "MAPPING BIZYGOMATIC RATIO",
  "GENERATING LOOKSMAX REPORT",
];

const HUD_TOKENS = [
  "LM:478","SYM:0.918","fWHR:1.847","CANT:+2.1deg","NPC:0.726",
  "CBR:1.314","IPD:63.2mm","PSL:pending","GAN:124.3deg","NLA:91deg",
  "MSR:0.974","malar+","0xF2A4B1","0xA3C788","0xD1B9","0x8E2F4C",
];

/* ═══════════════════  i18n: английский по умолчанию, RU опционально  ═══════════════════ */
// Логотип Telegram (Simple Icons, CC0): круг с самолётиком, цвет — currentColor.
var TG_IC = '<svg class="tg-ic" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>';
var I18N = {
  en: {
    begin: "START ANALYSIS",
    menuTitle: "Menu",
    tHistory: "Score history", tHistorySub: "Your past results",
    tProgress: "Coaching", tProgressSub: "Progress checks and plan",
    tPro: "Pro reports", tProSub: "Saved on this device", proOpenSaved: "Open",
    proEmpty: "No Pro reports yet. Once you open one, it is saved here so you can come back to it.",
    proLocal: "Pro reports are stored only in this browser. Clearing site data or switching devices removes them, so download the PDF if you want to keep one.",
    tGlossary: "Looksmax glossary", tGlossarySub: "Terms explained simply",
    tArticles: "Terms & articles", tArticlesSub: "PSL, fWHR, canthal tilt",
    tHow: "How it works", tHowSub: "Geometry + AI",
    tFeedback: "Feedback", tFeedbackSub: "Ideas & requests",
    goAnalysis: "Go to analysis",
    back: "← Back",
    front: "FRONT", profile: "PROFILE", required: "required", optional: "optional",
    frontTitle: "Frontal photo", frontHint: "Face straight · Even lighting",
    sideTitle: "Profile photo", sideHint: "For accurate jawline scoring", sideHint2: "↑ analysis accuracy",
    chooseFile: "Choose file", addFile: "Add",
    analyze: "ANALYZE",
    tone: "🔞 Savage mode — brutal roast, no sugar-coating",
    accLoTitle: "Log in with Telegram",
    accLoSub: "Subscribe to the <a href='https://t.me/wwwfacerateru' target='_blank' rel='noopener'>channel</a> = 1 free analysis per week",
    lastLabel: "LAST RESULT", lastCta: "Open report →",
    toMenu: "← Menu", reset: "Upload another",
    scanning: "Scanning face geometry…",
    scoreEyebrow: "OVERALL SCORE · PSL RATING",
    recsEyebrow: "LOOKSMAXXING RECOMMENDATIONS",
    pilEyebrow: "THE FOUR PILLARS", pilHarm: "Harmony", pilAng: "Angularity", pilDim: "Dimorphism", pilMisc: "Features (misc)",
    pilNote: "Your PSL is built from these four: harmony 32%, angularity 20%, dimorphism 20%, features 28%. 50% harmony is an average face.",
    pilLocked: "in the full report",
    catHarmony: "Harmony", catAngularity: "Jawline / Cheekbones", catDimorphism: "Masculinity",
    catSymmetry: "Symmetry", catEyes: "Eyes", catMouth: "Mouth / Lips", catNose: "Nose", catEars: "Ears",
    potEyebrow: "YOUR APPEARANCE, NOT YOUR PSL",
    potNow: "appearance now", potMax: "within reach",
    potNote: "Your PSL score is bone geometry and it does not move -- this is a separate number for how you look overall, on the same 0-8 scale. It rises from skin, hair and from losing facial puffiness, which is what makes the jaw and cheekbones read. No surgeon involved.",
    hudRoasting: "Rewriting in savage mode\u2026",
    toneInfoTitle: "What the savage mode changes",
    toneInfoBody: "Only the wording. The score, the tier and every category number are worked out by the same neutral analysis and do not move \u2014 we measured that and built it so on purpose. What changes is the voice: no courtesy compliments, no softening, jabs about features, haircut and style. The verdict is the same, the delivery is not. It takes a few seconds longer, because the report is rewritten in a second pass.",
    toneInfoClose: "Got it",
    potBtn: "Get the 90-day plan →",
    potBtnTz: "How to get to {max} — in the full report →", potTzNote: "Which features hold your score down and what to do about each one.",
    potBtnOwned: "Open coaching →",
    detailEyebrow: "DETAILED BREAKDOWN",
    pwEyebrow: "SCAN COMPLETE",
    lastReportEyebrow: "PREVIOUS REPORT",
    share: "Share result",
    partnerNudge: "Posting your score? Partner program: 30% of your followers' purchases →", tgCard: "📩 Send card to Telegram", tgCardSending: "Sending…", tgCardOk: "✅ Sent! Check your Telegram", tgCardErr: "Failed — try again",
    consentTitle: "Terms of Use",
    consentBody: "<p>By pressing “I agree” you confirm that:</p><ul>" +
      "<li>you are <b>18 or older</b>;</li>" +
      "<li>this service is <b>for entertainment</b>; its scores are a subjective AI heuristic, <b>not</b> medical, psychological or any professional diagnosis, and not objective truth;</li>" +
      "<li>face geometry is computed in your browser, but <b>the photo itself is sent</b> to a third-party AI service to generate the report; the service does not store photos after processing;</li>" +
      "<li>you upload <b>only your own image</b> or a photo of a person <b>who gave consent</b>; no photos of minors or third parties without consent;</li>" +
      "<li>you consent to processing of the uploaded image for these purposes and may stop using the service at any time;</li>" +
      "<li>you use the service at your own risk; <b>the administration is not liable</b> for your decisions or any consequences based on the results.</li></ul>" +
      "<p class='consent-full-link'><a href='terms-en.html' target='_blank' rel='noopener'>Full terms →</a><br/><a href='privacy-en.html' target='_blank' rel='noopener'>Privacy policy →</a></p>",
    consentCheck: "I have read and accept the terms",
    consentAccept: "I agree", consentDecline: "Cancel",
    tipsEyebrow: "FOR AN ACCURATE READING", tipsTitle: "How to take the photo",
    tipsGo: "Got it", tipsBack: "Back",
    tipsNote: "A bad angle will not ruin the whole report — some measurements will simply be marked as unreliable.",
    tipsList:
      "<li><b>Camera at eye level.</b> Shooting from above shortens the face, from below stretches it. That skews proportions more than the real difference between people.</li>" +
      "<li><b>Face the camera straight on.</b> A turned head mechanically lowers the symmetry score.</li>" +
      "<li><b>Keep 40-60 cm of distance.</b> Any closer and perspective distorts the nose and cheekbones.</li>" +
      "<li><b>Even, diffused light.</b> Hard shadows fake cheekbones and a jawline; backlight eats the features.</li>" +
      "<li><b>Nothing covering the face.</b> Hair off the forehead, no glasses, hat or mask.</li>" +
      "<li><b>Neutral expression, mouth closed.</b> A smile changes both the cheeks and the eyes.</li>" +
      "<li><b>No filters or beauty mode.</b> They edit exactly what we measure.</li>",
    footLegal: "<a href='terms-en.html' style='color:#888;text-decoration:none'>Terms of use</a>&nbsp;·&nbsp;<a href='privacy-en.html' style='color:#888;text-decoration:none'>Privacy policy</a>&nbsp;·&nbsp;<a href='partners.html' style='color:#888;text-decoration:none'>Partners</a>",
    // dynamic
    pwReady: "Your report is ready",
    pwLoginSub: "Log in with Telegram to unlock the result. One tap — no phone number, no password.",
    pwGeoNote: "These are proportions measured on your device, not a rating. Your PSL score and the full breakdown open next.",
    meshTitle: "Face mesh · 478 points",
    demoEyebrow: "Sample breakdown",
    demoTitle: "Here is what you get",
    demoL1: "Free once a week via Telegram: PSL score from 0 to 8, tier, two categories and measures on your 3D mesh",
    demoL1g: "Free once a week, no sign-up: PSL score from 0 to 8, tier, two categories and measures on your 3D mesh",
    demoL2: "Full report: all 8 categories, recommendations and 10 measures",
    demoNote: "The sample is MediaPipe's reference face model, an averaged synthetic face. Your photo is not stored.",
    demoCta: "Upload your photo",
    meshNote: "Drag to turn, pinch to zoom. The mesh is computed on your device; for the score the photo goes to the AI and is not stored.",
    pwGeoAbove: "above average", pwGeoNear: "near average", pwGeoBelow: "below average",
    pwLoginBtn: TG_IC + " Log in with Telegram",
    gpSub: "See it now with no sign-up, or get it free through Telegram.",
    gpPay: "See my score now",
    gpPayHint: "Card or SBP · no sign-up · full report straight away",
    gpFree: TG_IC + " Free via Telegram",
    gpFreeHint: "Log in and subscribe to the channel — 1 free analysis a week",
    paidLost: "Payment went through, but the page lost your photo. Upload it again: the report is paid from your balance and the Pro button waits at the end.",
    gpPayTitle: "Pick a package",
    gpPaySub: "1 analysis = PSL score, tier, all 8 categories and tips for this photo, right after payment. No sign-up: the report stays in this browser.",
    pwTrust: "Card and SBP go through Lava.top. Paid but the report didn't open? Message @FaceRateSupport_bot and we'll credit it or refund you.",
    gpFreeShort: TG_IC + " Free via Telegram instead",
    guestName: "Guest", linkTg: TG_IC + " Link Telegram", chipGuest: "no Telegram",
    pwSubTitle: "Unlock your result for free",
    pwSubSub: "Subscribing to our channel gives you 1 free analysis every week.",
    pwSubBtn: TG_IC + " Subscribe to the channel",
    pwSubCheck: "I subscribed — show my result",
    pwPayTitle: "Free analysis used for this week",
    pwRepeat: "Taking them one by one? The 5-pack is {a} per report instead of {b}.",
    pwPaySub: "Pick a package — card, SBP or Telegram Stars on the next step. Or come back next week for a free one.",
    pwPaid: "I paid — show my result",
    payPending: "Payment is still processing, usually up to 3–4 minutes. We check by ourselves; the report will start as soon as it arrives.",
    tzUseBal: "Open with an analysis from your balance (left: {n})",
    pwChecking: "Checking…",
    packP1: "1 analysis", packP5: "5 analyses", perUnit: "per analysis", bestValue: "best value", packH1: "Hour unlimited", packD1: "Day unlimited", packM1: "Month unlimited", packGpdf: "Guide (PDF)",
    waitTg: "Waiting for Telegram…",
    waitTgHint: "Usually 10–30 sec, sometimes up to a minute — don't close this page",
    loginBtn: TG_IC + " Log in with Telegram",
    chipSub: "subscribe to channel → 1 free/week", chipFree: "free this week: ", chipCredits: "credits: ",
    chipUnlim: "👑 Unlimited until ",
    gateHint: "After subscribing, come back and press “Analyze” again.",
    invoiceCreating: "Creating invoice…", invoiceOpening: "Opening Telegram…", invoiceErr: "Error, try again", netErr: "Network unavailable",
    pwPickMethod: "Choose payment method", pwPickPack: "Choose a package",
    tzTitle: "Full report for this photo", tzWhat: "What unlocks:", tzCats: "6 more categories: masculinity, symmetry, eyes, mouth, nose, ears — each with a score and an explanation",
    tzRecs: "8–9 personal recommendations for your face", tzOpen: "Unlock report", tzFive: "5 reports", tzPer: "per report", tzOther: "Other plans →", proTitle: "Pro report", proFail: "Couldn't build the Pro report. Nothing was charged — try again in a minute.",
    tzAfter: "After payment the full report for this photo opens by itself — no need to upload again.", payStars: "⭐ Telegram Stars", payCard: "💳 Card (RUB)", paySbp: "📲 SBP (RUB)", payCrypto: "🪙 Crypto", pwBack: "← Back",
    teaserTitle: "Full report locked", teaserBody: "This free report shows only 2 of 8 categories. Unlock the full breakdown (masculinity, symmetry, eyes, mouth, nose, ears) plus personal recommendations.", teaserBtn: "Unlock full report",
    histEmpty: "No scores yet. Upload a photo — the result will be saved here.",
    histAvg: "Average score: ", histCount: " · analyses: ",
    howHtml: "<div class='how'>" +
      "<div class='how-hero'><img src='how-scan.jpg' alt='AI face landmark scanning' loading='lazy' /></div>" +
      "<p class='how-intro'>FaceRate turns one photo into a structured, numbers-first breakdown of your facial geometry — the same landmark math used in anthropometry and clinical photogrammetry, just automated and instant.</p>" +
      "<div class='how-steps'>" +
      "<div class='how-step'><div class='how-step-num'>1</div><div class='how-step-body'><h4>On-device face mapping</h4><p>478 facial landmarks are detected right in your browser via MediaPipe — cheekbone width, jaw width, fWHR, canthal tilt, symmetry score, face shape. Nothing leaves your device at this step.</p></div></div>" +
      "<div class='how-step'><div class='how-step-num'>2</div><div class='how-step-body'><h4>AI interpretation</h4><p>Your photo and the measured geometry are sent to a vision model, which reads the numbers in context — proportion, harmony, gender-typical markers — the way a trained eye would, not just raw math.</p></div></div>" +
      "<div class='how-step'><div class='how-step-num'>3</div><div class='how-step-body'><h4>Full report</h4><p>An overall PSL score from 0 to 8, an 8-category breakdown (harmony, angularity, dimorphism, symmetry, eyes, mouth, nose, ears), and 8-9 concrete, actionable recommendations.</p></div></div>" +
      "<div class='how-step'><div class='how-step-num'>4</div><div class='how-step-body'><h4>Track & compare</h4><p>Every score is saved to your history so you can track progress over time, share a result card, or run a head-to-head \"Who Moggs\" comparison against a friend.</p></div></div>" +
      "</div>" +
      "<p class='how-note'>Entertainment only. The score is a subjective AI heuristic, not objective truth — treat it accordingly. Mild asymmetry is normal for every human face.</p></div>",
    articlesHtml: "<div class='how'><p class='how-intro'>Deep-dive articles on the terms and concepts behind the score.</p>" +
      "<div class='art-list'>" +
      "<a class='art-item' href='psl-shkala.html' target='_blank' rel='noopener'><b>PSL scale</b><span>What the PSL 0–8 score actually means</span></a>" +
      "<a class='art-item' href='research.html' target='_blank' rel='noopener'><b>Research</b><span>53 studies the categories are based on</span></a>" +
      "<a class='art-item' href='psl-tiers.html' target='_blank' rel='noopener'><b>PSL tiers: Sub-3 to True Adam</b><span>Full tier scale from looksmax.org, and PSL vs Appeal</span></a>" +
      "<a class='art-item' href='fwhr.html' target='_blank' rel='noopener'><b>fWHR</b><span>Facial width-to-height ratio explained</span></a>" +
      "<a class='art-item' href='canthal-tilt.html' target='_blank' rel='noopener'><b>Canthal tilt</b><span>How to read and measure eye tilt</span></a>" +
      "<a class='art-item' href='glossary.html' target='_blank' rel='noopener'><b>Full glossary</b><span>Every looksmaxxing term, explained simply</span></a>" +
      "<a class='art-item' href='faq.html' target='_blank' rel='noopener'><b>FAQ</b><span>Common questions about the analysis, payments and privacy</span></a>" +
      "</div></div>",
    fbSub: "What should we improve? What's missing? Found a bug? Tell us — it really helps.",
    fbName: "Name or nick (optional)", fbEmail: "Email for reply (optional)", fbMsg: "Your message…",
    fbSend: "Send", fbSending: "Sending…", fbOk: "Thank you! Message sent.", fbErr: "Could not send. Try later.",
    labelSym: "Symmetry", labelLips: "Lips / Cheekbones",
    shareCardTag: "PSL RATING · facerate.ru", shareText: "My PSL rating — facerate.ru",
    errNoFace: "Couldn't find a face in this photo. What usually helps: face close-up and straight to the camera, nothing covering the eyes, even light from the front, no filters.",
    chalBtn: "⚔️ Challenge a friend — who mogs who?", chalText: "My face score is {p} ({tier}). Can you mog me? ⚔️", chalCopied: "Link copied — send it to a friend ✓",
    chalBanner: "⚔️ {n} wants to mog you: {p} · {tier}. Upload a photo to see who mogs who.", chalFriend: "A friend",
    chalTitle: "Challenge", chalYou: "You", chalWin: "You mogged {n} 🗿", chalLose: "{n} mogged you 💀", chalDraw: "Draw — nobody got mogged 🤝",
    chalBetter: "yours is stronger", chalWorse: "theirs is stronger", chalSame: "even", chalBack: "⚔️ Challenge them back",
    tzBar: "Unlocked 2 of 8 categories", lockWhy: "why, and what to do about it — in the full report", lockBest: "Your strongest feature is among the locked categories", offerLine: "% off selected plans — ends in", offerBtn: "View discounted plans",
    errGeneric: "Analysis error. Try refreshing the page.",
    emptyAnswer: "Empty response.",
    cashbackToast: "🎁 Cashback! +1 free analysis for every 5 credits you buy and spend.",
    gateRestricted: "Access restricted.", errPrefix: "Error: ",
    errRetry: "Try again", errSupport: "Message support", errCode: "Error code: ",
    errAnotherPhoto: "Upload another photo",
    errNotCharged: "The analysis was not charged.",
    tCompare: "Who Moggs?", tCompareSub: "Face-off: compare two faces",
    cmpTitle: "Who Moggs?", cmpSub: "Upload two faces — AI decides who mogs whom. 2 analyses.",
    cmpRun: "FACE-OFF", cmpLoading: "DECIDING WHO MOGS…", cmpAgain: "↻ New face-off",
    cmpCost: "A face-off costs 2 analyses",
    cmpNeedTwo: "Add both photos first.", cmpNoFaceA: "No face detected in photo A.",
    cmpNoFaceB: "No face detected in photo B.", cmpErrGen: "Something went wrong, try again.",
    cmpMogs: "MOGS", cmpVerdict: "VERDICT", cmpMogged: "MOGGED",
    cmpShareText: "got mogged on facerate.ru 💀 think you'd do better? try it yourself 👇",
  },
  ru: {
    begin: "НАЧАТЬ АНАЛИЗ",
    menuTitle: "Меню",
    tHistory: "История оценок", tHistorySub: "Прошлые результаты",
    tProgress: "Ведение", tProgressSub: "Замеры прогресса и план",
    tPro: "Pro-разборы", tProSub: "Сохранены на этом устройстве", proOpenSaved: "Открыть",
    proEmpty: "Pro-разборов пока нет. Когда откроешь Pro, он сохранится здесь, и к нему можно будет вернуться.",
    proLocal: "Pro-разборы хранятся только в этом браузере. Если очистить данные сайта или зайти с другого устройства, их здесь не будет — чтобы сохранить надолго, скачай PDF.",
    tGlossary: "Луксмакс-словарь", tGlossarySub: "Термины простыми словами",
    tArticles: "Термины и статьи", tArticlesSub: "PSL, fWHR, canthal tilt",
    tHow: "Как это работает", tHowSub: "Геометрия + AI",
    tFeedback: "Обратная связь", tFeedbackSub: "Пожелания и идеи",
    goAnalysis: "Перейти к анализу",
    back: "← Назад",
    front: "ФРОНТ", profile: "ПРОФИЛЬ", required: "обязательно", optional: "опционально",
    frontTitle: "Фронтальное фото", frontHint: "Лицо прямо · Равномерный свет",
    sideTitle: "Фото профиля", sideHint: "Для точной оценки челюсти", sideHint2: "↑ точность анализа",
    chooseFile: "Выбрать файл", addFile: "Добавить",
    analyze: "АНАЛИЗИРОВАТЬ",
    tone: "🔞 Дерзкий режим — жёсткий разбор без соплей",
    accLoTitle: "Войди через Telegram",
    accLoSub: "Подписка на <a href='https://t.me/wwwfacerateru' target='_blank' rel='noopener'>канал</a> = 1 бесплатный анализ в неделю",
    lastLabel: "ПРОШЛЫЙ РЕЗУЛЬТАТ", lastCta: "Открыть отчёт →",
    toMenu: "← Меню", reset: "Загрузить другое",
    scanning: "Сканирование геометрии лица…",
    scoreEyebrow: "ОБЩАЯ ОЦЕНКА · PSL РЕЙТИНГ",
    recsEyebrow: "РЕКОМЕНДАЦИИ ПО ЛУКСМАКСИНГУ",
    pilEyebrow: "4 СТОЛПА ОЦЕНКИ", pilHarm: "Гармония", pilAng: "Угловатость", pilDim: "Диморфизм", pilMisc: "Особенности",
    pilNote: "Из этих четырёх считается твой PSL: гармония 32%, угловатость 20%, диморфизм 20%, особенности 28%. 50% гармонии — обычное лицо.",
    pilLocked: "в полном разборе",
    catHarmony: "Гармония", catAngularity: "Джоулайн и скулы", catDimorphism: "Маскулинность",
    catSymmetry: "Симметрия", catEyes: "Глаза", catMouth: "Рот и губы", catNose: "Нос", catEars: "Уши",
    potEyebrow: "ВНЕШНИЙ ВИД, А НЕ PSL",
    potNow: "внешний вид сейчас", potMax: "достижимо",
    potNote: "Балл PSL — это геометрия кости, он не меняется. Здесь другое число: как ты выглядишь в целом, по той же шкале 0-8. Оно растёт от кожи, волос и ухода отёка — именно они решают, читается ли челюсть и скулы. Без врача.",
    hudRoasting: "\u041f\u0435\u0440\u0435\u043f\u0438\u0441\u044b\u0432\u0430\u044e \u0432 \u0434\u0435\u0440\u0437\u043a\u043e\u043c \u0442\u043e\u043d\u0435\u2026",
    toneInfoTitle: "\u0427\u0442\u043e \u043c\u0435\u043d\u044f\u0435\u0442 \u0434\u0435\u0440\u0437\u043a\u0438\u0439 \u0440\u0435\u0436\u0438\u043c",
    toneInfoBody: "\u0422\u043e\u043b\u044c\u043a\u043e \u0444\u043e\u0440\u043c\u0443\u043b\u0438\u0440\u043e\u0432\u043a\u0438. \u0411\u0430\u043b\u043b, \u0442\u0438\u0440 \u0438 \u0432\u0441\u0435 \u0446\u0438\u0444\u0440\u044b \u043f\u043e \u043a\u0430\u0442\u0435\u0433\u043e\u0440\u0438\u044f\u043c \u0441\u0447\u0438\u0442\u0430\u0435\u0442 \u043e\u0434\u0438\u043d \u0438 \u0442\u043e\u0442 \u0436\u0435 \u043d\u0435\u0439\u0442\u0440\u0430\u043b\u044c\u043d\u044b\u0439 \u0440\u0430\u0437\u0431\u043e\u0440, \u0438 \u043e\u0442 \u0442\u0443\u043c\u0431\u043b\u0435\u0440\u0430 \u043e\u043d\u0438 \u043d\u0435 \u0434\u0432\u0438\u0433\u0430\u044e\u0442\u0441\u044f \u2014 \u044d\u0442\u043e \u0437\u0430\u043c\u0435\u0440\u0435\u043d\u043e \u0438 \u0441\u0434\u0435\u043b\u0430\u043d\u043e \u0441\u043f\u0435\u0446\u0438\u0430\u043b\u044c\u043d\u043e. \u041c\u0435\u043d\u044f\u0435\u0442\u0441\u044f \u043f\u043e\u0434\u0430\u0447\u0430: \u0431\u0435\u0437 \u0434\u0435\u0436\u0443\u0440\u043d\u044b\u0445 \u043a\u043e\u043c\u043f\u043b\u0438\u043c\u0435\u043d\u0442\u043e\u0432, \u0431\u0435\u0437 \u0441\u043c\u044f\u0433\u0447\u0435\u043d\u0438\u0439, \u0441 \u043f\u043e\u0434\u043a\u043e\u043b\u0430\u043c\u0438 \u043f\u0440\u043e \u0447\u0435\u0440\u0442\u044b \u043b\u0438\u0446\u0430, \u0441\u0442\u0440\u0438\u0436\u043a\u0443 \u0438 \u0441\u0442\u0438\u043b\u044c. \u0412\u0435\u0440\u0434\u0438\u043a\u0442 \u0442\u043e\u0442 \u0436\u0435, \u0442\u043e\u043d \u0434\u0440\u0443\u0433\u043e\u0439. \u0417\u0430\u043d\u0438\u043c\u0430\u0435\u0442 \u043d\u0430 \u043d\u0435\u0441\u043a\u043e\u043b\u044c\u043a\u043e \u0441\u0435\u043a\u0443\u043d\u0434 \u0434\u043e\u043b\u044c\u0448\u0435: \u043e\u0442\u0447\u0451\u0442 \u043f\u0435\u0440\u0435\u043f\u0438\u0441\u044b\u0432\u0430\u0435\u0442\u0441\u044f \u0432\u0442\u043e\u0440\u044b\u043c \u043f\u0440\u043e\u0445\u043e\u0434\u043e\u043c.",
    toneInfoClose: "\u041f\u043e\u043d\u044f\u0442\u043d\u043e",
    potBtn: "Забрать план на 90 дней →",
    potBtnTz: "Как дойти до {max} — в полном разборе →", potTzNote: "Какие черты тянут балл вниз и что делать с каждой.",
    potBtnOwned: "Открыть ведение →",
    detailEyebrow: "ДЕТАЛЬНЫЙ АНАЛИЗ",
    pwEyebrow: "СКАНИРОВАНИЕ ЗАВЕРШЕНО",
    lastReportEyebrow: "ПРОШЛЫЙ ОТЧЁТ",
    share: "Поделиться результатом",
    partnerNudge: "Выкладываешь свой балл? Ставь свою ссылку: 30% с покупок подписчиков и бонусы за просмотры →", tgCard: "📩 Карточку в Telegram", tgCardSending: "Отправляю…", tgCardOk: "✅ Готово! Проверь Telegram", tgCardErr: "Не вышло — ещё раз",
    consentTitle: "Пользовательское соглашение",
    consentBody: "<p>Нажимая «Принимаю», вы подтверждаете, что:</p><ul>" +
      "<li>вам <b>исполнилось 18 лет</b>;</li>" +
      "<li>сервис носит <b>развлекательный характер</b>, его оценки — субъективная эвристика нейросети, а <b>не</b> диагноз и не объективная истина;</li>" +
      "<li>геометрия считается в браузере, но <b>фото отправляется</b> на сторонний AI-сервис для формирования отчёта; фото не хранится после обработки;</li>" +
      "<li>вы загружаете <b>только своё изображение</b> либо фото человека, <b>давшего согласие</b>; без фото несовершеннолетних и третьих лиц без согласия;</li>" +
      "<li>вы даёте согласие на обработку изображения и можете прекратить использование в любой момент;</li>" +
      "<li>вы используете сервис на свой риск; <b>администрация не несёт ответственности</b> за ваши решения и последствия.</li></ul>" +
      "<p class='consent-full-link'><a href='terms.html' target='_blank' rel='noopener'>Полный текст соглашения →</a><br/><a href='privacy.html' target='_blank' rel='noopener'>Политика конфиденциальности →</a></p>",
    consentCheck: "Я прочитал(а) и принимаю условия",
    consentAccept: "Принимаю", consentDecline: "Отмена",
    tipsEyebrow: "ЧТОБЫ ЗАМЕР БЫЛ ТОЧНЫМ", tipsTitle: "Как сфотографироваться",
    tipsGo: "Всё понятно", tipsBack: "Назад",
    tipsNote: "Плохой ракурс не сломает разбор целиком — часть замеров просто будет помечена как ненадёжная.",
    tipsList:
      "<li><b>Камера на уровне глаз.</b> Съёмка сверху укорачивает лицо, снизу — вытягивает. Это сильнее влияет на пропорции, чем реальная разница между людьми.</li>" +
      "<li><b>Лицо анфас, взгляд в камеру.</b> Поворот головы механически занижает симметрию.</li>" +
      "<li><b>Расстояние 40-60 см.</b> Слишком близко — перспектива искажает нос и скулы.</li>" +
      "<li><b>Ровный рассеянный свет.</b> Жёсткие тени подделывают скулы и линию челюсти, контровой свет съедает черты.</li>" +
      "<li><b>Ничего не перекрывает лицо.</b> Волосы со лба, без очков, шапки и маски.</li>" +
      "<li><b>Нейтральное выражение, рот закрыт.</b> Улыбка меняет и щёки, и глаза.</li>" +
      "<li><b>Без фильтров и бьюти-режима.</b> Они правят ровно то, что мы измеряем.</li>",
    footLegal: "<a href='terms.html' style='color:#888;text-decoration:none'>Пользовательское соглашение</a>&nbsp;·&nbsp;<a href='privacy.html' style='color:#888;text-decoration:none'>Политика конфиденциальности</a>&nbsp;·&nbsp;<a href='partners.html' style='color:#888;text-decoration:none'>Партнёрам</a>",
    pwReady: "Твой отчёт готов",
    pwLoginSub: "Войди через Telegram, чтобы открыть результат. Один тап — без номера и пароля.",
    pwGeoNote: "Это пропорции, замеренные на твоём устройстве, а не оценка. Балл PSL и полный разбор — дальше.",
    meshTitle: "Сетка лица · 478 точек",
    demoEyebrow: "Пример разбора",
    demoTitle: "Вот что ты получишь",
    demoL1: "Бесплатно раз в неделю через Telegram: балл PSL от 0 до 8, тир, две категории и замеры на твоей 3D-сетке",
    demoL1g: "Бесплатно раз в неделю, без регистрации: балл PSL от 0 до 8, тир, две категории и замеры на твоей 3D-сетке",
    demoL2: "В полном отчёте: все 8 категорий, рекомендации и 10 замеров",
    demoNote: "На примере — эталонная модель лица MediaPipe, усреднённое синтетическое лицо. Твоё фото не сохраняется.",
    demoCta: "Загрузить своё фото",
    meshNote: "Крути пальцем, щипком приближай. Сетка посчитана на твоём устройстве, для балла фото уходит в ИИ и нигде не хранится.",
    pwGeoAbove: "выше среднего", pwGeoNear: "около среднего", pwGeoBelow: "ниже среднего",
    pwLoginBtn: TG_IC + " Войти через Telegram",
    gpSub: "Узнай прямо сейчас без регистрации или получи бесплатно через Telegram.",
    gpPay: "Узнать балл сейчас",
    gpPayHint: "Картой или СБП · без регистрации · сразу полный разбор",
    gpFree: TG_IC + " Бесплатно через Telegram",
    gpFreeHint: "Вход и подписка на канал — 1 бесплатный анализ в неделю",
    paidLost: "Оплата прошла, но страница потеряла фото. Загрузи его ещё раз: разбор спишется с баланса, а кнопка Pro будет в конце разбора.",
    gpPayTitle: "Выбери пакет",
    gpPaySub: "1 анализ — это балл PSL, тир, все 8 категорий и советы для этого фото сразу после оплаты. Без регистрации, разбор сохранится в этом браузере.",
    pwTrust: "Карта и СБП — через Lava.top. Оплатил, а разбор не открылся — напиши в @FaceRateSupport_bot: зачислим или вернём деньги.",
    gpFreeShort: TG_IC + " Лучше бесплатно через Telegram",
    guestName: "Гость", linkTg: TG_IC + " Привязать Telegram", chipGuest: "без Telegram",
    pwSubTitle: "Открой результат бесплатно",
    pwSubSub: "Подписка на наш канал даёт 1 бесплатный анализ каждую неделю.",
    pwSubBtn: TG_IC + " Подписаться на канал",
    pwSubCheck: "Я подписался — показать результат",
    pwPayTitle: "Бесплатный анализ на этой неделе использован",
    pwRepeat: "Берёшь по одному? В пятёрке анализ выходит {a} вместо {b}.",
    pwPaySub: "Выбери пакет — оплата картой, СБП или звёздами на следующем шаге. Или возвращайся на следующей неделе за бесплатным.",
    pwPaid: "Я оплатил — показать результат",
    payPending: "Платёж ещё идёт, обычно до 3–4 минут. Мы проверяем сами, разбор запустится, как только он придёт.",
    tzUseBal: "Открыть за анализ с баланса (осталось: {n})",
    pwChecking: "Проверяю…",
    packP1: "1 анализ", packP5: "5 анализов", perUnit: "за анализ", bestValue: "выгоднее", packH1: "Безлимит на час", packD1: "Безлимит на день", packM1: "Безлимит на месяц", packGpdf: "Гайд (PDF)",
    waitTg: "Жду подтверждения в Telegram…",
    waitTgHint: "Обычно 10–30 сек, иногда до минуты — не закрывайте страницу",
    loginBtn: TG_IC + " Войти через Telegram",
    chipSub: "подпишись на канал → 1 free/неделю", chipFree: "бесплатных на неделе: ", chipCredits: "кредиты: ",
    chipUnlim: "👑 Безлимит до ",
    gateHint: "После подписки вернись и нажми «Анализировать» ещё раз.",
    invoiceCreating: "Создаю счёт…", invoiceOpening: "Открываю Telegram…", invoiceErr: "Ошибка, ещё раз", netErr: "Сеть недоступна",
    pwPickMethod: "Выбери способ оплаты", pwPickPack: "Выбери пакет",
    tzTitle: "Полный разбор этого фото", tzWhat: "Что откроется:", tzCats: "ещё 6 категорий: маскулинность, симметрия, глаза, рот, нос, уши — с оценкой и пояснением",
    tzRecs: "8–9 персональных рекомендаций под твоё лицо", tzOpen: "Открыть разбор", tzFive: "5 разборов", tzPer: "за разбор", tzOther: "Другие тарифы →", proTitle: "Pro-разбор", proFail: "Не получилось собрать Pro-разбор. Ничего не списано — попробуй ещё раз через минуту.",
    tzAfter: "После оплаты разбор этого фото откроется сам — фото заново не нужно.", payStars: "⭐ Telegram Stars", payCard: "💳 Картой (₽)", paySbp: "📲 СБП (₽)", payCrypto: "🪙 Криптой", pwBack: "← Назад",
    teaserTitle: "Полный разбор закрыт", teaserBody: "В бесплатном отчёте показаны только 2 категории из 8. Открой полный разбор (маскулинность, симметрия, глаза, рот, нос, уши) и персональные рекомендации.", teaserBtn: "Открыть полный разбор",
    histEmpty: "Пока нет оценок. Загрузите фото — результат сохранится здесь.",
    histAvg: "Средний балл: ", histCount: " · оценок: ",
    howHtml: "<div class='how'>" +
      "<div class='how-hero'><img src='how-scan.jpg' alt='Сканирование лица нейросетью' loading='lazy' /></div>" +
      "<p class='how-intro'>FaceRate превращает одну фотографию в структурированный, основанный на цифрах разбор геометрии лица — те же принципы, что в антропометрии и клинической фотограмметрии, только автоматизированные и мгновенные.</p>" +
      "<div class='how-steps'>" +
      "<div class='how-step'><div class='how-step-num'>1</div><div class='how-step-body'><h4>Разметка лица на устройстве</h4><p>478 точек лица определяются прямо в браузере через MediaPipe — ширина скул, ширина челюсти, fWHR, кантальный наклон, симметрия, форма лица. Фото на этом шаге никуда не отправляется.</p></div></div>" +
      "<div class='how-step'><div class='how-step-num'>2</div><div class='how-step-body'><h4>Интерпретация ИИ</h4><p>Фото и измеренная геометрия отправляются vision-модели, которая читает цифры в контексте — пропорции, гармонию, гендерно-типичные маркеры — так, как это сделал бы натренированный взгляд, а не просто голая математика.</p></div></div>" +
      "<div class='how-step'><div class='how-step-num'>3</div><div class='how-step-body'><h4>Полный отчёт</h4><p>Общий PSL-балл от 0 до 8, разбор по 8 категориям (гармония, угловатость, диморфизм, симметрия, глаза, рот, нос, уши) и 8-9 конкретных, применимых рекомендаций.</p></div></div>" +
      "<div class='how-step'><div class='how-step-num'>4</div><div class='how-step-body'><h4>Прогресс и сравнение</h4><p>Каждый результат сохраняется в историю, чтобы отслеживать прогресс, делиться карточкой результата или устроить дуэль «Who Moggs» с другом.</p></div></div>" +
      "</div>" +
      "<p class='how-note'>Только развлечение. Балл — субъективная эвристика ИИ, а не объективная истина. Лёгкая асимметрия — норма для любого лица.</p></div>",
    articlesHtml: "<div class='how'><p class='how-intro'>Подробные статьи про термины и понятия, лежащие в основе оценки.</p>" +
      "<div class='art-list'>" +
      "<a class='art-item' href='psl-shkala.html' target='_blank' rel='noopener'><b>PSL-шкала</b><span>Что реально значит балл PSL от 0 до 8</span></a>" +
      "<a class='art-item' href='research.html' target='_blank' rel='noopener'><b>Исследования</b><span>53 работы, на которых стоят категории</span></a>" +
      "<a class='art-item' href='psl-tiers.html' target='_blank' rel='noopener'><b>PSL-тиры: от Sub-3 до True Adam</b><span>Полная шкала тиров с looksmax.org + PSL vs Appeal</span></a>" +
      "<a class='art-item' href='fwhr.html' target='_blank' rel='noopener'><b>fWHR</b><span>Соотношение ширины и высоты лица</span></a>" +
      "<a class='art-item' href='canthal-tilt.html' target='_blank' rel='noopener'><b>Canthal tilt</b><span>Как читать и измерять наклон глаз</span></a>" +
      "<a class='art-item' href='glossary.html' target='_blank' rel='noopener'><b>Полный словарь</b><span>Все термины луксмаксинга простыми словами</span></a>" +
      "<a class='art-item' href='faq.html' target='_blank' rel='noopener'><b>FAQ</b><span>Частые вопросы про анализ, оплату и приватность</span></a>" +
      "</div></div>",
    fbSub: "Что улучшить? Чего не хватает? Нашли ошибку? Напишите — это реально помогает.",
    fbName: "Имя или ник (необязательно)", fbEmail: "Email для ответа (необязательно)", fbMsg: "Ваше сообщение…",
    fbSend: "Отправить", fbSending: "Отправка…", fbOk: "Спасибо! Сообщение отправлено.", fbErr: "Не удалось отправить. Попробуйте позже.",
    labelSym: "Симметрия", labelLips: "Губы / Скулы",
    shareCardTag: "PSL РЕЙТИНГ · facerate.ru", shareText: "Мой PSL рейтинг — facerate.ru",
    errNoFace: "Не нашли лицо на фото. Чаще всего помогает: лицо крупно и прямо в камеру, глаза ничем не закрыты, ровный свет спереди, без фильтров.",
    chalBtn: "⚔️ Вызвать друга — кто кого моггнет?", chalText: "Мой балл внешности {p} ({tier}). Сможешь меня моггнуть? ⚔️", chalCopied: "Ссылка скопирована — отправь другу ✓",
    chalBanner: "⚔️ {n} хочет тебя моггнуть: {p} · {tier}. Загрузи фото — посмотрим, кто кого.", chalFriend: "Друг",
    chalTitle: "Вызов", chalYou: "Ты", chalWin: "{n} моггнут 🗿", chalLose: "Тебя моггнул {n} 💀", chalDraw: "Ничья — никто никого не моггнул 🤝",
    chalBetter: "у тебя сильнее", chalWorse: "сильнее у соперника", chalSame: "поровну", chalBack: "⚔️ Бросить вызов в ответ",
    tzBar: "Открыто 2 из 8 категорий", lockWhy: "почему так и что с этим делать — в полном разборе", lockBest: "Твоя самая сильная черта — среди закрытых категорий", offerLine: "% на отдельные тарифы — осталось", offerBtn: "Посмотреть тарифы со скидкой",
    errGeneric: "Ошибка при анализе. Попробуйте обновить страницу.",
    emptyAnswer: "Пустой ответ.",
    cashbackToast: "🎁 Кешбэк! +1 бесплатный анализ за каждые 5 купленных и потраченных.",
    gateRestricted: "Доступ ограничен.", errPrefix: "Ошибка: ",
    errRetry: "Попробовать ещё раз", errSupport: "Написать в поддержку", errCode: "Код ошибки: ",
    errAnotherPhoto: "Загрузить другое фото",
    errNotCharged: "Анализ не списан.",
    tCompare: "Who Moggs?", tCompareSub: "Дуэль: сравни два лица",
    cmpTitle: "Who Moggs?", cmpSub: "Загрузи два лица — ИИ решит, кто кого моггает. 2 анализа.",
    cmpRun: "ДУЭЛЬ", cmpLoading: "РЕШАЮ, КТО МОГГАЕТ…", cmpAgain: "↻ Новая дуэль",
    cmpCost: "Дуэль стоит 2 анализа",
    cmpNeedTwo: "Сначала добавь оба фото.", cmpNoFaceA: "На фото A не найдено лицо.",
    cmpNoFaceB: "На фото B не найдено лицо.", cmpErrGen: "Что-то пошло не так, попробуй ещё раз.",
    cmpMogs: "МОГГАЕТ", cmpVerdict: "ВЕРДИКТ", cmpMogged: "MOGGED",
    cmpShareText: "меня обмогали на facerate.ru 💀 слабо сделать лучше? попробуй сам 👇",
  },
};

function lang() { return localStorage.getItem("fm-lang") || "ru"; }
function t(key) { return (I18N[lang()] && I18N[lang()][key]) || I18N.en[key] || key; }
function setLang(l) { localStorage.setItem("fm-lang", l); applyLang(); }

// Применяет язык к статичному DOM (селектор → ключ; html-ключи через innerHTML).
function applyLang() {
  var TXT = [
    ["#beginBtn .btn-begin-inner span:first-child", "begin"],
    [".menu-title", "menuTitle"],
    [".menu-tile[data-view='history'] .mt-tx b", "tHistory"], [".menu-tile[data-view='history'] .mt-tx i", "tHistorySub"],
    [".menu-tile[data-view='glossary'] .mt-tx b", "tGlossary"], [".menu-tile[data-view='glossary'] .mt-tx i", "tGlossarySub"],
    [".menu-tile[data-view='articles'] .mt-tx b", "tArticles"], [".menu-tile[data-view='articles'] .mt-tx i", "tArticlesSub"],
    [".menu-tile[data-view='how'] .mt-tx b", "tHow"], [".menu-tile[data-view='how'] .mt-tx i", "tHowSub"],
    [".menu-tile[data-view='pro'] .mt-tx b", "tPro"], [".menu-tile[data-view='pro'] .mt-tx i", "tProSub"],
    [".menu-tile[data-view='feedback'] .mt-tx b", "tFeedback"], [".menu-tile[data-view='feedback'] .mt-tx i", "tFeedbackSub"],
    ["#menuGoBtn span:first-child", "goAnalysis"],
    ["#menuCompareBtn span:first-child", "tCompare"],
    ["#fsBack", "back"],
    [".upload-slot:nth-child(1) .slot-eyebrow", "front"], [".upload-slot:nth-child(2) .slot-eyebrow", "profile"],
    [".slot-required", "required"], [".slot-optional", "optional"],
    ["#frontPlaceholder .upload-title", "frontTitle"], ["#frontPlaceholder .upload-hint", "frontHint"],
    ["#chooseFileBtn", "chooseFile"],
    ["#sidePlaceholder .upload-title", "sideTitle"],
    ["#chooseSideBtn", "addFile"],
    ["#analyzeBtn .btn-analyze-text", "analyze"],
    [".tone-label", "tone"],
    ["#toneDialogTitle", "toneInfoTitle"], ["#toneDialogBody", "toneInfoBody"], ["#toneDialogClose", "toneInfoClose"],
    ["#accLoggedOut .acc-lo-text b", "accLoTitle"],
    [".lrb-label", "lastLabel"], [".lrb-cta", "lastCta"],
    ["#toMenuBtn", "toMenu"], ["#uploadToMenuBtn", "toMenu"], ["#resetBtn", "reset"],
    ["#loading p", "scanning"],
    [".score-hero .eyebrow", "scoreEyebrow"],
    ["#aiRecs .eyebrow", "recsEyebrow"],
    ["#paywall .pw-box > .eyebrow", "pwEyebrow"],
    ["#lastResultModal .eyebrow", "lastReportEyebrow"],
    ["#shareBtn", "share"], ["#tgCardBtn", "tgCard"],
    ["#consentModal .consent-title", "consentTitle"],
    [".consent-check-row span", "consentCheck"],
    ["#consentAccept", "consentAccept"], ["#consentDecline", "consentDecline"],
    ["#tipsEyebrow", "tipsEyebrow"], ["#tipsTitle", "tipsTitle"], ["#slotTipsBtn", "tipsTitle"],
    ["#tipsNote", "tipsNote"], ["#tipsGo", "tipsGo"], ["#tipsBack", "tipsBack"],
  ];
  var HTML = [
    ["#tipsList", "tipsList"],
    ["#accLoggedOut .acc-lo-text i", "accLoSub"],
    ["#consentModal .consent-body", "consentBody"],
    ["#mainFooter .container > p:last-child", "footLegal"],
  ];
  TXT.forEach(function(p){ var el = document.querySelector(p[0]); if (el) el.textContent = t(p[1]); });
  HTML.forEach(function(p){ var el = document.querySelector(p[0]); if (el) el.innerHTML = t(p[1]); });
  var tgb = document.querySelector(".tg-login-btn");
  if (tgb && !tgb.disabled) tgb.innerHTML = t("loginBtn");
  // Универсальный перевод по data-i18n
  document.querySelectorAll("[data-i18n]").forEach(function(el){ el.textContent = t(el.getAttribute("data-i18n")); });
  // hints профиля (их два <p>)
  var hints = document.querySelectorAll("#sidePlaceholder .upload-hint");
  if (hints[0]) hints[0].textContent = t("sideHint");
  if (hints[1]) hints[1].textContent = t("sideHint2");
  // переключатель
  var lb = document.getElementById("langBtn");
  if (lb) lb.textContent = lang() === "en" ? "RU" : "EN";
  document.documentElement.lang = lang();
  document.querySelectorAll("#landingSection [data-en], #sampleDialog [data-en]").forEach(function(el) {
    if (!el.dataset.ru) el.dataset.ru = el.textContent;
    el.textContent = lang() === "en" ? el.dataset.en : el.dataset.ru;
  });
  var guide = document.querySelector(".fr-guide");
  if (guide) guide.hidden = lang() === "en";
  // футер-ссылки пересобраны — перевесить обработчики data-view
  document.querySelectorAll("#mainFooter [data-view]").forEach(function(a){
    a.addEventListener("click", function(e){ e.preventDefault(); if (window.fmOpenView) window.fmOpenView(a.getAttribute("data-view")); });
  });
}

(function initLang() {
  applyLang();
  var lb = document.getElementById("langBtn");
  if (lb) lb.addEventListener("click", function(){ setLang(lang() === "en" ? "ru" : "en"); });
})();

// DOM refs
const fileInput     = document.getElementById("fileInput");
const sideInput     = document.getElementById("sideInput");
const chooseFileBtn = document.getElementById("chooseFileBtn");
const chooseSideBtn = document.getElementById("chooseSideBtn");
const frontArea     = document.getElementById("frontArea");
const sideArea      = document.getElementById("sideArea");
const analyzeBtn    = document.getElementById("analyzeBtn");
const uploadSection = document.getElementById("uploadSection");
const analysisView  = document.getElementById("analysisView");
const canvas        = document.getElementById("canvas");
const ctx           = canvas.getContext("2d");
const resetBtn      = document.getElementById("resetBtn");
const loadingCard   = document.getElementById("loading");
const resultsDiv    = document.getElementById("results");
const errorBox      = document.getElementById("errorBox");
const errorText     = document.getElementById("errorText");

let faceLandmarker   = null;
let frontImg         = null;
let sideImg          = null;
let cleanImageCanvas = null;
let cleanSideCanvas  = null;
let factTimer        = null;
let factIdx          = 0;
let _hudRAF          = null;
let _hudPhaseTimer   = null;

// -- Landing sequence ---------------------------------------------------
function startLanding() {
  var el = document.getElementById("landingSection");
  if (!el) return;
  fmStep("landing");
  var f = FM_FAST_LOAD ? 0.35 : 1; // короче при повторном заходе за последние ~12 минут
  el.classList.add("landing-visible");
  setTimeout(countUpStats, 200 * f);
  setTimeout(function() {
    typeWriter(document.getElementById("landQuote"), "Совет для снимка", FM_FAST_LOAD ? 14 : 38);
  }, 500 * f);
  setTimeout(function() {
    if (!el.isConnected) return;
    showFact(0);
    factTimer = setInterval(function() {
      factIdx = (factIdx + 1) % FACTS.length;
      showFact(factIdx);
    }, 4200);
  }, 1400 * f);
}

function countUpStats() {
  document.querySelectorAll(".lst-num[data-target]").forEach(function(el) {
    var target    = parseFloat(el.dataset.target);
    var isDecimal = el.dataset.decimal === "1";
    var suffix    = el.dataset.suffix || "";
    var duration  = 1500;
    var t0        = performance.now();
    function tick(now) {
      var p = Math.min((now - t0) / duration, 1);
      var e = 1 - Math.pow(1 - p, 3);
      el.textContent = isDecimal
        ? (e * target).toFixed(3) + suffix
        : Math.round(e * target) + suffix;
      if (p < 1) requestAnimationFrame(tick);
      else el.textContent = (isDecimal ? target.toFixed(3) : target) + suffix;
    }
    requestAnimationFrame(tick);
  });
}

function typeWriter(el, text, speed) {
  if (!el) return;
  var i = 0; el.textContent = "";
  (function tick() {
    if (i < text.length) { el.textContent += text[i++]; setTimeout(tick, speed); }
  })();
}

function showFact(idx) {
  var el = document.getElementById("landFact");
  if (!el) return;
  el.classList.remove("fact-in");
  setTimeout(function() { el.textContent = FACTS[idx]; el.classList.add("fact-in"); }, 320);
}

function transitionToAnalysis() {
  if (factTimer) clearInterval(factTimer);
  var bpScene = document.getElementById("bpScene");
  var landing = document.getElementById("landingSection");

  // Fallback: if the pill/landing aren't present, just reveal the main app.
  if (!bpScene || !landing) {
    if (landing && landing.parentNode) landing.remove();
    document.body.classList.add("post-landing");
    return;
  }

  var GROW_DUR = 3600; // pill slowly rotates + grows
  var OPEN_DUR = 1000; // pill opens
  var EXIT_DUR = 650;  // dark landing fades out / main scene fades in

  // 1. Fade everything around the pill so only the pill is in focus.
  landing.classList.add("landing-focus");

  // Measure how far the pill is from the centre of the screen, so the grow
  // animation can drift it to the exact centre regardless of screen size.
  var wrap = document.getElementById("bpPillWrap");
  if (wrap) {
    var rect = wrap.getBoundingClientRect();
    var pillCenterY = rect.top + rect.height / 2;
    var shift = Math.round(window.innerHeight / 2 - pillCenterY);
    bpScene.style.setProperty("--pill-shift", shift + "px");
  }

  // 2. Pill slowly rotates, grows and drifts to the centre.
  bpScene.classList.add("pill-animated");

  // 3. After it has grown, the pill opens.
  setTimeout(function() {
    bpScene.classList.add("pill-split");

    // 4. Only after the pill has fully opened do we reveal the main scene.
    //    The dark landing fades away and the main app fades in underneath.
    setTimeout(function() {
      document.body.classList.add("post-landing");
      landing.classList.add("landing-exit");
      setTimeout(function() {
        if (landing.parentNode) landing.remove();
      }, EXIT_DUR + 100);
    }, OPEN_DUR);
  }, GROW_DUR);
}

// -- Bootstrap ----------------------------------------------------------
// Если юзер уже был на сайте в последние ~12 минут — интро/лендинг короче,
// чтобы не заставлять смотреть одну и ту же анимацию заново при обновлении
// страницы. Через 12+ минут снова показываем полную версию.
var FM_RECENT_VISIT_MS = 12 * 60 * 1000;
var FM_FAST_LOAD = (function() {
  var last = parseInt(localStorage.getItem("fm-last-visit") || "0", 10);
  var recent = (Date.now() - last) < FM_RECENT_VISIT_MS;
  localStorage.setItem("fm-last-visit", String(Date.now()));
  return recent;
})();

// Ссылки со статей (fwhr.html и т.п.) ведут на /#analyze —
// сразу показываем экран загрузки фото, без интро/лендинга/меню.
function jumpToAnalysis() {
  clearInterval(factTimer);
  fmStep("upload_view");
  var landing = document.getElementById("landingSection");
  if (landing && landing.parentNode) landing.remove();
  var menu = document.getElementById("menuScreen");
  if (menu) menu.classList.add("hidden");
  document.body.classList.add("entered", "post-landing");
  // The async Telegram SDK reads its version and platform from the launch hash.
  // Removing it before the SDK starts makes openInvoice fall back to WebApp 6.0.
  if (!pendingTelegramHash || location.hash !== pendingTelegramHash) {
    if (history.replaceState) history.replaceState(null, "", location.pathname + location.search);
  }
}

function runIntro() {
  var overlay = document.getElementById("introOverlay");
  // Сохранённое фото после входа через Telegram — тоже сразу на экран анализа.
  // open=analyze — для кнопки меню бота: ей нельзя передать startapp, а хеш занимает Telegram.
  var skipToAnalysis = location.hash === "#analyze" || (TG_MINI && /^(analyze|ads_|ch_)/.test(TG_MINI.start || "")) || !!chalIncomingId()
    || /[?&]open=analyze(&|$)/.test(location.search) || !!readResumePhotos();
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function finishIntro() {
    if (overlay) overlay.remove();
    if (skipToAnalysis) afterJump(); else startLanding();
  }
  if (!overlay || reduced || skipToAnalysis || getComputedStyle(overlay).visibility === "hidden") {
    finishIntro();
  } else {
    function fadeIntro() {
      if (!overlay.isConnected || overlay.classList.contains("intro-exit")) return;
      // Do not restart the fade if the visitor taps during CSS dismissal.
      if (parseFloat(getComputedStyle(overlay).opacity) < 1) return;
      overlay.classList.add("intro-exit");
      function finishOnce() { if (overlay.isConnected) finishIntro(); }
      overlay.addEventListener("transitionend", finishOnce, { once: true });
      setTimeout(finishOnce, 1100);
    }
    overlay.addEventListener("click", fadeIntro, { once: true });
    overlay.addEventListener("animationend", function (event) {
      if (event.target === overlay && event.animationName === "introDismiss" && overlay.isConnected) finishIntro();
    });
    // Retain the accelerated return visit, and a fallback for disabled CSS animations.
    setTimeout(fadeIntro, FM_FAST_LOAD ? 300 : 1900);
  }
  // Вход мог завершиться, пока вкладка была выгружена: аккаунт уже сохранён, фото ждёт.
  // Иначе фото поднимет onLoginSuccess, когда допишется опрос входа.
  function afterJump() { jumpToAnalysis(); if (getAccount() && !loginTask) resumeSavedAnalysis(); }
}

// Deferred app.js has a complete DOM. Start a fresh landing as soon as its
// own script has finished, even when sharevideo.js or pro.js is still pending.
// Keep the original initialization order for deep links, restored sessions and the lab.
function bootLanding() {
  // Источник — visit.js (общий со статьями). Не загрузился — шаг всё равно считаем, код уйдёт в other.
  fmStep("visit", window.fmVisitSource ? fmVisitSource(TG_MINI ? TG_MINI.start || "" : null) : "");
  apiProbe();
  runIntro();
  var beginBtn = document.getElementById("beginBtn");
  // 07.12.2026: «Начать анализ» — сразу на загрузку фото, меню — кнопкой «← Меню». Раньше открывалось
// меню, а кнопка анализа на телефоне была ниже первого экрана: до загрузки доходили 59% посетителей.
  if (beginBtn) beginBtn.addEventListener("click", jumpToAnalysis);
  var bottom = document.getElementById("landBottom");
  if (bottom) bottom.addEventListener("click", jumpToAnalysis);
  // Вариант «балл без входа»: обещание на экране загрузки — без Telegram (data-i18n, чтобы смена языка не вернула старое).
  if (freeGuestOn()) { var dl = document.querySelector('[data-i18n="demoL1"]'); if (dl) { dl.setAttribute("data-i18n", "demoL1g"); dl.textContent = t("demoL1g"); } }
  try { initDemo(); } catch (e) { console.error(e); }
  document.documentElement.classList.add("app-ready");
}
window.addEventListener("DOMContentLoaded", bootLanding, { once: true });
if (document.currentScript && document.currentScript.defer &&
    !location.search && !location.hash) {
  document.currentScript.addEventListener("load", function () {
    if (getAccount() || readResumePhotos()) return;
    window.removeEventListener("DOMContentLoaded", bootLanding);
    bootLanding();
  }, { once: true });
}

// Лендинг → полноэкранное меню.
function enterMenu() {
  fmStep("menu");
  var landing = document.getElementById("landingSection");
  var menu = document.getElementById("menuScreen");
  document.body.classList.add("entered");
  if (landing) {
    landing.classList.add("landing-exit");
    setTimeout(function(){ if (landing.parentNode) landing.remove(); }, 700);
  }
  if (menu) {
    menu.classList.remove("hidden");
    requestAnimationFrame(function(){ requestAnimationFrame(function(){ menu.classList.add("in"); }); });
  }
}

// Меню → экран анализа (загрузка фото).
function goToAnalysis() {
  fmStep("upload_view");
  var menu = document.getElementById("menuScreen");
  if (menu) { menu.classList.remove("in"); setTimeout(function(){ menu.classList.add("hidden"); }, 420); }
  document.body.classList.add("post-landing");
}

// Экран анализа → меню.
function backToMenu() {
  document.getElementById("analysisView").classList.add("hidden");
  document.getElementById("uploadSection").classList.remove("hidden");
  document.body.classList.remove("analyzing", "post-landing");
  var menu = document.getElementById("menuScreen");
  if (menu) { menu.classList.remove("hidden"); requestAnimationFrame(function(){ menu.classList.add("in"); }); }
}

// -- Upload: front photo -----------------------------------------------
chooseFileBtn.addEventListener("click", function(e) { e.stopPropagation(); fileInput.click(); });
fileInput.addEventListener("change", function(e) { if (e.target.files[0]) loadFrontFile(e.target.files[0]); });
frontArea.addEventListener("click", function() { if (!frontImg) fileInput.click(); });
["dragover","dragenter"].forEach(function(evt) { frontArea.addEventListener(evt, function(e) { e.preventDefault(); frontArea.classList.add("dragover"); }); });
["dragleave","drop"].forEach(function(evt) { frontArea.addEventListener(evt, function(e) { e.preventDefault(); frontArea.classList.remove("dragover"); }); });
frontArea.addEventListener("drop", function(e) { var f = e.dataTransfer.files[0]; if (f) loadFrontFile(f); });

document.getElementById("frontRemove").addEventListener("click", function(e) {
  e.stopPropagation();
  frontImg = null;
  document.getElementById("frontThumb").classList.add("hidden");
  document.getElementById("frontPlaceholder").classList.remove("hidden");
  analyzeBtn.classList.add("hidden");
  fileInput.value = "";
  syncDemoCta();
});

// Счётчик воронки: каждый шаг считается один раз за сессию вкладки, то есть это люди, а
// не повторные анализы. Beacon не держит страницу и не ломает её, если воркер не ответил.
function fmStep(step, code) {
  if (location.hostname === "localhost" || location.hostname === "127.0.0.1") return;
  try {
    var key = "fm-step-" + step;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch (e) { /* без хранилища шаг может посчитаться повторно */ }
  try { navigator.sendBeacon(WORKER_URL + "/funnel", new Blob([JSON.stringify({ step: step, code: code })], { type: "text/plain" })); } catch (e) {}
}

// 07.12.2026: доходит ли до воркера (он на Cloudflare, его душат провайдеры) запрос размером
// с фото. Итог — параметр визита в Метрике: она открывается в России без VPN, и там же видна
// страна. Отчёт: Посетители → Параметры визитов → api_probe. «ok» — оба запроса прошли,
// иначе small_X_big_Y: маленький (1 КБ) и как фото (200 КБ), X/Y = ok / timeout / error / httpNNN.
// Если маленький проходит, а большой нет — это обрыв Cloudflare по объёму, как в августе.
function apiProbe() {
  if (location.hostname === "localhost" || location.hostname === "127.0.0.1") return;
  try { if (sessionStorage.getItem("fm-probe")) return; sessionStorage.setItem("fm-probe", "1"); } catch (e) { return; }
  function send(kb) {
    var ctl = new AbortController(), t0 = Date.now(), tm = setTimeout(function () { ctl.abort(); }, 20000);
    return fetch(WORKER_URL + "/funnel", { method: "POST", headers: { "Content-Type": "text/plain" }, signal: ctl.signal,
      body: '{"pad":"' + "x".repeat(kb * 1024) + '"}' })
      .then(function (r) { clearTimeout(tm); return r.ok ? "ok" : "http" + r.status; },
            function () { clearTimeout(tm); return Date.now() - t0 > 19000 ? "timeout" : "error"; });
  }
  setTimeout(function () {
    send(1).then(function (small) {
      send(200).then(function (big) {
        var v = small === "ok" && big === "ok" ? "ok" : "small_" + small + "_big_" + big;
        try { ym(110520471, "params", { api_probe: v }); ym(110520471, "reachGoal", v === "ok" ? "api_probe_ok" : "api_probe_fail"); } catch (e) {}
      });
    });
  }, 6000);
}

function syncDemoCta() {
  var cta = document.getElementById("demoCta");
  if (cta) cta.textContent = frontImg ? t("analyze") + " →" : t("demoCta");
}

function loadFrontFile(file) {
  if (!file.type.startsWith("image/")) return;
  var reader = new FileReader();
  reader.onload = function(ev) {
    var img = new Image();
    img.onload = function() {
      fmStep("upload");
      frontImg = img;
      document.getElementById("frontThumbImg").src = ev.target.result;
      document.getElementById("frontPlaceholder").classList.add("hidden");
      document.getElementById("frontThumb").classList.remove("hidden");
      analyzeBtn.classList.remove("hidden");
      var tr = document.getElementById("toneRow");
      if (tr) tr.classList.remove("hidden");
      syncDemoCta();
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

// -- Upload: side profile photo ----------------------------------------
chooseSideBtn.addEventListener("click", function(e) { e.stopPropagation(); sideInput.click(); });
sideInput.addEventListener("change", function(e) { if (e.target.files[0]) loadSideFile(e.target.files[0]); });
sideArea.addEventListener("click", function() { if (!sideImg) sideInput.click(); });
["dragover","dragenter"].forEach(function(evt) { sideArea.addEventListener(evt, function(e) { e.preventDefault(); sideArea.classList.add("dragover"); }); });
["dragleave","drop"].forEach(function(evt) { sideArea.addEventListener(evt, function(e) { e.preventDefault(); sideArea.classList.remove("dragover"); }); });
sideArea.addEventListener("drop", function(e) { var f = e.dataTransfer.files[0]; if (f) loadSideFile(f); });

document.getElementById("sideRemove").addEventListener("click", function(e) {
  e.stopPropagation();
  sideImg = null;
  document.getElementById("sideThumb").classList.add("hidden");
  document.getElementById("sidePlaceholder").classList.remove("hidden");
  sideInput.value = "";
});

function loadSideFile(file) {
  if (!file.type.startsWith("image/")) return;
  var reader = new FileReader();
  reader.onload = function(ev) {
    var img = new Image();
    img.onload = function() {
      sideImg = img;
      document.getElementById("sideThumbImg").src = ev.target.result;
      document.getElementById("sidePlaceholder").classList.add("hidden");
      document.getElementById("sideThumb").classList.remove("hidden");
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

// -- Analyze -----------------------------------------------------------
analyzeBtn.addEventListener("click", function() {
  if (!frontImg) return;
  // Соглашение, затем памятка по съёмке, затем сам анализ — см. runWithGates.
  if (runWithGates(runAnalysis)) runAnalysis();
});

function runAnalysis() {
  if (!frontImg) return;
  fmStep("scan_start");
  if (sideImg) fmStep("scan_side"); // сколько сканов идут с профилем: решаем, стоит ли разбирать профиль
  clearReport();
  errorBox.classList.add("hidden");
  resultsDiv.classList.add("hidden");
  uploadSection.classList.add("hidden");
  analysisView.classList.remove("hidden");
  document.body.classList.add("analyzing");
  loadingCard.classList.remove("hidden");
  processImage(frontImg, sideImg);
}

// Кнопки навигации меню/анализа
(function wireNav(){
  var go = document.getElementById("menuGoBtn");
  if (go) go.addEventListener("click", goToAnalysis);
  var toMenu = document.getElementById("toMenuBtn");
  if (toMenu) toMenu.addEventListener("click", backToMenu);
  var uploadToMenu = document.getElementById("uploadToMenuBtn");
  if (uploadToMenu) uploadToMenu.addEventListener("click", backToMenu);
})();

// Кнопка «покачивается» в сторону курсора, но остаётся на месте (без сдвига).
function magnetize(el, maxTilt) {
  if (!el) return;
  maxTilt = maxTilt || 3;
  el.addEventListener("mousemove", function(e) {
    var r = el.getBoundingClientRect();
    var mx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);   // -1..1
    var my = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);  // -1..1
    var rotate = Math.max(-maxTilt, Math.min(maxTilt, mx * maxTilt));
    var scale = 1 + Math.min(Math.abs(my), 1) * 0.015;
    el.style.transform = "rotate(" + rotate + "deg) scale(" + scale + ")";
  });
  el.addEventListener("mouseleave", function() {
    el.style.transform = "";
  });
}
magnetize(document.getElementById("menuGoBtn"));
magnetize(document.getElementById("menuCompareBtn"));

function showConsent() {
  var m = document.getElementById("consentModal");
  if (m) m.classList.remove("hidden");
}

/* ═══════════ Соглашение перед первым анализом ═══════════
   Куда идти после «Принимаю», помнит _afterGates — анализ и дуэль пользуются одним механизмом.
   07.12.2026: памятка по съёмке больше не встаёт вторым окном (её показывали уже после выбора
   фото, когда переснимать поздно) — она открывается ссылкой «Как сфотографироваться» у фото. */
var _afterGates = null;

// v3 с 02.11.2026: новые редакции оферты и политики (Метрика, хранение результатов,
// розыгрыши, рассылки) — согласие запрашивается у всех заново.
// Вызывать вместо прямого запуска. Возвращает true, если можно идти дальше.
function runWithGates(next) {
  _afterGates = next;
  if (localStorage.getItem("fm-consent-v3") !== "1") { showConsent(); return false; }
  return true;
}

function finishGates() {
  var next = _afterGates;
  _afterGates = null;
  if (typeof next === "function") next();
}

(function initTips() {
  var modal = document.getElementById("tipsModal");
  if (!modal) return;
  ["tipsGo", "tipsBack"].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) b.addEventListener("click", function () { modal.classList.add("hidden"); });
  });
})();

// Ссылка «Как сфотографироваться» у фото — только показывает памятку.
window.fmShowTips = function () {
  var m = document.getElementById("tipsModal");
  if (m) m.classList.remove("hidden");
};

(function initConsent() {
  var modal  = document.getElementById("consentModal");
  if (!modal) return;
  var accept = document.getElementById("consentAccept");
  var decline = document.getElementById("consentDecline");
  var check  = document.getElementById("consentCheck");
  if (check && accept) {
    accept.disabled = !check.checked;
    check.addEventListener("change", function() { accept.disabled = !check.checked; });
  }
  accept.addEventListener("click", function() {
    if (check && !check.checked) return;
    localStorage.setItem("fm-consent-v3", "1");
    localStorage.setItem("fm-consent-date", new Date().toISOString());
    modal.classList.add("hidden");
    finishGates();
  });
  decline.addEventListener("click", function() { modal.classList.add("hidden"); _afterGates = null; });
})();

resetBtn.addEventListener("click", function() {
  localStorage.removeItem("fm-view");
  uploadSection.classList.remove("hidden");
  analysisView.classList.add("hidden");
  document.body.classList.remove("analyzing");
  resultsDiv.classList.add("hidden");
  loadingCard.classList.add("hidden");
  errorBox.classList.add("hidden");
  fileInput.value = ""; sideInput.value = "";
  cleanImageCanvas = null; cleanSideCanvas = null; window.cleanImageCanvas = null;
  frontImg = null; sideImg = null;
  document.getElementById("frontThumb").classList.add("hidden");
  document.getElementById("frontPlaceholder").classList.remove("hidden");
  document.getElementById("sideThumb").classList.add("hidden");
  document.getElementById("sidePlaceholder").classList.remove("hidden");
  analyzeBtn.classList.add("hidden");
  syncDemoCta();
  var sb = document.getElementById("shareBtn");
  if (sb) sb.classList.add("hidden");
  var tb = document.getElementById("tgCardBtn");
  if (tb) tb.classList.add("hidden");
  var cb = document.getElementById("toCompareBtn");
  if (cb) cb.classList.add("hidden");
  clearReport();
});

// Полностью обнуляет блок результатов, чтобы при анализе нового фото
// не оставалось старого PSL-балла, категорий и заполненного кольца.
function clearReport() {
  document.getElementById("frInsight")?.remove();
  document.getElementById("frProDetails")?.remove();
  window.FRCheckout?.clear();
  var aiReport = document.getElementById("aiReport");
  var aiError  = document.getElementById("aiError");
  var aiRecs   = document.getElementById("aiRecs");
  if (aiReport) aiReport.classList.add("hidden");
  if (aiError)  aiError.classList.add("hidden");
  if (aiRecs)   aiRecs.classList.add("hidden");
  hideTeaserUpsell();

  var num  = document.getElementById("overallScoreNum");
  if (num) { num.textContent = "--"; num.style.color = ""; }
  var desc = document.getElementById("overallDesc");
  if (desc) desc.textContent = "";
  var cats = document.getElementById("categoryScores");
  if (cats) cats.innerHTML = "";
  var radar = document.getElementById("radarBlock");
  if (radar) radar.classList.add("hidden");
  var recs = document.getElementById("recsList");
  if (recs) recs.innerHTML = "";

  var arc = document.getElementById("scoreRingArc");
  if (arc) { arc.style.transition = "none"; arc.style.strokeDashoffset = "516"; arc.style.stroke = "#c4a46b"; }
}

// withPhotoBtn — кнопка «загрузить другое фото»: без неё человек с «лицо не найдено»
// оставался на тупиковом экране (123 таких срыва за 10–12.11).
function showError(msg, withPhotoBtn) {
  errorText.textContent = msg;
  var ob = document.getElementById("errorPhotoBtn");
  if (ob) ob.remove();
  if (withPhotoBtn) {
    ob = document.createElement("button");
    ob.id = "errorPhotoBtn"; ob.type = "button"; ob.className = "btn-primary";
    ob.textContent = t("errAnotherPhoto");
    ob.addEventListener("click", function(){ resetBtn.click(); });
    errorBox.appendChild(ob);
  }
  errorBox.classList.remove("hidden");
  loadingCard.classList.add("hidden");
  analysisView.classList.remove("hidden");
}

// -- AI HUD animation --------------------------------------------------
// cardId по умолчанию — основной анализ (#aiLoading); передаётся "cmpLoading" для Who Moggs —
// та же анимация, другой контейнер (подэлементы находятся по классу, а не id, т.к. на странице
// одновременно есть обе HUD-карточки и id должны быть уникальны).
function startAIHUD(hasSide, cardId) {
  var card      = document.getElementById(cardId || "aiLoading");
  var phaseEl   = card.querySelector(".hud-phase");
  var fillEl    = card.querySelector(".hud-bar-fill");
  var pctEl     = card.querySelector(".hud-bar-pct");
  var streamEl  = card.querySelector(".hud-stream");
  var sideLabel = card.querySelector(".hud-label-side");

  card.classList.remove("hidden");
  streamEl.innerHTML = "";
  sideLabel.textContent = hasSide ? "+ PROFILE" : "";
  sideLabel.style.display = hasSide ? "" : "none";

  fillEl.style.transition = "none";
  fillEl.style.width = "0%";
  pctEl.textContent = "0%";

  var t0 = performance.now();
  var TOTAL = 22000;

  function tickBar(now) {
    var t   = Math.min((now - t0) / TOTAL, 1);
    var pct = Math.round(t < 0.72 ? (t / 0.72) * 84 : 84 + ((t - 0.72) / 0.28) * 8);
    fillEl.style.transition = "width .8s linear";
    fillEl.style.width = pct + "%";
    pctEl.textContent  = pct + "%";
    if (pct < 92) _hudRAF = requestAnimationFrame(tickBar);
  }
  requestAnimationFrame(function() { requestAnimationFrame(tickBar); });

  var phaseIdx = 0;
  function nextPhase() {
    phaseEl.style.opacity = "0";
    setTimeout(function() {
      phaseEl.textContent   = AI_PHASES[phaseIdx % AI_PHASES.length];
      phaseEl.style.opacity = "1";
      var line = document.createElement("span");
      line.className = "hud-stream-line" + (Math.random() > 0.5 ? " hl" : "");
      var tok  = HUD_TOKENS[phaseIdx % HUD_TOKENS.length];
      line.textContent = "[" + String(phaseIdx + 1).padStart(2, "0") + "] " + AI_PHASES[phaseIdx % AI_PHASES.length] + "  " + tok;
      streamEl.appendChild(line);
      while (streamEl.children.length > 3) streamEl.removeChild(streamEl.firstChild);
      phaseIdx++;
    }, 180);
    _hudPhaseTimer = setTimeout(nextPhase, 2100);
  }
  phaseEl.textContent   = AI_PHASES[0];
  phaseEl.style.opacity = "1";
  _hudPhaseTimer = setTimeout(nextPhase, 2100);
}

// Останавливает смену фраз и пишет свою. Нужна дерзкому режиму: второй запрос идёт
// после разбора, и крутить фразы про геометрию в это время нечестно.
function setAIHUDPhase(text) {
  if (_hudPhaseTimer) { clearTimeout(_hudPhaseTimer); _hudPhaseTimer = null; }
  var el = document.getElementById("hudPhase");
  if (el) { el.textContent = text; el.style.opacity = "1"; }
}

function stopAIHUD(cardId) {
  if (_hudRAF)        { cancelAnimationFrame(_hudRAF); _hudRAF = null; }
  if (_hudPhaseTimer) { clearTimeout(_hudPhaseTimer); _hudPhaseTimer = null; }
  var card   = document.getElementById(cardId || "aiLoading");
  var fillEl = card ? card.querySelector(".hud-bar-fill") : null;
  var pctEl  = card ? card.querySelector(".hud-bar-pct") : null;
  if (fillEl) { fillEl.style.transition = "width .3s ease"; fillEl.style.width = "100%"; }
  if (pctEl)  pctEl.textContent = "100%";
  setTimeout(function() {
    if (card) card.classList.add("hidden");
  }, 380);
}

// -- Face detection: MediaPipe Tasks FaceLandmarker (IMAGE mode) -------
// IMAGE mode is purpose-built for still photos (no video tracking), so the
// 468/478-point mesh lands accurately on the face. Same canonical topology
// as legacy FaceMesh, so all landmark indices below stay valid.
const TASKS_VISION = "./vendor/mediapipe/vision_bundle.mjs";
// Запасной адрес (14.12.2026): 13-14.12 GitHub Pages отдавал браузерам пустые файлы vendor (gzip-копии
// нулевой длины), и почти каждый скан падал с MP. jsDelivr — та же tasks-vision 0.10.35, байт в байт с
// vendor; модель — у Google.
// ponytail: «latest» у модели 14.12 совпадает с нашей face_landmarker.task; если Google её обновит,
// запасной путь получит новую модель — для аварийного режима терпимо, иначе положить копию рядом с jsDelivr.
var MP_LOCAL = { lib: TASKS_VISION, wasm: "./vendor/mediapipe/wasm", model: "./vendor/mediapipe/face_landmarker.task" };
var MP_CDN = {
  lib: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/vision_bundle.mjs",
  wasm: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm",
  model: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
};
async function buildFaceLandmarker(src) {
  const vision = await import(src.lib);
  // Пустой файл импортируется без ошибки, просто без экспортов: тогда здесь TypeError, и уходим на запасной.
  const fileset = await vision.FilesetResolver.forVisionTasks(src.wasm);
  const fl = await vision.FaceLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath: src.model,
    },
    runningMode: "IMAGE",
    numFaces: 1,
    // Матрица положения головы. Нужна, чтобы знать, как человек держал камеру:
    // наклон вверх-вниз искажает все вертикальные отношения сильнее, чем реальная
    // разница между людьми, и без поправки замер об этом молчит.
    outputFacialTransformationMatrixes: true,
  });
  MESH3D_EDGES = vision.FaceLandmarker.FACE_LANDMARKS_TESSELATION.map(function (e) { return [e.start, e.end]; });
  window._fmFL = vision.FaceLandmarker;   // контуры и овал лица для досье
  window._fmVision = vision; window._fmFileset = fileset;   // отделение человека от фона в досье
  return fl;
}
async function initFaceLandmarker() {
  if (faceLandmarker) return faceLandmarker;
  try {
    faceLandmarker = await buildFaceLandmarker(MP_LOCAL);
  } catch (e) {
    console.warn("MediaPipe from vendor failed, trying CDN", e);
    fmStep("mp_cdn");
    faceLandmarker = await buildFaceLandmarker(MP_CDN);
  }
  return faceLandmarker;
}

// Разбор матрицы 4x4 (по столбцам) в углы поворота головы, в градусах.
// Столбцы матрицы — это оси головы, выраженные в системе камеры: нулевой
// столбец смотрит вправо по лицу, второй — вперёд из лица. Считаем углы прямо
// по ним, а не через последовательность Эйлера: у той порядок осей неоднозначен
// и легко перепутать знак.
function headPose(matrixData) {
  if (!matrixData || matrixData.length < 16) return null;
  var m  = matrixData;
  var xh = { x: m[0], y: m[1], z: m[2]  };   // ось «вправо» по лицу
  var zh = { x: m[8], y: m[9], z: m[10] };   // ось «вперёд» из лица
  var deg = 180 / Math.PI;
  var yaw   = Math.atan2(zh.x, zh.z) * deg;                                  // поворот вбок
  var pitch = Math.atan2(-zh.y, Math.hypot(zh.x, zh.z)) * deg;               // наклон вверх-вниз
  var roll  = Math.atan2(xh.y, xh.x) * deg;                                  // завал вбок
  // Суммарное отклонение от анфаса: угол между осью лица и осью камеры.
  // Не зависит ни от порядка осей, ни от знаков — удобно как мера доверия.
  var offFrontal = Math.acos(Math.max(-1, Math.min(1, zh.z / (Math.hypot(zh.x, zh.y, zh.z) || 1)))) * deg;
  return { yaw: yaw, pitch: pitch, roll: roll, offFrontal: offFrontal };
}

// -- Face metrics ------------------------------------------------------
function _dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

// Нормализованные координаты MediaPipe -> пиксели кадра. Основной поток делает
// это сам сразу после detect(); helper нужен стенду _geom.html, который работает
// с сырым результатом. Без перевода x и y измеряются в разных единицах и любое
// отношение «высота к ширине» врёт на соотношение сторон кадра.
function _toPixels(lm, w, h) {
  return lm.map(function (p) { return { x: p.x * w, y: p.y * h, z: p.z }; });
}

// Ширину скул берём по 227/447, а не по 234/454. Точки 234/454 лежат почти у
// ушей и на 2.4 условных единицы ДАЛЬШЕ от камеры, чем виски и челюсть. На
// селфи с вытянутой руки перспектива увеличивает ближнее и сжимает дальнее,
// поэтому скулы «худели» и любое лицо получало широкий лоб при узкой челюсти —
// то есть форму heart. Пара 227/447 сидит на той же глубине, что и виски
// (z -0.05 против +0.10), и на той же высоте, что 234/454. Отношение лоб/скулы
// с ней меняется на 0.5% в диапазоне 25-100 см вместо прежних 8%.
var LM_CHEEK_L = 227, LM_CHEEK_R = 447;

// Наклон головы вверх-вниз, за которым кантальный наклон уже больше про ракурс, чем
// про глаза: на кадре, снятом сверху под 24°, обычное лицо дало +9.6.
var TILT_PITCH_LIMIT = 18;

function canthalTiltDeg(lm) {
  if (!lm[33] || !lm[133] || !lm[263] || !lm[362]) return null;
  var deg = 180 / Math.PI;
  var roll = Math.atan2(lm[362].y - lm[133].y, lm[362].x - lm[133].x) * deg;
  var left  =   Math.atan2(lm[133].y - lm[33].y,  lm[133].x - lm[33].x)  * deg - roll;
  var right = -(Math.atan2(lm[263].y - lm[362].y, lm[263].x - lm[362].x) * deg - roll);
  return (left + right) / 2;
}

function computeFaceMetrics(lm) {
  var cheekboneWidth = _dist(lm[LM_CHEEK_L], lm[LM_CHEEK_R]);
  var jawWidth       = _dist(lm[58],  lm[288]);
  var foreheadWidth  = _dist(lm[21],  lm[251]);
  var faceHeight     = _dist(lm[10],  lm[152]);
  // fWHR по канону: ширина скул делится на высоту от ВЕРХНЕГО ВЕКА до верхней губы.
  // Раньше высота бралась от глабеллы (точка 9) — она сидит заметно выше века,
  // знаменатель выходил больше, и отношение всегда занижалось: у эталонного лица
  // получалось 1.45 при том, что промпт называл модели нормой 1.9-2.1. То есть
  // любое лицо выглядело для неё резко ниже нормы. По верхним векам (159/386)
  // эталон даёт 1.885, что и есть каноническое значение.
  var lidY  = (lm[159].y + lm[386].y) / 2;
  var fwhrH = Math.abs(lm[13].y - lidY);
  var widthHeightRatio = fwhrH > 0 ? cheekboneWidth / fwhrH : 1.9;

  // Симметрия по НАСТОЯЩЕЙ средней линии лица (нос/лоб/подбородок), а не по
  // средней точке самих парных точек (старый баг: cx брался как середина
  // пары → расстояния всегда равны → симметрия всегда ~идеальна → завышение).
  //
  // Перед замером разворачиваем лицо в вертикаль. Раньше поправку на наклон
  // головы получала только горизонтальная часть (через slope), а вертикальная
  // считала |L.y - R.y| как есть — и наклон сам по себе давал огромный перекос
  // по каждой паре. Идеально симметричная модель, наклонённая на 5 градусов,
  // получала 47%, на 10 градусов — 40%, то есть упиралась в пол шкалы. При этом
  // человек просто держал телефон под углом.
  var axisTop = lm[10] || lm[168], axisBot = lm[152];
  var ang = (axisTop && axisBot) ? Math.atan2(axisBot.x - axisTop.x, axisBot.y - axisTop.y) : 0;
  var ca = Math.cos(ang), sa = Math.sin(ang);
  var pivot = axisBot || { x: 0, y: 0 };
  function upright(p) {
    var dx = p.x - pivot.x, dy = p.y - pivot.y;
    // Поворот вокруг подбородка: ось лица становится строго вертикальной.
    return { x: pivot.x + dx * ca - dy * sa, y: pivot.y + dx * sa + dy * ca };
  }
  var U = lm.map(upright);

  var midL = [U[10], U[168], U[1], U[152], U[0]].filter(Boolean);
  var cx = 0; midL.forEach(function(p){ cx += p.x; }); cx /= (midL.length || 1);

  var PAIRS = [[33,263],[133,362],[61,291],[58,288],[LM_CHEEK_L,LM_CHEEK_R],[70,300],[132,361],[205,425]];
  var hSum = 0, vSum = 0, n = 0;
  PAIRS.forEach(function(pr){
    var L = U[pr[0]], R = U[pr[1]];
    if (!L || !R) return;
    var dL = Math.abs(L.x - cx);
    var dR = Math.abs(R.x - cx);
    if (dL <= 0 || dR <= 0) return;
    hSum += Math.min(dL, dR) / Math.max(dL, dR);   // горизонтальное совпадение
    vSum += Math.abs(L.y - R.y);                    // вертикальный перекос пары
    n++;
  });
  var fh = faceHeight > 0 ? faceHeight : 1;
  var hSym = n > 0 ? hSum / n : 1;                              // 0..1
  var vSym = n > 0 ? 1 - Math.min((vSum / n) / (fh * 0.04), 1) : 1; // штраф за наклон
  // Итог: 70% горизонталь + 30% вертикаль, плюс лёгкая нормировка диапазона,
  // чтобы реальные лица давали ~80-97%, а не всегда под 100%.
  var symmetryScore = Math.max(0.4, Math.min(1, (hSym * 0.7 + vSym * 0.3)));

  // Кантальный наклон: угол от внутреннего уголка глаза к внешнему, у каждого глаза
  // отдельно, за вычетом завала головы. Плюс — внешний уголок выше внутреннего.
  // Замер 14.09: модель-жорик +6.6, обычные лица +3..+5, заметно слабое лицо -0.8.
  var canthalTilt = canthalTiltDeg(lm);

  // Позу головы сюда не считаем: она приходит из матрицы MediaPipe и
  // проставляется в metrics.pose в processImage — там она точнее.
  return { cheekboneWidth: cheekboneWidth, jawWidth: jawWidth, foreheadWidth: foreheadWidth, faceHeight: faceHeight, widthHeightRatio: widthHeightRatio, symmetryScore: symmetryScore, canthalTilt: canthalTilt, pose: null };
}


/* ═══════════ Геометрия, которую считаем сами ═══════════
   Пропорции и тир не спрашиваем у модели: это арифметика по 468 точкам.
   Считая их на клиенте, мы (а) не платим за токены, (б) получаем одинаковый
   ответ для одного и того же лица, а не новый каждый раз. Так же устроено
   у конкурентов с ценой в три рубля за анализ. */

// [ключ, подпись RU, подпись EN, среднее по эталону, направление]
//
// Средние значения сняты с эталонной модели лица MediaPipe (canonical_face_model),
// спроецированной с 50 см — типичное расстояние для селфи.
//
// Направление важнее самих чисел. Раньше коридор был симметричен вокруг среднего,
// и любое отклонение считалось минусом — но это логика антропометрии, а не
// лукизма. Половина отношений направленные: длинные глаза относительно промежутка
// между ними или скулы шире лба — это преимущество, а не дефект, хотя от среднего
// они отклоняются сильно.
//
//   'lower'  — чем меньше, тем выигрышнее
//   'higher' — чем больше, тем выигрышнее
//   'mid'    — выигрышна середина, плохи оба края
//
// Челюсть: широкая идёт в плюс всегда, по решению владельца (13.08.2026).
// Отношение тут скулы/челюсть, поэтому «шире челюсть» — это МЕНЬШЕЕ значение,
// то есть направление 'lower'. Строго говоря, признак половой: массивная
// челюсть читается как мужская черта, сужение к подбородку — как женская, а
// пол приложение не спрашивает. Но аудитория у нас мужская, и для неё широкая
// челюсть — однозначно желаемое.
// Шестой столбец — меряется ли отношение по вертикали. Такие строки портит
// наклон камеры, и на сильно задранном кадре вердикт по ним не выдаём.
var PROP_DEFS = [
  ['lenWidth',  'Длина лица к ширине',   'Face length to width',   1.337, 'mid',    true],
  ['noseFace',  'Длина носа к лицу',     'Nose to face length',    0.312, 'lower',  true],
  ['eyeGap',    'Расстояние между глаз', 'Intercanthal ratio',     1.468, 'lower',  false],
  ['lipsFace',  'Ширина губ к лицу',     'Mouth to face width',    0.371, 'higher', true],
  ['foreCheek', 'Ширина лба к скулам',   'Forehead to cheekbones', 0.974, 'lower',  false],
  ['cheekJaw',  'Ширина челюсти к скулам','Jaw to cheekbones',     0.888, 'higher', false],
  // Лицевые трети — из чеклиста диморфизма в дата-шите луксмаксера. Канон: три равные
  // трети, то есть отношение 1.0. Показываем человеку, но МОДЕЛИ НЕ ШЛЁМ: замер 29.09
  // показал, что трети в промпте поднимают балл середины (обычные лица с 4.5 на 4.9).
  ['thirds',    'Средняя треть к нижней','Middle to lower third',  1.0,   'mid',    true],
];

// За этим наклоном вертикальные отношения уже описывают ракурс, а не лицо:
// на снимке с наклоном 23.8° длина носа дала 0.362 против 0.30-0.33 на ровных
// кадрах того же человека.
// 10, а не 15: на замере 15.08 кадр с наклоном 7.9° прошёл без пометки, хотя длина
// лица там уже была занижена на 4% — порог стоял выше реальной погрешности.
var PITCH_LIMIT = 10;

// Поправку на наклон камеры я пробовал и УБРАЛ. Оставляю запись, чтобы не
// потратить время на неё второй раз.
//
// Идея была такая: повернуть эталонную модель MediaPipe с шагом 3 градуса,
// записать, во сколько раз уезжает каждое вертикальное отношение, и делить на
// этот множитель. На самой модели работало идеально — разброс длины лица падал
// с 12% до 0.4%, fWHR с 20% до 0.1%.
//
// На живых лицах (три ракурса одного человека, 13.08.2026) не сработало:
//   длина лица  разброс 8.2% -> 8.4%   поправка вдвое сильнее нужной
//   fWHR        разброс 13%  -> 19%    поправка ушла В ПРОТИВОПОЛОЖНУЮ сторону
// Причин две. Модель поворачивается вокруг центра лица, а живой человек — вокруг
// шеи, и заодно меняет расстояние до камеры. А fWHR меряется до края верхнего
// века: когда человек задирает голову, он ещё и шире открывает глаза, и это
// движение века больше самого эффекта наклона.
//
// Поза головы всё равно считается (headPose) и уходит модели в промпт — знать
// про кривой ракурс полезно, даже если чинить его этим способом нельзя.

function computeProportions(lm, pose) {
  var faceH  = _dist(lm[10], lm[152]);
  var cheekW = _dist(lm[LM_CHEEK_L], lm[LM_CHEEK_R]);
  var jawW   = _dist(lm[58], lm[288]);
  var foreW  = _dist(lm[21], lm[251]);
  var noseL  = _dist(lm[168], lm[2]);
  var inter  = _dist(lm[133], lm[362]);
  var eyeL   = _dist(lm[33], lm[133]);
  var eyeR   = _dist(lm[362], lm[263]);
  var eyeAvg = (eyeL + eyeR) / 2;
  var lipsW  = _dist(lm[61], lm[291]);
  var thirdMid = lm[9] && lm[2] ? Math.abs(lm[2].y - lm[9].y) : 0;
  var thirdLow = lm[2] && lm[152] ? Math.abs(lm[152].y - lm[2].y) : 0;
  var raw = {
    lenWidth:  cheekW ? faceH / cheekW : 0,
    noseFace:  faceH ? noseL / faceH : 0,
    eyeGap:    eyeAvg ? inter / eyeAvg : 0,
    lipsFace:  cheekW ? lipsW / cheekW : 0,
    foreCheek: cheekW ? foreW / cheekW : 0,
    // Челюсть к скулам, а не наоборот: так больше значит шире челюсть, и
    // направление «больше — лучше» читается без выворачивания наизнанку.
    cheekJaw:  cheekW ? jawW / cheekW : 0,
    // глабелла → подносовая точка против подносовой → подбородок
    thirds:    thirdLow ? thirdMid / thirdLow : 0,
  };
  var ru = lang() === 'ru';
  // Порог заметности: 10% от среднего.
  //
  // Раньше стояло 6%, но это оказалось внутри собственного шума замера. Проверка
  // на трёх ракурсах одного лица (13.08.2026) показала: даже отношения, на которые
  // ракурс влиять не должен — лоб/скулы, челюсть/скулы, расстояние между глаз —
  // разъезжаются между снимками на 4.5-5.9%. Это складывается из точности самого
  // MediaPipe, мимики и освещения, и убрать это нельзя. При пороге 6% человек
  // получал «Сильную сторону» на одном фото и «Норму» на другом, хотя лицо
  // то же самое. 10% гарантируют, что вердикт описывает лицо, а не съёмку.
  var NEAR = 0.10;
  var WORD = {
    plus:  ru ? 'Сильная сторона' : 'Strength',
    norm:  ru ? 'Норма'           : 'Average',
    minus: ru ? 'Слабое место'    : 'Weak spot',
  };
  var tilted = pose && Math.abs(pose.pitch) > PITCH_LIMIT;
  return PROP_DEFS.map(function (d) {
    var v = raw[d[0]], avg = d[3], dir = d[4];
    var rel = avg ? (v - avg) / avg : 0;   // относительное отклонение от среднего
    var level;
    // Кадр снят сверху или снизу — вертикальные отношения врут, молчим.
    if (tilted && d[5]) {
      return { label: ru ? d[1] : d[2], value: v, avg: avg, level: 'plain',
               verdict: ru ? 'Мешает ракурс' : 'Angle in the way' };
    }
    if (Math.abs(rel) < NEAR)      level = 'norm';
    else if (dir === 'mid')        level = Math.abs(rel) < NEAR * 2 ? 'norm' : 'minus';
    else if (dir === 'lower')      level = rel < 0 ? 'plus' : 'minus';
    else /* higher */              level = rel > 0 ? 'plus' : 'minus';
    return { label: ru ? d[1] : d[2], value: v, avg: avg, verdict: WORD[level], level: level };
  });
}

// Тир по общему баллу. Шкала та же, что на странице psl-tiers.html, чтобы
// человек не встретил в отчёте одно название, а в статье другое.
// Тир по общему баллу — ровно та шкала, что описана в psl-tiers.html:
// тир равен ЦЕЛОЙ ЧАСТИ балла. Раньше здесь стояли границы по половинкам
// (8.5, 7.5, 6.5...) и выдуманный тир Sub-5, которого нет ни в статье, ни на
// looksmax.org: человек читал в отчёте одно название, а в статье другое.
var PSL_TIERS = [
  [7.4, 'trueadam', 'True Adam'],
  [6.6, 'adamlite', 'Adam-lite'],
  [5.8, 'chad',     'Chad'],
  [5.3, 'chadlite', 'Chadlite'],
  [4.6, 'htn',      'HTN'],
  [3.6, 'mtn',      'MTN'],
  [3.0, 'ltn',      'LTN'],
  [2.4, 'sub3',     'Sub-3'],
  [0,   'sub3',     'Subhuman'],
];

// Цвет общего балла: золото с Chadlite, светлый с верхней половины MTN.
function pslColor(score) { return score >= 5.4 ? "#c4a46b" : score >= 4.2 ? "#f0ece6" : "#888"; }

function pslTier(score) {
  for (var i = 0; i < PSL_TIERS.length; i++) {
    if (score >= PSL_TIERS[i][0]) return { key: PSL_TIERS[i][1], label: PSL_TIERS[i][2] };
  }
  return { key: 'sub3', label: 'Sub-3' };
}

// Короткие подписи для лучей диаграммы: полные названия категорий по краям
// восьмиугольника не помещаются и налезают друг на друга.
// Порядок обязан совпадать со SCORED_CATS: радар берёт значения по индексу, а не по метке.
var RADAR_SHORT = {
  ru: ['Гармония', 'Джоулайн', 'Маскулинность', 'Симметрия', 'Глаза', 'Рот', 'Нос', 'Уши'],
  en: ['Harmony', 'Jawline', 'Masculinity', 'Symmetry', 'Eyes', 'Mouth', 'Nose', 'Ears'],
};

// Восьмиугольник по баллам категорий. Своих данных не считает — берёт те же
// значения, что и полосы ниже, поэтому расходиться с ними не может.
function renderRadar(cats) {
  var host = document.getElementById('radarBlock');
  var cv   = document.getElementById('radarCanvas');
  if (!host || !cv || !cats || cats.length < 3) return;

  var ru = lang() === 'ru';
  var names = RADAR_SHORT[ru ? 'ru' : 'en'];
  var vals = cats.slice(0, 8).map(function (c) { return Math.max(0, Math.min(10, c.score)); });
  var n = vals.length;

  var g = cv.getContext('2d');
  var W = cv.width, H = cv.height;
  var cx = W / 2, cy = H / 2 + 6, R = W * 0.325;
  g.clearRect(0, 0, W, H);

  // Угол i-го луча: начинаем сверху и идём по часовой стрелке.
  function ang(i) { return -Math.PI / 2 + (i / n) * Math.PI * 2; }
  function pt(i, r) { return [cx + Math.cos(ang(i)) * r, cy + Math.sin(ang(i)) * r]; }

  // Сетка: кольца по 2 балла + лучи.
  g.lineWidth = 1;
  for (var ring = 1; ring <= 5; ring++) {
    var rr = R * ring / 5;
    g.beginPath();
    for (var i = 0; i <= n; i++) { var p = pt(i % n, rr); i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); }
    g.strokeStyle = ring === 5 ? 'rgba(196,164,107,.32)' : 'rgba(255,255,255,.07)';
    g.stroke();
  }
  for (var j = 0; j < n; j++) {
    var e = pt(j, R);
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(e[0], e[1]);
    g.strokeStyle = 'rgba(255,255,255,.07)'; g.stroke();
  }

  // Сама фигура.
  g.beginPath();
  vals.forEach(function (v, i) {
    var p = pt(i, R * v / 10);
    i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]);
  });
  g.closePath();
  var fill = g.createRadialGradient(cx, cy, 0, cx, cy, R);
  fill.addColorStop(0, 'rgba(232,207,150,.34)');
  fill.addColorStop(1, 'rgba(196,164,107,.12)');
  g.fillStyle = fill; g.fill();
  g.strokeStyle = '#e8cf96'; g.lineWidth = 2; g.stroke();

  // Точки на вершинах.
  vals.forEach(function (v, i) {
    var p = pt(i, R * v / 10);
    g.beginPath(); g.arc(p[0], p[1], 4, 0, Math.PI * 2);
    g.fillStyle = '#e8cf96'; g.fill();
  });

  // Подписи с баллами. Выравнивание зависит от того, слева луч или справа,
  // иначе текст наезжает на фигуру.
  g.font = '400 19px "Cormorant Garamond", Georgia, serif';
  g.textBaseline = 'middle';
  vals.forEach(function (v, i) {
    var a = ang(i), lx = cx + Math.cos(a) * (R + 34), ly = cy + Math.sin(a) * (R + 30);
    var cosA = Math.cos(a);
    g.textAlign = Math.abs(cosA) < 0.25 ? 'center' : (cosA > 0 ? 'left' : 'right');
    g.fillStyle = 'rgba(240,236,230,.72)';
    g.fillText(names[i] || '', lx, ly - 11);
    g.fillStyle = '#e8cf96';
    g.font = '400 21px "Cormorant Garamond", Georgia, serif';
    g.fillText(v.toFixed(1), lx, ly + 12);
    g.font = '400 19px "Cormorant Garamond", Georgia, serif';
  });

  var ttl = document.getElementById('radarTitle');
  if (ttl) ttl.textContent = ru ? 'Профиль лица' : 'Face profile';
  host.classList.remove('hidden');
}

function renderProportions(lm, pose) {
  var host = document.getElementById('propBlock');
  if (!host || !lm) return;
  var rows = computeProportions(lm, pose);
  host.innerHTML =
    '<span class="eyebrow">' + (lang() === 'ru' ? 'Пропорции' : 'Proportions') + '</span>' +
    rows.map(function (r) {
      // Рядом с числом — среднее по эталонному лицу: без него человек не знает,
      // много это или мало, и вердикт выглядит взявшимся из воздуха.
      return '<div class="prop-row"><span class="prop-name">' + r.label + '</span>' +
             '<span class="prop-val">' + r.value.toFixed(2) +
             '<i class="prop-ref">' + (lang() === 'ru' ? 'среднее ' : 'avg ') +
             r.avg.toFixed(2) + '</i></span>' +
             '<span class="prop-tag ' + r.level + '">' + r.verdict + '</span></div>';
    }).join('') +
    '<p class="prop-note">' + (lang() === 'ru'
      ? 'Посчитано по 478 точкам лица.'
      : 'Measured from 478 facial landmarks.') + '</p>';
  host.classList.remove('hidden');
}

/* ═══════════ 3D-сетка лица ═══════════
   Своя сетка человека из 478 точек MediaPipe, выпрямленная по матрице положения головы,
   и замеры прямо на ней. Считается на устройстве и токенов не стоит. На гейте сетка
   появляется поверх фото и разбирает лицо по шагам, в отчёте замеры идут по кругу:
   в бесплатном пять, в платном десять. Стенд со всеми замерами калибровки — _mesh3d.html.
   Числа те же, что в отчёте (computeFaceMetrics, computeProportions), кроме симметрии:
   symmetryScore уходит модели и гримасу не видит, поэтому на сетке своя — по отражению
   половин лица. Её калибровка описана на стенде. */
var MESH3D_EDGES = null; // рёбра триангуляции, приходят из MediaPipe вместе с моделью
var MESH3D_SYM_PAIRS = [[33,263],[133,362],[159,386],[145,374],[70,300],[105,334],[107,336],[98,327],[50,280],
  [61,291],[37,267],[84,314],[40,270],[91,321],[172,397],[136,365],[176,400],[234,454],[127,356],[58,288]];
var MESH3D_MID = [10,151,9,168,6,197,195,5,4,1,2,164,0,17,18,200,199,175,152];
var MESH3D_CONTOURS = [].concat(FACE_OVAL, LEFT_EYE, RIGHT_EYE, LEFT_BROW, RIGHT_BROW, LIPS, NOSE);

// Точки в пикселях кадра -> сетка вокруг центра головы. P0 — как на фото, P — выпрямлена
// в анфас: снимаем поворот, который MediaPipe нашёл для головы. Матрица по столбцам,
// у камеры Y вверх и Z к зрителю, у точек наоборот.
function mesh3dPoints(lm, matrix) {
  var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, zc = 0;
  lm.forEach(function (p) {
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); zc += p.z;
  });
  var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  zc /= lm.length;
  var P0 = lm.map(function (p) { return { X: p.x - cx, Y: p.y - cy, Z: p.z - zc }; });
  var P = P0, yaw = 0;
  if (matrix && matrix.length >= 16) {
    var col = [0, 1, 2].map(function (j) {
      var c = [matrix[4 * j], matrix[4 * j + 1], matrix[4 * j + 2]], n = Math.hypot(c[0], c[1], c[2]) || 1;
      return [c[0] / n, c[1] / n, c[2] / n];
    });
    var dot = function (v, c) { return v[0] * c[0] + v[1] * c[1] + v[2] * c[2]; };
    P = P0.map(function (p) {
      var c = [p.X, -p.Y, -p.Z];
      return { X: dot(col[0], c), Y: -dot(col[1], c), Z: -dot(col[2], c) };
    });
    yaw = Math.abs(Math.atan2(matrix[8], matrix[10]) * 180 / Math.PI);
  }
  return { P0: P0, P: P, cx: cx, cy: cy, yaw: yaw, span: Math.max(x1 - x0, (y1 - y0) * 0.8), top: y0 - cy, bottom: y1 - cy };
}

// Симметрия лица — одна для сетки, досье и Pro (06.12.2026). Жалоба владельца: несимметричные лица
// выходили «симметричными». Прежние замеры давали 88-98% почти всем, а на настоящих фото мерили в
// основном поворот головы (связь с ним 0.7-0.9 на 52 размеченных лицах). Здесь — то, что видит глаз:
// разница высот парных точек (глаза, брови, уголки рта, челюсть) и увод носа и подбородка от оси
// лба, на выпрямленной сетке, в долях межзрачкового. Ответ — место среди 83 прямых лиц (FRLL +
// размеченные фото): «ровнее, чем у pct% лиц». Проверка на 53 лицах FRLL с искусственным перекосом
// (calibration/sym): обычное лицо — медиана 49%, отражённое — 98%, глаз ниже на 8% межзрачкового — 8%,
// подбородок вбок на 6% ширины — 9%. С поворота больше 3.5° замер раздувается вдвое — не считаем.
var SYM_UP = [10, 151, 9, 168, 6], SYM_LOW = [1, 2, 0, 17, 152, 175, 199], SYM_YAW_MAX = 3.5;
var SYM_DEC = [0.46, 0.6, 0.67, 0.84, 0.9, 1.04, 1.12, 1.22, 1.31, 1.57, 3.53];   // децили опоры
function faceSymmetry(lm, matrix) {
  if (!lm || lm.length < 474) return null;
  var g = mesh3dPoints(lm, matrix), P = g.P, mx = 0, a = [];
  SYM_UP.forEach(function (i) { mx += P[i].X; }); mx /= SYM_UP.length;
  var ipd = Math.hypot(P[468].X - P[473].X, P[468].Y - P[473].Y) || 1;
  MESH3D_SYM_PAIRS.forEach(function (pr) { a.push((P[pr[0]].Y - P[pr[1]].Y) / ipd); });
  SYM_LOW.forEach(function (i) { a.push((P[i].X - mx) / ipd); });
  var v = 100 * Math.sqrt(a.reduce(function (s, x) { return s + x * x; }, 0) / a.length), D = SYM_DEC, pct = 0;
  if (v <= D[0]) pct = 100;
  else for (var i = 0; i < 10; i++) if (v <= D[i + 1]) { pct = 100 - (i + (v - D[i]) / (D[i + 1] - D[i])) * 10; break; }
  return { pct: Math.round(pct), asym: v, yaw: g.yaw, rough: g.yaw > SYM_YAW_MAX };
}

// Замеры для сетки: подпись, число, точка для плашки и линии. Кривой ракурс помечаем «≈».
function mesh3dMeasures(lm, metrics, P, yaw, full, matrix) {
  var ru = lang() === "ru", out = [], row = {};
  var rows = computeProportions(lm, metrics.pose);
  PROP_DEFS.forEach(function (d, i) { row[d[0]] = rows[i]; });
  var ANGLE = ru ? " · ракурс" : " · angle";
  var CHEEKS = [LM_CHEEK_L, LM_CHEEK_R];
  // Короткие подписи для плашек на сетке: полные на телефоне закрывают пол-лица.
  var SHORT = ru
    ? { thirds: "Трети", cheekJaw: "Челюсть / скулы", lenWidth: "Длина / ширина", noseFace: "Нос / лицо", eyeGap: "Между глаз", lipsFace: "Губы / лицо", foreCheek: "Лоб / скулы" }
    : { thirds: "Thirds", cheekJaw: "Jaw / cheeks", lenWidth: "Length / width", noseFace: "Nose / face", eyeGap: "Eye gap", lipsFace: "Mouth / face", foreCheek: "Forehead / cheeks" };
  function prop(key, at, lines, ticks) {
    var r = row[key];
    if (!r || !r.value) return;
    var rough = r.level === "plain";
    out.push({ s: r.label + (rough ? ANGLE : ""), c: SHORT[key], v: r.value, at: at, lines: lines, ticks: ticks,
      fmt: function (x) { return (rough ? "≈" : "") + x.toFixed(2); } });
  }
  if (typeof metrics.canthalTilt === "number") {
    var tr = !!(metrics.pose && Math.abs(metrics.pose.pitch) > TILT_PITCH_LIMIT);
    out.push({ s: (ru ? "Наклон глаз" : "Canthal tilt") + (tr ? ANGLE : ""), v: metrics.canthalTilt, at: 263,
      lines: [[133, 33], [362, 263]],
      fmt: function (x) { return (tr ? "≈" : "") + (x >= 0 ? "+" : "") + x.toFixed(1) + "°"; } });
  }
  out.push({ s: "FWHR", v: metrics.widthHeightRatio, at: LM_CHEEK_L, lines: [CHEEKS, [168, 13]],
    fmt: function (x) { return x.toFixed(2); } });
  prop("thirds", 152, [[9, 2], [2, 152]], [9, 2, 152]);
  prop("cheekJaw", 58, [[58, 288], CHEEKS]);
  // Не процент «похожести половин» (его 90% у всех), а место среди людей — см. faceSymmetry.
  var sym = faceSymmetry(lm, matrix);
  if (sym) out.push({ s: (ru ? "Симметрия" : "Symmetry") + (sym.rough ? (ru ? " · голова повёрнута" : " · head turned") : ""),
    v: sym.rough ? 0 : sym.pct, at: 10, above: true, faint: true, lines: [[10, 152]].concat(MESH3D_SYM_PAIRS),
    fmt: function (x) { return sym.rough ? "—" : (ru ? "ровнее " + Math.round(x) + "% лиц" : "beats " + Math.round(x) + "%"); } });
  if (full) {
    prop("lenWidth", 10, [[10, 152], CHEEKS]);
    prop("noseFace", 2, [[168, 2], [10, 152]]);
    prop("eyeGap", 362, [[133, 362], [33, 133], [362, 263]]);
    prop("lipsFace", 291, [[61, 291], CHEEKS]);
    prop("foreCheek", 251, [[21, 251], CHEEKS]);
  }
  out.forEach(function (m) { if (m.at === 10 && !m.faint) m.above = true; });
  return out;
}

// Рисует сетку в host и возвращает { stop }. o.photo — холст с фото: тогда сетка сначала
// ложится на снимок и замеры идут по шагам с остающимися плашками (гейт). Без фото сетка
// сразу в 3D и замеры по кругу по одному, o.chips — кнопки выбора замера (отчёт).
function mesh3dMount(host, o) {
  var M = mesh3dPoints(o.lm, o.matrix), P = M.P, P0 = M.P0, ms = o.measures;
  var edges = (o.edges || MESH3D_EDGES || []).slice().sort(function (a, b) {
    return Math.min(P[a[0]].Y, P[a[1]].Y) - Math.min(P[b[0]].Y, P[b[1]].Y);
  });
  var order = P.map(function (p, i) { return i; }).sort(function (a, b) { return P[a].Y - P[b].Y; });
  var ru = lang() === "ru";
  host.innerHTML = '<canvas></canvas><div class="mesh3d-zoom">' +
    '<button type="button" data-z="1.25" aria-label="' + (ru ? "Приблизить" : "Zoom in") + '">+</button>' +
    '<button type="button" data-z="0.8" aria-label="' + (ru ? "Отдалить" : "Zoom out") + '">&minus;</button></div>' +
    (o.photo ? '<div class="mesh3d-status"><span></span><b></b></div>' : '');
  var cv = host.querySelector("canvas"), g = cv.getContext("2d");
  var stA = host.querySelector(".mesh3d-status span"), stB = host.querySelector(".mesh3d-status b");
  var seq = !!o.photo;
  var T_P = seq ? 1000 : 600, T_E = seq ? 1100 : 800, T_F = seq ? 1000 : 0, T_M = seq ? 1200 : 2600;
  var GOLD = "196,164,107", GOLD_HI = "232,212,160";
  var t0 = performance.now(), raf = 0, alive = true, visible = true, io = null;
  var yaw = 0, pitch = 0, zoom = 1, userTurned = 0, lastFade = 0, drag = null, pinch = null, pointers = {}, pick = -1, pickT = 0;

  if (o.chips) {
    o.chips.innerHTML = ms.map(function (m, i) {
      return '<button type="button" class="mesh3d-chip" data-i="' + i + '"><span>' + m.s + '</span><b>' + m.fmt(m.v) + '</b></button>';
    }).join("") + (o.locked ? '<span class="mesh3d-chip locked">&#128274; ' + (ru ? "ещё " + o.locked + " замеров в полном отчёте" : o.locked + " more in the full report") + '</span>' : "");
    o.chips.onclick = function (e) {
      var b = e.target.closest && e.target.closest("button[data-i]");
      if (!b) return;
      pick = +b.getAttribute("data-i"); pickT = performance.now();
    };
  }
  if ("IntersectionObserver" in window) {
    io = new IntersectionObserver(function (en) { visible = en[0].isIntersecting; });
    io.observe(host);
  }

  var ease = function (x) { return x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3); };
  var autoYaw = function (t) { return Math.sin((t - T_P - T_E) / 2600) * 0.55; };
  function seg(A, B) { g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke(); }

  function pill(x, y, caption, value, alpha, live, d) {
    var W = g.canvas.width, H = g.canvas.height;
    d *= Math.max(0.8, Math.min(1, W / d / 420)); // на узком экране плашки чуть меньше
    g.font = "500 " + (8.5 * d) + "px system-ui, sans-serif";
    var cw = g.measureText(caption.toUpperCase()).width + caption.length * 1.2 * d;
    g.font = "400 " + (20 * d) + "px 'Cormorant Garamond', Georgia, serif";
    var w = Math.max(cw, g.measureText(value).width) + 18 * d, h = 40 * d;
    x = Math.max(6 * d, Math.min(W - w - 6 * d, x - w / 2));
    y = Math.max(6 * d, Math.min(H - h - (seq ? 34 : 6) * d, y - h / 2));
    g.globalAlpha = alpha;
    g.fillStyle = "rgba(14,12,9,.82)";
    g.strokeStyle = "rgba(" + (live ? GOLD_HI : GOLD) + "," + (live ? 0.9 : 0.35) + ")";
    g.lineWidth = d;
    g.beginPath();
    if (g.roundRect) g.roundRect(x, y, w, h, 8 * d); else g.rect(x, y, w, h); // roundRect нет в старых Safari
    g.fill(); g.stroke();
    g.fillStyle = "rgb(138,138,138)";
    g.font = "500 " + (8.5 * d) + "px system-ui, sans-serif";
    if ("letterSpacing" in g) g.letterSpacing = (1.2 * d) + "px";
    g.fillText(caption.toUpperCase(), x + 9 * d, y + 14 * d);
    if ("letterSpacing" in g) g.letterSpacing = "0px";
    g.fillStyle = "rgb(" + GOLD_HI + ")";
    g.font = "400 " + (20 * d) + "px 'Cormorant Garamond', Georgia, serif";
    g.fillText(value, x + 9 * d, y + 33 * d);
    g.globalAlpha = 1;
  }

  function frame(now) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (!visible || !host.isConnected) return;
    var d = window.devicePixelRatio || 1, W = Math.round(cv.clientWidth * d), H = Math.round(cv.clientHeight * d);
    if (!W || !H) return;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    var t = now - t0, tRot = T_P + T_E, tM = tRot + T_F;
    var s = (W * (W / d < 420 ? 0.56 : 0.5) * zoom) / M.span, CX = W / 2, CY = H * (seq ? 0.46 : 0.5);
    var fade = seq ? ease((t - tRot) / T_F) : 1;      // 0 — фото, 1 — чистая сетка в 3D
    lastFade = fade;
    if (!drag && !pinch && t > tRot) yaw = autoYaw(t) * fade + userTurned;
    var cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), f = M.span * 2.6;
    var proj = P.map(function (q, i) {
      // Пока видно фото, сетка лежит на нём как есть; с угасанием фото выпрямляется в анфас.
      var p = P0[i], X = p.X + (q.X - p.X) * fade, Y = p.Y + (q.Y - p.Y) * fade, Z = p.Z + (q.Z - p.Z) * fade;
      var x = X * cy + Z * sy, z = -X * sy + Z * cy, y = Y * cp - z * sp;
      z = Y * sp + z * cp;
      var k = 1 / (1 + fade * z / f);                 // на фото проекция плоская, иначе сетка съедет с лица
      return { x: CX + x * s * k, y: CY + y * s * k, z: z };
    });

    g.clearRect(0, 0, W, H);
    if (o.photo && fade < 1) {
      g.globalAlpha = 0.85 * (1 - fade);
      g.drawImage(o.photo, CX - M.cx * s, CY - M.cy * s, o.photo.width * s, o.photo.height * s);
      g.globalAlpha = 1;
    }
    var zMin = -M.span * 0.3, zMax = M.span * 0.25;
    var depth = function (z) { return 1 - Math.min(1, Math.max(0, (z - zMin) / (zMax - zMin))); }; // ближе — ярче

    var nE = Math.floor(edges.length * ease((t - T_P) / T_E)), i, A, B;
    g.lineWidth = 0.55 * d;
    for (i = 0; i < nE; i++) {
      A = proj[edges[i][0]]; B = proj[edges[i][1]];
      g.strokeStyle = "rgba(" + GOLD + "," + (0.06 + 0.34 * depth((A.z + B.z) / 2)) + ")";
      seg(A, B);
    }
    // Контуры глаз, бровей, губ, носа и овала ярче и со свечением — так маска читается как лицо.
    var cProg = ease((t - T_P - T_E * 0.6) / (T_E * 0.6));
    if (cProg > 0) {
      [[3.2, 0.10], [1.1, 0.75]].forEach(function (lw) {
        g.lineWidth = lw[0] * d;
        MESH3D_CONTOURS.forEach(function (c) {
          var A = proj[c[0]], B = proj[c[1]];
          g.strokeStyle = "rgba(" + GOLD_HI + "," + (lw[1] * cProg * (0.35 + 0.65 * depth((A.z + B.z) / 2))) + ")";
          seg(A, B);
        });
      });
    }
    var nP = Math.floor(order.length * ease(t / T_P)), dotA = 1 - 0.75 * fade * (seq ? 1 : ease((t - tRot) / 600));
    for (i = 0; i < nP; i++) {
      var p = proj[order[i]];
      g.fillStyle = "rgba(" + GOLD_HI + "," + ((0.25 + 0.65 * depth(p.z)) * dotA) + ")";
      g.beginPath(); g.arc(p.x, p.y, d * 0.95, 0, 7); g.fill();
    }
    if (t < tRot) { // луч сканирования сверху вниз
      var yy = CY + (M.top + (M.bottom - M.top) * Math.min(1, (t % T_P) / T_P)) * s;
      var gr = g.createLinearGradient(0, yy - 26 * d, 0, yy + 2 * d);
      gr.addColorStop(0, "rgba(" + GOLD + ",0)"); gr.addColorStop(1, "rgba(" + GOLD_HI + ",.35)");
      g.fillStyle = gr; g.fillRect(CX - M.span * s * 0.6, yy - 26 * d, M.span * s * 1.2, 28 * d);
    }

    // Какие замеры видны: на гейте по шагам и остаются, в отчёте один по кругу или выбранный.
    var shown = [], cur = -1;
    if (t >= tM && ms.length) {
      if (seq) {
        cur = Math.floor((t - tM) / T_M);
        for (i = 0; i <= Math.min(cur, ms.length - 1); i++) shown.push({ i: i, prog: (t - tM - i * T_M) / (T_M * 0.6), live: i === cur });
      } else {
        cur = pick >= 0 ? pick : Math.floor((t - tM) / T_M) % ms.length;
        var since = pick >= 0 ? now - pickT : (t - tM) % T_M;
        shown.push({ i: cur, prog: since / (T_M * 0.35), live: true });
      }
    }
    shown.forEach(function (sh) {
      var m = ms[sh.i], e = ease(sh.prog);
      g.setLineDash(sh.live ? [] : [3 * d, 4 * d]);
      g.lineWidth = (sh.live ? 1.4 : 0.9) * d;
      m.lines.forEach(function (ln, li) {
        var A = proj[ln[0]], B = proj[ln[1]], faint = m.faint && li > 0;
        g.strokeStyle = "rgba(" + (sh.live ? GOLD_HI : GOLD) + "," + ((sh.live ? 0.95 : 0.4) * (faint ? 0.4 : 1)) + ")";
        seg(A, { x: A.x + (B.x - A.x) * e, y: A.y + (B.y - A.y) * e });
        if (sh.live && !faint) {
          g.fillStyle = "rgba(" + GOLD_HI + "," + e + ")";
          [A, B].forEach(function (Q) { g.beginPath(); g.arc(Q.x, Q.y, 2.4 * d, 0, 7); g.fill(); });
        }
      });
      (m.ticks || []).forEach(function (n) { var p = proj[n]; seg({ x: p.x - 10 * d, y: p.y }, { x: p.x + 10 * d, y: p.y }); });
      g.setLineDash([]);
    });
    shown.forEach(function (sh) { // плашки поверх линий, наружу от средней линии лица
      var m = ms[sh.i], A = proj[m.at], e = ease(sh.prog), out = A.x < proj[168].x ? -1 : 1;
      var reach = Math.min(70 * d, W * 0.16), lx = m.above ? A.x : A.x + out * reach, ly = m.above ? A.y - 46 * d : A.y;
      g.strokeStyle = "rgba(" + GOLD + "," + (0.5 * e) + ")"; g.lineWidth = 0.8 * d;
      seg(A, { x: lx, y: ly });
      g.fillStyle = "rgba(" + GOLD_HI + "," + e + ")";
      g.beginPath(); g.arc(A.x, A.y, 2 * d, 0, 7); g.fill();
      pill(lx, ly, m.c || m.s, m.fmt(m.v * e), ease(sh.prog * 1.4), sh.live, d);
    });
    if (o.chips) {
      var bs = o.chips.querySelectorAll("button[data-i]");
      for (i = 0; i < bs.length; i++) bs[i].classList.toggle("on", +bs[i].getAttribute("data-i") === cur);
    }
    if (stA) {
      var ph = t < T_P ? [ru ? "Ставим точки" : "Placing points", nP + " / " + P.length]
        : t < tRot ? [ru ? "Строим сетку" : "Building mesh", nE + (ru ? " рёбер" : " edges")]
        : cur < 0 ? [ru ? "Переходим в 3D" : "Going 3D", ""]
        : cur < ms.length ? [(ru ? "Замер " : "Measure ") + (cur + 1) + (ru ? " из " : " of ") + ms.length, ms[cur].s]
        : [ru ? "Геометрия готова" : "Geometry done", P.length + (ru ? " точек" : " points")];
      stA.textContent = ph[0]; stB.textContent = ph[1];
    }
  }

  // Вращение одним пальцем или мышью, масштаб — щипком, жестом трекпада и кнопками.
  var clampZoom = function (z) { return Math.max(0.6, Math.min(2.6, z)); };
  var gap = function () { var v = Object.keys(pointers).map(function (k) { return pointers[k]; }); return Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y); };
  var count = function () { return Object.keys(pointers).length; };
  cv.addEventListener("pointerdown", function (e) {
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    try { cv.setPointerCapture(e.pointerId); } catch (err) { /* не критично */ }
    if (count() === 2) { drag = null; pinch = { d0: gap(), z0: zoom }; }
    else if (count() === 1) drag = { x: e.clientX, y: e.clientY, yaw: yaw, pitch: pitch };
  });
  cv.addEventListener("pointermove", function (e) {
    if (!pointers[e.pointerId]) return;
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (pinch && count() === 2) { zoom = clampZoom(pinch.z0 * gap() / pinch.d0); return; }
    if (!drag) return;
    yaw = drag.yaw + (e.clientX - drag.x) / 120;
    pitch = Math.max(-0.6, Math.min(0.6, drag.pitch - (e.clientY - drag.y) / 160));
  });
  function release(e) {
    delete pointers[e.pointerId];
    if (count() < 2) pinch = null;
    if (drag && count() === 0) { userTurned = yaw - autoYaw(performance.now() - t0) * lastFade; drag = null; }
  }
  cv.addEventListener("pointerup", release);
  cv.addEventListener("pointercancel", release);
  // Колесо без ctrl листает страницу; щипок на трекпаде приходит как колесо с ctrl.
  cv.addEventListener("wheel", function (e) {
    if (!e.ctrlKey) return;
    e.preventDefault(); zoom = clampZoom(zoom * Math.exp(-e.deltaY * 0.01));
  }, { passive: false });
  host.querySelector(".mesh3d-zoom").addEventListener("click", function (e) {
    var z = e.target.getAttribute && e.target.getAttribute("data-z");
    if (z) zoom = clampZoom(zoom * +z);
  });

  raf = requestAnimationFrame(frame);
  return { stop: function () { alive = false; cancelAnimationFrame(raf); if (io) io.disconnect(); } };
}

// Пример разбора на экране загрузки: 38% открывших сайт уходят, не загрузив фото, и часть —
// потому что не знают, что получат, или боятся грузить лицо. Пример крутится на эталонной
// модели MediaPipe (усреднённое синтетическое лицо, assets/demo-face.json — вершины и рёбра
// из face_landmarker.task), а не на чьём-то фото. Данные грузятся, только когда блок виден.
function initDemo() {
  var card = document.getElementById("demoBlock");
  if (!card) return;
  var cta = document.getElementById("demoCta");
  var dialog = document.getElementById("sampleDialog");
  var sample = document.getElementById("landDemo");
  var home = card.parentNode, next = card.nextSibling;
  if (sample && dialog) {
    sample.addEventListener("click", function () {
      document.getElementById("sampleContent").appendChild(card);
      dialog.showModal();
      dialog.scrollTop = 0;
      loadDemo();
    });
    document.getElementById("sampleClose").addEventListener("click", function () { dialog.close(); });
    dialog.addEventListener("close", function () {
      if (!dialog.open) home.insertBefore(card, next);
    });
  }
  if (cta) cta.addEventListener("click", function () {
    if (dialog && dialog.open) {
      dialog.close();
      jumpToAnalysis();
      return;
    }
    if (frontImg) analyzeBtn.click(); else fileInput.click();
  });
  var io, loaded = false;
  function loadDemo() {
    if (loaded) return;
    loaded = true;
    if (io) io.disconnect();
    fmStep("demo_seen");
    fetch("assets/demo-face.json").then(function (r) { return r.json(); }).then(function (d) {
      // Эталон в сантиметрах, Y вверх, Z к зрителю — переводим в «пиксели кадра», как у живого скана.
      var lm = d.v.map(function (p) { return { x: 500 + p[0] * 40, y: 500 - p[1] * 40, z: -p[2] * 40 }; });
      var metrics = computeFaceMetrics(lm);
      var P = mesh3dPoints(lm, null).P;
      var base = mesh3dMeasures(lm, metrics, P, 0, false), all = mesh3dMeasures(lm, metrics, P, 0, true);
      mesh3dMount(document.getElementById("demoMesh"), { lm: lm, matrix: null, edges: d.e, measures: base,
        chips: document.getElementById("demoChips"), locked: all.length - base.length });
    }).catch(function () {
      var mesh = document.getElementById("demoMesh");
      mesh.hidden = true;
      document.getElementById("demoChips").textContent = lang() === "en"
        ? "3D preview unavailable. Try reloading the page."
        : "Не удалось загрузить 3D-модель. Попробуй обновить страницу.";
    });
  }
  if ("IntersectionObserver" in window) {
    io = new IntersectionObserver(function (entries) {
      if (entries.some(function (entry) { return entry.isIntersecting; })) loadDemo();
    }, { rootMargin: "200px" });
    io.observe(card);
  } else loadDemo();
}

// Блок сетки в отчёте. Только для свежего анализа: у отчёта из истории точки на странице
// могут быть от другого фото.
var _meshReport = null;
function renderMeshBlock(isTeaser, skip) {
  var card = document.getElementById("meshBlock");
  if (!card) return;
  if (_meshReport) { _meshReport.stop(); _meshReport = null; }
  var lm = window._fmLandmarks, metrics = window._fmMetrics;
  if (skip || !lm || !metrics || !MESH3D_EDGES) { card.classList.add("hidden"); return; }
  var M = mesh3dPoints(lm, window._fmPoseMatrix);
  var all = mesh3dMeasures(lm, metrics, M.P, M.yaw, true, window._fmPoseMatrix), base = mesh3dMeasures(lm, metrics, M.P, M.yaw, false, window._fmPoseMatrix);
  _meshReport = mesh3dMount(document.getElementById("reportMesh"), {
    lm: lm, matrix: window._fmPoseMatrix, measures: isTeaser ? base : all,
    chips: document.getElementById("meshChips"), locked: isTeaser ? all.length - base.length : 0,
  });
  card.classList.remove("hidden");
}

function classifyFaceShape(metrics) {
  // Пороги отсчитываются от эталонного лица MediaPipe, спроецированного с 50 см:
  // лоб/скулы 0.974, челюсть/скулы 0.888, длина/ширина 1.337. Форма — это
  // отклонение ОТ этих величин, а не абсолютные числа из учебников.
  //
  // Старая версия ставила порог heart на «лоб >= 0.98 от скул». С прежними
  // точками скул это условие выполнялось ровно на дистанции 30-45 см, то есть
  // на любом селфи, и heart получали практически все.
  var cb   = metrics.cheekboneWidth || 1;
  var jaw  = metrics.jawWidth       || 1;
  var fore = metrics.foreheadWidth  || 1;
  var lengthRatio = metrics.faceHeight / cb;   // эталон 1.34
  var foreCb = fore / cb;                       // эталон 0.97
  var jawCb  = jaw  / cb;                       // эталон 0.89

  var shape;
  if      (lengthRatio >= 1.50)                       shape = "oblong";   // заметно длиннее эталона
  else if (foreCb >= 1.02 && jawCb <= 0.85)           shape = "heart";    // лоб шире обычного, челюсть уже
  else if (foreCb <= 0.93 && jawCb <= 0.85)           shape = "diamond";  // скулы шире и лба, и челюсти
  else if (jawCb >= 0.95)                             shape = "square";   // челюсть почти вровень со скулами
  else if (lengthRatio <= 1.20 && jawCb >= 0.90)      shape = "round";    // короткое и мягкое
  else                                                shape = "oval";     // сбалансированное (по умолчанию)
  return { shape: shape };
}

// -- Process image -----------------------------------------------------
// Срыв скана с причиной: иначе разницу «запустили скан / скан завершён» не объяснить.
// LEFTLOAD — закрыли страницу, пока грузилась модель точек, LEFT — во время анимации.
// ponytail: pagehide на телефоне приходит не всегда (вкладку убили в фоне) — уходы занижены.
var _scanStage = null;
function scanFail(code) { _scanStage = null; fmStep("scan_fail", code); }
window.addEventListener("pagehide", function() { if (_scanStage) scanFail(_scanStage === "load" ? "LEFTLOAD" : "LEFT"); });

// Keep detector coordinates and all measurements at source resolution.
// Only retry on a technical fault, never because a face was not found.
function detectScanFrame(img, fl) {
  var longest = Math.max(img.naturalWidth, img.naturalHeight);
  for (var attempt = 0; attempt < 2; attempt++) {
    var work = document.createElement("canvas");
    var scale = attempt ? Math.min(1, 2048 / longest) : 1;
    try {
      _scanStage = "CANVAS";
      work.width = Math.max(1, Math.round(img.naturalWidth * scale));
      work.height = Math.max(1, Math.round(img.naturalHeight * scale));
      var g = work.getContext("2d");
      if (!g || (g.isContextLost && g.isContextLost())) throw new Error("Canvas unavailable");
      _scanStage = "DRAW";
      if (scale === 1) g.drawImage(img, 0, 0);
      else {
        g.imageSmoothingQuality = "high";
        g.drawImage(img, 0, 0, work.width, work.height);
      }
      if (g.isContextLost && g.isContextLost()) throw new Error("Canvas lost");
      _scanStage = "DETECT";
      var results = fl.detect(work);
      if (!results || !results.faceLandmarks) throw new Error("Invalid landmark result");
      if (attempt && results.faceLandmarks.length) fmStep("scan_recovered");
      return { work: work, results: results };
    } catch (err) {
      work.width = work.height = 0;
      if (attempt || longest <= 2048) throw err;
      fmStep("scan_retry", _scanStage);
    }
  }
}

async function processImage(img, sideImage) {
  try {
    _scanStage = "load";
    var fl = await initFaceLandmarker();
    // Drop the previous preview before allocating a full-size detector input.
    canvas.width = canvas.height = 1;
    cleanImageCanvas = cleanSideCanvas = window.cleanImageCanvas = null;
    var frame = detectScanFrame(img, fl);
    var results = frame.results;
    loadingCard.classList.add("hidden");
    if (!results.faceLandmarks.length) {
      frame.work.width = frame.work.height = 0;
      scanFail("NOFACE"); showError(t("errNoFace"), true); return;
    }
    cleanImageCanvas = window.cleanImageCanvas = frame.work;
    // Keep the original 1:1 profile draw for byte-identical JPEG encoding.
    // Allocate it only after successful detection.
    cleanSideCanvas = null;
    if (sideImage) {
      _scanStage = "SIDE";
      cleanSideCanvas = document.createElement("canvas");
      cleanSideCanvas.width = sideImage.naturalWidth;
      cleanSideCanvas.height = sideImage.naturalHeight;
      cleanSideCanvas.getContext("2d").drawImage(sideImage, 0, 0);
    }
    _scanStage = "anim";
    var raw = results.faceLandmarks[0];
    var w = frame.work.width, h = frame.work.height;
    // z у MediaPipe примерно в том же масштабе, что x, поэтому множитель тот же.
    // Нужен, чтобы оценить поворот головы.
    var lm  = raw.map(function(p) { return { x: p.x * w, y: p.y * h, z: p.z * w }; });
    // Рамка лица в пикселях (не нормализованных 0..1!) для правильного кропа share-карточки.
    (function(){
      var minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
      for (var i = 0; i < lm.length; i++) {
        if (lm[i].x < minx) minx = lm[i].x; if (lm[i].x > maxx) maxx = lm[i].x;
        if (lm[i].y < miny) miny = lm[i].y; if (lm[i].y > maxy) maxy = lm[i].y;
      }
      window._fmFaceBox = { x: minx, y: miny, w: maxx - minx, h: maxy - miny };
    })();
    // lm уже в пикселях кадра (см. raw.map выше), поэтому замеряем прямо по нему.
    var metrics   = computeFaceMetrics(lm);
    var mats = results.facialTransformationMatrixes;
    metrics.pose = (mats && mats[0]) ? headPose(mats[0].data) : null;
    window._fmPoseMatrix = (mats && mats[0]) ? mats[0].data : null; // выпрямление 3D-сетки
    var shapeInfo = classifyFaceShape(metrics);
    window._fmLandmarks = lm;          // карточка, блок пропорций и рендер видео
    window._fmMetrics   = metrics;
    // Маска «человек / фон» для досье считается, пока идёт анимация скана: к гейту уже готова.
    window._fmSeg = null;
    if (dossierOn()) segPerson(cleanImageCanvas).then(function (m) { window._fmSeg = m; });
    // Only the animation and its snapshot use the smaller coordinate space.
    var previewScale = Math.min(1, 1600 / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * previewScale));
    canvas.height = Math.max(1, Math.round(h * previewScale));
    var preview = previewScale === 1 ? lm : raw.map(function(p) {
      return { x: p.x * canvas.width, y: p.y * canvas.height, z: p.z * canvas.width };
    });
    function afterScan() {
      resultsDiv.classList.remove("hidden");
      gateThenAI(metrics, shapeInfo);
    }
    if (!ctx || (ctx.isContextLost && ctx.isContextLost())) {
      fmStep("scan_skip_anim");
      afterScan();
    } else runFaceAnimation(preview, metrics, afterScan);
  } catch (err) {
    console.error(err);
    scanFail(_scanStage === "load" ? "MP" :
      ["CANVAS", "DRAW", "DETECT", "SIDE"].includes(_scanStage) ? _scanStage : "JS");
    showError(t("errGeneric"));
  }
}

// -- Face animation ----------------------------------------------------
function runFaceAnimation(lm, metrics, onComplete) {
  animateScan(lm, metrics, 2300, function() { setTimeout(onComplete, 420); });
}

// easeInOutCubic — плавный разгон/торможение полосы сканирования
function _easeInOut(p) {
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

function animateScan(lm, metrics, duration, onComplete) {
  var t0 = performance.now();
  function frame(now) {
    var progress = Math.min((now - t0) / duration, 1);
    var scanY    = _easeInOut(progress) * canvas.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(cleanImageCanvas, 0, 0, canvas.width, canvas.height);
    // Мягкая градиентная затемняющая маска ниже линии сканирования
    var maskEnd = Math.min(canvas.height, scanY + canvas.height * 0.55);
    var mask = ctx.createLinearGradient(0, scanY, 0, maskEnd);
    mask.addColorStop(0, "rgba(0,0,0,0.12)");
    mask.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = mask;
    ctx.fillRect(0, scanY, canvas.width, canvas.height - scanY);
    drawMeshUpTo(lm, scanY);
    drawScanLine(scanY);
    drawScannerCrosshairs(lm, scanY);
    if (progress < 1) { requestAnimationFrame(frame); return; }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(cleanImageCanvas, 0, 0, canvas.width, canvas.height);
    drawFullMesh(lm);
    animateMeasurements(lm, metrics, onComplete);
  }
  requestAnimationFrame(frame);
}

function drawScanLine(y) {
  if (y <= 0 || y >= canvas.height) return;
  ctx.save();
  // Двусторонний мягкий ореол вокруг луча
  var grad = ctx.createLinearGradient(0, y - 75, 0, y + 28);
  grad.addColorStop(0,   "rgba(196,164,107,0)");
  grad.addColorStop(0.72,"rgba(196,164,107,0.16)");
  grad.addColorStop(1,   "rgba(196,164,107,0)");
  ctx.fillStyle = grad; ctx.fillRect(0, y - 75, canvas.width, 103);
  ctx.shadowColor = "#c4a46b"; ctx.shadowBlur = 22;
  ctx.strokeStyle = "#e8d4a0"; ctx.lineWidth = 1.7;
  ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
  ctx.shadowBlur = 4; ctx.strokeStyle = "rgba(255,250,235,.9)"; ctx.lineWidth = .6; ctx.stroke();
  ctx.restore();
}

function drawScannerCrosshairs(lm, scanY) {
  var targets = [33, 263, 1, 152, 234, 454, 58, 288, 10, 94];
  var cs = Math.max(7, canvas.width * 0.013);
  ctx.save();
  ctx.lineWidth = Math.max(0.6, canvas.width / 900);
  ctx.shadowColor = "rgba(196,164,107,0.9)";
  ctx.shadowBlur = 10;
  targets.forEach(function(idx) {
    var p = lm[idx];
    if (!p || p.y >= scanY - cs * 0.5) return;
    var alpha = Math.min(1, (scanY - p.y) / (cs * 4));
    ctx.strokeStyle = "rgba(196,164,107," + (0.85 * alpha) + ")";
    ctx.beginPath(); ctx.moveTo(p.x - cs, p.y); ctx.lineTo(p.x + cs, p.y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(p.x, p.y - cs); ctx.lineTo(p.x, p.y + cs); ctx.stroke();
    var bs = cs * 0.42;
    ctx.beginPath();
    ctx.moveTo(p.x - cs, p.y - cs + bs); ctx.lineTo(p.x - cs, p.y - cs); ctx.lineTo(p.x - cs + bs, p.y - cs);
    ctx.moveTo(p.x + cs - bs, p.y - cs); ctx.lineTo(p.x + cs, p.y - cs); ctx.lineTo(p.x + cs, p.y - cs + bs);
    ctx.moveTo(p.x - cs, p.y + cs - bs); ctx.lineTo(p.x - cs, p.y + cs); ctx.lineTo(p.x - cs + bs, p.y + cs);
    ctx.moveTo(p.x + cs - bs, p.y + cs); ctx.lineTo(p.x + cs, p.y + cs); ctx.lineTo(p.x + cs, p.y + cs - bs);
    ctx.stroke();
  });
  ctx.restore();
}

function drawMeshUpTo(lm, scanY) {
  ctx.save(); ctx.shadowColor = "rgba(196,164,107,.55)"; ctx.shadowBlur = 5;
  MESH_GROUPS.forEach(function(g) {
    ctx.strokeStyle = "rgba(196,164,107," + g.alpha + ")";
    ctx.lineWidth   = Math.max(.4, canvas.width / 1200 * g.lw);
    g.conns.forEach(function(pair) {
      var pa = lm[pair[0]], pb = lm[pair[1]];
      if (!pa || !pb || pa.y >= scanY || pb.y >= scanY) return;
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
    });
  });
  var dotR = Math.max(0.8, canvas.width / 850);
  ctx.fillStyle = "rgba(196,164,107,.5)"; ctx.shadowBlur = 5;
  for (var i = 0; i < lm.length; i += 2) {
    if (lm[i] && lm[i].y < scanY) { ctx.beginPath(); ctx.arc(lm[i].x, lm[i].y, dotR, 0, Math.PI*2); ctx.fill(); }
  }
  ctx.restore();
}

function drawFullMesh(lm) {
  ctx.save(); ctx.shadowColor = "rgba(196,164,107,.5)"; ctx.shadowBlur = 5;
  MESH_GROUPS.forEach(function(g) {
    ctx.strokeStyle = "rgba(196,164,107," + g.alpha + ")";
    ctx.lineWidth   = Math.max(.4, canvas.width / 1200 * g.lw);
    g.conns.forEach(function(pair) {
      var pa = lm[pair[0]], pb = lm[pair[1]]; if (!pa || !pb) return;
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
    });
  });
  var dotR = Math.max(0.8, canvas.width / 850);
  ctx.fillStyle = "rgba(196,164,107,.45)"; ctx.shadowBlur = 5;
  for (var i = 0; i < lm.length; i += 2) {
    if (!lm[i]) continue;
    ctx.beginPath(); ctx.arc(lm[i].x, lm[i].y, dotR, 0, Math.PI*2); ctx.fill();
  }
  ctx.restore();
}

function animateMeasurements(lm, metrics, onComplete) {
  var snap = document.createElement("canvas");
  snap.width = canvas.width; snap.height = canvas.height;
  var snapshot = snap.getContext("2d");
  if (!snapshot || (snapshot.isContextLost && snapshot.isContextLost())) { fmStep("scan_skip_anim"); onComplete(); return; }
  snapshot.drawImage(canvas, 0, 0);
  var PHASE_DUR = 460;
  var NUM = 4;
  var t0  = performance.now();
  var totalDur = PHASE_DUR * NUM;
  function drawPhase(idx, alpha) {
    ctx.globalAlpha = alpha;
    if (idx === 0) drawCanthalLine(lm);
    if (idx === 1) drawBizygomaticLine(lm);
    if (idx === 2) drawFWHRLabel(lm, metrics);
    if (idx === 3) drawJawSymLine(lm, metrics);
    ctx.globalAlpha = 1;
  }
  function frame(now) {
    var elapsed = now - t0;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(snap, 0, 0);
    for (var i = 0; i < NUM; i++) {
      var ps = i * PHASE_DUR, pe = ps + PHASE_DUR;
      var alpha = elapsed >= pe ? 1 : elapsed >= ps ? (elapsed - ps) / PHASE_DUR : 0;
      if (alpha > 0) drawPhase(i, Math.min(alpha * 2.5, 1));
    }
    if (elapsed < totalDur) { requestAnimationFrame(frame); }
    else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(snap, 0, 0);
      for (var j = 0; j < NUM; j++) drawPhase(j, 1);
      snap.width = snap.height = 0;
      setTimeout(onComplete, 320);
    }
  }
  requestAnimationFrame(frame);
}

function drawCanthalLine(lm) {
  var le = lm[33], re = lm[263];
  if (!le || !re) return;
  // Линию рисуем между внешними уголками, но подписываем настоящим кантальным
  // наклоном. Раньше подписью шёл угол этой линии, то есть завал головы.
  var angle = canthalTiltDeg(lm) || 0;
  var fs = Math.max(9, canvas.width * 0.015);
  ctx.save();
  ctx.strokeStyle = "rgba(196,164,107,0.72)";
  ctx.lineWidth = Math.max(0.7, canvas.width / 1200);
  ctx.setLineDash([Math.max(3, canvas.width / 280), Math.max(4, canvas.width / 180)]);
  ctx.shadowColor = "rgba(196,164,107,.8)"; ctx.shadowBlur = 8;
  ctx.beginPath(); ctx.moveTo(le.x, le.y); ctx.lineTo(re.x, re.y); ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = fs + "px 'SF Mono',Consolas,monospace";
  ctx.fillStyle = "rgba(196,164,107,0.88)"; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
  ctx.shadowBlur = 12;
  ctx.fillText("CANT " + (angle >= 0 ? "+" : "") + angle.toFixed(1) + "°", (le.x + re.x) / 2, Math.max(Math.min(le.y, re.y) - fs * 0.6, fs * 1.2));
  ctx.restore();
}

function drawBizygomaticLine(lm) {
  var lcb = lm[234], rcb = lm[454];
  if (!lcb || !rcb) return;
  var midY = (lcb.y + rcb.y) / 2;
  var pad  = canvas.width * 0.02, tick = canvas.height * 0.013;
  var fs   = Math.max(9, canvas.width * 0.014);
  ctx.save();
  ctx.strokeStyle = "rgba(196,164,107,0.62)";
  ctx.lineWidth = Math.max(0.7, canvas.width / 1200);
  ctx.shadowColor = "rgba(196,164,107,.7)"; ctx.shadowBlur = 8;
  ctx.beginPath(); ctx.moveTo(lcb.x - pad, midY); ctx.lineTo(rcb.x + pad, midY); ctx.stroke();
  [[lcb.x - pad, midY],[rcb.x + pad, midY]].forEach(function(pt) {
    ctx.beginPath(); ctx.moveTo(pt[0], pt[1]-tick); ctx.lineTo(pt[0], pt[1]+tick); ctx.stroke();
  });
  ctx.font = fs + "px 'SF Mono',Consolas,monospace";
  ctx.fillStyle = "rgba(196,164,107,0.82)"; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
  ctx.shadowBlur = 10;
  ctx.fillText("BIZYGOMATIC", (lcb.x + rcb.x) / 2, midY - tick - 3);
  ctx.restore();
}

function drawFWHRLabel(lm, metrics) {
  var fore = lm[10]; if (!fore) return;
  var fs = Math.max(11, canvas.width * 0.018);
  ctx.save();
  ctx.font = "bold " + fs + "px 'SF Mono',Consolas,monospace";
  ctx.fillStyle = "rgba(196,164,107,0.92)"; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
  ctx.shadowColor = "rgba(196,164,107,.95)"; ctx.shadowBlur = 16;
  ctx.fillText("fWHR  " + metrics.widthHeightRatio.toFixed(2), canvas.width / 2, Math.max(fore.y - fs * 2.2, fs * 1.4));
  ctx.restore();
}

function drawJawSymLine(lm, metrics) {
  var ljaw = lm[58], rjaw = lm[288]; if (!ljaw || !rjaw) return;
  var midY = Math.max(ljaw.y, rjaw.y) + canvas.height * 0.025;
  if (midY > canvas.height - 12) midY = (ljaw.y + rjaw.y) / 2;
  var pad  = canvas.width * 0.014, tick = canvas.height * 0.011;
  var fs   = Math.max(9, canvas.width * 0.013);
  ctx.save();
  ctx.strokeStyle = "rgba(196,164,107,0.52)";
  ctx.lineWidth = Math.max(0.6, canvas.width / 1400);
  ctx.shadowColor = "rgba(196,164,107,.6)"; ctx.shadowBlur = 6;
  ctx.beginPath(); ctx.moveTo(ljaw.x - pad, midY); ctx.lineTo(rjaw.x + pad, midY); ctx.stroke();
  [[ljaw.x - pad, midY],[rjaw.x + pad, midY]].forEach(function(pt) {
    ctx.beginPath(); ctx.moveTo(pt[0], pt[1]-tick); ctx.lineTo(pt[0], pt[1]+tick); ctx.stroke();
  });
  ctx.font = fs + "px 'SF Mono',Consolas,monospace";
  ctx.fillStyle = "rgba(196,164,107,0.78)"; ctx.textAlign = "center"; ctx.textBaseline = "top";
  ctx.shadowBlur = 8;
  // Число симметрии здесь больше не пишем: на 3D-сетке своя, по отражению половин лица,
  // а две разные цифры за минуту выглядели бы ошибкой. symmetryScore по-прежнему уходит модели.
  ctx.restore();
}

// -- AI call -----------------------------------------------------------
/* ═══════════ Общая калибровка балла ═══════════
   Один и тот же текст уходит и в обычный анализ, и в Who Moggs. Раньше
   калибровка была только в обычном анализе, а в сравнении стояло голое
   «оцени по шкале PSL 1-10» — модель там скатывалась к своей обычной
   завышенной оценке, и одно и то же лицо получало заметно разные баллы
   в двух режимах. Тиры тоже прописаны прямо здесь, чтобы балл и подпись
   под ним не расходились. */
var PSL_SCALE_HEAD =
  "PSL SCORING -- TWO DIFFERENT SCALES, never mix them up.\n"
  + "THE OVERALL SCORE (\u041e\u0411\u0429\u0418\u0419_\u0411\u0410\u041b\u041b) is PSL on the looksmax.org scale from 0 to 8. Every whole point is one standard deviation of male attractiveness, and 4 is the exact average. The tier shown to the user comes from this number, so the decimal must be deliberate:\n";
// В разборе балл считаем мы по десяти числам, поэтому модели его писать нечем и незачем:
// пока в промпте остаётся хоть одно упоминание ОБЩИЙ_БАЛЛ, она пишет своё число и
// подгоняет под него вердикт вместе с названием тира.
var PSL_SCALE_HEAD_METHOD =
  "PSL SCORING -- TWO DIFFERENT SCALES, never mix them up.\n"
  + "THE OVERALL SCORE is computed from your ten numbers above -- you do not write it, and you never see it. Bands, for context only:\n";
var PSL_SCALE_BANDS =
  "- below 2.4 Subhuman: severe deformity or disproportion\n"
  + "- 2.4-2.9 Sub-3: clearly unattractive, pronounced disproportion\n"
  + "- 3.0-3.5 LTN: below average, one or two clear weaknesses\n"
  + "- 3.6-4.5 MTN: the average man, the middle of the street -- most people belong here, and 4.0 is the exact average\n"
  + "- 4.6-5.2 HTN: attractive, noticeably above the crowd (top ~17%)\n"
  + "- 5.3-5.7 Chadlite: model benchmark, a fashion agency would sign him (top ~2%)\n"
  + "- 5.8-6.5 Chad: a working top model or a film star at his peak (about 1 in 400 and rarer)\n"
  + "- 6.6-7.3 Adam-lite: one of the best-looking men alive (about 1 in 20 000 and rarer)\n"
  + "- 7.4-8 True Adam: the theoretical ceiling, practically never\n"
  + "As a sanity check across all men: about 6 in 100 score below 3, 38 in the 3s, 42 in the 4s, 6 in the 5s, and fewer than 1 in 500 reach 6. The people uploading here are ordinary men, not a model agency. Defaulting everyone to 4.5-5 is a failure.\n"
  + "\nCATEGORY SCORES (the eight features) use a SEPARATE 0-10 scale: 5 is an ordinary feature, 6 a clearly good one, 7 a model-grade one that could carry a fashion shoot by itself, 8 among the best you will ever see, 9 or more essentially never. An ordinary face has most categories between 4 and 6. A plainly weak feature is 3-4, a deformed one 1-2.\n"
  + "When torn between two adjacent scores for an ORDINARY face, pick the lower one -- but this rule applies in the middle of the range only, NEVER at the top.\n"
  + "\nTHE HTN GATE -- crossing from MTN into HTN at PSL 4.6 is a real claim, not a rounding choice. Before you write PSL 4.6 or higher, ask yourself: walking down a busy street, would this face be better looking than roughly five out of every six men you pass? If not, it belongs below 4.6. An unremarkable but perfectly pleasant face -- clean skin, nothing wrong with it, nothing that turns a head -- is PSL 4.0-4.4, NOT 5.\n"
  + "\nWORKED ANCHORS for the overall PSL -- match the face against these before choosing a number:\n"
  + "- A young man in a phone selfie, clean skin, even symmetry, straight nose, nothing structurally wrong, but soft jaw definition and flat cheekbones, nobody would look twice: PSL 4.1. Clean skin and the absence of flaws do NOT lift him out of MTN -- an absence of weaknesses is exactly what MTN means.\n"
  + "- The same face plus one genuine standout feature -- real gonial definition, or hunter eyes with positive tilt, or high projected cheekbones: PSL 4.4.\n"
  + "- Two or three such strengths coinciding, the person friends call good-looking: PSL 4.8.\n"
  + "- Agency-signable bone structure across the board: PSL 5.5.\n"
  + "- A working top model or a film star at his peak: PSL 6.2-6.5.\n"
  + "- Several clear weaknesses at once -- recessed chin, negative canthal tilt, wide flat nose, puffy undefined jaw: PSL 2.7-3.2.\n"
  + "Note where the jump happens: crossing 4.6 requires a NAMED structural strength you can point to in this photo, not merely tidy skin, decent grooming, or the lack of anything ugly.\n"
  + "\nTOP-END: a face that could realistically be signed by a fashion agency -- sharp defined jawline, prominent cheekbones, hunter eyes, strong harmony -- MUST NOT land below PSL 5.2. Underrating a genuinely beautiful face is exactly as wrong as inflating an ordinary one. Both destroy the tool's credibility.\n\n"
  + "WEIGHTING -- the overall is NOT a plain average of the categories. Bone structure and harmony (jawline, midface, eyes, symmetry, overall proportion) dominate it. Skin, grooming and styling are SURFACE traits: they can move the overall by a few tenths, never by whole points. A structurally elite face with a bad haircut is still an elite face and still PSL 5.4+.\n\n"
  + "GROOMING IS NOT FASHION TASTE: score the STATE of grooming (hair health, brow tidiness, beard upkeep, skin care), not whether the style is to your taste. A deliberately messy or long editorial haircut is a STYLE CHOICE, not a defect -- do not punish it. Reserve low grooming scores for genuine neglect.\n\n"
  + "Use one decimal place everywhere. If two categories genuinely deserve the same number, give them the same number -- do NOT nudge a score up or down just to make it look distinct.";
// Шкала для разбора: без абзацев про выбор ОБЩЕГО БАЛЛА. Модель его больше не пишет,
// а эти правила («при сомнении выбирай меньшую», ворота HTN, якоря в PSL, взвешивание
// общего балла) продолжали давить десять оценок по шкале таблицы вниз. Замер 06.10 на
// 24 лицах с ними: смещение −0.20, ошибка 0.446, тир 50% — выигрыш методики съедался
// целиком, верхняя полоса проваливалась на 1.0.
var PSL_SCALE_BANDS_METHOD =
"- below 2.4 Subhuman: severe deformity or disproportion\n"
  + "- 2.4-2.9 Sub-3: clearly unattractive, pronounced disproportion\n"
  + "- 3.0-3.5 LTN: below average, one or two clear weaknesses\n"
  + "- 3.6-4.5 MTN: the average man, the middle of the street -- most people belong here, and 4.0 is the exact average\n"
  + "- 4.6-5.2 HTN: attractive, noticeably above the crowd (top ~17%)\n"
  + "- 5.3-5.7 Chadlite: model benchmark, a fashion agency would sign him (top ~2%)\n"
  + "- 5.8-6.5 Chad: a working top model or a film star at his peak (about 1 in 400 and rarer)\n"
  + "- 6.6-7.3 Adam-lite: one of the best-looking men alive (about 1 in 20 000 and rarer)\n"
  + "- 7.4-8 True Adam: the theoretical ceiling, practically never\n"
  + "As a sanity check across all men: about 6 in 100 score below 3, 38 in the 3s, 42 in the 4s, 6 in the 5s, and fewer than 1 in 500 reach 6. The people uploading here are ordinary men, not a model agency. Defaulting everyone to 4.5-5 is a failure.\n"
  + "\nCATEGORY SCORES (the eight features) use a SEPARATE 0-10 scale: 5 is an ordinary feature, 6 a clearly good one, 7 a model-grade one that could carry a fashion shoot by itself, 8 among the best you will ever see, 9 or more essentially never. An ordinary face has most categories between 4 and 6. A plainly weak feature is 3-4, a deformed one 1-2.\n"
  + "\nTOP-END: a face that could realistically be signed by a fashion agency -- sharp defined jawline, prominent cheekbones, hunter eyes, strong harmony -- MUST NOT land below PSL 5.2. Underrating a genuinely beautiful face is exactly as wrong as inflating an ordinary one. Both destroy the tool's credibility.\n\n"
  + "GROOMING IS NOT FASHION TASTE: score the STATE of grooming (hair health, brow tidiness, beard upkeep, skin care), not whether the style is to your taste. A deliberately messy or long editorial haircut is a STYLE CHOICE, not a defect -- do not punish it. Reserve low grooming scores for genuine neglect.\n\n"
  + "Use one decimal place everywhere. If two categories genuinely deserve the same number, give them the same number -- do NOT nudge a score up or down just to make it look distinct.\n"
  + "\nTHE TEN RATING LINES ARE JUDGED ONLY ON THE REFERENCE GUIDE SCALE above, where 5 is an ordinary man. Nothing else in this prompt lowers or raises them: the PSL bands, the tier names and the category rules are about other numbers, not about those ten. Judge each of the ten on the reference scale alone.";

var PSL_SCALE_PROMPT = PSL_SCALE_HEAD + PSL_SCALE_BANDS;
var PSL_SCALE_PROMPT_METHOD = PSL_SCALE_HEAD_METHOD + PSL_SCALE_BANDS_METHOD;

// Обрыв сети на телефоне (NET в /funnel, ~15 в день) повторяем один раз, но только если
// запрос упал быстро. Воркер списывает анализ после ответа модели, а модель думает дольше
// FETCH_RETRY_MS, поэтому быстрый обрыв значит, что до списания дело не дошло. Долгий обрыв
// не повторяем: ответ мог быть уже готов и списан, а повтор того же фото списал бы ещё раз.
var FETCH_RETRY_MS = 4000;
async function fetchAiOnce(body) {
  // Ждём сеть до отправки фото. После долгого обрыва не дублируем платный запрос.
  async function waitForConnection() {
    if (typeof window === "undefined" || navigator.onLine !== false) return;
    await new Promise(function (resolve) {
      function finish() { clearTimeout(timer); window.removeEventListener("online", finish); resolve(); }
      var timer = setTimeout(finish, 10000);
      window.addEventListener("online", finish);
    });
    if (navigator.onLine === false) throw new Error("Network offline");
  }
  await waitForConnection();
  var t0 = Date.now();
  try {
    return await fetch(WORKER_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: body });
  } catch (e) {
    if (Date.now() - t0 > FETCH_RETRY_MS || !/fetch|network|load failed/i.test(String(e && e.message))) throw e;
    await new Promise(function (r) { setTimeout(r, 1500); });
    await waitForConnection();
    return await fetch(WORKER_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: body });
  }
}

async function callAI(metrics, shapeInfo) {
  var aiReport    = document.getElementById("aiReport");
  var aiError     = document.getElementById("aiError");
  var aiErrorText = document.getElementById("aiErrorText");
  var hasSide     = !!cleanSideCanvas;
  startAIHUD(hasSide);
  aiReport.classList.add("hidden");
  aiError.classList.add("hidden");
  var sym        = Math.round(metrics.symmetryScore * 100);
  var fwhr       = metrics.widthHeightRatio.toFixed(2);
  var cbJawRatio = (metrics.cheekboneWidth / metrics.jawWidth).toFixed(2);
  // Кантальный наклон считаем сами. Раньше модель ставила глаза на глаз, а подпись
  // CANT на канвасе вообще показывала завал головы, а не наклон глаз.
  var tiltNote = "";
  if (typeof metrics.canthalTilt === "number") {
    var tv = (metrics.canthalTilt >= 0 ? "+" : "") + metrics.canthalTilt.toFixed(1);
    var pitchDeg = metrics.pose ? Math.abs(metrics.pose.pitch) : 0;
    tiltNote = "\n- Canthal tilt, measured on each eye from the inner to the outer corner and corrected for head roll: " + tv + " deg"
      + (pitchDeg > TILT_PITCH_LIMIT
          ? " -- UNRELIABLE, the head is tipped " + Math.round(pitchDeg) + " deg up/down, judge the tilt from the photo instead"
          : " (on these landmarks an ordinary male face measures about +4; +7 or more reads clearly positive, +1 or less reads neutral to negative)");
  }

  // Какое именно лицо оценивать. На фото рядом может стоять второй человек, и
  // модель тогда не знает, кого разбирать: в одном прогоне брала одного, в
  // другом — другого, отсюда и расхождение баллов. Рамку даёт детектор, она
  // всегда указывает на то же лицо, по которому посчитана вся геометрия.
  var targetFaceNote = "";
  // cleanImageCanvas по имени, а не через window: переменная объявлена через let
  // и свойством window не становится — иначе сюда попадал пустой canvas 300x150
  // и проценты выходили трёхзначными.
  var fb = window._fmFaceBox;
  var ic = (typeof cleanImageCanvas !== 'undefined' && cleanImageCanvas) ? cleanImageCanvas : canvas;
  if (fb && ic && ic.width) {
    var cxPct = Math.round((fb.x + fb.w / 2) / ic.width * 100);
    var cyPct = Math.round((fb.y + fb.h / 2) / ic.height * 100);
    var wPct  = Math.round(fb.w / ic.width * 100);
    targetFaceNote = "WHICH FACE TO ANALYSE: exactly one face is being measured here -- its centre sits at "
      + cxPct + "% of the image width and " + cyPct + "% of its height, and it spans about "
      + wPct + "% of the width. If anyone else is visible in the photo, ignore them completely: "
      + "every score and every observation must describe ONLY that one face.";
  }

  // Как человек держал камеру. Наклон вверх-вниз искажает все вертикальные
  // отношения (длина лица, fWHR, длина носа) на величину до 15-25% — это больше,
  // чем реальная разница между разными людьми. Поворот вбок механически занижает
  // симметрию. Завал вбок мы компенсируем сами, о нём модели знать не нужно.
  var P = metrics.pose;
  var poseNote = "";
  if (P) {
    poseNote = " -- HEAD POSE, read this before judging symmetry or any vertical proportion: turned sideways "
      + Math.round(Math.abs(P.yaw)) + " deg, tipped up/down " + Math.round(Math.abs(P.pitch))
      + " deg, total deviation from a straight-on shot " + Math.round(P.offFrontal) + " deg."
      + " Sideways turn mechanically lowers the symmetry number (roughly -13 points at 10 deg, -35 at 15) without any real asymmetry -- add that back."
      + " Up/down tip compresses or stretches face length, fWHR and nose length by up to 15-25%."
      + (P.offFrontal > 15
          ? " THIS SHOT IS WELL OFF FRONTAL: treat the geometric numbers as unreliable and judge those traits from the photo itself."
          : " This shot is close enough to frontal for the numbers to be trustworthy.");
  }
  var jawInstruction = hasSide
    ? "You are given TWO separate images: the first is the frontal photo, the second is the PROFILE (side view). You MUST use the second photo (profile) to assess gonial angle, ramus height, chin projection, submental angle and nose profile (dorsum, tip projection). In the ДЖОУЛАЙН_MANDIBLE and НОС_NOSE sections, explicitly rely on what is visible in the profile."
    : "Only a frontal photo is given -- no profile is attached. For ДЖОУЛАЙН_MANDIBLE, honestly assess what IS visible from the front: bigonial width, jaw taper, chin width and frontal definition. Add a short note '" + (lang() === "ru" ? "-- оценка по анфас, профиль не предоставлен." : "-- frontal-only estimate, no profile provided.") + "' Be slightly more conservative (gonial angle and chin projection aren't fully visible), but do NOT artificially lowball -- a well-defined jaw seen from the front can still score 6-7.";
  var maxillaInstruction = hasSide
    ? "For МИДФЕЙС_MAXILLA use the SECOND image (profile) -- sagittal maxillary projection (forward/recessed) is reliably and specifically assessed from the profile: upper jaw position relative to the forehead-to-chin line, nasolabial angle from the side, cheekbone projection from the side."
    : "No profile is available for МИДФЕЙС_MAXILLA -- sagittal projection (forward/recessed) CANNOT be reliably assessed from a single frontal photo, this is fundamentally a profile-dependent trait. Do NOT write 'recessed maxilla' or any other confident verdict by default unless you see clear frontal indicators (visibly flat/sunken midface, a strongly negative nasolabial angle, cheekbones that visually don't project). If nothing concerning is visible from the front, write a neutral-to-positive note (normal projection, nothing notable) and do NOT lowball the score at random. If you do choose to assess it, add the note '" + (lang() === "ru" ? "-- приблизительно, по одному анфас-фото без профиля." : "-- approximate, frontal-only, no profile.") + "'";
  var prompt = "TWO FAILURE MODES, BOTH EQUALLY BAD: (1) scoring a face with real visible flaws generously just to be polite, and (2) refusing a genuinely model-tier face its real number because you are trying to look strict. You are a professional looksmaxxing analyst known specifically for being willing to score genuinely below-average faces low without softening -- that willingness is your defining trait and the entire reason this tool exists (a tool that never goes below average is useless and dishonest). Being 'nice' by inflating a low score is a FAILURE, not kindness. " + personaPrompt() + (lang() === "ru" ? " Write all explanatory text in Russian -- the format hints below are in English, they are instructions only, not something to translate or copy verbatim." : " Write all explanatory text and recommendations in English.") + " Keep the metric label keys (\u041e\u0411\u0429\u0418\u0419_\u0412\u0415\u0420\u0414\u0418\u041a\u0422, \u0421\u0418\u041c\u041c\u0415\u0422\u0420\u0418\u042f, etc.) EXACTLY as given in Cyrillic regardless of output language -- these are fixed parser keys, never translate or alter them." + "\n\n" + PSL_SCALE_PROMPT_METHOD + " Example of what an honest low score sounds like (tone reference, do not copy verbatim): \"\u0414\u0416\u041e\u0423\u041b\u0410\u0419\u041d_MANDIBLE: 3.4/10 -- soft, poorly defined jawline, gonial angle visually obtuse, weak chin, no clear submental boundary\" -- that is the tone a genuine low score must have, no softening, no apologetic hedging." + "\n\nSPREAD: score each category strictly on its own merits. If the face is genuinely uneven the numbers will differ by themselves; if two categories deserve the same number, give them the same number. NEVER invent a weakness just to widen the spread, and never nudge a score off its honest value to avoid a repeat. If a face is genuinely consistent and strong across the board, say so and let every category sit high; that is what a model-tier face looks like." + "\n\nBREVITY -- THIS IS A HARD REQUIREMENT, NOT A STYLE PREFERENCE: the sentence on a rating line is EXACTLY ONE sentence, at most 18 words, naming only the two or three concrete features that actually drove that number. No preamble, no restating the label, no hedging clauses, no closing summary. This terseness applies ONLY to the eight rating sentences -- the recommendations section stays detailed. Do not copy text between sections, do not repeat the overall verdict inside categories, do not duplicate the same observation twice." + "\n\nLOOK CAREFULLY at the actual photo for the cheekbones and overall face shape -- the geometric face-shape label below is only a ROUGH approximation from 2D landmarks and is OFTEN WRONG (it's computed from a handful of 2D points and easily thrown off by head angle/tilt). Determine the real face shape and cheekbone projection ONLY from what you visually see in the photo -- treat the geometric label as unreliable background noise, not a hint to lean on. If your visual read disagrees with the label, IGNORE the label completely and go with what you see." + "\n\nSKIN -- DO NOT INVENT BLEMISHES: only mention acne, scarring, redness or pores if you can ACTUALLY SEE them in the photo. If the skin looks clear/clean, say exactly that and score accordingly high -- never default to mentioning acne/imperfections as a generic checklist item when none are visible. Photo quality/lighting/compression can hide minor texture -- when in doubt, don't invent a flaw that isn't clearly visible." + "\n\nLIGHTING/ANGLE CAUTION: harsh side/back lighting or a steep up/down camera angle can create dramatic shadows that IMITATE a strong jawline/gonial angle/maxilla projection or hooded/hunter eyes, even when the underlying bone structure is average -- mentally picture the same face under neutral frontal lighting before scoring jaw/maxilla/eyes, and don't let shadow alone justify a high score. This cuts both ways -- don't deliberately lowball a face just because it's dramatically lit either, if the strong features are genuinely visible independent of the lighting, score them fairly." + "\n\nSCORE FORMAT -- CRITICAL: use a decimal number with EXACTLY ONE digit after the point (4.1, 4.8, 5.4, 3.6, and 5.0 is allowed too). Two ratings MAY share the same number when they honestly deserve it. Do NOT write square brackets [ ], placeholder words, or hint text in your reply -- replace the hint under each label with your own finished text about this photo." + "\n\nINTERNAL STEP (do not output this step): first mentally describe what you actually see in the photo -- eye shape, cheekbones, skin, nose, hair, proportions -- and only then assign scores consistent with what you observed. The overall score is a weighted impression of the categories, not a random number." + "\n\nCRITICAL -- no generic boilerplate. Base every single observation on what you ACTUALLY SEE in THIS specific photo: this person's real eye shape, hair, skin, exact proportions, distinctive details. Never write a sentence that could apply to any face. Two different people must produce clearly different reports." + "\n\n" + targetFaceNote + "\n\nGeometric data (MediaPipe, APPROXIMATE -- verify against the photo):\n- Approx. face shape (rough, may be wrong): " + shapeInfo.shape + "\n- Facial symmetry: " + sym + "%" + poseNote + "\n- fWHR: " + fwhr + " (masculine ideal 1.9-2.1)" + tiltNote + "\n- Cheekbone-to-jaw taper ratio: " + cbJawRatio + " (measured on our landmark set, where an average face is 1.13; above ~1.20 means a notably tapered jaw, below ~1.05 a wide/square one)\n- Widths relative to bizygomatic (=1.00): forehead " + (metrics.foreheadWidth / (metrics.cheekboneWidth || 1)).toFixed(2) + ", bigonial " + (metrics.jawWidth / (metrics.cheekboneWidth || 1)).toFixed(2) + " -- for reference, an average face measures forehead 0.97 and bigonial 0.89 on these same points\n- Face length to bizygomatic width: " + (metrics.faceHeight / (metrics.cheekboneWidth || 1)).toFixed(2) + " (average face: 1.34)" + "\n\n" + jawInstruction + "\n\n" + maxillaInstruction + "\n\nAnalyze each category in detail. Reply STRICTLY in this format (no markdown, no asterisks, plain text only):\n\n" + METHOD_INSTRUCTIONS + "\n\n\u041e\u0411\u0429\u0418\u0419_\u0412\u0415\u0420\u0414\u0418\u041a\u0422:\nAppearance verdict: honest but balanced, strengths first, then weaknesses. Exactly 2-3 sentences. NEVER name a tier (MTN, HTN, Chadlite, Chad, Adam-lite, Sub-3, LTN) anywhere in your reply and never state an overall number: the interface shows both, computed from your ten numbers, and a word that disagrees with them reads as a mistake.\n\nTHE EIGHT SENTENCES -- THIS OVERRIDES \"no extra words\" ABOVE. Write the ten rating lines ONCE, at the very start of your reply, and never repeat the list afterwards. Eight of them are shown to the user as named categories, so those eight carry the number AND one sentence on the same line, in this shape:\nHARMONY: 6.5 -- one sentence\nWrite the sentence for HARMONY, ANGULARITY, DIMORPHISM, SYMMETRY, EYES, MOUTH, NOSE and EARS. SKIN and HAIR stay bare numbers with no sentence. In each sentence name only the 2-3 most decisive of:\n- HARMONY: facial thirds and fifths, facial width to height, how the parts fit together.\n- ANGULARITY: mandible definition, gonial angle (ideal 120-125 deg), ramus height, taper ratio " + cbJawRatio + ", chin projection, submental angle, maxillary projection (forward or recessed), midface length, zygomatic arch, malar eminence, cheek hollowness.\n- DIMORPHISM: brow ridge, jaw mass, overall robustness, how male the face reads.\n- SYMMETRY: measured symmetry = " + sym + "%. On this measurement almost every real face lands at 88-97%, plain faces included, so this number by itself NEVER earns more than 6. A turned or tilted head lowers it without any real asymmetry. 5 = normal everyday symmetry, with small differences you notice only when looking for them; 6 = noticeably even; 7 = model level, strikingly mirror-like; 8 or more = near-perfect, practically never. Go below 5 only for asymmetry visible without looking for it: a jaw or chin shifted to one side, eyes at clearly different heights, a nose bent to one side, one half of the face clearly fuller. Cite the specifics you see.\n- EYES: canthal tilt (positive, negative or neutral), hunter vs prey eyes, lid hooding, orbital rim projection, IPD vs norm, scleral show, periorbital darkness.\n- MOUTH: lip ratio ~1:1.6, vermillion, philtrum, Cupid's bow, teeth alignment and shade.\n- NOSE: dorsum, tip projection, nasal tip rotation, alar width vs intercanthal distance, NLH, bridge deviation.\n- EARS: how far they stick out, size relative to the head." + "\n\n\u0420\u0415\u041a\u041e\u041c\u0415\u041d\u0414\u0410\u0426\u0418\u0418:\nGive 8-9 specific, detailed recommendations tailored to this exact face. Two traits carry real weight in the rating above and are fixable, so name them whenever the photo actually shows them: ears that visibly stick out (a haircut that covers them, otoplasty as a hardmax) and teeth that are crooked or stained (hygienist, whitening, aligners). They are already part of your EARS and MOUTH ratings -- do not re-score them here, just say what to do about them. Each on ONE numbered line, 1-2 sentences explaining WHY it will work for these proportions and what effect it gives. Softmax first (haircut/style matched to face shape, beard/stubble, brows, skincare, posture/posing, flattering photo angles, body fat -- ONLY if the photo actually shows facial puffiness/softness, and if recommending weight loss keep it to a realistic 2-5kg or 3-5% body fat, NEVER write numbers above 5kg -- that changes the face far less than it seems and larger numbers look absurd; if there's no visible fat puffiness, don't mention weight loss at all), then Hardmax (procedures) with rationale and a realistic outcome. No generic phrases -- only what actually applies to this person.\n1. Softmax: ...\n2. Softmax: ...\n3. Softmax: ...\n4. Softmax: ...\n5. Softmax: ...\n6. Hardmax: ...\n7. Hardmax: ...\n8. Hardmax: ...";

  try {
    // Фронт и профиль шлём ОТДЕЛЬНЫМИ изображениями (не склеиваем), чтобы модель
    // явно видела профиль и учитывала его в челюсти/носе.
    // После ухода на оплату фото пересжимается из сохранённой копии, и байты уже другие —
    // воркер не узнал бы снимок и собрал новый разбор с другим баллом. Поэтому шлём ровно то,
    // что ушло в первый раз (оно сохранено вместе с фото, см. saveResumePhotos).
    var images = _resumeSent && _resumeSentFor === frontImg ? _resumeSent : [oneToBase64(cleanImageCanvas || canvas)];
    if (images !== _resumeSent && cleanSideCanvas) images.push(oneToBase64(cleanSideCanvas));
    _resumeSent = null; _lastSent = images; _lastSentFor = frontImg;
    var acc = getAccount();
    var body = JSON.stringify({ priceVersion: 1, previewVersion: 1, prompt: prompt, images: images, token: acc ? acc.token : null, lang: lang(), stable: STABLE_SCORE, guestFree: freeGuestOn() });
    var netStart = Date.now(), netStage = "request";
    var res = await fetchAiOnce(body);
    if (!res.ok) throw new Error("HTTP " + res.status);
    netStage = "body";
    var data = await res.json();
    netStage = "done";
    if (data.error) { if (data.error === "pay") fmStep("gate_pay"); else fmStep("ai_fail", data.code || data.error); stopAIHUD(); showGate(data); return; }
    var reportText = data.text || t("emptyAnswer");
    // Дерзкий режим — второй запрос поверх готового отчёта (балл считает нейтральный
    // промпт, см. personaPrompt). Ждём его ДО показа: иначе человек видит вежливый разбор,
    // который через пару секунд подменяется дерзким. Если переписать не вышло — показываем
    // вежливый, он с верным баллом.
    if (isEdgyTone() && data.text) {
      setAIHUDPhase(t("hudRoasting"));
      var roasted = await roastReport(reportText, acc);
      if (roasted) reportText = roasted;
    }
    stopAIHUD();
    if (data.offerEndsAt) _fmOffer = { until: data.offerEndsAt, pct: data.offerPct || 0 };
    _upgradeReportId = data.upgradeId || null;
    renderAIReport(reportText, false, !!data.teaser, data.freeTip);
    window.FRCheckout?.open(_upgradeReportId);
    aiReport.classList.remove("hidden");
    fmStep("result");loginMark("result");
    // Pro строится поверх нейтрального текста (не дерзкого): числа те же, а проза ровнее.
    _lastReport = data.teaser ? null : { text: data.text || "", images: images };
    if (_lastReport) proAfterReport();
    // Подписи про сохранённый отчёт здесь намеренно нет. Повтор того же снимка ничем не
    // отличается от первого разбора: конвейер детерминированный (замер 30.09 - 20 повторов
    // из 20 совпали до десятой), значит модель вернула бы ровно этот же текст, и анализ
    // списывается так же. Отличать нечего, а подпись только сеяла сомнение в оценке.
    // Флаг data.cached воркер по-прежнему шлёт - он нужен для логов и счётчика gc:{дата}.
    // Обновляем чип квоты по факту списания.
    if (typeof data.creditsLeft !== "undefined") updateQuotaChip(data.freeLeft, data.creditsLeft, data.subscribed);
    if (data.cashback) showCashbackToast();
  } catch (err) {
    var em = String(err && err.message || ""), hm = /^HTTP (\d{3})/.exec(em);
    var network = /fetch|network|load failed/i.test(em) && (netStage === "request" || netStage === "body");
    var reason = em === "Network offline" ? "NET-OFF" : netStage === "body" ? "NET-BODY" :
      Date.now()-netStart > FETCH_RETRY_MS+1500 ? "NET-SLOW" : "NET-FAST";
    var code = hm ? "H"+hm[1] : network ? reason : "JS";
    function recordFailure() { fmStep("ai_fail", code); }
    if (network && navigator.onLine === false) window.addEventListener("online", recordFailure, {once:true});
    else recordFailure();
    stopAIHUD();
    if (network) {
      var stale = aiError.querySelector(".gate-actions");
      if (stale) stale.remove();
      aiErrorText.textContent = (lang()==="ru" ?
        "Связь прервалась. Проверь интернет и баланс перед повтором. Если анализ списался, напиши в поддержку. " :
        "Connection lost. Check your connection and balance before retrying. If a credit was used, contact support. ") + code;
      var help = document.createElement("a");
      help.className="gate-actions"; help.href="https://t.me/FaceRateSupport_bot";
      help.target="_blank"; help.rel="noopener"; help.textContent=t("errSupport");
      aiError.appendChild(help);
    } else aiErrorText.textContent = t("errPrefix") + err.message;
    aiError.classList.remove("hidden");
  }
}

// Показ «гейта»: вход / подписка / оплата — вместо отчёта.
function showGate(data) {
  var aiError = document.getElementById("aiError");
  var aiErrorText = document.getElementById("aiErrorText");
  aiErrorText.textContent = data.text || t("gateRestricted");
  var old = aiError.querySelector(".gate-actions");
  if (old) old.remove();
  var box = document.createElement("div");
  box.className = "gate-actions";
  if (data.error === "auth") {
    var b = document.createElement("button");
    b.className = "btn-primary"; b.type = "button"; b.innerHTML = t("pwLoginBtn");
    b.addEventListener("click", function(){ backToUploadTop(); });
    box.appendChild(b);
  } else if (data.error === "sub") {
    var a = document.createElement("a");
    a.className = "btn-primary gate-link"; a.href = "https://t.me/wwwfacerateru"; a.target = "_blank"; a.rel = "noopener";
    a.innerHTML = t("pwSubBtn");
    box.appendChild(a);
    var hint = document.createElement("p");
    hint.className = "gate-hint"; hint.textContent = t("gateHint");
    box.appendChild(hint);
  } else if (data.error === "model") {
    // Повтор имеет смысл не всегда: отклонённое фото и нечитаемый файл вторым
    // заходом не починятся, там нужен другой снимок.
    var RETRYABLE = ["E-RATE", "E-BAL", "E-UP", "E-LEN", "E-NET"];
    // Повтор того же снимка чинит только то, что сломалось на нашей стороне. Если фото
    // отклонили или не смогли открыть, нужен ДРУГОЙ кадр — туда и ведём, иначе человек
    // жмёт «ещё раз» и получает ту же ошибку.
    var canRetry = !!frontImg && (!data.code || RETRYABLE.indexOf(data.code) >= 0 || /^E-\d/.test(data.code));
    var mb = document.createElement("button");
    mb.className = "btn"; mb.type = "button";
    mb.textContent = canRetry ? t("errRetry") : t("errAnotherPhoto");
    mb.addEventListener("click", function(){
      aiError.classList.add("hidden");
      if (canRetry) runAnalysis(); else backToUploadTop();
    });
    box.appendChild(mb);
    var sa = document.createElement("a");
    sa.className = "gate-secondary"; sa.href = "https://t.me/FaceRateSupport_bot";
    sa.target = "_blank"; sa.rel = "noopener"; sa.textContent = t("errSupport");
    box.appendChild(sa);
    if (data.code) {
      var cd = document.createElement("p");
      cd.className = "gate-hint"; cd.textContent = t("errCode") + data.code;
      box.appendChild(cd);
    }
  } else if (data.error === "pay") {
    // Полный выбор способа оплаты (не только Stars) и всегда свежие цены — берём прямо
    // из ответа сервера (data.packs/data.methods), а не из захардкоженных чисел.
    // После оплаты — разбор этого же фото (раньше runAfterGate звал startAI, а _pendingAnalysis уже пуст).
    if (_lastAnalysis && frontImg) _afterGate = function () { callAI(_lastAnalysis.metrics, _lastAnalysis.shapeInfo); };
    showPaywall("pay", data);
    return;
  }
  aiError.appendChild(box);
  aiError.classList.remove("hidden");
}

function backToUploadTop() {
  document.getElementById("analysisView").classList.add("hidden");
  document.getElementById("uploadSection").classList.remove("hidden");
  document.body.classList.remove("analyzing");
  var bar = document.getElementById("accountBar");
  if (bar) bar.classList.remove("acc-quiet");
  if (bar) { bar.scrollIntoView({ behavior: "smooth", block: "center" }); bar.classList.add("acc-pulse"); setTimeout(function(){ bar.classList.remove("acc-pulse"); }, 1600); }
}

// Одно изображение (canvas) → base64 jpeg, с даунскейлом до maxSize.
function oneToBase64(src, maxSize) {
  // 672px вместо 900px: Grok режет картинку на тайлы 448x448 (256 токенов/тайл, макс 6 тайлов
  // = 1792 токена). При 900px портретное фото почти всегда упирается в потолок 6 тайлов;
  // при 672px обычно укладывается в 4 тайла (1280 токенов) без заметной потери детализации
  // лица для анализа. Экономия ~512 токенов на КАЖДОЕ фото (х2 при фронт+профиль).
  maxSize = maxSize || 672;
  var scale = Math.min(1, maxSize / Math.max(src.width, src.height));
  var off = document.createElement("canvas");
  off.width = Math.round(src.width * scale); off.height = Math.round(src.height * scale);
  off.getContext("2d").drawImage(src, 0, 0, off.width, off.height);
  return off.toDataURL("image/jpeg", .82).split(",")[1];
}

function compositeToBase64(frontCvs, sideCvs, maxW) {
  // 672 вместо 900 по той же причине, что и в oneToBase64: композит широкий, и на
  // 900px он гарантированно упирался в потолок 6 тайлов (1792 токена). На 672px
  // укладывается в 4 тайла — минус ~512 токенов на каждом парном анализе.
  // Качество поднято с .75 до .82, чтобы компенсировать уменьшение: лиц тут два,
  // и на каждое приходится вдвое меньше ширины, чем на одиночном фото.
  maxW = maxW || 672;
  var h = Math.max(frontCvs.height, sideCvs.height);
  var totalW = frontCvs.width + sideCvs.width + 4;
  var scale = Math.min(1, maxW / totalW);
  var out = document.createElement("canvas");
  out.width = Math.round(totalW * scale); out.height = Math.round(h * scale);
  var c = out.getContext("2d");
  c.fillStyle = "#000"; c.fillRect(0, 0, out.width, out.height);
  var fw = Math.round(frontCvs.width * scale), fh = Math.round(frontCvs.height * scale);
  c.drawImage(frontCvs, 0, Math.round((out.height - fh) / 2), fw, fh);
  c.strokeStyle = "rgba(196,164,107,.5)"; c.lineWidth = 1;
  c.beginPath(); c.moveTo(fw + 2, 0); c.lineTo(fw + 2, out.height); c.stroke();
  var sw = Math.round(sideCvs.width * scale), sh = Math.round(sideCvs.height * scale);
  c.drawImage(sideCvs, fw + 4, Math.round((out.height - sh) / 2), sw, sh);
  return out.toDataURL("image/jpeg", .82).split(",")[1];
}

/* Редкость → PSL. Раньше модель называла перцентиль «скольких из ста обходит», а
   кривая переводила его в балл из 10. Отсюда были потолок 8.2-8.3 и пол около 4.2, на
   которые жаловались: модель почти не говорит 99 или 1, а шкала «из ста» не отличает
   модель от лучшего лица в мире.
   Теперь модель называет «лучше/хуже 1 из N». Это z-оценка нормального распределения,
   и она ложится на PSL форума looksmax.org один в один: шкала 0-8, середина 4, один
   балл — одно стандартное отклонение (PSL 5 = 84%, 6 = 97.7%, 7 = 99.87%, 8 = 99.997%).
   Категории остаются по 10-балльной шкале, это отдельные числа. */
var PSL_MID = 4;
var PSL_MAX = 8;
// Наклон шкалы. Сначала (29.09) взят 0.64 по шести якорям-знаменитостям из дата-шита.
// Потом с листа MENS GUIDE вынуты 52 лица с проставленным PSL, прогнаны через наш разбор,
// и наклон подобран по ним: 0.64 занижал (смещение −0.30, средняя ошибка 0.46),
// 0.75 даёт смещение −0.14 и ошибку 0.39. Ступенчатая подгонка выигрывает ещё 0.01 —
// не стоит усложнения. Ориентиры: обычное лицо 4.0, модельный уровень 5.5,
// Ди Каприо 6.3, Кавилл 7.3. Набор лиц: ~/Downloads/facerate/calibration/sheet-faces.
var PSL_SLOPE = 0.75;
// Точки лестницы подобраны под целые баллы PSL: меняешь N — проверь test_rarity.mjs.
// Ступени «1 из 3» и «1 из 4» добавлены 28.09.2026: между «обычным» (1 из 2 = PSL 4) и
// «симпатичным» (1 из 6 = PSL 5) модели было некуда положить лицо чуть выше среднего,
// и она округляла вверх — отсюда жалобы «обычным лицам ставит 5+». Замер на шести лицах:
// ярек 5.2 → 4.8, остальные пять не сдвинулись.
var RARITY_LADDER = [
  "- \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 2: the average man, the middle of the street (PSL 4.0, MTN)",
  "- \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 3: a touch above average, nothing makes you look twice (PSL 4.3)",
  "- \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 4: pleasant, tidy, still nobody turns around (PSL 4.5)",
  "- \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 6: attractive, noticeably above the crowd (PSL 4.7, HTN)",
  "- \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 44: model benchmark, an agency would sign him (PSL 5.5, Chadlite)",
  "- \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 740: a working top model or a film star at his peak (PSL 6.2, Chad)",
  "- \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 4300: one of the best-looking men in a whole country (PSL 6.6, Adam-lite)",
  "- \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 31000: the very top, a face people post as the ideal (PSL 7.0)",
  "- \u0425\u0423\u0416\u0415 1 \u0438\u0437 6: below average, one or two clear weaknesses (PSL 3.3, LTN)",
  "- \u0425\u0423\u0416\u0415 1 \u0438\u0437 44: clearly unattractive, pronounced disproportion (PSL 2.5, Sub-3)",
  "- \u0425\u0423\u0416\u0415 1 \u0438\u0437 740: severe deformity (PSL 1.8)",
].join("\n");

// Якорные лица. Взяты из дата-шита владельца (листы MENS GUIDE и Rarity): у каждого там
// есть балл, и он переведён в редкость по их же таблице. Модель знает эти лица, поэтому
// привязка работает лучше абстрактных «1 из N» и не зависит от языка отчёта.
var RARITY_ANCHORS = [
  "- Adam Driver: \u0425\u0423\u0416\u0415 1 \u0438\u0437 10",
  "- Ryan Gosling: \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 3",
  "- Tom Holland: \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 5",
  "- Aaron Paul: \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 20",
  "- Orlando Bloom: \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 50",
  "- Zac Efron: \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 200",
  "- young Leonardo DiCaprio: \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 1000",
  "- Tyson Beckford: \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 10000",
  "- Henry Cavill: \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 500000",
].join("\n");

// Инструкция про строку редкости — одна на обычный разбор и на отдельную оценку лиц в дуэли,
// чтобы оба режима отвечали на один и тот же вопрос одними и теми же словами.
var RARITY_INSTRUCTIONS = "\u0420\u0415\u0414\u041a\u041e\u0421\u0422\u042c: \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 N\nWrite ONLY this line, in exactly this form, with N a whole number: either \"\u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 N\" or \"\u0425\u0423\u0416\u0415 1 \u0438\u0437 N\". Think of every man of this person's age in the world. If he is better looking than average, write \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 N: only one man in N looks this good or better. If he is worse looking than average, write \u0425\u0423\u0416\u0415 1 \u0438\u0437 N: only one man in N looks this bad or worse. A perfectly ordinary man is \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 2. Place him on this ladder; the steps are deliberately far apart, and you may write any N between them:\n" + RARITY_LADDER + "\nJudge bone structure and facial harmony only.\n\nREFERENCE FACES -- use them only as a yardstick for the face in front of you. Never rate a celebrity, never mention these names in your answer:\n" + RARITY_ANCHORS + "\nA face that is not clearly better looking than Ryan Gosling does not go above \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 3; a face an agency would not sign does not go above \u041b\u0423\u0427\u0428\u0415 1 \u0438\u0437 50. Lighting, photo quality, haircut and styling must not move this line by more than one step. Decide this line FIRST, before any score below.";

/* ═══════════ Оценка по методике дата-шита ═══════════
   Раньше весь балл держался на одной строке «РЕДКОСТЬ: ЛУЧШЕ 1 из N», а критериев у
   модели не было вовсе — в промпте стояло «judge bone structure and facial harmony only».
   Целое N к тому же давало дырявую шкалу: 4.1, 4.2, 4.4, 3.6, 3.8, 3.9 недостижимы в
   принципе, на 60 боевых отчётах вышло 11 разных значений, 78% на четырёх.
   Теперь модель даёт десять оценок по шкале таблицы (5 — обычный человек), а балл
   считаем мы сами. Замер 06.10.2026 по 52 размеченным лицам из дата-шита:
   смещение 0.00 против −0.20, средняя ошибка 0.286 против 0.454, тир совпал в 79%
   против 54%, разных баллов 29 против 19. Отчёт:
   ~/Downloads/facerate/calibration/2026-10-06-rating-by-methodology.md */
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

// Веса — доли из листа «Формула особенностей» и колонки «Мужское» дата-шита.
// Множитель 0.8 — пересчёт самого автора (Гослинг 5.75 → 4.6 psl, Ди Каприо 7.5 → 6,
// Кавилл 9 → 7.2), и на боевом промпте он же оказался лучшим: 0.78 давал смещение
// −0.16, 0.80 даёт −0.02 и ошибку 0.310, 0.82 уже +0.09. Подгонять ничего не пришлось.
// Проверено замером: веса столпов НЕ подбирать под набор (лучшая ошибка 0.291, но
// с диморфизмом в ноль — это подгонка под 52 лица, а не методика).
// Кожа и волосы в балл НЕ входят: PSL — это геометрия, а они поверхностные признаки.
// Веса пяти оставшихся групп — их же доли из листа «Формула особенностей», нормированные
// на единицу (.164/.149/.129/.079/.068, сумма .589). Пересчёт по тем же 52 лицам:
// ошибка 0.321 против 0.317 со всей методикой — то есть бесплатно, а тир стал совпадать
// чаще: 75% против 71%. Кожу и волосы модель по-прежнему оценивает: они нужны видимой
// рекомендациям и блоку потенциала, просто вес у них нулевой.
var FEATURE_WEIGHTS = { MOUTH: 0.2785, EYES: 0.253, SYMMETRY: 0.219, NOSE: 0.1341, EARS: 0.1154 };
// Доли групп как они и записаны в листе «Формула особенностей» — по ним считается
// appeal, то есть внешний вид целиком. PSL из них берёт только геометрические пять.
var APPEAL_FEATURE_WEIGHTS = { SKIN: 0.214, HAIR: 0.197, MOUTH: 0.164, EYES: 0.149, SYMMETRY: 0.129, NOSE: 0.079, EARS: 0.068 };
var PILLAR_WEIGHTS = { HARMONY: 0.32, DIMORPHISM: 0.2, ANGULARITY: 0.2, FEATURES: 0.28 };
var PSL_FROM_METHOD = 0.8;
var METHOD_KEYS = ["HARMONY", "DIMORPHISM", "ANGULARITY", "SKIN", "HAIR", "MOUTH", "EYES", "SYMMETRY", "NOSE", "EARS"];

// Считает PSL 0-8 из десяти оценок модели, либо null, если хоть одной нет.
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
function scoreFromValues(v, weights) {
  if (!v) return null;
  var gw = weights || FEATURE_WEIGHTS, feats = 0, k;
  for (k in gw) {
    if (typeof v[k] !== "number") return null;
    feats += v[k] * gw[k];
  }
  if (typeof v.HARMONY !== "number" || typeof v.DIMORPHISM !== "number" || typeof v.ANGULARITY !== "number") return null;
  var raw = PILLAR_WEIGHTS.HARMONY * v.HARMONY + PILLAR_WEIGHTS.DIMORPHISM * v.DIMORPHISM
    + PILLAR_WEIGHTS.ANGULARITY * v.ANGULARITY + PILLAR_WEIGHTS.FEATURES * feats;
  return Math.round(Math.max(0, Math.min(PSL_MAX, PSL_FROM_METHOD * raw)) * 10) / 10;
}

function scoreFromPillars(text) {
  return scoreFromValues(pillarsFromText(text));
}

// Внешний вид целиком: та же формула, но с кожей и волосами. На балл PSL не влияет
// и рядом с ним не показывается — живёт только в блоке потенциала.
function appealFromValues(v) {
  return scoreFromValues(v, APPEAL_FEATURE_WEIGHTS);
}

// Отдельная оценка одного лица из дуэли. В паре модель раздвигает лица: замер 14.09 —
// егор 5.9 в обычном разборе и 6.9 в дуэли против слабого соперника. Поэтому балл
// каждому лицу в дуэли даёт отдельный запрос с одной фотографией и той же калибровкой.
// Персона аналитика. Дерзкий режим меняет ТОЛЬКО её.
// Раньше это был prompt.replace() по точному совпадению предложения ниже: любая
// правка текста промпта молча выключала режим — ошибки нет, тумблер щёлкает впустую.
var PERSONA = "Give an honest, realistic and DISCRIMINATING assessment -- for an ORDINARY face your default assumption should be that it is ordinary, not that everything is 'above average' -- but judge each face on what you actually see, and when the face is plainly exceptional, score it as exceptional.";
// Обычный тон просит термины луксмаксинга по-английски. Дерзкий этой фразы НЕ получает:
// так было и до рефакторинга (старый replace её затирал). Возвращать её в дерзкий режим
// без прогона по 52 лицам нельзя — это правка промпта, а она двигает пограничные баллы.
var PERSONA_TERMS = " Use looksmaxxing terminology in English.";
// Русский текст оставлен дословно прежним: он уже в проде, менять его — двигать баллы.
var PERSONA_EDGY_RU = " You are a sharp-tongued PSL-forum looksmaxxing analyst. РЕЖИМ: ДЕРЗКИЙ РОАСТ. Пиши хлёстко, иронично и мемно, как жёсткий разбор на PSL-форуме: без дежурных комплиментов, без смягчений, можно подколы и сарказм про черты лица, стрижку и стиль. При этом оценки должны оставаться ЧЕСТНЫМИ и точными (не занижай ради шутки), и ЖЁСТКИЕ ГРАНИЦЫ: никаких оскорблений по национальности/религии/полу/болезням, без пожеланий вреда, без выдуманных фактов.";
var PERSONA_EDGY_EN = " You are a sharp-tongued PSL-forum looksmaxxing analyst. MODE: SAVAGE ROAST. Write sharp, ironic and meme-y, like a brutal PSL-forum teardown: no courtesy compliments, no softening, jabs and sarcasm about features, haircut and style are fine. Scores must stay HONEST and accurate (never lowball for the sake of a joke), and HARD LIMITS: no insults based on nationality, religion, gender or illness, no wishing harm, no invented facts.";
// Персона ВСЕГДА нейтральная, даже при включённом дерзком режиме. Замер 30.09.2026:
// роаст в промпте разбора менял тир у 12 лиц из 52, перенос инструкции не помог (10 из 52),
// а контрольный прогон совпал 20 из 20 — то есть двигала оценку именно персона.
// Дерзкий тон накладывается вторым запросом (/roast), который переписывает только прозу.
function personaPrompt() { return PERSONA + PERSONA_TERMS; }

function duelRatePrompt() {
  return "You are a looksmaxxing analyst rating a male face by a fixed reference methodology. Rate ONLY the single face in this photo. "
    + "Judge this face entirely on its own; there is no other face to compare it with.\n\n"
    + METHOD_INSTRUCTIONS
    + "\n\nReply with EXACTLY those ten lines and nothing else: no greeting, no explanation, no summary line, no markdown.";
}

// Обратная функция нормального распределения (приближение Acklam, точность ~1e-9).
function normInv(p) {
  var a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239],
      b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572],
      c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783],
      d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  var q, r;
  if (p < 0.02425) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  if (p > 0.97575) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  q = p - 0.5; r = q * q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}

// Разбирает строку «МЕТКА: ЛУЧШЕ 1 из N» и возвращает PSL 0-8, либо null. Метка своя у
// обычного разбора (РЕДКОСТЬ) и у дуэли (RAR_A / RAR_B), шкала одна.
function scoreFromRarity(text, label) {
  var m = String(text || "").match(new RegExp((label || "\u0420\u0415\u0414\u041a\u041e\u0421\u0422\u042c") + ":\\s*(\u041b\u0423\u0427\u0428\u0415|\u0425\u0423\u0416\u0415)\\s*1\\s*\u0438\u0437\\s*([\\d\\s]+)", "i"));
  if (!m) return null;
  var n = Math.max(2, parseInt(m[2].replace(/\s/g, ""), 10) || 2);
  var z = normInv(1 - 1 / n) * (/\u0425\u0423\u0416\u0415/i.test(m[1]) ? -1 : 1);
  return Math.round(Math.max(0, Math.min(PSL_MAX, PSL_MID + PSL_SLOPE * z)) * 10) / 10;
}

// Заменяет название тира в тексте на то, что соответствует показанному баллу.
// Меняем ТОЛЬКО если оно противоречит: когда модель назвала тир верно, текст остаётся
// её собственным. Границы слов обязательны, иначе «Chad» попортит «Chadlite».
var TIER_WORDS = ["True Adam", "Adam-lite", "Adamlite", "Chadlite", "Chad", "HTN", "MTN", "LTN", "Sub-3", "Sub3", "Subhuman"];
function fixTierWord(desc, score) {
  if (!desc || typeof score !== "number") return desc;
  var want = pslTier(score).label;
  var norm = function (w) { return String(w).toLowerCase().replace(/[^a-z0-9]/g, ""); };
  return TIER_WORDS.reduce(function (acc, w) {
    if (norm(w) === norm(want)) return acc;
    var re = new RegExp("(^|[^A-Za-z0-9-])" + w.replace("-", "[- ]?") + "(?![A-Za-z0-9])", "g");
    return acc.replace(re, function (m, pre) { return pre + want; });
  }, desc);
}

/* Категории на экране — ровно то, из чего считается балл, и в том же порядке по весу.
   До 06.10.2026 модель судила дважды: десять оценок для балла и отдельно восемь
   категорий для карточки. Они могли расходиться, и полоски жили своей жизнью.
   Кожи и волос тут нет: они в балл не входят (PSL — геометрия) и показываются
   в блоке потенциала как внешний вид. */
// Сколько категорий видно в бесплатном отчёте.
var TEASER_CATS = 2;
var SCORED_CATS = [
  { key: "HARMONY",    label: "catHarmony" },
  { key: "ANGULARITY", label: "catAngularity" },
  { key: "DIMORPHISM", label: "catDimorphism" },
  { key: "SYMMETRY",   label: "catSymmetry" },
  { key: "EYES",       label: "catEyes" },
  { key: "MOUTH",      label: "catMouth" },
  { key: "NOSE",       label: "catNose" },
  { key: "EARS",       label: "catEars" },
];
// Отчёты из кэша rep:, снятые до перехода. Разбираются по-старому, чтобы повторный
// показ прошлого анализа не остался без полосок.
var OLD_CATS = [
  { key: "СИММЕТРИЯ",          label: "Symmetry" },
  { key: "ГЛАЗА_CANTHAL_TILT", label: "Canthal Tilt / Eyes" },
  { key: "МИДФЕЙС_MAXILLA",    label: "Midface / Maxilla" },
  { key: "ДЖОУЛАЙН_MANDIBLE",  label: "Jawline / Mandible" },
  { key: "НОС_NOSE",              label: "Nose" },
  { key: "ГУБЫ_СКУЛЫ",        label: "Lips / Cheekbones" },
  { key: "КОЖА",               label: "Skin" },
  { key: "ГРУМИНГ_STYLE",      label: "Grooming / Style" },
];

function parseAIReport(text) {
  var result = { overall: null, overallDesc: "", categories: [], recommendations: [] };
  result.pillars = pillarsFromText(text);
  result.overallFromMethod = scoreFromValues(result.pillars);
  // Старый формат остаётся разбираемым: в кэше rep: лежат отчёты со строкой редкости
  // и собственным баллом модели, и они доезжают до экрана повторно.
  result.overallFromRarity = scoreFromRarity(text);
  var verdictM = text.match(/ОБЩИЙ_ВЕРДИКТ:\s*\n([\s\S]*?)(?=\n[Ѐ-ӿ_A-Z]+:|$)/);
  var overallM = text.match(/ОБЩИЙ_БАЛЛ:\s*(\d+(?:\.\d+)?)\/(8|10)\s*\n([\s\S]*?)(?=\n[Ѐ-ӿ_A-Z]+:|$)/);
  if (verdictM) { result.overallDesc = verdictM[1].trim(); }
  else if (overallM) { result.overall = parseFloat(overallM[1]); result.overallDesc = overallM[3].trim(); }
  var byKey = {};
  SCORED_CATS.forEach(function(cat) {
    if (!result.pillars || typeof result.pillars[cat.key] !== "number") return;
    // Описание идёт той же строкой, что и оценка: «HARMONY: 6.5 — одно предложение».
    var re = new RegExp("^[*_\\-\\s]*" + cat.key + "[*_\\s]*:\\s*\\**\\s*[0-9]+(?:[.,][0-9])?\\s*(?:[-—–:.]+\\s*)?([^\\n]*)", "gmi");
    var m, desc = "";
    while ((m = re.exec(text)) !== null) if (m[1].trim()) { desc = m[1].trim(); break; }
    result.categories.push({ label: t(cat.label), score: result.pillars[cat.key], text: desc });
    byKey[cat.key] = result.pillars[cat.key];
  });
  // Отчёты из кэша, снятые до 06.10.2026: там категории шли отдельными блоками «МЕТКА: X/10».
  if (!result.categories.length) OLD_CATS.forEach(function(cat) {
    var esc = cat.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    var m = text.match(new RegExp(esc + ":\\s*(\\d+(?:\\.\\d+)?)\\/(10)\\s*\\n([\\s\\S]*?)(?=\\n[\\u0400-\\u04FF_A-Z]+:|$)"));
    if (m) {
      result.categories.push({ label: cat.label, score: parseFloat(m[1]), text: m[3].trim() });
      byKey[cat.key] = parseFloat(m[1]);
    }
  });
  // Балл считаем мы: по методике из десяти оценок, а в старых отчётах из кэша — из
  // строки редкости. Собственный балл модели (он есть только в старом формате) остаётся
  // в overallSaid для сверки. Абсолютная шкала у каждой модели своя и обычно завышена,
  // поэтому своё число модели мы не показывали никогда.
  var computed = typeof result.overallFromMethod === "number" ? result.overallFromMethod : result.overallFromRarity;
  if (typeof computed === "number") {
    result.overallSaid = result.overall;
    result.overall = computed;
    // Промпт запрещает называть тир словом, но страховка остаётся: через неё проходят
    // отчёты из кэша, снятые до перехода на методику. Там модель писала вердикт под СВОЙ
    // балл (замер 06.10 по 39 отчётам: балл расходится в 64% случаев, тир — в 13%, слово
    // в тексте противоречит значку в 3%) — это и была жалоба «4.5, на значке MTN, в тексте
    // HTN». Значок считается из нашего балла и он главный. Сам балл и черты не трогаем.
    result.overallDesc = fixTierWord(result.overallDesc, result.overall);
  }

  // Старый запасной путь. Замер 15.08: с выключенными рассуждениями он вышел
  // 5.4 во всех девяти прогонах одного лица, включая три разных ракурса — воспроизводится
  // намертво. Взвешенный пересчёт, наоборот, гулял 5.4-6.0, потому что собирал дрожь
  // категорий, и держался ВЫШЕ модельного: модель сама делает поправку на общую гармонию,
  // которую средневзвешенное теряет. Оставляем его сверкой в консоли.
  result.byKey = byKey;
  var recsM = text.match(/РЕКОМЕНДАЦИИ:\s*\n([\s\S]+?)$/);
  if (recsM) {
    result.recommendations = recsM[1].split("\n")
      .map(function(l){ return l.trim(); })
      .filter(function(l){ return /^\d+[.)]/.test(l); })          // только пронумерованные строки
      .map(function(l){ return l.replace(/^\d+[.)]\s*/, "").replace(/^(Softmax|Hardmax):\s*/i, function(m){ return m.toUpperCase().replace(":"," —"); }).trim(); })
      .filter(Boolean);
  }
  return result;
}

/* Потенциал: насколько поднимется ВНЕШНИЙ ВИД, если выжать то, что действительно
   меняется. Балл PSL тут не растёт и расти не может — он считается по геометрии, и
   уход за кожей его не двигает. Поэтому блок говорит не про балл, а про appeal:
   ту же формулу дата-шита, но вместе с кожей и волосами.
   Что поднимаем: кожу и волосы до потолка 8.5 — они целиком в руках человека; и
   угловатость на 0.8, потому что отёк и лишний жир решают, читается ли челюсть.
   Кость не трогаем вообще: обещать по ней рост значит врать. */
var POTENTIAL_CEILING = { SKIN: 8.5, HAIR: 8.5 };
// У кого щёки уже впалые, сбрасывать нечего, дорисовывать ему десятку — обман.
var POTENTIAL_ANGULARITY = { up: 0.8, max: 8.5 };

function computePotential(parsed) {
  if (!parsed || !parsed.pillars) return null;
  var v = parsed.pillars, lifted = {}, k;
  for (k in v) lifted[k] = v[k];
  for (k in POTENTIAL_CEILING) {
    if (typeof lifted[k] !== "number") return null;
    lifted[k] = Math.max(lifted[k], POTENTIAL_CEILING[k]);
  }
  if (typeof lifted.ANGULARITY !== "number") return null;
  lifted.ANGULARITY = Math.min(lifted.ANGULARITY + POTENTIAL_ANGULARITY.up, POTENTIAL_ANGULARITY.max);
  var now = appealFromValues(v), max = appealFromValues(lifted);
  if (now === null || max === null) return null;
  // Нечего обещать — блок прячем. Пустое место честнее, чем «потенциал: ровно столько же».
  if (max - now < 0.2) return null;
  return { now: now, max: max };
}

// Три коротких пункта из софтмакса: в блоке потенциала нужен не план, а доказательство,
// что рост берётся из конкретных действий. Режем по первому предложению.
function shortRecs(recs) {
  return recs
    .filter(function(r){ return /^SOFTMAX/i.test(r); })
    .map(function(r){ return r.replace(/^SOFTMAX\s*—\s*/i, ""); })
    .map(function(r){ var m = r.match(/^(.+?[.!?])(\s|$)/); return (m ? m[1] : r).trim(); })
    .filter(Boolean)
    .slice(0, 3);
}

function renderPotential(parsed, isTeaser) {
  var box = document.getElementById("potentialBox");
  if (!box) return;
  var pot = computePotential(parsed);
  if (pot === null) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  var recs = shortRecs(parsed.recommendations || []);
  var owned = !!(_lastAccountStatus && _lastAccountStatus.guide);
  // Числа нужны экрану продажи гайда: человек кликает «забрать план», увидев своё
  // «5.2 → 6.8», а на следующем экране ему продавали абстрактный раздел.
  window._fmPotential = pot;
  box.innerHTML =
    '<span class="eyebrow">' + t("potEyebrow") + '</span>' +
    '<div class="pot-row">' +
      '<div class="pot-cell"><b>' + pot.now.toFixed(1) + '</b><i>' + t("potNow") + '</i></div>' +
      '<div class="pot-arrow" aria-hidden="true">&rarr;</div>' +
      '<div class="pot-cell pot-cell-hi"><b>' + pot.max.toFixed(1) + '</b><i>' + t("potMax") + '</i></div>' +
    '</div>' +
    '<p class="pot-note">' + t("potNote") + '</p>' +
    (recs.length ? '<ul class="pot-list"><li>' + recs.map(esc).join('</li><li>') + '</li></ul>' : '') +
    (isTeaser ? '<p class="pot-note">' + t("potTzNote") + '</p>' : '') +
    '<button id="potGuideBtn" class="pot-btn" type="button">' +
      (isTeaser ? t("potBtnTz").replace("{max}", pot.max.toFixed(1)) : t(owned ? "potBtnOwned" : "potBtn")) + '</button>';
  box.classList.remove("hidden");
  var b = document.getElementById("potGuideBtn");
  // Ведём в раздел «Ведение», а не на счёт: там уже есть и описание того, что входит,
  // и выбор способа оплаты. Прямой buyPack выставлял счёт сразу в звёздах, без выбора,
  // и предлагал купить гайд тем, у кого он уже куплен.
  // 15.12.2026: на бесплатном разборе кнопка ведёт на полный разбор за 79 ₽, а не на гайд за 399:
  // тариф после разбора выбирали 0.7% (21 из 2846 за неделю), а «потенциал» — самый сильный крючок.
  if (b) b.addEventListener("click", function(){
    if (isTeaser) { fmStep("pot_pick"); openTeaserPaywall(); return; }
    if (window.fmOpenView) window.fmOpenView("progress");
  });
}

// «4 столпа» датасета (Harmony / Angularity / Dimorphism / Misc) — по просьбам пользователей
// 29.11.2026. Те же числа, из которых считается PSL (PILLAR_WEIGHTS), просто показаны под
// терминами форума: раньше угловатость и диморфизм шли как «Джоулайн и скулы» и «Маскулинность»,
// а Misc одним числом не показывался вовсе. Гармония в процентах = HARMONY × 10: «5 — обычный
// человек» даёт 50%, как и принято на форуме. По точкам лица её НЕ считаем — замер 23.11:
// пропорции из точек оценку не предсказывают, было бы два спорящих числа.
// На тизере особенности закрыты: они собираются из категорий, которые тизер не показывает.
function pillarValues(p) {
  if (!p || typeof p.HARMONY !== "number" || typeof p.ANGULARITY !== "number" || typeof p.DIMORPHISM !== "number") return null;
  var misc = 0, k;
  for (k in FEATURE_WEIGHTS) { if (typeof p[k] !== "number") return null; misc += p[k] * FEATURE_WEIGHTS[k]; }
  return { harm: p.HARMONY, ang: p.ANGULARITY, dim: p.DIMORPHISM, misc: Math.round(misc * 10) / 10 };
}
function renderPillars(parsed, isTeaser) {
  var box = document.getElementById("pillarsBlock");
  if (!box) return;
  var v = pillarValues(parsed && parsed.pillars);
  if (!v) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  var rows = [
    ["pilHarm", "Harmony", v.harm, Math.round(v.harm * 10) + "%"],
    ["pilAng", "Angularity", v.ang, v.ang.toFixed(1) + "<i>/10</i>"],
    ["pilDim", "Dimorphism", v.dim, v.dim.toFixed(1) + "<i>/10</i>"],
    ["pilMisc", "Misc", isTeaser ? null : v.misc, isTeaser ? "&#128274; " + t("pilLocked") : v.misc.toFixed(1) + "<i>/10</i>"],
  ];
  box.innerHTML = '<span class="eyebrow">' + t("pilEyebrow") + '</span>' + rows.map(function (r) {
    return '<div class="score-row pil-row' + (r[2] === null ? ' pil-locked' : '') + '">' +
      '<div class="score-row-header"><span class="score-name">' + t(r[0]) +
      (lang() === "ru" ? ' <small class="pil-term">' + r[1] + '</small>' : '') + '</span>' +
      '<span class="score-val">' + r[3] + '</span></div>' +
      '<div class="score-bar-track"><div class="score-bar-fill" data-w="' + (r[2] === null ? 0 : r[2] * 10) + '" style="width:0%"></div></div></div>';
  }).join("") + '<p class="prop-note">' + t("pilNote") + '</p>';
  box.classList.remove("hidden");
  setTimeout(function () {
    box.querySelectorAll(".pil-row").forEach(function (row) { row.classList.add("visible"); });
    box.querySelectorAll(".score-bar-fill").forEach(function (f) { f.style.width = f.getAttribute("data-w") + "%"; });
  }, 250);
}

function renderAIReport(text, skipSideEffects, isTeaser, freeTip) {
  document.getElementById("frInsight")?.remove();
  var parsed  = parseAIReport(text);
  // Модель иногда возвращает шаблон с нулями вместо оценок — так она отказывается,
  // когда на фото нечего разбирать. Раньше это доезжало до экрана как честный 0.0/10
  // с нулевыми полосками. Показываем понятную ошибку.
  if (parsed.overall === 0 || (parsed.categories.length && parsed.categories.every(function(c){ return c.score === 0; }))) {
    var eb = document.getElementById("aiError");
    document.getElementById("aiErrorText").textContent = t("errPrefix") + t("errNoFace");
    eb.classList.remove("hidden");
    document.getElementById("aiReport").classList.add("hidden");
    return;
  }
  // Бесплатный тизер: оценки приходят все (иначе нечем считать балл), но на экран
  // пускаем две категории, остальные закрыты до покупки.
  var lockedCats = [];
  if (isTeaser && parsed.categories.length > TEASER_CATS) { lockedCats = parsed.categories.slice(TEASER_CATS); parsed.categories = parsed.categories.slice(0, TEASER_CATS); }
  window._fmParsed = parsed; // для share-карточки
  var scoreEl = document.getElementById("overallScoreNum");
  document.getElementById("overallDesc").textContent = parsed.overallDesc;
  var flash = document.createElement("div");
  flash.className = "results-reveal-flash";
  document.body.appendChild(flash);
  flash.addEventListener("animationend", function() { flash.remove(); });
  if (parsed.overall !== null) {
    animateCount(scoreEl, parsed.overall, 1800);
    setTimeout(function() {
      var arc = document.getElementById("scoreRingArc");
      if (arc) {
        var target = 516 - (parsed.overall / PSL_MAX) * 516;
        arc.style.transition = "stroke-dashoffset 2s cubic-bezier(0.16,1,0.3,1)";
        arc.style.strokeDashoffset = String(target);
        var col = pslColor(parsed.overall);
        scoreEl.style.color = col;
        arc.style.stroke = col;
      }
    }, 120);
  } else { scoreEl.textContent = "--"; }
  renderProportions(window._fmLandmarks, window._fmMetrics && window._fmMetrics.pose);
  try { renderMeshBlock(isTeaser, skipSideEffects); } catch (e) { console.error(e); } // украшение не должно ломать отчёт
  renderRadar(parsed.categories);
  renderPillars(parsed, isTeaser);
  var tierEl = document.getElementById("tierBadge");
  if (tierEl) {
    if (parsed.overall !== null) {
      var tier = pslTier(parsed.overall);
      tierEl.textContent = tier.label;
      tierEl.className = "tier-badge " + tier.key;
      tierEl.hidden = false;
    } else { tierEl.hidden = true; }
  }
  var catContainer = document.getElementById("categoryScores");
  catContainer.innerHTML = "";
  if (parsed.categories.length > 0) {
    var eyebrow = document.createElement("span");
    eyebrow.className = "eyebrow"; eyebrow.textContent = t("detailEyebrow");
    catContainer.appendChild(eyebrow);
    parsed.categories.forEach(function(cat, idx) {
      var row = document.createElement("div"); row.className = "score-row";
      var header = document.createElement("div"); header.className = "score-row-header";
      header.innerHTML = "<span class=\"score-name\">" + cat.label + "</span><span class=\"score-val\">" + cat.score.toFixed(1) + "<span style=\"color:var(--text-dim);font-size:.75em\">/10</span></span>";
      var track = document.createElement("div"); track.className = "score-bar-track";
      var fill  = document.createElement("div"); fill.className = "score-bar-fill"; fill.style.width = "0%";
      track.appendChild(fill);
      var desc = document.createElement("p"); desc.className = "score-text"; desc.textContent = cat.text;
      row.appendChild(header); row.appendChild(track); row.appendChild(desc);
      catContainer.appendChild(row);
      setTimeout(function() {
        row.classList.add("visible");
        requestAnimationFrame(function() { requestAnimationFrame(function() { fill.style.width = (cat.score * 10) + "%"; }); });
      }, idx * 100 + 200);
    });
    if (lockedCats.length && tzLockOn()) renderLockedCats(catContainer, parsed.categories, lockedCats);
  } else {
    var pre = document.createElement("pre");
    pre.style.cssText = "white-space:pre-wrap;font-size:.85rem;color:var(--text-dim);line-height:1.7;font-family:inherit;";
    pre.textContent = text; catContainer.appendChild(pre);
  }
  var aiRecs = document.getElementById("aiRecs"), recsList = document.getElementById("recsList");
  recsList.innerHTML = "";
  if (parsed.recommendations.length > 0) {
    parsed.recommendations.forEach(function(rec) {
      var li = document.createElement("li"); li.textContent = rec; recsList.appendChild(li);
    });
    aiRecs.classList.remove("hidden");
    var vb = document.getElementById("videoBtn");
    if (vb) vb.classList.remove("hidden");
  }
  renderPotential(parsed, isTeaser);

  // Отчёт готов — звук, сохранение, кнопка «Поделиться».
  // skipSideEffects=true при восстановлении сохранённого отчёта после рефреша страницы —
  // звук/сохранение/автоотправка карточки в ТГ уже случились при первом рендере, повтор
  // приводит к дублю (и пустой карточке, т.к. фото уже не в памяти после рефреша).
  if (parsed.overall !== null && !skipSideEffects) {
    playPing();
    saveLastResult(parsed.overall, text, isTeaser, freeTip);
    autoSendTgCard();
  }
  if (parsed.overall !== null) {
    var sb = document.getElementById("shareBtn");
    if (sb) sb.classList.remove("hidden");
    var tb = document.getElementById("tgCardBtn");
    if (tb) tb.classList.remove("hidden");
    var cb = document.getElementById("toCompareBtn");
    if (cb) cb.classList.remove("hidden");
    var chb = document.getElementById("chalBtn");
    if (chb && parsed.pillars) { chb.textContent = t("chalBtn"); chb.disabled = false; chb.classList.remove("hidden"); }
  }
  var chr = document.getElementById("chalResult");
  if (chr && !skipSideEffects) { chr.innerHTML = ""; if (parsed.overall !== null && parsed.pillars) chalAnswer(parsed); }
  // Бесплатный тир получает урезанный отчёт (2 из 8 категорий, без рекомендаций) —
  // показываем карточку с призывом купить полный разбор вместо оставшихся категорий.
  window._fmTeaser = !!isTeaser; // для share-карточки (замочек на балле)
  if (isTeaser) {
    if(typeof freeTip==="string"){
      try { window.FRCheckout?.insight?.(parsed,freeTip); } catch(e) { console.warn("Preview unavailable"); }
    }
    showTeaserUpsell();
  } else hideTeaserUpsell();
}

// Оффер с экрана результата: сервер включает его после бесплатного разбора (не чаще раза
// в неделю) и сам считает скидку в /buy — здесь только показ и таймер.
var _fmOffer = null, _fmOfferTimer = null;
function offerMsLeft(until) { return until ? until - Date.now() : 0; }
function fmtLeft(ms) { var s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2); }
function offerPrice(amount, pct, method) {
  var v = pct > 0 ? Math.max(1, Math.round(amount * (100 - pct) / 100)) : amount;
  return (method === "rub" || method === "sbp") ? Math.max(50, v) : v; // как LAVA_MIN_RUB в воркере
}
function showTeaserUpsell() {
  if(_lastAccountStatus?.checkoutV2 && window.FRCheckout)return FRCheckout.teaser(_lastAccountStatus);
  var box = document.getElementById("teaserUpsell");
  if (!box) return;
  var offer = _fmOffer && offerMsLeft(_fmOffer.until) > 0 && _fmOffer.pct ? _fmOffer : null;
  box.innerHTML = "<div class=\"teaser-upsell-lock\">🔒</div>" +
    "<p class=\"teaser-upsell-title\">" + t("teaserTitle") + "</p>" +
    "<p class=\"teaser-upsell-body\">" + t("teaserBody") + "</p>" +
    (offer ? "<p class=\"teaser-offer\">−" + offer.pct + t("offerLine") + " <b class=\"teaser-offer-left\">" + fmtLeft(offerMsLeft(offer.until)) + "</b></p>" : "") +
    "<button class=\"teaser-upsell-btn\" type=\"button\">" + (offer ? t("offerBtn") : t("teaserBtn")) + "</button>";
  box.classList.remove("hidden");
  if (offer) fmStep("offer_seen");
  clearInterval(_fmOfferTimer);
  if (offer) _fmOfferTimer = setInterval(function () {
    var left = offerMsLeft(offer.until), el = box.querySelector(".teaser-offer-left");
    if (!el || left <= 0) { clearInterval(_fmOfferTimer); var line = box.querySelector(".teaser-offer"); if (line) line.remove(); var b0 = box.querySelector(".teaser-upsell-btn"); if (b0) b0.textContent = t("teaserBtn"); return; }
    el.textContent = fmtLeft(left);
  }, 1000);
  var btn = box.querySelector(".teaser-upsell-btn");
  if (btn) btn.addEventListener("click", openTeaserPaywall);
  // «Увидели оффер» считается при отрисовке, а карточка стоит девятым блоком: tz_seen — она
  // правда попала на экран. С 06.12 половине — липкая полоса снизу (tzBarOn), шаги с «_b».
  tzWatchCard(box);
  if (tzBarOn()) showTzBar(offer);
}

function openTeaserPaywall(direct) {
  var acc = getAccount(); if (!acc) return;
  fetch(WORKER_URL + "/me", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: acc.token }),
  }).then(function(r){ return r.json(); }).then(function(st){
    if (st.error) return;
    if (st.checkoutV2 && [true,"packs","pro"].includes(direct)) showPaywall("pay", st, "teaser", direct);
    else showPaywall("pay", st, "teaser");
  }).catch(function(){});
}

// A/B 50/50 (06.12.2026): кнопку полного разбора открывали 3% — она девятым блоком внизу.
// Вариант браузера в localStorage, как у досье; контроль = общий шаг минус шаг с «_b».
// 11.12.2026: закрыт в пользу полосы. 07–10.12 тарифы открыли 41 против 16 на равное число
// результатов (p≈0.001), выбрали тариф 8 против 3. Теперь полоса у всех.
function tzBarOn() {
  return true;
}
function tzStep(step) { fmStep(step); if (tzLockOn()) fmStep(step + "_l"); }   // «_b» больше не пишем: полоса у всех
// A/B 50/50 (11.12.2026): после разбора тариф выбирали <1% — шесть закрытых категорий просто
// пропадали с экрана. Варианту показываем их строками: настоящая полоса и первая цифра «7.?»,
// пояснение под замком. Оценки и так приходят в бесплатном ответе (teaserCut режет только текст).
var TZLOCK_SHARE = 0.5;
function tzLockOn() {
  try {
    var v = localStorage.getItem("fm-tzlock");
    if (v !== "1" && v !== "0") { v = Math.random() < TZLOCK_SHARE ? "1" : "0"; localStorage.setItem("fm-tzlock", v); }
    return v === "1";
  } catch (e) { return false; }
}
function renderLockedCats(box, open, locked) {
  var best = function (a) { return a.reduce(function (m, c) { return Math.max(m, c.score); }, 0); };
  if (best(locked) > best(open)) {
    var hint = document.createElement("p"); hint.className = "lock-hint"; hint.textContent = t("lockBest");
    box.appendChild(hint);
  }
  locked.forEach(function (cat, i) {
    var row = document.createElement("div"); row.className = "score-row score-row-locked";
    row.innerHTML = '<div class="score-row-header"><span class="score-name">' + cat.label + '</span>' +
      '<span class="score-val">' + Math.floor(cat.score) + '.<span class="lock-q">?</span><span style="color:var(--text-dim);font-size:.75em">/10</span></span></div>' +
      '<div class="score-bar-track"><div class="score-bar-fill" style="width:' + (Math.floor(cat.score) * 10) + '%"></div></div>' +
      '<button type="button" class="lock-why">🔒 ' + t("lockWhy") + '</button>';
    row.querySelector("button").addEventListener("click", openTeaserPaywall);
    row.style.animationDelay = (i * 80 + 400) + "ms";
    box.appendChild(row);
  });
}
var _tzIO = null;
function tzWatchCard(box) {
  if (_tzIO) _tzIO.disconnect();
  if (!("IntersectionObserver" in window)) return;
  _tzIO = new IntersectionObserver(function (es) {
    es.forEach(function (e) {
      if (e.isIntersecting) tzStep("tz_seen");
      var bar = document.getElementById("tzBar");
      // Карточка на экране — полоса не дублирует её.
      if (bar) bar.classList.toggle("tz-bar-off", e.isIntersecting);
    });
  }, { threshold: 0.4 });
  _tzIO.observe(box);
}
function showTzBar(offer) {
  var bar = document.getElementById("tzBar");
  // Внутри #aiReport, а не в body: ушли с результата (новое фото, назад, дуэль) — отчёт скрыт,
  // и полоса прячется вместе с ним без правки каждого выхода.
  if (!bar) { bar = document.createElement("div"); bar.id = "tzBar"; bar.className = "tz-bar"; (document.getElementById("aiReport") || document.body).appendChild(bar); }
  bar.innerHTML = '<span class="tz-bar-tx">🔒 ' + t("tzBar") + '</span>' +
    '<button class="tz-bar-btn" type="button">' + (offer ? t("offerBtn") : t("teaserBtn")) + '</button>';
  bar.querySelector("button").addEventListener("click", openTeaserPaywall);
  bar.hidden = false;
  tzStep("tz_seen");
}

function hideTeaserUpsell() {
  var box = document.getElementById("teaserUpsell");
  if (box) { box.classList.add("hidden"); box.innerHTML = ""; }
  var bar = document.getElementById("tzBar");
  if (bar) bar.hidden = true;
  if (_tzIO) { _tzIO.disconnect(); _tzIO = null; }
}

// Молча шлёт карточку отчёта в Telegram сразу после анализа, если юзер залогинен через ТГ —
// без клика по кнопке. Кнопка #tgCardBtn остаётся как ручной повтор (напр. если авто-отправка не прошла).
// Отправка готовой картинки в личку боту. Одна на оба режима: обычный анализ и
// Who Moggs — иначе легко забыть добавить отправку во второй.
function sendCardToTg(blob) {
  var acc = getAccount();
  if (!acc || !blob) return;
  var fr = new FileReader();
  fr.onload = function() {
    var b64 = String(fr.result).split(",")[1];
    fetch(WORKER_URL + "/sendcard", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: acc.token, image: b64 }),
    }).catch(function() {});
  };
  fr.readAsDataURL(blob);
}

function autoSendTgCard() {
  if (!getAccount()) return;
  buildShareCard().then(sendCardToTg);
}

function animateCount(el, target, duration) {
  var t0 = performance.now();
  function tick(now) {
    var p = Math.min((now - t0) / duration, 1);
    var e = 1 - Math.pow(1 - p, 3);
    el.textContent = (e * target).toFixed(1);
    if (p < 1) requestAnimationFrame(tick); else el.textContent = target.toFixed(1);
  }
  requestAnimationFrame(tick);
}

/* ───────────────────  Звук-пинг (Web Audio, без файла)  ─────────────────── */
var _audioCtx = null;
// Единый звук: вкл = музыка + пинг. "fm-sound"==="1" → звук включён.
function soundOn() { return localStorage.getItem("fm-sound") === "1"; }
function isMuted() { return !soundOn(); }
function playPing() {
  if (isMuted()) return;
  try {
    _audioCtx = _audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    var t = _audioCtx.currentTime;
    [880, 1320].forEach(function(freq, i) {
      var osc = _audioCtx.createOscillator(), gain = _audioCtx.createGain();
      osc.type = "sine"; osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.18, t + i * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.25);
      osc.connect(gain).connect(_audioCtx.destination);
      osc.start(t + i * 0.12); osc.stop(t + i * 0.12 + 0.26);
    });
  } catch (e) { /* звук не критичен */ }
}


/* ───────────────────  Последний результат + история  ─────────────────── */
// Отчёт нынешнего формата узнаётся по десяти оценкам методики: по ним считается балл.
function isCurrentReport(text) { return pillarsFromText(text) !== null; }

var _upgradeReportId = null;
function saveLastResult(overall, reportText, teaser, freeTip) {
  try {
    // scale: 8 — результат уже по PSL 0-8. У старых записей поля нет, они были из 10.
    var entry = { freeTip: teaser ? freeTip : undefined, upgradeId: _upgradeReportId, score: overall, scale: PSL_MAX, date: Date.now(), report: reportText || "", teaser: !!teaser };
    localStorage.setItem("fm-last", JSON.stringify(entry));
    localStorage.setItem("fm-view", "analysis");
    var hist = JSON.parse(localStorage.getItem("fm-history") || "[]");
    hist.unshift({ score: overall, scale: PSL_MAX, date: entry.date });
    localStorage.setItem("fm-history", JSON.stringify(hist.slice(0, 20)));
  } catch (e) { /* приватный режим */ }
}

(function initLastResult() {
  var last;
  try { last = JSON.parse(localStorage.getItem("fm-last") || "null"); } catch (e) { return; }
  if (!last) return;
  if (last.report && !isCurrentReport(last.report)) last.report = "";
  var banner  = document.getElementById("lastResultBanner");
  var modal   = document.getElementById("lastResultModal");
  if (!banner) return;
  document.getElementById("lrbScore").textContent = Number(last.score).toFixed(1) + (last.scale === PSL_MAX ? "/8" : "/10");
  banner.classList.remove("hidden");

  // Клик по баннеру → открыть прошлый отчёт. Клик по «×» → скрыть баннер.
  banner.addEventListener("click", function(e) {
    if (e.target.closest(".lrb-dismiss")) { banner.classList.add("hidden"); return; }
    if (modal && last.report) {
      renderReportInto(document.getElementById("lastResultBody"), last.report, last.score, last.date);
      modal.classList.remove("hidden");
    }
  });
  if (modal) {
    var close = document.getElementById("lastResultClose");
    if (close) close.addEventListener("click", function() { modal.classList.add("hidden"); });
    modal.addEventListener("click", function(e) { if (e.target === modal) modal.classList.add("hidden"); });
  }
})();

// При рефреше страницы — восстанавливаем экран результатов если пользователь там был
(function restoreAnalysisView() {
  if (localStorage.getItem("fm-view") !== "analysis") return;
  var last;
  try { last = JSON.parse(localStorage.getItem("fm-last") || "null"); } catch (e) { return; }
  if (!last || !last.report || !isCurrentReport(last.report)) return;
  uploadSection.classList.add("hidden");
  analysisView.classList.remove("hidden");
  resultsDiv.classList.remove("hidden");
  var aiReport = document.getElementById("aiReport");
  if (aiReport) aiReport.classList.remove("hidden");
  renderAIReport(last.report, true, !!last.teaser, last.freeTip);
  if(last.upgradeId)window.FRCheckout?.open(last.upgradeId);
  var sb = document.getElementById("shareBtn");
  if (sb) sb.classList.remove("hidden");
  var tb = document.getElementById("tgCardBtn");
  if (tb) tb.classList.remove("hidden");
  var cb = document.getElementById("toCompareBtn");
  if (cb) cb.classList.remove("hidden");
  var banner = document.getElementById("lastResultBanner");
  if (banner) banner.classList.add("hidden");
})();

// Рендерит сохранённый отчёт в произвольный контейнер (read-only).
function renderReportInto(box, text, score, date) {
  if (!box) return;
  var p = parseAIReport(text);
  var html = "";
  var when = date ? new Date(date).toLocaleDateString("ru-RU") : "";
  html += "<div class='lr-hero'><span class='lr-score'>" + Number(score).toFixed(1) +
          "</span><span class='lr-denom'>" + (typeof p.overallFromMethod === "number" || typeof p.overallFromRarity === "number" ? "/8" : "/10") + "</span><div class='lr-when'>" + when + "</div></div>";
  if (p.overallDesc) html += "<p class='lr-desc'>" + esc(p.overallDesc) + "</p>";
  p.categories.forEach(function(cat) {
    html += "<div class='lr-row'><div class='lr-row-h'><span>" + esc(cat.label) +
            "</span><span class='lr-val'>" + cat.score.toFixed(1) + "/10</span></div>" +
            "<div class='lr-bar'><i style='width:" + (cat.score * 10) + "%'></i></div>" +
            "<p class='lr-txt'>" + esc(cat.text) + "</p></div>";
  });
  if (p.recommendations.length) {
    html += "<div class='lr-recs'><span class='eyebrow'>" + (lang() === "ru" ? "РЕКОМЕНДАЦИИ" : "RECOMMENDATIONS") + "</span><ol>";
    p.recommendations.forEach(function(r){ html += "<li>" + esc(r) + "</li>"; });
    html += "</ol></div>";
  }
  box.innerHTML = html;
}
function esc(s) { return String(s).replace(/[&<>]/g, function(m){ return ({"&":"&amp;","<":"&lt;",">":"&gt;"})[m]; }); }

// 11.12.2026: кто делится карточкой, тот уже постит свой балл — зовём в партнёрку, чтобы постил со своей
// ссылкой. Только по-русски (страница русская). Переходы видно в /funnel: статья partners, источник utm_share.
function showPartnerNudge() {
  var a = document.getElementById("partnerNudge");
  if (!a || lang() !== "ru") return;
  a.classList.remove("hidden");
  if (!a._fm) {
    a._fm = 1;
    // В мини-аппе ссылка своего домена увела бы с экрана результата без возврата — открываем браузером Telegram.
    a.addEventListener("click", function (e) { var W = tgMini(); if (W) { e.preventDefault(); W.openLink(a.href); } });
  }
}

/* ═══════════  ВЫЗОВ ДРУГУ (11.12.2026)  ═══════════
   Фото не уходит: вызов — балл и восемь оценок (worker challengeApi). Ссылка в Telegram открывает
   мини-апп (startapp=ch_ID, без гейта входа), в остальных местах — сайт ?ch=ID. Друг делает свой
   разбор — под результатом сравнение по категориям без цифр (закрытые оценки бесплатного разбора
   не раскрываем), автору пишет бот. Шаги ch_make / ch_open / ch_done. */
var CHAL_KEY = "fm-chal";
function chalIncomingId() {
  var m = /[?&]ch=([a-z0-9]{10})(&|$)/.exec(location.search) || (TG_MINI && /^ch_([a-z0-9]{10})$/.exec(TG_MINI.start || ""));
  return m ? m[1] : null;
}
function chalPending() {
  try { var c = JSON.parse(localStorage.getItem(CHAL_KEY) || "null"); return c && Date.now() - c.at < 7 * 86400000 ? c : null; } catch (e) { return null; }
}
function chalScoresOf(parsed) {
  var c = {}; SCORED_CATS.forEach(function (k) { c[k.key] = parsed.pillars[k.key]; });
  return { psl: parsed.overall, cats: c };
}
function chalPost(body) {
  return fetch(WORKER_URL + "/challenge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then(function (r) { return r.json(); });
}
function chalFill(s, d) { return s.replace("{n}", d.n || t("chalFriend")).replace("{p}", d.p.toFixed(1)).replace("{tier}", pslTier(d.p).label); }
// После DOMContentLoaded: TG_MINI объявлен ниже по файлу и при разборе скрипта ещё пуст.
window.addEventListener("DOMContentLoaded", function chalIncoming() {
  var id = chalIncomingId(); if (!id) return;
  var old = chalPending(); if (old && old.id === id && old.d) return chalShowBanner(old.d);
  chalPost({ action: "get", id: id }).then(function (d) {
    if (!d || d.error) return;
    try { localStorage.setItem(CHAL_KEY, JSON.stringify({ id: id, at: Date.now(), d: d })); } catch (e) {}
    fmStep("ch_open");
    chalShowBanner(d);
  }).catch(function () {});
});
function chalShowBanner(d) {
  (function put() {
    var up = document.getElementById("uploadSection"); if (!up || document.getElementById("chalBanner")) return;
    var b = document.createElement("p"); b.id = "chalBanner"; b.className = "chal-banner";
    b.textContent = chalFill(t("chalBanner"), d);
    var back = document.getElementById("uploadToMenuBtn");
    up.insertBefore(b, back ? back.nextSibling : up.firstChild);
  })();
}
function chalAnswer(parsed) {
  var c = chalPending(); if (!c || !c.d) return;
  var acc = getAccount(); if (!acc) return;
  var me = chalScoresOf(parsed);
  chalPost({ action: "answer", token: acc.token, id: c.id, psl: me.psl, cats: me.cats }).then(function (r) {
    if (!r || (r.error && r.error !== "gone")) return;
    try { localStorage.removeItem(CHAL_KEY); } catch (e) {}
    if (r.error || r.self) return;   // свой же вызов или истёк — просто забываем
    var bn = document.getElementById("chalBanner"); if (bn) bn.remove();
    if (!r.dup) fmStep("ch_done");
    chalRender(me, c.d);
  }).catch(function () {});
}
function chalRender(me, d) {
  var box = document.getElementById("chalResult"); if (!box) return;
  var p = Math.round(me.psl * 10) / 10, verdict = chalFill(p > d.p ? t("chalWin") : p < d.p ? t("chalLose") : t("chalDraw"), d);
  var rows = SCORED_CATS.map(function (k) {
    var a = Math.round(me.cats[k.key] * 10) / 10, b = d.c[k.key];
    var cls = a > b ? "win" : a < b ? "lose" : "same", w = a > b ? t("chalBetter") : a < b ? t("chalWorse") : t("chalSame");
    return '<div class="chal-row ' + cls + '"><span>' + t(k.label) + '</span><span>' + w + '</span></div>';
  }).join("");
  box.innerHTML = '<div class="card chal-card"><span class="eyebrow">' + t("chalTitle") + '</span>' +
    '<div class="chal-score"><div><b>' + p.toFixed(1) + '</b><small>' + t("chalYou") + '</small></div><i>:</i>' +
    '<div><b>' + d.p.toFixed(1) + '</b><small></small></div></div>' +
    '<p class="chal-verdict">' + verdict + '</p>' + rows +
    '<button type="button" class="btn-share btn-share-tg chal-back">' + t("chalBack") + '</button></div>';
  box.querySelector(".chal-score div:last-child small").textContent = d.n || t("chalFriend");
  box.querySelector(".chal-back").addEventListener("click", function () { var b = document.getElementById("chalBtn"); if (b) b.click(); });
}
(function initChalBtn() {
  var b = document.getElementById("chalBtn"); if (!b) return;
  b.addEventListener("click", function () {
    var parsed = window._fmParsed, acc = getAccount();
    if (!parsed || !parsed.pillars || parsed.overall === null) return;
    if (!acc) { backToUploadTop(); return; }
    b.disabled = true;
    var me = chalScoresOf(parsed);
    chalPost({ action: "make", token: acc.token, psl: me.psl, cats: me.cats }).then(function (r) {
      b.disabled = false;
      if (!r || !r.id) { b.textContent = t("netErr"); return; }
      fmStep("ch_make");
      var text = chalFill(t("chalText"), { p: me.psl });
      var site = "https://facerate.ru/?ch=" + r.id, tg = "https://t.me/faceratepay_bot/rate?startapp=ch_" + r.id;
      var W = tgMini();
      if (W) { W.openTelegramLink("https://t.me/share/url?url=" + encodeURIComponent(tg) + "&text=" + encodeURIComponent(text)); return; }
      if (navigator.share) { navigator.share({ text: text, url: site }).catch(function () {}); return; }
      var done = function () { b.textContent = t("chalCopied"); };
      if (navigator.clipboard) navigator.clipboard.writeText(text + " " + site).then(done, function () { prompt("", text + " " + site); });
      else prompt("", text + " " + site);
    }).catch(function () { b.disabled = false; b.textContent = t("netErr"); });
  });
})();

/* ───────────────────  Поделиться: PNG-карточка из canvas  ─────────────────── */
(function initShare() {
  var shareBtn = document.getElementById("shareBtn");
  if (!shareBtn) return;
  shareBtn.addEventListener("click", async function() {
    showPartnerNudge();
    var blob = await buildShareCard();
    if (!blob) return;
    var file = new File([blob], "facerate.jpg", { type: "image/jpeg" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "FaceRate", text: t("shareText") });
        return;
      } catch (e) { /* отмена → скачивание */ }
    }
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = "facerate.jpg"; a.click();
    URL.revokeObjectURL(url);
  });
})();

(function initToCompare() {
  var btn = document.getElementById("toCompareBtn");
  if (!btn) return;
  btn.addEventListener("click", function() {
    if (window.fmOpenCompare) window.fmOpenCompare();
  });
})();

// Рисует фирменную чёрную пилюлю (капсулу) с бликом.
// Золотая фирменная пилюля (капсула) для карточки.
(function initTgCard() {
  var b = document.getElementById("tgCardBtn");
  if (!b) return;
  b.addEventListener("click", function() {
    showPartnerNudge();
    var acc = getAccount();
    if (!acc) { backToUploadTop(); return; }
    b.disabled = true; b.textContent = t("tgCardSending");
    buildShareCard().then(function(blob) {
      var fr = new FileReader();
      fr.onload = function() {
        var b64 = String(fr.result).split(",")[1];
        fetch(WORKER_URL + "/sendcard", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: acc.token, image: b64 }),
        }).then(function(r){ return r.json(); }).then(function(d) {
          b.disabled = false;
          b.textContent = d.ok ? t("tgCardOk") : t("tgCardErr");
          setTimeout(function(){ b.textContent = t("tgCard"); }, 3500);
        }).catch(function() { b.disabled = false; b.textContent = t("tgCardErr"); });
      };
      fr.readAsDataURL(blob);
    });
  });
})();

function drawBrandPill(g, cx, cy, w, h) {
  var x = cx - w / 2, y = cy - h / 2, r = h / 2;
  var grad = g.createLinearGradient(0, y, 0, y + h);
  grad.addColorStop(0, "#e8cf96"); grad.addColorStop(0.45, "#c4a46b");
  grad.addColorStop(1, "#7a5f30");
  g.save();
  roundRect(g, x, y, w, h, r); g.fillStyle = grad; g.fill();
  // блик
  g.beginPath(); roundRect(g, x + w * 0.12, y + h * 0.14, w * 0.5, h * 0.3, h * 0.15);
  g.fillStyle = "rgba(255,255,255,0.5)"; g.fill();
  // шов
  g.beginPath(); g.moveTo(cx, y + h * 0.15); g.lineTo(cx, y + h * 0.85);
  g.strokeStyle = "rgba(40,28,10,0.55)"; g.lineWidth = 2; g.stroke();
  g.restore();
}

// Карточка результата 1080×1920 (формат сторис, 22.11.2026): фирменная пилюля,
// крупное фото с баллом и тиром на затемнённом низу, восьмиугольник категорий,
// сводка + потенциал. Цифры — Cinzel: у Georgia и Cormorant старостильные цифры,
// «4» уходит под строку, и балл выглядел кривым. Макет — _card_story.html.
var CARD_SERIF = "'Cormorant Garamond', Georgia, serif";
var CARD_NUM = "Cinzel, Georgia, serif";
var _cardPill = null;
function loadCardAssets() {
  var fonts = (document.fonts && document.fonts.load)
    // Текст-образец обязателен: Google отдаёт кириллицу отдельным файлом, и без него
    // грузится только латиница — первая карточка выходила со сводкой запасным шрифтом.
    ? Promise.all(["400 40px Cinzel", "400 40px 'Cormorant Garamond'"].map(function (f) {
        return document.fonts.load(f, "FACERATE Гармония 0123456789").catch(function () {});
      }))
    : Promise.resolve();
  var pill = _cardPill ? Promise.resolve() : new Promise(function (res) {
    var im = new Image();
    im.onload = function () { _cardPill = im; res(); };
    im.onerror = function () { res(); };            // без пилюли карточка всё равно собирается
    im.src = "assets/pill3d/pill.webp?v=3";
  });
  // Шрифт может не прийти (офлайн, блокировка Google) — ждём не дольше 2.5 с и рисуем фолбэком.
  return Promise.race([Promise.all([fonts, pill]), new Promise(function (r) { setTimeout(r, 2500); })]);
}

function buildShareCard() {
  return loadCardAssets().then(function () { return _buildShareCard(); });
}

function _buildShareCard() {
  return new Promise(function(resolve) {
    var src = cleanImageCanvas || canvas;
    var parsed = window._fmParsed || { overall: null, overallDesc: "", categories: [] };
    var W = 1080, H = 1920;
    var c = document.createElement("canvas");
    c.width = W; c.height = H;
    var g = c.getContext("2d");
    var GOLD = "#c4a46b", GOLD_HI = "#e8cf96", DIM = "#8a7f6a", TXT = "#e8e2d6";
    function ls(px) { try { g.letterSpacing = px + "px"; } catch (e) {} }
    function goldText(y0, y1) {
      var gr = g.createLinearGradient(0, y0, 0, y1);
      gr.addColorStop(0, "#f4ead2"); gr.addColorStop(1, "#c9a868"); return gr;
    }

    // ── Фон: чёрный, золотое свечение сверху, размытые пилюли как на экране загрузки ──
    g.fillStyle = "#050505"; g.fillRect(0, 0, W, H);
    var glow = g.createRadialGradient(W / 2, 0, 60, W / 2, 0, 760);
    glow.addColorStop(0, "rgba(196,164,107,0.13)"); glow.addColorStop(1, "rgba(196,164,107,0)");
    g.fillStyle = glow; g.fillRect(0, 0, W, 900);
    // Размытие на канвасе есть не везде (Safari до 18) — там пилюль просто нет.
    if ("filter" in g) {
      g.save(); g.filter = "blur(9px)";
      [[0.06, 0.08, 140, -25, "232,232,232", 0.07], [0.82, 0.18, 110, 30, "196,164,107", 0.10],
       [0.90, 0.47, 170, -60, "154,154,154", 0.06], [-0.03, 0.55, 130, 70, "196,164,107", 0.08],
       [0.12, 0.88, 180, 15, "240,240,240", 0.05], [0.74, 0.90, 120, -35, "196,164,107", 0.09],
       [0.48, 0.74, 90, 80, "85,85,85", 0.12], [0.60, 0.04, 80, 10, "154,154,154", 0.07]].forEach(function (p) {
        var w = p[2], h = w * 0.42;
        g.save(); g.translate(p[0] * W + w / 2, p[1] * H + h / 2); g.rotate(p[3] * Math.PI / 180);
        roundRect(g, -w / 2, -h / 2, w, h, h / 2); g.fillStyle = "rgba(" + p[4] + "," + p[5] + ")"; g.fill();
        g.restore();
      });
      g.restore();
    }
    g.strokeStyle = "rgba(196,164,107,0.3)"; g.lineWidth = 1.5;
    roundRect(g, 28, 28, W - 56, H - 56, 34); g.stroke();

    // ── Шапка: золотая пилюля + FACERATE ──
    g.textBaseline = "alphabetic";
    g.font = "400 84px " + CARD_SERIF; ls(9);
    var brandW = g.measureText("FACERATE").width;
    var pW = _cardPill ? 170 : 0, gap = _cardPill ? 26 : 0;
    var hx = (W - (pW + gap + brandW)) / 2;
    // В pill.webp капсула занимает середину кадра — вырезаем её без прозрачных полей.
    if (_cardPill) g.drawImage(_cardPill, 179, 71, 240, 107, hx, 86, pW, 76);
    g.textAlign = "left"; g.fillStyle = goldText(90, 160);
    g.fillText("FACERATE", hx + pW + gap, 152); ls(0);
    g.textAlign = "center"; g.font = "22px " + CARD_SERIF; ls(11); g.fillStyle = DIM;
    g.fillText("AI AESTHETIC ANALYSIS", W / 2, 200); ls(0);

    // ── Фото: крупно, кроп по лицу, низ затемнён под балл ──
    var px = 96, py = 250, pw = W - 192, ph = 780, pr = 30;
    g.save();
    roundRect(g, px, py, pw, ph, pr); g.clip();
    var fb = window._fmFaceBox;
    if (fb && fb.w > 0 && fb.h > 0) {
      var boxAR = pw / ph;
      // Центр чуть выше середины лица; запас снизу больше — туда ложится балл.
      var fcx = fb.x + fb.w / 2, fcy = fb.y + fb.h * 0.55;
      var rh = fb.h * 2.3, rw = rh * boxAR;
      if (rw > src.width)  { rw = src.width;  rh = rw / boxAR; }
      if (rh > src.height) { rh = src.height; rw = rh * boxAR; }
      var rx = Math.max(0, Math.min(fcx - rw / 2, src.width - rw));
      var ry = Math.max(0, Math.min(fcy - rh / 2, src.height - rh));
      g.drawImage(src, rx, ry, rw, rh, px, py, pw, ph);
    } else {
      var scale = Math.max(pw / src.width, ph / src.height);
      var dw = src.width * scale, dh = src.height * scale;
      g.drawImage(src, px + (pw - dw) / 2, py + (ph - dh) * 0.3, dw, dh);
    }
    var shade = g.createLinearGradient(0, py, 0, py + ph);
    shade.addColorStop(0.48, "rgba(5,5,5,0)"); shade.addColorStop(0.72, "rgba(5,5,5,0.6)");
    shade.addColorStop(1, "rgba(5,5,5,0.97)");
    g.fillStyle = shade; g.fillRect(px, py, pw, ph);
    g.restore();
    g.strokeStyle = "rgba(196,164,107,0.55)"; g.lineWidth = 1.5;
    roundRect(g, px, py, pw, ph, pr); g.stroke();

    // ── Балл и тир на низу фото ──
    var score = parsed.overall !== null ? parsed.overall.toFixed(1) : (document.getElementById("overallScoreNum").textContent || "--");
    var sBase = 950;
    g.textAlign = "left";
    g.font = "400 112px " + CARD_NUM; ls(2);
    var wS = g.measureText(score).width;
    var sg = g.createLinearGradient(0, sBase - 110, 0, sBase);
    sg.addColorStop(0, "#f6e6b8"); sg.addColorStop(1, "#b3924f");
    g.fillStyle = sg; g.fillText(score, 140, sBase); ls(0);
    g.font = "400 40px " + CARD_NUM; g.fillStyle = "#8f866f";
    g.fillText("/8", 140 + wS + 12, sBase);
    g.font = "22px " + CARD_SERIF; ls(9); g.fillStyle = GOLD;
    g.fillText("OVERALL PSL SCORE", 144, 1000); ls(0);

    var tier = pslTier(parsed.overall !== null ? parsed.overall : 0);
    var TIER_COLOR = {
      trueadam: "#f7ecd2", adamlite: "#f2e4bd", chad: "#e8d4a0",
      chadlite: "#e8d4a0", htn: GOLD_HI, mtn: GOLD, ltn: GOLD, sub3: "#d9a08f",
    };
    var tCol = TIER_COLOR[tier.key] || GOLD;
    var tLabel = tier.label.toUpperCase();
    g.font = "400 38px " + CARD_NUM; ls(6);
    var tW = g.measureText(tLabel).width + 76, tH = 66;
    var tX = W - 140 - tW, tY = 868;
    g.fillStyle = "rgba(5,5,5,0.5)"; roundRect(g, tX, tY, tW, tH, tH / 2); g.fill();
    g.strokeStyle = tCol; g.lineWidth = 2; roundRect(g, tX, tY, tW, tH, tH / 2); g.stroke();
    g.save(); g.shadowColor = tCol; g.shadowBlur = 18;
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = tCol;
    g.fillText(tLabel, tX + tW / 2, tY + tH / 2 + 2); g.restore(); ls(0);
    g.textBaseline = "alphabetic"; g.textAlign = "center";
    g.font = "20px " + CARD_SERIF; ls(8); g.fillStyle = DIM;
    g.fillText("PSL TIER", tX + tW / 2, 1000); ls(0);

    // На бесплатном тизере — строка про полный разбор между фото и диаграммой.
    if (window._fmTeaser) {
      g.font = "21px " + CARD_SERIF; ls(3); g.fillStyle = GOLD_HI;
      g.fillText("🔒 " + (lang() === "ru" ? "ПОЛНЫЙ РАЗБОР НА FACERATE.RU" : "FULL REPORT ON FACERATE.RU"), W / 2, 1060); ls(0);
    }

    // ── Восьмиугольник категорий ──
    // На тизере parsed.categories — только 3 из 8; остальные лучи закрыты замком.
    var FULL_CAT_LABELS = SCORED_CATS.map(function(c){ return t(c.label); });
    var realCats = parsed.categories || [];
    var cats = FULL_CAT_LABELS.map(function(label){
      var found = realCats.filter(function(c){ return c.label === label; })[0];
      return found ? { label: label, score: found.score } : { label: label, score: null };
    });
    // Отчёт из кэша со старым набором категорий (кожа, средняя треть…): рисуем его подписи как есть.
    if (!window._fmTeaser && realCats.length && cats.some(function(k){ return k.score === null; }))
      cats = realCats.slice(0, 8).map(function(k){ return { label: k.label, score: k.score }; });
    var cx = W / 2, cy = 1380, R = 200, n = 8;
    function pt(i, r) { var a = -Math.PI / 2 + i * 2 * Math.PI / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
    // Шкала луча 3–9, а не 0–10: почти все оценки лежат в 5–7, и на полной шкале у всех
    // выходил один и тот же ровный восьмиугольник. Цифры в подписях — настоящие.
    function rk(v) { return Math.max(0.08, Math.min(1, (v - 3) / 6)); }
    function poly(rs) { g.beginPath(); rs.forEach(function (r, i) { var p = pt(i, r); i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); }); g.closePath(); }
    [0.2, 0.4, 0.6, 0.8, 1].forEach(function (q) {
      poly(cats.map(function () { return R * q; }));
      g.strokeStyle = "rgba(196,164,107," + (q === 1 ? 0.5 : 0.14) + ")"; g.lineWidth = q === 1 ? 2 : 1.2; g.stroke();
    });
    g.strokeStyle = "rgba(196,164,107,0.14)"; g.lineWidth = 1.2;
    cats.forEach(function (_, i) { var p = pt(i, R); g.beginPath(); g.moveTo(cx, cy); g.lineTo(p[0], p[1]); g.stroke(); });
    var known = cats.every(function (k) { return k.score !== null; });
    var radii = cats.map(function (k) { return R * (k.score !== null ? rk(k.score) : 0.5); });
    if (known) {
      var fill = g.createRadialGradient(cx, cy, 0, cx, cy, R);
      fill.addColorStop(0, "rgba(232,207,150,0.04)"); fill.addColorStop(1, "rgba(232,207,150,0.26)");
      poly(radii); g.fillStyle = fill; g.fill();
      g.save(); g.shadowColor = "rgba(232,207,150,0.8)"; g.shadowBlur = 14;
      poly(radii); g.strokeStyle = GOLD_HI; g.lineWidth = 3; g.stroke(); g.restore();
    } else {
      // Тизер: форма не известна — пунктир через середину закрытых лучей.
      g.save(); g.setLineDash([8, 10]); poly(radii);
      g.strokeStyle = "rgba(232,207,150,0.35)"; g.lineWidth = 2; g.stroke(); g.restore();
    }
    cats.forEach(function (k, i) {
      if (k.score === null) return;
      var p = pt(i, radii[i]); g.beginPath(); g.arc(p[0], p[1], 6.5, 0, Math.PI * 2);
      g.fillStyle = "#f4e4b8"; g.fill();
    });
    cats.forEach(function (k, i) {
      var p = pt(i, R + 42), dx = p[0] - cx, dy = p[1] - cy;
      var mid = Math.abs(dx) < 5;
      g.textAlign = mid ? "center" : (dx > 0 ? "left" : "right");
      var y = Math.abs(dy) < 5 ? p[1] - 6 : (dy < 0 ? p[1] - 24 : p[1] + 4);
      if (mid && dy < 0) y = p[1] - 40;
      if (mid && dy > 0) y = p[1] + 12;
      g.font = "31px " + CARD_SERIF; g.fillStyle = k.score === null ? "#5c564a" : TXT;
      g.fillText(k.label, p[0], y);
      if (k.score === null) { g.font = "30px serif"; g.fillStyle = GOLD_HI; g.fillText("🔒", p[0], y + 40); }
      else { g.font = "400 34px " + CARD_NUM; g.fillStyle = "#f0dca6"; g.fillText(k.score.toFixed(1), p[0], y + 42); }
    });

    // ── Сводка + потенциал ──
    var sx = 96, sy = 1690, sw = W - 192, sh = 128;
    g.fillStyle = "rgba(10,9,7,0.9)"; roundRect(g, sx, sy, sw, sh, 20); g.fill();
    g.strokeStyle = "rgba(196,164,107,0.28)"; g.lineWidth = 1; roundRect(g, sx, sy, sw, sh, 20); g.stroke();
    var ov = parsed.overall || 0;
    var pot = computePotential(parsed);
    var potTier = pot ? pslTier(pot.max).label : pslTier(ov).label;
    var potNum  = pot ? pot.max.toFixed(1) : (ov ? ov.toFixed(1) : "--");
    var bwd = 210, bx2 = sx + sw - 24 - bwd, by2 = sy + 16, bh2 = sh - 32;
    g.textAlign = "left"; g.font = "20px " + CARD_SERIF; ls(6); g.fillStyle = GOLD;
    g.fillText("ANALYSIS SUMMARY", sx + 32, sy + 44); ls(0);
    var textMaxW = bx2 - (sx + 32) - 24;
    var summary = (parsed.overallDesc || "").replace(/\s+/g, " ").trim();
    g.font = "26px " + CARD_SERIF; g.fillStyle = "#bcb29f";
    var words = summary.split(" "), sLines = [], line = "";
    for (var wi = 0; wi < words.length; wi++) {
      var test = line ? line + " " + words[wi] : words[wi];
      if (g.measureText(test).width > textMaxW && line) { sLines.push(line); line = words[wi]; } else line = test;
    }
    if (line) sLines.push(line);
    if (sLines.length > 2) {
      var last = sLines[1];
      while (g.measureText(last + "…").width > textMaxW && last.length > 1) last = last.slice(0, -1);
      sLines = [sLines[0], last + "…"];
    }
    sLines.forEach(function(l, i) { g.fillText(l, sx + 32, sy + 80 + i * 31); });
    g.strokeStyle = "rgba(196,164,107,0.6)"; g.lineWidth = 1.5;
    roundRect(g, bx2, by2, bwd, bh2, 14); g.stroke();
    g.textAlign = "center";
    g.font = "16px " + CARD_SERIF; ls(5); g.fillStyle = DIM;
    g.fillText(pot ? "POTENTIAL" : "APPEARANCE", bx2 + bwd / 2, by2 + 26); ls(0);
    g.font = "400 26px " + CARD_NUM; ls(2); g.fillStyle = GOLD_HI;
    g.fillText(potTier.toUpperCase(), bx2 + bwd / 2, by2 + 60); ls(0);
    g.font = "400 20px " + CARD_NUM; g.fillStyle = GOLD;
    g.fillText(potNum + "/8", bx2 + bwd / 2, by2 + 86);

    // ── Футер ──
    g.font = "44px " + CARD_SERIF; ls(2); g.fillStyle = goldText(1835, 1875);
    g.fillText("facerate.ru", W / 2, 1872); ls(0);

    // JPEG, а не PNG: фото стало вдвое больше, и PNG вылезал за лимит /sendcard (~2 МБ).
    c.toBlob(function(b) { resolve(b); }, "image/jpeg", 0.92);
  });
}

/* ═══════════ Иконки категорий для карточки ═══════════
   Готовые PNG в assets/icons/ (белые линии на прозрачном фоне, 256x256).
   Раньше эти же иконки рисовались путями прямо здесь — выходило грубо, потому
   что аккуратная кривая руками на канвасе не набирается. Цвет накладываем сами
   через source-in, поэтому одна и та же картинка годится и для золотой строки,
   и для приглушённой закрытой на тизере. */
var CAT_ICON_FILES = {
  // Восемь под нынешние категории: гармония, джоулайн, маскулинность, симметрия,
  // глаза, рот, нос, уши. harmony/dimorphism/ears дорисованы 07.10.2026 в том же
  // стиле (~/Downloads/facerate/icons/make-icons.py), старые midface/skin больше
  // не нужны отчёту, но остаются для карточек из кэша.
  harmony: 'harmony', jaw: 'jaw', dimorphism: 'dimorphism', sym: 'sym',
  eyes: 'eyes', lips: 'lips', nose: 'nose', ears: 'ears',
  midface: 'midface', skin: 'skin', hair: 'hair',
};
var _catIcons = null, _catIconTint = {};

// Грузим все восемь разом. Возвращаем промис, чтобы карточка не начала рисоваться
// раньше, чем картинки готовы: иначе иконки просто не попадут в PNG.
function loadCatIcons() {
  if (_catIcons) return Promise.resolve(_catIcons);
  var keys = Object.keys(CAT_ICON_FILES);
  return Promise.all(keys.map(function (k) {
    return new Promise(function (res) {
      var im = new Image();
      im.onload = function () { res([k, im]); };
      im.onerror = function () { res([k, null]); };   // без иконки строка всё равно рисуется
      im.src = 'assets/icons/' + CAT_ICON_FILES[k] + '.png';
    });
  })).then(function (pairs) {
    _catIcons = {};
    pairs.forEach(function (p) { _catIcons[p[0]] = p[1]; });
    return _catIcons;
  });
}

// Перекрашенная копия иконки. Кэшируем: одна и та же пара «иконка + цвет»
// встречается по восемь раз на карточку.
function tintedIcon(key, color) {
  var ck = key + '|' + color;
  if (_catIconTint[ck]) return _catIconTint[ck];
  var im = _catIcons && _catIcons[key];
  if (!im) return null;
  var c = document.createElement('canvas');
  c.width = im.width; c.height = im.height;
  var x = c.getContext('2d');
  x.drawImage(im, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
  _catIconTint[ck] = c;
  return c;
}

function drawCatIcon(g, key, cx, cy, s, color) {
  var ic = tintedIcon(key, color);
  if (!ic) return;
  g.drawImage(ic, cx - s / 2, cy - s / 2, s, s);
}

function roundRect(c2, x, y, w, h, r) {
  c2.beginPath();
  c2.moveTo(x + r, y);
  c2.arcTo(x + w, y, x + w, y + h, r);
  c2.arcTo(x + w, y + h, x, y + h, r);
  c2.arcTo(x, y + h, x, y, r);
  c2.arcTo(x, y, x + w, y, r);
  c2.closePath();
}

/* ───────────────────  Единая кнопка звука (музыка + пинг)  ─────────────────── */
(function initSound() {
  var btn = document.getElementById("musicBtn");
  var audio = document.getElementById("bgMusic");
  if (!btn) return;
  if (audio) audio.volume = 0.16;
  function sync() {
    var on = soundOn();
    btn.textContent = on ? "🔊" : "🔇";
    btn.classList.toggle("active", on);
  }
  btn.addEventListener("click", function() {
    var turnOn = !soundOn();
    localStorage.setItem("fm-sound", turnOn ? "1" : "0");
    if (audio) {
      if (turnOn) { audio.play().catch(function(){}); }
      else { audio.pause(); }
    }
    sync();
    if (turnOn) playPing();
  });
  // Если звук был включён ранее — попробовать возобновить музыку.
  if (soundOn() && audio) audio.play().catch(function(){});
  sync();
})();

/* ───────────────────  Летающие размытые пилюли (фон загрузки)  ─────────────────── */
(function initPillField() {
  var field = document.getElementById("pillField");
  if (!field) return;
  var shades = ["#e8e8e8", "#9a9a9a", "#2a2a2a", "#f0f0f0", "#555", "#111"];
  var N = 11;
  for (var i = 0; i < N; i++) {
    var p = document.createElement("span");
    p.className = "fp-pill";
    var w = 40 + Math.random() * 90;
    p.style.width = w + "px";
    p.style.height = (w * 0.42) + "px";
    p.style.background = shades[i % shades.length];
    p.style.left = (Math.random() * 100) + "%";
    p.style.top = (Math.random() * 100) + "%";
    p.style.setProperty("--rot", (Math.random() * 360) + "deg");
    p.style.setProperty("--dx", ((Math.random() - 0.5) * 80) + "px");
    p.style.setProperty("--dy", ((Math.random() - 0.5) * 80) + "px");
    p.style.animationDuration = (14 + Math.random() * 16) + "s";
    p.style.animationDelay = (-Math.random() * 20) + "s";
    field.appendChild(p);
  }
})();

/* ───────────────────  Боковая шторка: меню / история / словарь / how / фидбек  ─────────────────── */
(function initViews() {
  var view  = document.getElementById("fsView");
  if (!view) return;
  var body  = document.getElementById("fsBody");
  var title = document.getElementById("fsTitle");
  var back  = document.getElementById("fsBack");

  function openView(name) {
    var v = VIEWS[name]; if (!v) return;
    title.textContent = t(v.titleKey);
    body.classList.toggle("fs-body-full", name === "glossary"); // iframe во всю ширину
    body.innerHTML = ""; v.render(body); body.scrollTop = 0;
    view.classList.remove("hidden");
    requestAnimationFrame(function(){ requestAnimationFrame(function(){ view.classList.add("in"); }); });
  }
  function closeView() { view.classList.remove("in"); setTimeout(function(){ view.classList.add("hidden"); }, 360); }

  var VIEWS = {
    history: { titleKey: "tHistory", render: renderHistory },
    glossary: { titleKey: "tGlossary", render: renderGlossary },
    articles: { titleKey: "tArticles", render: renderArticles },
    how: { titleKey: "tHow", render: renderHow },
    progress: { titleKey: "tProgress", render: renderProgress },
    pro: { titleKey: "tPro", render: renderProList },
  };

  function renderProList(box) {
    var list = proSaved();
    if (!list.length) { box.innerHTML = "<p class='dm-empty'>" + t("proEmpty") + "</p>"; return; }
    var wrap = document.createElement("div"); wrap.className = "hist-list";
    list.forEach(function (e) {
      var row = document.createElement("button"); row.type = "button"; row.className = "hist-row pro-row";
      row.innerHTML = "<img src='" + e.photo + "' alt=''><span class='pro-row-d'>" + esc(e.date) + "</span><span class='pro-row-go'>" + t("proOpenSaved") + " →</span>";
      row.addEventListener("click", function () { if (window.FMPro) proOpenSaved(e); });
      wrap.appendChild(row);
    });
    box.appendChild(wrap);
    var n = document.createElement("p"); n.className = "dm-sub"; n.textContent = t("proLocal"); box.appendChild(n);
  }

  // Раздел «Ведение» живёт скрытым в конце index.html и переезжает сюда целиком,
  // чтобы не дублировать разметку и не терять состояние между открытиями.
  // Держим ссылку в замыкании: openView() делает body.innerHTML = "" перед
  // отрисовкой, и без неё раздел уничтожался бы при втором открытии.
  var pgSection = null;
  function renderProgress(box) {
    if (!pgSection) pgSection = document.getElementById("progressSection");
    if (!pgSection) { box.innerHTML = "<p class='dm-empty'>Раздел недоступен.</p>"; return; }
    pgSection.hidden = false;
    box.appendChild(pgSection);
    if (window.pgOpen) window.pgOpen();
  }

  function renderHistory(box) {
    var hist = [];
    try { hist = JSON.parse(localStorage.getItem("fm-history") || "[]"); } catch (e) {}
    if (!hist.length) { box.innerHTML = "<p class='dm-empty'>" + t("histEmpty") + "</p>"; return; }
    var html = "<div class='hist-list'>";
    hist.forEach(function(h){
      var d = h.date ? new Date(h.date).toLocaleString(lang() === "ru" ? "ru-RU" : "en-US", { day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit" }) : "";
      var old = h.scale !== PSL_MAX;   // записи до перехода на PSL 0-8
      var col = old ? (h.score >= 7.5 ? "#c4a46b" : h.score >= 5.5 ? "#f0ece6" : "#888") : pslColor(h.score);
      html += "<div class='hist-row'><span class='hist-score' style='color:" + col + "'>" + Number(h.score).toFixed(1) +
        "<i>" + (old ? "/10" : "/8") + "</i></span><span class='hist-date'>" + d + "</span></div>";
    });
    html += "</div>";
    if (hist.length > 1) {
      var avg = hist.reduce(function(a,b){ return a + b.score; }, 0) / hist.length;
      html += "<p class='hist-avg'>" + t("histAvg") + "<b>" + avg.toFixed(1) + "</b>" + t("histCount") + hist.length + "</p>";
    }
    box.innerHTML = html;
  }

  function renderGlossary(box) {
    box.innerHTML = "<iframe class='dm-iframe' src='" + (lang() === "ru" ? "glossary.html" : "glossary-en.html") + "'></iframe>";
  }

  function renderHow(box) {
    box.innerHTML = t("howHtml");
  }

  function renderArticles(box) {
    box.innerHTML = t("articlesHtml");
  }

  // глобальный доступ (например из iframe словаря)
  window.fmOpenView = function(name){ openView(name); };
  window.fmOpenDrawer = window.fmOpenView; // обратная совместимость

  // навигация
  back.addEventListener("click", closeView);
  // плитки меню + ссылки футера с data-view
  document.querySelectorAll("[data-view]").forEach(function(el){
    el.addEventListener("click", function(e){
      e.preventDefault();
      var name = el.getAttribute("data-view");
      if (name === "feedback") { location.href = "feedback.html"; return; }
      openView(name);
    });
  });

  // Большая 3D-пилюля в меню: левитация + наклон за курсором.
  var stage = document.getElementById("menuScreen");
  var wrap  = document.getElementById("menuPillWrap");
  if (stage && wrap) {
    stage.addEventListener("mousemove", function(e){
      var r = stage.getBoundingClientRect();
      var px = (e.clientX - r.left) / r.width - 0.5;   // -0.5..0.5
      var py = (e.clientY - r.top) / r.height - 0.5;
      wrap.style.setProperty("--ry", (px * 50).toFixed(1) + "deg");
      wrap.style.setProperty("--rx", (-py * 32).toFixed(1) + "deg");
    });
    stage.addEventListener("mouseleave", function(){
      wrap.style.setProperty("--ry", "0deg");
      wrap.style.setProperty("--rx", "0deg");
    });
  }

  // Размытые пилюли на фоне меню
  var field = document.getElementById("menuBgPills");
  if (field) {
    var shades = ["#e8e8e8","#9a9a9a","#2a2a2a","#f0f0f0","#555","#111"];
    for (var i = 0; i < 12; i++) {
      var p = document.createElement("span"); p.className = "fp-pill";
      var w = 50 + Math.random() * 110;
      p.style.width = w + "px"; p.style.height = (w * 0.42) + "px";
      p.style.background = shades[i % shades.length];
      p.style.left = (Math.random() * 100) + "%"; p.style.top = (Math.random() * 100) + "%";
      p.style.setProperty("--rot", (Math.random() * 360) + "deg");
      p.style.setProperty("--dx", ((Math.random() - 0.5) * 90) + "px");
      p.style.setProperty("--dy", ((Math.random() - 0.5) * 90) + "px");
      p.style.animationDuration = (16 + Math.random() * 16) + "s";
      p.style.animationDelay = (-Math.random() * 20) + "s";
      field.appendChild(p);
    }
  }
})();

/* ───────────────────  Аккаунт: Telegram Login + квоты + Stars  ─────────────────── */
var TG_BOT_USERNAME = "faceratepay_bot";

function getAccount() {
  try { return JSON.parse(localStorage.getItem("fm-tg") || "null"); } catch (e) { return null; }
}
function saveAccount(status) {
  localStorage.setItem("fm-tg", JSON.stringify({ token: status.token, user: status.user }));
}
function clearAccount() { localStorage.removeItem("fm-tg"); }

// Переписывание готового отчёта в дерзком тоне. Числа воркер сверяет сам и при
// расхождении возвращает исходный текст — сюда дерзкий отчёт с чужим баллом не доедет.
async function roastReport(text, acc) {
  try {
    var res = await fetch(WORKER_URL.replace(/\/$/, "") + "/roast", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: text, lang: lang(), token: acc ? acc.token : null }),
    });
    if (!res.ok) return null;
    var d = await res.json();
    return d && typeof d.text === "string" ? d.text : null;
  } catch (e) { return null; }
}

function isEdgyTone() {
  var cb = document.getElementById("toneEdgy");
  return cb ? cb.checked : false;
}

function showCashbackToast() { toast(t("cashbackToast")); }

// Всплывашка внизу экрана. Была только у кешбэка — вынес, чтобы не плодить копии.
function toast(text, ms) {
  var el = document.createElement("div");
  el.textContent = text;
  el.style.cssText = "position:fixed;left:50%;bottom:28px;transform:translateX(-50%) translateY(20px);"
    + "background:#161311;border:1px solid #c4a46b;color:#f0ece6;padding:12px 20px;border-radius:10px;"
    + "font-family:'Cormorant Garamond',serif;font-size:1.05rem;z-index:9999;opacity:0;"
    + "transition:opacity .35s ease,transform .35s ease;text-align:center;max-width:90vw;";
  document.body.appendChild(el);
  requestAnimationFrame(function() {
    el.style.opacity = "1";
    el.style.transform = "translateX(-50%) translateY(0)";
  });
  setTimeout(function() {
    el.style.opacity = "0";
    el.style.transform = "translateX(-50%) translateY(20px)";
    setTimeout(function() { el.remove(); }, 400);
  }, ms || 4200);
}

function updateQuotaChip(freeLeft, credits, subscribed, unlimUntil) {
  var q = document.getElementById("accQuota");
  if (!q) return;
  if (unlimUntil && unlimUntil > Date.now()) {
    q.textContent = t("chipUnlim") + new Date(unlimUntil).toLocaleString(lang() === "ru" ? "ru-RU" : "en-US", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
    return;
  }
  var parts = [];
  if (_lastAccountStatus && _lastAccountStatus.holder) parts.push("🟡 холдер: " + _lastAccountStatus.holderFreeLeft + "/день");
  if (_lastAccountStatus && _lastAccountStatus.guest) parts.push(t("chipGuest"));
  else if (!subscribed) parts.push(t("chipSub"));
  else parts.push(t("chipFree") + freeLeft);
  parts.push(t("chipCredits") + credits);
  q.textContent = parts.join(" · ");
}

var _lastAccountStatus = null;
function renderAccount(status) {
  var out = document.getElementById("accLoggedOut");
  var inn = document.getElementById("accLoggedIn");
  if (!out || !inn) return;
  if (!status || !status.user) {
    _lastAccountStatus = null;
    out.classList.remove("hidden"); inn.classList.add("hidden");
    // 07.12.2026: без входа плашку не показываем — первым на экране загрузки было «Войди через
    // Telegram» ещё до фото. Вход спросит гейт после скана; кнопки, которым нужен вход, открывают
    // плашку через backToUploadTop.
    document.getElementById("accountBar").classList.add("acc-quiet");
    mountTgWidget();
    return;
  }
  _lastAccountStatus = status;
  if(status.checkoutV2)window.FRCheckout?.enable();
  document.getElementById("accountBar").classList.remove("acc-quiet");
  out.classList.add("hidden"); inn.classList.remove("hidden");
  var av = document.getElementById("accAvatar");
  if (status.user.photo_url) { av.src = status.user.photo_url; av.style.display = ""; }
  else av.style.display = "none";
  document.getElementById("accName").textContent = status.guest ? t("guestName") :
    status.user.username ? "@" + status.user.username : (status.user.first_name || "Пользователь");
  // Гостю: звёзды, TON и «выйти» (это потеря купленного) скрыты, вместо них — привязка Telegram.
  ["buyP1", "buyP5", "tonWalletBtn", "accLogout"].forEach(function (id) {
    var el = document.getElementById(id); if (el) el.classList.toggle("hidden", !!status.guest);
  });
  var link = document.getElementById("accLinkTg");
  if (status.guest && !link) {
    link = document.createElement("button");
    link.id = "accLinkTg"; link.type = "button"; link.className = "acc-buy acc-link-tg";
    link.addEventListener("click", function () { startTgLogin(link); });
    document.querySelector("#accLoggedIn .acc-actions").appendChild(link);
  }
  if (link) { link.classList.toggle("hidden", !status.guest); if (!link.disabled) link.innerHTML = t("linkTg"); }
  updateQuotaChip(status.freeLeft, status.credits, status.subscribed, status.unlimUntil);
  renderWalletBtn(status);
  // Числа на быстрых кнопках покупки — всегда из живого ответа сервера, не хардкод.
  if (status.packs) {
    var b1 = document.getElementById("buyP1"), b5 = document.getElementById("buyP5");
    if (b1 && status.packs.p1) b1.textContent = "+1 · " + status.packs.p1.stars + "⭐";
    if (b5 && status.packs.p5) b5.textContent = "+5 · " + status.packs.p5.stars + "⭐";
  }
}


/* ─────────────── TON-кошелёк и холдерский статус FACE ───────────────
   Подключение через TON Connect: юзер подписывает ton_proof, транзакций не
   делает. Библиотека (413 КБ) грузится ЛЕНИВО по клику — тянуть её на каждый
   заход ради кнопки, которой пользуется меньшинство, незачем. */
var TONCONNECT_MANIFEST = location.origin + "/tonconnect-manifest.json";
var _tcUi = null;

function loadTonConnect() {
  if (window.TON_CONNECT_UI) return Promise.resolve();
  return new Promise(function(resolve, reject) {
    var sc = document.createElement("script");
    sc.src = "vendor/tonconnect/tonconnect-ui.min.js";
    sc.onload = resolve;
    sc.onerror = function(){ reject(new Error("script")); };
    document.head.appendChild(sc);
  });
}

function connectTonWallet() {
  var acc = getAccount();
  if (!acc) { toast("Сначала войди через Telegram"); return; }
  var btn = document.getElementById("tonWalletBtn");
  if (btn) { btn.disabled = true; btn.textContent = "…"; }

  loadTonConnect()
    .then(function() {
      // payload одноразовый и привязан к аккаунту — без него воркер подпись не примет
      return fetch(WORKER_URL + "/wallet/challenge", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: acc.token }),
      }).then(function(r){ return r.json(); });
    })
    .then(function(ch) {
      if (!ch || ch.error || !ch.payload) throw new Error("challenge");
      if (!_tcUi) _tcUi = new window.TON_CONNECT_UI.TonConnectUI({ manifestUrl: TONCONNECT_MANIFEST });
      _tcUi.setConnectRequestParameters({ state: "ready", value: { tonProof: ch.payload } });
      // Кошелёк мог остаться подключённым с прошлого раза — тогда ton_proof не
      // запросят повторно, и подтверждать будет нечем. Отключаем и просим заново.
      return _tcUi.disconnect().catch(function(){}).then(function() {
        return new Promise(function(resolve, reject) {
          var done = false;
          var un = _tcUi.onStatusChange(function(w) {
            if (!w || done) return;
            var pr = w.connectItems && w.connectItems.tonProof;
            if (pr && pr.proof) { done = true; un(); resolve({ address: w.account.address, proof: pr.proof, stateInit: w.account.walletStateInit }); }
            else if (w.account) { done = true; un(); reject(new Error("noproof")); }
          });
          _tcUi.openModal();
          setTimeout(function(){ if (!done) { done = true; un(); reject(new Error("timeout")); } }, 180000);
        });
      });
    })
    .then(function(res) {
      return fetch(WORKER_URL + "/wallet/link", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: acc.token, address: res.address, proof: res.proof, stateInit: res.stateInit }),
      }).then(function(r){ return r.json(); });
    })
    .then(function(out) {
      if (out.error) { toast(out.text || "Не удалось привязать кошелёк"); return; }
      toast(out.holder ? "Кошелёк привязан. Холдерский доступ активен."
        : out.known === false ? "Кошелёк привязан, но баланс сейчас не прочитать (сеть занята). Обнови страницу через минуту."
        : "Привязан " + shortAddr(out.address) + ", на нём " + (out.balance || 0) + " FACE. Нужно от "
          + (_lastAccountStatus && _lastAccountStatus.holderMin || 100000) + ".");
      console.log("[wallet] привязан", out.address, "баланс FACE:", out.balance);
      refreshAccount();
    })
    .catch(function(e) {
      var m = e && e.message;
      console.error("[wallet]", m, e);
      if (m === "noproof") toast("Кошелёк подключился, но не отдал подпись. Обнови Tonkeeper до последней версии.");
      else if (m === "timeout") toast("Подключение отменено или окно закрыто.");
      else if (m === "challenge") toast("Сервер не выдал код подписи. Перезайди через Telegram.");
      else if (m === "script") toast("Не загрузилась библиотека кошелька. Проверь интернет и обнови страницу.");
      else toast("Не удалось подключить кошелёк: " + (m || "неизвестная ошибка"));
    })
    .then(function(){ renderWalletBtn(_lastAccountStatus); });
}

function renderWalletBtn(status) {
  var btn = document.getElementById("tonWalletBtn");
  if (!btn) return;
  btn.disabled = false;
  if (status && status.holder) btn.textContent = "🟡 Холдер";
  else if (status && status.wallet) btn.textContent = "🟡 " + shortAddr(status.wallet);
  else btn.textContent = "🟡 Кошелёк";
  btn.title = status && status.wallet
    ? "Кошелёк: " + status.wallet + " · FACE: " + (status.faceBalance || 0)
    : "Подключить TON-кошелёк и получить холдерский доступ";
}

function shortAddr(a) { return a ? a.slice(0, 4) + "…" + a.slice(-4) : ""; }

// Перечитать статус с сервера (после привязки — чтобы чип квоты обновился).
function refreshAccount() {
  var acc = getAccount();
  if (!acc) return;
  fetch(WORKER_URL + "/me", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: acc.token }),
  }).then(function(r){ return r.json(); })
    .then(function(st){ if (!st.error) renderAccount(st); })
    .catch(function(){});
}

// Виджет входа Telegram (скрипт вставляется динамически в контейнер).
// Вход через сообщение боту: открываем t.me/бот?start=КОД (одно нажатие Start
// в Telegram, без номера телефона), затем поллим /authpoll до привязки.
var _authPollTimer = null;
function mountTgWidget() {
  var wrap = document.getElementById("tgLoginWrap");
  if (!wrap || wrap.childElementCount) return;
  var b = document.createElement("button");
  b.type = "button";
  b.className = "tg-login-btn";
  b.innerHTML = t("loginBtn");
  b.addEventListener("click", function(){ startTgLogin(b); });
  wrap.appendChild(b);
}

// Внутри встроенного браузера Telegram window.open("_blank") часто просто
// закрывает мини-браузер (переход перехватывается самим Telegram) и убивает
// JS-контекст вместе с поллингом. Поэтому там переходим через location.href
// в текущей вкладке и переживаем возможную перезагрузку через localStorage.
function isTgInAppBrowser() {
  return /Telegram/i.test(navigator.userAgent) || !!window.TelegramWebviewProxy;
}

/* ═══════════ Мини-приложение Telegram ═══════════
   Сайт открыт как мини-апп бота — Telegram кладёт в хеш адреса подписанные данные входа
   (tgWebAppData). По ним воркер сразу выдаёт сессию (/auth-webapp), и гейт входа человек
   не видит. Хеш потом стирается переходами, поэтому данные держим в sessionStorage.
   SDK грузим только здесь: обычным посетителям он не нужен. */
var TG_MINI = (function () {
  try {
    var m = location.hash.match(/tgWebAppData=([^&]*)/);
    if (m) {
      sessionStorage.setItem("fm-tg-initdata", decodeURIComponent(m[1]));
      var sp = location.hash.match(/tgWebAppStartParam=([^&]*)/);
      sessionStorage.setItem("fm-tg-start", sp ? decodeURIComponent(sp[1]) : "");
    }
    var d = sessionStorage.getItem("fm-tg-initdata");
    return d ? { initData: d, start: sessionStorage.getItem("fm-tg-start") || "" } : null;
  } catch (e) { return null; }
})();
function tgMini() { return TG_MINI && window.Telegram && window.Telegram.WebApp; }

var pendingTelegramHash = TG_MINI && /(?:^#|&)tgWebAppData=/.test(location.hash) ? location.hash : "";
function finishTelegramLaunch() {
  var initial = pendingTelegramHash;
  pendingTelegramHash = "";
  if (initial && location.hash === initial && history.replaceState) {
    try { history.replaceState(history.state, "", location.pathname + location.search); } catch (e) {}
  }
}
if (TG_MINI) {
  fmStep("mini");
  (function loadSdk() {
    var sc = document.createElement("script");
    sc.src = "https://telegram.org/js/telegram-web-app.js";
    sc.onerror = finishTelegramLaunch;
    sc.onload = function () {
      finishTelegramLaunch();
      var W = tgMini(); if (!W) return;
      W.ready(); W.expand();
      try { W.setHeaderColor("#0a0a0a"); W.setBackgroundColor("#0a0a0a"); } catch (e) {}
    };
    document.head.appendChild(sc);
  })();
  // Внешние ссылки — средствами Telegram: обычный переход уводит из мини-аппа без возврата.
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href^='http']"), W = tgMini();
    if (!a || !W || a.host === location.host) return;
    e.preventDefault();
    if (/^https:\/\/t\.me\//.test(a.href)) W.openTelegramLink(a.href); else W.openLink(a.href);
  }, true);
  // Вход: своя сессия уже есть и того же человека — ничего не делаем.
  (function miniLogin() {
    var acc = getAccount(), uid = null;
    try { uid = JSON.parse(new URLSearchParams(TG_MINI.initData).get("user")).id; } catch (e) {}
    if (acc && acc.user && uid && acc.user.id === uid) return;
    loginMark("mini_start","mini");
    fetch(WORKER_URL + "/auth-webapp", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData: TG_MINI.initData, trace:loginJourney?.trace }),
    }).then(function (r) { return r.json(); }).then(function (st) {
      if (!st || !st.token) {loginMark("mini_error");return;}   // не вышло — остаётся обычный вход через бота
      saveAccount(st);
      renderAccount(st);
      loginMark("mini_ok");onLoginSuccess(st);
    }).catch(function () {loginMark("mini_error");});
  })();
}

var TG_LOGIN_PENDING_KEY = "fm-login-pending";
var TG_LOGIN_PENDING_MAX_MS = 5 * 60 * 1000; // 5 минут — окно на возврат из Telegram

var loginJourney, loginTask;
function loginMark(step,surface) {
  try {
    if(surface){
      var ua=navigator.userAgent;
      var src=window.fmVisitSource?fmVisitSource(TG_MINI ? TG_MINI.start||"" : null):"other";
      loginJourney={trace:crypto.randomUUID().replace(/-/g,"").slice(0,24),ts:Date.now(),surface:surface,
        source:src.split("_")[0],device:/iPhone|iPad|iPod/.test(ua)?"ios":/Android/.test(ua)?"android":"desktop",
        browser:isTgInAppBrowser()||TG_MINI?"tg":/YaBrowser/.test(ua)?"yandex":/Chrome|CriOS/.test(ua)?"chrome":/Firefox|FxiOS/.test(ua)?"firefox":/Safari/.test(ua)?"safari":"other"};
    }
    if(!loginJourney||Date.now()-loginJourney.ts>1800000)return;
    navigator.sendBeacon(WORKER_URL+"/login-event",JSON.stringify({...loginJourney,step:step}));
    if(step==="result")loginJourney=null;
  }catch(e){}
}
function loginText(ru,en){return lang()==="ru"?ru:en;}
function launchTg(code){
  var link="https://t.me/"+TG_BOT_USERNAME+"?start="+code;
  try {
    if(tgMini())tgMini().openTelegramLink(link);
    else if(isTgInAppBrowser())location.href=link;
    else if(!window.open(link,"_blank"))return false;
    return true;
  }catch(e){return false;}
}
function startTgLogin(btn) {
  if(loginTask)loginTask.stop();
  if(!loginJourney || !_pendingAnalysis || Date.now()-loginJourney.ts>300000 || loginJourney.started)
    loginMark("click",TG_MINI?"mini":guestToken()?"guest":_pendingAnalysis?"gate":"account");
  else loginMark("click");
  if(loginJourney)loginJourney.started=true;
  var trace=loginJourney?.trace||crypto.randomUUID().replace(/-/g,"").slice(0,24);
  var code="l2-"+trace+"-"+crypto.randomUUID().replace(/-/g,"");
  var pending={code:code,proof:crypto.randomUUID(),ts:Date.now(),journey:loginJourney};
  try {localStorage.setItem(TG_LOGIN_PENDING_KEY,JSON.stringify(pending));}
  catch(e){loginMark("storage");toast(loginText("Разреши хранение данных сайта для входа","Enable site storage to sign in"),6000);return;}
  if (_afterGate === startAI && _pendingAnalysis) saveResumePhotos();
  pollTgLogin(code,btn,pending);
  loginTask.open();
}

function pollTgLogin(code,btn,pending) {
  var panel;
  // A reloaded tab may have no visible account or paywall button.
  if(!btn){
    panel=document.createElement("section");
    panel.style.cssText="position:fixed;z-index:10001;bottom:max(12px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);width:min(360px,92vw);display:grid;gap:8px;padding:14px;box-sizing:border-box;border:1px solid #ffffff30;border-radius:20px;background:#13141b;color:white;box-shadow:0 10px 40px #0006";
    btn=document.createElement("button");btn.type="button";btn.className="tg-login-btn";
    var cancel=document.createElement("button");cancel.type="button";cancel.className="pw-btn pw-btn-ghost";
    cancel.textContent=loginText("Отменить вход","Cancel sign-in");cancel.onclick=stop;
    panel.append(btn,cancel);
    setTimeout(function(){if(loginTask===task)document.body.appendChild(panel);},1800);
  }
  var old=btn?.innerHTML,box=document.createElement("div"),note=document.createElement("small");
  var busy=false,failures=0,controller,task=loginTask={stop:stop,open:open,check:tick};
  var check=document.createElement("button");
  var hint=loginText("Нажми START в боте и вернись в эту вкладку","Press START in the bot and return to this tab");
  function retry(e){e.preventDefault();e.stopImmediatePropagation();loginMark("reopen");open();}
  function open(){
    note.textContent=hint;
    if(Date.now()-pending.ts>=TG_LOGIN_PENDING_MAX_MS)return expire();
    if(!launchTg(code)){
      loginMark("blocked");
      note.textContent=loginText("Telegram не открылся? Разреши всплывающие окна или открой ссылку ниже.","Allow pop-ups or use the link below.");
      var a=document.createElement("a");a.textContent=loginText("Перейти в Telegram","Continue to Telegram");
      a.href="https://t.me/"+TG_BOT_USERNAME+"?start="+code;a.style.cssText="display:block;color:inherit;text-decoration:underline";
      note.appendChild(a);
    }
  }
  if(btn){
    btn.textContent=loginText("Открыть Telegram ещё раз","Reopen Telegram");
    btn.addEventListener("click",retry,true);
    box.style.cssText="display:grid;gap:8px;width:100%;text-align:center;grid-column:1/-1";
    note.setAttribute("role","status");note.textContent=hint;note.style.cssText="font-size:13px;line-height:1.45;white-space:normal";
    check.type="button";check.className=btn.classList.contains("fr-btn")?"fr-btn link":"pw-btn pw-btn-ghost";
    check.textContent=loginText("Я уже вошёл — проверить","Check sign-in");
    check.onclick=function(){loginMark("manual");tick(true);};
    box.append(note,check);btn.after(box);
  }
  function stop(){
    if(loginTask!==task)return;
    clearInterval(_authPollTimer);_authPollTimer=null;loginTask=null;
    if(controller)controller.abort();
    box.remove();if(panel)panel.remove();
    if(btn){btn.removeEventListener("click",retry,true);btn.innerHTML=old;}
    try{if(JSON.parse(localStorage.getItem(TG_LOGIN_PENDING_KEY)||"null")?.code===code)localStorage.removeItem(TG_LOGIN_PENDING_KEY);}catch(e){}
  }
  function expire(){
    loginMark("timeout");stop();toast(loginText("Время входа истекло. Нажми вход ещё раз.","Sign-in expired. Please start again."),6000);
  }
  async function tick(manual){
    if(loginTask!==task)return;
    if(Date.now()-pending.ts>=TG_LOGIN_PENDING_MAX_MS)return expire();
    if(busy||document.hidden)return;
    busy=true;controller=new AbortController();
    var timeout=setTimeout(()=>controller.abort(),9000);
    try{
      var r=await fetch(WORKER_URL+"/authpoll",{method:"POST",headers:{"Content-Type":"application/json"},
        signal:controller.signal,body:JSON.stringify({code:code,proof:pending.proof,guest:guestToken()})});
      if(!r.ok)throw Error("network");
      var st=await r.json();
      if(loginTask!==task)return;
      if(st.error==="expired"||st.error==="code")return expire();
      if(!st.token){
        if(!st.pending)throw Error("status");
        if(manual)note.textContent=loginText("Пока нет подтверждения. Нажми START в боте.","Still waiting. Press START in the bot.");
        return;
      }
      var guest=guestToken();
      try{saveAccount(st);}catch(e){loginMark("storage");if(!frontImg)throw e;clearResumePhotos();saveAccount(st);}
      if(guest)fmStep("gp_link");
      loginMark("saved");stop();
      renderAccount(st);
      onLoginSuccess(st);
    }catch(e){
      if(loginTask!==task)return;
      if(!failures++)loginMark("network");
      note.textContent=loginText("Не удалось проверить вход. Пробуем ещё раз…","Unable to check sign-in. Retrying…");
    }finally{clearTimeout(timeout);busy=false;}
  }
  _authPollTimer=setInterval(tick,2000);
}

function resumeTgLoginIfPending() {
  if(loginTask){loginMark("return");loginTask.check();return;}
  var pending;
  try{pending=JSON.parse(localStorage.getItem(TG_LOGIN_PENDING_KEY)||"null");}catch(e){return;}
  if(!pending?.code)return;
  loginJourney=pending.journey;
  if(Date.now()-pending.ts>=TG_LOGIN_PENDING_MAX_MS){
    localStorage.removeItem(TG_LOGIN_PENDING_KEY);loginMark("expired");return;
  }
  loginMark("return");
  pollTgLogin(pending.code,null,pending);
  loginTask.check();
}
document.addEventListener("visibilitychange", function() {
  if(document.visibilityState==="visible")resumeTgLoginIfPending();
});

// Логин прошёл. Три случая: анализ ждёт за гейтом на этой же странице — продолжаем его;
// страницу перезагрузило, пока человек был в Telegram, — поднимаем сохранённое фото;
// вход был не из анализа — просто освежаем то, что зависит от аккаунта.
function onLoginSuccess(st) {
  var pw = document.getElementById("paywall");
  if (pw && !pw.classList.contains("hidden")) {
    // Страница жива и анализ ждёт за гейтом — сохранённая копия фото больше не нужна.
    if (_afterGate === startAI && _pendingAnalysis) clearResumePhotos();
    fmStep("auth_ok"); if (dossierSeen()) fmStep("auth_ok_d"); if (guestPaySeen()) fmStep("auth_ok_g");
    pwRecheck(false,st);
    return;
  }
  if (resumeSavedAnalysis()) { fmStep("auth_ok"); if (dossierSeen()) fmStep("auth_ok_d"); if (guestPaySeen()) fmStep("auth_ok_g"); return; }
  var lock = document.getElementById("pgLocked");
  if (lock && !lock.hidden && typeof pgLoad === "function") pgLoad();
}

/* ═══════════ Продолжение анализа после входа через Telegram ═══════════
   Фото лежит только в этом браузере, на сервер не уходит и стирается сразу после
   запуска анализа, при закрытии гейта или через 30 минут. */
var RESUME_KEY = "fm-resume-photos";
var RESUME_MAX_MS = 30 * 60 * 1000;

function photoDataUrl(img, maxSide, quality) {
  var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, maxSide / Math.max(w, h));
  var c = document.createElement("canvas");
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", quality);
}

var _lastSent = null, _lastSentFor = null, _resumeSent = null, _resumeSentFor = null;   // картинки, ушедшие модели, и для какого фото
function saveResumePhotos() {
  if (!frontImg) return;
  var sent = _lastSentFor === frontImg ? _lastSent : null;
  // 1280 хватает и скану, и модели (ей уходит 672). Не влезло — пробуем меньше и без
  // отправленных картинок, а если и так нет места, вход работает как раньше, без продолжения.
  var stored = [[1280, 0.9, sent], [900, 0.85, sent], [900, 0.85, null]].some(function (q) {
    try {
      localStorage.setItem(RESUME_KEY, JSON.stringify({
        ts: Date.now(), front: photoDataUrl(frontImg, q[0], q[1]),
        side: sideImg ? photoDataUrl(sideImg, q[0], q[1]) : null, sent: q[2],
      }));
      return true;
    } catch (e) { return false; }
  });
  if(!stored){clearResumePhotos();loginMark("photo_error");}
}

function clearResumePhotos() { try { localStorage.removeItem(RESUME_KEY); } catch (e) {} }

function readResumePhotos() {
  var d = null;
  try { d = JSON.parse(localStorage.getItem(RESUME_KEY) || "null"); } catch (e) {}
  if (!d || !d.front || Date.now() - (d.ts || 0) > RESUME_MAX_MS) { clearResumePhotos(); return null; }
  return d;
}

// Возвращает true, если продолжение запущено. Работает только для вошедшего: без
// аккаунта анализ всё равно упрётся в тот же гейт.
function resumeSavedAnalysis() {
  if (!getAccount()) return false;
  var d = readResumePhotos();
  if (!d) return false;
  clearResumePhotos();
  jumpToAnalysis();
  function load(src, cb) { var im = new Image(); im.onload = function(){ cb(im); }; im.onerror = function(){ cb(null); }; im.src = src; }
  load(d.front, function (front) {
    if (!front) {loginMark("photo_error");backToUploadTop();toast(loginText("Вход выполнен. Загрузи фото ещё раз.","Signed in. Please upload the photo again."),5000);return;}
    loginMark("restored");
    load(d.side || "", function (side) {
      frontImg = front;
      sideImg = d.side ? side : null;
      _resumeSent = d.sent || null; _resumeSentFor = front;
      document.getElementById("frontThumbImg").src = d.front;
      document.getElementById("frontPlaceholder").classList.add("hidden");
      document.getElementById("frontThumb").classList.remove("hidden");
      if (sideImg) {
        document.getElementById("sideThumbImg").src = d.side;
        document.getElementById("sidePlaceholder").classList.add("hidden");
        document.getElementById("sideThumb").classList.remove("hidden");
      }
      // Соглашение и памятка уже пройдены до скана; если их сбросили — покажутся снова.
      if (runWithGates(runAnalysis)) runAnalysis();
    });
  });
  return true;
}

function refreshAccount() {
  var acc = getAccount();
  if (!acc) { renderAccount(null); return; }
  fetch(WORKER_URL + "/me", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: acc.token }),
  }).then(function(r){ return r.json(); }).then(function(st){
    if (st.error) { clearAccount(); renderAccount(null); return; }
    renderAccount(st);
  }).catch(function(){ renderAccount({ user: acc.user, freeLeft: "?", credits: "?", subscribed: true }); });
}

// Покупка кредитов: воркер создаёт Stars-инвойс, открываем в Telegram.
// location.href вместо window.open — попап после fetch блокируется на мобилах
// (из-за этого кнопки покупки казались «некликабельными»).
var activeBill = null;
function billUI(btn, pack, method, acc) {
  const ru=lang()==='ru', trace=crypto.randomUUID(), started=Date.now();
  const box=btn?.parentElement, original=btn?Array.from(btn.childNodes):[];
  const buttons=box?Array.from(box.querySelectorAll('button:not(:disabled)')):[];
  const note=document.createElement('div');
  note.className='fr-bill-note';note.setAttribute('role','status');
  box?.querySelector('.fr-bill-note')?.remove();
  if(btn)btn.after(note);
  const marker=['fr-check',acc.user?.id||'guest',pack,method].join(':');
  let checkOnly=false;
  try{checkOnly=Number(sessionStorage.getItem(marker))>Date.now()}catch{}
  const flag=on=>{
    try{if(on)sessionStorage.setItem(marker,String(Date.now()+600000));else sessionStorage.removeItem(marker)}catch{}
  };
  flag(true);
  for(const b of buttons)b.disabled=true;
  if(btn){
    btn.setAttribute('aria-busy','true');
    const spinner=document.createElement('span');spinner.className='fr-bill-spin';
    btn.replaceChildren(spinner,document.createTextNode(checkOnly?(ru?'Проверяем счёт…':'Checking invoice…'):t('invoiceCreating')));
  }
  const timer=setTimeout(()=>{note.textContent=ru?'Ждём ответ платёжного сервиса. Повторно нажимать не нужно.':'Waiting for the payment service. No need to tap again.'},4500);
  const messages={
    paid:['Счёт оплачен. Обновляем баланс…','Already paid. Updating balance…'],
    pending:['Счёт ещё создаётся. Через несколько секунд нажми тот же способ ещё раз.','Still preparing. Try the same method in a few seconds.'],
    status_unknown:['Статус пока недоступен. Выбери тот же способ позже, чтобы проверить счёт.','Status unavailable. Try the same method later to check this invoice.'],
    missing:['Активного счёта нет. Выбери способ, чтобы создать новый.','No active invoice. Choose a method to create one.'],
    closed:['Счёт закрыт. Выбери способ ещё раз.','Invoice closed. Choose a method again.'],
    changed:['Сумма изменилась. Проверь цену и повтори.','Amount changed. Check the price and try again.'],
    access:['Войди заново и повтори оплату.','Sign in again before paying.'],
    invoice:['Не удалось создать счёт. Попробуй ещё раз или выбери другой способ.','Could not create an invoice. Try again or choose another method.'],
    offline:['Нет интернета. После подключения нажми тот же способ, чтобы проверить счёт.','Offline. Reconnect and select the same method to check your invoice.'],
    open_error:['Не удалось открыть оплату. Нажми тот же способ, чтобы вернуться к счёту.','Could not open payment. Choose the same method to return to the invoice.']
  };
  return {trace,method,checkOnly,http:0,
    meta(){return {trace,elapsed:Date.now()-started,http:this.http}},
    finish(reason){
      clearTimeout(timer);
      for(const b of buttons)b.disabled=false;
      if(btn){btn.removeAttribute('aria-busy');btn.replaceChildren(...original)}
      if(!reason||['invoice','paid','missing','closed','changed','access','price_changed'].includes(reason))flag(false);
      if(!reason||reason==='price_changed')note.remove();
      else note.textContent=(messages[reason]||['Ответ не получен. Нажми тот же способ, чтобы проверить счёт.','No response. Select the same method to check the invoice.'])[ru?0:1];
    }
  };
}
function invoiceReq(acc, pack, payMethod, expectedAmount) {
  const bill=activeBill;
  const controller=bill?new AbortController():null;
  const timer=bill?setTimeout(()=>controller.abort(),35000):null;
  return fetch(WORKER_URL + (bill?.checkOnly?"/buy/check":"/buy"), {
    ...(bill?{signal:controller.signal}:{}),
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...(bill?{trace:bill.trace,checkOnly:bill.checkOnly}:{}), token: acc.token, pack: pack, expectedAmount: expectedAmount, lang: lang(), method: payMethod || "stars", src: TG_MINI ? "mini" + (/^ads_\w{1,20}$/.test(TG_MINI.start || "") ? ":" + TG_MINI.start : "") : "site" + dossierTag() + guestTag() + freeGuestTag() }),
  }).then(async function(r){
    if(!bill)return r.json();
    bill.http=r.status;
    if(!r.ok)throw {reason:'http'};
    try{return await r.json()}catch(e){if(controller.signal.aborted)throw e;throw {reason:'decode'}}
  }).catch(e=>{throw {reason:e?.reason||(controller?.signal.aborted?'timeout':navigator.onLine===false?'offline':'network')}})
    .finally(()=>clearTimeout(timer));
}
function buyPack(pack, btn, payMethod, expectedAmount) {
  var acc = getAccount();
  if (!acc) { backToUploadTop(); return; }
  if(activeBill)return;
  const payStats=window.FRCheckout, chosen=payMethod||"stars";
  const bill=(chosen==="rub"||chosen==="sbp")?billUI(btn,pack,chosen,acc):null;
  activeBill=bill;
  let failure=null;
  payStats?.track?.(pack,"pick");
  payStats?.track?.(pack,"attempt",chosen,bill?.meta());
  let awaitingInvoice=true;
  if (btn && !bill) { btn.disabled = true; btn.textContent = t("invoiceCreating"); }
  // Pro: вкладку открываем сразу в клике (после fetch её заблокирует), чтобы страница с отчётом
  // и фото осталась — иначе после возврата пришлось бы заново скачивать и разбирать снимок.
  var win = null;
  if(pack==="pro"&&!tgMini())try{win=window.open("", "_blank")}catch{}
  return invoiceReq(acc, pack, payMethod, expectedAmount).then(function(d){
    awaitingInvoice=false;
    if(bill && (getAccount()?.token!==acc.token || (btn && (!btn.isConnected || btn.closest('#paywall.hidden'))))){
      payStats?.track?.(pack,'abandoned',chosen,bill.meta());
      if(win)win.close();
      failure='status_unknown';return;
    }
    if(!d||typeof d!=="object")d={error:'invalid'};
    payStats?.outcome?.(pack,chosen,d,bill?.meta());
    if (btn&&!bill) btn.disabled = false;
    if(bill&&d.error)failure=['auth','guest'].includes(d.error)?'access':d.error;
    if(d.error==='paid'){if(win)win.close();_payStartedAt=Date.now();refreshAccount();pwRecheck(true);return}
    if (d.error === "price_changed") {
      if (win) win.close();
      var mode = _pwMode;
      fetchStatus(false).then(function (st) {
        if (st.error) throw new Error("status");
        showPaywall("pay", st, mode);
        var hint = document.getElementById("pwSub");
        if (hint) hint.textContent = lang() === "ru" ? "Цена изменилась. Проверь сумму и выбери тариф ещё раз." : "Prices changed. Check the amount and choose again.";
      }).catch(function () { if (btn) btn.textContent = t("invoiceErr"); });
      return;
    }
    if (d.error || !d.link) { if (win) win.close(); if (btn&&!bill) btn.textContent = t("invoiceErr"); failure=failure||"invalid";return; }
    fmStep("invoice_ok");
    if (btn&&!bill) btn.textContent = t("invoiceOpening");
    var W = tgMini();
    // Оплата уходит за пределы страницы (Lava во внешнем браузере из мини-аппа, новая вкладка, переход).
    // Мини-апп при возврате может перезапуститься, и фото из памяти пропадает: 12.12.2026 человек
    // оплатил Pro, а «Я оплатил» молча закрывал окно. Фото и флаг Pro сохраняем до ухода на любую оплату.
    if (!(W && /^https:\/\/t\.me\/(\$|invoice\/)/.test(d.link))) {
      if (pack === "pro") try { localStorage.setItem(PRO_AFTER_KEY, String(Date.now())); } catch (e) {}
      if (frontImg && (_pwMode === "teaser" || _pwMode === "pro" || _pendingAnalysis)) saveResumePhotos();
    }
    if (W && /^https:\/\/t\.me\/(\$|invoice\/)/.test(d.link)) {
      W.openInvoice(d.link, function (status) { if (["cancelled","failed"].includes(status)) payStats?.track?.(pack,status,chosen); if (status === "paid") { refreshAccount(); pwRecheck(true); } });
    } else if (W) {
      if (/^https:\/\/t\.me\//.test(d.link)) W.openTelegramLink(d.link); else W.openLink(d.link);
    } else if (win) {
      win.location = d.link;
    } else {
      // Фото уже сохранено выше: вернётся в течение 30 минут — анализ того же фото запустится сам, уже платный.
      window.location.href = d.link;
    }
    // Поллим баланс — после возврата из Telegram чип обновится сам.
    // 12.12.2026: вебхуков Lava нет, платёж подбирает lavaPoll раз в 3 минуты, — 2 минут опроса не хватало:
    // человек возвращался, а разбор так и не запускался. Опрос 10 минут на всех путях.
    _payStartedAt = Date.now();
    var tries = 0;
    var iv = setInterval(function(){
      refreshAccount();
      var pw = document.getElementById("paywall");
      if (pw && !pw.classList.contains("hidden")) pwRecheck(true);
      if (++tries >= 120) clearInterval(iv);
    }, 5000);
  }).catch(function(e){
    failure=awaitingInvoice?(e?.reason||"network"):"open_error";
    payStats?.track?.(pack,failure,chosen,bill?.meta());
    if (win) win.close();
    if (btn&&!bill) { btn.disabled = false; btn.textContent = t("netErr"); }
  }).finally(()=>{if(bill){activeBill=null;bill.finish(failure)}});
}

(function initAccount() {
  var b1 = document.getElementById("buyP1");
  var b5 = document.getElementById("buyP5");
  var bw = document.getElementById("buyWallet");
  var tw = document.getElementById("tonWalletBtn");
  if (tw) tw.addEventListener("click", connectTonWallet);
  if (b1) b1.addEventListener("click", function(){ buyPack("p1"); });
  if (b5) b5.addEventListener("click", function(){ buyPack("p5"); });
  if (bw) bw.addEventListener("click", function(){
    if (_lastAccountStatus) { showPaywall("pay", _lastAccountStatus); return; }
    var acc = getAccount(); if (!acc) return;
    fetch(WORKER_URL + "/me", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: acc.token }),
    }).then(function(r){ return r.json(); }).then(function(st){
      if (!st.error) showPaywall("pay", st);
    }).catch(function(){});
  });
  var lo = document.getElementById("accLogout");
  if (lo) lo.addEventListener("click", function(){ clearAccount(); renderAccount(null); });
  // Дерзкий режим — запоминаем выбор.
  var cb = document.getElementById("toneEdgy");
  if (cb) {
    cb.checked = localStorage.getItem("fm-tone") === "edgy";
    cb.addEventListener("change", function(){ localStorage.setItem("fm-tone", cb.checked ? "edgy" : "soft"); });
  }
  // Пояснение к режиму. <dialog> родной: фокус, Esc и подложка уже работают сами.
  var info = document.getElementById("toneInfo"), dlg = document.getElementById("toneDialog");
  if (info && dlg) {
    info.addEventListener("click", function(){ dlg.showModal(); });
    var close = document.getElementById("toneDialogClose");
    if (close) close.addEventListener("click", function(){ dlg.close(); });
    dlg.addEventListener("click", function(e){ if (e.target === dlg) dlg.close(); });
  }
  refreshAccount();
  resumeTgLoginIfPending();
})();

/* ───────────────────  Гейт перед генерацией: пейволл  ─────────────────── */
var _pendingAnalysis = null;   // {metrics, shapeInfo} — ждёт прохода гейта
var _afterGate = null;         // что запустить после успешного гейта (анализ или сравнение)
var _lastAnalysis = null;      // {metrics, shapeInfo} последнего запуска — для полного разбора после оплаты
var _pwMode = null;            // "teaser" — пейволл открыт кнопкой «Открыть полный разбор» на результате
// Купили с экрана результата — сразу полный разбор того же фото. Раньше после оплаты окно
// закрывалось и ничего не происходило: ожидающий анализ уже был израсходован бесплатным,
// и человек писал в поддержку «оплатил, а полного разбора нет».
function rerunFullReport() {
  if (!_lastAnalysis || !frontImg) {
    // Страница потеряла фото, пока человек платил. Раньше окно молча закрывалось — оплата не пропадает,
    // поднимаем сохранённое фото, а нет его — просим загрузить снова (разбор спишется с баланса).
    if (!resumeSavedAnalysis()) { backToUploadTop(); toast(t("paidLost"), 9000); }
    return;
  }
  tzStep("tz_rerun");
  callAI(_lastAnalysis.metrics, _lastAnalysis.shapeInfo);
}
var _gateBusy = false;

function fetchStatus(fresh) {
  var acc = getAccount();
  if (!acc) return Promise.resolve({ error: "auth" });
  return fetch(WORKER_URL + "/me", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: acc.token, fresh: fresh ? 1 : 0 }),
  }).then(function(r){ return r.json(); });
}

// Скан завершён → проверяем доступ; есть — генерим, нет — красивый пейволл.
function gateThenAI(metrics, shapeInfo) {
  _scanStage = null;
  fmStep("scan_done");
  _pendingAnalysis = { metrics: metrics, shapeInfo: shapeInfo };
  _afterGate = startAI;
  fetchStatus(false).then(function(st) {
    if (st.error) {
      loginMark("gate",TG_MINI?"mini":"gate");
      fmStep("gate_auth");
      // Половине посетителей сначала досье (см. «ДОССЬЕ ДО ВХОДА»); не открылось — гейт как раньше.
      if (dossierOn() && fmDossier.show()) { fmStep("gate_auth_d"); return; }
      if (freeGuestOn()) { guestFreeStart(); return; }
      showPaywall("auth"); return;
    }
    renderAccount(st);
    if ((st.unlimUntil && st.unlimUntil > Date.now()) || st.freeLeft > 0 || st.credits > 0) { hidePaywall(); runAfterGate(); }
    else if (!st.subscribed && !st.guest) { fmStep("gate_sub"); showPaywall("sub"); }
    else { fmStep("gate_pay"); showPaywall("pay", st); }
  }).catch(function(){ runAfterGate(); }); // сеть легла — пусть решает воркер
}

/* ───────────────────  Pro-разбор (pro.js)  ─────────────────── */
// Второй запрос поверх полного разбора: балл тот же, модель пишет текст по частям лица и план,
// pro.js рисует окно со слепком и замерами. Покупка: карточка на экране «Полный разбор этого фото»
// (Pro включает и сам разбор) и карточка доплаты в конце оплаченного разбора (скидка proPct с сервера).
var _lastReport = null;   // {text, images} последнего полного (не тизерного) разбора
var _proWanted = false;   // в пейволле выбран Pro: перепроверка ждёт pro-кредит, а не любой анализ
var _proAfter = false;    // Pro куплен с тизера: сначала соберётся полный разбор, за ним сразу Pro
var _proCard = null, _proUpCard = null;
var PRO_AFTER_KEY = "fm-pro-after";   // ушли на оплату со страницы — после возврата Pro соберётся сам
function setProWanted(v) { _proWanted = v; _proAfter = v && _pwMode === "teaser"; }

// Фото, точки и поза для Pro — строго того снимка, что ушёл в разбор (_lastReport.images[0]).
// 08.12.2026: Pro брал «последний скан на странице» (cleanImageCanvas, _fmLandmarks), а разбор мог быть
// по другому снимку (фото после входа/оплаты из fm-resume-photos) — текст про одного человека, фото и
// замеры от другого. Совпадает с последним сканом — берём его в полном разрешении, иначе считаем точки заново.
function proSource() {
  var r = _lastReport;
  if (!r || !r.images || !r.images[0]) return Promise.resolve(null);
  if (r.src) return Promise.resolve(r.src);
  if (cleanImageCanvas && window._fmLandmarks && oneToBase64(cleanImageCanvas) === r.images[0])
    return Promise.resolve(r.src = { work: cleanImageCanvas, lm: window._fmLandmarks, matrix: window._fmPoseMatrix });
  return new Promise(function (ok) {
    var im = new Image(); im.onload = function () { ok(im); }; im.onerror = function () { ok(null); };
    im.src = "data:image/jpeg;base64," + r.images[0];
  }).then(function (im) {
    if (!im) return null;
    var c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight;
    c.getContext("2d").drawImage(im, 0, 0);
    return initFaceLandmarker().then(function (fl) {
      var res = fl.detect(c), mats = res.facialTransformationMatrixes;
      if (!res.faceLandmarks || !res.faceLandmarks.length) return null;
      var w = c.width, h = c.height;
      return (r.src = { work: c, lm: res.faceLandmarks[0].map(function (p) { return { x: p.x * w, y: p.y * h, z: p.z * w }; }),
                        matrix: mats && mats[0] ? mats[0].data : null });
    });
  }).catch(function () { return null; });
}

async function startPro() {
  if (!_lastReport || !window.FMPro) return;
  var rep = _lastReport, src = await proSource();
  if (!src) return;
  var ru = lang() === "ru", acc = getAccount(), w = FMPro.wait(ru, src);
  try {
    var ms = FMPro.measure(src.lm, ru, src.matrix);
    var res = await fetchAiOnce(JSON.stringify({ prompt: FMPro.proPrompt(rep.text, ms, ru), images: rep.images,
      token: acc ? acc.token : null, lang: lang(), stable: STABLE_SCORE, pro: true }));
    var d = await res.json();
    if (d.error === "pay") { w.close(); openProPay(); return; }
    if (d.error || !d.text) { fmStep("ai_fail", d.code || "pro"); w.fail(t("proFail")); return; }
    w.close();
    fmStep("pro_open");
    if (_proUpCard) { _proUpCard.stop(); _proUpCard.remove(); _proUpCard = null; }
    var pd = FMPro.fromReport(rep.text, d.text, ms, ru, src.work);
    pd.lm = src.lm; pd.matrix = src.matrix; pd.work = src.work;
    FMPro.mountWeb(pd);
    document.getElementById("frProDetails")?.remove();
    proSave(rep, d.text, src, ru, pd.date);
    refreshAccount();
  } catch (e) { w.fail(t("proFail")); }
}

// Pro-разборы хранятся только в этом браузере (fm-pro), вкладка меню «Pro-разборы»: после
// закрытия к Pro было не вернуться. Фото ужато до 900 px, точки пересчитаны под него.
var PRO_SAVE_KEY = "fm-pro", PRO_SAVE_MAX = 6;
function proSaved() { try { return JSON.parse(localStorage.getItem(PRO_SAVE_KEY) || "[]"); } catch (e) { return []; } }
function proSave(rep, proText, src, ru, date) {
  try {
    var w = src.work, k = Math.min(1, 900 / Math.max(w.width, w.height)), c = document.createElement("canvas");
    c.width = Math.round(w.width * k); c.height = Math.round(w.height * k);
    c.getContext("2d").drawImage(w, 0, 0, c.width, c.height);
    var e = { t: Date.now(), date: date, ru: ru, rep: rep.text, pro: proText, photo: c.toDataURL("image/jpeg", 0.85),
      matrix: src.matrix ? Array.from(src.matrix) : null,
      lm: src.lm.map(function (q) { return [Math.round(q.x * k * 10) / 10, Math.round(q.y * k * 10) / 10, Math.round(q.z * k * 10) / 10]; }) };
    var list = proSaved().filter(function (x) { return x.rep !== e.rep; });
    list.unshift(e); list = list.slice(0, PRO_SAVE_MAX);
    // Место кончилось — выкидываем самые старые, пока не влезет.
    while (list.length) { try { localStorage.setItem(PRO_SAVE_KEY, JSON.stringify(list)); return; } catch (er) { list.pop(); } }
  } catch (er) { console.error(er); }
}
function proOpenSaved(e) {
  // Слепку нужны рёбра сетки и MediaPipe (window._fmFL). После перезагрузки страницы их нет —
  // запускаем загрузку и ждём только их (до 8 с), а не саму модель лица на 15 МБ.
  initFaceLandmarker().catch(function () {});
  var img = new Image(), t0 = Date.now();
  img.onload = function go() {
    if (!window._fmFL && Date.now() - t0 < 8000) { setTimeout(go, 150); return; }
    var c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    c.getContext("2d").drawImage(img, 0, 0);
    var lm = e.lm.map(function (q) { return { x: q[0], y: q[1], z: q[2] }; });
    var pd = FMPro.fromReport(e.rep, e.pro, FMPro.measure(lm, e.ru, e.matrix), e.ru, c);
    pd.lm = lm; pd.matrix = e.matrix; pd.work = c; pd.date = e.date;
    FMPro.mountWeb(pd);
  };
  img.src = e.photo;
}

function openProPay() {
  fetchStatus(true).then(function (st) {
    if (st.error) { showPaywall("auth"); return; }
    showPaywall("pay", st, "pro");
  }).catch(function () {});
}

// «Посмотреть пример Pro» под карточкой: пример на эталонной маске с текстом-образцом (FMPro.example).
// Тексты примера только русские — английскому интерфейсу ссылку не показываем.
function proExampleFn() {
  if (lang() !== "ru" || !FMPro.example) return null;
  return function () { fmStep("pro_ex"); FMPro.example(true).catch(function () {}); };
}

// После полного разбора: Pro уже куплен по пути — собираем сразу, иначе карточка доплаты в конце отчёта.
function proAfterReport() {
  if (!window.FMPro) return;
  var flag = 0;
  try { flag = +localStorage.getItem(PRO_AFTER_KEY) || 0; localStorage.removeItem(PRO_AFTER_KEY); } catch (e) {}
  if (_proAfter || Date.now() - flag < RESUME_MAX_MS) { _proAfter = false; startPro(); return; }
  var rep = _lastReport;
  Promise.all([fetchStatus(true), proSource()]).then(function (got) {
    var st = got[0], src = got[1];
    if (st.error || rep !== _lastReport || !st.packs || !st.packs.pro) return;
    document.getElementById("frProDetails")?.remove();
    if(st.checkoutV2 && window.FRCheckout?.paidPro && !st.proLeft){
      if(!src || document.getElementById("aiReport").classList.contains("hidden"))return;
      FRCheckout.paidPro(st, function(b){
        if(b.disabled || rep!==_lastReport)return;
        fmStep("pro_up_pick");
        b.disabled=true;
        fetchStatus(true).then(function(fresh){
          if(!b.isConnected || rep!==_lastReport)return;
          if(fresh.error){showPaywall("auth");return}
          if(fresh.proLeft>0)return startPro();
          if(!fresh.packs?.pro || !fresh.methods?.length){toast(t("netErr"));return}
          showPaywall("pay",fresh,"pro");
        }).catch(function(){toast(t("netErr"))}).finally(function(){b.disabled=false});
      });
      return;
    }
    var ru = lang() === "ru", p = st.packs.pro, ms = st.methods || [];
    var m = ms.indexOf("rub") >= 0 || ms.indexOf("sbp") >= 0 ? "rub" : "stars", u = m === "stars" ? "⭐" : "₽";
    var raw = m === "stars" ? p.stars : (p.lavaRub || p.rub), now = offerPrice(raw, st.proPct || 0, m), has = st.proLeft > 0;
    if (_proUpCard) { _proUpCard.stop(); _proUpCard.remove(); }
    _proUpCard = FMPro.offer({ ru: ru, src: src,
      title: ru ? "Pro-разбор этого фото" : "Pro report for this photo",
      sub: has ? (ru ? "Pro уже оплачен — соберётся по этому снимку." : "Pro is already paid — it will be built from this photo.")
               : now < raw ? (ru ? "Полный разбор уже оплачен — Pro за разницу." : "You already paid for the full report — Pro for the difference.") : "",
      cta: has ? (ru ? "Открыть Pro-разбор" : "Open Pro report") : "", price: now + u, was: now < raw ? raw + u : "",
      hint: has ? "" : (ru ? "доплатить и открыть" : "pay and open"),
      onBuy: function () { fmStep("pro_up_pick"); if (has) startPro(); else showPaywall("pay", st, "pro"); }, onExample: has ? null : proExampleFn() });
    // Конец разбора, но над «Ведением» и Who Moggs: в самом низу (после кнопок «Поделиться») её не видели.
    aiReport.insertBefore(_proUpCard, document.getElementById("potentialBox"));
    if (window.IntersectionObserver) {
      var io = new IntersectionObserver(function (e) { if (e[0].isIntersecting) { fmStep("pro_up_seen"); io.disconnect(); } }, { threshold: 0.5 });
      io.observe(_proUpCard);
    }
  }).catch(function () {});
}

// Фото, сохранённое перед уходом на оплату, больше не нужно: страница его не потеряла. Иначе
// повторное открытие в течение 30 минут запустило бы ещё один платный разбор.
function runAfterGate() { fmDossier.close(); var f = _afterGate; _afterGate = null; _proWanted = false; (f || startAI)(); clearResumePhotos(); }

function startAI() {
  if (!_pendingAnalysis) return;
  fmStep("ai_start");loginMark("analysis");
  var p = _pendingAnalysis; _pendingAnalysis = null;
  _lastAnalysis = p;
  callAI(p.metrics, p.shapeInfo);
}

// Какие три строки показать до гейта: по одной с каждого уровня. «Мешает ракурс» не берём:
// это не результат. Порядок исходных строк сохраняется внутри каждого уровня.
function gateGeoRows(rows) {
  var pick = [];
  ["plus", "norm", "minus"].forEach(function (lv) {
    var r = rows.filter(function (x) { return x.level === lv; })[0];
    if (r) pick.push(r);
  });
  rows.forEach(function (r) {
    if (pick.length < 3 && r.level !== "plain" && pick.indexOf(r) < 0) pick.push(r);
  });
  return pick.slice(0, 3);
}

// Замер 01.11 на 52 лицах: эти пропорции почти не связаны с PSL. Поэтому на гейте только
// положение относительно среднего, без «сильной стороны» и «слабого места». Порог 10% тот же,
// что в computeProportions: ниже него разницу не отличить от шума съёмки.
function gateGeoWord(r) {
  var rel = r.avg ? (r.value - r.avg) / r.avg : 0;
  return Math.abs(rel) < 0.10 ? "pwGeoNear" : rel > 0 ? "pwGeoAbove" : "pwGeoBelow";
}

// Гейт стоит после скана, и раньше человек видел там только «?.?». Геометрия считается
// на устройстве и токенов не стоит, поэтому часть результата отдаём до входа.
var _meshGate = null;
function renderGateGeo() {
  var host = document.getElementById("pwGeo");
  var box = document.querySelector("#paywall .pw-box");
  if (!host || !box) return;
  // Пейволл открывается и из кабинета, и из дуэли: там этого скана могло не быть.
  var show = _afterGate === startAI && _pendingAnalysis && window._fmLandmarks;
  // Есть сетка — показываем её вместо строк пропорций. Перезапускаем только на новом скане:
  // гейт перерисовывается при каждой смене шага (вход, подписка, оплата).
  var meshHost = document.getElementById("pwMesh");
  // Поверх досье своя сетка не нужна: слепок уже на экране, второй WebGL на телефоне — лишний.
  var mesh = !!(show && meshHost && MESH3D_EDGES && window._fmMetrics && window.cleanImageCanvas && !fmDossier.isOpen());
  if (meshHost && (!mesh || meshHost._lm !== window._fmLandmarks)) {
    if (_meshGate) { _meshGate.stop(); _meshGate = null; }
    meshHost._lm = null; meshHost.innerHTML = "";
  }
  if (mesh && !_meshGate) {
    var M = mesh3dPoints(window._fmLandmarks, window._fmPoseMatrix);
    _meshGate = mesh3dMount(meshHost, { lm: window._fmLandmarks, matrix: window._fmPoseMatrix, photo: window.cleanImageCanvas,
      measures: mesh3dMeasures(window._fmLandmarks, window._fmMetrics, M.P, M.yaw, false, window._fmPoseMatrix) });
    meshHost._lm = window._fmLandmarks;
  }
  if (meshHost) meshHost.hidden = !mesh;
  var rows = show && !mesh ? gateGeoRows(computeProportions(window._fmLandmarks, window._fmMetrics && window._fmMetrics.pose)) : [];
  box.classList.toggle("has-geo", rows.length > 0 || mesh);
  host.innerHTML = rows.length ? rows.map(function (r) {
    return '<div class="prop-row"><span class="prop-name">' + r.label + '</span>' +
           '<span class="prop-val">' + r.value.toFixed(2) + '</span>' +
           '<span class="prop-tag norm">' + t(gateGeoWord(r)) + '</span></div>';
  }).join("") + '<p class="prop-note">' + t("pwGeoNote") + '</p>' : "";
}

var _pwSubSeen = false; // видел гейт подписки — значит подписка после него считается шагом sub_ok
var _pwAllPacks = false;
function showPaywall(state, st, mode, direct) {
  if (state === "sub") { _pwSubSeen = true;loginMark("sub"); }
  _pwMode = state === "pay" ? (mode || null) : null;
  // Сбой украшения не должен закрывать путь к входу и оплате.
  try { renderGateGeo(); } catch (e) { console.error(e); }
  var pw = document.getElementById("paywall");
  var title = document.getElementById("pwTitle");
  var sub = document.getElementById("pwSub");
  var actions = document.getElementById("pwActions");
  if (!pw) { startAI(); return; }
  actions.innerHTML = "";

  function btn(label, cls, fn) {
    var b = document.createElement("button");
    b.type = "button"; b.className = cls; b.innerHTML = label;
    b.addEventListener("click", function(){ fn(b); });
    actions.appendChild(b);
    return b;
  }

  if (state === "auth" && guestPayOn()) {
    fmStep("gp_show");
    try { sessionStorage.setItem("fm-gp-seen", "1"); } catch (e) {}
    title.textContent = t("pwReady");
    sub.textContent = t("gpSub");
    btn(t("gpPay") + "<small class='pw-btn-hint'>" + t("gpPayHint") + "</small>", "pw-btn pw-btn-main pw-btn-stack", function(b){ guestStart(b); });
    btn(t("gpFree") + "<small class='pw-btn-hint'>" + t("gpFreeHint") + "</small>", "pw-btn pw-btn-ghost pw-btn-stack", function(b){ startTgLogin(b); });
  } else if (state === "auth") {
    title.textContent = t("pwReady");
    sub.textContent = t("pwLoginSub");
    btn(t("pwLoginBtn"), "pw-btn pw-btn-main", function(b){ startTgLogin(b); });
  } else if (state === "sub") {
    title.textContent = t("pwSubTitle");
    sub.textContent = t("pwSubSub");
    var a = document.createElement("a");
    a.className = "pw-btn pw-btn-main"; a.href = "https://t.me/wwwfacerateru";
    a.target = "_blank"; a.rel = "noopener";
    a.innerHTML = t("pwSubBtn");
    actions.appendChild(a);
    btn(t("pwSubCheck"), "pw-btn pw-btn-ghost", function(b){
      b.textContent = t("pwChecking"); pwRecheck();
    });
  } else { // pay
    fmStep("pw_open");
    // Две аудитории с разным намерением: «открыть этот разбор» и «кончился бесплатный анализ».
    // Раньше шли одним шагом, и 12% выбора тарифа было средним по ним.
    var pickStep = null;
    if (_pwMode === "teaser") { tzStep("pw_teaser"); pickStep = "tz_pick"; _afterGate = rerunFullReport; }
    else if (_pwMode === "pro") { pickStep = "pro_up_pick"; _afterGate = startPro; }
    else if (_pendingAnalysis) { fmStep("pw_gate"); pickStep = "gate_pick"; }
    function picked() { fmStep("pack_pick"); if (pickStep === "tz_pick") tzStep(pickStep); else if (pickStep) fmStep(pickStep); }
    var proPct = (st && st.proPct) || 0;
    var packs = (st && st.packs) || {
      // Только на случай недоступного воркера; держать равным PACKS в worker.js (проверяет test_packanchor).
      p1: { stars: 69, rub: 69, lavaRub: 69, oldStars: 99, oldRub: 99, oldLavaRub: 99 },
      p5: { stars: 149, rub: 149, lavaRub: 149, oldStars: 149, oldRub: 149, oldLavaRub: 149 },
      h1: { stars: 199, rub: 199, lavaRub: 199, oldStars: 199, oldRub: 199, oldLavaRub: 199 },
      d1: { stars: 299, rub: 299, lavaRub: 299, oldStars: 299, oldRub: 299, oldLavaRub: 299 },
      m1: { stars: 999, rub: 999, lavaRub: 999, oldStars: 999, oldRub: 999, oldLavaRub: 999 },
    };
    var saleEndsAt = (st && st.saleEndsAt) || 0;
    var offerPct = st && st.offerEndsAt > Date.now() ? (st.offerPct || 0) : 0;
    // Таймер до конца недельной акции — на самом видном месте под заголовком.
    function saleCountdownText() {
      if (!saleEndsAt || saleEndsAt <= Date.now()) return "";
      var ms = saleEndsAt - Date.now();
      var days = Math.floor(ms / 86400000), hours = Math.floor((ms % 86400000) / 3600000);
      var left = days > 0 ? (days + "д " + hours + "ч") : (hours + "ч " + Math.floor((ms % 3600000) / 60000) + "м");
      return "🔥 Цены недели! До повышения: " + left;
    }
    var methods = (st && st.methods) || ["stars"];
    // Сколько анализов в пакете — для подписи «цена за анализ». У одиночного она
    // совпадает с ценой, поэтому подписывается только пятёрка (как и в боте).
    var PACK_UNITS = { p5: 5 };
    var packNames = { p1: t("packP1"), p5: t("packP5"), h1: "⏱ " + t("packH1"), d1: "🔥 " + t("packD1"), m1: "👑 " + t("packM1"), gpdf: "📄 " + t("packGpdf"), pro: t("proTitle") };
    var methodNames = { stars: t("payStars"), rub: t("payCard"), sbp: t("paySbp"), crypto: t("payCrypto") };
    // 14.11.2026: сначала тарифы с ценой, потом способ оплаты. Раньше первым шагом был выбор
    // способа без единой цены — из открывших пейволл тариф выбирали 11% (шаг pack_pick).
    function rawPrice(p, method) {
      return method === "stars" ? p.stars : (((method === "rub" || method === "sbp") && p.lavaRub) ? p.lavaRub : p.rub);
    }
    function rawOldPrice(p, method) {
      return method === "stars" ? p.oldStars : (((method === "rub" || method === "sbp") && p.oldLavaRub) ? p.oldLavaRub : p.oldRub);
    }
    // Цена с оффером результата — та же формула, что applyDiscount в воркере (ведение — без оффера).
    function payPrice(id, p, method) {
      // У Pro своя цена с сервера: доплата после оплаченного разбора и оффер уже сведены в proPct.
      if (st && st.creditPct && (id === "p1" || id === "p5")) {
        return offerPrice(rawPrice(p, method), st.creditPct[id], method);
      }
      if (id === "pro") return offerPrice(rawPrice(p, method), proPct, method);
      return offerPct && id !== "guide" ? offerPrice(rawPrice(p, method), offerPct, method) : rawPrice(p, method);
    }
    function unitOf(method) { return method === "stars" ? "⭐" : "₽"; }
    // Способы в порядке показа: в мини-аппе звёзды первыми — они открываются родным окном Telegram.
    var order = tgMini() ? ["stars", "rub", "sbp", "crypto"] : ["rub", "sbp", "stars", "crypto"];
    var avail = order.filter(function (m) { return methods.indexOf(m) >= 0; });
    // Валюта витрины: рубли, если есть рублёвый способ, иначе звёзды.
    var shown = avail.filter(function (m) { return m !== "stars"; })[0] || avail[0] || "stars";
    // Шаг 2: способ оплаты для выбранного тарифа, у каждого — его точная цена.
    const checkoutUI=st?.checkoutV2 && window.FRCheckout;
    function sitePlans(teaser){
      checkoutUI.plans({st,actions,title,sub,home,shown,avail,price:payPrice,teaser,openPacks:direct==="packs"||direct==="pro",
        choose:function(id){picked();if(id==="pro")fmStep("pro_pick");showMethods(id)},
        balance:function(){hidePaywall();runAfterGate()},guest:startTgLogin,paid:paidBtn});
    }
    function showMethods(id) {
      var p = packs[id]; if (!p) return;
      // Выбрали Pro — после оплаты ждём pro-кредит (pwRecheck) и собираем Pro. Передумали — обычный путь.
      setProWanted(id === "pro");
      checkoutUI?.track?.(id,"pick");
      if(checkoutUI)return checkoutUI.methods({actions,title,sub,id,st,avail,price:payPrice,buy:buyPack,
        back:home===renderPro?null:home,paid:home===renderPro?()=>{}:paidBtn});
      if (avail.length === 1) { buyPack(id, null, avail[0], payPrice(id, p, avail[0])); return; }
      actions.innerHTML = "";
      title.textContent = (home === renderTeaser && { p1: t("tzOpen"), p5: t("tzFive") }[id]) || (id === "pro" ? t("proTitle") : packNames[id]) || t("pwPickPack");
      sub.textContent = t("pwPickMethod");

      avail.forEach(function (m) {
        var was = payPrice(id, p, m) < rawPrice(p, m) ? " <s class='pw-was'>" + rawPrice(p, m) + unitOf(m) + "</s>" : "";
        btn(methodNames[m] + " — " + was + " " + payPrice(id, p, m) + unitOf(m), "pw-btn pw-btn-main", function (b) { buyPack(id, b, m, payPrice(id, p, m)); });
      });
      if (home !== renderPro) btn(t("pwBack"), "pw-btn pw-btn-ghost", function(){ home(); });
      // Вернулся с оплаты на этот же экран — раньше «Я оплатил» был только на предыдущем.
      if (home !== renderPro) paidBtn();
      if (avail.indexOf("rub") >= 0 || avail.indexOf("sbp") >= 0) {
        var trust = document.createElement("p");
        trust.className = "gate-hint pw-tz-note"; trust.textContent = t("pwTrust");
        actions.appendChild(trust);
      }
    }
    // Шаг 1: тарифы с ценой в валюте витрины.
    function packBtn(id) {
      var p = packs[id]; if (!p) return;
      if (st && st.guest && p.type && p.type !== "credits" && p.type !== "unlim") return;   // гайд выдаёт бот
      var method = shown, unit = unitOf(method);
      var price = payPrice(id, p, method) + unit;
      var was = "";
      // Зачёркнутая ОБЫЧНАЯ цена (до недельной акции), пока акция активна.
      var oldPrice = rawOldPrice(p, method);
      var onSale = !!(saleEndsAt && saleEndsAt > Date.now() && oldPrice && oldPrice > rawPrice(p, method));
      if (onSale) was = " <s class='pw-was'>" + oldPrice + unit + "</s>";
      if (payPrice(id, p, method) < rawPrice(p, method)) { was = " <s class='pw-was'>" + rawPrice(p, method) + unit + "</s>"; onSale = true; }
      // «Хит скидки» — только если этот тариф ДЕЙСТВИТЕЛЬНО подешевел.
      var top = id === "m1" ? (" <i class='pw-hit'>" + (onSale ? "🔥 хит скидки" : lang() === "ru" ? "хит" : "top") + "</i>") : "";
      // Якорь на 5 анализов: цена за анализ видна у пятёрки, иначе разница не читается.
      var per = "";
      if (PACK_UNITS[id]) {
        var one = payPrice(id, p, method) / PACK_UNITS[id];
        per = " <i class='pw-per'>" + (Math.round(one * 10) / 10) + unit + " " + t("perUnit") + "</i>";
        if (id === "p5" && packs.p1 && payPrice("p1", packs.p1, method) >= one * 1.5) {
          top = " <i class='pw-hit'>×" + (Math.round(payPrice("p1", packs.p1, method) / one * 10) / 10) + " " + t("bestValue") + "</i>";
        }
      }
      btn(packNames[id] + " — " + was + " " + price + per + top, "pw-btn pw-btn-main", function(){ picked(); showMethods(id); });
    }
    function paidBtn() {
      btn(t("pwPaid"), checkoutUI?"fr-btn link pw-paid":"pw-btn pw-btn-ghost pw-paid", function(b){
        b.textContent = t("pwChecking"); pwRecheck();
      });
    }
    function renderList() {
      if(checkoutUI)return sitePlans(false);
      actions.innerHTML = "";
      // С экрана разбора сюда приходят не за «бесплатный кончился» — без этого заголовка и «возвращайся через неделю».
      var fromTz = _pwMode === "teaser";
      var guest = !!(st && st.guest);
      title.textContent = fromTz ? t("pwPickPack") : guest ? t("gpPayTitle") : t("pwPayTitle");
      sub.textContent = offerPct ? ("🔥 −" + offerPct + t("offerLine") + " " + fmtLeft(st.offerEndsAt - Date.now())) : (saleCountdownText() || (fromTz ? "" : guest ? t("gpPaySub") : t("pwPaySub")));
      // Уже брал разовый на этой неделе — пятёрка первой и с ценой за анализ в подзаголовке.
      var rep = !fromTz && st && st.singles7 > 0 && packs.p1 && packs.p5;
      if (rep) {
        var one1 = payPrice("p1", packs.p1, shown), one5 = Math.round(payPrice("p5", packs.p5, shown) / 5), u0 = unitOf(shown);
        if (one5 < one1) sub.textContent = t("pwRepeat").replace("{a}", one5 + u0).replace("{b}", one1 + u0);
        packBtn("p5"); packBtn("p1");
      } else { packBtn("p1"); packBtn("p5"); }
      // 11.12.2026: гостю на первой покупке два тарифа (агент-покупатель: безлимит на месяц
      // рядом с «1 анализ» только сбивает), остальное по ссылке; бесплатный путь не пропадает.
      if (guest && !_pwAllPacks) btn(t("tzOther"), "pw-btn pw-btn-ghost", function(){ _pwAllPacks = true; renderList(); });
      else { packBtn("h1"); packBtn("d1"); packBtn("m1"); packBtn("gpdf"); }
      if (guest) btn(t("gpFreeShort"), "pw-btn pw-btn-ghost", function(b){ startTgLogin(b); });
      paidBtn();
    }
    // Экран «Полный разбор этого фото» (21.11.2026): человек нажал «Открыть полный разбор»,
    // а видел «Бесплатный анализ использован», шесть пакетов и «возвращайся через неделю».
    // Здесь одна главная кнопка на этот разбор, пятёрка рядом для сравнения, остальное — по ссылке.
    function renderTeaser() {
      if(checkoutUI)return sitePlans(true);
      actions.innerHTML = "";
      title.textContent = t("tzTitle");
      sub.innerHTML = "";
      // Анализ уже на балансе (оплатил, а разбор не запустился; осталось от пятёрки) — раньше снова просили заплатить.
      var unlim = st && st.unlimUntil && st.unlimUntil > Date.now();
      if (st && (st.credits > 0 || unlim)) btn(t("tzUseBal").replace("{n}", unlim ? "∞" : st.credits), "pw-btn pw-btn-main", function(){ hidePaywall(); runAfterGate(); });
      var what = document.createElement("span");
      what.textContent = t("tzWhat");
      var ul = document.createElement("ul");
      ul.className = "pw-tz-list";
      [t("tzCats"), t("tzRecs")].forEach(function (x) { var li = document.createElement("li"); li.textContent = x; ul.appendChild(li); });
      sub.appendChild(what); sub.appendChild(ul);
      if (offerPct) { var of = document.createElement("span"); of.className = "pw-tz-offer"; of.textContent = "🔥 −" + offerPct + t("offerLine") + " " + fmtLeft(st.offerEndsAt - Date.now()); sub.appendChild(of); }
      var m = shown, u = unitOf(m);
      function priced(id) {
        var p = packs[id]; if (!p) return null;
        var now = payPrice(id, p, m), raw = rawPrice(p, m);
        return { now: now, was: now < raw ? " <s class='pw-was'>" + raw + u + "</s>" : "" };
      }
      var one = priced("p1"), five = priced("p5"), pr = priced("pro");
      // Pro первым (best → good, замер INSEAD: +10% выручки): на его фоне 79 ₽ за разбор выглядит мелочью.
      if (pr && window.FMPro && FMPro.offer) {
        var card = FMPro.offer({ ru: lang() === "ru", price: pr.now + u, was: pr.now < rawPrice(packs.pro, m) ? rawPrice(packs.pro, m) + u : "",
          onBuy: function () { picked(); fmStep("pro_pick"); showMethods("pro"); }, onExample: proExampleFn() });
        actions.appendChild(card); _proCard = card; fmStep("pro_seen");
      }
      if (one) btn(t("tzOpen") + " — " + one.was + " " + one.now + u, "pw-btn pw-btn-main", function(){ picked(); showMethods("p1"); });
      if (five) btn(t("tzFive") + " — " + five.was + " " + five.now + u + " <i class='pw-per'>" + Math.round(five.now / 5) + u + " " + t("tzPer") + "</i>",
        "pw-btn pw-btn-main pw-btn-second", function(){ picked(); showMethods("p5"); });
      btn(t("tzOther"), "pw-btn pw-btn-ghost", function(){ home = renderList; renderList(); });
      var note = document.createElement("p");
      note.className = "gate-hint pw-tz-note"; note.textContent = t("tzAfter");
      actions.appendChild(note);
      paidBtn();
    }
    // Доплата до Pro с конца оплаченного разбора: сразу способы оплаты, без списка тарифов.
    function renderPro() { showMethods("pro"); paidBtn(); }
    var home = _pwMode === "teaser" ? renderTeaser : _pwMode === "pro" ? renderPro : renderList;
    if(checkoutUI&&direct==="pro"&&_pwMode==="teaser"&&packs.pro&&window.FMPro){
      picked();fmStep("pro_pick");showMethods("pro");
    }
    else if(checkoutUI&&direct===true&&_pwMode==="teaser"&&!st.credits&&!(st.unlimUntil>Date.now())){picked();showMethods("p1")}
    else home();
  }

  pw.classList.remove("hidden");
  requestAnimationFrame(function(){ requestAnimationFrame(function(){ pw.classList.add("in"); }); });
}

function hidePaywall() {
  var pw = document.getElementById("paywall");
  if (_proCard) { _proCard.stop(); _proCard = null; }
  if (!pw) return;
  pw.classList.remove("in");
  setTimeout(function(){ pw.classList.add("hidden"); }, 350);
}

// Перепроверка доступа (свежая проверка подписки) → генерим или обновляем пейволл.
var _payStartedAt = 0;
function pwRecheck(silent,confirmed) {
  if (_gateBusy && !confirmed) return;
  _gateBusy = true;
  (confirmed ? Promise.resolve(confirmed) : fetchStatus(true)).then(function(st) {
    _gateBusy = false;
    if (st.error) { if (!silent) showPaywall("auth"); return; }
    renderAccount(st);
    if (st.subscribed && _pwSubSeen) {fmStep("sub_ok");loginMark("sub_ok");}
    var ok = _proWanted ? st.proLeft > 0 : ((st.unlimUntil && st.unlimUntil > Date.now()) || st.freeLeft > 0 || st.credits > 0);
    if (ok) { hidePaywall(); runAfterGate(); }
    else if (!silent && Date.now() - _payStartedAt < 15 * 60000) {
      // Нажал «Я оплатил», а платёж ещё не дошёл: раньше снова рисовался экран с ценой — выглядело как «не прошло».
      toast(t("payPending"), 7000);
      var pb = document.querySelector("#pwActions .pw-paid"); if (pb) pb.textContent = t("pwPaid");
    }
    else if (!silent) {
      // После входа гейт подписки или оплаты тоже считаем: раньше их видели только те, кто пришёл уже залогиненным.
      var gs = !st.subscribed && !st.guest ? "sub" : "pay";
      if (_pendingAnalysis) fmStep("gate_" + gs);
      showPaywall(gs, st, gs === "pay" ? _pwMode : null);
    }
  }).catch(function(){
    _gateBusy = false;
    if(!silent){
      loginMark("status_error");
      var retry=document.querySelector("#pwActions .pw-btn-ghost");
      if(retry && retry.textContent===t("pwChecking"))retry.textContent=t("pwSubCheck");
      toast(t("netErr"),4500);
    }
  });
}

// Вернулся из приложения банка или из Lava — сразу проверить оплату, не ждать следующего тика опроса.
document.addEventListener("visibilitychange", function () {
  var pw = document.getElementById("paywall");
  if (document.visibilityState === "visible" && _payStartedAt && pw && !pw.classList.contains("hidden")) pwRecheck(true);
});
(function initPaywall() {
  var x = document.getElementById("pwClose");
  if (x) x.addEventListener("click", function(){
    if(loginTask)loginTask.stop();
    if (_pwMode === "teaser" || _pwMode === "pro") { hidePaywall(); _afterGate = null; _pwMode = null; setProWanted(false); return; }   // остаёмся на своём результате
    if (fmDossier.isOpen()) { hidePaywall(); return; }   // закрыли вход поверх досье — остаёмся в досье
    hidePaywall();
    _pendingAnalysis = null;
    clearResumePhotos();
    backToUploadTop();
  });
})();

/* ═══════════════════  ДОССЬЕ ДО ВХОДА (23.11.2026)  ═══════════════════
   Перенос прототипа facerate-premium: лицо из точек фото, которое собирается в объёмный слепок,
   восемь замеров, зеркальные половины, трети. Всё считается на устройстве и токенов не стоит,
   поэтому отдаём до входа: 44% уходили с гейта, не увидев ни одной цифры. Балл и тир — только
   после входа, от модели: из точек балл не считается (замер 01.11 и 23.11 на 52 лицах).
   A/B: половина посетителей (DOSSIER_SHARE) видит досье, остальные — прежний гейт. Шаги воронки
   gate_auth_d / dos_cta / auth_ok_d; контроль = общий шаг минус шаг с «_d».
   Только сайт и только русский: в мини-аппе гейта входа нет, тексты досье пока не переведены. */
// Маска человека (MediaPipe selfie_segmenter, 250 КБ в vendor/): без неё стена за спиной такая же
// светлая, как лицо, слипается с головой, а причёску приходилось обрезать овалом. Считаем по копии
// не больше 512 px — маска приходит в размер входа, на 12 Мп это 48 МБ. Не вышло — досье без маски.
var _segmenter = null;
function segPerson(src) {
  var V = window._fmVision, FS = window._fmFileset;
  if (!V || !FS || !V.ImageSegmenter) return Promise.resolve(null);
  var k = Math.min(1, 512 / Math.max(src.width, src.height));
  var c = document.createElement("canvas"); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  return (_segmenter ? Promise.resolve(_segmenter) : V.ImageSegmenter.createFromOptions(FS, {
    baseOptions: { modelAssetPath: "./vendor/mediapipe/selfie_segmenter.tflite" },
    runningMode: "IMAGE", outputConfidenceMasks: true, outputCategoryMask: false,
  }).then(function (sg) { _segmenter = sg; return sg; })).then(function (sg) {
    var r = sg.segment(c), m = r.confidenceMasks && r.confidenceMasks[0];
    var out = m ? { data: m.getAsFloat32Array().slice(), w: m.width, h: m.height, src: src } : null;
    if (r.close) r.close();
    return out;
  }).catch(function (e) { console.warn("segPerson", e); return null; });
}
// 07.12.2026: A/B закрыт в пользу контроля. За 01–07.12 с досье вошли 42% (502 из 1198), без него
// 57%; покупок с сайта site:d1 16 против site:d0 24. Откат — вернуть случайный выбор 50/50.
// ponytail: модуль досье (fmDossier, segPerson) остался без вызова, удалить, если не вернём.
function dossierOn() { return false; }
// Покупка с сайта помечается вариантом досье (site:d1 / site:d0): решать A/B по выручке, а не только
// по входу. Вариант браузера, а не «видел в этой сессии»: покупают и позже, с другого захода.
function dossierTag() { try { var v = localStorage.getItem("fm-dossier"); return v === "1" || v === "0" ? ":d" + v : ""; } catch (e) { return ""; } }
/* ═══════════  ПОКУПКА БЕЗ TELEGRAM, A/B (06.12.2026)  ═══════════
   На гейте входа 48% уходили: чтобы увидеть балл, надо уйти в Telegram и подписаться на канал.
   Половине сайта гейт предлагает выбор: «узнать сейчас» за деньги без регистрации (гостевой
   аккаунт, анализы хранятся в этом браузере) или бесплатно через Telegram, как раньше.
   Гость потом привязывает Telegram — покупки переезжают (mergeGuest в воркере). Мини-апп не
   участвует: там входа нет. Решать по покупкам на 100 гейтов (src :g1/:g0 в translog) и по
   подпискам на канал. Шаги gp_show / gp_pay / auth_ok_g / gp_link. */
// 11.12.2026: A/B закрыт в пользу оплаты без Telegram, вход стал необязательным для всех.
// 07–10.12: покупок 12 на 699 гейтов против 3 на 827 (p≈0.01); цена — вход 34% против 57%.
// Метку держим «1», чтобы :g0 в translog не путал старых посетителей с контролем.
function guestPayOn() {
  if (TG_MINI) return false;
  try { localStorage.setItem("fm-guestpay", "1"); } catch (e) {}
  return true;
}
/* ═══════════  БЕСПЛАТНЫЙ БАЛЛ БЕЗ ВХОДА, A/B (12.12.2026)  ═══════════
   На гейте входа половина уходила, не увидев ни одной цифры. Половине сайта (fm-freeg) гейта нет:
   заводим гостя и сразу делаем бесплатный разбор (балл, тир, 2 категории) — воркер даёт гостю
   один в неделю и не больше GUEST_FREE_PER_IP на IP в сутки. Шаг fg_start; покупки помечены
   :f1 / :f0 в src. Решать по покупкам на 100 гейтов (fg_start против gate_auth − fg_start). */
// A/B закрыт 15.12.2026: без входа покупали в ~3.5 раза реже (3 против 11 покупок), подписки падали.
// Метка fm-freeg у старых посетителей остаётся только для разметки покупок (freeGuestTag).
function freeGuestOn() { return false; }
function freeGuestTag() { try { var v = localStorage.getItem("fm-freeg"); return v === "1" || v === "0" ? ":f" + v : ""; } catch (e) { return ""; } }
function guestFreeStart() {
  fmStep("fg_start");
  fetch(WORKER_URL + "/guest", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
    .then(function (r) { return r.json(); })
    .then(function (st) {
      if (!st || !st.token) { showPaywall("auth"); return; }   // лимит гостей с IP — прежний гейт
      saveAccount(st);
      renderAccount(st);
      runAfterGate();   // воркер сам решит: бесплатный тизер или «выбери пакет»
    })
    .catch(function () { showPaywall("auth"); });
}
function guestTag() { try { var v = localStorage.getItem("fm-guestpay"); return v === "1" || v === "0" ? ":g" + v : ""; } catch (e) { return ""; } }
function guestPaySeen() { try { return sessionStorage.getItem("fm-gp-seen") === "1"; } catch (e) { return false; } }
function guestToken() { var a = getAccount(); return a && a.user && a.user.guest ? a.token : null; }
function guestStart(b) {
  loginMark("guest_click");
  if(loginTask)loginTask.stop();
  fmStep("gp_pay");
  b.disabled = true;
  fetch(WORKER_URL + "/guest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({trace:loginJourney?.trace}) })
    .then(function (r) { return r.json(); })
    .then(function (st) {
      b.disabled = false;
      if (!st || !st.token) { b.textContent = (st && st.text) || t("netErr"); return; }
      saveAccount(st);
      renderAccount(st);
      showPaywall("pay", st);
    })
    .catch(function () { b.disabled = false; b.textContent = t("netErr"); });
}
function dossierSeen() { try { return sessionStorage.getItem("fm-dos-seen") === "1"; } catch (e) { return false; } }

var fmDossier = (function () {
  var $ = function (id) { return document.getElementById(id); };
  var still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var clamp = function (x, a, b) { a = a === undefined ? 0 : a; b = b === undefined ? 1 : b; return Math.max(a, Math.min(b, x)); };
  var ease = function (x) { x = clamp(x); return x * x * (3 - 2 * x); };
  var mk = function (w, h) { var c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  // Поворот головы, после которого симметрия и ширины врут: у 90% размеченных лиц он меньше 0.06.
  var POSE_MAX = 0.05;
  // Слабое устройство: меньше точек и ниже чёткость. deviceMemory есть только в Chrome.
  var LOW = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 3;
  var DPR_MAX = LOW ? 1.5 : 2;

  // ── замеры: тот же код, что в прототипе; полосы — середина (25–75%) по 52 размеченным лицам ──
  function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
  function dot(a, b) { return a.x * b.x + a.y * b.y; }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function measure(p) {
    var O = { x: (p[10].x + p[152].x) / 2, y: (p[10].y + p[152].y) / 2 };
    var L = dist(p[10], p[152]);
    var d = { x: (p[152].x - p[10].x) / L, y: (p[152].y - p[10].y) / L }, u = { x: d.y, y: -d.x };
    var along = function (a) { return dot(sub(a, O), d); }, across = function (a) { return dot(sub(a, O), u); };
    var cheek = dist(p[234], p[454]), jaw = dist(p[172], p[397]), inter = dist(p[133], p[362]);
    var tilt = function (inn, out) { return Math.atan2(along(p[inn]) - along(p[out]), Math.abs(across(p[out]) - across(p[inn]))) * 180 / Math.PI; };
    var lid = (along(p[159]) + along(p[386])) / 2;
    var mid = along(p[2]) - along(p[9]), low = along(p[152]) - along(p[2]);
    var eyeW = (dist(p[33], p[133]) + dist(p[263], p[362])) / 2;
    var lipUp = Math.abs(along(p[13]) - along(p[0])) || 1, lipLow = Math.abs(along(p[17]) - along(p[14]));
    var sym = faceSymmetry(p, window._fmPoseMatrix);
    var f2 = function (v) { return v.toFixed(2); };
    var yawOff = Math.abs(across(p[1])) / cheek;
    var m = [
      { n: "Наклон глаз", raw: (tilt(133, 33) + tilt(362, 263)) / 2, f: function (v) { return (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(1) + "°"; }, dp: 1, lo: 3.7, hi: 5.8, min: -4, max: 12 },
      { n: "Ширина лица к высоте (fWHR)", raw: cheek / (along(p[13]) - lid), f: f2, lo: 1.79, hi: 1.97, min: 1.5, max: 2.3 },
      { n: "Средняя треть к нижней", raw: mid / low, f: f2, lo: 0.91, hi: 1.03, min: 0.75, max: 1.2 },
      { n: "Челюсть к скулам", raw: jaw / cheek, f: f2, lo: 0.79, hi: 0.82, min: 0.7, max: 0.92 },
      { n: "Глаз к расстоянию между глазами", raw: eyeW / inter, f: f2, lo: 0.77, hi: 0.87, min: 0.65, max: 1.0 },
      { n: "Нос к расстоянию между глазами", raw: dist(p[129], p[358]) / inter, f: f2, lo: 1.19, hi: 1.3, min: 1.0, max: 1.5 },
      { n: "Губы: верхняя к нижней", raw: lipLow / lipUp, f: function (v) { return "1 : " + v.toFixed(2); }, lo: 1.47, hi: 1.81, min: 1.0, max: 2.5 },
      // Место среди людей, а не «похожесть половин» (её 90% у всех) — см. faceSymmetry.
      { n: "Симметрия · ровнее, чем у", raw: sym ? sym.pct : 50, f: function (v) { return Math.round(v) + "% лиц"; }, dp: 0, lo: 25, hi: 75, min: 0, max: 100, skip: !sym || sym.rough },
    ];
    m.forEach(function (x) {
      var span = x.hi - x.lo, v = +x.raw.toFixed(x.dp === undefined ? 2 : x.dp);   // сравниваем с тем, что видно
      x.txt = x.skip ? "—" : x.f(x.raw);
      x.off = x.skip ? 0 : v < x.lo ? (x.lo - v) / span : v > x.hi ? (v - x.hi) / span : 0;
      x.center = Math.abs(x.raw - (x.lo + x.hi) / 2) / span;
      x.st = x.skip ? "голова повёрнута — не считаем" : x.off === 0 ? "как у большинства" : v < x.lo ? "ниже обычного" : "выше обычного";
    });
    return { m: m, O: O, d: d, L: L, yawOff: yawOff, mid: mid, low: low };
  }
  function tone(cv) {
    var c = cv.getContext("2d"), im = c.getImageData(0, 0, cv.width, cv.height), a = im.data;
    for (var i = 0; i < a.length; i += 4) { var g = Math.min(255, (a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11) * 1.06); a[i] = g; a[i + 1] = g * 0.95; a[i + 2] = g * 0.84; }
    c.putImageData(im, 0, 0); return cv;
  }

  // ── WebGL без библиотек ──
  function program(gl, vs, fs, attribs) {
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (x) {
      var sh = gl.createShader(x[0]); gl.shaderSource(sh, x[1]); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    });
    attribs.forEach(function (a, i) { gl.bindAttribLocation(p, i, a); });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var u = {};
    for (var i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { var nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm); }
    return { p: p, u: u };
  }
  var mat = {
    mul: function (a, b) { var o = new Float32Array(16); for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) { var s = 0; for (var k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
    persp: function (fovy, asp, n, f) { var t = 1 / Math.tan(fovy / 2); return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]); },
    trans: function (x, y, z) { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]); },
    rotY: function (a) { var c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); },
    rotX: function (a) { var c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); },
  };
  var PTS_VS = "attribute vec3 aPos; attribute vec3 aAtt;\n" +
    "uniform mat4 uMVP; uniform float uForm,uBurst,uTime,uSize,uWave,uDim,uD; varying float vB;\n" +
    "void main(){ float s=aAtt.z; vec3 p=vec3(aPos.xy,aPos.z*uForm);\n" +
    "  vec3 dir=normalize(vec3(sin(s*91.7),cos(s*37.3),sin(s*53.1)+.35));\n" +
    "  p+=dir*uBurst*(.2+s*1.2);\n" +
    "  p.xy+=.0035*vec2(sin(uTime*1.3+s*40.),cos(uTime*1.1+s*70.));\n" +
    "  gl_Position=uMVP*vec4(p,1.);\n" +
    "  float wave=exp(-pow((aPos.y-uWave)*7.,2.));\n" +
    "  vB=(aAtt.x*uDim+wave*.55*uForm)*aAtt.y;\n" +
    "  gl_PointSize=uSize*(.75+aAtt.x*.45+wave*.5)*(uD/gl_Position.w); }";
  var PTS_FS = "precision mediump float; varying float vB;\n" +
    "void main(){ float d=length(gl_PointCoord-.5); float a=smoothstep(.5,.08,d); if(a<.04) discard;\n" +
    "  vec3 c=mix(vec3(.74,.55,.25),vec3(1.,.96,.86),clamp(vB*1.1,0.,1.));\n" +
    "  gl_FragColor=vec4(c*vB*a*1.6,1.); }";
  var LN_VS = "attribute vec3 aPos; uniform mat4 uMVP; uniform float uForm; void main(){ gl_Position=uMVP*vec4(aPos.xy,aPos.z*uForm,1.); gl_PointSize=3.; }";
  var LN_FS = "precision mediump float; uniform vec4 uColor; void main(){ gl_FragColor=vec4(uColor.rgb*uColor.a,1.); }";

  var G = { ready: false }, S = null, raf = 0, T0 = 0, stageOn = true, open = false;
  var cur = { dim: 1, wire: 0, meas: 0 }, MODES = { portrait: { dim: 1, wire: 0, meas: 0 }, mesh: { dim: 0.16, wire: 1, meas: 0 }, measure: { dim: 0.5, wire: 0.1, meas: 1 } };
  var mode = "portrait", user = { yaw: 0, pitch: 0, px: 0, py: 0, drag: null };

  function initGL() {
    if (G.ready) return;
    var gl = $("dsGl").getContext("webgl", { antialias: true, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("webgl");
    G.gl = gl; G.pts = program(gl, PTS_VS, PTS_FS, ["aPos", "aAtt"]); G.ln = program(gl, LN_VS, LN_FS, ["aPos"]);
    ["bPts", "bWire", "bCont", "bMeas", "bLm"].forEach(function (k) { G[k] = gl.createBuffer(); });
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthFunc(gl.LESS); gl.clearColor(0.016, 0.012, 0.008, 1);
    G.ready = true;
  }

  // Сетка MediaPipe: треугольники идут тройками рёбер; глаза и рот закрываем веером, иначе провалы.
  function fan(c, ring) { return ring.map(function (v, i) { return [c, v, ring[(i + 1) % ring.length]]; }); }
  var HOLES = [].concat(
    fan(468, [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246]),
    fan(473, [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466]),
    fan(13, [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]));

  function buildScene(work, p) {
    var FL = window._fmFL, W = work.width, H = work.height, i, j, k;
    var TRIS = [];
    for (i = 0; i + 2 < MESH3D_EDGES.length; i += 3) TRIS.push([MESH3D_EDGES[i][0], MESH3D_EDGES[i + 1][0], MESH3D_EDGES[i + 2][0]]);
    var seen = {}, EDGES = [];
    MESH3D_EDGES.forEach(function (e) { var k = Math.min(e[0], e[1]) * 1000 + Math.max(e[0], e[1]); if (!seen[k]) { seen[k] = 1; EDGES.push(e); } });
    var CONTOURS = FL.FACE_LANDMARKS_CONTOURS.map(function (e) { return [e.start, e.end]; });
    var M = measure(p);
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    p.forEach(function (q) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); });
    var fw = x1 - x0, fh = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, s = fh / 2;
    var P = p.map(function (q) { return [(q.x - cx) / s, -(q.y - cy) / s, -(q.z || 0) / s]; });
    // Вокруг лица — волосы и шея, чтобы слепок был портретом, а не маской.
    // С маской человека кадр шире: причёска целиком и плечи, фон отрежет маска. Без маски — как раньше.
    var seg = window._fmSeg && window._fmSeg.src === work ? window._fmSeg : null;
    var ex = seg ? 0.8 : 0.42, et = seg ? 0.9 : 0.5, eb = seg ? 0.45 : 0.3;
    var rx0 = Math.max(0, x0 - fw * ex), rx1 = Math.min(W, x1 + fw * ex), ry0 = Math.max(0, y0 - fh * et), ry1 = Math.min(H, y1 + fh * eb);
    var GW = (LOW ? 190 : 270) + (seg ? 40 : 0), step = (rx1 - rx0) / GW, GH = Math.round((ry1 - ry0) / step);
    var small = mk(GW, GH); small.getContext("2d").drawImage(work, rx0, ry0, rx1 - rx0, ry1 - ry0, 0, 0, GW, GH);
    var px = small.getContext("2d").getImageData(0, 0, GW, GH).data;
    // Карта глубины: растеризуем треугольники сетки в ту же решётку.
    var depth = new Float32Array(GW * GH).fill(NaN);
    var g = p.map(function (q, k) { return [(q.x - rx0) / step, (q.y - ry0) / step, P[k][2]]; });
    TRIS.concat(HOLES).forEach(function (t) {
      var A = g[t[0]], B = g[t[1]], C = g[t[2]]; if (!A || !B || !C) return;
      var den = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]); if (Math.abs(den) < 1e-9) return;
      var ix0 = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))), ix1 = Math.min(GW - 1, Math.ceil(Math.max(A[0], B[0], C[0])));
      var iy0 = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))), iy1 = Math.min(GH - 1, Math.ceil(Math.max(A[1], B[1], C[1])));
      for (var jj = iy0; jj <= iy1; jj++) for (var ii = ix0; ii <= ix1; ii++) {
        var X = ii + 0.5, Y = jj + 0.5;
        var w0 = ((B[1] - C[1]) * (X - C[0]) + (C[0] - B[0]) * (Y - C[1])) / den, w1 = ((C[1] - A[1]) * (X - C[0]) + (A[0] - C[0]) * (Y - C[1])) / den, w2 = 1 - w0 - w1;
        if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;
        var z = w0 * A[2] + w1 * B[2] + w2 * C[2], k = jj * GW + ii;
        if (!(depth[k] >= z)) depth[k] = z;
      }
    });
    var gcx = (cx - rx0) / step, gcy = (cy - ry0) / step, grx = fw / 2 / step, gry = fh / 2 / step;
    // Вне сетки (волосы, уши, шея) глубина продолжается от БЛИЖАЙШЕЙ клетки лица и плавно уходит
    // назад. Раньше всё вокруг стояло на одной средней глубине края овала, и на повороте лицо
    // «отслаивалось» маской от волос — жалоба владельца 23.11 с телефона.
    var N = GW * GH, nd = new Int16Array(N).fill(-1), src = new Int32Array(N).fill(-1), qu = new Int32Array(N), qh = 0, qt = 0;
    for (k = 0; k < N; k++) if (!isNaN(depth[k])) { nd[k] = 0; src[k] = k; qu[qt++] = k; }
    while (qh < qt) {
      var c0 = qu[qh++], cx0 = c0 % GW, cy0 = (c0 - cx0) / GW;
      var nb = [cx0 > 0 ? c0 - 1 : -1, cx0 < GW - 1 ? c0 + 1 : -1, cy0 > 0 ? c0 - GW : -1, cy0 < GH - 1 ? c0 + GW : -1];
      for (var ni = 0; ni < 4; ni++) { var c1 = nb[ni]; if (c1 >= 0 && nd[c1] < 0) { nd[c1] = nd[c0] + 1; depth[c1] = depth[c0]; src[c1] = src[c0]; qu[qt++] = c1; } }
    }
    // Волосы, затылок, шея и плечи. Волосы продолжают край лица без ступеньки и закругляются назад
    // по сфере радиуса Rd: у лба причёска держится на уровне лба, вдали уходит к затылку, поэтому
    // ни плоских «плит» на повороте (жалоба 23.11), ни оторванной от лба шапки (жалоба 24.11).
    // Плечи — на изогнутой плоскости за шеей. Единицы — как у P: полувысота лица = 1.
    var oval = FL.FACE_LANDMARKS_FACE_OVAL.map(function (e) { return e.start; });
    var zRim = oval.reduce(function (a, q) { return a + P[q][2]; }, 0) / oval.length;
    var Rx = (fw / 2) / s * 1.18, Rz = Rx * 1.15, zc = zRim - 0.75 * Rz, Rd = 1.1, zo = new Float32Array(N);
    for (j = 0; j < GH; j++) for (i = 0; i < GW; i++) {
      k = j * GW + i;
      if (nd[k] === 0) { zo[k] = depth[k]; continue; }
      if (nd[k] < 0) { zo[k] = zc; continue; }
      var sc0 = src[k], sx0 = sc0 % GW, sy0 = (sc0 - sx0) / GW;
      var dd = Math.hypot(i - sx0, j - sy0) * step / s;          // расстояние до края лица
      var zh = dd < Rd ? depth[k] - Rd * (1 - Math.sqrt(1 - (dd / Rd) * (dd / Rd))) : depth[k] - Rd - (dd - Rd) * 2;
      zh = Math.max(zh, zc - Rz);                                  // не дальше затылка
      var X = ((i + 0.5) * step + rx0 - cx) / s, Y = -((j + 0.5) * step + ry0 - cy) / s;
      var zb = zc + 0.25 * Rz - 0.5 * Rz * (X / (Rx * 2.2)) * (X / (Rx * 2.2));
      var tb = clamp((-0.95 - Y) / 0.4);
      zo[k] = zh + (zb - zh) * tb * tb * (3 - 2 * tb);
    }
    // Сглаживаем только внешнюю зону, чтобы шов не оставил гребней, а рельеф лица не размылся.
    for (var pass = 0; pass < 3; pass++) {
      var zb = zo.slice();
      for (j = 0; j < GH; j++) for (i = 0; i < GW; i++) {
        k = j * GW + i; if (nd[k] <= 0) continue;
        var sum = 0, cnt = 0;
        for (var dj = -2; dj <= 2; dj++) for (var di = -2; di <= 2; di++) {
          var ii2 = i + di, jj2 = j + dj; if (ii2 < 0 || jj2 < 0 || ii2 >= GW || jj2 >= GH) continue;
          sum += zb[jj2 * GW + ii2]; cnt++;
        }
        zo[k] = sum / cnt;
      }
    }
    var out = [], ymin = 1e9, ymax = -1e9;
    for (j = 0; j < GH; j++) for (i = 0; i < GW; i++) {
      var k = j * GW + i, o = k * 4;
      var lum = Math.pow((px[o] * 0.3 + px[o + 1] * 0.59 + px[o + 2] * 0.11) / 255, 1.55), z = zo[k], al = 1;
      if (nd[k] > 0 && seg) {   // вне сетки: держим только человека по маске, у краёв кадра гасим
        var sx = Math.min(seg.w - 1, Math.floor(((i + 0.5) * step + rx0) / W * seg.w)), sy = Math.min(seg.h - 1, Math.floor(((j + 0.5) * step + ry0) / H * seg.h));
        var mv = seg.data[sy * seg.w + sx], t0 = clamp((mv - 0.35) / 0.4);
        al = t0 * t0 * (3 - 2 * t0) * clamp(Math.min(i, GW - 1 - i, j, GH - 1 - j) / 6);
      } else if (nd[k] > 0) {   // без маски — гаснет к краю овала, как раньше
        var r = Math.hypot((i - gcx) / grx, (j - gcy) / (j < gcy ? gry * 1.45 : gry));
        al = Math.pow(clamp(1 - (r - 1) / 0.8), 1.4);
      }
      // Тёмные волосы по яркости фото почти не дают точек — человеку по маске даём нижний порог,
      // иначе от причёски остаётся дыра. Фон (маска ≈ 0) по-прежнему гаснет.
      if (seg && nd[k] > 0) lum = Math.max(lum, 0.13);
      if (lum * al < 0.03) continue;
      var jx = (Math.random() - 0.5) * 0.7, jy = (Math.random() - 0.5) * 0.7;
      var oy = -((j + 0.5 + jy) * step + ry0 - cy) / s;
      if (al > 0.3) { ymin = Math.min(ymin, oy); ymax = Math.max(ymax, oy); }
      out.push(((i + 0.5 + jx) * step + rx0 - cx) / s, oy, z, lum, al, Math.random());
    }
    // Спереди назад: ближние точки рисуются первыми и по проверке глубины закрывают дальние.
    var nP = out.length / 6, ord = new Uint32Array(nP), srt = new Float32Array(out.length);
    for (k = 0; k < nP; k++) ord[k] = k;
    ord.sort(function (a, b) { return out[b * 6 + 2] - out[a * 6 + 2]; });
    for (k = 0; k < nP; k++) for (var q6 = 0; q6 < 6; q6++) srt[k * 6 + q6] = out[ord[k] * 6 + q6];
    var line = function (pairs) { var a = []; pairs.forEach(function (q) { a.push.apply(a, P[q[0]]); a.push.apply(a, P[q[1]]); }); return new Float32Array(a); };
    var lmf = []; P.forEach(function (q) { lmf.push(q[0], q[1], q[2]); });
    return { p: p, P: P, M: M, work: work, pts: srt, n: nP, wire: line(EDGES), cont: line(CONTOURS), lm: new Float32Array(lmf),
      // Кадр — по самому человеку (видимым точкам), а не по рамке вырезки: с маской рамка шире головы.
      cell: step / s, offY: seg && ymax > ymin ? -(ymin + ymax) / 2 : -(((ry0 + ry1) / 2 - cy) / s), spanY: seg && ymax > ymin ? (ymax - ymin) * 1.04 : (ry1 - ry0) / s };
  }

  var MEAS = [[234, 454, 1, "fWHR"], [172, 397, 3, "ЧЕЛЮСТЬ"], [362, 263, 0, "ГЛАЗА"], [133, 33, -1, ""], [9, 2, -1, ""], [2, 152, 2, "ТРЕТИ"]];
  function uploadScene() {
    var gl = G.gl, put = function (b, d) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW); };
    put(G.bPts, S.pts); put(G.bWire, S.wire); put(G.bCont, S.cont); put(G.bLm, S.lm); put(G.bMeas, new Float32Array(MEAS.length * 6));
    $("dsLabels").innerHTML = MEAS.map(function (x, i) { return x[3] ? '<div class="ds-lbl" data-i="' + i + '" style="opacity:0">' + x[3] + " " + S.M.m[x[2]].txt + "</div>" : ""; }).join("");
    $("dsPts").textContent = S.n.toLocaleString("ru-RU");
  }

  function frame(now) {
    var gl = G.gl, cv = $("dsGl"), dpr = Math.min(window.devicePixelRatio || 1, DPR_MAX);
    var w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    gl.viewport(0, 0, cv.width, cv.height);
    var t = still ? 99 : (now - T0) / 1000, e = function (a, b) { return ease((t - a) / (b - a)); };
    // Сценарий: плоское фото из точек → разлёт → сборка в рельеф → поворот в три четверти.
    var form = e(0.7, 2.6), burst = Math.pow(Math.sin(Math.PI * clamp((t - 0.35) / 2.1)), 2) * 0.42, intro = e(0, 0.8);
    var auto = t < 3.4 ? e(1.1, 3.4) * 0.44 : 0.44 * Math.cos((t - 3.4) * 0.42);
    var dt = Math.min(0.1, (now - (G.last || now)) / 1000); G.last = now;
    var kf = 1 - Math.exp(-dt * 4.5);
    for (var k in cur) cur[k] += (MODES[mode][k] - cur[k]) * kf;
    user.px += ((user.drag ? 0 : user.hx || 0) - user.px) * kf; user.py += ((user.drag ? 0 : user.hy || 0) - user.py) * kf;
    var yaw = auto * (user.drag ? 0 : 1) + user.yaw + user.px * 0.12, pitch = user.pitch + user.py * 0.08 - 0.04;
    var fov = 0.5, D = (S.spanY * 1.04) / (2 * Math.tan(fov / 2));
    var MVP = mat.mul(mat.persp(fov, w / h, 0.1, 50), mat.mul(mat.trans(0, S.offY, -D), mat.mul(mat.rotX(pitch), mat.rotY(yaw))));
    var wavePh = ((t - 3.6) % 6.5) / 1.7, uWave = t > 3.6 && wavePh < 1 ? 1.9 - wavePh * 3.8 : 99;

    // Точки с проверкой глубины: иначе волосы за краем лица просвечивают сквозь кромку и при
    // сложении яркостей рисуют золотую дугу. Буфер отсортирован спереди назад (buildScene), поэтому
    // ближние точки пишутся первыми и закрывают дальние почти при любом повороте в пределах ±40°.
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(G.pts.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, G.bPts);
    gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    var u = G.pts.u;
    gl.uniformMatrix4fv(u.uMVP, false, MVP); gl.uniform1f(u.uForm, form); gl.uniform1f(u.uBurst, burst); gl.uniform1f(u.uTime, t);
    gl.uniform1f(u.uSize, (cv.height / 2) / (Math.tan(fov / 2) * D) * S.cell * 1.2); gl.uniform1f(u.uWave, uWave); gl.uniform1f(u.uDim, intro * cur.dim); gl.uniform1f(u.uD, D);
    gl.drawArrays(gl.POINTS, 0, S.n);
    gl.disable(gl.DEPTH_TEST);

    gl.disableVertexAttribArray(1);
    gl.useProgram(G.ln.p); u = G.ln.u;
    gl.uniformMatrix4fv(u.uMVP, false, MVP); gl.uniform1f(u.uForm, form);
    var lines = function (buf, n, a, kind) { if (a < 0.01) return; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0); gl.uniform4f(u.uColor, 0.86, 0.72, 0.42, a); gl.drawArrays(kind === undefined ? gl.LINES : kind, 0, n); };
    lines(G.bWire, S.wire.length / 3, cur.wire * 0.34);
    lines(G.bCont, S.cont.length / 3, cur.wire * 0.95);
    lines(G.bLm, S.lm.length / 3, cur.wire * 0.9, gl.POINTS);
    // Линии замеров рисуются от первой точки ко второй по мере включения режима.
    var mp = clamp(cur.meas * 1.15), md = new Float32Array(MEAS.length * 6);
    MEAS.forEach(function (x, i) { var A = S.P[x[0]], B = S.P[x[1]]; md.set([A[0], A[1], A[2] + 0.03, A[0] + (B[0] - A[0]) * mp, A[1] + (B[1] - A[1]) * mp, A[2] + 0.03 + (B[2] - A[2]) * mp], i * 6); });
    gl.bindBuffer(gl.ARRAY_BUFFER, G.bMeas); gl.bufferSubData(gl.ARRAY_BUFFER, 0, md);
    lines(G.bMeas, MEAS.length * 2, cur.meas * 1.6); lines(G.bMeas, MEAS.length * 2, cur.meas * 1.6, gl.POINTS);

    var proj = function (v) { var x = v[0], y = v[1], z = v[2] * form, q = MVP[3] * x + MVP[7] * y + MVP[11] * z + MVP[15]; return [((MVP[0] * x + MVP[4] * y + MVP[8] * z + MVP[12]) / q * 0.5 + 0.5) * w, (1 - ((MVP[1] * x + MVP[5] * y + MVP[9] * z + MVP[13]) / q * 0.5 + 0.5)) * h]; };
    var kids = $("dsLabels").children;
    for (var li = 0; li < kids.length; li++) {
      var el = kids[li], mm = MEAS[el.getAttribute("data-i")], A = proj(S.P[mm[0]]), B = proj(S.P[mm[1]]), vert = Math.abs(B[1] - A[1]) > Math.abs(B[0] - A[0]);
      var x = vert ? Math.max(A[0], B[0]) + 10 : (A[0] + B[0]) / 2 - el.offsetWidth / 2, y = vert ? (A[1] + B[1]) / 2 - 9 : Math.min(A[1], B[1]) - 26;
      el.style.transform = "translate(" + clamp(x, 6, w - el.offsetWidth - 6) + "px," + y + "px)"; el.style.opacity = clamp(cur.meas * 1.4 - 0.3);
    }
    var hide = mode === "portrait" ? 1 : 0.12;
    $("dsScore").style.opacity = intro * hide; $("dsShade").style.opacity = hide;
    if (open && stageOn && !document.hidden) raf = requestAnimationFrame(frame); else raf = 0;
  }
  // Пока слепок вне экрана или вкладка свёрнута — не рисуем: батарея и нагрев на телефоне.
  function wake() { if (!raf && S && G.ready && open && stageOn && !document.hidden) { G.last = 0; raf = requestAnimationFrame(frame); } }

  // ── плоские чертежи: зеркальные половины и трети ──
  function drawFlats() {
    var p = S.p, M = S.M, work = S.work, A = 520, sc = A / (M.L * 1.5), phi = Math.atan2(M.d.x, M.d.y);
    var al = mk(A, A), c = al.getContext("2d");
    c.translate(A / 2, A / 2); c.rotate(phi); c.scale(sc, sc); c.translate(-M.O.x, -M.O.y); c.drawImage(work, 0, 0); tone(al);
    var at = function (q) { var x = q.x - M.O.x, y = q.y - M.O.y; return [A / 2 + (x * Math.cos(phi) - y * Math.sin(phi)) * sc, A / 2 + (x * Math.sin(phi) + y * Math.cos(phi)) * sc]; };
    var half = function (id, right) {
      var cv = $(id); cv.width = cv.height = A; var k = cv.getContext("2d"), sx = right ? A / 2 : 0;
      k.drawImage(al, sx, 0, A / 2, A, sx, 0, A / 2, A); k.translate(A, 0); k.scale(-1, 1); k.drawImage(al, sx, 0, A / 2, A, sx, 0, A / 2, A);
    };
    half("dsSymR", false); half("dsSymL", true);
    var cv = $("dsProp"); cv.width = cv.height = A; var k = cv.getContext("2d");
    k.drawImage(al, 0, 0); k.fillStyle = "rgba(6,5,4,.4)"; k.fillRect(0, 0, A, A);
    k.strokeStyle = "rgba(240,224,178,.9)"; k.lineWidth = 1; k.font = '500 13px "JetBrains Mono",monospace'; k.fillStyle = "#f0e0b2";
    var ys = [9, 2, 152].map(function (i) { return at(p[i])[1]; }), xs = [33, 133, 362, 263].map(function (i) { return at(p[i])[0]; });
    k.beginPath();
    ys.forEach(function (y) { k.moveTo(40, y); k.lineTo(A - 40, y); });
    xs.forEach(function (x) { k.moveTo(x, ys[0] - 60); k.lineTo(x, ys[2] + 10); });
    k.stroke();
    var pm = Math.round(M.mid / (M.mid + M.low) * 100);
    k.fillText(pm + "%", 44, (ys[0] + ys[1]) / 2 + 4); k.fillText((100 - pm) + "%", 44, (ys[1] + ys[2]) / 2 + 4);
    $("dsPropCap").textContent = "Средняя треть " + pm + "% · нижняя " + (100 - pm) + "%";
  }

  // ── числа, которые досчитываются при прокрутке ──
  function count(el, to, fmt, dur, delay) {
    if (still) { el.textContent = fmt(to); return; }
    var t0 = performance.now() + delay;
    var tick = function (now) { var x = clamp((now - t0) / dur), k = 1 - Math.pow(1 - x, 3); el.textContent = fmt(to * k); if (x < 1) requestAnimationFrame(tick); };
    el.textContent = fmt(0); requestAnimationFrame(tick);
  }
  var io = "IntersectionObserver" in window ? new IntersectionObserver(function (es) {
    es.forEach(function (en) {
      if (!en.isIntersecting) return;
      en.target.classList.add("in"); io.unobserve(en.target);
      var x = en.target._m;
      if (x && !x.skip) { en.target.querySelector(".ds-bar b").style.left = en.target._pos + "%"; count(en.target.querySelector(".v"), x.raw, x.f, 1300, 250); }
    });
  }, { threshold: 0.25 }) : null;

  function fillResult() {
    var M = S.M.m, pos = function (x, v) { return clamp((v - x.min) / (x.max - x.min)) * 100; };
    $("dsPlates").innerHTML = M.map(function (x) {
      return '<div class="ds-plate ds-rv"><div class="l">' + x.n + '</div><div class="v">' + (x.skip ? "—" : x.f(0)) + "</div>" +
        '<div class="ds-bar"><i style="left:' + pos(x, x.lo) + "%;width:" + (pos(x, x.hi) - pos(x, x.lo)) + '%"></i>' + (x.skip ? "" : "<b></b>") + "</div>" +
        '<div class="s ' + (x.off === 0 && !x.skip ? "ok" : "") + '">' + x.st + "</div></div>";
    }).join("");
    Array.prototype.forEach.call($("dsPlates").children, function (el, i) { el._m = M[i]; el._pos = pos(M[i], M[i].raw); el.style.transitionDelay = (i % 2) * 0.12 + "s"; });
    var ok = M.filter(function (x) { return !x.skip; });
    var best = ok.filter(function (x) { return x.off === 0; }).sort(function (a, b) { return a.center - b.center; })[0] || ok.slice().sort(function (a, b) { return a.off - b.off; })[0];
    var worst = ok.slice().sort(function (a, b) { return (b.off - a.off) || (b.center - a.center); })[0];
    $("dsBestN").textContent = best.n; $("dsBestV").textContent = best.txt;
    $("dsWorstN").textContent = worst.n; $("dsWorstV").textContent = worst.txt + " · " + worst.st;
    $("dsBestRow").hidden = best === worst;
    $("dsPose").hidden = S.M.yawOff < POSE_MAX;
    document.querySelectorAll("#dossier .ds-rv").forEach(function (el) { el.classList.remove("in"); if (io) io.observe(el); else el.classList.add("in"); });
  }

  function setMode(m) {
    mode = m;
    document.querySelectorAll("#dossier .ds-modes button").forEach(function (x) { x.setAttribute("aria-pressed", x.getAttribute("data-mode") === m); });
  }

  // Показать досье по последнему скану. false — не получилось (нет WebGL и т. п.), тогда гейт как раньше.
  function show() {
    var lm = window._fmLandmarks, work = window.cleanImageCanvas;
    if (!lm || !work || !MESH3D_EDGES || !window._fmFL || !$("dossier")) return false;
    try { initGL(); S = buildScene(work, lm); } catch (e) { console.warn("dossier", e); return false; }
    var box = $("dossier");
    box.classList.remove("hidden"); box.scrollTop = 0;
    requestAnimationFrame(function () { box.classList.add("in"); });
    document.documentElement.classList.add("ds-lock");
    open = true;
    try { sessionStorage.setItem("fm-dos-seen", "1"); } catch (e) {}
    uploadScene(); fillResult(); drawFlats();
    user.yaw = 0; user.pitch = 0; setMode("portrait");
    T0 = performance.now(); cancelAnimationFrame(raf); G.last = 0; raf = requestAnimationFrame(frame);
    return true;
  }
  function close() {
    if (!open) return;
    open = false; cancelAnimationFrame(raf); raf = 0;
    var box = $("dossier"); box.classList.remove("in");
    document.documentElement.classList.remove("ds-lock");
    setTimeout(function () { box.classList.add("hidden"); }, 350);
  }

  (function wire() {
    var box = $("dossier"); if (!box) return;
    document.querySelectorAll("#dossier .ds-modes button").forEach(function (b) { b.onclick = function () { setMode(b.getAttribute("data-mode")); }; });
    ["dsCta", "dsCta2"].forEach(function (id) {
      $(id).onclick = function () { fmStep("dos_cta"); showPaywall("auth"); };
    });
    $("dsAgain").onclick = function () { close(); hidePaywall(); _pendingAnalysis = null; clearResumePhotos(); backToUploadTop(); };
    var glc = $("dsGl");
    glc.onpointerdown = function (e) { user.drag = { x: e.clientX, y: e.clientY, yaw: user.yaw, pitch: user.pitch }; glc.setPointerCapture(e.pointerId); };
    glc.onpointermove = function (e) {
      var r = glc.getBoundingClientRect(); user.hx = (e.clientX - r.left) / r.width * 2 - 1; user.hy = (e.clientY - r.top) / r.height * 2 - 1;
      // По одному фото затылка нет: дальше ~40° любой слепок разваливается, поэтому крутим в этих пределах.
      if (user.drag) { user.yaw = clamp(user.drag.yaw + (e.clientX - user.drag.x) * 0.009, -0.7, 0.7); user.pitch = clamp(user.drag.pitch + (e.clientY - user.drag.y) * 0.006, -0.28, 0.28); }
    };
    glc.onpointerup = glc.onpointercancel = function () { user.drag = null; user.yaw *= 0.35; user.pitch *= 0.35; };
    glc.onpointerleave = function () { user.hx = user.hy = 0; };
    if ("IntersectionObserver" in window) new IntersectionObserver(function (es) { stageOn = es[0].isIntersecting; wake(); }, { root: box }).observe($("dsStage"));
    document.addEventListener("visibilitychange", wake);
    // Мобильный браузер отбирает WebGL у фоновой вкладки — без этого вернёшься к чёрному квадрату.
    glc.addEventListener("webglcontextlost", function (e) { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; G.ready = false; });
    glc.addEventListener("webglcontextrestored", function () { initGL(); if (S) { uploadScene(); wake(); } });
  })();

  // Для стенда поворотов: только на localhost, на проде ничего не выставляется.
  if (location.hostname === "localhost") window._dsDebug = { user: user };
  // Слепок для Pro-разбора (pro.js рисует его в своём окне своим кадром): сцена и шейдеры отсюда.
  return { show: show, close: close, isOpen: function () { return open; },
    lib: { buildScene: buildScene, program: program, mat: mat, PTS_VS: PTS_VS, PTS_FS: PTS_FS, LN_VS: LN_VS, LN_FS: LN_FS, LOW: LOW } };
})();

/* ═══════════════════  WHO MOGS: сравнение двух лиц  ═══════════════════ */
(function initCompare(){
  var A = null, B = null; // { canvas, box } — чистый canvas + рамка лица (норм.)
  var lastResult = null;  // { a, b, winner, verdict }

  function $(id){ return document.getElementById(id); }

  // Открыть/закрыть режим сравнения (из меню).
  window.fmOpenCompare = function(){
    var menu = $("menuScreen");
    if (menu){ menu.classList.remove("in"); setTimeout(function(){ menu.classList.add("hidden"); }, 420); }
    document.body.classList.add("post-landing", "compare-mode");
    $("uploadSection").classList.add("hidden");
    $("analysisView").classList.add("hidden");
    var cs = $("compareSection"); cs.classList.remove("hidden");
    showSetup();
  };
  function backToMenuFromCompare(){
    document.body.classList.remove("compare-mode");
    $("compareSection").classList.add("hidden");
    $("uploadSection").classList.remove("hidden"); // fmOpenCompare прячет его — иначе обычный анализ остаётся пустым
    document.body.classList.remove("post-landing");
    var menu = $("menuScreen");
    if (menu){ menu.classList.remove("hidden"); requestAnimationFrame(function(){ menu.classList.add("in"); }); }
  }

  function showSetup(){ $("cmpSetup").classList.remove("hidden"); $("cmpResult").classList.add("hidden"); $("cmpLoading").classList.add("hidden"); }

  // Детекция лица на изображении → {canvas, box(норм)} или null.
  async function detectFace(img){
    var fl = await initFaceLandmarker();
    var cv = document.createElement("canvas");
    cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    cv.getContext("2d").drawImage(img, 0, 0);
    var res = fl.detect(cv);
    if (!res.faceLandmarks || !res.faceLandmarks.length) return { canvas: cv, box: null };
    var raw = res.faceLandmarks[0], minx=1e9,miny=1e9,maxx=-1e9,maxy=-1e9;
    for (var i=0;i<raw.length;i++){ var p=raw[i]; if(p.x<minx)minx=p.x; if(p.x>maxx)maxx=p.x; if(p.y<miny)miny=p.y; if(p.y>maxy)maxy=p.y; }
    return { canvas: cv, box: { x:minx*cv.width, y:miny*cv.height, w:(maxx-minx)*cv.width, h:(maxy-miny)*cv.height } };
  }

  function loadInto(which, file){
    if (!file || !file.type.startsWith("image/")) return;
    var reader = new FileReader();
    reader.onload = function(e){
      var img = new Image();
      img.onload = async function(){
        var slot = which === "A" ? "cmpThumbA" : "cmpThumbB";
        var ph   = which === "A" ? "cmpPhA" : "cmpPhB";
        var imgEl= which === "A" ? "cmpImgA" : "cmpImgB";
        var scan = which === "A" ? "cmpScanA" : "cmpScanB";
        $(imgEl).src = e.target.result;
        $(ph).classList.add("hidden"); $(slot).classList.remove("hidden");
        $(scan).classList.remove("hidden"); // MediaPipe init + detect может занять время на первом фото — виден прогресс
        var res = await detectFace(img);
        $(scan).classList.add("hidden");
        if (which === "A") A = res; else B = res;
        cmpErr("");
        if (A && B) { $("cmpRunBtn").classList.remove("hidden"); $("cmpCost").classList.remove("hidden"); }
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function cmpErr(msg){ var e=$("cmpErr"); if(!msg){ e.classList.add("hidden"); e.textContent=""; } else { e.textContent=msg; e.classList.remove("hidden"); } }

  function runCompare(){
    if (!A || !B){ cmpErr(t("cmpNeedTwo")); return; }
    if (!A.box){ cmpErr(t("cmpNoFaceA")); return; }
    if (!B.box){ cmpErr(t("cmpNoFaceB")); return; }
    cmpErr("");
    // Соглашение и памятка — те же, что у обычного анализа. Раньше дуэль их
    // не спрашивала вовсе, хотя грузят сюда чаще чужое лицо, чем своё.
    if (!runWithGates(runCompare)) return;
    // Гейт: Who Moggs НЕ входит в бесплатную квоту (freeLeft) — только безлимит или платные кредиты.
    _afterGate = doCompare;
    fetchStatus(false).then(function(st){
      if (st.error === "auth"){ showPaywall("auth"); return; }
      renderAccount(st);
      if ((st.unlimUntil && st.unlimUntil > Date.now()) || st.credits > 0){ hidePaywall(); doCompare(); }
      else showPaywall("pay", st);
    }).catch(function(){ doCompare(); });
  }

  // Короткие ключи категорий для промпта/парсинга сравнения + метки для отображения.
  var CMP_CATS = SCORED_CATS.map(function(c){ return { key: c.key, label: t(c.label) }; });

  function comparePrompt(){
    var ru = lang() === "ru";
    var langLine = ru
      ? "Пиши TRAITS_A, TRAITS_B и VERDICT на русском. ВАЖНО: глагол «моггать» в этом контексте пишется «моггает» (наст. время) или «могнул» (прош. время) — форма «моггит» ГРАММАТИЧЕСКИ НЕВЕРНА и запрещена, никогда её не используй. Используй англоязычные луксмаксерские термины ПРЯМО ВНУТРИ русского текста (canthal tilt, gonial angle, zygomatic arch, maxilla, philtrum, malar fat pad, hunter eyes/prey eyes и т.п.) — не переводи их на русский, это профессиональный жаргон."
      : "Write TRAITS_A, TRAITS_B and VERDICT in English.";
    var catLines = CMP_CATS.map(function(c){ return "CAT_" + c.key + ": A=0.0 B=0.0"; }).join("\n");
    return "You are a savage looksmaxxing judge. You are given TWO separate face photos: the FIRST image is person A, the SECOND image is person B. IMPORTANT -- do NOT confuse 'same face type/aesthetic' with 'same person': two DIFFERENT people can share a similar look (e.g. both have hunter eyes, positive canthal tilt, sharp jawline) and MUST still get DIFFERENT scores reflecting their individual differences in nose shape, skin, proportions, hair, exact bone structure etc. DEFAULT TO TWO DIFFERENT PEOPLE. Same hair colour, same age, same lighting, same room, same general type -- none of that makes it one person, and neither does a similar overall vibe. Declare the same individual ONLY when you can point to at least TWO matching unique markers: an identically placed mole or scar, an identical nose shape down to the tip and bridge, an identical eyebrow shape, an identical hairline pattern. If you are anything less than certain, treat them as two different people. Even when it IS clearly the same person in two shots, the two photos still differ in angle, lighting and expression, so the CAT_ scores must still differ by a couple of tenths and TRAITS_A must NOT repeat TRAITS_B word for word -- describe what is visible in each photo separately. Copying the same three traits into both lists is always wrong. LIGHTING/ANGLE CAUTION: harsh side/back lighting or a steep up/down camera angle can create dramatic shadows that IMITATE strong jawline/gonial angle/maxilla projection or hooded/hunter eyes, even when the underlying bone structure is average -- mentally picture the same face under neutral frontal lighting before scoring jaw/maxilla/eyes, and don't let shadow alone justify a high score. This cuts both ways -- don't deliberately lowball a face just because it's dramatically lit either, if the strong features are genuinely visible independent of the lighting, score them fairly. \n\n" + PSL_SCALE_PROMPT + "\n\n For each person, identify their 3 most defining facial traits (specific, visual, comparative — e.g. sharp jawline, hooded eyes, high cheekbones, weak chin, wide-set eyes). ABSOLUTE, NOT RELATIVE: score each face exactly as you would if it were the only photo in front of you. The same face must get the same number whether it is compared with a model or with an ordinary person. Never lower one face to make the winner look stronger, and never raise one to keep the duel close -- the gap has to fall out of two independent honest scores. If both photos contain more than one person, judge only the face that fills most of the frame. Then decide who MOGS the other (higher overall aesthetics) and WHY, referencing the actual traits that separate them. Be brutally honest and witty. " + langLine +
      "\n\nAlso rate BOTH A and B on these 8 categories: harmony and proportions, jaw and cheekbone angularity, masculinity, symmetry, eyes, mouth and lips, nose, ears. One decimal each (never .0), real spread between categories per person (do not give every category the same score) — this must be consistent with the overall SCORE_A/SCORE_B, which are PSL 0-8 while categories are 0-10.\n\nReply STRICTLY in this plain format, nothing else:\nRAR_A: ЛУЧШЕ 1 из N\nRAR_B: ЛУЧШЕ 1 из N\nEach line is either ЛУЧШЕ 1 из N or ХУЖЕ 1 из N, with N a whole number. Think of every man of that person's age in the world: ЛУЧШЕ 1 из N means only one man in N looks this good or better, ХУЖЕ 1 из N means only one man in N looks this bad or worse. A perfectly ordinary man is ЛУЧШЕ 1 из 2. Use this ladder, you may write any N between the steps:\n" + RARITY_LADDER + "\nRate each face on its own, exactly as you would if the other photo did not exist -- the loser must NOT be pushed down to widen the gap, and the gap has to fall out of two independent honest lines. Decide both lines FIRST, before the scores below.\nSCORE_A: 0.0\nTRAITS_A: trait one; trait two; trait three\nSCORE_B: 0.0\nTRAITS_B: trait one; trait two; trait three\nWINNER: A\nVERDICT: a sharp 2-3 sentence comparison explaining exactly why the winner mogs the loser, grounded in the specific traits of both faces (not a generic one-liner).\n" + catLines;
  }

  function doCompare(){
    $("cmpSetup").classList.add("hidden");
    startAIHUD(false, "cmpLoading");
    var acc = getAccount();
    var images = [oneToBase64(A.canvas), oneToBase64(B.canvas)];
    fetch(WORKER_URL, {
      method:"POST", headers:{ "Content-Type":"application/json" },
      // stable обязателен и здесь: без него дуэль осталась бы на старых рассуждениях
      // и незапиненном провайдере, и баллы двух режимов снова разъехались бы.
      body: JSON.stringify({ prompt: comparePrompt(), ratePrompt: duelRatePrompt(), images: images, token: acc ? acc.token : null, compare: true, stable: STABLE_SCORE })
    }).then(function(r){ return r.json(); }).then(function(d){
      if (d.error){ stopAIHUD("cmpLoading"); showGate(d); $("compareSection").scrollIntoView({behavior:"smooth"}); return; }
      var parsed = parseCompare(d.text || "", d.rates);
      if (parsed.a === null || parsed.b === null){ stopAIHUD("cmpLoading"); showSetup(); cmpErr(t("cmpErrGen")); return; }
      if (typeof d.creditsLeft !== "undefined") updateQuotaChip(d.freeLeft, d.creditsLeft, d.subscribed, d.unlimUntil);
      lastResult = parsed;
      renderCmpCats(parsed);
      buildCompareCard(parsed).then(function(){
        stopAIHUD("cmpLoading");
        $("cmpResult").classList.remove("hidden");
        // Карточку сравнения шлём в бота так же, как карточку обычного анализа.
        var cv = $("cmpCanvas");
        if (cv && cv.toBlob) cv.toBlob(function(b){ sendCardToTg(b); }, "image/png");
      });
    }).catch(function(){ stopAIHUD("cmpLoading"); showSetup(); cmpErr(t("cmpErrGen")); });
  }

  function parseCompare(txt, rates){
    function num(re){ var m = txt.match(re); return m ? parseFloat(m[1]) : null; }
    function traits(re){
      var m = txt.match(re);
      if (!m) return [];
      return m[1].split(";").map(function(s){ return s.trim(); }).filter(Boolean).slice(0,3);
    }
    var a = num(/SCORE_A:\s*(\d+(?:\.\d+)?)/i);
    var b = num(/SCORE_B:\s*(\d+(?:\.\d+)?)/i);
    // Балл дуэли считаем той же лестницей редкости, что и в обычном анализе. Иначе режимы
    // расходятся: замер 15.08 — чувак получал 4.2 в анализе и 2.8 в дуэли, где
    // модель давила проигравшего вниз, чтобы разрыв выглядел убедительнее.
    // Сначала баллы из отдельной оценки каждого лица (rates), и только если её нет —
    // из строк RAR_A / RAR_B общего ответа, где пара уже влияет друг на друга.
    // Отдельная оценка идёт по методике; строка редкости остаётся разбираемой для
    // дуэлей, снятых до перехода, и для запасного пути RAR_A / RAR_B ниже.
    var rate = function (txt) { var v = scoreFromPillars(txt); return v !== null ? v : scoreFromRarity(txt); };
    var ia = rates && rates[0] ? rate(rates[0]) : null;
    var ib = rates && rates[1] ? rate(rates[1]) : null;
    var sa = ia !== null ? ia : scoreFromRarity(txt, "RAR_A");
    var sb = ib !== null ? ib : scoreFromRarity(txt, "RAR_B");
    if (sa !== null) a = sa;
    if (sb !== null) b = sb;
    var traitsA = traits(/TRAITS_A:\s*([^\n]+)/i);
    var traitsB = traits(/TRAITS_B:\s*([^\n]+)/i);
    var wm = txt.match(/WINNER:\s*([AB])/i);
    var vm = txt.match(/VERDICT:\s*([\s\S]+?)(?:\n\s*CAT_|\n\s*\n|$)/i);
    var winner = wm ? wm[1].toUpperCase() : (a!==null&&b!==null ? (a>=b?"A":"B") : "A");
    // Победитель по независимым баллам, если разрыв заметный. Почти равных оставляем
    // на вердикт модели: там разница в десятые и так видна по чертам.
    if (ia !== null && ib !== null && Math.abs(a - b) >= 0.3) winner = a > b ? "A" : "B";
    var cats = CMP_CATS.map(function(c){
      var m = txt.match(new RegExp("CAT_" + c.key + ":\\s*A=(\\d+(?:\\.\\d+)?)\\s*B=(\\d+(?:\\.\\d+)?)", "i"));
      return m ? { label:c.label, a:parseFloat(m[1]), b:parseFloat(m[2]) } : null;
    }).filter(Boolean);
    return { a:a, b:b, traitsA:traitsA, traitsB:traitsB, winner:winner, verdict: vm ? vm[1].replace(/\s+/g," ").trim() : "", cats:cats };
  }

  // Отрисовка построчного сравнения по категориям (A vs B) в DOM.
  function renderCmpCats(res){
    var box = $("cmpCatScores");
    if (!box) return;
    box.innerHTML = "";
    if (!res.cats || !res.cats.length) { box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    var eyebrow = document.createElement("span");
    eyebrow.className = "eyebrow"; eyebrow.textContent = t("detailEyebrow");
    box.appendChild(eyebrow);
    res.cats.forEach(function(cat){
      var row = document.createElement("div"); row.className = "cmp-cat-row";
      var name = document.createElement("div"); name.className = "cmp-cat-name"; name.textContent = cat.label;
      var bars = document.createElement("div"); bars.className = "cmp-cat-bars";
      var valA = document.createElement("span"); valA.className = "cmp-cat-val"; valA.textContent = cat.a.toFixed(1);
      var trackA = document.createElement("div"); trackA.className = "cmp-cat-track";
      var fillA = document.createElement("div"); fillA.className = "cmp-cat-fill cmp-cat-fill-a" + (cat.a >= cat.b ? " cmp-cat-fill-win" : "");
      fillA.style.width = (cat.a * 10) + "%"; trackA.appendChild(fillA);
      var trackB = document.createElement("div"); trackB.className = "cmp-cat-track";
      var fillB = document.createElement("div"); fillB.className = "cmp-cat-fill cmp-cat-fill-b" + (cat.b > cat.a ? " cmp-cat-fill-win" : "");
      fillB.style.width = (cat.b * 10) + "%"; trackB.appendChild(fillB);
      var valB = document.createElement("span"); valB.className = "cmp-cat-val"; valB.textContent = cat.b.toFixed(1);
      bars.appendChild(valA); bars.appendChild(trackA); bars.appendChild(trackB); bars.appendChild(valB);
      row.appendChild(name); row.appendChild(bars);
      box.appendChild(row);
    });
  }

  // Рисует лицо в квадратную ячейку, возвращает Y-координату глаз в ячейке.
  // Кадр лица в ячейку произвольных пропорций. Возвращает y линии глаз в
  // координатах карточки — по ней ставится плашка MOGGED.
  function drawFaceCell(g, face, cx, cy, w, h){
    var src = face.canvas, box = face.box;
    g.save(); roundRect(g, cx, cy, w, h, 20); g.clip();
    if (box){
      var ar = w / h;
      var fcx = box.x + box.w/2, fcy = box.y + box.h*0.44;
      var rh = box.h*2.15, rw = rh*ar;
      if (rw > src.width){ rw = src.width; rh = rw/ar; }
      if (rh > src.height){ rh = src.height; rw = rh*ar; }
      var rx = Math.max(0, Math.min(fcx - rw/2, src.width - rw));
      var ry = Math.max(0, Math.min(fcy - rh/2, src.height - rh));
      g.drawImage(src, rx, ry, rw, rh, cx, cy, w, h);
      // низ кадра притушен, чтобы балл под фото не спорил с картинкой
      var sh = g.createLinearGradient(0, cy+h*0.62, 0, cy+h);
      sh.addColorStop(0,"rgba(5,5,5,0)"); sh.addColorStop(1,"rgba(5,5,5,.55)");
      g.fillStyle = sh; g.fillRect(cx, cy, w, h);
      g.restore();
      var eyeSrcY = box.y + box.h*0.40;
      return cy + (eyeSrcY - ry)/rh * h;
    }
    var k = Math.max(w/src.width, h/src.height);
    var dw = src.width*k, dh = src.height*k;
    g.drawImage(src, cx + (w-dw)/2, cy + (h-dh)*0.3, dw, dh);
    g.restore();
    return cy + h*0.42;
  }

  // Панель с золотой рамкой — общий приём всей карточки: черты, вердикт и
  // разбор лежат в одинаковых блоках, поэтому лист читается как единое целое.
  function cmpPanel(g, x, y, w, h){
    g.save();
    g.fillStyle = "rgba(255,255,255,0.018)";
    roundRect(g, x, y, w, h, 18); g.fill();
    g.strokeStyle = "rgba(196,164,107,0.28)"; g.lineWidth = 1.4;
    roundRect(g, x, y, w, h, 18); g.stroke();
    g.restore();
  }

  function buildCompareCard(res){
    return loadCatIcons().then(function(){ return _buildCompareCard(res); });
  }

  // Точка входа для локальной проверки вёрстки карточки: подставляет два фото и
  // готовый разбор, ничего не отправляя в воркер и не списывая кредит.
  // В обычном потоке не используется.
  // Кнопка «Видео дуэли»: тот же рендер в браузере, что и у обычного анализа,
  // но своя композиция кадра — см. svbDrawFrame в sharevideo.js.
  document.addEventListener('click', async function (e) {
    var btn = e.target.closest('#cmpVideoBtn');
    if (!btn || btn.disabled) return;
    if (!lastResult || !A || !B) return;
    var label = $('cmpVideoBtnText');
    var was = label ? label.textContent : '';
    btn.disabled = true;
    try {
      var blob = await window.svMakeCompareVideo(A, B, lastResult, function (pr) {
        if (label) label.textContent = 'Собираю видео… ' + Math.round(pr * 100) + '%';
      });
      window.svDownload(blob);
      if (label) label.textContent = 'Готово, файл скачан';
    } catch (err) {
      if (label) label.textContent = 'Не получилось: ' + err.message;
    }
    setTimeout(function () { if (label) label.textContent = was; }, 3500);
    btn.disabled = false;
  });

  window._fmTestCompareCard = function(imgA, imgB, res){
    function wrap(img){
      var cv = document.createElement("canvas");
      cv.width = img.naturalWidth; cv.height = img.naturalHeight;
      cv.getContext("2d").drawImage(img, 0, 0);
      return { canvas: cv, box: null };
    }
    A = wrap(imgA); B = wrap(imgB);
    return buildCompareCard(res);
  };

  function _buildCompareCard(res){
    return new Promise(function(resolve){
      var W = 1080, H = 2080;
      var cv = $("cmpCanvas"); cv.width=W; cv.height=H;
      var g = cv.getContext("2d");
      var GOLD="#c4a46b", GOLD_HI="#e8cf96", DIM="#8a7f6a", WIN="#ecdaa8", LOSE="#8a8378";
      function ls(px){ try{ g.letterSpacing=px+"px"; }catch(e){} }

      g.fillStyle="#050505"; g.fillRect(0,0,W,H);
      var glow=g.createRadialGradient(W/2,0,80,W/2,0,850);
      glow.addColorStop(0,"rgba(196,164,107,0.10)"); glow.addColorStop(1,"rgba(196,164,107,0)");
      g.fillStyle=glow; g.fillRect(0,0,W,850);
      g.strokeStyle="rgba(196,164,107,0.35)"; g.lineWidth=2; roundRect(g,22,22,W-44,H-44,30); g.stroke();

      // ── шапка (всегда на английском, независимо от языка сайта) ──
      g.textAlign="left"; g.textBaseline="alphabetic"; g.font="bold 58px Georgia,serif"; ls(4);
      var bw=g.measureText("FACERATE").width, pw=74, gp=22, sx=(W-(pw+gp+bw))/2;
      drawBrandPill(g, sx+pw/2, 88, pw, 32);
      var bg=g.createLinearGradient(0,58,0,108); bg.addColorStop(0,"#f4ead2"); bg.addColorStop(1,"#cbb789");
      g.fillStyle=bg; g.fillText("FACERATE", sx+pw+gp, 106); ls(0);
      g.textAlign="center"; g.font="24px Georgia,serif"; ls(9); g.fillStyle=GOLD;
      g.fillText("WHO MOGGS?", W/2, 152); ls(0);

      var winA = res.winner === "A";

      // ── два портрета ──
      var cw=396, ch=486, gap=76, y=196;
      var xA=(W-cw*2-gap)/2, xB=xA+cw+gap;
      var eyeA=drawFaceCell(g, A, xA, y, cw, ch);
      var eyeB=drawFaceCell(g, B, xB, y, cw, ch);
      [[xA,winA],[xB,!winA]].forEach(function(k){
        g.lineWidth = k[1] ? 3 : 2;
        g.strokeStyle = k[1] ? GOLD_HI : "rgba(120,120,120,0.45)";
        roundRect(g,k[0],y,cw,ch,20); g.stroke();
      });
      [["A",xA],["B",xB]].forEach(function(k){
        g.fillStyle="rgba(0,0,0,0.72)"; roundRect(g,k[1]+16,y+16,52,44,10); g.fill();
        g.strokeStyle="rgba(196,164,107,.45)"; g.lineWidth=1; roundRect(g,k[1]+16,y+16,52,44,10); g.stroke();
        g.fillStyle=GOLD_HI; g.font="27px Georgia,serif"; g.textAlign="center";
        g.fillText(k[0], k[1]+42, y+47);
      });
      // MOGGED — по линии глаз проигравшего, всегда на английском
      var tieBar = Math.abs(res.a - res.b) < 0.05;
      if (!tieBar) {
        var loserX = winA ? xB : xA, loserEyeY = winA ? eyeB : eyeA;
        var barH=56, barPad=24;
        g.fillStyle="#000"; g.fillRect(loserX+barPad, loserEyeY-barH/2, cw-barPad*2, barH);
        g.fillStyle="#ff2d2d"; g.font="bold 34px Georgia,serif"; g.textAlign="center"; ls(4);
        g.fillText("MOGGED", loserX+cw/2, loserEyeY+12); ls(0);
      }

      // VS в круге между портретами
      var vsY = y + ch/2;
      g.save();
      g.fillStyle="#050505"; g.beginPath(); g.arc(W/2, vsY, 38, 0, Math.PI*2); g.fill();
      g.shadowColor="rgba(232,207,150,.5)"; g.shadowBlur=18;
      g.strokeStyle=GOLD; g.lineWidth=1.4; g.beginPath(); g.arc(W/2, vsY, 38, 0, Math.PI*2); g.stroke();
      g.restore();
      g.fillStyle=GOLD_HI; g.font="italic 34px Georgia,serif"; g.textAlign="center";
      g.fillText("vs", W/2, vsY+12);

      // ── баллы под портретами ──
      var scoreY = y + ch + 92;
      [[xA,res.a,winA],[xB,res.b,!winA]].forEach(function(k){
        g.textAlign="center"; g.font="300 92px Georgia,serif";
        g.fillStyle = k[2] ? GOLD_HI : "#9a9084";
        g.fillText(Number(k[1]).toFixed(1), k[0]+cw/2, scoreY);
      });

      // ── черты: панель с иконками, по одной строке ──
      // Иконки идут по кругу из общего набора: у сравнения нет привязки черты
      // к категории, важен только ритм списка.
      var ICON_CYCLE = ["sym","eyes","jaw","midface","lips","hair","skin","nose"];
      var trY = scoreY + 34, trH = 208;
      [[xA,res.traitsA,winA],[xB,res.traitsB,!winA]].forEach(function(k){
        cmpPanel(g, k[0], trY, cw, trH);
        var list = (k[1]||[]).slice(0,5);
        g.textAlign="left"; g.textBaseline="middle";
        list.forEach(function(tr,i){
          var ry = trY + 34 + i*36;
          drawCatIcon(g, ICON_CYCLE[i % ICON_CYCLE.length], k[0]+40, ry, 30,
                      k[2] ? GOLD : "#6f695e");
          g.font="23px Georgia,serif";
          g.fillStyle = k[2] ? "#d8c9a3" : "#8a8378";
          var line = tr;
          while (g.measureText(line).width > cw-96 && line.length > 4) line = line.slice(0,-2);
          if (line !== tr) line += "…";
          g.fillText(line, k[0]+66, ry);
        });
        g.textBaseline="alphabetic";
      });

      // ── вердикт ──
      var vY = trY + trH + 34, vH = 300;
      cmpPanel(g, 60, vY, W-120, vH);
      g.textAlign="center";
      g.font="20px Georgia,serif"; ls(8); g.fillStyle=GOLD;
      g.fillText("VERDICT", W/2, vY+44); ls(0);
      // Если баллы совпали до десятой, «A MOGS B» звучит абсурдно рядом с двумя
      // одинаковыми числами. Показываем ничью — это честнее, чем назначать победителя.
      var tie = Math.abs(res.a - res.b) < 0.05;
      var winLabel = tie ? "DEAD EVEN" : (res.winner + " MOGS " + (winA ? "B" : "A"));
      g.font="bold 66px Georgia,serif"; ls(3);
      var vg=g.createLinearGradient(0,vY+56,0,vY+112);
      vg.addColorStop(0,"#f4ead2"); vg.addColorStop(1,"#b3924f");
      g.fillStyle=vg; g.fillText(winLabel, W/2, vY+110); ls(0);
      g.font="27px Georgia,serif"; g.fillStyle="#bdb3a2";
      wrapText(g, res.verdict, W/2, vY+164, W-220, 38, 4);

      // ── разбор по категориям ──
      if (res.cats && res.cats.length){
        var CAT_ICON_ORDER = ["sym","eyes","midface","jaw","nose","lips","skin","hair"];
        var rows = res.cats.slice(0,8);
        var rowH = 56, bY = vY + vH + 34, bH = 66 + rows.length*rowH;
        cmpPanel(g, 60, bY, W-120, bH);
        g.textAlign="center"; g.font="20px Georgia,serif"; ls(8); g.fillStyle=GOLD;
        g.fillText("BREAKDOWN", W/2, bY+42); ls(0);
        rows.forEach(function(cat,i){
          var ry = bY + 92 + i*rowH;
          var aWins = cat.a >= cat.b;
          drawCatIcon(g, CAT_ICON_ORDER[i] || "sym", 128, ry-8, 30, GOLD);
          g.textAlign="left"; g.font="28px Georgia,serif";
          g.fillStyle = aWins ? WIN : LOSE;
          g.fillText(cat.a.toFixed(1), 176, ry);
          g.textAlign="right"; g.fillStyle = aWins ? LOSE : WIN;
          g.fillText(cat.b.toFixed(1), W-128, ry);
          g.textAlign="center"; g.font="23px Georgia,serif"; g.fillStyle="#a49a8c";
          g.fillText(cat.label, W/2, ry);
          if (i < rows.length-1){
            g.strokeStyle="rgba(196,164,107,0.10)"; g.lineWidth=1;
            g.beginPath(); g.moveTo(150, ry+20); g.lineTo(W-150, ry+20); g.stroke();
          }
        });
      }

      // ── футер ──
      g.textAlign="center"; g.font="40px Georgia,serif"; ls(3);
      var fg=g.createLinearGradient(0,H-92,0,H-52);
      fg.addColorStop(0,"#eddcab"); fg.addColorStop(1,"#b3924f");
      g.fillStyle=fg; g.fillText("facerate.ru", W/2, H-58); ls(0);

      resolve();
    });
  }

  function wrapText(g, text, cx, y, maxW, lh, maxLines){
    var words=(text||"").split(" "), line="", lines=[];
    for (var i=0;i<words.length;i++){
      var test=line?line+" "+words[i]:words[i];
      if (g.measureText(test).width>maxW && line){ lines.push(line); line=words[i]; } else line=test;
    }
    if (line) lines.push(line);
    lines.slice(0, maxLines || 3).forEach(function(l,i){ g.fillText(l, cx, y+i*lh); });
  }

  function shareBlob(){ return new Promise(function(res){ $("cmpCanvas").toBlob(function(b){ res(b); }, "image/png"); }); }

  // ── wiring ──
  document.addEventListener("DOMContentLoaded", function(){
    var tile=$("menuCompareBtn"); if(tile) tile.addEventListener("click", function(){ window.fmOpenCompare(); });
    $("cmpBackBtn").addEventListener("click", backToMenuFromCompare);
    $("cmpAgainBtn").addEventListener("click", function(){ A=null;B=null; $("cmpImgA").src=""; $("cmpImgB").src="";
      $("cmpThumbA").classList.add("hidden"); $("cmpPhA").classList.remove("hidden");
      $("cmpThumbB").classList.add("hidden"); $("cmpPhB").classList.remove("hidden");
      $("cmpRunBtn").classList.add("hidden"); $("cmpCost").classList.add("hidden"); cmpErr(""); showSetup(); });
    $("cmpSlotA").addEventListener("click", function(){ if(!A) $("cmpInputA").click(); });
    $("cmpSlotB").addEventListener("click", function(){ if(!B) $("cmpInputB").click(); });
    $("cmpInputA").addEventListener("change", function(e){ if(e.target.files[0]) loadInto("A", e.target.files[0]); });
    $("cmpInputB").addEventListener("change", function(e){ if(e.target.files[0]) loadInto("B", e.target.files[0]); });
    $("cmpRunBtn").addEventListener("click", runCompare);
    $("cmpShareBtn").addEventListener("click", async function(){
      var blob=await shareBlob(); var file=new File([blob],"facerate-mogs.png",{type:"image/png"});
      if (navigator.canShare && navigator.canShare({files:[file]})){ try{ await navigator.share({files:[file], text:t("cmpShareText")}); return; }catch(e){} }
      var url=URL.createObjectURL(blob); var a=document.createElement("a"); a.href=url; a.download="facerate-mogs.png"; a.click(); URL.revokeObjectURL(url);
    });
    $("cmpTgBtn").addEventListener("click", async function(b){
      var btn=this, acc=getAccount(); if(!acc){ backToUploadTop(); return; }
      btn.disabled=true; btn.textContent=t("tgCardSending");
      var blob=await shareBlob(); var fr=new FileReader();
      fr.onload=function(){
        fetch(WORKER_URL+"/sendcard",{method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({token:acc.token, image:String(fr.result).split(",")[1]})})
        .then(function(r){return r.json();}).then(function(d){ btn.disabled=false; btn.textContent=d.ok?t("tgCardOk"):t("tgCardErr"); setTimeout(function(){btn.textContent=t("tgCard");},3500); })
        .catch(function(){ btn.disabled=false; btn.textContent=t("tgCardErr"); });
      };
      fr.readAsDataURL(blob);
    });
  });
})();


/* ════════════ ВЕДЕНИЕ ════════════ */
/* ═══════════════════════════════════════════════════════════════
   FaceRate · Ведение — фронтенд
   ---------------------------------------------------------------
   Дописать в конец app.js. Данные приходят из POST /progress,
   замер уходит обычным POST / с флагом measure:true.
   Фото нигде не сохраняются: ни на сервере, ни в браузере.
   ═══════════════════════════════════════════════════════════════ */

// ─── состояние раздела ───
let PG = null;              // ответ /progress
let POINTS = [];            // [{t, overall, cats, quality}]

// Общий балл замера — PSL 0-8 (у новых точек scale: 8). Замеры до 14.09.2026 ставили
// общий балл из 10: переводим их, иначе график покажет обвал на целый балл, которого
// не было. Формула проходит через якоря прежней шкалы: 5.3→4.3, 6.2→4.9, 7.1→5.5, 8.2→6.2.
// ponytail: линейная подгонка по якорям, точнее не сделать — старые фото не хранятся.
function measureOverallPsl(p) {
  if (typeof p.overall !== 'number') return p.overall;
  // Замеры до 14.09.2026 ставили балл из 10 — переводим через якоря прежней шкалы.
  var psl = p.scale === 8 ? p.overall : 0.66 * p.overall + 0.8;
  // Наклон шкалы менялся дважды. Точка помнит свой в поле sl; у старых его нет:
  // без v — наклон 1.0, v: 2 без sl — наклон 0.64. Приводим к текущему, иначе на
  // графике будет ступенька там, где лицо не менялось.
  var was = typeof p.sl === 'number' ? p.sl : (p.v === 2 ? 0.64 : 1.0);
  psl = PSL_MID + (psl - PSL_MID) * (PSL_SLOPE / was);
  return Math.round(psl * 10) / 10;
}
let CATS_HIST = {};         // {название: [баллы по замерам]}
let CURRENT_WEEK = 1;
let pgLoaded = false;

const CAT_RU = {
  'СИММЕТРИЯ': 'Симметрия', 'ГЛАЗА_CANTHAL_TILT': 'Глаза',
  'МИДФЕЙС_MAXILLA': 'Мидфейс', 'ДЖОУЛАЙН_MANDIBLE': 'Джоулайн',
  'НОС_NOSE': 'Нос', 'ГУБЫ_СКУЛЫ': 'Губы/скулы',
  'КОЖА': 'Кожа', 'ГРУМИНГ_STYLE': 'Груминг',
};

const PARAMS = [
  { k:'СИММЕТРИЯ', n:'Симметрия', v:7.1, prev:7.0,
    what:'Насколько совпадают половины лица. Считается по 478 точкам, которые ставит анализатор.',
    ctrl:'Частично. Костная асимметрия не меняется, но заметная часть перекоса - это отёк, привычка спать на одном боку и наклон головы.',
    todo:['Спать на спине - сон лицом в подушку годами усиливает асимметрию','Убрать соль и алкоголь: односторонний отёк читается как перекос','Проверить осанку и положение головы за компьютером'] },
  { k:'ГЛАЗА_CANTHAL_TILT', n:'Глаза · canthal tilt', v:6.4, prev:6.0,
    what:'Наклон линии от внутреннего угла глаза к внешнему. Положительный наклон считается более эстетичным.',
    ctrl:'Сам наклон - генетика. Но восприятие взгляда сильно зависит от отёка, тёмных кругов и формы бровей.',
    todo:['7–9 часов сна: недосып даёт отёк верхнего века и «падающий» взгляд','Брови: убрать монобровь, не истончать сверху','Тёмные круги - сначала понять причину (глава 02 гайда)'] },
  { k:'МИДФЕЙС_MAXILLA', n:'Мидфейс · maxilla', v:5.9, prev:5.9,
    what:'Длина средней трети лица относительно ширины. Короткий мидфейс воспринимается лучше.',
    ctrl:'Почти нет - это кость. Визуально работает только через объём волос и процент жира.',
    todo:['Не гнаться за этим параметром - он самый «генетический» из восьми','Стрижка с объёмом сверху зрительно укорачивает среднюю треть','Снижение жира делает скулы читаемыми, и мидфейс воспринимается компактнее'] },
  { k:'ДЖОУЛАЙН_MANDIBLE', n:'Джоулайн · mandible', v:6.2, prev:5.5,
    what:'Читаемость линии челюсти и угла нижней челюсти.',
    ctrl:'Высоко. Сам угол - кость, но видимость челюсти почти целиком определяется жиром, отёком и осанкой.',
    todo:['Дефицит 300–500 ккал и белок 1.6–2 г/кг - главный рычаг','Убрать алкоголь: эффект на отёк виден за 3–5 дней','Chin tuck и монитор на уровне глаз','Жвачка и тренажёры - не делать, они расширяют низ лица'] },
  { k:'НОС_NOSE', n:'Нос', v:6.0, prev:6.1,
    what:'Пропорции носа относительно остального лица.',
    ctrl:'Без хирурга - нет. Но на фото параметр очень чувствителен к оптике.',
    todo:['Снимать основной камерой с 1.5–2 м - селфи увеличивает нос','Поворот на 15–30° вместо строгого анфаса','Если балл скачет между замерами - почти всегда дело в ракурсе'] },
  { k:'ГУБЫ_СКУЛЫ', n:'Губы и скулы', v:6.6, prev:6.4,
    what:'Наполненность губ и выраженность скуловой области.',
    ctrl:'Частично: сухость губ и отёк скул управляемы, форма - нет.',
    todo:['Бальзам для губ - потрескавшиеся губы это минус балл за неухоженность','Скулы проявляются при снижении жира, отдельно их «накачать» нельзя'] },
  { k:'КОЖА', n:'Кожа', v:6.8, prev:5.9,
    what:'Текстура, ровность тона, воспаления, постакне.',
    ctrl:'Максимально. Самый быстро меняющийся параметр из восьми.',
    todo:['Очищение → увлажнение → SPF каждое утро','Один актив за раз, оценивать не раньше месяца','Кистозное акне и рубцы - к дерматологу, дома не решается'] },
  { k:'ГРУМИНГ_STYLE', n:'Груминг и стиль', v:7.0, prev:6.2,
    what:'Стрижка, борода, брови, общая ухоженность и подача.',
    ctrl:'Полностью. Самая быстрая отдача во всём гайде.',
    todo:['Стрижка под форму лица, с референсами - не «как обычно»','Триммер: нос, уши, шея - раз в 2 недели','Одежда по размеру важнее бренда'] },
];

const WEEKS = [
  { n:1,  t:'Сон и вода', task:'Фиксированное время отбоя, 7–9 часов, 2–2.5 л воды равномерно за день.', why:'Отёк - самое быстрое, что можно убрать. Эффект виден за 3–5 дней.', check:'Пять ночей подряд лёг в одно и то же время (±30 мин).', tip:'У тебя отмечена отёчность верхнего века - начни именно с этого, эффект на балл за глаза будет заметнее всего.', ch:'04', cht:'Сон, вода, соль, алкоголь', pg:'10' },
  { n:2,  t:'Кожа: базовая рутина', task:'Очищение утром и вечером, увлажнение, SPF 30+ каждое утро. Активы пока не трогаем.', why:'Без базы активы не работают, а с сожжённым барьером кожа выглядит хуже, чем до начала.', check:'SPF нанесён 7 дней из 7.', tip:'В анализе отмечены расширенные поры в T-зоне - тебе подойдёт гель-крем, а не плотный крем.', ch:'02', cht:'Кожа: фундамент всего', pg:'5' },
  { n:3,  t:'Питание', task:'Посчитать норму калорий, выставить дефицит 300–500 ккал, белок 1.6–2 г/кг. Убрать алкоголь.', why:'Процент жира - главный рычаг для челюсти и скул.', check:'Взвесился в один и тот же день недели, утром.', tip:'Джоулайн - твой самый управляемый параметр из низких. Именно эта неделя даст по нему больше всего.', ch:'03', cht:'Процент жира и лицо', pg:'8' },
  { n:4,  t:'Груминг', task:'Стрижка у хорошего мастера с 3–4 референсами. Брови. Триммер. Записаться на гигиену к стоматологу.', why:'Самая быстрая отдача: восприятие меняется за один визит.', check:'Стрижка сделана, референсы показаны мастеру.', tip:'Форма лица определена как ромб - проси объём на лбу и у подбородка, но не на уровне скул.', ch:'05', cht:'Груминг: волосы, борода, брови', pg:'11' },
  { n:5,  t:'Первый актив', task:'Ниацинамид или ретинол 2 раза в неделю, только на ночь. Наблюдать 2–3 недели.', why:'Кожа обновляется за 28 дней, раньше оценивать бессмысленно.', check:'Ни одного вечера с двумя активами сразу.', tip:'При твоём постакне азелаиновая кислота даст больше, чем ретинол на старте.', ch:'02', cht:'Кожа: активы', pg:'7' },
  { n:6,  t:'Силовые', task:'3 тренировки в неделю с акцентом на плечи и спину. Плюс 8–10 тыс. шагов ежедневно.', why:'Сохраняет мышцы в дефиците и расширяет силуэт.', check:'3 тренировки и средние 8 тыс. шагов за неделю.', tip:'', ch:'08', cht:'Тело и одежда', pg:'15' },
  { n:7,  t:'Осанка', task:'Chin tuck ежедневно, растяжка грудных, монитор на уровень глаз.', why:'Поза вперёд головой прячет челюсть и укорачивает шею.', check:'Chin tuck 3 подхода в день, 5 дней из 7.', tip:'У тебя отмечен небольшой наклон головы вправо - он даёт часть штрафа за симметрию.', ch:'07', cht:'Осанка, шея, линия челюсти', pg:'14' },
  { n:8,  t:'Контрольная точка', task:'Повторить фото в тех же условиях, сделать замер и сравнить с днём 0.', why:'Здесь обычно кажется, что ничего не изменилось - а фото показывает обратное.', check:'Замер сделан, сравнение открыто.', weak:true, tip:'Джоулайн у тебя сейчас самый низкий параметр - 5.2. Держи дефицит 400 ккал, жир на щеках прячет угол челюсти.', ch:'09', cht:'Фотогеничность', pg:'16' },
  { n:9,  t:'Гардероб', task:'Разбор шкафа: убрать всё не по размеру. Собрать базу из 8–10 однотонных вещей.', why:'Посадка вещей влияет на общее впечатление сильнее большинства деталей лица.', check:'В шкафу не осталось вещей не по размеру.', tip:'', ch:'08', cht:'Тело и одежда', pg:'15' },
  { n:10, t:'Второй актив', task:'Если кожа приняла первый - добавить кислоту в другие дни. При раздражении - откатиться.', why:'Наслаивать активы можно только по одному и только на спокойной коже.', check:'Нет покраснения и шелушения третий день подряд.', tip:'', ch:'02', cht:'Кожа: активы', pg:'7' },
  { n:11, t:'Фото-навык', task:'Отработать ракурсы из главы 09. Найти рабочий угол и свет. Обновить аватарки.', why:'Половина «плохой внешности на фото» - это оптика и свет.', check:'Есть серия из 20+ кадров, выбран рабочий ракурс.', tip:'Балл за нос у тебя скачет между замерами - почти наверняка это дистанция съёмки.', ch:'09', cht:'Фотогеничность', pg:'16' },
  { n:12, t:'Долгосрочное', task:'Консультация ортодонта при вопросах к прикусу. Дерматолог, если акне не ушло.', why:'Через 90 дней есть режим, в который такие истории встраиваются.', check:'Записан хотя бы на одну консультацию.', tip:'', ch:'06', cht:'Зубы и улыбка', pg:'13' },
  { n:13, t:'Финальный замер', task:'Фото в тех же условиях, вес, замер. Сравнение всех трёх точек.', why:'Сравнение с собой в день 0 - единственная честная метрика.', check:'Три точки сравнены, решение по второму циклу принято.', tip:'', ch:'12', cht:'План на 90 дней', pg:'20' },
];

const CHAPTERS = [
  ['01','Словарь луксмаксера','PSL, mogging, canthal tilt, fWHR'],
  ['02','Кожа: фундамент всего','Рутина из 4 шагов'],
  ['03','Процент жира и лицо','Главный рычаг софтмаксинга'],
  ['04','Сон, вода, соль, алкоголь','Отёчность - главный вор внешности'],
  ['05','Груминг','Волосы, борода, брови'],
  ['06','Зубы и улыбка','Недооценённый параметр'],
  ['07','Осанка, шея, челюсть','Что работает, а что фольклор'],
  ['08','Тело и одежда','Плечи, посадка, силуэт'],
  ['09','Фотогеничность','Почему селфи врут'],
  ['10','Мифы и опасные практики','Мьюинг, bone smashing, жвачка'],
  ['11','Методы из TikTok','Тейп, йохимбин, тэллоу, мочегонки'],
  ['12','План на 90 дней','Понедельная разбивка'],
  ['13','Чек-листы и трекер','Ежедневный и еженедельный'],
  ['14','На чём это основано','Исследования и позиции организаций'],
];

/* ═══════════ ГРАФИК ═══════════ */
const DAY = 864e5;
const fmtD = iso => { const d = new Date(iso); return String(d.getDate()).padStart(2,'0') + '.' + String(d.getMonth()+1).padStart(2,'0'); };
const MON = ['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'];
const fmtLong = iso => { const d = new Date(iso); return d.getDate() + ' ' + MON[d.getMonth()]; };
let chartCat = null;
let shareA = 0, shareB = 0;
let confirmed = false;
const shotImg = [null, null];
const GOLD = '#c4a46b', GOLD_HI = '#e8d4a0', BG = '#0a0a0a';

function drawChart(){
  const host = document.getElementById('chart');
  const W = host.clientWidth || 700, H = 210;
  const padL = 36, padR = 18, padT = 26, padB = 34;

  const series = chartCat ? CATS_HIST[chartCat] : POINTS.map(p => p.overall);
  const t0 = new Date(POINTS[0].t).getTime();
  const tN = new Date(POINTS[POINTS.length-1].t).getTime();
  const span = Math.max(1, tN - t0);

  const vals = series.slice();
  let lo = Math.floor(Math.min(...vals) * 2) / 2 - .5;
  let hi = Math.ceil(Math.max(...vals) * 2) / 2 + .5;
  if (hi - lo < 1.5) { hi = lo + 1.5; }

  // Если все замеры пришлись на один день, раскладке по времени не за что
  // зацепиться: точки схлопываются в одну, а подписи дат печатаются друг
  // на друге («08.0808.08»). В этом случае разносим точки по порядку.
  const sameDay = (tN - t0) < DAY;
  const x = i => sameDay
    ? padL + (POINTS.length < 2 ? .5 : i / (POINTS.length - 1)) * (W - padL - padR)
    : padL + (new Date(POINTS[i].t).getTime() - t0) / span * (W - padL - padR);
  const y = v => padT + (hi - v) / (hi - lo) * (H - padT - padB);

  // горизонтальные линии сетки
  let grid = '';
  for (let v = Math.ceil(lo*2)/2; v <= hi; v += .5){
    const isInt = Math.abs(v - Math.round(v)) < .01;
    grid += `<line class="grid" x1="${padL}" y1="${y(v).toFixed(1)}" x2="${W-padR}" y2="${y(v).toFixed(1)}"${isInt?'':' opacity=".45"'}/>`;
    if (isInt) grid += `<text class="lbl" x="4" y="${(y(v)+3.5).toFixed(1)}">${v}</text>`;
  }

  const pts = series.map((v,i) => [x(i), y(v)]);
  const d = pts.map((p,i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const area = d + ` L${pts[pts.length-1][0].toFixed(1)} ${H-padB} L${pts[0][0].toFixed(1)} ${H-padB} Z`;

  // подписи дат: первую и последнюю всегда, промежуточные - если не наезжают
  let marks = '', lastLabelX = -999, lastLabelTxt = '';
  pts.forEach((p,i) => {
    const P = POINTS[i], diff = P.q !== 'СОПОСТАВИМО';
    marks += `<circle class="dot${diff?' warn':''}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4.5" style="animation-delay:${(1+i*.12).toFixed(2)}s"><title>${fmtLong(P.t)} - ${series[i].toFixed(1)}${P.note?' · '+P.note:''}</title></circle>`;
    marks += `<text class="val" x="${p[0].toFixed(1)}" y="${(p[1]-13).toFixed(1)}" text-anchor="middle">${series[i].toFixed(1)}</text>`;
    const txt = fmtD(P.t);
    const room = i === 0 || p[0] - lastLabelX > 62;
    if (txt !== lastLabelTxt && (room || i === pts.length-1)){
      const anch = i === 0 ? 'start' : i === pts.length-1 ? 'end' : 'middle';
      marks += `<text class="lbl" x="${p[0].toFixed(1)}" y="${H-14}" text-anchor="${anch}">${txt}</text>`;
      lastLabelX = p[0]; lastLabelTxt = txt;
    }
  });

  const totalDays = Math.round((tN - t0) / DAY);

  host.innerHTML =
    `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">
       <defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1">
         <stop offset="0%" stop-color="#c4a46b" stop-opacity=".22"/>
         <stop offset="100%" stop-color="#c4a46b" stop-opacity="0"/>
       </linearGradient></defs>
       ${grid}
       <path class="area" d="${area}"/>
       <path class="ln" d="${d}" style="--len:${(W*1.8).toFixed(0)}"/>
       ${marks}
     </svg>`;

  const dl = series[series.length-1] - series[0];
  document.getElementById('mCount').textContent = POINTS.length;
  document.getElementById('mDelta').textContent = (dl >= 0 ? '+' : '') + dl.toFixed(1);
  document.getElementById('mSpan').textContent = totalDays + ' дн.';
}

function roundRect(c, x, y, w, h, r){
  c.beginPath();
  c.moveTo(x+r, y); c.arcTo(x+w, y, x+w, y+h, r); c.arcTo(x+w, y+h, x, y+h, r);
  c.arcTo(x, y+h, x, y, r); c.arcTo(x, y, x+w, y, r); c.closePath();
}

function drawPhoto(c, img, x, y, w, h){
  c.save(); roundRect(c, x, y, w, h, 20); c.clip();
  if (img && img.complete && img.naturalWidth){
    const s = Math.max(w/img.naturalWidth, h/img.naturalHeight);
    const dw = img.naturalWidth*s, dh = img.naturalHeight*s;
    c.drawImage(img, x+(w-dw)/2, y+(h-dh)/2, dw, dh);
  } else {
    const g = c.createLinearGradient(x, y, x, y+h);
    g.addColorStop(0, '#1a1a1a'); g.addColorStop(1, '#101010');
    c.fillStyle = g; c.fillRect(x, y, w, h);
    c.fillStyle = 'rgba(196,164,107,.35)';
    c.font = '300 26px "Cormorant Garamond", serif';
    c.textAlign = 'center';
    c.fillText('фото', x+w/2, y+h/2);
  }
  c.restore();
  c.strokeStyle = 'rgba(196,164,107,.45)'; c.lineWidth = 2;
  roundRect(c, x, y, w, h, 20); c.stroke();
}

function buildShare(){
  const cv = document.getElementById('shareCanvas');
  const c = cv.getContext('2d');
  const W = cv.width, H = cv.height;

  const A = POINTS[shareA], B = POINTS[shareB];
  const dl = +(B.overall - A.overall).toFixed(1);
  const days = Math.round((new Date(B.t) - new Date(A.t)) / DAY);

  c.fillStyle = BG; c.fillRect(0, 0, W, H);

  // рамка
  c.strokeStyle = 'rgba(196,164,107,.5)'; c.lineWidth = 3;
  roundRect(c, 26, 26, W-52, H-52, 28); c.stroke();

  // шапка
  c.textAlign = 'center';
  c.fillStyle = GOLD; c.font = '400 24px -apple-system, sans-serif';
  c.letterSpacing = '10px';
  c.fillText('F A C E R A T E', W/2, 104);
  c.letterSpacing = '0px';

  c.fillStyle = '#f0ece6'; c.font = '300 62px "Cormorant Garamond", serif';
  c.fillText(days + ' дней', W/2, 190);

  // фото
  const pw = 438, ph = 632, gap = 40;
  const x0 = (W - pw*2 - gap)/2, y0 = 250;
  drawPhoto(c, shotImg[0], x0, y0, pw, ph);
  drawPhoto(c, shotImg[1], x0+pw+gap, y0, pw, ph);

  // разделитель-ромб
  c.save(); c.translate(W/2, y0+ph/2); c.rotate(Math.PI/4);
  c.strokeStyle = GOLD; c.lineWidth = 2; c.strokeRect(-11, -11, 22, 22); c.restore();

  // подписи под фото
  const cap = (cx, p, label) => {
    c.fillStyle = 'rgba(255,255,255,.42)'; c.font = '400 20px -apple-system, sans-serif';
    c.letterSpacing = '4px';
    c.fillText(label.toUpperCase(), cx, y0+ph+48);
    c.letterSpacing = '0px';
    c.fillStyle = GOLD_HI; c.font = '300 54px "Cormorant Garamond", serif';
    c.fillText(p.overall.toFixed(1), cx, y0+ph+112);
    c.fillStyle = 'rgba(255,255,255,.36)'; c.font = '400 21px -apple-system, sans-serif';
    c.fillText(fmtLong(p.t), cx, y0+ph+146);
  };
  cap(x0+pw/2, A, 'было');
  cap(x0+pw+gap+pw/2, B, 'стало');

  // дельта
  const dy = y0+ph+232;
  const txt = (dl > 0 ? '+' : '') + dl.toFixed(1);
  c.font = '300 96px "Cormorant Garamond", serif';
  const tw = c.measureText(txt).width;
  c.fillStyle = 'rgba(196,164,107,.09)';
  roundRect(c, W/2-tw/2-52, dy-74, tw+104, 108, 54); c.fill();
  c.strokeStyle = 'rgba(196,164,107,.4)'; c.lineWidth = 2;
  roundRect(c, W/2-tw/2-52, dy-74, tw+104, 108, 54); c.stroke();
  c.fillStyle = dl >= 0 ? GOLD_HI : '#d98d7a';
  c.fillText(txt, W/2, dy);

  c.fillStyle = 'rgba(255,255,255,.4)'; c.font = '400 22px -apple-system, sans-serif';
  c.letterSpacing = '5px';
  c.fillText(Math.abs(dl) === 1 ? 'БАЛЛ' : 'БАЛЛА', W/2, dy+52);
  c.letterSpacing = '0px';

  // низ
  c.strokeStyle = 'rgba(196,164,107,.3)'; c.lineWidth = 1;
  c.beginPath(); c.moveTo(W/2-70, H-136); c.lineTo(W/2+70, H-136); c.stroke();
  c.fillStyle = GOLD; c.font = '400 25px -apple-system, sans-serif';
  c.letterSpacing = '4px';
  c.fillText('facerate.ru', W/2, H-88);
  c.letterSpacing = '0px';
  c.fillStyle = 'rgba(255,255,255,.28)'; c.font = '400 19px -apple-system, sans-serif';
  c.fillText('AI-анализ внешности по фото', W/2, H-56);

  document.getElementById('sharePrev').src = cv.toDataURL('image/png');
}

function renderPick(){
  const opts = POINTS.map((p,i) => `<option value="${i}">${fmtLong(p.t)} · ${p.overall.toFixed(1)}</option>`).join('');
  document.getElementById('pickRow').innerHTML =
    `<select class="chip" id="selA" onchange="shareA=+this.value;buildShare()">${opts}</select>
     <select class="chip" id="selB" onchange="shareB=+this.value;buildShare()">${opts}</select>`;
  document.getElementById('selA').value = shareA;
  document.getElementById('selB').value = shareB;
}

function downloadShare(){
  const a = document.createElement('a');
  a.download = 'facerate-progress.png';
  a.href = document.getElementById('shareCanvas').toDataURL('image/png');
  a.click();
}

function renderChips(){
  const host = document.getElementById('chips');
  const names = ['Общий балл', ...Object.keys(CATS_HIST)];
  host.innerHTML = names.map(n =>
    `<button class="chip${(chartCat===null&&n==='Общий балл')||chartCat===n?' on':''}" data-c="${n}">${n}</button>`
  ).join('');
}

function renderParams(){
  document.getElementById('params').innerHTML = PARAMS.map((p,i) => {
    // До первого замера баллов ещё нет — а это состояние КАЖДОГО нового покупателя.
    // Раньше здесь падало на p.v.toFixed(), и исключение убивало все следующие
    // отрисовки: вкладки «Параметры», «План» и «Гайд» оставались пустыми.
    const has = typeof p.v === 'number';
    const hasPrev = typeof p.prev === 'number';
    const d = has && hasPrev ? +(p.v - p.prev).toFixed(1) : null;
    const cls = d === null ? 'same' : d > 0 ? 'up' : d < 0 ? 'down' : 'same';
    const sign = d === null ? '' : d > 0 ? '+' + d : d < 0 ? String(d) : '0';
    return `<details class="par" style="--i:${i}">
      <summary>
        <span class="pname">${p.n}</span>
        ${sign ? `<span class="delta ${cls}">${sign}</span>` : ''}
        <span class="pscore">${has ? p.v.toFixed(1) : '—'}</span>
        <span class="chev"></span>
      </summary>
      <div class="pbody">
        ${has ? `<div class="pbar"><i data-w="${p.v * 10}"></i></div>` : ''}
        <div class="psec"><h4>Что это</h4><p>${p.what}</p></div>
        <div class="psec"><h4>Насколько управляемо</h4><p>${p.ctrl}</p></div>
        <div class="psec"><h4>Что делать</h4><ul>${p.todo.map(t=>`<li>${t}</li>`).join('')}</ul></div>
      </div>
    </details>`;
  }).join('');

  document.querySelectorAll('.par').forEach(d => {
    d.addEventListener('toggle', () => {
      if (!d.open) return;
      const bar = d.querySelector('.pbar i');
      requestAnimationFrame(() => { bar.style.width = bar.dataset.w + '%'; });
    });
  });
}

function renderWeeks(){
  document.getElementById('weeks').innerHTML = WEEKS.map((w,i) => {
    const st = w.n < CURRENT_WEEK ? 'done' : w.n === CURRENT_WEEK ? 'now' : '';
    return `<details class="week ${st}" style="--i:${i}" ${w.n===CURRENT_WEEK?'open':''}>
      <summary>
        <span class="wnum">${w.n < CURRENT_WEEK ? '✓' : w.n}</span>
        <span class="wtitle">${w.t}</span>
        ${w.n===CURRENT_WEEK?'<span class="wtag">Сейчас</span>':''}
      </summary>
      <div class="wbody">
        <div class="wl">Задание</div><p>${w.task}</p>
        <div class="wl">Зачем</div><p>${w.why}</p>
        <div class="wl">Как понять, что сделано</div><p>${w.check}</p>
        <a class="chlink" href="#" data-n="${w.ch}"><span class="chn2">${w.ch}</span><span>Глава ${w.ch} «${w.cht}» &middot; стр. ${w.pg}</span></a>
        ${w.tip ? `<div class="tipbox"><div class="tl">${w.weak ? 'Твоё слабое место сейчас' : 'Лично тебе - из твоего анализа'}</div><p>${w.tip}</p></div>` : ''}
      </div>
    </details>`;
  }).join('');
}

function renderChapters(){
  document.getElementById('chapters').innerHTML = CHAPTERS.map(([n,t,s],i) =>
    `<div class="ch" data-n="${n}" style="--i:${i}"><span class="chn">${n}</span><span class="cht"><b>${t}</b><span>${s}</span></span></div>`
  ).join('');
}

function renderWeekNow(){
  const w = WEEKS[CURRENT_WEEK-1];
  const badge = document.getElementById('weekBadge');
  if (badge) badge.textContent = 'Неделя ' + CURRENT_WEEK;
  document.getElementById('weekNow').innerHTML =
    `<div class="wl" style="font-size:9.5px;letter-spacing:.22em;text-transform:uppercase;color:var(--accent);margin:0 0 5px">Задание</div>
     <p style="font-size:13.5px;color:#c4c0b9">${w.task}</p>
     <div class="wl" style="font-size:9.5px;letter-spacing:.22em;text-transform:uppercase;color:var(--accent);margin:12px 0 5px">Как понять, что сделано</div>
     <p style="font-size:13.5px;color:#c4c0b9">${w.check}</p>
     <a class="chlink" href="#" data-n="${w.ch}"><span class="chn2">${w.ch}</span><span>Глава ${w.ch} «${w.cht}» &middot; стр. ${w.pg}</span></a>
     ${w.tip?`<div class="tipbox"><div class="tl">Лично тебе - из твоего анализа</div><p>${w.tip}</p></div>`:''}`;
}

function moveInk(btn){
  const ink = document.getElementById('ink');
  ink.style.left = btn.offsetLeft + 'px';
  ink.style.width = btn.offsetWidth + 'px';
}

function toggleConfirm(e){
  e.preventDefault();
  confirmed = !confirmed;
  document.getElementById('confirm').classList.toggle('ok', confirmed);
  pgSyncGo();
}

function closeShot(){ document.getElementById('mask').classList.remove('on'); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeShot(); });

function doMeasure(){
  closeShot();
  const host = document.getElementById('dynHost');
  const rows = [
    ['Кожа', +0.9, 'меньше воспалений, тон ровнее'],
    ['Джоулайн', +0.7, 'линия челюсти читается заметно чётче'],
    ['Груминг', +0.8, 'стрижка и брови в порядке'],
    ['Глаза', +0.4, 'ушла отёчность верхнего века'],
    ['Нос', -0.1, 'скорее разница ракурса, чем реальное изменение'],
  ];
  host.innerHTML = `<div class="dyn">
    <h4>Динамика · сравнение с замером 32 дня назад</h4>
    ${rows.map((r,i) => {
      const cls = r[1] > 0 ? 'up' : r[1] < 0 ? 'down' : 'same';
      const sign = r[1] > 0 ? '+' + r[1] : r[1];
      return `<div class="dline" style="--i:${i}">
        <span class="delta ${cls}">${sign}</span>
        <span class="dn"><b style="font-weight:600">${r[0]}</b> - ${r[2]}</span>
      </div>`;
    }).join('')}
    <p style="margin-top:16px;font-size:13.5px;color:#c4c0b9">
      Основной сдвиг дала кожа и снижение отёка - это ровно те параметры, которые меняются первыми.
      Костная база не изменилась и не изменится, так что дальше рост будет медленнее.
      До следующего замера сосредоточься на дефиците калорий: джоулайн у тебя ещё не на потолке.
    </p>
    <p style="margin-top:12px;font-size:12px;color:#8a8a8a">
      Фото снято при том же свете, что и прошлое - сравнение корректное.
    </p>
  </div>`;
  host.scrollIntoView({ behavior:'smooth', block:'center' });
  document.getElementById('mNext').textContent = 'через 10 дн.';
}

function loadShot(input, slot){
  const f = input.files && input.files[0];
  if (!f) return;
  const url = URL.createObjectURL(f);
  const im = new Image();
  im.onload = () => { shotImg[slot] = im; URL.revokeObjectURL(url); buildShare(); };
  im.src = url;
  input.closest('.filebtn').classList.add('set');
}

/* ═══════════ ЗАГРУЗКА ═══════════ */

async function pgLoad(){
  const acc = getAccount();               // app.js:2047
  const tok = acc && acc.token;
  if (!tok) return pgShowProblem('auth');

  let d;
  try {
    const r = await fetch(WORKER_URL + '/progress', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tok }),
    });
    d = await r.json();
  } catch { return pgShowProblem('net'); }

  // tracking — платил, но гайд не брал: график и замер раз в 30 дней есть, плана и гайда нет.
  if (d.error) return pgShowProblem(d.error === 'auth' ? 'auth' : 'net');
  if (!d.guide && !d.tracking) return pgShowLocked(d.pack);

  PG = d;
  CURRENT_WEEK = d.week || 1;

  // Раскладываем замеры в форму, удобную графику.
  POINTS = (d.points || []).map((p) => ({
    t: new Date(p.t).toISOString().slice(0, 10),
    overall: measureOverallPsl(p), cats: p.cats || {}, q: p.quality || '',
  }));
  CATS_HIST = {};
  for (const [key, ru] of Object.entries(CAT_RU)) {
    const series = (d.points || []).map((p) => (p.cats || {})[key]);
    if (series.some((v) => typeof v === 'number')) CATS_HIST[ru] = series;
  }

  // Баллы последнего замера в справку по параметрам.
  const last = (d.points || [])[d.points.length - 1];
  const prev = (d.points || [])[d.points.length - 2];
  PARAMS.forEach((p) => {
    p.v = last?.cats?.[p.k];
    p.prev = prev?.cats?.[p.k];
  });

  pgShowUnlocked(!d.guide);
}

// Экран «купить план» показываем ТОЛЬКО когда сервер прямо сказал, что покупки нет.
// Раньше сюда же сваливались протухшая сессия, упавшая сеть и любая ошибка воркера —
// человек выходил из аккаунта, заходил обратно и видел предложение купить заново то,
// что у него уже куплено. Жалоба 19.10.2026.
function pgShowProblem(kind) {
  document.getElementById('pgLocked').hidden = false;
  document.getElementById('pgUnlocked').hidden = true;
  const box = document.getElementById('pgSoon');
  if (!box) return;
  box.className = 'pg-buy';
  box.innerHTML = '';
  const p = document.createElement('p');
  p.className = 'pg-buy-hint';
  p.textContent = kind === 'auth'
    ? 'Войди через Telegram вверху страницы — ведение привязано к аккаунту, покупка никуда не делась.'
    : 'Не удалось загрузить ведение. Покупка на месте — это связь с сервером.';
  box.appendChild(p);
  const b = document.createElement('button');
  b.className = 'btn'; b.type = 'button';
  b.textContent = kind === 'auth' ? 'Обновить' : 'Попробовать ещё раз';
  b.addEventListener('click', function(){ pgLoad(); });
  box.appendChild(b);
}

function pgShowLocked(pack){
  document.getElementById('pgLocked').hidden = false;
  document.getElementById('pgUnlocked').hidden = true;

  const box = document.getElementById('pgSoon');
  if (!box) return;
  box.className = 'pg-buy';
  box.innerHTML = '';

  // Человек пришёл сюда из блока потенциала, где видел свой разрыв между «сейчас» и
  // «достижимо». Повторяем его числа: иначе экран продаёт раздел сайта, а не то,
  // за чем кликнули. Без разбора в этой сессии строки просто нет.
  const pot = window._fmPotential;
  if (pot && typeof pot.now === 'number' && typeof pot.max === 'number') {
    const line = document.createElement('p');
    line.className = 'pg-buy-personal';
    line.innerHTML = 'По твоему разбору: внешний вид <b>' + pot.now.toFixed(1) +
      '</b> из 8, достижимо <b>' + pot.max.toFixed(1) + '</b> — это <b>+' +
      (pot.max - pot.now).toFixed(1) + '</b> без врача. План на 90 дней — про то, как их забрать.';
    box.appendChild(line);
  }

  // Счёт выставляется на Telegram-профиль, поэтому без входа покупать некуда.
  if (!getAccount()) {
    const hint = document.createElement('p');
    hint.className = 'pg-buy-hint';
    hint.textContent = 'Войди через Telegram вверху страницы - счёт придёт в бота.';
    box.appendChild(hint);
    return;
  }

  // Цены приходят из воркера (PACKS.guide, уже с персональной скидкой владельца PDF),
  // чтобы не разъезжались с ботом и со счётом. Кнопку «Посмотреть гайд» в апселле
  // зовут без аргумента — тогда берём цену из последнего ответа /progress или /status.
  // Прежний литерал 299₽/199⭐ в этом случае показывал цену, которой давно нет:
  // человек видел 299, а в счёт приходило 999.
  const p = pack || (PG && PG.pack) ||
    (_lastAccountStatus && _lastAccountStatus.packs && _lastAccountStatus.packs.guide) || {};
  const rub = p.lavaRub || p.rub, stars = p.stars;
  if (!rub || !stars) {
    const hint = document.createElement('p');
    hint.className = 'pg-buy-hint';
    hint.textContent = 'Цена не загрузилась. Обнови страницу — выставлять счёт наугад мы не будем.';
    box.appendChild(hint);
    return;
  }
  const tag = (cur, old, unit) =>
    (old && old > cur ? '<s>' + old + unit + '</s> ' : '') + cur + unit;

  const mk = (cls, label, method, packId) => {
    const b = document.createElement('button');
    b.className = cls;
    b.innerHTML = label;
    b.addEventListener('click', () => buyPack(packId || 'guide', b, method));
    box.appendChild(b);
    window.FRCheckout?.watch?.(b,packId||'guide');
    window.FRCheckout?.watch?.(b,packId||'guide',method);
  };

  // Две двери: PDF-гайд за 399 и гайд с ведением за 999. Без таблицы человек не видит,
  // за что доплачивает, и выбирает по цене — то есть всегда дешёвое. Цена PDF и цена
  // ведения ПОСЛЕ покупки PDF приходят из воркера (progressGet), а не считаются здесь:
  // иначе экран и счёт разойдутся на округлении скидки.
  const pdf = (PG && PG.gpdf) || (_lastAccountStatus && _lastAccountStatus.packs && _lastAccountStatus.packs.gpdf);
  const pdfRub = pdf && (pdf.lavaRub || pdf.rub);
  const ownsPdf = !!(PG && PG.gpdfOwned);
  const upRub = PG && PG.upgradeRub;
  if (pdfRub) {
    const cmp = document.createElement('table');
    cmp.className = 'pg-cmp';
    const yes = '<span class="pg-cmp-y">есть</span>', no = '<span class="pg-cmp-n">нет</span>';
    const rows = [
      ['Гайд, 25 страниц — PDF в боте', yes, yes],
      ['Полный разбор с восемью цифрами', '1 разбор', '5 анализов'],
      ['Замер и график динамики', 'раз в 30 дней', 'раз в 10 дней'],
      ['Веб-версия гайда здесь, на сайте', no, yes],
      ['План на 13 недель и задание недели от бота', no, yes],
      ['Разбор каждого параметра: что с ним делать', no, yes],
    ];
    cmp.innerHTML =
      '<thead><tr><th></th><th>PDF<i>' + (ownsPdf ? 'уже у тебя' : pdfRub + ' ₽') + '</i></th>' +
      '<th class="pg-cmp-hi">Ведение<i>' + rub + ' ₽</i></th></tr></thead><tbody>' +
      rows.map((r) => '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td><td class="pg-cmp-hi">' + r[2] + '</td></tr>').join('') +
      '</tbody>';
    box.appendChild(cmp);
    // Статичный список над таблицей теперь дублирует её и путает: он перечисляет
    // содержимое ведения как «что входит», хотя дверей две.
    const stale = document.querySelector('#pgLocked .lock-list');
    if (stale) stale.hidden = true;

    const note = document.createElement('p');
    note.className = 'pg-buy-hint';
    // «Вместо» берём из oldRub того же пака: полная цена живёт в PACKS, а не здесь.
    note.textContent = ownsPdf
      ? 'PDF у тебя уже есть — за гайд второй раз не берём, поэтому ведение стоит ' + rub +
        ' ₽' + (p.oldRub && p.oldRub > rub ? ' вместо ' + p.oldRub : '') + '.'
      : (upRub ? 'Начать можно с PDF: ведение потом докупается за ' + upRub + ' ₽ вместо ' + rub + ' — разницу, а не полную цену.'
               : 'Начать можно с PDF, ведение докупается позже с зачётом уплаченного.');
    box.appendChild(note);
  }

  if (p.launch) {
    const launch = document.createElement('div');
    launch.className = 'pg-buy-note';
    launch.textContent = 'Цена запуска';
    box.appendChild(launch);
  }

  mk('pg-buy-btn', 'Ведение картой - ' + tag(rub, p.oldRub, '₽'), 'rub');
  if (pdfRub && !ownsPdf) mk('pg-buy-btn ghost', 'Только PDF картой - ' + pdfRub + '₽', 'rub', 'gpdf');
  const starRow = document.createElement('div');
  starRow.className = 'pg-buy-stars';
  starRow.appendChild(Object.assign(document.createElement('span'), { textContent: 'Или звёздами:' }));
  box.appendChild(starRow);
  const mkStar = (label, packId) => {
    const b = document.createElement('button');
    b.className = 'pg-star-btn';
    b.innerHTML = label;
    b.addEventListener('click', () => buyPack(packId, b, 'stars'));
    starRow.appendChild(b);
    window.FRCheckout?.watch?.(b,packId);
    window.FRCheckout?.watch?.(b,packId,'stars');
  };
  mkStar('Ведение ' + tag(stars, p.oldStars, '⭐'), 'guide');
  if (pdf && pdf.stars && !ownsPdf) mkStar('PDF ' + pdf.stars + '⭐', 'gpdf');
}

function pgShowUnlocked(trackingOnly){
  document.getElementById('pgLocked').hidden = true;
  document.getElementById('pgUnlocked').hidden = false;

  // Без гайда прячем то, что в него входит: план на 90 дней, веб-версию гайда и задание
  // недели. Остаётся замер и график — ровно то, ради чего человек возвращается.
  var guideOnly = ['p3', 'p4', 'weekCard'];
  guideOnly.forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.hidden = !!trackingOnly;
  });
  document.querySelectorAll('#tabs .tab').forEach(function (b) {
    if (guideOnly.indexOf(b.dataset.p) >= 0) b.hidden = !!trackingOnly;
  });
  // Если открыта спрятанная вкладка — возвращаемся на замеры.
  if (trackingOnly) {
    var openTab = document.querySelector('#tabs .tab.on');
    if (openTab && guideOnly.indexOf(openTab.dataset.p) >= 0) {
      var first = document.querySelector('#tabs .tab[data-p="p1"]');
      if (first) first.click();
    }
  }
  var up = document.getElementById('pgUpsell');
  if (up) up.hidden = !trackingOnly;

  // Индексы коллажа выставляем ПОСЛЕ загрузки: по умолчанию первый и последний замер.
  shareA = 0;
  shareB = Math.max(0, POINTS.length - 1);

  // Каждую отрисовку зовём отдельно: раньше исключение в первой (нет баллов до
  // первого замера) убивало все следующие, и три вкладки оставались пустыми.
  const safe = (name, fn) => { try { fn(); } catch (e) { console.log('progress render ' + name, e.message); } };
  safe('params', renderParams); safe('weeks', renderWeeks);
  safe('chapters', renderChapters); safe('weekNow', renderWeekNow);
  safe('chips', renderChips);
  if (POINTS.length >= 2) { renderPick(); buildShare(); }
  else { pgHideShare(); }
  if (POINTS.length) drawChart(); else pgEmptyChart();

  const left = PG.cooldownLeft || 0;
  const days = Math.ceil(left / 864e5);
  const btn = document.getElementById('measureBtn');
  if (btn) {
    // Кнопку НЕ блокируем во время кулдауна: иначе досрочный замер за анализ
    // недостижим — модалку не открыть, и предложение сервера не показать.
    btn.disabled = false;
    btn.textContent = left > 0
      ? 'Сделать замер досрочно'
      : (POINTS.length ? 'Сделать замер' : 'Сделать первый замер');
  }
  const note = document.getElementById('measureNote');
  if (note) {
    // Ритм берём из ответа воркера: у владельца гайда 10 дней, у остальных 30.
    const every = (PG && PG.cooldownDays) || 10;
    note.textContent = left > 0
      ? 'Бесплатный замер будет доступен через ' + days + ' ' +
        (days === 1 ? 'день' : days < 5 ? 'дня' : 'дней') +
        '. Раньше срока — за 1 анализ.'
      : 'Один замер в ' + every + ' дней. Чаще нет смысла: за меньший срок разница между фото это шум, а не ты.';
  }
  const nx = document.getElementById('mNext');
  if (nx) nx.textContent = left > 0 ? 'через ' + Math.ceil(left / 864e5) + ' дн.' : 'доступен';

  moveInk(document.querySelector('.tab.on'));
  pgLoaded = true;
}

// Коллаж нужен минимум двум замерам: сравнивать одно фото с собой бессмысленно.
function pgHideShare(){
  const c = document.getElementById('shareCard');
  if (!c) return;
  c.innerHTML = '<div class="card-t">Коллаж до и после</div>' +
    '<div class="card-s">Появится после второго замера — сравнивать пока не с чем.</div>';
}

function pgEmptyChart(){
  document.getElementById('chart').innerHTML =
    '<div class="empty"><div class="ei"><svg viewBox="0 0 24 24">' +
    '<path d="M3 17l6-6 4 4 8-8"/></svg></div>' +
    'Замеров пока нет. Сделай первый — он станет точкой отсчёта.</div>';
  ['mCount','mSpan','mDelta'].forEach((id) => {
    const e = document.getElementById(id); if (e) e.textContent = '—';
  });
}

/* ═══════════ ЗАМЕР ═══════════ */

let measureFile = null;

function pgPickMeasure(input){
  const f = input.files && input.files[0]; if (!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    // Обязательно через oneToBase64: сырой файл с телефона это несколько мегабайт
    // в base64, запрос не доходил и фронт показывал «Сеть не ответила».
    // 672px + jpeg .82 — те же параметры, что у обычного анализа.
    const im = new Image();
    im.onload = () => {
      try { measureFile = oneToBase64(im, 672); }
      catch { measureFile = rd.result.split(',')[1]; }
      pgSyncGo();
    };
    im.src = rd.result;

    const prev = document.getElementById('measurePrev');
    if (prev) { prev.src = rd.result; prev.style.display = 'block'; }
    const lbl = input.closest('.filebtn'); if (lbl) lbl.classList.add('set');
    pgSyncGo();
  };
  rd.readAsDataURL(f);
}

// Отправить можно только когда выбрано фото И поставлена галочка.
function pgSyncGo(){
  const b = document.getElementById('goBtn');
  if (b) b.disabled = !(measureFile && confirmed);
}

async function doMeasure(forcePay){
/* Индикатор замера. Раньше висела строка «Замер идёт, это 20-40 секунд…» без движения,
   и человек не понимал, идёт процесс или всё зависло. Полоса наливается сама, средствами
   CSS: точного прогресса у нас нет (ответ приходит одним куском), но движение важнее
   точности — оно отвечает на вопрос «оно работает?». Фазы меняем текстом, чтобы
   ожидание читалось как последовательность шагов, а не как пустая пауза. */
var PG_PHASES = [
  'Отправляем фото…', 'Размечаем геометрию лица…', 'Сравниваем с прошлым замером…',
  'Считаем изменения по 8 параметрам…', 'Собираем разбор…',
];
var pgPhaseTimer = null;

function pgMeasureIdle() {
  if (pgPhaseTimer) { clearInterval(pgPhaseTimer); pgPhaseTimer = null; }
}

function pgMeasureBusy(host) {
  pgMeasureIdle();
  host.innerHTML =
    '<div class="card pgm-card">' +
      '<div class="pgm-phase" id="pgmPhase">' + PG_PHASES[0] + '</div>' +
      '<div class="pgm-bar"><i></i></div>' +
      '<div class="pgm-hint">Обычно 20-40 секунд. Не закрывай вкладку.</div>' +
    '</div>';
  var i = 0;
  pgPhaseTimer = setInterval(function() {
    i += 1;
    var el = document.getElementById('pgmPhase');
    if (!el) { pgMeasureIdle(); return; }           // экран уже сменился
    el.textContent = PG_PHASES[Math.min(i, PG_PHASES.length - 1)];
    if (i >= PG_PHASES.length - 1) pgMeasureIdle(); // дальше просто ждём
  }, 6000);
}

  if (!measureFile) { alert('Сначала выбери фото'); return; }
  if (!forcePay) closeShot();

  const host = document.getElementById('dynHost');
  pgMeasureBusy(host);

  let d;
  try {
    const r = await fetch(WORKER_URL + '/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: (getAccount() || {}).token, measure: true, image: measureFile,
        forcePay: forcePay === true,
        metrics: window.__lastMetrics || '',
      }),
    });
    // Воркер на часть ошибок отвечает простым текстом, а не JSON — читаем как
    // текст и разбираем сами, иначе падает JSON.parse и причина теряется.
    const raw = await r.text();
    try { d = JSON.parse(raw); }
    catch { d = { error: 'server', text: raw.slice(0, 200) || ('HTTP ' + r.status) }; }
  } catch (e) {
    pgMeasureIdle();
    host.innerHTML = '<div class="card"><div class="card-s">Запрос не дошёл: ' +
      (e && e.message ? e.message : 'сеть недоступна') +
      '. Попробуй ещё раз — если повторится, напиши в поддержку.</div></div>';
    return;
  }

  // Досрочный замер: сервер предлагает сделать его за 1 анализ.
  if (d.error === 'progwait' && d.canPay) {
    host.innerHTML =
      '<div class="card"><div class="card-t">Ещё рано</div>' +
      '<div class="card-s">' + (d.text || '').replace(/\n/g, '<br>') + '</div>' +
      '<button class="btn" onclick="doMeasure(true)">Сделать сейчас за 1 анализ</button>' +
      '<div class="privnote" style="margin-top:12px">На счету ' + d.creditsLeft +
      '. Замер по расписанию, через ' + d.daysLeft + ' дн., останется бесплатным.</div></div>';
    return;
  }

  if (d.error) {
    host.innerHTML = '<div class="card"><div class="card-s">' + (d.text || d.error) + '</div></div>';
    return;
  }

  measureFile = null;
  renderMeasure(d.text || '');
  pgLoad();                                  // перечитываем историю и график
}

// Разбираем отчёт и показываем ДИНАМИКУ отдельным блоком.
function renderMeasure(text){
  const host = document.getElementById('dynHost');
  const sec = (name) => {
    const re = new RegExp(name + '\\s*:\\s*([\\s\\S]*?)(?=\\n[А-ЯЁ_]{4,}\\s*:|$)');
    const m = text.match(re); return m ? m[1].trim() : '';
  };
  const shot = sec('СПОСОБ_СЪЁМКИ');
  const dyn  = sec('ДИНАМИКА');
  const recs = sec('РЕКОМЕНДАЦИИ').split('\n')
    .map((l) => l.replace(/^\s*\d+[.)]\s*/, '').replace(/^\[([А-ЯЁA-Z_]+)\]\s*/, ''))
    .filter((l) => l.length > 8);

  host.innerHTML =
    '<div class="dyn"><h4>Динамика</h4>' +
    '<p style="font-size:13.5px;color:#c4c0b9;white-space:pre-line">' + dyn + '</p>' +
    (shot ? '<p style="margin-top:12px;font-size:12px;color:#8a8a8a;white-space:pre-line">' +
            shot + '</p>' : '') +
    (recs.length ? '<h4 style="margin-top:18px">Что делать до следующего замера</h4>' +
      recs.map((r, i) => '<div class="dline" style="--i:' + i + '"><span class="dn">' + r + '</span></div>').join('')
      : '') +
    '</div>';
  host.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/* ═══════════ ВКЛАДКИ ═══════════ */

// Делегируем на document: app.js подключается ДО разметки раздела (она в конце
// index.html), поэтому прямой addEventListener на #tabs навешивался на null.
document.addEventListener('click', (e) => {
  const b = e.target.closest('#progressSection .tab'); if (!b) return;
  document.querySelectorAll('#progressSection .tab').forEach((t) => t.classList.toggle('on', t === b));
  document.querySelectorAll('#progressSection .panel').forEach((p) => p.classList.toggle('on', p.id === b.dataset.p));
  moveInk(b);
});

// Переключение параметра на графике. При нарезке демо этот обработчик потерялся:
// я вытаскивал код по именам функций, а он был анонимным слушателем.
document.addEventListener('click', (e) => {
  const c = e.target.closest('#progressSection .chip'); if (!c) return;
  chartCat = c.dataset.c === 'Общий балл' ? null : c.dataset.c;
  renderChips();
  if (POINTS.length) drawChart();
});

function openShot(){
  measureFile = null;
  const lbl = document.getElementById('measureFileLabel');
  if (lbl) lbl.classList.remove('set');
  const prev = document.getElementById('measurePrev');
  if (prev) { prev.style.display = 'none'; prev.removeAttribute('src'); }
  confirmed = false;
  document.getElementById('confirm').classList.remove('ok');
  document.getElementById('goBtn').disabled = true;
  document.getElementById('mask').classList.add('on');
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeShot(); });

// Раздел грузится лениво — только когда человек открыл его в меню.
// Видимостью управляет renderProgress(), сюда приходим уже показанными.
// Имя именно window.pgOpen: renderProgress зовёт его через window, и когда
// функция называлась openProgress, вызов молча пропускался, pgLoad не стартовал
// и обе карточки оставались скрытыми — раздел выглядел пустым.
window.pgOpen = function(){
  if (!pgLoaded) pgLoad();
  else moveInk(document.querySelector('#progressSection .tab.on'));
};

window.addEventListener('resize', () => {
  if (!pgLoaded) return;
  if (POINTS.length) drawChart();
  moveInk(document.querySelector('.tab.on'));
});

/* ═══════════ ВЕБ-ВЕРСИЯ ГАЙДА ═══════════ */
// Текст глав лежит в guide-web.json (собран из guide.html) и грузится один раз,
// когда человек впервые открывает главу. Раньше оглавление было мёртвым:
// пункты выглядели кликабельными, но за ними ничего не было.
let GUIDE_TEXT = null;
let guideLoading = false;

async function loadGuideText(){
  if (GUIDE_TEXT || guideLoading) return GUIDE_TEXT;
  guideLoading = true;
  try {
    // Главы отдаёт воркер и только купившим гайд (раньше — открытый файл на сайте).
    const acc = getAccount();
    const r = await fetch(WORKER_URL + '/guide-text', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: acc ? acc.token : null }) });
    const d = await r.json();
    GUIDE_TEXT = Array.isArray(d) ? d : null;
  } catch { GUIDE_TEXT = null; }
  guideLoading = false;
  return GUIDE_TEXT;
}

// Ссылка «Глава NN» из задания недели: переключает на вкладку «Гайд» и
// раскрывает нужную главу. Раньше это был <a href="#"> без обработчика,
// то есть кнопка выглядела кликабельной, но не делала ничего.
document.addEventListener('click', (e) => {
  const a = e.target.closest('#progressSection .chlink'); if (!a) return;
  e.preventDefault();
  const n = a.dataset.n;
  const tab = document.querySelector('#progressSection .tab[data-p="p4"]');
  if (tab) tab.click();
  const row = document.querySelector('#chapters .ch[data-n="' + n + '"]');
  if (!row) return;
  if (!row.classList.contains('open')) row.click();
  setTimeout(() => row.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
});

document.addEventListener('click', async (e) => {
  const row = e.target.closest('#chapters .ch'); if (!row) return;
  const n = row.dataset.n;

  // повторный клик — закрыть
  const opened = row.nextElementSibling;
  if (opened && opened.classList.contains('chbody')) {
    opened.remove(); row.classList.remove('open'); return;
  }
  document.querySelectorAll('#chapters .chbody').forEach((b) => b.remove());
  document.querySelectorAll('#chapters .ch.open').forEach((c) => c.classList.remove('open'));

  row.classList.add('open');
  const box = document.createElement('div');
  box.className = 'chbody';
  box.innerHTML = '<p style="color:#8a8a8a">Загружаю…</p>';
  row.after(box);

  const data = await loadGuideText();
  const ch = data && data.find((c) => c.n === n);
  box.innerHTML = ch
    ? ch.html
    : '<p style="color:#8a8a8a">Текст главы не загрузился. Полная версия — в PDF, он у тебя в боте.</p>';
  row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

// Кнопка «Скачать видео»: рендер целиком в браузере, см. sharevideo.js
document.addEventListener('click', async function (e) {
  var btn = e.target.closest('#videoBtn');
  if (!btn || btn.disabled) return;
  var label = document.getElementById('videoBtnText');
  var was = label ? label.textContent : '';
  btn.disabled = true;
  try {
    var blob = await window.svMakeVideo(function (p) {
      if (label) label.textContent = 'Собираю видео… ' + Math.round(p * 100) + '%';
    });
    window.svDownload(blob);
    if (label) label.textContent = 'Готово, файл скачан';
    setTimeout(function () { if (label) label.textContent = was; }, 3000);
  } catch (err) {
    if (label) label.textContent = 'Не получилось: ' + err.message;
    setTimeout(function () { if (label) label.textContent = was; }, 4000);
  }
  btn.disabled = false;
});

// Only refresh while the Russian landing page counter is in view.
window.addEventListener('load', () => {
  const el = document.getElementById('analysisCount');
  if (!el || !window.IntersectionObserver) return;
  let total = Number(el.textContent.replace(/\D/g, ''));
  let timer, pending = false;
  async function refresh() {
    if (pending || document.hidden || !el.isConnected) return;
    pending = true;
    try {
      const res = await fetch(WORKER_URL + '/analysis-count', {credentials:'omit', signal:AbortSignal.timeout(8000)});
      if (!res.ok) return;
      const next = (await res.json()).total;
      if (Number.isSafeInteger(next) && next >= total) {
        total = next;
        el.textContent = total.toLocaleString('ru-RU') + '+';
      }
    } catch { /* Keep the last confirmed minimum. */ }
    finally { pending = false; }
  }
  const observer = new IntersectionObserver(([entry]) => {
    clearInterval(timer);
    if (!el.isConnected) return observer.disconnect();
    if (entry.isIntersecting) {
      refresh();
      timer = setInterval(refresh, 60000);
    }
  });
  observer.observe(el);
}, {once:true});
