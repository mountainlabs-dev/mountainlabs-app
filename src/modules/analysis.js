/**
 * Analyses: a day, the last 3 / 7 / 30 days or a chosen range from the archive. Allergy and fatigue
 * triggers with what drove them, the four parts of the day from My Plan, a chart of one measurement
 * with the parts behind it, and what the Air Coach suggested and how it went. Any part of the day
 * (wake, focus, rest, sleep) can be picked on its own.
 *
 * Levels per sample follow the firmware's risk model (air_coach.cpp, see insights.js riskLevels);
 * a level counts for a period once it covers at least a tenth of the time.
 */

import { t, locale, sentences } from '../i18n.js';
import {
  METRICS, PHASES, LEVELS, riskLevels, phaseAt, dayWindow, scheduleDay, profileFor, isoDate, addDays, startOfDay,
  percent, careCounts, actionInfo, hhmm, escapeHtml,
} from './insights.js';
import { valueOf, num, localTime, axisTick } from './today.js';
import { isLite, measures } from './models.js';

const LEVEL_NAMES = [t('Low'), t('Medium'), t('High')];
const LEVEL_TONES = ['good', 'mid', 'high'];
const SHARE = 0.1;   // a level counts once it covers 10% of the time

/** Highest level (0-2) that covers at least SHARE of the values; null without values. */
function levelOf(values, toLevel) {
  if (!values.length) return null;
  const counts = [0, 0, 0];
  for (const v of values) counts[toLevel(v)]++;
  if (counts[2] / values.length >= SHARE) return 2;
  if ((counts[1] + counts[2]) / values.length >= SHARE) return 1;
  return 0;
}

// Per-value levels of each factor (low / medium / high)
const FACTOR_LEVEL = {
  pm25: (v) => (v <= 15 ? 0 : v <= 37.5 ? 1 : 2),
  voc: (v) => (v <= 0.5 ? 0 : v <= 0.95 ? 1 : 2),   // TVOC mg/m³
  humDamp: (v) => (v <= 60 ? 0 : v <= 70 ? 1 : 2),
  humDry: (v) => (v >= 40 ? 0 : v >= 20 ? 1 : 2),
  co2: (v) => (v <= 950 ? 0 : v < 1200 ? 1 : 2),
  temp: (v) => (v <= 26 && v >= 18 ? 0 : v <= 28 && v >= 16 ? 1 : 2),
};
// Firmware risk level (0-3) to low / medium / high: level 1 is "slightly raised", still low
const riskToLevel = (r) => (r <= 1 ? 0 : r === 2 ? 1 : 2);

function stats(values) {
  if (!values.length) return null;
  let sum = 0; let min = Infinity; let max = -Infinity;
  for (const v of values) { sum += v; if (v < min) min = v; if (v > max) max = v; }
  return { avg: sum / values.length, min, max, n: values.length };
}

// Part of the day picker → phase index (insights.js PHASES)
const QUICK_PHASE = { wake: 0, focus: 1, rest: 2, sleep: 3 };
const QUICK_KEY = ['wake', 'focus', 'rest', 'sleep'];
const RANGE_DAYS = { day: 1, '3d': 3, '7d': 7, '30d': 30 };
const RANGE_KEY = 'odak.analysisRange';

const pill = (level, extra = '') => (level === null ? `<span class="pill info ${extra}">—</span>` : `<span class="pill ${LEVEL_TONES[level]} ${extra}">${LEVEL_NAMES[level]}</span>`);
const timeOf = (ms) => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });

export class AnalysisView {
  constructor(el, getSchedule) {
    this.el = el;
    this.getSchedule = getSchedule;
    this.samples = [];
    this.care = [];
    this.day = startOfDay(new Date());   // the (last) day shown
    this.range = 'day';     // 'day' | '3d' | '7d' | '30d' | 'custom'
    this.custom = null;     // [first day, last day] for 'custom'
    this.quick = 'day';     // 'day' | 'wake' | 'focus' | 'rest' | 'sleep'
    this.metric = 'iaq';
    this.model = null;      // 'STANDARD' | 'LITE': which measurements there are
    this.chart = null;
    try {
      const saved = localStorage.getItem(RANGE_KEY);
      if (saved && (RANGE_DAYS[saved] || saved === 'custom')) this.range = saved === 'custom' ? 'day' : saved;
    } catch (e) { /* storage blocked */ }

    el.prev.addEventListener('click', () => this.step(-1));
    el.next.addEventListener('click', () => this.step(1));
    el.today.addEventListener('click', () => this.goTo(startOfDay(new Date())));
    el.date.addEventListener('change', () => {
      const [y, m, d] = el.date.value.split('-').map(Number);
      if (y) this.goTo(new Date(y, m - 1, d));
    });
    for (const button of el.metric.querySelectorAll('[data-metric]')) {
      button.addEventListener('click', () => { this.metric = button.dataset.metric; this.render(); });
    }
    for (const button of el.quick.querySelectorAll('[data-quick]')) {
      button.addEventListener('click', () => { this.quick = button.dataset.quick; this.render(); });
    }
    for (const button of el.range.querySelectorAll('[data-range]')) {
      button.addEventListener('click', () => this.setRange(button.dataset.range));
    }
    el.custom.addEventListener('submit', (event) => {
      event.preventDefault();
      const parse = (v) => { const [y, m, d] = v.split('-').map(Number); return y ? new Date(y, m - 1, d) : null; };
      let a = parse(el.from.value);
      let b = parse(el.to.value);
      if (!a || !b) return;
      if (a > b) [a, b] = [b, a];
      this.custom = [a, b];
      this.day = b;
      this.render();
    });
    // A click on a part of the day shows only that part; a second click goes back to the whole day
    el.parts.addEventListener('click', (event) => {
      const part = event.target.closest('[data-part]');
      if (!part) return;
      this.quick = this.quick === part.dataset.part ? 'day' : part.dataset.part;
      this.render();
    });
    el.parts.addEventListener('keydown', (event) => this.partKey(event));
  }

