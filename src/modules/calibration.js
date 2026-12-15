// Calibration values of an Odak: reading $CAL_PRINT, comparing, and the calibration file.
// No screen or serial code in here; renderer.js does the talking (see docs/CALIBRATION.md).
//
// The values sit in the device's EEPROM, which a firmware update does not touch, but firmware can
// look for them in another place or reset them. So the app keeps a copy and can write it back.

// In the order $CAL_PRINT prints them. `cmd` is the name in $CAL_<cmd>_MULT / $CAL_<cmd>_OFFSET.
export const SENSORS = [
  { key: 'co2', cmd: 'CO2', printed: 'CO2', label: 'CO₂' },
  { key: 'pm1', cmd: 'PM1', printed: 'PM1.0', label: 'PM1.0' },
  { key: 'pm25', cmd: 'PM25', printed: 'PM2.5', label: 'PM2.5' },
  { key: 'pm10', cmd: 'PM10', printed: 'PM10', label: 'PM10' },
  { key: 'voc', cmd: 'VOC', printed: 'VOC', label: 'VOC' },
  { key: 'temp', cmd: 'TEMP', printed: 'Temperature', label: 'Temperature' },
  { key: 'hum', cmd: 'HUM', printed: 'Humidity', label: 'Humidity' },
  { key: 'eval', cmd: 'EVAL', printed: 'Evaluation', label: 'Evaluation' },
  { key: 'batt', cmd: 'BATT', printed: 'Battery', label: 'Battery' },
];

export const FILE_SCHEMA = 'odak.calibration/1';

const LIMIT = 10000;      // the firmware clamps what it is sent to ±10000, so it never stores more
const MIN_MULT = 0.01;

/** "CO2 = (CO2 * 1.050) + (-20.000)" → { key: 'co2', mult: 1.05, offset: -20 }, or null. */
export function parseCalibrationLine(line) {
  const m = /^(\S+) = \((\S+) \* (-?[\d.]+)\) \+ \((-?[\d.]+)\)\s*$/.exec(line || '');
  if (!m || m[1] !== m[2]) return null;
  const sensor = SENSORS.find((s) => s.printed === m[1]);
  const mult = Number(m[3]);
  const offset = Number(m[4]);
  return sensor && Number.isFinite(mult) && Number.isFinite(offset) ? { key: sensor.key, mult, offset } : null;
}

export const isComplete = (values) => !!values && SENSORS.every((s) => values[s.key]);

/** Stored with three decimals, as a float on the way: allow for that rounding. */
const same = (a, b) => Math.abs(a - b) < 0.0006 + Math.abs(a) * 3e-7;

/** The sensors of `wanted` whose values differ from `current`: [{ sensor, from, to }]. */
export function differences(current, wanted) {
  return SENSORS
    .filter((s) => wanted[s.key])
    .map((sensor) => ({ sensor, from: current[sensor.key], to: wanted[sensor.key] }))
    .filter(({ from, to }) => !from || !same(from.mult, to.mult) || !same(from.offset, to.offset));
}

const usable = ({ mult, offset }) => mult >= MIN_MULT && mult <= LIMIT && Math.abs(offset) <= LIMIT;

/**
 * Firmware that looks one byte too early or too late reads every multiplier 256 times too small or
 * too large: 1.000 becomes 0.003 or 256.000. One unusual multiplier can be real, most of them can't.
 */
const readFromWrongPlace = (all) => all.filter((v) => v.mult < 0.05 || v.mult > 20).length > all.length / 2;

/**
 * 'invalid'  values nobody stored: read from the wrong place, or a blank EEPROM
 * 'default'  every multiplier 1 and every offset 0: never calibrated, or reset
 * 'set'      calibrated
 */
export function calibrationState(values) {
  const all = SENSORS.map((s) => values[s.key]);
  if (!all.every((v) => v && usable(v)) || readFromWrongPlace(all)) return 'invalid';
  return all.every((v) => same(v.mult, 1) && same(v.offset, 0)) ? 'default' : 'set';
}

/** The commands that turn `current` into `wanted`, and how the device confirms each. */
export function commandsFor(current, wanted) {
  const commands = [];
  for (const { sensor, from, to } of differences(current, wanted)) {
    if (!from || !same(from.mult, to.mult)) commands.push(`$CAL_${sensor.cmd}_MULT,${to.mult.toFixed(3)}`);
    if (!from || !same(from.offset, to.offset)) commands.push(`$CAL_${sensor.cmd}_OFFSET,${to.offset.toFixed(3)}`);
  }
  return commands;
}

/** "Temperature Offset: -1.500": what the firmware prints after a $CAL_… command. */
export const isSetReply = (line) => /^[A-Za-z0-9. ]+ (Offset|Multiplier): -?[\d.]+\s*$/.test(line);

/** Commands that erase the calibration on the device. */
export const erasesCalibration = (command) => /^\$?\s*(CAL_RESET|FACTORY_RESET)\b/i.test(command || '');

export const isCalibrationFile = (data) => typeof data?.schema === 'string' && data.schema.startsWith('odak.calibration/');

/**
 * Read a calibration file. Returns { device, name, values } or throws an Error whose message is one
 * of the texts below (translated by the caller). Sensors that are missing keep the device's values.
 */
export function parseCalibrationFile(text) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^﻿/, ''));
  } catch (e) {
    throw new Error('This is not a calibration file.');
  }
  if (!isCalibrationFile(data)) throw new Error('This is not a calibration file.');
  if (data.schema !== FILE_SCHEMA) throw new Error('This calibration file needs a newer version of the app.');
  const source = data.values && typeof data.values === 'object' ? data.values : {};
  const unknown = Object.keys(source).filter((key) => !SENSORS.some((s) => s.key === key));
  const values = {};
  for (const { key } of SENSORS) {
    if (source[key] === undefined) continue;
    const { mult, offset } = source[key] || {};   // both are needed: a missing one could mean "keep" or "none"
    if (typeof mult !== 'number' || typeof offset !== 'number' || !usable({ mult, offset })) throw new Error('The calibration file has values that cannot be right.');
    values[key] = { mult, offset };
  }
  // A misspelled sensor would otherwise be skipped without a word
  if (unknown.length || !Object.keys(values).length) throw new Error('The calibration file has values that cannot be right.');
  return {
    device: typeof data.device === 'string' && data.device.trim() ? data.device.trim() : null,
    name: typeof data.name === 'string' ? data.name : null,
    values,
  };
}

/** Serial numbers are hexadecimal; people may type them in lower case. */
export const sameDevice = (a, b) => String(a).toUpperCase() === String(b).toUpperCase();
