(function () {
const H = 3600000;
const KAF_MAX = 498;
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
/* Geen wedstrijd gepland: de starttijd staat op 1 jan 2100 20:00 (instellingen/start {start, geen: true}).
   Alles rekent dan gewoon door (ronde 0, geen alarmen); oudere versies van de app tellen af naar 2100. */
const GEEN_JAAR = 2100;
BU.geenStart = () => new Date(GEEN_JAAR, 0, 1, 20, 0, 0, 0);
BU.geen = () => BU.start().getFullYear() >= GEEN_JAAR;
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
/* ---------- Wedstrijd beëindigen ----------
   instellingen/einde = {tijd (ISO), ronde}; in de testmodus instellingen/einde-test (wordt bij "Stop test" gewist).
   Telt alleen als het einde ná de huidige start ligt: een nieuwe, latere starttijd = nieuwe wedstrijd.
   Na het einde blijft BU.cur op de laatste ronde staan en zijn alle alarmen en meldingen uit.
   BU.eindeLokaal[id]: rij of null zodra deze telefoon het zelf zet (werkt dan meteen, ook als opslaan nog loopt). */
BU.eindeLokaal = {};
BU.eindeId = () => (BU.sim ? 'einde-test' : 'einde');
BU.einde = function () {
  const id = BU.eindeId();
  let r;
  if (Object.prototype.hasOwnProperty.call(BU.eindeLokaal, id)) r = BU.eindeLokaal[id];
  else { const s = dash.data('instellingen'); r = s.status === 'ok' ? s.data.find((x) => x.id === id) || null : null; }
  const t = r && r.tijd ? new Date(r.tijd).getTime() : NaN;
  return isNaN(t) || t < BU.start().getTime() ? null : {t, tijd: new Date(t)};
};
BU.gestopt = () => !!BU.einde();
BU.cur = function (t = BU.now()) {
  const st = BU.start().getTime(); const e = BU.einde();
  if (e && t > e.t) t = e.t;
  return t < st ? 0 : Math.floor((t - st) / H) + 1;
};
/* Gelopen rondes: de laatste ronde telt alleen mee als de loper binnen is gekomen */
BU.rondesGelopen = function () {
  const n = BU.cur(); if (n < 1) return 0;
  const l = BU.logRow(n);
  return BU.isBinnen(n) || (l && BU.sec(l.rondetijd)) ? n : n - 1;
};
BU.roundStart = function (n) { return new Date(BU.start().getTime() + (n - 1) * H); };
BU.isDay = function (n) { const h = BU.roundStart(Math.max(n, 1)).getHours(); return h >= 8 && h <= 19; };
BU.etmaal = (n) => Math.ceil(n / 24);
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
/* Geen regels meer voor dag, nacht of vanaf welke ronde (velden dagOk, nachtOk en vanafRonde blijven in de data staan).
   Cafeïne mag altijd, met de waarschuwing en de teller (BU.cafOver). */
BU.mag = function (p, n) {
  if (p.verboden) return [false, p.opmerking || 'niet toegestaan'];
  if (p.soort === 'verzorging') return [true, p.overdag === 'na overleg' ? 'alleen na overleg' : ''];
  if (+p.cafeine > 0) return [true, 'cafeïne: alleen na overleg'];
  if (p.soort === 'extra') return [true, 'alleen bij water, Carb Only of kramp'];
  if (p.product === 'Noodles') return [true, 'af en toe, niet 2 rondes achter elkaar'];
  return [true, ''];
};
/* ---------- Drinken: eerst de fles, dan het eten dat erbij past ----------
   Per fles koolhydraten en natrium. Water en water + capsules krijgen 2 grepen (zoals in het plan). */
const DRANKEN = [
  {k: 'CE', naam: 'Carb & Electrolyte', kh: 30, na: 500},
  {k: 'CECO', naam: 'CE + 1 portie CO', kh: 60, na: 500},
  {k: 'CO', naam: 'Carb Only', kh: 30, na: 0},
  {k: 'CO2', naam: 'Carb Only + 2 capsules', kh: 30, na: 500},
  {k: 'W2', naam: 'Water + 2 capsules', kh: 0, na: 500, grepen: 2},
  {k: 'W', naam: 'Water', kh: 0, na: 0, grepen: 2}
];
BU.DRANKEN = DRANKEN;
/* Tekst uit het schema of een keuze ("Carb Only", "CE + 1 portie CO", "Water + 2 capsules") -> drank */
BU.fles = function (f) {
  f = String(f || '').trim(); const cap = /capsule/i.test(f);
  if (/^(CE|Carb & Electrolyte)\s*\+\s*(1 portie )?(CO|Carb Only)/i.test(f)) return DRANKEN[1];
  if (/^(Carb Only|CO\b)/i.test(f)) return cap ? DRANKEN[3] : DRANKEN[2];
  if (/^(gewoon )?water/i.test(f)) return cap ? DRANKEN[4] : DRANKEN[5];
  return DRANKEN[0];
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
/* ---------- Doel per ronde (fles + greep), per wedstrijd in te stellen onder Meer › Start ----------
   instellingen/doel = {khMin, khMax, naMin, naMax, vMin, vMax}; zonder rij (of veld) geldt DOEL_STD. vMin/vMax = vocht in ml.
   Tijdens de wedstrijd: instellingen/doel-vanaf {lijst: JSON [{vanaf, naam, khMin, ...}]}; geldt vanaf die ronde.
   In de testmodus doel-vanaf-test (wordt bij "Stop test" gewist). */
const DOEL_STD = {khMin: 50, khMax: 60, naMin: 400, naMax: 700, vMin: 450, vMax: 750};
BU.DOEL_STD = DOEL_STD;
function leesDoelRij(r, d) { if (r) for (const k of Object.keys(DOEL_STD)) if (r[k] != null && r[k] !== '' && isFinite(+r[k])) d[k] = +r[k]; return d; }
BU.doelBasis = function () {
  const s = dash.data('instellingen'); const r = s.status === 'ok' ? s.data.find((x) => x.id === 'doel') : null;
  return leesDoelRij(r, Object.assign({}, DOEL_STD));
};
BU.doelVanafId = () => (BU.sim ? 'doel-vanaf-test' : 'doel-vanaf');
BU.doelWissels = function () {
  const s = dash.data('instellingen'); const r = s.status === 'ok' ? s.data.find((x) => x.id === BU.doelVanafId()) : null;
  let a = []; try { a = JSON.parse(r && r.lijst || '[]'); } catch (e) { a = []; }
  return (Array.isArray(a) ? a : []).filter((x) => x && +x.vanaf >= 1).sort((x, y) => x.vanaf - y.vanaf);
};
/* Doel voor ronde n: het basisdoel, of de laatste wijziging die bij ronde n al geldt. Zonder n: het basisdoel. */
BU.doel = function (n) {
  const d = BU.doelBasis(); if (!(n >= 1)) return d;
  const w = BU.doelWissels().filter((x) => +x.vanaf <= n).pop();
  if (w) { leesDoelRij(w, d); d.vanaf = +w.vanaf; d.naam = w.naam || ''; }
  return d;
};
BU.doelKort = (d = BU.doel()) => d.khMin + '–' + d.khMax + ' g KH, ' + d.naMin + '–' + d.naMax + ' mg Na, ' + d.vMin + '–' + d.vMax + ' ml';
BU.doelLang = (d = BU.doel()) => d.khMin + ' tot ' + d.khMax + ' g koolhydraten, ' + d.naMin + ' tot ' + d.naMax + ' mg natrium en ' + d.vMin + ' tot ' + d.vMax + ' ml vocht';
/* Hoe ver een combinatie van het midden van het doel zit (lager = beter) */
BU.doelScore = function (o, d = BU.doel()) {
  const km = (d.khMin + d.khMax) / 2, nm = (d.naMin + d.naMax) / 2;
  return Math.abs((o.kh == null ? km : o.kh) - km) + Math.abs((o.na == null ? nm : o.na) - nm) / 50;
};
function khClass(kh, d = BU.doel()) { return kh >= d.khMin && kh <= d.khMax ? 'bu-ok' : 'bu-wa'; }
function naClass(na, d = BU.doel()) { return na >= d.naMin && na <= d.naMax ? 'bu-ok' : 'bu-wa'; }
function mlClass(ml, d = BU.doel()) { return ml >= d.vMin && ml <= d.vMax ? 'bu-ok' : 'bu-wa'; }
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
  waarsch: [['path', {d: 'M12 3.5 2.5 20h19z'}], ['path', {d: 'M12 10v4.5M12 17.5h.01'}]],
  /* Snel loggen: misselijk, ja/nee-klachten, temperatuur, toilet */
  misselijk1: FACE.concat([['path', {d: 'M8.5 14.5a4.5 4.5 0 0 0 7 0'}]]),
  misselijk2: FACE.concat([['path', {d: 'M8 15.5c1.3-1.3 2.7 1.3 4 0s2.7-1.3 4 0'}]]),
  misselijk3: [['circle', {cx: 12, cy: 12, r: 9}], ['path', {d: 'M8 8.5l2 2M10 8.5l-2 2M14 8.5l2 2M16 8.5l-2 2M8 16c1.3-1.3 2.7 1.3 4 0s2.7-1.3 4 0'}]],
  check: [['path', {d: 'M5 12.5l4.5 4.5L19 7.5'}]],
  vraag: [['circle', {cx: 12, cy: 12, r: 9}], ['path', {d: 'M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1 1-1.1 1.8v.5M12 17h.01'}]],
  kramp: [['path', {d: 'M13 2.5 5 13.5h6l-1 8 8-11h-6z'}]],
  dorst: [['path', {d: 'M12 3.5s-6 6.4-6 10.5a6 6 0 0 0 12 0c0-4.1-6-10.5-6-10.5z'}]],
  koud: [['path', {d: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5 12 6.5l2.5-2M9.5 19.5l2.5-2 2.5 2'}]],
  temp: [['path', {d: 'M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0z'}], ['path', {d: 'M12 9v7'}]],
  warm: [['circle', {cx: 12, cy: 12, r: 4}], ['path', {d: 'M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8'}]],
  poepHard: [['circle', {cx: 6.5, cy: 13, r: 2.5}], ['circle', {cx: 12, cy: 11, r: 2.5}], ['circle', {cx: 17.5, cy: 13, r: 2.5}]],
  poepNormaal: [['rect', {x: 3, y: 8.5, width: 18, height: 7, rx: 3.5}]],
  poepZacht: [['path', {d: 'M4 16.5c0-3 2-4.5 4-4.5.5-2 2-3.5 4-3.5s3.5 1.5 4 3.5c2 0 4 1.5 4 4.5z'}]],
  poepWater: [['path', {d: 'M3 9c1.5 1.5 3 1.5 4.5 0s3-1.5 4.5 0 3 1.5 4.5 0 3-1.5 4.5 0M3 15c1.5 1.5 3 1.5 4.5 0s3-1.5 4.5 0 3 1.5 4.5 0 3-1.5 4.5 0'}]],
  poepBloed: [['path', {d: 'M12 3.5s-6 6.4-6 10.5a6 6 0 0 0 12 0c0-4.1-6-10.5-6-10.5z', fill: 'currentColor'}]]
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
function redrawAll() { ['geven', 'standaard', 'nodig', 'pop', 'alternatieven', 'zoeker', 'doel-info', 'lamp-info', 'loc-info', 'caf', 'ruiltabel', 'proto-timer', 'nu-sub', 'klaar', 'snel', 'bijsturen', 'bijsturen-alle', 'logtabel', 'loper', 'einde-st'].forEach((d) => dash.draw(d)); syncPage(); }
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
      const e = BU.einde();
      /* Beëindigd: geen aftellen meer, alleen wanneer het stopte */
      const geen = !e && BU.geen();
      const t = e ? hm(e.tijd) : geen ? '–' : BU.aftelTekst(ms);
      const l = e ? 'beëindigd om' : geen ? 'geen start' : 'start R' + (n + 1) + ' · ' + hm(nextD);
      if (tv.textContent !== t) tv.textContent = t;
      const lang = t.length > 5 ? '1' : '';
      if ((el.dataset.lang || '') !== lang) el.dataset.lang = lang;
      if (lv.textContent !== l) lv.textContent = l;
      const fase = e ? '' : ms <= 3 * 60000 ? '3' : ms <= 5 * 60000 ? '5' : '';
      if ((el.dataset.fase || '') !== fase) el.dataset.fase = fase;
      /* Voortgangsbalk: hoeveel van het huidige uur is verstreken */
      const bar = document.getElementById('bu-hbar');
      if (bar) { const p = n >= 1 && !e ? Math.min(100, Math.max(0, 100 - ms / H * 100)) : 0; bar.style.width = p.toFixed(1) + '%'; const c = fase ? 'f' + fase : ''; if (bar.className !== c) bar.className = c; }
    };
    tick(); return setInterval(tick, 500);
  },
  unmount(el, t) { clearInterval(t); }
});
dash.draw('nu-sub', (el) => {
  const st = BU.start(); const n = BU.cur(); const nn = Math.max(n, 1);
  const e = BU.einde();
  if (!e && BU.geen()) { el.textContent = 'Geen wedstrijd gepland. Kies een starttijd bij Meer › Wedstrijd › Nieuwe wedstrijd.'; return; }
  const fase = e ? 'beëindigd om ' + hm(e.tijd) + ' in ronde ' + n : n === 0 ? 'nog niet gestart' : (BU.isDay(nn) ? 'overdag' : "'s nachts") + ', etmaal ' + BU.etmaal(nn);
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
/* Soorten piep: standaard (snel achter elkaar), 'bel' (los te tellen, zoals de bellen bij de wedstrijd)
   en 'laag' (lagere toon, voor de eigen waarschuwing op 5 minuten: geen bel). */
const PIEP = {std: {f: [2600, 2000], pauze: 0.1}, bel: {f: [2600, 2000], pauze: 0.55}, laag: {f: [1400, 1050], pauze: 0.1}};
function beep(times, soort) {
  if (!BU.sound) return;
  const s = PIEP[soort] || PIEP.std;
  /* Bij een bel trilt het net zo vaak als er gebeld wordt */
  const tril = soort === 'bel' ? Array.from({length: times * 2 - 1}, (_, i) => (i % 2 ? 500 : 400)) : times >= 3 ? [400, 150, 400, 150, 400] : [400, 150, 400];
  try { navigator.vibrate && navigator.vibrate(tril); } catch (e) {}
  if (!BU.ac) return;
  const top = BU.gain();
  let t = BU.ac.currentTime + 0.05;
  for (let i = 0; i < times; i++) {
    for (const f of s.f) { toon(t, f, top); t += 0.25; }
    t += s.pauze;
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
function alarm(times, kleur, soort) {
  beep(times, soort);
  if (BU.sound && !BU.kanTrillen()) BU.flash(kleur);
}
BU.alarm = alarm;
/* Aftellen naar de start, gelijk met de bellen van de wedstrijd: 3 bellen op 3 minuten, 2 op 2 minuten,
   1 op 1 minuut voor de start. Op 5 minuten een eigen waarschuwing (lagere toon, geen bel).
   BU.startFase(rem): de fase bij rem ms tot de start, of null. */
BU.STARTFASEN = [
  {min: 1, cls: 'a1', tekst: '1 MINUUT · 1 bel: in het startvak, klaar voor de start', loper: 'In het startvak: klaar voor de start', piep: 1, soort: 'bel', kleur: '#f87171'},
  {min: 2, cls: 'a2', tekst: '2 MINUTEN · 2 bellen: naar het startvak', loper: 'Naar het startvak', piep: 2, soort: 'bel', kleur: '#f87171'},
  {min: 3, cls: 'a3', tekst: '3 MINUTEN · 3 bellen: opstaan, balans checken, naar het startvak', loper: 'Opstaan, naar het startvak', piep: 3, soort: 'bel', kleur: '#f87171'},
  {min: 5, cls: 'a5', tekst: '5 MINUTEN tot de start', loper: 'Nog 5 minuten: opstaan en klaarmaken', piep: 2, soort: 'laag', kleur: '#fbbf24'}
];
BU.startFase = (rem) => (rem > 0 ? BU.STARTFASEN.find((f) => rem <= f.min * 60000) || null : null);
dash.draw('nu-alert', {
  mount(el) {
    const tick = () => {
      const n = BU.cur(); const rem = BU.roundStart(n + 1).getTime() - BU.now(); const nx = n + 1;
      const f = BU.gestopt() ? null : BU.startFase(rem);
      let cls = '', txt = '';
      if (f) { cls = f.cls; txt = f.tekst + (f.min === 5 ? ' van ronde ' + nx : ' (ronde ' + nx + ')'); }
      else if (!BU.gestopt() && n >= 1 && BU.now() - BU.roundStart(n).getTime() < 30000) { cls = 'a0'; txt = 'Ronde ' + n + ' is gestart'; }
      if (el.className !== 'bu-alert ' + cls) el.className = 'bu-alert ' + cls;
      if (el.textContent !== txt) el.textContent = txt;
      if (f) { const key = nx + f.cls; if (!BU.alerted[key]) { BU.alerted[key] = 1; alarm(f.piep, f.kleur, f.soort); } }
    };
    tick(); return setInterval(tick, 500);
  },
  unmount(el, t) { clearInterval(t); }
});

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
/* Voeding › Planning: één ronde bekijken, standaard de volgende start; bladeren met BU.offset */
BU.kijkRonde = function () { return Math.max(1, BU.cur() + 1 + BU.offset); };
dash.draw('geven', (el) => {
  loadBinColors();
  const m = BU.kijkRonde(), nx = BU.cur() + 1;
  const lbl = m === nx ? 'Volgende start' : (m === BU.cur() ? 'Nu onderweg' : (m < BU.cur() ? 'Geweest' : 'Later'));
  const h = mk('div', 'lbl', lbl + ' · ronde ' + m + ' · start ' + hm(BU.roundStart(m)) + ' · ' + (BU.isDay(m) ? 'overdag' : "'s nachts"));
  el.replaceChildren(h, planEditor(m));
});
/* Nu › Aanpassen: het plan van de volgende start bewerken */
dash.draw('alternatieven', (el) => { loadBinColors(); el.replaceChildren(planEditor(Math.max(1, BU.cur() + 1))); });

dash.draw('doel-info', (el) => zetTekst(el, BU.doelLang()));
/* Leest de vier doelvelden met id prefix + kh-min, kh-max, na-min, na-max. Geeft {doel} of {fout}. */
BU.leesDoel = function (prefix) {
  const v = (k) => { const i = document.getElementById(prefix + k); const t = i ? String(i.value).trim().replace(',', '.') : ''; return t === '' ? NaN : Number(t); };
  const d = {khMin: v('kh-min'), khMax: v('kh-max'), naMin: v('na-min'), naMax: v('na-max'), vMin: v('v-min'), vMax: v('v-max')};
  /* Oud formulier zonder vochtvelden: standaard vocht */
  if (!document.getElementById(prefix + 'v-min')) { d.vMin = DOEL_STD.vMin; d.vMax = DOEL_STD.vMax; }
  if (Object.values(d).some((x) => !isFinite(x) || x < 0)) return {fout: 'Vul alle getallen in (0 of meer).'};
  if (d.khMin > d.khMax || d.naMin > d.naMax || d.vMin > d.vMax) return {fout: 'Het eerste getal mag niet groter zijn dan het tweede.'};
  if (d.khMax > 200 || d.naMax > 3000 || d.vMax > 3000) return {fout: 'Dat is erg veel voor één ronde (max 200 g KH, 3000 mg natrium en 3000 ml). Klopt het getal?'};
  for (const k of Object.keys(d)) d[k] = Math.round(d[k]);
  return {doel: d};
};
BU.zetDoelVelden = function (prefix, d, ookFocus) {
  for (const [k, veld] of [['khMin', 'kh-min'], ['khMax', 'kh-max'], ['naMin', 'na-min'], ['naMax', 'na-max'], ['vMin', 'v-min'], ['vMax', 'v-max']]) {
    const i = document.getElementById(prefix + veld); if (i && (ookFocus || document.activeElement !== i)) i.value = String(d[k]);
  }
};
const isStd = (d) => Object.keys(DOEL_STD).every((k) => d[k] === DOEL_STD[k]);
/* Slaat het doel op; het standaarddoel = de rij weg (dan geldt DOEL_STD, ook als dat ooit verandert) */
BU.zetDoel = function (d) { return isStd(d) ? BU.del('data/crew/instellingen/doel') : BU.save('data/crew/instellingen/doel', d); };
function doelMelding(ok, fout) {
  $('#bu-doel-bad').forEach((p) => { p.hidden = !fout; zetTekst(p, fout || ''); });
  $('#bu-doel-ok').forEach((p) => { p.hidden = !ok; });
  clearTimeout(BU.doelT); if (ok) BU.doelT = setTimeout(() => $('#bu-doel-ok').forEach((p) => { p.hidden = true; }), 3000);
}
on('#bu-doel-save', 'click', async () => {
  const r = BU.leesDoel('bu-doel-');
  if (r.fout) { doelMelding(false, r.fout); return; }
  doelMelding(await BU.zetDoel(r.doel), '');
});
on('#bu-doel-std', 'click', async () => {
  BU.zetDoelVelden('bu-doel-', DOEL_STD, true);
  doelMelding(await BU.zetDoel(Object.assign({}, DOEL_STD)), '');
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
  const n = Math.max(1, BU.cur() + 1); const Z = BU.zoek;
  const filt = (p) => (!Z.smaak || p.smaak === Z.smaak) && (!Z.vorm || p.vorm === Z.vorm) && (!Z.temp || p.temperatuur === Z.temp);
  const prods = BU.alleProd().filter((p) => p.soort !== 'verzorging' && p.soort !== 'fles' && filt(p));
  const items = BU.plan(n).items;
  const box = mk('div');
  box.append(mk('p', null, 'Ronde ' + n + ' · start ' + hm(BU.roundStart(n)) + ' · nu gepland:'), planOverzicht(n, items));
  box.append(mk('h3', 'bu-sect', prods.length + (prods.length === 1 ? ' product' : ' producten')));
  if (!prods.length) box.append(mk('p', 'bu-muted', 'Niets met deze smaak, vorm of temperatuur.'));
  const MAX = 8, toon = BU.zoekAlles ? prods : prods.slice(0, MAX);
  for (const p of toon) {
    const drink = p.vorm === 'drinken' || p.soort === 'extra';
    const r = mk('div', 'bu-combo');
    const l = mk('div'); const w = mk('div', 'c-what'); if (p.bak) w.append(chip(p.bak)); w.append(mk('span', null, p.product)); l.append(w);
    const sub = [p.portie, BU.khna(p, 1), p.opmerking].filter(Boolean).join(' · '); if (sub) l.append(mk('div', 'bu-muted', sub));
    if (+p.cafeine > 0) l.append(mk('div', 'bu-wa', p.cafeine + ' mg cafeïne · alleen na overleg'));
    const k = mk('div', 'bu-zk-b');
    const a = +p.perGreep > 1 ? +p.perGreep : 1;
    for (const [lk, lab] of drink ? [['dt', 'In de tent'], ['dm', 'Mee']] : [['et', 'In de tent'], ['em', 'Mee']]) {
      const b = mk('button', 'bu-btn pri', lab, {type: 'button', 'aria-label': p.product + ': ' + lab.toLowerCase() + ' bij ronde ' + n});
      b.addEventListener('click', async () => {
        await BU.planVoegToe(n, lk, p.product, a);
        $('.bu-kies-ok').forEach((t) => { t.hidden = false; });
        clearTimeout(BU.kiesT); BU.kiesT = setTimeout(() => $('.bu-kies-ok').forEach((t) => { t.hidden = true; }), 3000);
      });
      k.append(b);
    }
    r.append(l, k); box.append(r);
  }
  if (prods.length > MAX) box.append(knop(BU.zoekAlles ? 'Toon minder' : 'Toon alle ' + prods.length + ' producten', 'ghost bu-block', () => { BU.zoekAlles = !BU.zoekAlles; dash.draw('zoeker'); }));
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
  box.append(mk('div', 'lbl', 'Klaarzetten · ronde ' + n + ' · start ' + hm(BU.roundStart(n))), planOverzicht(n, BU.plan(n).items));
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
    eat: ['Ga naar zacht of vloeibaar: knijpfruit, Upfront Gel, Dextro tabletjes, chocomelk of bouillon.', 'Liever een halve greep die op gaat dan een hele die blijft liggen.', 'Laat de loper kiezen bij "Wat wil de loper de volgende ronde eten".', 'Staat zoet tegen? Overdag helpt vaak iets hartigs: Tuc, krieltjes of noodles.'],
    tijd: ['Check of fles en greep de laatste rondes op waren: te weinig koolhydraten is de meest voorkomende oorzaak. Geef deze ronde een extra gel.', 'Vraag naar energie, slaap, pijn en warm/koud; check lagen en voeten.', 'Houd het basecamp kort en rustig, zodat er tijd overblijft om te zitten.'],
    maag: ['1 tot 2 rondes geen vast voedsel: alleen kleine slokjes en eventueel een gel.', 'Niets vets of zwaars: geen Mars, Snickers, pindakaas, stroopwafel of noodles.', 'Probeer warme bouillon of een paar zoute pepsels.', 'Herhaald overgeven is een rode vlag: de crewbaas beslist.'],
    misselijk: ['Kleine slokjes, geen vast voedsel tot het zakt. Bouillon of een paar pepsels proberen.', 'De eerste minuten van de ronde rustig laten lopen.', 'Zoet en vet even overslaan: geen chocomelk, Mars of pindakaas.'],
    kramp: ['Natrium: geef 1 extra capsule, een handje zoute pepsels of bouillon.', 'Check of de fles de afgelopen rondes op was.', 'Rustig rekken en de spier warm houden.'],
    slaap: ['Praat met de loper, frisse lucht en licht in de tent.', 'Cafeïne kan helpen (gel of cola in de tent): alleen na overleg en kijk naar de teller.', 'Onbedoeld in slaap vallen of verwarring is een rode vlag.'],
    helder: ['Nieuwe verwarring is een rode vlag: stoppen, EHBO of wedstrijdleiding erbij, de crewbaas beslist.'],
    koud: ['Extra laag aan, droge kleding als de loper nat is.', 'Warm drinken of eten: bouillon, krieltjes of noodles.'],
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
  const st = BU.gestopt() ? {fase: 'geen'} : BU.verwachtFase(BU.cur(), BU.now());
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
      const now = BU.now(); const st = BU.gestopt() ? {fase: 'geen'} : BU.verwachtFase(BU.cur(), now);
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
  if (BU.gestopt()) return 'einde';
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
    zetData(root, 'vfase', n >= 1 && fase !== 'einde' ? BU.verwachtFase(n, now).fase : 'geen');
    zetData(root, 'aftel', fase === 'einde' ? '' : rem <= 3 * MIN ? '3' : rem <= 5 * MIN ? '5' : '');
    zetData(root, 'geen', fase === 'voor' && BU.geen() ? '1' : '');
  }
  let lbl, big, sub = '', subCls = '';
  if (fase === 'einde') {
    const g = BU.rondesGelopen();
    lbl = 'Wedstrijd beëindigd'; big = g + (g === 1 ? ' ronde' : ' rondes');
    sub = 'Gestopt om ' + hm(BU.einde().tijd) + ' in ronde ' + n + '. Klok en alarmen staan uit; de rondelog blijft bewaard.';
  } else if (fase === 'voor' && BU.geen()) { lbl = 'Geen wedstrijd gepland'; big = '–'; }
  else if (fase === 'voor') { lbl = 'Start ronde 1 over'; big = BU.aftelTekst(rem); }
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
  const nx = BU.cur() + 1; const items = BU.plan(nx).items;
  const greep = BU.planTekst(items, ['et', 'em']) || 'niets';
  const fles = BU.planTekst(items, ['dt', 'dm']) || 'niets';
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
  const pl = BU.plan(n);
  const h = mk('div', 'bu-card-h'); const h2 = mk('h2', null, geefNu ? 'Geef nu ' : 'Klaarzetten ');
  h2.append(mk('span', 'bu-h-sub', 'ronde ' + n + ' · start ' + hm(BU.roundStart(n))));
  h.append(h2); if (pl.eigen) h.append(mk('span', 'bu-kchip', 'aangepast'));
  const box = mk('div', 'bu-kl');
  box.append(planOverzicht(n, pl.items));
  if (pl.keuze && pl.keuze.afwijking) box.append(kLine('waarsch', 'Wijkt af van het plan: ' + pl.keuze.afwijking, 'warn'));
  /* In de pauze staat de lamp al op de afvinklijst */
  if (BU.lampNodig(n) && !geefNu) box.append(kLine('lamp', 'Lamp mee: hoofdlamp en heuplamp', 'lamp'));
  box.append(...tekortEl(pl.items));
  if (geefNu) {
    const a = BU.afboek && BU.afboek.n === n ? BU.afboek : null;
    if (a) {
      const vrSt = a.stappen.length - (a.caf ? a.stappen.filter((x) => /cafeine/.test(x.path)).length : 0);
      const m = mk('div', 'bu-msg bu-ok'); m.append(document.createTextNode('✓ Gegeven' + (vrSt ? ', van de voorraad gehaald' : '') + (a.caf ? ', ' + a.caf + ' mg cafeïne geteld' : '') + '. '));
      if (a.stappen.length) { const u = mk('button', 'bu-linkbtn', 'Ongedaan maken', {type: 'button'}); u.addEventListener('click', afboekTerug); m.append(u); }
      box.append(m);
      if (a.mis.length) box.append(mk('p', 'bu-wa', 'Niet (genoeg) op voorraad: ' + a.mis.join(', ') + '.'));
    } else {
      const b = mk('button', 'bu-btn pri bu-block', '✓ Eten en drinken gegeven', {type: 'button'});
      b.addEventListener('click', () => geefEnAfboeken(n));
      box.append(b);
      const caf = BU.planTotaal(pl.items).caf;
      const ook = [BU.voorraadAan() ? 'haalt het van de voorraad af' : '', caf ? 'telt ' + caf + ' mg cafeïne mee' : ''].filter(Boolean);
      if (ook.length) box.append(mk('p', 'bu-muted', 'Dit ' + ook.join(' en ') + '.'));
    }
  }
  el.replaceChildren(h, box);
});

/* ---------- Nu: snel loggen, voor de pauze na ronde n (alle velden van het formulier, met dezelfde waarden) ----------
   Per vraag: k = veld, l = label, o = [waarde, icoon, tekst, kleur]. Icoon: naam uit IC, '#kleur' = kleurrondje,
   ander teken = dat teken, leeg = de waarde zelf. Kleur: ok/warn/bad, nt = neutraal.
   half = twee naast elkaar; breed = label boven, knoppen eronder; als(n) = alleen tonen als dat klopt.
   Wat de app zelf invult (rondetijd, welke greep en fles, cafeïne) staat alleen in het formulier (Rondes). */
const NEE_JA = (jaIcoon, jaKleur) => [['nee', 'check', 'nee', 'ok'], ['ja', jaIcoon, 'ja', jaKleur]];
const KEER = (k) => [['0', '', 'keer', 'nt'], ['1', '', 'keer', 'nt'], ['2', '', 'keer', 'nt'], ['3+', '', 'keer', k]];
const gedaan = (n, k) => { const v = snelWaarde(n, k); return !!v && v !== '0'; };
const SNEL = [
  {h: 'Hoe gaat het'},
  {k: 'maag', l: 'Maag', o: [['1', 'maag1', 'slecht', 'bad'], ['2', 'maag2', 'matig', 'warn'], ['3', 'maag3', 'goed', 'ok']]},
  {k: 'energie', l: 'Energie', o: [['1', 'energie1', 'leeg', 'bad'], ['2', 'energie2', 'matig', 'warn'], ['3', 'energie3', 'goed', 'ok']]},
  {k: 'slaperig', l: 'Slaperig', o: [['1', 'slaperig1', 'wakker', 'ok'], ['2', 'slaperig2', 'beetje', 'warn'], ['3', 'slaperig3', 'erg', 'bad']]},
  {k: 'misselijk', l: 'Misselijk', o: [['nee', 'misselijk1', 'nee', 'ok'], ['beetje', 'misselijk2', 'beetje', 'warn'], ['erg', 'misselijk3', 'erg', 'bad']]},
  {k: 'kramp', l: 'Kramp', o: NEE_JA('kramp', 'bad')},
  {k: 'dorst', l: 'Dorst', o: NEE_JA('dorst', 'warn')},
  {k: 'temp', l: 'Warm of koud', o: [['koud', 'koud', 'koud', 'warn'], ['goed', 'temp', 'goed', 'ok'], ['warm', 'warm', 'warm', 'warn']]},
  {k: 'helder', l: 'Helder?', o: [['ja', 'check', 'ja', 'ok'], ['nee', 'vraag', 'nee', 'bad']]},
  {h: 'Op?', lijst: true},
  {h: 'Toilet'},
  {k: 'plas', l: 'Geplast', o: KEER('warn')},
  {k: 'plasKleur', l: 'Plaskleur', breed: true, als: (n) => gedaan(n, 'plas') || !!snelWaarde(n, 'plasKleur'),
    o: [['helder', '#eef4f7', 'helder', 'nt'], ['lichtgeel', '#f5ec9a', 'lichtgeel', 'ok'], ['geel', '#efd246', 'geel', 'ok'],
      ['donkergeel', '#d29a1c', 'donker', 'warn'], ['oranje/bruin', '#9a4f1f', 'bruin', 'bad'], ['onbekend', '?', 'weet niet', 'nt']]},
  {k: 'poep', l: 'Gepoept', o: KEER('bad')},
  {k: 'poepSoort', l: 'Soort poep', breed: true, als: (n) => gedaan(n, 'poep') || !!snelWaarde(n, 'poepSoort'),
    o: [['hard (keutels)', 'poepHard', 'hard', 'warn'], ['normaal', 'poepNormaal', 'normaal', 'ok'], ['zacht/brij', 'poepZacht', 'zacht', 'warn'],
      ['waterdun', 'poepWater', 'waterdun', 'bad'], ['met bloed', 'poepBloed', 'bloed', 'bad'], ['zwart/teerachtig', '#151515', 'zwart', 'bad'], ['onbekend', '?', 'weet niet', 'nt']]}
];
/* Waarde van veld k voor ronde n: uit het formulier als dat op ronde n staat, anders uit de log */
function snelWaarde(n, k) {
  if (form && parseInt(form.elements.ronde.value, 10) === n) {
    const e = form.querySelector('select[name="' + k + '"],input[type="text"][name="' + k + '"],textarea[name="' + k + '"]');
    if (e) return e.value;
    const i = form.querySelector('input[name="' + k + '"]:checked'); return i ? i.value : '';
  }
  const r = BU.logRow(n); return r && r[k] != null ? String(r[k]) : '';
}
function snelKnopIcoon(icon, val) {
  const i = mk('span', 'bu-sb-i');
  if (icon && icon[0] === '#') { const k = mk('span', 'bu-sb-kl'); k.style.setProperty('--kl', icon); i.append(k); }
  else if (icon && IC[icon]) i.append(ico(icon));
  else i.textContent = icon || val;
  return i;
}
dash.draw('snel', (el) => {
  const n = BU.cur();
  $('#bu-snel-r').forEach((s) => zetTekst(s, n >= 1 ? 'ronde ' + n : ''));
  /* Tekstvakjes (vaste elementen buiten dit blok): bijwerken, behalve het vakje waarin iemand typt */
  $('[data-snel]').forEach((i) => { i.disabled = n < 1; if (document.activeElement !== i) i.value = n >= 1 ? snelWaarde(n, i.dataset.snel) : ''; });
  if (n < 1) { el.replaceChildren(); return; }
  const groep = (q) => {
    const row = mk('div', q.half ? 'bu-snel-g' : q.breed ? 'bu-snel-w' : 'bu-snel-r', null, {role: 'group', 'aria-label': q.l});
    if (!q.half && !q.breed) row.style.setProperty('--n', q.o.length);
    row.append(mk('span', 'bu-snel-l', q.l));
    const v = snelWaarde(n, q.k);
    for (const [val, icon, txt, cls] of q.o) {
      const b = mk('button', 'bu-sb ' + cls, null, {type: 'button', 'aria-pressed': String(v === val), 'aria-label': q.l.replace('?', '') + ': ' + (txt === 'keer' ? val + ' keer' : txt)});
      b.append(snelKnopIcoon(icon, val), mk('span', 'bu-sb-t', txt));
      b.addEventListener('click', () => BU.snel(q.k, val));
      row.append(b);
    }
    return row;
  };
  const uit = []; let half = null;
  for (const q of SNEL) {
    if (q.lijst) {
      half = null; uit.push(mk('h3', 'bu-snel-h', 'Op? Wat de loper had in ronde ' + n));
      uit.push(...lijstRijen(n));
      continue;
    }
    if (q.h) { half = null; uit.push(mk('h3', 'bu-snel-h', q.h)); continue; }
    if (q.als && !q.als(n)) continue;
    if (q.half) { if (!half) { half = mk('div', 'bu-snel-2'); uit.push(half); } half.append(groep(q)); continue; }
    half = null; uit.push(groep(q));
  }
  el.replaceChildren(...uit);
});
function snelOpgeslagen(ok) {
  if (!ok) return;
  $('.bu-snel-ok').forEach((p) => { p.hidden = false; });
  clearTimeout(BU.snelT); BU.snelT = setTimeout(() => $('.bu-snel-ok').forEach((p) => { p.hidden = true; }), 2000);
}
/* Eén tik = meteen opslaan; dezelfde knop nog eens = weer leeg */
BU.snel = function (k, v) {
  const n = BU.cur(); if (n < 1 || !form) return;
  if (parseInt(form.elements.ronde.value, 10) !== n) BU.loadRound(n);
  const sel = form.querySelector('select[name="' + k + '"]');
  if (sel) sel.value = sel.value === v ? '' : v;
  else {
    const ins = form.querySelectorAll('input[name="' + k + '"]');
    const was = [...ins].find((i) => i.checked); const leeg = !!(was && was.value === v);
    ins.forEach((i) => { i.checked = !leeg && i.value === v; });
  }
  dash.draw('snel');
  clearTimeout(saveT); saveT = null;
  autoSave().then(snelOpgeslagen);
};
/* Tekst (pijn, voeten, opmerking): opslaan 1 s na het laatste teken, of meteen bij verlaten van het vakje */
BU.snelTekst = function (k, v, direct) {
  const n = BU.cur(); if (n < 1 || !form) return;
  if (parseInt(form.elements.ronde.value, 10) !== n) BU.loadRound(n);
  const e = form.elements[k]; if (!e || e.value === v && !saveT) return;
  e.value = v;
  clearTimeout(saveT);
  saveT = setTimeout(() => { saveT = null; autoSave().then(snelOpgeslagen); }, direct ? 0 : 1000);
};
on('[data-snel]', 'input', (e) => BU.snelTekst(e.currentTarget.dataset.snel, e.currentTarget.value));
on('[data-snel]', 'change', (e) => BU.snelTekst(e.currentTarget.dataset.snel, e.currentTarget.value, true));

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
  const items = BU.plan(nx).items;
  const fles = BU.planTekst(items, ['dm']), greep = BU.planTekst(items, ['em']);
  let w = '', wc = '';
  const sf = BU.startFase(rem);
  if (sf) { w = sf.loper; if (sf.min <= 3) wc = 'bad'; }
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
  box.append(mk('div', 'bu-muted', 'Etmaal ' + e), big);
  const bar = mk('div', 'bu-bar'); const i = mk('i'); i.style.width = Math.min(100, mg / KAF_MAX * 100) + '%'; i.style.background = mg >= KAF_MAX ? 'var(--bad)' : (mg + 100 > KAF_MAX ? 'var(--warn)' : 'var(--acc)'); bar.append(i); box.append(bar);
  let st;
  if (mg >= KAF_MAX) st = ['bu-ba', 'Limiet bereikt. Geen cafeïne meer dit etmaal.'];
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
    if (BU.voorraadAan()) { const tot = BU.voorraad(r.bak).reduce((s2, x) => s2 + (+x.aantal || 0), 0); h.append(mk('span', 'bu-bin-n' + (tot ? '' : ' leeg'), tot ? String(tot) : 'leeg', {'aria-label': tot + ' stuks op voorraad'})); }
    const vr = mk('div', 'bu-vr'); const vh = mk('div', 'bu-vr-h');
    vh.append(mk('h3', 'bu-sect', 'Voorraad'), knop('Scan in deze bak', 'sm', () => BU.scanOpen(String(r.bak))));
    vr.append(vh, ...BU.vrLijst(r.bak));
    const dl = mk('dl');
    for (const [lab, k] of [['Hoort erin', 'inhoud'], ['1 greep', 'greep'], ['Wanneer', 'wanneer']]) {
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
    c.append(h, vr, dl); return c;
  }));
});
dash.draw('ruiltabel', (el) => {
  const pr = dash.data('producten');
  if (pr.status !== 'ok') { el.replaceChildren(mk('p', pr.status === 'error' ? 'bu-ba' : 'bu-muted', pr.status === 'error' ? 'Producten konden niet laden.' : '—')); return; }
  loadBinColors();
  const n = BU.cur() + 1; const F = BU.filter;
  const rows = pr.data.filter((p) => {
    if (F.bak && (F.bak === '-' ? p.bak !== '' : String(p.bak) !== F.bak)) return false;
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
    c.append(st);
    if (p.opmerking) c.append(mk('div', 'bu-prod-s bu-muted', p.opmerking));
    return c;
  }));
  if (kort || (BU.prodAlles && rows.length > MAX && !F.q && !F.nu && !F.moment && !F.bak)) el.append(meer);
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
  const blocked = n < 1;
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
  /* Hoogte van de bovenbalk: panelen blijven eronder, zodat Vlag altijd werkt */
  $('.bu-top').forEach((t) => { document.documentElement.style.setProperty('--toph', t.getBoundingClientRect().bottom + 'px'); });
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
    if (id === 'bu-scan' && BU.scanStop) BU.scanStop();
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
/* Wedstrijd beëindigen en toch doorgaan (zie BU.einde). Wist niets: de rondelog blijft staan. */
BU.beeindig = async function () {
  const n = BU.cur(); if (n < 1 || BU.einde()) return false;
  const id = BU.eindeId();
  const row = {tijd: new Date(Math.floor(BU.now() / 1000) * 1000).toISOString(), ronde: n};
  BU.eindeLokaal[id] = row;
  if (BU.ovStack.includes('bu-loper')) BU.closeOv('bu-loper');
  BU.lastRound = BU.cur();
  redrawAll(); dash.draw('nu-hero');
  return BU.save('data/crew/instellingen/' + id, row);
};
BU.hervat = async function () {
  if (!BU.einde()) return false;
  const id = BU.eindeId();
  BU.eindeLokaal[id] = null;
  /* Geen klaarzet-pop-up voor de rondes die intussen begonnen zijn */
  BU.lastRound = BU.cur(); BU.formLoaded = false;
  redrawAll(); dash.draw('nu-hero');
  return BU.del('data/crew/instellingen/' + id);
};
dash.draw('einde-st', (el) => {
  const e = BU.einde(), n = BU.cur();
  let txt;
  if (e) { const g = BU.rondesGelopen(); txt = 'Beëindigd om ' + hm(e.tijd) + ' in ronde ' + n + ' · ' + g + (g === 1 ? ' ronde' : ' rondes') + ' gelopen. Klok en alarmen staan uit. Per ongeluk beëindigd? Tik op Toch doorgaan. Volgende keer lopen? Tik op Nieuwe wedstrijd.'; }
  else if (BU.geen()) txt = 'Er staat geen wedstrijd gepland. Klok en alarmen staan uit. Tik op Nieuwe wedstrijd om een starttijd te kiezen.';
  else if (n < 1) txt = 'De wedstrijd is nog niet begonnen. Staat er nog data van een vorige keer? Begin met Nieuwe wedstrijd.';
  else txt = 'Stopt de loper, of is de simulatie klaar? Dan stoppen de klok en de alarmen. De rondelog blijft bewaard: je kunt daarna nog aanvullen en exporteren.';
  if (BU.sim) txt += ' Nieuwe wedstrijd kan niet in de testmodus.';
  zetTekst(el, txt);
  $('#bu-einde').forEach((b) => { b.hidden = !!e || BU.geen(); b.disabled = n < 1; });
  $('#bu-hervat').forEach((b) => { b.hidden = !e; });
  if (e || n < 1) $('#bu-einde-ok,#bu-einde-msg').forEach((b) => { b.hidden = true; });
  /* Nieuwe wedstrijd: niet in de testmodus; knop weg zolang het paneel open is */
  const paneel = $('#bu-nieuw-p')[0];
  if (BU.sim && paneel) paneel.hidden = true;
  $('#bu-nieuw,#bu-nieuw-nu').forEach((b) => { b.hidden = !!BU.sim || (b.id === 'bu-nieuw' && !!paneel && !paneel.hidden); });
});
on('#bu-einde', 'click', () => {
  if (BU.cur() < 1) return;
  $('#bu-einde-ok,#bu-einde-msg').forEach((b) => { b.hidden = false; });
  clearTimeout(BU.eindeT); BU.eindeT = setTimeout(() => $('#bu-einde-ok,#bu-einde-msg').forEach((b) => { b.hidden = true; }), 10000);
});
on('#bu-einde-ok', 'click', async () => {
  clearTimeout(BU.eindeT);
  $('#bu-einde-ok,#bu-einde-msg').forEach((b) => { b.hidden = true; });
  await BU.beeindig();
  dash.draw('einde-st');
});
on('#bu-hervat', 'click', async () => { await BU.hervat(); dash.draw('einde-st'); });

/* ---------- Nieuwe wedstrijd ----------
   Wist alles wat per ronde van de vorige wedstrijd is bewaard (rondelog, binnentijden en pauzevinkjes, gekozen
   fles/greep, cafeïne, einde) en zet een nieuwe starttijd. Producten, voorraad, barcodes, locatie en
   alarminstellingen blijven. Niet in de testmodus (dan zou ook echte data weg gaan).
   BU.nieuwSnap: alles wat gewist is, 60 s lang terug te zetten met BU.nieuwUndo(). */
const PER_WEDSTRIJD = [['log', 'data/crew/log'], ['protocol', 'data/crew/protocol'], ['keuzes', 'data/crew/keuze'], ['cafeine', 'data/crew/cafeine']];
const NIEUW_UNDO = 60000;
BU.nieuwSnap = null;
/* Alles in één keer omzetten (geen klaarzet-pop-up of alarm door een tussenstand) */
function zetWedstrijdStaat(localStart, eindeLokaal) {
  BU.localStart = localStart; BU.eindeLokaal = eindeLokaal;
  BU.lastRound = BU.cur(); BU.alerted = {}; BU.offset = 0; BU.formLoaded = false;
  BU.protoLocal = null; BU.binnenSnap = null; BU.undoMsg = null; BU.planPick = null; BU.afboek = null; BU.doelConcept = null;
}
BU.nieuweWedstrijd = async function (start, doel, geen) {
  if (BU.sim || !(start instanceof Date) || isNaN(start)) return false;
  /* Eerst vensters dicht zonder iets op te slaan (een openstaande wijziging hoort bij de oude wedstrijd) */
  clearTimeout(saveT); saveT = null;
  BU.ovStack.slice().forEach((id) => BU.closeOv(id));
  const ins = dash.data('instellingen'); const insRows = ins.status === 'ok' ? ins.data : [];
  const oudStart = insRows.find((x) => x.id === 'start');
  const snap = {rows: [], start: schoon(oudStart), doel: schoon(insRows.find((x) => x.id === 'doel')), localStart: BU.localStart, tot: Date.now() + NIEUW_UNDO};
  zetWedstrijdStaat(start, {einde: null, 'einde-test': null});
  let ok = true;
  for (const [id, path] of PER_WEDSTRIJD) {
    const d = dash.data(id); if (d.status !== 'ok') { ok = false; continue; }
    for (const r of d.data) { snap.rows.push([path + '/' + r.id, schoon(r)]); if (!(await BU.del(path + '/' + r.id))) ok = false; }
  }
  for (const r of insRows.filter((x) => ['einde', 'einde-test', 'doel-vanaf', 'doel-vanaf-test'].includes(x.id))) {
    snap.rows.push(['data/crew/instellingen/' + r.id, schoon(r)]);
    if (!(await BU.del('data/crew/instellingen/' + r.id))) ok = false;
  }
  if (!(await BU.save('data/crew/instellingen/start', geen ? {start: toLocalInput(start), geen: true} : {start: toLocalInput(start)}))) ok = false;
  if (doel && !(await BU.zetDoel(doel))) ok = false;
  zetWedstrijdStaat(start, {});
  BU.nieuwSnap = snap;
  redrawAll(); dash.draw('binnen-undo'); dash.draw('nu-hero');
  return ok;
};
BU.nieuwUndo = async function () {
  const s = BU.nieuwSnap; if (!s || Date.now() > s.tot) return false;
  BU.nieuwSnap = null;
  clearTimeout(saveT); saveT = null;
  BU.ovStack.slice().forEach((id) => BU.closeOv(id));
  /* Terugzetten terwijl de nieuwe start (en geen einde) nog lokaal geldt; pas daarna in één keer terug naar de oude stand */
  BU.eindeLokaal = {einde: null, 'einde-test': null};
  let ok = await BU.restore('data/crew/instellingen/start', s.start);
  if (!(await BU.restore('data/crew/instellingen/doel', s.doel))) ok = false;
  for (const [path, row] of s.rows) if (!(await BU.restore(path, row))) ok = false;
  zetWedstrijdStaat(s.localStart, {});
  redrawAll(); dash.draw('binnen-undo'); dash.draw('nu-hero');
  return ok;
};
/* Paneel: wat er gewist wordt, eerst exporteren, nieuwe starttijd */
BU.nieuwOpen = function () {
  if (BU.sim) return;
  const tel = (id, f) => { const d = dash.data(id); return d.status === 'ok' ? d.data.filter(f || (() => true)).length : 0; };
  const log = tel('log', (r) => +r.ronde >= 1), bin = tel('protocol', (r) => !!r.binnen), keu = tel('keuzes'), caf = tel('cafeine');
  const wat = [log ? 'de rondelog (' + log + (log === 1 ? ' ronde)' : ' rondes)') : '', bin ? bin + (bin === 1 ? ' binnentijd' : ' binnentijden') + ' en de afgevinkte pauzes' : '',
    keu ? keu + ' gekozen ' + (keu === 1 ? 'fles of greep' : 'flessen en grepen') : '', caf ? caf + ' keer cafeïne' : ''].filter(Boolean);
  const lijst = wat.length > 1 ? wat.slice(0, -1).join(', ') + ' en ' + wat[wat.length - 1] : wat[0];
  $('#bu-nieuw-wat').forEach((p) => zetTekst(p, (wat.length ? 'Dit wordt gewist: ' + lijst + '.' : 'Er staat nog niets van een vorige wedstrijd.') +
    ' Blijft staan: producten, voorraad in de bakken, locatie en alarminstellingen.'));
  $('#bu-nieuw-csv').forEach((b) => { b.hidden = !log; });
  /* Voorstel: de huidige start als die nog moet komen, anders het volgende hele uur */
  const st = BU.start(); let d = st;
  if (st.getTime() <= BU.now() || BU.geen()) { d = new Date(BU.now()); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); }
  $('#bu-nieuw-start').forEach((i) => { i.value = toLocalInput(d); i.disabled = false; });
  $('#bu-nieuw-geen').forEach((c) => { c.checked = false; });
  BU.zetDoelVelden('bu-nd-', BU.doel(), true);
  $('#bu-nieuw-bad,#bu-nieuw-done').forEach((p) => { p.hidden = true; });
  $('#bu-nieuw-p').forEach((p) => { p.hidden = false; });
  $('#bu-nieuw').forEach((b) => { b.hidden = true; });
};
function nieuwDicht() { $('#bu-nieuw-p').forEach((p) => { p.hidden = true; }); $('#bu-nieuw').forEach((b) => { b.hidden = !!BU.sim; }); }
on('#bu-nieuw', 'click', () => BU.nieuwOpen());
on('#bu-nieuw-nu', 'click', () => BU.nieuwOpen());
on('#bu-nieuw-annuleer', 'click', nieuwDicht);
on('#bu-nieuw-geen', 'change', (e) => { $('#bu-nieuw-start').forEach((i) => { i.disabled = e.target.checked; }); });
on('#bu-nieuw-csv', 'click', async () => {
  if (!(await BU.exportCsv())) $('#bu-csv-fallback').forEach((t) => t.scrollIntoView({block: 'center'}));
});
on('#bu-nieuw-ok', 'click', async () => {
  const geen = !!($('#bu-nieuw-geen')[0] || {}).checked;
  const i = $('#bu-nieuw-start')[0]; const d = geen ? BU.geenStart() : i ? new Date(i.value) : null;
  const dl = BU.leesDoel('bu-nd-');
  const fout = !d || isNaN(d) ? 'Ongeldige datum of tijd' : dl.fout || '';
  $('#bu-nieuw-bad').forEach((p) => { p.hidden = !fout; zetTekst(p, fout); });
  if (fout) return;
  nieuwDicht();
  const ok = await BU.nieuweWedstrijd(d, dl.doel, geen);
  $('#bu-start-in').forEach((x) => { x.value = geen ? '' : toLocalInput(d); });
  BU.zetDoelVelden('bu-doel-', dl.doel, true);
  $('#bu-nieuw-done-t').forEach((t) => zetTekst(t, !ok ? 'Niet alles kon gewist worden. Probeer het nog eens.' : geen ? '✓ Gewist. Er staat geen wedstrijd gepland; klok en alarmen staan uit.' : '✓ Nieuwe wedstrijd: start ronde 1 ' + DAGEN[d.getDay()] + ' ' + dmy(d) + ' ' + hm(d) + ', doel ' + BU.doelKort(dl.doel) + '.'));
  $('#bu-nieuw-done').forEach((p) => { p.hidden = false; p.className = 'bu-msg ' + (ok ? 'bu-ok' : 'bu-ba'); });
  $('#bu-nieuw-undo').forEach((b) => { b.hidden = false; });
  clearTimeout(BU.nieuwT); BU.nieuwT = setTimeout(() => $('#bu-nieuw-done').forEach((p) => { p.hidden = true; }), NIEUW_UNDO);
});
on('#bu-nieuw-undo', 'click', async () => {
  clearTimeout(BU.nieuwT);
  $('#bu-nieuw-undo').forEach((b) => { b.hidden = true; });
  const ok = await BU.nieuwUndo();
  $('#bu-start-in').forEach((x) => { x.value = BU.geen() ? '' : toLocalInput(BU.start()); });
  BU.zetDoelVelden('bu-doel-', BU.doel(), true);
  $('#bu-nieuw-done-t').forEach((t) => zetTekst(t, ok ? '✓ Teruggezet: de vorige wedstrijd staat er weer.' : 'Terugzetten is niet (helemaal) gelukt.'));
  $('#bu-nieuw-done').forEach((p) => { p.className = 'bu-msg ' + (ok ? 'bu-ok' : 'bu-ba'); });
  BU.nieuwT = setTimeout(() => $('#bu-nieuw-done').forEach((p) => { p.hidden = true; }), 4000);
});
/* ---------- Geluid vrijgeven en scherm aan houden ----------
   Telefoons laten pas geluid toe na een tik. Elke tik/toets probeert de AudioContext te starten
   (pointerdown, en ook pointerup/touchend/click: op touch telt pointerdown niet altijd als "gebaar").
   iOS 16.4+: audioSession 'playback' = geluid ook met de stil-schakelaar aan. */
function audioSessie() { try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch (e) {} }
/* Hint "tik om het geluid aan te zetten" alleen zolang het nodig is: geluid aan, maar de telefoon laat het nog niet toe */
/* Verbergen pas na de tik: anders schuift de pagina omhoog en landt de eerste tik op een andere knop */
function geluidHint() {
  const loopt = !!(BU.ac && BU.ac.state === 'running'); const weg = loopt || !BU.sound;
  clearTimeout(BU.hintT);
  $('#bu-sound-hint').forEach((p) => { if (!weg) p.hidden = false; else if (!p.hidden) BU.hintT = setTimeout(() => { p.hidden = true; }, 600); });
  soundUi();
}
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
  /* Zelfde signaal als op 3 minuten voor de start: 3 bellen */
  alarm(3, '#f87171', 'bel');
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
/* Voeding: segmenten Zoeken | Bakken | Planning | Producten (data-seg schema = Planning) */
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
  $('#bu-start-in').forEach((i) => { if (document.activeElement !== i) i.value = BU.geen() ? '' : toLocalInput(BU.start()); });
  const l = BU.loc();
  $('#bu-lat').forEach((i) => { if (document.activeElement !== i) i.value = String(l.lat); });
  $('#bu-lon').forEach((i) => { if (document.activeElement !== i) i.value = String(l.lon); });
  BU.zetDoelVelden('bu-doel-', BU.doel());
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
  /* Een in de testmodus beëindigde wedstrijd hoort ook bij de testdata */
  delete BU.eindeLokaal['einde-test'];
  const ins = dash.data('instellingen');
  if (ins.status === 'ok' && ins.data.some((x) => x.id === 'einde-test')) await BU.del('data/crew/instellingen/einde-test');
  if (ins.status === 'ok' && ins.data.some((x) => x.id === 'doel-vanaf-test')) await BU.del('data/crew/instellingen/doel-vanaf-test');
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
  if (BU.cur() < 1) return;
  const over = !!BU.cafOver(BU.cur(), BU.now(), 100);
  $('#bu-caf-vroeg').forEach((p) => { p.hidden = !over; });
  $('#bu-caf-ok').forEach((b) => { b.hidden = false; });
  clearTimeout(BU.cafT); BU.cafT = setTimeout(() => $('#bu-caf-ok').forEach((b) => { b.hidden = true; }), 8000);
});
on('#bu-caf-ok', 'click', async () => {
  $('#bu-caf-ok').forEach((b) => { b.hidden = true; });
  const n = BU.cur(); if (n < 1) return;
  await BU.add('data/crew/cafeine', {ronde: n, mg: 100, wat: 'gel', tijd: new Date().toISOString()});
});
on('#bu-cola-add', 'click', () => {
  if (BU.cur() < 1) return;
  const over = !!BU.cafOver(BU.cur(), BU.now(), 50);
  $('#bu-caf-vroeg').forEach((p) => { p.hidden = !over; });
  $('#bu-cola-ok').forEach((b) => { b.hidden = false; });
  clearTimeout(BU.colaT); BU.colaT = setTimeout(() => $('#bu-cola-ok').forEach((b) => { b.hidden = true; }), 8000);
});
on('#bu-cola-ok', 'click', async () => {
  $('#bu-cola-ok').forEach((b) => { b.hidden = true; });
  const n = BU.cur(); if (n < 1) return;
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
  for (const k of ['ronde', 'rondetijd', 'greepWat', 'flesWat', 'lijst', 'cafeine', 'plasKleur', 'poepSoort', 'pijn', 'voeten', 'opmerking']) if (form.elements[k]) form.elements[k].value = r[k] == null ? '' : String(r[k]);
  for (const k of ['fles', 'greep', 'greepWaar', 'plas', 'poep', 'maag', 'energie', 'slaperig', 'misselijk', 'kramp', 'temp', 'dorst', 'helder']) form.querySelectorAll('input[name="' + k + '"]').forEach((i) => { i.checked = r[k] != null && String(r[k]) === i.value; });
  BU.formN = +r.ronde; dash.draw('log-lijst');
  $('#lf-ok,#lf-bad').forEach((p) => { p.hidden = true; });
  if (!quiet) BU.openOv('bu-logsheet');
};
BU.loadRound = function (n) {
  if (!form) return;
  flushSave();
  form.reset();
  const r = BU.logRows().find((x) => +x.ronde === n);
  if (r) BU.fillForm(r, true); else $('#lf-ronde').forEach((i) => { i.value = String(n); });
  BU.formN = n; dash.draw('log-lijst');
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
on('#bu-vorige-log', 'click', () => BU.openLog(BU.cur() - 1));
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
  const row = {ronde: n, rondetijd: txt('rondetijd'), fles: txt('fles'), flesWat: txt('flesWat'), greepWat: txt('greepWat'), greepWaar: txt('greepWaar'), greep: txt('greep'), lijst: txt('lijst'),
    cafeine: cafV === null || cafV === '' ? cafInRound(n) : Number(cafV), plas: txt('plas'), plasKleur: txt('plasKleur'), poep: txt('poep'), poepSoort: txt('poepSoort'),
    maag: num('maag'), energie: num('energie'), slaperig: num('slaperig'), misselijk: txt('misselijk'), kramp: txt('kramp'), temp: txt('temp'), dorst: txt('dorst'), helder: txt('helder'), pijn: txt('pijn'), voeten: txt('voeten'), opmerking: txt('opmerking'), opgeslagen: new Date().toISOString()};
  const ok = await BU.save('data/crew/log/r' + pad(n, 3), row);
  $('#lf-ok').forEach((p) => { p.hidden = !ok; });
  return ok;
}
/* Wijzigingen van een ander toestel (crew delen in shim.js) staan net in de opslag; daarna wordt alles opnieuw getekend.
   wijz = [{pad, velden, weg}]. Wat dit toestel zelf lokaal voorrang gaf (starttijd, einde, locatie, afvinklijst)
   vervalt, en het open logformulier krijgt de nieuwe waarden. Een veld waarin nu getypt wordt blijft staan. */
BU.extern = function (wijz) {
  let start = false, ins = false, einde = false;
  for (const w of wijz || []) {
    const m = /^data\/crew\/([a-z]+)\/(.+)$/.exec(w.pad || ''); if (!m) continue;
    const coll = m[1], id = m[2], n = /^r\d+$/.test(id) ? parseInt(id.slice(1), 10) : 0;
    if (coll === 'instellingen') {
      ins = true;
      if (id === 'start') start = true;
      else if (id === 'einde' || id === 'einde-test') { delete BU.eindeLokaal[id]; einde = true; }
      else if (id === 'locatie') BU.localLoc = null;
    } else if (coll === 'protocol' && n && BU.protoLocal && BU.protoLocal.ronde === n) {
      BU.protoLocal = null;
    } else if (coll === 'log' && n && form && BU.formN === n) {
      const r = BU.logRows().find((x) => +x.ronde === n) || {};
      for (const k of w.velden || []) {
        if (!/^[A-Za-z]+$/.test(k)) continue;
        form.querySelectorAll('[name="' + k + '"]').forEach((i) => {
          if (i.type === 'radio' || i.type === 'checkbox') i.checked = r[k] != null && String(r[k]) === i.value;
          else if (i !== document.activeElement) i.value = r[k] == null ? '' : String(r[k]);
        });
      }
    }
  }
  /* Andere starttijd (ook: nieuwe wedstrijd op een ander toestel): alles in één keer omzetten, zonder alarm of pop-up */
  if (start) zetWedstrijdStaat(null, {});
  /* Beëindigd of hervat op een ander toestel: geen klaarzet-pop-up voor rondes die intussen begonnen zijn */
  else if (einde) BU.lastRound = BU.cur();
  if (ins) $('#tab-meer').forEach((p) => { if (!p.hidden) vulInstellingen(); });
};
on('#lf-clear', 'click', () => { BU.loadRound(Math.max(BU.cur(), 1)); });
on('#bu-csv', 'click', () => BU.exportCsv());
/* Rondelog als CSV downloaden; lukt dat niet, dan staat de tekst om te kopiëren in #bu-csv-fallback (geeft false) */
BU.exportCsv = async function () {
  const cols = ['ronde', 'rondetijd', 'binnen', 'binnenAangepast', 'aanpasReden', 'fles', 'greepWat', 'greepWaar', 'greep', 'flesWat', 'lijst', 'cafeine', 'plas', 'plasKleur', 'poep', 'poepSoort', 'maag', 'energie', 'slaperig', 'misselijk', 'kramp', 'temp', 'dorst', 'helder', 'pijn', 'voeten', 'opmerking', 'opgeslagen'];
  const esc = (v) => { const s = v == null ? '' : String(v); return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  /* Binnentijd en correcties uit het protocol */
  const metProto = (r) => {
    const p = BU.protoRow(+r.ronde); const c = p && Array.isArray(p.correcties) ? p.correcties : [];
    const b = p && p.binnen ? new Date(p.binnen) : null;
    return Object.assign({}, r, {binnen: b && !isNaN(b) ? hms(b) : '', binnenAangepast: b ? (c.length ? 'ja' : 'nee') : '', aanpasReden: c.map((x) => x.reden).join(' | '), lijst: r.lijst ? BU.lijstCsv(r.lijst) : ''});
  };
  const csv = '﻿' + [cols.join(';'), ...BU.logRows().map((r) => cols.map((c) => esc(metProto(r)[c])).join(';'))].join('\r\n');
  try {
    const dl = await claude.use('downloads'); if (!dl) throw new Error('x');
    await dl.save({filename: 'rondelog-' + dmy(new Date()) + '.csv', data: csv});
    return true;
  } catch (e) { $('#bu-csv-fallback').forEach((t) => { t.value = csv; t.hidden = false; }); return false; }
};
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

/* =====================================================================
   Bakken: voorraad, eigen producten en barcodescanner
   data/crew/voorraad/<id>      {bak, product, aantal, gewijzigd}     id = 'b' + bak + '-' + slug(product)
   data/crew/barcode/<code>     {code, product}                        code = cijfers (UPC-A als EAN-13)
   data/crew/eigenproduct/<id>  {product, bak, portie, kh, na, code}   id = slug(product)
   Opslaan zonder test-vlag (BU.restore): de voorraad hoort niet bij de racetijd.
   ===================================================================== */
const zoekNorm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const slug = (s) => zoekNorm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'x';
const rijen = (naam) => { const d = dash.data(naam); return d.status === 'ok' && Array.isArray(d.data) ? d.data : []; };
const getal = (v) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10).replace('.', ','));
const leeg = (v) => v == null || v === '';
/* Alle producten: de vaste lijst plus wat de crew zelf toevoegde (eigen: true) */
BU.alleProd = function () {
  const pr = dash.data('producten'); const vast = pr.status === 'ok' ? pr.data : [];
  const namen = new Set(vast.map((p) => zoekNorm(p.product)));
  const eigen = rijen('eigenproducten').filter((e) => e.product && !namen.has(zoekNorm(e.product)))
    .map((e) => ({product: String(e.product), bak: String(e.bak || ''), portie: e.portie || '', kh: leeg(e.kh) ? null : +e.kh, na: leeg(e.na) ? null : +e.na, perGreep: 1, eigen: true, id: e.id, code: e.code || ''}));
  return vast.concat(eigen);
};
BU.prodInfo = (naam) => BU.alleProd().find((p) => p.product === naam) || null;
/* "1 gel (51 g): 30 g KH · 0 mg Na" (q = aantal porties per greep) */
BU.khna = function (p, q) {
  q = q || 1;
  const d = [leeg(p.kh) ? '' : getal(+p.kh * q) + ' g KH', leeg(p.na) ? '' : Math.round(+p.na * q) + ' mg Na'].filter(Boolean);
  return d.length ? d.join(' · ') : '';
};
BU.prodRegel = function (p) {
  if (!p) return '';
  const kn = BU.khna(p);
  if (!kn) return p.portie || (p.eigen ? 'KH en natrium onbekend' : '');
  return (p.portie ? p.portie + ': ' : '') + kn;
};
/* Voorraad */
const vrId = (bak, product) => 'b' + bak + '-' + slug(product);
BU.voorraad = (bak) => rijen('voorraad').filter((r) => +r.aantal > 0 && (bak == null || String(r.bak) === String(bak))).sort((a, b) => String(a.product).localeCompare(String(b.product), 'nl'));
BU.voorraadVan = (product) => rijen('voorraad').filter((r) => r.product === product && +r.aantal > 0);
BU.voorraadAan = () => rijen('voorraad').some((r) => +r.aantal > 0);
BU.aantalIn = (bak, product) => { const r = rijen('voorraad').find((x) => x.id === vrId(bak, product)); return r ? Math.max(0, +r.aantal || 0) : 0; };
/* Aantal zetten; geeft {path, voor} terug (voor ongedaan maken) of null als opslaan mislukte */
BU.zetAantal = async function (bak, product, aantal) {
  const id = vrId(bak, product), path = 'data/crew/voorraad/' + id;
  const oud = rijen('voorraad').find((x) => x.id === id);
  const voor = oud ? schoon(oud) : null;
  aantal = Math.max(0, Math.round(aantal));
  const ok = await BU.restore(path, aantal > 0 ? {bak: String(bak), product, aantal, gewijzigd: new Date().toISOString()} : null);
  return ok ? {path, voor} : null;
};
BU.terugzetten = async function (stappen) {
  let ok = true;
  for (const s of (stappen || []).slice().reverse()) if (!(await BU.restore(s.path, s.voor))) ok = false;
  return ok;
};
function bakNaam(bak) { return 'bak ' + bak + (BU.binName(bak) ? ' · ' + BU.binName(bak) : ''); }
/* Regel in een voorraadlijst: naam, KH/Na en − aantal + */
function vrItem(r) {
  const p = BU.prodInfo(r.product);
  const it = mk('div', 'bu-vri');
  const t = mk('div', 'bu-vri-t'); t.append(mk('b', null, r.product));
  const info = BU.prodRegel(p); if (info) t.append(mk('small', null, (p && p.portie ? 'per portie ' : '') + info));
  if (p && p.eigen) {
    const e = mk('button', 'bu-linkbtn', 'Eigen product · aanpassen', {type: 'button'});
    e.addEventListener('click', () => BU.pfOpen({edit: p}));
    t.append(e);
  }
  const st = mk('div', 'bu-step');
  const min = mk('button', null, '−', {type: 'button', 'aria-label': 'Eén ' + r.product + ' eruit'});
  const plus = mk('button', null, '+', {type: 'button', 'aria-label': 'Eén ' + r.product + ' erbij'});
  min.addEventListener('click', () => BU.zetAantal(r.bak, r.product, BU.aantalIn(r.bak, r.product) - 1));
  plus.addEventListener('click', () => BU.zetAantal(r.bak, r.product, BU.aantalIn(r.bak, r.product) + 1));
  st.append(min, mk('output', null, String(r.aantal), {'aria-label': 'Aantal ' + r.product}), plus);
  it.append(t, st);
  return it;
}
BU.vrLijst = function (bak) {
  const vr = BU.voorraad(bak);
  if (!vr.length) return [mk('p', 'bu-vr-leeg', 'Nog niets gescand in deze bak.')];
  return vr.map(vrItem);
};
/* Rij met 8 gekleurde bakknoppen */
function bakkies(el, gekozen, opKlik) {
  const b = dash.data('bakken'); const lijst = b.status === 'ok' ? b.data : [];
  el.replaceChildren(...lijst.map((r) => {
    const k = mk('button', null, String(r.bak), {type: 'button', 'aria-pressed': String(String(r.bak) === String(gekozen)), 'aria-label': 'Bak ' + r.bak + ' ' + r.naam});
    k.style.background = r.kleur || '#64748b';
    k.addEventListener('click', () => opKlik(String(r.bak)));
    return k;
  }));
}

