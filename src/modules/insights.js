/**
 * The air model shared by Today and Analyses: ratings, risk levels, parts of the day, the Air
 * Coach's actions, and reading history files.
 *
 * Ratings, risks, phases and days follow the firmware so the app and the device
 * agree:
 *   day_analysis.cpp  — Good/Fair/Poor/Bad per part of the day, schedule days
 *   schedule.cpp      — weekday / weekend plans, the phase at a time
 *   air_coach.cpp     — allergy / infection / fatigue / focus risk levels
 *   myday_screen.cpp  — tile order and the tip
 * A night's sleep belongs to the day you wake up into (Fri 23:00 – Sat 07:00 is
 * Saturday's sleep).
 */

import { t, lang, locale } from '../i18n.js';

// ─── Parts of the day, levels, metrics ──────────────────────────────────────
// Phase index = firmware Schedule::Phase - 1
export const PHASES = [
  { key: 'wake', name: t('Wake'), color: '#E0A93B', tint: '#FBF3E2' },
  { key: 'focus', name: t('Focus'), color: '#4F7FC4', tint: '#EAF0F8' },
  { key: 'rest', name: t('Rest'), color: '#3E8E5E', tint: '#E8F2EC' },
  { key: 'sleep', name: t('Sleep'), color: '#6B5AA6', tint: '#EEEAF6' },
];
// Display order of a day, as on the device: sleep, wake, focus, rest
export const DAY_ORDER = [3, 0, 1, 2];

export const LEVELS = [
  { name: t('Good'), color: '#2E7D4F' },
  { name: t('Fair'), color: '#B8AE6A' },
  { name: t('Poor'), color: '#C98A2E' },
  { name: t('Bad'), color: '#C9534A' },
];

export const METRICS = {
  // limits: [value, level reached above it], drawn as dashed lines
  // Leaf limits from THRESHOLDS.md (firmware air_limits.h, v2.9.20): half leaf, black leaf, bad
  iaq: { label: 'IAQ', unit: '', digits: 0, limits: [[50, 1], [100, 2]] },
  co2: { label: 'CO₂', unit: 'ppm', digits: 0, limits: [[950, 1], [1200, 2]] },
  pm25: { label: 'PM2.5', unit: 'µg/m³', digits: 1, limits: [[15, 1], [37.5, 2], [75, 3]] },
  voc: { label: 'TVOC', unit: 'mg/m³', digits: 2, limits: [[0.5, 1], [0.95, 2]] },
  temp: { label: t('Temperature'), unit: '°C', digits: 1 },
  hum: { label: t('Humidity'), unit: '%', digits: 0 },
  pressure: { label: t('Pressure'), unit: 'hPa', digits: 0 },
};

// ─── Leaf levels (THRESHOLDS.md; firmware air_limits.h) ──────────────────────
// 0 white leaf (Good), 1 half leaf (Fair), 2 black leaf (Poor), 3 Bad. VOC has no level 3.
// CO₂: EN 16798-1 categories I / II over 400 ppm outdoor air; 1200 ppm itself is already black.
const co2Level = (ppm) => (ppm <= 950 ? 0 : ppm < 1200 ? 1 : ppm <= 5000 ? 2 : 3);
// PM2.5 and PM1: WHO 2021 24-hour AQG / interim target 3 / interim target 1
const pmLevel = (ugm3) => (ugm3 <= 15 ? 0 : ugm3 <= 37.5 ? 1 : ugm3 <= 75 ? 2 : 3);
const pm10Level = (ugm3) => (ugm3 <= 45 ? 0 : ugm3 <= 75 ? 1 : ugm3 <= 150 ? 2 : 3);
// TVOC in mg/m³ (tvocOf): RESET Air / WELL 0.50, UBA AIR 0.95; VOC has no level 3
const vocLevel = (mg) => (mg <= 0.5 ? 0 : mg <= 0.95 ? 1 : 2);

/** Level 0-3 of one value for the metrics that have a leaf (CO₂, PM, VOC). */
export const METRIC_LEVEL = { iaq: (v) => iaqLevel(v), co2: co2Level, pm25: pmLevel, pm1: pmLevel, pm10: pm10Level, voc: vocLevel };