  // Parts are buttons for the keyboard too
  partKey(event) {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.closest('[data-part]')) {
      event.preventDefault();
      event.target.click();
    }
  }

  /** The model of the shown device: what it doesn't measure is not offered. */
  setModel(model) {
    this.model = model;
    for (const button of this.el.metric.querySelectorAll('[data-metric]')) button.classList.toggle('d-none', !measures(model, button.dataset.metric));
  }

  /** The chosen measurement, or IAQ on an Odak that doesn't have it. */
  get shownMetric() {
    return measures(this.model, this.metric) ? this.metric : 'iaq';
  }

  setRange(range) {
    this.range = range;
    if (range === 'custom') {
      if (!this.custom) this.custom = [addDays(this.day, -6), this.day];
    } else if (range !== 'day') {
      this.day = startOfDay(new Date());
    }
    try { localStorage.setItem(RANGE_KEY, range); } catch (e) { /* storage blocked */ }
    this.render();
  }

  /** First and last day shown. */
  days() {
    if (this.range === 'custom' && this.custom) return this.custom;
    return [addDays(this.day, -((RANGE_DAYS[this.range] || 1) - 1)), this.day];
  }

  setData(samples, care) {
    this.samples = samples;
    this.care = care;
    // Open on the newest day with data when today has none
    const schedule = this.getSchedule();
    if (samples.length && !this.hasDay(this.day)) {
      this.day = scheduleDay(samples[samples.length - 1].t, schedule);
    }
    this.render();
  }

  hasDay(day) {
    const [from, to] = dayWindow(day, this.getSchedule());
    const i = this.firstIndex(from);
    return i < this.samples.length && this.samples[i].t < to;
  }

  firstIndex(from) {
    let lo = 0; let hi = this.samples.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.samples[mid].t < from) lo = mid + 1; else hi = mid; }
    return lo;
  }

  slice(from, to) {
    const out = [];
    for (let i = this.firstIndex(from); i < this.samples.length && this.samples[i].t < to; i++) out.push(this.samples[i]);
    return out;
  }

  goTo(day) {
    this.day = startOfDay(day);
    this.render();
  }

  step(direction) {
    this.goTo(addDays(this.day, direction * (RANGE_DAYS[this.range] || 1)));
  }

  bounds() {
    const schedule = this.getSchedule();
    if (!this.samples.length) return null;
    return [scheduleDay(this.samples[0].t, schedule), scheduleDay(this.samples[this.samples.length - 1].t, schedule)];
  }

  render() {
    const el = this.el;
    const schedule = this.getSchedule();
    const [firstDay, lastDay] = this.days();
    const single = isoDate(firstDay) === isoDate(lastDay);
    const from = dayWindow(firstDay, schedule)[0];
    const to = dayWindow(lastDay, schedule)[1];
    const long = { day: 'numeric', month: 'long', year: 'numeric' };
    el.title.textContent = single
      ? lastDay.toLocaleDateString(locale, { ...long, weekday: 'long' })
      : `${firstDay.toLocaleDateString(locale, { day: 'numeric', month: 'long' })} – ${lastDay.toLocaleDateString(locale, long)}`;
    el.date.value = isoDate(this.day);
    const bounds = this.bounds();
    el.prev.disabled = !bounds || firstDay <= bounds[0];
    el.next.disabled = !bounds || this.day >= startOfDay(new Date());
    const unit = this.range === 'day' ? 'day' : 'days';
    el.prev.setAttribute('aria-label', unit === 'day' ? t('Previous day') : t('Earlier'));
    el.next.setAttribute('aria-label', unit === 'day' ? t('Next day') : t('Later'));
    el.nav.classList.toggle('d-none', this.range === 'custom');
    el.custom.classList.toggle('d-none', this.range !== 'custom');
    if (this.range === 'custom' && this.custom) {
      el.from.value = isoDate(this.custom[0]);
      el.to.value = isoDate(this.custom[1]);
    }
    const mark = (box, attr, value) => {
      for (const button of box.querySelectorAll(`[${attr}]`)) {
        const on = button.getAttribute(attr) === value;
        button.classList.toggle('on', on);
        button.setAttribute('aria-pressed', String(on));
      }
    };
    mark(el.quick, 'data-quick', this.quick);
    mark(el.metric, 'data-metric', this.shownMetric);
    mark(el.range, 'data-range', this.range);
    if (!schedule) this.quick = 'day';
    el.quickRow.classList.toggle('d-none', !schedule);

    // The days (each with the night's sleep before it), or only one part of them
    const all = this.slice(from, to);
    const want = QUICK_PHASE[this.quick];
    const inPart = (ms) => want === undefined || phaseAt(new Date(ms), schedule) === want;
    const samples = want === undefined ? all : all.filter((s) => inPart(s.t));
    const care = this.care.filter((e) => e.t >= from && e.t < to && inPart(e.t));
    this.view = { from, to, single, firstDay, lastDay };

    const footer = bounds
      ? t('From the archive: {count} measurements, {from} – {to}. Days Odak has already overwritten show here too.', {
        count: this.samples.length.toLocaleString(locale),
        from: bounds[0].toLocaleDateString(locale, { day: 'numeric', month: 'short' }),
        to: bounds[1].toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }),
      })
      : '';
    el.footer.textContent = footer;

    const empty = all.length === 0;
    el.body.classList.toggle('d-none', empty);
    el.empty.classList.toggle('d-none', !empty);
    if (empty) {
      el.emptyText.textContent = this.samples.length
        ? (single ? t('Pick another day, or connect Odak and sync to bring in new measurements.') : t('No measurements in these days. Pick other days, or connect Odak and sync.'))
        : t('Connect Odak with USB; the app copies its measurements to the archive and shows them here.');
      return;
    }
    this.renderAssessments(samples, schedule);
    this.renderParts(all, schedule);
    this.renderChart(samples, care, schedule, from, to);
    this.renderCoach(care);
  }

  renderAssessments(samples, schedule) {
    const vals = (metric, list = samples) => list.map((s) => valueOf(s, metric)).filter((v) => v !== null);
    const allergyLevel = levelOf(samples.map((s) => riskToLevel(riskLevels(s)[0])), (v) => v);
    const fatigueLevel = levelOf(samples.map((s) => riskToLevel(riskLevels(s)[2])), (v) => v);
    const lowShare = (index) => percent(Math.round((samples.filter((s) => riskToLevel(riskLevels(s)[index]) === 0).length / Math.max(1, samples.length)) * 100));

    const pm = stats(vals('pm25'));
    const voc = stats(vals('voc'));
    const hum = stats(vals('hum'));
    const co2 = stats(vals('co2'));
    const temp = stats(vals('temp'));
    const sleepSamples = schedule ? samples.filter((s) => phaseAt(new Date(s.t), schedule) === 3) : [];
    const sleepCo2 = stats(vals('co2', sleepSamples));
    const humPct = (v) => percent(num(v));
    let episodes = 0;
    let above = false;
    for (const v of vals('co2')) {
      if (v >= 1200 && !above) episodes++;
      above = v >= 1200;
    }

    const allergyRows = [
      [t('Particles'), pm ? t('PM2.5 avg {avg} µg/m³ · highest {max}', { avg: num(pm.avg), max: num(pm.max) }) : t('No data'), levelOf(vals('pm25'), FACTOR_LEVEL.pm25)],
      ['TVOC', voc ? t('Avg {avg} mg/m³ · highest {max}', { avg: num(voc.avg, 2), max: num(voc.max, 2) }) : t('No data'), levelOf(vals('voc'), FACTOR_LEVEL.voc)],
      [t('Humidity'), hum ? t('Avg {avg} · {min} – {max}', { avg: humPct(hum.avg), min: humPct(hum.min), max: humPct(hum.max) }) : t('No data'), levelOf(vals('hum'), FACTOR_LEVEL.humDamp)],
    ];
    const plan = schedule && this.view.single ? schedule[profileFor(this.day)] : null;
    const fatigueRows = [
      ['CO₂', co2 ? (episodes ? t('Avg {avg} ppm · {count}× at 1200 ppm or more', { avg: num(co2.avg), count: episodes }) : t('Avg {avg} ppm · highest {max}', { avg: num(co2.avg), max: num(co2.max) })) : t('No data'), levelOf(vals('co2'), FACTOR_LEVEL.co2)],
      [t('Temperature'), temp ? t('Avg {avg} °C · {min} – {max}', { avg: num(temp.avg, 1), min: num(temp.min, 0), max: num(temp.max, 0) }) : t('No data'), levelOf(vals('temp'), FACTOR_LEVEL.temp)],
      [t('Humidity'), hum ? t('Avg {avg}', { avg: humPct(hum.avg) }) : t('No data'), levelOf(vals('hum'), FACTOR_LEVEL.humDry)],
      [t('Sleep'), sleepCo2
        ? (plan
          ? t('CO₂ during sleep avg {avg} ppm · {from}–{to}', { avg: num(sleepCo2.avg), from: hhmm(plan[3]), to: hhmm(plan[0]) })
          : t('CO₂ during sleep avg {avg} ppm', { avg: num(sleepCo2.avg) }))
        : t('No sleep in this range'), levelOf(vals('co2', sleepSamples), FACTOR_LEVEL.co2)],
    ];
    const summary = (index, rows, level) => {
      const raised = rows.filter((r) => r[2] !== null && r[2] > 0).map((r) => r[0]);
      const base = level === 0 ? t('Low for {share} of the time.', { share: lowShare(index) }) : t('Raised for part of the time; low for {share}.', { share: lowShare(index) });
      return sentences(base, raised.length ? t('Raised by: {list}.', { list: raised.join(', ') }) : t('Every trigger stayed low.'));
    };
    const card = (title, factors, level, rows, index) => `
      <section class="panel assess">
        <div class="assess-head"><div><h2>${escapeHtml(title)}</h2><span class="muted small-text">${escapeHtml(factors)}</span></div>${pill(level, 'big')}</div>
        <span class="body-text">${escapeHtml(summary(index, rows, level))}</span>
        <div>${rows.map(([name, detail, l]) => `<div class="factor-row"><span>${escapeHtml(name)}</span><span>${escapeHtml(detail)}</span>${pill(l, 'cell')}</div>`).join('')}</div>
      </section>`;
    // Without dust and TVOC there is no telling about allergy triggers
    const lite = isLite(this.model);
    this.el.assess.classList.toggle('single', lite);
    this.el.assess.innerHTML = (lite ? '' : card(t('Allergy triggers'), t('Particles · TVOC · humidity'), allergyLevel, allergyRows, 0))
      + card(t('Fatigue triggers'), t('CO₂ · temperature · humidity · sleep'), fatigueLevel, fatigueRows, 2);
  }

  renderParts(samples, schedule) {
    const el = this.el;
    if (!schedule) {
      el.parts.innerHTML = `<span class="muted small-text">${escapeHtml(t('Set your day plan in My Plan to see the parts of the day.'))}</span>`;
      return;
    }
    const plan = this.view.single ? schedule[profileFor(this.day)] : null;
    const order = [3, 0, 1, 2];   // sleep, wake, focus, rest: as the day goes
    el.parts.innerHTML = order.map((p) => {
      const list = samples.filter((s) => phaseAt(new Date(s.t), schedule) === p);
      const allergy = levelOf(list.map((s) => riskToLevel(riskLevels(s)[0])), (v) => v);
      const fatigue = levelOf(list.map((s) => riskToLevel(riskLevels(s)[2])), (v) => v);
      const title = plan ? `${PHASES[p].name} · ${hhmm(plan[p]).slice(0, 2)}–${hhmm(plan[(p + 1) % 4]).slice(0, 2)}` : PHASES[p].name;
      const level = (l) => (l === null ? '—' : LEVEL_NAMES[l]);
      const key = QUICK_KEY[p];
      const picked = this.quick === key;
      return `<div class="part pickable${list.length ? '' : ' empty'}${picked ? ' picked' : ''}" style="background:${PHASES[p].tint}" data-part="${key}"
          role="button" tabindex="0" aria-pressed="${picked}" title="${escapeHtml(picked ? t('Show the whole day') : t('Show only this part of the day'))}">
        <span class="part-title">${escapeHtml(title)}</span>
        ${isLite(this.model) ? '' : `<span>${escapeHtml(t('Allergy'))}: <strong>${escapeHtml(level(allergy))}</strong></span>`}
        <span>${escapeHtml(t('Fatigue'))}: <strong>${escapeHtml(level(fatigue))}</strong></span>
      </div>`;
    }).join('');
  }

  renderChart(samples, care, schedule, from, to) {
    const el = this.el;
    const m = METRICS[this.shownMetric];
    const { single } = this.view;
    const want = QUICK_PHASE[this.quick];
    const PART_TEXT = { wake: t('during wake time'), focus: t('during focus time'), rest: t('during rest'), sleep: t('during sleep') };
    const part = PART_TEXT[this.quick] || (single ? t('through the day') : t('over these days'));
    el.chartTitle.textContent = `${m.label} ${part}`;
    if (!el.chartCanvas.offsetParent) return;
    // Background bands for the parts of the day
    const bands = [];
    if (schedule) {
      const step0 = 5 * 60e3;
      let start = from;
      let phase = phaseAt(new Date(from), schedule);
      for (let ms = from; ms <= to; ms += step0) {
        const p = phaseAt(new Date(Math.min(ms, to - 1)), schedule);
        if (p !== phase || ms >= to) {
          bands.push({ from: start, to: ms, phase });
          start = ms;
          phase = p;
        }
      }
      if (start < to) bands.push({ from: start, to, phase });
    }
    // One part of the day picked: one day zooms to its hours, several days get one point per day
    const picked = want !== undefined && schedule ? bands.filter((b) => b.phase === want && b.to > b.from) : null;
    if (picked && picked.length) {
      const inPart = (ms) => picked.some((b) => ms >= b.from && ms < b.to);
      if (single) {
        const lo = Math.min(...picked.map((b) => b.from));
        const hi = Math.max(...picked.map((b) => b.to));
        return this.drawChart({ m, single: true, points: samples.filter((s) => inPart(s.t)).map((s) => ({ x: s.t, y: valueOf(s, this.shownMetric) })).filter((p) => p.y !== null),
          from: lo, to: hi, bands: picked, care: care.filter((e) => inPart(e.t)), bucket: 0, perDay: false });
      }
      // A day's value is the average of its part (a night's sleep counts toward the morning it ends on)
      const days = new Map();
      for (const b of picked) {
        const end = new Date(b.to - 1);
        const day = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();
        if (!days.has(day)) days.set(day, []);
        days.get(day).push(b);
      }
      const points = [];
      for (const [day, list] of days) {
        let sum = 0; let n = 0; let max = null;
        for (const s of samples) {
          if (!list.some((b) => s.t >= b.from && s.t < b.to)) continue;
          const v = valueOf(s, this.shownMetric);
          if (v === null) continue;
          sum += v; n++; if (max === null || v > max) max = v;
        }
        if (n) points.push({ x: day, y: sum / n, max });
      }
      points.sort((a, b) => a.x - b.x);
      const first = new Date(from); const last = new Date(to - 1);
      // Half a day of room on each side, so each point sits on its date
      return this.drawChart({ m, single: false, points, from: new Date(first.getFullYear(), first.getMonth(), first.getDate()).getTime() - 12 * 3600e3,
        to: new Date(last.getFullYear(), last.getMonth(), last.getDate()).getTime() + 12 * 3600e3, bands: [], care: [], bucket: 0, perDay: true });
    }
    // Over many days: averages per 30 min (up to 7 days) or per hour, so the line stays readable
    const span = to - from;
    const bucket = span <= 36 * 3600e3 ? 0 : span <= 8 * 86400e3 ? 30 * 60e3 : 60 * 60e3;
    const points = [];
    let key = null; let sum = 0; let n = 0;
    const flush = () => { if (n) points.push({ x: key + bucket / 2, y: sum / n }); };
    for (const s of samples) {
      const v = valueOf(s, this.shownMetric);
      if (v === null) continue;
      if (!bucket) { points.push({ x: s.t, y: v }); continue; }
      const k = Math.floor(s.t / bucket) * bucket;
      if (k !== key) { flush(); key = k; sum = 0; n = 0; }
      sum += v; n++;
    }
    if (bucket) flush();
    this.drawChart({ m, single, points, from, to, bands: want === undefined ? bands : [], care, bucket, perDay: false, schedule });
  }

  drawChart({ m, single, points, from, to, bands, care, bucket, perDay, schedule }) {
    const el = this.el;
    const span = to - from;
    const config = {
      type: 'line',
      data: { datasets: [{ data: points, borderColor: '#2C5944', backgroundColor: '#2C5944', borderWidth: 2.2, pointRadius: perDay ? 4 : 0, pointHoverRadius: perDay ? 6 : 4, tension: perDay ? 0 : 0.25, spanGaps: perDay ? true : Math.max(20 * 60e3, bucket * 1.5) }] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          title: { display: false },
          tooltip: { callbacks: {
            title: perDay ? (items) => (items.length ? new Date(items[0].parsed.x).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long' }) : '') : localTime(!single).title,
            label: perDay
              ? (item) => t('Avg {avg} · highest {max}', { avg: `${num(item.parsed.y, m.digits)} ${m.unit}`.trim(), max: `${num(item.raw.max, m.digits)} ${m.unit}`.trim() })
              : (item) => `${m.label} ${num(item.parsed.y, m.digits)} ${m.unit}`.trim(),
          } },
          odakDay: { bands, limits: m.limits || [], markers: care },
        },
        scales: {
          x: {
            type: 'time', min: from, max: to,
            time: single
              ? { tooltipFormat: 'HH:mm', displayFormats: { hour: 'HH:mm', minute: 'HH:mm' } }
              : { tooltipFormat: 'd MMM HH:mm', displayFormats: { hour: 'd MMM HH:mm', day: 'd MMM' }, unit: perDay || span > 2 * 86400e3 ? 'day' : undefined },
            grid: { display: false }, ticks: { maxTicksLimit: single ? 7 : 10, color: '#5F5E58', callback: localTime(!single).tick },
          },
          y: { grid: { color: '#F0EEE8' }, ticks: { color: '#5F5E58', maxTicksLimit: 5, callback: axisTick }, suggestedMin: this.shownMetric === 'co2' ? 400 : undefined, suggestedMax: m.limits ? m.limits[m.limits.length - 1][0] * 1.05 : undefined },
        },
      },
      plugins: [dayPlugin],
    };
    if (this.chart) {
      this.chart.data = config.data;
      this.chart.options = config.options;
      this.chart.update('none');
    } else {
      this.chart = new Chart(el.chartCanvas, config);
    }
    const parts = [];
    if (m.limits) parts.push(t('Dashed lines {values} {unit}', { values: m.limits.map(([v]) => num(v, Number.isInteger(v) ? 0 : m.digits)).join(' / '), unit: m.unit }));
    if (care.length) parts.push(t('dots are Air Coach suggestions'));
    if (bucket) parts.push(bucket === 30 * 60e3 ? t('averages per 30 minutes') : t('hourly averages'));
    if (perDay) parts.push(t('one point per day: the average of this part of the day'));
    if (schedule && this.quick === 'day') parts.push(single ? t('last night\'s sleep counts toward this day') : t('each night\'s sleep counts toward the next day'));
    el.caption.textContent = parts.join(' · ');
  }

  renderCoach(care) {
    const el = this.el;
    if (!care.length) {
      el.coachCount.textContent = '';
      el.coachStats.replaceChildren();
      el.coachActions.replaceChildren();
      el.coach.innerHTML = `<span class="empty-row">${escapeHtml(t('No Air Coach suggestions in this range.'))}</span>`;
      return;
    }
    const c = careCounts(care);
    const helped = c.improved + c.prevented;
    const share = (n, of) => (of ? percent(Math.round((n / of) * 100)) : '—');
    el.coachCount.textContent = this.view.single && this.quick === 'day' ? this.weekSummary() : '';

    // Four numbers: what was suggested, what you did, what it changed
    const tiles = [
      [t('Suggestions'), String(c.shown), t('shown on Odak')],
      [t('Done'), String(c.done), t('{share} of suggestions', { share: share(c.done, c.shown) })],
      [t('Helped'), String(helped), t('{share} of what you did', { share: share(helped, c.done) })],
      [t('Kept good'), String(c.keptGood), t('air stayed good after acting')],
    ];
    el.coachStats.innerHTML = tiles.map(([label, value, note], i) => `
      <div class="coach-stat${i === 2 && helped ? ' good' : ''}"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b><small>${escapeHtml(note)}</small></div>`).join('');

    // Per action: how often, how often done, how often it helped
    const actions = [...c.byAction.entries()].sort((a, b) => b[1].shown - a[1].shown);
    el.coachActions.innerHTML = actions.map(([code, a]) => `
      <div class="coach-action">
        <span class="coach-action-name">${escapeHtml(actionInfo(code).text)}</span>
        <span class="coach-bar" role="img" aria-label="${escapeHtml(t('{done} of {shown} done, {helped} helped', { done: a.done, shown: a.shown, helped: a.helped }))}">
          <i class="helped" style="width:${(a.helped / a.shown) * 100}%"></i><i class="done" style="width:${((a.done - a.helped) / a.shown) * 100}%"></i>
        </span>
        <span class="coach-action-count">${escapeHtml(t('{done} of {shown} done · {helped} helped', { done: a.done, shown: a.shown, helped: a.helped }))}</span>
      </div>`).join('')
      + `<div class="coach-legend"><span><i class="helped"></i>${escapeHtml(t('helped'))}</span><span><i class="done"></i>${escapeHtml(t('done'))}</span><span><i></i>${escapeHtml(t('not done'))}</span></div>`;

    const DRIVER = { co2: ['CO₂', 'co2', 'ppm', 0], pm25: ['PM2.5', 'pm25', 'µg/m³', 0], voc: ['TVOC', 'voc', 'mg/m³', 2], hum: [t('Humidity'), 'hum', '%', 0], temp: [t('Temperature'), 'temp', '°C', 1] };
    el.coach.innerHTML = care.map((e) => {
      const driver = DRIVER[e.driver];
      let reading = '';
      if (driver) {
        const i = Math.min(this.firstIndex(e.t), this.samples.length - 1);
        const v = i >= 0 ? valueOf(this.samples[i], driver[1]) : null;
        if (v !== null) reading = `${driver[0]} ${num(v, driver[3])} ${driver[2]}`.trim();
      }
      const text = reading ? `${reading} · ${actionInfo(e.action).text}` : actionInfo(e.action).text;
      const helpedOne = e.outcome === 'improved' || e.outcome === 'prevented';
      const [result, tone] = e.answer === 'done'
        ? (helpedOne ? [t('Done · improved'), 'good'] : e.outcome === 'kept_good' ? [t('Done · kept good'), 'good'] : [t('Done'), 'info'])
        : e.answer === 'later' ? [t('Later'), 'mid'] : [t('Not done'), 'info'];
      return `<div><span>${timeOf(e.t)}</span><span>${escapeHtml(text)}</span><span><span class="pill ${tone}">${escapeHtml(result)}</span></span></div>`;
    }).join('');
  }

  /** The seven days up to the one shown: how much of what the coach suggested helped. */
  weekSummary() {
    const end = addDays(this.day, 1).getTime();
    const start = addDays(this.day, -6).getTime();
    const week = this.care.filter((e) => e.t >= start && e.t < end);
    if (!week.length) return '';
    const c = careCounts(week);
    return t('Last 7 days: {shown} suggestions · {done} done · {helped} helped', { shown: c.shown, done: c.done, helped: c.improved + c.prevented });
  }
}

