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
    eigenproducten: 'data/crew/eigenproduct'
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
  function commit(mutate) {
    return new Promise(function (resolve, reject) {
      var before = JSON.stringify(store);
      mutate();
      try { writeStore(); } catch (e) { store = JSON.parse(before); showSaveError(e); reject(e); return; }
      hideSaveError();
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
        set: function (row) { return commit(function () { (store[coll] = store[coll] || {})[id] = clone(row); }); },
        delete: function () { return commit(function () { if (store[coll]) delete store[coll][id]; }); }
      };
    },
    collection: function (path) {
      return {
        add: function (row) {
          var id = newId();
          return commit(function () { (store[path] = store[path] || {})[id] = clone(row); }).then(function () { return {id: id}; });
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
      var t = window.BU.start().getTime();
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
        'De huidige stand wordt eerst apart bewaard.');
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
      };
      s.onerror = function () { fail('app.js kon niet laden.'); };
      document.body.appendChild(s);
    }).catch(function (e) { console.error(e); fail('Dashboard kon niet laden: ' + e.message); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