/* ---------- Scanner ---------- */
const SC = BU.scan = {mode: 'in', bak: '1', gen: 0, stream: null, det: null, timer: null, laatst: {code: '', t: 0}, kiezen: false, stappen: null, wig: '', wigT: 0};
try { const b = localStorage.getItem('bu-scan-bak'); if (b) SC.bak = b; } catch (e) {}
const scEl = (id) => document.getElementById(id);
function scStatus(t) { const s = scEl('bu-scan-status'); if (s) zetTekst(s, t); }
function scBakUi() {
  const sheet = scEl('bu-scan'); if (!sheet) return;
  sheet.dataset.mode = SC.mode;
  $('#bu-scan [data-scanmode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scanmode === SC.mode)));
  const bk = scEl('bu-scan-bakken'); if (bk) bakkies(bk, SC.bak, (bak) => { SC.bak = bak; try { localStorage.setItem('bu-scan-bak', bak); } catch (e) {} scBakUi(); if (SC.kiezen && SC.herteken) SC.herteken(); });
  const n = BU.voorraad(SC.bak).reduce((s, r) => s + (+r.aantal || 0), 0);
  const bn = scEl('bu-scan-baknaam');
  if (bn) {
    bn.replaceChildren(chip(SC.bak), document.createTextNode((BU.binName(SC.bak) || 'bak ' + SC.bak) + ' '));
    bn.append(mk('small', null, '· nu ' + n + (n === 1 ? ' stuk' : ' stuks')));
  }
  const h = scEl('bu-scan-inh-h'); if (h) zetTekst(h, 'In bak ' + SC.bak + (BU.binName(SC.bak) ? ' · ' + BU.binName(SC.bak) : ''));
  dash.draw('scan-inhoud');
  if (!SC.kiezen && SC.stream) scStatus(SC.mode === 'in' ? 'Houd de streepjescode in het kader' : 'Uit de bak: houd de streepjescode in het kader');
}
dash.draw('scan-inhoud', (el) => { el.replaceChildren(...BU.vrLijst(SC.bak)); });
BU.scanOpen = function (bak, mode) {
  if (bak) { SC.bak = String(bak); try { localStorage.setItem('bu-scan-bak', SC.bak); } catch (e) {} }
  SC.mode = mode || 'in'; SC.kiezen = false; SC.stappen = null;
  const sheet = scEl('bu-scan'); if (!sheet) return;
  sheet.classList.remove('kiezen');
  scEl('bu-scan-res').replaceChildren(); scEl('bu-scan-res').className = 'bu-scan-res';
  BU.openOv('bu-scan');
  if (BU.audioOn) BU.audioOn();
  scBakUi();
  scanStart();
};
on('#bu-scan-open', 'click', () => BU.scanOpen());
on('#bu-scan [data-scanmode]', 'click', (e) => { SC.mode = e.currentTarget.dataset.scanmode; scBakUi(); });
on('#bu-scan-retry', 'click', () => scanStart());
on('#bu-scan-lamp', 'click', async (e) => {
  const b = e.currentTarget; const tr = SC.stream && SC.stream.getVideoTracks()[0]; if (!tr) return;
  const aan = b.getAttribute('aria-pressed') !== 'true';
  try { await tr.applyConstraints({advanced: [{torch: aan}]}); b.setAttribute('aria-pressed', String(aan)); } catch (err) { b.hidden = true; }
});
on('#bu-scan-form', 'submit', (e) => {
  e.preventDefault();
  const i = scEl('bu-scan-code'); const v = i ? i.value : '';
  if (i) { i.value = ''; i.blur(); }
  BU.scanCode(v);
});
/* Handscanner (bluetooth/usb) typt de code razendsnel + Enter: opvangen zolang het scanvenster bovenaan staat */
document.addEventListener('keydown', (e) => {
  if (BU.topOv() !== 'bu-scan' || SC.kiezen) return;
  const t = e.target; if (t && t.matches && t.matches('input,textarea,select')) return;
  const nu = Date.now();
  if (nu - SC.wigT > 100) SC.wig = '';
  SC.wigT = nu;
  if (e.key === 'Enter') { if (SC.wig.length >= 6) { e.preventDefault(); const c = SC.wig; SC.wig = ''; BU.scanCode(c); } return; }
  if (e.key && e.key.length === 1 && /[0-9A-Za-z]/.test(e.key)) SC.wig += e.key;
});
function laadScript(src) {
  return new Promise((ok, fout) => {
    const s = document.createElement('script'); s.src = src; s.async = true;
    s.onload = () => ok(); s.onerror = () => { s.remove(); fout(new Error('laden mislukt: ' + src)); };
    document.head.appendChild(s);
  });
}
const FORMATEN = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];
/* Ingebouwde BarcodeDetector (Android Chrome), anders ZXing (vendor/, ook offline): iPhone, desktop */
function maakDetector() {
  if (SC.detP) return SC.detP;
  SC.detP = (async () => {
    if ('BarcodeDetector' in window) {
      try {
        const f = await window.BarcodeDetector.getSupportedFormats();
        if (f.includes('ean_13')) { SC.native = true; return new window.BarcodeDetector({formats: FORMATEN.filter((x) => f.includes(x))}); }
      } catch (e) {}
    }
    if (!window.BarcodeDetectionAPI) await laadScript('vendor/barcode-detector.js');
    const api = window.BarcodeDetectionAPI;
    if (!api || !api.BarcodeDetector) throw new Error('geen barcodelezer');
    await api.prepareZXingModule({
      overrides: {locateFile: (path, prefix) => (path.endsWith('.wasm') ? new URL('vendor/' + path, document.baseURI).href : prefix + path)},
      fireImmediately: true
    });
    SC.native = false;
    return new api.BarcodeDetector({formats: FORMATEN});
  })();
  SC.detP.catch(() => { SC.detP = null; });
  return SC.detP;
}
function camUit(tekst) {
  const c = scEl('bu-scan-cam'); if (c) c.classList.add('uit');
  $('#bu-scan-retry').forEach((b) => { b.hidden = false; });
  $('#bu-scan-lamp').forEach((b) => { b.hidden = true; });
  scStatus(tekst + ' Typ de code hieronder.');
}
async function scanStart() {
  scanStop();
  const gen = SC.gen;
  const cam = scEl('bu-scan-cam'), video = scEl('bu-scan-video');
  if (!cam || !video) return;
  cam.classList.remove('uit'); $('#bu-scan-retry').forEach((b) => { b.hidden = true; });
  scStatus('Camera starten…');
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    camUit(window.isSecureContext ? 'Deze app of browser geeft geen toegang tot de camera.' : 'De camera werkt alleen in de online webapp (https).');
    return;
  }
  let det;
  try { det = await maakDetector(); } catch (e) { if (gen === SC.gen) camUit('De barcodelezer kon niet laden.'); return; }
  if (gen !== SC.gen) return;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1280}, height: {ideal: 720}}});
  } catch (e) {
    if (gen !== SC.gen) return;
    const n = e && e.name;
    camUit(n === 'NotAllowedError' || n === 'SecurityError' ? 'Geen toestemming voor de camera. Sta de camera toe (slotje of instellingen van de browser) en tik op "Camera opnieuw proberen".' :
      n === 'NotFoundError' || n === 'OverconstrainedError' ? 'Geen camera gevonden.' : n === 'NotReadableError' ? 'De camera is bezet door een andere app.' : 'Camera starten lukte niet.');
    return;
  }
  if (gen !== SC.gen || BU.topOv() === null || scEl('bu-scan').hidden) { stream.getTracks().forEach((t) => t.stop()); return; }
  SC.stream = stream; SC.det = det;
  video.srcObject = stream;
  try { await video.play(); } catch (e) {}
  const tr = stream.getVideoTracks()[0];
  try { const p = tr.applyConstraints({advanced: [{focusMode: 'continuous'}]}); if (p && p.catch) p.catch(() => {}); } catch (e) {}
  let caps = {}; try { caps = tr.getCapabilities ? tr.getCapabilities() : {}; } catch (e) {}
  $('#bu-scan-lamp').forEach((b) => { b.hidden = !caps.torch; b.setAttribute('aria-pressed', 'false'); });
  scBakUi();
  scanLus(gen);
}
function scanStop() {
  SC.gen++;
  clearTimeout(SC.timer); SC.timer = null;
  if (SC.stream) { SC.stream.getTracks().forEach((t) => { try { t.stop(); } catch (e) {} }); SC.stream = null; }
  const v = scEl('bu-scan-video'); if (v) { try { v.pause(); } catch (e) {} v.srcObject = null; }
}
BU.scanStop = scanStop;
async function scanLus(gen) {
  if (gen !== SC.gen) return;
  const v = scEl('bu-scan-video');
  const klaar = v && v.readyState >= 2 && v.videoWidth > 0;
  if (klaar && BU.topOv() === 'bu-scan' && !SC.kiezen && !document.hidden && SC.det) {
    let res = [];
    try { res = await SC.det.detect(v); } catch (e) {}
    if (gen !== SC.gen) return;
    const r = (res || []).find((x) => x && x.rawValue);
    if (r) gezien(r.rawValue);
  }
  SC.timer = setTimeout(() => scanLus(gen), SC.native ? 100 : 150);
}
/* Dezelfde code die in beeld blijft telt één keer; pas weer na 1,2 s uit beeld */
function gezien(raw) {
  const code = normCode(raw); if (!code) return;
  const nu = performance.now();
  if (code === SC.laatst.code && nu - SC.laatst.t < 1200) { SC.laatst.t = nu; return; }
  SC.laatst = {code, t: nu};
  BU.scanCode(code);
}
function normCode(raw) {
  let c = String(raw || '').trim().replace(/\s+/g, '');
  if (!/^[0-9A-Za-z\-.]{4,40}$/.test(c)) return '';
  if (/^\d{12}$/.test(c)) c = '0' + c; /* UPC-A = EAN-13 met een 0 ervoor */
  return c.replace(/[^0-9A-Za-z-]/g, '');
}
function piep(soort) {
  try { navigator.vibrate && navigator.vibrate(soort === 'fout' ? [80, 60, 80] : 40); } catch (e) {}
  if (!BU.ac || BU.ac.state !== 'running') return;
  const g0 = Math.max(0.15, BU.gain() * 0.6);
  let t = BU.ac.currentTime + 0.01;
  const kort = (f, d) => {
    const o = BU.ac.createOscillator(), g = BU.ac.createGain();
    o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(BU.ac.destination);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(g0, t + 0.01); g.gain.setValueAtTime(g0, t + d - 0.02); g.gain.linearRampToValueAtTime(0, t + d);
    o.start(t); o.stop(t + d + 0.02); t += d + 0.04;
  };
  try {
    if (soort === 'in') kort(1760, 0.09);
    else if (soort === 'uit') { kort(1200, 0.07); kort(900, 0.09); }
    else if (soort === 'nieuw') { kort(1320, 0.07); kort(1760, 0.07); }
    else { kort(330, 0.16); kort(250, 0.2); }
  } catch (e) {}
}
function flits(soort) {
  const c = scEl('bu-scan-cam'); if (!c) return;
  c.classList.remove('flits-in', 'flits-uit'); void c.offsetWidth; c.classList.add(soort === 'uit' ? 'flits-uit' : 'flits-in');
  clearTimeout(SC.flitsT); SC.flitsT = setTimeout(() => c.classList.remove('flits-in', 'flits-uit'), 600);
}
BU.scanCode = function (raw) {
  const code = normCode(raw);
  if (!code) { piep('fout'); toonRes('wa', 'Geen geldige barcode', 'Probeer opnieuw of typ de cijfers onder de streepjes.'); return; }
  const map = rijen('barcodes').find((r) => r.id === code || r.code === code);
  const p = map ? BU.prodInfo(map.product) : null;
  SC.code = code;
  if (!p) return onbekend(code);
  return doeActie(p);
};
/* Porties per verpakking (per streepjescode): een pot jam van 450 g = 30 porties van 15 g. Zonder waarde: 1. */
BU.portiesPer = function (code) { const m = code ? rijen('barcodes').find((r) => r.id === code || r.code === code) : null; return m && +m.porties > 0 ? +m.porties : 1; };
const portieGram = (p) => { const m = /^(\d+(?:[.,]\d+)?)\s*g\b/.exec(String(p && p.portie || '')); return m ? +m[1].replace(',', '.') : 0; };
/* Vraag het bij beleg altijd; bij de rest via "Meer porties per verpakking?" */
function portiesVraag(p, bak, code, open) {
  const w = mk('div', 'bu-porties');
  const per = BU.portiesPer(code); const g = portieGram(p);
  if (!open) {
    w.append(knop(per > 1 ? 'Per scan ' + per + ' porties · aanpassen' : 'Meer porties per verpakking?', 'ghost', () => w.replaceWith(portiesVraag(p, bak, code, true))));
    return w;
  }
  w.append(mk('p', null, 'Hoeveel zit er in één verpakking van ' + p.product + '? Eén portie is ' + (p.portie || '1 stuk') + '.'));
  const rij = mk('div', 'bu-row');
  const inp = mk('input', 'bu-in', null, {type: 'number', min: '1', step: '1', inputmode: 'numeric', 'aria-label': g ? 'Gram per verpakking' : 'Porties per verpakking', style: 'flex:1 1 120px;width:auto'});
  inp.value = String(g ? Math.round(per * g) : per);
  rij.append(inp, mk('span', 'bu-muted', g ? 'gram' : 'porties'));
  const uitleg = mk('p', 'bu-muted');
  const reken = () => { const v = +inp.value || 0; return g ? Math.max(1, Math.round(v / g)) : Math.max(1, Math.round(v)); };
  const toon = () => zetTekst(uitleg, g ? '= ' + reken() + (reken() === 1 ? ' portie' : ' porties') + ' van ' + getal(g) + ' g' : '');
  inp.addEventListener('input', toon); toon();
  w.append(rij, uitleg, knop('Opslaan', 'pri', async () => {
    const nieuw = reken(); const oud = per;
    const ok = await BU.restore('data/crew/barcode/' + code, {code, product: p.product, porties: nieuw});
    if (!ok) return;
    /* De scan van net telde met de oude waarde: verschil erbij */
    if (SC.mode === 'in' && nieuw !== oud) { const st = await BU.zetAantal(bak, p.product, BU.aantalIn(bak, p.product) + nieuw - oud); if (st) SC.stappen = (SC.stappen || []).concat([st]); }
    scBakUi(); toonIn(p, bak, BU.prodRegel(p));
  }));
  return w;
}
function koppel(code, product) { return BU.restore('data/crew/barcode/' + code, {code, product}); }
/* Resultaatkaart onder de camera */
function toonRes(cls, groot, sub, extra) {
  const r = scEl('bu-scan-res'); if (!r) return;
  r.className = 'bu-scan-res ' + cls;
  const kids = [mk('div', 'bu-scan-big', groot)];
  if (sub) { const s = mk('div', 'bu-scan-sub'); if (Array.isArray(sub)) s.append(...sub); else s.textContent = sub; kids.push(s); }
  (extra || []).forEach((x) => kids.push(x));
  r.replaceChildren(...kids);
}
function knop(tekst, cls, fn) { const b = mk('button', 'bu-btn ' + (cls || ''), tekst, {type: 'button'}); b.addEventListener('click', fn); return b; }
async function doeActie(p, bakVast) {
  const info = BU.prodRegel(p);
  if (SC.mode === 'in') {
    const bak = bakVast || SC.bak; const nu = BU.aantalIn(bak, p.product);
    const st = await BU.zetAantal(bak, p.product, nu + BU.portiesPer(SC.code));
    if (!st) { piep('fout'); toonRes('wa', 'Opslaan lukte niet', 'Er is niets veranderd. Probeer het nog eens.'); return; }
    SC.stappen = [st]; piep('in'); flits('in'); scBakUi();
    toonIn(p, bak, info);
    return;
  }
  /* Uit de bak: eerst de gekozen bak, anders de bak waar hij wel in zit */
  let bak = bakVast || SC.bak, nu = BU.aantalIn(bak, p.product), elders = false;
  if (nu <= 0) {
    const vr = BU.voorraadVan(p.product);
    if (vr.length > 1 && !bakVast) {
      piep('nieuw');
      const acts = mk('div', 'bu-scan-acts');
      vr.forEach((r) => acts.append(knop('Uit bak ' + r.bak + ' (' + r.aantal + ')', '', () => doeActie(p, String(r.bak)))));
      toonRes('wa', p.product, 'Zit niet in bak ' + SC.bak + '. Uit welke bak haal je hem?', [acts]);
      return;
    }
    if (vr.length === 1) { bak = String(vr[0].bak); nu = +vr[0].aantal || 0; elders = true; }
  }
  if (nu <= 0) { piep('fout'); toonRes('wa', p.product, 'Zit in geen enkele bak. Er is niets veranderd.', info ? [mk('div', 'bu-muted', info)] : []); return; }
  const st = await BU.zetAantal(bak, p.product, nu - BU.portiesPer(SC.code));
  if (!st) { piep('fout'); toonRes('wa', 'Opslaan lukte niet', 'Er is niets veranderd. Probeer het nog eens.'); return; }
  SC.stappen = [st]; piep('uit'); flits('uit'); scBakUi();
  toonUit(p, bak, info, elders);
}
function toonIn(p, bak, info) {
  const n = BU.aantalIn(bak, p.product); const per = BU.portiesPer(SC.code);
  const sub = [chip(bak), document.createTextNode('in ' + (BU.binName(bak) || 'bak ' + bak) + ' · '), mk('b', null, 'nu ' + n)];
  const extra = [];
  if (info) extra.push(mk('div', 'bu-muted', info));
  if (p.bak && String(p.bak) !== String(bak) && !p.eigen) {
    extra.push(mk('div', 'bu-wa', 'Let op: hoort volgens de lijst in ' + bakNaam(p.bak) + '.'));
  }
  const acts = mk('div', 'bu-scan-acts');
  acts.append(knop(per > 1 ? '＋ nog een (' + per + ' porties)' : '＋1 nog een', '', async () => {
    const st = await BU.zetAantal(bak, p.product, BU.aantalIn(bak, p.product) + per);
    if (st) { SC.stappen = [st]; piep('in'); scBakUi(); toonIn(p, bak, info); }
  }));
  if (p.bak && String(p.bak) !== String(bak) && !p.eigen) {
    acts.append(knop('Naar bak ' + p.bak, 'warn', async () => {
      const a = await BU.zetAantal(bak, p.product, BU.aantalIn(bak, p.product) - 1);
      const b = a && await BU.zetAantal(p.bak, p.product, BU.aantalIn(p.bak, p.product) + 1);
      SC.stappen = [a, b].filter(Boolean); scBakUi();
      if (b) { piep('in'); toonIn(p, String(p.bak), info); }
    }));
  }
  acts.append(knop('Ongedaan maken', 'ghost', ongedaan));
  extra.push(acts);
  if (SC.code) extra.push(portiesVraag(p, bak, SC.code, p.soort === 'beleg' && !rijen('barcodes').some((r) => (r.id === SC.code || r.code === SC.code) && +r.porties > 0)));
  toonRes('in', '＋' + (per > 1 ? per + ' porties ' : '1 ') + p.product, sub, extra);
}
function toonUit(p, bak, info, elders) {
  const n = BU.aantalIn(bak, p.product);
  const sub = [chip(bak), document.createTextNode('uit ' + (BU.binName(bak) || 'bak ' + bak) + ' · '), mk('b', null, n ? 'nog ' + n : 'nu op')];
  const extra = [];
  if (elders) extra.push(mk('div', 'bu-wa', 'Zat niet in bak ' + SC.bak + ', wel in bak ' + bak + '.'));
  if (info) extra.push(mk('div', 'bu-muted', info));
  const acts = mk('div', 'bu-scan-acts');
  const per1 = BU.portiesPer(SC.code);
  if (n > 0) acts.append(knop(per1 > 1 ? '− nog een (' + per1 + ' porties)' : '−1 nog een', '', async () => {
    const st = await BU.zetAantal(bak, p.product, BU.aantalIn(bak, p.product) - BU.portiesPer(SC.code));
    if (st) { SC.stappen = [st]; piep('uit'); scBakUi(); toonUit(p, bak, info, false); }
  }));
  acts.append(knop('Ongedaan maken', 'ghost', ongedaan));
  extra.push(acts);
  const per = BU.portiesPer(SC.code);
  toonRes('uit', '−' + (per > 1 ? per + ' porties ' : '1 ') + p.product, sub, extra);
}
async function ongedaan() {
  const st = SC.stappen; SC.stappen = null;
  if (!st || !st.length) return;
  const ok = await BU.terugzetten(st);
  scBakUi();
  toonRes(ok ? '' : 'wa', ok ? 'Ongedaan gemaakt' : 'Ongedaan maken lukte niet', ok ? 'De voorraad staat weer zoals hij was.' : 'Controleer de voorraad hieronder.');
}
/* Onbekende barcode: één keer kiezen welk product het is (of een nieuw product maken) */
function onbekend(code) {
  piep('nieuw');
  SC.kiezen = true;
  const sheet = scEl('bu-scan'); if (sheet) sheet.classList.add('kiezen');
  const pend = SC.pend = {code, off: null, zoekt: navigator.onLine !== false && /^\d{8,14}$/.test(code), q: ''};
  const klaarMet = () => {
    SC.kiezen = false; SC.herteken = null;
    if (sheet) sheet.classList.remove('kiezen');
    SC.laatst = {code, t: performance.now()};
  };
  const kies = async (p) => {
    if (!(await koppel(code, p.product))) { piep('fout'); return; }
    klaarMet(); doeActie(p);
  };
  const lijst = mk('div', 'bu-pick'); const sugBox = mk('div', 'bu-pick'); const offP = mk('p', 'bu-muted');
  const zoek = mk('input', 'bu-in', null, {type: 'search', placeholder: 'Zoek in alle producten', 'aria-label': 'Zoek product', enterkeyhint: 'search', autocomplete: 'off'});
  const pickBtn = (p, sug) => {
    const b = mk('button', 'bu-pick-b' + (sug ? ' sug' : ''), null, {type: 'button'});
    if (p.bak) b.append(chip(p.bak));
    const s = mk('span', 'bu-pick-t'); s.append(mk('b', null, p.product)); const r = BU.prodRegel(p); if (r) s.append(mk('small', null, r));
    b.append(s); b.addEventListener('click', () => kies(p)); return b;
  };
  const tekenLijst = () => {
    const q = zoekNorm(pend.q).trim();
    let ps = BU.alleProd();
    if (q) ps = ps.filter((p) => q.split(/\s+/).every((t) => zoekNorm([p.product, p.zoekwoorden, p.portie, BU.binName(p.bak)].join(' ')).includes(t)));
    else ps = ps.filter((p) => String(p.bak) === String(SC.bak));
    lijst.replaceChildren(...(ps.length ? ps.slice(0, 30).map((p) => pickBtn(p)) : [mk('p', 'bu-muted', q ? 'Niets gevonden. Maak een nieuw product.' : 'Geen producten in deze bak op de lijst. Zoek hierboven of maak een nieuw product.')]));
    lh.textContent = q ? 'Gevonden' : 'Op de lijst voor bak ' + SC.bak;
  };
  const lh = mk('h3', 'bu-sect');
  zoek.addEventListener('input', () => { pend.q = zoek.value; tekenLijst(); });
  const nieuw = knop('＋ Nieuw product', 'pri', () => BU.pfOpen({code, bak: SC.bak, off: pend.off, naam: pend.q || (pend.off && pend.off.naam) || '',
    okLabel: SC.mode === 'in' ? 'Opslaan en in de bak' : 'Opslaan', klaar: (p) => { klaarMet(); doeActie(p); }}));
  const annuleer = knop('Annuleren', 'ghost', () => { klaarMet(); toonRes('', 'Niet opgeslagen', 'Code ' + code + ' is niet gekoppeld. Scan verder.'); });
  const acts = mk('div', 'bu-scan-acts'); acts.append(nieuw, annuleer);
  const tekenOff = () => {
    if (pend.zoekt) offP.textContent = 'Opzoeken in Open Food Facts…';
    else if (pend.off) offP.textContent = 'Open Food Facts: ' + pend.off.naam + (pend.off.kh != null || pend.off.na != null ? ' · ' + [pend.off.kh != null ? getal(pend.off.kh) + ' g KH' : '', pend.off.na != null ? pend.off.na + ' mg Na' : ''].filter(Boolean).join(' · ') + ' ' + pend.off.basis : '');
    else offP.textContent = '';
    offP.hidden = !offP.textContent;
    const sug = pend.off ? lijktOp(pend.off.naam) : [];
    sugBox.replaceChildren(...(sug.length ? [mk('h3', 'bu-sect', 'Lijkt op')].concat(sug.map((p) => pickBtn(p, true))) : []));
  };
  SC.herteken = tekenLijst;
  tekenLijst(); tekenOff();
  toonRes('wa', 'Nieuwe barcode', 'Welk product is dit? Kies het één keer; daarna herkent de app deze code vanzelf.',
    [mk('p', 'bu-muted', 'Code ' + code), offP, sugBox, zoek, lh, lijst, acts]);
  try { scEl('bu-scan-res').scrollIntoView({block: 'start', behavior: 'smooth'}); } catch (e) {}
  if (pend.zoekt) offZoek(code).then((o) => { if (SC.pend !== pend) return; pend.zoekt = false; pend.off = o; tekenOff(); });
}
/* Productgegevens bij een barcode opzoeken in Open Food Facts (alleen de barcode gaat mee). Mislukt = null. */
async function offZoek(code) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const t = setTimeout(() => { if (ctl) ctl.abort(); }, 6000);
  try {
    const r = await fetch('https://world.openfoodfacts.org/api/v2/product/' + encodeURIComponent(code) + '.json?fields=product_name,product_name_nl,brands,serving_size,nutriments', ctl ? {signal: ctl.signal} : {});
    if (!r.ok) return null;
    const j = await r.json(); if (!j || j.status !== 1 || !j.product) return null;
    const p = j.product, n = p.nutriments || {};
    const naam = String(p.product_name_nl || p.product_name || '').trim(), merk = String(p.brands || '').split(',')[0].trim();
    const vol = naam && merk && !zoekNorm(naam).includes(zoekNorm(merk)) ? merk + ' ' + naam : (naam || merk);
    if (!vol) return null;
    const num = (v) => (v == null || v === '' || isNaN(+v) ? null : +v);
    const portie = num(n.carbohydrates_serving) != null || num(n.sodium_serving) != null || num(n.salt_serving) != null;
    const kh = num(portie ? n.carbohydrates_serving : n.carbohydrates_100g);
    const naG = portie ? (num(n.sodium_serving) != null ? num(n.sodium_serving) : num(n.salt_serving) != null ? num(n.salt_serving) / 2.5 : null)
      : (num(n.sodium_100g) != null ? num(n.sodium_100g) : num(n.salt_100g) != null ? num(n.salt_100g) / 2.5 : null);
    return {naam: vol, portie: portie ? String(p.serving_size || '1 portie') : '100 g', basis: portie ? 'per portie' : 'per 100 g',
      kh: kh == null ? null : Math.round(kh * 10) / 10, na: naG == null ? null : Math.round(naG * 1000)};
  } catch (e) { return null; } finally { clearTimeout(t); }
}
function lijktOp(naam) {
  const tok = (s) => zoekNorm(s).split(/[^a-z0-9]+/).filter((x) => x.length >= 3);
  const q = new Set(tok(naam)); if (!q.size) return [];
  return BU.alleProd().map((p) => {
    let s = 0; tok(p.product).forEach((x) => { if (q.has(x)) s += 2; }); tok(p.zoekwoorden).forEach((x) => { if (q.has(x)) s += 1; });
    return {p, s};
  }).filter((x) => x.s >= 2).sort((a, b) => b.s - a.s).slice(0, 3).map((x) => x.p);
}
/* Camera uit als de app naar de achtergrond gaat, weer aan als hij terugkomt */
document.addEventListener('visibilitychange', () => {
  const open = scEl('bu-scan') && !scEl('bu-scan').hidden;
  if (document.hidden) scanStop(); else if (open) scanStart();
});

