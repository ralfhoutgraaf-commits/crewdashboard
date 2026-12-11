(function () {
const H = 3600000;
const KAF_MAX = 498, KH_MIN = 50, KH_MAX = 60;
const BU = window.BU = {offset: 0, sound: false, ac: null, localStart: null, lastRound: null, alerted: {}, wake: null, filter: {nu: false, moment: '', bak: ''}, ovStack: []};
BU.sim = 0;
BU.now = () => Date.now() + BU.sim;
const pad = (n, l = 2) => String(n).padStart(l, '0');
const hm = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
const dmy = (d) => pad(d.getDate()) + '-' + pad(d.getMonth() + 1) + '-' + d.getFullYear();
const DAGEN = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + pad(s % 60); };
const hms = (d) => hm(d) + ':' + pad(d.getSeconds());
const komma = (v) => (Math.round(v * 10) / 10).toFixed(1).replace('.', ',');
/* Testrijen (test: true) tellen alleen mee in de testmodus */
const telt = (r, sim) => !!sim || !(r && r.test);
/* "ronde 12", "ronde 12 en 13", "ronde 11–13", "ronde 9, 11 en 13" */
const rondeLijst = (nrs) => {
  const a = nrs.map(Number);
  if (a.length <= 1) return 'ronde ' + (a[0] == null ? '?' : a[0]);
  if (a.length > 2 && a.every((x, i) => i === 0 || x === a[i - 1] + 1)) return 'ronde ' + a[0] + '–' + a[a.length - 1];
  return 'ronde ' + a.slice(0, -1).join(', ') + ' en ' + a[a.length - 1];
};
const toLocalInput = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + hm(d);
const BAKKLEUR = {};

BU.start = function () {
  if (BU.localStart) return BU.localStart;
  const s = dash.data('instellingen');
  if (s.status === 'ok') {
    const r = s.data.find((x) => x.id === 'start');
    if (r && r.start) { const d = new Date(r.start); if (!isNaN(d)) return d; }
  }
  const d = new Date(); d.setHours(20, 0, 0, 0); return d;
};
/* ---------- Zon op/onder (SunCalc-formules) ---------- */
const LOC_DEFAULT = {lat: 52.0281, lon: 5.4578}, LAMP_MARGE = 60 * 60000;
BU.loc = function () {
  if (BU.localLoc) return BU.localLoc;
  const s = dash.data('instellingen');
  if (s.status === 'ok') { const r = s.data.find((x) => x.id === 'locatie'); if (r && isFinite(+r.lat) && isFinite(+r.lon)) return {lat: +r.lat, lon: +r.lon, saved: true}; }
  return LOC_DEFAULT;
};
BU.sun = function (date, lat, lon) {
  const rad = Math.PI / 180, dayMs = 86400000, J1970 = 2440588, J2000 = 2451545, e = rad * 23.4397, J0 = 0.0009;
  const noon = new Date(date); noon.setHours(12, 0, 0, 0);
  const d = noon.valueOf() / dayMs - 0.5 + J1970 - J2000;
  const lw = rad * -lon, phi = rad * lat;
  const n = Math.round(d - J0 - lw / (2 * Math.PI));
  const ds = J0 + lw / (2 * Math.PI) + n;
  const M = rad * (357.5291 + 0.98560028 * ds);
  const L = M + rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + rad * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const Jnoon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const w = Math.acos((Math.sin(-0.833 * rad) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec)));
  const a = J0 + (w + lw) / (2 * Math.PI) + n;
  const Jset = J2000 + a + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const Jrise = Jnoon - (Jset - Jnoon);
  const fromJ = (j) => new Date((j + 0.5 - J1970) * dayMs);
  return {rise: fromJ(Jrise), set: fromJ(Jset)};
};
BU.isDark = function (t) {
  const l = BU.loc(); const s = BU.sun(new Date(t), l.lat, l.lon);
  if (isNaN(s.rise) || isNaN(s.set)) return false;
  return t < s.rise.getTime() + LAMP_MARGE || t > s.set.getTime() - LAMP_MARGE;
};
BU.lampNodig = function (n) {
  const s = BU.roundStart(Math.max(n, 1)).getTime();
  for (let m = 0; m <= 60; m += 10) if (BU.isDark(s + m * 60000)) return true;
  return false;
};
BU.startSaved = function () { const s = dash.data('instellingen'); return !!BU.localStart || (s.status === 'ok' && s.data.some((x) => x.id === 'start')); };
BU.cur = function (t = BU.now()) { const st = BU.start().getTime(); return t < st ? 0 : Math.floor((t - st) / H) + 1; };
BU.roundStart = function (n) { return new Date(BU.start().getTime() + (n - 1) * H); };
BU.isDay = function (n) { const h = BU.roundStart(Math.max(n, 1)).getHours(); return h >= 8 && h <= 19; };
BU.etmaal = (n) => Math.ceil(n / 24);
BU.schemaRow = function (n) {
  const s = dash.data('schema'); const m = n <= 40 ? n : 13 + ((n - 13) % 24);
  return {status: s.status, m, row: s.status === 'ok' ? s.data.find((r) => +r.ronde === m) : null};
};
BU.keuze = function (n) { const d = dash.data('keuzes'); return d.status === 'ok' ? d.data.find((r) => +r.ronde === n) || null : null; };
BU.logRows = function () { const d = dash.data('log'); return d.status === 'ok' ? d.data.filter((r) => +r.ronde >= 1).sort((a, b) => a.ronde - b.ronde) : []; };
BU.sec = function (t) {
  if (t == null || t === '') return null; t = String(t).trim().replace(',', '.');
  if (t.includes(':')) { const p = t.split(':').map(Number); if (p.some(isNaN)) return null; return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; }
  const m = Number(t); return isNaN(m) ? null : m * 60;
};
const CAF_3U = 100;
BU.cafWindow = function (t) {
  const g = dash.data('cafeine'); if (g.status !== 'ok') return 0;
  return g.data.reduce((s, r) => { const x = new Date(r.tijd).getTime(); return s + (x > t - 3 * H && x <= t ? (+r.mg || 0) : 0); }, 0);
};
BU.cafNext = function (dose) {
  const g = dash.data('cafeine'); if (g.status !== 'ok') return null;
  const now = BU.now();
  const cands = [now].concat(g.data.map((r) => new Date(r.tijd).getTime() + 3 * H)).filter((c) => !isNaN(c) && c >= now).sort((a, b) => a - b);
  for (const c of cands) if (BU.cafWindow(c) + dose <= CAF_3U) return c;
  return null;
};
BU.cafOver = function (n, t, dose) {
  const msgs = []; const w = BU.cafWindow(t) + dose;
  if (w > CAF_3U) msgs.push('de afgesproken 100 mg per 3 uur (wordt ' + w + ' mg)');
  const g = dash.data('cafeine'); const e = BU.etmaal(Math.max(n, 1));
  const day = (g.status === 'ok' ? g.data : []).filter((r) => BU.etmaal(+r.ronde || 0) === e).reduce((s, r) => s + (+r.mg || 0), 0) + dose;
  if (day > KAF_MAX) msgs.push('de afgesproken ' + KAF_MAX + ' mg per etmaal (wordt ' + day + ' mg)');
  return msgs.length ? 'Let op: dit gaat over ' + msgs.join(' en ') + '. Alleen na overleg met de crewbaas.' : '';
};
BU.mag = function (p, n) {
  n = Math.max(n, 1); const dag = BU.isDay(n);
  if (p.verboden) return [false, p.opmerking || 'niet toegestaan'];
  if (p.soort === 'verzorging') return [true, p.overdag === 'na overleg' ? 'alleen na overleg' : ''];
  if (+p.cafeine > 0) {
    if (n <= 12) return [false, 'niet in nacht 1 (cafeïne)'];
    return [true, 'cafeïne: alleen na overleg'];
  }
  if (n < +p.vanafRonde) return [false, +p.vanafRonde === 13 ? 'vanaf dag 2' : +p.vanafRonde === 11 ? 'vast voedsel pas vanaf het ontbijt (ronde 11, 06:00)' : 'vanaf ronde ' + p.vanafRonde];
  if (dag && !p.dagOk) return [false, 'niet overdag'];
  if (!dag && !p.nachtOk) return [false, "niet 's nachts"];
  if (p.soort === 'extra') return [true, 'alleen bij water, Carb Only of kramp'];
  if (p.product === 'Noodles') return [true, 'af en toe, niet 2 rondes achter elkaar'];
  return [true, ''];
};
BU.fles = function (f) {
  f = String(f || '');
  if (/^Carb Only/.test(f)) return {k: 'CO', naam: 'Carb Only', kh: 30, na: 0};
  if (/^Water/.test(f)) return {k: 'W', naam: 'Water + 2 capsules', kh: 0, na: 500};
  return {k: 'CE', naam: 'Carb & Electrolyte', kh: 30, na: 500};
};
BU.prevGreep = function (n) {
  const l = BU.logRows().find((r) => +r.ronde === n - 1);
  if (l && l.greepWat) return l.greepWat;
  const s = BU.schemaRow(n - 1); return s.row ? s.row.greep : '';
};
const $ = (s) => document.querySelectorAll(s);
const on = (s, ev, fn) => $(s).forEach((e) => e.addEventListener(ev, fn));
const form = document.getElementById('bu-logform');
let saveT = null;
function mk(tag, cls, text, attrs) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}
function chip(bak) { const c = mk('span', 'bu-chip', 'bak ' + bak); c.style.background = BAKKLEUR[bak] || '#64748b'; return c; }
function khClass(kh) { return kh >= KH_MIN && kh <= KH_MAX ? 'bu-ok' : 'bu-wa'; }
function naClass(na) { return na >= 400 && na <= 700 ? 'bu-ok' : 'bu-wa'; }
BU.binName = function (bak) { const b = dash.data('bakken'); const r = b.status === 'ok' ? b.data.find((x) => String(x.bak) === String(bak)) : null; return r ? r.naam : ''; };
function loadBinColors() { const b = dash.data('bakken'); if (b.status === 'ok') b.data.forEach((r) => { BAKKLEUR[r.bak] = r.kleur; }); }