/**
 * TVOC in mg/m³ from the SGP40's VOC index (Sensirion, WELL conversion), null without one.
 * Rounded up to 2 decimals, so the number always matches the leaf (index 190 → 0.50, 191 → 0.51).
 */
export function tvocOf(index) {
  if (!(index > 0)) return null;
  const mg = ((Math.log(501 - Math.min(index, 500)) - 6.24) * -996.94) / 1000;
  return Math.ceil(mg * 100 - 1e-9) / 100;
}

// ─── IAQ index 0-500 (THRESHOLDS.md §4) ───────────────────────────────────────
// Each pollutant gets a sub-index, linear between these points; the IAQ is the highest.
// PM1 does not count; 300 (dust only) is where Odak shows "Danger!".
const IAQ_POINTS = {
  co2: [[400, 0], [950, 50], [1200, 100], [5000, 500]],
  pm25: [[0, 0], [15, 50], [37.5, 100], [112.5, 300], [187.5, 500]],
  pm10: [[0, 0], [45, 50], [75, 100], [225, 300], [375, 500]],
  tvoc: [[0, 0], [0.5, 50], [0.95, 100], [6.2, 500]],
};
function subIndex(points, v) {
  if (v <= points[0][0]) return 0;
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (v <= x1) { const [x0, y0] = points[i - 1]; return y0 + ((v - x0) / (x1 - x0)) * (y1 - y0); }
  }
  return 500;
}

/** IAQ of one sample (needs CO₂), null without one. Kept inside the band of its leaf, so it always matches it. */
export function iaqOf(s) {
  if (!s || !(s.co2 > 0)) return null;
  const tvoc = s.voc > 0 ? tvocOf(s.voc) : null;
  const pm25 = Number.isFinite(s.pm25) ? s.pm25 : 0;
  const pm10 = Number.isFinite(s.pm10) ? s.pm10 : -1;
  let iaq = Math.max(subIndex(IAQ_POINTS.co2, s.co2), subIndex(IAQ_POINTS.pm25, pm25),
    pm10 >= 0 ? subIndex(IAQ_POINTS.pm10, pm10) : 0, tvoc !== null ? subIndex(IAQ_POINTS.tvoc, tvoc) : 0);
  iaq = Math.min(500, Math.ceil(iaq - 1e-9));
  const leaf = rate(s.co2, pm25, tvoc === null ? -1 : tvoc, pm10).level;
  if (leaf === 0) return Math.min(iaq, 50);
  if (leaf === 1) return Math.min(Math.max(iaq, 51), 99);
  return Math.max(iaq, 100);
}

/** Leaf of an IAQ value: 0-50 white, 51-99 half, 100 and up black. */
const iaqLevel = (v) => (v <= 50 ? 0 : v < 100 ? 1 : 2);

/**
 * Worst leaf of the pollutants, as on Odak's screen; voc is TVOC in mg/m³; voc / pm10 < 0 mean no data.
 * Driver: 0 CO₂, 1 PM2.5, 2 VOC, 3 PM10.
 */
export function rate(co2, pm25, voc, pm10 = -1) {
  let level = co2Level(co2);
  let driver = 0;
  const pm = pmLevel(pm25);
  if (pm > level) { level = pm; driver = 1; }
  if (voc >= 0) {
    const v = vocLevel(voc);
    if (v > level) { level = v; driver = 2; }
  }
  if (pm10 >= 0) {
    const p = pm10Level(pm10);
    if (p > level) { level = p; driver = 3; }
  }
  return { level, driver };
}

// ─── Priorities and their risk levels (air_coach.cpp) ───────────────────────
// Index = bit / number used by $SET_PRIORITY (0 allergy, 1 infection, 2 fatigue, 3 focus)
export const PRIORITIES = [
  { key: 'allergy', name: t('Allergy'), icon: 'bi-flower1', color: '#d9534f', exposure: t('fine dust, damp air or irritants') },
  { key: 'infection', name: t('Infection'), icon: 'bi-shield-plus', color: '#0d6efd', exposure: t('stale, already-breathed air') },
  { key: 'fatigue', name: t('Fatigue & migraine'), icon: 'bi-lightning-charge', color: '#fd7e14', exposure: t('stale air, heat or irritants') },
  { key: 'focus', name: t('Focus & productivity'), icon: 'bi-bullseye', color: '#6f42c1', exposure: t('stale air or discomfort while working') },
];