/* ---------- Productformulier: nieuw of eigen product aanpassen (met KH en natrium) ---------- */
const PF = {opts: null, bak: ''};
BU.pfOpen = function (opts) {
  const f = scEl('bu-pf-form'); if (!f) return;
  PF.opts = opts || {}; const e = PF.opts.edit, o = PF.opts.off;
  f.reset();
  zetTekst(scEl('bu-pf-h'), e ? 'Product aanpassen' : 'Nieuw product');
  f.elements.product.value = e ? e.product : (PF.opts.naam || '');
  f.elements.portie.value = e ? (e.portie || '') : (o ? o.portie : '');
  const kh = e ? e.kh : (o ? o.kh : null), na = e ? e.na : (o ? o.na : null);
  f.elements.kh.value = leeg(kh) ? '' : getal(+kh);
  f.elements.na.value = leeg(na) ? '' : String(Math.round(+na));
  PF.bak = String(e ? (e.bak || '') : (PF.opts.bak || ''));
  pfBak();
  const off = scEl('bu-pf-off');
  zetTekst(off, !e && o ? 'Gevonden in Open Food Facts, waarden ' + o.basis + (o.basis === 'per 100 g' ? ': pas ze aan naar 1 portie als dat nodig is.' : '. Controleer ze even.') : '');
  const code = e ? e.code : PF.opts.code;
  $('#bu-pf-code').forEach((p) => { p.hidden = !code; p.textContent = code ? 'Barcode ' + code : ''; });
  $('#bu-pf-bad').forEach((p) => { p.hidden = true; });
  $('#bu-pf-del').forEach((b) => { b.hidden = !e; b.textContent = 'Verwijderen'; b.dataset.zeker = ''; });
  zetTekst(scEl('bu-pf-ok'), PF.opts.okLabel || 'Opslaan');
  BU.openOv('bu-pf');
};
function pfBak() {
  const el = scEl('bu-pf-bak'); if (!el) return;
  bakkies(el, PF.bak, (bak) => { PF.bak = PF.bak === bak ? '' : bak; pfBak(); });
}
on('#bu-pf-form', 'input', (e) => {
  /* Zout (g) → natrium (mg): zout × 400 */
  if (e.target.name !== 'zout') return;
  const v = String(e.target.value).trim().replace(',', '.'); const f = e.currentTarget;
  if (v !== '' && isFinite(+v) && +v >= 0) f.elements.na.value = String(Math.round(+v * 400));
});
on('#bu-pf-form', 'submit', async (e) => {
  e.preventDefault();
  const f = e.currentTarget, bad = scEl('bu-pf-bad');
  const fout = (t) => { if (bad) { bad.textContent = t; bad.hidden = false; } };
  const naam = String(f.elements.product.value || '').trim().replace(/\s+/g, ' ');
  if (!naam) { fout('Vul een naam in.'); f.elements.product.focus(); return; }
  const num = (v) => { v = String(v || '').trim().replace(',', '.'); if (!v) return null; const x = Number(v); return isFinite(x) && x >= 0 ? x : NaN; };
  const kh = num(f.elements.kh.value), na = num(f.elements.na.value);
  if (Number.isNaN(kh) || Number.isNaN(na)) { fout('Koolhydraten en natrium: alleen een getal (of leeg laten).'); return; }
  const o = PF.opts || {}, e0 = o.edit;
  /* Bestaat er al een product op de vaste lijst met deze naam? Dan dat gebruiken. */
  const pr = dash.data('producten');
  const vast = pr.status === 'ok' ? pr.data.find((p) => zoekNorm(p.product) === zoekNorm(naam)) : null;
  if (vast && !e0) {
    if (o.code) await koppel(o.code, vast.product);
    BU.closeOv('bu-pf');
    if (o.klaar) o.klaar(vast);
    return;
  }
  if (vast && e0) { fout('Er staat al een product "' + vast.product + '" op de lijst. Kies een andere naam.'); return; }
  const row = {product: naam, bak: PF.bak, portie: String(f.elements.portie.value || '').trim(), kh: kh == null ? null : Math.round(kh * 10) / 10, na: na == null ? null : Math.round(na), code: (e0 ? e0.code : o.code) || '', gewijzigd: new Date().toISOString()};
  const id = slug(naam);
  let ok = await BU.restore('data/crew/eigenproduct/' + id, row);
  if (ok && e0 && e0.id && e0.id !== id) {
    /* Andere naam: oude weg, voorraad en barcodes meeverhuizen */
    ok = await BU.restore('data/crew/eigenproduct/' + e0.id, null);
    for (const r of rijen('voorraad').filter((x) => x.product === e0.product)) {
      const n = +r.aantal || 0;
      await BU.restore('data/crew/voorraad/' + r.id, null);
      if (n > 0) await BU.zetAantal(r.bak, naam, BU.aantalIn(r.bak, naam) + n);
    }
    for (const b of rijen('barcodes').filter((x) => x.product === e0.product)) await koppel(b.id, naam);
  }
  if (ok && !e0 && o.code) ok = await koppel(o.code, naam);
  if (!ok) { fout('Opslaan lukte niet. Probeer het nog eens.'); return; }
  BU.closeOv('bu-pf');
  if (o.klaar) o.klaar(BU.prodInfo(naam) || {product: naam, bak: row.bak, portie: row.portie, kh: row.kh, na: row.na, eigen: true});
});
on('#bu-pf-del', 'click', async (e) => {
  const b = e.currentTarget; const p = PF.opts && PF.opts.edit; if (!p) return;
  const vr = BU.voorraadVan(p.product).reduce((s, r) => s + (+r.aantal || 0), 0);
  if (!b.dataset.zeker) {
    b.dataset.zeker = '1'; b.textContent = vr ? 'Zeker? Ook de voorraad (' + vr + ') gaat weg' : 'Zeker? Tik nog eens';
    clearTimeout(PF.delT); PF.delT = setTimeout(() => { b.dataset.zeker = ''; b.textContent = 'Verwijderen'; }, 5000);
    return;
  }
  clearTimeout(PF.delT);
  for (const r of rijen('voorraad').filter((x) => x.product === p.product)) await BU.restore('data/crew/voorraad/' + r.id, null);
  for (const c of rijen('barcodes').filter((x) => x.product === p.product)) await BU.restore('data/crew/barcode/' + c.id, null);
  await BU.restore('data/crew/eigenproduct/' + p.id, null);
  BU.closeOv('bu-pf');
});

