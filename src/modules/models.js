/**
 * Which Odak it is. STANDARD measures everything; LITE measures CO₂, temperature, humidity and
 * pressure only, and writes 0 for dust and TVOC. The model decides what the pages show and which
 * published firmware fits (docs/FIRMWARE_UPDATES.md).
 */

export const STANDARD = 'STANDARD';
export const LITE = 'LITE';
export const isLite = (model) => model === LITE;
/** The product's name; the same in every language. */
export const modelName = (model) => (isLite(model) ? 'Odak Lite' : 'Odak');

const NOT_ON_LITE = new Set(['pm1', 'pm25', 'pm10', 'voc']);
/** Does this model measure `metric` (a key of METRICS, pm1 or pm10)? */
export const measures = (model, metric) => !(isLite(model) && NOT_ON_LITE.has(metric));

/** A sample without the values its model does not measure: "no data" instead of a clean-looking 0. */
export function onlyMeasured(sample, model) {
  return isLite(model) ? { ...sample, pm1: NaN, pm25: NaN, pm10: NaN, voc: 0 } : sample;
}

/** The model in a $GET_SPECS ("SPECS,…,model=LITE") or $GET_MODEL ("MODEL,LITE") reply, or null. */
export function modelIn(reply) {
  return /^(?:SPECS,.*\bmodel=|MODEL,)(STANDARD|LITE)\b/.exec(reply || '')?.[1] ?? null;
}

/**
 * The model behind a live reading (the JSON line), for firmware too old to say it: the first Odak
 * Lites (2.8) have no dust fields at all. null when the line doesn't tell.
 */
export function modelOfReading(data) {
  return data && 'co2' in data && !('pm2.5' in data) ? LITE : null;
}

/**
 * Did this measurement find any dust? An Odak Lite writes 0, or the dust offset of its calibration when
 * its firmware is older than 2.9.32: with such an offset this says nothing. Nor does a 0: a standard
 * Odak in clean air wrote it for 253 records in a row (21 hours).
 */
export const hasDust = (s) => s.pm1 > 0 || s.pm25 > 0 || s.pm10 > 0;

/**
 * The model behind stored measurements that came without one (an archive from before the Odak Lite, a
 * CSV file): STANDARD when the dust varies, LITE when none of them has any dust or TVOC. null when that
 * can't be told: too few of them, the same dust all the time (it can be the calibration offset), or
 * TVOC without dust (the TVOC sensor is on the board of an Odak Lite too).
 */
export function modelOfSamples(samples) {
  if (new Set(samples.map((s) => s.pm25)).size >= 3) return STANDARD;
  return samples.length < 3 || samples.some((s) => hasDust(s) || s.voc > 0) ? null : LITE;
}

/** The entry of the firmware list for a board and model: 'v1', 'v2', 'v2-lite'. */
export const firmwareChannel = (board, model) => (board && isLite(model) ? `${board}-lite` : board);
/** The model a firmware channel is for. */
export const channelModel = (channel) => (/-lite$/.test(channel || '') ? LITE : STANDARD);
