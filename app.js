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
/* Afkortingen in productnamen voluit tonen, zodat een slaperige crew niet hoeft te puzzelen.
   Alleen voor wat op het scherm staat: opgeslagen namen (plan, voorraad, schema) blijven zoals ze zijn. */
const VOLUIT = [
  [/\bCE \+ 1 portie CO\b/g, 'Carb & Electrolyte + 1 portie Carb Only'],
  [/\bPF (?=30\b|Carb\b|Electrolyte\b)/g, 'Precision Fuel ']
];
function leesbaar(t) { t = String(t); for (const [re, v] of VOLUIT) t = t.replace(re, v); return t; }
BU.leesbaar = leesbaar;
/* Getal en eenheid blijven op één regel (500 ml, 30 g, 40 min), zodat er nooit "100" op de ene en "mg" op de andere regel staat. Alleen voor wat op het scherm staat. */
const EENHEID = /(\d) (?=(?:g|mg|ml|kcal|km|uur|min|s|dagen|dag|porties|portie|stuks)(?![\p{L}\d]))/gu;
function samenTekst(t) { return leesbaar(t).replace(EENHEID, '$1\u00a0'); }
const tn = (t) => document.createTextNode(samenTekst(t));
function mk(tag, cls, text, attrs) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = samenTekst(text);
  if (attrs) for (const k in attrs) e.setAttribute(k, k === 'aria-label' || k === 'title' ? leesbaar(attrs[k]) : attrs[k]);
  return e;
}
function chip(bak) { const c = mk('span', 'bu-chip', 'bak ' + bak); c.style.background = BAKKLEUR[bak] || '#64748b'; return c; }
/* ---------- Doel per ronde (fles + greep), per wedstrijd in te stellen onder Meer › Start ----------
   instellingen/doel = {khMin, khMax, naMin, naMax, vMin, vMax}; zonder rij (of veld) geldt DOEL_STD. vMin/vMax = vocht in ml.
   Tijdens de wedstrijd: instellingen/doel-vanaf {lijst: JSON [{vanaf, naam, khMin, ...}]}; geldt vanaf die ronde.
   In de testmodus doel-vanaf-test (wordt bij "Stop test" gewist). */
/* kcal: ISSN position stand ultralopen (Tiller e.a. 2019): 150 tot 400 kcal per uur. Oudere opgeslagen doelen zonder kcal krijgen dit. */
const DOEL_STD = {khMin: 50, khMax: 60, naMin: 400, naMax: 700, vMin: 450, vMax: 750, kcalMin: 150, kcalMax: 400};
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
BU.doelKort = (d = BU.doel()) => d.khMin + '–' + d.khMax + ' g koolhydraten, ' + d.naMin + '–' + d.naMax + ' mg natrium, ' + d.vMin + '–' + d.vMax + ' ml, ' + d.kcalMin + '–' + d.kcalMax + ' kcal';
BU.doelLang = (d = BU.doel()) => d.khMin + ' tot ' + d.khMax + ' g koolhydraten, ' + d.naMin + ' tot ' + d.naMax + ' mg natrium, ' + d.vMin + ' tot ' + d.vMax + ' ml vocht en ' + d.kcalMin + ' tot ' + d.kcalMax + ' kcal';
/* Hoe ver een combinatie van het midden van het doel zit (lager = beter) */
BU.doelScore = function (o, d = BU.doel()) {
  const km = (d.khMin + d.khMax) / 2, nm = (d.naMin + d.naMax) / 2;
  return Math.abs((o.kh == null ? km : o.kh) - km) + Math.abs((o.na == null ? nm : o.na) - nm) / 50;
};
function khClass(kh, d = BU.doel()) { return kh >= d.khMin && kh <= d.khMax ? 'bu-ok' : 'bu-wa'; }
function naClass(na, d = BU.doel()) { return na >= d.naMin && na <= d.naMax ? 'bu-ok' : 'bu-wa'; }
function mlClass(ml, d = BU.doel()) { return ml >= d.vMin && ml <= d.vMax ? 'bu-ok' : 'bu-wa'; }
function kcalClass(kcal, d = BU.doel()) { return kcal >= d.kcalMin && kcal <= d.kcalMax ? 'bu-ok' : 'bu-wa'; }
BU.binName = function (bak) { const r = BU.bakken().find((x) => String(x.bak) === String(bak)); return r ? r.naam : ''; };
function loadBinColors() { BU.bakken().forEach((r) => { BAKKLEUR[r.bak] = r.kleur; }); }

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
/* Aftellen als tekst: "3 dagen 4 uur", "2 uur 15 min" of "45:12" */
BU.aftelTekst = function (ms) {
  if (ms >= 86400000) { const d = Math.floor(ms / 86400000); return d + (d === 1 ? ' dag ' : ' dagen ') + Math.floor((ms % 86400000) / 3600000) + ' uur'; }
  if (ms >= 6000000) return Math.floor(ms / 3600000) + ' uur ' + Math.floor((ms % 3600000) / 60000) + ' min';
  return mmss(ms);
};

/* ---------- Bovenbalk ---------- */
function redrawAll() { ['bak-status', 'voorbereiding', 'aangepast', 'geven', 'standaard', 'nodig', 'pop', 'alternatieven', 'zoeker', 'doel-info', 'lamp-info', 'loc-info', 'caf', 'med', 'paklijst', 'bakken', 'proto-timer', 'nu-sub', 'klaar', 'snel', 'bijsturen', 'bijsturen-alle', 'logtabel', 'loper', 'einde-st'].forEach((d) => dash.draw(d)); syncPage(); }
dash.draw('nu-ronde', {
  mount(el) {
    const tick = () => {
      const n = BU.cur();
      const t = n >= 1 && !BU.gestopt() ? String(n) : '–';
      if (el.textContent !== t) el.textContent = t;
      if (n !== BU.lastRound) { const first = BU.lastRound === null; BU.lastRound = n; BU.offset = 0; if (!first) { BU.formLoaded = false; redrawAll(); if (n >= 1 && BU.showPop) BU.showPop(); } }
    };
    tick(); return setInterval(tick, 1000);
  },
  update(el) { const n = BU.cur(); el.textContent = n >= 1 && !BU.gestopt() ? String(n) : '–'; },
  unmount(el, t) { clearInterval(t); }
});
/* Statusbolletje in de kop: groen als het scherm aan blijft en (als dit toestel deelt) de crew bijgewerkt is.
   Oranje = er is iets: tik voor Meer › Alarm en scherm. */
BU.toestelStatus = function () {
  const mis = [];
  if (!BU.wake) mis.push('scherm aan houden staat uit');
  if (!BU.sound) mis.push('geluid staat uit');
  else if (!(BU.ac && BU.ac.state === 'running')) mis.push('geluid: tik eerst ergens op het scherm');
  const c = window.BU_crewInfo ? window.BU_crewInfo() : null;
  if (c && c.aan && !c.ok) mis.push('crew: ' + c.tekst);
  return mis;
};
dash.draw('nu-stat', {
  mount(el) {
    el.addEventListener('click', () => { if (BU.naarMeer) BU.naarMeer('bu-tijdens'); });
    const tick = () => {
      const verborgen = BU.gestopt() || BU.geen();
      if (el.hidden !== verborgen) el.hidden = verborgen;
      const mis = BU.toestelStatus();
      const c = mis.length ? 'bu-stat wa' : 'bu-stat';
      if (el.className !== c) el.className = c;
      const l = mis.length ? 'Let op: ' + mis.join(', ') + '. Tik voor de instellingen.' : 'Alles in orde: scherm blijft aan, geluid aan' + (window.BU_crewInfo && window.BU_crewInfo() && window.BU_crewInfo().aan ? ', crew bijgewerkt' : '');
      if (el.getAttribute('aria-label') !== l) { el.setAttribute('aria-label', l); el.title = l; }
    };
    tick(); return setInterval(tick, 2000);
  },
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
      /* Beëindigd: de kop is leeg, alsof er geen wedstrijd is (de gegevens staan bij Rondes en Archief) */
      const geen = !e && BU.geen();
      /* De kop is smal: meer dan een dag alleen de dagen, en zonder rondenummer: dat staat er links al naast */
      const t = e || geen ? '–' : ms >= 86400000 ? BU.aftelTekst(ms).replace(/ \d+ uur$/, '') : BU.aftelTekst(ms);
      const l = e || geen ? 'geen start' : 'start ' + hm(nextD);
      if (tv.textContent !== t) tv.textContent = t;
      const lang = t.length > 9 ? '2' : t.length > 5 ? '1' : '';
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
      const nap = BU.napActief && BU.napActief();
      /* Powernap voorbij: gaat voor de melding op 5 minuten (de wektijd valt daar altijd in), niet voor de bellen */
      if (nap && BU.now() >= new Date(nap.wek).getTime() && (!f || f.min === 5)) { cls = 'a3'; txt = 'WAKKER MAKEN: powernap voorbij (wekken om ' + hm(new Date(nap.wek)) + ')'; }
      else if (f) { cls = f.cls; txt = f.tekst + (f.min === 5 ? ' van ronde ' + nx : ' (ronde ' + nx + ')'); }
      else if (nap && BU.now() >= new Date(nap.wek).getTime()) { cls = 'a3'; txt = 'WAKKER MAKEN: powernap voorbij (wekken om ' + hm(new Date(nap.wek)) + ')'; }
      else if (!BU.gestopt() && n >= 1 && BU.now() - BU.roundStart(n).getTime() < 10000) { cls = 'a0'; txt = 'Ronde ' + n + ' is gestart'; }
      if (el.className !== 'bu-alert ' + cls) el.className = 'bu-alert ' + cls;
      if (el.textContent !== txt) el.textContent = txt;
      if (f) { const key = nx + f.cls; if (!BU.alerted[key]) { BU.alerted[key] = 1; alarm(f.piep, f.kleur, f.soort); } }
    };
    tick(); return setInterval(tick, 500);
  },
  unmount(el, t) { clearInterval(t); }
});

/* Naar Voeding › Producten (zoeker), of naar een kaart daar (bv. 'cafeine') */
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
/* Planning: eerst rustig overzicht (zoals Klaarzetten op Nu), wijzigen pas na een tik op Wijzigen.
   BU.planEdit = 'std' of het rondenummer dat open staat om te wijzigen. */
function planKaart(doel) {
  const isStd = doel === 'std'; const n = isStd ? 0 : +doel;
  const pl = isStd ? {items: BU.standaard(), eigen: true} : BU.plan(n);
  const box = mk('div', 'bu-plk');
  const zet = (v) => { BU.planEdit = v; BU.planPick = null; tekenPlannen(); };
  if (BU.planEdit === doel) {
    const klaar = () => { const b = mk('button', 'bu-btn pri bu-block', '✓ Klaar met wijzigen', {type: 'button'}); b.addEventListener('click', () => zet(null)); return b; };
    box.append(klaar(), planEditor(doel), klaar());
    return box;
  }
  if (!isStd) box.append(mk('p', pl.eigen ? 'bu-wa bu-plk-st' : 'bu-muted bu-plk-st', pl.eigen ? 'Aangepast voor ronde ' + n : 'Volgt de standaardronde'));
  box.append(planOverzicht(n, pl.items));
  if (!isStd) box.append(...tekortEl(pl.items));
  const rij = mk('div', 'bu-row bu-plk-knop');
  const w = mk('button', 'bu-btn', isStd ? 'Standaardronde wijzigen' : 'Ronde ' + n + ' wijzigen', {type: 'button'});
  w.addEventListener('click', () => zet(doel));
  rij.append(w);
  if (!isStd && pl.eigen) {
    const back = mk('button', 'bu-btn ghost', '↩ Terug naar standaard', {type: 'button'});
    back.addEventListener('click', async () => { await BU.planTerug(n); tekenPlannen(); });
    rij.append(back);
  }
  box.append(rij);
  return box;
}
dash.draw('geven', (el) => {
  loadBinColors();
  const m = BU.kijkRonde(), nx = BU.cur() + 1;
  const lbl = m === nx ? 'Volgende start' : (m === BU.cur() ? 'Nu onderweg' : (m < BU.cur() ? 'Geweest' : 'Later'));
  const h = mk('div', 'lbl', lbl + ' · ronde ' + m + ' · start ' + hm(BU.roundStart(m)) + ' · ' + (BU.isDay(m) ? 'overdag' : "'s nachts"));
  el.replaceChildren(h, planKaart(m));
});
/* Nu › Aanpassen: het plan van de volgende start bewerken */
dash.draw('alternatieven', (el) => { loadBinColors(); el.replaceChildren(planEditor(Math.max(1, BU.cur() + 1))); });