/* ---------- Rondeplan: per ronde vier lijstjes, met zoveel producten als je wilt ----------
   Standaardronde: instellingen/standaard {lijst}. Geldt voor elke ronde zonder eigen plan.
   Eigen plan voor ronde n: keuze/rNNN {ronde, lijst, en de oude velden fles, greep, kh, na, bak, cafeine (afgeleid)}.
   lijst = JSON-tekst met items {l, p, a}: l = 'dt' (drinken in de tent), 'dm' (drinken mee), 'et' (eten in de tent),
   'em' (eten mee); p = productnaam of drank uit DRANKEN; a = aantal porties.
   Rondelog: log/rNNN.lijst = de items van ronde n met per item op ('✓', '½' of '✗'). Daaruit volgen fles en greep (op?). */
const LIJSTEN = [
  {k: 'dt', naam: 'Drinken in de tent', drink: true},
  {k: 'dm', naam: 'Drinken mee', drink: true, mee: true},
  {k: 'et', naam: 'Eten in de tent'},
  {k: 'em', naam: 'Eten mee', mee: true}
];
BU.LIJSTEN = LIJSTEN;
const STD_PLAN = [{l: 'dm', p: 'Carb & Electrolyte', a: 1}, {l: 'em', p: 'Upfront Gel', a: 1}];
const OPS = ['✓', '½', '✗'];
function leesLijst(t) {
  let a = t;
  if (!Array.isArray(a)) { try { a = JSON.parse(t || '[]'); } catch (e) { a = []; } }
  if (!Array.isArray(a)) return [];
  return a.filter((x) => x && x.p && LIJSTEN.some((L) => L.k === x.l))
    .map((x) => { const it = {l: x.l, p: String(x.p), a: +x.a > 0 ? +x.a : 1}; if (OPS.includes(x.op)) it.op = x.op; return it; });
}
const lijstTekst = (items) => JSON.stringify(items.map((x) => (x.op ? {l: x.l, p: x.p, a: x.a, op: x.op} : {l: x.l, p: x.p, a: x.a})));
BU.leesLijst = leesLijst;
const itemNaam = (it) => (it.a > 1 ? getal(it.a) + ' × ' : '') + it.p;
BU.itemNaam = itemNaam;
BU.standaard = function () {
  const s = dash.data('instellingen'); const r = s.status === 'ok' ? s.data.find((x) => x.id === 'standaard') : null;
  return r ? leesLijst(r.lijst) : STD_PLAN.map((x) => Object.assign({}, x));
};
/* Keuze van vóór de lijstjes (één fles + één greep) */
function oudeKeuze(k) {
  const it = [];
  if (k.fles) it.push({l: 'dm', p: BU.fles(k.fles).naam, a: 1});
  if (k.greep && k.greep !== 'Niets') { const m = /^(\d+) × (.+)$/.exec(k.greep); it.push({l: 'em', p: m ? m[2] : String(k.greep), a: m ? +m[1] : 1}); }
  return it;
}
BU.plan = function (n) {
  const k = BU.keuze(n);
  if (k) return {items: k.lijst != null ? leesLijst(k.lijst) : oudeKeuze(k), eigen: true, keuze: k};
  return {items: BU.standaard(), eigen: false};
};
/* KH, Na, bak en cafeïne van één item (null = onbekend) */
BU.itemInfo = function (it) {
  const d = DRANKEN.find((x) => x.naam === it.p);
  if (d) return {kh: d.kh * it.a, na: d.na * it.a, bak: '1', portie: '1 fles (500 ml)', caf: 0};
  const p = BU.prodInfo(it.p);
  if (!p) return {kh: null, na: null, bak: '', portie: '', caf: 0};
  return {kh: leeg(p.kh) ? null : +p.kh * it.a, na: leeg(p.na) ? null : Math.round(+p.na * it.a), bak: p.bak || '', portie: p.portie || '', caf: (+p.cafeine || 0) * it.a, p};
};
/* Vocht in ml: een fles = 500 ml, anders "250 ml" uit de portie */
BU.itemMl = function (it) {
  if (DRANKEN.some((x) => x.naam === it.p)) return 500 * it.a;
  const p = BU.prodInfo(it.p); const m = /(\d+)\s*ml\b/i.exec(String(p && p.portie || ''));
  return m ? +m[1] * it.a : 0;
};
BU.planTotaal = (items) => items.reduce((t, it) => {
  const i = BU.itemInfo(it);
  if (i.kh == null) t.onb++; else t.kh += i.kh;
  if (i.na != null) t.na += i.na;
  t.ml += BU.itemMl(it);
  t.caf += i.caf; return t;
}, {kh: 0, na: 0, ml: 0, caf: 0, onb: 0});
const inLijst = (items, ks) => items.filter((x) => ks.includes(x.l));
BU.planTekst = (items, ks) => inLijst(items, ks).map(itemNaam).join(' + ');
/* Opslaan: doel = rondenummer of 'std' */
BU.planSave = async function (doel, items) {
  if (doel === 'std') return BU.save('data/crew/instellingen/standaard', {lijst: lijstTekst(items)});
  const n = +doel; const t = BU.planTotaal(items);
  const eten = inLijst(items, ['et', 'em']); const dr = inLijst(items, ['dm', 'dt'])[0];
  const b = eten.map((x) => BU.itemInfo(x).bak).find(Boolean) || '';
  const row = {ronde: n, lijst: lijstTekst(items), fles: dr ? dr.p : '', greep: eten.length ? eten.map(itemNaam).join(' + ') : 'Niets',
    kh: t.onb ? null : Math.round(t.kh), na: Math.round(t.na), bak: String(b), cafeine: t.caf};
  return BU.save('data/crew/keuze/r' + pad(n, 3), row);
};
BU.planTerug = (n) => BU.del('data/crew/keuze/r' + pad(n, 3));
async function planWijzig(doel, fn) {
  const items = (doel === 'std' ? BU.standaard() : BU.plan(+doel).items).map((x) => Object.assign({}, x));
  fn(items);
  await BU.planSave(doel, items);
  tekenPlannen();
}
BU.planVoegToe = (doel, l, naam, a) => planWijzig(doel, (items) => {
  const x = items.find((i) => i.l === l && i.p === naam);
  if (x) x.a += a || 1; else items.push({l, p: naam, a: a || 1});
});
function tekenPlannen() { ['klaar', 'alternatieven', 'geven', 'standaard', 'nodig', 'doel-info', 'pop', 'loper', 'zoeker', 'snel'].forEach((d) => dash.draw(d)); syncPauze(); }