/** Risk level 0-3 for one sample, as the firmware computes it. */
export function riskLevels(s) {
  const voc = s.voc > 0 ? s.voc : 0;
  const rh = Number.isFinite(s.hum) ? Math.round(s.hum) : 45;   // whole %, as shown
  const temp = Number.isFinite(s.temp) ? s.temp : 22;
  const pm10 = Number.isFinite(s.pm10) ? s.pm10 : 0;

  // Pollutants use the leaf levels (THRESHOLDS.md §5), climate the coach's own bands
  const co2 = co2Level(s.co2);
  const pm = pmLevel(s.pm25 || 0);   // no dust sensor (Odak Lite): no dust
  const vocLeaf = voc ? vocLevel(tvocOf(voc)) : 0;

  const allergy = Math.max(pm, pm10Level(pm10), rh > 70 ? 3 : rh > 60 ? 2 : 0, vocLeaf);

  let infection = co2;
  if ((rh < 40 || pm >= 2) && infection < 3) infection++;

  const fatigue = Math.max(co2, vocLeaf, Math.max(0, pm - 1), temp > 28 ? 2 : temp > 26 ? 1 : 0, rh < 40 ? 1 : 0);

  const focus = Math.max(co2, vocLeaf, temp > 27 ? 2 : (temp > 25 || temp < 20) ? 1 : 0);

  return [allergy, infection, fatigue, focus];
}

// ─── Air Coach actions (docs/air_coach_model.md) ────────────────────────────
// risks: the priorities an action serves. Instant actions follow the model's table;
// for coming-up actions (S, W, F, R) the grouping is the app's, from what each targets.
export const ACTIONS = {
  I1: { text: t('Open a window for 10 min'), kind: 'Instant', risks: [1, 2, 3] },
  I2: { text: t('Air across the room 5 min'), kind: 'Instant', risks: [0, 1, 2, 3] },
  I3: { text: t('Take a 5-min fresh-air break'), kind: 'Instant', risks: [2, 3] },
  I4: { text: t('Close windows, run a purifier'), kind: 'Instant', risks: [0, 2] },
  I5: { text: t('Damp-dust and vacuum'), kind: 'Instant', risks: [0] },
  I6: { text: t('No sprays or scents; ventilate'), kind: 'Instant', risks: [0, 2] },
  I7: { text: t('Lower humidity: ventilate, dehumidify'), kind: 'Instant', risks: [0] },
  I8: { text: t('Raise humidity: humidifier'), kind: 'Instant', risks: [1, 2] },
  I9: { text: t('Cool the room'), kind: 'Instant', risks: [2, 3] },
  I10: { text: t('Drink a glass of water'), kind: 'Instant', risks: [2] },
  S1: { text: t('Air the bedroom 15 min before bed'), kind: 'Before sleep', risks: [1, 2, 3] },
  S2: { text: t('Leave the door or a window ajar tonight'), kind: 'Before sleep', risks: [1, 2, 3] },
  S3: { text: t('Cool the bedroom to 24 °C or less'), kind: 'Before sleep', risks: [2] },
  S4: { text: t('Run the purifier, windows closed'), kind: 'Before sleep', risks: [0, 2] },
  S5: { text: t('Ventilate bathroom steam, dehumidify'), kind: 'Before sleep', risks: [0] },
  W: { text: t('Morning plan after the night'), kind: 'Morning', risks: [0, 1, 2, 3] },
  F1: { text: t('Air the room before you start'), kind: 'Before focus', risks: [1, 3] },
  F2: { text: t('Air 5 min every 45 min today'), kind: 'Before focus', risks: [1, 3] },
  F3: { text: t('Set the room to 21–23 °C'), kind: 'Before focus', risks: [3] },
  F4: { text: t('No candles or sprays while you work'), kind: 'Before focus', risks: [2, 3] },
  R1: { text: t('Use the hood and ventilate while cooking'), kind: 'Before rest', risks: [0, 2] },
  R2: { text: t('A short walk outside'), kind: 'Before rest', risks: [2, 3] },
  R3: { text: t('Air the room after dinner'), kind: 'Before rest', risks: [1, 2] },
};
export const actionInfo = (code) => ACTIONS[code] || { text: code, kind: '', risks: [] };

