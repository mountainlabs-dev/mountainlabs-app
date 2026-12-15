/**
 * Air alerts: a notification on this computer when a pollutant turns Poor or Bad while Odak is
 * connected. Uses the same limits as Odak's screen (insights.js).
 *
 * One alert per pollutant until the air is Good again, so a value that hovers around a limit does
 * not keep ringing. Poor has to last two readings in a row (one breath next to Odak is not bad
 * air); Bad alerts at once.
 */

import { t, locale } from '../i18n.js';
import { METRIC_LEVEL, tvocOf } from './insights.js';

const POOR = 2;
const BAD = 3;
const num = (value, digits = 0) => value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
const positive = (v) => (v > 0 ? v : null);
const dust = (v) => (Number.isFinite(v) && v >= 0 ? v : null);

const POLLUTANTS = [
  { key: 'co2', value: (r) => positive(r.co2), text: (v) => `CO₂ ${num(v)} ppm`, advice: t('Open a window for a few minutes.') },
  { key: 'pm25', value: (r) => dust(r.pm25), text: (v) => `PM2.5 ${num(v)} µg/m³`, advice: t('Switch on an air purifier and look for the source: cooking, candles or smoke.') },
  { key: 'pm10', value: (r) => dust(r.pm10), text: (v) => `PM10 ${num(v)} µg/m³`, advice: t('Switch on an air purifier and look for the source: cooking, candles or smoke.') },
  { key: 'voc', value: (r) => tvocOf(r.voc), text: (v) => `TVOC ${num(v, 2)} mg/m³`, advice: t('Air the room and look for the source: cleaning products, paint or cooking.') },
];

export class AirAlerts {
  constructor() {
    this.reset();
  }

  /** Forget everything (another Odak was plugged in). */
  reset() {
    this.seen = {};
    for (const { key } of POLLUTANTS) this.seen[key] = { poor: 0, told: 0 };
  }

  /** Take in a live reading. Returns { title, body } when it is worth an alert, else null. */
  check(reading) {
    const hits = [];
    for (const p of POLLUTANTS) {
      const value = p.value(reading);
      if (value === null) continue;
      const state = this.seen[p.key];
      const level = METRIC_LEVEL[p.key](value);
      if (level === 0) state.told = 0;
      if (level < POOR) { state.poor = 0; continue; }
      state.poor++;
      if (level > state.told && (state.poor > 1 || level === BAD)) {
        state.told = level;
        hits.push({ level, text: p.text(value), advice: p.advice });
      }
    }
    if (!hits.length) return null;
    const worst = hits.reduce((a, b) => (b.level > a.level ? b : a));
    return {
      title: `${worst.level === BAD ? t('Air is bad') : t('Air is poor')}: ${hits.map((h) => h.text).join(', ')}`,
      body: worst.advice,
    };
  }
}
