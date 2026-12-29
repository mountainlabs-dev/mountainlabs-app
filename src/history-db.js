// Local measurement history: a SQLite file in the app's data folder, meant to keep years of data.
//
// Odak only keeps its newest records, so this is the long-term copy, one history per device. Nothing
// in it is ever dropped: a device that was erased starts counting `seq` again, and its records simply
// join the older ones. That is why a record is identified by (device, time_utc, seq).
//
//   devices        every Odak seen: its id (USB serial number), the name the user gave it, its model
//                  (STANDARD or LITE, null until it was read) and the newest record already stored (last_seq)
//   measurements   one row per device record; a column per CSV column. Firmware can add columns,
//                  which are added to the table the first time they arrive.
//   care           the Air Coach log, one row per card; a card's answer and outcome can still
//                  change, so newer data replaces older
//   calibration    the calibration values read from each device, one row per change. Kept when a
//                  device is removed from the archive: it may be the only copy (see docs/CALIBRATION.md)
//
// Data from before devices were told apart (the JSON cache) has device '' until the first device
// that recognises it claims it.
//
// Uses Node's built-in SQLite, so there is no native module to build, sign or package per platform.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DB_FILE = 'odak-history.db';
const DEVICES_FILE = 'devices.json';           // device names, readable without the app
const OLD_CACHE_FILE = 'history-cache.json';   // what versions before 0.8 kept
const UNASSIGNED = '';
const COLUMN_NAME = /^[a-z][a-z0-9_]*$/;

// What Insights reads; every other column is only needed for exports
const SERIES = {
  co2: 'co2_ppm', pm1: 'pm1', pm25: 'pm25', pm10: 'pm10', voc: 'voc_index', temp: 'temp_c',
  hum: 'hum_pct', pressure: 'pressure_hpa', aqi: 'aqi', battery: 'battery_pct',
};

// A clock glitch on the device can stamp records years ahead (seen: 7 years, marked valid). They stay
// stored and exported, but Insights leaves them out; otherwise it would open on an empty future day.
const FUTURE_MARGIN_S = 86400;
const latestShownTime = () => Math.floor(Date.now() / 1000) + FUTURE_MARGIN_S;

let db = null;
let dbDir = null;

const tableColumns = () => db.prepare('PRAGMA table_info(measurements)').all().map((c) => c.name);
const recordColumns = () => tableColumns().filter((c) => c !== 'device');
const countOf = (device) => db.prepare('SELECT COUNT(*) AS n FROM measurements WHERE device = ?').get(device).n;
const deviceRow = (id) => db.prepare('SELECT * FROM devices WHERE id = ?').get(id);

