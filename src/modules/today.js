/**
 * Today: the air now, a history chart over a chosen range, the six measurement cards and the
 * Air Coach of the day. Works from the archive (samples of the shown device) plus the live
 * readings Odak sends while it is connected.
 */

import { t, lang, locale } from '../i18n.js';
import { METRICS, METRIC_LEVEL, LEVELS, rate, percent, careCounts, actionInfo, startOfDay, tvocOf, iaqOf } from './insights.js';
import { openLimits, LIMITS } from './limits.js';
import { isLite, measures } from './models.js';

const RANGES = {
  '1h': { ms: 3600e3, bucket: 0, label: 'Last hour' },
  '6h': { ms: 6 * 3600e3, bucket: 0, label: 'Last 6 hours' },
  '24h': { ms: 24 * 3600e3, bucket: 0, label: 'Last 24 hours' },
  '7d': { ms: 7 * 86400e3, bucket: 3 * 3600e3, label: 'Last 7 days · 3-hour averages' },
  '30d': { ms: 30 * 86400e3, bucket: 86400e3, label: 'Last 30 days · daily averages, from the archive' },
};
const RANGE_KEY = 'odak.todayRange';
const METRIC_KEY = 'odak.chartMetric';   // IAQ by default (0.9: the old key odak.todayMetric is no longer read)

/** Hero headline per air level (0 good … 3 bad). */
const HEADLINES = [t('Air is good'), t('Air is fair'), t('Air is poor'), t('Air is bad')];
const TONES = ['good', 'mid', 'high', 'high'];

/**
 * Time-axis labels in the app's language (the chart's date adapter only knows English month names).
 * days: label ticks with the date; otherwise with the time.
 */
function localTime(days) {
  const day = (ms) => new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const time = (ms) => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  return {
    tick: (value) => (days ? day(value) : time(value)),
    title: (items) => (items.length ? (days ? `${day(items[0].parsed.x)} ${time(items[0].parsed.x)}` : time(items[0].parsed.x)) : ''),
  };
}

// No thousands separator for measurements: "1.002 ppm" reads as 1 in Turkish/German (and 1,002 as 1 in English)
const num = (value, digits = 0) => (Number.isFinite(value) ? value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }) : '—');
/** Y-axis ticks in the app's language, without thousands separators. */
export const axisTick = (value) => value.toLocaleString(locale, { maximumFractionDigits: 2, useGrouping: false });

/** Value of a metric in a sample (null when missing). 'voc' is TVOC in mg/m³ from the VOC index (0 = no data). */
function valueOf(sample, metric) {
  if (metric === 'iaq') return iaqOf(sample);
  const v = sample ? sample[metric] : undefined;
  if (v === undefined || v === null || Number.isNaN(v)) return null;
  if ((metric === 'voc' || metric === 'co2' || metric === 'pressure') && v <= 0) return null;
  return metric === 'voc' ? tvocOf(v) : v;
}

/** Badge for a metric value: [text, tone]. */
function badgeFor(metric, value, { charging = false } = {}) {
  if (value === null) return ['', 'info'];
  if (METRIC_LEVEL[metric]) {
    // The leaf on Odak's screen: Good / Fair / Poor / Bad
    const level = METRIC_LEVEL[metric](value);
    return [LEVELS[level].name, TONES[level]];
  }
  if (metric === 'temp') {
    if (charging) return [t('Charging'), 'info'];
    return value < 18 ? [t('Cool'), 'mid'] : value > 26 ? [t('Warm'), 'mid'] : [t('Comfortable'), 'good'];
  }
  if (metric === 'hum') {
    if (charging) return [t('Charging'), 'info'];
    const shown = Math.round(value);
    return shown < 40 ? [t('Dry'), 'mid'] : shown > 60 ? [t('Damp'), 'mid'] : [t('Good'), 'good'];
  }
  return [t('Info'), 'info'];
}

