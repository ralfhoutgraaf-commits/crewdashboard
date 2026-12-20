/*
 * Vervanging voor de Claude-dashboardomgeving, zodat index.html en app.js
 * ongewijzigd los draaien: in de Android-app en in een gewone browser.
 *
 * Levert wat app.js verwacht:
 *   dash.data / dash.draw / dash.calc / dash.onData / dash.setLink
 *   claude.use('db')        opslag (in de app: bestand op de telefoon, anders localStorage)
 *   claude.use('downloads') CSV-export (in de app: deelmenu van Android)
 *
 * In de Android-app bestaat window.AndroidBridge (zie Bridge.kt). Daarmee komen er
 * extra's bij: alarmmeldingen die ook met scherm uit afgaan, scherm aan houden en trillen.
 *
 * Overal (app, devserver, webapp): back-up exporteren/importeren en een foutbalk als
 * opslaan mislukt. Alleen in de webapp (dist/, zonder AndroidBridge): service worker met
 * de balk "Nieuwe versie klaar", installeerknop, iPhone-uitleg en blijvende opslag.
 *
 * Instellen via het script-element (zie tools/build-web.js), bv. in dist/index.html:
 *   <script src="shim.js" data-fragment="dashboard.html" data-sw="sw.js"></script>
 * Zonder attributen (Android-app, devserver): opmaak uit index.html, geen service worker.
 */
