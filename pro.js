/* FaceRate Pro (06.12.2026): расширенные замеры по частям лица, отчёт PDF.
   Грузится отдельно от app.js (defer, index.html), app.js зовёт его через window.FMPro. Только мужские лица: диапазоны
   посчитаны на 53 мужчинах набора FRLL (Face Research Lab London, CC BY 4.0) этим же кодом
   на тех же точках MediaPipe — сравнивать с «идеалами» из других методик нельзя, там другие точки.
   Замеры описывают лицо, но балл не предсказывают (замер 23.11 и 29.11): поэтому в отчёте
   «типично / ниже / выше», без «хорошо / плохо». */
(function () {
  "use strict";

  function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
  function dot(a, b) { return a.x * b.x + a.y * b.y; }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  // Середина (25–75%) и края шкалы (5–95%) у 53 мужчин FRLL, посчитано calib-pro.mjs 06.12.2026
  // (~/Downloads/facerate/calibration/frll/). Симметрия — по 46 фото из интернета (52 размеченных
  // лица, анфас): FRLL снят в студии строго анфас, и любое селфи там вышло бы «ниже обычного».
  var R = {
    tilt: [1.3, 4.5, -0.4, 5.9],
    eyeInter: [0.814, 0.885, 0.767, 0.936],
    eyeOpen: [0.317, 0.355, 0.283, 0.372],
    esr: [0.446, 0.477, 0.434, 0.503],
    browEye: [0.571, 0.701, 0.503, 0.803],
    alarInter: [1.182, 1.268, 1.108, 1.322],
    noseLen: [0.276, 0.295, 0.268, 0.303],
    alarMouth: [0.758, 0.807, 0.739, 0.851],
    lipRatio: [1.281, 1.474, 1.152, 1.639],
    mouthIpd: [0.767, 0.825, 0.717, 0.859],
    philChin: [0.368, 0.431, 0.345, 0.476],
    jawCheek: [0.814, 0.841, 0.805, 0.858],
    chinJaw: [0.224, 0.236, 0.217, 0.246],
    chinLow: [0.511, 0.57, 0.425, 0.608],
    fwhr: [1.855, 1.997, 1.793, 2.122],
    midface: [0.991, 1.1, 0.932, 1.178],
    midLow: [0.868, 0.951, 0.808, 1],
    lenWidth: [1.184, 1.234, 1.144, 1.28],
    fifths: [4.872, 5.183, 4.636, 5.493],
    sym: [25, 75, 10, 90],   // уже место среди людей (faceSymmetry в app.js), поэтому полосы — сами проценты
  };

  var GROUPS = [
    ["eyes", "Глаза", "Eyes"], ["brows", "Брови", "Brows"], ["nose", "Нос", "Nose"], ["mouth", "Рот и губы", "Mouth & lips"],
    ["jaw", "Челюсть и подбородок", "Jaw & chin"], ["face", "Пропорции лица", "Face proportions"], ["sym", "Симметрия", "Symmetry"],
  ];

  var VERD_RU = { mid: "как у большинства", low: "немного ниже обычного", high: "немного выше обычного", low2: "заметно ниже обычного", high2: "заметно выше обычного" };
  var VERD_EN = { mid: "typical", low: "slightly below typical", high: "slightly above typical", low2: "well below typical", high2: "well above typical" };

  var SYM_RU = { mid: "как у большинства", low: "менее симметрично, чем у большинства", high: "симметричнее большинства", low2: "заметно несимметрично", high2: "симметричнее почти всех" };
  var SYM_EN = { mid: "typical", low: "less symmetric than most", high: "more symmetric than most", low2: "noticeably asymmetric", high2: "more symmetric than almost anyone" };

  // Поворот головы, после которого симметрия и ширины врут (как в досье).
  var POSE_MAX = 0.05;

  function measure(p, ru, matrix) {
    if (!p || p.length < 468) return null;
    var O = mid(p[10], p[152]);
    var L = dist(p[10], p[152]);
    var d = { x: (p[152].x - p[10].x) / L, y: (p[152].y - p[10].y) / L }, u = { x: d.y, y: -d.x };
    var along = function (a) { return dot(sub(a, O), d); }, across = function (a) { return dot(sub(a, O), u); };
    var cheek = dist(p[227], p[447]), jaw = dist(p[172], p[397]), inter = dist(p[133], p[362]);
    var irisR = p[468] || mid(p[33], p[133]), irisL = p[473] || mid(p[362], p[263]);
    var ipd = dist(irisR, irisL), pupil = along(mid(irisR, irisL));
    var eyeW = (dist(p[33], p[133]) + dist(p[263], p[362])) / 2;
    var tilt = function (inn, out) { return Math.atan2(along(p[inn]) - along(p[out]), Math.abs(across(p[out]) - across(p[inn]))) * 180 / Math.PI; };
    var lid = (along(p[159]) + along(p[386])) / 2;
    var lipUp = Math.abs(along(p[13]) - along(p[0])) || 1, lipLow = Math.abs(along(p[17]) - along(p[14]));
    var lowThird = along(p[152]) - along(p[2]), chinH = along(p[152]) - along(p[17]);
    var yawOff = Math.abs(across(p[1])) / cheek;
    var turned = yawOff >= POSE_MAX;
    // Симметрия — одна на весь сайт (faceSymmetry в app.js): прежние проценты половин давали 94-98% всем.
    var sym = window.faceSymmetry ? window.faceSymmetry(p, matrix) : null;
    var deg = function (v) { return (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(1) + "°"; };
    var f2 = function (v) { return v.toFixed(2); }, pct = function (v) { return v.toFixed(1) + "%"; };

    // [группа, ключ, название RU, название EN, значение, формат, зависит от поворота]
    var rows = [
      ["eyes", "tilt", "Наклон глаз (canthal tilt)", "Canthal tilt", (tilt(133, 33) + tilt(362, 263)) / 2, deg],
      ["eyes", "eyeInter", "Ширина глаза к расстоянию между глазами", "Eye width to intercanthal", eyeW / inter, f2],
      ["eyes", "eyeOpen", "Раскрытие глаза (высота к ширине)", "Eye opening (height to width)", (dist(p[159], p[145]) / dist(p[33], p[133]) + dist(p[386], p[374]) / dist(p[362], p[263])) / 2, f2],
      ["eyes", "esr", "Межзрачковое к ширине лица (ESR)", "Interpupillary to face width (ESR)", ipd / cheek, f2, true],
      ["brows", "browEye", "Высота бровей над глазом", "Brow height above the eye", ((along(p[159]) - along(p[105])) + (along(p[386]) - along(p[334]))) / 2 / eyeW, f2],
      ["nose", "alarInter", "Ширина носа к расстоянию между глазами", "Nose width to intercanthal", dist(p[129], p[358]) / inter, f2],
      ["nose", "noseLen", "Длина носа к длине лица", "Nose length to face length", (along(p[2]) - along(p[168])) / L, f2],
      ["nose", "alarMouth", "Ширина носа к ширине рта", "Nose width to mouth width", dist(p[129], p[358]) / dist(p[61], p[291]), f2],
      ["mouth", "lipRatio", "Губы: верхняя к нижней", "Lips: upper to lower", lipLow / lipUp, function (v) { return "1 : " + v.toFixed(2); }],
      ["mouth", "mouthIpd", "Ширина рта к межзрачковому", "Mouth width to interpupillary", dist(p[61], p[291]) / ipd, f2],
      ["mouth", "philChin", "Фильтрум к высоте подбородка", "Philtrum to chin height", (along(p[0]) - along(p[2])) / (chinH || 1), f2],
      ["jaw", "jawCheek", "Челюсть к скулам", "Jaw to cheekbones", jaw / cheek, f2, true],
      ["jaw", "chinJaw", "Ширина подбородка к челюсти", "Chin width to jaw", dist(p[148], p[377]) / jaw, f2, true],
      ["jaw", "chinLow", "Подбородок в нижней трети", "Chin share of the lower third", chinH / (lowThird || 1), f2],
      ["face", "fwhr", "Ширина лица к высоте (fWHR)", "Facial width-to-height (fWHR)", cheek / (along(p[13]) - lid), f2, true],
      ["face", "midface", "Средняя часть лица (midface ratio)", "Midface ratio", ipd / ((along(p[0]) - pupil) || 1), f2, true],
      ["face", "midLow", "Средняя треть к нижней", "Middle to lower third", (along(p[2]) - along(p[9])) / (lowThird || 1), f2],
      ["face", "lenWidth", "Длина лица к ширине", "Face length to width", L / cheek, f2, true],
      ["face", "fifths", "Ширина лица в ширинах глаза", "Face width in eye widths", cheek / eyeW, f2, true],
      ["sym", "sym", "Симметрия: ровнее, чем у", "Symmetry: more even than", sym ? sym.pct : 50, function (v) { return Math.round(v) + (ru ? "% лиц" : "% of faces"); }, true, !sym || sym.rough],
    ];
    var raw = {};
    var items = rows.map(function (r) {
      var key = r[1], v = r[4], rg = R[key], skip = turned && r[6] || r[7];
      raw[key] = v;
      var span = rg[1] - rg[0];
      // Три ступени: середина 25–75% — «как у большинства»; до 5/95% — «немного»; дальше — «заметно».
      // Шум замера на одном лице 4.5–6% (13.08.2026), а у части замеров весь разброс людей ~7%:
      // «заметно» выдаём только за краями, чтобы ракурс не выдавался за особенность лица.
      var level = skip ? "skip" : v < rg[2] ? "low2" : v < rg[0] ? "low" : v > rg[3] ? "high2" : v > rg[1] ? "high" : "mid";
      return {
        group: r[0], key: key, name: ru ? r[2] : r[3], value: v, txt: skip ? "—" : r[5](v),
        lo: rg[0], hi: rg[1], min: rg[2], max: rg[3], range: r[5](rg[0]) + " … " + r[5](rg[1]),
        level: level, off: skip || level === "mid" ? 0 : (level.charAt(0) === "l" ? rg[0] - v : v - rg[1]) / span,
        verdict: skip ? (ru ? "голова повёрнута — не считаем" : "head turned — skipped") : key === "sym" ? (ru ? SYM_RU : SYM_EN)[level] : (ru ? VERD_RU : VERD_EN)[level],
      };
    });
    return {
      turned: turned, raw: raw, items: items,
      groups: GROUPS.map(function (g) { return { key: g[0], name: ru ? g[1] : g[2], items: items.filter(function (i) { return i.group === g[0]; }) }; }),
    };
  }

  // ───────────────────────── Отчёт: страницы на canvas ─────────────────────────
  // A4 при 150 dpi. Стиль — как share-карточка: чёрный, золото, Cormorant, цифры Cinzel.
  var W = 1240, H = 1754, M = 96, GOLD = "#c4a46b", GOLD_HI = "#e2c98f", TXT = "#f0ece6", DIM = "#8a857d", BG = "#0a0a0a";
  var SERIF = "'Cormorant Garamond', Georgia, serif", NUM = "Cinzel, Georgia, serif", SANS = "Manrope, Arial, sans-serif";

  function loadFonts() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    var s = "FACERATE Гармония 0123456789";
    return Promise.race([
      Promise.all(["300 40px 'Cormorant Garamond'", "400 40px 'Cormorant Garamond'", "500 40px 'Cormorant Garamond'", "400 40px Cinzel", "500 20px Manrope", "600 20px Manrope"]
        .map(function (f) { return document.fonts.load(f, s).catch(function () {}); })),
      new Promise(function (r) { setTimeout(r, 2500); }),
    ]);
  }

  function wrap(g, text, maxW) {
    var out = [];
    String(text || "").split(/\n+/).forEach(function (para) {
      var line = "";
      para.split(/\s+/).forEach(function (w) {
        if (!w) return;
        var t = line ? line + " " + w : w;
        if (g.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
      });
      if (line) out.push(line);
    });
    return out;
  }
  function spaced(g, text, x, y, sp, align) {
    var chars = String(text).split(""), w = chars.reduce(function (s, c) { return s + g.measureText(c).width + sp; }, -sp);
    var cx = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
    var a = g.textAlign; g.textAlign = "left";
    chars.forEach(function (c) { g.fillText(c, cx, y); cx += g.measureText(c).width + sp; });
    g.textAlign = a;
  }

  // Поток страниц: пишем сверху вниз, не влезло — новая страница с той же шапкой.
  function Doc(meta) {
    this.meta = meta; this.pages = []; this.newPage();
  }
  Doc.prototype.newPage = function () {
    var c = document.createElement("canvas"); c.width = W; c.height = H;
    var g = c.getContext("2d");
    g.fillStyle = BG; g.fillRect(0, 0, W, H);
    var v = g.createRadialGradient(W / 2, H * 0.35, 100, W / 2, H * 0.4, H * 0.9);
    v.addColorStop(0, "rgba(196,164,107,0.05)"); v.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = v; g.fillRect(0, 0, W, H);
    // уголки, как на сайте
    g.strokeStyle = "rgba(196,164,107,0.35)"; g.lineWidth = 1.5;
    [[40, 40, 1, 1], [W - 40, 40, -1, 1], [40, H - 40, 1, -1], [W - 40, H - 40, -1, -1]].forEach(function (k) {
      g.beginPath(); g.moveTo(k[0], k[1] + 60 * k[3]); g.lineTo(k[0], k[1]); g.lineTo(k[0] + 60 * k[2], k[1]); g.stroke();
    });
    g.fillStyle = GOLD; g.font = "400 22px " + NUM; g.textBaseline = "alphabetic";
    spaced(g, "FACERATE", M, 100, 6);
    g.fillStyle = DIM; g.font = "500 17px " + SANS;
    spaced(g, this.meta.head, W - M, 100, 2.5, "right");
    g.strokeStyle = "rgba(196,164,107,0.25)"; g.lineWidth = 1;
    g.beginPath(); g.moveTo(M, 124); g.lineTo(W - M, 124); g.stroke();
    this.c = c; this.g = g; this.y = 180;
    this.pages.push(c);
    return g;
  };
  Doc.prototype.need = function (h) { if (this.y + h > H - 130) this.newPage(); return this.g; };
  // Высота абзаца без рисования — чтобы держать блок (заголовок + текст) на одной странице.
  Doc.prototype.paraH = function (text, opt) {
    opt = opt || {}; var size = opt.size || 29;
    this.g.font = (opt.weight || 400) + " " + size + "px " + SERIF;
    return wrap(this.g, text, W - 2 * M - (opt.indent || 0)).length * Math.round(size * 1.45) + (opt.after === undefined ? 14 : opt.after);
  };
  Doc.prototype.finish = function () {
    var n = this.pages.length, site = this.meta.site;
    this.pages.forEach(function (c, i) {
      var g = c.getContext("2d");
      g.fillStyle = DIM; g.font = "500 16px " + SANS;
      spaced(g, site, M, H - 72, 2);
      spaced(g, ("0" + (i + 1)).slice(-2) + " / " + ("0" + n).slice(-2), W - M, H - 72, 2, "right");
    });
    return this.pages;
  };
  Doc.prototype.section = function (eyebrow, title) {
    var g = this.need(420);
    if (this.y > 180) this.y += 50;
    g.fillStyle = GOLD; g.font = "600 17px " + SANS; spaced(g, eyebrow.toUpperCase(), M, this.y, 3.5);
    g.fillStyle = TXT; g.font = "300 54px " + SERIF; g.fillText(title, M, this.y + 62);
    this.y += 108;
  };
  Doc.prototype.para = function (text, opt) {
    opt = opt || {};
    var g = this.g, size = opt.size || 29, lh = Math.round(size * 1.45);
    g.font = (opt.weight || 400) + " " + size + "px " + SERIF;
    var lines = wrap(g, text, W - 2 * M - (opt.indent || 0));
    var self = this;
    lines.forEach(function (ln) {
      var g2 = self.need(lh); g2.font = (opt.weight || 400) + " " + size + "px " + SERIF;
      g2.fillStyle = opt.color || TXT; g2.fillText(ln, M + (opt.indent || 0), self.y + size);
      self.y += lh;
    });
    this.y += opt.after === undefined ? 14 : opt.after;
  };
  Doc.prototype.rule = function () {
    var g = this.need(30); g.strokeStyle = "rgba(196,164,107,0.18)"; g.lineWidth = 1;
    g.beginPath(); g.moveTo(M, this.y + 10); g.lineTo(W - M, this.y + 10); g.stroke(); this.y += 30;
  };
  // Строка замера: название, значение, шкала 5–95% с полосой «обычно» (25–75%) и меткой.
  Doc.prototype.measureRow = function (it, x0, x1) {
    x0 = x0 || M; x1 = x1 || W - M;
    var g = this.need(122), y = this.y;
    var nx = x0;
    if (it.badge) { badge(g, x0 + 17, y + 20, it.badge); nx = x0 + 48; }
    var fs = 30; g.font = "400 30px " + SERIF;
    while (fs > 22 && g.measureText(it.name).width > x1 - nx - 110) { fs -= 1; g.font = "400 " + fs + "px " + SERIF; }
    g.fillStyle = TXT; g.fillText(it.name, nx, y + 30);
    g.font = "400 30px " + NUM; g.textAlign = "right"; g.fillStyle = it.level === "skip" ? DIM : GOLD_HI;
    g.fillText(it.txt.replace("−", "-"), x1, y + 32); g.textAlign = "left";
    var by = y + 58, pad = (it.max - it.min) * 0.15, a = it.min - pad, b = it.max + pad;
    var X = function (v) { return x0 + (x1 - x0) * clamp((v - a) / (b - a), 0, 1); };
    g.fillStyle = "#1c1b19"; g.fillRect(x0, by, x1 - x0, 6);
    g.fillStyle = "rgba(196,164,107,0.16)"; g.fillRect(X(it.min), by, X(it.max) - X(it.min), 6);
    g.fillStyle = "rgba(196,164,107,0.45)"; g.fillRect(X(it.lo), by, X(it.hi) - X(it.lo), 6);
    if (it.level !== "skip") {
      var mx = X(it.value);
      g.fillStyle = GOLD_HI; g.beginPath(); g.arc(mx, by + 3, 9, 0, 7); g.fill();
      g.strokeStyle = BG; g.lineWidth = 3; g.stroke();
    }
    g.font = "500 17px " + SANS; g.fillStyle = DIM;
    g.fillText((this.meta.ru ? "обычно " : "typical ") + it.range.replace(/−/g, "-"), x0, by + 40);
    g.textAlign = "right";
    g.fillStyle = it.level === "mid" || it.level === "skip" ? DIM : it.level.length === 5 ? GOLD_HI : TXT;
    g.fillText(it.verdict, x1, by + 40); g.textAlign = "left";
    this.y += 122;
  };

  // Номер замера: тот же кружок на фото и у строки, чтобы связать линию с цифрой.
  function badge(g, x, y, n) {
    g.fillStyle = GOLD_HI; g.beginPath(); g.arc(x, y, 17, 0, 7); g.fill();
    g.fillStyle = BG; g.font = "600 19px " + SANS; g.textAlign = "center"; g.fillText(String(n), x, y + 7); g.textAlign = "left";
  }

  // Крупные планы частей лица с линиями замеров. Фото поворачиваем по оси головы (10→152),
  // чтобы вертикальные замеры (трети, губы) шли вертикально — так же их и считает measure().
  // a: [номер, вид, точки…]: seg — отрезок, v — вертикаль от точки a до уровня точки b,
  // dash — опорный пунктир без номера, dot — точки, mid — ось лица, pair — пары симметрии.
  var CLOSEUPS = {
    eyes: { box: [70, 300, 105, 334, 33, 263, 145, 374], pad: 0.08, h: 400, groups: ["eyes", "brows"],
      a: [["dash", 0, 133, 362], [1, "seg", 133, 33], [1, "seg", 362, 263], [2, "seg", 133, 362, 46], [3, "v", 159, 145], [3, "v", 386, 374],
          [4, "seg", 468, 473], [5, "v", 105, 159], [5, "v", 334, 386]] },
    nose: { box: [168, 2, 129, 358, 61, 291, 133, 362, 0], pad: 0.16, h: 520, side: 1, groups: ["nose"],
      a: [["dash", 0, 133, 362], [1, "seg", 129, 358], [2, "v", 168, 2], [3, "seg", 61, 291]] },
    mouth: { box: [2, 61, 291, 0, 17, 152, 129, 358], pad: 0.12, h: 520, side: 1, groups: ["mouth"],
      a: [[1, "v", 0, 13, -70], [1, "v", 14, 17, -70], [2, "seg", 61, 291], ["dash", 0, 468, 473], [3, "v", 2, 0], [3, "v", 17, 152]] },
    jaw: { box: [227, 447, 172, 397, 148, 377, 152, 2], pad: 0.06, h: 520, side: 1, groups: ["jaw"],
      a: [["dash", 0, 227, 447], [1, "seg", 172, 397], [2, "seg", 148, 377], [3, "v", 2, 152]] },
    face: { box: [10, 152, 227, 447, 234, 454], pad: 0.04, h: 640, side: 1, groups: ["face"],
      a: [[1, "seg", 227, 447], [2, "seg", 468, 473], [3, "v", 9, 2], [3, "v", 2, 152], [4, "v", 10, 152, 150], [5, "seg", 33, 133, 40]] },
    sym: { box: [10, 152, 227, 447, 234, 454], pad: 0.04, h: 560, side: 1, groups: ["sym"],
      a: [["mid"], ["pair", 0, 33, 263], ["pair", 0, 133, 362], ["pair", 0, 105, 334], ["pair", 0, 129, 358], ["pair", 0, 61, 291],
          ["pair", 0, 227, 447], ["pair", 0, 172, 397], ["pair", 0, 148, 377]] },
  };
  // Номера у строк: какому номеру на фото соответствует замер.
  var BADGES = { tilt: 1, eyeInter: 2, eyeOpen: 3, esr: 4, browEye: 5, alarInter: 1, noseLen: 2, alarMouth: 3,
    lipRatio: 1, mouthIpd: 2, philChin: 3, jawCheek: 1, chinJaw: 2, chinLow: 3, fwhr: 1, midface: 2, midLow: 3, lenWidth: 4, fifths: 5 };

  function closeup(g, img, p, spec, x, y, w) {
    var O = mid(p[10], p[152]), phi = Math.atan2(p[152].x - p[10].x, p[152].y - p[10].y);
    var cs = Math.cos(phi), sn = Math.sin(phi);
    var T = function (q) { var dx = q.x - O.x, dy = q.y - O.y; return { x: dx * cs - dy * sn, y: dx * sn + dy * cs }; };
    var xs = spec.box.map(function (i) { return T(p[i]).x; }), ys = spec.box.map(function (i) { return T(p[i]).y; });
    var bx0 = Math.min.apply(0, xs), bx1 = Math.max.apply(0, xs), by0 = Math.min.apply(0, ys), by1 = Math.max.apply(0, ys);
    var pad = (bx1 - bx0) * spec.pad; bx0 -= pad; bx1 += pad; by0 -= pad; by1 += pad;
    // Кадр фиксированной высоты: дотягиваем короткую сторону, чтобы лицо не плющило.
    var h = spec.h, k = Math.min(w / (bx1 - bx0), h / (by1 - by0));
    var cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
    bx0 = cx - w / k / 2; by0 = cy - h / k / 2;
    var P = function (i) { var t = T(p[i]); return { x: x + (t.x - bx0) * k, y: y + (t.y - by0) * k }; };
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
    g.fillStyle = "#000"; g.fillRect(x, y, w, h);
    g.translate(x, y); g.scale(k, k); g.translate(-bx0, -by0); g.rotate(phi); g.translate(-O.x, -O.y);
    g.drawImage(img, 0, 0);
    g.setTransform(1, 0, 0, 1, 0, 0);
    // Притемняем фото, чтобы золотые линии читались на светлой коже.
    g.fillStyle = "rgba(10,10,10,0.38)"; g.fillRect(x, y, w, h);
    var tags = [];   // поставленные номера: {n, x, y}
    spec.a.forEach(function (a) {
      var kind = a[0] === "dash" || a[0] === "mid" || a[0] === "pair" ? a[0] : a[1];
      g.setLineDash([]); g.lineCap = "round";
      if (kind === "mid") {
        var top = P(10), bot = P(152), dx = bot.x - top.x, dy = bot.y - top.y;
        g.strokeStyle = "rgba(226,201,143,0.55)"; g.lineWidth = 2; g.setLineDash([10, 8]);
        g.beginPath(); g.moveTo(top.x - dx * 0.3, top.y - dy * 0.3); g.lineTo(bot.x + dx * 0.3, bot.y + dy * 0.3); g.stroke();
        return;
      }
      var A = P(a[2]), B = P(a[3]), off = a[4] || 0, A0 = A, B0 = B;
      if (kind === "v") { var b2 = T(p[a[3]]), a2 = T(p[a[2]]); B = B0 = { x: A.x, y: A.y + (b2.y - a2.y) * k }; }
      if (off) {
        // Размерная линия, как на чертеже: сдвинута в сторону, к точкам — тонкие выноски.
        var len = Math.hypot(B.x - A.x, B.y - A.y) || 1, ox = kind === "v" ? off : -(B.y - A.y) / len * off, oy = kind === "v" ? 0 : (B.x - A.x) / len * off;
        if (kind !== "v" && oy * off < 0) { ox = -ox; oy = -oy; }   // положительный сдвиг — вниз
        A = { x: A.x + ox, y: A.y + oy }; B = { x: B.x + ox, y: B.y + oy };
        g.strokeStyle = "rgba(226,201,143,0.45)"; g.lineWidth = 1.5; g.setLineDash([4, 5]);
        g.beginPath(); g.moveTo(A0.x, A0.y); g.lineTo(A.x, A.y); g.moveTo(B0.x, B0.y); g.lineTo(B.x, B.y); g.stroke(); g.setLineDash([]);
      }
      if (kind === "dash") { g.strokeStyle = "rgba(226,201,143,0.5)"; g.lineWidth = 2; g.setLineDash([8, 7]); }
      else if (kind === "pair") { g.strokeStyle = "rgba(226,201,143,0.45)"; g.lineWidth = 1.5; }
      else { g.strokeStyle = GOLD_HI; g.lineWidth = 3.5; }
      g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke(); g.setLineDash([]);
      g.fillStyle = kind === "dash" || kind === "pair" ? "rgba(226,201,143,0.7)" : GOLD_HI;
      [A, B].forEach(function (q) { g.beginPath(); g.arc(q.x, q.y, kind === "pair" ? 4 : 5.5, 0, 7); g.fill(); });
      if (typeof a[0] === "number" && !tags.some(function (t) { return t.n === a[0]; })) {
        // Номер — сбоку от середины линии, по нормали, чтобы не закрыть саму линию.
        var mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, L = Math.hypot(B.x - A.x, B.y - A.y) || 1;
        var nx = -(B.y - A.y) / L, ny = (B.x - A.x) / L;
        if (ny > 0 || (ny === 0 && nx > 0)) { nx = -nx; ny = -ny; }   // номер над линией или левее
        var bx = clamp(mx + nx * 30, x + 22, x + w - 22), by = clamp(my + ny * 30, y + 22, y + h - 22);
        // Занято другим номером — отодвигаем вдоль линии, пока не освободится.
        for (var tries = 0; tries < 8 && tags.some(function (t) { return Math.hypot(t.x - bx, t.y - by) < 40; }); tries++) {
          var sgn = tries % 2 ? -1 : 1, step = 40 * Math.ceil((tries + 1) / 2) * sgn;
          bx = clamp(mx + nx * 30 + (B.x - A.x) / L * step, x + 22, x + w - 22);
          by = clamp(my + ny * 30 + (B.y - A.y) / L * step, y + 22, y + h - 22);
        }
        tags.push({ n: a[0], x: bx, y: by });
      }
    });
    tags.forEach(function (t) { badge(g, t.x, t.y, t.n); });   // номера поверх всех линий
    g.restore();
    g.strokeStyle = "rgba(196,164,107,0.45)"; g.lineWidth = 1.5; g.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1);
    return h;
  }

  // Кроп лица из фото по точкам: голова с запасом, портрет 4:5.
  function faceCrop(img, lm, w, h) {
    var minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
    lm.forEach(function (p) { minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x); miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y); });
    var cx = (minx + maxx) / 2, cy = (miny + maxy) / 2 - (maxy - miny) * 0.06;
    var sh = (maxy - miny) * 1.6, sw = sh * w / h;
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    var sx = clamp(cx - sw / 2, 0, Math.max(0, iw - sw)), sy = clamp(cy - sh / 2, 0, Math.max(0, ih - sh));
    return [sx, sy, Math.min(sw, iw), Math.min(sh, ih)];
  }

  /* d: { ru, photo, lm, score, tier, pillars:{harm,ang,dim,misc}, verdict, cats:[{name,score,text}],
         measures (FMPro.measure), parts:[{title,text}], plan:[text], date } */
  function render(d) {
    var ru = d.ru !== false;
    var doc = new Doc({ ru: ru, head: (ru ? "PRO-ОТЧЁТ · " : "PRO REPORT · ") + d.date, site: "facerate.ru" });
    var g = doc.g;

    // ── обложка ──
    g.fillStyle = GOLD; g.font = "600 17px " + SANS; spaced(g, ru ? "РАЗБОР ЛИЦА · PSL" : "FACE ANALYSIS · PSL", M, 200, 3.5);
    g.fillStyle = TXT; g.font = "300 76px " + SERIF; g.fillText(ru ? "Pro-разбор" : "Pro report", M, 282);
    var pw = 520, ph = 650, px = M, py = 330;
    if (d.photo && d.lm) {
      var cr = faceCrop(d.photo, d.lm, pw, ph);
      g.save(); g.beginPath(); g.rect(px, py, pw, ph); g.clip();
      g.drawImage(d.photo, cr[0], cr[1], cr[2], cr[3], px, py, pw, ph); g.restore();
    }
    g.strokeStyle = "rgba(196,164,107,0.6)"; g.lineWidth = 1.5; g.strokeRect(px - 12, py - 12, pw + 24, ph + 24);
    var rx = px + pw + 80, rw = W - M - rx;
    g.fillStyle = DIM; g.font = "600 17px " + SANS; spaced(g, ru ? "ОБЩИЙ БАЛЛ" : "OVERALL", rx, py + 30, 3.5);
    g.fillStyle = GOLD_HI; g.font = "400 150px " + NUM; g.fillText(d.score.toFixed(1), rx - 6, py + 190);
    var sw = g.measureText(d.score.toFixed(1)).width;
    g.fillStyle = DIM; g.font = "400 44px " + NUM; g.fillText("/8", rx + sw + 6, py + 190);
    g.fillStyle = TXT; g.font = "500 40px " + SERIF; g.fillText(d.tier || "", rx, py + 252);
    var pil = d.pillars || {}, rows = [
      [ru ? "Гармония" : "Harmony", pil.harm != null ? Math.round(pil.harm * 10) + "%" : "—"],
      ["Angularity", pil.ang != null ? pil.ang.toFixed(1) : "—"],
      ["Dimorphism", pil.dim != null ? pil.dim.toFixed(1) : "—"],
      ["Misc", pil.misc != null ? pil.misc.toFixed(1) : "—"],
    ];
    rows.forEach(function (r, i) {
      var y = py + 330 + i * 80;
      g.strokeStyle = "rgba(196,164,107,0.18)"; g.beginPath(); g.moveTo(rx, y + 22); g.lineTo(rx + rw, y + 22); g.stroke();
      g.fillStyle = TXT; g.font = "400 32px " + SERIF; g.fillText(r[0], rx, y);
      g.fillStyle = GOLD; g.font = "400 32px " + NUM; g.textAlign = "right"; g.fillText(r[1], rx + rw, y); g.textAlign = "left";
    });
    doc.y = py + ph + 70;
    if (d.verdict) doc.para(d.verdict, { size: 31, after: 20 });

    // ── восемь категорий ──
    if (d.cats && d.cats.length) {
      doc.section(ru ? "Оценки модели · 0–10" : "Model ratings · 0–10", ru ? "Восемь категорий" : "Eight categories");
      d.cats.forEach(function (c) {
        var cOpt = { size: 26, color: "#bdb7ad", after: 20 };
        var g2 = doc.need(64 + (c.text ? doc.paraH(c.text, cOpt) : 0)), y = doc.y;
        g2.fillStyle = TXT; g2.font = "500 32px " + SERIF; g2.fillText(c.name, M, y + 30);
        g2.fillStyle = GOLD_HI; g2.font = "400 32px " + NUM; g2.textAlign = "right"; g2.fillText(c.score.toFixed(1), W - M, y + 32); g2.textAlign = "left";
        g2.fillStyle = "#1c1b19"; g2.fillRect(M, y + 50, W - 2 * M, 5);
        g2.fillStyle = GOLD; g2.fillRect(M, y + 50, (W - 2 * M) * clamp(c.score / 10, 0, 1), 5);
        doc.y += 64;
        if (c.text) doc.para(c.text, cOpt);
      });
    }

    // ── замеры ──
    if (d.measures) {
      doc.section(ru ? "Замеры по 478 точкам · среди мужчин" : "Measured on 478 points · among men", ru ? "Замеры по частям лица" : "Measurements by feature");
      doc.para(ru
        ? "Шкала — разброс у взрослых мужчин (5–95%), светлая полоса — середина, где находится половина людей (25–75%). Замер описывает лицо, но не оценивает его: «выше обычного» не значит «лучше»."
        : "The scale is the spread among adult men (5–95%); the bright band is the middle half (25–75%). A measurement describes, it does not judge: above typical is not better.",
        { size: 24, color: DIM, after: 26 });
      d.measures.groups.forEach(function (gr) {
        if (!gr.items.length) return;
        var spec = null;
        Object.keys(CLOSEUPS).forEach(function (key) { if (CLOSEUPS[key].groups.indexOf(gr.key) === 0) spec = CLOSEUPS[key]; });
        gr.items.forEach(function (it) { if (BADGES[it.key]) it.badge = BADGES[it.key]; });
        var hasPic = spec && d.photo && d.lm;
        var g2 = doc.need(hasPic ? (spec.side ? Math.max(spec.h, gr.items.length * 122) : spec.h + 200) + 80 : 200);
        doc.y += 24;
        g2.fillStyle = GOLD; g2.font = "600 18px " + SANS; spaced(g2, gr.name.toUpperCase(), M, doc.y + 18, 3.5);
        doc.y += 44;
        if (hasPic && spec.side) {
          // Фото слева, строки справа; страница дальше идёт от нижнего из двух.
          var PW = 470, top = doc.y;
          closeup(g2, d.photo, d.lm, spec, M, top, PW);
          gr.items.forEach(function (it) { doc.measureRow(it, M + PW + 44, W - M); });
          doc.y = Math.max(doc.y, top + spec.h + 24);
          return;
        }
        if (hasPic) { closeup(g2, d.photo, d.lm, spec, M, doc.y, W - 2 * M); doc.y += spec.h + 28; }
        gr.items.forEach(function (it) { doc.measureRow(it); });
      });
    }

    // ── разбор по частям ──
    if (d.parts && d.parts.length) {
      doc.section(ru ? "Разбор ИИ" : "AI analysis", ru ? "По частям лица" : "Feature by feature");
      d.parts.forEach(function (p, i) {
        var pOpt = { size: 28, after: 10 };
        if (i) doc.rule();
        var g2 = doc.need(56 + doc.paraH(p.text, pOpt));
        g2.fillStyle = GOLD_HI; g2.font = "500 36px " + SERIF; g2.fillText(p.title, M, doc.y + 34);
        doc.y += 56;
        doc.para(p.text, pOpt);
      });
    }

    // ── план ──
    if (d.plan && d.plan.length) {
      doc.section(ru ? "Что делать" : "What to do", ru ? "Персональный план" : "Personal plan");
      d.plan.forEach(function (t, i) {
        var g2 = doc.need(80);
        g2.fillStyle = GOLD; g2.font = "400 30px " + NUM; g2.fillText(("0" + (i + 1)).slice(-2), M, doc.y + 30);
        doc.para(t, { size: 28, indent: 80, after: 18 });
      });
      doc.y += 20;
      doc.para(ru
        ? "Отчёт сделан ИИ по одному фото и не является медицинским заключением. Перед процедурами — только очная консультация врача."
        : "This report was produced by AI from one photo and is not a medical opinion. Before any procedure, see a doctor in person.",
        { size: 22, color: DIM });
    }
    return doc.finish();
  }

  // ───────────────────────── PDF из JPEG-страниц ─────────────────────────
  // Без библиотеки: каждая страница — одна картинка (DCTDecode) на весь лист A4.
  function pdf(canvases, quality) {
    var enc = new TextEncoder(), parts = [], offs = [], len = 0;
    var push = function (x) { var b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
    var jpgs = canvases.map(function (c) {
      var s = atob(c.toDataURL("image/jpeg", quality || 0.86).split(",")[1]), b = new Uint8Array(s.length);
      for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
      return { b: b, w: c.width, h: c.height };
    });
    var n = jpgs.length, obj = function (i, body) { offs[i] = len; push(i + " 0 obj\n"); body(); push("\nendobj\n"); };
    push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    var kids = []; for (var k = 0; k < n; k++) kids.push((3 + k * 3) + " 0 R");
    obj(1, function () { push("<< /Type /Catalog /Pages 2 0 R >>"); });
    obj(2, function () { push("<< /Type /Pages /Kids [" + kids.join(" ") + "] /Count " + n + " >>"); });
    jpgs.forEach(function (j, k) {
      var pg = 3 + k * 3, im = pg + 1, ct = pg + 2, cs = "q 595.28 0 0 841.89 0 0 cm /Im0 Do Q";
      obj(pg, function () { push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 " + im + " 0 R >> >> /Contents " + ct + " 0 R >>"); });
      obj(im, function () { push("<< /Type /XObject /Subtype /Image /Width " + j.w + " /Height " + j.h + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + j.b.length + " >>\nstream\n"); push(j.b); push("\nendstream"); });
      obj(ct, function () { push("<< /Length " + cs.length + " >>\nstream\n" + cs + "\nendstream"); });
    });
    var total = 3 + n * 3, xref = len, x = "xref\n0 " + total + "\n0000000000 65535 f \n";
    for (var i = 1; i < total; i++) x += ("000000000" + offs[i]).slice(-10) + " 00000 n \n";
    push(x + "trailer\n<< /Size " + total + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
    return new Blob(parts, { type: "application/pdf" });
  }


  // ═══════════════════════ Pro на сайте: интерактивный разбор ═══════════════════════
  // Та же информация, что в PDF, но живая: лицо собирается из 478 точек и крутится (mesh3dMount
  // из app.js), замеры можно тыкать — камера летит к части лица и подсвечивает её линии,
  // зеркальные половины, восьмиугольник категорий. Стили — внутри модуля: Pro грузится лениво,
  // и общий style.css из-за него не растёт.
  var CSS = [
    ".fp{--g:#c4a46b;--gh:#e2c98f;--tx:#f0ece6;--dim:#8a857d;--ln:rgba(196,164,107,.16);position:fixed;inset:0;z-index:2000;background:#0a0a0a;color:var(--tx);overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;font-family:'Cormorant Garamond',Georgia,serif}",
    ".fp::before{content:'';position:fixed;inset:0;pointer-events:none;background:radial-gradient(ellipse 80% 50% at 50% 0%,rgba(196,164,107,.08),transparent 70%)}",
    ".fp-in{position:relative;max-width:1120px;margin:0 auto;padding:0 max(20px,env(safe-area-inset-left)) 80px}",
    ".fp-top{position:sticky;top:0;z-index:5;display:flex;align-items:center;justify-content:space-between;padding:16px 0;background:linear-gradient(#0a0a0a 70%,rgba(10,10,10,0));}",
    ".fp-logo{font-family:Cinzel,serif;letter-spacing:.42em;color:var(--g);font-size:15px}",
    ".fp-x{background:none;border:1px solid var(--ln);color:var(--dim);border-radius:100px;width:40px;height:40px;font-size:18px;cursor:pointer}",
    ".fp-x:hover{color:var(--tx);border-color:var(--g)}",
    ".fp-eb{font-family:Manrope,sans-serif;font-weight:600;font-size:11px;letter-spacing:.28em;text-transform:uppercase;color:var(--g)}",
    ".fp-h{font-weight:300;font-size:clamp(34px,5vw,56px);line-height:1.05;margin:10px 0 0;text-wrap:balance}",
    ".fp-lead{color:#bdb7ad;font-size:20px;line-height:1.5;max-width:62ch;margin:14px 0 0}",
    ".fp-sec{padding:72px 0 0;opacity:0;transform:translateY(24px);transition:opacity .9s ease,transform .9s ease}",
    ".fp-sec.on{opacity:1;transform:none}",
    ".fp-num{font-family:Cinzel,serif;color:var(--g);font-size:13px;letter-spacing:.2em;margin-right:12px}",
    // герой
    ".fp-hero{display:grid;grid-template-columns:1.15fr 1fr;gap:40px;align-items:center;padding-top:12px}",
    ".fp-mesh{position:relative;aspect-ratio:4/5;border:1px solid var(--ln);border-radius:4px;overflow:hidden;background:radial-gradient(circle at 50% 40%,#16130f,#0a0a0a 70%)}",
    ".fp-mesh>div:first-child,.fp-mesh>div:first-child>canvas{position:absolute;inset:0;width:100%!important;height:100%!important;display:block;touch-action:none;cursor:grab}",
    ".fp-corner{position:absolute;width:26px;height:26px;border-color:rgba(196,164,107,.55);border-style:solid;pointer-events:none}",
    ".fp-score{font-family:Cinzel,serif;font-size:clamp(84px,12vw,148px);line-height:.9;color:var(--gh);letter-spacing:-.02em}",
    ".fp-score small{font-size:.3em;color:var(--dim);margin-left:6px}",
    ".fp-tier{font-size:30px;margin-top:8px}",
    ".fp-verdict{font-size:21px;line-height:1.5;color:#d6d0c6;margin-top:18px}",
    ".fp-rings{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:26px}",
    ".fp-ringbox{text-align:center}",
    ".fp-ringbox svg{width:100%;max-width:84px;display:block;margin:0 auto}",
    ".fp-ringbox b{display:block;font-weight:400;font-size:15px;color:var(--dim);margin-top:6px}",
    ".fp-cl-lbls{position:absolute;inset:0;pointer-events:none}",
    ".fp-cl-lbls div{position:absolute;left:0;top:0;white-space:nowrap;font-family:Manrope,sans-serif;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--dim);background:rgba(10,10,10,.72);border:1px solid var(--ln);border-radius:3px;padding:3px 7px;opacity:0}",
    ".fp-cl-lbls b{font-family:Cinzel,serif;font-weight:400;color:var(--gh);letter-spacing:0;text-transform:none}",
    ".fp-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}",
    ".fp-chips .mesh3d-chip{font:inherit;font-size:14px;background:none;border:1px solid var(--ln);color:var(--dim);border-radius:100px;padding:5px 12px;cursor:pointer;display:inline-flex;gap:8px}",
    ".fp-chips .mesh3d-chip b{font-family:Cinzel,serif;font-weight:400;color:var(--gh)}",
    ".fp-chips .mesh3d-chip.on{border-color:var(--g);color:var(--tx)}",
    ".fp-mesh .mesh3d-zoom{position:absolute;right:10px;bottom:10px;display:flex;flex-direction:column;gap:6px}",
    ".fp-mesh .mesh3d-zoom button,.fp-lab-zoom button{width:34px;height:34px;border-radius:50%;border:1px solid var(--ln);background:rgba(10,10,10,.7);color:var(--gh);font-size:18px;cursor:pointer}",
    ".fp-mesh .mesh3d-status{position:absolute;left:14px;bottom:12px;font-family:Manrope,sans-serif;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--dim);display:flex;gap:8px}",
    ".fp-mesh .mesh3d-status b{color:var(--gh);font-weight:600}",
    ".fp-hint{font-family:Manrope,sans-serif;font-size:12px;color:var(--dim);margin-top:10px;letter-spacing:.04em}",
    // восьмиугольник
    ".fp-oct{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:40px;align-items:center;margin-top:30px}",
    ".fp-oct svg{width:100%;max-width:460px;display:block;margin:0 auto;overflow:visible}",
    ".fp-oct svg text{font-family:'Cormorant Garamond',serif;font-size:15px;fill:#bdb7ad;cursor:pointer}",
    ".fp-oct svg text.on{fill:var(--gh)}",
    ".fp-poly{transform-origin:200px 200px;transform:scale(.04);transition:transform 1.6s cubic-bezier(.2,.8,.2,1)}",
    ".fp-sec.on .fp-poly{transform:none}",
    ".fp-cat{border-top:1px solid var(--ln);padding:14px 0;cursor:pointer}",
    ".fp-cat-h{display:flex;justify-content:space-between;align-items:baseline;font-size:24px}",
    ".fp-cat-h b{font-family:Cinzel,serif;font-weight:400;color:var(--gh);font-size:22px}",
    ".fp-bar{height:3px;background:#1c1b19;margin-top:8px;position:relative;overflow:hidden}",
    ".fp-bar i{position:absolute;inset:0 auto 0 0;background:linear-gradient(90deg,#8a7346,var(--g));width:0;transition:width 1.2s cubic-bezier(.2,.8,.2,1)}",
    ".fp-cat p{margin:0;max-height:0;overflow:hidden;color:#bdb7ad;font-size:18px;line-height:1.5;transition:max-height .5s ease,margin .5s ease}",
    ".fp-cat.open p{max-height:220px;margin-top:10px}",
    // лаборатория
    ".fp-lab{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:28px;margin-top:30px;align-items:start}",
    ".fp-stage{position:sticky;top:76px}",
    ".fp-canvas{position:relative;aspect-ratio:1/1;border:1px solid var(--ln);border-radius:4px;overflow:hidden;background:#000}",
    ".fp-canvas canvas{width:100%;height:100%;display:block;touch-action:none;cursor:grab}",
    ".fp-lab-zoom{position:absolute;right:10px;bottom:10px;display:flex;flex-direction:column;gap:6px}",
    ".fp-tog{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}",
    ".fp-tog button,.fp-tabs button{font:inherit;font-size:15px;background:none;border:1px solid var(--ln);color:var(--dim);border-radius:100px;padding:6px 14px;cursor:pointer;transition:all .25s}",
    ".fp-tog button.on,.fp-tabs button.on{border-color:var(--g);color:var(--tx);background:rgba(196,164,107,.08)}",
    ".fp-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px}",
    ".fp-row{display:block;width:100%;text-align:left;font:inherit;color:inherit;background:none;border:0;border-top:1px solid var(--ln);padding:14px 4px;cursor:pointer;transition:background .25s}",
    ".fp-row:hover,.fp-row.on{background:rgba(196,164,107,.06)}",
    ".fp-row-h{display:flex;align-items:baseline;gap:10px;font-size:20px}",
    ".fp-row-h span{flex:1;min-width:0}",
    ".fp-row-h b{font-family:Cinzel,serif;font-weight:400;color:var(--gh)}",
    ".fp-badge{flex:none;width:24px;height:24px;border-radius:50%;background:var(--gh);color:#0a0a0a;font:600 12px/24px Manrope,sans-serif;text-align:center}",
    ".fp-scale{position:relative;height:6px;margin:12px 0 8px;background:#1c1b19}",
    ".fp-scale .w{position:absolute;top:0;bottom:0;background:rgba(196,164,107,.16)}",
    ".fp-scale .m{position:absolute;top:0;bottom:0;background:rgba(196,164,107,.5)}",
    ".fp-scale .d{position:absolute;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:var(--gh);box-shadow:0 0 0 3px #0a0a0a,0 0 14px rgba(226,201,143,.6);transition:left 1s cubic-bezier(.2,.8,.2,1)}",
    ".fp-row-f{display:flex;justify-content:space-between;font-family:Manrope,sans-serif;font-size:12px;color:var(--dim)}",
    ".fp-row-f .hi{color:var(--gh)}",
    ".fp-row-f .md{color:var(--tx)}",
    // зеркало
    ".fp-mirror{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:30px}",
    ".fp-mirror figure{margin:0}",
    ".fp-mirror canvas{width:100%;aspect-ratio:4/5;display:block;border:1px solid var(--ln);border-radius:4px;background:#000}",
    ".fp-mirror figcaption{font-family:Manrope,sans-serif;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--dim);margin-top:10px;text-align:center}",
    ".fp-symv{display:flex;gap:28px;flex-wrap:wrap;margin-top:22px}",
    ".fp-symv div{font-size:17px;color:var(--dim)}",
    ".fp-symv b{display:block;font-family:Cinzel,serif;font-weight:400;font-size:30px;color:var(--gh)}",
    // разбор по частям
    ".fp-part{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:36px;align-items:center;margin-top:44px}",
    ".fp-part:nth-child(even) .fp-part-pic{order:2}",
    ".fp-part-pic canvas{width:100%;display:block;border:1px solid var(--ln);border-radius:4px}",
    ".fp-part h3{font-weight:400;font-size:34px;margin:6px 0 10px;color:var(--gh)}",
    ".fp-part p{font-size:20px;line-height:1.6;color:#d6d0c6;margin:0}",
    ".fp-part-m{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}",
    ".fp-part-m span{font-family:Manrope,sans-serif;font-size:12px;border:1px solid var(--ln);border-radius:100px;padding:5px 11px;color:var(--dim)}",
    ".fp-part-m span b{color:var(--gh);font-weight:600;margin-left:6px}",
    // план
    ".fp-plan{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:30px}",
    ".fp-step{position:relative;border:1px solid var(--ln);border-radius:4px;padding:26px 24px 24px;background:linear-gradient(160deg,rgba(196,164,107,.06),transparent 60%)}",
    ".fp-step i{font-style:normal;font-family:Cinzel,serif;font-size:40px;color:rgba(196,164,107,.35);position:absolute;right:20px;top:14px}",
    ".fp-step em{font-style:normal;font-family:Manrope,sans-serif;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--g)}",
    ".fp-step p{font-size:20px;line-height:1.5;margin:10px 0 0}",
    ".fp-note{font-family:Manrope,sans-serif;font-size:12px;color:var(--dim);line-height:1.6;margin-top:22px;max-width:70ch}",
    ".fp-end{display:flex;gap:12px;flex-wrap:wrap;margin-top:56px;padding-top:30px;border-top:1px solid var(--ln)}",
    ".fp-btn{font:inherit;font-size:19px;border-radius:100px;padding:14px 26px;cursor:pointer;border:1px solid var(--g);background:var(--g);color:#0a0a0a}",
    ".fp-btn.gh{background:none;color:var(--tx);border-color:var(--ln)}",
    // Кнопка PDF: золотая пилюля с бликом, стрелка покачивается; при сборке — кольцо и заливка, в конце — галочка.
    ".fp-dl{position:relative;overflow:hidden;display:inline-flex;align-items:center;gap:16px;font:inherit;text-align:left;padding:12px 30px 12px 12px;border-radius:100px;border:0;cursor:pointer;color:#0a0a0a;background:linear-gradient(135deg,#ecd6a0,#c4a46b 55%,#9d7f48);box-shadow:0 12px 34px -14px rgba(196,164,107,.75),inset 0 1px 0 rgba(255,255,255,.45);transition:transform .3s cubic-bezier(.2,.8,.2,1),box-shadow .3s}",
    ".fp-dl:hover{transform:translateY(-3px);box-shadow:0 20px 44px -14px rgba(196,164,107,.9),inset 0 1px 0 rgba(255,255,255,.45)}",
    ".fp-dl:active{transform:translateY(0) scale(.98)}",
    ".fp-dl::after{content:'';position:absolute;inset:0;background:linear-gradient(105deg,transparent 38%,rgba(255,255,255,.6) 50%,transparent 62%);transform:translateX(-130%);animation:fpShine 3.6s ease-in-out infinite;pointer-events:none}",
    ".fp-dl .fl{position:absolute;left:0;top:0;bottom:0;width:0;background:rgba(10,10,10,.13);transition:width 1.4s cubic-bezier(.2,.7,.2,1)}",
    ".fp-dl.busy .fl{width:88%}.fp-dl.done .fl{width:100%;transition-duration:.3s}",
    ".fp-dl i{position:relative;width:46px;height:46px;border-radius:50%;background:#0a0a0a;color:var(--g);display:grid;place-items:center;flex:none}",
    ".fp-dl i svg{grid-area:1/1;width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".fp-dl .ar{animation:fpBob 1.8s ease-in-out infinite}.fp-dl .sp,.fp-dl .ok{display:none}",
    ".fp-dl.busy .ar,.fp-dl.done .ar{display:none}.fp-dl.busy .sp{display:block;width:26px;height:26px;animation:fpSpin .9s linear infinite}",
    ".fp-dl.done .ok{display:block}.fp-dl.done .ok path{stroke-dasharray:24;stroke-dashoffset:24;animation:fpDraw .45s ease forwards}",
    ".fp-dl b{position:relative;display:block;font-weight:500;font-size:20px;line-height:1.1}",
    ".fp-dl small{position:relative;display:block;margin-top:3px;font-family:Manrope,sans-serif;font-size:11px;letter-spacing:.12em;text-transform:uppercase;opacity:.62}",
    ".fp-dl[disabled]{cursor:default}.fp-dl.busy::after{animation-duration:1.2s}",
    "@keyframes fpShine{0%,55%{transform:translateX(-130%)}100%{transform:translateX(130%)}}",
    "@keyframes fpBob{0%,100%{transform:translateY(-2px)}50%{transform:translateY(3px)}}",
    "@keyframes fpSpin{to{transform:rotate(360deg)}}@keyframes fpDraw{to{stroke-dashoffset:0}}",
    "@media (max-width:820px){.fp-mesh{aspect-ratio:1/1}.fp-hero>div:last-child{order:-1}.fp-score{font-size:96px}.fp-hero,.fp-oct,.fp-lab,.fp-part{grid-template-columns:minmax(0,1fr)}.fp-stage{top:58px;z-index:3;background:#0a0a0a;padding-bottom:8px}.fp-canvas{aspect-ratio:4/3}.fp-stage .fp-hint{display:none}.fp-part:nth-child(even) .fp-part-pic{order:0}.fp-plan{grid-template-columns:minmax(0,1fr)}.fp-mirror{gap:8px}.fp-sec{padding-top:56px}.fp-lead,.fp-verdict,.fp-part p{font-size:18px}}",
    "@media (prefers-reduced-motion:reduce){.fp-dl::after,.fp-dl .ar{animation:none}.fp-sec{transition:none;opacity:1;transform:none}.fp-poly,.fp-bar i,.fp-scale .d{transition:none}}",
    // ── Продажа: карточка Pro (пейволл «Полный разбор этого фото» и конец оплаченного разбора), экран ожидания ──
    ".fpo{--g:#c4a46b;--tx:#f0ece6;--ln:rgba(196,164,107,.16);position:relative;border:1px solid rgba(196,164,107,.42);border-radius:22px;overflow:hidden;text-align:left;color:var(--tx);background:radial-gradient(120% 70% at 50% 0%,rgba(196,164,107,.15),transparent 62%),#0b0b0b;box-shadow:0 22px 60px -28px rgba(196,164,107,.6);margin:0 0 14px;width:100%}",
    ".fpo-tag{position:absolute;top:14px;left:14px;z-index:2;font:700 10px/1 Manrope,sans-serif;letter-spacing:.24em;color:#0a0a0a;background:linear-gradient(135deg,#ecd6a0,#c4a46b);padding:6px 10px 6px 12px;border-radius:100px}",
    ".fpo-stage{position:relative;height:200px;background:#0a0a0a}.fpo-stage canvas{display:block;width:100%;height:100%}.fpo-stage .fp-cl-lbls{display:none}",
    ".fpo-stage>img{width:100%;height:100%;object-fit:cover;opacity:.5;filter:grayscale(.4) sepia(.35)}",
    ".fpo-stage::after{content:'';position:absolute;left:0;right:0;bottom:0;height:70px;background:linear-gradient(rgba(11,11,11,0),#0b0b0b);pointer-events:none}",
    ".fpo-b{position:relative;padding:2px 20px 20px}",
    ".fpo-h{font-family:'Cormorant Garamond',Georgia,serif;font-weight:400;font-size:28px;line-height:1.1;margin:0 0 6px}",
    ".fpo-s{font:13px/1.5 Manrope,sans-serif;color:#a8a29a;margin:0 0 14px}",
    ".fpo ul{list-style:none;margin:0 0 18px;padding:0;display:grid;gap:8px}",
    ".fpo li{position:relative;padding-left:22px;font:14px/1.45 Manrope,sans-serif;color:#e6e0d6}",
    ".fpo li::before{content:'';position:absolute;left:3px;top:6px;width:7px;height:7px;border:1px solid var(--g);transform:rotate(45deg)}",
    ".fpo-ex{display:block;margin:12px auto 0;background:none;border:0;padding:4px;cursor:pointer;font:13px Manrope,sans-serif;color:var(--g);text-decoration:underline;text-underline-offset:3px}",
    ".fp-exnote{margin:0 0 8px;padding:12px 16px;border:1px solid rgba(196,164,107,.4);border-radius:12px;font:13px/1.5 Manrope,sans-serif;color:#d8cfbf;background:rgba(196,164,107,.06)}",
    ".fpo .fp-dl{width:100%;padding-right:22px}.fpo .fp-dl b s{opacity:.55;font-size:.8em;margin-right:6px}",
    ".fpw{--g:#c4a46b;position:fixed;inset:0;z-index:2100;background:#0a0a0a;color:#f0ece6;display:grid;place-items:center;text-align:center;padding:24px}",
    ".fpw-st{position:relative;width:min(360px,80vw);height:min(360px,48vh);margin:0 auto 18px}.fpw-st canvas{display:block;width:100%;height:100%}.fpw-st .fp-cl-lbls{display:none}",
    ".fpw h2{font-family:'Cormorant Garamond',Georgia,serif;font-weight:400;font-size:30px;margin:0 0 8px}",
    ".fpw p{font:14px/1.5 Manrope,sans-serif;color:#a8a29a;margin:0 auto;max-width:34ch}",
    ".fpw-bar{width:200px;height:2px;margin:22px auto 0;background:rgba(196,164,107,.16);overflow:hidden;border-radius:2px}.fpw-bar i{display:block;height:100%;width:0;background:var(--g);transition:width 20s cubic-bezier(.1,.6,.2,1)}",
    ".fpw .fp-dl{margin-top:22px}",
  ].join("\n");
  function ensureCss() { if (!document.getElementById("fmpro-css")) { var st = el("style"); st.id = "fmpro-css"; st.textContent = CSS; document.head.appendChild(st); } }

  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function countUp(node, to, dec, ms) {
    var t0 = performance.now();
    (function f(now) {
      var k = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      node.textContent = (to * e).toFixed(dec);
      if (k < 1) requestAnimationFrame(f);
    })(t0);
  }
  function corners(box) {
    [["top:-1px;left:-1px", "1px 0 0 1px"], ["top:-1px;right:-1px", "1px 1px 0 0"], ["bottom:-1px;left:-1px", "0 0 1px 1px"], ["bottom:-1px;right:-1px", "0 1px 1px 0"]]
      .forEach(function (c) { var s = el("span", "fp-corner"); s.style.cssText = c[0] + ";border-width:" + c[1]; box.appendChild(s); });
  }

  // Кольцо столпа (0–10, гармония — в процентах).
  function ring(v, max, label, fmt) {
    var r = 34, C = 2 * Math.PI * r, f = Math.max(0, Math.min(1, v / max));
    return '<div class="fp-ringbox"><svg viewBox="0 0 84 84"><circle cx="42" cy="42" r="' + r + '" fill="none" stroke="#1c1b19" stroke-width="3"/>' +
      '<circle class="fp-ring" cx="42" cy="42" r="' + r + '" fill="none" stroke="#c4a46b" stroke-width="3" stroke-linecap="round" transform="rotate(-90 42 42)" ' +
      'stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + C.toFixed(1) + '" data-off="' + (C * (1 - f)).toFixed(1) + '" style="transition:stroke-dashoffset 1.6s cubic-bezier(.2,.8,.2,1)"/>' +
      '<text x="42" y="49" text-anchor="middle" fill="#e2c98f" font-family="Cinzel,serif" font-size="19">' + fmt + '</text></svg><b>' + label + '</b></div>';
  }

  // Восьмиугольник категорий: SVG, вершины растут из центра, когда секция въезжает в кадр.
  function octagon(cats) {
    var n = cats.length, R = 128, cx = 200, cy = 200, ang = function (i) { return -Math.PI / 2 + i * 2 * Math.PI / n; };
    var pt = function (i, r) { return (cx + Math.cos(ang(i)) * r).toFixed(1) + "," + (cy + Math.sin(ang(i)) * r).toFixed(1); };
    var s = '<svg viewBox="0 0 400 400">';
    [0.25, 0.5, 0.75, 1].forEach(function (k) { s += '<polygon points="' + cats.map(function (c, i) { return pt(i, R * k); }).join(" ") + '" fill="none" stroke="rgba(196,164,107,' + (k === 1 ? 0.35 : 0.12) + ')"/>'; });
    cats.forEach(function (c, i) { s += '<line x1="200" y1="200" x2="' + pt(i, R).split(",")[0] + '" y2="' + pt(i, R).split(",")[1] + '" stroke="rgba(196,164,107,.12)"/>'; });
    s += '<polygon class="fp-poly" points="' + cats.map(function (c, i) { return pt(i, R * Math.max(0.05, c.score / 10)); }).join(" ") + '" fill="rgba(196,164,107,.18)" stroke="#e2c98f" stroke-width="1.5"/>';
    cats.forEach(function (c, i) {
      var p = pt(i, R + 26).split(","), a = Math.cos(ang(i));
      s += '<text data-i="' + i + '" x="' + p[0] + '" y="' + (+p[1] + 5) + '" text-anchor="' + (Math.abs(a) < 0.3 ? "middle" : a > 0 ? "start" : "end") + '">' + esc(c.name) + ' ' + c.score.toFixed(1) + '</text>';
    });
    return s + '</svg>';
  }

  // Лаборатория: фото, повёрнутое по оси головы, камера летит к выбранной части лица.
  function lab(host, d, ms) {
    var ru = d.ru !== false, p = d.lm, img = d.photo;
    var O = mid(p[10], p[152]), phi = Math.atan2(p[152].x - p[10].x, p[152].y - p[10].y), cs = Math.cos(phi), sn = Math.sin(phi);
    var T = function (q) { var dx = q.x - O.x, dy = q.y - O.y; return { x: dx * cs - dy * sn, y: dx * sn + dy * cs }; };
    var TP = p.map(T);
    var keys = ["face", "eyes", "nose", "mouth", "jaw", "sym"];
    var names = ru ? { face: "Лицо", eyes: "Глаза и брови", nose: "Нос", mouth: "Рот", jaw: "Челюсть", sym: "Симметрия" }
                   : { face: "Face", eyes: "Eyes & brows", nose: "Nose", mouth: "Mouth", jaw: "Jaw", sym: "Symmetry" };
    function boxOf(spec) {
      var xs = spec.box.map(function (i) { return TP[i].x; }), ys = spec.box.map(function (i) { return TP[i].y; });
      var x0 = Math.min.apply(0, xs), x1 = Math.max.apply(0, xs), y0 = Math.min.apply(0, ys), y1 = Math.max.apply(0, ys), pad = (x1 - x0) * (spec.pad + 0.04);
      return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
    }
    var wrapEl = el("div", "fp-lab");
    var stage = el("div", "fp-stage"), cvBox = el("div", "fp-canvas"), cv = el("canvas");
    cvBox.appendChild(cv); corners(cvBox);
    var zb = el("div", "fp-lab-zoom", '<button type="button" data-z="1.3">+</button><button type="button" data-z="0.77">&minus;</button>');
    cvBox.appendChild(zb);
    stage.appendChild(cvBox);
    var tog = el("div", "fp-tog");
    var show = { lines: true, pts: false, photo: true };
    [["lines", ru ? "Линии" : "Lines"], ["pts", ru ? "478 точек" : "478 points"], ["photo", ru ? "Фото" : "Photo"]].forEach(function (t) {
      var b = el("button", show[t[0]] ? "on" : "", t[1]); b.type = "button";
      b.onclick = function () { show[t[0]] = !show[t[0]]; b.classList.toggle("on", show[t[0]]); };
      tog.appendChild(b);
    });
    stage.appendChild(tog);
    stage.appendChild(el("p", "fp-hint", ru ? "Тыкай замер в списке или номер на фото. Фото двигается пальцем, приближается щипком." : "Tap a measure or a number on the photo. Drag to move, pinch to zoom."));
    var side = el("div"), tabs = el("div", "fp-tabs"), list = el("div");
    side.appendChild(tabs); side.appendChild(list);
    wrapEl.appendChild(stage); wrapEl.appendChild(side);
    host.appendChild(wrapEl);

    var cur = "face", hi = 0, cam = null, target = null, user = { x: 0, y: 0, z: 1 }, badgesAt = [];
    function groupItems(key) {
      return ms.items.filter(function (it) { return CLOSEUPS[key].groups.indexOf(it.group) >= 0; });
    }
    function rowHtml(it) {
      var a = it.min - (it.max - it.min) * 0.15, b = it.max + (it.max - it.min) * 0.15, X = function (v) { return (clamp((v - a) / (b - a), 0, 1) * 100).toFixed(1) + "%"; };
      var cls = it.level === "mid" || it.level === "skip" ? "" : it.level.length === 5 ? "hi" : "md";
      return '<div class="fp-row-h">' + (it.badge ? '<i class="fp-badge">' + it.badge + '</i>' : '') + '<span>' + esc(it.name) + '</span><b>' + esc(it.txt) + '</b></div>' +
        '<div class="fp-scale"><i class="w" style="left:' + X(it.min) + ';right:calc(100% - ' + X(it.max) + ')"></i><i class="m" style="left:' + X(it.lo) + ';right:calc(100% - ' + X(it.hi) + ')"></i>' +
        (it.level === "skip" ? "" : '<i class="d" style="left:0" data-to="' + X(it.value) + '"></i>') + '</div>' +
        '<div class="fp-row-f"><span>' + (ru ? "обычно " : "typical ") + esc(it.range) + '</span><span class="' + cls + '">' + esc(it.verdict) + '</span></div>';
    }
    function select(key, badgeN) {
      cur = key; hi = badgeN || 0; user = { x: 0, y: 0, z: 1 };
      target = boxOf(CLOSEUPS[key]);
      [].forEach.call(tabs.children, function (b) { b.classList.toggle("on", b.getAttribute("data-k") === key); });
      if (list.getAttribute("data-k") !== key) {
        list.setAttribute("data-k", key); list.innerHTML = "";
        groupItems(key).forEach(function (it) {
          var r = el("button", "fp-row", rowHtml(it)); r.type = "button"; r.setAttribute("data-b", it.badge || 0);
          r.onclick = function () { select(key, it.badge || 0); };
          list.appendChild(r);
        });
        requestAnimationFrame(function () { [].forEach.call(list.querySelectorAll(".d"), function (dd) { dd.style.left = dd.getAttribute("data-to"); }); });
      }
      [].forEach.call(list.children, function (r) { r.classList.toggle("on", hi && +r.getAttribute("data-b") === hi); });
    }
    keys.forEach(function (k) { var b = el("button", "", names[k]); b.type = "button"; b.setAttribute("data-k", k); b.onclick = function () { select(k); }; tabs.appendChild(b); });

    function frame() {
      if (!host.isConnected) return;
      requestAnimationFrame(frame);
      var dpr = window.devicePixelRatio || 1, Wc = Math.round(cv.clientWidth * dpr), Hc = Math.round(cv.clientHeight * dpr);
      if (!Wc || !Hc) return;
      if (cv.width !== Wc || cv.height !== Hc) { cv.width = Wc; cv.height = Hc; }
      // Камера: плавно к цели (экспонента), плюс сдвиг и масштаб пальцем.
      var k0 = Math.min(Wc / target.w, Hc / target.h);
      var want = { cx: target.cx - user.x / (k0 * user.z), cy: target.cy - user.y / (k0 * user.z), k: k0 * user.z };
      if (!cam) cam = { cx: want.cx, cy: want.cy, k: want.k * 0.6 };
      cam.cx += (want.cx - cam.cx) * 0.12; cam.cy += (want.cy - cam.cy) * 0.12; cam.k += (want.k - cam.k) * 0.12;
      var g = cv.getContext("2d");
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = "#000"; g.fillRect(0, 0, Wc, Hc);
      var S = function (i) { var q = TP[i]; return { x: Wc / 2 + (q.x - cam.cx) * cam.k, y: Hc / 2 + (q.y - cam.cy) * cam.k }; };
      if (show.photo) {
        g.save(); g.translate(Wc / 2, Hc / 2); g.scale(cam.k, cam.k); g.translate(-cam.cx, -cam.cy); g.rotate(phi); g.translate(-O.x, -O.y);
        g.drawImage(img, 0, 0); g.restore();
        g.fillStyle = "rgba(10,10,10,0.4)"; g.fillRect(0, 0, Wc, Hc);
      }
      if (show.pts) {
        g.fillStyle = "rgba(226,201,143,0.75)";
        for (var i = 0; i < TP.length; i++) { var q = S(i); g.beginPath(); g.arc(q.x, q.y, 1.3 * dpr, 0, 7); g.fill(); }
      }
      badgesAt = [];
      if (!show.lines) return;
      var spec = CLOSEUPS[cur], tags = [];
      spec.a.forEach(function (a) {
        var kind = a[0] === "dash" || a[0] === "mid" || a[0] === "pair" ? a[0] : a[1], n = typeof a[0] === "number" ? a[0] : 0;
        var dimmed = hi && n !== hi;
        g.setLineDash([]); g.lineCap = "round";
        if (kind === "mid") {
          var t = S(10), b = S(152), dx = b.x - t.x, dy = b.y - t.y;
          g.strokeStyle = "rgba(226,201,143,0.6)"; g.lineWidth = 1.5 * dpr; g.setLineDash([8 * dpr, 6 * dpr]);
          g.beginPath(); g.moveTo(t.x - dx * 0.3, t.y - dy * 0.3); g.lineTo(b.x + dx * 0.3, b.y + dy * 0.3); g.stroke(); g.setLineDash([]);
          return;
        }
        var A = S(a[2]), B = S(a[3]), off = (a[4] || 0) * dpr * 0.6;
        if (kind === "v") B = { x: A.x, y: A.y + (TP[a[3]].y - TP[a[2]].y) * cam.k };
        if (off) { if (kind === "v") { A = { x: A.x + off, y: A.y }; B = { x: B.x + off, y: B.y }; } else { A = { x: A.x, y: A.y + off }; B = { x: B.x, y: B.y + off }; } }
        var on = hi && n === hi;
        g.strokeStyle = kind === "dash" || kind === "pair" ? "rgba(226,201,143,0.45)" : "rgba(226,201,143," + (dimmed ? 0.25 : 1) + ")";
        g.lineWidth = (kind === "pair" ? 1 : on ? 3.2 : 2.2) * dpr;
        if (kind === "dash") g.setLineDash([6 * dpr, 5 * dpr]);
        if (on) { g.shadowColor = "rgba(226,201,143,.8)"; g.shadowBlur = 12 * dpr; }
        g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke();
        g.shadowBlur = 0; g.setLineDash([]);
        g.fillStyle = g.strokeStyle;
        [A, B].forEach(function (Q) { g.beginPath(); g.arc(Q.x, Q.y, (kind === "pair" ? 2.5 : 3.5) * dpr, 0, 7); g.fill(); });
        if (n && !tags.some(function (t) { return t.n === n; })) {
          var L = Math.hypot(B.x - A.x, B.y - A.y) || 1, nx = -(B.y - A.y) / L, ny = (B.x - A.x) / L;
          if (ny > 0) { nx = -nx; ny = -ny; }
          var bx = (A.x + B.x) / 2 + nx * 20 * dpr, by = (A.y + B.y) / 2 + ny * 20 * dpr;
          for (var tr = 0; tr < 8 && tags.some(function (t) { return Math.hypot(t.x - bx, t.y - by) < 26 * dpr; }); tr++) {
            var st = 26 * dpr * Math.ceil((tr + 1) / 2) * (tr % 2 ? -1 : 1);
            bx = (A.x + B.x) / 2 + nx * 20 * dpr + (B.x - A.x) / L * st; by = (A.y + B.y) / 2 + ny * 20 * dpr + (B.y - A.y) / L * st;
          }
          tags.push({ n: n, x: bx, y: by, dim: dimmed });
        }
      });
      tags.forEach(function (t) {
        g.globalAlpha = t.dim ? 0.45 : 1;
        g.fillStyle = "#e2c98f"; g.beginPath(); g.arc(t.x, t.y, 11 * dpr, 0, 7); g.fill();
        g.fillStyle = "#0a0a0a"; g.font = "600 " + (12 * dpr) + "px Manrope, sans-serif"; g.textAlign = "center"; g.fillText(String(t.n), t.x, t.y + 4.3 * dpr);
        g.globalAlpha = 1; g.textAlign = "left";
        badgesAt.push({ n: t.n, x: t.x / dpr, y: t.y / dpr });
      });
    }

    // Пальцем: тап по номеру — выбор замера, протяжка — сдвиг, щипок/кнопки — масштаб.
    var ptrs = {}, drag = null, pinch = null, moved = 0;
    var nPtr = function () { return Object.keys(ptrs).length; };
    var gap = function () { var v = Object.keys(ptrs).map(function (k) { return ptrs[k]; }); return Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y); };
    cv.addEventListener("pointerdown", function (e) {
      ptrs[e.pointerId] = { x: e.clientX, y: e.clientY }; moved = 0;
      try { cv.setPointerCapture(e.pointerId); } catch (er) {}
      if (nPtr() === 2) { drag = null; pinch = { d0: gap(), z0: user.z }; } else drag = { x: e.clientX, y: e.clientY, ux: user.x, uy: user.y };
    });
    cv.addEventListener("pointermove", function (e) {
      if (!ptrs[e.pointerId]) return;
      ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
      var dpr = window.devicePixelRatio || 1;
      if (pinch && nPtr() === 2) { user.z = clamp(pinch.z0 * gap() / pinch.d0, 0.6, 4); return; }
      if (!drag) return;
      moved = Math.max(moved, Math.hypot(e.clientX - drag.x, e.clientY - drag.y));
      user.x = drag.ux + (e.clientX - drag.x) * dpr; user.y = drag.uy + (e.clientY - drag.y) * dpr;
    });
    function up(e) {
      delete ptrs[e.pointerId];
      if (nPtr() < 2) pinch = null;
      if (drag && moved < 6) {
        var r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        var hit = badgesAt.filter(function (b) { return Math.hypot(b.x - x, b.y - y) < 18; })[0];
        if (hit) select(cur, hit.n === hi ? 0 : hit.n);
      }
      if (nPtr() === 0) drag = null;
    }
    cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
    cv.addEventListener("wheel", function (e) { if (!e.ctrlKey) return; e.preventDefault(); user.z = clamp(user.z * Math.exp(-e.deltaY * 0.01), 0.6, 4); }, { passive: false });
    zb.onclick = function (e) { var z = e.target.getAttribute && e.target.getAttribute("data-z"); if (z) user.z = clamp(user.z * +z, 0.6, 4); };
    select("face");
    requestAnimationFrame(frame);
    return { select: select };
  }

  // Зеркальные половины: лицо выпрямлено по оси, половина отражена на вторую сторону.
  function mirrors(host, d) {
    var p = d.lm, img = d.photo;
    var O = mid(p[10], p[152]), phi = Math.atan2(p[152].x - p[10].x, p[152].y - p[10].y), cs = Math.cos(phi), sn = Math.sin(phi);
    var T = function (q) { var dx = q.x - O.x, dy = q.y - O.y; return { x: dx * cs - dy * sn, y: dx * sn + dy * cs }; };
    var MID = [10, 151, 9, 168, 6, 197, 195, 5, 4, 1, 2, 164, 0, 17, 18, 200, 199, 175, 152];
    var mx = MID.reduce(function (s, i) { return s + T(p[i]).x; }, 0) / MID.length;
    var top = T(p[10]).y, bot = T(p[152]).y, h = (bot - top) * 1.5, w = h * 0.8, cy = (top + bot) / 2 - (bot - top) * 0.06;
    var CW = 640, CH = 800, k = CH / h;
    var base = document.createElement("canvas"); base.width = CW; base.height = CH;
    var b = base.getContext("2d");
    b.translate(CW / 2, CH / 2); b.scale(k, k); b.translate(-mx, -cy); b.rotate(phi); b.translate(-O.x, -O.y); b.drawImage(img, 0, 0);
    var figs = [["orig", d.ru !== false ? "Как на фото" : "As shot"], ["L", d.ru !== false ? "Левая сторона снимка ×2" : "Left side ×2"], ["R", d.ru !== false ? "Правая сторона снимка ×2" : "Right side ×2"]];
    figs.forEach(function (f) {
      var fig = el("figure"), c = el("canvas"); c.width = CW; c.height = CH;
      var g = c.getContext("2d");
      if (f[0] === "orig") g.drawImage(base, 0, 0);
      else {
        // «Левая» — левая половина на снимке; вторая половина — её отражение по оси лица.
        var keepLeft = f[0] === "L";
        g.save(); g.beginPath(); g.rect(keepLeft ? 0 : CW / 2, 0, CW / 2, CH); g.clip(); g.drawImage(base, 0, 0); g.restore();
        g.save(); g.beginPath(); g.rect(keepLeft ? CW / 2 : 0, 0, CW / 2, CH); g.clip(); g.translate(CW, 0); g.scale(-1, 1); g.drawImage(base, 0, 0); g.restore();
      }
      g.strokeStyle = "rgba(226,201,143,.35)"; g.setLineDash([8, 8]); g.beginPath(); g.moveTo(CW / 2, 0); g.lineTo(CW / 2, CH); g.stroke();
      fig.appendChild(c); fig.appendChild(el("figcaption", "", f[1]));
      host.appendChild(fig);
    });
  }

  // Статичный крупный план для текста разбора — тот же рисунок, что в PDF.
  function partPic(d, key) {
    var spec = CLOSEUPS[key]; if (!spec) return null;
    var c = document.createElement("canvas"), w = 900, s2 = {};
    Object.keys(spec).forEach(function (k) { s2[k] = spec[k]; });
    s2.h = Math.round(w * 0.72);
    c.width = w; c.height = s2.h;
    closeup(c.getContext("2d"), d.photo, d.lm, s2, 0, 0, w);
    return c;
  }

  function mountWeb(d) {
    var ru = d.ru !== false, ms = d.measures;
    ensureCss();
    ms.items.forEach(function (it) { if (BADGES[it.key]) it.badge = BADGES[it.key]; });
    var root = el("div", "fp"), inn = el("div", "fp-in");
    root.appendChild(inn);
    var top = el("div", "fp-top", '<span class="fp-logo">FACERATE</span><button class="fp-x" type="button" aria-label="' + (ru ? "Закрыть" : "Close") + '">✕</button>');
    inn.appendChild(top);
    function sec(n, eyebrow, title, lead) {
      var s = el("section", "fp-sec");
      s.appendChild(el("div", "fp-eb", '<span class="fp-num">' + n + '</span>' + esc(eyebrow)));
      if (title) s.appendChild(el("h2", "fp-h", esc(title)));
      if (lead) s.appendChild(el("p", "fp-lead", esc(lead)));
      inn.appendChild(s);
      return s;
    }

    // 01 — герой: сетка из точек + балл
    var hero = sec("01", (ru ? "Pro-разбор · " : "Pro report · ") + d.date, null);
    var hg = el("div", "fp-hero"), meshBox = el("div", "fp-mesh"), meshHost = el("div");
    meshBox.appendChild(meshHost); corners(meshBox); meshBox.appendChild(el("div", "mesh3d-status fp-cl-st"));
    var left = el("div"); left.appendChild(meshBox);
    var chips = el("div", "fp-chips"); left.appendChild(chips);
    var hint = el("p", "fp-hint", ru ? "Лицо собрано из 478 точек твоего фото. Крути пальцем, приближай щипком." : "Your face, rebuilt from 478 points. Drag to turn, pinch to zoom.");
    left.appendChild(hint);
    var right = el("div");
    right.innerHTML = '<div class="fp-eb">' + (ru ? "Общий балл" : "Overall") + '</div><div class="fp-score"><span>0.0</span><small>/8</small></div>' +
      '<div class="fp-tier">' + esc(d.tier || "") + '</div><p class="fp-verdict">' + esc(d.verdict || "") + '</p>';
    var pil = d.pillars || {};
    right.appendChild(el("div", "fp-rings",
      ring(pil.harm || 0, 10, ru ? "Гармония" : "Harmony", Math.round((pil.harm || 0) * 10) + "%") +
      ring(pil.ang || 0, 10, "Angularity", (pil.ang || 0).toFixed(1)) +
      ring(pil.dim || 0, 10, "Dimorphism", (pil.dim || 0).toFixed(1)) +
      ring(pil.misc || 0, 10, "Misc", (pil.misc || 0).toFixed(1))));
    hg.appendChild(left); hg.appendChild(right); hero.appendChild(hg);
    hero.classList.add("on");

    // 02 — восемь категорий
    var s2 = sec("02", ru ? "Оценки модели · 0–10" : "Model ratings · 0–10", ru ? "Восемь категорий" : "Eight categories",
      ru ? "Балл PSL считается из этих восьми оценок. Нажми на категорию — откроется, что её решило." : "Your PSL comes from these eight ratings. Tap one to see what decided it.");
    var og = el("div", "fp-oct"), cl = el("div");
    og.innerHTML = octagon(d.cats);
    d.cats.forEach(function (c, i) {
      var r = el("div", "fp-cat", '<div class="fp-cat-h"><span>' + esc(c.name) + '</span><b>' + c.score.toFixed(1) + '</b></div><div class="fp-bar"><i data-w="' + c.score * 10 + '%"></i></div><p>' + esc(c.text) + '</p>');
      r.onclick = function () { openCat(i); };
      cl.appendChild(r);
    });
    function openCat(i) {
      [].forEach.call(cl.children, function (r, j) { r.classList.toggle("open", j === i && !r.classList.contains("open")); });
      [].forEach.call(og.querySelectorAll("text"), function (t) { t.classList.toggle("on", +t.getAttribute("data-i") === i); });
    }
    og.querySelector("svg").addEventListener("click", function (e) { var i = e.target.getAttribute && e.target.getAttribute("data-i"); if (i != null) openCat(+i); });
    og.appendChild(cl); s2.appendChild(og);

    // 03 — лаборатория замеров
    var s3 = sec("03", ru ? "Замеры по 478 точкам · среди мужчин" : "478-point measurements · among men", ru ? "Лаборатория" : "The lab",
      ru ? "Шкала — разброс у взрослых мужчин, светлая полоса — где половина людей. Замер описывает лицо, а не оценивает: «выше обычного» не значит «лучше»."
         : "The scale is the spread among adult men; the bright band holds half of them. A measure describes, it does not judge.");
    lab(s3, d, ms);

    // 04 — зеркало
    var symIt = ms.items.filter(function (it) { return it.group === "sym"; });
    var s4 = sec("04", ru ? "Симметрия" : "Symmetry", ru ? "Две левые, две правые" : "Two lefts, two rights",
      ru ? "Лицо выпрямлено по оси, одна половина отражена на место второй. Чем меньше разница между двумя картинками справа, тем симметричнее лицо. Идеально ровных лиц не бывает."
         : "The face is straightened and one half mirrored onto the other. The closer the two right images, the more symmetric the face.");
    var mir = el("div", "fp-mirror"); mirrors(mir, d); s4.appendChild(mir);
    s4.appendChild(el("div", "fp-symv", symIt.map(function (it) {
      return it.level === "skip" ? '<div><b>—</b>' + esc(it.verdict) + '</div>'
        : '<div><b>' + Math.round(it.value) + '%</b>' + (ru ? "лиц менее симметричны, чем это. " : "of faces are less symmetric than this. ") + esc(it.verdict.charAt(0).toUpperCase() + it.verdict.slice(1)) + '.</div>';
    }).join("")));

    // 05 — разбор по частям: текст вперемешку с крупными планами
    var s5 = sec("05", ru ? "Разбор ИИ" : "AI analysis", ru ? "По частям лица" : "Feature by feature", null);
    var partsBox = el("div");
    (d.parts || []).forEach(function (pt) {
      var row = el("div", "fp-part"), pic = el("div", "fp-part-pic"), txt = el("div");
      var c = partPic(d, pt.key in CLOSEUPS ? pt.key : "face");
      if (c) pic.appendChild(c);
      var spec = CLOSEUPS[pt.key];
      var its = spec ? ms.items.filter(function (it) { return spec.groups.indexOf(it.group) >= 0 && it.level !== "skip"; }) : [];
      txt.innerHTML = '<h3>' + esc(pt.title) + '</h3><p>' + esc(pt.text) + '</p>' +
        (its.length ? '<div class="fp-part-m">' + its.map(function (it) { return '<span>' + esc(it.name) + '<b>' + esc(it.txt) + '</b></span>'; }).join("") + '</div>' : "");
      row.appendChild(pic); row.appendChild(txt); partsBox.appendChild(row);
    });
    s5.appendChild(partsBox);

    // 06 — план
    var s6 = sec("06", ru ? "Что делать" : "What to do", ru ? "Персональный план" : "Personal plan", null);
    var plan = el("div", "fp-plan");
    (d.plan || []).forEach(function (t, i) {
      var m = /^(Софтмакс|Хардмакс|Softmax|Hardmax)\s*:\s*/i.exec(t);
      plan.appendChild(el("div", "fp-step", '<i>' + ("0" + (i + 1)).slice(-2) + '</i>' + (m ? '<em>' + esc(m[1]) + '</em>' : '') + '<p>' + esc(m ? t.charAt(m[0].length).toUpperCase() + t.slice(m[0].length + 1) : t) + '</p>'));
    });
    s6.appendChild(plan);
    s6.appendChild(el("p", "fp-note", ru ? "Разбор сделан ИИ по одному фото и не является медицинским заключением. Перед любыми процедурами — только очная консультация врача." : "Made by AI from one photo; not a medical opinion. See a doctor in person before any procedure."));
    var end = el("div", "fp-end");
    var bPdf = el("button", "fp-dl", '<span class="fl"></span><i>'
      + '<svg class="ar" viewBox="0 0 24 24"><path d="M12 4v12M6.5 10.5 12 16l5.5-5.5M5 20h14"/></svg>'
      + '<svg class="sp" viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 1-9 9" /></svg>'
      + '<svg class="ok" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></i><span><b></b><small></small></span>');
    bPdf.type = "button";
    var pdfLabel = function (t, sub) { bPdf.querySelector("b").textContent = t; bPdf.querySelector("small").textContent = sub; };
    pdfLabel(ru ? "Скачать PDF" : "Download PDF", ru ? "Весь разбор · A4" : "Full report · A4");
    bPdf.onclick = function () {
      var t0 = Date.now(); bPdf.disabled = true; bPdf.className = "fp-dl busy"; pdfLabel(ru ? "Собираем PDF…" : "Building PDF…", ru ? "несколько секунд" : "a few seconds");
      loadFonts().then(function () {
        // Сборка синхронная и тяжёлая: даём браузеру сначала нарисовать состояние «собираем».
        setTimeout(function () {
          var blob = pdf(render(d), 0.86), a = document.createElement("a");
          a.href = URL.createObjectURL(blob); a.download = "facerate-pro-" + String(d.date).replace(/\D/g, "") + ".pdf"; a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 30000);
          // На быстром компьютере файл готов мгновенно — держим «собираем» хотя бы 0.9 с, иначе заливка не видна.
          setTimeout(function () {
            bPdf.className = "fp-dl done"; pdfLabel(ru ? "Готово" : "Done", ru ? "файл в загрузках" : "saved to downloads");
            setTimeout(function () { bPdf.disabled = false; bPdf.className = "fp-dl"; pdfLabel(ru ? "Скачать PDF" : "Download PDF", ru ? "Весь разбор · A4" : "Full report · A4"); }, 2600);
          }, Math.max(0, 900 - (Date.now() - t0)));
        }, 60);
      });
    };
    end.appendChild(bPdf);
    s6.appendChild(end);

    document.body.appendChild(root);
    document.documentElement.style.overflow = "hidden";
    var mesh = d.noPhoto ? null : cloud(meshHost, d.work || window.cleanImageCanvas, d.lm, ms, ru, chips, meshBox.querySelector(".fp-cl-st"));
    if (mesh) hint.textContent = ru ? "Слепок из точек твоего фото. Тяни, чтобы повернуть; двойное касание — анфас." : "A cast made of your photo's points. Drag to turn; double-tap to face front.";
    else meshBox.querySelector(".fp-cl-st").remove();
    if (!mesh && window.mesh3dMount && (window.MESH3D_EDGES || d.edges)) {
      var pick = ["tilt", "eyeInter", "alarInter", "mouthIpd", "jawCheek", "midLow", "fwhr", "sym"];
      var SHORT = ru ? { tilt: "Наклон глаз", eyeInter: "Глаз / межглазье", alarInter: "Нос / межглазье", mouthIpd: "Рот / зрачки", jawCheek: "Челюсть / скулы", midLow: "Средняя / нижняя", fwhr: "FWHR", sym: "Симметрия" }
                     : { tilt: "Canthal tilt", eyeInter: "Eye / gap", alarInter: "Nose / gap", mouthIpd: "Mouth / pupils", jawCheek: "Jaw / cheeks", midLow: "Mid / lower", fwhr: "FWHR", sym: "Symmetry" };
      var meas = [];
      pick.forEach(function (key) {
        var it = ms.items.filter(function (x) { return x.key === key && x.level !== "skip"; })[0]; if (!it) return;
        var spec = null; Object.keys(CLOSEUPS).forEach(function (k) { if (CLOSEUPS[k].groups.indexOf(it.group) >= 0) spec = CLOSEUPS[k]; });
        var lines = key === "sym" ? [[10, 152]].concat(MESH_PAIRS) : spec.a.filter(function (a) { return a[0] === it.badge; }).map(function (a) { return [a[2], a[3]]; });
        if (!lines.length) return;
        meas.push({ s: SHORT[key], c: SHORT[key], v: it.value, at: lines[0][1], lines: lines, faint: key === "sym", above: key === "sym", fmt: function () { return it.txt; } });
      });
      mesh = window.mesh3dMount(meshHost, { lm: d.lm, matrix: d.matrix, photo: d.canvas || null, measures: meas, chips: chips, edges: d.edges });
    }
    var io = new IntersectionObserver(function (en) {
      en.forEach(function (e) {
        if (!e.isIntersecting) return;
        var s = e.target; s.classList.add("on"); io.unobserve(s);
        [].forEach.call(s.querySelectorAll(".fp-bar i"), function (b) { b.style.width = b.getAttribute("data-w"); });
      });
    }, { root: root, threshold: 0.15 });
    [].forEach.call(inn.querySelectorAll(".fp-sec"), function (s) { io.observe(s); });
    setTimeout(function () {
      countUp(right.querySelector(".fp-score span"), d.score, 1, 1800);
      [].forEach.call(right.querySelectorAll(".fp-ring"), function (c) { c.style.strokeDashoffset = c.getAttribute("data-off"); });
    }, 300);
    function close() { if (mesh) mesh.stop(); io.disconnect(); root.remove(); document.documentElement.style.overflow = ""; }
    top.querySelector(".fp-x").onclick = close;
    return { close: close, el: root };
  }
  // Слепок из десятков тысяч точек, как в досье: цвет и яркость — с фото, рельеф — из сетки MediaPipe,
  // волосы и плечи — по маске человека. Сцену строит fmDossier.lib.buildScene (app.js), здесь только
  // свой кадр в своём окне. Нет WebGL или досье — null, тогда герой показывает каркасную сетку.
  function cloud(host, work, lm, ms, ru, chipsBox, statusBox) {
    var L = window.fmDossier && window.fmDossier.lib;
    if (!L || !work || !lm || !window.MESH3D_EDGES || !window._fmFL) return null;
    var cv = document.createElement("canvas"), gl = cv.getContext("webgl", { antialias: true, alpha: false, powerPreference: "high-performance" });
    if (!gl) return null;
    host.appendChild(cv);
    var labels = el("div", "fp-cl-lbls"); host.appendChild(labels);
    var G;
    try { G = { pts: L.program(gl, L.PTS_VS, L.PTS_FS, ["aPos", "aAtt"]), ln: L.program(gl, L.LN_VS, L.LN_FS, ["aPos"]) }; } catch (e) { cv.remove(); labels.remove(); return null; }
    ["bPts", "bWire", "bMeas"].forEach(function (k) { G[k] = gl.createBuffer(); });
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthFunc(gl.LESS); gl.clearColor(0.039, 0.039, 0.039, 1);
    var still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    var mat = L.mat, S = null, raf = 0, T0 = 0, last = 0, alive = true, seen = true;
    var ease = function (x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
    // Замеры на слепке — те же числа, что в лаборатории (pro.js), а не замеры досье: иначе в одном отчёте два fWHR.
    var val = function (k) { var it = ms.items.filter(function (x) { return x.key === k && x.level !== "skip"; })[0]; return it ? it.txt : null; };
    var MEAS = [[227, 447, "fwhr", "FWHR"], [172, 397, "jawCheek", ru ? "Челюсть / скулы" : "Jaw / cheeks", 1], [362, 263, "tilt", ru ? "Наклон глаз" : "Canthal tilt"], [133, 33], [9, 2], [2, 152, "midLow", ru ? "Средняя / нижняя" : "Mid / lower"]];
    var MODES = { portrait: { dim: 1, wire: 0, meas: 0 }, mesh: { dim: 0.16, wire: 1, meas: 0 }, measure: { dim: 0.5, wire: 0.1, meas: 1 } };
    var mode = "portrait", cur = { dim: 1, wire: 0, meas: 0 }, user = { yaw: 0, pitch: 0, drag: null };
    var btns = [["portrait", ru ? "Портрет" : "Portrait"], ["mesh", ru ? "Сетка" : "Mesh"], ["measure", ru ? "Замеры" : "Measures"]].map(function (m) {
      var b = el("button", "mesh3d-chip" + (m[0] === mode ? " on" : ""), esc(m[1])); b.type = "button";
      b.onclick = function () { mode = m[0]; btns.forEach(function (x) { x.classList.toggle("on", x === b); }); wake(); };
      chipsBox.appendChild(b); return b;
    });
    function upload() {
      var put = function (b, d) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW); };
      put(G.bPts, S.pts); put(G.bWire, S.wire); put(G.bMeas, new Float32Array(MEAS.length * 6));
      labels.innerHTML = MEAS.map(function (x, i) { var v = x[2] && val(x[2]); return v ? '<div data-i="' + i + '">' + esc(x[3]) + " <b>" + esc(v) + "</b></div>" : ""; }).join("");
      if (statusBox) statusBox.innerHTML = (ru ? "Слепок · " : "Cast · ") + S.n.toLocaleString(ru ? "ru-RU" : "en-US") + (ru ? " точек" : " points");
    }
    function frame(now) {
      raf = 0; if (!alive || !S) return;
      var dpr = Math.min(window.devicePixelRatio || 1, L.LOW ? 1.5 : 2), w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      gl.viewport(0, 0, cv.width, cv.height);
      var t = still ? 99 : (now - T0) / 1000, e = function (a, b) { return ease((t - a) / (b - a)); };
      var form = e(0.7, 2.6), burst = Math.pow(Math.sin(Math.PI * clamp((t - 0.35) / 2.1, 0, 1)), 2) * 0.42, intro = e(0, 0.8);
      var auto = t < 3.4 ? e(1.1, 3.4) * 0.44 : 0.44 * Math.cos((t - 3.4) * 0.42);
      var dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
      var kf = 1 - Math.exp(-dt * 4.5);
      for (var k in cur) cur[k] += (MODES[mode][k] - cur[k]) * kf;
      var yaw = auto * (user.drag || user.held ? 0 : 1) + user.yaw, pitch = user.pitch - 0.04;
      var fov = 0.5, D = (S.spanY * 1.04) / (2 * Math.tan(fov / 2));
      var MVP = mat.mul(mat.persp(fov, w / h, 0.1, 50), mat.mul(mat.trans(0, S.offY, -D), mat.mul(mat.rotX(pitch), mat.rotY(yaw))));
      var ph = ((t - 3.6) % 6.5) / 1.7, uWave = t > 3.6 && ph < 1 ? 1.9 - ph * 3.8 : 99;
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.useProgram(G.pts.p); gl.bindBuffer(gl.ARRAY_BUFFER, G.bPts);
      gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      var u = G.pts.u;
      gl.uniformMatrix4fv(u.uMVP, false, MVP); gl.uniform1f(u.uForm, form); gl.uniform1f(u.uBurst, burst); gl.uniform1f(u.uTime, t);
      gl.uniform1f(u.uSize, (cv.height / 2) / (Math.tan(fov / 2) * D) * S.cell * 1.2); gl.uniform1f(u.uWave, uWave); gl.uniform1f(u.uDim, intro * cur.dim); gl.uniform1f(u.uD, D);
      gl.drawArrays(gl.POINTS, 0, S.n);
      gl.disable(gl.DEPTH_TEST); gl.disableVertexAttribArray(1);
      gl.useProgram(G.ln.p); u = G.ln.u; gl.uniformMatrix4fv(u.uMVP, false, MVP); gl.uniform1f(u.uForm, form);
      var lines = function (buf, n, a, kind) { if (a < 0.01) return; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0); gl.uniform4f(u.uColor, 0.86, 0.72, 0.42, a); gl.drawArrays(kind === undefined ? gl.LINES : kind, 0, n); };
      lines(G.bWire, S.wire.length / 3, cur.wire * 0.34);
      var mp = clamp(cur.meas * 1.15, 0, 1), md = new Float32Array(MEAS.length * 6);
      MEAS.forEach(function (x, i) { var A = S.P[x[0]], B = S.P[x[1]]; md.set([A[0], A[1], A[2] + 0.03, A[0] + (B[0] - A[0]) * mp, A[1] + (B[1] - A[1]) * mp, A[2] + 0.03 + (B[2] - A[2]) * mp], i * 6); });
      gl.bindBuffer(gl.ARRAY_BUFFER, G.bMeas); gl.bufferSubData(gl.ARRAY_BUFFER, 0, md);
      lines(G.bMeas, MEAS.length * 2, cur.meas * 1.6); lines(G.bMeas, MEAS.length * 2, cur.meas * 1.6, gl.POINTS);
      var proj = function (v) { var x = v[0], y = v[1], z = v[2] * form, q = MVP[3] * x + MVP[7] * y + MVP[11] * z + MVP[15]; return [((MVP[0] * x + MVP[4] * y + MVP[8] * z + MVP[12]) / q * 0.5 + 0.5) * w, (1 - ((MVP[1] * x + MVP[5] * y + MVP[9] * z + MVP[13]) / q * 0.5 + 0.5)) * h]; };
      [].forEach.call(labels.children, function (lb) {
        var mm = MEAS[lb.getAttribute("data-i")], A = proj(S.P[mm[0]]), B = proj(S.P[mm[1]]), vert = Math.abs(B[1] - A[1]) > Math.abs(B[0] - A[0]);
        var x = vert ? Math.max(A[0], B[0]) + 10 : (A[0] + B[0]) / 2 - lb.offsetWidth / 2, y = vert ? (A[1] + B[1]) / 2 - 9 : mm[4] ? Math.max(A[1], B[1]) + 8 : Math.min(A[1], B[1]) - 26;
        lb.style.transform = "translate(" + clamp(x, 6, w - lb.offsetWidth - 6) + "px," + y + "px)"; lb.style.opacity = clamp(cur.meas * 1.4 - 0.3, 0, 1);
      });
      if (seen && !document.hidden) raf = requestAnimationFrame(frame);
    }
    function wake() { if (!raf && S && alive && seen && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } }
    cv.onpointerdown = function (e) { user.drag = { x: e.clientX, y: e.clientY, yaw: user.yaw, pitch: user.pitch }; user.held = true; cv.setPointerCapture(e.pointerId); };
    cv.onpointermove = function (e) {
      // По одному фото затылка нет: дальше ~40° слепок разваливается, поэтому крутим в этих пределах.
      if (user.drag) { user.yaw = clamp(user.drag.yaw + (e.clientX - user.drag.x) * 0.009, -0.7, 0.7); user.pitch = clamp(user.drag.pitch + (e.clientY - user.drag.y) * 0.006, -0.28, 0.28); }
    };
    cv.onpointerup = cv.onpointercancel = function () { user.drag = null; };
    cv.ondblclick = function () { user.yaw = user.pitch = 0; user.held = false; };
    var io = "IntersectionObserver" in window ? new IntersectionObserver(function (es) { seen = es[0].isIntersecting; wake(); }) : null;
    if (io) io.observe(cv);
    document.addEventListener("visibilitychange", wake);
    // Маска человека: без неё стена за спиной слипается с головой. Не вышла — слепок без причёски, как раньше.
    var seg = window._fmSeg && window._fmSeg.src === work ? Promise.resolve() : (window.segPerson ? window.segPerson(work).then(function (m) { if (m) window._fmSeg = m; }) : Promise.resolve());
    // 08.12.2026: на медленной сети модель маски (selfie_segmenter) грузилась бесконечно, и карточка Pro
    // стояла чёрной. Ждём маску не дольше 5 с — без неё слепок просто без причёски. Сцена не собралась —
    // вместо чёрного холста тусклое фото.
    var fallback = function () { cv.remove(); labels.remove(); var im = el("img"); im.alt = ""; try { im.src = work.toDataURL("image/jpeg", 0.7); host.appendChild(im); } catch (e) {} };
    Promise.race([seg.catch(function () {}), new Promise(function (r) { setTimeout(r, 5000); })]).then(function () {
      if (!alive) return;
      try { S = L.buildScene(work, lm); } catch (e) { console.warn("pro cloud", e); fallback(); return; }
      upload(); T0 = performance.now(); wake();
    });
    return { stop: function () { alive = false; cancelAnimationFrame(raf); if (io) io.disconnect(); document.removeEventListener("visibilitychange", wake); } };
  }
  var MESH_PAIRS = [[33, 263], [133, 362], [70, 300], [105, 334], [129, 358], [61, 291], [172, 397], [148, 377], [234, 454]];

  // ───────────────────────── Текст Pro: второй запрос поверх обычного разбора ─────────────────────────
  // Балл и восемь оценок берутся из обычного разбора (он детерминирован и кэшируется по фото), Pro их
  // не пересчитывает: иначе за 349 ₽ человек мог бы увидеть другой балл, чем в бесплатном. Модели
  // отдаём её же оценки и наши замеры словами, просим текст по частям и план.
  var PARTS = [
    ["eyes", "ГЛАЗА_И_БРОВИ", "Глаза и брови", "Eyes & brows", ["eyes", "brows"], "EYES"],
    ["nose", "НОС", "Нос", "Nose", ["nose"], "NOSE"],
    ["mouth", "РОТ_И_ГУБЫ", "Рот и губы", "Mouth & lips", ["mouth"], "MOUTH"],
    ["jaw", "ЧЕЛЮСТЬ_И_ПОДБОРОДОК", "Челюсть и подбородок", "Jaw & chin", ["jaw"], "ANGULARITY"],
    ["face", "ПРОПОРЦИИ_И_СИММЕТРИЯ", "Пропорции и симметрия", "Proportions & symmetry", ["face", "sym"], "HARMONY"],
    ["skin", "КОЖА_И_ВОЛОСЫ", "Кожа и волосы", "Skin & hair", [], "SKIN"],
  ];
  function proPrompt(report, ms, ru) {
    var meas = PARTS.map(function (pt) {
      var its = ms.items.filter(function (it) { return pt[4].indexOf(it.group) >= 0 && it.level !== "skip"; });
      if (!its.length) return "";
      return pt[1] + ":\n" + its.map(function (it) {
        return "- " + (ROW_EN[it.key] || it.key) + " = " + it.txt + " -> " + (it.key === "sym" ? SYM_EN : VERD_EN)[it.level] + " (half of adult men: " + it.range + ")";
      }).join("\n");
    }).filter(Boolean).join("\n\n");
    return "You are the analyst who already rated this face. Your earlier report is below; its ten numbers are FINAL -- never change, restate or contradict them, never name a tier (MTN, HTN, Chadlite, Chad, LTN, Sub-3) and never give an overall number."
      + (ru ? " Write in Russian, plain and specific, addressing the person as \"ты\"; the hints here are in English, they are instructions only." : " Write in English, addressing the person as \"you\".")
      + "\n\nYOUR EARLIER REPORT:\n" + String(report || "").slice(0, 3500)
      + "\n\nLANDMARK MEASUREMENTS of this photo (MediaPipe, about 5% error per measure; each compared with adult men; a ratio \"A to B\" below 1 means A is SMALLER than B, above 1 means larger):\n" + meas
      + "\n\nRULES:\n"
      + "1. Every part text is 3-4 sentences, at most 70 words: what is actually visible in the photo, what the measurements say IN WORDS (you may quote one number), and what that does to the overall look.\n"
      + "2. Agree with your own ratings: a feature rated below 5 is not a strength, one rated 6.5 or more is not a weakness.\n"
      + "3. Use ONLY the measurements listed above. One that is not listed was not measured on this photo: say nothing about it. Keep the measured strength: typical is never wide, narrow, long, short or compact; slightly stays slightly; well above/below stays clearly. A measurement is a description, not a verdict: above typical does not mean better. If it disagrees with what the photo plainly shows (expression, hair over the face), say the photo is the better guide.\n"
      + "4. SYMMETRY: the rank is computed on a 3D mesh with the head turn already removed -- never explain a low rank away by head turn, tilt or expression. If it is low, name what is uneven if you can see it (brow or eye height, nose or chin off-centre, one cheek fuller); if you cannot, say the difference is small and shows on measurement. If symmetry is not listed, give no number for it.\n"
      + "5. Plain everyday words, no anatomy jargon (no: кантальный, кантусный, периорбитальный, периоральный, вермильон, латеральный, мандибулярный, эпидермис, архитектоника). No flattery words (no: идеально, идеальный, эталонно, превосходно, исключительно, модельный, безупречно, великолепный) -- describe, do not praise.\n"
      + "6. Only mention acne, scars, redness, hairline loss or dark circles if you can actually see them. No diagnoses and no promises.\n\n"
      + "Reply STRICTLY in this format, plain text, no markdown, keys exactly as given in Cyrillic:\n\n"
      + PARTS.map(function (pt) { return pt[1] + ":\n<text>"; }).join("\n\n")
      + "\n\nПЛАН:\n5-7 numbered lines. Each line starts with \"Софтмакс:\", names the concrete action and which part of THIS face it improves and why, one or two sentences. Only things a person does on their own: haircut and styling, beard or stubble, brows, skincare, glasses, posture, photo angles, training, sleep. Every line must target something from this report: one of the lowest-rated parts, a measurement marked well above/below typical, or a problem visible in the photo -- never a problem you did not name in the parts above. No generic skincare (SPF, vitamin C, peptides, lip balm, eye cream) unless SKIN is below 6 or you named that exact skin problem. NO SURGERY AND NO PROCEDURES: never name or hint at an operation, injection, filler, implant, otoplasty, rhinoplasty, jaw surgery, blepharoplasty or any clinic treatment, and never write a line saying surgery is or is not needed. If nothing from the list helps a part, leave that part out of the plan -- do not send the person to any doctor or clinic. Body fat only if the photo shows facial puffiness, and never more than 2-5 kg.";
  }
  var ROW_EN = { tilt: "Canthal tilt", eyeInter: "Eye width to intercanthal distance", eyeOpen: "Eye opening (height to width)", esr: "Interpupillary distance to face width (ESR)",
    browEye: "Brow height above the eye", alarInter: "Nose width to intercanthal distance", noseLen: "Nose length to face length", alarMouth: "Nose width to mouth width",
    lipRatio: "Lips, upper to lower", mouthIpd: "Mouth width to interpupillary distance", philChin: "Philtrum to chin height", jawCheek: "Jaw to cheekbone width",
    chinJaw: "Chin width to jaw width", chinLow: "Chin share of the lower third", fwhr: "Facial width-to-height (fWHR)", midface: "Midface ratio", midLow: "Middle to lower third",
    lenWidth: "Face length to width", fifths: "Face width in eye widths", sym: "Symmetry, more even than this share of faces" };
  // Разбор ответа: части по ключам и план. Части без текста пропускаются, а не рисуются пустыми.
  function parseProText(text, ru) {
    var t = String(text || "").replace(/\*\*/g, ""), keys = PARTS.map(function (p) { return p[1]; }).concat(["ПЛАН"]);
    var at = keys.map(function (k) { var m = new RegExp("(^|\\n)\\s*" + k + "\\s*:", "i").exec(t); return m ? { k: k, i: m.index + m[0].length, s: m.index } : null; }).filter(Boolean).sort(function (a, b) { return a.s - b.s; });
    var got = {};
    at.forEach(function (a, j) { got[a.k] = t.slice(a.i, j + 1 < at.length ? at[j + 1].s : t.length).trim(); });
    var parts = PARTS.filter(function (p) { return got[p[1]]; }).map(function (p) { return { key: p[0], title: ru ? p[2] : p[3], text: got[p[1]].replace(/\s*\n\s*/g, " ") }; });
    var plan = (got["ПЛАН"] || "").split(/\n/).map(function (l) { return l.replace(/^\s*\d+[.)]\s*/, "").trim(); }).filter(Boolean);
    return { parts: parts, plan: plan };
  }

  // Слепок из точек фото для карточки и ожидания. Нет WebGL или точек — тусклое фото, чтобы карточка не была пустой.
  // src — {work, lm, matrix} снимка, который ушёл в разбор (app.js proSource). Без него — последний скан на странице.
  function miniCloud(host, ru, src) {
    var lm = src ? src.lm : window._fmLandmarks, work = src ? src.work : window.cleanImageCanvas, c = null;
    try { if (lm) c = cloud(host, work, lm, measure(lm, ru, src ? src.matrix : window._fmPoseMatrix), ru, el("div"), null); } catch (e) { c = null; }
    if (!c && work && work.toDataURL) { var im = el("img"); im.alt = ""; im.src = work.toDataURL("image/jpeg", 0.7); host.appendChild(im); }
    return c;
  }
  // o: { ru, price, was, sub, cta, onBuy } — цену считает app.js по ответу /me (скидка доплаты уже в ней).
  function offer(o) {
    ensureCss(); loadFonts();
    var ru = o.ru !== false, box = el("div", "fpo");
    box.appendChild(el("span", "fpo-tag", "PRO"));
    var stage = el("div", "fpo-stage"); box.appendChild(stage);
    var b = el("div", "fpo-b");
    b.innerHTML = '<h3 class="fpo-h">' + esc(o.title || (ru ? "Pro-разбор этого фото" : "Pro report for this photo")) + '</h3>' +
      '<p class="fpo-s">' + esc(o.sub || (ru ? "Включает полный разбор. Всё считается по твоему снимку." : "Includes the full report. Built from your own photo.")) + '</p><ul>' +
      (ru ? ["3D-слепок лица — крути и смотри замеры на нём", "20 замеров: где ты среди других людей", "Симметрия: зеркало левой и правой половины", "Разбор каждой части лица и план, что менять", "PDF, чтобы сохранить и сравнить потом"]
          : ["A 3D cast of your face — turn it, see the measures on it", "20 measurements: where you sit among others", "Symmetry: your left and right halves mirrored", "Every feature explained, plus what to change", "A PDF to keep and compare later"])
        .map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>";
    var btn = el("button", "fp-dl", '<span class="fl"></span><i><svg class="ar" viewBox="0 0 24 24"><path d="M12 3.5l2.2 5.3 5.8.5-4.4 3.8 1.3 5.7L12 15.8 7.1 18.8l1.3-5.7L4 9.3l5.8-.5z"/></svg></i><span><b></b><small></small></span>');
    btn.type = "button";
    btn.querySelector("b").innerHTML = o.cta ? esc(o.cta) : (o.was ? "<s>" + esc(o.was) + "</s>" : "") + esc(o.price || "");
    btn.querySelector("small").textContent = o.hint || (ru ? "открыть Pro" : "unlock Pro");
    btn.onclick = function () { if (o.onBuy) o.onBuy(btn); };
    b.appendChild(btn);
    if (o.onExample) { var ex = el("button", "fpo-ex", ru ? "Посмотреть пример Pro →" : "See a Pro example →"); ex.type = "button"; ex.onclick = o.onExample; b.appendChild(ex); }
    box.appendChild(b);
    var c = null;
    // Слепок запускаем, когда карточка уже в документе: у WebGL-холста должен быть размер.
    setTimeout(function () { if (box.isConnected) c = miniCloud(stage, ru, o.src); }, 30);
    box.stop = function () { if (c) c.stop(); };
    return box;
  }
  // Экран ожидания на 15-25 с, пока модель пишет текст. fail() — показать ошибку с кнопкой «Закрыть».
  function wait(ru, src) {
    ensureCss(); loadFonts();
    var w = el("div", "fpw"), inner = el("div"), st = el("div", "fpw-st");
    inner.appendChild(st);
    inner.appendChild(el("h2", null, ru ? "Собираем Pro-разбор" : "Building your Pro report"));
    var p = el("p", null, ru ? "ИИ проходит по каждой части лица и сверяет её с замерами. Обычно 15–25 секунд." : "The AI is going through each feature against the measurements. Usually 15–25 seconds.");
    inner.appendChild(p);
    var bar = el("div", "fpw-bar", "<i></i>"); inner.appendChild(bar);
    w.appendChild(inner); document.body.appendChild(w);
    var c = miniCloud(st, ru, src);
    requestAnimationFrame(function () { requestAnimationFrame(function () { bar.firstChild.style.width = "92%"; }); });
    function close() { if (c) c.stop(); w.remove(); }
    return {
      close: close,
      fail: function (msg) {
        bar.remove(); inner.querySelector("h2").textContent = ru ? "Не получилось" : "Something went wrong"; p.textContent = msg;
        var x = el("button", "fp-dl", '<span class="fl"></span><span><b>' + (ru ? "Закрыть" : "Close") + "</b><small></small></span>"); x.type = "button";
        x.onclick = close; inner.appendChild(x);
      },
    };
  }
  // Данные для mountWeb из обычного разбора (балл, восемь оценок, вердикт) и ответа Pro.
  // Берёт счёт балла из app.js (pillarsFromText, FEATURE_WEIGHTS, pslTier) — тот же, что в отчёте.
  function fromReport(report, proText, ms, ru, photo) {
    var v = window.pillarsFromText(report), feats = 0;
    Object.keys(window.FEATURE_WEIGHTS).forEach(function (k) { feats += v[k] * window.FEATURE_WEIGHTS[k]; });
    var score = window.scoreFromPillars(report), pp = parseProText(proText, ru), now = new Date();
    var NAMES = ru ? { HARMONY: "Гармония", ANGULARITY: "Угловатость", DIMORPHISM: "Диморфизм", SYMMETRY: "Симметрия", EYES: "Глаза", MOUTH: "Рот", NOSE: "Нос", EARS: "Уши" }
                   : { HARMONY: "Harmony", ANGULARITY: "Angularity", DIMORPHISM: "Dimorphism", SYMMETRY: "Symmetry", EYES: "Eyes", MOUTH: "Mouth", NOSE: "Nose", EARS: "Ears" };
    return {
      ru: ru, photo: photo, lm: window._fmLandmarks, matrix: window._fmPoseMatrix, score: score,
      tier: window.pslTier ? window.pslTier(score).label : "", date: ("0" + now.getDate()).slice(-2) + "." + ("0" + (now.getMonth() + 1)).slice(-2) + "." + now.getFullYear(),
      pillars: { harm: v.HARMONY, ang: v.ANGULARITY, dim: v.DIMORPHISM, misc: Math.round(feats * 10) / 10 },
      verdict: ((report.match(/ОБЩИЙ_ВЕРДИКТ:\s*([\s\S]*?)(\n\s*\n|$)/) || [])[1] || "").trim(),
      cats: Object.keys(NAMES).map(function (k) {
        var m = report.match(new RegExp(k + ":\\s*[\\d.]+\\s*[-—–]+\\s*(.*)"));
        return { name: NAMES[k], score: v[k], text: m ? m[1].trim() : "" };
      }),
      measures: ms, parts: pp.parts, plan: pp.plan,
    };
  }

  // Пример Pro до покупки (08.12.2026): эталонная маска MediaPipe (assets/demo-face.json, синтетическое
  // усреднённое лицо) и текст-образец. Чужое фото сюда нельзя: у людей из открытых наборов нет согласия
  // на рекламу. Найдётся доброволец с письменным согласием — подменить лицо и тексты на его настоящий Pro.
  var EX_REPORT = "HARMONY: 5.4 -- Трети лица ровные, ширина скул и челюсти согласованы, лицо читается цельным.\n"
    + "DIMORPHISM: 5.0 -- Черты нейтральные: надбровье и челюсть средние, без резких мужских или мягких акцентов.\n"
    + "ANGULARITY: 4.7 -- Контуры мягкие: угол челюсти и скулы обозначены, но без чёткой графики.\n"
    + "SKIN: 5.0\nHAIR: 5.0\n"
    + "MOUTH: 5.2 -- Пропорция губ обычная, ширина рта в норме относительно зрачков.\n"
    + "EYES: 4.8 -- Наклон глаз ровный, но разрез узковат относительно расстояния между глазами, брови высоко.\n"
    + "SYMMETRY: 5.6 -- Половины лица почти совпадают.\n"
    + "NOSE: 5.2 -- Узкое основание носа, длина чуть больше обычной.\n"
    + "EARS: 5.0 -- Средний размер, прижаты.\n\n"
    + "ОБЩИЙ_ВЕРДИКТ:\nРовное, сбалансированное лицо: сильнее всего пропорции и симметрия, слабее — мягкая нижняя треть и узковатый разрез глаз с высоко поставленными бровями.";
  var EX_PRO = "ГЛАЗА_И_БРОВИ:\nНаклон глаз ровный, внешние уголки чуть выше внутренних — взгляд не выглядит уставшим. Но разрез узковат для такого расстояния между глазами, а брови стоят заметно выше обычного. Из-за этого глаза теряются на лице, а взгляд кажется удивлённым и мягким.\n\n"
    + "НОС:\nОснование носа узкое относительно межглазья — по замерам заметно ниже обычного. Длина носа чуть больше типичной. Вместе это делает центр лица аккуратным, но слегка вытянутым.\n\n"
    + "РОТ_И_ГУБЫ:\nПропорция верхней и нижней губы обычная, ширина рта по замерам в норме. Расстояние от носа до губы короткое относительно подбородка. Нижняя часть лица от этого выглядит собранной.\n\n"
    + "ЧЕЛЮСТЬ_И_ПОДБОРОДОК:\nЧелюсть по ширине чуть уже скул, подбородок узкий, но занимает обычную долю нижней трети. Угол челюсти не выражен, поэтому контур лица снизу мягкий. Это главное, что тянет угловатость вниз.\n\n"
    + "ПРОПОРЦИИ_И_СИММЕТРИЯ:\nЛицо широкое для своей высоты: fWHR около 2.1, выше обычного. Средняя и нижняя трети почти равны, длина к ширине в норме. Пропорции цельные, ни одна часть не спорит с другой.\n\n"
    + "КОЖА_И_ВОЛОСЫ:\nНа маске нет кожи и волос — в твоём Pro здесь будет разбор тона кожи, линии роста волос и того, как причёска работает с формой лица.\n\n"
    + "ПЛАН:\n1. Софтмакс: Опустить и уплотнить брови — не выщипывать снизу, отращивать нижний край, чтобы сократить расстояние до глаз и сделать взгляд собраннее.\n"
    + "2. Софтмакс: Стрижка с объёмом сверху и короткими висками — вытягивает широкое лицо и уравновешивает высокий fWHR.\n"
    + "3. Софтмакс: Щетина 3–5 мм с чёткой границей по линии челюсти — нарисует угол, которого не хватает мягкому контуру.\n"
    + "4. Софтмакс: Снимать лицо с 1–1,5 м с зумом ×2 и камерой на уровне глаз — селфи вблизи расширяет лицо ещё сильнее.\n"
    + "5. Софтмакс: Держать голову ровно, без выдвинутой вперёд шеи — так линия подбородка читается чётче.";
  function example(ru) {
    return fetch("assets/demo-face.json").then(function (r) { return r.json(); }).then(function (f) {
      var lm = f.v.map(function (p) { return { x: 500 + p[0] * 40, y: 500 - p[1] * 40, z: -p[2] * 40 }; });
      // У эталона 468 точек, без радужек (468-477) — достраиваем их по уголкам и векам, иначе крупные планы глаз падают.
      [[33, 133, 159, 145], [362, 263, 386, 374]].forEach(function (q) {
        var cx = (lm[q[0]].x + lm[q[1]].x) / 2, cy = (lm[q[2]].y + lm[q[3]].y) / 2, cz = (lm[q[0]].z + lm[q[1]].z) / 2;
        var r = Math.abs(lm[q[1]].x - lm[q[0]].x) * 0.22;
        [[0, 0], [r, 0], [0, -r], [-r, 0], [0, r]].forEach(function (o) { lm.push({ x: cx + o[0], y: cy + o[1], z: cz }); });
      });
      // «Фото» для крупных планов и зеркала симметрии — сама сетка маски, нарисованная на тёмном фоне.
      var c = document.createElement("canvas"); c.width = c.height = 1000;
      var g = c.getContext("2d"); g.fillStyle = "#0d0d0d"; g.fillRect(0, 0, 1000, 1000);
      g.strokeStyle = "rgba(220,190,130,.9)"; g.lineWidth = 1.6; g.beginPath();
      f.e.forEach(function (e) { g.moveTo(lm[e[0]].x, lm[e[0]].y); g.lineTo(lm[e[1]].x, lm[e[1]].y); });
      g.stroke();
      var d = fromReport(EX_REPORT, EX_PRO, measure(lm, true, null), true, c);
      d.lm = lm; d.matrix = null; d.noPhoto = true; d.edges = f.e; d.work = c; d.date = "пример";
      var v = mountWeb(d), inn = v.el.querySelector(".fp-in");
      inn.insertBefore(el("p", "fp-exnote", "Это пример на эталонной маске — усреднённом синтетическом лице MediaPipe, тексты — образец. Твой Pro соберётся по твоему фото: 3D-слепок из его точек, замеры и разбор твоего лица."), inn.children[1]);
      var h = v.el.querySelector(".fp-hint"); if (h) h.textContent = "Эталонная маска вместо фото. Тяни, чтобы повернуть.";
      var end = v.el.querySelector(".fp-end"); if (end) end.remove();
      // Синтетическая маска симметрична до точки — «симметричнее почти всех» было бы враньём про любое лицо.
      var sv = v.el.querySelector(".fp-symv"); if (sv) sv.innerHTML = '<p class="fp-lead">У синтетической маски половины совпадают полностью — у живого лица так не бывает. В твоём Pro здесь будет, симметричнее какой доли лиц твоё.</p>';
      return v;
    });
  }
  window.FMPro = { example: example, offer: offer, wait: wait, fromReport: fromReport, measure: measure, RANGES: R, GROUPS: GROUPS, loadFonts: loadFonts, render: render, pdf: pdf, mountWeb: mountWeb, proPrompt: proPrompt, parseProText: parseProText, PARTS: PARTS };
})();