/* Totaal van alle vier lijstjes samen tegen het doel (drinken in de tent telt mee) */
function planTotaalEl(items, n) {
  const t = BU.planTotaal(items); const box = mk('div', 'bu-pl-tot'); const d = BU.doel(n);
  const a = mk('span'); a.append(mk('b', khClass(t.kh, d), getal(Math.round(t.kh)) + (t.onb ? '+' : '')), document.createTextNode(' g KH'));
  const b = mk('span'); b.append(mk('b', naClass(t.na, d), String(Math.round(t.na))), document.createTextNode(' mg Na'));
  const c = mk('span'); c.append(mk('b', mlClass(t.ml, d), String(Math.round(t.ml))), document.createTextNode(' ml'));
  box.append(a, b, c, mk('span', 'bu-kdoel', 'doel ' + BU.doelKort(d) + (d.vanaf ? ' (' + (d.naam ? d.naam.toLowerCase() + ', ' : '') + 'vanaf ronde ' + d.vanaf + ')' : '')));
  const uit = [box];
  if (t.onb) uit.push(mk('p', 'bu-muted', t.onb === 1 ? '1 product zonder koolhydraten of natrium: niet meegeteld.' : t.onb + ' producten zonder koolhydraten of natrium: niet meegeteld.'));
  if (t.caf > 0 && n >= 1) { const cw = BU.cafOver(n, Math.max(BU.now(), BU.roundStart(n).getTime()), t.caf); uit.push(mk('p', cw ? 'bu-cafwarn' : 'bu-wa', cw || t.caf + ' mg cafeïne: alleen na overleg. Telt mee bij "Eten en drinken gegeven".')); }
  return uit;
}
/* Alleen lezen: wat er klaar moet staan, per lijstje */
function planOverzicht(n, items) {
  const box = mk('div', 'bu-pl');
  for (const L of LIJSTEN) {
    const its = inLijst(items, [L.k]); if (!its.length) continue;
    const g = mk('div', 'bu-pl-g'); g.append(mk('small', 'bu-pl-l', L.naam));
    for (const it of its) {
      const i = BU.itemInfo(it); const r = mk('div', 'bu-pl-i');
      if (i.bak) r.append(chip(i.bak));
      r.append(mk('b', null, itemNaam(it)));
      g.append(r);
    }
    box.append(g);
  }
  if (!items.length) box.append(mk('p', 'bu-muted', 'Niets gepland voor ronde ' + n + '.'));
  box.append(...planTotaalEl(items, n));
  return box;
}
BU.planOverzicht = planOverzicht;