function transaction(work) {
  db.exec('BEGIN');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** A CSV field as stored: numbers as numbers, empty as NULL. */
function toValue(field) {
  if (field === undefined || field === null) return null;
  const text = String(field).trim();
  if (text === '') return null;
  const number = Number(text);
  return Number.isNaN(number) ? text : number;
}

function addColumns(columns) {
  const known = new Set(tableColumns());
  for (const column of columns) {
    if (known.has(column)) continue;
    if (!COLUMN_NAME.test(column)) throw new Error(`Bad column name from the device: ${column}`);
    db.exec(`ALTER TABLE measurements ADD COLUMN ${column}`);
  }
}

function ensureDevice(id) {
  if (deviceRow(id)) return;
  db.prepare('INSERT INTO devices (id, first_seen, last_seen) VALUES (?, ?, ?)').run(id, Date.now(), Date.now());
}

/** Insert rows of the given columns; returns how many were new. Known records are left as they are. */
function insertRows(device, columns, rows) {
  if (!columns.includes('seq') || !columns.includes('time_utc')) throw new Error('The history has no seq or time_utc column.');
  addColumns(columns);
  const insert = db.prepare(`INSERT OR IGNORE INTO measurements (device, ${columns.join(', ')}) VALUES (?, ${columns.map(() => '?').join(', ')})`);
  const seqAt = columns.indexOf('seq');
  const timeAt = columns.indexOf('time_utc');
  let added = 0;
  for (const row of rows) {
    const values = columns.map((_, i) => toValue(row[i]));
    if (typeof values[seqAt] !== 'number' || typeof values[timeAt] !== 'number') continue;
    added += Number(insert.run(device, ...values).changes);
  }
  return added;
}

function insertCare(device, entries) {
  const insert = db.prepare('INSERT OR REPLACE INTO care (device, t, action, driver, level, answer, outcome) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const e of entries) {
    insert.run(device, e.t, e.action, e.driver ?? null, e.level ?? 0, e.answer ?? null, e.outcome ?? null);
  }
}

/** First start after updating: bring in the old JSON cache, and keep the file as a backup. */
function importOldCache(dir) {
  const file = path.join(dir, OLD_CACHE_FILE);
  if (!fs.existsSync(file)) return;
  const cache = JSON.parse(fs.readFileSync(file, 'utf8'));
  transaction(() => {
    ensureDevice(UNASSIGNED);
    if (Array.isArray(cache.rows) && cache.rows.length) {
      insertRows(UNASSIGNED, cache.columns, cache.rows);
      const seqAt = cache.columns.indexOf('seq');
      const lastSeq = Math.max(...cache.rows.slice(-1000).map((r) => Number(r[seqAt])));
      db.prepare('UPDATE devices SET last_seq = ?, synced_at = ? WHERE id = ?').run(lastSeq, cache.syncedAt || 0, UNASSIGNED);
    }
    if (Array.isArray(cache.care)) insertCare(UNASSIGNED, cache.care);
  });
  fs.renameSync(file, `${file}.imported`);
}

function open(dir) {
  if (db) return;
  fs.mkdirSync(dir, { recursive: true });
  const { DatabaseSync } = require('node:sqlite');
  db = new DatabaseSync(path.join(dir, DB_FILE));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      name TEXT,
      first_seen INTEGER,
      last_seen INTEGER,
      last_seq INTEGER NOT NULL DEFAULT -1,
      synced_at INTEGER NOT NULL DEFAULT 0,
      model TEXT
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS measurements (
      device TEXT NOT NULL,
      seq INTEGER NOT NULL,
      time_utc INTEGER NOT NULL,
      PRIMARY KEY (device, time_utc, seq)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS integrity (
      device TEXT PRIMARY KEY,
      rows INTEGER NOT NULL,
      digest TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS care (
      device TEXT NOT NULL,
      t INTEGER NOT NULL,
      action TEXT NOT NULL,
      driver TEXT,
      level INTEGER,
      answer TEXT,
      outcome TEXT,
      PRIMARY KEY (device, t, action)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS calibration (
      id INTEGER PRIMARY KEY,
      device TEXT NOT NULL,
      t INTEGER NOT NULL,
      firmware TEXT,
      vals TEXT NOT NULL,
      to_check INTEGER NOT NULL DEFAULT 0
    );
  `);
  // Archives from before the Odak Lite have no model
  if (!db.prepare('PRAGMA table_info(devices)').all().some((c) => c.name === 'model')) db.exec('ALTER TABLE devices ADD COLUMN model TEXT');
  dbDir = dir;
  importOldCache(dir);
  importDeviceNames();
}

function close() {
  if (db) db.close();
  db = null;
  dbDir = null;
}

const isOpen = () => db !== null;
const directory = () => dbDir;

// ─── devices.json: the names, next to the database, so they move with the archive ───
function writeDeviceNames() {
  if (!dbDir) return;
  const devices = db.prepare("SELECT id, name, model, first_seen, last_seen FROM devices WHERE id <> '' ORDER BY first_seen").all()
    .map((d) => ({ id: d.id, name: d.name || null, model: d.model || null, first_seen: d.first_seen ? new Date(d.first_seen).toISOString() : null, last_seen: d.last_seen ? new Date(d.last_seen).toISOString() : null }));
  const file = path.join(dbDir, DEVICES_FILE);
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify({ schema: 'odak.devices/1', devices }, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

/** Names someone set in devices.json (by hand, or in an archive copied from elsewhere) win. */
function importDeviceNames() {
  const file = path.join(dbDir, DEVICES_FILE);
  try {
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const d of Array.isArray(data.devices) ? data.devices : []) {
        if (typeof d.id !== 'string' || !d.id) continue;
        ensureDevice(d.id);
        if (typeof d.name === 'string' && d.name.trim()) db.prepare('UPDATE devices SET name = ? WHERE id = ?').run(d.name.trim().slice(0, 40), d.id);
        // Only into a rebuilt archive: what this one knows came from the device itself
        if (d.model === 'STANDARD' || d.model === 'LITE') db.prepare('UPDATE devices SET model = ? WHERE id = ? AND model IS NULL').run(d.model, d.id);
      }
    }
    writeDeviceNames();
  } catch (err) {
    console.error('devices.json:', err.message);
  }
}

const CLOCK_SET_AFTER = 1577836800;   // 1 Jan 2020 (s): earlier times are an unset clock

/** Every device with a name or data, most recently seen first: [{ id, name, model, count, dust }]; dust: its values vary. */
function listDevices() {
  const latest = latestShownTime();
  // First/last only from records with a set clock: until Odak knows the time it counts from 1 Jan 2000
  const columns = tableColumns();
  const valid = columns.includes('time_valid') ? 'AND (time_valid = 1 OR time_valid IS NULL)' : '';
  // Without a dust sensor the value is 0 plus the calibration offset, so two values prove nothing
  const dust = columns.includes('pm25') ? 'COUNT(DISTINCT pm25) >= 3' : '0';
  const ok = `time_utc >= ${CLOCK_SET_AFTER} ${valid}`;
  const stats = new Map(db.prepare(`SELECT device, COUNT(*) AS n, MIN(CASE WHEN ${ok} THEN time_utc END) AS first, MAX(CASE WHEN time_utc <= ? AND ${ok} THEN time_utc END) AS last, ${dust} AS dust FROM measurements GROUP BY device`).all(latest)
    .map((r) => [r.device, r]));
  return db.prepare('SELECT id, name, model, last_seen, synced_at FROM devices ORDER BY last_seen DESC').all()
    .map((d) => {
      const s = stats.get(d.id);
      return { id: d.id, name: d.name, model: d.model, count: s?.n || 0, first: s?.first ?? null, last: s?.last ?? null, dust: !!s?.dust, lastSeen: d.last_seen || 0, syncedAt: d.synced_at || 0 };
    })
    .filter((d) => d.id !== '' || d.count);
}

/** A device was connected. Returns { id, name }; name is null until the user has given it one. */
function deviceSeen(id) {
  const isNew = !deviceRow(id);
  ensureDevice(id);
  db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(Date.now(), id);
  writeDeviceNames();
  return { id, name: deviceRow(id).name, isNew };
}

/** What the device says it is: 'STANDARD' or 'LITE'. Kept, because its pages also open without it. */
function setDeviceModel(id, model) {
  if (typeof id !== 'string' || !id) throw new Error('No device');
  if (model !== 'STANDARD' && model !== 'LITE') throw new Error(`Unknown model: ${model}`);
  ensureDevice(id);
  db.prepare('UPDATE devices SET model = ? WHERE id = ?').run(model, id);
  writeDeviceNames();
}

/** An empty name clears it; the app then shows "Odak" and the end of the serial number. */
function renameDevice(id, name) {
  ensureDevice(id);
  const clean = typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : null;
  db.prepare('UPDATE devices SET name = ? WHERE id = ?').run(clean, id);
  writeDeviceNames();
}

/** Forget a device: its measurements, Air Coach log, fingerprint and name. Returns the records removed. */
function removeDevice(id) {
  if (typeof id !== 'string') throw new Error('No device');
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM measurements WHERE device = ?').get(id);
  db.exec('BEGIN');
  try {
    for (const sql of ['DELETE FROM measurements WHERE device = ?', 'DELETE FROM care WHERE device = ?', 'DELETE FROM integrity WHERE device = ?', 'DELETE FROM devices WHERE id = ?']) db.prepare(sql).run(id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  writeDeviceNames();
  return n;
}

/** { count, lastSeq, syncedAt } of a device, or null while it has nothing stored. */
function info(device) {
  const count = countOf(device);
  if (count === 0) return null;
  const row = deviceRow(device);
  return { count, lastSeq: row?.last_seq ?? -1, syncedAt: row?.synced_at ?? 0 };
}

/**
 * Everything Insights needs, as typed arrays (they cross to the window quickly): time in ms, sorted,
 * and one Float64Array per entry of SERIES, NaN for no value. Records without a valid clock, or with
 * a time in the future, are left out.
 */
function series(device) {
  const columns = tableColumns();
  const has = (name) => columns.includes(name);
  const valid = has('time_valid') ? 'AND (time_valid = 1 OR time_valid IS NULL)' : '';
  const where = `WHERE device = ? AND time_utc <= ? ${valid}`;
  const latest = latestShownTime();
  const { n } = db.prepare(`SELECT COUNT(*) AS n FROM measurements ${where}`).get(device, latest);
  const out = { n, t: new Float64Array(n) };
  const keys = Object.keys(SERIES).filter((key) => has(SERIES[key]));
  for (const key of Object.keys(SERIES)) out[key] = new Float64Array(n).fill(NaN);
  const select = ['time_utc', ...keys.map((key) => SERIES[key])].join(', ');
  let i = 0;
  for (const row of db.prepare(`SELECT ${select} FROM measurements ${where} ORDER BY time_utc, seq`).all(device, latest)) {
    out.t[i] = row.time_utc * 1000;
    for (const key of keys) {
      const value = row[SERIES[key]];
      if (typeof value === 'number') out[key][i] = value;
    }
    i++;
  }
  return out;
}

const careLog = (device) => db.prepare('SELECT t, action, driver, level, answer, outcome FROM care WHERE device = ? ORDER BY t').all(device)
  .map((e) => ({ ...e }));

/** The Air Coach log as Insights shows it: cards with a future time are left out, like measurements. */
const shownCareLog = (device) => careLog(device).filter((e) => e.t <= latestShownTime() * 1000);

/** All of a device's records in its CSV form, for exports. */
function allRows(device) {
  const columns = recordColumns();
  const rows = [];
  for (const row of db.prepare(`SELECT ${columns.join(', ')} FROM measurements WHERE device = ? ORDER BY time_utc, seq`).all(device)) {
    rows.push(columns.map((column) => (row[column] === null ? '' : String(row[column]))));
  }
  return { columns, rows };
}

/**
 * Do we know the record a device calls its oldest? No record with that seq at all also counts: the
 * device may have overwritten what we hold. A different time for the same seq means it was erased.
 */
function knowsRecord(device, { seq, time }) {
  const bySeq = db.prepare('SELECT COUNT(*) AS n FROM measurements WHERE device = ? AND seq = ?').get(device, seq).n;
  if (bySeq === 0) return true;
  return db.prepare('SELECT COUNT(*) AS n FROM measurements WHERE device = ? AND seq = ? AND time_utc = ?').get(device, seq, time).n > 0;
}

/** Give the data from before devices were told apart to `device`. */
function claimUnassigned(device) {
  const old = deviceRow(UNASSIGNED);
  transaction(() => {
    db.prepare('UPDATE measurements SET device = ? WHERE device = ?').run(device, UNASSIGNED);
    db.prepare('UPDATE care SET device = ? WHERE device = ?').run(device, UNASSIGNED);
    if (old) {
      db.prepare('UPDATE devices SET last_seq = ?, synced_at = ? WHERE id = ?').run(old.last_seq, old.synced_at, device);
      db.prepare('DELETE FROM devices WHERE id = ?').run(UNASSIGNED);
    }
  });
}

/**
 * Before a sync: { lastSeq, known, care }. `known` says the device still has the history we hold, so
 * the sync can carry on after lastSeq; `care` is its stored Air Coach log. `oldest` is the device's
 * oldest record ({ seq, time }), if any.
 */
function syncStart({ device, oldest }) {
  ensureDevice(device);
  if (device !== UNASSIGNED && countOf(UNASSIGNED) > 0 && countOf(device) === 0
      && (!oldest || knowsRecord(UNASSIGNED, oldest))) {
    claimUnassigned(device);
  }
  return { lastSeq: deviceRow(device).last_seq, known: !oldest || knowsRecord(device, oldest), care: careLog(device) };
}

/** Store one sync in a single step. Returns how many measurements were new. */
function addSync({ device, columns, rows, care, lastSeq, syncedAt }) {
  return transaction(() => {
    ensureDevice(device);
    const added = rows && rows.length ? insertRows(device, columns, rows) : 0;
    if (care && care.length) insertCare(device, care);
    if (lastSeq !== undefined) db.prepare('UPDATE devices SET last_seq = ? WHERE id = ?').run(lastSeq, device);
    db.prepare('UPDATE devices SET synced_at = ? WHERE id = ?').run(syncedAt, device);
    if (added > 0 || !db.prepare('SELECT 1 FROM integrity WHERE device = ?').get(device)) storeDigest(device);
    return added;
  });
}

// ─── Calibration ────────────────────────────────────────────────────────────
// `values` = { co2: { mult, offset }, … } (src/modules/calibration.js).

/** The stored calibrations of a device, newest first: [{ t, firmware, values, toCheck }]. */
function calibrations(device) {
  return db.prepare('SELECT t, firmware, vals, to_check FROM calibration WHERE device = ? ORDER BY id DESC').all(device)
    .map((r) => ({ t: r.t, firmware: r.firmware, values: JSON.parse(r.vals), toCheck: r.to_check === 1 }));
}

/**
 * Keep the calibration read from a device. The same values again only update the newest row.
 * `toCheck`: a firmware update follows, so compare when the device is back (calibrationChecked).
 */
function saveCalibration({ device, firmware, values, toCheck }) {
  if (typeof device !== 'string' || !device) throw new Error('No device');
  const text = JSON.stringify(values);
  const last = db.prepare('SELECT id, vals FROM calibration WHERE device = ? ORDER BY id DESC LIMIT 1').get(device);
  if (last && last.vals === text) {
    db.prepare('UPDATE calibration SET t = ?, firmware = ?, to_check = ? WHERE id = ?').run(Date.now(), firmware ?? null, toCheck ? 1 : 0, last.id);
  } else {
    db.prepare('UPDATE calibration SET to_check = 0 WHERE device = ?').run(device);
    db.prepare('INSERT INTO calibration (device, t, firmware, vals, to_check) VALUES (?, ?, ?, ?, ?)').run(device, Date.now(), firmware ?? null, text, toCheck ? 1 : 0);
  }
  // Not just in the write-ahead log: this copy has to survive a crash during the update
  if (toCheck) db.exec('PRAGMA wal_checkpoint(FULL)');
}

/** The device is back after the update and its calibration is right. */
function calibrationChecked(device) {
  db.prepare('UPDATE calibration SET to_check = 0 WHERE device = ?').run(device);
}

// ─── Integrity ──────────────────────────────────────────────────────────────
// After every sync the app stores a SHA-256 over a device's records. Checking later recomputes it:
// a changed digest means the stored records changed outside the app (a damaged disk, an edited file).
// It cannot tell that the data came from this Odak; that needs the device's own record chain.

function digestOf(device) {
  const columns = recordColumns();
  const hash = crypto.createHash('sha256');
  let rows = 0;
  for (const row of db.prepare(`SELECT ${columns.join(', ')} FROM measurements WHERE device = ? ORDER BY time_utc, seq`).all(device)) {
    hash.update(columns.map((c) => (row[c] === null ? '' : String(row[c]))).join(','));
    hash.update('\n');
    rows++;
  }
  return { rows, digest: hash.digest('hex') };
}

function storeDigest(device) {
  const { rows, digest } = digestOf(device);
  db.prepare('INSERT OR REPLACE INTO integrity (device, rows, digest, updated_at) VALUES (?, ?, ?, ?)').run(device, rows, digest, Date.now());
  return digest;
}

/**
 * Check the database file and a device's records. Returns { ok, fileOk, rows, digest, stored }:
 * ok is false when SQLite finds damage or the records no longer match the digest of the last sync.
 */
function verify(device) {
  const check = db.prepare('PRAGMA quick_check').all().map((r) => Object.values(r)[0]);
  const fileOk = check.length === 1 && check[0] === 'ok';
  const stored = db.prepare('SELECT rows, digest, updated_at FROM integrity WHERE device = ?').get(device);
  const now = digestOf(device);
  if (!stored && now.rows > 0) {
    // Archives from before 0.9 have no digest yet: start from what is there now
    storeDigest(device);
    return { ok: fileOk, fileOk, rows: now.rows, digest: now.digest, stored: null, checkedAt: Date.now() };
  }
  const matches = !stored || stored.digest === now.digest;
  return { ok: fileOk && matches, fileOk, matches, rows: now.rows, digest: now.digest, stored: stored ? { ...stored } : null, checkedAt: Date.now() };
}

/** Size and contents of the archive for the Archive screen. */
function stats() {
  let bytes = 0;
  for (const file of [DB_FILE, `${DB_FILE}-wal`, DEVICES_FILE]) {
    try { bytes += fs.statSync(path.join(dbDir, file)).size; } catch (e) { /* not there */ }
  }
  const integrity = new Map(db.prepare('SELECT device, rows, digest, updated_at FROM integrity').all().map((r) => [r.device, { ...r }]));
  return { dir: dbDir, bytes, schema: 1, devices: listDevices().map((d) => ({ ...d, integrity: integrity.get(d.id) || null })) };
}

module.exports = {
  DB_FILE, DEVICES_FILE, open, close, isOpen, directory, listDevices, deviceSeen, setDeviceModel, renameDevice, removeDevice, info, series, careLog,
  shownCareLog, allRows, syncStart, addSync, verify, stats, digestOf, calibrations, saveCalibration, calibrationChecked,
};