(function () {
  'use strict';

  var NATIVE = window.AndroidBridge || null;
  var CONF = (document.currentScript && document.currentScript.dataset) || {};
  var FRAGMENT = CONF.fragment || 'index.html';
  var SW_URL = CONF.sw || '';
  var STATIC_SETS = ['producten', 'bakken', 'schema'];
  var COLLECTIONS = {
    log: 'data/crew/log',
    protocol: 'data/crew/protocol',
    cafeine: 'data/crew/cafeine',
    keuzes: 'data/crew/keuze',
    instellingen: 'data/crew/instellingen',
    /* Bakken: voorraad per bak, barcode → product, en zelf toegevoegde producten */
    voorraad: 'data/crew/voorraad',
    barcodes: 'data/crew/barcode',
    eigenproducten: 'data/crew/eigenproduct',
    /* Archief: afgelopen wedstrijden en simulaties (zie app.js, Archief) */
    archief: 'data/crew/archief',
    /* Powernaps per ronde (zie app.js, Powernap) */
    slaap: 'data/crew/slaap',
    /* Pijnstillers (paracetamol, ibuprofen) met tijd en mg (zie app.js, Pijnstillers) */
    medicijn: 'data/crew/medicijn'
  };
  /* Startmoment zoals in de dashboardversie opgeslagen (LEESMIJ.md). */
  var DEFAULT_STORE = {'data/crew/instellingen': {start: {start: '2027-03-12T20:00'}}};
  var LS_DB = 'bu-db', LS_TAB = 'bu-tab';
  var LS_VOOR_IMPORT = 'bu-db-voor-import-', LS_PERSIST = 'bu-persist', LS_LAATSTE_BACKUP = 'bu-laatste-backup';

  var staticData = {};
  var store = {};
  var version = 0;
  var cache = {};
  var calcs = {};
  var draws = [];
  var drawByName = {};
  var dataListeners = [];
  /* Net als in de dashboardomgeving wordt pas getekend als app.js helemaal geladen is:
     sommige blokken worden geregistreerd voordat de functies die ze gebruiken bestaan. */
  var ready = false;

  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

  /* ---------- Opslag ---------- */
  function readRaw() {
    if (NATIVE) return NATIVE.dbLoad();
    try { return localStorage.getItem(LS_DB) || ''; } catch (e) { return ''; }
  }
  function writeStore() {
    var s = JSON.stringify(store);
    if (NATIVE) { if (!NATIVE.dbSave(s)) throw new Error('Opslaan op de telefoon mislukt'); return; }
    localStorage.setItem(LS_DB, s);
  }
  function loadStore() {
    var raw = '';
    try { raw = readRaw() || ''; } catch (e) { console.error('Lezen van opgeslagen data mislukt', e); }
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') { store = parsed; return; }
      } catch (e) { console.error('Opgeslagen data is onleesbaar', e); }
      /* Onleesbaar: bewaar een kopie voordat er overheen geschreven wordt. */
      try { if (NATIVE) NATIVE.dbBackup(raw); else localStorage.setItem(LS_DB + '-onleesbaar-' + Date.now(), raw); } catch (e) {}
    }
    store = clone(DEFAULT_STORE);
    try { writeStore(); } catch (e) { console.error(e); showSaveError(e); }
  }

  /* ---------- dash.data ---------- */
  function rowsOf(path) {
    var docs = store[path] || {};
    return Object.keys(docs).map(function (id) { var r = Object.assign({}, docs[id]); r.id = id; return r; });
  }
  function getData(name) {
    var c = cache[name];
    if (c && c.v === version) return c.result;
    var result;
    if (Object.prototype.hasOwnProperty.call(staticData, name)) {
      result = {status: 'ok', data: staticData[name]};
    } else if (COLLECTIONS[name]) {
      result = {status: 'ok', data: rowsOf(COLLECTIONS[name])};
    } else if (calcs[name]) {
      var spec = calcs[name];
      try {
        var inputs = (spec.inputs || []).map(function (i) {
          var d = getData(i);
          if (d.status !== 'ok') throw new Error('invoer ' + i + ' niet beschikbaar');
          return d.data;
        });
        result = {status: 'ok', data: spec.fn.apply(null, inputs)};
      } catch (e) {
        console.error('Berekening ' + name + ' mislukt', e);
        result = {status: 'error', data: null, error: String(e)};
      }
    } else {
      result = {status: 'error', data: null, error: 'onbekende dataset: ' + name};
    }
    cache[name] = {v: version, result: result};
    return result;
  }

  /* ---------- dash.draw ---------- */
  function renderDraw(d) {
    var els = document.querySelectorAll('[data-draw="' + d.name + '"]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      try {
        if (typeof d.renderer === 'function') d.renderer(el);
        else if (!d.mounted.has(el)) d.mounted.set(el, d.renderer.mount ? d.renderer.mount(el) : undefined);
        else if (d.renderer.update) d.renderer.update(el, d.mounted.get(el));
      } catch (e) { console.error('Tekenen van ' + d.name + ' mislukt', e); }
    }
  }
  function refresh() {
    draws.forEach(renderDraw);
    dataListeners.slice().forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } });
    syncNative();
  }

  window.dash = {
    data: getData,
    draw: function (name, renderer) {
      var d = drawByName[name];
      if (renderer !== undefined) {
        if (!d) { d = {name: name, mounted: new Map()}; drawByName[name] = d; draws.push(d); }
        d.renderer = renderer;
      }
      if (d && ready) renderDraw(d);
    },
    calc: function (name, spec) { calcs[name] = spec; delete cache[name]; },
    onData: function (fn) { dataListeners.push(fn); },
    setLink: function (id) {
      try { history.replaceState(null, '', '#' + id); } catch (e) {}
      try { localStorage.setItem(LS_TAB, id); } catch (e) {}
    }
  };

  /* ---------- claude.use ---------- */
  /* mutate mag een functie teruggeven die pas na geslaagd opslaan draait (crew delen). */
  function commit(mutate) {
    return new Promise(function (resolve, reject) {
      var before = JSON.stringify(store);
      var na = mutate();
      try { writeStore(); } catch (e) { store = JSON.parse(before); showSaveError(e); reject(e); return; }
      hideSaveError();
      if (typeof na === 'function') { try { na(); } catch (e) { console.error(e); } }
      version++;
      refresh();
      resolve();
    });
  }
  function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  var db = {
    doc: function (path) {
      var i = path.lastIndexOf('/'), coll = path.slice(0, i), id = path.slice(i + 1);
      return {
        get: function () { var docs = store[coll] || {}; return Promise.resolve(docs[id] ? clone(docs[id]) : null); },
        set: function (row) {
          return commit(function () {
            var docs = store[coll] = store[coll] || {}, oud = docs[id];
            docs[id] = clone(row);
            return crewNoteer(path, oud, docs[id]);
          });
        },
        delete: function () {
          return commit(function () {
            var oud = store[coll] && store[coll][id];
            if (!oud) return null;
            delete store[coll][id];
            return crewNoteer(path, oud, null);
          });
        }
      };
    },
    collection: function (path) {
      return {
        add: function (row) {
          var id = newId();
          return commit(function () {
            var docs = store[path] = store[path] || {};
            docs[id] = clone(row);
            return crewNoteer(path + '/' + id, null, docs[id]);
          }).then(function () { return {id: id}; });
        }
      };
    }
  };
  function mimeFor(name) { return /\.csv$/i.test(name) ? 'text/csv' : /\.json$/i.test(name) ? 'application/json' : 'text/plain'; }
  var downloads = {
    save: function (opts) {
      var name = (opts && opts.filename) || 'export.txt';
      var data = String(opts && opts.data != null ? opts.data : '');
      if (NATIVE) return NATIVE.shareFile(name, mimeFor(name), data) ? Promise.resolve() : Promise.reject(new Error('Delen mislukt'));
      var url = URL.createObjectURL(new Blob([data], {type: mimeFor(name) + ';charset=utf-8'}));
      var a = document.createElement('a'); a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      return Promise.resolve();
    }
  };
  window.claude = {use: function (n) { return Promise.resolve(n === 'db' ? db : n === 'downloads' ? downloads : null); }};

  /* ---------- Android-extra's ---------- */
  var lastStartSent = null;
  function syncNative() {
    if (!NATIVE || !window.BU || typeof window.BU.start !== 'function') return;
    try {
      /* Beëindigd: de alarmen van de Android-app moeten ook stoppen. Stuur dan dezelfde verre starttijd als bij
         "geen wedstrijd gepland" (1 jan 2100), zodat er nooit een alarm afgaat. */
      var gestopt = typeof window.BU.gestopt === 'function' && window.BU.gestopt();
      var t = gestopt ? new Date(2100, 0, 1, 20, 0, 0, 0).getTime() : window.BU.start().getTime();
      if (isFinite(t) && t !== lastStartSent) { lastStartSent = t; NATIVE.setRaceStart(t); }
    } catch (e) { console.error(e); }
  }
  if (NATIVE) {
    var sentinel = function () {
      return {type: 'screen', released: false,
        release: function () { this.released = true; NATIVE.keepScreenOn(false); return Promise.resolve(); },
        addEventListener: function () {}, removeEventListener: function () {}};
    };
    try {
      Object.defineProperty(navigator, 'wakeLock', {configurable: true, value: {
        request: function () { NATIVE.keepScreenOn(true); return Promise.resolve(sentinel()); }
      }});
    } catch (e) {}
    try {
      Object.defineProperty(navigator, 'vibrate', {configurable: true, value: function (p) {
        try { NATIVE.vibrate(JSON.stringify(Array.isArray(p) ? p : [p])); } catch (e) {}
        return true;
      }});
    } catch (e) {}
  }

  function el(html) { var t = document.createElement('template'); t.innerHTML = html.trim(); return t.content; }
  function $(s) { return document.querySelectorAll(s); }

  /* Extra knoppen in het blok "Geluid en scherm". Moeten bestaan vóór app.js laadt,
     want app.js koppelt #bu-start-in en #bu-start-save al (die zaten niet in index.html). */
  function enhanceDom() {
    var set = document.getElementById('bu-set');
    if (set) {
      var body = set.querySelector('.bu-set-body') || set;
      /* Oudere index.html: starttijd-invoer ontbrak nog. */
      if (!document.getElementById('bu-start-in')) {
        body.appendChild(el(
          '<div class="bu-row" style="align-items:center">' +
          '<label class="t" for="bu-start-in" style="margin:0">Start ronde 1</label>' +
          '<input class="bu-in" id="bu-start-in" type="datetime-local" style="max-width:230px">' +
          '<button type="button" class="bu-btn pri" id="bu-start-save">Starttijd opslaan</button>' +
          '<span class="bu-msg bu-ba" id="bu-start-bad" hidden style="margin:0">Ongeldige datum of tijd</span>' +
          '</div>'));
      }
      if (NATIVE) {
        var wake = document.getElementById('bu-wake-ok');
        if (wake) wake.insertAdjacentHTML('afterend', '<button type="button" class="bu-btn" id="bu-wake-off" hidden>Scherm mag weer uit</button>');
        body.appendChild(el(
          '<h3>Alarm op deze telefoon</h3>' +
          '<label class="bu-check"><input type="checkbox" id="bu-nat-alarm">Alarmmelding op 5 en 3 minuten, ook met scherm uit of app dicht</label>' +
          '<p class="bu-msg bu-wa" id="bu-nat-perm" hidden>Meldingen staan uit voor deze app, dan gaat het alarm met scherm uit niet af. ' +
          '<button type="button" class="bu-btn" id="bu-nat-perm-btn">Meldingen aanzetten</button></p>' +
          '<p class="bu-muted">Gaat ook af als de telefoon op stil staat (net als een wekker). Met "Test alarm" hierboven hoor je hoe het klinkt.</p>'));
      }
    }
    $('.bu-unsaved').forEach(function (p) { p.textContent = 'Niet opgeslagen. Probeer het opnieuw.'; });
    addWebappBlock();
    addCrewBlock();
  }

  function syncNativeUi() {
    if (!NATIVE) return;
    var on = NATIVE.isKeepScreenOn();
    $('#bu-wake').forEach(function (b) { b.disabled = on; });
    $('#bu-wake-ok').forEach(function (p) { p.hidden = !on; });
    $('#bu-wake-off').forEach(function (b) { b.hidden = !on; });
    if (on) $('#bu-wake-bad').forEach(function (p) { p.hidden = true; });
    if (window.BU) window.BU.wake = on ? (window.BU.wake || {release: function () {}}) : null;
    $('#bu-nat-alarm').forEach(function (c) { c.checked = NATIVE.alarmsEnabled(); });
    var allowed = NATIVE.notificationsAllowed();
    $('#bu-nat-perm').forEach(function (p) { p.hidden = allowed || !NATIVE.alarmsEnabled(); });
  }

  function wireNative() {
    if (!NATIVE) return;
    $('#bu-nat-alarm').forEach(function (c) {
      c.addEventListener('change', function () { NATIVE.setAlarmsEnabled(c.checked); syncNativeUi(); });
    });
    $('#bu-nat-perm-btn').forEach(function (b) { b.addEventListener('click', function () { NATIVE.requestNotifications(); }); });
    $('#bu-wake-off').forEach(function (b) { b.addEventListener('click', function () { NATIVE.keepScreenOn(false); syncNativeUi(); }); });
    /* Na app.js' eigen listener: knop "Scherm aan houden" krijgt de juiste staat. */
    $('#bu-wake').forEach(function (b) { b.addEventListener('click', function () { setTimeout(syncNativeUi, 50); }); });
    /* "Test alarm" laat ook de echte Android-melding horen. */
    $('#bu-test-alarm').forEach(function (b) { b.addEventListener('click', function () { NATIVE.testAlarm(); }); });
    /* In de app mag geluid zonder eerst te tikken: zet het piepgeluid meteen klaar. */
    try {
      var BU = window.BU;
      BU.ac = BU.ac || new (window.AudioContext || window.webkitAudioContext)();
      BU.ac.resume().then(function () { if (BU.ac.state === 'running') $('#bu-sound-hint').forEach(function (p) { p.hidden = true; }); });
    } catch (e) {}
    syncNativeUi();
  }

  /* Aangeroepen vanuit MainActivity.kt */
  window.BU_native = {
    resumed: function () { syncNativeUi(); syncNative(); },
    back: function () {
      /* Nieuwe app.js: BU.back() sluit het bovenste venster of paneel, of gaat terug naar Nu (true = afgehandeld). */
      if (window.BU && typeof window.BU.back === 'function') {
        try { return !!window.BU.back(); } catch (e) { console.error(e); }
      }
      /* Oudere app.js */
      var pop = document.getElementById('bu-pop');
      if (pop && !pop.hidden) { pop.hidden = true; return true; }
      var flag = document.getElementById('bu-flag');
      if (flag && !flag.hidden) { var c = document.getElementById('bu-flagclose'); if (c) c.click(); else flag.hidden = true; return true; }
      var set = document.getElementById('bu-set');
      if (set && set.open) { set.open = false; return true; }
      var tab = document.querySelector('.bu-tab.on');
      if (tab && tab.dataset.tab !== 'tab-nu') {
        var home = document.querySelector('.bu-tab[data-tab="tab-nu"]');
        if (home) { home.click(); window.scrollTo(0, 0); return true; }
      }
      return false;
    }
  };

  /* ---------- Webapp: foutbalk, back-up, installeren, opslag en nieuwe versies ---------- */
  var IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var IS_MOBILE = IS_IOS || /Android/i.test(navigator.userAgent);
  var DAGEN = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
  var MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  var WEB_CSS =
    '#bu-pwa-update{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:6px 12px;padding:calc(6px + env(safe-area-inset-top)) 12px 6px;' +
    'background:#0f1d33;border-bottom:1px solid #2b3644;color:#e8edf2;font:600 14px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
    '#bu-pwa-update button,#bu-pwa-fout button{font:inherit;border-radius:8px;min-height:36px;padding:4px 12px;cursor:pointer}' +
    '#bu-pwa-update-ja{background:#1d4ed8;border:1px solid #3b82f6;color:#fff}' +
    '#bu-pwa-update-later{background:transparent;border:0;color:#a3b0bf}' +
    '#bu-pwa-fout{position:fixed;z-index:80;left:8px;right:8px;top:calc(8px + env(safe-area-inset-top));max-width:640px;margin:0 auto;display:flex;align-items:center;gap:10px;' +
    'background:#7f1d1d;border:2px solid #f87171;border-radius:12px;padding:10px 12px;color:#fff;font:600 15px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.5)}' +
    '#bu-pwa-fout p{margin:0;flex:1}' +
    '#bu-pwa-fout button{background:#fff;color:#7f1d1d;border:0;font-weight:700}' +
    '#bu-crew-balk{display:block;width:100%;padding:calc(6px + env(safe-area-inset-top)) 12px 6px;margin:0;background:#451a03;border:0;border-bottom:1px solid #b45309;' +
    'color:#fde68a;font:600 14px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:center;cursor:pointer}' +
    '#bu-pwa-update:not([hidden])~#bu-crew-balk{padding-top:6px}' +
    '#bu-qr-scan{position:fixed;inset:0;z-index:90;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;' +
    'padding:calc(16px + env(safe-area-inset-top)) 16px calc(16px + env(safe-area-inset-bottom))}' +
    '#bu-qr-scan video{width:min(88vw,420px);height:min(88vw,420px);object-fit:cover;border-radius:16px;background:#111}' +
    '#bu-qr-scan p{margin:0;max-width:420px;text-align:center;color:#e8edf2;font:600 16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
    '#bu-qr-dicht{min-height:48px;padding:8px 28px;border-radius:12px;background:#1f2937;border:1px solid #475569;color:#fff;font:600 16px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;cursor:pointer}' +
    '.bu-pwa-file{position:absolute;width:1px;height:1px;opacity:0;overflow:hidden;clip:rect(0 0 0 0);pointer-events:none}';

  var installPrompt = null;  /* bewaard beforeinstallprompt (Chrome/Android) voor de knop "Installeer app" */
  var persistState = '';     /* 'ja', 'nee', 'onbekend' of '' (nog niet bekend) */
  var swReg = null, swLastCheck = 0, swWantReload = false, swHadController = false, reloading = false;
  var pendingImport = null;
  try { persistState = (JSON.parse(localStorage.getItem(LS_PERSIST) || '{}') || {}).status || ''; } catch (e) {}

  function byId(id) { return document.getElementById(id); }
  function onId(id, ev, fn) { var e = byId(id); if (e) e.addEventListener(ev, fn); }
  function show(id, on) { var e = byId(id); if (e) e.hidden = !on; }
  function setText(id, t) { var e = byId(id); if (e) e.textContent = t; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(d) { return DAGEN[d.getDay()] + ' ' + d.getDate() + ' ' + MAANDEN[d.getMonth()] + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isStandalone() {
    try { if (window.matchMedia('(display-mode: standalone)').matches) return true; } catch (e) {}
    return navigator.standalone === true;
  }
  function webStyle() {
    if (byId('bu-pwa-style') || !document.head) return;
    var st = document.createElement('style');
    st.id = 'bu-pwa-style'; st.textContent = WEB_CSS;
    document.head.appendChild(st);
  }
  function reloadOnce() { if (reloading) return; reloading = true; location.reload(); }

  /* Opslaan mislukt: vaste rode balk bovenaan (buiten #dash-root), tot het weer lukt. */
  function saveErrorText(e) {
    if (NATIVE) return 'Opslaan op de telefoon mislukt. Wat je net invoerde is niet bewaard. Probeer het opnieuw.';
    var vol = e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
    if (vol) return 'Opslaan mislukt: de opslag van de browser is vol. Wat je net invoerde is niet bewaard. Maak een back-up via Instellingen.';
    return 'Opslaan mislukt' + (e && e.message ? ' (' + e.message + ')' : '') + '. Wat je net invoerde is niet bewaard. Probeer het opnieuw.';
  }
  function showSaveError(e) {
    if (!document.body) return;
    webStyle();
    var bar = byId('bu-pwa-fout');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'bu-pwa-fout'; bar.setAttribute('role', 'alert');
      bar.innerHTML = '<p id="bu-pwa-fout-tekst"></p><button type="button" id="bu-pwa-fout-sluit">Sluiten</button>';
      document.body.appendChild(bar);
      bar.querySelector('button').addEventListener('click', function () { bar.hidden = true; });
    }
    bar.querySelector('p').textContent = saveErrorText(e);
    bar.hidden = false;
  }
  function hideSaveError() { show('bu-pwa-fout', false); }

  /* Blok "Webapp" (in de Android-app: "Back-up") in Instellingen. W3 mag een lege
     <div id="bu-pwa"></div> neerzetten waar het blok moet komen; anders gaat het in
     #bu-set .bu-set-body (of #bu-set). Bestaat geen van drieën, dan gebeurt er niets. */
  function webappTarget() {
    var t = byId('bu-pwa');
    if (t) return t;
    var set = byId('bu-set');
    return set ? (set.querySelector('.bu-set-body') || set) : null;
  }
  function addWebappBlock() {
    var target = webappTarget();
    if (!target || byId('bu-pwa-blok')) return;
    webStyle();
    /* Bestand kiezen werkt in de Android-WebView pas als MainActivity onShowFileChooser regelt
       en Bridge.kt canPickFiles() heeft. Tot dan alleen exporteren in de app. */
    var canImport = !NATIVE || (typeof NATIVE.canPickFiles === 'function' && !!NATIVE.canPickFiles());
    /* Geen accept-filter op het bestandsveld: via WhatsApp of Drive heeft een back-up soms een
       ander bestandstype, en iOS grijst .json dan uit. De inhoud wordt hieronder gecontroleerd. */
    var h = '<div id="bu-pwa-blok">';
    if (NATIVE) {
      h += '<h3>Back-up</h3>';
    } else {
      h += '<h3>Webapp</h3>' +
        '<div class="bu-row" id="bu-pwa-install-rij" hidden><button type="button" class="bu-btn pri" id="bu-pwa-install">Installeer app</button></div>' +
        '<p class="bu-msg bu-ok" id="bu-pwa-als-app" hidden>✓ Draait als app</p>' +
        '<p class="bu-msg bu-wa" id="bu-pwa-ios" hidden>Tik op Deel, dan ‘Zet op beginscherm’. Alleen dan blijven de gegevens bewaard.</p>' +
        '<p class="bu-muted" id="bu-pwa-opslag"></p>' +
        '<p class="bu-muted" id="bu-pwa-alarm">Alarm werkt alleen als de app open staat en het scherm aan is. Op iPhone trilt hij niet.</p>';
    }
    h += '<div class="bu-row">' +
      '<button type="button" class="bu-btn" id="bu-pwa-export">Back-up exporteren</button>' +
      (canImport ? '<button type="button" class="bu-btn" id="bu-pwa-import">Back-up importeren</button>' : '') +
      '</div>' +
      (canImport ? '<input type="file" class="bu-pwa-file" id="bu-pwa-bestand" tabindex="-1" aria-hidden="true">' : '') +
      '<div id="bu-pwa-bevestig" hidden>' +
      '<p class="bu-msg bu-wa" id="bu-pwa-bevestig-tekst"></p>' +
      '<div class="bu-row"><button type="button" class="bu-btn warn" id="bu-pwa-ja">Ja, vervangen</button>' +
      '<button type="button" class="bu-btn" id="bu-pwa-nee">Annuleren</button></div>' +
      '</div>' +
      '<p class="bu-msg" id="bu-pwa-msg" role="status" aria-live="polite" hidden></p>' +
      '<p class="bu-muted" id="bu-pwa-laatste"></p>' +
      '</div>';
    target.appendChild(el(h));
    onId('bu-pwa-install', 'click', installApp);
    onId('bu-pwa-export', 'click', exportBackup);
    onId('bu-pwa-import', 'click', function () { var f = byId('bu-pwa-bestand'); if (f) { f.value = ''; f.click(); } });
    onId('bu-pwa-bestand', 'change', function (e) { var f = e.target.files && e.target.files[0]; if (f) readBackupFile(f); });
    onId('bu-pwa-ja', 'click', confirmImport);
    onId('bu-pwa-nee', 'click', function () { pendingImport = null; show('bu-pwa-bevestig', false); setMsg('Importeren geannuleerd. Er is niets veranderd.', ''); });
    syncWebappUi();
  }
  function setMsg(t, soort) {
    var p = byId('bu-pwa-msg');
    if (!p) return;
    p.className = 'bu-msg' + (soort ? ' bu-' + soort : '');
    p.textContent = t;
    p.hidden = !t;
  }
  function storageText(standalone) {
    if (IS_IOS && standalone) return 'Opslag: blijft bewaard zolang de app op het beginscherm staat.';
    if (persistState === 'ja') return 'Opslag: blijvend. De browser wist de gegevens niet vanzelf.';
    if (persistState === 'nee') return IS_IOS ? 'Opslag: niet blijvend. Safari kan de gegevens na 7 dagen zonder gebruik wissen.' :
      'Opslag: niet gegarandeerd blijvend. Installeer de app en maak regelmatig een back-up.';
    if (persistState === 'onbekend') return 'Opslag: onbekend in deze browser. Maak regelmatig een back-up.';
    return 'Opslag: wordt gecontroleerd…';
  }
  function syncWebappUi() {
    if (!byId('bu-pwa-blok')) return;
    var standalone = isStandalone();
    show('bu-pwa-install-rij', !!installPrompt && !standalone);
    show('bu-pwa-als-app', standalone);
    show('bu-pwa-ios', IS_IOS && !standalone);
    setText('bu-pwa-opslag', storageText(standalone));
    var t = 0;
    try { t = +localStorage.getItem(LS_LAATSTE_BACKUP) || 0; } catch (e) {}
    setText('bu-pwa-laatste', t ? 'Laatste back-up: ' + fmtDate(new Date(t)) + '.' : 'Nog geen back-up gemaakt op dit toestel.');
  }

  /* Installeren (Chrome/Android). iPhone kent dit niet: daar staat de uitleg. */
  if (!NATIVE) {
    window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installPrompt = e; syncWebappUi(); });
    window.addEventListener('appinstalled', function () { installPrompt = null; syncWebappUi(); requestPersist(); });
  }
  function installApp() {
    var p = installPrompt;
    if (!p) return;
    installPrompt = null;
    try { p.prompt(); } catch (e) { console.warn(e); }
    if (p.userChoice) p.userChoice.then(function (c) {
      if (c && c.outcome === 'accepted') setMsg('✓ App wordt geïnstalleerd.', 'ok');
      syncWebappUi();
    }, function () { syncWebappUi(); });
    syncWebappUi();
  }

  /* Blijvende opslag vragen, zodat de browser de gegevens niet wist bij ruimtegebrek. */
  function setPersist(s) {
    persistState = s;
    try { localStorage.setItem(LS_PERSIST, JSON.stringify({status: s, tijd: Date.now()})); } catch (e) {}
    syncWebappUi();
  }
  function requestPersist() {
    if (NATIVE) return;
    var st = navigator.storage;
    if (!st || typeof st.persisted !== 'function') { setPersist('onbekend'); return; }
    st.persisted()
      .then(function (p) { return p || (typeof st.persist === 'function' ? st.persist() : false); })
      .then(function (p) { setPersist(p ? 'ja' : 'nee'); }, function () { setPersist('onbekend'); });
  }

  /* ---------- Back-up ---------- */
  function backupName(d) {
    return 'crewdashboard-backup-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + '.json';
  }
  function markBackup(d) {
    try { localStorage.setItem(LS_LAATSTE_BACKUP, String(d.getTime())); } catch (e) {}
    syncWebappUi();
  }
  function exportBackup() {
    var nu = new Date(), naam = backupName(nu);
    var data = JSON.stringify({app: 'crewdashboard', soort: 'back-up', versie: 1, gemaakt: nu.toISOString(), store: store}, null, 2);
    var klaar = function (t) { markBackup(nu); setMsg(t, 'ok'); };
    var mis = function (e) { console.error(e); setMsg('Back-up maken mislukt' + (e && e.message ? ': ' + e.message : '') + '.', 'ba'); };
    var download = function () {
      downloads.save({filename: naam, data: data}).then(function () {
        klaar(NATIVE ? '✓ Kies in het deelmenu waar de back-up heen gaat (Bestanden, Drive, mail): ' + naam :
          '✓ Back-up opgeslagen als ' + naam + ' (map Downloads).');
      }, mis);
    };
    /* Telefoon: liefst via het deelmenu (Bestanden, AirDrop, mail). Kan dat niet, dan downloaden. */
    if (!NATIVE && IS_MOBILE && navigator.canShare && navigator.share && typeof File === 'function') {
      var file = null;
      try { file = new File([data], naam, {type: 'application/json'}); } catch (e) {}
      var ok = false;
      try { ok = !!file && navigator.canShare({files: [file]}); } catch (e) {}
      if (ok) {
        navigator.share({files: [file]}).then(function () { klaar('✓ Back-up gedeeld: ' + naam); }, function (e) {
          if (e && e.name === 'AbortError') setMsg('Delen geannuleerd. Er is geen back-up gemaakt.', 'wa');
          else download();
        });
        return;
      }
    }
    download();
  }
  /* Geldige back-up: het object zelf of {store: ...}, met alleen paden data/crew/... en minstens één bekend pad. */
  function storeFromBackup(obj) {
    if (!isObj(obj)) return null;
    var s = isObj(obj.store) ? obj.store : obj;
    var bekend = Object.keys(COLLECTIONS).map(function (k) { return COLLECTIONS[k]; });
    var keys = Object.keys(s), n = 0;
    for (var i = 0; i < keys.length; i++) {
      var docs = s[keys[i]];
      if (!/^data\/crew\/[\w-]+$/.test(keys[i]) || !isObj(docs)) return null;
      for (var id in docs) if (Object.prototype.hasOwnProperty.call(docs, id) && !isObj(docs[id])) return null;
      if (bekend.indexOf(keys[i]) >= 0) n++;
    }
    return n ? clone(s) : null;
  }
  function readBackupFile(file) {
    pendingImport = null;
    show('bu-pwa-bevestig', false);
    setMsg('', '');
    if (file.size > 20 * 1024 * 1024) { setMsg('Dit bestand is te groot voor een back-up. Er is niets veranderd.', 'ba'); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var obj = null;
      try { obj = JSON.parse(String(reader.result)); } catch (e) {}
      var s = storeFromBackup(obj);
      if (!s) { setMsg('Dit bestand is geen back-up van het crewdashboard. Er is niets veranderd.', 'ba'); return; }
      pendingImport = s;
      var n = Object.keys(s[COLLECTIONS.log] || {}).length;
      var d = obj.gemaakt ? new Date(obj.gemaakt) : null;
      setText('bu-pwa-bevestig-tekst', 'Huidige gegevens worden vervangen door deze back-up' +
        (d && !isNaN(d) ? ' van ' + fmtDate(d) : '') + ' (' + n + (n === 1 ? ' ronde' : ' rondes') + ' in de rondelog). ' +
        'De huidige stand wordt eerst apart bewaard.' + (sync.crew ? ' Ook de andere toestellen in de crew krijgen deze gegevens.' : ''));
      show('bu-pwa-bevestig', true);
    };
    reader.onerror = function () { setMsg('Bestand lezen mislukt. Er is niets veranderd.', 'ba'); };
    reader.readAsText(file);
  }
  /* Bewaarkopie in localStorage; alleen de laatste 5 blijven staan. */
  function keepImportCopy(raw) {
    var keys = [];
    for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf(LS_VOOR_IMPORT) === 0) keys.push(k); }
    keys.sort();
    while (keys.length >= 5) localStorage.removeItem(keys.shift());
    localStorage.setItem(LS_VOOR_IMPORT + Date.now(), raw);
  }
  function confirmImport() {
    var nieuw = pendingImport;
    pendingImport = null;
    show('bu-pwa-bevestig', false);
    if (!nieuw) return;
    var oud = JSON.stringify(store);
    try {
      if (NATIVE) NATIVE.dbBackup(oud); else keepImportCopy(oud);
    } catch (e) {
      console.error(e);
      setMsg('De huidige stand kon niet apart bewaard worden, dus er is niets veranderd. Exporteer eerst een back-up.', 'ba');
      return;
    }
    var vorige = store;
    store = nieuw;
    try { writeStore(); } catch (e) { store = vorige; showSaveError(e); setMsg('Importeren mislukt. Er is niets veranderd.', 'ba'); return; }
    hideSaveError();
    /* In een crew: de back-up gaat ook naar de andere toestellen */
    crewNaVervangen(vorige, nieuw);
    version++;
    setMsg('✓ Back-up geladen. De app start opnieuw…', 'ok');
    /* Herladen mag hier: de gebruiker koos zelf voor importeren. */
    setTimeout(reloadOnce, 800);
  }

  /* ---------- Service worker en nieuwe versies (alleen webapp) ---------- */
  function showUpdateBar() {
    if (!document.body) return;
    webStyle();
    var bar = byId('bu-pwa-update');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'bu-pwa-update'; bar.setAttribute('role', 'status');
      bar.innerHTML = '<span>Nieuwe versie klaar</span>' +
        '<button type="button" id="bu-pwa-update-ja">Vernieuwen</button>' +
        '<button type="button" id="bu-pwa-update-later">Later</button>';
      document.body.insertBefore(bar, document.body.firstChild);
      onId('bu-pwa-update-ja', 'click', applyUpdate);
      onId('bu-pwa-update-later', 'click', function () { bar.hidden = true; });
    }
    bar.hidden = false;
  }
  /* Alleen na een tik op Vernieuwen: wachtende versie activeren en dan herladen. */
  function applyUpdate() {
    swWantReload = true;
    var w = swReg && swReg.waiting;
    if (!w) { reloadOnce(); return; }
    w.postMessage({type: 'NU_ACTIVEREN'});
    setTimeout(reloadOnce, 4000); /* vangnet als controllerchange uitblijft */
  }
  function registerSw() {
    if (!SW_URL || NATIVE || !window.isSecureContext || !('serviceWorker' in navigator)) return;
    var sw = navigator.serviceWorker;
    swHadController = !!sw.controller;
    sw.addEventListener('controllerchange', function () {
      if (swWantReload) { reloadOnce(); return; }
      /* Eerste keer: de service worker neemt de pagina over. Niets doen. */
      if (!swHadController) { swHadController = true; return; }
      /* Een andere tab heeft vernieuwd; deze pagina draait nog de oude versie. */
      showUpdateBar();
    });
    swLastCheck = Date.now();
    sw.register(SW_URL).then(function (reg) {
      swReg = reg;
      if (reg.waiting && sw.controller) showUpdateBar();
      reg.addEventListener('updatefound', function () {
        var w = reg.installing;
        if (!w) return;
        w.addEventListener('statechange', function () { if (w.state === 'installed' && sw.controller) showUpdateBar(); });
      });
    }).catch(function (e) { console.warn('Service worker registreren mislukt', e); });
    /* Af en toe kijken of er een nieuwe versie is. Alleen melden, nooit zelf herladen. */
    var check = function () {
      if (!swReg || Date.now() - swLastCheck < 30 * 60000) return;
      swLastCheck = Date.now();
      swReg.update().catch(function () {});
    };
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 60 * 60000);
  }
  function startWebapp() {
    if (NATIVE) return;
    requestPersist();
    registerSw();
    try { window.matchMedia('(display-mode: standalone)').addEventListener('change', syncWebappUi); } catch (e) {}
  }

  /* ---------- Crew delen: dezelfde gegevens op alle toestellen van de crew (Supabase) ----------
     Alleen in de browser en de webapp; de Android-app heeft geen internettoegang.
     Lokaal eerst: alles wordt meteen op dit toestel opgeslagen. Versturen en ophalen gaat erachteraan;
     zonder netwerk blijft een wijziging in de wachtrij (sync.vuil) en gaat ze later mee.
     Elk document (data/crew/<collectie>/<id>) heeft per veld een tijdstempel (ms, sync.f). Bij samenvoegen
     wint per veld de nieuwste, dus twee mensen die elk iets anders van dezelfde ronde invullen zitten
     elkaar niet in de weg. Wissen = tijdstempel in sync.x; oudere velden tellen dan niet meer.
     De server (functies crew_push en crew_pull) voegt op dezelfde manier samen.
     De crewcode is geheim: wie hem heeft, kan de gegevens zien en wijzigen. Op de server staat alleen een hash.
     Testmodus: dit toestel deelt dan niet. Na de test haalt het de stand van de crew weer op (crewHerstel). */
  var SB_URL = 'https://rgqctruvvmygljrnxdvy.supabase.co';
  var SB_KEY = 'sb_publishable_d6aBCLdkwgoRMR75qrl2NQ_xSK_Mp6L';
  var LS_SYNC = 'bu-crew';
  var CREW_OK = !NATIVE && typeof fetch === 'function' && typeof Promise === 'function';
  var CREW_PAD = /^data\/crew\/[a-z]{1,30}\/[A-Za-z0-9_.-]{1,100}$/;
  var CREW_CODE = /^[A-Za-z0-9_-]{20,64}$/;
  var CREW_POLL = 5000, CREW_OVERLAP = 15000, CREW_BALK = 30000;
  var SYNC_COLL = {};
  Object.keys(COLLECTIONS).forEach(function (k) { SYNC_COLL[COLLECTIONS[k]] = true; });
  var sync = laadSync();
  var cs = {laatstOk: 0, sinds: Date.now(), fout: '', pogingen: 0, pushT: null, pushBezig: null, pushWeer: false, pullBezig: null, gestart: false};
  var crewJoin = null, crewLinkCode = '';

  function leegSync() { return {crew: '', cursor: '', f: {}, x: {}, vuil: {}, testVuil: false}; }
  function laadSync() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(LS_SYNC) || 'null'); } catch (e) {}
    if (!isObj(s) || !CREW_CODE.test(s.crew || '')) return leegSync();
    ['f', 'x', 'vuil'].forEach(function (k) { if (!isObj(s[k])) s[k] = {}; });
    if (typeof s.cursor !== 'string') s.cursor = '';
    s.testVuil = !!s.testVuil;
    return s;
  }
  function bewaarSync() {
    try {
      if (sync.crew) localStorage.setItem(LS_SYNC, JSON.stringify(sync)); else localStorage.removeItem(LS_SYNC);
    } catch (e) { console.error('Crew: bewaren mislukt', e); }
  }
  function heeft(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function unie(a, b) {
    var s = {};
    Object.keys(a || {}).forEach(function (k) { s[k] = 1; });
    Object.keys(b || {}).forEach(function (k) { s[k] = 1; });
    return Object.keys(s);
  }
  function zelfde(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function splits(p) { var i = p.lastIndexOf('/'); return [p.slice(0, i), p.slice(i + 1)]; }
  function crewPad(p) { return CREW_PAD.test(p) && !!SYNC_COLL[splits(p)[0]]; }
  function inTest() { return !!(window.BU && window.BU.sim); }
  function hms(t) { var d = new Date(t); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
  function hm(t) { var d = new Date(t); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  /* Tijdstempel voor een eigen wijziging: altijd hoger dan wat dit toestel al kent, ook als de klok
     van een ander toestel voorloopt. Wie een waarde gezien heeft en hem daarna wijzigt, wint dus altijd. */
  function stempel(oud) { var t = Date.now(); return t > oud ? t : oud + 1; }

  /* Eigen wijziging vastleggen (geen opslag, geen versturen). nieuw = null: gewist. */
  function noteer(path, oud, nieuw) {
    var f = Object.assign({}, sync.f[path] || {}), x = sync.x[path] || 0, k;
    if (!nieuw) {
      var max = x;
      for (k in f) if (f[k] > max) max = f[k];
      sync.x[path] = stempel(max);
      delete sync.f[path];
    } else {
      unie(oud, nieuw).forEach(function (k) {
        var had = heeft(oud, k), is = heeft(nieuw, k);
        if (had !== is || (is && !zelfde(oud[k], nieuw[k]))) f[k] = stempel(Math.max(f[k] || 0, x));
      });
      sync.f[path] = f;
    }
    sync.vuil[path] = 1;
  }
  /* Aangeroepen vanuit db.set/delete/add: geeft een functie die na het opslaan de wijziging klaarzet. */
  function crewNoteer(path, oud, nieuw) {
    if (!sync.crew || !crewPad(path)) return null;
    if (inTest()) {
      if (!sync.testVuil) { sync.testVuil = true; bewaarSync(); }
      return null;
    }
    return function () { noteer(path, oud || null, nieuw || null); bewaarSync(); planPush(300); crewUi(); };
  }
  /* Na back-up importeren: alles wat anders is gaat als eigen wijziging naar de crew. */
  function crewNaVervangen(oud, nieuw) {
    if (!sync.crew) return;
    Object.keys(SYNC_COLL).forEach(function (coll) {
      var a = oud[coll] || {}, b = nieuw[coll] || {};
      unie(a, b).forEach(function (id) {
        var p = coll + '/' + id;
        if (crewPad(p) && !zelfde(a[id], b[id])) noteer(p, a[id] || null, b[id] || null);
      });
    });
    sync.testVuil = false;
    bewaarSync();
  }

  /* ---- Server ---- */
  function crewRpc(naam, args) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, 20000) : null;
    return fetch(SB_URL + '/rest/v1/rpc/' + naam, {
      method: 'POST', cache: 'no-store', signal: ctl ? ctl.signal : undefined,
      headers: {apikey: SB_KEY, 'Content-Type': 'application/json'},
      body: JSON.stringify(args)
    }).then(function (r) {
      clearTimeout(t);
      if (!r.ok) return r.text().then(function (tx) { throw new Error('server ' + r.status + (tx ? ': ' + tx.slice(0, 200) : '')); });
      return r.json();
    }, function (e) { clearTimeout(t); throw e; });
  }
  function crewRij(path) {
    var s = splits(path), doc = store[s[0]] && store[s[0]][s[1]];
    return {p: path, d: doc || {}, f: sync.f[path] || {}, x: sync.x[path] || 0};
  }
  function planPush(ms) {
    if (!sync.crew) return;
    clearTimeout(cs.pushT);
    cs.pushT = setTimeout(crewPush, ms);
  }
  function crewPush() {
    cs.pushT = null;
    if (!sync.crew) return Promise.resolve(false);
    if (cs.pushBezig) { cs.pushWeer = true; return cs.pushBezig; }
    var paden = Object.keys(sync.vuil).filter(function (p) {
      var s = splits(p), weg = !(store[s[0]] && store[s[0]][s[1]]);
      if (crewPad(p) && !(weg && !(sync.x[p] > 0))) return true;
      delete sync.vuil[p];
      return false;
    }).slice(0, 400);
    if (!paden.length) return Promise.resolve(true);
    var crew = sync.crew, rijen = paden.map(crewRij), teksten = rijen.map(function (r) { return JSON.stringify(r); });
    cs.pushBezig = crewRpc('crew_push', {p_crew: crew, p_rows: rijen}).then(function () {
      cs.pushBezig = null;
      if (sync.crew !== crew) return false;
      /* Alleen uit de wachtrij als er tijdens het versturen niets meer aan veranderd is */
      paden.forEach(function (p, i) { if (JSON.stringify(crewRij(p)) === teksten[i]) delete sync.vuil[p]; });
      bewaarSync();
      crewGelukt();
      if (cs.pushWeer || Object.keys(sync.vuil).length) { cs.pushWeer = false; planPush(0); }
      return true;
    }, function (e) {
      cs.pushBezig = null; cs.pushWeer = false;
      crewMislukt(e);
      if (sync.crew === crew) planPush(Math.min(30000, 2000 * Math.pow(2, Math.min(cs.pogingen, 4))));
      return false;
    });
    return cs.pushBezig;
  }
  function cursorNa(nu) {
    var d = new Date(nu);
    return isNaN(d) ? '' : new Date(d.getTime() - CREW_OVERLAP).toISOString();
  }
  function crewPull() {
    if (!sync.crew) return Promise.resolve(false);
    if (cs.pullBezig) return cs.pullBezig;
    var crew = sync.crew;
    cs.pullBezig = crewRpc('crew_pull', {p_crew: crew, p_since: sync.cursor || null}).then(function (res) {
      cs.pullBezig = null;
      if (sync.crew !== crew || inTest()) return false;
      crewVerwerk(res && Array.isArray(res.rijen) ? res.rijen : []);
      var c = cursorNa(res && res.nu);
      if (c) sync.cursor = c;
      bewaarSync();
      crewGelukt();
      return true;
    }).catch(function (e) { cs.pullBezig = null; crewMislukt(e); return false; });
    return cs.pullBezig;
  }

  /* ---- Samenvoegen ---- */
  /* Rijen van de server in st (opslag) en meta ({f, x}) verwerken. Per veld wint de nieuwste stempel.
     Geeft de documenten die echt veranderd zijn: [{pad, velden, weg}]. */
  function voegSamen(rijen, st, meta) {
    var wijz = [];
    rijen.forEach(function (r) {
      if (!r || typeof r.p !== 'string' || !crewPad(r.p) || !isObj(r.d) || !isObj(r.f)) return;
      var path = r.p, s = splits(path), coll = s[0], id = s[1];
      var docs = st[coll] || (st[coll] = {}), doc = docs[id];
      var lf = Object.assign({}, meta.f[path] || {}), lx = meta.x[path] || 0;
      var nx = Math.max(lx, +r.x || 0), nd = doc ? clone(doc) : {}, velden = [];
      Object.keys(r.f).forEach(function (k) {
        var ts = +r.f[k];
        if (!(ts > nx) || !(ts > (lf[k] || 0))) return;
        lf[k] = ts;
        if (heeft(r.d, k)) nd[k] = clone(r.d[k]); else delete nd[k];
        velden.push(k);
      });
      if (nx > lx) {
        Object.keys(lf).forEach(function (k) { if (lf[k] <= nx) delete lf[k]; });
        Object.keys(nd).forEach(function (k) { if (!lf[k]) { delete nd[k]; velden.push(k); } });
      }
      var levend = nx === 0 || Object.keys(lf).length > 0;
      var voor = doc ? JSON.stringify(doc) : null;
      if (levend) docs[id] = nd; else delete docs[id];
      if (Object.keys(lf).length) meta.f[path] = lf; else delete meta.f[path];
      if (nx) meta.x[path] = nx;
      if (voor !== (levend ? JSON.stringify(nd) : null)) wijz.push({pad: path, velden: velden, weg: !levend});
    });
    return wijz;
  }
  /* Wijzigingen van andere toestellen opslaan en laten zien. */
  function toonExtern(wijz) {
    version++;
    if (window.BU && typeof window.BU.extern === 'function') {
      try { window.BU.extern(wijz); } catch (e) { console.error(e); }
    }
    refresh();
  }
  function crewVerwerk(rijen) {
    if (!rijen.length) return;
    var voor = JSON.stringify(store), meta = {f: Object.assign({}, sync.f), x: Object.assign({}, sync.x)};
    var wijz = voegSamen(rijen, store, meta);
    if (wijz.length) {
      try { writeStore(); } catch (e) { store = JSON.parse(voor); showSaveError(e); throw e; }
      hideSaveError();
    }
    sync.f = meta.f; sync.x = meta.x;
    if (wijz.length) toonExtern(wijz);
  }
  /* Na de testmodus: alles wat dit toestel in de test veranderde terug naar de stand van de crew.
     Eigen wijzigingen die nog in de wachtrij staan blijven. */
  function crewHerstel() {
    if (!sync.crew || cs.pullBezig) return cs.pullBezig || Promise.resolve(false);
    var crew = sync.crew;
    cs.pullBezig = crewRpc('crew_pull', {p_crew: crew, p_since: null}).then(function (res) {
      cs.pullBezig = null;
      if (sync.crew !== crew || inTest()) return false;
      var st = {}, meta = {f: {}, x: {}};
      voegSamen(res && Array.isArray(res.rijen) ? res.rijen : [], st, meta);
      var voor = JSON.stringify(store), wijz = [], paden = {};
      var nf = Object.assign({}, sync.f), nx = Object.assign({}, sync.x);
      Object.keys(SYNC_COLL).forEach(function (coll) {
        unie(store[coll], st[coll]).forEach(function (id) { paden[coll + '/' + id] = 1; });
      });
      unie(sync.f, sync.x).concat(unie(meta.f, meta.x)).forEach(function (p) { paden[p] = 1; });
      Object.keys(paden).forEach(function (p) {
        if (sync.vuil[p] || !crewPad(p)) return;
        var s = splits(p), a = store[s[0]] && store[s[0]][s[1]], b = st[s[0]] && st[s[0]][s[1]];
        if (!zelfde(a, b)) {
          if (b) (store[s[0]] = store[s[0]] || {})[s[1]] = b; else delete store[s[0]][s[1]];
          wijz.push({pad: p, velden: unie(a, b), weg: !b});
        }
        if (meta.f[p]) nf[p] = meta.f[p]; else delete nf[p];
        if (meta.x[p]) nx[p] = meta.x[p]; else delete nx[p];
      });
      if (wijz.length) {
        try { writeStore(); } catch (e) { store = JSON.parse(voor); showSaveError(e); throw e; }
        hideSaveError();
      }
      sync.f = nf; sync.x = nx;
      sync.testVuil = false;
      var c = cursorNa(res && res.nu);
      if (c) sync.cursor = c;
      bewaarSync();
      if (wijz.length) toonExtern(wijz);
      crewGelukt();
      return true;
    }).catch(function (e) { cs.pullBezig = null; crewMislukt(e); return false; });
    return cs.pullBezig;
  }
  function crewGelukt() {
    var wasFout = !!cs.fout;
    cs.laatstOk = Date.now(); cs.fout = ''; cs.pogingen = 0;
    /* Weer verbinding: wachtende wijzigingen meteen versturen, niet pas na de wachttijd */
    if (wasFout && Object.keys(sync.vuil).length && !cs.pushBezig) planPush(0);
    crewUi();
  }
  function crewMislukt(e) {
    cs.pogingen++;
    cs.fout = String((e && e.message) || e || 'fout');
    if (cs.pogingen === 1 || cs.pogingen % 20 === 0) console.warn('Crew: versturen of ophalen mislukt', e);
    crewUi();
  }
  function crewTik() {
    if (!sync.crew) return;
    if (inTest()) { crewUi(); return; }
    if (document.visibilityState === 'hidden') return;
    if (sync.testVuil) { crewHerstel(); return; }
    crewPull();
    if (Object.keys(sync.vuil).length && !cs.pushT && !cs.pushBezig) planPush(0);
  }

  /* ---- Crew starten, meedoen, loskoppelen ---- */
  function nieuweCode() {
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  /* Code uit een geplakte link (…#crew=CODE) of de kale code */
  function leesCode(t) {
    t = String(t || '').trim();
    var m = /[#&?]crew=([A-Za-z0-9_-]{20,64})(?![A-Za-z0-9_-])/.exec(t);
    if (m) return m[1];
    return CREW_CODE.test(t) ? t : '';
  }
  function crewLink() { return location.href.split('#')[0] + '#crew=' + sync.crew; }
  function rondes(n) { return n + (n === 1 ? ' ronde' : ' rondes'); }
  function crewStart() {
    if (sync.crew) return;
    if (inTest()) { crewMsg('Stop eerst de testmodus.', 'ba'); return; }
    var nu = Date.now(), s = leegSync();
    s.crew = nieuweCode();
    Object.keys(SYNC_COLL).forEach(function (coll) {
      var docs = store[coll] || {};
      Object.keys(docs).forEach(function (id) {
        var p = coll + '/' + id;
        if (!crewPad(p) || !isObj(docs[id])) return;
        var f = {};
        Object.keys(docs[id]).forEach(function (k) { f[k] = nu; });
        s.f[p] = f; s.vuil[p] = 1;
      });
    });
    sync = s;
    cs.laatstOk = 0; cs.fout = ''; cs.sinds = Date.now();
    bewaarSync();
    crewMsg('Crew gestart. Gegevens versturen…', '');
    crewUi();
    toonQr(true);
    crewPush().then(function (ok) {
      crewMsg(ok ? '✓ Crew gestart. Laat de andere toestellen de QR-code scannen.' :
        'De crew is gestart, maar versturen lukt nog niet. Dat gebeurt vanzelf zodra er internet is.', ok ? 'ok' : 'wa');
    });
  }
  /* Eerst kijken of de crew bestaat en wat erin staat, dan pas vragen of dit toestel mee wil doen. */
  function crewCheckJoin(code) {
    crewJoin = null;
    show('bu-crew-bevestig', false);
    if (!code) { crewMsg('Dit is geen crewlink. Plak de hele link, of scan de QR-code.', 'ba'); return; }
    if (code === sync.crew) { crewMsg('✓ Dit toestel doet al mee met deze crew.', 'ok'); return; }
    if (inTest()) { crewMsg('Stop eerst de testmodus, en scan dan opnieuw.', 'ba'); return; }
    crewMsg('Crew zoeken…', '');
    crewRpc('crew_pull', {p_crew: code, p_since: null}).then(function (res) {
      var rijen = res && Array.isArray(res.rijen) ? res.rijen : [];
      if (!rijen.length) {
        crewMsg('Geen crew gevonden met deze code. Controleer de link, of wacht tot het andere toestel de crew verstuurd heeft (✓ bij Crew delen).', 'ba');
        return;
      }
      var st = {}, meta = {f: {}, x: {}};
      voegSamen(rijen, st, meta);
      crewJoin = {code: code, st: st, meta: meta, nu: res.nu};
      var nCrew = Object.keys(st[COLLECTIONS.log] || {}).length, nHier = Object.keys(store[COLLECTIONS.log] || {}).length;
      setText('bu-crew-bevestig-tekst', 'Meedoen met deze crew? De gegevens op dit toestel (' + rondes(nHier) + ' in de rondelog) ' +
        'worden vervangen door die van de crew (' + rondes(nCrew) + '). De huidige stand wordt eerst apart bewaard.' +
        (sync.crew ? ' Dit toestel stopt dan met de crew waar het nu in zit.' : ''));
      crewMsg('', '');
      show('bu-crew-bevestig', true);
      var b = byId('bu-crew-bevestig');
      if (b && b.scrollIntoView) b.scrollIntoView({block: 'center'});
    }, function (e) {
      console.warn(e);
      crewMsg('Crew zoeken lukt niet: geen verbinding. Probeer het opnieuw als er internet is.', 'ba');
    });
  }
  function crewJoinJa() {
    var j = crewJoin;
    crewJoin = null;
    show('bu-crew-bevestig', false);
    if (!j) return;
    if (inTest()) { crewMsg('Stop eerst de testmodus.', 'ba'); return; }
    try { keepImportCopy(JSON.stringify(store)); } catch (e) {
      console.error(e);
      crewMsg('De huidige stand kon niet apart bewaard worden, dus er is niets veranderd. Exporteer eerst een back-up.', 'ba');
      return;
    }
    var vorige = store, nieuw = {};
    Object.keys(store).forEach(function (k) { if (!SYNC_COLL[k]) nieuw[k] = store[k]; });
    Object.keys(j.st).forEach(function (k) { nieuw[k] = j.st[k]; });
    store = nieuw;
    try { writeStore(); } catch (e) { store = vorige; showSaveError(e); crewMsg('Meedoen mislukt. Er is niets veranderd.', 'ba'); return; }
    hideSaveError();
    var s = leegSync();
    s.crew = j.code; s.f = j.meta.f; s.x = j.meta.x; s.cursor = cursorNa(j.nu);
    sync = s;
    bewaarSync();
    version++;
    crewMsg('✓ Dit toestel doet mee met de crew. De app start opnieuw…', 'ok');
    /* Herladen mag hier: de gebruiker koos zelf voor meedoen. */
    setTimeout(reloadOnce, 800);
  }
  function crewStopVraag() {
    var n = Object.keys(sync.vuil).length;
    setText('bu-crew-stop-tekst', 'Dit toestel stopt met delen. De gegevens blijven op dit toestel staan.' +
      (n ? ' Let op: ' + n + (n === 1 ? ' wijziging is' : ' wijzigingen zijn') + ' nog niet verstuurd en gaan dan niet meer mee.' : ''));
    show('bu-crew-stop-bevestig', true);
  }
  function crewStopJa() {
    show('bu-crew-stop-bevestig', false);
    clearTimeout(cs.pushT); cs.pushT = null;
    sync = leegSync();
    bewaarSync();
    toonQr(false);
    crewMsg('Dit toestel deelt niet meer met de crew. De gegevens staan nog op dit toestel.', '');
    crewUi();
  }
  function crewNu() {
    crewMsg('Bijwerken…', '');
    var klaar = function () {
      var ok = !cs.fout;
      crewMsg(ok ? '✓ Bijgewerkt.' : 'Bijwerken lukt niet: geen verbinding.', ok ? 'ok' : 'ba');
    };
    if (inTest()) { crewMsg('Testmodus: dit toestel deelt nu niet.', 'wa'); return; }
    crewPush().then(function () { return sync.testVuil ? crewHerstel() : crewPull(); }).then(klaar, klaar);
  }
  function crewDeel() {
    var link = crewLink();
    var kopieer = function () {
      var i = byId('bu-crew-link');
      var handmatig = function () {
        if (i) { i.focus(); i.select(); }
        crewMsg('Kopieer de link hieronder en stuur hem naar de andere crewleden.', '');
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(function () {
          crewMsg('✓ Link gekopieerd. Stuur hem naar de andere crewleden; zij plakken hem in de app bij Crew delen.', 'ok');
        }, handmatig);
      } else handmatig();
    };
    toonQr(true);
    if (navigator.share && IS_MOBILE) {
      navigator.share({title: 'Crewdashboard', text: 'Doe mee met de crew: open de app, ga naar Meer › Crew delen en plak deze link.', url: link})
        .then(function () { crewMsg('✓ Link gedeeld.', 'ok'); }, function (e) { if (!e || e.name !== 'AbortError') kopieer(); });
    } else kopieer();
  }

  /* ---- Opmaak ---- */
  function crewMsg(t, soort) {
    var p = byId('bu-crew-msg');
    if (!p) return;
    p.className = 'bu-msg' + (soort ? ' bu-' + soort : '');
    p.textContent = t;
    p.hidden = !t;
  }
  function toonQr(aan) {
    var p = byId('bu-crew-qr'), k = byId('bu-crew-qr-knop');
    if (!p) return;
    if (aan && sync.crew) {
      var img = byId('bu-crew-qr-img'), link = crewLink();
      if (img && img.dataset.link !== link) { img.innerHTML = qrSvg(link) || ''; img.dataset.link = link; }
      var i = byId('bu-crew-link');
      if (i) i.value = link;
    }
    p.hidden = !(aan && sync.crew);
    if (k) { k.textContent = p.hidden ? 'QR-code tonen' : 'QR-code verbergen'; k.setAttribute('aria-expanded', String(!p.hidden)); }
  }
  function addCrewBlock() {
    var target = byId('bu-crew');
    if (!CREW_OK || !target || byId('bu-crew-blok')) return;
    webStyle();
    target.appendChild(el('<div id="bu-crew-blok">' +
      '<h3>Crew delen</h3>' +
      '<p class="bu-muted">Alle telefoons en de laptop van de crew zien dezelfde gegevens: rondelog, binnen, keuzes, cafeïne, bakken en instellingen. ' +
      'Zonder internet werkt alles gewoon door; wijzigingen gaan mee zodra er weer verbinding is.</p>' +
      '<div id="bu-crew-uit">' +
      '<p class="bu-muted"><b>Eerste toestel</b> (meestal de laptop): tik op Crew starten. <b>Andere toestellen</b>: scan de QR-code van het eerste toestel.</p>' +
      '<div class="bu-row"><button type="button" class="bu-btn pri" id="bu-crew-scan">QR-code scannen</button>' +
      '<button type="button" class="bu-btn" id="bu-crew-start">Crew starten</button></div>' +
      '<label class="t" for="bu-crew-code">Of plak de link</label>' +
      '<div class="bu-row bu-crew-plak"><input class="bu-in" id="bu-crew-code" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://…#crew=…">' +
      '<button type="button" class="bu-btn" id="bu-crew-mee">Meedoen</button></div>' +
      (IS_IOS ? '<p class="bu-muted">iPhone: scan de code hier in de app, niet met de gewone camera. Die opent Safari, en Safari heeft andere gegevens dan de app.</p>' : '') +
      '</div>' +
      '<div id="bu-crew-aan" hidden>' +
      '<p class="bu-msg" id="bu-crew-status"></p>' +
      '<div class="bu-row"><button type="button" class="bu-btn pri" id="bu-crew-qr-knop" aria-expanded="false" aria-controls="bu-crew-qr">QR-code tonen</button>' +
      '<button type="button" class="bu-btn" id="bu-crew-deel">Link delen</button></div>' +
      '<div id="bu-crew-qr" hidden>' +
      '<div class="bu-crew-qr-img" id="bu-crew-qr-img"></div>' +
      '<p class="bu-muted">Scan op het andere toestel met deze app: Meer › Crew delen › QR-code scannen. Geheim: wie deze code of link heeft, kan alles zien en wijzigen.</p>' +
      '<label class="t" for="bu-crew-link">Link</label><input class="bu-in" id="bu-crew-link" type="text" readonly>' +
      '</div>' +
      '<div class="bu-row"><button type="button" class="bu-btn" id="bu-crew-nu">Nu bijwerken</button>' +
      '<button type="button" class="bu-btn" id="bu-crew-stop">Loskoppelen</button></div>' +
      '<div id="bu-crew-stop-bevestig" hidden><p class="bu-msg bu-wa" id="bu-crew-stop-tekst"></p>' +
      '<div class="bu-row"><button type="button" class="bu-btn warn" id="bu-crew-stop-ja">Ja, loskoppelen</button>' +
      '<button type="button" class="bu-btn" id="bu-crew-stop-nee">Annuleren</button></div></div>' +
      '</div>' +
      '<div id="bu-crew-bevestig" hidden><p class="bu-msg bu-wa" id="bu-crew-bevestig-tekst"></p>' +
      '<div class="bu-row"><button type="button" class="bu-btn warn" id="bu-crew-ja">Ja, meedoen</button>' +
      '<button type="button" class="bu-btn" id="bu-crew-nee">Annuleren</button></div></div>' +
      '<p class="bu-msg" id="bu-crew-msg" role="status" aria-live="polite" hidden></p>' +
      '</div>'));
    onId('bu-crew-start', 'click', crewStart);
    onId('bu-crew-scan', 'click', qrScanOpen);
    onId('bu-crew-mee', 'click', function () { var i = byId('bu-crew-code'); crewCheckJoin(leesCode(i && i.value)); });
    onId('bu-crew-code', 'keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); crewCheckJoin(leesCode(e.target.value)); } });
    onId('bu-crew-ja', 'click', crewJoinJa);
    onId('bu-crew-nee', 'click', function () { crewJoin = null; show('bu-crew-bevestig', false); crewMsg('Niet meegedaan. Er is niets veranderd.', ''); });
    onId('bu-crew-qr-knop', 'click', function () { var p = byId('bu-crew-qr'); toonQr(!!(p && p.hidden)); });
    onId('bu-crew-deel', 'click', crewDeel);
    onId('bu-crew-nu', 'click', crewNu);
    onId('bu-crew-stop', 'click', crewStopVraag);
    onId('bu-crew-stop-ja', 'click', crewStopJa);
    onId('bu-crew-stop-nee', 'click', function () { show('bu-crew-stop-bevestig', false); });
    crewUi();
  }
  function crewStatus() {
    var wacht = Object.keys(sync.vuil).length;
    if (inTest()) return {t: 'Testmodus: dit toestel deelt nu niet met de crew. Na "Stop test" haalt het de gegevens van de crew weer op.', s: 'wa', slecht: false};
    var stil = Date.now() - (cs.laatstOk || cs.sinds);
    if (cs.fout && stil > 20000) {
      var geen = cs.laatstOk ? 'Geen verbinding sinds ' + hm(cs.laatstOk) : 'Nog geen verbinding';
      /* Wel internet maar de server antwoordt niet: dan staat het gratis Supabase-project waarschijnlijk op pauze */
      var pauze = navigator.onLine !== false ? ' Wel internet maar geen crew? Dan staat de gratis server waarschijnlijk op pauze (na 7 dagen zonder gebruik). Vraag de eigenaar om project crewdashboard in Supabase aan te zetten (Restore).' : '';
      return {t: geen + '. Alles blijft op dit toestel bewaard en gaat mee zodra er internet is' + (wacht ? ' (' + wacht + ' wachten)' : '') + '.' + pauze, s: 'wa',
        slecht: stil > CREW_BALK, kort: geen + (wacht ? ' · ' + wacht + (wacht === 1 ? ' wijziging wacht' : ' wijzigingen wachten') : '')};
    }
    if (cs.laatstOk) return {t: '✓ Gekoppeld. Bijgewerkt om ' + hms(cs.laatstOk) + (wacht ? ' · ' + wacht + ' nog te versturen' : '') + '.', s: 'ok', slecht: false};
    return {t: 'Verbinden…', s: '', slecht: false};
  }
  /* Voor app.js (statusbolletje en voorbereiding): is dit toestel gekoppeld en loopt het goed? */
  window.BU_crewInfo = function () {
    if (!CREW_OK) return null;
    if (!sync.crew) return {aan: false};
    var st = crewStatus();
    return {aan: true, ok: st.s === 'ok', tekst: st.kort || st.t};
  };
  function crewUi() {
    var aan = !!sync.crew;
    var st = aan ? crewStatus() : null;
    crewBalk(aan && st.slecht ? st.kort : '');
    if (!byId('bu-crew-blok')) return;
    show('bu-crew-uit', !aan);
    show('bu-crew-aan', aan);
    if (!aan) return;
    var p = byId('bu-crew-status');
    if (p) { p.className = 'bu-msg' + (st.s ? ' bu-' + st.s : ''); p.textContent = st.t; }
  }
  /* Balk bovenaan als dit toestel al een tijd niet bij de crew kan. Tik: naar Crew delen. */
  function crewBalk(tekst) {
    var b = byId('bu-crew-balk');
    if (!tekst) { if (b) b.hidden = true; return; }
    if (!document.body) return;
    webStyle();
    if (!b) {
      b = document.createElement('button');
      b.type = 'button'; b.id = 'bu-crew-balk';
      b.addEventListener('click', function () {
        var tab = document.querySelector('.bu-tab[data-tab="tab-meer"]');
        if (tab) tab.click();
        var k = byId('bu-crew-blok');
        if (k && k.scrollIntoView) setTimeout(function () { k.scrollIntoView({block: 'start'}); }, 50);
      });
      var up = byId('bu-pwa-update');
      document.body.insertBefore(b, up ? up.nextSibling : document.body.firstChild);
    }
    var t = 'Crew: ' + tekst.charAt(0).toLowerCase() + tekst.slice(1);
    if (b.textContent !== t) b.textContent = t;
    b.hidden = false;
  }
  function startCrew() {
    if (!CREW_OK || cs.gestart) return;
    cs.gestart = true;
    setInterval(crewTik, CREW_POLL);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') crewTik(); else qrScanDicht();
    });
    window.addEventListener('online', function () { planPush(0); crewTik(); });
    /* Crewlink geopend terwijl de app al openstond (alleen het #-deel verandert) */
    window.addEventListener('hashchange', function () {
      var m = /^#crew=([A-Za-z0-9_-]{20,64})$/.exec(location.hash || '');
      if (!m) return;
      try { history.replaceState(null, '', location.pathname + location.search + '#tab-meer'); } catch (e) {}
      var tab = document.querySelector('.bu-tab[data-tab="tab-meer"]');
      if (tab) tab.click();
      crewCheckJoin(m[1]);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && byId('bu-qr-scan') && !byId('bu-qr-scan').hidden) qrScanDicht(); });
    crewUi();
    crewTik();
    if (crewLinkCode) { var c = crewLinkCode; crewLinkCode = ''; crewCheckJoin(c); }
  }

  /* ---------- QR-code scannen (camera; ingebouwde BarcodeDetector, anders ZXing uit vendor/) ---------- */
  var qr = {gen: 0, stream: null, det: null, detP: null, timer: null};
  function laadScript(src) {
    return new Promise(function (ok, fout) {
      var s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = function () { ok(); };
      s.onerror = function () { s.remove(); fout(new Error('laden mislukt: ' + src)); };
      document.head.appendChild(s);
    });
  }
  function qrDetector() {
    if (qr.detP) return qr.detP;
    qr.detP = Promise.resolve('BarcodeDetector' in window ? window.BarcodeDetector.getSupportedFormats() : []).catch(function () { return []; })
      .then(function (f) {
        if (f && f.indexOf('qr_code') >= 0) return new window.BarcodeDetector({formats: ['qr_code']});
        return (window.BarcodeDetectionAPI ? Promise.resolve() : laadScript('vendor/barcode-detector.js')).then(function () {
          var api = window.BarcodeDetectionAPI;
          if (!api || !api.BarcodeDetector) throw new Error('geen QR-lezer');
          return Promise.resolve(api.prepareZXingModule({
            overrides: {locateFile: function (path, prefix) { return /\.wasm$/.test(path) ? new URL('vendor/' + path, document.baseURI).href : prefix + path; }},
            fireImmediately: true
          })).then(function () { return new api.BarcodeDetector({formats: ['qr_code']}); });
        });
      });
    qr.detP.catch(function () { qr.detP = null; });
    return qr.detP;
  }
  function qrScanOpen() {
    webStyle();
    var ov = byId('bu-qr-scan');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'bu-qr-scan';
      ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'QR-code scannen');
      ov.innerHTML = '<video id="bu-qr-video" playsinline muted autoplay></video>' +
        '<p id="bu-qr-tekst" role="status" aria-live="polite"></p>' +
        '<button type="button" id="bu-qr-dicht">Sluiten</button>';
      document.body.appendChild(ov);
      onId('bu-qr-dicht', 'click', qrScanDicht);
    }
    ov.hidden = false;
    var gen = ++qr.gen, tekst = function (t) { if (gen === qr.gen) setText('bu-qr-tekst', t); };
    tekst('Camera starten…');
    var dicht = byId('bu-qr-dicht');
    if (dicht) dicht.focus();
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      tekst('De camera werkt hier niet (alleen in de online webapp). Plak de link dan in het tekstveld.');
      return;
    }
    qrDetector().then(function (det) {
      if (gen !== qr.gen) return;
      qr.det = det;
      return navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1280}, height: {ideal: 720}}}).then(function (stream) {
        if (gen !== qr.gen) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
        qr.stream = stream;
        var v = byId('bu-qr-video');
        v.srcObject = stream;
        var p = v.play();
        if (p && p.catch) p.catch(function () {});
        tekst('Richt de camera op de QR-code op het andere toestel (Meer › Crew delen › QR-code tonen).');
        qrZoek(gen);
      }, function (e) {
        var n = e && e.name;
        tekst(n === 'NotAllowedError' || n === 'SecurityError' ? 'Geen toestemming voor de camera. Sta de camera toe in de instellingen van de browser, of plak de link in het tekstveld.' :
          n === 'NotFoundError' || n === 'OverconstrainedError' ? 'Geen camera gevonden. Plak de link dan in het tekstveld.' : 'De camera starten lukte niet. Plak de link dan in het tekstveld.');
      });
    }, function (e) { console.warn(e); tekst('De QR-lezer kon niet laden. Plak de link dan in het tekstveld.'); });
  }
  function qrZoek(gen) {
    if (gen !== qr.gen || !qr.det) return;
    var v = byId('bu-qr-video');
    var verder = function () { if (gen === qr.gen) qr.timer = setTimeout(function () { qrZoek(gen); }, 250); };
    if (!v || v.readyState < 2) { verder(); return; }
    qr.det.detect(v).then(function (res) {
      if (gen !== qr.gen) return;
      res = res || [];
      for (var i = 0; i < res.length; i++) {
        var code = leesCode(res[i].rawValue);
        if (code) { qrScanDicht(); crewCheckJoin(code); return; }
      }
      if (res.length) setText('bu-qr-tekst', 'Dit is geen QR-code van het crewdashboard. Scan de code bij Meer › Crew delen op het andere toestel.');
      verder();
    }, verder);
  }
  function qrScanDicht() {
    qr.gen++;
    clearTimeout(qr.timer); qr.timer = null;
    if (qr.stream) { qr.stream.getTracks().forEach(function (t) { t.stop(); }); qr.stream = null; }
    var v = byId('bu-qr-video');
    if (v) v.srcObject = null;
    var ov = byId('bu-qr-scan');
    if (ov && !ov.hidden) { ov.hidden = true; var k = byId('bu-crew-scan'); if (k) k.focus(); }
  }

  /* ---------- QR-code maken ----------
     Byte-modus, foutcorrectie M, versie 1 t/m 10 (tot 213 tekens). Naar het algoritme van
     Project Nayuki, "QR Code generator library" (MIT). Geeft SVG-tekst, of '' als de tekst te lang is. */
  var QR_ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  var QR_BLOKKEN = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  function qrRuw(v) {
    var r = (16 * v + 128) * v + 64;
    if (v >= 2) { var na = Math.floor(v / 7) + 2; r -= (25 * na - 10) * na - 55; if (v >= 7) r -= 36; }
    return r;
  }
  function gfMaal(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
    return z;
  }
  function rsDeler(n) {
    var r = [], i, j, wortel = 1;
    for (i = 0; i < n - 1; i++) r.push(0);
    r.push(1);
    for (i = 0; i < n; i++) {
      for (j = 0; j < n; j++) { r[j] = gfMaal(r[j], wortel); if (j + 1 < n) r[j] ^= r[j + 1]; }
      wortel = gfMaal(wortel, 2);
    }
    return r;
  }
  function rsRest(data, deler) {
    var r = deler.map(function () { return 0; });
    data.forEach(function (b) {
      var f = b ^ r.shift();
      r.push(0);
      deler.forEach(function (c, i) { r[i] ^= gfMaal(c, f); });
    });
    return r;
  }
  function qrMatrix(tekst) {
    var bytes = Array.prototype.slice.call(new TextEncoder().encode(tekst));
    var v, cap, i, j, x, y;
    for (v = 1; v <= 10; v++) {
      cap = Math.floor(qrRuw(v) / 8) - QR_ECC[v] * QR_BLOKKEN[v];
      if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= cap * 8) break;
    }
    if (v > 10) return null;
    /* Bits: modus 0100 (byte), lengte, data, afsluiter, opvullen */
    var bits = [];
    var zet = function (w, n) { for (var q = n - 1; q >= 0; q--) bits.push((w >>> q) & 1); };
    zet(4, 4); zet(bytes.length, v < 10 ? 8 : 16);
    bytes.forEach(function (b) { zet(b, 8); });
    zet(0, Math.min(4, cap * 8 - bits.length));
    zet(0, (8 - bits.length % 8) % 8);
    var data = [];
    for (i = 0; i < bits.length; i += 8) { var b = 0; for (j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; data.push(b); }
    for (var pad = 0xEC; data.length < cap; pad ^= 0xEC ^ 0x11) data.push(pad);
    /* Blokken met foutcorrectie, dan door elkaar (interleave) */
    var nb = QR_BLOKKEN[v], ecl = QR_ECC[v], ruw = Math.floor(qrRuw(v) / 8);
    var kort = nb - ruw % nb, kortLen = Math.floor(ruw / nb), deler = rsDeler(ecl), blokken = [], k = 0;
    for (i = 0; i < nb; i++) {
      var d = data.slice(k, k + kortLen - ecl + (i < kort ? 0 : 1));
      k += d.length;
      var ec = rsRest(d, deler);
      if (i < kort) d.push(0);
      blokken.push(d.concat(ec));
    }
    var cw = [];
    for (i = 0; i < blokken[0].length; i++) {
      for (j = 0; j < nb; j++) if (i !== kortLen - ecl || j >= kort) cw.push(blokken[j][i]);
    }
    /* Vaste patronen */
    var n = v * 4 + 17, m = [], fn = [];
    for (i = 0; i < n; i++) { m.push([]); fn.push([]); for (j = 0; j < n; j++) { m[i].push(false); fn[i].push(false); } }
    var f = function (fx, fy, donker) { m[fy][fx] = donker; fn[fy][fx] = true; };
    for (i = 0; i < n; i++) { f(6, i, i % 2 === 0); f(i, 6, i % 2 === 0); }
    var vinder = function (cx, cy) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var px = cx + dx, py = cy + dy, dd = Math.max(Math.abs(dx), Math.abs(dy));
        if (px >= 0 && px < n && py >= 0 && py < n) f(px, py, dd !== 2 && dd !== 4);
      }
    };
    vinder(3, 3); vinder(n - 4, 3); vinder(3, n - 4);
    var ap = [];
    if (v > 1) {
      var na = Math.floor(v / 7) + 2, stap = Math.ceil((v * 4 + 4) / (na * 2 - 2)) * 2;
      ap = [6];
      for (var pos = n - 7; ap.length < na; pos -= stap) ap.splice(1, 0, pos);
    }
    ap.forEach(function (ax, ai) {
      ap.forEach(function (ay, aj) {
        if ((ai === 0 && aj === 0) || (ai === 0 && aj === ap.length - 1) || (ai === ap.length - 1 && aj === 0)) return;
        for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) f(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      });
    });
    var formaat = function (masker) {
      var fd = masker, r = fd; /* niveau M = 00 */
      for (var q = 0; q < 10; q++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      var fb = ((fd << 10) | r) ^ 0x5412;
      var bit = function (q) { return ((fb >>> q) & 1) !== 0; };
      for (q = 0; q <= 5; q++) f(8, q, bit(q));
      f(8, 7, bit(6)); f(8, 8, bit(7)); f(7, 8, bit(8));
      for (q = 9; q < 15; q++) f(14 - q, 8, bit(q));
      for (q = 0; q < 8; q++) f(n - 1 - q, 8, bit(q));
      for (q = 8; q < 15; q++) f(8, n - 15 + q, bit(q));
      f(8, n - 8, true);
    };
    formaat(0);
    if (v >= 7) {
      var vr = v;
      for (i = 0; i < 12; i++) vr = (vr << 1) ^ ((vr >>> 11) * 0x1F25);
      var vb = (v << 12) | vr;
      for (i = 0; i < 18; i++) { var c = ((vb >>> i) & 1) !== 0, a = n - 11 + i % 3, bb = Math.floor(i / 3); f(a, bb, c); f(bb, a, c); }
    }
    /* Data in zigzag van rechtsonder */
    var bi = 0;
    for (var rechts = n - 1; rechts >= 1; rechts -= 2) {
      if (rechts === 6) rechts = 5;
      for (var vert = 0; vert < n; vert++) {
        for (j = 0; j < 2; j++) {
          x = rechts - j;
          y = ((rechts + 1) & 2) === 0 ? n - 1 - vert : vert;
          if (!fn[y][x] && bi < cw.length * 8) { m[y][x] = ((cw[bi >>> 3] >>> (7 - (bi & 7))) & 1) !== 0; bi++; }
        }
      }
    }
    /* Masker: alle 8 proberen, de minste strafpunten wint */
    var masker = function (q) {
      for (var my = 0; my < n; my++) for (var mx = 0; mx < n; mx++) {
        var inv;
        switch (q) {
          case 0: inv = (mx + my) % 2 === 0; break;
          case 1: inv = my % 2 === 0; break;
          case 2: inv = mx % 3 === 0; break;
          case 3: inv = (mx + my) % 3 === 0; break;
          case 4: inv = (Math.floor(mx / 3) + Math.floor(my / 2)) % 2 === 0; break;
          case 5: inv = mx * my % 2 + mx * my % 3 === 0; break;
          case 6: inv = (mx * my % 2 + mx * my % 3) % 2 === 0; break;
          default: inv = ((mx + my) % 2 + mx * my % 3) % 2 === 0;
        }
        if (!fn[my][mx] && inv) m[my][mx] = !m[my][mx];
      }
    };
    var cel = function (dir, a2, b2) { return dir ? m[b2][a2] : m[a2][b2]; };
    var licht = function (dir, a2, van, tot) {
      for (var q = van; q < tot; q++) if (q >= 0 && q < n && cel(dir, a2, q)) return false;
      return true;
    };
    var PATROON = [true, false, true, true, true, false, true];
    var straf = function () {
      var s = 0, donker = 0, dir, a2, b2, t, run, kl;
      for (a2 = 0; a2 < n; a2++) for (b2 = 0; b2 < n; b2++) if (m[a2][b2]) donker++;
      for (dir = 0; dir < 2; dir++) {
        for (a2 = 0; a2 < n; a2++) {
          run = 0; kl = null;
          for (b2 = 0; b2 < n; b2++) {
            var cc = cel(dir, a2, b2);
            if (cc === kl) { run++; if (run === 5) s += 3; else if (run > 5) s++; } else { kl = cc; run = 1; }
          }
          for (b2 = 0; b2 + 7 <= n; b2++) {
            var ok = true;
            for (t = 0; t < 7 && ok; t++) ok = cel(dir, a2, b2 + t) === PATROON[t];
            if (ok && (licht(dir, a2, b2 - 4, b2) || licht(dir, a2, b2 + 7, b2 + 11))) s += 40;
          }
        }
      }
      for (a2 = 0; a2 < n - 1; a2++) for (b2 = 0; b2 < n - 1; b2++) {
        var c0 = m[a2][b2];
        if (c0 === m[a2][b2 + 1] && c0 === m[a2 + 1][b2] && c0 === m[a2 + 1][b2 + 1]) s += 3;
      }
      return s + Math.floor(Math.abs(donker * 20 - n * n * 10) / (n * n)) * 10;
    };
    var beste = 0, minste = Infinity;
    for (var q2 = 0; q2 < 8; q2++) {
      masker(q2); formaat(q2);
      var p2 = straf();
      if (p2 < minste) { minste = p2; beste = q2; }
      masker(q2);
    }
    masker(beste); formaat(beste);
    return m;
  }
  function qrSvg(tekst) {
    var m = qrMatrix(tekst);
    if (!m) return '';
    var n = m.length, rand = 4, w = n + 2 * rand, d = '';
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (m[y][x]) d += 'M' + (x + rand) + ' ' + (y + rand) + 'h1v1h-1z';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + w + '" shape-rendering="crispEdges" role="img" aria-label="QR-code om mee te doen met de crew">' +
      '<rect width="' + w + '" height="' + w + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }
  window.BU_qr = {svg: qrSvg, matrix: qrMatrix};

  /* ---------- Opstarten ---------- */
  function fail(msg) {
    var p = document.getElementById('bu-boot');
    if (!p) { p = document.createElement('p'); p.id = 'bu-boot'; document.body.prepend(p); }
    p.className = 'fout'; p.textContent = msg;
  }
  function fetchText(url) {
    return fetch(url, {cache: 'no-store'}).then(function (r) { if (!r.ok) throw new Error(url + ': ' + r.status); return r.text(); });
  }
  function boot() {
    loadStore();
    var jobs = STATIC_SETS.map(function (n) {
      return fetchText('data/' + n + '.json').then(function (t) { staticData[n] = JSON.parse(t); })
        .catch(function (e) { console.error('Dataset ' + n + ' laden mislukt', e); });
    });
    Promise.all([fetchText(FRAGMENT)].concat(jobs)).then(function (res) {
      var html = res[0].replace(/<script\b[^>]*\bsrc=["']?app\.js["']?[^>]*>\s*<\/script>/i, '');
      document.getElementById('dash-root').innerHTML = html;
      enhanceDom();
      /* Link om mee te doen met een crew (#crew=CODE): code onthouden, adres opschonen, naar Meer */
      var cm = CREW_OK && /^#crew=([A-Za-z0-9_-]{20,64})$/.exec(location.hash || '');
      if (cm) {
        crewLinkCode = cm[1];
        try { history.replaceState(null, '', location.pathname + location.search + '#tab-meer'); } catch (e) {}
      }
      if (!location.hash) {
        var t = null; try { t = localStorage.getItem(LS_TAB); } catch (e) {}
        if (t && /^tab-[\w-]+$/.test(t) && document.getElementById(t)) history.replaceState(null, '', '#' + t);
      }
      var s = document.createElement('script');
      s.src = 'app.js';
      s.onload = function () {
        ready = true;
        refresh();
        wireNative();
        startWebapp();
        startCrew();
      };
      s.onerror = function () { fail('app.js kon niet laden.'); };
      document.body.appendChild(s);
    }).catch(function (e) { console.error(e); fail('Dashboard kon niet laden: ' + e.message); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