/** Parse $CARE_LOG rows ("2026-10-17 22:42,S4,pm25,2,none,pending") into entries. */
export function parseCareLog(lines) {
  const entries = [];
  for (const line of lines) {
    const [time, action, driver, level, answer, outcome] = line.split(',').map(f => f.trim());
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(time || '');
    if (!m || !action) continue;
    entries.push({
      t: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime(),
      action, driver, level: Number(level) || 0, answer, outcome,
    });
  }
  return entries;
}

// ─── Values and statistics ──────────────────────────────────────────────────
export function metricValue(sample, metric) {
  const v = sample[metric];
  if (v === undefined || v === null || Number.isNaN(v)) return null;
  if (metric === 'voc' && v <= 0) return null;  // VOC index 0 = no data
  return v;
}

export function formatMetric(value, metric, withUnit = true) {
  if (value === null || value === undefined) return '—';
  const m = METRICS[metric];
  const text = value.toFixed(m.digits);
  return withUnit && m.unit ? `${text} ${m.unit}` : text;
}

// ─── History parsing ────────────────────────────────────────────────────────
/** Turn device columns + rows into samples sorted by time (records without a valid clock are skipped). */
export function samplesFromHistory(columns, rows) {
  const col = (name) => columns.indexOf(name);
  const idx = {
    time: col('time_utc'), valid: col('time_valid'), co2: col('co2_ppm'), pm1: col('pm1'), pm25: col('pm25'),
    pm10: col('pm10'), voc: col('voc_index'), temp: col('temp_c'), hum: col('hum_pct'),
    pressure: col('pressure_hpa'), aqi: col('aqi'), battery: col('battery_pct'),
  };
  if (idx.time < 0) return [];
  const num = (row, i) => (i < 0 || row[i] === '' || row[i] === undefined ? NaN : Number(row[i]));
  const samples = [];
  for (const row of rows) {
    if (idx.valid >= 0 && Number(row[idx.valid]) !== 1) continue;
    const t = num(row, idx.time) * 1000;
    if (!Number.isFinite(t)) continue;
    samples.push({
      t,
      co2: num(row, idx.co2) || 0,
      pm1: num(row, idx.pm1),
      pm25: num(row, idx.pm25) || 0,
      pm10: num(row, idx.pm10),
      voc: num(row, idx.voc) || 0,
      temp: num(row, idx.temp),
      hum: num(row, idx.hum),
      pressure: num(row, idx.pressure),
      aqi: num(row, idx.aqi),
      battery: num(row, idx.battery),
    });
  }
  samples.sort((a, b) => a.t - b.t);
  return samples;
}

/** Samples from the local database's series (see history-db.js), already sorted and with a valid clock. */
export function samplesFromSeries(s) {
  const samples = new Array(s.n);
  for (let i = 0; i < s.n; i++) {
    samples[i] = {
      t: s.t[i],
      co2: s.co2[i] || 0,
      pm1: s.pm1[i],
      pm25: s.pm25[i] || 0,
      pm10: s.pm10[i],
      voc: s.voc[i] || 0,
      temp: s.temp[i],
      hum: s.hum[i],
      pressure: s.pressure[i],
      aqi: s.aqi[i],
      battery: s.battery[i],
    };
  }
  return samples;
}