/* Kandidaten voor een lijstje: drinken of eten, de rest via zoeken */
function kandidaten(L, alles) {
  const prods = BU.alleProd().filter((p) => p.soort !== 'verzorging' && p.soort !== 'fles');
  const dranken = DRANKEN.map((d) => ({product: d.naam, bak: '1', portie: '1 fles (500 ml)', kh: d.kh, na: d.na, drank: true, zoekwoorden: 'fles, drinken'}));
  const isDrink = (p) => p.vorm === 'drinken' || p.soort === 'extra';
  const volg = (p) => (parseInt(p.bak, 10) || 99);
  const sorteer = (a) => a.map((p, i) => ({p, i})).sort((x, y) => volg(x.p) - volg(y.p) || x.i - y.i).map((x) => x.p);
  if (alles) return dranken.concat(sorteer(prods));
  return L.drink ? dranken.concat(sorteer(prods.filter(isDrink))) : sorteer(prods.filter((p) => !isDrink(p) || p.eigen));
}
BU.planPick = null; BU.planQ = '';
/* Bewerken: vier lijstjes met + en −, toevoegen uit een lijst met zoeken */
function planEditor(doel) {
  const isStd = doel === 'std'; const n = isStd ? 0 : +doel;
  const pl = isStd ? {items: BU.standaard(), eigen: true} : BU.plan(n);
  const items = pl.items;
  const box = mk('div', 'bu-pled');
  if (isStd) box.append(mk('p', 'bu-muted', 'Geldt voor elke ronde die je niet apart aanpast.'));
  else if (!pl.eigen) box.append(mk('p', 'bu-muted', 'Ronde ' + n + ' volgt de standaardronde. Pas je iets aan, dan geldt dat alleen voor ronde ' + n + '.'));
  else box.append(mk('p', 'bu-wa', 'Aangepast voor ronde ' + n + '.'));
  for (const L of LIJSTEN) {
    const sec = mk('div', 'bu-pled-g');
    sec.append(mk('h3', 'bu-sect', L.naam));
    const its = inLijst(items, [L.k]);
    if (!its.length) sec.append(mk('p', 'bu-muted bu-pled-leeg', 'Niets'));
    for (const it of its) {
      const i = BU.itemInfo(it); const r = mk('div', 'bu-pled-i');
      const t = mk('div', 'bu-pled-t'); const h = mk('div');
      if (i.bak) h.append(chip(i.bak));
      h.append(mk('b', null, it.p)); t.append(h);
      t.append(mk('div', 'bu-muted', [i.portie, i.kh == null ? 'KH onbekend' : getal(i.kh) + ' g KH', i.na == null ? '' : i.na + ' mg Na'].filter(Boolean).join(' · ')));
      const st = mk('div', 'bu-step');
      const min = mk('button', 'bu-btn bu-stepb', '−', {type: 'button', 'aria-label': 'Minder ' + it.p});
      min.addEventListener('click', () => planWijzig(doel, (a) => { const x = a.find((y) => y.l === it.l && y.p === it.p); if (!x) return; if (x.a > 1) x.a--; else a.splice(a.indexOf(x), 1); }));
      const plus = mk('button', 'bu-btn bu-stepb', '+', {type: 'button', 'aria-label': 'Meer ' + it.p});
      plus.addEventListener('click', () => planWijzig(doel, (a) => { const x = a.find((y) => y.l === it.l && y.p === it.p); if (x) x.a++; }));
      st.append(min, mk('b', 'bu-step-n', getal(it.a)), plus);
      r.append(t, st); sec.append(r);
    }
    const open = BU.planPick && BU.planPick.doel === doel && BU.planPick.l === L.k;
    const tb = mk('button', 'bu-btn ghost bu-block bu-pled-add', open ? 'Sluiten' : '＋ ' + (L.drink ? 'Drinken' : 'Eten') + ' toevoegen', {type: 'button', 'aria-expanded': String(open)});
    tb.addEventListener('click', () => { BU.planPick = open ? null : {doel, l: L.k}; BU.planQ = ''; tekenPlannen(); });
    sec.append(tb);
    if (open) sec.append(planKiezer(doel, L));
    box.append(sec);
  }
  box.append(mk('h3', 'bu-sect', 'Totaal per ronde'), ...planTotaalEl(items, n), ...(isStd ? [] : tekortEl(items)));
  if (!isStd) box.append(kopieerEl(n, items));
  if (!isStd && pl.eigen) {
    const back = mk('button', 'bu-linkbtn bu-terug', '↩ Terug naar de standaardronde', {type: 'button'});
    back.addEventListener('click', async () => { await BU.planTerug(n); tekenPlannen(); });
    box.append(back);
  }
  return box;
}
BU.planEditor = planEditor;
function planKiezer(doel, L) {
  const w = mk('div', 'bu-plk');
  const q = mk('input', 'bu-in', null, {type: 'search', placeholder: L.drink ? 'Zoek, bv. water, cola, bouillon' : 'Zoek, bv. broodje, jam, banaan', 'aria-label': 'Zoek product', enterkeyhint: 'search', autocomplete: 'off'});
  q.value = BU.planQ;
  const lijst = mk('div', 'bu-plk-l');
  const teken = () => {
    const ts = zoekNorm(q.value).split(/[\s,]+/).filter(Boolean);
    const bron = kandidaten(L, ts.length > 0);
    const zicht = bron.filter((p) => {
      if (!ts.length) return true;
      const hay = zoekNorm([p.product, p.portie, p.zoekwoorden, p.smaak, p.vorm, BU.binName(p.bak), 'bak ' + p.bak].join(' '));
      return ts.every((t) => [t, t.replace(/(en|s)$/, '')].filter((x) => x.length >= 2).some((v) => hay.includes(v)));
    });
    /* Wie precies de naam zoekt, ziet dat product bovenaan */
    const qn = zoekNorm(q.value.trim());
    if (qn) zicht.sort((a, b) => (zoekNorm(b.product).startsWith(qn) ? 1 : 0) - (zoekNorm(a.product).startsWith(qn) ? 1 : 0));
    lijst.replaceChildren(...zicht.map((p) => {
      const b = mk('button', 'bu-plk-b', null, {type: 'button'});
      if (p.bak) b.append(chip(p.bak));
      const t = mk('span', 'bu-plk-t'); t.append(mk('b', null, p.product), mk('small', 'bu-muted', [p.portie, BU.khna(p, 1)].filter(Boolean).join(': ') || 'KH en natrium onbekend'));
      if (BU.voorraadAan() && !p.drank) { const h = opVoorraad(p.product); t.append(mk('small', h ? 'bu-muted' : 'bu-wa', h ? getal(h) + ' op voorraad' : 'niet op voorraad')); }
      b.append(t, mk('span', 'bu-plk-plus', '＋'));
      b.addEventListener('click', () => BU.planVoegToe(doel, L.k, p.product, +p.perGreep > 1 ? +p.perGreep : 1));
      return b;
    }));
    if (!zicht.length) lijst.append(mk('p', 'bu-muted', 'Niets gevonden. Voeg het toe als nieuw product.'));
  };
  q.addEventListener('input', () => { BU.planQ = q.value; teken(); });
  teken();
  const nieuw = knop('＋ Nieuw product', 'ghost bu-block', () => BU.pfOpen({naam: q.value.trim(), okLabel: 'Opslaan en toevoegen', klaar: (p) => BU.planVoegToe(doel, L.k, p.product, 1)}));
  w.append(q, lijst, nieuw);
  return w;
}
dash.draw('standaard', (el) => { loadBinColors(); el.replaceChildren(planEditor('std')); });
/* Rondelog: items van ronde n met op/half/niet. Uit het formulier als dat op ronde n staat, anders uit de log of het plan. */
BU.logLijst = function (n) {
  let t = null;
  if (form && parseInt(form.elements.ronde.value, 10) === n && form.elements.lijst) t = form.elements.lijst.value;
  else { const r = BU.logRow(n); if (r && r.lijst) t = r.lijst; }
  const opgeslagen = t ? leesLijst(t) : [];
  /* Het plan van die ronde, met wat al ingevuld is */
  const plan = BU.plan(n).items;
  const uit = plan.map((it) => { const o = opgeslagen.find((x) => x.l === it.l && x.p === it.p); return o && o.op ? Object.assign({}, it, {op: o.op}) : it; });
  for (const o of opgeslagen) if (o.op && !uit.some((x) => x.l === o.l && x.p === o.p)) uit.push(o);
  return uit;
};
/* Slechtste van wat is ingevuld: ✗ boven ½ boven ✓ */
const slechtste = (its) => { const v = its.map((x) => x.op).filter(Boolean); return v.includes('✗') ? '✗' : v.includes('½') ? '½' : v.length ? '✓' : ''; };
BU.snelItem = function (n, l, p, v) {
  if (n < 1 || !form) return;
  if (parseInt(form.elements.ronde.value, 10) !== n) BU.loadRound(n);
  const its = BU.logLijst(n); const x = its.find((i) => i.l === l && i.p === p); if (!x) return;
  if (x.op === v) delete x.op; else x.op = v;
  if (form.elements.lijst) form.elements.lijst.value = lijstTekst(its);
  /* Fles op en greep op (oude velden, voor signalen en statistieken) */
  for (const [k, ks] of [['fles', ['dt', 'dm']], ['greep', ['et', 'em']]]) {
    const w = slechtste(inLijst(its, ks));
    form.querySelectorAll('input[name="' + k + '"]').forEach((i) => { i.checked = i.value === w; });
  }
  if (form.elements.flesWat && !form.elements.flesWat.value) form.elements.flesWat.value = BU.planTekst(its, ['dt', 'dm']);
  if (form.elements.greepWat && !form.elements.greepWat.value) form.elements.greepWat.value = BU.planTekst(its, ['et', 'em']);
  dash.draw('snel'); dash.draw('log-lijst');
  clearTimeout(saveT); saveT = null;
  autoSave().then(snelOpgeslagen);
};
/* Per item van ronde n: op, half of niet (Snel loggen op Nu en het logformulier) */
function lijstRijen(n) {
  const its = BU.logLijst(n);
  if (!its.length) return [mk('p', 'bu-muted', 'Niets gepland in ronde ' + n + '.')];
  return its.map((it) => {
    const L = LIJSTEN.find((x) => x.k === it.l);
    const row = mk('div', 'bu-snel-r', null, {role: 'group', 'aria-label': itemNaam(it)}); row.style.setProperty('--n', 3);
    const lab = mk('span', 'bu-snel-l'); lab.append(document.createTextNode(itemNaam(it)), mk('small', 'bu-snel-ls', L.naam.toLowerCase()));
    row.append(lab);
    for (const [val, txt, cls] of [['✓', 'op', 'ok'], ['½', 'half', 'warn'], ['✗', 'niet', 'bad']]) {
      const b = mk('button', 'bu-sb ' + cls, null, {type: 'button', 'aria-pressed': String(it.op === val), 'aria-label': itemNaam(it) + ': ' + txt});
      b.append(snelKnopIcoon('', val), mk('span', 'bu-sb-t', txt));
      b.addEventListener('click', () => BU.snelItem(n, it.l, it.p, val));
      row.append(b);
    }
    return row;
  });
}
dash.draw('log-lijst', (el) => { const n = BU.formN; el.replaceChildren(...(n >= 1 ? lijstRijen(n) : [])); });
/* Leesbare tekst voor de CSV */
BU.lijstCsv = (t) => leesLijst(t).map((x) => LIJSTEN.find((L) => L.k === x.l).naam.toLowerCase() + ': ' + itemNaam(x) + (x.op ? ' ' + x.op : '')).join('; ');

