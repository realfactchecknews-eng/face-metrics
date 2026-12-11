// Откуда пришёл человек (11.12.2026). Один код на главную и статьи: Метрика показывала пустоту
// при живых покупках, а когда трафик сел на 17%, сказать, какой источник просел, было нечем.
// Главная: app.js шлёт шаг visit с fmVisitSource(...) → fnsrc:{день}. Статьи подключают этот файл
// с data-art и сами шлют art_view «страница:источник» → fnart:{день}. Отчёт — /funnel в боте.
// Новые значения источника добавлять и в FUNNEL_SRC в worker.js, иначе они уйдут в other.
function fmVisitSource(miniStart) {
  if (miniStart != null) return "mini" + (/^ads_[a-z0-9_]{1,20}$/i.test(miniStart) ? "_" + miniStart.toLowerCase() : "");
  var u = /[?&]utm_source=([^&#]+)/.exec(location.search);
  if (u) { try { u = decodeURIComponent(u[1]); } catch (e) { u = u[1]; } return "utm_" + u.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 24); }
  var h = "", p = "";
  try { var r = new URL(document.referrer); h = r.hostname.replace(/^www\./, ""); p = r.pathname; } catch (e) {}
  if (!h) return /Telegram/i.test(navigator.userAgent) || window.TelegramWebviewProxy ? "tg" : "direct";
  if (h === location.hostname) return "art_" + fmPageSlug(p);
  var known = [[/(^|\.)(yandex\.[a-z]+|ya\.ru)$/, "yandex"], [/(^|\.)google\.[a-z.]+$/, "google"],
    [/(^|\.)(t\.me|telegram\.org)$/, "tg"], [/(^|\.)tiktok\.com$/, "tiktok"], [/(^|\.)vk\.(com|ru)$/, "vk"],
    [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"], [/(^|\.)instagram\.com$/, "insta"],
    [/(^|\.)(bing\.com|duckduckgo\.com|go\.mail\.ru|search\.brave\.com)$/, "search"]];
  for (var i = 0; i < known.length; i++) if (known[i][0].test(h)) return known[i][1];
  return "ref_" + h.replace(/[^a-z0-9.-]/g, "").slice(0, 40);
}
function fmPageSlug(path) {
  return path.replace(/^\/|\.html$/g, "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 30) || "index";
}
(function () {
  var s = document.currentScript;
  if (!s || !s.hasAttribute("data-art")) return;
  if (location.hostname === "localhost" || location.hostname === "127.0.0.1") return;
  var page = fmPageSlug(location.pathname);
  try { if (sessionStorage.getItem("fm-art-" + page)) return; sessionStorage.setItem("fm-art-" + page, "1"); } catch (e) {}
  try {
    navigator.sendBeacon("https://api.facerate.online/funnel",
      new Blob([JSON.stringify({ step: "art_view", code: page + ":" + fmVisitSource(null) })], { type: "text/plain" }));
  } catch (e) {}
})();