dash.draw('doel-info', (el) => zetTekst(el, BU.doelLang()));
/* Leest de vier doelvelden met id prefix + kh-min, kh-max, na-min, na-max. Geeft {doel} of {fout}. */
BU.leesDoel = function (prefix) {
  const v = (k) => { const i = document.getElementById(prefix + k); const t = i ? String(i.value).trim().replace(',', '.') : ''; return t === '' ? NaN : Number(t); };
  const d = {khMin: v('kh-min'), khMax: v('kh-max'), naMin: v('na-min'), naMax: v('na-max'), vMin: v('v-min'), vMax: v('v-max'), kcalMin: v('kcal-min'), kcalMax: v('kcal-max')};
  /* Oud formulier zonder vocht- of kcalvelden: standaard */
  if (!document.getElementById(prefix + 'v-min')) { d.vMin = DOEL_STD.vMin; d.vMax = DOEL_STD.vMax; }
  if (!document.getElementById(prefix + 'kcal-min')) { d.kcalMin = DOEL_STD.kcalMin; d.kcalMax = DOEL_STD.kcalMax; }
  if (Object.values(d).some((x) => !isFinite(x) || x < 0)) return {fout: 'Vul alle getallen in (0 of meer).'};
  if (d.khMin > d.khMax || d.naMin > d.naMax || d.vMin > d.vMax || d.kcalMin > d.kcalMax) return {fout: 'Het eerste getal mag niet groter zijn dan het tweede.'};
  if (d.khMax > 200 || d.naMax > 3000 || d.vMax > 3000 || d.kcalMax > 1500) return {fout: 'Dat is erg veel voor één ronde (het maximum is 200 g koolhydraten, 3000 mg natrium, 3000 ml en 1500 kcal). Klopt het getal?'};
  for (const k of Object.keys(d)) d[k] = Math.round(d[k]);
  return {doel: d};
};
BU.zetDoelVelden = function (prefix, d, ookFocus) {
  for (const [k, veld] of [['khMin', 'kh-min'], ['khMax', 'kh-max'], ['naMin', 'na-min'], ['naMax', 'na-max'], ['vMin', 'v-min'], ['vMax', 'v-max'], ['kcalMin', 'kcal-min'], ['kcalMax', 'kcal-max']]) {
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

/* ---------- Producten (zoeken en kiezen in één lijst) ----------
   Zoekwoord, smaak, vorm, temperatuur en bak filteren; elk product heeft knoppen "In de tent" en "Mee"
   voor de volgende ronde. Verzorging (bak 8) staat erin zonder knoppen. */
BU.zoek = {q: '', smaak: '', vorm: '', temp: '', bak: '', gescand: false};
BU.zoekPast = function (p, q) {
  if (!q) return true;
  const hay = zoekNorm([p.product, p.portie, p.opmerking, p.smaak, p.vorm, p.temperatuur, p.zoekwoorden, BU.binName(p.bak)].join(' '));
  for (const t of zoekNorm(q).split(/[\s,]+/).filter(Boolean)) {
    const vs = [t, t.replace(/(en|s)$/, '')].filter((x) => x.length >= 2);
    if (!vs.some((v) => hay.includes(v))) return false;
  }
  return true;
};
dash.draw('zoeker', (el) => {
  loadBinColors();
  const pr = dash.data('producten');
  if (pr.status !== 'ok') { el.textContent = pr.status === 'error' ? 'Producten konden niet laden.' : '—'; return; }
  const n = Math.max(1, BU.cur() + 1); const Z = BU.zoek;
  const gescand = BU.voorraadAan();
  $('#zk-bak').forEach((sel) => {
    const opts = [['', 'Alle bakken']].concat(BU.bakken().map((r) => [String(r.bak), 'Bak ' + r.bak + ' ' + r.naam]), [['-', 'Geen bak']]);
    if (JSON.stringify(opts) === sel.dataset.opts) return;
    sel.dataset.opts = JSON.stringify(opts); const v = sel.value;
    sel.replaceChildren(...opts.map(([w, t]) => mk('option', null, t, {value: w})));
    sel.value = opts.some((o) => o[0] === v) ? v : '';
    if (sel.value !== Z.bak) Z.bak = sel.value;
  });
  $('#zk-gescand-l').forEach((l) => { l.hidden = !gescand; });
  const filt = (p) => (!Z.smaak || p.smaak === Z.smaak) && (!Z.vorm || p.vorm === Z.vorm) && (!Z.temp || p.temperatuur === Z.temp) &&
    (!Z.bak || (Z.bak === '-' ? !p.bak : String(p.bak) === Z.bak)) && (!Z.gescand || !gescand || opVoorraad(p.product) > 0) && BU.zoekPast(p, Z.q);
  const alle = BU.alleProd();
  const prods = alle.filter(filt);
  if (Z.q) { const q = zoekNorm(Z.q).trim(); prods.sort((x, y) => (zoekNorm(y.product) === q) - (zoekNorm(x.product) === q)); }
  const box = mk('div');
  box.append(mk('p', 'bu-muted', 'Tik op ＋ om iets bij ronde ' + n + ' (start ' + hm(BU.roundStart(n)) + ') te zetten. Wat er al gepland staat zie je op Nu.'));
  box.append(mk('h3', 'bu-sect', prods.length + ' van ' + alle.length + ' producten'));
  if (!prods.length) box.append(mk('p', 'bu-muted', 'Niets gevonden met dit zoekwoord of deze filters.'));
  const MAX = 12, filter = Z.q || Z.smaak || Z.vorm || Z.temp || Z.bak || Z.gescand;
  const toon = BU.zoekAlles || filter ? prods : prods.slice(0, MAX);
  for (const p of toon) {
    const drink = p.vorm === 'drinken' || p.soort === 'extra' || p.soort === 'fles';
    const [ok, why] = BU.mag(p, n);
    const r = mk('div', 'bu-combo');
    const l = mk('div'); const w = mk('div', 'c-what'); if (p.bak) w.append(chip(p.bak)); w.append(mk('span', null, p.product)); l.append(w);
    const sub = [p.portie, BU.khna(p, 1)].filter(Boolean).join(' · '); if (sub) l.append(mk('div', 'bu-muted', sub));
    if (p.opmerking) l.append(mk('div', 'bu-muted', p.opmerking));
    if (+p.cafeine > 0) l.append(mk('div', 'bu-wa', p.cafeine + ' mg cafeïne · alleen na overleg'));
    else if (why) l.append(mk('div', ok ? 'bu-wa' : 'bu-ba', ok ? why : 'Niet geven: ' + why));
    if (gescand && p.soort !== 'verzorging') { const h = opVoorraad(p.product); l.append(mk('small', h ? 'bu-muted' : 'bu-wa', h ? getal(h) + ' in de bakken' : 'niet ingescand')); }
    r.append(l);
    if (ok && p.soort !== 'verzorging') {
      /* Eén rustige knop ＋; pas na een tik de keuze in de tent of mee */
      const k = mk('div', 'bu-zk-b');
      const a = +p.perGreep > 1 ? +p.perGreep : 1;
      const open = BU.zoekOpen === p.product;
      if (BU.zoekNet && BU.zoekNet.p === p.product && Date.now() - BU.zoekNet.t < 3000) k.append(mk('span', 'bu-ok bu-zk-net', '✓ ' + BU.zoekNet.l));
      else if (!open) {
        const plus = mk('button', 'bu-btn bu-zk-plus', '＋', {type: 'button', 'aria-label': p.product + ' toevoegen bij ronde ' + n});
        plus.addEventListener('click', () => { BU.zoekOpen = p.product; dash.draw('zoeker'); });
        k.append(plus);
      } else {
        for (const [lk, lab] of drink ? [['dt', 'In de tent'], ['dm', 'Mee']] : [['et', 'In de tent'], ['em', 'Mee']]) {
          const b = mk('button', 'bu-btn', lab, {type: 'button', 'aria-label': p.product + ': ' + lab.toLowerCase() + ' bij ronde ' + n});
          b.addEventListener('click', async () => {
            BU.zoekOpen = null; BU.zoekNet = {p: p.product, l: lab.toLowerCase(), t: Date.now()};
            await BU.planVoegToe(n, lk, p.product, a);
            dash.draw('zoeker');
            clearTimeout(BU.kiesT); BU.kiesT = setTimeout(() => { BU.zoekNet = null; dash.draw('zoeker'); }, 3000);
          });
          k.append(b);
        }
      }
      r.append(k);
    }
    box.append(r);
  }
  if (!filter && prods.length > MAX) box.append(knop(BU.zoekAlles ? 'Toon minder' : 'Toon alle ' + prods.length + ' producten', 'ghost bu-block', () => { BU.zoekAlles = !BU.zoekAlles; dash.draw('zoeker'); }));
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
/* Wat er in ronde n echt binnenkwam (uit het plan en de vinkjes op?): {kh, ml, na, kcal} of null als niet alles is ingevuld */
BU.rondeOp = function (n) {
  const its = BU.logLijst(n); if (!its.length) return null;
  const op = {kh: 0, ml: 0, na: 0, kcal: 0};
  for (const it of its) {
    if (!(it.op in OPF)) return null;
    const i = BU.itemInfo(it); const f = OPF[it.op];
    op.kh += (i.kh || 0) * f; op.na += (i.na || 0) * f; op.kcal += (i.kcal || 0) * f; op.ml += (BU.itemMl(it) || 0) * f;
  }
  return op;
};
/* Op een verborgen tab hebben grafieken geen breedte: opnieuw tekenen als Rondes open gaat of het scherm draait.
   Minder dan 2 rondes: de grafieken blijven ingeklapt. */
function tekenGrafieken() {
  const weinig = BU.logRows().length < 2;
  $('.bu-grafiek').forEach((c) => { c.hidden = weinig; });
  $('#bu-graf-leeg').forEach((p) => { p.hidden = !weinig; });
  if (weinig) return;
  dash.draw('grafiek-tijd'); dash.draw('grafiek-score'); dash.draw('grafiek-voeding');
}
dash.draw('stat', (el) => {
  /* Wat echt binnenkwam rekent de app zelf uit (plan en vinkjes), niet de calc */
  if (el.dataset.field === 'khOp' || el.dataset.field === 'mlOp') {
    const k = el.dataset.field === 'khOp' ? 'kh' : 'ml';
    const v = BU.logRows().map((r) => BU.rondeOp(+r.ronde)).filter(Boolean).map((o) => o[k]);
    el.textContent = v.length ? Math.round(gem(v)).toLocaleString('nl-NL') : '—';
    return;
  }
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
  if (l && l.wegzakken === 'ja') add('bad', 'Wegzakken of hallucineren in ronde ' + l.ronde + ': rode vlag', ['Dit is gevaarlijk: de loper kan vallen of van het parcours raken. De crewbaas beslist of de loper doorgaat.', 'Een powernap (op Nu, als de loper binnen is) helpt meer dan cafeïne alleen.', 'Laat de loper niet alleen vertrekken als het niet beter is: EHBO of wedstrijdleiding erbij.'], 'wegzakken', 3);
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
  return {log: l.status === 'ok' ? l.data : [], proto: p.status === 'ok' ? p.data : [], start: BU.start().getTime(), sim: !!BU.sim, schatSec: BU.schatRondetijd() * 60};
};
/* Geschatte rondetijd (min) zolang er nog geen echte rondetijden zijn: instellingen/rondetijd {min}, standaard 50 */
BU.SCHAT_STD = 50;
BU.schatRondetijd = function () {
  const d = dash.data('instellingen'); const r = d.status === 'ok' ? d.data.find((x) => x.id === 'rondetijd') : null;
  const m = r ? +r.min : NaN; return m >= 20 && m <= 59 ? m : BU.SCHAT_STD;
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
  if (!rondes.length) {
    /* Nog geen rondetijden: de schatting uit de instellingen, zodat er ook in ronde 1 een vooralarm is */
    if (!(b.schatSec > 0)) return null;
    return {t: new Date(b.start + (n - 1) * H + b.schatSec * 1000), mediaanSec: b.schatSec, basis: [], rondes: [], n: 0, schatting: true};
  }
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
    alarmen: [{key: 'vp' + n, at: t - BU.VOORALARM, soort: 'voor'}].concat(v.schatting ? [] : [{key: 'vl' + n, at: t + BU.LAAT, soort: 'laat'}])};
};
function vwBasis(v) {
  if (v.schatting) return 'schatting ' + mmss(v.mediaanSec * 1000) + ' (nog geen rondetijden)';
  const r = v.rondes; const opeen = r.every((x, i) => i === 0 || x === r[i - 1] + 1);
  const rs = r.length === 1 ? 'ronde ' + r[0] : opeen ? 'ronde ' + r[0] + ' tot ' + r[r.length - 1] : 'rondes ' + r.join(', ');
  return (v.n === 1 ? 'rondetijd ' : 'middelste rondetijd ') + mmss(v.mediaanSec * 1000) + ' van ' + rs;
}
function vwOver(ms) {
  if (ms >= 0) { const m = Math.round(ms / MIN); return m < 1 ? 'zo binnen' : 'over ' + m + ' min'; }
  const m = Math.floor(-ms / MIN); return m < 1 ? 'nu' : m + ' min later dan verwacht';
}
const metSpaties = (nodes) => nodes.flatMap((x, i) => (i ? [tn(' '), x] : [x]));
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
function zetTekst(el, t) { t = samenTekst(t); if (el && el.textContent !== t) el.textContent = t; }
/* Grote knop onderin: "Loper is binnen", daarna de status. Nog eens tikken = tijd aanpassen (nooit stil overschrijven). */
function binnenKnop(n) {
  const bin = n >= 1 ? BU.binnenOm(n) : null;
  const key = n < 1 ? 'x' : bin ? 'b' + bin.getTime() : 'n';
  $('#bu-binnen').forEach((b) => {
    if (b.dataset.key === key) return;
    b.dataset.key = key; b.disabled = n < 1;
    b.classList.toggle('is-binnen', !!bin);
    if (bin) b.replaceChildren(tn('✓ Binnen ' + hms(bin)), mk('small', null, 'Tijd aanpassen'));
    else b.replaceChildren(tn('Loper is binnen'));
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
    /* Meer dan een uur voor de start: Voorbereiding in plaats van Klaarzetten */
    const vroeg = fase === 'voor' && rem > H ? '1' : '';
    if ((root.dataset.vroeg || '') !== vroeg) { root.dataset.vroeg = vroeg; dash.draw('voorbereiding'); }
  }
  let lbl, big, sub = '', subCls = '';
  if (fase === 'einde') {
    const g = BU.rondesGelopen();
    const e = BU.einde().tijd;
    lbl = 'Geen wedstrijd bezig'; big = '–';
    sub = 'Vorige ' + (BU.sim ? 'simulatie' : 'wedstrijd') + ': ' + g + (g === 1 ? ' ronde' : ' rondes') + ', beëindigd ' + DAGEN[e.getDay()] + ' ' + dmy(e) + ' om ' + hm(e) + '. Terugkijken kan bij Archief. Nog iets aanvullen? Tik op de ronde bij Rondes.';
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
/* ---------- Nu: voorbereiding (zolang de start nog meer dan een uur weg is) ----------
   Elke regel: klaar of niet, en een tik naar de plek waar je het regelt. Alleen lezen, niets opgeslagen
   behalve 'bu-alarm-getest' (per toestel, bij Test alarm). */
BU.voorbereiding = function () {
  const inst = rijen('instellingen');
  const heeft = (id) => inst.some((x) => x.id === id);
  const uit = [];
  const st = BU.start();
  uit.push({ok: BU.startSaved() && !BU.geen(), t: BU.geen() ? 'Starttijd: nog geen wedstrijd gepland' : 'Starttijd: ' + DAGEN[st.getDay()] + ' ' + dmy(st) + ' ' + hm(st), naar: BU.geen() ? 'bu-einde-kaart' : 'bu-set'});
  const std = BU.standaard();
  uit.push({ok: heeft('standaard'), t: heeft('standaard') ? 'Standaardronde ingevuld (' + std.length + (std.length === 1 ? ' product' : ' producten') + ')' : 'Standaardronde nog niet ingevuld', naar: 'bu-standaard'});
  const te = BU.nodigTekort();
  const gescand = BU.voorraadAan();
  uit.push({ok: gescand && !te.length, t: !gescand ? 'Bakken nog niet ingescand' : te.length ? te.length + (te.length === 1 ? ' product' : ' producten') + ' tekort voor ' + BU.nodigRondes() + ' rondes' : 'Bakken: genoeg voor ' + BU.nodigRondes() + ' rondes', naar: gescand ? 'bu-nodig' : 'bakken'});
  const c = window.BU_crewInfo ? window.BU_crewInfo() : null;
  if (c) uit.push({ok: c.aan && c.ok, t: !c.aan ? 'Crew delen nog niet gestart' : c.ok ? 'Crew gekoppeld' : 'Crew: ' + c.tekst, naar: 'bu-crew-kaart'});
  let bk = 0, getest = 0; try { bk = +localStorage.getItem('bu-laatste-backup') || 0; getest = +localStorage.getItem('bu-alarm-getest') || 0; } catch (e) {}
  if (c) uit.push({ok: Date.now() - bk < 7 * 24 * H, t: bk ? 'Laatste backup ' + dmy(new Date(bk)) : 'Nog geen backup gemaakt op dit toestel', naar: 'bu-pwa-kaart'});
  uit.push({ok: !!getest, t: getest ? 'Alarm getest op dit toestel' : 'Alarm nog niet getest op dit toestel', naar: 'bu-tijdens'});
  const sim = rijen('archief').some((r) => r.soort === 'simulatie' && !r.weg);
  uit.push({ok: sim, t: sim ? 'Geoefend in de testmodus' : 'Nog niet geoefend in de testmodus', naar: 'bu-test'});
  return uit;
};
dash.draw('voorbereiding', (el) => {
  const root = document.getElementById('bu');
  if (!root || root.dataset.vroeg !== '1') { el.replaceChildren(); el.hidden = true; return; }
  el.hidden = false;
  const lijst = BU.voorbereiding();
  const klaar = lijst.filter((x) => x.ok).length;
  const h = mk('div', 'bu-card-h'); h.append(mk('h2', null, 'Voorbereiding'), mk('span', 'bu-count' + (klaar === lijst.length ? ' bu-ok' : ''), klaar + '/' + lijst.length));
  const ul = mk('div', 'bu-voorb');
  for (const x of lijst) {
    const b = mk('button', 'bu-voorb-r' + (x.ok ? ' ok' : ''), null, {type: 'button'});
    b.append(mk('i', null, x.ok ? '✓' : '', {'aria-hidden': 'true'}), mk('span', null, x.t));
    b.addEventListener('click', () => BU.naarBlok(x.naar));
    ul.append(b);
  }
  el.replaceChildren(h, ul, mk('p', 'bu-muted', 'Op de wedstrijddag: geluid aan en scherm aan houden op het toestel van de crewbaas. Klaarzetten verschijnt een uur voor de start.'));
});
/* Pauze-afvinklijst: teller */
function syncPauze() {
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
  h2.append(mk('span', 'bu-h-sub', 'voor ronde ' + n + ' · start ' + hm(BU.roundStart(n))));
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
      const m = mk('div', 'bu-msg bu-ok'); m.append(tn('✓ Gegeven' + (vrSt ? ', van de voorraad gehaald' : '') + (a.caf ? ', ' + a.caf + ' mg cafeïne geteld' : '') + '. '));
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
  /* Helder: één rij voor de velden helder en wegzakken (zie HELDER) */
  {k: 'helder2', l: 'Helder?', o: [['helder', 'check', 'helder', 'ok'], ['verward', 'vraag', 'verward', 'bad'], ['wegzakken', 'slaperig3', 'wegzakken', 'bad']]},
  {k: 'misselijk', l: 'Misselijk', extra: true, o: [['nee', 'misselijk1', 'nee', 'ok'], ['beetje', 'misselijk2', 'beetje', 'warn'], ['erg', 'misselijk3', 'erg', 'bad']]},
  {k: 'kramp', l: 'Kramp', extra: true, o: NEE_JA('kramp', 'bad')},
  {k: 'dorst', l: 'Dorst', extra: true, o: NEE_JA('dorst', 'warn')},
  {k: 'temp', l: 'Warm of koud', extra: true, o: [['koud', 'koud', 'koud', 'warn'], ['goed', 'temp', 'goed', 'ok'], ['warm', 'warm', 'warm', 'warn']]},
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
/* Helder in snel loggen: één keuze die de bestaande velden helder (ja/nee) en wegzakken (ja/nee) vult */
const HELDER = {helder: {helder: 'ja', wegzakken: 'nee'}, verward: {helder: 'nee', wegzakken: 'nee'}, wegzakken: {helder: 'nee', wegzakken: 'ja'}};
function helderWaarde(n) {
  if (snelWaarde(n, 'wegzakken') === 'ja') return 'wegzakken';
  const h = snelWaarde(n, 'helder'); return h === 'nee' ? 'verward' : h === 'ja' ? 'helder' : '';
}
/* Wat er vorige ronde mis was bij de extra vragen (voor een stip bij "Meer") */
function extraVorige(n) {
  const r = n > 1 ? BU.logRow(n - 1) : null; if (!r) return [];
  const uit = [];
  if (r.misselijk && r.misselijk !== 'nee') uit.push('misselijk');
  if (r.kramp === 'ja') uit.push('kramp');
  if (r.dorst === 'ja') uit.push('dorst');
  if (r.temp === 'koud' || r.temp === 'warm') uit.push(r.temp);
  return uit;
}
/* Waarde van veld k voor ronde n: uit het formulier als dat op ronde n staat, anders uit de log */
function snelWaarde(n, k) {
  if (k === 'helder2') return helderWaarde(n);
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
  $('#bu-snel-r').forEach((s) => zetTekst(s, n >= 1 ? 'over ronde ' + n + ', net gelopen' : ''));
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
  /* Extra vragen achter "Meer"; open als er deze ronde al iets is ingevuld of als iemand hem opende */
  const extra = SNEL.filter((q) => q.extra);
  const meer = mk('details', 'bu-more bu-snel-meer');
  meer.open = BU.snelMeerOpen === n || extra.some((q) => snelWaarde(n, q.k));
  meer.addEventListener('toggle', () => { BU.snelMeerOpen = meer.open ? n : 0; });
  const sum = mk('summary'); sum.append(mk('span', 't', 'Meer: misselijk, kramp, dorst, warm of koud'));
  const vor = extraVorige(n);
  if (vor.length) sum.append(mk('span', 'bu-snel-vor', 'vorige ronde: ' + vor.join(', ')));
  meer.append(sum, ...extra.map((q) => groep(q)));
  for (const q of SNEL) {
    if (q.extra) continue;
    if (q.lijst) {
      uit.push(meer);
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
  /* Wegzakken of hallucineren: meteen de rode vlag tonen */
  if (k === 'helder2' && v === 'wegzakken' && snelWaarde(n, 'wegzakken') !== 'ja' && BU.openOv) setTimeout(() => BU.openOv('bu-flag'), 300);
  if (k === 'wegzakken' && v === 'ja' && snelWaarde(n, k) !== 'ja' && BU.openOv) setTimeout(() => BU.openOv('bu-flag'), 300);
  if (parseInt(form.elements.ronde.value, 10) !== n) BU.loadRound(n);
  if (k === 'helder2') {
    const leeg = helderWaarde(n) === v;
    for (const [veld, w] of Object.entries(HELDER[v])) form.querySelectorAll('input[name="' + veld + '"]').forEach((i) => { i.checked = !leeg && i.value === w; });
    dash.draw('snel'); clearTimeout(saveT); saveT = null; autoSave().then(snelOpgeslagen); return;
  }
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
  if (mee) { const m = mk('div', 'bu-lo-mee'); m.append(mk('small', null, 'Mee de ronde in'), tn(mee)); parts.push(m); }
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
  const used3 = BU.cafWindow(BU.now());
  /* Eén statusregel; de details (volgende gel, wat er gegeven is) eronder in klein */
  const box = mk('div');
  const regel = mk('p', 'bu-cafregel');
  regel.append(mk('b', mg >= KAF_MAX ? 'bu-ba' : (mg + 100 > KAF_MAX ? 'bu-wa' : ''), mg + ' / ' + KAF_MAX + ' mg'), tn(' vandaag (etmaal ' + e + ') · '),
    mk('b', used3 >= CAF_3U ? 'bu-wa' : '', used3 + ' / ' + CAF_3U + ' mg'), tn(' laatste 3 uur'));
  box.append(regel);
  const bar = mk('div', 'bu-bar'); const i = mk('i'); i.style.width = Math.min(100, mg / KAF_MAX * 100) + '%'; i.style.background = mg >= KAF_MAX ? 'var(--bad)' : (mg + 100 > KAF_MAX ? 'var(--warn)' : 'var(--acc)'); bar.append(i); box.append(bar);
  if (mg >= KAF_MAX) box.append(mk('p', 'bu-ba', 'Limiet bereikt. Geen cafeïne meer dit etmaal.'));
  else if (mg + 100 > KAF_MAX) box.append(mk('p', 'bu-wa', 'Nog een gel gaat over ' + KAF_MAX + ' mg.'));
  if (n > 12) {
    const ng = BU.cafNext(100), nc = BU.cafNext(50), now = BU.now();
    if (ng && ng > now) box.append(mk('p', 'bu-wa', 'Binnen de afspraak: volgende gel (100 mg) vanaf ' + hm(new Date(ng)) + (nc ? ' · cola (50 mg) ' + (nc <= now ? 'mag nu' : 'vanaf ' + hm(new Date(nc))) : '')));
  }
  const gels = (g.status === 'ok' ? g.data : []).filter((r) => BU.etmaal(+r.ronde || 0) === e).sort((a, b) => String(a.tijd).localeCompare(String(b.tijd)));
  if (gels.length) box.append(mk('p', 'bu-muted', 'Gegeven: ' + gels.map((r) => { const t = new Date(r.tijd); return (r.wat === 'cola' ? 'cola ' : 'gel ') + (isNaN(t) ? '?' : hm(t)) + ' (ronde ' + r.ronde + ')'; }).join(', ')));
  el.replaceChildren(box);
});

/* ---------- Pijnstillers ----------
   data/crew/medicijn {ronde, middel: 'paracetamol' | 'ibuprofen', mg, tijd (ISO)}. Grenzen uit de bijsluiter
   (Nederlandse zelfzorg): paracetamol 1000 mg per keer, 4 uur ertussen, 3000 mg per 24 uur; ibuprofen 400 mg per keer,
   6 uur ertussen (bijsluiter 4 tot 6), 1200 mg per 24 uur. Altijd te geven na bevestiging, net als cafeïne.
   Giften binnen 30 minuten tellen als één keer. Ibuprofen krijgt altijd een waarschuwing (nieren, laag natrium). */
const MED = {
  paracetamol: {naam: 'Paracetamol', keer: 1000, tussen: 4 * H, dag: 3000},
  ibuprofen: {naam: 'Ibuprofen', keer: 400, tussen: 6 * H, dag: 1200}
};
const MED_SAMEN = 30 * 60000;
BU.medRows = function (middel) {
  const g = dash.data('medicijn'); if (g.status !== 'ok') return [];
  return g.data.filter((r) => telt(r, BU.sim) && (!middel || r.middel === middel) && !isNaN(new Date(r.tijd)))
    .sort((a, b) => String(a.tijd).localeCompare(String(b.tijd)));
};
/* Stand op moment t: mg in de laatste 24 uur, de laatste keer (begin en mg) en vanaf wanneer weer mag */
BU.medStand = function (middel, t) {
  const m = MED[middel]; const rows = BU.medRows(middel).filter((r) => new Date(r.tijd).getTime() <= t);
  const dag = rows.filter((r) => new Date(r.tijd).getTime() > t - 24 * H).reduce((s, r) => s + (+r.mg || 0), 0);
  let keerStart = null, keerMg = 0, laatst = null;
  for (const r of rows) {
    const x = new Date(r.tijd).getTime();
    if (laatst != null && x - laatst <= MED_SAMEN) keerMg += +r.mg || 0; else { keerStart = x; keerMg = +r.mg || 0; }
    laatst = x;
  }
  /* Volgende keer: na de wachttijd, en pas als de kleinste gift (500 of 200 mg) binnen de 24 uur past */
  const min = middel === 'ibuprofen' ? 200 : 500;
  const in24 = rows.filter((r) => new Date(r.tijd).getTime() > t - 24 * H);
  const basis = keerStart == null ? t : Math.max(t, keerStart + m.tussen);
  const kans = [basis].concat(in24.map((r) => new Date(r.tijd).getTime() + 24 * H).filter((c) => c > basis)).sort((x, y) => x - y);
  let vanaf = null;
  for (const c of kans) {
    const som = in24.filter((r) => new Date(r.tijd).getTime() > c - 24 * H).reduce((s2, r) => s2 + (+r.mg || 0), 0);
    if (som + min <= m.dag) { vanaf = c; break; }
  }
  return {dag, keerStart, keerMg, laatst, vanaf};
};
/* Waarschuwingen voor een nieuwe gift; leeg = binnen de bijsluiter */
BU.medOver = function (middel, mg, t) {
  const m = MED[middel]; const st = BU.medStand(middel, t); const msgs = [];
  const zelfdeKeer = st.laatst != null && t - st.laatst <= MED_SAMEN;
  if (zelfdeKeer && st.keerMg + mg > m.keer) msgs.push('meer dan ' + m.keer + ' mg per keer (wordt ' + (st.keerMg + mg) + ' mg)');
  else if (!zelfdeKeer && mg > m.keer) msgs.push('meer dan ' + m.keer + ' mg per keer');
  if (!zelfdeKeer && st.keerStart != null && t - st.keerStart < m.tussen) msgs.push('minder dan ' + (m.tussen / H) + ' uur na de vorige keer (' + hm(new Date(st.keerStart)) + ')');
  if (st.dag + mg > m.dag) msgs.push('meer dan ' + m.dag + ' mg per 24 uur (wordt ' + (st.dag + mg) + ' mg)');
  return msgs;
};
/* Plas de laatste gelogde ronde donker of niet geplast: ibuprofen extra af te raden */
function medPlasZorg() {
  const l = BU.logRows().filter((r) => telt(r, BU.sim)).slice(-1)[0];
  if (!l) return '';
  if (l.plasKleur === 'donkergeel' || l.plasKleur === 'oranje/bruin') return 'Ronde ' + l.ronde + ': plas ' + l.plasKleur + '.';
  if (String(l.plas) === '0') return 'Ronde ' + l.ronde + ': niet geplast.';
  return '';
}
const IBU_WAARSCHUWING = 'Ibuprofen tijdens een ultra vergroot de kans op nierschade en op een te laag natrium. Liever paracetamol. Nooit bij weinig of donkere plas.';
dash.draw('med', (el) => {
  const g = dash.data('medicijn');
  if (g.status === 'error') { el.textContent = 'Pijnstillers konden niet laden.'; return; }
  if (g.status !== 'ok') { el.textContent = '—'; return; }
  const t = BU.now(); const box = mk('div');
  for (const middel of Object.keys(MED)) {
    const m = MED[middel]; const st = BU.medStand(middel, t);
    const regel = mk('p', 'bu-cafregel');
    regel.append(mk('b', null, m.naam + ' '), mk('b', st.dag >= m.dag ? 'bu-ba' : (st.dag > 0 ? 'bu-wa' : ''), st.dag + ' / ' + m.dag + ' mg'), tn(' laatste 24 uur'));
    box.append(regel);
    if (st.dag > 0) {
      const bar = mk('div', 'bu-bar'); const i = mk('i'); i.style.width = Math.min(100, st.dag / m.dag * 100) + '%';
      i.style.background = st.dag >= m.dag ? 'var(--bad)' : 'var(--warn)'; bar.append(i); box.append(bar);
      const vorige = 'Laatst ' + hm(new Date(st.keerStart)) + ' (' + st.keerMg + ' mg)';
      if (st.vanaf == null || st.vanaf > t) box.append(mk('p', 'bu-wa', vorige + (st.vanaf == null ? '' : ' · weer mag vanaf ' + hm(new Date(st.vanaf)))));
      else box.append(mk('p', 'bu-muted', vorige + ' · mag weer'));
    }
  }
  const zorg = medPlasZorg();
  if (zorg && BU.medRows('ibuprofen').some((r) => new Date(r.tijd).getTime() > t - 24 * H)) box.append(mk('p', 'bu-ba', zorg + ' Geen ibuprofen meer geven; overleg met de EHBO.'));
  if (!BU.medRows().some((r) => new Date(r.tijd).getTime() > t - 24 * H)) box.append(mk('p', 'bu-muted', 'Laatste 24 uur niets gegeven.'));
  el.replaceChildren(box);
});

/* ---------- Log: tabel en grafieken ---------- */
/* Stip per ronde: rood of oranje als er in die ronde zelf iets mis was */
function rondeStip(r) {
  if (r.helder === 'nee' || r.wegzakken === 'ja' || +r.maag === 1 || r.misselijk === 'erg' || +r.slaperig >= 3 || r.poepSoort === 'met bloed' || r.poepSoort === 'zwart/teerachtig') return 'bad';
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
  const op = BU.rondeOp(n);
  /* Wat er echt binnenkwam; nog niet afgevinkt = rustig grijs, niets op = rood */
  const s2 = mk('span', 'bu-rk-s');
  if (!op) s2.append(mk('span', 'bu-rk-leeg', 'Eten en drinken nog afvinken'));
  else if (op.kh < 1 && op.ml < 1) s2.append(mk('span', 'bu-ba', 'Niets gegeten of gedronken'));
  else s2.append(tn('Binnen: ' + Math.round(op.kh) + ' g koolhydraten · ' + Math.round(op.ml) + ' ml'));
  if (r.opmerking) s2.append(tn(' · ' + r.opmerking));
  b.append(s2);
  b.addEventListener('click', () => BU.fillForm(r));
  return b;
}
dash.draw('logtabel', (el) => {
  const d = dash.data('log');
  if (d.status === 'error') { el.replaceChildren(mk('p', 'bu-ba', 'Rondelog kon niet laden.')); return; }
  const rows = BU.logRows();
  const hint = document.getElementById('bu-rondes-hint'); if (hint) hint.hidden = !rows.length;
  if (!rows.length) { el.replaceChildren(mk('p', 'bu-muted', d.status === 'ok' ? 'Nog niets gelogd. Na "Loper is binnen" log je de ronde op Nu.' : '—')); return; }
  el.replaceChildren(...rows.slice().reverse().map(rondeKaart));
});
/* opt (Archief): {status, nacht: Set van rondes die 's nachts begonnen (grijze band)} */
function lineChart(el, rows, series, yDom, label, opt) {
  const d = opt && opt.status ? {status: opt.status} : dash.data('log');
  if (d.status === 'error') { el.textContent = 'Rondelog kon niet laden.'; return; }
  const pts = series.map((s) => ({s, v: rows.map((r) => ({x: +r.ronde, y: s.get(r)})).filter((p) => p.y != null && !isNaN(p.y))}));
  if (!pts.some((p) => p.v.length)) { el.replaceChildren(mk('p', 'bu-muted', d.status === 'ok' ? 'Nog geen gegevens in de log.' : '—')); return; }
  const W = Math.max(260, el.clientWidth), Hh = 200, m = {t: 10, r: 14, b: 26, l: 36};
  const xs = rows.map((r) => +r.ronde); const x0 = d3.min(xs), x1 = Math.max(d3.max(xs), x0 + 1);
  const x = d3.scaleLinear().domain([x0, x1]).range([m.l, W - m.r]);
  const band = opt && opt.band ? rows.map((r) => ({x: +r.ronde, b: opt.band(r)})).filter((q) => q.b) : [];
  const allY = pts.flatMap((p) => p.v.map((q) => q.y)).concat(band.flatMap((q) => q.b));
  const y = d3.scaleLinear().domain(yDom || [Math.max(0, d3.min(allY) - 2), d3.max(allY) + 2]).nice().range([Hh - m.b, m.t]);
  const svg = d3.create('svg').attr('width', W).attr('height', Hh).attr('role', 'img').attr('aria-label', label + ' per ronde');
  svg.append('g').attr('transform', `translate(0,${Hh - m.b})`).call(d3.axisBottom(x).ticks(Math.min(8, x1 - x0)).tickFormat(d3.format('d'))).call((g) => g.selectAll('line,path').attr('stroke', '#3b4a5c'));
  if (opt && opt.nacht) for (const r of opt.nacht) {
    if (r < x0 || r > x1) continue;
    svg.append('rect').attr('x', x(Math.max(x0, r - 0.5))).attr('y', m.t).attr('width', Math.max(1, x(Math.min(x1, r + 0.5)) - x(Math.max(x0, r - 0.5)))).attr('height', Hh - m.t - m.b).attr('fill', '#1c2636');
  }
  /* Doel als groene band per ronde */
  for (const q of band) {
    const xa = x(Math.max(x0, q.x - 0.5)), xb = x(Math.min(x1, q.x + 0.5));
    svg.append('rect').attr('x', xa).attr('y', y(q.b[1])).attr('width', Math.max(1, xb - xa)).attr('height', Math.max(1, y(q.b[0]) - y(q.b[1]))).attr('fill', 'rgba(52,211,153,.16)');
  }
  svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(yDom && yDom[1] - yDom[0] <= 4 ? yDom[1] - yDom[0] : 5).tickFormat(d3.format('d')).tickSize(-(W - m.l - m.r))).call((g) => { g.select('.domain').remove(); g.selectAll('line').attr('stroke', '#232d3a'); });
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
dash.draw('grafiek-voeding', (el) => {
  const rows = BU.logRows(); const op = new Map(rows.map((r) => [+r.ronde, BU.rondeOp(+r.ronde)]));
  const kh = (r) => { const o = op.get(+r.ronde); return o ? Math.round(o.kh) : null; };
  lineChart(el, rows, [{name: 'Koolhydraten (g)', color: '#fbbf24', get: kh}], null, 'Koolhydraten die echt binnenkwamen',
    {band: (r) => { const d = BU.doel(+r.ronde); return [d.khMin, d.khMax]; }});
});
dash.draw('grafiek-score', (el) => {
  const g = (k) => (r) => (r[k] == null || r[k] === '' ? null : +r[k]);
  lineChart(el, BU.logRows(), [{name: 'Maag', color: '#f59e0b', get: g('maag')}, {name: 'Energie', color: '#34d399', get: g('energie')}, {name: 'Slaperig', color: '#a78bfa', get: g('slaperig')}], [1, 3], 'Maag, energie en slaperig');
});

/* ---------- Voeding ---------- */
/* Bakken tonen alleen wat is ingescand (voorraad). Wat er in een bak hoort (bakken.json: inhoud en greep)
   staat in de paklijst hierboven, om in te pakken voordat je scant. */
/* Bakken: één regel bovenaan met hoe ver het inpakken is; tik = naar Nodig voor de hele wedstrijd */
dash.draw('bak-status', (el) => {
  const bakken = BU.bakken(); const vr = BU.voorraad();
  const gevuld = bakken.filter((b) => vr.some((r) => String(r.bak) === String(b.bak) && r.aantal > 0)).length;
  const te = BU.nodigTekort();
  const ok = gevuld === bakken.length && !te.length;
  el.className = 'bu-kline btn bu-bak-status' + (ok ? '' : ' warn');
  el.replaceChildren(mk('span', null, gevuld + ' van ' + bakken.length + ' bakken gevuld · ' + (te.length ? te.length + (te.length === 1 ? ' product' : ' producten') + ' tekort' : 'geen tekort') + ' voor ' + BU.nodigRondes() + ' rondes'));
  if (!el.dataset.k) { el.dataset.k = '1'; el.addEventListener('click', () => BU.naarBlok('bu-nodig')); }
});
dash.draw('bakken', (el) => {
  const b = dash.data('bakken');
  if (b.status !== 'ok') { el.textContent = b.status === 'error' ? 'Bakken konden niet laden.' : '—'; return; }
  loadBinColors();
  BU.binOpen = BU.binOpen || new Set();
  const nogNiet = BU.nogNietIngescand();
  el.replaceChildren(...BU.bakken().map((r) => {
    const c = mk('details', 'bu-bin'); c.style.borderLeftColor = r.kleur;
    if (BU.binOpen.has(String(r.bak))) c.open = true;
    c.addEventListener('toggle', () => { if (c.open) BU.binOpen.add(String(r.bak)); else BU.binOpen.delete(String(r.bak)); });
    const vr = BU.voorraad(r.bak); const tot = vr.reduce((s2, x) => s2 + (+x.aantal || 0), 0);
    const h = mk('summary'); const hs = mk('span', 'bu-bin-s');
    const nMis = nogNiet.filter((p) => String(p.bak) === String(r.bak)).length;
    hs.append(mk('b', null, r.naam), mk('small', nMis ? 'bu-wa' : null, (vr.length ? vr.length + (vr.length === 1 ? ' product' : ' producten') : 'Nog niets ingescand') + (nMis ? ' · ' + nMis + ' gepland, nog niet ingescand' : '')));
    h.append(chip(r.bak), hs, mk('span', 'bu-bin-n' + (tot ? '' : ' leeg'), tot ? getal(tot) : 'leeg', {'aria-label': getal(tot) + ' porties in de bak'}));
    const v = mk('div', 'bu-vr'); const vh = mk('div', 'bu-vr-h');
    vh.append(knop('Scan in deze bak', 'sm', () => BU.scanOpen(String(r.bak))), knop('Zonder scan', 'sm ghost', () => BU.scanOpen(String(r.bak), 'in', {zonder: true, bak: String(r.bak)})));
    v.append(vh, ...BU.vrLijst(r.bak));
    /* Gepland voor deze bak, maar nog niet ingescand: zo zie je wat je vergeten bent */
    const mis = nogNiet.filter((p) => String(p.bak) === String(r.bak));
    if (mis.length) {
      v.append(mk('h3', 'bu-sect bu-vr-mis', 'Gepland, nog niet ingescand'));
      for (const p of mis) {
        const rij = mk('div', 'bu-vr-misr'); rij.append(mk('span', null, p.product));
        rij.append(knop('＋ zonder scan', 'ghost sm', () => BU.scanOpen(String(r.bak), 'in', {zonder: true, product: p.product, bak: String(r.bak)})));
        v.append(rij);
      }
    }
    v.append(knop('Bak aanpassen', 'ghost sm bu-bin-aanp', () => BU.bakForm(String(r.bak))));
    c.append(h, v); return c;
  }));
  /* Een gepland product waarvan de bak niet (meer) bestaat */
  const los = nogNiet.filter((p) => !BU.bakken().some((r) => String(r.bak) === String(p.bak)));
  if (los.length) el.append(mk('p', 'bu-muted', 'Gepland zonder bak: ' + los.map((p) => p.product).join(', ') + '. Scan het of voeg het zonder scan toe en kies dan een bak.'));
});
/* ---------- Paklijst en bakken zelf indelen ----------
   Basis: bakken.json (bakken met inhoud en greep). Wat de crew aanpast staat in data/crew/instellingen
   (wordt gedeeld met de crew):
   - bak-<nr>: {naam, kleur, greep} wijzigt een bak of maakt een nieuwe; {weg: true} verbergt hem.
   - pak-<id>: een product op de paklijst. Voor een vast product (id v<bak>-<naam>) {bak} = verplaatst,
     {weg: true} = weggehaald; een eigen product (id e...) is {naam, bak, product}.
   Staat een product uit de productenlijst op de paklijst, dan geldt die bak ook in de rest van de app.
   De vinkjes (ingepakt) blijven op de telefoon (localStorage bu-paklijst). */
const PAK_KEY = 'bu-paklijst';
const BAK_KLEUREN = ['#3b82f6', '#f97316', '#ec4899', '#eab308', '#ef4444', '#22c55e', '#a855f7', '#a8a29e', '#d6a36b', '#06b6d4', '#84cc16', '#f43f5e', '#14b8a6', '#fb923c', '#818cf8', '#facc15'];
function pakVinkjes() { try { return new Set(JSON.parse(localStorage.getItem(PAK_KEY) || '[]')); } catch (e) { return new Set(); } }
function pakBewaar(set) { try { localStorage.setItem(PAK_KEY, JSON.stringify([...set])); } catch (e) {} }
const insVan = (prefix) => { const o = {}; for (const r of rijen('instellingen')) if (String(r.id).startsWith(prefix)) o[String(r.id).slice(prefix.length)] = r; return o; };
BU.bakken = function () {
  const b = dash.data('bakken'); const vast = b.status === 'ok' ? b.data : [];
  const eigen = insVan('bak-'); const uit = [];
  for (const r of vast) {
    const e = eigen[String(r.bak)]; delete eigen[String(r.bak)];
    if (e && e.weg) continue;
    uit.push(e ? Object.assign({}, r, {naam: e.naam || r.naam, kleur: e.kleur || r.kleur, greep: e.greep != null ? e.greep : r.greep}) : r);
  }
  for (const k of Object.keys(eigen)) {
    const e = eigen[k]; if (e.weg || !/^\d+$/.test(k)) continue;
    uit.push({bak: k, naam: e.naam || 'Bak ' + k, kleur: e.kleur || '#64748b', greep: e.greep || '', inhoud: '', eigen: true});
  }
  return uit.sort((x, y) => +x.bak - +y.bak);
};
BU.bakNummers = function () {
  const b = dash.data('bakken'); const n = (b.status === 'ok' ? b.data : []).map((r) => +r.bak);
  for (const k of Object.keys(insVan('bak-'))) if (/^\d+$/.test(k)) n.push(+k);
  return n;
};
BU.pakItems = function (r) {
  const v = String(r.inhoud || ''); const uit = [];
  for (const line of v.split('\n')) {
    const t = line.trim(); if (!t) continue;
    if (t.startsWith('#')) { uit.push({kop: t.slice(1).trim()}); continue; }
    for (const x of (v.includes('\n') ? [t] : t.split(/,\s*/))) if (x.trim()) uit.push({naam: x.trim().replace(/^./, (c) => c.toUpperCase())});
  }
  return uit;
};
/* Alle producten op de paklijst: [{id, naam, bak, kop, vast, product}] */
BU.pakLijst = function () {
  const b = dash.data('bakken'); const over = insVan('pak-'); const items = [];
  for (const r of (b.status === 'ok' ? b.data : [])) {
    let kop = '';
    for (const it of BU.pakItems(r)) {
      if (it.kop) { kop = it.kop; continue; }
      const id = 'v' + r.bak + '-' + slug(it.naam); const o = over[id]; delete over[id];
      if (o && o.weg) continue;
      const bak = String((o && o.bak) || r.bak);
      items.push({id, naam: it.naam, bak, kop: bak === String(r.bak) ? kop : '', vast: true});
    }
  }
  for (const id of Object.keys(over)) {
    const o = over[id]; if (o.weg || !o.naam) continue;
    items.push({id, naam: String(o.naam), bak: String(o.bak || ''), kop: '', product: o.product || ''});
  }
  return items;
};
/* Bak die de paklijst aan een product geeft (of '' als het er niet op staat) */
BU.pakBak = function (naam) {
  const z = zoekNorm(naam); const it = BU.pakLijst().find((x) => (x.product && x.product === naam) || zoekNorm(x.naam) === z);
  return it ? it.bak : '';
};
const PAK_WOORDEN = [[/gel|chew|dextro/, '2'], [/brood|bol\b|jam|kaas|ham|hagelslag|honing|pasta|boter|stroop|pindakaas/, '9'], [/zout|pepsel|tuc|chips|cracker|croissant/, '4'],
  [/bouillon|soep|noodle|kriel|warm|aardappel/, '5'], [/banaan|fruit|meloen|mandarijn|sinaas|appel|druif/, '6'], [/cola|cafe|koffie|caffeine/, '7'], [/muesli|koek|reep|wafel|snoep|drop|chocola|mars|snickers|rozijn/, '3'],
  [/pleister|tape|zalf|vaseline|paracetamol|medicijn|rennie|imodium|zonnebrand|balsem|schaar|pincet|ontsmet|gaas|creme/, '8'], [/poeder|capsule|fles|drank|electrolyte|isotoon|sportdrank/, '1']];
/* Advies: de bak van het product in de productenlijst, anders op trefwoord, anders niets */
BU.pakAdvies = function (naam) {
  const z = zoekNorm(naam).trim(); if (!z) return '';
  const p = dash.data('producten'); const hit = (p.status === 'ok' ? p.data : []).find((x) => zoekNorm(x.product) === z);
  const bestaat = (b) => BU.bakken().some((r) => String(r.bak) === b);
  if (hit && hit.bak && bestaat(String(hit.bak))) return String(hit.bak);
  for (const [re, b] of PAK_WOORDEN) if (re.test(z) && bestaat(b)) return b;
  return '';
};
const pakPad = (id) => 'data/crew/instellingen/pak-' + id;
BU.pakVerplaats = (it, bak) => BU.save(pakPad(it.id), it.vast ? {bak: String(bak)} : {naam: it.naam, bak: String(bak), product: it.product || ''});
BU.pakWeg = (it) => it.vast ? BU.save(pakPad(it.id), {weg: true}) : BU.del(pakPad(it.id));
BU.pakToevoegen = function (naam, bak) {
  naam = String(naam || '').trim(); if (!naam || !bak) return Promise.resolve(false);
  const p = BU.alleProd().find((x) => zoekNorm(x.product) === zoekNorm(naam));
  const vast = BU.pakLijst().find((x) => x.vast && zoekNorm(x.naam) === zoekNorm(naam));
  if (vast) return BU.pakVerplaats(vast, bak);
  /* Een eerder weggehaald vast product komt terug */
  const b = dash.data('bakken');
  for (const r of (b.status === 'ok' ? b.data : [])) for (const it of BU.pakItems(r)) {
    if (it.naam && zoekNorm(it.naam) === zoekNorm(naam)) { const id = 'v' + r.bak + '-' + slug(it.naam); return String(r.bak) === String(bak) ? BU.del(pakPad(id)) : BU.save(pakPad(id), {bak: String(bak)}); }
  }
  return BU.save(pakPad('e' + Date.now().toString(36)), {naam: p ? p.product : naam, bak: String(bak), product: p ? p.product : ''});
};
BU.pakOpen = '';
dash.draw('paklijst', (el) => {
  const b = dash.data('bakken');
  if (b.status !== 'ok') { el.textContent = b.status === 'error' ? 'Bakken konden niet laden.' : '—'; return; }
  loadBinColors();
  if (!BU.pakInit && dash.data('voorraad').status === 'ok') { BU.pakInit = 1; $('#bu-pak-d').forEach((d) => { d.open = !BU.voorraadAan(); }); }
  const vink = pakVinkjes(); let totaal = 0, klaar = 0;
  const items = BU.pakLijst();
  const box = mk('div', 'bu-pak');
  for (const r of BU.bakken()) {
    const g = mk('div', 'bu-pak-b'); g.style.borderLeftColor = r.kleur || '#64748b';
    const h = mk('div', 'bu-pak-h'); h.append(chip(r.bak), mk('b', null, r.naam));
    h.append(knop('Aanpassen', 'ghost sm bu-pak-bw', () => BU.bakForm(String(r.bak))));
    g.append(h);
    if (r.greep) g.append(mk('small', 'bu-muted', '1 greep: ' + r.greep));
    const inBak = items.filter((x) => x.bak === String(r.bak));
    if (!inBak.length) g.append(mk('small', 'bu-muted', 'Nog niets in deze bak.'));
    let kop = '';
    for (const it of inBak) {
      if (it.kop && it.kop !== kop) { g.append(mk('div', 'bu-binh', it.kop)); } kop = it.kop;
      totaal++; if (vink.has(it.id)) klaar++;
      const rij = mk('div', 'bu-pak-r');
      const lab = mk('label', 'bu-pak-i'); const cb = mk('input', null, null, {type: 'checkbox'}); cb.checked = vink.has(it.id);
      cb.addEventListener('change', () => { const s2 = pakVinkjes(); if (cb.checked) s2.add(it.id); else s2.delete(it.id); pakBewaar(s2); dash.draw('paklijst'); });
      lab.append(cb, mk('span', null, it.naam));
      const m = mk('button', 'bu-pak-m', '⋯', {type: 'button', 'aria-label': it.naam + ': verplaatsen of weghalen', 'aria-expanded': String(BU.pakOpen === it.id)});
      m.addEventListener('click', () => { BU.pakOpen = BU.pakOpen === it.id ? '' : it.id; dash.draw('paklijst'); });
      rij.append(lab, m); g.append(rij);
      if (BU.pakOpen === it.id) {
        const ed = mk('div', 'bu-pak-ed');
        ed.append(mk('small', 'bu-muted', 'Naar een andere bak:'));
        const bk = mk('div', 'bu-bakkies', null, {role: 'group', 'aria-label': 'Naar bak'});
        bakkies(bk, it.bak, async (nb) => { if (nb !== it.bak) { BU.pakOpen = ''; await BU.pakVerplaats(it, nb); } });
        ed.append(bk, knop('Weghalen van de paklijst', 'danger sm', async () => { BU.pakOpen = ''; await BU.pakWeg(it); }));
        g.append(ed);
      }
    }
    box.append(g);
  }
  const zonder = items.filter((x) => !BU.bakken().some((r) => String(r.bak) === x.bak));
  if (zonder.length) {
    const g = mk('div', 'bu-pak-b'); const h = mk('div', 'bu-pak-h'); h.append(mk('b', null, 'Zonder bak (die bak bestaat niet meer)')); g.append(h);
    for (const it of zonder) { const rij = mk('div', 'bu-pak-r'); rij.append(mk('span', null, it.naam), knop('Kies een bak', 'sm', () => { BU.pakOpen = it.id; BU.pakForm(it.naam); })); g.append(rij); }
    box.append(g);
  }
  $('#bu-pak-n').forEach((x) => zetTekst(x, klaar + ' van ' + totaal + ' ingepakt'));
  el.replaceChildren(box);
});
BU.paklijstTekst = function () {
  const vink = pakVinkjes(); const items = BU.pakLijst(); const regels = ['Paklijst bakken crewdashboard', ''];
  for (const r of BU.bakken()) {
    regels.push('Bak ' + r.bak + ' ' + r.naam + (r.greep ? ' (1 greep: ' + r.greep + ')' : ''));
    for (const it of items.filter((x) => x.bak === String(r.bak))) regels.push((vink.has(it.id) ? '[x] ' : '[ ] ') + it.naam);
    regels.push('');
  }
  return regels.join('\r\n');
};
on('#bu-pak-wis', 'click', () => { pakBewaar(new Set()); dash.draw('paklijst'); });
on('#bu-pak-deel', 'click', async () => {
  const t = BU.paklijstTekst();
  try {
    const dl = await claude.use('downloads'); if (!dl) throw new Error('x');
    await dl.save({filename: 'paklijst-bakken-' + dmy(new Date()) + '.txt', data: t});
  } catch (e) { $('#bu-pak-txt').forEach((x) => { x.value = t; x.hidden = false; x.scrollIntoView({block: 'center'}); }); }
});
/* Formulier: product toevoegen (met advies voor de bak, de crew kiest zelf) */
const PKF = {bak: '', handmatig: false};
function pakFormBakken() {
  const naam = (document.getElementById('bu-pak-naam') || {}).value || '';
  const adv = BU.pakAdvies(naam);
  if (!PKF.handmatig) PKF.bak = adv;
  $('#bu-pak-advies').forEach((p) => zetTekst(p, adv ? 'Advies: bak ' + adv + ' · ' + BU.binName(adv) + '. Je kunt ook een andere bak kiezen.' : naam.trim() ? 'Kies een bak.' : ''));
  $('#bu-pak-bakken').forEach((bk) => bakkies(bk, PKF.bak, (b) => { PKF.bak = b; PKF.handmatig = true; pakFormBakken(); }));
}
BU.pakForm = function (naam) {
  $('#bu-bak-f').forEach((f) => { f.hidden = true; });
  $('#bu-pak-d').forEach((d) => { d.open = true; });
  const dl = document.getElementById('bu-pak-dl');
  if (dl) dl.replaceChildren(...BU.alleProd().map((p) => mk('option', null, null, {value: p.product})));
  PKF.bak = ''; PKF.handmatig = false;
  $('#bu-pak-naam').forEach((i) => { i.value = naam || ''; });
  $('#bu-pak-fout').forEach((p) => { p.hidden = true; });
  $('#bu-pak-f').forEach((f) => { f.hidden = false; });
  pakFormBakken();
  $('#bu-pak-naam').forEach((i) => i.focus());
};
on('#bu-pak-plus', 'click', () => BU.pakForm(''));
on('#bu-pak-naam', 'input', () => { PKF.handmatig = PKF.handmatig && !!PKF.bak; pakFormBakken(); });
on('#bu-pak-annuleer', 'click', () => { $('#bu-pak-f').forEach((f) => { f.hidden = true; }); });
on('#bu-pak-ok', 'click', async () => {
  const i = document.getElementById('bu-pak-naam'); const naam = i ? i.value.trim() : '';
  const fout = naam ? (PKF.bak ? '' : 'Kies eerst een bak.') : 'Vul een product in.';
  if (fout) { $('#bu-pak-fout').forEach((p) => { p.hidden = false; zetTekst(p, fout); }); return; }
  const oud = BU.pakOpen && BU.pakLijst().find((x) => x.id === BU.pakOpen && !BU.bakken().some((r) => String(r.bak) === x.bak));
  if (oud) await BU.pakWeg(oud);
  BU.pakOpen = '';
  await BU.pakToevoegen(naam, PKF.bak);
  i.value = ''; PKF.bak = ''; PKF.handmatig = false; pakFormBakken();
  $('#bu-pak-fout').forEach((p) => { p.hidden = false; zetTekst(p, '✓ ' + naam + ' staat in de paklijst. Voeg er nog een toe of tik op Klaar.'); });
});
/* Formulier: nieuwe bak of bak aanpassen */
const BF = {bak: '', kleur: ''};
function bakKleuren() {
  $('#bu-bak-kleuren').forEach((el) => el.replaceChildren(...BAK_KLEUREN.map((k) => {
    const b = mk('button', null, null, {type: 'button', 'aria-label': 'Kleur ' + k, 'aria-pressed': String(k === BF.kleur)}); b.style.background = k;
    b.addEventListener('click', () => { BF.kleur = k; bakKleuren(); }); return b;
  })));
}
BU.bakForm = function (bak) {
  $('#bu-pak-f').forEach((f) => { f.hidden = true; });
  $('#bu-pak-d').forEach((d) => { d.open = true; });
  const r = bak ? BU.bakken().find((x) => String(x.bak) === String(bak)) : null;
  const gebruikt = new Set(BU.bakken().map((x) => x.kleur));
  BF.bak = r ? String(r.bak) : String(Math.max(0, ...BU.bakNummers()) + 1);
  BF.kleur = r ? r.kleur : (BAK_KLEUREN.find((k) => !gebruikt.has(k)) || BAK_KLEUREN[0]);
  $('#bu-bak-f-h').forEach((h) => zetTekst(h, (r ? 'Bak ' : 'Nieuwe bak ') + BF.bak + (r ? ' aanpassen' : '')));
  $('#bu-bak-naam').forEach((i) => { i.value = r ? r.naam : ''; });
  $('#bu-bak-greep').forEach((i) => { i.value = r ? r.greep || '' : ''; });
  $('#bu-bak-weg').forEach((x) => { x.hidden = !r; });
  $('#bu-bak-fout').forEach((p) => { p.hidden = true; });
  bakKleuren();
  $('#bu-bak-f').forEach((f) => { f.hidden = false; f.scrollIntoView({block: 'nearest'}); });
  $('#bu-bak-naam').forEach((i) => i.focus());
};
const bakFout = (t) => $('#bu-bak-fout').forEach((p) => { p.hidden = !t; zetTekst(p, t || ''); });
on('#bu-bak-plus', 'click', () => BU.bakForm(''));
on('#bu-bak-annuleer', 'click', () => { $('#bu-bak-f').forEach((f) => { f.hidden = true; }); });
on('#bu-bak-ok', 'click', async () => {
  const naam = ($('#bu-bak-naam')[0] || {}).value.trim(); const greep = ($('#bu-bak-greep')[0] || {}).value.trim();
  if (!naam) { bakFout('Geef de bak een naam.'); return; }
  const ok = await BU.save('data/crew/instellingen/bak-' + BF.bak, {naam, kleur: BF.kleur, greep});
  if (!ok) { bakFout('Opslaan mislukt. Probeer het nog eens.'); return; }
  BAKKLEUR[BF.bak] = BF.kleur;
  $('#bu-bak-f').forEach((f) => { f.hidden = true; });
  redrawAll(); dash.draw('bakken');
});
on('#bu-bak-weg', 'click', async () => {
  const b = BF.bak;
  if (BU.voorraad(b).length) { bakFout('Er zit nog voorraad in deze bak. Zet de aantallen eerst op 0.'); return; }
  const r = BU.bakken().find((x) => String(x.bak) === b);
  const ok = r && r.eigen ? await BU.del('data/crew/instellingen/bak-' + b) : await BU.save('data/crew/instellingen/bak-' + b, {weg: true});
  if (!ok) { bakFout('Weghalen mislukt. Probeer het nog eens.'); return; }
  $('#bu-bak-f').forEach((f) => { f.hidden = true; });
  redrawAll(); dash.draw('bakken');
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
on('#bu-schat-save', 'click', async () => {
  const i = $('#bu-schat-in')[0]; if (!i) return;
  const m = parseInt(i.value, 10); const goed = m >= 20 && m <= 59;
  $('#bu-schat-bad').forEach((p) => { p.hidden = goed; });
  if (!goed) return;
  const ok = await BU.save('data/crew/instellingen/rondetijd', {min: m});
  $('#bu-schat-ok').forEach((p) => { p.hidden = !ok; });
  clearTimeout(BU.schatT); BU.schatT = setTimeout(() => $('#bu-schat-ok').forEach((p) => { p.hidden = true; }), 3000);
});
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
  const ok = await BU.save('data/crew/instellingen/' + id, row);
  /* Meteen in het archief (ook als hij er eerder uit verwijderd was: dit is een nieuw einde) */
  await BU.archiveer(true);
  return ok;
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
const PER_WEDSTRIJD = [['log', 'data/crew/log'], ['protocol', 'data/crew/protocol'], ['keuzes', 'data/crew/keuze'], ['cafeine', 'data/crew/cafeine'], ['slaap', 'data/crew/slaap'], ['medicijn', 'data/crew/medicijn']];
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
  /* De oude wedstrijd eerst in het archief (niet als die daar bewust uit verwijderd is) */
  await BU.archiveer();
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
  /* Het doel blijft het huidige basisdoel; aanpassen doe je bij Meer › Wedstrijd */
  const dl = {doel: BU.doelBasis()};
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
on('#bu-test-alarm', 'click', () => { try { localStorage.setItem('bu-alarm-getest', String(Date.now())); } catch (e) {} });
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
  /* Archief hoort bij Rondes (knop bovenin), dus dan licht Rondes op */
  const nav = id === 'tab-archief' ? 'tab-log' : id;
  $('.bu-tab').forEach((t) => { const on = t.dataset.tab === nav; t.classList.toggle('on', on); if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); });
  $('.bu-page').forEach((s) => { s.hidden = s.id !== id; });
  $('#bu').forEach((b) => { b.dataset.tab = id; });
  dash.setLink(id);
  if (id === 'tab-meer') vulInstellingen();
  if (id === 'tab-log') tekenGrafieken();
  if (id === 'tab-archief') dash.draw('archief');
}
on('.bu-tab', 'click', (e) => { openTab(e.currentTarget.dataset.tab); window.scrollTo({top: 0}); });
on('[data-rseg]', 'click', (e) => { if (e.currentTarget.dataset.rseg === 'tab-archief') BU.archOpen = null; openTab(e.currentTarget.dataset.rseg); window.scrollTo({top: 0}); });
/* Voeding: segmenten Producten (data-seg zoeken) | Bakken | Planning (data-seg schema) */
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
  $('#bu-schat-in').forEach((i) => { if (document.activeElement !== i) i.value = String(BU.schatRondetijd()); });
  soundUi();
}
/* Knop of link naar een blok elders: data-goto="id" */
BU.naarBlok = function (id) {
  const t = document.getElementById(id); if (!t) return;
  const page = t.closest('.bu-page'); if (page) openTab(page.id);
  const seg = t.closest('.bu-segp'); if (seg) openSeg(seg.dataset.segp);
  if (t.tagName === 'DETAILS') t.open = true;
  if (t.classList.contains('bu-ingeklapt') || t.closest('.bu-ingeklapt')) klapOpen(t.closest('.bu-ingeklapt') || t);
  t.scrollIntoView({block: 'start'});
};
BU.naarMeer = BU.naarBlok;
/* Meer: onderwerpen in- en uitklappen. Welke dicht zijn blijft op dit toestel (localStorage 'bu-meer-dicht'). */
const KLAP_KEY = 'bu-meer-dicht';
function klapDicht() { try { return new Set(JSON.parse(localStorage.getItem(KLAP_KEY) || '[]')); } catch (e) { return new Set(); } }
function klapZet(knop, open) {
  knop.setAttribute('aria-expanded', open ? 'true' : 'false');
  for (let el = knop.closest('.bu-meer-kop').nextElementSibling; el && !el.classList.contains('bu-meer-kop'); el = el.nextElementSibling) el.classList.toggle('bu-ingeklapt', !open);
}
function klapBewaar() {
  const dicht = [...$('.bu-klap[aria-expanded="false"]')].map((k) => k.dataset.klap);
  try { localStorage.setItem(KLAP_KEY, JSON.stringify(dicht)); } catch (e) {}
}
/* Open het onderwerp waar een kaart in zit (voor links naar een kaart in een dichtgeklapt onderwerp) */
function klapOpen(kaart) {
  let el = kaart; while (el && !el.classList.contains('bu-meer-kop')) el = el.previousElementSibling;
  const knop = el && el.querySelector('.bu-klap'); if (knop) { klapZet(knop, true); klapBewaar(); }
}
{ const dicht = klapDicht(); $('.bu-klap').forEach((k) => klapZet(k, !dicht.has(k.dataset.klap))); }
on('.bu-klap', 'click', (e) => { const k = e.currentTarget; klapZet(k, k.getAttribute('aria-expanded') !== 'true'); klapBewaar(); });
on('[data-goto]', 'click', (e) => BU.naarBlok(e.currentTarget.dataset.goto));
/* Een melding in de kop: naar Nu */
on('.bu-top .bu-alert', 'click', () => { openTab('tab-nu'); window.scrollTo({top: 0, behavior: 'smooth'}); });
on('#bu-simbar', 'click', () => BU.naarBlok('bu-test'));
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
  $('#sim-6').forEach((b) => { b.disabled = !!BU.sim && BU.logRows().some((r) => +r.ronde <= 6 && r.test); });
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
/* Speel 6 rondes na: testrijen met wisselende waarden (rondetijd loopt op, maag en energie zakken weg),
   zodat Bijsturen, Rondes en het archief iets laten zien. Klok naar het begin van ronde 7. */
on('#sim-6', 'click', async () => {
  $('#sim-ronde').forEach((i) => { i.value = '7'; });
  simNaar(1);
  const W = {maag: [3, 3, 3, 2, 2, 1], energie: [3, 3, 2, 2, 2, 1], slaperig: [1, 1, 1, 2, 2, 3], plas: ['1', '1', '0', '1', '0', '0'],
    plasKleur: ['lichtgeel', 'lichtgeel', '', 'geel', '', ''], misselijk: ['nee', 'nee', 'nee', 'beetje', 'beetje', 'erg'], temp: ['goed', 'goed', 'koud', 'koud', 'goed', 'goed'],
    op: ['✓', '✓', '✓', '½', '½', '✗']};
  for (let r = 1; r <= 6; r++) {
    const i = r - 1, sec = 47 * 60 + 30 + r * 45;
    const items = BU.plan(r).items.map((it) => Object.assign({}, it, {op: W.op[i]}));
    await BU.save('data/crew/log/r' + pad(r, 3), {ronde: r, rondetijd: mmss(sec * 1000), lijst: JSON.stringify(items), cafeine: 0,
      plas: W.plas[i], plasKleur: W.plasKleur[i], poep: r === 3 ? '1' : '0', poepSoort: r === 3 ? 'normaal' : '', maag: W.maag[i], energie: W.energie[i], slaperig: W.slaperig[i],
      misselijk: W.misselijk[i], kramp: 'nee', temp: W.temp[i], dorst: 'nee', helder: 'ja', wegzakken: 'nee', pijn: '', voeten: '', opmerking: '', opgeslagen: new Date().toISOString()});
    await BU.save('data/crew/protocol/r' + pad(r, 3), {ronde: r, stappen: [0, 3, 4], binnen: new Date(BU.roundStart(r).getTime() + sec * 1000).toISOString()});
  }
  BU.formLoaded = false; redrawAll(); BU.loadRound(7);
});
on('#sim-stop', 'click', async () => {
  /* Eerst vensters dicht zonder nog iets op te slaan (een openstaande wijziging zou anders als echte rij blijven staan) */
  clearTimeout(saveT); saveT = null;
  BU.ovStack.slice().forEach((id) => BU.closeOv(id));
  /* De simulatie eerst in het archief */
  await BU.archiveer(); BU.simArchId = null;
  for (const [id, path] of [['log', 'data/crew/log'], ['protocol', 'data/crew/protocol'], ['cafeine', 'data/crew/cafeine'], ['keuzes', 'data/crew/keuze'], ['slaap', 'data/crew/slaap'], ['medicijn', 'data/crew/medicijn']]) {
    const d = dash.data(id); if (d.status !== 'ok') continue;
    for (const r of d.data) if (r.test) await BU.del(path + '/' + r.id);
  }
  /* Voorraad: alleen de wijzigingen uit de test (logboek), zodat de echte voorraad terug is */
  for (const r of rijen('voorraad').slice()) if (r.test && String(r.id).charAt(0) === 'm') await BU.del('data/crew/voorraad/' + r.id);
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
/* Extra cafeïne: zit er al cafeïne in het plan van de volgende ronde, dan eerst zeggen dat die vanzelf meetelt */
function cafPlanMelding() {
  const nx = BU.cur() + 1; const caf = BU.planTotaal(BU.plan(nx).items).caf;
  const gegeven = BU.afboek && BU.afboek.n === nx;
  $('#bu-caf-plan').forEach((p) => { p.hidden = !(caf > 0); if (caf > 0) zetTekst(p, 'In het plan van ronde ' + nx + ' zit al ' + caf + ' mg cafeïne. ' + (gegeven ? 'Die is al geteld bij Eten en drinken gegeven.' : 'Die telt vanzelf bij Eten en drinken gegeven.') + ' Bevestig hier alleen wat je extra geeft.'); });
}
on('#bu-caf-add', 'click', () => {
  if (BU.cur() < 1) return;
  cafPlanMelding();
  const over = !!BU.cafOver(BU.cur(), BU.now(), 100);
  $('#bu-caf-vroeg').forEach((p) => { p.hidden = !over; });
  $('#bu-caf-ok').forEach((b) => { b.hidden = false; });
  clearTimeout(BU.cafT); BU.cafT = setTimeout(() => $('#bu-caf-ok').forEach((b) => { b.hidden = true; }), 8000);
});
on('#bu-caf-ok', 'click', async () => {
  $('#bu-caf-ok').forEach((b) => { b.hidden = true; });
  const n = BU.cur(); if (n < 1) return;
  await BU.add('data/crew/cafeine', {ronde: n, mg: 100, wat: 'gel', tijd: new Date(BU.now()).toISOString()});
});
on('#bu-cola-add', 'click', () => {
  if (BU.cur() < 1) return;
  cafPlanMelding();
  const over = !!BU.cafOver(BU.cur(), BU.now(), 50);
  $('#bu-caf-vroeg').forEach((p) => { p.hidden = !over; });
  $('#bu-cola-ok').forEach((b) => { b.hidden = false; });
  clearTimeout(BU.colaT); BU.colaT = setTimeout(() => $('#bu-cola-ok').forEach((b) => { b.hidden = true; }), 8000);
});
on('#bu-cola-ok', 'click', async () => {
  $('#bu-cola-ok').forEach((b) => { b.hidden = true; });
  const n = BU.cur(); if (n < 1) return;
  await BU.add('data/crew/cafeine', {ronde: n, mg: 50, wat: 'cola', tijd: new Date(BU.now()).toISOString()});
});
on('#bu-caf-undo', 'click', async () => {
  const g = dash.data('cafeine'); if (g.status !== 'ok') return;
  const e = BU.etmaal(Math.max(BU.cur(), 1));
  const rows = g.data.filter((r) => BU.etmaal(+r.ronde || 0) === e).sort((a, b) => String(a.tijd).localeCompare(String(b.tijd)));
  const last = rows[rows.length - 1]; if (last) await BU.del('data/crew/cafeine/' + last.id);
});

/* Pijnstiller geven: eerst de waarschuwingen tonen, dan bevestigen (8 s), net als cafeïne */
BU.medKeuze = null;
document.addEventListener('click', (ev) => {
  const b = ev.target.closest && ev.target.closest('[data-med]'); if (!b) return;
  if (BU.cur() < 1) return;
  const middel = b.dataset.med, mg = +b.dataset.mg; if (!MED[middel] || !mg) return;
  BU.medKeuze = {middel, mg};
  const msgs = BU.medOver(middel, mg, BU.now());
  const delen = [];
  if (msgs.length) delen.push('Let op: dit is ' + msgs.join(', en ') + '.');
  if (middel === 'ibuprofen') { delen.push(IBU_WAARSCHUWING); const z = medPlasZorg(); if (z) delen.push(z + ' Dan geen ibuprofen.'); }
  delen.push('Alleen na overleg met de crewbaas.');
  $('#bu-med-warn').forEach((p) => { p.textContent = delen.join(' '); p.hidden = false; });
  $('#bu-med-ok').forEach((x) => { x.textContent = 'Overleg gedaan: bevestig ' + mg + ' mg ' + middel; x.hidden = false; });
  clearTimeout(BU.medT); BU.medT = setTimeout(() => { BU.medKeuze = null; $('#bu-med-ok, #bu-med-warn').forEach((x) => { x.hidden = true; }); }, 8000);
});
on('#bu-med-ok', 'click', async () => {
  const k = BU.medKeuze; BU.medKeuze = null; clearTimeout(BU.medT);
  $('#bu-med-ok, #bu-med-warn').forEach((x) => { x.hidden = true; });
  const n = BU.cur(); if (!k || n < 1) return;
  await BU.add('data/crew/medicijn', {ronde: n, middel: k.middel, mg: k.mg, tijd: new Date(BU.now()).toISOString()});
});
on('#bu-med-undo', 'click', async () => {
  const last = BU.medRows().slice(-1)[0]; if (last) await BU.del('data/crew/medicijn/' + last.id);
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
  for (const k of ['fles', 'greep', 'greepWaar', 'plas', 'poep', 'maag', 'energie', 'slaperig', 'misselijk', 'kramp', 'temp', 'dorst', 'helder', 'wegzakken']) form.querySelectorAll('input[name="' + k + '"]').forEach((i) => { i.checked = r[k] != null && String(r[k]) === i.value; });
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
    maag: num('maag'), energie: num('energie'), slaperig: num('slaperig'), misselijk: txt('misselijk'), kramp: txt('kramp'), temp: txt('temp'), dorst: txt('dorst'), helder: txt('helder'), wegzakken: txt('wegzakken'), pijn: txt('pijn'), voeten: txt('voeten'), opmerking: txt('opmerking'), opgeslagen: new Date().toISOString()};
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
  const cols = ['ronde', 'rondetijd', 'binnen', 'binnenAangepast', 'aanpasReden', 'fles', 'greepWat', 'greepWaar', 'greep', 'flesWat', 'lijst', 'cafeine', 'plas', 'plasKleur', 'poep', 'poepSoort', 'maag', 'energie', 'slaperig', 'misselijk', 'kramp', 'temp', 'dorst', 'helder', 'wegzakken', 'pijn', 'voeten', 'opmerking', 'opgeslagen'];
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
on('#zk-q', 'input', (e) => { BU.zoek.q = e.currentTarget.value.trim(); dash.draw('zoeker'); });
on('#zk-bak', 'change', (e) => { BU.zoek.bak = e.currentTarget.value; dash.draw('zoeker'); });
on('#zk-gescand', 'change', (e) => { BU.zoek.gescand = e.currentTarget.checked; dash.draw('zoeker'); });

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
  const pr = dash.data('producten'); let vast = pr.status === 'ok' ? pr.data : [];
  const namen = new Set(vast.map((p) => zoekNorm(p.product)));
  /* Aanvulling op een vast product (kcal uit een scan) */
  const aanv = {}; for (const e of rijen('eigenproducten')) if (e.product && namen.has(zoekNorm(e.product)) && !leeg(e.kcal)) aanv[zoekNorm(e.product)] = +e.kcal;
  if (Object.keys(aanv).length) vast = vast.map((p) => (aanv[zoekNorm(p.product)] != null && leeg(p.kcal) ? Object.assign({}, p, {kcal: aanv[zoekNorm(p.product)]}) : p));
  const eigen = rijen('eigenproducten').filter((e) => e.product && !e.aanvulling && !namen.has(zoekNorm(e.product)))
    .map((e) => ({product: String(e.product), bak: String(e.bak || ''), portie: e.portie || '', kh: leeg(e.kh) ? null : +e.kh, na: leeg(e.na) ? null : +e.na, kcal: leeg(e.kcal) ? null : +e.kcal, perGreep: 1, eigen: true, id: e.id, code: e.code || ''}));
  /* De paklijst bepaalt in welke bak een product zit */
  const pak = {}; for (const it of BU.pakLijst()) { pak[zoekNorm(it.product || it.naam)] = it.bak; }
  return vast.concat(eigen).map((p) => { const b = pak[zoekNorm(p.product)]; return b && b !== String(p.bak) ? Object.assign({}, p, {bak: b}) : p; });
};
BU.prodInfo = (naam) => BU.alleProd().find((p) => p.product === naam) || null;
/* "1 gel (51 g): 30 g KH · 0 mg Na" (q = aantal porties per greep) */
/* kcal per portie: het getal van de verpakking (kcal), anders geschat uit koolhydraten (4 per g), eiwit (4) en vet (9).
   {kcal, schat}; null als er niets bekend is. */
BU.kcal = function (p) {
  if (!p) return null;
  if (!leeg(p.kcal) && isFinite(+p.kcal)) return {kcal: +p.kcal, schat: false};
  if (leeg(p.kh)) return null;
  return {kcal: 4 * +p.kh + 4 * (+p.eiwit || 0) + 9 * (+p.vet || 0), schat: true};
};
const kcalTekst = (k, q) => (k && k.kcal > 0 ? (k.schat ? '≈' : '') + Math.round(k.kcal * (q || 1)) + ' kcal' : '');
BU.khna = function (p, q) {
  q = q || 1;
  const d = [leeg(p.kh) ? '' : getal(+p.kh * q) + ' g koolhydraten', leeg(p.na) ? '' : Math.round(+p.na * q) + ' mg natrium', kcalTekst(BU.kcal(p), q)].filter(Boolean);
  return d.length ? d.join(' · ') : '';
};
BU.prodRegel = function (p) {
  if (!p) return '';
  const kn = BU.khna(p);
  if (!kn) return p.portie || (p.eigen ? 'koolhydraten en natrium onbekend' : '');
  return (p.portie ? p.portie + ': ' : '') + kn;
};
/* Voorraad (in porties: de portie van het product, zoals in de planning: 1 gel, 1 Mars mini, 15 g jam).
   Twee soorten rijen in data/crew/voorraad:
   - b<bak>-<slug> {bak, product, aantal}: de stand van voor het logboek (oudere versies). Telt als beginwaarde.
   - m<tijd><toeval> {bak, product, d, soort, tijd, ronde}: één wijziging (logboek). d = plus of min in porties;
     soort = 'in' (inpakken of bijvullen), 'uit' (weggooien of kapot), 'gegeven' (Eten en drinken gegeven),
     'correctie' (aantal getypt of met min en plus), 'verplaats' (naar een andere bak).
   Nu = beginwaarde + alle wijzigingen. Elke wijziging is een eigen rij, dus twee telefoons die tegelijk tikken
   tellen allebei mee (crew delen wint per rij). Ongedaan maken = die rij weghalen. */
const vrId = (bak, product) => 'b' + bak + '-' + slug(product);
const VR = {bron: null, stand: null};
function vrStand() {
  const rows = rijen('voorraad');
  if (VR.bron === rows && VR.stand) return VR.stand;
  const st = new Map();
  for (const r of rows) {
    if (!r || !r.product || r.bak == null) continue;
    const isM = String(r.id).charAt(0) === 'm';
    const d = isM ? (+r.d || 0) : (+r.aantal || 0);
    if (!d) continue;
    const k = String(r.bak) + '|' + r.product;
    st.set(k, (st.get(k) || 0) + d);
  }
  VR.bron = rows; VR.stand = st;
  return st;
}
/* Rijen zoals vroeger: [{id, bak, product, aantal}] met aantal > 0 */
function vrRijen() {
  const uit = [];
  for (const [k, a] of vrStand()) { if (a <= 0) continue; const i = k.indexOf('|'); const bak = k.slice(0, i), product = k.slice(i + 1); uit.push({id: vrId(bak, product), bak, product, aantal: Math.round(a * 100) / 100}); }
  return uit;
}
BU.voorraad = (bak) => vrRijen().filter((r) => bak == null || String(r.bak) === String(bak)).sort((a, b) => String(a.product).localeCompare(String(b.product), 'nl'));
BU.voorraadVan = (product) => vrRijen().filter((r) => r.product === product);
BU.voorraadAan = () => vrRijen().length > 0;
BU.aantalIn = (bak, product) => Math.max(0, vrStand().get(String(bak) + '|' + product) || 0);
/* Eén wijziging bewaren; geeft {path, voor: null} terug (voor ongedaan maken) of null als opslaan mislukte */
BU.muteer = async function (bak, product, d, soort) {
  d = Math.round(d * 100) / 100; if (!d) return {path: '', voor: null};
  const path = 'data/crew/voorraad/m' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const t = new Date(BU.now());
  const row = {bak: String(bak), product, d, soort: soort || (d > 0 ? 'in' : 'uit'), tijd: t.toISOString()};
  const n = BU.cur(t.getTime()); if (n >= 1) row.ronde = n;
  const ok = await BU.save(path, row);
  return ok ? {path, voor: null} : null;
};
/* Aantal zetten (schrijft het verschil als wijziging); geeft {path, voor} of null */
BU.zetAantal = function (bak, product, aantal, soort) {
  aantal = Math.max(0, Math.round(aantal * 100) / 100);
  const d = aantal - BU.aantalIn(bak, product);
  return BU.muteer(bak, product, d, soort || 'correctie');
};
/* Verloop van een product (alle bakken samen) in deze wedstrijd:
   {begin, gegeven, bijgevuld, weg, nu}. begin = stand bij de start; daarna telt elke wijziging per soort. */
BU.vrVerloop = function (product) {
  const st = BU.start().getTime(); const e = BU.einde(); const eind = e ? e.t : Infinity;
  const v = {begin: 0, gegeven: 0, bijgevuld: 0, weg: 0, nu: 0};
  for (const r of rijen('voorraad')) {
    if (!r || r.product !== product) continue;
    const isM = String(r.id).charAt(0) === 'm';
    const d = isM ? (+r.d || 0) : (+r.aantal || 0);
    if (!d) continue;
    v.nu += d;
    const t = isM ? new Date(r.tijd).getTime() : NaN;
    if (!isM || !(t >= st) || t > eind) { if (!(t > eind)) v.begin += d; continue; }
    if (r.soort === 'gegeven') v.gegeven -= d;
    else if (r.soort === 'verplaats') continue;
    else if (d > 0) v.bijgevuld += d;
    else v.weg -= d;
  }
  for (const k of Object.keys(v)) v[k] = Math.max(0, Math.round(v[k] * 100) / 100);
  return v;
};
/* Is de wedstrijd (of simulatie) bezig of voorbij, zodat begin, gegeven en bijgevuld iets zeggen? */
BU.vrInWedstrijd = () => !BU.geen() && BU.now() >= BU.start().getTime();
/* Recent gegeven (laatste 15 min) van dit product: dan niet ook nog uitscannen */
BU.netGegeven = function (product) {
  const grens = BU.now() - 15 * 60000;
  return rijen('voorraad').some((r) => r.product === product && r.soort === 'gegeven' && new Date(r.tijd).getTime() >= grens);
};
BU.terugzetten = async function (stappen) {
  let ok = true;
  for (const s of (stappen || []).slice().reverse()) if (!(await BU.restore(s.path, s.voor))) ok = false;
  return ok;
};
/* Verpakking per streepjescode: {code, product, porties, verpakking} (zak, doos, pot …). De grootste telt voor de weergave. */
const MEERV = {zak: 'zakken', doos: 'dozen', pot: 'potten', fles: 'flessen', pak: 'pakken', tube: 'tubes', rol: 'rollen', blik: 'blikken', bus: 'bussen', verpakking: 'verpakkingen'};
BU.VERPAKKINGEN = ['zak', 'doos', 'pak', 'pot', 'fles', 'tube', 'verpakking'];
BU.verpakking = function (product) {
  let best = null;
  for (const r of rijen('barcodes')) if (r.product === product && +r.porties > 1 && (!best || +r.porties > best.per)) best = {per: +r.porties, naam: r.verpakking || 'verpakking'};
  return best;
};
const vpNaam = (v, z) => (z === 1 ? v.naam : (MEERV[v.naam] || v.naam));
/* "2 zakken en 4 los" ('' als er geen verpakking met meer porties bekend is) */
BU.pakTekst = function (product, n) {
  const v = BU.verpakking(product); if (!v || !(n > 0)) return '';
  const z = Math.floor(n / v.per), los = Math.round((n - z * v.per) * 10) / 10;
  return [z ? z + ' ' + vpNaam(v, z) : '', los ? getal(los) + ' los' : ''].filter(Boolean).join(' en ');
};
function bakNaam(bak) { return 'bak ' + bak + (BU.binName(bak) ? ' · ' + BU.binName(bak) : ''); }
/* Begin, gegeven en bijgevuld in deze wedstrijd (alle bakken samen) */
BU.verloopTekst = function (product) {
  if (!BU.vrInWedstrijd()) return '';
  const v = BU.vrVerloop(product);
  return ['begin ' + getal(v.begin), v.gegeven ? 'gegeven ' + getal(v.gegeven) : '', v.bijgevuld ? 'bijgevuld ' + getal(v.bijgevuld) : '', v.weg ? 'weg ' + getal(v.weg) : ''].filter(Boolean).join(' · ');
};
/* Regel in een voorraadlijst: naam, verpakking, begin/gegeven, en min, aantal (tik om te typen) en plus */
function vrItem(r) {
  const p = BU.prodInfo(r.product);
  const it = mk('div', 'bu-vri');
  const t = mk('div', 'bu-vri-t'); t.append(mk('b', null, r.product));
  const pt = BU.pakTekst(r.product, +r.aantal); if (pt) t.append(mk('small', 'bu-vri-pak', pt));
  const vl = BU.verloopTekst(r.product); if (vl) t.append(mk('small', null, vl + (BU.voorraadVan(r.product).length > 1 ? ' (alle bakken)' : '')));
  const info = BU.prodRegel(p); if (info) t.append(mk('small', null, (p && p.portie ? 'per portie ' : '') + info));
  if (p && p.eigen) {
    const e = mk('button', 'bu-linkbtn', 'Eigen product · aanpassen', {type: 'button'});
    e.addEventListener('click', () => BU.pfOpen({edit: p}));
    t.append(e);
  }
  it.append(t, vrStepper(r.bak, r.product));
  return it;
}
/* Min, aantal en plus; tik op het aantal om het te typen. Bij een verpakking ook per hele verpakking. */
function vrStepper(bak, product) {
  const n = BU.aantalIn(bak, product); const v = BU.verpakking(product);
  const w = mk('div', 'bu-vr-stap');
  const st = mk('div', 'bu-step');
  const min = mk('button', null, '−', {type: 'button', 'aria-label': 'Eén ' + product + ' eruit'});
  const plus = mk('button', null, '+', {type: 'button', 'aria-label': 'Eén ' + product + ' erbij'});
  min.addEventListener('click', () => BU.muteer(bak, product, -Math.min(1, BU.aantalIn(bak, product)), 'correctie'));
  plus.addEventListener('click', () => BU.muteer(bak, product, 1, 'correctie'));
  const out = mk('button', 'bu-vr-n', getal(n), {type: 'button', 'aria-label': 'Aantal ' + product + ': ' + getal(n) + '. Tik om te typen'});
  out.addEventListener('click', () => {
    const inp = mk('input', 'bu-in bu-vr-in', null, {type: 'number', min: '0', step: '1', inputmode: 'numeric', 'aria-label': 'Aantal ' + product});
    inp.value = String(BU.aantalIn(bak, product));
    let klaar = false;
    const ok = async () => { if (klaar) return; klaar = true; const x = parseFloat(String(inp.value).replace(',', '.')); if (isFinite(x) && x >= 0 && x !== BU.aantalIn(bak, product)) await BU.zetAantal(bak, product, x, 'correctie'); else dash.draw('bakken'); dash.draw('scan-inhoud'); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
    inp.addEventListener('blur', ok);
    out.replaceWith(inp); inp.focus(); try { inp.select(); } catch (e) {}
  });
  st.append(min, out, plus);
  w.append(st);
  if (v) {
    const pk = mk('div', 'bu-vr-pk');
    const pm = mk('button', 'bu-btn ghost sm', '− ' + v.naam, {type: 'button', 'aria-label': 'Eén ' + v.naam + ' (' + v.per + ') eruit'});
    pm.addEventListener('click', () => BU.muteer(bak, product, -Math.min(v.per, BU.aantalIn(bak, product)), 'correctie'));
    const pp = mk('button', 'bu-btn ghost sm', '+ ' + v.naam, {type: 'button', 'aria-label': 'Eén ' + v.naam + ' (' + v.per + ') erbij'});
    pp.addEventListener('click', () => BU.muteer(bak, product, v.per, 'correctie'));
    pk.append(pm, pp); w.append(pk);
  }
  return w;
}
BU.vrLijst = function (bak) {
  const vr = BU.voorraad(bak);
  if (!vr.length) return [mk('p', 'bu-vr-leeg', 'Nog niets in deze bak.')];
  return vr.map(vrItem);
};
/* Rij met gekleurde bakknoppen (alle bakken, ook zelf gemaakte); advies krijgt een sterretje */
function bakkies(el, gekozen, opKlik, advies) {
  const lijst = BU.bakken();
  el.replaceChildren(...lijst.map((r) => {
    const adv = advies && String(r.bak) === String(advies);
    const k = mk('button', adv ? 'adv' : null, String(r.bak) + (adv ? '★' : ''), {type: 'button', 'aria-pressed': String(String(r.bak) === String(gekozen)), 'aria-label': 'Bak ' + r.bak + ' ' + r.naam + (adv ? ', advies' : '')});
    k.style.background = r.kleur || '#64748b';
    k.addEventListener('click', () => opKlik(String(r.bak)));
    return k;
  }));
}
/* ---------- Bak kiezen bij scannen ----------
   Volgorde: de bak die bij deze streepjescode is onthouden, de bak waar het product al het meest in zit,
   de bak van het product (productenlijst of eerder gekozen), en anders een advies op trefwoord.
   zeker = de app weet het (gaat er meteen in); anders kiest de crew (met advies). */
const bakBestaat = (b) => !!b && BU.bakken().some((r) => String(r.bak) === String(b));
BU.bakAdvies = function (p, code) {
  const bc = code ? rijen('barcodes').find((r) => (r.id === code || r.code === code) && r.bak) : null;
  if (bc && bakBestaat(bc.bak)) return {bak: String(bc.bak), zeker: true};
  const vr = BU.voorraadVan(p.product).sort((a, b) => b.aantal - a.aantal);
  if (vr.length && bakBestaat(vr[0].bak)) return {bak: String(vr[0].bak), zeker: true};
  if (p.bak && bakBestaat(p.bak)) return {bak: String(p.bak), zeker: true};
  const a = BU.pakAdvies(p.product);
  return {bak: a, zeker: false};
};
/* Onthouden: bij de streepjescode en in de bakindeling (dan geldt die bak ook in de rest van de app) */
async function onthoudBak(p, bak, code) {
  if (code) { const r = rijen('barcodes').find((x) => x.id === code || x.code === code); if (r && String(r.bak || '') !== String(bak)) { const row = schoon(r); row.bak = String(bak); await BU.restore('data/crew/barcode/' + code, row); } }
  if (String(p.bak || '') !== String(bak)) await BU.pakToevoegen(p.product, bak);
}

/* ---------- Scanner ----------
   Eerst scannen, dan de bak: een bekend product gaat meteen naar zijn bak (met "Andere bak"),
   bij een nieuw product kies je de bak (met advies). SC.vast = bak als je via "Scan in deze bak" begint.
   SC.bak = de bak van de laatste scan (die staat onderaan). */
const SC = BU.scan = {mode: 'in', bak: '', vast: '', gen: 0, stream: null, det: null, timer: null, laatst: {code: '', t: 0}, kiezen: false, stappen: null, wig: '', wigT: 0, code: ''};
const scEl = (id) => document.getElementById(id);
function scStatus(t) { const s = scEl('bu-scan-status'); if (s) zetTekst(s, t); }
function scBakUi() {
  const sheet = scEl('bu-scan'); if (!sheet) return;
  sheet.dataset.mode = SC.mode;
  $('#bu-scan [data-scanmode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scanmode === SC.mode)));
  const bn = scEl('bu-scan-baknaam');
  if (bn) {
    if (SC.vast) {
      const vrij = mk('button', 'bu-linkbtn', 'Zelf kiezen', {type: 'button'});
      vrij.addEventListener('click', () => { SC.vast = ''; scBakUi(); });
      bn.replaceChildren(chip(SC.vast), tn(' Alles gaat naar ' + (BU.binName(SC.vast) || 'bak ' + SC.vast) + '. '), vrij);
    } else zetTekst(bn, SC.mode === 'in' ? 'Scan een product. De app kiest de bak; je kunt hem altijd wijzigen.' : 'Alleen voor weggooien of kapot. Wat je geeft, gaat al vanzelf van de voorraad af.');
  }
  const h = scEl('bu-scan-inh-h'); const lb = SC.bak || SC.vast;
  if (h) { h.hidden = !lb; zetTekst(h, lb ? 'In bak ' + lb + (BU.binName(lb) ? ' · ' + BU.binName(lb) : '') : ''); }
  dash.draw('scan-inhoud');
  if (!SC.kiezen && SC.stream) scStatus(SC.mode === 'in' ? 'Houd de streepjescode in het kader' : 'Uitboeken: houd de streepjescode in het kader');
}
dash.draw('scan-inhoud', (el) => { const lb = SC.bak || SC.vast; el.replaceChildren(...(lb ? BU.vrLijst(lb) : [])); });
/* bak: via "Scan in deze bak"; opts.zonder: meteen "Zonder streepjescode" openen (opts.product, opts.bak) */
BU.scanOpen = function (bak, mode, opts) {
  SC.vast = bak ? String(bak) : ''; SC.bak = SC.vast;
  SC.mode = mode || 'in'; SC.kiezen = false; SC.stappen = null; SC.code = '';
  const sheet = scEl('bu-scan'); if (!sheet) return;
  sheet.classList.remove('kiezen');
  scEl('bu-scan-res').replaceChildren(); scEl('bu-scan-res').className = 'bu-scan-res';
  BU.openOv('bu-scan');
  if (BU.audioOn) BU.audioOn();
  scBakUi();
  if (opts && opts.zonder) BU.zonderScan(opts);
  scanStart();
};
on('#bu-scan-open', 'click', () => BU.scanOpen());
on('#bu-zonder-open', 'click', () => BU.scanOpen('', 'in', {zonder: true}));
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
  kcalUitScan(code, p, null);
  return doeActie(p);
};
/* kcal van de verpakking overnemen (Open Food Facts) voor een product zonder eigen kcal.
   Per portie als OFF dat heeft; per 100 g of 100 ml omgerekend met de portie van het product ("50 g", "250 ml").
   Opslag: een vast product krijgt een aanvulling in data/crew/eigenproduct/<slug> {product, kcal, aanvulling: true};
   een eigen product krijgt kcal in zijn eigen rij. Eén keer per code per sessie. */
SC.kcalGezocht = SC.kcalGezocht || {};
BU.kcalPortie = function (off, p) {
  if (!off || off.kcal == null) return null;
  if (off.basis === 'per portie') return off.kcal;
  const m = /(\d+(?:[.,]\d+)?)\s*(g|ml)\b/i.exec(String(p && p.portie || ''));
  return m ? Math.round(off.kcal * parseFloat(m[1].replace(',', '.')) / 100) : null;
};
async function kcalUitScan(code, p, off) {
  if (!p || p.drank || (!leeg(p.kcal) && isFinite(+p.kcal))) return false;
  if (!off) {
    if (SC.kcalGezocht[code] || navigator.onLine === false || !/^\d{8,14}$/.test(code)) return false;
    SC.kcalGezocht[code] = true; off = await offZoek(code);
  }
  const kc = BU.kcalPortie(off, p); if (kc == null) return false;
  if (p.eigen && p.id) {
    const e = rijen('eigenproducten').find((x) => x.id === p.id); if (!e) return false;
    const row = Object.assign({}, e, {kcal: kc}); delete row.id;
    return BU.restore('data/crew/eigenproduct/' + p.id, row);
  }
  return BU.restore('data/crew/eigenproduct/' + slug(p.product), {product: p.product, kcal: kc, aanvulling: true, code, gewijzigd: new Date().toISOString()});
}
BU.kcalUitScan = kcalUitScan;
/* Porties per verpakking (per streepjescode): een pot jam van 450 g = 30 porties van 15 g. Zonder waarde: 1. */
BU.portiesPer = function (code) { const m = code ? rijen('barcodes').find((r) => r.id === code || r.code === code) : null; return m && +m.porties > 0 ? +m.porties : 1; };
const portieGram = (p) => { const m = /^(\d+(?:[.,]\d+)?)\s*g\b/.exec(String(p && p.portie || '')); return m ? +m[1].replace(',', '.') : 0; };
/* Vraag het bij beleg altijd; bij de rest via "Meer porties per verpakking?" */
function portiesVraag(p, bak, code, open) {
  const w = mk('div', 'bu-porties');
  const per = BU.portiesPer(code); const g = portieGram(p);
  const bc = rijen('barcodes').find((r) => r.id === code || r.code === code) || {};
  if (!open) {
    w.append(knop(per > 1 ? 'Eén ' + (bc.verpakking || 'verpakking') + ' = ' + per + ' porties · aantal of gewicht aanpassen' : 'Aantal of gewicht aanpassen (zak, doos, pot)', 'ghost', () => w.replaceWith(portiesVraag(p, bak, code, true))));
    return w;
  }
  let vp = bc.verpakking || (per > 1 ? 'verpakking' : 'zak');
  w.append(mk('p', null, g ? 'Wat heb je gescand, en wat zit erin? Eén portie is ' + (p.portie || '1 stuk') + '. Kies stuks of gram.' : 'Wat heb je gescand, en hoeveel porties zit erin? Eén portie is ' + (p.portie || '1 stuk') + '.'));
  const pills = mk('div', 'bu-pills', null, {role: 'group', 'aria-label': 'Soort verpakking'});
  const tekenPills = () => pills.replaceChildren(...BU.VERPAKKINGEN.map((x) => { const b = mk('button', 'bu-pill-b', x, {type: 'button', 'aria-pressed': String(x === vp)}); b.addEventListener('click', () => { vp = x; tekenPills(); }); return b; }));
  tekenPills();
  /* Bij een portie in gram: stuks of gram. Los beleg (pot jam) staat standaard op gram, de rest op stuks. */
  let eenheid = g && p.soort === 'beleg' ? 'gram' : 'stuks';
  const eenh = mk('div', 'bu-pills', null, {role: 'group', 'aria-label': 'Stuks of gram'});
  const rij = mk('div', 'bu-row');
  const inp = mk('input', 'bu-in', null, {type: 'number', min: '1', step: '1', inputmode: 'numeric', 'aria-label': 'Hoeveel in de verpakking', style: 'flex:1 1 120px;width:auto'});
  const eenhaam = mk('span', 'bu-muted', g ? '' : 'porties');
  inp.value = String(g && eenheid === 'gram' ? Math.round(per * g) : per);
  rij.append(inp, eenhaam);
  const uitleg = mk('p', 'bu-muted');
  const waarsch = mk('p', 'bu-msg bu-wa'); waarsch.hidden = true;
  const waarschKnop = knop('', 'ghost', () => { eenheid = 'stuks'; tekenEenh(); toon(); });
  waarschKnop.hidden = true;
  const v0 = () => +inp.value || 0;
  const reken = () => { const v = v0(); return g && eenheid === 'gram' ? Math.max(1, Math.round(v / g)) : Math.max(1, Math.round(v)); };
  const opslaan = knop('Opslaan', 'pri', null);
  const toon = () => {
    const v = v0(); let w1 = '', k1 = '';
    if (!(v > 0)) w1 = 'Vul een getal groter dan 0 in.';
    else if (g && eenheid === 'gram' && v < g) { w1 = v + ' g is minder dan 1 portie van ' + getal(g) + ' g. Bedoel je ' + v + ' stuks?'; k1 = 'Ja, ' + v + ' stuks (' + getal(v * g) + ' g)'; }
    zetTekst(waarsch, w1); waarsch.hidden = !w1; zetTekst(waarschKnop, k1); waarschKnop.hidden = !k1; opslaan.disabled = !(v > 0);
    zetTekst(inp.nextElementSibling, g ? (eenheid === 'gram' ? 'gram' : 'stuks') : 'porties');
    zetTekst(uitleg, g ? (v > 0 ? '= ' + reken() + (reken() === 1 ? ' portie' : ' porties') + ' van ' + getal(g) + ' g (' + getal(reken() * g) + ' g samen)' : '') : '');
  };
  const tekenEenh = () => {
    if (!g) return;
    eenh.replaceChildren(...[['stuks', 'Stuks'], ['gram', 'Gram']].map(([k, t]) => { const b = mk('button', 'bu-pill-b', t, {type: 'button', 'aria-pressed': String(k === eenheid)}); b.addEventListener('click', () => { if (k === eenheid) return; const v = v0(); if (v > 0) inp.value = String(k === 'gram' ? Math.round(v * g) : Math.max(1, Math.round(v / g))); eenheid = k; tekenEenh(); toon(); }); return b; }));
    toon();
  };
  inp.addEventListener('input', toon); tekenEenh(); toon();
  const doeOpslaan = async () => {
    const nieuw = reken(); const oud = per;
    const row = Object.assign(schoon(bc.id ? bc : null) || {}, {code, product: p.product, porties: nieuw, verpakking: vp});
    const ok = await BU.restore('data/crew/barcode/' + code, row);
    if (!ok) return;
    /* De scan van net telde met de oude waarde: verschil erbij */
    if (SC.mode === 'in' && nieuw !== oud) { const st = await BU.muteer(bak, p.product, nieuw - oud, 'in'); if (st) SC.stappen = (SC.stappen || []).concat([st]); }
    scBakUi(); toonIn(p, bak, BU.prodRegel(p));
  };
  opslaan.addEventListener('click', doeOpslaan);
  w.append(pills, eenh, rij, uitleg, waarsch, waarschKnop, opslaan);
  return w;
}
/* Barcode aan een product koppelen; wat er al bij de code stond (porties, verpakking, bak) blijft als het hetzelfde product is */
function koppel(code, product) {
  const r = rijen('barcodes').find((x) => x.id === code || x.code === code);
  const row = r && r.product === product ? Object.assign(schoon(r), {code, product}) : {code, product};
  return BU.restore('data/crew/barcode/' + code, row);
}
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
function klaarKiezen() { SC.kiezen = false; SC.herteken = null; const sh = scEl('bu-scan'); if (sh) sh.classList.remove('kiezen'); }
function beginKiezen() { SC.kiezen = true; const sh = scEl('bu-scan'); if (sh) sh.classList.add('kiezen'); }
/* Bak kiezen (met advies). fn(bak) na Toevoegen. */
function kiesBak(p, advies, fn, vraag) {
  beginKiezen(); piep('nieuw');
  let keuze = advies || '';
  const bk = mk('div', 'bu-bakkies', null, {role: 'group', 'aria-label': 'In welke bak'});
  const advP = mk('p', 'bu-muted');
  const ok = knop('', 'pri', () => { if (!keuze) return; klaarKiezen(); fn(keuze); });
  const teken = () => {
    bakkies(bk, keuze, (b) => { keuze = b; teken(); }, advies);
    zetTekst(advP, advies ? 'Advies: ' + bakNaam(advies) + ' (★). Tik een andere bak als je wilt.' : 'Geen advies. Kies een bak.');
    zetTekst(ok, keuze ? 'In ' + bakNaam(keuze) : 'Kies eerst een bak'); ok.disabled = !keuze;
  };
  teken();
  const acts = mk('div', 'bu-scan-acts'); acts.append(ok, knop('Annuleren', 'ghost', () => { klaarKiezen(); toonRes('', 'Niets veranderd', 'Scan verder.'); }));
  toonRes('wa', p.product, vraag || 'In welke bak gaat dit?', [advP, bk, acts]);
}
/* In de bak: per scan zoveel porties als er in de verpakking zitten */
async function doeActie(p, bakVast, opt) {
  opt = opt || {};
  const info = BU.prodRegel(p);
  const per = opt.aantal || BU.portiesPer(SC.code);
  if (SC.mode === 'in') {
    let bak = bakVast || SC.vast;
    if (!bak) {
      const a = BU.bakAdvies(p, SC.code);
      if (!a.zeker) { const code = SC.code; return kiesBak(p, a.bak, async (b) => { SC.code = code; await onthoudBak(p, b, code); doeActie(p, b, opt); }); }
      bak = a.bak;
    }
    const st = await BU.muteer(bak, p.product, per, 'in');
    if (!st) { piep('fout'); toonRes('wa', 'Opslaan lukte niet', 'Er is niets veranderd. Probeer het nog eens.'); return; }
    SC.stappen = [st]; SC.bak = bak; piep('in'); flits('in'); scBakUi();
    toonIn(p, bak, info, per);
    return;
  }
  /* Uitboeken (weggooien of kapot): net gegeven? Dan staat het al van de voorraad af */
  if (!opt.zeker && BU.netGegeven(p.product)) {
    piep('nieuw');
    const acts = mk('div', 'bu-scan-acts');
    acts.append(knop('Toch uitboeken', 'warn', () => doeActie(p, bakVast, Object.assign({}, opt, {zeker: true}))), knop('Niets doen', 'ghost', () => toonRes('', 'Niets veranderd', 'Scan verder.')));
    toonRes('wa', p.product, 'Is net gegeven en dus al van de voorraad gehaald. Boek het alleen uit als je het weggooit of als het kapot is.', [acts]);
    return;
  }
  let bak = bakVast || SC.vast, nu = bak ? BU.aantalIn(bak, p.product) : 0, elders = false;
  if (nu <= 0) {
    const vr = BU.voorraadVan(p.product);
    if (vr.length > 1 && !bakVast) {
      piep('nieuw');
      const acts = mk('div', 'bu-scan-acts');
      vr.forEach((r) => acts.append(knop('Uit bak ' + r.bak + ' (' + getal(r.aantal) + ')', '', () => doeActie(p, String(r.bak), Object.assign({}, opt, {zeker: true})))));
      toonRes('wa', p.product, 'Zit in meer bakken. Uit welke bak haal je het?', [acts]);
      return;
    }
    if (vr.length === 1) { elders = !!bak && bak !== String(vr[0].bak); bak = String(vr[0].bak); nu = +vr[0].aantal || 0; }
  }
  if (nu <= 0) { piep('fout'); toonRes('wa', p.product, 'Zit in geen enkele bak. Er is niets veranderd.', info ? [mk('div', 'bu-muted', info)] : []); return; }
  const st = await BU.muteer(bak, p.product, -Math.min(per, nu), 'uit');
  if (!st) { piep('fout'); toonRes('wa', 'Opslaan lukte niet', 'Er is niets veranderd. Probeer het nog eens.'); return; }
  SC.stappen = [st]; SC.bak = bak; piep('uit'); flits('uit'); scBakUi();
  toonUit(p, bak, info, elders);
}
const nuTekst = (p, n) => { const pt = BU.pakTekst(p.product, n); return 'nu ' + getal(n) + (pt ? ' (' + pt + ')' : ''); };
function toonIn(p, bak, info, per) {
  per = per || BU.portiesPer(SC.code);
  const n = BU.aantalIn(bak, p.product); const code = SC.code;
  const sub = [chip(bak), tn('in ' + (BU.binName(bak) || 'bak ' + bak) + ' · '), mk('b', null, nuTekst(p, n))];
  const extra = [];
  if (info) extra.push(mk('div', 'bu-muted', info));
  const acts = mk('div', 'bu-scan-acts');
  const v = code ? rijen('barcodes').find((r) => (r.id === code || r.code === code) && +r.porties > 1) : null;
  acts.append(knop(v ? '＋ nog een ' + (v.verpakking || 'verpakking') : per > 1 ? '＋' + getal(per) + ' nog eens' : '＋1 nog een', '', async () => {
    const st = await BU.muteer(bak, p.product, per, 'in');
    if (st) { SC.stappen = [st]; piep('in'); scBakUi(); toonIn(p, bak, info, per); }
  }));
  acts.append(knop('Andere bak', '', () => kiesBak(p, '', async (nb) => {
    if (nb === bak) { toonIn(p, bak, info, per); return; }
    const a = await BU.muteer(bak, p.product, -Math.min(per, BU.aantalIn(bak, p.product)), 'verplaats');
    const b = a && await BU.muteer(nb, p.product, per, 'verplaats');
    if (!b) { piep('fout'); toonRes('wa', 'Verplaatsen lukte niet', 'Controleer de voorraad hieronder.'); return; }
    SC.stappen = [a, b]; SC.bak = nb; SC.code = code;
    await onthoudBak(p, nb, code);
    piep('in'); scBakUi(); toonIn(p, nb, info, per);
  }, 'Naar welke bak verplaats je het?')));
  acts.append(knop('Ongedaan maken', 'ghost', ongedaan));
  extra.push(acts);
  if (code) extra.push(portiesVraag(p, bak, code, p.soort === 'beleg' && !rijen('barcodes').some((r) => (r.id === code || r.code === code) && +r.porties > 0)));
  toonRes('in', '＋' + (per > 1 ? getal(per) + ' porties ' : '1 ') + p.product, sub, extra);
}
function toonUit(p, bak, info, elders) {
  const n = BU.aantalIn(bak, p.product);
  const sub = [chip(bak), tn('uit ' + (BU.binName(bak) || 'bak ' + bak) + ' · '), mk('b', null, n ? 'nog ' + getal(n) : 'nu op')];
  const extra = [];
  if (elders) extra.push(mk('div', 'bu-wa', 'Zat niet in de gekozen bak, wel in bak ' + bak + '.'));
  if (info) extra.push(mk('div', 'bu-muted', info));
  const acts = mk('div', 'bu-scan-acts');
  const per1 = BU.portiesPer(SC.code);
  if (n > 0) acts.append(knop(per1 > 1 ? '− nog een (' + per1 + ' porties)' : '−1 nog een', '', async () => {
    const st = await BU.muteer(bak, p.product, -Math.min(per1, BU.aantalIn(bak, p.product)), 'uit');
    if (st) { SC.stappen = [st]; piep('uit'); scBakUi(); toonUit(p, bak, info, false); }
  }));
  acts.append(knop('Ongedaan maken', 'ghost', ongedaan));
  extra.push(acts);
  toonRes('uit', '−' + (per1 > 1 ? per1 + ' porties ' : '1 ') + p.product, sub, extra);
}
async function ongedaan() {
  const st = SC.stappen; SC.stappen = null;
  if (!st || !st.length) return;
  const ok = await BU.terugzetten(st);
  scBakUi();
  toonRes(ok ? '' : 'wa', ok ? 'Ongedaan gemaakt' : 'Ongedaan maken lukte niet', ok ? 'De voorraad staat weer zoals hij was.' : 'Controleer de voorraad hieronder.');
}
/* Gepland maar nog niet ingescand (handig om te kiezen zonder te zoeken) */
BU.nogNietIngescand = function () {
  const nodig = BU.nodigMap(1, BU.nodigRondes());
  return Object.keys(nodig).filter((p) => nodig[p] > 0 && opVoorraad(p) <= 0).map((p) => BU.prodInfo(p)).filter(Boolean);
};
/* Knop voor een product in een kieslijst */
function pickBtn(p, fn, sug) {
  const b = mk('button', 'bu-pick-b' + (sug ? ' sug' : ''), null, {type: 'button'});
  if (p.bak) b.append(chip(p.bak));
  const s = mk('span', 'bu-pick-t'); s.append(mk('b', null, p.product)); const r = BU.prodRegel(p); if (r) s.append(mk('small', null, r));
  b.append(s); b.addEventListener('click', () => fn(p)); return b;
}
/* Zoekveld met resultaten: leeg = gepland en nog niet ingescand, anders zoeken in alle producten */
function productZoeker(q0, kies, opNieuw) {
  const w = mk('div', 'bu-zoek-p');
  const zoek = mk('input', 'bu-in', null, {type: 'search', placeholder: 'Typ de naam, bv. banaan of broodje', 'aria-label': 'Zoek product', enterkeyhint: 'search', autocomplete: 'off'});
  zoek.value = q0 || '';
  const lh = mk('h3', 'bu-sect'); const lijst = mk('div', 'bu-pick');
  const teken = () => {
    const q = zoekNorm(zoek.value).trim();
    let ps;
    if (q) { ps = BU.alleProd().filter((p) => q.split(/\s+/).every((t) => zoekNorm([p.product, leesbaar(p.product), p.zoekwoorden, p.portie, BU.binName(p.bak)].join(' ')).includes(t))); ps.sort((a, b) => (zoekNorm(b.product).startsWith(q) ? 1 : 0) - (zoekNorm(a.product).startsWith(q) ? 1 : 0)); }
    else ps = BU.nogNietIngescand();
    zetTekst(lh, q ? 'Gevonden' : 'Gepland, nog niet ingescand'); lh.hidden = !q && !ps.length;
    lijst.replaceChildren(...(ps.length ? ps.slice(0, 12).map((p) => pickBtn(p, kies)) : q ? [mk('p', 'bu-muted', 'Niets gevonden. Maak een nieuw product.')] : []));
  };
  zoek.addEventListener('input', teken); teken();
  const nieuw = knop('＋ Nieuw product', 'ghost', () => opNieuw(zoek.value.trim()));
  w.append(zoek, lh, lijst, nieuw);
  w.focusZoek = () => { try { zoek.focus(); } catch (e) {} };
  return w;
}
/* Zonder streepjescode: product kiezen (typen), dan aantal en bak. opts.product / opts.bak: meteen bij stap 2. */
BU.zonderScan = function (opts) {
  opts = opts || {};
  beginKiezen(); SC.code = '';
  const stap2 = (p) => {
    const v = BU.verpakking(p.product);
    let aantal = 1;
    const adv = BU.bakAdvies(p, '');
    let keuze = opts.bak || (SC.vast) || adv.bak || '';
    const out = mk('b', 'bu-step-n'); const pakT = mk('small', 'bu-muted');
    const toon = () => { zetTekst(out, getal(aantal)); zetTekst(pakT, v ? BU.pakTekst(p.product, aantal) || '' : ''); };
    const st = mk('div', 'bu-step');
    const min = mk('button', null, '−', {type: 'button', 'aria-label': 'Minder'}); min.addEventListener('click', () => { aantal = Math.max(1, aantal - 1); toon(); });
    const plus = mk('button', null, '+', {type: 'button', 'aria-label': 'Meer'}); plus.addEventListener('click', () => { aantal++; toon(); });
    st.append(min, out, plus);
    const rij = mk('div', 'bu-row bu-zs-aantal'); rij.append(mk('span', 'bu-muted', 'Aantal porties'), st);
    if (v) rij.append(knop('+ ' + v.naam + ' (' + v.per + ')', 'ghost sm', () => { aantal += v.per; toon(); }));
    toon();
    const bk = mk('div', 'bu-bakkies', null, {role: 'group', 'aria-label': 'In welke bak'});
    const advP = mk('p', 'bu-muted');
    const ok = knop('', 'pri', async () => {
      if (!keuze) return;
      klaarKiezen();
      if (!adv.zeker || adv.bak !== keuze) await onthoudBak(p, keuze, '');
      SC.code = '';
      doeActie(p, keuze, {aantal});
    });
    const tekenBak = () => {
      bakkies(bk, keuze, (b) => { keuze = b; tekenBak(); }, adv.bak);
      zetTekst(advP, adv.bak ? 'Advies: ' + bakNaam(adv.bak) + ' (★).' : 'Kies een bak.');
      zetTekst(ok, keuze ? (SC.mode === 'in' ? 'Toevoegen in bak ' : 'Uitboeken uit bak ') + keuze : 'Kies eerst een bak'); ok.disabled = !keuze;
    };
    tekenBak();
    const acts = mk('div', 'bu-scan-acts'); acts.append(ok, knop('Annuleren', 'ghost', () => { klaarKiezen(); toonRes('', 'Niets veranderd', ''); }));
    toonRes('', p.product, BU.prodRegel(p) || '', [rij, pakT, advP, bk, acts]);
  };
  if (opts.product) { const p = BU.prodInfo(opts.product); if (p) return stap2(p); }
  const z = productZoeker('', stap2, (naam) => BU.pfOpen({naam, bak: SC.vast || BU.pakAdvies(naam), okLabel: 'Opslaan en verder', klaar: (p) => { beginKiezen(); stap2(p); }}));
  const acts = mk('div', 'bu-scan-acts'); acts.append(knop('Annuleren', 'ghost', () => { klaarKiezen(); toonRes('', 'Niets veranderd', ''); }));
  toonRes('', 'Zonder streepjescode', 'Voor vers eten of als scannen niet lukt. Typ de naam of kies hieronder.', [z, acts]);
  try { scEl('bu-scan-res').scrollIntoView({block: 'start', behavior: 'smooth'}); } catch (e) {}
};
on('#bu-scan-zonder', 'click', () => BU.zonderScan());
/* Onbekende barcode: één keer kiezen welk product het is (of een nieuw product maken) */
function onbekend(code) {
  piep('nieuw');
  beginKiezen();
  const pend = SC.pend = {code, off: null, zoekt: navigator.onLine !== false && /^\d{8,14}$/.test(code)};
  const klaarMet = () => { klaarKiezen(); SC.laatst = {code, t: performance.now()}; };
  const kies = async (p) => {
    if (!(await koppel(code, p.product))) { piep('fout'); return; }
    if (pend.off) kcalUitScan(code, p, pend.off); else kcalUitScan(code, p, null);
    klaarMet(); SC.code = code; doeActie(p);
  };
  const sugBox = mk('div', 'bu-pick'); const offP = mk('p', 'bu-muted');
  const nieuwOpen = (q) => BU.pfOpen({code, bak: SC.vast || BU.pakAdvies(q || (pend.off && pend.off.naam) || ''), off: pend.off, naam: q || (pend.off && pend.off.naam) || '',
    okLabel: SC.mode === 'in' ? 'Opslaan en verder' : 'Opslaan', klaar: (p) => { klaarMet(); SC.code = code; doeActie(p); }});
  const z = productZoeker('', kies, nieuwOpen);
  const annuleer = knop('Annuleren', 'ghost', () => { klaarMet(); toonRes('', 'Niet opgeslagen', 'Code ' + code + ' is niet gekoppeld. Scan verder.'); });
  const acts = mk('div', 'bu-scan-acts'); acts.append(annuleer);
  const tekenOff = () => {
    if (pend.zoekt) offP.textContent = 'Opzoeken in Open Food Facts…';
    else if (pend.off) offP.textContent = 'Open Food Facts: ' + pend.off.naam + (pend.off.kh != null || pend.off.na != null || pend.off.kcal != null ? ' · ' + [pend.off.kh != null ? getal(pend.off.kh) + ' g koolhydraten' : '', pend.off.na != null ? pend.off.na + ' mg natrium' : '', pend.off.kcal != null ? pend.off.kcal + ' kcal' : ''].filter(Boolean).join(' · ') + ' ' + pend.off.basis : '');
    else offP.textContent = 'Niet gevonden in Open Food Facts. Kies het product, of maak een nieuw product en typ de waarden van het etiket over.';
    offP.hidden = !offP.textContent;
    const sug = pend.off ? lijktOp(pend.off.naam) : [];
    sugBox.replaceChildren(...(sug.length ? [mk('h3', 'bu-sect', 'Lijkt op')].concat(sug.map((p) => pickBtn(p, kies, true))) : []));
  };
  tekenOff();
  toonRes('wa', 'Nieuwe barcode', 'Welk product is dit? Kies het één keer; daarna herkent de app deze code vanzelf.',
    [mk('p', 'bu-muted', 'Code ' + code), offP, sugBox, z, acts]);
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
    const kc = num(portie ? n['energy-kcal_serving'] : n['energy-kcal_100g']);
    return {naam: vol, portie: portie ? String(p.serving_size || '1 portie') : '100 g', basis: portie ? 'per portie' : 'per 100 g',
      kh: kh == null ? null : Math.round(kh * 10) / 10, na: naG == null ? null : Math.round(naG * 1000), kcal: kc == null ? null : Math.round(kc)};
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
  const kc = e ? e.kcal : (o ? o.kcal : null);
  if (f.elements.kcal) f.elements.kcal.value = leeg(kc) ? '' : String(Math.round(+kc));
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
  const kh = num(f.elements.kh.value), na = num(f.elements.na.value), kcal = f.elements.kcal ? num(f.elements.kcal.value) : null;
  if (Number.isNaN(kh) || Number.isNaN(na) || Number.isNaN(kcal)) { fout('Koolhydraten, natrium en kcal: alleen een getal (of leeg laten).'); return; }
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
  const row = {product: naam, bak: PF.bak, portie: String(f.elements.portie.value || '').trim(), kh: kh == null ? null : Math.round(kh * 10) / 10, na: na == null ? null : Math.round(na), kcal: kcal == null ? null : Math.round(kcal), code: (e0 ? e0.code : o.code) || '', gewijzigd: new Date().toISOString()};
  const id = slug(naam);
  let ok = await BU.restore('data/crew/eigenproduct/' + id, row);
  if (ok && e0 && e0.id && e0.id !== id) {
    /* Andere naam: oude weg, voorraad en barcodes meeverhuizen */
    ok = await BU.restore('data/crew/eigenproduct/' + e0.id, null);
    for (const r of BU.voorraadVan(e0.product)) {
      const n = +r.aantal || 0;
      await BU.muteer(r.bak, e0.product, -n, 'verplaats');
      if (n > 0) await BU.muteer(r.bak, naam, n, 'verplaats');
    }
    for (const b of rijen('barcodes').filter((x) => x.product === e0.product)) await koppel(b.id, naam);
  }
  if (ok && !e0 && o.code) ok = await koppel(o.code, naam);
  if (!ok) { fout('Opslaan lukte niet. Probeer het nog eens.'); return; }
  BU.closeOv('bu-pf');
  if (o.klaar) o.klaar(BU.prodInfo(naam) || {product: naam, bak: row.bak, portie: row.portie, kh: row.kh, na: row.na, kcal: row.kcal, eigen: true});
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
  for (const r of BU.voorraadVan(p.product)) await BU.zetAantal(r.bak, p.product, 0, 'uit');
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
  if (d) return {kh: d.kh * it.a, na: d.na * it.a, kcal: 4 * d.kh * it.a, bak: '1', portie: '1 fles (500 ml)', caf: 0};
  const p = BU.prodInfo(it.p);
  if (!p) return {kh: null, na: null, kcal: null, bak: '', portie: '', caf: 0};
  const k = BU.kcal(p);
  return {kh: leeg(p.kh) ? null : +p.kh * it.a, na: leeg(p.na) ? null : Math.round(+p.na * it.a), kcal: k ? Math.round(k.kcal * it.a) : null, kcalSchat: !!(k && k.schat),
    bak: p.bak || '', portie: p.portie || '', caf: (+p.cafeine || 0) * it.a, p};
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
  if (i.kcal != null) t.kcal += i.kcal;
  t.ml += BU.itemMl(it);
  t.caf += i.caf; return t;
}, {kh: 0, na: 0, ml: 0, kcal: 0, caf: 0, onb: 0});
const inLijst = (items, ks) => items.filter((x) => ks.includes(x.l));
BU.planTekst = (items, ks) => inLijst(items, ks).map(itemNaam).join(' + ');
/* Opslaan: doel = rondenummer of 'std' */
BU.planSave = async function (doel, items) {
  if (doel === 'std') return BU.save('data/crew/instellingen/standaard', {lijst: lijstTekst(items)});
  const n = +doel; const t = BU.planTotaal(items);
  const eten = inLijst(items, ['et', 'em']); const dr = inLijst(items, ['dm', 'dt'])[0];
  const b = eten.map((x) => BU.itemInfo(x).bak).find(Boolean) || '';
  const row = {ronde: n, lijst: lijstTekst(items), fles: dr ? dr.p : '', greep: eten.length ? eten.map(itemNaam).join(' + ') : 'Niets',
    kh: t.onb ? null : Math.round(t.kh), na: Math.round(t.na), kcal: Math.round(t.kcal), bak: String(b), cafeine: t.caf};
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
function tekenPlannen() { ['klaar', 'alternatieven', 'geven', 'standaard', 'nodig', 'bak-status', 'voorbereiding', 'doel-info', 'pop', 'loper', 'zoeker', 'snel'].forEach((d) => dash.draw(d)); syncPauze(); }

/* Totaal van alle vier lijstjes samen tegen het doel (drinken in de tent telt mee) */
function planTotaalEl(items, n) {
  const t = BU.planTotaal(items); const box = mk('div', 'bu-pl-tot'); const d = BU.doel(n);
  const a = mk('span'); a.append(mk('b', khClass(t.kh, d), getal(Math.round(t.kh)) + (t.onb ? '+' : '')), tn(' g koolhydraten'));
  const b = mk('span'); b.append(mk('b', naClass(t.na, d), String(Math.round(t.na))), tn(' mg natrium'));
  const c = mk('span'); c.append(mk('b', mlClass(t.ml, d), String(Math.round(t.ml))), tn(' ml'));
  const e = mk('span'); e.append(mk('b', kcalClass(t.kcal, d), String(Math.round(t.kcal)) + (t.onb ? '+' : '')), tn(' kcal'));
  box.append(a, b, c, e, mk('span', 'bu-kdoel', 'doel ' + BU.doelKort(d) + (d.vanaf ? ' (' + (d.naam ? d.naam.toLowerCase() + ', ' : '') + 'vanaf ronde ' + d.vanaf + ')' : '')));
  const uit = [box];
  if (t.onb) uit.push(mk('p', 'bu-muted', t.onb === 1 ? '1 product zonder koolhydraten of natrium: niet meegeteld.' : t.onb + ' producten zonder koolhydraten of natrium: niet meegeteld.'));
  if (t.caf > 0 && n >= 1) { const cw = BU.cafOver(n, Math.max(BU.now(), BU.roundStart(n).getTime()), t.caf); uit.push(mk('p', cw ? 'bu-cafwarn' : 'bu-wa', cw || t.caf + ' mg cafeïne: alleen na overleg. Telt mee bij "Eten en drinken gegeven".')); }
  return uit;
}
/* Subtotaal van één blok (drinken of eten); de verdeling tussen drinken en eten bepaalt de crew zelf */
function blokTotaalEl(items, n, drink) {
  const t = BU.planTotaal(items); const d = BU.doel(n);
  const box = mk('div', 'bu-pl-tot bu-blok-tot');
  const a = mk('span'); a.append(mk('b', null, getal(Math.round(t.kh)) + (t.onb ? '+' : '')), tn(' g koolhydraten'));
  const b = mk('span'); b.append(mk('b', null, String(Math.round(t.na))), tn(' mg natrium'));
  box.append(a, b);
  if (drink) { const c = mk('span'); c.append(mk('b', mlClass(t.ml, d), String(Math.round(t.ml))), tn(' ml')); box.append(c); box.append(mk('span', 'bu-kdoel', 'vocht doel ' + d.vMin + ' tot ' + d.vMax + ' ml')); }
  else { const e = mk('span'); e.append(mk('b', null, String(Math.round(t.kcal)) + (t.onb ? '+' : '')), tn(' kcal')); box.append(e); }
  return box;
}
/* Alleen lezen: wat er klaar moet staan, per lijstje */
function planOverzicht(n, items) {
  const box = mk('div', 'bu-pl');
  let blok = '';
  for (const L of LIJSTEN) {
    const its = inLijst(items, [L.k]); if (!its.length) continue;
    const kop = L.drink ? 'Drinken' : 'Eten';
    if (kop !== blok) { blok = kop; box.append(mk('div', 'bu-pl-blok' + (L.drink ? ' drink' : ' eten'), kop)); }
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
    if (L.k === 'dt' || L.k === 'et') box.append(mk('h3', 'bu-pled-blok' + (L.drink ? ' drink' : ' eten'), L.drink ? 'Drinken' : 'Eten'));
    const sec = mk('div', 'bu-pled-g');
    sec.append(mk('h3', 'bu-sect', L.naam));
    const its = inLijst(items, [L.k]);
    if (!its.length) sec.append(mk('p', 'bu-muted bu-pled-leeg', 'Niets'));
    for (const it of its) {
      const i = BU.itemInfo(it); const r = mk('div', 'bu-pled-i');
      const t = mk('div', 'bu-pled-t'); const h = mk('div');
      if (i.bak) h.append(chip(i.bak));
      h.append(mk('b', null, it.p)); t.append(h);
      t.append(mk('div', 'bu-muted', [i.portie, i.kh == null ? 'koolhydraten onbekend' : getal(i.kh) + ' g koolhydraten', i.na == null ? '' : i.na + ' mg natrium', !i.kcal ? '' : (i.kcalSchat ? '≈' : '') + i.kcal + ' kcal'].filter(Boolean).join(' · ')));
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
    if (L.k === 'dm' || L.k === 'em') {
      const blokItems = inLijst(items, L.drink ? ['dt', 'dm'] : ['et', 'em']);
      box.append(mk('small', 'bu-muted bu-blok-l', L.drink ? 'Drinken samen' : 'Eten samen'), blokTotaalEl(blokItems, n, !!L.drink));
    }
  }
  box.append(mk('h3', 'bu-sect', 'Totaal per ronde'), ...planTotaalEl(items, n), ...(isStd ? [] : tekortEl(items)));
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
      const hay = zoekNorm([p.product, leesbaar(p.product), p.portie, p.zoekwoorden, p.smaak, p.vorm, BU.binName(p.bak), 'bak ' + p.bak].join(' '));
      return ts.every((t) => [t, t.replace(/(en|s)$/, '')].filter((x) => x.length >= 2).some((v) => hay.includes(v)));
    });
    /* Wie precies de naam zoekt, ziet dat product bovenaan */
    const qn = zoekNorm(q.value.trim());
    if (qn) zicht.sort((a, b) => (zoekNorm(b.product).startsWith(qn) ? 1 : 0) - (zoekNorm(a.product).startsWith(qn) ? 1 : 0));
    lijst.replaceChildren(...zicht.map((p) => {
      const b = mk('button', 'bu-plk-b', null, {type: 'button'});
      if (p.bak) b.append(chip(p.bak));
      const t = mk('span', 'bu-plk-t'); t.append(mk('b', null, p.product), mk('small', 'bu-muted', [p.portie, BU.khna(p, 1)].filter(Boolean).join(': ') || 'koolhydraten en natrium onbekend'));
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
/* Planning: welke rondes wijken af van de standaardronde; tik = die ronde bekijken */
dash.draw('aangepast', (el) => {
  const R = BU.nodigRondes(); const eigen = [];
  for (let n = 1; n <= R; n++) if (BU.plan(n).eigen) eigen.push(n);
  if (!eigen.length) { el.replaceChildren(mk('p', 'bu-muted', 'Alle rondes tot ' + R + ' volgen de standaardronde.')); return; }
  const rij = mk('div', 'bu-row');
  for (const n of eigen) {
    const b = mk('button', 'bu-pill-b', 'Ronde ' + n, {type: 'button'});
    b.addEventListener('click', () => { BU.offset = n - (BU.cur() + 1); redrawGive(); BU.naarBlok('bu-rondekijk'); });
    rij.append(b);
  }
  el.replaceChildren(mk('p', 'bu-muted', eigen.length + (eigen.length === 1 ? ' ronde wijkt' : ' rondes wijken') + ' af van de standaardronde. Tik om te bekijken of aan te passen.'), rij);
});
dash.draw('standaard', (el) => { loadBinColors(); el.replaceChildren(planKaart('std')); });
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
BU.snelItem = (n, l, p, v) => lijstWijzig(n, (its) => {
  const x = its.find((i) => i.l === l && i.p === p); if (!x) return false;
  if (x.op === v) delete x.op; else x.op = v;
});
/* Alles wat nog niet is ingevuld op ✓ (dan hoeft de crew alleen de uitzonderingen te tikken) */
BU.allesOp = (n) => lijstWijzig(n, (its) => { let w = false; for (const x of its) if (!x.op) { x.op = '✓'; w = true; } return w; });
function lijstWijzig(n, fn) {
  if (n < 1 || !form) return;
  if (parseInt(form.elements.ronde.value, 10) !== n) BU.loadRound(n);
  const its = BU.logLijst(n); if (fn(its) === false) return;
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
  const open = its.filter((x) => !x.op).length;
  const alles = mk('button', 'bu-btn sm bu-alles-op', open === its.length ? '✓ Alles op' : open ? '✓ Rest op (' + open + ')' : '✓ Alles ingevuld', {type: 'button'});
  alles.disabled = !open;
  alles.addEventListener('click', () => BU.allesOp(n));
  return [alles].concat(its.map((it) => {
    const L = LIJSTEN.find((x) => x.k === it.l);
    const row = mk('div', 'bu-snel-r', null, {role: 'group', 'aria-label': itemNaam(it)}); row.style.setProperty('--n', 3);
    const lab = mk('span', 'bu-snel-l'); lab.append(tn(itemNaam(it)), mk('small', 'bu-snel-ls', L.naam.toLowerCase()));
    row.append(lab);
    for (const [val, txt, cls] of [['✓', 'op', 'ok'], ['½', 'half', 'warn'], ['✗', 'niet', 'bad']]) {
      const b = mk('button', 'bu-sb ' + cls, null, {type: 'button', 'aria-pressed': String(it.op === val), 'aria-label': itemNaam(it) + ': ' + txt});
      b.append(snelKnopIcoon('', val), mk('span', 'bu-sb-t', txt));
      b.addEventListener('click', () => BU.snelItem(n, it.l, it.p, val));
      row.append(b);
    }
    return row;
  }));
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
      const st = await BU.muteer(r.bak, p, -af, 'gegeven'); if (st) { stappen.push(st); rest -= af; }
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
    if (await BU.save(path, {ronde: Math.max(BU.cur(), 1), mg: i.caf, wat: it.p, tijd: new Date(BU.now()).toISOString()})) { res.stappen.push({path, voor: null}); caf += i.caf; }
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
   Som van het plan van ronde van tot en met tot (standaard of aangepast), per product (flessen als poeder en capsules).
   Met reserve (procent, per toestel) en tijdens de wedstrijd: nog nodig voor de rondes die nog komen. */
BU.nodigRondes = function () { let v = 0; try { v = parseInt(localStorage.getItem('bu-nodig-rondes'), 10); } catch (e) {} return v > 0 ? v : 36; };
BU.nodigReserve = function () { let v = NaN; try { v = parseInt(localStorage.getItem('bu-nodig-reserve'), 10); } catch (e) {} return v >= 0 && v <= 200 ? v : 20; };
BU.nodigMap = function (van, tot) {
  const nodig = {};
  for (let n = Math.max(1, van); n <= tot; n++) for (const it of BU.plan(n).items) for (const [p, a] of BU.verbruik(it)) nodig[p] = (nodig[p] || 0) + a;
  return nodig;
};
const metReserve = (a) => Math.ceil(a * (1 + BU.nodigReserve() / 100));
/* Tijdens de wedstrijd: vanaf de volgende start */
BU.nodigVanaf = () => (BU.vrInWedstrijd() && !BU.gestopt() ? BU.cur() + 1 : 1);
/* Uitleg: hoeveel rondes volgen de standaardronde, welke zijn aangepast */
BU.nodigUitleg = function (van, R) {
  const eigen = []; for (let n = van; n <= R; n++) if (BU.plan(n).eigen) eigen.push(n);
  const std = BU.standaard();
  const stdT = std.length ? std.map(itemNaam).join(', ') : 'nog leeg';
  const volg = R - van + 1 - eigen.length;
  return (van > 1 ? 'Ronde ' + van + ' tot en met ' + R : 'Ronde 1 tot en met ' + R) + ': ' + volg + (volg === 1 ? ' ronde volgt' : ' rondes volgen') + ' de standaardronde (' + stdT + ')' +
    (eigen.length ? ', ' + eigen.length + ' ' + (eigen.length === 1 ? 'is' : 'zijn') + ' aangepast (' + rondeLijst(eigen) + ').' : '.') +
    ' Vul de standaardronde aan of pas rondes aan, dan komen hier meer producten bij.';
};
/* Wat er te weinig is voor de gekozen rondes (met reserve): [{p, nodig, heb, te}] */
BU.nodigTekort = function () {
  const R = BU.nodigRondes(); const nodig = BU.nodigMap(BU.nodigVanaf(), R);
  return Object.keys(nodig).filter((p) => nodig[p] > 0).map((p) => { const n = metReserve(nodig[p]); const heb = opVoorraad(p); return {p, nodig: n, heb, te: Math.max(0, Math.ceil(n - heb))}; })
    .filter((x) => x.te > 0).sort((a, b) => a.p.localeCompare(b.p, 'nl'));
};
BU.tekortTekst = function () {
  const t = BU.nodigTekort();
  return 'Tekort crewdashboard (' + dmy(new Date()) + ', ' + BU.nodigRondes() + ' rondes, ' + BU.nodigReserve() + '% reserve)\n' +
    (t.length ? t.map((x) => '- ' + x.p + ': ' + getal(x.te) + ' (nodig ' + getal(x.nodig) + ', in de bakken ' + getal(x.heb) + ')').join('\n') : 'Niets: overal genoeg.');
};
dash.draw('nodig', (el) => {
  loadBinColors();
  const R = BU.nodigRondes(); const van = BU.nodigVanaf(); const res = BU.nodigReserve();
  const bezig = van > 1;
  const nodig = BU.nodigMap(van, R);
  const box = mk('div');
  const rij = mk('div', 'bu-row bu-nodig-in');
  const inp = mk('input', 'bu-in', null, {type: 'number', min: '1', max: '200', step: '1', inputmode: 'numeric', id: 'bu-nodig-r'});
  inp.value = String(R);
  inp.addEventListener('change', () => { const v = parseInt(inp.value, 10); if (v > 0 && v <= 200) { try { localStorage.setItem('bu-nodig-rondes', String(v)); } catch (e) {} dash.draw('nodig'); } });
  const rin = mk('input', 'bu-in', null, {type: 'number', min: '0', max: '200', step: '5', inputmode: 'numeric', id: 'bu-nodig-res'});
  rin.value = String(res);
  rin.addEventListener('change', () => { const v = parseInt(rin.value, 10); if (v >= 0 && v <= 200) { try { localStorage.setItem('bu-nodig-reserve', String(v)); } catch (e) {} dash.draw('nodig'); } });
  const l1 = mk('label', null, null, {for: 'bu-nodig-r'}); l1.append(mk('span', 'bu-muted', 'Rondes'), inp, mk('small', 'bu-muted', getal(R * 6.706) + ' km'));
  const l2 = mk('label', null, null, {for: 'bu-nodig-res'}); l2.append(mk('span', 'bu-muted', 'Reserve %'), rin);
  rij.append(l1, l2);
  box.append(rij, mk('p', 'bu-muted bu-nodig-uitleg', BU.nodigUitleg(van, R)));
  if (bezig) box.append(mk('p', 'bu-msg', 'De wedstrijd loopt: hieronder staat wat nog nodig is vanaf ronde ' + van + ', naast wat er nu in de bakken zit.'));
  const namen = Object.keys(nodig).filter((p) => nodig[p] > 0);
  const volg = (p) => { const i = BU.prodInfo(p); return parseInt(i && i.bak, 10) || 99; };
  /* Tekort bovenaan: dat is wat je hier wilt weten */
  const isTe = (p) => (Math.ceil(metReserve(nodig[p]) - opVoorraad(p)) > 0 ? 0 : 1);
  namen.sort((a, b) => isTe(a) - isTe(b) || volg(a) - volg(b) || a.localeCompare(b, 'nl'));
  const gescand = BU.voorraadAan();
  if (!namen.length) box.append(mk('p', 'bu-muted', van > R ? 'Alle rondes tot ' + R + ' zijn geweest.' : 'Nog niets gepland.'));
  else {
    const tbl = mk('table', 'bu-nodig'); const th = mk('tr');
    th.append(mk('th', null, 'Product'), mk('th', 'n', bezig ? 'Nog nodig' : 'Nodig'), mk('th', 'n', 'In bakken'), mk('th', 'n', 'Tekort'));
    tbl.append(th);
    let tekort = 0;
    for (const p of namen) {
      const i = BU.prodInfo(p); const tr = mk('tr'); const td = mk('td');
      if (i && i.bak) td.append(chip(i.bak));
      td.append(tn(p));
      if (i && i.portie) td.append(mk('small', 'bu-muted', ' · ' + i.portie));
      const vl = BU.verloopTekst(p); if (vl) td.append(mk('small', 'bu-muted bu-nodig-vl', vl));
      const heb = opVoorraad(p); const n = metReserve(nodig[p]); const te = Math.max(0, Math.ceil(n - heb)); if (te) tekort++;
      const pt = BU.pakTekst(p, heb);
      const hebTd = mk('td', 'n', getal(heb)); if (pt) hebTd.append(mk('small', 'bu-muted', pt));
      tr.append(td, mk('td', 'n', getal(n)), hebTd, mk('td', 'n ' + (te ? 'bu-ba' : 'bu-ok'), te ? getal(te) : '✓'));
      tbl.append(tr);
    }
    const wrap = mk('div', 'bu-tablewrap'); wrap.append(tbl); box.append(wrap);
    box.append(mk('p', 'bu-muted', ((tekort ? tekort + (tekort === 1 ? ' product heeft' : ' producten hebben') + ' te weinig (rood).' : gescand ? 'Overal genoeg.' : '') +
      ' In porties' + (res ? ', met ' + res + '% reserve' : '') + '; flessen tellen als poeder en capsules.' + (gescand ? '' : ' Scan de bakken in, dan zie je wat er al is.')).trim()));
  }
  /* In de bakken maar niet gepland: reserve of extra keuze */
  const extra = BU.voorraad().filter((r) => !nodig[r.product]);
  const per = {}; for (const r of extra) per[r.product] = (per[r.product] || 0) + r.aantal;
  const ex = Object.keys(per).sort((a, b) => a.localeCompare(b, 'nl'));
  if (ex.length) {
    box.append(mk('h3', 'bu-sect', 'In de bakken, niet gepland'), mk('p', 'bu-muted', 'Extra keuze of reserve: ' + ex.map((p) => p + ' ' + getal(per[p])).join(', ') + '.'));
  }
  el.replaceChildren(box);
});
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
  /* Meer of minder koolhydraten = 4 kcal per gram mee; kcal zelf met kc */
  const kc = 4 * kh + (arguments[4] || 0);
  c.kcalMin = Math.max(0, c.kcalMin + kc); c.kcalMax = Math.max(c.kcalMin, c.kcalMax + kc);
  return c;
}
BU.zetDoelVanaf = async function (vanaf, d, naam) {
  const lijst = BU.doelWissels().filter((x) => +x.vanaf !== vanaf);
  lijst.push({vanaf, naam: naam || '', khMin: d.khMin, khMax: d.khMax, naMin: d.naMin, naMax: d.naMax, vMin: d.vMin, vMax: d.vMax, kcalMin: d.kcalMin, kcalMax: d.kcalMax});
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
  for (const [lab, k, stap, eenh] of [['Koolhydraten', 'kh', 5, 'g'], ['Natrium', 'na', 50, 'mg'], ['Vocht', 'v', 50, 'ml'], ['Calorieën', 'kcal', 25, 'kcal']]) {
    const rij = mk('div', 'bu-doel-rij');
    rij.append(mk('span', 'bu-doel-l', lab));
    const st = mk('div', 'bu-step');
    const min = mk('button', 'bu-btn bu-stepb', '−', {type: 'button', 'aria-label': lab + ' minder'});
    const plus = mk('button', 'bu-btn bu-stepb', '+', {type: 'button', 'aria-label': lab + ' meer'});
    const zet = (dlt) => { BU.doelConcept = Object.assign(doelPlus(c, k === 'kh' ? dlt : 0, k === 'na' ? dlt : 0, k === 'v' ? dlt : 0, k === 'kcal' ? dlt : 0), {naam: 'Eigen'}); dash.draw('doel-nu'); };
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
  const R = BU.nodigRondes(); const van = BU.nodigVanaf(); const nodig = BU.nodigMap(van, R); const res = BU.nodigReserve();
  const gescand = BU.voorraadAan(); const perBak = {};
  for (const p of Object.keys(nodig)) { const i = BU.prodInfo(p); const b = (i && i.bak) || '-'; (perBak[b] = perBak[b] || []).push(p); }
  const regels = ['Inpaklijst crewdashboard, ' + (van > 1 ? 'ronde ' + van + ' tot en met ' + R : R + ' rondes (' + getal(R * 6.706) + ' km)'),
    'In porties' + (res ? ', met ' + res + '% reserve' : '') + '; flessen tellen als poeder en capsules.', ''];
  for (const b of Object.keys(perBak).sort((x, y) => (parseInt(x, 10) || 99) - (parseInt(y, 10) || 99))) {
    regels.push(b === '-' ? 'Zonder bak' : 'Bak ' + b + (BU.binName(b) ? ' ' + BU.binName(b) : ''));
    for (const p of perBak[b].sort((x, y) => x.localeCompare(y, 'nl'))) {
      const i = BU.prodInfo(p); const heb = opVoorraad(p); const n = metReserve(nodig[p]); const te = Math.ceil(n - heb);
      const pt = BU.pakTekst(p, heb);
      regels.push('[ ] ' + p + ': ' + getal(n) + (i && i.portie ? ' × ' + i.portie : '') + (gescand ? ' · in de bakken ' + getal(heb) + (pt ? ' (' + pt + ')' : '') + (te > 0 ? ' · TEKORT ' + getal(te) : ' · genoeg') : ''));
    }
    regels.push('');
  }
  return regels.join('\r\n');
};
on('#bu-tekort-deel', 'click', async () => {
  const t = BU.tekortTekst();
  try { if (navigator.share) { await navigator.share({title: 'Tekort', text: t}); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  $('#bu-inpak-txt').forEach((x) => { x.value = t; x.hidden = false; x.scrollIntoView({block: 'center'}); });
});
on('#bu-inpak', 'click', async () => {
  const t = BU.inpaklijst();
  try {
    const dl = await claude.use('downloads'); if (!dl) throw new Error('x');
    await dl.save({filename: 'inpaklijst-' + dmy(new Date()) + '.txt', data: t});
  } catch (e) { $('#bu-inpak-txt').forEach((x) => { x.value = t; x.hidden = false; x.scrollIntoView({block: 'center'}); }); }
});
/* =====================================================================
   Archief: afgelopen wedstrijden en simulaties terugkijken en onderzoeken
   data/crew/archief/<id> {soort: 'wedstrijd'|'simulatie', naam, start, einde, rondes, km, bewaard, bron, data, samenvatting}
   id: 'w' + startmoment (ms) voor een echte wedstrijd, 's' + tijd voor een simulatie (een per testsessie).
   data = JSON {v, rondes: [{r, start, tijd (s), binnen, items [{l, p, a, op, kh, na, ml}], plan, op, doel, caf, log}], caf, doel}.
   Alles wat nodig is om terug te kijken zit erin, ook als producten later veranderen.
   Bewaren gebeurt vanzelf: bij Wedstrijd beëindigen, Nieuwe wedstrijd en Stop test, en zolang de wedstrijd beëindigd
   is na elke aanvulling in de rondelog (bron = vingerafdruk van de ruwe rijen; gelijk = niets te doen).
   Verwijderen laat een leeg merkteken achter ({weg: true}), zodat de app hem niet vanzelf opnieuw bewaart.
   ===================================================================== */
const ARCH = 'data/crew/archief';
const OPF = {'✓': 1, '½': 0.5, '✗': 0};
const ARCH_UNDO = 60000;
const ARCH_SIM_MIN = 3; /* simulaties pas bewaren vanaf zoveel rondes met gegevens */
/* Toon simulaties in de lijst (per toestel, standaard aan) */
BU.archToonSim = () => { try { return localStorage.getItem('bu-arch-sim') !== 'nee'; } catch (e) { return true; } };
BU.simArchId = null;
const archId = () => (BU.sim ? (BU.simArchId = BU.simArchId || 's' + Date.now()) : 'w' + BU.start().getTime());
const archHoort = (r) => (BU.sim ? !!(r && r.test) : !(r && r.test));
/* Vaste volgorde (ook op een ander toestel dezelfde vingerafdruk) */
function vast(v) {
  if (Array.isArray(v)) return '[' + v.map(vast).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + vast(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
function hash(t) { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + t.length.toString(36); }
function archRuw() {
  const op = (r) => r && +r.ronde >= 1 && archHoort(r);
  const sort = (a) => a.slice().sort((x, y) => String(x.id).localeCompare(String(y.id)));
  return {log: sort(rijen('log').filter(op)), proto: sort(rijen('protocol').filter(op)), caf: sort(rijen('cafeine').filter(archHoort)), keuzes: sort(rijen('keuzes').filter((r) => +r.ronde >= 1)), slaap: sort(rijen('slaap').filter(op))};
}
/* Voorraad in deze wedstrijd per product: begin, gegeven, bijgevuld, weg en eind (in porties) */
function archVoorraad() {
  const namen = [...new Set(rijen('voorraad').map((r) => r.product).filter(Boolean))];
  return namen.map((p) => { const v = BU.vrVerloop(p); return {p, begin: v.begin, gegeven: v.gegeven, bijgevuld: v.bijgevuld, weg: v.weg, eind: Math.max(0, Math.round((v.begin + v.bijgevuld - v.gegeven - v.weg) * 100) / 100)}; })
    .filter((x) => x.begin || x.gegeven || x.bijgevuld || x.weg).sort((a, b) => b.gegeven - a.gegeven || a.p.localeCompare(b.p, 'nl'));
}
const archNap = (r) => (r && r.start ? {start: r.start, eind: r.eind || r.wek || '', min: napMin(r)} : null);
const archBron = (ruw) => hash(vast([ruw, BU.start().getTime(), BU.einde() ? BU.einde().t : 0]));
/* Momentopname van de lopende (of net beëindigde) wedstrijd; null als er niets te bewaren is */
BU.archSnap = function (ruw) {
  ruw = ruw || archRuw();
  const startMs = BU.start().getTime(), e = BU.einde();
  const metData = [...new Set(ruw.log.concat(ruw.proto).map((r) => +r.ronde))].sort((a, b) => a - b);
  if (!metData.length) return null;
  let nrs = metData;
  if (!BU.sim) { const last = Math.max(e ? BU.cur() : 0, metData[metData.length - 1]); nrs = []; for (let n = 1; n <= last; n++) nrs.push(n); }
  const tijden = BU.rondetijdenUit(ruw.log, ruw.proto, startMs, true);
  const rondes = nrs.map((n) => {
    const l = ruw.log.find((r) => +r.ronde === n) || null, p = ruw.proto.find((r) => +r.ronde === n) || null;
    const gelogd = l && l.lijst ? leesLijst(l.lijst) : [];
    const items = BU.plan(n).items.map((it) => { const o = gelogd.find((x) => x.l === it.l && x.p === it.p); return o && o.op ? Object.assign({}, it, {op: o.op}) : Object.assign({}, it); });
    for (const o of gelogd) if (!items.some((x) => x.l === o.l && x.p === o.p)) items.push(o);
    const its = items.map((it) => { const i = BU.itemInfo(it); const x = {l: it.l, p: it.p, a: it.a, kh: i.kh, na: i.na, kcal: i.kcal, ml: BU.itemMl(it)}; if (it.op) x.op = it.op; return x; });
    const plan = {kh: 0, na: 0, ml: 0, kcal: 0, onb: 0}, op = {kh: 0, na: 0, ml: 0, kcal: 0};
    let alles = its.length > 0;
    for (const x of its) {
      if (x.kh == null) plan.onb++; else plan.kh += x.kh;
      plan.na += x.na || 0; plan.ml += x.ml || 0; plan.kcal += x.kcal || 0;
      if (!(x.op in OPF)) { alles = false; continue; }
      const f = OPF[x.op]; op.kh += (x.kh || 0) * f; op.na += (x.na || 0) * f; op.ml += (x.ml || 0) * f; op.kcal += (x.kcal || 0) * f;
    }
    const d = BU.doel(n);
    const log = l ? Object.assign({}, l) : null;
    if (log) for (const k of ['id', 'test', 'lijst', 'ronde']) delete log[k];
    return {r: n, start: new Date(startMs + (n - 1) * H).toISOString(), tijd: tijden.has(n) ? tijden.get(n) : null, binnen: p && p.binnen || '',
      items: its, plan, op: alles ? op : null, doel: {khMin: d.khMin, khMax: d.khMax, naMin: d.naMin, naMax: d.naMax, vMin: d.vMin, vMax: d.vMax, kcalMin: d.kcalMin, kcalMax: d.kcalMax},
      caf: ruw.caf.filter((c) => +c.ronde === n).reduce((s2, c) => s2 + (+c.mg || 0), 0), log, nap: archNap((ruw.slaap || []).find((r) => +r.ronde === n))};
  });
  const metTijd = rondes.filter((x) => x.tijd != null).length;
  const gelopen = !BU.sim && e ? BU.rondesGelopen() : metTijd;
  const eindT = e ? e.tijd : new Date(BU.now());
  const st = new Date(startMs), nu = new Date();
  const naam = BU.sim ? 'Simulatie ' + DAGEN[nu.getDay()] + ' ' + dmy(nu) + ' ' + hm(nu) : 'Wedstrijd ' + DAGEN[st.getDay()] + ' ' + dmy(st);
  return {soort: BU.sim ? 'simulatie' : 'wedstrijd', naam, start: st.toISOString(), einde: eindT.toISOString(), rondes: gelopen, km: Math.round(gelopen * 6.706 * 10) / 10,
    data: JSON.stringify({v: 1, rondes, caf: ruw.caf.map((c) => ({ronde: +c.ronde, mg: +c.mg || 0, wat: c.wat || '', tijd: c.tijd || ''})), doel: BU.doel(), voorraad: archVoorraad()})};
};
/* Bewaren (of bijwerken). forceer: ook als hij eerder uit het archief verwijderd is. */
BU.archiveer = async function (forceer) {
  if (BU.archBezig) return false;
  const a = dash.data('archief'); if (a.status !== 'ok') return false;
  const ruw = archRuw(); const snap = BU.archSnap(ruw); if (!snap) return false;
  /* Een korte proef in de testmodus hoeft niet in het archief */
  if (BU.sim && new Set(ruw.log.concat(ruw.proto).map((r) => +r.ronde)).size < ARCH_SIM_MIN) return false;
  const id = archId(); const oud = a.data.find((r) => r.id === id);
  if (oud && oud.weg && !forceer) return false;
  BU.archBezig = true;
  try {
    const row = Object.assign(snap, {bron: archBron(ruw), bewaard: new Date().toISOString(), samenvatting: oud && !oud.weg && oud.samenvatting || ''});
    if (oud && !oud.weg && oud.naam && oud.naamEigen) { row.naam = oud.naam; row.naamEigen = true; }
    return await BU.restore(ARCH + '/' + id, row);
  } finally { BU.archBezig = false; }
};
/* Elke 5 s: is de wedstrijd beëindigd en is er iets bijgekomen of veranderd, dan het archief bijwerken.
   Zo komt ook een wedstrijd die al beëindigd was voor deze versie vanzelf in het archief. */
BU.archCheck = function () {
  if (!BU.gestopt() || BU.archBezig) return;
  for (const k of ['archief', 'log', 'protocol', 'cafeine', 'keuzes', 'instellingen']) if (dash.data(k).status !== 'ok') return;
  const id = archId(); const oud = rijen('archief').find((r) => r.id === id);
  if (oud && oud.weg) return;
  if (oud && oud.bron === archBron(archRuw())) return;
  BU.archiveer();
};
setInterval(BU.archCheck, 5000);
setTimeout(BU.archCheck, 1500);

BU.archRijen = () => rijen('archief').filter((r) => r && !r.weg && r.start).sort((a, b) => String(b.start).localeCompare(String(a.start)) || String(b.id).localeCompare(String(a.id)));
const archCache = {};
function archData(row) {
  const k = row.id + '|' + row.bewaard + '|' + (row.data || '').length;
  if (archCache[row.id] && archCache[row.id].k === k) return archCache[row.id].d;
  let d; try { d = JSON.parse(row.data || '{}'); } catch (e) { d = {}; }
  if (!d || !Array.isArray(d.rondes)) d = {rondes: []};
  if (!Array.isArray(d.caf)) d.caf = [];
  archCache[row.id] = {k, d}; return d;
}
const mmssS = (s) => (s == null ? '–' : mmss(s * 1000));
const gem = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const archNacht = (x) => { const h = new Date(x.start).getHours(); return h < 8 || h > 19; };
const lijstNl = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' en ' + a[a.length - 1] : a[0] || '');
/* Analyse met vaste regels: cijfers en een lijstje "Wat viel op" (k: goed | let | info) */
BU.archAnalyse = function (row, andere) {
  const d = archData(row), R = d.rondes;
  const T = R.filter((x) => x.tijd != null);
  const S = {rondes: +row.rondes || 0, km: +row.km || 0, gem: gem(T.map((x) => x.tijd))};
  if (T.length) {
    S.snel = T.reduce((a, b) => (b.tijd < a.tijd ? b : a)); S.traag = T.reduce((a, b) => (b.tijd > a.tijd ? b : a));
    S.gemRust = 3600 - S.gem; S.kortRust = 3600 - S.traag.tijd;
  }
  const dag = T.filter((x) => !archNacht(x)), nacht = T.filter(archNacht);
  S.dag = gem(dag.map((x) => x.tijd)); S.nacht = gem(nacht.map((x) => x.tijd));
  const V = R.filter((x) => x.op);
  S.volledig = V.length;
  S.khOp = gem(V.map((x) => x.op.kh)); S.naOp = gem(V.map((x) => x.op.na)); S.mlOp = gem(V.map((x) => x.op.ml));
  /* Oudere archiefrijen hebben nog geen kcal: schat dan uit koolhydraten (4 kcal per g) */
  const kcalVan = (o) => (o.kcal != null ? o.kcal : 4 * (o.kh || 0));
  S.kcalOp = gem(V.map((x) => kcalVan(x.op)));
  S.khPlan = gem(V.map((x) => x.plan.kh));
  S.caf = d.caf.reduce((s2, c) => s2 + (+c.mg || 0), 0) || R.reduce((s2, x) => s2 + (+x.caf || 0), 0);
  const L = R.filter((x) => x.log);
  const sc = (k) => gem(L.map((x) => x.log[k]).filter((v) => v != null && v !== '').map(Number).filter((v) => v >= 1 && v <= 3));
  S.maag = sc('maag'); S.energie = sc('energie'); S.slaperig = sc('slaperig');
  const naps = R.filter((x) => x.nap);
  S.naps = naps.length; S.napMin = naps.reduce((s2, x) => s2 + (x.nap.min || 0), 0);
  S.wegzakken = L.filter((x) => x.log.wegzakken === 'ja').length;
  /* Per product: hoe vaak gepland en hoe vaak op */
  const P = {};
  for (const x of R) for (const it of x.items) {
    if (!it.op) continue;
    const p = P[it.p] = P[it.p] || {naam: it.p, n: 0, op: 0, half: 0, niet: 0};
    p.n++; if (it.op === '✓') p.op++; else if (it.op === '½') p.half++; else p.niet++;
  }
  S.producten = Object.values(P).sort((a, b) => b.n - a.n || a.naam.localeCompare(b.naam, 'nl'));
  /* Elke regel krijgt een bron (ARCH_BRON) en het aantal rondes waarop hij steunt (n): bij weinig rondes "voorzichtig" */
  const pt = []; let B = 'data', N = null;
  const add = (k, t) => pt.push({k, t, bron: B, n: N});
  add.ctx = (b, n) => { B = b; N = n == null ? null : n; };
  if (!R.length) { add('info', 'Er staan geen rondes in deze wedstrijd.'); return {S, punten: pt, d}; }
  if (T.length < ARCH_WEINIG) add('info', 'Korte ' + (row.soort === 'simulatie' ? 'simulatie' : 'wedstrijd') + ' (' + T.length + (T.length === 1 ? ' ronde' : ' rondes') + ' met een tijd): wees voorzichtig met conclusies.');
  add.ctx('eigen', T.length);
  /* Tempo */
  if (T.length >= 8) {
    const q = Math.max(2, Math.floor(T.length / 4));
    const a = gem(T.slice(0, q).map((x) => x.tijd)), b = gem(T.slice(-q).map((x) => x.tijd));
    if (b - a >= 120) add('let', 'Rondetijd liep op: de eerste ' + q + ' rondes gemiddeld ' + mmssS(a) + ', de laatste ' + q + ' gemiddeld ' + mmssS(b) + '. Kijk of voeding of slaap daar iets mee te maken heeft.');
    else add('goed', 'Tempo bleef stabiel: de eerste ' + q + ' rondes gemiddeld ' + mmssS(a) + ', de laatste ' + q + ' gemiddeld ' + mmssS(b) + '.');
  }
  if (dag.length >= 3 && nacht.length >= 3 && Math.abs(S.nacht - S.dag) >= 90) {
    add(S.nacht > S.dag ? 'let' : 'info', '\'s Nachts gemiddeld ' + mmssS(Math.abs(S.nacht - S.dag)) + (S.nacht > S.dag ? ' trager' : ' sneller') + ' dan overdag (' + mmssS(S.nacht) + ' tegen ' + mmssS(S.dag) + ').');
  }
  /* Rust */
  add.ctx('eigen', T.length);
  const kort = T.filter((x) => 3600 - x.tijd < 300);
  if (kort.length) add('let', 'In ' + kort.length + (kort.length === 1 ? ' ronde' : ' rondes') + ' minder dan 5 minuten rust (' + rondeLijst(kort.map((x) => x.r)) + '). Kortste rust ' + mmssS(S.kortRust) + ' na ronde ' + S.traag.r + '.');
  else if (T.length >= 3) add('goed', 'Altijd minstens 5 minuten rust; gemiddeld ' + mmssS(S.gemRust) + ' in het basecamp.');
  /* Voeding tegen het doel */
  if (V.length >= 3) {
    const dk = gem(V.map((x) => x.doel.khMin)), dv = gem(V.map((x) => x.doel.vMin)), dn = gem(V.map((x) => x.doel.naMin));
    const onder = V.filter((x) => x.op.kh < x.doel.khMin);
    add.ctx('issnKh', V.length);
    if (S.khOp < dk) add('let', 'Koolhydraten: gemiddeld ' + Math.round(S.khOp) + ' g per ronde echt binnen, onder het doel van ' + Math.round(dk) + ' g. In ' + onder.length + ' van ' + V.length + ' rondes te weinig.');
    else add('goed', 'Koolhydraten: gemiddeld ' + Math.round(S.khOp) + ' g per ronde binnen, het doel (' + Math.round(dk) + ' g of meer) gehaald.' + (onder.length ? ' Wel ' + onder.length + (onder.length === 1 ? ' ronde' : ' rondes') + ' te weinig.' : ''));
    add.ctx('eigen', V.length);
    if (S.khPlan - S.khOp >= 10) add('let', 'Er bleef gemiddeld ' + Math.round(S.khPlan - S.khOp) + ' g koolhydraten per ronde liggen van wat klaarstond. Minder of makkelijker eten klaarzetten?');
    add.ctx('issnVocht', V.length);
    if (S.mlOp < dv) add('let', 'Vocht: gemiddeld ' + Math.round(S.mlOp) + ' ml per ronde, onder het doel van ' + Math.round(dv) + ' ml.');
    else add('goed', 'Vocht: gemiddeld ' + Math.round(S.mlOp) + ' ml per ronde, doel gehaald.');
    const dkc = gem(V.map((x) => (x.doel.kcalMin != null ? x.doel.kcalMin : DOEL_STD.kcalMin)));
    add.ctx('issnKcal', V.length);
    if (S.kcalOp < dkc) add('let', 'Calorieën: gemiddeld ' + Math.round(S.kcalOp) + ' kcal per ronde (dus per uur) binnen, onder het doel van ' + Math.round(dkc) + '. Het advies van sportvoedingsorganisatie ISSN voor ultralopen is 150 tot 400 kcal per uur.');
    else add('goed', 'Calorieën: gemiddeld ' + Math.round(S.kcalOp) + ' kcal per ronde (dus per uur) binnen. Het advies van sportvoedingsorganisatie ISSN voor ultralopen is 150 tot 400 kcal per uur.');
    add.ctx('issnNa', V.length);
    if (S.naOp < dn) add('let', 'Natrium: gemiddeld ' + Math.round(S.naOp) + ' mg per ronde, onder het doel van ' + Math.round(dn) + ' mg.');
  } else if (add.ctx('data', null) || true) add('info', 'Te weinig rondes waarin bij alles op, half of niet is ingevuld (' + V.length + '). Daardoor zegt de app weinig over wat er echt binnenkwam.');
  /* Producten */
  add.ctx('eigen', null);
  const slecht = S.producten.filter((p) => p.n >= 3 && (p.niet + p.half / 2) / p.n >= 0.4);
  for (const p of slecht.slice(0, 4)) add('let', p.naam + ' ging vaak niet op: ' + p.op + ' van ' + p.n + ' keer helemaal op' + (p.half ? ', ' + p.half + ' keer half' : '') + '.');
  const goed = S.producten.filter((p) => p.n >= 3 && p.op === p.n).map((p) => p.naam);
  add.ctx('data', null);
  if (goed.length) add('goed', 'Ging altijd helemaal op: ' + lijstNl(goed.slice(0, 6)) + '.');
  /* Maag, energie en slaap */
  add.ctx('data', L.length);
  const maag = L.filter((x) => +x.log.maag === 1 || x.log.misselijk === 'erg' || x.log.misselijk === 'beetje');
  if (maag.length) {
    const tel = {};
    for (const x of maag) { const v = R.find((y) => y.r === x.r - 1); if (v) for (const it of v.items) if (it.op !== '✗') tel[it.p] = (tel[it.p] || 0) + 1; }
    const top = Object.keys(tel).sort((a, b) => tel[b] - tel[a]).slice(0, 3);
    add('let', 'Maag slecht of misselijk in ' + rondeLijst(maag.map((x) => x.r)) + '.' + (top.length ? ' In de ronde ervoor kreeg de loper vaak: ' + lijstNl(top) + '.' : ''));
  } else if (L.length >= 3) add('goed', 'Geen maagklachten gelogd.');
  const leeg = L.filter((x) => +x.log.energie === 1);
  if (leeg.length) {
    const weinig = leeg.filter((x) => { const v = R.find((y) => y.r === x.r - 1); return v && v.op && v.op.kh < v.doel.khMin; });
    add('let', 'Energie leeg in ' + rondeLijst(leeg.map((x) => x.r)) + '.' + (weinig.length ? ' In ' + weinig.length + ' daarvan kwam de ronde ervoor te weinig koolhydraten binnen.' : ''));
  }
  const slaap = L.filter((x) => +x.log.slaperig >= 3);
  if (slaap.length) {
    const metCaf = slaap.filter((x) => R.some((y) => y.r === x.r && y.caf > 0)).length;
    add('let', 'Erg slaperig in ' + rondeLijst(slaap.map((x) => x.r)) + (metCaf ? '; ' + metCaf + ' keer is toen cafeïne gegeven' : '') + '.');
  }
  add.ctx('issnCaf', null);
  if (S.caf) add('info', 'Cafeïne totaal ' + S.caf + ' mg.');
  archSlaap(R, S, add);
  /* Plassen */
  add.ctx('plas', L.length);
  const donker = L.filter((x) => x.log.plasKleur === 'donkergeel' || x.log.plasKleur === 'oranje/bruin');
  if (donker.length) add('let', 'Donkere plas in ' + rondeLijst(donker.map((x) => x.r)) + ': teken van te weinig drinken.');
  let droog = 0, maxDroog = 0, eindDroog = 0;
  for (const x of R) { const p = x.log && x.log.plas; if (p && p !== 'nee' && p !== '0') droog = 0; else droog++; if (droog > maxDroog) { maxDroog = droog; eindDroog = x.r; } }
  if (L.length >= 6 && maxDroog >= 6) add('let', maxDroog + ' rondes achter elkaar niet geplast (tot ronde ' + eindDroog + ').');
  /* Tegen je eigen eerdere wedstrijden */
  if (andere) archNormPunten(S, archNorm(row, andere), add);
  /* Hoe compleet */
  const nietGelogd = R.length - L.length;
  add.ctx('data', null);
  if (nietGelogd > 0) add('info', nietGelogd + ' van ' + R.length + ' rondes niet gelogd. De analyse is daardoor minder zeker.');
  return {S, punten: pt, d};
};

/* Waar elke regel op steunt (getoond onder de regel en in Deel met Claude) */
const ARCH_BRON = {
  issnKh: 'Bron: sportvoedingsorganisatie ISSN, standpunt ultralopen (Tiller e.a. 2019): 30 tot 50 g koolhydraten per uur. Het doel zelf stel je in bij Meer › Wedstrijd › Doel per ronde.',
  issnVocht: 'Bron: sportvoedingsorganisatie ISSN, ultralopen (2019): 450 tot 750 ml vocht per uur.',
  issnNa: 'Bron: sportvoedingsorganisatie ISSN, ultralopen (2019): natrium 500 tot 700 mg per liter drinken.',
  issnKcal: 'Bron: sportvoedingsorganisatie ISSN, ultralopen (2019): 150 tot 400 kcal per uur.',
  issnCaf: 'Bron: sportvoedingsorganisatie ISSN, ultralopen (2019): cafeïne vooral later in de race en bij slaaptekort, herhaald in kleine doses (1 tot 2 mg per kg).',
  plas: 'Bron: plaskleur als maat voor vocht (urinekleurkaart, Armstrong e.a. 1994). Grenzen in rondes zelf gekozen.',
  vlag: 'Veiligheid: staat op de lijst Rode vlag van de crew.',
  nap: 'Eigen rekenregel: 2 rondes ervoor tegen 2 erna. Zegt niet of het dóór de nap of cafeïne kwam.',
  norm: 'Vergeleken met jouw eerdere wedstrijden en simulaties in het archief.',
  eigen: 'Grens zelf gekozen in de app, niet uit onderzoek.',
  data: ''
};
const ARCH_WEINIG = 6; /* minder rondes dan dit: "voorzichtig, weinig gegevens" */
/* Jouw eigen norm: gemiddelden uit eerdere archiefrijen (minstens 6 rondes met tijd), zonder deze */
function archNorm(row, andere) {
  const rs = (andere || []).filter((r) => r.id !== row.id).map((r) => BU.archAnalyse(r).S).filter((S2) => S2.gem != null && S2.rondes >= ARCH_WEINIG);
  if (rs.length < 2) return null;
  const g = (k) => { const a = rs.map((x) => x[k]).filter((v) => v != null && isFinite(v)); return a.length >= 2 ? gem(a) : null; };
  return {n: rs.length, gem: g('gem'), gemRust: g('gemRust'), khOp: g('khOp'), mlOp: g('mlOp'), kcalOp: g('kcalOp'), slaperig: g('slaperig'), maag: g('maag')};
}
function archNormPunten(S, N, add) {
  if (!N) return;
  add.ctx('norm', null);
  const nn = ' (' + N.n + ' eerdere)';
  if (S.gem != null && N.gem != null && Math.abs(S.gem - N.gem) >= 60) add(S.gem < N.gem ? 'goed' : 'let', 'Rondetijd gemiddeld ' + mmssS(Math.abs(S.gem - N.gem)) + (S.gem < N.gem ? ' sneller' : ' trager') + ' dan je eerdere wedstrijden: ' + mmssS(S.gem) + ' tegen ' + mmssS(N.gem) + nn + '.');
  else if (S.gem != null && N.gem != null) add('info', 'Rondetijd vergelijkbaar met je eerdere wedstrijden: ' + mmssS(S.gem) + ' tegen ' + mmssS(N.gem) + nn + '.');
  if (S.khOp != null && N.khOp != null && Math.abs(S.khOp - N.khOp) >= 5) add(S.khOp > N.khOp ? 'goed' : 'let', 'Koolhydraten binnen: ' + Math.round(S.khOp) + ' g per ronde tegen ' + Math.round(N.khOp) + ' g eerder' + nn + '.');
  if (S.mlOp != null && N.mlOp != null && Math.abs(S.mlOp - N.mlOp) >= 75) add(S.mlOp > N.mlOp ? 'goed' : 'let', 'Vocht binnen: ' + Math.round(S.mlOp) + ' ml per ronde tegen ' + Math.round(N.mlOp) + ' ml eerder' + nn + '.');
  if (S.slaperig != null && N.slaperig != null && Math.abs(S.slaperig - N.slaperig) >= 0.3) add(S.slaperig < N.slaperig ? 'goed' : 'let', 'Gemiddeld ' + (S.slaperig < N.slaperig ? 'minder' : 'meer') + ' slaperig dan eerder: ' + komma(S.slaperig) + ' tegen ' + komma(N.slaperig) + nn + '.');
  if (S.maag != null && N.maag != null && Math.abs(S.maag - N.maag) >= 0.3) add(S.maag > N.maag ? 'goed' : 'let', 'Maag gemiddeld ' + (S.maag > N.maag ? 'beter' : 'slechter') + ' dan eerder: ' + komma(S.maag) + ' tegen ' + komma(N.maag) + nn + '.');
}
/* Slaap: wanneer de slaperigheid begon (per nacht), wegzakken, en wat een powernap of cafeïne deed */
function archSlaap(R, S, add) {
  const sl = (x) => (x && x.log && +x.log.slaperig >= 1 ? +x.log.slaperig : null);
  const tijdVan = (a) => gem(a.filter((x) => x && x.tijd != null).map((x) => x.tijd));
  const slVan = (a) => gem(a.map(sl).filter((v) => v != null));
  /* Per nacht (een nacht hoort bij de avond ervoor): eerste ronde met slaperig beetje of erg */
  const nachten = {};
  for (const x of R) { if (!archNacht(x)) continue; const d = new Date(new Date(x.start).getTime() - 12 * H); const k = dmy(d); (nachten[k] = nachten[k] || []).push(x); }
  const begin = Object.keys(nachten).map((k, i) => { const x = nachten[k].find((y) => sl(y) >= 2); return x ? 'nacht ' + (i + 1) + ' vanaf ' + hm(new Date(x.start)) + ' (ronde ' + x.r + ')' : ''; }).filter(Boolean);
  add.ctx('data', null);
  if (begin.length) add('info', 'Slaperig (beetje of erg): ' + lijstNl(begin) + '.');
  const weg = R.filter((x) => x.log && x.log.wegzakken === 'ja');
  add.ctx('vlag', null);
  if (weg.length) add('let', 'Wegzakken of hallucineren in ' + rondeLijst(weg.map((x) => x.r)) + '. Dat is een rode vlag: plan eerder een powernap.');
  const naps = R.filter((x) => x.nap);
  add.ctx('data', null);
  if (naps.length) {
    add('info', naps.length + (naps.length === 1 ? ' powernap' : ' powernaps') + ', samen ' + S.napMin + ' min (' + rondeLijst(naps.map((x) => x.r)) + ').');
    add.ctx('nap', 2);
    for (const x of naps.slice(0, 4)) {
      const i = R.indexOf(x); const voor = R.slice(Math.max(0, i - 1), i + 1), na = R.slice(i + 1, i + 3);
      if (!na.length) continue;
      const tv = tijdVan(voor), tn = tijdVan(na), sv = slVan(voor), sn = slVan(na);
      const delen = [];
      if (tv != null && tn != null) delen.push('rondetijd ' + mmssS(tv) + ' → ' + mmssS(tn));
      if (sv != null && sn != null) delen.push('slaperig ' + komma(sv) + ' → ' + komma(sn));
      if (!delen.length) continue;
      const beter = (tn != null && tv != null && tn < tv - 30) || (sn != null && sv != null && sn < sv - 0.4);
      const slechter = (tn != null && tv != null && tn > tv + 60) || (sn != null && sv != null && sn > sv + 0.4);
      add(beter && !slechter ? 'goed' : slechter ? 'let' : 'info', 'Na de powernap in ronde ' + x.r + ' (' + x.nap.min + ' min): ' + delen.join(', ') + ' (2 rondes ervoor tegen 2 erna).');
    }
  } else if (R.some((x) => sl(x) >= 3) && (add.ctx('eigen', null) || true)) add('let', 'Wel erg slaperig, maar geen powernap gelogd. Probeer de volgende keer een nap van 5 tot 10 min.');
  /* Cafeïne tegen slaperigheid */
  add.ctx('nap', null);
  const caf = R.filter((x) => x.caf > 0 && sl(x) != null);
  const eff = caf.map((x) => { const i = R.indexOf(x); const sn = slVan(R.slice(i + 1, i + 3)); return sn == null ? null : sn - sl(x); }).filter((v) => v != null);
  if (eff.length >= 2) {
    const g = gem(eff); add.ctx('nap', eff.length < 6 ? eff.length : null);
    add(g <= -0.4 ? 'goed' : g >= 0.4 ? 'let' : 'info', 'Na cafeïne werd slaperig gemiddeld ' + (g <= -0.4 ? 'beter' : g >= 0.4 ? 'slechter' : 'niet anders') + ' (' + eff.length + ' keer, ' + (g > 0 ? '+' : '') + komma(g) + ' op de schaal 1 tot 3 in de 2 rondes erna).');
  }
}
/* Tabel per ronde (CSV en voor Claude) */
const ARCH_LOG = ['plas', 'plasKleur', 'poep', 'poepSoort', 'maag', 'energie', 'slaperig', 'wegzakken', 'misselijk', 'kramp', 'temp', 'dorst', 'helder', 'pijn', 'voeten', 'opmerking'];
function archTabel(d) {
  const kop = ['ronde', 'start', "nacht", 'rondetijd', 'rust', 'binnen', 'gepland', 'op', 'kh_gepland', 'kh_op', 'na_op', 'ml_op', 'kcal_gepland', 'kcal_op', 'doel_kh', 'cafeine', 'powernap_min'].concat(ARCH_LOG);
  const opT = (it) => it.op === '✓' ? 'op' : it.op === '½' ? 'half' : it.op === '✗' ? 'niet' : '?';
  const r = d.rondes.map((x) => {
    const st = new Date(x.start), b = x.binnen ? new Date(x.binnen) : null;
    return [x.r, hm(st), archNacht(x) ? 'ja' : 'nee', mmssS(x.tijd), x.tijd == null ? '' : mmssS(3600 - x.tijd), b && !isNaN(b) ? hms(b) : '',
      x.items.map((it) => LIJSTEN.find((L) => L.k === it.l).naam.toLowerCase() + ': ' + itemNaam(it)).join(' | '),
      x.items.map((it) => itemNaam(it) + ' ' + opT(it)).join(' | '),
      Math.round(x.plan.kh), x.op ? Math.round(x.op.kh) : '', x.op ? Math.round(x.op.na) : '', x.op ? Math.round(x.op.ml) : '', Math.round(x.plan.kcal != null ? x.plan.kcal : 4 * x.plan.kh), x.op ? Math.round(x.op.kcal != null ? x.op.kcal : 4 * x.op.kh) : '', x.doel.khMin + '-' + x.doel.khMax, x.caf || 0, x.nap ? x.nap.min : '']
      .concat(ARCH_LOG.map((k) => (x.log && x.log[k] != null ? x.log[k] : '')));
  });
  return [kop].concat(r);
}
const csvVan = (t) => '﻿' + t.map((r) => r.map((v) => { const s = v == null ? '' : String(v); return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(';')).join('\r\n');
const bestandNaam = (row, ext) => slug(row.naam || 'wedstrijd') + '.' + ext;
BU.archVoorClaude = function (row) {
  const {S, punten, d} = BU.archAnalyse(row, BU.archRijen());
  const st = new Date(row.start), ei = new Date(row.einde);
  const dl = d.doel || BU.DOEL_STD;
  const regels = [
    '# Crewdashboard backyard ultra: ' + row.naam,
    '',
    'Vraag aan Claude: schrijf in gewoon Nederlands een korte samenvatting van deze ' + (row.soort === 'simulatie' ? 'simulatie' : 'wedstrijd') + ' voor de loper en de crew. Wat werkte wel en niet qua voeding (koolhydraten, natrium, vocht, producten), tempo, rust in het basecamp, maag, energie en slaap (slaperigheid, powernaps, cafeïne, wegzakken)? Sluit af met concrete aandachtspunten voor de volgende keer. Een ronde is 6,706 km en start elk heel uur; rust = 60 min min de rondetijd.',
    '',
    'Soort: ' + row.soort,
    'Start ronde 1: ' + DAGEN[st.getDay()] + ' ' + dmy(st) + ' ' + hm(st),
    'Einde: ' + (isNaN(ei) ? '?' : DAGEN[ei.getDay()] + ' ' + dmy(ei) + ' ' + hm(ei)),
    'Rondes gelopen: ' + S.rondes + ' (' + getal(S.km) + ' km)',
    'Doel per ronde bij de start: ' + BU.doelKort(dl),
    'Gemiddelde rondetijd: ' + mmssS(S.gem) + ' · overdag ' + mmssS(S.dag) + ' · \'s nachts ' + mmssS(S.nacht),
    'Gemiddeld per ronde echt binnen (' + S.volledig + ' rondes volledig ingevuld): ' + (S.khOp == null ? '?' : Math.round(S.khOp) + ' g koolhydraten, ' + Math.round(S.naOp) + ' mg natrium, ' + Math.round(S.mlOp) + ' ml, ' + Math.round(S.kcalOp) + ' kcal'),
    'Ter vergelijking, ISSN position stand ultralopen (Tiller e.a. 2019): 150 tot 400 kcal per uur, 30 tot 50 g koolhydraten per uur, 450 tot 750 ml vocht per uur, natrium 500 tot 700 mg per liter.',
    'Cafeïne totaal: ' + S.caf + ' mg',
    'Powernaps: ' + S.naps + ' (samen ' + S.napMin + ' min) · rondes met wegzakken of hallucineren: ' + S.wegzakken,
    '',
    '## Wat de app opviel',
    ...punten.map((p) => '• ' + (p.k === 'let' ? 'Let op: ' : p.k === 'goed' ? 'Goed: ' : '') + p.t + (p.n != null && p.n < ARCH_WEINIG ? ' [voorzichtig: ' + p.n + ' rondes]' : '') + (ARCH_BRON[p.bron] ? ' [' + ARCH_BRON[p.bron] + ']' : '')),
    '',
    '## Producten (keer gepland met op/half/niet ingevuld)',
    ...S.producten.map((p) => '• ' + p.naam + ': ' + p.n + ' keer, ' + p.op + ' op, ' + p.half + ' half, ' + p.niet + ' niet'),
    '',
    '## Per ronde (puntkomma gescheiden)',
    ...archTabel(d).map((r) => r.map((v) => String(v == null ? '' : v).replace(/[;\r\n]+/g, ' ')).join(';')),
    ''
  ];
  if (row.samenvatting) regels.push('## Eerdere samenvatting', row.samenvatting, '');
  return regels.join('\r\n');
};
async function archBewaarBestand(naam, data, fb) {
  try {
    const dl = await claude.use('downloads'); if (!dl) throw new Error('x');
    await dl.save({filename: naam, data});
    return true;
  } catch (e) { if (fb) { fb.value = data; fb.hidden = false; fb.scrollIntoView({block: 'center'}); } return false; }
}

/* ---------- Archief: tekenen ---------- */
BU.archOpen = null; BU.archWeg = null;
const tegel = (k, v, s) => { const t = mk('div', 'bu-tile'); t.append(mk('div', 'k', k), mk('div', 'v', v)); if (s) t.append(mk('div', 's', s)); return t; };
function archLijst() {
  const box = mk('section', 'bu-card bu-arch-top');
  const h = mk('div', 'bu-card-h'); h.append(mk('h2', null, 'Archief')); box.append(h);
  box.append(mk('p', 'bu-muted', 'Elke beëindigde wedstrijd en elke simulatie van minstens ' + ARCH_SIM_MIN + ' rondes uit de testmodus wordt hier vanzelf bewaard. Tik er een aan om terug te kijken.'));
  const w = BU.archWeg;
  if (w && Date.now() < w.tot) {
    const m = mk('p', 'bu-msg bu-ok', null, {role: 'status'}); m.append(tn('✓ Verwijderd: ' + w.row.naam + '. '));
    const u = mk('button', 'bu-linkbtn', 'Ongedaan maken', {type: 'button'});
    u.addEventListener('click', async () => { BU.archWeg = null; await BU.restore(ARCH + '/' + w.id, w.row); dash.draw('archief'); });
    m.append(u); box.append(m);
  }
  const alle = BU.archRijen(); const sims = alle.filter((r) => r.soort === 'simulatie').length;
  const toon = BU.archToonSim();
  if (sims) {
    const lab = mk('label', 'bu-togglechip'); const cb = mk('input', null, null, {type: 'checkbox'}); cb.checked = toon;
    cb.addEventListener('change', () => { try { localStorage.setItem('bu-arch-sim', cb.checked ? 'ja' : 'nee'); } catch (e) {} dash.draw('archief'); });
    lab.append(cb, tn('Toon simulaties (' + sims + ')'));
    const rw = mk('div', 'bu-row'); rw.style.marginTop = '8px'; rw.append(lab); box.append(rw);
  }
  const rows = toon ? alle : alle.filter((r) => r.soort !== 'simulatie');
  if (!rows.length && alle.length) box.append(mk('p', 'bu-muted', 'Alleen simulaties bewaard. Zet Toon simulaties aan om ze te zien.'));
  else if (!rows.length) box.append(mk('p', 'bu-muted', 'Nog niets bewaard. Na Wedstrijd beëindigen (Meer › Wedstrijd) of Stop test komt het hier.'));
  const lijst = mk('div', 'bu-arch-lijst');
  for (const r of rows) {
    const b = mk('button', 'bu-kline btn bu-arch-item', null, {type: 'button'});
    const t = mk('span', 'bu-arch-t'); t.append(mk('b', null, r.naam || 'Wedstrijd'));
    const ei = new Date(r.einde);
    const S = BU.archAnalyse(r).S;
    t.append(mk('small', 'bu-muted', [(+r.rondes || 0) + (+r.rondes === 1 ? ' ronde' : ' rondes') + ' · ' + getal(+r.km || 0) + ' km', S.gem != null ? 'gemiddeld ' + mmssS(S.gem) : '', isNaN(ei) ? '' : 'tot ' + dmy(ei) + ' ' + hm(ei)].filter(Boolean).join(' · ')));
    b.append(t);
    if (r.soort === 'simulatie') b.append(mk('span', 'bu-kchip', 'simulatie'));
    if (r.samenvatting) b.append(mk('span', 'bu-kchip ok', 'samenvatting'));
    b.addEventListener('click', () => { BU.archOpen = r.id; dash.draw('archief'); window.scrollTo({top: 0}); });
    lijst.append(b);
  }
  box.append(lijst);
  const uit = [box];
  /* Naast elkaar: de laatste 4 met tijden, om wedstrijden en simulaties te vergelijken */
  const verg = rows.filter((r) => BU.archAnalyse(r).S.gem != null).slice(0, 4);
  if (verg.length >= 2) {
    const c = mk('section', 'bu-card bu-arch-wide');
    c.append(mk('h2', null, 'Naast elkaar'), mk('p', 'bu-muted', 'De laatste ' + verg.length + ' met rondetijden. Per ronde gemiddeld; koolhydraten, vocht en kcal is wat echt op ging.'));
    const tbl = mk('table', 'bu-nodig bu-verg'); const th = mk('tr'); th.append(mk('th'));
    const kort = (r) => { const t = new Date(r.start); const b = new Date(r.bewaard); const d = r.soort === 'simulatie' && !isNaN(b) ? b : t;
      return (r.soort === 'simulatie' ? 'Sim ' : '') + (isNaN(d) ? '?' : pad(d.getDate(), 2) + '-' + pad(d.getMonth() + 1, 2)); };
    verg.forEach((r, i) => th.append(mk('th', 'n', kort(r), {title: r.naam || ''})));
    tbl.append(th);
    const S = verg.map((r) => BU.archAnalyse(r).S);
    const r1 = (v) => (v == null || !isFinite(v) ? '–' : (Math.round(v * 10) / 10).toLocaleString('nl-NL'));
    const r0 = (v) => (v == null || !isFinite(v) ? '–' : Math.round(v).toLocaleString('nl-NL'));
    const RIJ = [['Rondes', (x) => String(x.rondes)], ['Rondetijd', (x) => mmssS(x.gem)], ['Rust', (x) => mmssS(x.gemRust)], ['Dag', (x) => mmssS(x.dag)], ['Nacht', (x) => mmssS(x.nacht)],
      ['Koolhydraten (g)', (x) => r0(x.khOp)], ['Vocht (ml)', (x) => r0(x.mlOp)], ['kcal', (x) => r0(x.kcalOp)], ['Cafeïne (mg)', (x) => r0(x.caf)],
      ['Maag (1 tot 3)', (x) => r1(x.maag)], ['Slaperig (1 tot 3)', (x) => r1(x.slaperig)], ['Powernaps', (x) => (x.naps ? x.naps + ' (' + r0(x.napMin) + ' min)' : '0')]];
    for (const [l, f] of RIJ) { const tr = mk('tr'); tr.append(mk('td', null, l)); for (const x of S) tr.append(mk('td', 'n', f(x))); tbl.append(tr); }
    const w = mk('div', 'bu-tablewrap'); w.append(tbl); c.append(w); uit.push(c);
  }
  return uit;
}
function archDetail(row) {
  const {S, punten, d} = BU.archAnalyse(row, BU.archRijen());
  const R = d.rondes; const uit = [];
  /* Kop */
  const kop = mk('section', 'bu-card bu-arch-top');
  const terug = mk('button', 'bu-linkbtn', '‹ Alle wedstrijden', {type: 'button'});
  terug.addEventListener('click', () => { BU.archOpen = null; dash.draw('archief'); window.scrollTo({top: 0}); });
  kop.append(terug);
  const h = mk('div', 'bu-card-h'); h.append(mk('h2', null, row.naam || 'Wedstrijd'));
  if (row.soort === 'simulatie') h.append(mk('span', 'bu-kchip', 'simulatie'));
  kop.append(h);
  const st = new Date(row.start), ei = new Date(row.einde);
  kop.append(mk('p', 'bu-muted', 'Start ronde 1 ' + DAGEN[st.getDay()] + ' ' + dmy(st) + ' ' + hm(st) + (isNaN(ei) ? '' : ' · einde ' + DAGEN[ei.getDay()] + ' ' + dmy(ei) + ' ' + hm(ei)) + '.'));
  const nd = mk('details', 'bu-more'); nd.append(mk('summary', null, 'Naam wijzigen'));
  const nr = mk('div', 'bu-row'); const ni = mk('input', 'bu-in', null, {type: 'text', 'aria-label': 'Naam', maxlength: '80'}); ni.value = row.naam || ''; ni.style.flex = '1 1 200px'; ni.style.width = 'auto';
  const nb = knop('Opslaan', '', async () => { const v = ni.value.trim(); if (!v) return; await BU.restore(ARCH + '/' + row.id, Object.assign({}, row, {naam: v, naamEigen: true})); dash.draw('archief'); });
  nr.append(ni, nb); nd.append(nr); kop.append(nd);
  const tiles = mk('div', 'bu-stats');
  tiles.append(
    tegel('Rondes gelopen', String(S.rondes), getal(S.km) + ' km'),
    tegel('Gem. rondetijd', mmssS(S.gem)),
    tegel('Gem. rust', mmssS(S.gemRust), 'tijd in het basecamp'),
    tegel('Snelste ronde', S.snel ? mmssS(S.snel.tijd) : '–', S.snel ? 'ronde ' + S.snel.r : ''),
    tegel('Langzaamste ronde', S.traag ? mmssS(S.traag.tijd) : '–', S.traag ? 'ronde ' + S.traag.r : ''),
    tegel('Kortste rust', S.kortRust != null ? mmssS(S.kortRust) : '–', S.traag ? 'na ronde ' + S.traag.r : ''),
    tegel('Overdag', mmssS(S.dag), 'gem. rondetijd 8 tot 20 uur'),
    tegel('\'s Nachts', mmssS(S.nacht), 'gem. rondetijd'),
    tegel('Koolhydraten per ronde', S.khOp == null ? '–' : Math.round(S.khOp) + ' g', 'echt binnen, ' + S.volledig + ' rondes'),
    tegel('Vocht per ronde', S.mlOp == null ? '–' : Math.round(S.mlOp) + ' ml', 'echt binnen'),
    tegel('Natrium per ronde', S.naOp == null ? '–' : Math.round(S.naOp) + ' mg', 'echt binnen'),
    tegel('Kcal per ronde', S.kcalOp == null ? '–' : String(Math.round(S.kcalOp)), 'echt binnen, advies 150 tot 400'),
    tegel('Cafeïne', S.caf + ' mg', 'totaal'),
    tegel('Gem. maag', S.maag == null ? '–' : komma(S.maag), '1 slecht, 3 goed'),
    tegel('Gem. energie', S.energie == null ? '–' : komma(S.energie), '1 leeg, 3 goed'),
    tegel('Gem. slaperig', S.slaperig == null ? '–' : komma(S.slaperig), '1 wakker, 3 erg'),
    tegel('Powernaps', String(S.naps), S.napMin + ' min samen'),
    tegel('Wegzakken', String(S.wegzakken), S.wegzakken === 1 ? 'ronde' : 'rondes')
  );
  kop.append(tiles);
  uit.push(kop);
  /* Wat viel op */
  const wv = mk('section', 'bu-card');
  wv.append(mk('h2', null, 'Wat viel op'), mk('p', 'bu-muted', 'Uitgerekend door de app met vaste regels uit de rondelog. Onder elke regel staat waar hij op steunt: onderzoek, je eigen eerdere wedstrijden, of een grens die de app zelf kiest. Na 2 wedstrijden of simulaties van minstens ' + ARCH_WEINIG + ' rondes vergelijkt de app ook met jouw eigen gemiddelde.'));
  const ul = mk('ul', 'bu-arch-punten');
  for (const p of punten) {
    const li = mk('li', p.k); const t = mk('span', 'bu-arch-pt'); t.append(mk('span', null, p.t));
    if (p.n != null && p.n < ARCH_WEINIG) t.append(mk('small', 'bu-arch-weinig', 'Voorzichtig: steunt op ' + p.n + (p.n === 1 ? ' ronde' : ' rondes') + '.'));
    if (ARCH_BRON[p.bron]) t.append(mk('small', 'bu-muted', ARCH_BRON[p.bron]));
    li.append(mk('span', 'bu-arch-ic', p.k === 'goed' ? '✓' : p.k === 'let' ? '!' : 'i', {'aria-hidden': 'true'}), t); ul.append(li);
  }
  wv.append(ul); uit.push(wv);
  /* Samenvatting */
  const sv = mk('section', 'bu-card');
  sv.append(mk('h2', null, 'Samenvatting en lessen'));
  sv.append(mk('p', 'bu-muted', 'Tik op Deel met Claude: dat maakt een bestand met alle gegevens van deze wedstrijd. Geef dat bestand aan Claude en vraag om een samenvatting. Plak het antwoord hieronder en tik op Opslaan; de hele crew ziet het dan.'));
  const ta = mk('textarea', 'bu-in', null, {rows: '8', 'aria-label': 'Samenvatting'});
  ta.value = BU.archConcept && BU.archConcept.id === row.id ? BU.archConcept.t : row.samenvatting || '';
  ta.addEventListener('input', () => { BU.archConcept = {id: row.id, t: ta.value}; });
  const ok = mk('p', 'bu-msg bu-ok', '✓ Opgeslagen'); ok.hidden = true;
  const fb = mk('textarea', 'bu-in', null, {rows: '6', 'aria-label': 'Tekst om te kopiëren'}); fb.hidden = true; fb.style.marginTop = '8px';
  const rij = mk('div', 'bu-row');
  rij.append(
    knop('Opslaan', 'pri', async () => { BU.archConcept = null; const r2 = rijen('archief').find((x) => x.id === row.id) || row; await BU.restore(ARCH + '/' + row.id, Object.assign({}, r2, {samenvatting: ta.value.trim()})); ok.hidden = false; setTimeout(() => { ok.hidden = true; }, 3000); }),
    knop('Deel met Claude', '', () => archBewaarBestand(bestandNaam(row, 'txt'), BU.archVoorClaude(row), fb)),
    knop('Kopieer tekst', 'ghost', async () => { const t = BU.archVoorClaude(row); try { await navigator.clipboard.writeText(t); ok.textContent = '✓ Gekopieerd. Plak het in een gesprek met Claude.'; ok.hidden = false; setTimeout(() => { ok.hidden = true; ok.textContent = '✓ Opgeslagen'; }, 4000); } catch (e) { fb.value = t; fb.hidden = false; fb.select(); } })
  );
  sv.append(ta, rij, ok, fb); uit.push(sv);
  /* Grafieken */
  const pr = R.map((x) => Object.assign({ronde: x.r}, x));
  const nacht = new Set(R.filter(archNacht).map((x) => x.r));
  const g1 = mk('section', 'bu-card'); g1.append(mk('h2', null, 'Rondetijd en rust (minuten)'));
  const c1 = mk('div', 'bu-chart'); g1.append(c1, legenda([['#60a5fa', 'Rondetijd'], ['#34d399', 'Rust'], ['#1c2636', '\'s nachts']])); uit.push(g1);
  const g2 = mk('section', 'bu-card'); g2.append(mk('h2', null, 'Koolhydraten per ronde (g)'));
  const c2 = mk('div', 'bu-chart'); g2.append(c2, legenda([['#fbbf24', 'Klaargezet'], ['#f87171', 'Echt binnen'], ['#64748b', 'Doel (min)']])); uit.push(g2);
  const g3 = mk('section', 'bu-card'); g3.append(mk('h2', null, 'Maag, energie en slaperig'));
  const c3 = mk('div', 'bu-chart'); g3.append(c3, legenda([['#f59e0b', 'Maag'], ['#34d399', 'Energie'], ['#a78bfa', 'Slaperig']])); uit.push(g3);
  BU.archGrafieken = () => {
    const o = {status: 'ok', nacht};
    lineChart(c1, pr, [{name: 'Rondetijd', color: '#60a5fa', get: (r) => (r.tijd == null ? null : r.tijd / 60), fmt: (r) => mmssS(r.tijd)},
      {name: 'Rust', color: '#34d399', get: (r) => (r.tijd == null ? null : (3600 - r.tijd) / 60), fmt: (r) => (r.tijd == null ? '–' : mmssS(3600 - r.tijd))}], [0, 60], 'Rondetijd en rust', o);
    lineChart(c2, pr, [{name: 'Klaargezet', color: '#fbbf24', get: (r) => Math.round(r.plan.kh)}, {name: 'Echt binnen', color: '#f87171', get: (r) => (r.op ? Math.round(r.op.kh) : null)},
      {name: 'Doel (min)', color: '#64748b', get: (r) => r.doel.khMin}], null, 'Koolhydraten', o);
    const g = (k) => (r) => (r.log && r.log[k] != null && r.log[k] !== '' ? +r.log[k] : null);
    lineChart(c3, pr, [{name: 'Maag', color: '#f59e0b', get: g('maag')}, {name: 'Energie', color: '#34d399', get: g('energie')}, {name: 'Slaperig', color: '#a78bfa', get: g('slaperig')}], [1, 3], 'Maag, energie en slaperig', o);
  };
  /* Producten */
  if (S.producten.length) {
    const pc = mk('section', 'bu-card'); pc.append(mk('h2', null, 'Producten'), mk('p', 'bu-muted', 'Hoe vaak gepland en hoe vaak op, half of niet (alleen waar het is ingevuld).'));
    const t = mk('div', 'bu-arch-prod');
    for (const p of S.producten) {
      const r = mk('div', 'bu-arch-prow');
      const pct = Math.round(100 * (p.op + p.half / 2) / p.n);
      r.append(mk('span', null, p.naam), mk('span', 'bu-num ' + (pct >= 80 ? 'bu-ok' : pct >= 50 ? 'bu-wa' : 'bu-ba'), pct + '%'), mk('small', 'bu-muted', p.n + '× · ' + p.op + ' op · ' + p.half + ' half · ' + p.niet + ' niet'));
      t.append(r);
    }
    pc.append(t); uit.push(pc);
  }
  /* Voorraad: wat er was, wat op ging en wat er over bleef */
  if (Array.isArray(d.voorraad) && d.voorraad.length) {
    const vc0 = mk('section', 'bu-card'); vc0.append(mk('h2', null, 'Voorraad'), mk('p', 'bu-muted', 'In porties: bij de start, gegeven, bijgevuld en over aan het eind. Handig om de volgende keer genoeg (en niet te veel) mee te nemen.'));
    const t = mk('div', 'bu-arch-prod');
    for (const x of d.voorraad) {
      const r = mk('div', 'bu-arch-prow');
      r.append(mk('span', null, x.p), mk('span', 'bu-num', getal(x.gegeven) + ' gegeven'), mk('small', 'bu-muted', 'begin ' + getal(x.begin) + (x.bijgevuld ? ' · bijgevuld ' + getal(x.bijgevuld) : '') + (x.weg ? ' · weg ' + getal(x.weg) : '') + ' · over ' + getal(x.eind)));
      t.append(r);
    }
    vc0.append(t); uit.push(vc0);
  }
  /* Rondes */
  const rc = mk('section', 'bu-card bu-arch-wide');
  const rd = mk('details', 'bu-more'); rd.append(mk('summary', null, 'Alle ' + R.length + ' rondes'));
  const rl = mk('div', 'bu-arch-rondes');
  for (const x of R.slice().reverse()) {
    const r = mk('div', 'bu-arch-r');
    const l = x.log || {};
    const sc2 = ['maag', 'energie', 'slaperig'].filter((k) => +l[k] >= 1 && +l[k] <= 3).map((k) => k + ' ' + SCORE[k][+l[k] - 1]);
    r.append(mk('b', null, 'R' + x.r + ' · ' + hm(new Date(x.start)) + (archNacht(x) ? ' · nacht' : '')),
      mk('span', 'bu-num', 'rondetijd ' + mmssS(x.tijd) + (x.tijd == null ? '' : ' · rust ' + mmssS(3600 - x.tijd)) + ' · koolhydraten ' + (x.op ? Math.round(x.op.kh) + ' van ' : '? van ') + Math.round(x.plan.kh) + ' g' + (x.op && x.op.kcal != null ? ' · ' + Math.round(x.op.kcal) + ' kcal' : '')));
    if (x.items.length) r.append(mk('small', 'bu-muted', x.items.map((it) => itemNaam(it) + (it.op ? ' ' + it.op : '')).join(' · ')));
    const ov = sc2.concat([l.wegzakken === 'ja' ? 'WEGZAKKEN' : '', x.nap ? 'powernap ' + x.nap.min + ' min' : '', l.misselijk && l.misselijk !== 'nee' ? 'misselijk ' + l.misselijk : '', l.plas ? 'plas ' + l.plas + (l.plasKleur ? ' (' + l.plasKleur + ')' : '') : '', x.caf ? x.caf + ' mg cafeïne' : '', l.pijn ? 'pijn: ' + l.pijn : '', l.opmerking || '']).filter(Boolean);
    if (ov.length) r.append(mk('small', null, ov.join(' · ')));
    if (!x.log) r.append(mk('small', 'bu-wa', 'niet gelogd'));
    rl.append(r);
  }
  rd.append(rl); rc.append(rd);
  const fb2 = mk('textarea', 'bu-in', null, {rows: '6', 'aria-label': 'CSV om te kopiëren'}); fb2.hidden = true; fb2.style.marginTop = '8px';
  const er = mk('div', 'bu-row'); er.style.marginTop = '8px';
  er.append(knop('Exporteer als spreadsheet (CSV)', '', () => archBewaarBestand(bestandNaam(row, 'csv'), csvVan(archTabel(d)), fb2)));
  rc.append(er, fb2); uit.push(rc);
  /* Verwijderen */
  const vc = mk('section', 'bu-card');
  vc.append(mk('h2', null, 'Verwijderen'), mk('p', 'bu-muted', 'Haalt deze ' + (row.soort === 'simulatie' ? 'simulatie' : 'wedstrijd') + ' uit het archief, op alle toestellen van de crew. De lopende rondelog blijft staan.'));
  const vr = mk('div', 'bu-row');
  const ja = knop('Ja, verwijder', 'danger', async () => {
    const r2 = Object.assign({}, rijen('archief').find((x) => x.id === row.id) || row); delete r2.id;
    BU.archWeg = {id: row.id, row: r2, tot: Date.now() + ARCH_UNDO};
    BU.archOpen = null; BU.archConcept = null;
    await BU.restore(ARCH + '/' + row.id, {weg: true, start: row.start, soort: row.soort});
    dash.draw('archief'); window.scrollTo({top: 0});
    setTimeout(() => dash.draw('archief'), ARCH_UNDO + 500);
  });
  ja.hidden = true;
  const vb = knop('Verwijder uit archief', 'warn', () => { ja.hidden = false; vb.hidden = true; setTimeout(() => { ja.hidden = true; vb.hidden = false; }, 10000); });
  vr.append(vb, ja); vc.append(vr); uit.push(vc);
  return uit;
}
function legenda(a) { const l = mk('div', 'bu-legend'); for (const [c, t] of a) { const s2 = mk('span'); const i = mk('i'); i.style.background = c; s2.append(i, tn(t)); l.append(s2); } return l; }
dash.draw('archief', (el) => {
  const a = dash.data('archief');
  /* Niet tekenen terwijl iemand in het archief typt (crew delen of bijwerken zou het weghalen) */
  const act = document.activeElement;
  if (act && el.contains(act) && (act.tagName === 'TEXTAREA' || (act.tagName === 'INPUT' && act.type === 'text'))) { BU.archLater = true; return; }
  BU.archLater = false; BU.archGrafieken = null;
  if (a.status === 'error') { el.replaceChildren(mk('p', 'bu-ba', 'Archief kon niet laden.')); return; }
  if (a.status !== 'ok') { el.replaceChildren(mk('p', 'bu-muted', 'Archief is hier niet beschikbaar.')); return; }
  const row = BU.archOpen ? BU.archRijen().find((r) => r.id === BU.archOpen) : null;
  if (BU.archOpen && !row) BU.archOpen = null;
  el.replaceChildren(...(row ? archDetail(row) : archLijst()));
  if (BU.archGrafieken) requestAnimationFrame(() => { if (BU.archGrafieken) BU.archGrafieken(); });
});
document.addEventListener('focusout', (e) => { if (BU.archLater && e.target && e.target.closest && e.target.closest('#tab-archief')) setTimeout(() => { if (BU.archLater) dash.draw('archief'); }, 300); });
on('[data-archief]', 'click', () => { BU.archOpen = null; openTab('tab-archief'); window.scrollTo({top: 0}); });
/* =====================================================================
   Powernap met wekker (Nu, als de loper binnen is)
   data/crew/slaap/rNNN {ronde, start (ISO), wek (ISO), eind (ISO of null)}; een nap per pauze.
   Wekken uiterlijk NAP_MARGE voor de volgende start (vóór de bellen op 3 minuten). Na het wektijdstip piept
   de app elke 20 s (hooguit 6 keer) tot iemand op Wakker tikt; de bovenbalk toont "Wakker maken".
   Begint de volgende ronde terwijl de nap nog openstaat, dan telt de wektijd als einde.
   ===================================================================== */
const NAP = 'data/crew/slaap';
const NAP_MARGE = 4 * MIN, NAP_KEUZES = [5, 10, 15, 20];
BU.napRow = (n) => rijen('slaap').find((r) => +r.ronde === n && telt(r, BU.sim)) || null;
BU.napLimiet = (n) => BU.roundStart(n + 1).getTime() - NAP_MARGE;
BU.napMax = (n) => Math.floor((BU.napLimiet(n) - BU.now()) / MIN);
/* Lopende nap van de huidige ronde (nog niet wakker), of null */
BU.napActief = function () {
  const n = BU.cur(); if (n < 1 || BU.gestopt()) return null;
  const r = BU.napRow(n); return r && r.start && !r.eind ? r : null;
};
BU.napStart = async function (min) {
  const n = BU.cur(); if (n < 1) return false;
  const nu = BU.now(); const wek = Math.min(nu + min * MIN, BU.napLimiet(n));
  if (wek - nu < 2 * MIN) return false;
  BU.napBiep = 0;
  const ok = await BU.save(NAP + '/r' + pad(n, 3), {ronde: n, start: new Date(nu).toISOString(), wek: new Date(wek).toISOString(), eind: null});
  dash.draw('nap'); return ok;
};
BU.napWakker = async function () {
  const n = BU.cur(); const r = BU.napRow(n); if (!r || r.eind) return false;
  const row = Object.assign({}, r); delete row.id; delete row.test; row.eind = new Date(Math.floor(BU.now() / 1000) * 1000).toISOString();
  const ok = await BU.save(NAP + '/r' + pad(n, 3), row);
  dash.draw('nap'); return ok;
};
BU.napWis = async function (n) { const ok = await BU.del(NAP + '/r' + pad(n, 3)); dash.draw('nap'); return ok; };
const napMin = (r) => { const a = new Date(r.start).getTime(), b = new Date(r.eind || r.wek).getTime(); return isNaN(a) || isNaN(b) ? 0 : Math.max(0, Math.round((b - a) / MIN)); };
BU.napMin = napMin;
function tekenNap(el) {
  const n = BU.cur(); const r = n >= 1 ? BU.napRow(n) : null; const nu = BU.now();
  const max = n >= 1 ? BU.napMax(n) : 0;
  const key = !r ? 'k' + Math.max(-1, Math.min(max, 99)) : r.eind ? 'e' + r.eind : 's' + r.wek + (nu >= new Date(r.wek).getTime() ? 'w' : '');
  if (el.dataset.key === key) {
    const t = el.querySelector('.bu-nap-tel');
    if (t && r && !r.eind) zetTekst(t, nu < new Date(r.wek).getTime() ? 'nog ' + mmss(new Date(r.wek).getTime() - nu) : 'WAKKER MAKEN');
    return;
  }
  el.dataset.key = key;
  const h = mk('div', 'bu-card-h'); h.append(mk('h2', null, 'Powernap'));
  const uit = [h];
  if (r && r.eind) {
    const a = new Date(r.start), b = new Date(r.eind);
    uit.push(mk('p', 'bu-ok', '✓ Geslapen ' + napMin(r) + ' min (' + hm(a) + ' tot ' + hm(b) + '). Staat in de rondelog en het archief.'));
    uit.push(knop('Wissen (per ongeluk)', 'ghost sm', () => BU.napWis(n)));
  } else if (r) {
    const wek = new Date(r.wek); const voorbij = nu >= wek.getTime();
    el.dataset.slaapt = voorbij ? 'wek' : '1';
    uit.push(mk('p', null, 'Slaapt sinds ' + hm(new Date(r.start)) + ' · wekken om ' + hm(wek)));
    uit.push(mk('div', 'bu-nap-tel bu-num' + (voorbij ? ' wek' : ''), voorbij ? 'WAKKER MAKEN' : 'nog ' + mmss(wek.getTime() - nu)));
    uit.push(knop('Wakker', 'pri bu-block', () => BU.napWakker()));
    uit.push(mk('p', 'bu-muted', 'De app piept op het wektijdstip, ook als je op een ander tabblad zit. Houd het scherm aan.'));
  } else if (max < 3) {
    uit.push(mk('p', 'bu-muted', 'Geen tijd meer voor een powernap deze pauze: wekken moet uiterlijk om ' + hm(new Date(BU.napLimiet(n))) + '.'));
  } else {
    uit.push(mk('p', 'bu-muted', 'Erg slaperig? Een paar minuten slapen helpt vaak meer dan cafeïne. Wekken uiterlijk om ' + hm(new Date(BU.napLimiet(n))) + ' (4 min voor de start): nog ' + max + ' min.'));
    const rij = mk('div', 'bu-row');
    const keuzes = NAP_KEUZES.filter((m) => m < max);
    for (const m of keuzes) rij.append(knop(m + ' min', '', () => BU.napStart(m)));
    rij.append(knop('Max ' + max + ' min', 'pri', () => BU.napStart(max)));
    uit.push(rij);
  }
  if (!(r && !r.eind)) delete el.dataset.slaapt;
  el.replaceChildren(...uit);
}
dash.draw('nap', {
  mount(el) { const tick = () => tekenNap(el); tick(); return setInterval(tick, 1000); },
  update(el) { el.dataset.key = ''; tekenNap(el); },
  unmount(el, t) { clearInterval(t); }
});
/* Wekker: los van welk tabblad open is */
setInterval(() => {
  const n = BU.cur(); if (n < 1) return;
  /* Nap van een vorige ronde nog open: de wektijd telt als einde */
  const vorig = BU.napRow(n - 1);
  if (vorig && !vorig.eind && !BU.napSluit) {
    BU.napSluit = true;
    const row = Object.assign({}, vorig); delete row.id; delete row.test; row.eind = row.wek;
    BU.save(NAP + '/r' + pad(n - 1, 3), row).finally(() => { BU.napSluit = false; });
  }
  const r = BU.napActief(); if (!r) { BU.napBiep = 0; return; }
  const wek = new Date(r.wek).getTime(); const nu = BU.now();
  if (nu < wek) return;
  const k = Math.floor((nu - wek) / 20000);
  if (k < 6 && (BU.napBiepK !== r.wek + k)) { BU.napBiepK = r.wek + k; alarm(3, '#a78bfa', 'std'); }
}, 1000);
})();