/* Inline SVG-iconen (geen bestanden, geen innerHTML): [tag, attributen] per onderdeel, viewBox 24x24 */
const SVGNS = 'http://www.w3.org/2000/svg';
const FACE = [['circle', {cx: 12, cy: 12, r: 9}], ['path', {d: 'M9 10h.01M15 10h.01'}]];
const BAT = [['rect', {x: 2.5, y: 7, width: 17, height: 10, rx: 2}], ['path', {d: 'M21.5 10.5v3'}]];
const barI = (x) => ['rect', {x, y: 9.5, width: 3, height: 5, rx: 0.5, fill: 'currentColor', stroke: 'none'}];
const IC = {
  maag1: FACE.concat([['path', {d: 'M8.5 16.5a4.5 4.5 0 0 1 7 0'}]]),
  maag2: FACE.concat([['path', {d: 'M9 15.5h6'}]]),
  maag3: FACE.concat([['path', {d: 'M8.5 14.5a4.5 4.5 0 0 0 7 0'}]]),
  energie1: BAT.concat([barI(5)]),
  energie2: BAT.concat([barI(5), barI(9.5)]),
  energie3: BAT.concat([barI(5), barI(9.5), barI(14)]),
  slaperig1: [['path', {d: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z'}], ['circle', {cx: 12, cy: 12, r: 3}]],
  slaperig2: [['path', {d: 'M2.5 12s3.5 6 9.5 6 9.5-6 9.5-6M2.5 12C5 9.5 8 8.5 12 8.5s7 1 9.5 3.5'}], ['path', {d: 'M9.5 12.5a2.5 2.5 0 0 0 5 0'}]],
  slaperig3: [['path', {d: 'M3 10.5s3.5 5 9 5 9-5 9-5M6.5 13.5 5 15.5M17.5 13.5l1.5 2M12 15.5V18'}], ['path', {d: 'M15 3h4l-4 4h4'}]],
  fles: [['path', {d: 'M10 2.5h4V5l2 3v11.5a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V8l2-3z'}], ['path', {d: 'M8 12.5h8'}]],
  greep: [['circle', {cx: 12, cy: 12, r: 8.5}], ['path', {d: 'M9 9.5h.01M14.5 8.5h.01M15 14h.01M10 14.5h.01M12 12h.01'}]],
  lamp: [['path', {d: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z'}]],
  koffie: [['path', {d: 'M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5v2.5M12 3.5v2.5'}]],
  waarsch: [['path', {d: 'M12 3.5 2.5 20h19z'}], ['path', {d: 'M12 10v4.5M12 17.5h.01'}]]
};
function ico(name, cls) {
  const s = document.createElementNS(SVGNS, 'svg');
  const at = {viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false'};
  for (const k in at) s.setAttribute(k, at[k]);
  if (cls) s.setAttribute('class', cls);
  for (const [t, a] of IC[name] || []) { const e = document.createElementNS(SVGNS, t); for (const k in a) e.setAttribute(k, a[k]); s.append(e); }
  return s;
}
/* Regel met icoon (lamp, cafeïne, waarschuwing); met onClick een knop */
function kLine(icon, text, cls, onClick) {
  const e = mk(onClick ? 'button' : 'p', 'bu-kline' + (cls ? ' ' + cls : '') + (onClick ? ' btn' : ''), null, onClick ? {type: 'button'} : null);
  if (icon) e.append(ico(icon));
  e.append(mk('span', null, text));
  if (onClick) e.addEventListener('click', onClick);
  return e;
}
/* Aftellen als tekst: "3 d 4 u", "2 u 15 min" of "45:12" */
BU.aftelTekst = function (ms) {
  if (ms >= 86400000) return Math.floor(ms / 86400000) + ' d ' + Math.floor((ms % 86400000) / 3600000) + ' u';
  if (ms >= 6000000) return Math.floor(ms / 3600000) + ' u ' + Math.floor((ms % 3600000) / 60000) + ' min';
  return mmss(ms);
};

/* ---------- Bovenbalk ---------- */
function redrawAll() { ['geven', 'pop', 'alternatieven', 'zoeker', 'lamp-info', 'loc-info', 'caf', 'ruiltabel', 'schema', 'proto-timer', 'nu-sub', 'klaar', 'snel', 'bijsturen', 'bijsturen-alle', 'logtabel', 'loper'].forEach((d) => dash.draw(d)); syncPage(); }
dash.draw('nu-ronde', {
  mount(el) {
    const tick = () => {
      const n = BU.cur();
      const t = n >= 1 ? String(n) : '–';
      if (el.textContent !== t) el.textContent = t;
      if (n !== BU.lastRound) { const first = BU.lastRound === null; BU.lastRound = n; BU.offset = 0; if (!first) { BU.formLoaded = false; redrawAll(); if (n >= 1 && BU.showPop) BU.showPop(); } }
    };
    tick(); return setInterval(tick, 1000);
  },
  update(el) { const n = BU.cur(); el.textContent = n >= 1 ? String(n) : '–'; },
  unmount(el, t) { clearInterval(t); }
});
dash.draw('nu-klok', {
  mount(el) { const tick = () => { const d = new Date(BU.now()); el.textContent = hm(d) + ':' + pad(d.getSeconds()); }; tick(); return setInterval(tick, 1000); },
  unmount(el, t) { clearInterval(t); }
});
dash.draw('nu-aftel', {
  mount(el) {
    const tv = mk('span', 'bu-aftel-t'), lv = mk('small', 'bu-aftel-l');
    el.replaceChildren(lv, tv);
    const tick = () => { const n = BU.cur(); const nextD = BU.roundStart(n + 1); const ms = nextD.getTime() - BU.now();
      const t = BU.aftelTekst(ms);
      const l = 'start R' + (n + 1) + ' · ' + hm(nextD);
      if (tv.textContent !== t) tv.textContent = t;
      const lang = t.length > 5 ? '1' : '';
      if ((el.dataset.lang || '') !== lang) el.dataset.lang = lang;
      if (lv.textContent !== l) lv.textContent = l;
      const fase = ms <= 3 * 60000 ? '3' : ms <= 5 * 60000 ? '5' : '';
      if ((el.dataset.fase || '') !== fase) el.dataset.fase = fase;
      /* Voortgangsbalk: hoeveel van het huidige uur is verstreken */
      const bar = document.getElementById('bu-hbar');
      if (bar) { const p = n >= 1 ? Math.min(100, Math.max(0, 100 - ms / H * 100)) : 0; bar.style.width = p.toFixed(1) + '%'; const c = fase ? 'f' + fase : ''; if (bar.className !== c) bar.className = c; }
    };
    tick(); return setInterval(tick, 500);
  },
  unmount(el, t) { clearInterval(t); }
});
dash.draw('nu-sub', (el) => {
  const st = BU.start(); const n = BU.cur(); const nn = Math.max(n, 1);
  const fase = n === 0 ? 'nog niet gestart' : (n <= 12 ? 'nacht 1 (tot het ontbijt in ronde 11 alleen vloeibaar en gels)' : (BU.isDay(nn) ? 'overdag' : "'s nachts, nacht " + BU.etmaal(nn)));
  el.textContent = 'Start ronde 1: ' + DAGEN[st.getDay()] + ' ' + dmy(st) + ' ' + hm(st) + (BU.startSaved() ? '' : ' (standaard, nog niet opgeslagen)') + ' · ' + fase;
});
/* Alarmvolume per toestel (localStorage 'bu-volume', niet in de gedeelde db).
   Hard = het oude niveau, Normaal ≈ 50%, Zacht ≈ 20%. Trillen en knipperen veranderen niet. */
const VOLUMES = {zacht: 0.2, normaal: 0.5, hard: 1};
BU.volume = function () { let v = null; try { v = localStorage.getItem('bu-volume'); } catch (e) {} return VOLUMES[v] ? v : 'normaal'; };
BU.gain = () => VOLUMES[BU.volume()];
/* Eén toon: kort aanzetten, vasthouden, kort uitfaden (geen klik) */
function toon(t, f, top) {
  const o = BU.ac.createOscillator(), g = BU.ac.createGain();
  o.type = 'square'; o.frequency.value = f; o.connect(g); g.connect(BU.ac.destination);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(top, t + 0.01); g.gain.setValueAtTime(top, t + 0.2); g.gain.linearRampToValueAtTime(0, t + 0.22);
  o.start(t); o.stop(t + 0.24);
}
function beep(times) {
  if (!BU.sound) return;
  try { navigator.vibrate && navigator.vibrate(times >= 3 ? [400, 150, 400, 150, 400] : [400, 150, 400]); } catch (e) {}
  if (!BU.ac) return;
  const top = BU.gain();
  let t = BU.ac.currentTime + 0.05;
  for (let i = 0; i < times; i++) {
    for (const f of [2600, 2000]) { toon(t, f, top); t += 0.25; }
    t += 0.1;
  }
}
/* Scherm kort laten knipperen (overlay #bu-flash), als trillen niet kan (iPhone) */
BU.flash = function (kleur) {
  $('#bu-flash').forEach((f) => {
    f.style.setProperty('--flash', kleur || '#fbbf24');
    f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
    clearTimeout(BU.flashT); BU.flashT = setTimeout(() => f.classList.remove('on'), 4000);
  });
};
BU.kanTrillen = () => typeof navigator.vibrate === 'function';
/* Alarm = piep (+ trillen) en, zonder trillen, knipperen. Alleen als geluid aan staat. */
function alarm(times, kleur) {
  beep(times);
  if (BU.sound && !BU.kanTrillen()) BU.flash(kleur);
}
BU.alarm = alarm;
dash.draw('nu-alert', {
  mount(el) {
    const tick = () => {
      const n = BU.cur(); const rem = BU.roundStart(n + 1).getTime() - BU.now(); const nx = n + 1;
      let cls = '', txt = '';
      if (rem <= 3 * 60000) { cls = 'a3'; txt = '3 MINUTEN: opstaan, balans checken, naar het startvak (ronde ' + nx + ')'; }
      else if (rem <= 5 * 60000) { cls = 'a5'; txt = '5 MINUTEN tot de start van ronde ' + nx; }
      else if (n >= 1 && BU.now() - BU.roundStart(n).getTime() < 30000) { cls = 'a0'; txt = 'Ronde ' + n + ' is gestart'; }
      if (el.className !== 'bu-alert ' + cls) el.className = 'bu-alert ' + cls;
      if (el.textContent !== txt) el.textContent = txt;
      if (cls === 'a5' || cls === 'a3') { const key = nx + cls; if (!BU.alerted[key]) { BU.alerted[key] = 1; alarm(cls === 'a3' ? 6 : 2, cls === 'a3' ? '#f87171' : '#fbbf24'); } }
    };
    tick(); return setInterval(tick, 500);
  },
  unmount(el, t) { clearInterval(t); }
});

/* ---------- Deze ronde geven ---------- */
function giveCard(n, label, isNext, opt) {
  const geef = !(opt && opt.geef === false);
  const c = mk('div', 'bu-gc' + (isNext ? ' next' : ''));
  const s = BU.schemaRow(n);
  c.append(mk('div', 'lbl', label + ' · ronde ' + n + ' · start ' + hm(BU.roundStart(n)) + ' · ' + (BU.isDay(n) ? 'overdag' : "'s nachts")));
  if (s.status !== 'ok' || !s.row) { c.append(mk('div', 'what', s.status === 'error' ? 'Schema kon niet laden' : '—')); return c; }
  const r = s.row, w = 'ronde=' + s.m;
  const k = BU.keuze(n);
  if (k) {
    const kw = 'ronde=' + n;
    const f2 = mk('div', 'what'); f2.append(mk('span', null, k.fles || r.fles)); c.append(f2);
    const g2 = mk('div'); g2.style.fontSize = '18px'; if (k.bak) g2.append(chip(k.bak));
    g2.append(mk('span', null, k.greep, {'data-source': 'keuzes', 'data-field': 'greep', 'data-where': kw}), mk('span', 'bu-kchip', 'gekozen'));
    c.append(g2);
    if (k.kh != null) {
      const nm = mk('div', 'nums');
      const a2 = mk('span'); a2.append(mk('b', khClass(+k.kh), String(k.kh), {'data-source': 'keuzes', 'data-field': 'kh', 'data-where': kw}), document.createTextNode(' g KH'));
      const b2 = mk('span'); b2.append(mk('b', naClass(+k.na), String(k.na), {'data-source': 'keuzes', 'data-field': 'na', 'data-where': kw}), document.createTextNode(' mg Na'));
      nm.append(a2, b2); c.append(nm);
    }
    if (+k.cafeine > 0) { const cw = BU.cafOver(n, Math.max(BU.now(), BU.roundStart(n).getTime()), +k.cafeine); if (cw) c.append(mk('p', 'bu-cafwarn', cw)); }
    const back = mk('button', 'bu-btn bu-terug', '↩ Toch het schema: ' + r.fles + ' + ' + r.greep, {type: 'button'});
    back.addEventListener('click', () => BU.del('data/crew/keuze/r' + pad(n, 3)));
    if (isNext && geef) c.append(BU.geefKnoppen(k.greep, k.fles || r.fles, +k.cafeine || 0));
    c.append(back);
    if (isNext) c.append(BU.andersKnop());
    return c;
  }
  const f = mk('div', 'what'); f.append(mk('span', null, r.fles, {'data-source': 'schema', 'data-field': 'fles', 'data-where': w})); c.append(f);
  const g = mk('div'); g.style.fontSize = '18px';
  if (r.bak) g.append(chip(r.bak));
  g.append(mk('span', null, r.greep, {'data-source': 'schema', 'data-field': 'greep', 'data-where': w})); c.append(g);
  if (r.kies) {
    c.append(mk('p', 'bu-wa', 'Ontbijt naar keuze: vraag wat de loper wil en kies uit de lijst.'));
    if (r.opmerking) c.append(mk('p', 'bu-muted', r.opmerking));
    if (isNext) {
      const kb = mk('button', 'bu-btn pri bu-geef', 'Kies ontbijt', {type: 'button'});
      kb.addEventListener('click', () => BU.naarZoeken());
      c.append(kb);
    }
    return c;
  }
  const nums = mk('div', 'nums');
  const a = mk('span'); a.append(mk('b', khClass(+r.kh), String(r.kh), {'data-source': 'schema', 'data-field': 'kh', 'data-where': w}), document.createTextNode(' g KH'));
  const b = mk('span'); b.append(mk('b', naClass(+r.na), String(r.na), {'data-source': 'schema', 'data-field': 'na', 'data-where': w}), document.createTextNode(' mg Na'));
  nums.append(a, b); c.append(nums);
  if (r.opmerking) c.append(mk('p', 'bu-muted', r.opmerking));
  if (s.m !== n) c.append(mk('p', 'bu-muted', 'Patroon van ronde ' + s.m));
  if (n <= 10) c.append(mk('p', 'bu-muted', 'Tot het ontbijt (ronde 11, 06:00): alleen vloeibaar, gels en knijpfruit.'));
  if (isNext) {
    if (geef) c.append(BU.geefKnoppen(r.greep === 'Niets' ? '' : r.greep, r.fles, 0));
    c.append(BU.andersKnop());
  }
  return c;
}
BU.geefKnoppen = function (greep, fles, caf) {
  const s = mk('div', 'bu-choices');
  const cur = Math.max(BU.cur(), 1); const lr = BU.logRows().find((x) => +x.ronde === cur);
  const sel = lr && (lr.greepWat || '') === (greep || '') ? lr.greepWaar : '';
  for (const [waar, lab] of [['in de tent', 'Gegeten in de tent'], ['mee de ronde in', 'Mee de ronde in']]) {
    const on = sel === waar;
    const b = mk('button', 'bu-btn bu-choice' + (on ? ' sel' : ''), (on ? '✓ ' : '') + lab, {type: 'button', 'aria-pressed': String(on)});
    b.addEventListener('click', () => BU.geef(greep, fles, caf, waar));
    s.append(b);
  }
  return s;
};
/* Naar Voeding › Zoeken (zoeker), of naar een kaart daar (bv. 'cafeine') */
BU.naarZoeken = function (anker) {
  BU.closeOv && BU.ovStack && BU.ovStack.slice().forEach((id) => { if (id !== 'bu-logsheet') BU.closeOv(id); });
  openTab('tab-voeding'); openSeg('zoeken');
  const t = anker && document.getElementById(anker);
  if (t) t.scrollIntoView({block: 'start'}); else window.scrollTo({top: 0});
};
BU.andersKnop = function () {
  const kb = mk('button', 'bu-linkbtn', 'Iets anders kiezen ›', {type: 'button'});
  kb.addEventListener('click', () => BU.naarZoeken());
  return kb;
};
BU.base = function () { return Math.max(BU.cur(), 1) + BU.offset; };
/* Voeding › Schema: één ronde bekijken, standaard de volgende start; bladeren met BU.offset */
BU.kijkRonde = function () { return Math.max(1, BU.cur() + 1 + BU.offset); };
dash.draw('geven', (el) => {
  loadBinColors();
  const m = BU.kijkRonde(), nx = BU.cur() + 1;
  el.replaceChildren(giveCard(m, m === nx ? 'Volgende start' : (m === BU.cur() ? 'Nu onderweg' : (m < BU.cur() ? 'Geweest' : 'Later')), m === nx, {geef: false}));
});
dash.draw('alternatieven', (el) => {
  loadBinColors();
  const pr = dash.data('producten');
  if (pr.status !== 'ok') { el.textContent = pr.status === 'error' ? 'Producten konden niet laden.' : '—'; return; }
  const n = Math.max(1, BU.cur() + 1); const s = BU.schemaRow(n);
  if (!s.row) { el.textContent = '—'; return; }
  const f = BU.fles(s.row.fles); const prev = BU.prevGreep(n);
  let list = pr.data.filter((p) => p.soort === 'greep');
  if (f.k === 'CO') list = list.filter((p) => p.product === 'Zoute pepsels' || p.product === 'Noodles');
  else if (f.k === 'W') list = list.filter((p) => p.bak === '2' || p.bak === '3');
  else list = list.filter((p) => ['2', '3', '5', '6'].includes(String(p.bak)) && (+p.na) * (+p.perGreep || 1) <= 150);
  const out = [];
  for (const p of list) {
    let [ok, why] = BU.mag(p, n);
    if (p.product === 'Noodles' && /noodle/i.test(prev)) ok = false;
    if (!ok || s.row.greep.toLowerCase().includes(p.product.toLowerCase())) continue;
    const q = +p.perGreep || 1;
    out.push({p, why, q, kh: f.kh + (+p.kh) * q, na: f.na + (+p.na) * q});
  }
  out.sort((a, b) => Math.abs(a.kh - 55) - Math.abs(b.kh - 55));
  const box = mk('div');
  box.append(mk('p', null, 'Ronde ' + n + ' · fles: ' + f.naam + (f.k === 'W' ? ' (kies 2 grepen)' : '')));
  if (!out.length) box.append(mk('p', 'bu-muted', 'Geen alternatieven die nu mogen.'));
  for (const o of out) {
    const row = mk('div', 'bu-alt');
    const l = mk('span'); if (o.p.bak) l.append(chip(o.p.bak));
    l.append(mk('span', null, (o.q > 1 ? o.q + ' × ' : '') + o.p.product));
    if (o.why) l.append(mk('span', 'bu-muted', ' · ' + o.why));
    const r = mk('span'); r.append(mk('b', khClass(o.kh), o.kh + ' g'), document.createTextNode(' · '), mk('span', naClass(o.na), o.na + ' mg'));
    const gb = mk('button', 'bu-btn bu-geef', 'Geef dit', {type: 'button'});
    gb.addEventListener('click', () => BU.geef((o.q > 1 ? o.q + ' × ' : '') + o.p.product, f.naam));
    r.append(gb);
    row.append(l, r); box.append(row);
  }
  if (f.k === 'CO') box.append(mk('p', 'bu-muted', 'Of: Carb Only + 2 capsules + een greep uit bak 2 of 3.'));
  box.append(mk('p', 'bu-muted', 'Totalen zijn fles plus greep (KH g · Na mg), uit de ruiltabel.'));
  const zk = BU.andersKnop(); zk.textContent = 'Zoeken op smaak, vorm of warm/koud ›'; box.append(zk);
  el.replaceChildren(box);
});

dash.draw('lamp-info', (el) => {
  const n = BU.cur() + 1; const rs = BU.roundStart(n); const l = BU.loc(); const s = BU.sun(rs, l.lat, l.lon);
  el.textContent = isNaN(s.set) ? '' : (BU.lampNodig(n) ? 'nodig · ' : 'niet nodig · ') + 'ronde ' + n + ' start ' + hm(rs) + ' · zon op ' + hm(s.rise) + ', onder ' + hm(s.set);
});
dash.draw('loc-info', (el) => {
  const l = BU.loc(); const st = BU.start(); const s = BU.sun(st, l.lat, l.lon);
  el.textContent = 'Locatie: ' + l.lat.toFixed(4) + ', ' + l.lon.toFixed(4) + (BU.localLoc ? '' : ' (Molecaten Park Landgoed Ginkelduin, Leersum)') +
    (isNaN(s.set) ? '' : ' · op ' + dmy(st) + ' zon op ' + hm(s.rise) + ', onder ' + hm(s.set)) + '. Lamp mee als een deel van de ronde tussen 1 uur voor zonsondergang en 1 uur na zonsopkomst valt.';
});

/* ---------- Zoeker: trek in ---------- */
BU.zoek = {smaak: '', vorm: '', temp: ''};
dash.draw('zoeker', (el) => {
  loadBinColors();
  const pr = dash.data('producten');
  if (pr.status !== 'ok') { el.textContent = pr.status === 'error' ? 'Producten konden niet laden.' : '—'; return; }
  const n = Math.max(1, BU.cur() + 1); const Z = BU.zoek; const prev = BU.prevGreep(n);
  const out = [];
  for (const p of pr.data) {
    const cola = p.soort === 'fles' && +p.cafeine > 0;
    if (p.soort !== 'greep' && p.soort !== 'cafeine' && !cola) continue;
    if (Z.smaak && p.smaak !== Z.smaak) continue;
    if (Z.vorm && p.vorm !== Z.vorm) continue;
    if (Z.temp && p.temperatuur !== Z.temp) continue;
    let [ok, why] = BU.mag(p, n);
    if (ok && p.product === 'Noodles' && /noodle/i.test(prev)) { ok = false; why = 'vorige ronde ook noodles'; }
    const q = +p.perGreep || 1; const gkh = (+p.kh) * q; const gna = (+p.na) * q;
    if (+p.cafeine > 0) {
      const isCola = /cola/i.test(p.product);
      out.push({p, ok, warn: ok ? BU.cafOver(n, BU.roundStart(n).getTime(), +p.cafeine) : '', why: ok ? (isCola ? 'cola in de tent drinken, mee de ronde in: water + 2 capsules (alleen natrium) · ' : 'extra naast fles + greep · ') + p.cafeine + ' mg cafeïne · alleen na overleg' : why,
        label: isCola ? 'Cola 500 ml in de tent + water met 2 capsules mee' : 'Extra: ' + p.product + ' (' + p.portie + ')', kh: gkh, na: gna + (isCola ? 500 : 0), extra: !isCola,
        gg: isCola ? 'Cola 500 ml (in de tent)' : p.product + ' (extra)', gf: isCola ? 'Water + 2 capsules' : null});
      continue;
    }
    const f = (String(p.bak) === '4' || gna > 300) ? {naam: 'Carb Only', kh: 30, na: 0} : {naam: 'Carb & Electrolyte', kh: 30, na: 500};
    if (+p.cafeine > 0 && ok) why = 'alleen na overleg, telt mee bij de cafeïneteller';
    out.push({p, ok, why, f, q, kh: f.kh + gkh, na: f.na + gna, gg: (q > 1 ? q + ' × ' : '') + p.product, gf: f.naam});
  }
  const score = (o) => Math.abs(o.kh - 55) + Math.abs(o.na - 500) / 50;
  out.sort((a, b) => score(a) - score(b));
  const KH_HARD = 75, NA_HARD = 1000;
  const yes = out.filter((o) => o.ok && (o.extra || (o.kh <= KH_HARD && o.na <= NA_HARD))), no = [];
  const box = mk('div');
  box.append(mk('p', null, 'Ronde ' + n + ' · start ' + hm(BU.roundStart(n)) + ' · ' + (BU.isDay(n) ? 'overdag' : "'s nachts")));
  const row = (o) => {
    const r = mk('div', 'bu-combo' + (o.warn ? ' warn' : ''));
    const l = mk('div');
    const w = mk('div', 'c-what');
    if (o.label) w.append(chip(o.p.bak), mk('span', null, o.label));
    else { w.append(document.createTextNode(o.f.naam + ' + ')); if (o.p.bak) w.append(chip(o.p.bak)); w.append(mk('span', null, (o.q > 1 ? o.q + ' × ' : '') + o.p.product)); }
    l.append(w);
    if (!o.ok) l.append(mk('div', 'bu-ba', 'Mag nu niet: ' + o.why));
    if (o.warn) l.append(mk('div', 'bu-cafwarn', o.warn));
    const sub = [o.label ? '' : o.p.portie, o.ok ? o.why : '', o.label ? '' : o.p.opmerking].filter(Boolean).join(' · ');
    if (sub) l.append(mk('div', 'bu-muted', sub));
    const rn = mk('div', 'c-num');
    if (o.extra) rn.append(mk('b', o.ok ? null : 'bu-muted', '+' + o.kh + ' g KH'));
    else { rn.append(mk('b', o.ok ? khClass(o.kh) : 'bu-muted', o.kh + ' g KH')); rn.append(mk('div', o.ok ? naClass(o.na) : 'bu-muted', o.na + ' mg Na')); }
    if (o.ok) {
      const gb = mk('button', 'bu-btn ' + (o.warn ? 'warn' : 'pri') + ' bu-geef', 'Kies voor ronde ' + n, {type: 'button'});
      gb.addEventListener('click', () => BU.kies(n, o));
      rn.append(gb);
    }
    r.append(l, rn); return r;
  };
  if (!yes.length) box.append(mk('p', 'bu-muted', 'Niets dat deze ronde mag met deze keuze. Probeer een andere smaak, vorm of temperatuur.'));
  const MAX = 4, toon = BU.zoekAlles ? yes : yes.slice(0, MAX);
  toon.forEach((o) => box.append(row(o)));
  if (yes.length > MAX) {
    const mb = mk('button', 'bu-btn ghost bu-block', BU.zoekAlles ? 'Toon minder' : 'Toon alle ' + yes.length + ' combinaties', {type: 'button'});
    mb.addEventListener('click', () => { BU.zoekAlles = !BU.zoekAlles; dash.draw('zoeker'); });
    box.append(mb);
  }
  if (no.length) {
    box.append(mk('h3', 'bu-zk-noh', 'Past bij de keuze, maar mag nu niet'));
    no.forEach((o) => box.append(row(o)));
  }
  const uit = mk('details', 'bu-more'); uit.append(mk('summary', null, 'Hoe wordt dit gekozen?'));
  uit.append(mk('p', 'bu-muted', 'Fles: Carb & Electrolyte bij een greep met weinig zout, Carb Only bij een zoute greep (bak 4 of meer dan 300 mg natrium). Totalen zijn fles plus greep; groen = binnen 50-60 g KH en 400-700 mg natrium. Alleen wat deze ronde mag staat erin: niet toegestaan door ronde, dag/nacht of meer dan 75 g KH of 1000 mg natrium wordt niet getoond.'));
  box.append(uit);
  el.replaceChildren(box);
});

/* ---------- Statistieken ---------- */
dash.calc('stats', {
  inputs: ['log', 'cafeine'], title: 'Statistieken',
  description: 'Uit de rondelog: rondetijden, buffer tot de volgende start (60 min min rondetijd), afstand (6,706 km per ronde), fles/greep op, plas, poep, cafeïne en gemiddelde status.',
  fn: (log, cafeine) => {
    const sec = (t) => { if (t == null || t === '') return null; const s = String(t).trim(); if (s.includes(':')) { const p = s.split(':').map(Number); return p.some(isNaN) ? null : p[0] * 60 + p[1]; } const m = Number(s.replace(',', '.')); return isNaN(m) ? null : m * 60; };
    const fmt = (s) => s == null ? '—' : Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
    const avg = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
    const r1 = (v) => v == null ? '—' : Math.round(v * 10) / 10;
    const rows = log.filter((r) => +r.ronde >= 1).sort((a, b) => a.ronde - b.ronde);
    const t = rows.map((r) => ({r: +r.ronde, s: sec(r.rondetijd)})).filter((x) => x.s != null);
    const snel = t.length ? t.reduce((a, b) => (b.s < a.s ? b : a)) : null;
    const traag = t.length ? t.reduce((a, b) => (b.s > a.s ? b : a)) : null;
    const gem = avg(t.map((x) => x.s));
    const cnt = (v) => (v === '3+' ? 3 : v === 'ja' ? 1 : Number(v) || 0);
    const pct = (k) => { const v = rows.filter((r) => r[k]); return v.length ? Math.round(100 * v.filter((r) => r[k] === '✓').length / v.length) : '—'; };
    const num = (k) => r1(avg(rows.map((r) => r[k]).filter((v) => v != null && v !== '').map(Number)));
    return [{
      rondes: t.length, afstandKm: Math.round(t.length * 6.706 * 10) / 10,
      snelsteTijd: fmt(snel && snel.s), snelsteRonde: snel ? snel.r : '—',
      traagsteTijd: fmt(traag && traag.s), traagsteRonde: traag ? traag.r : '—',
      gemTijd: fmt(gem), gemLaatste3: fmt(avg(t.slice(-3).map((x) => x.s))),
      kleinsteBuffer: fmt(traag && 3600 - traag.s), gemBuffer: fmt(gem == null ? null : 3600 - gem),
      flesOp: pct('fles'), greepOp: pct('greep'),
      plasKeer: rows.reduce((a, r) => a + cnt(r.plas), 0), poepKeer: rows.reduce((a, r) => a + cnt(r.poep), 0),
      cafTotaal: cafeine.reduce((a, r) => a + (+r.mg || 0), 0),
      maagGem: num('maag'), energieGem: num('energie'), slaperigGem: num('slaperig')
    }];
  }
});
/* Op een verborgen tab hebben grafieken geen breedte: opnieuw tekenen als Rondes open gaat of het scherm draait */
function tekenGrafieken() { dash.draw('grafiek-tijd'); dash.draw('grafiek-score'); }
dash.draw('stat', (el) => {
  const d = dash.data('stats');
  if (d.status === 'error') { el.textContent = '!'; return; }
  const row = d.status === 'ok' && Array.isArray(d.data) ? d.data[0] : null;
  const v = row ? row[el.dataset.field] : null;
  el.textContent = v == null || v === '' ? '—' : typeof v === 'number' ? v.toLocaleString('nl-NL') : String(v);
});

/* ---------- Klaarzet-pop-up ---------- */
dash.draw('pop', (el) => {
  loadBinColors();
  const n = BU.cur() + 1;
  const box = mk('div');
  box.append(giveCard(n, 'Klaarzetten', false, {geef: false}));
  if (BU.lampNodig(n)) box.append(kLine('lamp', 'Lamp mee: hoofdlamp en heuplamp', 'lamp'));
  BU.signalen().slice(0, 2).forEach(([c, title, tips]) => box.append(mk('p', 'bu-pop-line warn' + (c === 'bad' ? ' bad' : ''), title + (tips[0] ? ': ' + tips[0] : ''))));
  el.replaceChildren(box);
});

/* ---------- Trends: pure functie, geen DOM ----------
   BU.trends(rows, {sim}) vergelijkt per meetwaarde het gemiddelde van de laatste k gelogde rondes
   (met die waarde) met de k rondes daarvoor: n >= 4, k = min(3, floor(n/2)).
   Geeft [{key, naam, cls, titel, kort, van, naar, verschil, drempel, k, n, rondesVan, rondesNaar}]. */
const opWaarde = (v) => (v === '✓' ? 1 : v === '½' ? 0.5 : v === '✗' ? 0 : null);
const schaal13 = (k) => (r) => { const v = r[k]; if (v == null || v === '') return null; const x = Number(v); return x >= 1 && x <= 3 ? x : null; };
const ml10 = (v) => String(Math.round(v / 10) * 10);
BU.TRENDS = [
  {key: 'tijd', naam: 'Rondetijd loopt op', richting: 1, drempel: 60,
    get: (r) => { const s = BU.sec(r.rondetijd); return s != null && s > 0 && s <= 3600 ? s : null; },
    kort: (a, b, d) => mmss(a * 1000) + ' → ' + mmss(b * 1000) + ' (+' + mmss(d * 1000) + ')'},
  {key: 'drink', naam: 'Drinkt minder', richting: -1, drempel: 100,
    get: (r) => { const o = opWaarde(r.fles); return o == null ? null : o * 500; },
    kort: (a, b) => ml10(a) + ' → ' + ml10(b) + ' ml per ronde'},
  {key: 'eet', naam: 'Eet minder', richting: -1, drempel: 20,
    get: (r) => { const o = opWaarde(r.greep); return o == null ? null : o * 100; },
    kort: (a, b) => Math.round(a) + '% → ' + Math.round(b) + '% van de greep op'},
  {key: 'maag', naam: 'Maag slechter', richting: -1, drempel: 2 / 3, get: schaal13('maag'), kort: (a, b) => komma(a) + ' → ' + komma(b)},
  {key: 'energie', naam: 'Energie zakt', richting: -1, drempel: 2 / 3, get: schaal13('energie'), kort: (a, b) => komma(a) + ' → ' + komma(b)},
  {key: 'slaperig', naam: 'Slaperiger', richting: 1, drempel: 2 / 3, get: schaal13('slaperig'), kort: (a, b) => komma(a) + ' → ' + komma(b)}
];
BU.trends = function (rows, opt) {
  const sim = !!(opt && opt.sim);
  const rs = (rows || []).filter((r) => r && +r.ronde >= 1 && telt(r, sim)).slice().sort((a, b) => a.ronde - b.ronde);
  const avg = (a) => a.reduce((s, p) => s + p.v, 0) / a.length;
  const out = [];
  for (const m of BU.TRENDS) {
    const pts = rs.map((r) => ({r: +r.ronde, v: m.get(r)})).filter((p) => p.v != null);
    const n = pts.length; if (n < 4) continue;
    const k = Math.min(3, Math.floor(n / 2));
    const na = pts.slice(-k), vo = pts.slice(-2 * k, -k);
    const van = avg(vo), naar = avg(na), d = naar - van;
    if (d * m.richting < m.drempel - 1e-9) continue;
    /* Rood: rondetijd met minder dan 5 min over, of de andere waarden 2x de drempel slechter */
    const rood = m.key === 'tijd' ? naar > 55 * 60 : d * m.richting >= 2 * m.drempel - 1e-9;
    const kort = m.kort(van, naar, d);
    out.push({key: m.key, naam: m.naam, cls: rood ? 'bad' : '', titel: m.naam + ': ' + kort, kort, van, naar, verschil: d, drempel: m.drempel, k, n,
      rondesVan: vo.map((p) => p.r), rondesNaar: na.map((p) => p.r)});
  }
  return out;
};

/* ---------- Bijsturen ----------
   Elk signaal: [cls, titel, tips, meta]. cls '' = oranje, 'bad' = rood. meta = {key, ernst, trend?}.
   Gesorteerd: ernstigste eerst (rode vlag 3, rood 2, oranje 1), daarbinnen in vaste volgorde. */
BU.signalen = function () {
  const rows = BU.logRows().filter((r) => telt(r, BU.sim)); const w = [];
  let pos = 0;
  const add = (c, title, tips, key, ernst) => { w.push([c, title, tips, {key: key || '', ernst: ernst || (c === 'bad' ? 2 : 1), pos: pos++}]); };
  const bad = (v) => v === '½' || v === '✗';
  const T = {
    drink: ['Kleine slokjes, vaker: laat de loper in de tent al een paar slokken nemen.', 'Wissel smaak of temperatuur: Carb Only + handje pepsels, of 2 capsules in gewoon water. \'s Nachts helpt warme bouillon.', 'Vraag of de maag het probleem is (misselijk, maag). Is de maag goed, dan is het vaak smaakmoeheid: wissel af.', 'Was de greep ook niet op? Dan mist de loper koolhydraten: geef een gel (Upfront of Dextro) die makkelijk gaat.'],
    eat: ['Ga naar zacht of vloeibaar: knijpfruit, Upfront Gel, Dextro tabletjes, chocomelk (vanaf dag 2) of bouillon.', 'Liever een halve greep die op gaat dan een hele die blijft liggen.', 'Laat de loper kiezen bij "Wat wil de loper de volgende ronde eten".', 'Staat zoet tegen? Overdag helpt vaak iets hartigs: Tuc, krieltjes of noodles.'],
    tijd: ['Check of fles en greep de laatste rondes op waren: te weinig koolhydraten is de meest voorkomende oorzaak. Geef deze ronde een extra gel.', 'Vraag naar energie, slaap, pijn en warm/koud; check lagen en voeten.', 'Houd het basecamp kort en rustig, zodat er tijd overblijft om te zitten.'],
    maag: ['1 tot 2 rondes geen vast voedsel: alleen kleine slokjes en eventueel een gel.', 'Niets vets of zwaars: geen Mars, Snickers, pindakaas, stroopwafel of noodles.', 'Probeer warme bouillon of een paar zoute pepsels.', 'Herhaald overgeven is een rode vlag: de crewbaas beslist.'],
    misselijk: ['Kleine slokjes, geen vast voedsel tot het zakt. Bouillon of een paar pepsels proberen.', 'De eerste minuten van de ronde rustig laten lopen.', 'Zoet en vet even overslaan: geen chocomelk, Mars of pindakaas.'],
    kramp: ['Natrium: geef 1 extra capsule, een handje zoute pepsels of bouillon.', 'Check of de fles de afgelopen rondes op was.', 'Rustig rekken en de spier warm houden.'],
    slaap: ['Praat met de loper, frisse lucht en licht in de tent.', 'Cafeïne kan helpen (gel of cola in de tent): niet in nacht 1, alleen na overleg en kijk naar de teller.', 'Onbedoeld in slaap vallen of verwarring is een rode vlag.'],
    helder: ['Nieuwe verwarring is een rode vlag: stoppen, EHBO of wedstrijdleiding erbij, de crewbaas beslist.'],
    koud: ['Extra laag aan, droge kleding als de loper nat is.', 'Warm drinken of eten: bouillon, krieltjes of noodles (overdag).'],
    warm: ['Een laag uit, koel water over nek en polsen.', 'Extra vocht: een halve fles extra in de tent.'],
    dorst: ['Laat de loper in de tent extra drinken en geef een volle fles mee.', 'Check natrium: Carb & Electrolyte of capsules in de fles.'],
    plas: ['Extra drinken: een halve fles extra in de tent.', 'Check natrium: zat er elektrolyt of capsules in de fles? Zo niet, geef 2 capsules.', 'Veel gedronken en toch niet geplast, met opgezwollen handen, hoofdpijn of verwardheid? Rode vlag: EHBO inschakelen.'],
    donker: ['Meer drinken: een halve fles extra in de tent en een volle fles mee.', 'Blijft de plas donker of wordt hij bruin? Overleg met EHBO.'],
    energie: ['Waren fles en greep de laatste rondes op? Geef deze ronde een extra gel (Upfront, PF 30 of Dextro).', 'Overdag na overleg: cafeïne (gel of cola in de tent), kijk naar de teller.']
  };
  /* Fles en greep: de laatste 2 rondes waarin het is ingevuld, allebei niet op */
  const fl = rows.filter((r) => r.fles).slice(-2);
  if (fl.length === 2 && fl.every((r) => bad(r.fles))) add('', 'Drinken: 2 rondes niet op (ronde ' + fl[0].ronde + ' ' + fl[0].fles + ', ronde ' + fl[1].ronde + ' ' + fl[1].fles + ')', T.drink, 'drink');
  const gr = rows.filter((r) => r.greep).slice(-2);
  if (gr.length === 2 && gr.every((r) => bad(r.greep))) add('', 'Eten: 2 rondes niet op (ronde ' + gr[0].ronde + ' ' + gr[0].greep + ', ronde ' + gr[1].ronde + ' ' + gr[1].greep + ')', T.eat, 'eet');
  const trendPos = pos++; /* trends (o.a. rondetijd) komen hier in de volgorde */
  const l = rows[rows.length - 1];
  if (l && l.helder === 'nee') add('bad', 'Niet helder in ronde ' + l.ronde, T.helder, 'helder', 3);
  if (l && +l.maag === 1) add('bad', 'Maag slecht in ronde ' + l.ronde + ' (1 van 3)', T.maag, 'maag');
  if (l && (l.misselijk === 'beetje' || l.misselijk === 'erg')) add(l.misselijk === 'erg' ? 'bad' : '', 'Misselijk (' + l.misselijk + ') in ronde ' + l.ronde, T.misselijk, 'misselijk');
  if (l && l.kramp === 'ja') add('', 'Kramp in ronde ' + l.ronde, T.kramp, 'kramp');
  if (l && +l.slaperig >= 3) add('bad', 'Erg slaperig in ronde ' + l.ronde + ' (3 van 3)', T.slaap, 'slaperig');
  if (l && l.temp === 'koud') add('', 'Loper heeft het koud (ronde ' + l.ronde + ')', T.koud, 'temp');
  if (l && l.temp === 'warm') add('', 'Loper heeft het warm (ronde ' + l.ronde + ')', T.warm, 'temp');
  if (l && l.dorst === 'ja') add('', 'Dorst in ronde ' + l.ronde, T.dorst, 'dorst');
  /* Plassen weggebleven: de laatste 3 rondes waarin plassen is ingevuld, steeds 0 */
  const pl = rows.filter((r) => r.plas != null && r.plas !== '');
  const pl3 = pl.slice(-3);
  if (pl3.length === 3 && pl3.every((r) => r.plas === 'nee' || r.plas === '0')) {
    const vorige = pl.slice(0, -3).reverse().find((r) => r.plas !== 'nee' && r.plas !== '0');
    add('bad', 'Niet geplast in ' + rondeLijst(pl3.map((r) => r.ronde)) + (vorige ? ' (laatste plas: ronde ' + vorige.ronde + ')' : ''), T.plas, 'plas');
  }
  if (l && (l.plasKleur === 'donkergeel' || l.plasKleur === 'oranje/bruin')) add('', 'Donkere plas in ronde ' + l.ronde + ' (' + l.plasKleur + ')', T.donker, 'plaskleur');
  /* Plas: verloop en te veel drinken */
  const KLEUR = {helder: 1, lichtgeel: 2, geel: 3, donkergeel: 4, 'oranje/bruin': 5};
  const kl = rows.filter((r) => KLEUR[r.plasKleur]).slice(-3);
  if (kl.length === 3 && KLEUR[kl[0].plasKleur] < KLEUR[kl[1].plasKleur] && KLEUR[kl[1].plasKleur] < KLEUR[kl[2].plasKleur])
    add('', 'Plas wordt donkerder (' + kl.map((r) => r.plasKleur).join(' → ') + ')', ['Meer drinken: een halve fles extra in de tent en een volle fles mee.', 'Check of de fles de afgelopen rondes op was, en of er natrium in zat.'], 'plaskleur');
  const hl = rows.filter((r) => r.plasKleur && r.plasKleur !== 'onbekend').slice(-3);
  if (hl.length === 3 && hl.every((r) => r.plasKleur === 'helder'))
    add(l && l.misselijk && l.misselijk !== 'nee' ? 'bad' : '', '3 keer achter elkaar heldere plas (' + rondeLijst(hl.map((r) => r.ronde)) + ')', ['Mogelijk te veel gedronken: laat de loper op dorst drinken en geef geen extra water.', 'Natrium op peil houden: Carb & Electrolyte, capsules, pepsels of bouillon.', 'Hoofdpijn, misselijk, opgezwollen handen of verward? Dan kan het natrium te laag zijn: niet meer laten drinken, rode vlag, EHBO erbij.'], 'helderplas');
  if (l && l.plas === '3+') add('', 'Vaak geplast in ronde ' + l.ronde + ' (3 keer of meer)', ['Bij heldere plas: niet extra laten drinken, op dorst drinken.', 'Check natrium in de fles; eventueel een capsule extra.'], 'vaakplas');
  /* Poep */
  if (l && (l.poepSoort === 'met bloed' || l.poepSoort === 'zwart/teerachtig'))
    add('bad', 'Poep ' + l.poepSoort + ' in ronde ' + l.ronde, ['Bloed of zwarte (teerachtige) poep is een rode vlag: stoppen, EHBO of wedstrijdleiding erbij, de crewbaas beslist.', 'Geen loperamide (Imodium) geven.'], 'poep', 3);
  const diarree = l && (l.poepSoort === 'waterdun' || l.poep === '3+' || (l.poep === '2' && (l.poepSoort === 'zacht/brij' || l.poepSoort === 'waterdun')));
  const zacht2 = rows.slice(-2).length === 2 && rows.slice(-2).every((r) => r.poepSoort === 'zacht/brij' || r.poepSoort === 'waterdun');
  if (diarree || zacht2) {
    const det = [l.poep && l.poep !== '0' ? l.poep + ' keer' : '', l.poepSoort].filter(Boolean).join(', ');
    add(l.poepSoort === 'waterdun' || l.poep === '3+' ? 'bad' : '', 'Diarree in ronde ' + l.ronde + (det ? ' (' + det + ')' : ''), ['Vocht en natrium aanvullen, met kleine slokjes: Carb & Electrolyte, bouillon of zoute pepsels.', 'Minder vezels, vet en melk: geen fruit, chocomelk, pindakaas of Mars. Liever gel, Dextro of witbrood (bol met jam).', 'Eerste minuten van de ronde rustiger laten lopen.', 'Loperamide (Imodium) alleen na overleg met de crewbaas, nooit bij bloed of koorts.'], 'diarree');
  }
  const hard2 = rows.slice(-2).length === 2 && rows.slice(-2).every((r) => r.poepSoort === 'hard (keutels)');
  if (hard2) add('', 'Harde poep 2 rondes achter elkaar', ['Meestal geen probleem. Check of de loper genoeg drinkt (plaskleur).', 'Fruit of knijpfruit kan helpen, als de maag het goed verdraagt.'], 'hard');
  /* Energie en pijn */
  if (l && +l.energie === 1) add('', 'Weinig energie in ronde ' + l.ronde + ' (1 van 3)', T.energie, 'energie');
  const p2 = rows.slice(-2);
  if (p2.length === 2 && p2.every((r) => r.pijn && String(r.pijn).trim())) add('', 'Pijn houdt aan (ronde ' + p2[0].ronde + ' en ' + p2[1].ronde + ')', ['Vraag of het erger wordt, en waar precies.', 'Check voeten, schoenen en kleding op drukplekken; tape of blarenpleister.', 'Wordt het snel erger of loopt de loper anders? Overleg met EHBO.'], 'pijn');
  /* Trends met getallen. Bestaat er al een regel voor dezelfde waarde, dan komen de getallen daarbij (geen dubbele melding). */
  const TIPS = {tijd: T.tijd, drink: T.drink, eet: T.eat, maag: T.maag, energie: T.energie, slaperig: T.slaap};
  BU.trends(rows, {sim: true}).forEach((t, i) => {
    const ex = w.find((s) => s[3].key === t.key);
    if (ex) {
      ex[1] += ' · ' + t.kort; ex[3].trend = t;
      if (t.cls === 'bad') { ex[0] = 'bad'; ex[3].ernst = Math.max(ex[3].ernst, 2); }
    } else w.push([t.cls, t.titel, TIPS[t.key] || [], {key: t.key, ernst: t.cls === 'bad' ? 2 : 1, pos: trendPos + (i + 1) / 100, trend: t}]);
  });
  return w.sort((a, b) => b[3].ernst - a[3].ernst || a[3].pos - b[3].pos);
};

/* ---------- Protocol ---------- */
BU.protoRow = function (n) { const d = dash.data('protocol'); return d.status === 'ok' ? d.data.find((r) => +r.ronde === n) || null : null; };
dash.draw('proto-timer', {
  mount(el) {
    const tick = () => {
      const n = BU.cur(); const r = BU.protoRow(n);
      let txt;
      if (n === 0) txt = 'Nog niet gestart.';
      else if (r && r.binnen) {
        const bin = new Date(r.binnen); const dt = BU.now() - bin.getTime();
        const corr = Array.isArray(r.correcties) && r.correcties.length;
        txt = 'Binnen ' + hms(bin) + (corr ? ' (aangepast)' : '') + ' · rondetijd ' + mmss(bin - BU.roundStart(n)) + ' · ' + mmss(dt) + ' in het basecamp';
      } else txt = 'Ronde ' + n + ': druk op Loper is binnen bij aankomst.';
      if (el.textContent !== txt) el.textContent = txt;
    };
    tick(); return setInterval(tick, 1000);
  },
  unmount(el, t) { clearInterval(t); }
});

/* ---------- Verwachte aankomst ----------
   Pure functies (geen DOM): BU.rondetijdenUit, BU.verwacht, BU.binnenTijd, BU.verwachtFase.
   Blokken: data-draw="verwacht" (mag vaker op de pagina staan) en
   data-draw="verwacht-alert" (één keer, in de kop: toont de melding én laat het vooralarm en "nog niet binnen" afgaan). */
const MIN = 60000;
BU.VOORALARM = 3 * MIN; BU.LAAT = 5 * MIN; BU.KRAP = 5 * MIN; BU.ALARM_MARGE = 5000;
BU.bron = function () {
  const l = dash.data('log'), p = dash.data('protocol');
  return {log: l.status === 'ok' ? l.data : [], proto: p.status === 'ok' ? p.data : [], start: BU.start().getTime(), sim: !!BU.sim};
};
/* Bekende rondetijden (s) per ronde: uit de log (rondetijd), anders uit het protocol (binnen − rondestart) */
BU.rondetijdenUit = function (log, proto, startMs, sim) {
  const m = new Map();
  for (const p of proto || []) {
    const r = +p.ronde; if (!(r >= 1) || !p.binnen || !telt(p, sim)) continue;
    const s = Math.round((new Date(p.binnen).getTime() - (startMs + (r - 1) * H)) / 1000);
    if (s > 0 && s <= 3600) m.set(r, s);
  }
  for (const l of log || []) {
    const r = +l.ronde; if (!(r >= 1) || !telt(l, sim)) continue;
    const s = BU.sec(l.rondetijd);
    if (s != null && s > 0 && s <= 3600) m.set(r, s);
  }
  return m;
};
BU.mediaan = (a) => { const s = a.slice().sort((x, y) => x - y); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
/* Verwacht = start van ronde n + mediaan van de laatste 3 bekende rondetijden vóór ronde n */
BU.verwacht = function (n, bron) {
  if (!(n >= 1)) return null;
  const b = bron || BU.bron();
  const m = BU.rondetijdenUit(b.log, b.proto, b.start, b.sim);
  const rondes = [...m.keys()].filter((r) => r < n).sort((x, y) => x - y).slice(-3);
  if (!rondes.length) return null;
  const basis = rondes.map((r) => m.get(r));
  const med = Math.round(BU.mediaan(basis));
  return {t: new Date(b.start + (n - 1) * H + med * 1000), mediaanSec: med, basis, rondes, n: basis.length};
};
BU.binnenTijd = function (n, bron) {
  const b = bron || BU.bron();
  const p = (b.proto || []).find((r) => +r.ronde === n && telt(r, b.sim));
  return p && p.binnen ? new Date(p.binnen) : null;
};
/* Fase van ronde n op tijdstip nowMs: geen | binnen | onbekend | onderweg | vooralarm | verwacht | laat | krap.
   alarmen = momenten waarop een alarm hoort af te gaan (alleen zolang de loper nog niet binnen is). */
BU.verwachtFase = function (n, nowMs, bron) {
  const b = bron || BU.bron();
  if (!(n >= 1)) return {fase: 'geen', n};
  const binnen = BU.binnenTijd(n, b);
  if (binnen) return {fase: 'binnen', n, binnen};
  const v = BU.verwacht(n, b);
  if (!v) return {fase: 'onbekend', n};
  const t = v.t.getTime(), volgende = b.start + n * H;
  let fase;
  if (nowMs < t - BU.VOORALARM) fase = 'onderweg';
  else if (nowMs < t) fase = 'vooralarm';
  else if (nowMs < t + BU.LAAT) fase = 'verwacht';
  else fase = volgende - nowMs <= BU.KRAP ? 'krap' : 'laat';
  return {fase, n, v, over: t - nowMs, volgende: new Date(volgende),
    alarmen: [{key: 'vp' + n, at: t - BU.VOORALARM, soort: 'voor'}, {key: 'vl' + n, at: t + BU.LAAT, soort: 'laat'}]};
};
function vwBasis(v) {
  const r = v.rondes; const opeen = r.every((x, i) => i === 0 || x === r[i - 1] + 1);
  const rs = r.length === 1 ? 'R' + r[0] : opeen ? 'R' + r[0] + '–R' + r[r.length - 1] : r.map((x) => 'R' + x).join(', ');
  return (v.n === 1 ? 'rondetijd ' : 'mediaan ') + mmss(v.mediaanSec * 1000) + ' van ' + rs;
}
function vwOver(ms) {
  if (ms >= 0) { const m = Math.round(ms / MIN); return m < 1 ? 'zo binnen' : 'over ' + m + ' min'; }
  const m = Math.floor(-ms / MIN); return m < 1 ? 'nu' : m + ' min later dan verwacht';
}
const metSpaties = (nodes) => nodes.flatMap((x, i) => (i ? [document.createTextNode(' '), x] : [x]));
function tekenVerwacht(el) {
  const st = BU.verwachtFase(BU.cur(), BU.now());
  let key = st.fase, parts = null;
  if (st.fase === 'onbekend') parts = [mk('span', 'bu-vw-l', 'Verwacht binnen:'), mk('span', 'bu-muted', 'nog geen rondetijden')];
  else if (st.v) {
    const over = vwOver(st.over);
    key += '|' + st.v.t.getTime() + '|' + over + '|' + st.v.rondes.join(',');
    parts = [mk('span', 'bu-vw-l', 'Verwacht binnen'), mk('b', 'bu-vw-t', hm(st.v.t)), mk('span', 'bu-vw-o', over), mk('span', 'bu-muted bu-vw-b', vwBasis(st.v))];
  }
  if (el.dataset.key === key) return;
  el.dataset.key = key; el.dataset.fase = st.fase;
  el.hidden = !parts;
  el.replaceChildren(...metSpaties(parts || []));
}
dash.draw('verwacht', {
  mount(el) { const tick = () => tekenVerwacht(el); tick(); return setInterval(tick, 1000); },
  update(el) { tekenVerwacht(el); },
  unmount(el, t) { clearInterval(t); }
});
dash.draw('verwacht-alert', {
  mount(el) {
    const tick = () => {
      const now = BU.now(); const st = BU.verwachtFase(BU.cur(), now);
      let cls = '', txt = '';
      if (st.fase === 'vooralarm') { cls = 'vp'; txt = 'Loper over ~' + Math.max(1, Math.ceil(st.over / MIN)) + ' min verwacht — klaarzetten'; }
      else if (st.fase === 'verwacht') { cls = 'vp'; txt = 'Loper wordt nu verwacht (' + hm(st.v.t) + ') — klaarzetten'; }
      else if (st.fase === 'laat' || st.fase === 'krap') { cls = st.fase === 'krap' ? 'vk' : 'vl'; txt = 'Nog niet binnen: ' + Math.floor(-st.over / MIN) + ' min later dan verwacht (verwacht ' + hm(st.v.t) + ')'; }
      if (el.className !== 'bu-alert ' + cls) el.className = 'bu-alert ' + cls;
      if (el.dataset.fase !== st.fase) el.dataset.fase = st.fase;
      if (el.textContent !== txt) el.textContent = txt;
      /* Alarm alleen op het moment zelf (hooguit 5 s te laat, dus niet bij heropenen), één keer per ronde per alarm */
      for (const a of st.alarmen || []) {
        if (now >= a.at && now - a.at <= BU.ALARM_MARGE && !BU.alerted[a.key]) { BU.alerted[a.key] = 1; if (a.soort === 'voor') alarm(1, '#60a5fa'); else alarm(2, '#fbbf24'); }
      }
    };
    tick(); return setInterval(tick, 500);
  },
  unmount(el, t) { clearInterval(t); }
});

/* ---------- Nu: fase, grote statuskaart en actieknop ----------
   BU.nuFase(): voor (vóór de start) | onderweg (loper loopt) | binnen (loper in het basecamp) |
   laatste (minder dan 3 min tot de volgende start). Staat op #bu als data-nufase, met data-vfase
   (BU.verwachtFase) en data-aftel ('', '5' of '3' min tot de start). CSS toont per fase de juiste blokken. */
BU.binnenOm = function (n) {
  const r = BU.protoRow(n); if (r && r.binnen) return new Date(r.binnen);
  return BU.binnenSnap && BU.binnenSnap.n === n ? BU.binnenSnap.t : null; /* net gedrukt, opslaan loopt nog */
};
BU.isBinnen = (n) => !!BU.binnenOm(n);
BU.nuFase = function (now) {
  if (now == null) now = BU.now();
  const n = BU.cur(now); if (n < 1) return 'voor';
  if (BU.roundStart(n + 1).getTime() - now <= 3 * MIN) return 'laatste';
  return BU.isBinnen(n) ? 'binnen' : 'onderweg';
};
function zetData(el, k, v) { if ((el.dataset[k] || '') !== v) el.dataset[k] = v; }
function zetTekst(el, t) { if (el && el.textContent !== t) el.textContent = t; }
/* Grote knop onderin: "Loper is binnen", daarna de status. Nog eens tikken = tijd aanpassen (nooit stil overschrijven). */
function binnenKnop(n) {
  const bin = n >= 1 ? BU.binnenOm(n) : null;
  const key = n < 1 ? 'x' : bin ? 'b' + bin.getTime() : 'n';
  $('#bu-binnen').forEach((b) => {
    if (b.dataset.key === key) return;
    b.dataset.key = key; b.disabled = n < 1;
    b.classList.toggle('is-binnen', !!bin);
    if (bin) b.replaceChildren(document.createTextNode('✓ Binnen ' + hms(bin)), mk('small', null, 'Tijd aanpassen'));
    else b.replaceChildren(document.createTextNode('Loper is binnen'));
    b.setAttribute('aria-label', bin ? 'Binnen om ' + hms(bin) + '. Tik om de tijd aan te passen.' : 'Loper is binnen');
  });
}
function tekenHero(el) {
  const now = BU.now(), n = BU.cur(now), fase = BU.nuFase(now);
  const next = BU.roundStart(n + 1), rem = next.getTime() - now;
  const root = document.getElementById('bu');
  if (root) {
    zetData(root, 'nufase', fase);
    zetData(root, 'vfase', n >= 1 ? BU.verwachtFase(n, now).fase : 'geen');
    zetData(root, 'aftel', rem <= 3 * MIN ? '3' : rem <= 5 * MIN ? '5' : '');
  }
  let lbl, big, sub = '', subCls = '';
  if (fase === 'voor') { lbl = 'Start ronde 1 over'; big = BU.aftelTekst(rem); }
  else if (fase === 'onderweg') {
    const weg = mmss(now - BU.roundStart(n).getTime());
    lbl = 'Ronde ' + n + ' · onderweg'; big = weg;
    const vf = root ? root.dataset.vfase : '';
    sub = vf === 'onbekend' ? 'Tijd sinds de start van de ronde. Volgende start ' + hm(next) + '.' : 'Onderweg ' + weg + ' · volgende start ' + hm(next);
  } else if (fase === 'binnen') { lbl = 'Start ronde ' + (n + 1) + ' · ' + hm(next); big = mmss(rem); }
  else { lbl = 'Start ronde ' + (n + 1) + ' over'; big = mmss(rem); sub = BU.isBinnen(n) ? 'Loper moet klaarstaan' : 'Loper is nog niet binnen'; subCls = 'ba'; }
  zetTekst(document.getElementById('bu-hero-l'), lbl);
  zetTekst(el, big);
  const S = document.getElementById('bu-hero-sub');
  if (S) { zetTekst(S, sub); S.hidden = !sub; const c = 'bu-hero-sub' + (subCls ? ' ' + subCls : ''); if (S.className !== c) S.className = c; }
  binnenKnop(n);
  $('#bu-vorige-log').forEach((b) => { const show = fase === 'onderweg' && n >= 2; b.hidden = !show; if (show) zetTekst(b, 'Ronde ' + (n - 1) + ' aanvullen'); });
  /* Andere fase of ronde: blokken die daarvan afhangen opnieuw tekenen */
  const fk = n + '|' + fase;
  if (BU.heroKey !== fk) { BU.heroKey = fk; dash.draw('klaar'); dash.draw('snel'); syncPauze(); }
}
dash.draw('nu-hero', {
  mount(el) { const tick = () => tekenHero(el); tick(); return setInterval(tick, 500); },
  update(el) { tekenHero(el); },
  unmount(el, t) { clearInterval(t); }
});
/* Pauze-afvinklijst: teller en wat er mee moet */
function syncPauze() {
  const nx = BU.cur() + 1; const s = BU.schemaRow(nx), k = BU.keuze(nx);
  const greep = k ? k.greep : s.row ? s.row.greep : '—';
  const fles = k && k.fles ? k.fles : s.row ? s.row.fles : '—';
  $('[data-tick="greep"]').forEach((e) => zetTekst(e, greep));
  $('[data-tick="fles"]').forEach((e) => zetTekst(e, fles));
  const ticks = [...$('#bu-pauze .bu-tick')].filter((t) => !t.hidden);
  const done = ticks.filter((t) => t.querySelector('input:checked')).length;
  $('#bu-pauze-tel').forEach((c) => {
    zetTekst(c, done + '/' + ticks.length);
    c.className = 'bu-count' + (ticks.length && done === ticks.length ? ' bu-ok' : '');
    c.setAttribute('aria-label', done + ' van ' + ticks.length + ' gedaan');
  });
}
/* Stap afvinken vanuit de app (bv. greep gegeven) */
BU.tickStap = function (s) {
  const n = BU.cur(); if (n < 1) return;
  if (!BU.protoLocal || BU.protoLocal.ronde !== n) BU.protoLocal = {ronde: n, set: new Set()};
  if (BU.protoLocal.set.has(s)) return;
  BU.protoLocal.fromData = false; BU.protoLocal.set.add(s);
  $('.bu-proto input[data-stap="' + s + '"]').forEach((i) => { i.checked = true; });
  syncPauze(); saveProto({});
};

/* ---------- Nu: klaarzetten / geef nu, voor de volgende start ---------- */
dash.draw('klaar', (el) => {
  loadBinColors();
  const n = BU.cur() + 1, fase = BU.nuFase();
  const geefNu = fase === 'binnen' || fase === 'laatste';
  const s = BU.schemaRow(n), k = BU.keuze(n);
  const h = mk('div', 'bu-card-h'); const h2 = mk('h2', null, geefNu ? 'Geef nu ' : 'Klaarzetten ');
  h2.append(mk('span', 'bu-h-sub', 'ronde ' + n + ' · start ' + hm(BU.roundStart(n))));
  h.append(h2); if (k) h.append(mk('span', 'bu-kchip', 'gekozen'));
  if (s.status !== 'ok' || !s.row) { el.replaceChildren(h, mk('p', 'bu-muted', s.status === 'error' ? 'Schema kon niet laden.' : '—')); return; }
  const r = s.row, w = 'ronde=' + s.m, kw = 'ronde=' + n;
  const at = (src, f) => (src === 'keuzes' ? {'data-source': 'keuzes', 'data-field': f, 'data-where': kw} : {'data-source': 'schema', 'data-field': f, 'data-where': w});
  const item = (icon, label, vals) => {
    const it = mk('div', 'bu-ki'); const ic = mk('span', 'bu-ki-ic'); ic.append(ico(icon));
    const t = mk('div', 'bu-ki-t'); const b = mk('b'); b.append(...vals); t.append(mk('small', null, label), b);
    it.append(ic, t); return it;
  };
  const box = mk('div', 'bu-kl');
  box.append(item('fles', geefNu ? 'Fles mee' : 'Fles', [k && k.fles ? mk('span', null, k.fles, at('keuzes', 'fles')) : mk('span', null, r.fles, at('schema', 'fles'))]));
  const gv = []; const bak = k ? k.bak : r.bak; if (bak) gv.push(chip(bak));
  gv.push(k ? mk('span', null, k.greep, at('keuzes', 'greep')) : mk('span', null, r.greep, at('schema', 'greep')));
  box.append(item('greep', 'Greep', gv));
  const src = k ? 'keuzes' : 'schema', kh = k ? k.kh : r.kh, na = k ? k.na : r.na;
  if (kh != null && kh !== '' && !(r.kies && !k)) {
    const nm = mk('div', 'bu-knums');
    const a = mk('span'); a.append(mk('b', khClass(+kh), String(kh), at(src, 'kh')), document.createTextNode(' g KH'));
    const b = mk('span'); b.append(mk('b', naClass(+na), String(na), at(src, 'na')), document.createTextNode(' mg Na'));
    nm.append(a, b); box.append(nm);
  }
  const notes = [k ? '' : r.opmerking, s.m !== n ? 'patroon van ronde ' + s.m : '', n <= 10 ? 'tot het ontbijt (ronde 11) alleen vloeibaar, gels en knijpfruit' : ''].filter(Boolean).join(' · ');
  if (notes) box.append(mk('p', 'bu-knote', notes.charAt(0).toUpperCase() + notes.slice(1)));
  if (r.kies && !k) box.append(kLine('waarsch', 'Ontbijt naar keuze: vraag wat de loper wil en kies', 'warn', () => BU.naarZoeken()));
  /* In de pauze staat de lamp al op de afvinklijst */
  if (BU.lampNodig(n) && !geefNu) box.append(kLine('lamp', 'Lamp mee: hoofdlamp en heuplamp', 'lamp'));
  if (k && +k.cafeine > 0) {
    const cw = BU.cafOver(n, Math.max(BU.now(), BU.roundStart(n).getTime()), +k.cafeine);
    box.append(kLine('koffie', cw || k.cafeine + ' mg cafeïne: tel het mee bij Cafeïne', cw ? 'bad' : 'warn', () => BU.naarZoeken('cafeine')));
  }
  if (geefNu && !(r.kies && !k)) box.append(k ? BU.geefKnoppen(k.greep, k.fles || r.fles, +k.cafeine || 0) : BU.geefKnoppen(r.greep === 'Niets' ? '' : r.greep, r.fles, 0));
  /* Andere keuze: onder "Iets anders geven" (alternatieven en de zoeker) */
  if (k) { const back = mk('button', 'bu-linkbtn bu-terug', '↩ Terug naar het schema', {type: 'button'}); back.addEventListener('click', () => BU.del('data/crew/keuze/r' + pad(n, 3))); box.append(back); }
  el.replaceChildren(h, box);
});

/* ---------- Nu: snel loggen, voor de pauze na ronde n (zelfde velden als het formulier) ---------- */
const SNEL = [
  {k: 'maag', l: 'Maag', o: [['1', 'maag1', 'slecht', 'bad'], ['2', 'maag2', 'matig', 'warn'], ['3', 'maag3', 'goed', 'ok']]},
  {k: 'energie', l: 'Energie', o: [['1', 'energie1', 'leeg', 'bad'], ['2', 'energie2', 'matig', 'warn'], ['3', 'energie3', 'goed', 'ok']]},
  {k: 'slaperig', l: 'Slaperig', o: [['1', 'slaperig1', 'wakker', 'ok'], ['2', 'slaperig2', 'beetje', 'warn'], ['3', 'slaperig3', 'erg', 'bad']]},
  {k: 'fles', l: 'Fles op?', o: [['✓', '', 'op', 'ok'], ['½', '', 'half', 'warn'], ['✗', '', 'niet', 'bad']], half: true},
  {k: 'greep', l: 'Greep op?', o: [['✓', '', 'op', 'ok'], ['½', '', 'half', 'warn'], ['✗', '', 'niet', 'bad']], half: true}
];
function snelWaarde(n, k) {
  if (form && parseInt(form.elements.ronde.value, 10) === n) { const i = form.querySelector('input[name="' + k + '"]:checked'); return i ? i.value : ''; }
  const r = BU.logRow(n); return r && r[k] != null ? String(r[k]) : '';
}
dash.draw('snel', (el) => {
  const n = BU.cur();
  $('#bu-snel-r').forEach((s) => zetTekst(s, n >= 1 ? 'ronde ' + n : ''));
  if (n < 1) { el.replaceChildren(); return; }
  const groep = (q) => {
    const row = mk('div', q.half ? 'bu-snel-g' : 'bu-snel-r', null, {role: 'group', 'aria-label': q.l});
    row.append(mk('span', 'bu-snel-l', q.l));
    const v = snelWaarde(n, q.k);
    for (const [val, icon, txt, cls] of q.o) {
      const b = mk('button', 'bu-sb ' + cls, null, {type: 'button', 'aria-pressed': String(v === val), 'aria-label': q.l.replace('?', '') + ': ' + txt});
      const i = mk('span', 'bu-sb-i'); if (icon) i.append(ico(icon)); else i.textContent = val;
      b.append(i, mk('span', 'bu-sb-t', txt));
      b.addEventListener('click', () => BU.snel(q.k, val));
      row.append(b);
    }
    return row;
  };
  const half = mk('div', 'bu-snel-2'); SNEL.filter((q) => q.half).forEach((q) => half.append(groep(q)));
  el.replaceChildren(...SNEL.filter((q) => !q.half).map(groep), half);
});
/* Eén tik = meteen opslaan; dezelfde knop nog eens = weer leeg */
BU.snel = function (k, v) {
  const n = BU.cur(); if (n < 1 || !form) return;
  if (parseInt(form.elements.ronde.value, 10) !== n) BU.loadRound(n);
  const ins = form.querySelectorAll('input[name="' + k + '"]');
  const was = [...ins].find((i) => i.checked); const leeg = !!(was && was.value === v);
  ins.forEach((i) => { i.checked = !leeg && i.value === v; });
  dash.draw('snel');
  clearTimeout(saveT); saveT = null;
  autoSave().then((ok) => {
    if (!ok) return;
    $('.bu-snel-ok').forEach((p) => { p.hidden = false; });
    clearTimeout(BU.snelT); BU.snelT = setTimeout(() => $('.bu-snel-ok').forEach((p) => { p.hidden = true; }), 2000);
  });
};

/* ---------- Nu: bijsturen (hooguit 3 signalen, ernstigste eerst; tik = tips) ---------- */
BU.sigOpen = new Set();
function sigItem([c, title, tips, meta]) {
  const key = (meta && meta.key) || title;
  const d = mk('details', 'bu-sigi' + (c === 'bad' ? ' bad' : ''), null, {'data-k': key});
  if (BU.sigOpen.has(key)) d.open = true;
  const s = mk('summary'); s.append(mk('span', 'bu-sigi-t', title)); d.append(s);
  const ul = mk('ul', 'bu-tips'); (tips || []).forEach((t) => ul.append(mk('li', null, t))); d.append(ul);
  d.addEventListener('toggle', () => { if (d.open) BU.sigOpen.add(key); else BU.sigOpen.delete(key); });
  return d;
}
dash.draw('bijsturen', (el) => {
  const sig = BU.signalen();
  el.hidden = !sig.length;
  if (!sig.length) { el.replaceChildren(); return; }
  const h = mk('div', 'bu-card-h');
  h.append(mk('h2', null, 'Bijsturen'), mk('span', 'bu-count' + (sig[0][0] === 'bad' ? ' bad' : ''), String(sig.length), {'aria-label': sig.length + (sig.length === 1 ? ' signaal' : ' signalen')}));
  const max = BU.isBinnen && BU.cur() > 0 && BU.isBinnen(BU.cur()) ? 2 : 3; /* pauze: kort houden */
  el.replaceChildren(h, ...sig.slice(0, max).map(sigItem));
  if (sig.length > max) {
    const b = mk('button', 'bu-btn ghost bu-block', 'Alle ' + sig.length + ' signalen', {type: 'button'});
    b.addEventListener('click', () => BU.openOv('bu-sigsheet'));
    el.append(b);
  }
});
dash.draw('bijsturen-alle', (el) => {
  const sig = BU.signalen();
  el.replaceChildren(...(sig.length ? sig.map(sigItem) : [mk('p', 'bu-muted', 'Geen signalen. Alles loopt volgens plan.')]));
});

/* ---------- Loperscherm: groot aftellen en wat er mee moet ---------- */
const LOPER_TIP = {drink: 'Drink je fles leeg: kleine slokjes, vaker', eet: 'Probeer je greep op te eten', plas: 'Drink wat extra', plaskleur: 'Drink wat extra', dorst: 'Drink wat extra', kramp: 'Neem wat zout: capsule of pepsels'};
function tekenLoper(el) {
  const ov = el.closest('.bu-ov'); if (ov && ov.hidden) return;
  const now = BU.now(), n = BU.cur(now), nx = n + 1, rem = BU.roundStart(nx).getTime() - now;
  const s = BU.schemaRow(nx), k = BU.keuze(nx);
  const fles = k && k.fles ? k.fles : s.row ? s.row.fles : '';
  const greep = k ? k.greep : s.row && s.row.greep !== 'Niets' ? s.row.greep : '';
  let w = '', wc = '';
  if (rem <= 3 * MIN) { w = 'Naar het startvak'; wc = 'bad'; }
  else if (rem <= 5 * MIN) w = 'Nog 5 minuten: opstaan en klaarmaken';
  else { const sg = BU.signalen().find((x) => LOPER_TIP[x[3].key]); if (sg) w = LOPER_TIP[sg[3].key]; }
  const t = BU.aftelTekst(rem), lamp = BU.lampNodig(nx);
  const key = [n, t, fles, greep, lamp, w].join('|');
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  const parts = [mk('div', 'bu-lo-r', 'Ronde ' + nx), mk('div', 'bu-lo-t' + (rem <= 3 * MIN ? ' f3' : rem <= 5 * MIN ? ' f5' : ''), t), mk('div', 'bu-lo-s', 'start ' + hm(BU.roundStart(nx)))];
  const mee = [fles, greep].filter(Boolean).join(' + ');
  if (mee) { const m = mk('div', 'bu-lo-mee'); m.append(mk('small', null, 'Mee de ronde in'), document.createTextNode(mee)); parts.push(m); }
  if (lamp) parts.push(mk('div', 'bu-lo-lamp', 'Lamp mee'));
  if (w) parts.push(mk('div', 'bu-lo-w' + (wc ? ' ' + wc : ''), w));
  parts.push(mk('div', 'bu-lo-x', 'Tik om te sluiten'));
  el.replaceChildren(...parts);
}
dash.draw('loper', {
  mount(el) { const tick = () => tekenLoper(el); tick(); return setInterval(tick, 500); },
  update(el) { el.dataset.key = ''; tekenLoper(el); },
  unmount(el, t) { clearInterval(t); }
});

/* ---------- Cafeïne ---------- */
dash.calc('caf_etmaal', {
  inputs: ['cafeine'], title: 'Cafeïne per etmaal',
  description: 'Som van de geregistreerde PF 30 Caffeine Gels (mg) per etmaal van 20:00 tot 20:00: etmaal 1 = rondes 1-24, etmaal 2 = rondes 25-48.',
  fn: (cafeine) => {
    const m = new Map();
    for (const r of cafeine) { const e = Math.ceil((+r.ronde || 0) / 24); m.set(e, (m.get(e) || 0) + (+r.mg || 0)); }
    return [...m].sort((a, b) => a[0] - b[0]).map(([etmaal, mg]) => ({etmaal, mg}));
  }
});
dash.draw('caf', (el) => {
  const d = dash.data('caf_etmaal'); const g = dash.data('cafeine');
  if (d.status === 'error' || g.status === 'error') { el.textContent = 'Cafeïne kon niet laden.'; return; }
  if (d.status !== 'ok') { el.textContent = '—'; return; }
  const n = BU.cur(); const e = BU.etmaal(Math.max(n, 1));
  const row = (d.data || []).find((r) => +r.etmaal === e); const mg = row ? +row.mg : 0;
  const box = mk('div');
  const big = mk('div', 'bu-cafbig');
  big.append(mk('span', mg >= KAF_MAX ? 'bu-ba' : (mg + 100 > KAF_MAX ? 'bu-wa' : ''), String(mg), row ? {'data-source': 'caf_etmaal', 'data-field': 'mg', 'data-where': 'etmaal=' + e} : null), mk('span', 'bu-muted', ' / ' + KAF_MAX + ' mg'));
  box.append(mk('div', 'bu-muted', 'Etmaal ' + e + (n <= 12 ? ' (nacht 1)' : '')), big);
  const bar = mk('div', 'bu-bar'); const i = mk('i'); i.style.width = Math.min(100, mg / KAF_MAX * 100) + '%'; i.style.background = mg >= KAF_MAX ? 'var(--bad)' : (mg + 100 > KAF_MAX ? 'var(--warn)' : 'var(--acc)'); bar.append(i); box.append(bar);
  let st;
  if (n <= 12) st = ['bu-ba', 'Niet toegestaan in nacht 1.'];
  else if (mg >= KAF_MAX) st = ['bu-ba', 'Limiet bereikt. Geen cafeïne meer dit etmaal.'];
  else if (mg + 100 > KAF_MAX) st = ['bu-wa', 'Nog een gel gaat over ' + KAF_MAX + ' mg.'];
  else st = ['bu-muted', 'Alleen na overleg met de crewbaas.'];
  box.append(mk('p', st[0], st[1]));
  const used3 = BU.cafWindow(BU.now());
  box.append(mk('p', used3 >= CAF_3U ? 'bu-wa' : 'bu-muted', 'Laatste 3 uur: ' + used3 + ' / ' + CAF_3U + ' mg'));
  if (n > 12) {
    const ng = BU.cafNext(100), nc = BU.cafNext(50), now = BU.now();
    if (ng && ng > now) box.append(mk('p', 'bu-wa', 'Binnen de afspraak: volgende gel (100 mg) vanaf ' + hm(new Date(ng)) + (nc ? ' · cola (50 mg) ' + (nc <= now ? 'mag nu' : 'vanaf ' + hm(new Date(nc))) : '')));
  }
  const gels = (g.status === 'ok' ? g.data : []).filter((r) => BU.etmaal(+r.ronde || 0) === e).sort((a, b) => String(a.tijd).localeCompare(String(b.tijd)));
  if (gels.length) box.append(mk('p', 'bu-muted', 'Gegeven: ' + gels.map((r) => { const t = new Date(r.tijd); return (r.wat === 'cola' ? 'cola ' : 'gel ') + (isNaN(t) ? '?' : hm(t)) + ' (ronde ' + r.ronde + ')'; }).join(', ')));
  el.replaceChildren(box);
});

/* ---------- Log: tabel en grafieken ---------- */
/* Stip per ronde: rood of oranje als er in die ronde zelf iets mis was */
function rondeStip(r) {
  if (r.helder === 'nee' || +r.maag === 1 || r.misselijk === 'erg' || +r.slaperig >= 3 || r.poepSoort === 'met bloed' || r.poepSoort === 'zwart/teerachtig') return 'bad';
  if (r.fles === '✗' || r.greep === '✗' || r.misselijk === 'beetje' || r.kramp === 'ja' || +r.energie === 1 || r.dorst === 'ja' ||
    r.plasKleur === 'donkergeel' || r.plasKleur === 'oranje/bruin' || r.poepSoort === 'waterdun' || (r.pijn && String(r.pijn).trim())) return 'warn';
  return '';
}
const SCORE = {maag: ['slecht', 'matig', 'goed'], energie: ['leeg', 'matig', 'goed'], slaperig: ['wakker', 'beetje slaperig', 'erg slaperig']};
function rondeKaart(r) {
  const n = +r.ronde;
  const b = mk('button', 'bu-rk' + (n === BU.cur() ? ' cur' : ''), null, {type: 'button', 'data-key': String(r.ronde)});
  b.append(mk('span', 'bu-rk-n', 'R' + r.ronde));
  const m = mk('span', 'bu-rk-m'); m.append(mk('span', 'bu-rk-t', r.rondetijd || '–:––'));
  const ic = mk('span', 'bu-rk-ic'); const sr = [];
  for (const k of ['maag', 'energie', 'slaperig']) {
    const v = +r[k]; if (!(v >= 1 && v <= 3)) continue;
    ic.append(ico(k + v, k === 'slaperig' ? ['ok', 'warn', 'bad'][v - 1] : ['bad', 'warn', 'ok'][v - 1]));
    sr.push(k + ' ' + SCORE[k][v - 1]);
  }
  if (sr.length) ic.append(mk('span', 'bu-sr', sr.join(', ')));
  m.append(ic);
  const e = mk('span', 'bu-rk-e'); const st = rondeStip(r);
  if (st) { e.append(mk('span', 'bu-rk-dot' + (st === 'bad' ? ' bad' : ''), null, {'aria-hidden': 'true'}), mk('span', 'bu-sr', st === 'bad' ? 'rood signaal' : 'let op')); }
  b.append(m, e);
  b.append(mk('span', 'bu-rk-s', ['fles ' + (r.fles || '–'), 'greep ' + (r.greep || '–'), r.greepWat || '', r.opmerking || ''].filter(Boolean).join(' · ')));
  b.addEventListener('click', () => BU.fillForm(r));
  return b;
}
dash.draw('logtabel', (el) => {
  const d = dash.data('log');
  if (d.status === 'error') { el.replaceChildren(mk('p', 'bu-ba', 'Rondelog kon niet laden.')); return; }
  const rows = BU.logRows();
  if (!rows.length) { el.replaceChildren(mk('p', 'bu-muted', d.status === 'ok' ? 'Nog niets gelogd. Na "Loper is binnen" log je de ronde op Nu.' : '—')); return; }
  el.replaceChildren(...rows.slice().reverse().map(rondeKaart));
});
function lineChart(el, rows, series, yDom, label) {
  const d = dash.data('log');
  if (d.status === 'error') { el.textContent = 'Rondelog kon niet laden.'; return; }
  const pts = series.map((s) => ({s, v: rows.map((r) => ({x: +r.ronde, y: s.get(r)})).filter((p) => p.y != null && !isNaN(p.y))}));
  if (!pts.some((p) => p.v.length)) { el.replaceChildren(mk('p', 'bu-muted', d.status === 'ok' ? 'Nog geen gegevens in de log.' : '—')); return; }
  const W = Math.max(260, el.clientWidth), Hh = 200, m = {t: 10, r: 14, b: 26, l: 36};
  const xs = rows.map((r) => +r.ronde); const x0 = d3.min(xs), x1 = Math.max(d3.max(xs), x0 + 1);
  const x = d3.scaleLinear().domain([x0, x1]).range([m.l, W - m.r]);
  const allY = pts.flatMap((p) => p.v.map((q) => q.y));
  const y = d3.scaleLinear().domain(yDom || [Math.max(0, d3.min(allY) - 2), d3.max(allY) + 2]).nice().range([Hh - m.b, m.t]);
  const svg = d3.create('svg').attr('width', W).attr('height', Hh).attr('role', 'img').attr('aria-label', label + ' per ronde');
  svg.append('g').attr('transform', `translate(0,${Hh - m.b})`).call(d3.axisBottom(x).ticks(Math.min(8, x1 - x0)).tickFormat(d3.format('d'))).call((g) => g.selectAll('line,path').attr('stroke', '#3b4a5c'));
  svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format('d')).tickSize(-(W - m.l - m.r))).call((g) => { g.select('.domain').remove(); g.selectAll('line').attr('stroke', '#232d3a'); });
  for (const p of pts) {
    svg.append('path').datum(p.v).attr('fill', 'none').attr('stroke', p.s.color).attr('stroke-width', 2.5).attr('d', d3.line().x((q) => x(q.x)).y((q) => y(q.y)));
    svg.append('g').selectAll('circle').data(p.v).join('circle').attr('cx', (q) => x(q.x)).attr('cy', (q) => y(q.y)).attr('r', 3.5).attr('fill', p.s.color);
  }
  const tip = mk('div', 'bu-tip'); tip.style.display = 'none';
  const show = (ev) => {
    const [mx] = d3.pointer(ev, svg.node()); const xv = x.invert(mx);
    const r = rows.reduce((a, b) => Math.abs(b.ronde - xv) < Math.abs(a.ronde - xv) ? b : a);
    tip.replaceChildren(mk('div', null, 'Ronde ' + r.ronde), ...series.map((s) => mk('div', null, s.name + ': ' + (s.fmt ? s.fmt(r) : (s.get(r) ?? '–')))));
    tip.style.display = 'block'; tip.style.left = Math.min(Math.max(0, x(+r.ronde) + 10), W - 150) + 'px'; tip.style.top = '6px';
  };
  svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', Hh - m.t - m.b).attr('fill', 'transparent')
    .on('pointermove', show).on('pointerdown', show).on('pointerleave', () => { tip.style.display = 'none'; });
  el.replaceChildren(svg.node(), tip);
}
dash.draw('grafiek-tijd', (el) => {
  lineChart(el, BU.logRows(), [{name: 'Rondetijd', color: '#60a5fa', get: (r) => { const s = BU.sec(r.rondetijd); return s == null ? null : s / 60; }, fmt: (r) => r.rondetijd || '–'}], null, 'Rondetijd in minuten');
});
dash.draw('grafiek-score', (el) => {
  const g = (k) => (r) => (r[k] == null || r[k] === '' ? null : +r[k]);
  lineChart(el, BU.logRows(), [{name: 'Maag', color: '#f59e0b', get: g('maag')}, {name: 'Energie', color: '#34d399', get: g('energie')}, {name: 'Slaperig', color: '#a78bfa', get: g('slaperig')}], [1, 3], 'Maag, energie en slaperig');
});

/* ---------- Voeding ---------- */
dash.draw('bakken', (el) => {
  const b = dash.data('bakken');
  if (b.status !== 'ok') { el.textContent = b.status === 'error' ? 'Bakken konden niet laden.' : '—'; return; }
  loadBinColors();
  BU.binOpen = BU.binOpen || new Set();
  el.replaceChildren(...b.data.map((r) => {
    const c = mk('details', 'bu-bin'); c.style.borderLeftColor = r.kleur;
    if (BU.binOpen.has(String(r.bak))) c.open = true;
    c.addEventListener('toggle', () => { if (c.open) BU.binOpen.add(String(r.bak)); else BU.binOpen.delete(String(r.bak)); });
    const w = 'bak=' + r.bak;
    const kort = String(r.wanneer || r.inhoud || '').split('\n').map((x) => x.replace(/^#/, '').trim()).filter(Boolean)[0] || '';
    const h = mk('summary'); const hs = mk('span', 'bu-bin-s');
    hs.append(mk('b', null, r.naam, {'data-source': 'bakken', 'data-field': 'naam', 'data-where': w}), mk('small', null, kort));
    h.append(chip(r.bak), hs);
    const dl = mk('dl');
    for (const [lab, k] of [['Inhoud', 'inhoud'], ['1 greep', 'greep'], ['Wanneer', 'wanneer']]) {
      const v = r[k] == null ? '' : String(r[k]); if (!v.trim()) continue;
      const dd = mk('dd', null, null, {'data-source': 'bakken', 'data-field': k, 'data-where': w});
      if (v.includes('\n')) {
        let ul = null;
        for (const line of v.split('\n')) {
          if (line.startsWith('#')) { dd.append(mk('div', 'bu-binh', line.slice(1))); ul = null; continue; }
          if (!ul) { ul = mk('ul', 'bu-binl'); dd.append(ul); }
          ul.append(mk('li', null, line));
        }
      } else dd.textContent = v;
      dl.append(mk('dt', null, lab), dd);
    }
    c.append(h, dl); return c;
  }));
});
dash.draw('ruiltabel', (el) => {
  const pr = dash.data('producten');
  if (pr.status !== 'ok') { el.replaceChildren(mk('p', pr.status === 'error' ? 'bu-ba' : 'bu-muted', pr.status === 'error' ? 'Producten konden niet laden.' : '—')); return; }
  loadBinColors();
  const n = BU.cur() + 1; const F = BU.filter;
  const rows = pr.data.filter((p) => {
    if (F.bak && (F.bak === '-' ? p.bak !== '' : String(p.bak) !== F.bak)) return false;
    if (F.moment === 'dag' && !p.dagOk) return false;
    if (F.moment === 'nacht' && !p.nachtOk) return false;
    if (F.nu && !BU.mag(p, n)[0]) return false;
    if (F.q) {
      const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      const hay = norm([p.product, p.portie, p.opmerking, p.smaak, p.vorm, p.temperatuur, p.zoekwoorden, BU.binName(p.bak)].join(' '));
      for (const t of norm(F.q).split(/[\s,]+/).filter(Boolean)) {
        const vs = [t, t.replace(/(en|s)$/, '')].filter((x) => x.length >= 2);
        if (!vs.some((v) => hay.includes(v))) return false;
      }
    }
    return true;
  });
  $('#bu-prod-n').forEach((s) => zetTekst(s, rows.length + ' van ' + pr.data.length));
  if (!rows.length) { el.replaceChildren(mk('p', 'bu-muted', 'Geen producten met deze filters.')); return; }
  /* Zonder zoekwoord of filter eerst een korte lijst; de rest achter een knop */
  const MAX = 10, kort = !BU.prodAlles && !F.q && !F.nu && !F.moment && !F.bak && rows.length > MAX;
  const meer = mk('button', 'bu-btn ghost bu-block', BU.prodAlles ? 'Toon minder' : 'Toon alle ' + rows.length + ' producten', {type: 'button'});
  meer.addEventListener('click', () => { BU.prodAlles = !BU.prodAlles; dash.draw('ruiltabel'); });
  el.replaceChildren(...(kort ? rows.slice(0, MAX) : rows).map((p) => {
    const [ok, why] = BU.mag(p, n);
    const c = mk('div', 'bu-prod' + (ok ? '' : ' no'), null, {'data-key': encodeURIComponent(p.product)});
    if (p.bak && BAKKLEUR[p.bak]) c.style.borderLeftColor = BAKKLEUR[p.bak];
    const h = mk('div', 'bu-prod-h'); if (p.bak) h.append(chip(p.bak));
    h.append(mk('b', null, p.product)); if (p.portie) h.append(mk('span', 'bu-muted', p.portie));
    c.append(h);
    const nums = [p.kh == null ? '' : p.kh + ' g KH', p.na == null ? '' : p.na + ' mg Na', p.vet == null ? '' : p.vet + ' g vet'].filter(Boolean).join(' · ');
    if (nums) c.append(mk('div', 'bu-prod-n bu-muted', nums));
    const st = mk('div', 'bu-prod-s'); st.append(mk('span', ok ? 'bu-ok' : 'bu-ba', (ok ? '✓ Mag bij ronde ' + n : '✗ Niet bij ronde ' + n) + (why ? ': ' + why : '')));
    const wanneer = [p.overdag ? 'overdag ' + p.overdag : '', p.snachts ? "'s nachts " + p.snachts : ''].filter(Boolean).join(', ');
    if (wanneer) st.append(mk('span', 'bu-muted', ' · ' + wanneer));
    c.append(st);
    if (p.opmerking) c.append(mk('div', 'bu-prod-s bu-muted', p.opmerking));
    return c;
  }));
  if (kort || (BU.prodAlles && rows.length > MAX && !F.q && !F.nu && !F.moment && !F.bak)) el.append(meer);
});
dash.draw('schema', (tb) => {
  const s = dash.data('schema');
  if (s.status !== 'ok') { const tr = mk('tr'); tr.append(mk('td', null, s.status === 'error' ? 'Schema kon niet laden.' : '—', {colspan: '5'})); tb.replaceChildren(tr); return; }
  loadBinColors();
  const cm = BU.schemaRow(Math.max(BU.cur() + 1, 1)).m;
  tb.replaceChildren(...s.data.map((r) => {
    const tr = mk('tr', +r.ronde === cm ? 'cur' : '');
    const k = BU.keuze(+r.ronde);
    const tg = mk('td'); if (r.bak) tg.append(chip(r.bak)); tg.append(document.createTextNode(k ? k.greep + ' (gekozen)' : r.greep));
    tr.append(mk('td', 'n', String(r.ronde)), mk('td', null, r.fles), tg, mk('td', 'n', r.kh == null ? '–' : String(r.kh)), mk('td', 'n', r.na == null ? '–' : String(r.na)));
    return tr;
  }));
});

/* ---------- Opslaan ---------- */
async function getDb() { const db = await claude.use('db'); if (!db) throw new Error('geen db'); return db; }
function unsaved(ok) { document.querySelectorAll('.bu-unsaved').forEach((p) => { p.hidden = ok; }); return ok; }
BU.save = async function (path, row) { try { const db = await getDb(); await db.doc(path).set(BU.sim ? Object.assign({test: true}, row) : row); return unsaved(true); } catch (e) { return unsaved(false); } };
BU.add = async function (path, row) { try { const db = await getDb(); await db.collection(path).add(BU.sim ? Object.assign({test: true}, row) : row); return unsaved(true); } catch (e) { return unsaved(false); } };
BU.del = async function (path) { try { const db = await getDb(); await db.doc(path).delete(); return unsaved(true); } catch (e) { return unsaved(false); } };
/* Precies terugzetten (ongedaan maken): rij zoals hij was, of weg als hij er niet was. Geen test-vlag erbij. */
BU.restore = async function (path, row) {
  if (!row) return BU.del(path);
  try { const db = await getDb(); await db.doc(path).set(row); return unsaved(true); } catch (e) { return unsaved(false); }
};
/* Kopie van een opgeslagen rij zonder id (de id is de documentnaam) */
const schoon = (r) => { if (!r) return null; const c = JSON.parse(JSON.stringify(r)); delete c.id; return c; };

/* ---------- Pagina-sync (alleen attributen) ---------- */
function syncPage() {
  const n = BU.cur(); const r = BU.protoRow(n);
  if (!BU.protoLocal || BU.protoLocal.ronde !== n) BU.protoLocal = {ronde: n, set: new Set((r && r.stappen) || []), fromData: true};
  else if (BU.protoLocal.fromData && r) BU.protoLocal.set = new Set(r.stappen || []);
  const set = BU.protoLocal.set;
  document.querySelectorAll('.bu-proto input[data-stap]').forEach((i) => { i.checked = n > 0 && set.has(+i.dataset.stap); i.disabled = n === 0; });
  binnenKnop(n);
  const lamp = BU.lampNodig(n + 1);
  document.querySelectorAll('#bu-lamp').forEach((l) => { l.hidden = !lamp; });
  const blocked = n <= 12;
  document.querySelectorAll('#bu-caf-add,#bu-cola-add').forEach((b) => { b.disabled = blocked; });
  if (blocked) document.querySelectorAll('#bu-caf-ok,#bu-cola-ok').forEach((b) => { b.hidden = true; });
  /* Formulier op de huidige ronde zetten, maar niet terwijl iemand het open heeft */
  if (!BU.formLoaded && BU.loadRound && dash.data('log').status === 'ok' && !BU.ovStack.includes('bu-logsheet')) { BU.formLoaded = true; BU.loadRound(Math.max(n, 1)); }
  syncPauze();
}
dash.onData(syncPage);

/* ---------- Listeners ---------- */
/* ---------- Vensters en panelen ----------
   Alle vensters zijn .bu-ov (rode vlag, klaarzet-pop-up, tijd aanpassen, alle signalen, logformulier, loperscherm).
   BU.openOv(id) / BU.closeOv(id) houden een stapel bij; BU.back() sluit het bovenste venster, anders terug naar Nu.
   Esc, de terugknop van Android (shim BU_native.back), de achtergrond en knoppen met data-close gebruiken dit. */
function ovSync() {
  BU.ovStack = BU.ovStack.filter((id) => { const e = document.getElementById(id); return e && !e.hidden; });
  $('#bu').forEach((b) => b.classList.toggle('bu-ovopen', BU.ovStack.length > 0));
  $('#bu-flagbtn').forEach((b) => b.setAttribute('aria-expanded', String(BU.ovStack.includes('bu-flag'))));
}
BU.openOv = function (id) {
  const el = document.getElementById(id); if (!el) return;
  if (el.hidden) el.buTerug = document.activeElement;
  BU.ovStack = BU.ovStack.filter((x) => x !== id); BU.ovStack.push(id);
  el.hidden = false; ovSync();
  try { el.focus({preventScroll: true}); } catch (e) {}
};
BU.closeOv = function (id) {
  const el = document.getElementById(id);
  if (el && !el.hidden) {
    if (id === 'bu-logsheet') logDicht();
    el.hidden = true;
    const t = el.buTerug; el.buTerug = null;
    if (t && t.focus && document.contains(t) && !t.closest('[hidden]')) { try { t.focus({preventScroll: true}); } catch (e) {} }
  }
  BU.ovStack = BU.ovStack.filter((x) => x !== id); ovSync();
};
BU.topOv = function () { ovSync(); return BU.ovStack.length ? BU.ovStack[BU.ovStack.length - 1] : null; };
BU.back = function () {
  const top = BU.topOv();
  if (top) { BU.closeOv(top); return true; }
  const tab = document.getElementById('bu');
  if (tab && tab.dataset.tab !== 'tab-nu') { openTab('tab-nu'); window.scrollTo(0, 0); return true; }
  return false;
};
on('#bu-backdrop', 'click', () => { const t = BU.topOv(); if (t) BU.closeOv(t); });
on('.bu-ov [data-close]', 'click', (e) => { const ov = e.currentTarget.closest('.bu-ov'); if (ov) BU.closeOv(ov.id); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && BU.topOv()) { e.preventDefault(); BU.back(); } });
on('#bu-flagbtn', 'click', () => { if (BU.topOv() === 'bu-flag') BU.closeOv('bu-flag'); else BU.openOv('bu-flag'); });
on('#bu-flagclose', 'click', () => BU.closeOv('bu-flag'));
/* Loperscherm: groot aftellen voor de loper; tik of terug = dicht */
on('.bu-loper-open', 'click', () => { BU.openOv('bu-loper'); dash.draw('loper'); });
on('#bu-loper', 'click', () => BU.closeOv('bu-loper'));
on('#bu-start-save', 'click', async () => {
  const i = $('#bu-start-in')[0]; if (!i) return;
  const d = new Date(i.value);
  $('#bu-start-bad').forEach((p) => { p.hidden = !isNaN(d); });
  if (isNaN(d)) return;
  BU.localStart = d; BU.lastRound = BU.cur(); BU.alerted = {}; BU.offset = 0;
  redrawAll();
  const ok = await BU.save('data/crew/instellingen/start', {start: i.value});
  $('#bu-start-ok').forEach((p) => { p.hidden = !ok; });
  clearTimeout(BU.startT); BU.startT = setTimeout(() => $('#bu-start-ok').forEach((p) => { p.hidden = true; }), 3000);
});
/* ---------- Geluid vrijgeven en scherm aan houden ----------
   Telefoons laten pas geluid toe na een tik. Elke tik/toets probeert de AudioContext te starten
   (pointerdown, en ook pointerup/touchend/click: op touch telt pointerdown niet altijd als "gebaar").
   iOS 16.4+: audioSession 'playback' = geluid ook met de stil-schakelaar aan. */
function audioSessie() { try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch (e) {} }
/* Hint "tik om het geluid aan te zetten" alleen zolang het nodig is: geluid aan, maar de telefoon laat het nog niet toe */
function geluidHint() { const loopt = !!(BU.ac && BU.ac.state === 'running'); $('#bu-sound-hint').forEach((p) => { p.hidden = loopt || !BU.sound; }); soundUi(); }
function soundUi() {
  $('#bu-sound').forEach((b) => { b.hidden = !!BU.sound; }); $('#bu-sound-off').forEach((b) => { b.hidden = !BU.sound; });
  const loopt = !!(BU.ac && BU.ac.state === 'running');
  $('#bu-sound-st').forEach((s) => { zetTekst(s, BU.sound ? (loopt ? 'Aan' : 'Aan · tik eerst') : 'Uit'); s.className = 'bu-state ' + (BU.sound && loopt ? 'on' : 'off'); });
}
BU.audioOn = function () {
  audioSessie();
  try {
    BU.ac = BU.ac || new (window.AudioContext || window.webkitAudioContext)();
    if (BU.acHooked !== BU.ac && BU.ac.addEventListener) { BU.ac.addEventListener('statechange', geluidHint); BU.acHooked = BU.ac; }
    if (BU.ac.state !== 'running') {
      const p = BU.ac.resume();
      /* iOS: een stil geluidje binnen het gebaar opent de uitvoer echt */
      try { const s = BU.ac.createBufferSource(); s.buffer = BU.ac.createBuffer(1, 1, 22050); s.connect(BU.ac.destination); s.start(0); } catch (e) {}
      if (p && p.then) p.then(geluidHint, () => {});
    }
  } catch (e) {}
  geluidHint();
  return BU.ac;
};
audioSessie();
on('#bu-sound', 'click', () => {
  BU.sound = true; BU.audioOn(); geluidHint();
  beep(1);
});
on('#bu-test-alarm', 'click', () => {
  BU.sound = true; BU.audioOn(); geluidHint();
  alarm(6, '#f87171');
});
on('#bu-sound-off', 'click', () => { BU.sound = false; geluidHint(); });
/* Alarmvolume: Zacht / Normaal / Hard, en "Probeer" = één korte piep op dat volume */
function volUi() { const v = BU.volume(); $('[data-vol]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vol === v))); }
on('[data-vol]', 'click', (e) => { try { localStorage.setItem('bu-volume', e.currentTarget.dataset.vol); } catch (err) {} volUi(); });
on('#bu-vol-test', 'click', () => { if (BU.audioOn()) toon(BU.ac.currentTime + 0.05, 2600, BU.gain()); });
window.addEventListener('storage', (e) => { if (e.key === 'bu-volume') volUi(); });
volUi();
/* Scherm aan: BU.wake is gezet zolang de crew het wil (ook als het systeem het slot even heeft losgelaten).
   Opnieuw aanvragen bij zichtbaar worden, na een 'release' terwijl de app zichtbaar is, en bij de volgende tik. */
function wakeUi(ok) { $('#bu-wake').forEach((b) => { b.disabled = ok; }); $('#bu-wake-ok').forEach((p) => { p.hidden = !ok; }); if (ok) $('#bu-wake-bad').forEach((p) => { p.hidden = true; }); }
BU.wakeOn = async function () {
  const s = await navigator.wakeLock.request('screen');
  BU.wake = s;
  try {
    s.addEventListener('release', () => {
      if (BU.wake !== s) return; /* vervangen of uitgezet */
      if (!window.AndroidBridge) { $('#bu-wake-ok').forEach((p) => { p.hidden = true; }); $('#bu-wake').forEach((b) => { b.disabled = false; }); }
      if (document.visibilityState === 'visible') setTimeout(() => BU.wakeRefresh(), 1000);
    });
  } catch (e) {}
  return s;
};
BU.wakeRefresh = async function () {
  const w = BU.wake;
  if (!w || BU.wakeBusy || w.released === false || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  BU.wakeBusy = true;
  try { await BU.wakeOn(); if (!window.AndroidBridge) wakeUi(true); } catch (e) {} finally { BU.wakeBusy = false; }
};
on('#bu-wake', 'click', async () => {
  let ok = false;
  try { await BU.wakeOn(); ok = true; } catch (e) {}
  $('#bu-wake').forEach((b) => { b.disabled = ok; }); $('#bu-wake-ok').forEach((p) => { p.hidden = !ok; }); $('#bu-wake-bad').forEach((p) => { p.hidden = ok; });
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (BU.ac && BU.ac.state !== 'running') { try { const p = BU.ac.resume(); if (p && p.then) p.then(geluidHint, () => {}); } catch (e) {} }
  BU.wakeRefresh();
});
/* ---------- Tabs: Nu · Rondes · Voeding · Meer ----------
   Oude namen (links, opgeslagen tab) gaan naar de nieuwe plek. */
const TAB_OUD = {'tab-basecamp': 'tab-nu', 'tab-stats': 'tab-log', 'tab-crew': 'tab-meer'};
function openTab(id) {
  id = TAB_OUD[id] || id;
  const page = document.getElementById(id);
  if (!page || !page.classList.contains('bu-page')) return;
  $('.bu-tab').forEach((t) => { const on = t.dataset.tab === id; t.classList.toggle('on', on); if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); });
  $('.bu-page').forEach((s) => { s.hidden = s.id !== id; });
  $('#bu').forEach((b) => { b.dataset.tab = id; });
  dash.setLink(id);
  if (id === 'tab-meer') vulInstellingen();
  if (id === 'tab-log') tekenGrafieken();
}
on('.bu-tab', 'click', (e) => { openTab(e.currentTarget.dataset.tab); window.scrollTo({top: 0}); });
/* Voeding: segmenten Zoeken | Bakken | Schema | Producten */
function openSeg(seg) {
  if (!document.querySelector('.bu-segp[data-segp="' + seg + '"]')) seg = 'zoeken';
  $('.bu-seg [data-seg]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.seg === seg)));
  $('.bu-segp').forEach((p) => { p.hidden = p.dataset.segp !== seg; });
  try { localStorage.setItem('bu-seg', seg); } catch (e) {}
}
on('.bu-seg [data-seg]', 'click', (e) => { openSeg(e.currentTarget.dataset.seg); window.scrollTo({top: 0}); });
try { openSeg(localStorage.getItem('bu-seg') || 'zoeken'); } catch (e) { openSeg('zoeken'); }
/* Meer: velden vullen met wat nu geldt (niet terwijl iemand typt) */
function vulInstellingen() {
  $('#bu-start-in').forEach((i) => { if (document.activeElement !== i) i.value = toLocalInput(BU.start()); });
  const l = BU.loc();
  $('#bu-lat').forEach((i) => { if (document.activeElement !== i) i.value = String(l.lat); });
  $('#bu-lon').forEach((i) => { if (document.activeElement !== i) i.value = String(l.lon); });
  soundUi();
}
/* Knop of link naar een blok elders: data-goto="id" */
on('[data-goto]', 'click', (e) => {
  const t = document.getElementById(e.currentTarget.dataset.goto); if (!t) return;
  const page = t.closest('.bu-page'); if (page) openTab(page.id);
  const seg = t.closest('.bu-segp'); if (seg) openSeg(seg.dataset.segp);
  t.scrollIntoView({block: 'start'});
});
/* Een melding in de kop: naar Nu */
on('.bu-top .bu-alert', 'click', () => { openTab('tab-nu'); window.scrollTo({top: 0, behavior: 'smooth'}); });
on('#bu-simbar', 'click', () => { openTab('tab-meer'); $('#bu-test').forEach((t) => t.scrollIntoView({block: 'start'})); });
if (location.hash && /^#tab-/.test(location.hash)) openTab(location.hash.slice(1));
let rsT = null;
window.addEventListener('resize', () => { clearTimeout(rsT); rsT = setTimeout(() => { const p = document.getElementById('tab-log'); if (p && !p.hidden) tekenGrafieken(); }, 250); });
const redrawGive = () => { dash.draw('geven'); dash.draw('alternatieven'); dash.draw('zoeker'); };
['smaak', 'vorm', 'temp'].forEach((k) => on('input[name="zk-' + k + '"]', 'change', (e) => { BU.zoek[k] = e.currentTarget.value; dash.draw('zoeker'); }));
on('#bu-prev', 'click', () => { if (BU.kijkRonde() > 1) BU.offset--; redrawGive(); });
on('#bu-next', 'click', () => { BU.offset++; redrawGive(); });
on('#bu-now', 'click', () => { BU.offset = 0; redrawGive(); });
on('#bu-alts', 'toggle', (e) => { if (e.currentTarget.open) dash.draw('alternatieven'); });
async function saveProto(extra) {
  const n = BU.cur(); if (n < 1) return false;
  const r = BU.protoRow(n) || {};
  /* Stappen uit de lokale stand (bevat ook stap 0 = binnen, en stappen die niet op het scherm staan) */
  const set = BU.protoLocal && BU.protoLocal.ronde === n ? BU.protoLocal.set : null;
  const stappen = set ? [...set].sort((a, b) => a - b) : [...$('.bu-proto input[data-stap]')].filter((i) => i.checked).map((i) => +i.dataset.stap);
  /* Correctiehistorie blijft bewaard */
  const keep = Array.isArray(r.correcties) ? {correcties: r.correcties} : {};
  return BU.save('data/crew/protocol/r' + pad(n, 3), Object.assign({ronde: n, stappen, binnen: r.binnen || null}, keep, extra));
}
on('.bu-proto input[data-stap]', 'change', (e) => {
  const n = BU.cur(); const t = e.currentTarget; const s = +t.dataset.stap;
  if (!BU.protoLocal || BU.protoLocal.ronde !== n) BU.protoLocal = {ronde: n, set: new Set()};
  BU.protoLocal.fromData = false;
  if (t.checked) BU.protoLocal.set.add(s); else BU.protoLocal.set.delete(s);
  syncPauze(); saveProto({});
});
/* ---------- Loper is binnen: ongedaan maken en tijd aanpassen ----------
   BU.binnen()           zelfde als de knop; bewaart eerst een snapshot (BU.binnenSnap) voor 10 s ongedaan maken.
   BU.binnenUndo()       zet protocolrij, logrij, stap 0 en het formulier terug zoals vóór de klik.
   BU.binnenCheck(n,t)   pure controle: '' of foutmelding. BU.leesTijd(tekst, n): "20:47:12" -> Date binnen ronde n.
   BU.binnenCorrect(n, t, reden) slaat een aangepaste binnentijd op met historie in protocol.correcties.
   Blokken: data-draw="binnen-undo" (balk onderin), data-draw="binnen-corr" (knop bij de status), dialoog #bu-corr. */
BU.logRow = function (n) { return BU.logRows().find((x) => +x.ronde === n) || null; };
BU.binnenSnap = null; BU.undoMsg = null;
BU.binnen = async function () {
  const n = BU.cur(); if (n < 1) return null;
  const t = new Date(Math.floor(BU.now() / 1000) * 1000);
  const fr = $('#lf-ronde')[0], ft = $('#lf-tijd')[0];
  const snap = {n, t, rt: mmss(t - BU.roundStart(n)), proto: schoon(BU.protoRow(n)), log: schoon(BU.logRow(n)),
    local: BU.protoLocal ? {ronde: BU.protoLocal.ronde, set: [...BU.protoLocal.set], fromData: BU.protoLocal.fromData} : null,
    formRonde: fr ? fr.value : '', formTijd: ft ? ft.value : '', tot: Date.now() + 10000};
  BU.binnenSnap = snap; BU.undoMsg = null;
  dash.draw('binnen-undo');
  BU.binnenBusy = (async () => {
    BU.loadRound(n);
    $('#lf-tijd').forEach((i) => { i.value = snap.rt; });
    const keep = BU.protoLocal && BU.protoLocal.ronde === n ? BU.protoLocal.set : new Set(); keep.add(0);
    BU.protoLocal = {ronde: n, set: keep, fromData: false};
    $('[data-stap="0"]').forEach((i) => { i.checked = true; });
    await saveProto({binnen: t.toISOString()});
    await autoSave();
  })();
  await BU.binnenBusy;
  return snap;
};
BU.binnenUndo = async function () {
  const s = BU.binnenSnap; if (!s) return false;
  BU.binnenSnap = null;
  try { await BU.binnenBusy; } catch (e) {}
  clearTimeout(saveT);
  const ok1 = await BU.restore('data/crew/protocol/r' + pad(s.n, 3), s.proto);
  const ok2 = await BU.restore('data/crew/log/r' + pad(s.n, 3), s.log);
  BU.protoLocal = s.local ? {ronde: s.local.ronde, set: new Set(s.local.set), fromData: s.local.fromData} : null;
  const fr = parseInt(s.formRonde, 10);
  BU.loadRound(fr >= 1 ? fr : s.n);
  $('#lf-ronde').forEach((i) => { i.value = s.formRonde; });
  $('#lf-tijd').forEach((i) => { i.value = s.formTijd; });
  syncPage();
  BU.undoMsg = {tot: Date.now() + 3000, ok: ok1 && ok2};
  dash.draw('binnen-undo');
  return ok1 && ok2;
};
/* Grote knop: eerste tik = binnen; is de loper al binnen, dan opent "Tijd aanpassen" (nooit stil overschrijven) */
on('#bu-binnen', 'click', () => {
  const n = BU.cur(); if (n < 1) return;
  if (BU.isBinnen(n)) { BU.corrOpen(); return; }
  BU.binnen();
  binnenKnop(n); dash.draw('nu-hero');
  if (document.getElementById('bu').dataset.tab !== 'tab-nu') openTab('tab-nu');
  window.scrollTo({top: 0, behavior: 'smooth'});
});
function tekenUndo(el) {
  const now = Date.now();
  if (BU.binnenSnap && now >= BU.binnenSnap.tot) BU.binnenSnap = null;
  const s = BU.binnenSnap, m = BU.undoMsg && now < BU.undoMsg.tot ? BU.undoMsg : null;
  const key = s ? 's' + s.tot : m ? 'm' + m.tot : '';
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.hidden = !key;
  if (s) {
    const b = mk('button', 'bu-btn', 'Ongedaan maken', {type: 'button', id: 'bu-binnen-undo'});
    b.addEventListener('click', () => { BU.binnenUndo(); });
    el.replaceChildren(mk('span', 'bu-snack-t', 'Binnen ' + hms(s.t) + ' · rondetijd ' + s.rt), b);
  } else if (m) el.replaceChildren(mk('span', 'bu-snack-t', m.ok ? '↩ Binnen ongedaan gemaakt' : 'Ongedaan maken is niet (helemaal) opgeslagen'));
  else el.replaceChildren();
}
dash.draw('binnen-undo', {
  mount(el) { const tick = () => tekenUndo(el); tick(); return setInterval(tick, 250); },
  update(el) { tekenUndo(el); },
  unmount(el, t) { clearInterval(t); }
});

/* Tijd aanpassen: alleen tijdens de ronde zelf */
BU.binnenCheck = function (n, t, nowMs) {
  if (!(t instanceof Date) || isNaN(t)) return 'Ongeldige tijd. Typ bijvoorbeeld 20:47:12.';
  const a = BU.roundStart(n), b = BU.roundStart(n + 1);
  if (t.getTime() <= a.getTime()) return 'Te vroeg: ronde ' + n + ' begon om ' + hms(a) + '.';
  if (t.getTime() > b.getTime()) return 'Te laat: ronde ' + (n + 1) + ' begint om ' + hms(b) + '.';
  if (t.getTime() > (nowMs == null ? BU.now() : nowMs)) return 'Die tijd is nog niet geweest.';
  return '';
};
BU.leesTijd = function (txt, n) {
  const d = String(txt || '').match(/\d+/g); if (!d || d.length > 3) return null;
  let h, m, s = 0;
  if (d.length === 1) {
    const x = d[0];
    if (x.length === 6) { h = +x.slice(0, 2); m = +x.slice(2, 4); s = +x.slice(4); }
    else if (x.length === 5) { h = +x.slice(0, 1); m = +x.slice(1, 3); s = +x.slice(3); }
    else if (x.length === 4) { h = +x.slice(0, 2); m = +x.slice(2); }
    else if (x.length === 3) { h = +x.slice(0, 1); m = +x.slice(1); }
    else return null;
  } else { h = +d[0]; m = +d[1]; s = d.length > 2 ? +d[2] : 0; }
  if (!(h <= 23 && m <= 59 && s <= 59)) return null;
  /* De dag kiezen die het dichtst bij het midden van de ronde ligt (ronde kan over middernacht gaan) */
  const mid = BU.roundStart(n).getTime() + 30 * MIN; let best = null;
  for (const off of [-1, 0, 1]) { const c = new Date(mid); c.setDate(c.getDate() + off); c.setHours(h, m, s, 0); if (!best || Math.abs(c - mid) < Math.abs(best - mid)) best = c; }
  return best;
};
BU.binnenCorrect = async function (n, t, reden) {
  if (n !== BU.cur()) return 'Ronde ' + n + ' is voorbij. Aanpassen kan alleen tijdens de ronde zelf.';
  const err = BU.binnenCheck(n, t, BU.now()); if (err) return err;
  reden = String(reden || '').trim(); if (!reden) return 'Kies een reden.';
  const r = BU.protoRow(n); const oud = r && r.binnen ? r.binnen : null;
  if (oud && new Date(oud).getTime() === t.getTime()) return 'Dat is dezelfde tijd als nu opgeslagen.';
  const correcties = (r && Array.isArray(r.correcties) ? r.correcties : []).concat([{oud, nieuw: t.toISOString(), reden, op: new Date(BU.now()).toISOString()}]);
  BU.binnenSnap = null;
  if (!oud) { const keep = BU.protoLocal && BU.protoLocal.ronde === n ? BU.protoLocal.set : new Set(); keep.add(0); BU.protoLocal = {ronde: n, set: keep, fromData: false}; }
  const ok = await saveProto({binnen: t.toISOString(), correcties});
  if (!ok) return 'Opslaan mislukt. Probeer het opnieuw.';
  /* Rondetijd in de log mee aanpassen */
  const rt = mmss(t - BU.roundStart(n));
  const lf = $('#lf-ronde')[0];
  if (lf && parseInt(lf.value, 10) === n) { $('#lf-tijd').forEach((i) => { i.value = rt; }); await autoSave(); }
  else {
    const row = schoon(BU.logRow(n)) || {ronde: n}; delete row.test;
    row.rondetijd = rt; row.opgeslagen = new Date().toISOString();
    await BU.save('data/crew/log/r' + pad(n, 3), row);
  }
  return '';
};
function tekenCorr(el) {
  const n = BU.cur(); const r = n >= 1 ? BU.protoRow(n) : null;
  const c = r && Array.isArray(r.correcties) ? r.correcties : [];
  const key = n + '|' + ((r && r.binnen) || '') + '|' + c.length;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.hidden = n < 1;
  if (n < 1) { el.replaceChildren(); return; }
  const parts = [];
  if (r && r.binnen) {
    const b = mk('button', 'bu-btn', 'Tijd aanpassen', {type: 'button', id: 'bu-corr-open'});
    b.addEventListener('click', () => BU.corrOpen());
    parts.push(b);
    if (c.length) { const l = c[c.length - 1]; parts.push(mk('span', 'bu-corr-tag', 'Tijd aangepast' + (l.oud ? ' (was ' + hms(new Date(l.oud)) + ')' : '') + ': ' + l.reden)); }
  } else {
    const b = mk('button', 'bu-linkbtn', 'Vergeten te drukken? Binnentijd invullen', {type: 'button', id: 'bu-corr-open'});
    b.addEventListener('click', () => BU.corrOpen());
    parts.push(b);
  }
  el.replaceChildren(...parts);
}
dash.draw('binnen-corr', {
  mount(el) { const tick = () => tekenCorr(el); tick(); return setInterval(tick, 1000); },
  update(el) { tekenCorr(el); },
  unmount(el, t) { clearInterval(t); }
});
/* Dialoog #bu-corr */
function corrVeld(id) { return document.getElementById(id); }
function corrPreview() {
  const n = BU.corrN, inp = corrVeld('bu-corr-tijd'); if (!inp || !n) return;
  const t = BU.leesTijd(inp.value, n);
  const err = t ? BU.binnenCheck(n, t, BU.now()) : 'Ongeldige tijd. Typ bijvoorbeeld 20:47:12.';
  $('#bu-corr-rt').forEach((p) => { p.textContent = err ? '' : 'rondetijd ' + mmss(t - BU.roundStart(n)); });
  $('#bu-corr-bad').forEach((p) => { p.textContent = err; p.hidden = !err; });
}
BU.corrOpen = function () {
  const n = BU.cur(); if (n < 1) return;
  BU.corrN = n;
  const r = BU.protoRow(n); const oud = r && r.binnen ? new Date(r.binnen) : null;
  const a = BU.roundStart(n), b = BU.roundStart(n + 1), nu = new Date(Math.floor(BU.now() / 1000) * 1000);
  $('#bu-corr-h').forEach((h) => { h.textContent = (oud ? 'Binnentijd aanpassen' : 'Binnentijd invullen') + ' · ronde ' + n; });
  $('#bu-corr-info').forEach((p) => {
    p.textContent = (oud ? 'Nu opgeslagen: ' + hms(oud) + ' (rondetijd ' + mmss(oud - a) + '). ' : 'Nog geen binnentijd voor deze ronde. ') +
      'Kies een tijd na ' + hms(a) + ' en uiterlijk ' + (b.getTime() <= nu.getTime() ? hms(b) : 'nu (' + hms(nu) + ')') + '.';
  });
  $('#bu-corr-tijd').forEach((i) => { i.value = hms(oud || nu); });
  $('input[name="bu-corr-reden"]').forEach((i) => { i.checked = false; });
  $('#bu-corr-anders').forEach((i) => { i.value = ''; i.hidden = true; });
  corrPreview();
  BU.openOv('bu-corr');
};
BU.corrClose = function () { BU.closeOv('bu-corr'); };
on('#bu-corr-tijd', 'input', corrPreview);
on('#bu-corr-tijd', 'change', () => { const i = corrVeld('bu-corr-tijd'); const t = BU.leesTijd(i.value, BU.corrN); if (t) i.value = hms(t); corrPreview(); });
on('[data-corr-stap]', 'click', (e) => {
  const i = corrVeld('bu-corr-tijd'); if (!i || !BU.corrN) return;
  const t = BU.leesTijd(i.value, BU.corrN) || new Date(Math.floor(BU.now() / 1000) * 1000);
  i.value = hms(new Date(t.getTime() + (+e.currentTarget.dataset.corrStap) * 1000));
  corrPreview();
});
on('input[name="bu-corr-reden"]', 'change', () => {
  const sel = document.querySelector('input[name="bu-corr-reden"]:checked');
  $('#bu-corr-anders').forEach((i) => { i.hidden = !(sel && sel.value === 'Anders'); if (!i.hidden) i.focus(); });
});
on('#bu-corr-cancel', 'click', BU.corrClose);
on('#bu-corr-save', 'click', async () => {
  const n = BU.corrN; const i = corrVeld('bu-corr-tijd');
  const t = BU.leesTijd(i && i.value, n);
  const sel = document.querySelector('input[name="bu-corr-reden"]:checked');
  let reden = sel ? sel.value : '', err = '';
  if (sel && sel.value === 'Anders') { const x = (corrVeld('bu-corr-anders').value || '').trim(); reden = x ? 'Anders: ' + x : ''; if (!x) err = 'Schrijf kort op wat de reden is.'; }
  if (!err) err = t ? BU.binnenCheck(n, t, BU.now()) : 'Ongeldige tijd. Typ bijvoorbeeld 20:47:12.';
  if (!err && !reden) err = 'Kies een reden.';
  if (!err) err = await BU.binnenCorrect(n, t, reden);
  $('#bu-corr-bad').forEach((p) => { p.textContent = err; p.hidden = !err; });
  if (!err) BU.corrClose();
});
/* ---------- Locatie ---------- */
async function setLoc(lat, lon) {
  const ok = isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  $('#bu-loc-bad').forEach((p) => { p.hidden = ok; });
  if (!ok) return;
  BU.localLoc = {lat, lon};
  $('#bu-lat').forEach((i) => { i.value = lat.toFixed(4); }); $('#bu-lon').forEach((i) => { i.value = lon.toFixed(4); });
  redrawAll();
  await BU.save('data/crew/instellingen/locatie', {lat, lon});
}
on('#bu-loc-save', 'click', () => { const a = $('#bu-lat')[0], b = $('#bu-lon')[0]; setLoc(parseFloat(a && a.value), parseFloat(b && b.value)); });
on('#bu-loc-geo', 'click', () => {
  try { navigator.geolocation.getCurrentPosition((p) => setLoc(p.coords.latitude, p.coords.longitude), () => { $('#bu-loc-bad').forEach((p) => { p.hidden = false; }); }, {timeout: 10000}); }
  catch (e) { $('#bu-loc-bad').forEach((p) => { p.hidden = false; }); }
});

/* ---------- Testmodus ---------- */
function simShow() {
  $('#bu-simbar').forEach((p) => { p.hidden = !BU.sim; }); $('#sim-stop').forEach((b) => { b.disabled = false; });
  $('#sim-5,#sim-plus').forEach((b) => { b.disabled = !BU.sim; });
}
/* Klok naar minuut m van testronde n (testmodus) */
function simNaar(m) {
  const inp = $('#sim-ronde')[0]; const n = Math.max(1, parseInt(inp && inp.value, 10) || 7);
  BU.sim = BU.roundStart(n).getTime() + m * 60000 - Date.now();
  BU.lastRound = n; BU.offset = 0; BU.alerted = {}; BU.formLoaded = true;
  simShow(); redrawAll(); BU.loadRound(n);
  openTab('tab-nu'); window.scrollTo({top: 0, behavior: 'smooth'});
  return n;
}
on('#sim-start', 'click', () => { simNaar(0.1); });
on('#sim-go', 'click', () => { const n = simNaar(50); if (!BU.isBinnen(n)) { BU.binnen(); binnenKnop(n); dash.draw('nu-hero'); } });
on('#sim-plus', 'click', () => { if (!BU.sim) return; BU.sim += 5 * 60000; dash.draw('nu-hero'); });
on('#sim-5', 'click', () => {
  if (!BU.sim) return;
  const n = BU.cur(); BU.sim += BU.roundStart(n + 1).getTime() - BU.now() - 310000; BU.alerted = {};
});
on('#sim-stop', 'click', async () => {
  /* Eerst vensters dicht zonder nog iets op te slaan (een openstaande wijziging zou anders als echte rij blijven staan) */
  clearTimeout(saveT); saveT = null;
  BU.ovStack.slice().forEach((id) => BU.closeOv(id));
  for (const [id, path] of [['log', 'data/crew/log'], ['protocol', 'data/crew/protocol'], ['cafeine', 'data/crew/cafeine'], ['keuzes', 'data/crew/keuze']]) {
    const d = dash.data(id); if (d.status !== 'ok') continue;
    for (const r of d.data) if (r.test) await BU.del(path + '/' + r.id);
  }
  BU.sim = 0; BU.lastRound = BU.cur(); BU.offset = 0; BU.alerted = {}; BU.formLoaded = false;
  BU.binnenSnap = null; BU.undoMsg = null;
  simShow(); redrawAll(); dash.draw('binnen-undo'); dash.draw('nu-hero');
});
simShow();
/* Klaarzet-pop-up bij de start van een nieuwe ronde (met piep) */
BU.showPop = function () {
  if (BU.ovStack.includes('bu-loper')) BU.closeOv('bu-loper');
  BU.openOv('bu-pop'); dash.draw('pop'); beep(2);
};
on('#bu-pop-ok', 'click', () => BU.closeOv('bu-pop'));
on('#bu-pop-anders', 'click', () => { BU.closeOv('bu-pop'); BU.naarZoeken(); });
on('#sim-pop', 'click', () => BU.showPop());
BU.sound = true;
soundUi();
/* Eerste tik waar dan ook: geluid vrijgeven (en scherm-aan opnieuw vragen als het systeem het had losgelaten) */
['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'].forEach((ev) => document.addEventListener(ev, () => {
  if (!BU.ac || BU.ac.state !== 'running') BU.audioOn();
  if (BU.wake && BU.wake.released === true) BU.wakeRefresh();
}, true));
on('#bu-caf-add', 'click', () => {
  if (BU.cur() <= 12) return;
  const over = !!BU.cafOver(BU.cur(), BU.now(), 100);
  $('#bu-caf-vroeg').forEach((p) => { p.hidden = !over; });
  $('#bu-caf-ok').forEach((b) => { b.hidden = false; });
  clearTimeout(BU.cafT); BU.cafT = setTimeout(() => $('#bu-caf-ok').forEach((b) => { b.hidden = true; }), 8000);
});
on('#bu-caf-ok', 'click', async () => {
  $('#bu-caf-ok').forEach((b) => { b.hidden = true; });
  const n = BU.cur(); if (n <= 12) return;
  await BU.add('data/crew/cafeine', {ronde: n, mg: 100, wat: 'gel', tijd: new Date().toISOString()});
});
on('#bu-cola-add', 'click', () => {
  if (BU.cur() <= 12) return;
  const over = !!BU.cafOver(BU.cur(), BU.now(), 50);
  $('#bu-caf-vroeg').forEach((p) => { p.hidden = !over; });
  $('#bu-cola-ok').forEach((b) => { b.hidden = false; });
  clearTimeout(BU.colaT); BU.colaT = setTimeout(() => $('#bu-cola-ok').forEach((b) => { b.hidden = true; }), 8000);
});
on('#bu-cola-ok', 'click', async () => {
  $('#bu-cola-ok').forEach((b) => { b.hidden = true; });
  const n = BU.cur(); if (n <= 12) return;
  await BU.add('data/crew/cafeine', {ronde: n, mg: 50, wat: 'cola', tijd: new Date().toISOString()});
});
on('#bu-caf-undo', 'click', async () => {
  const g = dash.data('cafeine'); if (g.status !== 'ok') return;
  const e = BU.etmaal(Math.max(BU.cur(), 1));
  const rows = g.data.filter((r) => BU.etmaal(+r.ronde || 0) === e).sort((a, b) => String(a.tijd).localeCompare(String(b.tijd)));
  const last = rows[rows.length - 1]; if (last) await BU.del('data/crew/cafeine/' + last.id);
});

/* ---------- Logformulier (paneel #bu-logsheet) ----------
   Het formulier staat altijd op één ronde (BU.formN). Snel loggen op Nu gebruikt hetzelfde formulier.
   Een getypte wijziging wordt na 1 s opgeslagen; bij wisselen van ronde of sluiten eerst opslaan. */
function cafInRound(n) { const g = dash.data('cafeine'); return g.status === 'ok' ? g.data.filter((r) => +r.ronde === n).reduce((s, r) => s + (+r.mg || 0), 0) : 0; }
function flushSave() { if (!saveT) return; clearTimeout(saveT); saveT = null; autoSave(BU.formN); }
BU.fillForm = function (r, quiet) {
  if (!form) return;
  flushSave();
  for (const k of ['ronde', 'rondetijd', 'greepWat', 'flesWat', 'cafeine', 'plasKleur', 'poepSoort', 'pijn', 'voeten', 'opmerking']) if (form.elements[k]) form.elements[k].value = r[k] == null ? '' : String(r[k]);
  for (const k of ['fles', 'greep', 'greepWaar', 'plas', 'poep', 'maag', 'energie', 'slaperig', 'misselijk', 'kramp', 'temp', 'dorst', 'helder']) form.querySelectorAll('input[name="' + k + '"]').forEach((i) => { i.checked = r[k] != null && String(r[k]) === i.value; });
  BU.formN = +r.ronde;
  $('#lf-ok,#lf-bad').forEach((p) => { p.hidden = true; });
  if (!quiet) BU.openOv('bu-logsheet');
};
BU.loadRound = function (n) {
  if (!form) return;
  flushSave();
  form.reset();
  const r = BU.logRows().find((x) => +x.ronde === n);
  if (r) BU.fillForm(r, true); else $('#lf-ronde').forEach((i) => { i.value = String(n); });
  BU.formN = n;
  $('#lf-ok,#lf-bad').forEach((p) => { p.hidden = true; });
};
/* Paneel openen voor ronde n */
BU.openLog = function (n) { if (n >= 1 && n !== BU.formN) BU.loadRound(n); BU.openOv('bu-logsheet'); };
/* Paneel dicht: openstaande wijziging opslaan; stond het op een andere ronde, terug naar de huidige */
function logDicht() {
  flushSave();
  const n = Math.max(BU.cur(), 1);
  if (BU.formN !== n) BU.loadRound(n);
  dash.draw('snel');
}
on('#bu-meer-invullen', 'click', () => BU.openLog(Math.max(BU.cur(), 1)));
on('#bu-vorige-log', 'click', () => BU.openLog(BU.cur() - 1));
BU.geef = function (greep, fles, caf, waar) {
  if (!form) return;
  const cur = Math.max(BU.cur(), 1);
  if (parseInt(form.elements.ronde.value, 10) !== cur) BU.loadRound(cur);
  if (greep != null) $('#lf-gw').forEach((i) => { i.value = greep; });
  if (fles) $('#lf-fw').forEach((i) => { i.value = fles; });
  if (waar) form.querySelectorAll('input[name="greepWaar"]').forEach((i) => { i.checked = i.value === waar; });
  if (waar === 'mee de ronde in') form.querySelectorAll('input[name="greep"]').forEach((i) => { i.checked = i.value === '✓'; });
  clearTimeout(saveT); saveT = null;
  autoSave();
  if (waar) BU.tickStap(5);
  $('.bu-geef-ok').forEach((p) => { p.hidden = false; });
  $('.bu-geef-caf').forEach((p) => { p.hidden = !caf; });
  clearTimeout(BU.geefT); BU.geefT = setTimeout(() => $('.bu-geef-ok,.bu-geef-caf').forEach((p) => { p.hidden = true; }), caf ? 10000 : 4000);
};
BU.kies = async function (n, o) {
  const sr = BU.schemaRow(n).row;
  const row = {ronde: n, greep: o.gg, fles: o.gf || (sr ? sr.fles : ''), kh: o.extra ? null : o.kh, na: o.extra ? null : o.na, bak: String(o.p.bak || ''), cafeine: +o.p.cafeine || 0};
  const ok = await BU.save('data/crew/keuze/r' + pad(n, 3), row);
  if (!ok) return;
  $('.bu-kies-ok').forEach((p) => { p.hidden = false; });
  $('.bu-geef-caf').forEach((p) => { p.hidden = !row.cafeine; });
  clearTimeout(BU.kiesT); BU.kiesT = setTimeout(() => $('.bu-kies-ok,.bu-geef-caf').forEach((p) => { p.hidden = true; }), row.cafeine ? 10000 : 4000);
  /* Terug naar Nu: daar staat de keuze bij Klaarzetten */
  openTab('tab-nu');
  $('#geven').forEach((g) => g.scrollIntoView({block: 'start', behavior: 'smooth'}));
};
if (form) {
  form.addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(saveT); saveT = null; autoSave(); });
  form.addEventListener('change', (e) => {
    /* Ander rondenummer: die ronde laden, niet opslaan (anders zou die ronde overschreven worden) */
    if (e.target.name === 'ronde') { const n = parseInt(e.target.value, 10); if (n >= 1) { const keep = BU.formN; e.target.value = String(keep); BU.loadRound(n); } return; }
    clearTimeout(saveT); saveT = null; autoSave();
  });
  form.addEventListener('input', (e) => { if (!e.target.matches('input[type="text"],textarea')) return; clearTimeout(saveT); saveT = setTimeout(() => { saveT = null; autoSave(); }, 1000); });
}
/* Slaat het formulier op als ronde nOver (of het rondenummer in het formulier). Geeft true/false. */
async function autoSave(nOver) {
  if (!form) return false;
  const fd = new FormData(form); const n = nOver >= 1 ? nOver : parseInt(fd.get('ronde'), 10);
  $('#lf-ok').forEach((p) => { p.hidden = true; });
  $('#lf-bad').forEach((p) => { p.hidden = n >= 1; });
  if (!(n >= 1)) return false;
  const num = (k) => { const v = fd.get(k); return v === null || v === '' ? null : Number(v); };
  const txt = (k) => String(fd.get(k) || '').trim();
  const cafV = fd.get('cafeine');
  const row = {ronde: n, rondetijd: txt('rondetijd'), fles: txt('fles'), flesWat: txt('flesWat'), greepWat: txt('greepWat'), greepWaar: txt('greepWaar'), greep: txt('greep'),
    cafeine: cafV === null || cafV === '' ? cafInRound(n) : Number(cafV), plas: txt('plas'), plasKleur: txt('plasKleur'), poep: txt('poep'), poepSoort: txt('poepSoort'),
    maag: num('maag'), energie: num('energie'), slaperig: num('slaperig'), misselijk: txt('misselijk'), kramp: txt('kramp'), temp: txt('temp'), dorst: txt('dorst'), helder: txt('helder'), pijn: txt('pijn'), voeten: txt('voeten'), opmerking: txt('opmerking'), opgeslagen: new Date().toISOString()};
  const ok = await BU.save('data/crew/log/r' + pad(n, 3), row);
  $('#lf-ok').forEach((p) => { p.hidden = !ok; });
  return ok;
}
on('#lf-clear', 'click', () => { BU.loadRound(Math.max(BU.cur(), 1)); });
on('#bu-csv', 'click', async () => {
  const cols = ['ronde', 'rondetijd', 'binnen', 'binnenAangepast', 'aanpasReden', 'fles', 'greepWat', 'greepWaar', 'greep', 'flesWat', 'cafeine', 'plas', 'plasKleur', 'poep', 'poepSoort', 'maag', 'energie', 'slaperig', 'misselijk', 'kramp', 'temp', 'dorst', 'helder', 'pijn', 'voeten', 'opmerking', 'opgeslagen'];
  const esc = (v) => { const s = v == null ? '' : String(v); return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  /* Binnentijd en correcties uit het protocol */
  const metProto = (r) => {
    const p = BU.protoRow(+r.ronde); const c = p && Array.isArray(p.correcties) ? p.correcties : [];
    const b = p && p.binnen ? new Date(p.binnen) : null;
    return Object.assign({}, r, {binnen: b && !isNaN(b) ? hms(b) : '', binnenAangepast: b ? (c.length ? 'ja' : 'nee') : '', aanpasReden: c.map((x) => x.reden).join(' | ')});
  };
  const csv = '﻿' + [cols.join(';'), ...BU.logRows().map((r) => cols.map((c) => esc(metProto(r)[c])).join(';'))].join('\r\n');
  try {
    const dl = await claude.use('downloads'); if (!dl) throw new Error('x');
    await dl.save({filename: 'rondelog-' + dmy(new Date()) + '.csv', data: csv});
  } catch (e) { $('#bu-csv-fallback').forEach((t) => { t.value = csv; t.hidden = false; }); }
});
on('#bu-log-wis', 'click', () => {
  $('#bu-log-wis-ok,#bu-log-wis-msg').forEach((b) => { b.hidden = false; });
  $('#bu-log-wis-done').forEach((p) => { p.hidden = true; });
  clearTimeout(BU.wisT); BU.wisT = setTimeout(() => $('#bu-log-wis-ok,#bu-log-wis-msg').forEach((b) => { b.hidden = true; }), 10000);
});
on('#bu-log-wis-ok', 'click', async () => {
  $('#bu-log-wis-ok,#bu-log-wis-msg').forEach((b) => { b.hidden = true; });
  const d = dash.data('log'); if (d.status !== 'ok') return;
  let ok = true;
  for (const r of d.data) if (!(await BU.del('data/crew/log/' + r.id))) ok = false;
  BU.formLoaded = false; BU.loadRound(Math.max(BU.cur(), 1));
  $('#bu-log-wis-done').forEach((p) => { p.hidden = !ok; });
});
on('#rf-q', 'input', (e) => { BU.filter.q = e.currentTarget.value.trim(); dash.draw('ruiltabel'); });
['rf-nu', 'rf-moment', 'rf-bak'].forEach((id) => on('#' + id, 'change', (e) => {
  const t = e.currentTarget;
  if (id === 'rf-nu') BU.filter.nu = t.checked; else if (id === 'rf-moment') BU.filter.moment = t.value; else BU.filter.bak = t.value;
  dash.draw('ruiltabel');
}));
})();
