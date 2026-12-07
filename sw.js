/* Service worker: maakt de site offline bruikbaar (bijv. op de waterbus).
 * - HTML-pagina's, toetsen.js, rooster.js en sync.js: eerst netwerk (max 4 s), anders uit de cache.
 * - Overige bestanden: uit de cache, op de achtergrond ververst (stale-while-revalidate).
 * - Bij installeren worden index, toetsen.js, sync.js en alle toetsen uit toetsen.js vooraf gecachet.
 * Wijzigt toetsen.js (nieuwe toets), dan ziet de browser dat via importScripts en installeert hij opnieuw.
 */
var CACHE = "toetsweek-v7";
self.window = self;
try { importScripts("toetsen.js"); } catch (e) {}

function kernUrls() {
  var l = ["./", "index.html", "toetsen.js", "rooster.js", "sync.js", "manifest.webmanifest", "favicon.ico",
    "icons/icon.svg", "icons/favicon-32.png", "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-512-maskable.png"];
  (self.TOETSEN || []).forEach(function (t) { l.push(encodeURI(t.pad)); });
  return l.map(function (u) { return new URL(u, self.registration.scope).href; });
}
function cacheAlles(urls, alleenOntbrekend) {
  return caches.open(CACHE).then(function (c) {
    return Promise.all(urls.map(function (u) {
      return (alleenOntbrekend ? c.match(u) : Promise.resolve(null)).then(function (hit) {
        if (hit) return;
        return fetch(new Request(u, { cache: "reload" })).then(function (r) { if (r.ok) return c.put(u, r); }).catch(function () {});
      });
    }));
  });
}

self.addEventListener("install", function (e) {
  e.waitUntil(cacheAlles(kernUrls(), false).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("message", function (e) {
  if (e.data && e.data.type === "precache" && Array.isArray(e.data.urls)) e.waitUntil(cacheAlles(e.data.urls, true));
});

function bewaar(req, res) {
  if (res && res.ok && res.type === "basic") { var kopie = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, kopie); }); }
  return res;
}
function uitCache(req) { return caches.match(req, { ignoreSearch: true }); }

self.addEventListener("fetch", function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;   // GitHub-API e.d. niet aanraken
  if (url.searchParams.has("_vers")) return;                                  // versiecontrole (auto-verversen): altijd netwerk
  var netwerkEerst = req.mode === "navigate" || /\/(toetsen|rooster|sync)\.js$/.test(url.pathname);
  if (netwerkEerst) {
    e.respondWith(new Promise(function (klaar) {
      var gedaan = false;
      var timer = setTimeout(function () {
        uitCache(req).then(function (hit) { if (hit && !gedaan) { gedaan = true; klaar(hit); } });
      }, 4000);
      fetch(req).then(function (res) {
        clearTimeout(timer); bewaar(req, res);
        if (!gedaan) { gedaan = true; klaar(res); }
      }).catch(function () {
        clearTimeout(timer);
        uitCache(req).then(function (hit) {
          if (gedaan) return; gedaan = true;
          klaar(hit || new Response("Offline – deze pagina is nog niet op dit apparaat bewaard.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }));
        });
      });
    }));
    return;
  }
  e.respondWith(uitCache(req).then(function (hit) {
    var vers = fetch(req).then(function (res) { return bewaar(req, res); });
    if (hit) { e.waitUntil(vers.catch(function () {})); return hit; }
    return vers;
  }));
});