/** Parts of the day behind the line, dashed level limits, Air Coach dots along the bottom. */
const dayPlugin = {
  id: 'odakDay',
  beforeDatasetsDraw(chart, args, opts) {
    const { ctx, chartArea: area, scales } = chart;
    if (!area) return;
    ctx.save();
    for (const band of opts.bands || []) {
      if (band.phase < 0) continue;
      const x1 = Math.max(area.left, scales.x.getPixelForValue(band.from));
      const x2 = Math.min(area.right, scales.x.getPixelForValue(band.to));
      if (x2 <= x1) continue;
      ctx.fillStyle = PHASES[band.phase].tint;
      ctx.fillRect(x1, area.top, x2 - x1, area.bottom - area.top);
    }
    for (const [value, level] of opts.limits || []) {
      const y = scales.y.getPixelForValue(value);
      if (y < area.top || y > area.bottom) continue;
      ctx.strokeStyle = LEVELS[level].color;
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(area.left, y);
      ctx.lineTo(area.right, y);
      ctx.stroke();
    }
    ctx.restore();
  },
  afterDatasetsDraw(chart, args, opts) {
    const { ctx, chartArea: area, scales } = chart;
    if (!area || !opts.markers) return;
    ctx.save();
    for (const m of opts.markers) {
      const x = scales.x.getPixelForValue(m.t);
      if (x < area.left || x > area.right) continue;
      ctx.fillStyle = m.outcome === 'improved' || m.outcome === 'prevented' ? '#2E7D4F' : m.answer === 'done' ? '#2C5944' : '#ADA9A0';
      ctx.beginPath();
      ctx.arc(x, area.bottom - 8, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  },
};