/* ---------- Rondeplan en voorraad ----------
   Voorraad telt in porties (zie BU.portiesPer). Een fles uit DRANKEN gebruikt poeder en capsules uit bak 1. */
const DRANK_VERBRUIK = {
  CE: [['PF Carb & Electrolyte', 1]], CECO: [['PF Carb & Electrolyte', 1], ['PF Carb Only', 1]], CO: [['PF Carb Only', 1]],
  CO2: [['PF Carb Only', 1], ['PF Electrolyte Capsule', 2]], W2: [['PF Electrolyte Capsule', 2]], W: []
};
/* Wat een item uit de voorraad haalt: [[product, porties]] */
BU.verbruik = function (it) {
  const d = DRANKEN.find((x) => x.naam === it.p);
  if (d) return (DRANK_VERBRUIK[d.k] || []).map(([p, a]) => [p, a * it.a]);
  return [[it.p, it.a]];
};
const opVoorraad = (product) => BU.voorraadVan(product).reduce((t, r) => t + (+r.aantal || 0), 0);
BU.opVoorraad = opVoorraad;
/* Tekort voor deze items: [[product, nodig, heb]]; leeg als er niets gescand is */
BU.tekort = function (items) {
  if (!BU.voorraadAan()) return [];
  const nodig = {};
  for (const it of items) for (const [p, a] of BU.verbruik(it)) nodig[p] = (nodig[p] || 0) + a;
  return Object.keys(nodig).map((p) => [p, nodig[p], opVoorraad(p)]).filter(([, n, h]) => h < n);
};
function tekortEl(items) {
  const t = BU.tekort(items); if (!t.length) return [];
  return [mk('p', 'bu-wa', 'Te weinig op voorraad: ' + t.map(([p, n, h]) => p + ' (nodig ' + getal(n) + ', nog ' + getal(h) + ')').join(', ') + '.')];
}
BU.tekortEl = tekortEl;
/* Gegeven: uit de voorraad halen, eerst uit de eigen bak van het product. Geeft de stappen (voor ongedaan maken). */
BU.afboeken = async function (items) {
  const stappen = []; const mis = [];
  for (const it of items) for (const [p, a] of BU.verbruik(it)) {
    let rest = a;
    const info = BU.prodInfo(p);
    const rows = BU.voorraadVan(p).sort((x, y) => (String(y.bak) === String(info && info.bak) ? 1 : 0) - (String(x.bak) === String(info && info.bak) ? 1 : 0));
    for (const r of rows) {
      if (rest <= 0) break;
      const heb = BU.aantalIn(r.bak, p); const af = Math.min(heb, rest);
      if (af <= 0) continue;
      const st = await BU.zetAantal(r.bak, p, heb - af); if (st) { stappen.push(st); rest -= af; }
    }
    if (rest > 0) mis.push(p);
  }
  return {stappen, mis};
};
BU.afboek = null;
async function geefEnAfboeken(n) {
  BU.tickStap(5); BU.tickStap(6);
  const items = BU.plan(n).items;
  const res = BU.voorraadAan() ? await BU.afboeken(items) : {stappen: [], mis: []};
  /* Cafeïne uit het plan telt vanzelf mee in de teller (ronde = de huidige, net als de knoppen bij Cafeïne) */
  let caf = 0;
  for (const it of items) {
    const i = BU.itemInfo(it); if (!(i.caf > 0)) continue;
    const path = 'data/crew/cafeine/p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    if (await BU.save(path, {ronde: Math.max(BU.cur(), 1), mg: i.caf, wat: it.p, tijd: new Date().toISOString()})) { res.stappen.push({path, voor: null}); caf += i.caf; }
  }
  BU.afboek = {n, stappen: res.stappen, mis: res.mis, caf};
  dash.draw('klaar');
}
async function afboekTerug() {
  const a = BU.afboek; if (!a) return;
  BU.afboek = null;
  await BU.terugzetten(a.stappen);
  dash.draw('klaar');
}
/* ---------- Nodig voor de hele wedstrijd ----------
   Som van het plan van ronde 1 tot en met R (standaard of aangepast), per product, naast de voorraad. */
