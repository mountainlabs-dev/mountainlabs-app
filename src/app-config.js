// Where the archive lives and the app's own settings (main process).
//
// The archive is a folder the user picks on first start: the history database, devices.json and
// nothing else, so it can be backed up, moved or opened without the app. Until a folder is picked
// (and for people updating from 0.8) the database stays in the app's data folder.
//
// app-config.json, in the app's data folder:
//   archiveDir         the chosen folder; null = the app's data folder
//   archiveBookmark    Mac App Store: security-scoped bookmark of a folder outside the sandbox
//   setupDone          the first-start screen was answered (or skipped)
//   closeToTray        Windows: ✕ hides to the notification area instead of quitting
//   trayHintShown      Windows: the "still running" notice was shown once
//   openAtLogin        Windows: start hidden in the notification area when signing in

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const CONFIG_FILE = 'app-config.json';
const FOLDER_NAMES = { en: 'Mountain Labs Archive', tr: 'Mountain Labs Arşivi', de: 'Mountain Labs Archiv' };

const DEFAULTS = {
  archiveDir: null,
  archiveBookmark: null,
  setupDone: false,
  closeToTray: process.platform === 'win32',
  trayHintShown: false,
  openAtLogin: false,
};

let config = null;
let stopAccess = null;   // ends access to a security-scoped folder

const configFile = () => path.join(app.getPath('userData'), CONFIG_FILE);

function load() {
  if (config) return config;
  try {
    config = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(configFile(), 'utf8')) };
  } catch (e) {
    config = { ...DEFAULTS };
  }
  return config;
}

function save(changes) {
  config = { ...load(), ...changes };
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(`${configFile()}.tmp`, JSON.stringify(config, null, 2));
  fs.renameSync(`${configFile()}.tmp`, configFile());
  return config;
}

const get = (key) => load()[key];

/**
 * The suggested archive folder. macOS: Documents (Time Machine backs it up). Windows: the user's
 * own folder, because Documents is often synced to OneDrive and the archive should stay local.
 * In the Mac App Store build Documents is the sandbox's own.
 */
function suggestedDir(lang = 'en') {
  const name = FOLDER_NAMES[lang] || FOLDER_NAMES.en;
  const base = process.platform === 'win32' ? app.getPath('home') : app.getPath('documents');
  return path.join(base, name);
}

/** The archive folder in use now. */
function archiveDir() {
  return load().archiveDir || app.getPath('userData');
}

/** Mac App Store: open the bookmarked folder before using it (once per run). */
function startAccess() {
  const { archiveBookmark } = load();
  if (!process.mas || !archiveBookmark || stopAccess) return;
  try {
    stopAccess = app.startAccessingSecurityScopedResource(archiveBookmark);
  } catch (err) {
    console.error('Archive bookmark:', err.message);
  }
}

function endAccess() {
  if (stopAccess) stopAccess();
  stopAccess = null;
}

/** Inside a OneDrive folder (Windows): the archive would be uploaded to the cloud. */
function inOneDrive(dir) {
  if (process.platform !== 'win32') return false;
  const roots = [process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial].filter(Boolean);
  const lower = path.resolve(dir).toLowerCase();
  return roots.some((root) => lower.startsWith(path.resolve(root).toLowerCase()));
}

module.exports = { load, save, get, suggestedDir, archiveDir, startAccess, endAccess, inOneDrive, FOLDER_NAMES };
