/**
 * "Limits and sources": the level limits Odak uses for each measurement and where they come from.
 * Numbers follow THRESHOLDS.md (firmware air_limits.h, v2.9.20); insights.js rates with the same ones.
 *
 * Open it from anywhere with: document.dispatchEvent(new CustomEvent('odak:limits', { detail: 'co2' }))
 */

import { t, locale, sentences } from '../i18n.js';
import { LEVELS, escapeHtml } from './insights.js';
import { isLite, measures } from './models.js';

const n = (value, digits = 0) => value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });

const SOURCES = {
  en16798: ['EN 16798-1', 'https://rehva.eu/rehva-journal/chapter/new-health-comfort-promoting-cen-standard'],
  ubaCo2: ['UBA', 'https://www.umweltbundesamt.de/system/files/medien/4031/bilder/dateien/hygienische_leitwerte_0.pdf'],
  trgs900: ['TRGS 900', 'https://www.dguv.de/ifa/praxishilfen/innenraumarbeitsplaetze/chemische-einwirkungen/kohlendioxid/index.jsp'],
  who2021: ['WHO 2021', 'https://www.ncbi.nlm.nih.gov/books/NBK574591/'],
  reset: ['RESET Air', 'https://reset.build/newsroom/505'],
  well: ['WELL', 'https://standard.wellcertified.com/v1/air/air-quality-standards'],
  ubaAir: ['UBA (AIR)', 'https://www.umweltbundesamt.de/en/topics/health/commissions-working-groups/german-committee-on-indoor-air-guide-values'],
  whoHousing: ['WHO 2018', 'https://www.ncbi.nlm.nih.gov/books/NBK535294/'],
  asrA35: ['ASR A3.5', 'https://www.baua.de/DE/Angebote/Regelwerk/ASR/ASR-A3-5'],
  ubaMould: ['UBA', 'https://www.umweltbundesamt.de/themen/gesundheit/umwelteinfluesse-auf-den-menschen/schimmel/richtig-lueften-schimmelbildung-vermeiden'],
};

const pm = (a, b, c) => [[0, `≤ ${n(a)}`], [1, `${n(a)} – ${n(b, b % 1 ? 1 : 0)}`], [2, `${n(b, b % 1 ? 1 : 0)} – ${n(c)}`], [3, `> ${n(c)}`]];

const CHARGING_NOTE = sentences(
  t('While Odak charges, its case warms up: temperature can read higher and humidity lower than the room.'),
  t('Firmware 2.9.23 and 1.8.2 or later corrects this.'),
);

// rows: [level 0-3, range] for pollutants; [tone, label, range] for climate
export const LIMITS = {
  iaq: { label: 'IAQ', unit: '', rows: [[0, '0 – 50'], [1, '51 – 99'], [2, '100 – 500']], note: t('The highest of CO₂, PM2.5, PM10 and TVOC.'), sources: [] },
  co2: { label: 'CO₂', unit: 'ppm', rows: [[0, `≤ ${n(950)}`], [1, `${n(951)} – ${n(1199)}`], [2, `${n(1200)} – ${n(5000)}`], [3, `> ${n(5000)}`]], sources: ['en16798', 'ubaCo2', 'trgs900'] },
  pm25: { label: 'PM2.5 · PM1', unit: 'µg/m³', rows: pm(15, 37.5, 75), sources: ['who2021'] },
  pm10: { label: 'PM10', unit: 'µg/m³', rows: pm(45, 75, 150), sources: ['who2021'] },
  voc: { label: 'TVOC', unit: 'mg/m³', rows: [[0, `≤ ${n(0.5, 2)}`], [1, `${n(0.51, 2)} – ${n(0.95, 2)}`], [2, `> ${n(0.95, 2)}`]], sources: ['reset', 'well', 'ubaAir'] },
  temp: { label: t('Temperature'), unit: '°C', climate: [['mid', t('Too cool'), '< 18'], ['good', t('Comfortable'), '18 – 26'], ['mid', t('Too warm'), '> 26']], note: CHARGING_NOTE, sources: ['whoHousing', 'asrA35'] },
  hum: { label: t('Humidity'), unit: '%', climate: [['mid', t('Too dry'), '< 40'], ['good', t('Comfortable'), '40 – 60'], ['mid', t('Damp'), '> 60']], note: CHARGING_NOTE, sources: ['ubaMould'] },
};
LIMITS.pm1 = LIMITS.pm25;

const LITE_IAQ_NOTE = t('On the Odak Lite it comes from CO₂ alone.');

const ORDER = ['iaq', 'co2', 'pm25', 'pm10', 'voc', 'temp', 'hum'];
const TONE = ['good', 'mid', 'high', 'high'];
const DOT = { good: '#2E7D4F', mid: '#C98A2E' };

export class LimitsView {
  constructor(modal) {
    this.modal = modal;
    this.tabs = modal.querySelector('#limits-tabs');
    this.body = modal.querySelector('#limits-body');
    this.key = 'iaq';
    this.tabs.innerHTML = ORDER.map((k) => `<button type="button" data-key="${k}">${escapeHtml(LIMITS[k].label)}</button>`).join('');
    this.tabs.addEventListener('click', (event) => {
      const button = event.target.closest('[data-key]');
      if (button) this.show(button.dataset.key);
    });
    document.addEventListener('odak:limits', (event) => this.open(event.detail));
  }

  /** The model of the shown device: no limits for what it doesn't measure. */
  setModel(model) {
    this.model = model;
    for (const button of this.tabs.querySelectorAll('[data-key]')) button.classList.toggle('d-none', !measures(model, button.dataset.key));
  }

  open(key) {
    this.show(LIMITS[key] ? (key === 'pm1' ? 'pm25' : key) : this.key);
    bootstrap.Modal.getOrCreateInstance(this.modal).show();
  }

  show(key) {
    this.key = key;
    for (const button of this.tabs.querySelectorAll('[data-key]')) {
      const on = button.dataset.key === key;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
    }
    const m = LIMITS[key];
    const row = (color, tone, name, range) => `<div class="limit-row">
        <span class="leaf-dot" style="background:${color}"></span>
        <span class="pill ${tone}">${escapeHtml(name)}</span>
        <span class="limit-range">${escapeHtml(`${range} ${m.unit}`.trim())}</span></div>`;
    const rows = m.rows
      ? m.rows.map(([level, range]) => row(LEVELS[level].color, TONE[level], LEVELS[level].name, range))
      : m.climate.map(([tone, name, range]) => row(DOT[tone], tone, name, range));
    const links = m.sources.map((id) => {
      const [name, url] = SOURCES[id];
      return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(name)}</a>`;
    }).join(' · ');
    const text = key === 'iaq' && isLite(this.model) ? LITE_IAQ_NOTE : m.note;
    const note = text ? `<p class="limit-note small-text">${escapeHtml(text)}</p>` : '';
    const sources = m.sources.length ? `<p class="limit-sources muted small-text">${escapeHtml(t('Sources'))}: ${links}</p>` : '';
    this.body.innerHTML = `<div class="limit-rows">${rows.join('')}</div>${note}${sources}`;
  }
}

/** Ask for the limits sheet from a module that doesn't hold it. */
export const openLimits = (key) => document.dispatchEvent(new CustomEvent('odak:limits', { detail: key }));