export class TodayView {
  /**
   * @param {object} el   elements of the Today page
   */
  constructor(el) {
    this.el = el;
    this.samples = [];
    this.care = [];
    this.live = null;          // latest live reading { t, co2, ... , charging, heatRise }
    this.liveSamples = [];     // live readings not yet in the archive
    this.chart = null;
    this.range = localStorage.getItem(RANGE_KEY) || '6h';
    this.metric = localStorage.getItem(METRIC_KEY) || 'iaq';
    this.custom = null;        // [from, to] ms
    if (!RANGES[this.range] && this.range !== 'custom') this.range = '6h';
    if (!METRICS[this.metric]) this.metric = 'iaq';
    el.metric.value = this.metric;
    this.model = null;         // 'STANDARD' | 'LITE': which measurements there are

    for (const button of el.ranges.querySelectorAll('[data-range]')) {
      button.addEventListener('click', () => this.setRange(button.dataset.range));
    }
    el.metric.addEventListener('change', () => {
      this.metric = el.metric.value;
      localStorage.setItem(METRIC_KEY, this.metric);
      this.renderChart();
    });
    el.customApply.addEventListener('click', () => {
      const from = new Date(el.customStart.value).getTime();
      const to = new Date(el.customEnd.value).getTime();
      if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
        this.custom = [from, to];
        this.renderChart();
      }
    });
    this.markRange();
  }

  setRange(range) {
    this.range = range;
    localStorage.setItem(RANGE_KEY, range);
    this.markRange();
    this.renderChart();
  }

  markRange() {
    for (const button of this.el.ranges.querySelectorAll('[data-range]')) {
      const on = button.dataset.range === this.range;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
    }
    this.el.custom.classList.toggle('d-none', this.range !== 'custom');
    if (this.range === 'custom' && !this.el.customStart.value) {
      const end = new Date();
      const start = new Date(end.getTime() - 86400e3);
      const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      this.el.customStart.value = local(start);
      this.el.customEnd.value = local(end);
    }
  }

  /** The model of the shown device: what it doesn't measure is not offered. */
  setModel(model) {
    this.model = model;
    for (const option of this.el.metric.options) {
      option.hidden = !measures(model, option.value);
      option.disabled = option.hidden;
    }
    this.el.metric.value = this.shownMetric;
    this.el.metrics.classList.toggle('four', isLite(model));
  }

  /** The chosen measurement, or IAQ on an Odak that doesn't have it. */
  get shownMetric() {
    return measures(this.model, this.metric) ? this.metric : 'iaq';
  }

  /** Archive data of the shown device. */
  setData(samples, care) {
    this.samples = samples;
    this.care = care;
    // Live readings that are now in the archive are not needed any more
    const lastStored = samples.length ? samples[samples.length - 1].t : 0;
    this.liveSamples = this.liveSamples.filter((s) => s.t > lastStored);
    this.render();
  }

  /** A reading Odak sent just now (the JSON line), or null when it disconnected. */
  setLive(reading) {
    this.live = reading;
    if (reading) {
      this.liveSamples.push(reading);
      if (this.liveSamples.length > 2000) this.liveSamples.shift();
    }
    this.render({ chart: !!reading });
  }

  clearLive() {
    this.live = null;
    this.liveSamples = [];
  }

  /** Archive and live together, sorted by time. */
  allSamples() {
    if (!this.liveSamples.length) return this.samples;
    const lastStored = this.samples.length ? this.samples[this.samples.length - 1].t : 0;
    return this.samples.concat(this.liveSamples.filter((s) => s.t > lastStored));
  }

  /** The newest reading: live if connected, else the last one stored. */
  latest() {
    if (this.live) return this.live;
    return this.samples.length ? this.samples[this.samples.length - 1] : null;
  }

  todaySamples() {
    const from = startOfDay(new Date()).getTime();
    const all = this.allSamples();
    let i = all.length;
    while (i > 0 && all[i - 1].t >= from) i--;
    return all.slice(i);
  }

  render({ chart = true } = {}) {
    this.renderHero();
    this.renderCards();
    this.renderCoach();
    if (chart) this.renderChart();
  }

  renderHero() {
    const el = this.el;
    const now = this.latest();
    if (!now || valueOf(now, 'co2') === null) {
      el.heroTitle.textContent = t('No reading yet');
      el.heroTitle.className = 'hero-title';
      el.heroSub.textContent = t('Connect Odak with USB to see the air now.');
    } else {
      const voc = valueOf(now, 'voc');
      const pm10 = Number.isFinite(now.pm10) ? now.pm10 : -1;
      const { level, driver } = rate(now.co2, now.pm25 || 0, voc === null ? -1 : voc, pm10);
      el.heroTitle.textContent = HEADLINES[level];
      el.heroTitle.className = `hero-title ${level === 0 ? '' : TONES[level]}`;
      const shown = [`CO₂ ${num(now.co2)} ppm`, `PM2.5 ${num(now.pm25)} µg/m³`, `TVOC ${num(voc, 2)} mg/m³`, `PM10 ${num(now.pm10)} µg/m³`][driver];
      el.heroSub.textContent = `${shown} · ${t('the same rating as on Odak\'s screen')}`;
    }
    const today = this.todaySamples().filter((s) => valueOf(s, 'co2') !== null);
    if (!today.length) {
      el.heroAvg.textContent = '—';
      el.heroMax.textContent = '—';
      el.heroGood.textContent = '—';
      return;
    }
    let sum = 0; let max = 0; let good = 0;
    for (const s of today) {
      sum += s.co2;
      if (s.co2 > max) max = s.co2;
      const tvoc = valueOf(s, 'voc');
      if (rate(s.co2, s.pm25 || 0, tvoc === null ? -1 : tvoc, Number.isFinite(s.pm10) ? s.pm10 : -1).level === 0) good++;
    }
    el.heroAvg.textContent = `${num(sum / today.length)} ppm`;
    el.heroMax.textContent = `${num(max)} ppm`;
    el.heroGood.textContent = percent(Math.round((good / today.length) * 100));
  }

  renderCards() {
    const now = this.latest();
    // Warm from charging: older firmware shows it as measured; newer firmware takes the heat out and says how much
    const charging = !!(this.live && this.live.charging);
    const corrected = this.live && this.live.heatRise >= 0.1 ? this.live.heatRise : 0;
    this.el.charging.classList.toggle('d-none', !charging);
    const today = this.todaySamples();
    const maxToday = (metric) => {
      let max = null;
      for (const s of today) {
        const v = valueOf(s, metric);
        if (v !== null && (max === null || v > max)) max = v;
      }
      return max;
    };
    const altitude = now && Number.isFinite(now.elevation) ? t('Altitude {m} m', { m: num(now.elevation) }) : '';
    const cards = [
      { metric: 'co2', label: 'CO₂', digits: 0, unit: 'ppm', note: maxToday('co2') !== null ? t('Highest today {value} ppm', { value: num(maxToday('co2')) }) : '' },
      { metric: 'pm25', label: 'PM2.5', digits: 0, unit: 'µg/m³', note: now && Number.isFinite(now.pm1) ? `PM1 ${num(now.pm1)} · PM10 ${num(now.pm10)}` : '' },
      { metric: 'voc', label: 'TVOC', digits: 2, unit: 'mg/m³', note: '' },
      { metric: 'temp', label: t('Temperature'), digits: 1, unit: '°C', note: charging ? t('Charging warms Odak: may read high') : corrected ? t('Corrected for charging: {value} °C', { value: `−${num(corrected, 1)}` }) : '' },
      { metric: 'hum', label: t('Humidity'), digits: 0, unit: t('relative'), note: charging ? t('Charging warms Odak: may read low') : corrected ? t('Corrected for charging') : t('{range} is comfortable', { range: lang === 'tr' ? '%40–60' : lang === 'de' ? '40–60 %' : '40–60%' }) },
      { metric: 'pressure', label: t('Pressure'), digits: 0, unit: 'hPa', note: altitude },
    ].filter((c) => measures(this.model, c.metric));
    this.el.metrics.replaceChildren(...cards.map((c) => {
      const value = valueOf(now, c.metric);
      const [status, tone] = badgeFor(c.metric, value, { charging });
      const card = document.createElement('div');
      card.className = 'metric-card';
      const shown = value === null ? '—' : c.metric === 'hum' ? percent(num(value)) : num(value, c.digits);
      card.innerHTML = `<div class="metric-card-head"><span class="metric-card-label"></span><span class="metric-card-tags"><span class="pill ${tone}"></span></span></div>
        <div class="metric-card-value"><b></b><span></span></div><span class="metric-card-note"></span>`;
      card.querySelector('.metric-card-label').textContent = c.label;
      card.querySelector('.pill').textContent = status;
      card.querySelector('b').textContent = shown;
      card.querySelector('.metric-card-value span').textContent = c.metric === 'hum' ? c.unit : value === null ? '' : c.unit;
      card.querySelector('.metric-card-note').textContent = c.note;
      if (LIMITS[c.metric]) {
        // ⓘ: the limits behind the badge and their sources
        const info = document.createElement('button');
        info.type = 'button';
        info.className = 'info-btn';
        info.title = t('Limits and sources');
        info.setAttribute('aria-label', `${t('Limits and sources')}: ${c.label}`);
        info.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="11" x2="12" y2="16.5" stroke-linecap="round"/><circle cx="12" cy="7.6" r="0.6" fill="currentColor"/></svg>';
        info.addEventListener('click', () => openLimits(c.metric));
        card.querySelector('.metric-card-tags').append(info);
      }
      return card;
    }));
  }

  renderCoach() {
    const from = startOfDay(new Date()).getTime();
    const todays = this.care.filter((e) => e.t >= from);
    const el = this.el;
    if (!todays.length) {
      el.coachText.textContent = t('No suggestions from the Air Coach today yet. Odak suggests something on its screen when the air needs it.');
      el.coachCount.textContent = '';
      return;
    }
    const lastCard = todays[todays.length - 1];
    const time = new Date(lastCard.t).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    const answer = lastCard.answer === 'done' ? t('Done.') : lastCard.answer === 'later' ? t('Put off for later.') : '';
    const outcome = lastCard.outcome === 'improved' ? t('The air improved afterwards.') : lastCard.outcome === 'prevented' ? t('Bad air was prevented.') : '';
    el.coachText.textContent = `${time} · ${actionInfo(lastCard.action).text}. ${answer} ${outcome}`.trim();
    const c = careCounts(todays);
    el.coachCount.textContent = t('Today {shown} suggestions · {done} done · {helped} helped', { shown: c.shown, done: c.done, helped: c.improved + c.prevented });
  }

  /** Samples in the chosen range; long ranges are averaged into buckets. */
  chartPoints() {
    const all = this.allSamples();
    const metric = this.shownMetric;
    let from; let to; let bucket;
    if (this.range === 'custom' && this.custom) {
      [from, to] = this.custom;
      const span = to - from;
      bucket = span > 20 * 86400e3 ? 86400e3 : span > 3 * 86400e3 ? 3 * 3600e3 : span > 36 * 3600e3 ? 3600e3 : 0;
    } else {
      const r = RANGES[this.range] || RANGES['6h'];
      to = Date.now();
      from = to - r.ms;
      bucket = r.bucket;
    }
    // First sample in range (binary search: years of data)
    let lo = 0; let hi = all.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (all[mid].t < from) lo = mid + 1; else hi = mid; }
    const points = [];
    if (!bucket) {
      for (let i = lo; i < all.length && all[i].t <= to; i++) {
        const v = valueOf(all[i], metric);
        if (v !== null) points.push({ x: all[i].t, y: v });
      }
    } else {
      let key = null; let sum = 0; let n = 0;
      const flush = () => { if (n) points.push({ x: key + bucket / 2, y: sum / n }); sum = 0; n = 0; };
      for (let i = lo; i < all.length && all[i].t <= to; i++) {
        const v = valueOf(all[i], metric);
        if (v === null) continue;
        const k = bucket >= 86400e3 ? startOfDay(new Date(all[i].t)).getTime() : Math.floor(all[i].t / bucket) * bucket;
        if (k !== key) { flush(); key = k; }
        sum += v; n++;
      }
      flush();
    }
    return { points, from, to, bucket };
  }

  renderChart() {
    const el = this.el;
    if (!el.chartCanvas.offsetParent) return;   // hidden page: drawn when shown
    const m = METRICS[this.shownMetric];
    const { points, from, to, bucket } = this.chartPoints();
    const limits = m.limits || [];
    const longRange = to - from > 2 * 86400e3;
    const config = {
      type: 'line',
      data: { datasets: [{ data: points, borderColor: '#2C5944', backgroundColor: 'rgba(44, 89, 68, 0.08)', borderWidth: 2.2, pointRadius: 0, pointHoverRadius: 4, tension: 0.25, fill: false, spanGaps: bucket ? false : 20 * 60e3 }] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          title: { display: false },
          tooltip: { callbacks: { title: localTime(longRange).title, label: (item) => `${m.label} ${num(item.parsed.y, m.digits)} ${m.unit}`.trim() } },
          odakLimits: { limits },
        },
        scales: {
          x: {
            type: 'time',
            min: from,
            max: to,
            time: { tooltipFormat: longRange ? 'd MMM HH:mm' : 'HH:mm', displayFormats: { minute: 'HH:mm', hour: 'HH:mm', day: 'd MMM' } },
            grid: { display: false },
            ticks: { maxTicksLimit: 6, color: '#5F5E58', callback: localTime(longRange).tick },
          },
          y: {
            grid: { color: '#F0EEE8' },
            ticks: { color: '#5F5E58', maxTicksLimit: 5, callback: axisTick },
            suggestedMin: limits.length ? 400 : undefined,
            suggestedMax: limits.length ? Math.max(limits[limits.length - 1][0] * 1.1, 0) : undefined,
          },
        },
      },
      plugins: [limitsPlugin],
    };
    if (this.shownMetric !== 'co2') {
      config.options.scales.y.suggestedMin = undefined;
      config.options.scales.y.suggestedMax = limits.length ? limits[limits.length - 1][0] * 1.1 : undefined;
    }
    if (this.chart) {
      this.chart.data = config.data;
      this.chart.options = config.options;
      this.chart.update('none');
    } else {
      this.chart = new Chart(el.chartCanvas, config);
    }
    const what = this.range === 'custom' && this.custom
      ? t('Custom range: {from} – {to}', { from: new Date(from).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }), to: new Date(to).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })
      : t((RANGES[this.range] || RANGES['6h']).label);
    const lines = limits.length ? ` · ${t('dashed lines {values} {unit}', { values: limits.map(([v]) => num(v, Number.isInteger(v) ? 0 : m.digits)).join(' / '), unit: m.unit })}` : '';
    el.chartNote.textContent = points.length ? `${what}${lines}` : `${what} · ${t('no measurements in this range')}`;
  }
}

/** Dashed lines at the level limits of the metric. */
const limitsPlugin = {
  id: 'odakLimits',
  beforeDatasetsDraw(chart, args, opts) {
    const { ctx, chartArea: area, scales } = chart;
    if (!area || !opts.limits) return;
    ctx.save();
    for (const [value, level] of opts.limits) {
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
};

export { limitsPlugin, valueOf, num, localTime };