/** Split one CSV line, honouring "quoted, fields". */
function splitCsv(line) {
  const out = [];
  let cur = ''; let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * Read a file people import: an Odak backup (.json with measurements, coach log and
 * plan), or a CSV / JSON history saved by this app. Returns { columns, rows, care, plan, model }.
 */
export function parseImportFile(text, fileName) {
  if (fileName.toLowerCase().endsWith('.json')) {
    const data = JSON.parse(text);
    if (data && data.format === 'odak-backup') {
      return { columns: data.columns || [], rows: data.rows || [], care: data.care || [], plan: data.plan || null, model: data.device?.model || null };
    }
    const records = Array.isArray(data) ? data : [];
    if (records.length === 0) return { columns: [], rows: [], care: [] };
    const columns = Object.keys(records[0]);
    return { columns, rows: records.map(r => columns.map(c => (r[c] === undefined ? '' : String(r[c])))), care: [] };
  }
  const lines = text.split(/\r?\n/).filter(l => l.trim() !== '');
  if (lines.length === 0) return { columns: [], rows: [], care: [] };
  return { columns: splitCsv(lines[0]).map(c => c.trim()), rows: lines.slice(1).map(splitCsv), care: [] };
}

// ─── Dates and schedule days ────────────────────────────────────────────────
export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** "67%" in English, "%67" in Turkish, "67 %" in German. */
export const percent = (n) => (lang === 'tr' ? `%${n}` : lang === 'de' ? `${n}\u00a0%` : `${n}%`);
export const hhmm = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Weekday or weekend plan for a local date (Sat/Sun = weekend), like Schedule::profileAt. */
export function profileFor(date) {
  const day = date.getDay();
  return day === 0 || day === 6 ? 'weekend' : 'weekday';
}

/** Phase that started most recently, going back around the clock. */
function phaseInPlan(plan, minuteOfDay) {
  let best = 0;
  let bestBack = 1440;
  for (let i = 0; i < 4; i++) {
    const back = (minuteOfDay - plan[i] + 1440) % 1440;
    if (back < bestBack) { bestBack = back; best = i; }
  }
  return best;
}

export function phaseAt(date, schedule) {
  const plan = schedule && schedule[profileFor(date)];
  if (!plan) return -1;
  return phaseInPlan(plan, date.getHours() * 60 + date.getMinutes());
}

/**
 * The schedule day a moment belongs to (day_analysis.cpp scheduleDay): sleep belongs
 * to the day you wake up into; awake after midnight but before waking (a late rest)
 * still belongs to the day before. Without a schedule: the calendar day.
 */
export function scheduleDay(t, schedule) {
  const d = new Date(t);
  const day = startOfDay(d);
  if (!schedule) return day;
  const plan = schedule[profileFor(day)];
  const wake = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, plan[0]).getTime();
  if (phaseAt(d, schedule) === 3) return wake > t ? day : addDays(day, 1);
  return wake <= t ? day : addDays(day, -1);
}

/** First and last moment (ms) of a schedule day. */
export function dayWindow(day, schedule) {
  if (!schedule) return [day.getTime(), addDays(day, 1).getTime()];
  const key = isoDate(day);
  const plan = schedule[profileFor(day)];
  const wake = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, plan[0]).getTime();
  const step = 60000;
  let start = wake;
  while (start - step > wake - 30 * 3600000 && isoDate(scheduleDay(start - step, schedule)) === key) start -= step;
  let end = wake;
  while (end < wake + 30 * 3600000 && isoDate(scheduleDay(end, schedule)) === key) end += step;
  return [start, end];
}

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ─── Coach summary ──────────────────────────────────────────────────────────
export function careCounts(entries) {
  const c = { shown: entries.length, done: 0, improved: 0, prevented: 0, keptGood: 0, byAction: new Map() };
  for (const e of entries) {
    const done = e.answer === 'done';
    if (done) c.done++;
    if (e.outcome === 'improved') c.improved++;
    if (e.outcome === 'prevented') c.prevented++;
    if (e.outcome === 'kept_good') c.keptGood++;
    const a = c.byAction.get(e.action) || { shown: 0, done: 0, helped: 0 };
    a.shown++;
    if (done) a.done++;
    if (e.outcome === 'improved' || e.outcome === 'prevented') a.helped++;
    c.byAction.set(e.action, a);
  }
  return c;
}

export const OUTCOME_TEXT = {
  improved: [t('Air improved'), 'success'], prevented: [t('Bad air prevented'), 'success'], kept_good: [t('Kept good'), 'success'],
  no_change: [t('No change'), 'muted'], not_measured: [t('Not measurable'), 'muted'], pending: [t('Checking…'), 'muted'],
};
export const ANSWER_TEXT = { done: t('Done'), later: t('Later'), none: t('No answer'), pending: t('Open') };

