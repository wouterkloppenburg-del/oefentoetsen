/* Gedeeld script voor index.html en alle oefentoetsen.
 * - merge van scores (nooit iets weggooien)
 * - automatische sync via een privé (secret) GitHub Gist
 * - export/import-codes + QR (volledig offline)
 * - registratie van de service worker (offline gebruik)
 * Het token staat ALLEEN in localStorage van het apparaat (key julian-toetsen-sync), nooit in deze bron.
 */
(function () {
  "use strict";
  var RES_KEY = "julian-toetsen-resultaten";
  var CFG_KEY = "julian-toetsen-sync";
  var BACKUP_KEY = "julian-toetsen-resultaten-backup";
  var GIST_FILE = "resultaten.json";
  var SCRIPT_SRC = document.currentScript && document.currentScript.src;
  var SW_NAAM = (document.currentScript && document.currentScript.getAttribute("data-sw")) || "sw.js";

  // ---------- opslag ----------
  function leesRes() {   // null = onleesbaar -> dan NIETS overschrijven
    var raw = localStorage.getItem(RES_KEY);
    if (raw === null) return [];
    try { var v = JSON.parse(raw); return Array.isArray(v) ? v : null; } catch (e) { return null; }
  }
  function leesCfg() { try { return JSON.parse(localStorage.getItem(CFG_KEY) || "{}") || {}; } catch (e) { return {}; } }
  function schrijfCfg(c) { localStorage.setItem(CFG_KEY, JSON.stringify(c)); meld(); }
  function meld() { try { window.dispatchEvent(new CustomEvent("jt-sync", { detail: status() })); } catch (e) {} }

  // ---------- samenvoegen ----------
  // Sleutel: bestaand id, anders afgeleid uit vak|toets|datum|score (op elk apparaat hetzelfde).
  function sleutel(r) { return r.id || [r.vak, r.toets, r.datum, r.score].join("|"); }
  function merge(lokaal, extern) {
    var m = {}, volgorde = [];
    [].concat(lokaal || [], extern || []).forEach(function (r) {
      if (!r || typeof r !== "object") return;
      var k = sleutel(r), x = Object.assign({}, r, { id: k });
      if (m[k]) m[k] = Object.assign({}, x, m[k]);   // eerste (lokaal) wint, ontbrekende velden worden aangevuld
      else { m[k] = x; volgorde.push(k); }
    });
    return volgorde.map(function (k) { return m[k]; })
      .sort(function (a, b) { return (Date.parse(a.datum) || 0) - (Date.parse(b.datum) || 0); });
  }
  // Voegt extern samen met wat NU lokaal staat en schrijft alleen weg als er iets verandert.
  function voegSamenLokaal(extern) {
    var lokaal = leesRes();
    if (lokaal === null) throw new Error("De lokale scores zijn onleesbaar – er is niets aangepast.");
    onthoud(lokaal);    // eigen toetsen zijn al bij het opslaan gemeld; de rest kwam van een ander tabblad
    var samen = merge(lokaal, extern);
    var oud = JSON.stringify(lokaal), nieuw = JSON.stringify(samen);
    onthoud(samen);     // binnengekomen via sync/import: nooit een melding
    if (oud !== nieuw) {
      if (lokaal.length) localStorage.setItem(BACKUP_KEY, oud);
      localStorage.setItem(RES_KEY, nieuw);
    }
    return { samen: samen, toegevoegd: samen.length - merge(lokaal, []).length };
  }

  // ---------- pushmelding via ntfy ("Toets gedaan") ----------
  // Instellingen gaan via de gist mee naar alle gekoppelde apparaten (nieuwste 'bijgewerkt' wint).
  // Het topic staat alleen in localStorage en in de privé-gist, nooit in de bron.
  var INST_KEY = "julian-toetsen-instellingen";   // {ntfy: "<topic>" | "", bijgewerkt: ISO}
  var MELD_KEY = "julian-toetsen-meldingen";      // {wachtrij: [{k, tekst, tijd}], gemeld: [k]}
  var NTFY = window.JT_NTFY_SERVER || "https://ntfy.sh";
  var IS_TOETS = /\/Oefentoets\//i.test(decodeURIComponent(location.pathname));
  function leesJson(k) { try { var v = JSON.parse(localStorage.getItem(k) || "null"); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; } }
  function leesInst() { return leesJson(INST_KEY); }
  function zetInst(i) { localStorage.setItem(INST_KEY, JSON.stringify(i)); meld(); }
  function instTijd(i) { return (i && i.bijgewerkt) || ""; }
  function nieuwsteInst(a, b) { return (Date.parse(instTijd(b)) || 0) > (Date.parse(instTijd(a)) || 0) ? b : (a || {}); }
  function zetNtfy(aan) {
    var topic = "";
    if (aan) {
      var abc = "abcdefghijkmnpqrstuvwxyz23456789", b = new Uint8Array(20);
      crypto.getRandomValues(b); topic = "ot-";
      for (var i = 0; i < 20; i++) topic += abc[b[i] & 31];
    }
    zetInst(Object.assign({}, leesInst(), { ntfy: topic, bijgewerkt: new Date().toISOString() }));
    probeerSync();
    return topic;
  }
  function meldSleutel(r) { return [r.vak, r.toets, r.datum].join("|"); }   // zonder score: zelf nakijken = geen 2e melding
  function tekstVoor(r) {
    var c = typeof r.cijfer === "number" ? r.cijfer.toFixed(1).replace(".", ",") : (r.cijfer || "?");
    var d = Math.max(0, Math.round(r.duurSec || 0));
    return (r.vak || "Toets") + ": " + c + " (" + r.score + "/" + r.max + ") in " + Math.floor(d / 60) + ":" + ("0" + d % 60).slice(-2);
  }
  var bekend = {};
  function onthoud(lijst) { (lijst || []).forEach(function (r) { if (r && typeof r === "object") bekend[meldSleutel(r)] = 1; }); }
  onthoud(leesRes());
  // Alleen op een toetspagina: een record dat hier nieuw verschijnt, is op dít apparaat gemaakt.
  function detecteerNieuw() {
    if (!IS_TOETS) return;
    var lijst = leesRes(); if (!lijst) return;
    var m = leesJson(MELD_KEY), w = m.wachtrij || [], g = m.gemeld || [], erbij = false;
    lijst.forEach(function (r) {
      if (!r || typeof r !== "object") return;
      var k = meldSleutel(r); if (bekend[k]) return; bekend[k] = 1;
      bewaarAntwoorden(r);   // eigen antwoorden bewaren voor de terugblik (alleen als het om déze toets gaat)
      if (g.indexOf(k) >= 0 || w.some(function (x) { return x.k === k; })) return;
      w.push({ k: k, tekst: tekstVoor(r), tijd: new Date().toISOString() }); erbij = true;
    });
    if (erbij) { m.wachtrij = w.slice(-50); localStorage.setItem(MELD_KEY, JSON.stringify(m)); setTimeout(verstuurMeldingen, 0); }
  }
  if (IS_TOETS) {
    // Inhaken op het opslaan door de toets zelf (synchroon, alleen in de wachtrij zetten; versturen gebeurt los).
    var origSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      // Terugblik op een gemaakte toets: het nakijken mag geen resultaat of voortgang opslaan.
      if (bekijkModus && (this === window.sessionStorage || (this === window.localStorage && k === RES_KEY))) return;
      var eigen = this === window.localStorage && k === RES_KEY;
      // Wat er al stond (ook van een ander tabblad, nog vóór diens storage-event) is niet hier gemaakt.
      if (eigen) try { onthoud(leesRes()); } catch (e) {}
      origSet.call(this, k, v);
      if (eigen) {
        try { detecteerNieuw(); } catch (e) {}
        setTimeout(controleerSlot, 0);
        setTimeout(bezigTik, 300);   // ingeleverd: 'bezig'-status wissen
      }
    };
    // Door een ander tabblad (bv. sync op de index) toegevoegd = niet hier gemaakt.
    window.addEventListener("storage", function (e) { if (e.key === RES_KEY) { onthoud(leesRes()); controleerSlot(); } });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", controleerSlot);
    else setTimeout(controleerSlot, 0);
  }

  // ---------- vergrendeling: een gemaakte toets kan alleen nog als uitslag bekeken worden ----------
  // Een toets geeft zich op via window.JT_TOETS = {vak, bezig(), staat(), bekijk(staat, record)} (zie TOETS-FORMAAT.md).
  // Julians antwoorden staan alleen lokaal (key julian-toetsen-antwoorden), niet in het resultaat en niet in de gist.
  var ANTW_KEY = "julian-toetsen-antwoorden";   // {"<vak>|<toets>": {datum, staat}}
  var DEZE = decodeURIComponent(location.pathname.split("/").pop());
  var DEZE_MAP = (function () { var d = decodeURIComponent(location.pathname).split("/"); return d.length >= 3 ? d[d.length - 3] : ""; })();
  var bekijkModus = false, hierIngeleverd = false, vergrendeld = false;
  function lc(s) { return String(s || "").trim().toLowerCase(); }
  function isDeze(r) {
    var T = window.JT_TOETS;
    return !!r && typeof r === "object" && r.toets === DEZE && lc(r.vak) === lc((T && T.vak) || DEZE_MAP);
  }
  function bewaarAntwoorden(r) {
    var T = window.JT_TOETS;
    if (!T || typeof T.staat !== "function" || bekijkModus || !isDeze(r)) return;
    hierIngeleverd = true;
    try { var a = leesJson(ANTW_KEY); a[r.vak + "|" + r.toets] = { datum: r.datum, staat: T.staat() }; localStorage.setItem(ANTW_KEY, JSON.stringify(a)); } catch (e) {}
  }
  function controleerSlot() {
    var T = window.JT_TOETS;
    if (!IS_TOETS || !T || typeof T.bekijk !== "function" || vergrendeld || hierIngeleverd) return;
    try { if (T.bezig()) return; } catch (e) { return; }
    var lijst = (leesRes() || []).filter(function (r) { return r && !r.verborgen && isDeze(r); });   // verborgen = telt niet mee
    if (!lijst.length) return;
    lijst.sort(function (a, b) { return (Date.parse(a.datum) || 0) - (Date.parse(b.datum) || 0); });
    var antw = leesJson(ANTW_KEY), rec = null, staat = null;
    lijst.forEach(function (r) { var x = antw[r.vak + "|" + r.toets]; if (x && x.datum === r.datum) { rec = r; staat = x.staat || null; } });
    if (!rec) rec = lijst[lijst.length - 1];
    vergrendeld = true; bekijkModus = true;
    var ok = false;
    try { ok = T.bekijk(staat, rec) !== false; } catch (e) { ok = false; try { console.error(e); } catch (x) {} }
    finally { bekijkModus = false; }
    toonSlot(rec, ok, !!staat);
  }
  function toonSlot(rec, ok, metAntwoorden) {
    var d = new Date(rec.datum), datum = isNaN(d) ? "eerder" : d.toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "long" }) +
      " om " + d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
    var c = typeof rec.cijfer === "number" ? rec.cijfer.toFixed(1).replace(".", ",") : String(rec.cijfer || "?");
    var el = document.createElement("div");
    el.id = "jtSlot"; el.setAttribute("role", "status");
    el.style.cssText = "background:#fff6ea;border:3px solid #e67e22;border-radius:12px;padding:12px 14px;margin:12px 0;font-size:1rem;line-height:1.4;color:#222;overflow-wrap:anywhere";
    el.innerHTML = "<b>🔒 Al gemaakt op " + datum + " – cijfer " + c + "</b> (" + rec.score + "/" + rec.max + ")<br>" +
      (ok ? "Deze toets kun je niet opnieuw maken. Hieronder zie je alle vragen met het juiste antwoord, de uitleg en de bron." +
            (metAntwoorden ? " Jouw eigen antwoorden staan erbij."
                           : " Jouw antwoorden zijn op dit apparaat niet bewaard, daarom staat overal ✘ – kijk naar de juiste antwoorden.")
          : "Deze toets kun je niet opnieuw maken. De vragen van deze toets kunnen hier helaas niet meer worden teruggehaald.") +
      "<br><a href=\"../../index.html\" style=\"display:inline-flex;align-items:center;min-height:44px;font-weight:600\">← Terug naar het overzicht</a>";
    var main = document.querySelector("main") || document.body;
    main.insertBefore(el, main.firstChild);
    if (!ok) Array.prototype.forEach.call(main.children, function (k) { if (k !== el) k.style.display = "none"; });
    window.scrollTo(0, 0);
  }
  function stuur(topic, tekst, titel) {
    return fetch(NTFY + "/" + encodeURIComponent(topic), { method: "POST", cache: "no-store", body: tekst,
      headers: { "Title": titel || "Toets gedaan", "Tags": "white_check_mark" } })
      .then(function (r) { return r.ok; }, function () { return false; });
  }
  var verzendt = false;
  // Eén tabblad (de 'leider', via Web Locks) verstuurt; zo gaan meldingen nooit dubbel bij meerdere open tabbladen.
  var leider = !(navigator.locks && navigator.locks.request);
  if (!leider) navigator.locks.request("julian-toetsen-ntfy", function () {
    leider = true; verstuurMeldingen(); return new Promise(function () {});
  }).catch(function () { leider = true; });
  window.addEventListener("storage", function (e) { if (e.key === MELD_KEY || e.key === INST_KEY) verstuurMeldingen(); });
  async function verstuurMeldingen() {
    if (!leider || verzendt || !navigator.onLine) return;
    verzendt = true;
    try {
      for (var n = 0; n < 50; n++) {
        var inst = leesInst(), m = leesJson(MELD_KEY), w = m.wachtrij || [], g = m.gemeld || [], nu = Date.now();
        var vanaf = Date.parse(inst.bijgewerkt) || 0;
        // Vervalt: al gemeld, ouder dan 7 dagen, of gemaakt vóór het (opnieuw) aan-/uitzetten.
        var w2 = w.filter(function (x) { var t = Date.parse(x.tijd) || 0;
          return g.indexOf(x.k) < 0 && nu - t < 7 * 864e5 && !(inst.ntfy && t < vanaf); });
        if (w2.length !== w.length) { m.wachtrij = w2; localStorage.setItem(MELD_KEY, JSON.stringify(m)); }
        if (!inst.ntfy) return;   // (nog) geen topic: wachtrij bewaren tot het via de gist binnenkomt
        var item = w2.filter(function (x) { return !(x.bezig && nu - x.bezig < 30000); })[0];
        if (!item) return;
        item.bezig = nu; localStorage.setItem(MELD_KEY, JSON.stringify(m));   // ander tabblad slaat 'm dan over
        var ok = await stuur(inst.ntfy, item.tekst);
        m = leesJson(MELD_KEY);
        m.wachtrij = (m.wachtrij || []).filter(function (x) { if (x.k === item.k && !ok) delete x.bezig; return !(ok && x.k === item.k); });
        if (ok) m.gemeld = (m.gemeld || []).concat(item.k).slice(-500);
        localStorage.setItem(MELD_KEY, JSON.stringify(m));
        if (!ok) return;
      }
    } finally { verzendt = false; }
  }
  function ntfyInfo() { var t = leesInst().ntfy || ""; return { topic: t, url: t ? NTFY + "/" + t : "" }; }
  function testMelding() { var t = leesInst().ntfy; return t ? stuur(t, "Meldingen werken! Je krijgt hier een bericht als er een toets is gedaan.", "Testmelding") : Promise.resolve(false); }

  // ---------- base64url + compressie ----------
  function b64u(bytes) { var s = ""; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
  function unb64u(t) { t = t.replace(/-/g, "+").replace(/_/g, "/"); while (t.length % 4) t += "=";
    var s = atob(t), b = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
  function utf8(s) { return new TextEncoder().encode(s); }
  function deutf8(b) { return new TextDecoder().decode(b); }
  async function stroom(bytes, Klasse) {
    var s = new Blob([bytes]).stream().pipeThrough(new Klasse("deflate"));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }

  // ---------- export / import ----------
  async function exportCode() {
    var res = leesRes() || [];
    var json = utf8(JSON.stringify(merge(res, [])));
    if (typeof CompressionStream !== "undefined") return "JTS1." + b64u(await stroom(json, CompressionStream));
    return "JTS0." + b64u(json);
  }
  async function leesExportCode(code) {
    code = String(code || "").trim();
    var m = code.match(/#import=([^&\s]+)/); if (m) code = decodeURIComponent(m[1]);
    var p = code.split(".");
    if (p.length !== 2 || !/^JTS[01]$/.test(p[0])) throw new Error("Dit is geen geldige scorecode.");
    var arr;
    try {
      var bytes = unb64u(p[1]);
      if (p[0] === "JTS1") {
        if (typeof DecompressionStream === "undefined") throw new Error("Deze browser kan de code niet uitpakken – update de browser.");
        bytes = await stroom(bytes, DecompressionStream);
      }
      arr = JSON.parse(deutf8(bytes));
    } catch (e) {
      if (/update de browser/.test(e.message)) throw e;
      throw new Error(ONVOLLEDIG);
    }
    if (!Array.isArray(arr)) throw new Error("Dit is geen geldige scorecode.");
    return arr;
  }
  async function importeer(code) { return voegSamenLokaal(await leesExportCode(code)); }

  // ---------- koppelcode (token + gist-id) ----------
  var ONVOLLEDIG = "Code onvolledig gekopieerd? Probeer opnieuw.";
  function koppelCode() { var c = leesCfg(); if (!c.token) return "";
    return "JTK1." + b64u(utf8(JSON.stringify({ t: c.token, g: c.gistId || "" }))); }
  function leesKoppelInvoer(invoer) {
    var s = String(invoer || "").trim();
    var m = s.match(/#koppel=([^&\s]+)/); if (m) s = decodeURIComponent(m[1]);
    if (/^JTK1\./.test(s)) {
      var o; try { o = JSON.parse(deutf8(unb64u(s.slice(5)))); } catch (e) { throw new Error(ONVOLLEDIG); }
      if (!o || typeof o.t !== "string" || !o.t) throw new Error(ONVOLLEDIG);
      return { token: o.t, gistId: o.g || "" };
    }
    if (/^(github_pat_|ghp_)[A-Za-z0-9_]+$/.test(s)) return { token: s, gistId: "" };
    throw new Error("Plak een GitHub-token (github_pat_…) of een koppelcode (JTK1.…).");
  }
  async function koppel(invoer) {
    var k = leesKoppelInvoer(invoer), c = leesCfg();
    schrijfCfg({ token: k.token, gistId: k.gistId || (c.token === k.token ? c.gistId : ""), api: c.api });
    return sync();
  }
  function ontkoppel() { var c = leesCfg(); schrijfCfg(c.api ? { api: c.api } : {}); }   // scores blijven staan
  function deelUrl(soort, code) {
    return /^https?:$/.test(location.protocol)
      ? new URL("index.html", SCRIPT_SRC || location.href).href + "#" + soort + "=" + code : code;
  }

  // ---------- Gist-sync ----------
  function foutTekst(e) {
    if (e && e.status === 401) return "Token ongeldig of verlopen – stel de sync opnieuw in.";
    if (e && e.status === 403) return "Het token mag geen Gists lezen/schrijven (permissie Gists: Read and write nodig).";
    if (e && e.status === 404) return "Gist niet gevonden – controleer de koppelcode of het token.";
    if (e && e.status) return "GitHub gaf fout " + e.status + ".";
    if (!navigator.onLine || (e && e.name === "TypeError")) return "Geen internet – sync volgt later vanzelf.";
    return (e && e.message) || "Onbekende fout.";
  }
  async function api(c, methode, pad, body) {
    var r = await fetch((c.api || "https://api.github.com") + pad, {
      method: methode, cache: "no-store",
      headers: Object.assign({ "Authorization": "Bearer " + c.token, "Accept": "application/vnd.github+json" },
        body ? { "Content-Type": "application/json" } : {}),
      body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) { var e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
    return r.json();
  }
  var GIST_DESC = "Oefentoetsen - scores (sync)";
  async function leesGist(c, id) {
    var g = await api(c, "GET", "/gists/" + id);
    var f = g.files && g.files[GIST_FILE];
    if (!f) return [];
    var txt = f.truncated ? await (await fetch(f.raw_url, { cache: "no-store" })).text() : f.content;
    var data = JSON.parse(txt || "{}");
    var lijst = Array.isArray(data) ? data : (data.resultaten || []);
    lijst.instellingen = (!Array.isArray(data) && data.instellingen) || null;
    return lijst;
  }
  // Bestaande sync-gists van dit account zoeken (nieuwste eerst), zodat een kaal token geen 2e gist maakt.
  async function zoekGists(c) {
    var gevonden = [];
    for (var pagina = 1; pagina <= 30; pagina++) {
      var lijst = await api(c, "GET", "/gists?per_page=100&page=" + pagina);
      if (!Array.isArray(lijst)) break;
      lijst.forEach(function (g) { if (g && (g.description === GIST_DESC || (g.files && g.files[GIST_FILE]))) gevonden.push(g); });
      if (lijst.length < 100) break;
    }
    return gevonden.sort(function (a, b) { return (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0); });
  }
  function gistInhoud(lijst) {
    var data = { versie: 1, bijgewerkt: new Date().toISOString(), resultaten: lijst }, inst = leesInst();
    if (instTijd(inst)) data.instellingen = inst;   // extra veld; oude clients lezen alleen 'resultaten'
    var o = {}; o[GIST_FILE] = { content: JSON.stringify(data, null, 1) };
    return o;
  }
  // Nieuwste instellingen (lokaal of uit de gist) lokaal bewaren; true = de gist loopt achter.
  function neemInst(vanGist) {
    var lok = leesInst(), best = nieuwsteInst(lok, vanGist);
    if (instTijd(best) !== instTijd(lok)) zetInst(best);
    return instTijd(best) !== instTijd(vanGist);
  }
  var bezig = null, laatsteStart = 0;
  function sync() {
    if (bezig) return bezig;
    laatsteStart = Date.now();
    bezig = (async function () {
      var c = leesCfg();
      if (!c.token) return { ok: false, fout: "Sync is nog niet ingesteld." };
      try {
        if (!navigator.onLine) { var off = new Error("offline"); off.name = "TypeError"; throw off; }
        var extra = [], hoofd = [];
        if (!c.gistId) {
          var treffers = await zoekGists(c);
          if (treffers.length) {
            c.gistId = treffers[0].id;
            for (var i = 1; i < treffers.length; i++) {   // andere gists: alleen lezen
              var ander = await leesGist(c, treffers[i].id);
              neemInst(ander.instellingen); extra = merge(extra, ander);
            }
          }
        }
        if (c.gistId) hoofd = await leesGist(c, c.gistId);
        var instAchter = neemInst(hoofd.instellingen);
        var uit = voegSamenLokaal(merge(hoofd, extra));
        var binnen = uit.toegevoegd;
        if (!c.gistId) {
          var nieuw = await api(c, "POST", "/gists", { description: GIST_DESC, public: false, files: gistInhoud(uit.samen) });
          c.gistId = nieuw.id;
        } else if (instAchter || JSON.stringify(uit.samen) !== JSON.stringify(merge(hoofd, []))) {
          // Schrijven en controleren: kwam er tegelijk een ander apparaat tussen, dan opnieuw samenvoegen (max 3x).
          await api(c, "PATCH", "/gists/" + c.gistId, { files: gistInhoud(uit.samen) });
          for (var poging = 0; poging < 3; poging++) {
            var opGist = await leesGist(c, c.gistId), ids = {};
            merge(opGist, []).forEach(function (r) { ids[r.id] = 1; });
            var lokaal = merge(leesRes() || [], []);
            var instMist = neemInst(opGist.instellingen);
            if (!instMist && lokaal.every(function (r) { return ids[r.id]; })) break;
            uit = voegSamenLokaal(opGist); binnen += uit.toegevoegd;
            await api(c, "PATCH", "/gists/" + c.gistId, { files: gistInhoud(uit.samen) });
          }
        }
        c = Object.assign(leesCfg(), { gistId: c.gistId, laatst: new Date().toISOString(), fout: "" });
        schrijfCfg(c);
        laatsteWaarde = localStorage.getItem(RES_KEY);
        setTimeout(verstuurMeldingen, 0);   // topic kan net binnengekomen zijn
        return { ok: true, binnen: binnen, totaal: uit.samen.length };
      } catch (e) {
        schrijfCfg(Object.assign(leesCfg(), { fout: foutTekst(e), foutTijd: new Date().toISOString() }));
        return { ok: false, fout: foutTekst(e) };
      }
    })().finally(function () { bezig = null; });
    return bezig;
  }
  function status() { var c = leesCfg();
    return { ingesteld: !!c.token, gekoppeld: !!c.gistId, laatst: c.laatst || "", fout: c.fout || "", foutTijd: c.foutTijd || "" }; }
  function probeerSync() { if (leesCfg().token && navigator.onLine) sync(); }

  // Nieuwe resultaten (toetspagina's slaan op in localStorage) -> kort daarna syncen.
  var laatsteWaarde = localStorage.getItem(RES_KEY);
  setInterval(function () {
    var v = localStorage.getItem(RES_KEY);
    if (v !== laatsteWaarde) { laatsteWaarde = v; probeerSync(); }
  }, 2000);
  window.addEventListener("online", probeerSync);
  window.addEventListener("online", verstuurMeldingen);
  setTimeout(verstuurMeldingen, 0);   // wachtrij van een eerdere (offline) toets
  // Terug uit de achtergrond (iPhone-app!) of uit de bfcache: ophalen, hooguit eens per ~30 s.
  function ophalen() {
    if (document.visibilityState === "hidden" || Date.now() - laatsteStart < 30000) return;
    probeerSync();
  }
  document.addEventListener("visibilitychange", ophalen);
  window.addEventListener("pageshow", function (e) { if (e.persisted) ophalen(); });

  // ---------- live 'bezig'-status: welke toets wordt nu gemaakt (voor de banner op de index) ----------
  // Staat in een APART gist-bestand (bezig.json). Schrijven stuurt alleen dát bestand mee, dus
  // resultaten.json en de scores worden hierdoor nooit gelezen-en-overschreven. Zonder sync: niets.
  var BEZIG_FILE = "bezig.json";
  var APP_KEY = "julian-toetsen-apparaat";          // {id} – willekeurig, alleen lokaal
  var BEZIG_HART = 60000, BEZIG_OUD = 5 * 60000;    // heartbeat 1 min; ouder dan 5 min = niet meer bezig
  function apparaatId() {
    var a = leesJson(APP_KEY);
    if (!a.id) {
      var b = new Uint8Array(8); crypto.getRandomValues(b);
      a.id = Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
      try { localStorage.setItem(APP_KEY, JSON.stringify(a)); } catch (e) {}
    }
    return a.id;
  }
  function apparaatNaam() {
    var u = navigator.userAgent || "";
    if (/iPhone/.test(u)) return "iPhone";
    if (/iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return "iPad";
    if (/Android/.test(u)) return /Mobile/.test(u) ? "Android-telefoon" : "Android-tablet";
    if (/Windows/.test(u)) return "Windows-laptop";
    if (/Macintosh/.test(u)) return "Mac";
    return "ander apparaat";
  }
  var eerstBezig = 0;
  // Eindtijd van de timer: adapter T.eind() als die er is, anders uit de opgeslagen voortgang (sessionStorage).
  function toetsEind(T) {
    try { if (typeof T.eind === "function") { var e = +T.eind(); if (e > 0) return e; } } catch (x) {}
    var nu = Date.now(), best = 0;
    try {
      for (var i = 0; i < sessionStorage.length; i++) {
        var v = null; try { v = JSON.parse(sessionStorage.getItem(sessionStorage.key(i)) || "null"); } catch (x) {}
        if (!v || typeof v !== "object") continue;
        ["eind", "eindTijd", "endTime"].forEach(function (k) { var t = +v[k]; if (t > nu && t < nu + 3 * 36e5 && t > best) best = t; });
      }
    } catch (x) {}
    return best || (eerstBezig + 30 * 60000);
  }
  async function leesBezigUitGist(c) {
    var g = await api(c, "GET", "/gists/" + c.gistId);
    var f = g.files && g.files[BEZIG_FILE];
    if (!f) return null;
    var txt = f.truncated ? await (await fetch(f.raw_url, { cache: "no-store" })).text() : f.content;
    try { var b = JSON.parse(txt || "null"); return b && typeof b === "object" ? b : null; } catch (e) { return null; }
  }
  function schrijfBezigGist(c, inhoud) {
    var files = {}; files[BEZIG_FILE] = { content: JSON.stringify(inhoud) };   // alleen bezig.json!
    return api(c, "PATCH", "/gists/" + c.gistId, { files: files });
  }
  function bezigActief(b, nu) {
    nu = nu || Date.now();
    return !!b && !b.klaar && +b.eind > nu && nu - (Date.parse(b.hart) || 0) < BEZIG_OUD;
  }
  // Index: huidige status ophalen (null = niets/niet ingesteld/offline).
  async function bezigStatus() {
    var c = leesCfg();
    if (!c.token || !c.gistId || !navigator.onLine) return null;
    var b = await leesBezigUitGist(c);
    return bezigActief(b) ? b : null;
  }
  // Toetspagina: tijdens de toets melden + heartbeat, na inleveren/tijd op weer wissen.
  var bezigGemeld = null, bezigLaatst = 0, bezigLoopt = false;
  async function bezigTik() {
    var T = window.JT_TOETS;
    if (!IS_TOETS || !T || bekijkModus || bezigLoopt) return;
    var c = leesCfg();
    if (!c.token || !c.gistId || !navigator.onLine) return;
    var nu = Date.now(), actief = false;
    try { actief = !!T.bezig(); } catch (e) {}
    if (actief && !eerstBezig) eerstBezig = nu;
    if (!actief && !bezigGemeld) return;
    var eind = actief ? toetsEind(T) : 0;
    if (actief && bezigGemeld && bezigGemeld.eind === eind && nu - bezigLaatst < BEZIG_HART) return;
    bezigLoopt = true;
    try {
      if (actief) {
        var b = { versie: 1, apparaat: apparaatId(), apparaatNaam: apparaatNaam(), vak: T.vak || DEZE_MAP, toets: DEZE,
          titel: T.titel || document.title || DEZE, eind: eind, hart: new Date().toISOString(), klaar: false };
        await schrijfBezigGist(c, b);
        bezigGemeld = b; bezigLaatst = Date.now();
      } else {
        // Alleen wissen als de status nog van déze toets op dit apparaat is (niet die van een ander apparaat).
        var huidig = await leesBezigUitGist(c);
        if (huidig && !huidig.klaar && huidig.apparaat === bezigGemeld.apparaat && huidig.toets === bezigGemeld.toets)
          await schrijfBezigGist(c, { versie: 1, apparaat: bezigGemeld.apparaat, toets: bezigGemeld.toets, klaar: true, hart: new Date().toISOString() });
        bezigGemeld = null; eerstBezig = 0;
      }
    } catch (e) {
      bezigLaatst = Date.now() - BEZIG_HART + 15000;   // mislukt (bv. offline): over ~15 s opnieuw
    } finally { bezigLoopt = false; }
  }
  if (IS_TOETS) {
    setInterval(bezigTik, 5000);
    setTimeout(bezigTik, 1000);
    window.addEventListener("online", function () { bezigLaatst = 0; bezigTik(); });
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") { bezigLaatst = 0; bezigTik(); } });
    window.addEventListener("storage", function (e) { if (e.key === RES_KEY) setTimeout(bezigTik, 500); });
  }

  // ---------- automatisch verversen bij een nieuwe versie van de site ----------
  // Haalt de pagina zelf + sync.js/toetsen.js/rooster.js op met ?_vers= (gaat langs CDN-cache én service worker)
  // en vergelijkt met de stand bij het laden. Nooit tijdens een lopende toets, sync of invoer.
  var VERS_INTERVAL = 5 * 60000, versBasis = null, versNieuw = false, versLaatst = 0, versLoopt = false;
  function versUrls() {
    var l = [location.href.split("#")[0].split("?")[0]];
    if (SCRIPT_SRC) ["sync.js", "toetsen.js", "rooster.js"].forEach(function (n) { l.push(new URL(n, SCRIPT_SRC).href); });
    return l;
  }
  async function versHash() {
    var t = Date.now(), delen = await Promise.all(versUrls().map(function (u) {
      return fetch(u + "?_vers=" + t, { cache: "no-store" }).then(function (r) { return r.ok ? r.text() : "-"; }).catch(function () { return null; });
    }));
    if (delen.indexOf(null) >= 0) return null;   // (deels) offline: niets concluderen
    var s = delen.join("\u0001"), h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return s.length + ":" + h;
  }
  function veiligVerversen(vanZichtbaar) {
    var T = window.JT_TOETS;
    if (bezig || bezigLoopt) return false;                                   // sync/status-schrijfactie loopt
    if (IS_TOETS && !bekijkModus && !vergrendeld) {
      var actief = true; try { actief = T ? !!T.bezig() : true; } catch (e) {}
      if (actief) return false;                                             // toets bezig: nooit verversen
      if (hierIngeleverd && !vanZichtbaar && document.visibilityState === "visible") return false;   // net ingeleverd: uitslag niet onder z'n handen weg
    }
    var a = document.activeElement;
    if (document.visibilityState === "visible" && a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return false;
    return true;
  }
  function ververs() {
    var go = function () { location.reload(); };
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistration)
      navigator.serviceWorker.getRegistration().then(function (r) { return r && r.update(); }).catch(function () {}).then(go, go);
    else go();
  }
  async function versCheck(vanZichtbaar) {
    if (!/^https?:$/.test(location.protocol) || versLoopt || !navigator.onLine) return;
    if (!versNieuw) {
      versLoopt = true; versLaatst = Date.now();
      try {
        var h = await versHash();
        if (h && !versBasis) versBasis = h;
        else if (h && h !== versBasis) versNieuw = true;
      } finally { versLoopt = false; }
    }
    if (versNieuw && veiligVerversen(vanZichtbaar)) ververs();
  }
  if (/^https?:$/.test(location.protocol)) {
    window.addEventListener("load", function () { setTimeout(versCheck, 3000); });
    setInterval(function () { if (versNieuw || Date.now() - versLaatst >= VERS_INTERVAL) versCheck(); }, 30000);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState !== "visible") { if (versNieuw) versCheck(); return; }
      if (versNieuw || Date.now() - versLaatst > 60000) versCheck(true);
    });
    window.addEventListener("online", function () { versCheck(); });
  }

  // ---------- service worker (alleen via http/https) ----------
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol) && SCRIPT_SRC) {
    var swUrl = new URL(SW_NAAM, SCRIPT_SRC);
    navigator.serviceWorker.register(swUrl.href, { scope: new URL("./", swUrl).href }).catch(function () {});
    window.addEventListener("load", function () {
      if (!window.TOETSEN) return;
      navigator.serviceWorker.ready.then(function (reg) {
        var urls = window.TOETSEN.map(function (t) { return new URL(encodeURI(t.pad), swUrl).href; });
        if (reg.active) reg.active.postMessage({ type: "precache", urls: urls });
      });
    });
  }

  // ---------- QR-code (byte-modus, foutcorrectie L) ----------
  // Gebaseerd op het algoritme van Project Nayuki "QR Code generator library" (MIT-licentie).
  var QR = (function () {
    var ECC = [-1,7,10,15,20,26,18,20,24,30,18,20,24,26,30,22,24,28,30,28,28,28,28,30,30,26,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30];
    var BLK = [-1,1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8,8,9,9,10,12,12,12,13,14,15,16,17,18,19,19,20,21,22,24,25];
    function rawMods(v) { var r = (16 * v + 128) * v + 64;
      if (v >= 2) { var n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; }
    function dataCw(v) { return Math.floor(rawMods(v) / 8) - ECC[v] * BLK[v]; }
    function gmul(x, y) { var z = 0; for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z; }
    function rsDiv(d) { var r = []; for (var i = 0; i < d - 1; i++) r.push(0); r.push(1); var root = 1;
      for (i = 0; i < d; i++) { for (var j = 0; j < r.length; j++) { r[j] = gmul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; } root = gmul(root, 2); }
      return r; }
    function rsRem(data, div) { var r = div.map(function () { return 0; });
      data.forEach(function (b) { var f = b ^ r.shift(); r.push(0); div.forEach(function (c, i) { r[i] ^= gmul(c, f); }); }); return r; }
    function bit(x, i) { return ((x >>> i) & 1) !== 0; }

    function maak(tekst) {
      var bytes = Array.from(utf8(tekst)), v;
      for (v = 1; v <= 40; v++) if (4 + (v <= 9 ? 8 : 16) + 8 * bytes.length <= dataCw(v) * 8) break;
      if (v > 40) return null;
      var bits = [], push = function (val, n) { for (var i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
      push(4, 4); push(bytes.length, v <= 9 ? 8 : 16); bytes.forEach(function (b) { push(b, 8); });
      var cap = dataCw(v) * 8;
      push(0, Math.min(4, cap - bits.length)); push(0, (8 - bits.length % 8) % 8);
      for (var pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) push(pad, 8);
      var data = []; for (var i = 0; i < bits.length; i += 8) { var b = 0; for (var j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; data.push(b); }
      // ECC + interleave
      var nb = BLK[v], el = ECC[v], raw = Math.floor(rawMods(v) / 8), nShort = nb - raw % nb, sLen = Math.floor(raw / nb);
      var blocks = [], div = rsDiv(el);
      for (i = 0, j = 0; i < nb; i++) { var dat = data.slice(j, j + sLen - el + (i < nShort ? 0 : 1)); j += dat.length;
        var ecc = rsRem(dat, div); if (i < nShort) dat.push(0); blocks.push(dat.concat(ecc)); }
      var cw = []; for (i = 0; i < blocks[0].length; i++) blocks.forEach(function (bl, k) { if (i !== sLen - el || k >= nShort) cw.push(bl[i]); });

      var size = v * 4 + 17, M = [], F = [];
      for (i = 0; i < size; i++) { M.push(new Array(size).fill(false)); F.push(new Array(size).fill(false)); }
      function set(x, y, d) { M[y][x] = d; F[y][x] = true; }
      for (i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
      function finder(x, y) { for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy)), xx = x + dx, yy = y + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) set(xx, yy, d !== 2 && d !== 4); } }
      finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
      var al = [];
      if (v > 1) { var na = Math.floor(v / 7) + 2, step = Math.floor((v * 8 + na * 3 + 5) / (na * 4 - 4)) * 2;
        al = [6]; for (var pos = size - 7; al.length < na; pos -= step) al.splice(1, 0, pos); }
      al.forEach(function (ax, a) { al.forEach(function (ay, b) {
        if ((a === 0 && b === 0) || (a === 0 && b === al.length - 1) || (a === al.length - 1 && b === 0)) return;
        for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }); });
      function format(mask) {
        var d = (1 << 3) | mask, r = d; for (var i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
        var b = ((d << 10) | r) ^ 0x5412;
        for (i = 0; i <= 5; i++) set(8, i, bit(b, i));
        set(8, 7, bit(b, 6)); set(8, 8, bit(b, 7)); set(7, 8, bit(b, 8));
        for (i = 9; i < 15; i++) set(14 - i, 8, bit(b, i));
        for (i = 0; i < 8; i++) set(size - 1 - i, 8, bit(b, i));
        for (i = 8; i < 15; i++) set(8, size - 15 + i, bit(b, i));
        set(8, size - 8, true);
      }
      format(0);
      if (v >= 7) { var r = v; for (i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
        var vb = (v << 12) | r; for (i = 0; i < 18; i++) { var a = size - 11 + i % 3, bb = Math.floor(i / 3); set(a, bb, bit(vb, i)); set(bb, a, bit(vb, i)); } }
      var n = 0;
      for (var right = size - 1; right >= 1; right -= 2) { if (right === 6) right = 5;
        for (var vert = 0; vert < size; vert++) for (j = 0; j < 2; j++) {
          var x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
          if (!F[y][x] && n < cw.length * 8) { M[y][x] = bit(cw[n >>> 3], 7 - (n & 7)); n++; } } }
      function masker(m) { for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) { var inv;
        switch (m) { case 0: inv = (x + y) % 2 === 0; break; case 1: inv = y % 2 === 0; break; case 2: inv = x % 3 === 0; break;
          case 3: inv = (x + y) % 3 === 0; break; case 4: inv = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: inv = x * y % 2 + x * y % 3 === 0; break; case 6: inv = (x * y % 2 + x * y % 3) % 2 === 0; break;
          default: inv = ((x + y) % 2 + x * y % 3) % 2 === 0; }
        if (!F[y][x] && inv) M[y][x] = !M[y][x]; } }
      function straf() { var p = 0, donker = 0, y, x, k;
        for (var as = 0; as < 2; as++) for (y = 0; y < size; y++) { var run = 1, s = "";
          for (x = 0; x < size; x++) { var c = as ? M[x][y] : M[y][x]; s += c ? "1" : "0";
            if (x > 0 && c === (as ? M[x - 1][y] : M[y][x - 1])) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; }
          k = -1; while ((k = s.indexOf("1011101", k + 1)) >= 0) {
            if (s.substr(k - 4, 4) === "0000" || s.substr(k + 7, 4) === "0000" || k < 4 || k + 7 > size - 4) p += 40; } }
        for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) { var c0 = M[y][x];
          if (c0 === M[y][x + 1] && c0 === M[y + 1][x] && c0 === M[y + 1][x + 1]) p += 3; }
        for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (M[y][x]) donker++;
        var tot = size * size; p += (Math.ceil(Math.abs(donker * 20 - tot * 10) / tot) - 1) * 10; return p; }
      var beste = 0, min = Infinity;
      for (var m = 0; m < 8; m++) { masker(m); format(m); var s = straf(); if (s < min) { min = s; beste = m; } masker(m); }
      masker(beste); format(beste);
      return M;
    }
    function svg(tekst, px) {
      var M = maak(tekst); if (!M) return "";
      var n = M.length, q = 4, d = "";
      for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (M[y][x]) d += "M" + (x + q) + "," + (y + q) + "h1v1h-1z";
      return '<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + (n + 2 * q) + " " + (n + 2 * q) +
        '" width="' + (px || 220) + '" height="' + (px || 220) + '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
    }
    return { matrix: maak, svg: svg };
  })();

  window.JTSync = { merge: merge, sync: sync, status: status, koppel: koppel, ontkoppel: ontkoppel, koppelCode: koppelCode,
    exportCode: exportCode, importeer: importeer, deelUrl: deelUrl, qrSvg: QR.svg, qrMatrix: QR.matrix, RES_KEY: RES_KEY,
    ntfy: ntfyInfo, zetNtfy: zetNtfy, testMelding: testMelding, bezigStatus: bezigStatus, bezigActief: bezigActief, apparaatId: apparaatId, versieCheck: versCheck };
})();