BU.nodigRondes = function () { let v = 0; try { v = parseInt(localStorage.getItem('bu-nodig-rondes'), 10); } catch (e) {} return v > 0 ? v : 36; };
dash.draw('nodig', (el) => {
  loadBinColors();
  const R = BU.nodigRondes(); const nodig = {};
  for (let n = 1; n <= R; n++) for (const it of BU.plan(n).items) for (const [p, a] of BU.verbruik(it)) nodig[p] = (nodig[p] || 0) + a;
  const box = mk('div');
  const rij = mk('div', 'bu-row');
  const inp = mk('input', 'bu-in', null, {type: 'number', min: '1', max: '200', step: '1', inputmode: 'numeric', id: 'bu-nodig-r', style: 'flex:0 0 96px;width:96px'});
  inp.value = String(R);
  inp.addEventListener('change', () => { const v = parseInt(inp.value, 10); if (v > 0 && v <= 200) { try { localStorage.setItem('bu-nodig-rondes', String(v)); } catch (e) {} dash.draw('nodig'); } });
  const lab = mk('label', 't bu-muted', 'Aantal rondes', {for: 'bu-nodig-r'});
  rij.append(lab, inp, mk('span', 'bu-muted', '(' + getal(R * 6.706) + ' km)'));
  box.append(rij);
  const namen = Object.keys(nodig).filter((p) => nodig[p] > 0);
  const volg = (p) => { const i = BU.prodInfo(p); return parseInt(i && i.bak, 10) || 99; };
  namen.sort((a, b) => volg(a) - volg(b) || a.localeCompare(b, 'nl'));
  if (!namen.length) { box.append(mk('p', 'bu-muted', 'Nog niets gepland.')); el.replaceChildren(box); return; }
  const gescand = BU.voorraadAan();
  const tbl = mk('table', 'bu-nodig'); const th = mk('tr');
  th.append(mk('th', null, 'Product'), mk('th', 'n', 'Nodig'), mk('th', 'n', gescand ? 'Voorraad' : ''));
  tbl.append(th);
  let tekort = 0;
  for (const p of namen) {
    const i = BU.prodInfo(p); const tr = mk('tr'); const td = mk('td');
    if (i && i.bak) td.append(chip(i.bak));
    td.append(document.createTextNode(p));
    if (i && i.portie) td.append(mk('small', 'bu-muted', ' · ' + i.portie));
    const heb = opVoorraad(p); const te = gescand && heb < nodig[p]; if (te) tekort++;
    tr.append(td, mk('td', 'n', getal(nodig[p])), mk('td', 'n ' + (gescand ? (te ? 'bu-ba' : 'bu-ok') : ''), gescand ? getal(heb) : ''));
    tbl.append(tr);
  }
  const wrap = mk('div', 'bu-tablewrap'); wrap.append(tbl); box.append(wrap);
  box.append(mk('p', 'bu-muted', gescand ? (tekort ? tekort + (tekort === 1 ? ' product heeft' : ' producten hebben') + ' te weinig voorraad (rood).' : 'Alles is op voorraad.') + ' In porties; flessen tellen als poeder en capsules.'
    : 'In porties; flessen tellen als poeder en capsules. Scan de bakken in, dan staat de voorraad ernaast.'));
  el.replaceChildren(box);
});
/* ---------- Plan van ronde n kopiëren naar de rondes erna ---------- */
function kopieerEl(n, items) {
  const d = mk('details', 'bu-more bu-kopie'); d.append(mk('summary', null, 'Zelfde plan voor meer rondes'));
  const rij = mk('div', 'bu-row');
  const inp = mk('input', 'bu-in', null, {type: 'number', min: String(n + 1), max: String(n + 100), step: '1', inputmode: 'numeric', 'aria-label': 'Tot en met ronde', style: 'flex:0 0 96px;width:96px'});
  inp.value = String(n + 1);
  const msg = mk('p', 'bu-muted', 'Zet dit plan ook op ronde ' + (n + 1) + ' tot en met de ronde die je kiest. Wat daar al stond, wordt vervangen.');
  const b = knop('Kopiëren', 'pri', async () => {
    const tot = parseInt(inp.value, 10);
    if (!(tot > n) || tot > n + 100) { zetTekst(msg, 'Kies een ronde na ronde ' + n + '.'); msg.className = 'bu-wa'; return; }
    let ok = true;
    for (let m = n + 1; m <= tot; m++) if (!(await BU.planSave(m, items.map((x) => ({l: x.l, p: x.p, a: x.a}))))) ok = false;
    zetTekst(msg, ok ? '✓ Gekopieerd naar ronde ' + (n + 1) + (tot > n + 1 ? ' tot en met ' + tot : '') + '.' : 'Niet alles kon opgeslagen worden.'); msg.className = ok ? 'bu-ok' : 'bu-ba';
    tekenPlannen();
  });
  rij.append(mk('span', 'bu-muted', 'Ronde ' + (n + 1) + ' t/m'), inp, b);
  d.append(msg, rij);
  return d;
}
/* ---------- Doel aanpassen tijdens de wedstrijd (meer of minder zweten, warm of koud) ----------
   Snelkeuzes rekenen vanaf het basisdoel (Meer › Start). Opslaan geldt vanaf de gekozen ronde. */
const DOEL_SNEL = [
  {naam: 'Normaal', na: 0, v: 0, kh: 0},
  {naam: 'Warm', na: 200, v: 250, kh: 0},
  {naam: 'Heet', na: 400, v: 500, kh: 0},
  {naam: 'Koud', na: -100, v: -150, kh: 0}
];
BU.doelConcept = null;
function doelPlus(d, kh, na, v) {
  const c = Object.assign({}, d);
  c.khMin = Math.max(0, c.khMin + kh); c.khMax = Math.max(c.khMin, c.khMax + kh);
  c.naMin = Math.max(0, c.naMin + na); c.naMax = Math.max(c.naMin, c.naMax + na);
  c.vMin = Math.max(0, c.vMin + v); c.vMax = Math.max(c.vMin, c.vMax + v);
  return c;
}
BU.zetDoelVanaf = async function (vanaf, d, naam) {
  const lijst = BU.doelWissels().filter((x) => +x.vanaf !== vanaf);
  lijst.push({vanaf, naam: naam || '', khMin: d.khMin, khMax: d.khMax, naMin: d.naMin, naMax: d.naMax, vMin: d.vMin, vMax: d.vMax});
  lijst.sort((x, y) => x.vanaf - y.vanaf);
  return BU.save('data/crew/instellingen/' + BU.doelVanafId(), {lijst: JSON.stringify(lijst)});
};
BU.wisDoelVanaf = async function (vanaf) {
  const lijst = BU.doelWissels().filter((x) => +x.vanaf !== vanaf);
  return lijst.length ? BU.save('data/crew/instellingen/' + BU.doelVanafId(), {lijst: JSON.stringify(lijst)}) : BU.del('data/crew/instellingen/' + BU.doelVanafId());
};
dash.draw('doel-nu', (el) => {
  const nx = Math.max(1, BU.cur() + 1); const basis = BU.doelBasis(); const nu = BU.doel(nx);
  const c = BU.doelConcept || (BU.doelConcept = Object.assign({}, nu, {naam: nu.naam || ''}));
  const box = mk('div', 'bu-doelnu');
  box.append(mk('p', 'bu-muted', 'Zweet de loper meer of minder, of wordt het warm of koud? Pas het doel aan vanaf een ronde. Daarna zie je bij Klaarzetten of het plan nog past; pas het plan aan waar nodig.'));
  box.append(mk('p', null, 'Nu voor ronde ' + nx + ': ' + BU.doelKort(nu) + (nu.vanaf ? ' (' + (nu.naam ? nu.naam.toLowerCase() + ', ' : '') + 'vanaf ronde ' + nu.vanaf + ')' : ' (basisdoel)')));
  const snel = mk('div', 'bu-doel-snel');
  for (const s of DOEL_SNEL) {
    const b = mk('button', 'bu-btn' + (c.naam === s.naam ? ' pri' : ''), s.naam, {type: 'button', 'aria-pressed': String(c.naam === s.naam)});
    b.addEventListener('click', () => { BU.doelConcept = Object.assign(doelPlus(basis, s.kh, s.na, s.v), {naam: s.naam}); dash.draw('doel-nu'); });
    snel.append(b);
  }
  box.append(snel);
  for (const [lab, k, stap, eenh] of [['Koolhydraten', 'kh', 5, 'g'], ['Natrium', 'na', 50, 'mg'], ['Vocht', 'v', 50, 'ml']]) {
    const rij = mk('div', 'bu-doel-rij');
    rij.append(mk('span', 'bu-doel-l', lab));
    const st = mk('div', 'bu-step');
    const min = mk('button', 'bu-btn bu-stepb', '−', {type: 'button', 'aria-label': lab + ' minder'});
    const plus = mk('button', 'bu-btn bu-stepb', '+', {type: 'button', 'aria-label': lab + ' meer'});
    const zet = (dlt) => { BU.doelConcept = Object.assign(doelPlus(c, k === 'kh' ? dlt : 0, k === 'na' ? dlt : 0, k === 'v' ? dlt : 0), {naam: 'Eigen'}); dash.draw('doel-nu'); };
    min.addEventListener('click', () => zet(-stap)); plus.addEventListener('click', () => zet(stap));
    st.append(min, mk('b', 'bu-doel-w', c[k + 'Min'] + '–' + c[k + 'Max'] + ' ' + eenh), plus);
    rij.append(st); box.append(rij);
  }
  const vr = mk('div', 'bu-row');
  const inp = mk('input', 'bu-in', null, {type: 'number', min: '1', step: '1', inputmode: 'numeric', 'aria-label': 'Vanaf ronde', style: 'flex:0 0 88px;width:88px'});
  inp.value = String(nx);
  const msg = mk('p', 'bu-ok', null); msg.hidden = true;
  vr.append(mk('span', 'bu-muted', 'Vanaf ronde'), inp, knop('Opslaan', 'pri', async () => {
    const v = parseInt(inp.value, 10); if (!(v >= 1)) return;
    const ok = await BU.zetDoelVanaf(v, c, c.naam === 'Normaal' ? 'Normaal' : c.naam);
    BU.doelConcept = null; tekenPlannen(); dash.draw('doel-nu');
    $('.bu-doel-okmsg').forEach((p) => { p.hidden = !ok; });
    clearTimeout(BU.doelOkT); BU.doelOkT = setTimeout(() => $('.bu-doel-okmsg').forEach((p) => { p.hidden = true; }), 3000);
  }));
  box.append(vr);
  const w = BU.doelWissels();
  if (w.length) {
    box.append(mk('h3', 'bu-sect', 'Aangepast tijdens de wedstrijd'));
    for (const x of w) {
      const r = mk('div', 'bu-doel-wis');
      r.append(mk('span', null, 'Vanaf ronde ' + x.vanaf + (x.naam ? ' · ' + x.naam : '') + ': ' + BU.doelKort(leesDoelRij(x, Object.assign({}, DOEL_STD)))));
      const wb = mk('button', 'bu-linkbtn', 'Weg', {type: 'button', 'aria-label': 'Wijziging vanaf ronde ' + x.vanaf + ' weghalen'});
      wb.addEventListener('click', async () => { await BU.wisDoelVanaf(+x.vanaf); BU.doelConcept = null; tekenPlannen(); dash.draw('doel-nu'); });
      r.append(wb); box.append(r);
    }
  }
  el.replaceChildren(box);
});
/* ---------- Inpaklijst: per bak wat nodig is en wat er al is ---------- */
BU.inpaklijst = function () {
  const R = BU.nodigRondes(); const nodig = {};
  for (let n = 1; n <= R; n++) for (const it of BU.plan(n).items) for (const [p, a] of BU.verbruik(it)) nodig[p] = (nodig[p] || 0) + a;
  const gescand = BU.voorraadAan(); const perBak = {};
  for (const p of Object.keys(nodig)) { const i = BU.prodInfo(p); const b = (i && i.bak) || '-'; (perBak[b] = perBak[b] || []).push(p); }
  const regels = ['Inpaklijst crewdashboard, ' + R + ' rondes (' + getal(R * 6.706) + ' km)', 'In porties; flessen tellen als poeder en capsules.', ''];
  for (const b of Object.keys(perBak).sort((x, y) => (parseInt(x, 10) || 99) - (parseInt(y, 10) || 99))) {
    regels.push(b === '-' ? 'Zonder bak' : 'Bak ' + b + (BU.binName(b) ? ' ' + BU.binName(b) : ''));
    for (const p of perBak[b].sort((x, y) => x.localeCompare(y, 'nl'))) {
      const i = BU.prodInfo(p); const heb = opVoorraad(p); const te = nodig[p] - heb;
      regels.push('[ ] ' + p + ': ' + getal(nodig[p]) + (i && i.portie ? ' × ' + i.portie : '') + (gescand ? ' · voorraad ' + getal(heb) + (te > 0 ? ' · TEKORT ' + getal(te) : ' · genoeg') : ''));
    }
    regels.push('');
  }
  return regels.join('\r\n');
};
on('#bu-inpak', 'click', async () => {
  const t = BU.inpaklijst();
  try {
    const dl = await claude.use('downloads'); if (!dl) throw new Error('x');
    await dl.save({filename: 'inpaklijst-' + dmy(new Date()) + '.txt', data: t});
  } catch (e) { $('#bu-inpak-txt').forEach((x) => { x.value = t; x.hidden = false; x.scrollIntoView({block: 'center'}); }); }
});
})();
