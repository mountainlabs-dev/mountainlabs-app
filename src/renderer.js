// Renderer process for Mountain Labs (Odak): sidebar with devices, and five pages:
// Today, Analyses, My Plan, Archive and Device. Serial protocol, archive sync and firmware updates.

import { PHASES, samplesFromHistory, samplesFromSeries, parseImportFile, parseCareLog } from './modules/insights.js';
import { TodayView } from './modules/today.js';
import { AnalysisView } from './modules/analysis.js';
import { LimitsView, openLimits } from './modules/limits.js';
import { AirAlerts } from './modules/alerts.js';
import { BirdView, parsePet, isPetLine, endsPet } from './modules/bird.js';
import { STANDARD, LITE, isLite, modelName, onlyMeasured, hasDust, modelIn, modelOfReading, modelOfSamples, firmwareChannel, channelModel } from './modules/models.js';
import {
  FILE_SCHEMA as CALIBRATION_SCHEMA, parseCalibrationLine, parseCalibrationFile, isComplete, isSetReply, differences,
  calibrationState, commandsFor, erasesCalibration, sameDevice,
} from './modules/calibration.js';
import { t, lang, locale, saveLanguage, translatePage, LANGUAGES, sentences } from './i18n.js';

// Static text first, before anything below writes translated text into the page
translatePage();
window.api.setLanguage(lang);

// Daily schedule: profiles and parts of the day, in the firmware's order
const SCHEDULE_PROFILES = ['weekday', 'weekend'];
const SCHEDULE_PHASES = ['Wake', 'Focus', 'Rest', 'Sleep'];
const PAGES = ['today', 'analyses', 'plan', 'archive', 'device'];
const platform = window.odakPlatform?.platform === 'darwin' ? 'mac' : window.odakPlatform?.platform === 'win32' ? 'win' : 'linux';
document.body.classList.add(`platform-${platform}`);

document.addEventListener('DOMContentLoaded', () => {
  setupChartDefaults();
  
  // DOM Elements
  const portSelect = document.getElementById('port-select');
  const refreshPortsBtn = document.getElementById('refresh-ports');
  const connectBtn = document.getElementById('connect-btn');
  const disconnectBtn = document.getElementById('disconnect-btn');
  const connectionStatus = document.getElementById('connection-status');
  const cliInput = document.getElementById('cli-input');
  const cliSendBtn = document.getElementById('cli-send');
  const cliOutput = document.getElementById('cli-output');
  const cmdBtns = document.querySelectorAll('.cmd-btn');
  const loggingToggle = document.getElementById('logging-toggle');
  const selectLogFileBtn = document.getElementById('select-log-file');
  const logFilePath = document.getElementById('log-file-path');
  const selectFirmwareBtn = document.getElementById('select-firmware');
  const firmwareFileInput = document.getElementById('firmware-file');
  const updateFirmwareBtn = document.getElementById('update-firmware');
  const updateProgress = document.getElementById('update-progress');
  const updateProgressContainer = document.getElementById('update-progress-container');
  const updateStatus = document.getElementById('update-status');
  const errorMessage = document.getElementById('error-message');
  const infoFirmware = document.getElementById('info-firmware');
  const infoBatteryV = document.getElementById('info-battery-v');
  const logCount = document.getElementById('log-count');
  
  // Device clock elements
  const setTimeBtn = document.getElementById('set-time-btn');
  const autoTimeToggle = document.getElementById('auto-time-toggle');
  const clockNow = document.getElementById('clock-now');
  const clockTz = document.getElementById('clock-tz');
  const clockDevice = document.getElementById('clock-device');
  const clockStatus = document.getElementById('clock-status');
  
  // Application state
  let isConnected = false;
  let selectedPort = null;
  let commandHistory = [];
  let commandIndex = -1;
  let selectedFirmwarePath = null;
  let loggedLines = 0;
  let appInfo = { platform: window.odakPlatform?.platform, mas: !!window.odakPlatform?.mas, setupDone: true };
  let currentPage = 'today';
  
  // Connection lifecycle state
  let connectionSeq = 0;          // bumps on every (re)connect/disconnect so stale startup tasks stop
  let connectTasks = Promise.resolve();   // what runs after connecting (settings, clock, sync …)
  let connectTasksDone = false;
  let lastConnectedPort = null;   // port to come back to after the device restarts or is replugged
  let reconnectWanted = false;    // true after an unexpected loss of the device
  let reconnecting = false;       // a reconnect attempt is in progress
  let reconnectPoll = null;       // faster port polling while waiting for the device
  let expectingClose = false;     // the user asked to disconnect
  let firmwareUpdating = false;   // the flash script owns the port
  const lineWaiters = new Set();  // pending request() calls waiting for a reply line
  const lineListeners = new Set(); // collectLines() calls taking in everything Odak says
  let historyDump = null;         // history download in progress ($DATA_DUMP)
  let quietCareLog = false;       // Air Coach log download in progress ($CARE_LOG)
  let quietPet = false;           // the app itself asked for $PET: keep it out of the console
  const skippedPorts = new Set(); // Odak ports the user disconnected by hand: not reconnected until replugged
  let autoConnecting = false;
  let appReady = false;           // auto-connect waits for the first-start questions
  
  // ODAK is a Raspberry Pi RP2040 (USB vendor 2e8a)
  const ODAK_USB_VENDOR_ID = '2e8a';
  // How long the device may stay busy (boot, PM warm-up, measurement) before it reads commands
  const DEVICE_READY_TIMEOUT_MS = 90000;
  const AUTO_TIME_KEY = 'odak.autoSetTime';
  const RESTART_MS = 30000;       // after an update, how long Odak may take to come back
  const VIEWED_KEY = 'odak.viewedDevice';
  const BACKGROUND_SYNC_MS = 10 * 60 * 1000;
  const fw = {
    version: null,        // installed version read from the device, e.g. '2.9'
    board: null,          // 'v1' / 'v2' from that version
    model: null,          // 'STANDARD' / 'LITE' from the device; null: it did not say
    modelAsked: false,    // asked again after its first measurement (see checkModelAgain)
    modelTries: 0,        // how often that question got no answer
    logRead: false,       // its measurements have been read: they can tell the model (see settleModel)
    readState: 'none',    // 'none' (not connected) | 'checking' | 'ok' | 'unknown' | 'no-reply'
    boards: null,         // the firmware list: { v1: {...}, v2: {...}, 'v2-lite': {...} }
    listError: null,
    loading: false,
    busy: false,
    offered: new Set(),   // updates already offered this session ('v2-2.10')
  };
  const MAX_CLI_LINES = 5000;
  const deviceSettings = { freq: null, type: null, lang: null, buzzer: null };
  const SETTING_SELECTS = { 'set-freq': 'freq', 'set-type': 'type', 'set-lang': 'lang', 'set-buzzer': 'buzzer' };
  // $SET_LANG values. `since`: the first firmware with that language, per board
  const SCREEN_LANGUAGES = [
    { value: '0', code: 'TR', name: 'Türkçe' },
    { value: '1', code: 'EN', name: 'English' },
    { value: '2', code: 'DE', name: 'Deutsch', since: { v1: '1.8.0', v2: '2.9.18' } },
    { value: '3', code: 'JA', name: '日本語', since: { v1: '1.8.0', v2: '2.9.20' } },
  ];
  const deviceMemory = new Map();  // device id -> { count, usedKb, totalKb, oldest, newest, chain, readAt }
  const integrity = new Map();     // device id -> result of the last check
  const verifying = new Set();     // devices being checked now
  const verifyFailed = new Set();  // devices whose automatic check could not run
  
  function setupEventListeners() {
    // Pages
    for (const item of document.querySelectorAll('.nav-item[data-page]')) {
      item.addEventListener('click', () => showPage(item.dataset.page));
    }
    for (const link of document.querySelectorAll('[data-goto]')) {
      link.addEventListener('click', () => showPage(link.dataset.goto));
    }
    byId('nav-settings').addEventListener('click', openSettings);
    byId('nav-guide').addEventListener('click', () => window.api.openGuide());
    
    // Settings: language, name, Windows options
    const langSelect = byId('lang-select');
    langSelect.value = lang;
    langSelect.addEventListener('change', () => changeLanguage(langSelect.value));
    byId('settings-name').addEventListener('change', (event) => {
      try { localStorage.setItem(USER_NAME_KEY, event.target.value.trim()); } catch (e) { /* ignore */ }
    });
    byId('settings-archive').addEventListener('click', () => {
      bootstrap.Modal.getOrCreateInstance(byId('settings-modal')).hide();
      showPage('archive');
    });
    byId('settings-tray').addEventListener('change', (event) => window.api.setSettings({ closeToTray: event.target.checked }));
    byId('settings-alerts').addEventListener('change', (event) => {
      try { localStorage.setItem(ALERTS_KEY, String(event.target.checked)); } catch (e) { /* ignore */ }
    });
    byId('settings-check').addEventListener('click', () => checkAppUpdate({ asked: true }));
    byId('app-update-later').addEventListener('click', () => {
      appUpdateDismissed = byId('app-update').dataset.version;
      byId('app-update').classList.add('d-none');
    });
    byId('support-save').addEventListener('click', saveSupportReport);
    byId('settings-login').addEventListener('change', (event) => window.api.setSettings({ openAtLogin: event.target.checked }));
    
    // Port selection and connection
    connectBtn.addEventListener('click', () => connectToPort());
    disconnectBtn.addEventListener('click', disconnectPort);
    refreshPortsBtn.addEventListener('click', refreshPorts);
    portSelect.addEventListener('change', handlePortSelection);
    
    // CLI Interface
    cliSendBtn.addEventListener('click', sendCommand);
    cliInput.addEventListener('keydown', handleCliInputKeydown);
    byId('clear-console').addEventListener('click', () => clearCliOutput());
    byId('export-console').addEventListener('click', () => exportConsoleOutput());
    
    cmdBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const cmd = btn.dataset.cmd;
        const immediate = btn.dataset.immediate === 'true';
        byId('adv-cli').open = true;
        
        if (immediate) {
          // Send immediately for commands that don't require values
          cliInput.value = cmd;
          sendCommand();
        } else {
          // Commands that take a value: fill "CMD," and let the user type it
          cliInput.value = `${cmd},`;
          cliInput.focus();
          if (btn.title) addToCliOutput(`${cmd}: ${btn.title}`, 'cli-info');
        }
      });
    });
    
    // Data logging
    loggingToggle.addEventListener('change', toggleLogging);
    selectLogFileBtn.addEventListener('click', selectLogFile);
    
    // Firmware update
    selectFirmwareBtn.addEventListener('click', selectFirmwareFile);
    updateFirmwareBtn.addEventListener('click', updateFirmware);
    byId('fw-install').addEventListener('click', installLatestFirmware);
    byId('fw-check').addEventListener('click', loadFirmwareList);
    byId('set-enclosure').addEventListener('change', () => saveEnclosure(connectionSeq, byId('set-enclosure').value));
    byId('cal-restore').addEventListener('click', restoreCalibration);
    byId('cal-open').addEventListener('click', openCalibrationFile);
    byId('cal-save').addEventListener('click', saveCalibrationFile);
    byId('fw-board-select').addEventListener('change', renderFirmware);
    byId('fw-modal-update').addEventListener('click', () => {
      bootstrap.Modal.getOrCreateInstance(byId('fw-modal')).hide();
      showPage('device');
      installLatestFirmware();
    });

    // Device clock
    setTimeBtn.addEventListener('click', () => setDeviceTime());
    try {
      autoTimeToggle.checked = localStorage.getItem(AUTO_TIME_KEY) !== 'false';
    } catch (e) { /* storage blocked: keep default */ }
    autoTimeToggle.addEventListener('change', () => {
      try { localStorage.setItem(AUTO_TIME_KEY, String(autoTimeToggle.checked)); } catch (e) { /* ignore */ }
    });
    tickClock();
    setInterval(tickClock, 1000);
    
    // Device: name and settings
    const nameInput = byId('dev-name');
    nameInput.addEventListener('change', () => renameDevice(viewedDevice, nameInput.value));
    nameInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') nameInput.blur(); });
    for (const select of document.querySelectorAll('.settings-card select[data-cmd]')) {
      select.addEventListener('change', () => writeDeviceSetting(select));
    }
    
    // Daily schedule
    byId('plan-save').addEventListener('click', savePlan);
    for (const input of document.querySelectorAll('.schedule-profile input[type="time"]')) {
      input.addEventListener('input', () => {
        renderScheduleVisuals();
        if (isConnected) setScheduleStatus(t('Click "Save to Odak" to keep the changes.'));
      });
    }
    byId('sched-copy-btn').addEventListener('click', () => {
      SCHEDULE_PHASES.forEach((_, i) => { byId(`sched-weekend-${i}`).value = byId(`sched-weekday-${i}`).value; });
      renderScheduleVisuals();
      setScheduleStatus(t('Weekend times copied from weekdays. Click "Save to Odak" to keep them.'));
    });
    
    // Today and Archive
    byId('today-sync').addEventListener('click', () => syncNow());
    byId('ar-sync').addEventListener('click', () => syncNow());
    byId('today-export').addEventListener('click', () => exportArchive('csv'));
    byId('ar-export').addEventListener('click', () => exportArchive(document.querySelector('input[name="ar-format"]:checked').value));
    byId('ar-import').addEventListener('click', openHistoryFile);
    byId('ar-change').addEventListener('click', changeArchiveFolder);
    byId('ar-reveal').addEventListener('click', () => window.api.revealArchive());
    byId('ar-verify').addEventListener('click', () => verifyArchive(viewedDevice, { show: true }));
    byId('today-banner-switch').addEventListener('click', () => {
      if (connectedDevice) selectDevice(connectedDevice.id);
    });
    setupDropImport();
    
    // Windows has no menu bar: the shortcuts live here (macOS and Linux: in the menu)
    if (platform === 'win') {
      document.addEventListener('keydown', (event) => {
        if (!event.ctrlKey || event.altKey || event.metaKey) return;
        const key = event.key.toLowerCase();
        if (/^[1-5]$/.test(key)) { showPage(PAGES[Number(key) - 1]); event.preventDefault(); }
        else if (key === 'r') { syncNow(); event.preventDefault(); }
        else if (key === 'e') { exportArchive('csv'); event.preventDefault(); }
        else if (key === ',') { openSettings(); event.preventDefault(); }
      });
    }
  }
  
  function setupApiCommunication() {
    // Listen for port list updates
    window.api.onPortsList((ports) => {
      updatePortList(ports);
    });
    
    // Listen for connection status updates
    window.api.onConnectionStatus((status) => {
      updateConnectionStatus(status);
    });
    
    // Listen for serial data
    window.api.onSerialData((data) => {
      processSerialData(data);
    });
    
    // Listen for errors
    window.api.onError((error) => {
      displayError(error);
    });
    
    // Listen for firmware update progress
    window.api.onFirmwareProgress((data) => {
      updateFirmwareProgress(data);
    });
    
    // Menu, tray and quit
    window.api.onAppCommand(({ name, data }) => {
      if (name === 'page' && PAGES.includes(data)) showPage(data);
      else if (name === 'sync') syncNow();
      else if (name === 'limits') openLimits('iaq');
      else if (name === 'export') exportArchive('csv');
      else if (name === 'settings') openSettings();
      else if (name === 'quit') prepareQuit();
    });
  }
  
  // ─── Pages ──────────────────────────────────────────────────────────────────
  function showPage(page) {
    if (!PAGES.includes(page)) return;
    currentPage = page;
    for (const section of document.querySelectorAll('.page')) section.classList.toggle('on', section.id === `page-${page}`);
    for (const item of document.querySelectorAll('.nav-item[data-page]')) {
      const on = item.dataset.page === page;
      item.classList.toggle('on', on);
      if (on) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current');
    }
    byId('content').scrollTop = 0;
    // Charts need a visible canvas
    if (page === 'today') { renderToday(); todayView.renderChart(); readBird(connectionSeq); }
    if (page === 'analyses') analysisView.render();
    if (page === 'plan') renderScheduleVisuals();
    if (page === 'archive') renderArchive();
    if (page === 'device') {
      renderDevicePage();
      if (!fw.boards && !fw.loading) loadFirmwareList();
    }
  }
  
  function openSettings() {
    byId('settings-name').value = userName() || '';
    byId('settings-alerts').checked = alertsOn();
    byId('settings-version').textContent = t('Version {version}', { version: appInfo.version || '—' });
    byId('settings-check').classList.toggle('d-none', !!appInfo.fromStore);
    byId('settings-check-result').textContent = appInfo.fromStore ? t('The app store keeps this app up to date.') : '';
    byId('settings-tray').checked = !!appInfo.closeToTray;
    byId('settings-login').checked = !!appInfo.openAtLogin;
    byId('settings-login-row').classList.toggle('d-none', !!appInfo.store);
    bootstrap.Modal.getOrCreateInstance(byId('settings-modal')).show();
  }
  
  /** Switch the interface language: reload in it (after closing the port, which the reload would leave open). */
  async function changeLanguage(code) {
    if (!LANGUAGES[code]) return;
    saveLanguage(code);
    if (isConnected) {
      expectingClose = true;
      await window.api.disconnectPort();
    }
    window.location.reload();
  }
  
  // ─── Names: the user's and the devices' ─────────────────────────────────────
  const USER_NAME_KEY = 'odak.userName';
  let nameDialogs = Promise.resolve();   // one dialog at a time
  
  /** Show the name dialog after any open one. Resolves to the trimmed name, or null for "Not now". */
  function askName({ title, text, placeholder = '', value = '' }) {
    const ask = () => new Promise((resolve) => {
      const modal = bootstrap.Modal.getOrCreateInstance(byId('name-modal'));
      const input = byId('name-input');
      byId('name-modal-title').textContent = title;
      byId('name-modal-text').textContent = text;
      input.placeholder = placeholder;
      input.value = value;
      let shown = false;
      let answered = false;
      const finish = (result) => {
        if (answered) return;
        answered = true;
        byId('name-modal').addEventListener('hidden.bs.modal', () => resolve(result), { once: true });
        if (shown) modal.hide();     // Bootstrap ignores hide() while it is still fading in
      };
      // Stays in place after the answer: without it a second click on Save submits the
      // form, which reloads the page and loses the connection.
      byId('name-form').onsubmit = (event) => {
        event.preventDefault();
        finish(input.value.trim() || null);
      };
      byId('name-skip').onclick = () => finish(null);
      byId('name-modal').addEventListener('shown.bs.modal', () => {
        shown = true;
        if (answered) modal.hide();
        else input.select();
      }, { once: true });
      modal.show();
    });
    nameDialogs = nameDialogs.then(ask);
    return nameDialogs;
  }
  
  function userName() {
    try { return localStorage.getItem(USER_NAME_KEY); } catch (e) { return ''; }
  }
  
  /** What to call a device in the interface: its name, else "Odak" and the end of its serial number. */
  function deviceLabel(id, name) {
    if (name) return name;
    if (id === '') return t('Earlier data');
    const product = modelName(modelOf(id));
    if (!id || id === 'odak') return product;
    return `${product} ${String(id).slice(-4).toUpperCase()}`;
  }
  
  /** Without a USB serial number devices can't be told apart: they all share the id 'odak'. */
  const hasOwnId = (id) => !!id && id !== 'odak';
  
  /** The model of a device: as it just said, or as the archive remembers it for its serial number. */
  function modelOf(id) {
    return (connectedDevice?.id === id && connectedDevice?.model) || (hasOwnId(id) && deviceById(id)?.model) || null;
  }
  
  function deviceById(id) {
    return deviceList.find((d) => d.id === id) || null;
  }
  
  /** Connected to an Odak: recognise it; a device never seen before is asked for a name. */
  async function identifyDevice(path) {
    const port = knownPorts.find((p) => p.path === path);
    connectedDevice = port && isOdakPort(port) ? { id: port.serialNumber || 'odak', name: null } : null;
    renderShell();
    if (!connectedDevice) return;
    const seen = await window.api.deviceSeen(connectedDevice.id);
    if (!seen.success) return;
    connectedDevice.name = seen.device.name;
    // Show the device that is plugged in, unless the user is looking at another one on purpose
    if (viewedDevice === null || !deviceById(viewedDevice)?.count || !viewedByUser) await loadDeviceHistory(connectedDevice.id);
    else await refreshDeviceList();
    if (seen.device.isNew && !connectedDevice.name) await nameNewDevice();
  }
  
  async function nameNewDevice() {
    const device = connectedDevice;
    if (!device) return;
    const name = await askName({
      title: t('New Odak found'),
      text: t('Give it a name so you can tell your devices apart, for example the room it is in.'),
      placeholder: t('Living room, bedroom…'),
      value: '',
    });
    if (name) await renameDevice(device.id, name);
  }
  
  async function renameDevice(id, name) {
    if (id === null || id === undefined) return;
    const clean = String(name || '').trim().slice(0, 40);
    const result = await window.api.renameDevice(id, clean);
    if (!result.success) {
      displayError({ message: t('Could not rename the device'), details: result.error });
      return;
    }
    if (connectedDevice?.id === id) connectedDevice.name = clean || null;
    await refreshDeviceList();
  }
  
  async function removeDevice(d) {
    const result = await window.api.removeDevice(d.id, deviceLabel(d.id, d.name), d.count.toLocaleString(locale));
    if (result.canceled) return;
    if (!result.success) {
      setArchiveStatus(t('Could not remove the device: {error}', { error: result.error }), 'danger');
      return;
    }
    integrity.delete(d.id);
    verifyFailed.delete(d.id);
    deviceMemory.delete(d.id);
    // Showing the removed device: switch to the most recently seen one
    if (d.id === viewedDevice) await loadDeviceHistory();
    else await refreshDeviceList();
    setArchiveStatus(t('{name} removed from the archive.', { name: deviceLabel(d.id, d.name) }), 'success');
    renderArchive();
  }

  async function refreshDeviceList() {
    const result = await window.api.loadHistory(viewedDevice ?? undefined);
    if (result.success) deviceList = result.devices;
    renderShell();
  }
  
  // ─── Sidebar and the shared status ──────────────────────────────────────────
  function relativeTime(ms) {
    if (!ms) return '';
    const minutes = Math.round((Date.now() - ms) / 60000);
    if (minutes < 1) return t('just now');
    if (minutes < 60) return t('{n} min ago', { n: minutes });
    const sameDay = new Date(ms).toDateString() === new Date().toDateString();
    if (sameDay) return t('today {time}', { time: new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) });
    const yesterday = new Date(Date.now() - 86400e3).toDateString() === new Date(ms).toDateString();
    if (yesterday) return t('yesterday {time}', { time: new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) });
    return new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  }
  
  /** Devices for the sidebar: those with data, and the connected one. */
  function sidebarDevices() {
    const list = deviceList.filter((d) => d.count > 0 || d.id === connectedDevice?.id);
    if (connectedDevice && !list.some((d) => d.id === connectedDevice.id)) list.unshift({ id: connectedDevice.id, name: connectedDevice.name, count: 0 });
    return list;
  }
  
  function renderSidebar() {
    const list = sidebarDevices();
    byId('sb-device-list').replaceChildren(...list.map((d) => {
      const live = isConnected && d.id === connectedDevice?.id;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `sb-device${d.id === viewedDevice ? ' on' : ''}${live ? ' live' : ''}`;
      button.innerHTML = '<span class="sb-dot" aria-hidden="true"></span><span class="sb-device-text"><span class="sb-device-name"></span><span class="sb-device-sub"></span></span>';
      const name = live ? deviceLabel(d.id, connectedDevice.name ?? d.name) : deviceLabel(d.id, d.name);
      button.querySelector('.sb-device-name').textContent = name;
      button.querySelector('.sb-device-sub').textContent = live
        ? t('Connected · live')
        : d.syncedAt ? t('Synced {when}', { when: relativeTime(d.syncedAt) }) : d.lastSeen ? t('Seen {when}', { when: relativeTime(d.lastSeen) }) : t('Not connected');
      if (d.id === viewedDevice) button.setAttribute('aria-current', 'true');
      button.addEventListener('click', () => selectDevice(d.id));
      return button;
    }));
    byId('sb-hint').textContent = list.length ? t('A new Odak shows up here when you plug it in.') : t('Connect Odak with USB to start your archive.');
    
    // Archive card
    const card = byId('sb-archive');
    const check = integrity.get(viewedDevice);
    const total = deviceList.reduce((sum, d) => sum + (d.count || 0), 0);
    card.classList.toggle('busy', !!historySync);
    card.classList.toggle('bad', !!check && !check.ok);
    card.classList.toggle('warn', !historySync && !!syncError);
    let title;
    if (historySync) title = t('Syncing…');
    else if (check && !check.ok) title = t('Archive needs a check');
    else if (syncError) title = t('Last sync failed');
    else if (isConnected && lastSyncAt) title = t('Archive up to date');
    else title = t('Archive');
    byId('sb-archive-title').textContent = title;
    const viewed = deviceById(viewedDevice);
    byId('sb-archive-sub').textContent = total
      ? `${t('{count} measurements', { count: total.toLocaleString(locale) })}${viewed?.syncedAt ? ` · ${t('synced {when}', { when: relativeTime(viewed.syncedAt) })}` : ''}`
      : t('No measurements yet');
    
    // Tray (Windows): one line about the state
    window.api.setTrayStatus(historySync ? t('Syncing…')
      : isConnected ? t('{name} connected', { name: deviceLabel(connectedDevice?.id, connectedDevice?.name) })
        : t('Odak not connected'));
  }
  
  /** Everything that depends on the device, the connection or the archive. */
  function renderShell() {
    renderSidebar();
    if (currentPage === 'today') renderToday();
    if (currentPage === 'archive') renderArchive();
    if (currentPage === 'device') renderDevicePage();
    byId('plan-save').disabled = !isConnected;
  }
  
  let viewedByUser = false;
  async function selectDevice(id) {
    viewedByUser = id !== connectedDevice?.id;
    try { localStorage.setItem(VIEWED_KEY, JSON.stringify(id)); } catch (e) { /* ignore */ }
    await loadDeviceHistory(id);
    if (currentPage === 'archive' || currentPage === 'device' || currentPage === 'plan') return;
    showPage(currentPage);
  }
  
  // Port Management Functions
  function isOdakPort(port) {
    return (port.vendorId || '').toLowerCase() === ODAK_USB_VENDOR_ID;
  }
  
  function portLabel(port) {
    if (!isOdakPort(port)) return port.path;
    const known = deviceList.find((d) => d.id === (port.serialNumber || 'odak'));
    return `${known?.name || 'ODAK'} (${port.path.split('/').pop()})`;   // the name first: the box is narrow
  }
  
  function updatePortList(portsData) {
    // Extract the ports list and connection info
    const ports = Array.isArray(portsData) ? portsData : (portsData.ports || []);
    knownPorts = ports;
    const connectionInfo = !Array.isArray(portsData) ? {
      isConnected: portsData.isConnected,
      currentPort: portsData.currentPort
    } : { isConnected: false, currentPort: null };
    
    // Remember the currently selected port before updating the list
    // Prefer the selectedPort variable (set by handlePortSelection) if available
    const previouslySelectedPort = selectedPort || portSelect.value;
    
    // Don't modify button states if we're already connected
    if (connectionInfo.isConnected && isConnected) {
      // Still update the port list, but preserve connection state
      portSelect.innerHTML = '';
      
      ports.forEach(port => {
        const option = document.createElement('option');
        option.value = port.path;
        option.text = portLabel(port);
        
        // Select the current connected port
        if (port.path === connectionInfo.currentPort) {
          option.selected = true;
        }
        
        portSelect.add(option);
      });
      
      // Make sure buttons remain in the correct state
      connectBtn.disabled = true;
      disconnectBtn.disabled = false;
      return;
    }
    
    // If not connected, proceed with normal port list update
    portSelect.innerHTML = '';
    
    if (ports.length === 0) {
      const option = document.createElement('option');
      option.text = t('No ports available');
      option.disabled = true;
      portSelect.add(option);
      connectBtn.disabled = true;
    } else {
      let userSelectedPreserved = false;
      
      ports.forEach(port => {
        const option = document.createElement('option');
        option.value = port.path;
        option.text = portLabel(port);
        
        // Preserve user's previous selection if it still exists in the list
        if (previouslySelectedPort && port.path === previouslySelectedPort) {
          option.selected = true;
          userSelectedPreserved = true;
          selectedPort = previouslySelectedPort; // Update the selectedPort variable
        }
        
        portSelect.add(option);
      });
      
      // Otherwise preselect the first ODAK device
      const odakPort = ports.find(isOdakPort);
      if (!userSelectedPreserved && odakPort) {
        portSelect.value = odakPort.path;
      }
      
      // Only enable connect button if we're definitely not connected
      connectBtn.disabled = isConnected || reconnectWanted;
    }
    
    tryAutoReconnect(ports);
    autoConnect(ports);
  }
  
  /** Connect to an Odak on its own when one is plugged in (not one the user disconnected by hand). */
  async function autoConnect(ports) {
    for (const path of [...skippedPorts]) if (!ports.some((p) => p.path === path)) skippedPorts.delete(path);
    if (!appReady || isConnected || reconnectWanted || autoConnecting || firmwareUpdating) return;
    const port = ports.find((p) => isOdakPort(p) && !skippedPorts.has(p.path));
    if (!port) return;
    autoConnecting = true;
    try {
      await connectToPort(port.path, { auto: true });
    } finally {
      autoConnecting = false;
    }
  }
  
  async function refreshPorts() {
    // Triggers the 'ports-list' event which is handled by the onPortsList listener
    try {
      await window.api.refreshPorts();
    } catch (error) {
      displayError({ message: t('Failed to refresh ports'), details: error.message });
    }
  }
  
  // Track when user has explicitly selected a port
  function handlePortSelection() {
    if (portSelect.value) {
      selectedPort = portSelect.value;
    }
  }
  
  async function connectToPort(path = portSelect.value, { auto = false } = {}) {
    if (!path) return false;
    
    try {
      // Disable both buttons during the connection attempt
      connectBtn.disabled = true;
      disconnectBtn.disabled = true;
      
      const result = await window.api.connectToPort({ path });
      
      if (result.success) {
        selectedPort = path;
        handleConnected(path);
        return true;
      }
      if (auto) {
        // Expected while the device is still enumerating; keep waiting quietly
        addToCliOutput(t('Reconnect attempt failed: {error}', { error: result.error }), 'cli-debug');
      } else {
        displayError({ message: t('Failed to connect'), details: result.error });
      }
    } catch (error) {
      displayError({ message: t('Connection error'), details: error.message });
    }
    // Reset buttons if connection failed (Disconnect cancels a pending reconnect)
    connectBtn.disabled = reconnectWanted;
    disconnectBtn.disabled = !reconnectWanted;
    return false;
  }
  
  function handleConnected(path) {
    isConnected = true;
    lastConnectedPort = path;
    stopReconnectWait();
    connectionSeq++;
    connectBtn.disabled = true;
    disconnectBtn.disabled = false;
    setTimeBtn.disabled = false;
    syncError = null;
    connectionStatus.innerHTML = `<span class="pill good">${t('Connected to {path}', { path })}</span>`;
    updateFirmwareBtn.disabled = !selectedFirmwarePath;
    addToCliOutput(t('Connected to {path}', { path }), 'cli-command');
    deviceIdentified = identifyDevice(path);
    renderShell();
    const seq = connectionSeq;
    connectTasksDone = false;
    connectTasks = runConnectTasks(seq)
      .catch((error) => console.error('After connecting:', error))
      .finally(() => { if (seq === connectionSeq) connectTasksDone = true; });
  }
  
  async function disconnectPort() {
    // While waiting for the device to come back, Disconnect cancels the wait
    if (!isConnected && reconnectWanted) {
      stopReconnectWait();
      showDisconnected();
      addToCliOutput(t('Stopped waiting for the device'), 'cli-command');
      return;
    }
    
    try {
      // Disable both buttons during the disconnection attempt
      connectBtn.disabled = true;
      disconnectBtn.disabled = true;
      expectingClose = true;
      // Disconnected by hand: don't connect again on its own until it is unplugged
      if (lastConnectedPort) skippedPorts.add(lastConnectedPort);
      
      const result = await window.api.disconnectPort();
      
      if (result.success) {
        // Immediately update UI state for successful disconnection
        isConnected = false;
        expectingClose = false;
        connectionSeq++;
        cancelLineWaiters();
        closeEnclosureDialog();
        closeCalibrationDialog();
        finishHistoryDump(t('Disconnected during the download.'));
        showDisconnected();
        addToCliOutput(t('Disconnected from device'), 'cli-command');
      } else {
        expectingClose = false;
        // Reset buttons if disconnection failed
        connectBtn.disabled = isConnected;
        disconnectBtn.disabled = !isConnected;
        displayError({ message: t('Failed to disconnect'), details: result.error });
      }
    } catch (error) {
      expectingClose = false;
      // Reset buttons on error
      connectBtn.disabled = isConnected;
      disconnectBtn.disabled = !isConnected;
      displayError({ message: t('Disconnect error'), details: error.message });
    }
  }
  
  function showDisconnected() {
    connectedDevice = null;
    connectionStatus.innerHTML = `<span class="pill info">${t('Disconnected')}</span>`;
    connectBtn.disabled = false;
    disconnectBtn.disabled = true;
    setTimeBtn.disabled = true;
    setScheduleStatus('');
    todayView.clearLive();
    birdView.show(null);
    lastReading = null;
    for (const key of Object.keys(deviceSettings)) deviceSettings[key] = null;
    showEnclosure(null);
    setCalibrationStatus('');
    renderCalibrationButtons();
    // Forget the board: another Odak may be plugged in next
    if (!firmwareUpdating) setDeviceFirmware(null, 'none');
    clockDevice.textContent = t('Odak is not connected');
    renderShell();
    if (currentPage === 'today') todayView.render();
  }
  
  function updateConnectionStatus(status) {
    // Connections are reported by connectToPort(); here we only react to losing one
    if (status.connected || !isConnected) return;
    
    isConnected = false;
    connectionSeq++;
    cancelLineWaiters();
    closeEnclosureDialog();
    closeCalibrationDialog();
    finishHistoryDump(t('The device disconnected during the download.'));
    
    if (expectingClose) {
      expectingClose = false;
      showDisconnected();
      return;
    }
    
    showDisconnected();
    if (firmwareUpdating) {
      // The flash script closed the port; we reconnect once the update is done
      connectionStatus.innerHTML = `<span class="pill mid">${t('Updating firmware…')}</span>`;
      connectBtn.disabled = true;
      return;
    }
    
    // Lost without the user asking (unplug, SYS_RST): reconnect when it comes back
    addToCliOutput(t('Device disconnected — will reconnect when it comes back'), 'cli-command');
    startReconnectWait();
  }
  
  // ─── Auto reconnect ─────────────────────────────────────────────────────────
  function startReconnectWait() {
    if (!lastConnectedPort) return;
    reconnectWanted = true;
    connectionStatus.innerHTML = `<span class="pill mid">${t('Device restarting / unplugged — waiting…')}</span>`;
    connectBtn.disabled = true;
    disconnectBtn.disabled = false;  // acts as "stop waiting"
    // Poll ports faster than the regular 5 s refresh while we wait
    clearInterval(reconnectPoll);
    reconnectPoll = setInterval(() => window.api.refreshPorts(), 1000);
  }
  
  function stopReconnectWait() {
    reconnectWanted = false;
    clearInterval(reconnectPoll);
    reconnectPoll = null;
  }
  
  async function tryAutoReconnect(ports) {
    if (!reconnectWanted || reconnecting || isConnected) return;
    // The device may come back on a different path (e.g. ttyACM0 -> ttyACM1)
    const port = ports.find(p => p.path === lastConnectedPort) || ports.find(isOdakPort);
    if (!port) return;
    
    reconnecting = true;
    try {
      // Give the device a moment to finish enumerating before opening it
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (reconnectWanted && !isConnected) {
        await connectToPort(port.path, { auto: true });
      }
    } finally {
      reconnecting = false;
    }
  }
  
  // ─── Request / reply ────────────────────────────────────────────────────────
  // Resolve with the first incoming line matching `match`, or null after `timeoutMs`
  function waitForLine(match, timeoutMs) {
    return new Promise((resolve) => {
      const waiter = { match, resolve };
      waiter.timer = setTimeout(() => {
        lineWaiters.delete(waiter);
        resolve(null);
      }, timeoutMs);
      lineWaiters.add(waiter);
    });
  }
  
  function deliverToWaiters(line) {
    for (const waiter of [...lineWaiters]) {
      if (waiter.match(line)) {
        lineWaiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve(line);
      }
    }
  }
  
  function cancelLineWaiters() {
    for (const waiter of lineWaiters) {
      clearTimeout(waiter.timer);
      waiter.resolve(null);
    }
    lineWaiters.clear();
  }
  
  // Send a command and wait for a matching reply line
  async function request(command, match, timeoutMs) {
    const reply = waitForLine(match, timeoutMs);
    const result = await window.api.sendCommand(command);
    if (!result.success) {
      cancelLineWaiters();
      return null;
    }
    return reply;
  }
  
  /**
   * Send a command whose answer has no fixed end and return its lines: everything but the
   * measurements, until Odak has been quiet for a moment. [] when it does not answer.
   */
  function collectLines(command, timeoutMs = 6000) {
    return new Promise((resolve) => {
      const lines = [];
      let timer = null;
      const done = () => { lineListeners.delete(listen); resolve(lines); };
      const listen = (line) => {
        if (line.startsWith('{')) return;
        lines.push(line);
        clearTimeout(timer);
        timer = setTimeout(done, 700);
      };
      timer = setTimeout(done, timeoutMs);
      lineListeners.add(listen);
      window.api.sendCommand(command).then((sent) => { if (!sent.success) { clearTimeout(timer); done(); } });
    });
  }
  
  // ─── Startup tasks after connecting ─────────────────────────────────────────
  // Wait until the device is reading commands (it ignores them while booting or measuring)
  async function waitForDeviceReady(seq) {
    const reply = await request('$GET_SETTINGS', (l) => l.startsWith('Language:'), DEVICE_READY_TIMEOUT_MS);
    return reply !== null && seq === connectionSeq;
  }
  
  /**
   * $GET_SETTINGS doubles as "are you ready?". Its lines:
   *   Language: TR|EN|DE|JA   Meas Freq: 3|5|10 mins   Meas Type: Celcius - Meter|Farhenheit - Feet   Buzzer: ON|OFF
   */
  async function readDeviceSettings(seq) {
    const line = (prefix) => waitForLine((l) => l.startsWith(prefix), DEVICE_READY_TIMEOUT_MS);
    const others = [line('Meas Freq:'), line('Meas Type:'), line('Buzzer:')];
    const language = await request('$GET_SETTINGS', (l) => l.startsWith('Language:'), DEVICE_READY_TIMEOUT_MS);
    if (language === null || seq !== connectionSeq) return false;
    const [freq, type, buzzer] = await Promise.race([
      Promise.all(others),
      new Promise((resolve) => setTimeout(() => resolve([null, null, null]), 2000)),
    ]);
    const code = language.slice('Language:'.length).trim();
    deviceSettings.lang = SCREEN_LANGUAGES.find((l) => l.code === code)?.value ?? null;
    deviceSettings.freq = freq ? ({ 3: '0', 5: '1', 10: '2' })[(/(\d+)/.exec(freq) || [])[1]] ?? null : null;
    deviceSettings.type = type ? (/Celc|Cels/i.test(type) ? '0' : /Fahr|Farh/i.test(type) ? '1' : null) : null;
    deviceSettings.buzzer = buzzer ? (/ON/.test(buzzer) ? '0' : /OFF/.test(buzzer) ? '1' : null) : null;
    renderDeviceSettings();
    return true;
  }
  
  /** Offer the languages the connected Odak has, and the one it is set to whatever its version. */
  function renderScreenLanguages() {
    const offered = SCREEN_LANGUAGES.filter((l) => !l.since || l.value === deviceSettings.lang
      || (!!fw.version && !!l.since[fw.board] && compareVersions(fw.version, l.since[fw.board]) >= 0));
    const select = byId('set-lang');
    // Only when the list changes, so an open menu is not closed under the user
    if (offered.map((l) => l.value).join() === [...select.options].map((o) => o.value).join()) return;
    const value = select.value;
    select.replaceChildren(...offered.map((l) => new Option(l.name, l.value)));
    select.value = offered.some((l) => l.value === value) ? value : offered[0].value;
  }

  function renderDeviceSettings() {
    renderScreenLanguages();
    for (const [id, key] of Object.entries(SETTING_SELECTS)) {
      const select = byId(id);
      const value = deviceSettings[key];
      select.disabled = !isConnected || value === null;
      if (value !== null) select.value = value;
    }
  }
  
  /** $SET_FREQ,n / $SET_TYPE,n / $SET_LANG,n / $SET_BUZZER,n straight from the select. */
  async function writeDeviceSetting(select) {
    if (!isConnected) return;
    const seq = connectionSeq;
    const wanted = select.value;
    const status = byId('set-status');
    status.className = 'muted small-text';
    status.textContent = t('Waiting for the device to finish what it is doing…');
    select.disabled = true;
    try {
      if (!(await waitForDeviceReady(seq))) {
        if (seq === connectionSeq) { status.className = 'small-text danger'; status.textContent = t('The device did not respond.'); }
        return;
      }
      const sent = await window.api.sendCommand(`$${select.dataset.cmd},${wanted}`);
      if (!sent.success) throw new Error(sent.error || '');
      const read = await readDeviceSettings(seq);
      if (seq !== connectionSeq) return;
      const stored = deviceSettings[SETTING_SELECTS[select.id]];
      if (!read || (stored !== null && stored !== wanted)) {
        status.className = 'small-text danger';
        status.textContent = read ? t('Odak did not accept this setting.') : t('The device did not respond.');
        return;
      }
      status.className = 'small-text success';
      status.textContent = t('Saved on Odak at {time}.', { time: new Date().toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) });
    } catch (error) {
      status.className = 'small-text danger';
      status.textContent = t('Failed: {error}', { error: error.message });
    } finally {
      renderDeviceSettings();
    }
  }
  
  async function runConnectTasks(seq) {
    infoFirmware.textContent = t('checking…');
    setDeviceFirmware(null, 'checking');
    if (!(await readDeviceSettings(seq))) {
      if (seq === connectionSeq) {
        infoFirmware.textContent = t('no reply');
        setDeviceFirmware(null, null, modelOf(connectedDevice?.id));
        checkFirmwareAfterConnect(seq);
      }
      return;
    }
    const version = await request('$PRINT_VERSION', (l) => /^v\d+\.\d+/.test(l) || l.includes('Unknown command: PRINT_VERSION'), 5000);
    if (seq !== connectionSeq) return;
    infoFirmware.textContent = version === null ? t('no reply') : version.startsWith('v') ? version : t('older firmware (no version command)');
    // The model comes before the firmware page: until it is known, no firmware fits
    const model = await readModel(seq, version);
    if (seq !== connectionSeq) return;
    setDeviceFirmware(version, null, model);
    await rememberModel(model);
    if (seq !== connectionSeq) return;
    // Before anything else can start another update
    const calibrationCopy = await runCalibration(() => checkCalibration(seq)).catch(() => null);
    if (seq !== connectionSeq) return;
    settleModel();
    checkFirmwareAfterConnect(seq);
    
    if (autoTimeToggle.checked) await setDeviceTime({ seq, alreadyReady: true });
    else await refreshDeviceTime(seq);
    if (seq === connectionSeq) await readDeviceSchedule({ seq, alreadyReady: true });
    if (seq === connectionSeq) await readBird(seq, { connecting: true });
    // Bring the archive up to date, then keep it so while connected
    await deviceIdentified;
    if (seq === connectionSeq) await syncNow({ quiet: true });
    if (seq === connectionSeq) {
      fw.logRead = true;
      if (settleModel()) checkFirmwareAfterConnect(seq);
      else renderFirmware();
    }
    if (seq === connectionSeq) await offerCalibrationCopy(seq, calibrationCopy).catch(() => {});
    if (seq === connectionSeq) await askEnclosureOnce(seq);
  }
  
  // ─── Model: Odak or Odak Lite ───────────────────────────────────────────────
  // $GET_SPECS says it from 2.9.33 on ("…,model=LITE"), 2.9.32 only $GET_MODEL. Firmware before that
  // does not know the Odak Lite: on one it writes 0 for dust, so only dust it has measured shows that it
  // is a standard Odak (settleModel). The first Odak Lites (2.8) don't answer any of these; their live
  // readings and their calibration have no dust. The answer picks the firmware, so without one none is
  // offered.
  const LITE_BOARD = 'v2';                // the Odak Lite is built on this board only
  const MODEL_COMMAND_SINCE = '2.9.32';
  const FINDS_MODEL_SINCE = '2.9.33';     // the standard firmware finds out by itself and runs on both
  const MODEL_TRIES = 5;                  // 2.9.32 never says it in $GET_SPECS: don't ask for ever
  let readingModel = null;                // what a live reading of the connected device said about it
  
  /** 'STANDARD', 'LITE', or null when the device did not say. Also reads the enclosure. */
  async function readModel(seq, version) {
    const remembered = modelOf(connectedDevice?.id);
    let specs = await readDeviceSpecs(seq);
    if (seq !== connectionSeq) return null;
    if (!/^v\d/.test(version || '')) return readingModel ?? (isLite(remembered) ? remembered : null);
    if (version.startsWith('v1.')) return STANDARD;
    if (specs === null) specs = await readDeviceSpecs(seq);     // it may have been measuring
    if (seq !== connectionSeq || modelIn(specs)) return modelIn(specs);
    if (compareVersions(version.slice(1), MODEL_COMMAND_SINCE) < 0) return remembered;   // or see settleModel
    const reply = await request('$GET_MODEL', (l) => l.startsWith('MODEL,') || l.includes('Unknown command: GET_MODEL'), 5000);
    return modelIn(reply) ?? remembered;
  }
  
  /**
   * Has the connected device measured dust: in the archive, or in this live reading? Firmware before
   * 2.9.32 adds the dust offset of the calibration also when there is no sensor, so with an offset
   * above 0, or an unread calibration, dust proves nothing. Nor does the archive of a device without a
   * serial number: it may hold another Odak's.
   */
  function dustSeen(reading = null) {
    const values = lastCalibration?.seq === connectionSeq ? lastCalibration.values : null;
    if (!values || ['pm1', 'pm25', 'pm10'].some((k) => !(values[k]?.offset <= 0))) return false;
    const id = connectedDevice?.id;
    return (hasOwnId(id) && !!deviceById(id)?.dust) || (!!reading && hasDust(reading));
  }
  
  /** Connected, but its firmware is too old to say the model and nothing else has told it yet. */
  const modelUntold = () => fw.readState === 'ok' && fw.board === LITE_BOARD && !fw.model && compareVersions(fw.version, MODEL_COMMAND_SINCE) < 0;
  
  /**
   * After reading the calibration and the measurements, and with every live one: dust settles that
   * firmware too old to say the model runs on a standard Odak. Without any, the user is asked: it may
   * be an Odak Lite. Returns whether this settled it.
   */
  function settleModel(reading = null) {
    if (!modelUntold() || !dustSeen(reading)) return false;
    fw.model = STANDARD;
    rememberModel(STANDARD);
    return true;
  }
  
  /** Keep the model with the device in the archive, and show its pages for that model. */
  async function rememberModel(model) {
    const device = connectedDevice;
    if (!model || !device || device.model === model) return;
    device.model = model;
    const known = hasOwnId(device.id) ? deviceById(device.id) : null;
    if (known) known.model = model;
    if (device.id === viewedDevice && !importedFile) showSamples(deviceSamples, deviceCare, model);
    renderShell();
    if (hasOwnId(device.id)) await window.api.setDeviceModel(device.id, model);
  }
  
  /** What a live reading or the calibration tells: the first Odak Lites can't say what they are. */
  function learnModel(model) {
    readingModel = model ?? readingModel;
    if (!readingModel || fw.model || !['unknown', 'no-reply'].includes(fw.readState)) return;
    fw.model = readingModel;
    rememberModel(fw.model);
    renderFirmware();
  }
  
  /**
   * An Odak without a stored model finds out at its first measurement and says STANDARD until then.
   * No dust in a reading: ask it once more, and again with later readings while it does not answer.
   */
  async function checkModelAgain(seq, reading) {
    if (fw.modelAsked || fw.model !== STANDARD || fw.board !== LITE_BOARD || !connectTasksDone) return;
    if (hasDust(reading)) return;
    if (historySync || fw.busy || firmwareUpdating || calibrationJobs || reportBusy || quietPet) return;
    fw.modelAsked = true;
    const model = modelIn(await readDeviceSpecs(seq));
    if (seq !== connectionSeq) return;
    if (!model && ++fw.modelTries < MODEL_TRIES) fw.modelAsked = false;
    if (!isLite(model)) return;
    fw.model = model;
    await rememberModel(model);
    renderFirmware();
  }
  
  // ─── Enclosure type ─────────────────────────────────────────────────────────
  // The device stores what it is: $GET_SPECS → "SPECS,board=v2,enclosure=UNSET,default=PLA,fw=2.9.22".
  // UNSET after an update from older firmware: ask, and save it with $SET_ENCLOSURE,<type>.
  // "Not now" is remembered until the app restarts; Device > Settings can change it at any time.
  const enclosureSkipped = new Set();
  let enclosure = null;              // as last read from the connected device; null = unknown
  let enclosureDefault = null;       // the type whose values its firmware uses while none is set
  let closeEnclosureDialog = () => {};
  
  function showEnclosure(type, placeholder = '--') {
    enclosure = type;
    const select = byId('set-enclosure');
    const known = !!type && type !== 'UNSET';
    // A type this version of the app does not know yet: show it under its own name
    if (known && ![...select.options].some((o) => o.value === type)) select.add(new Option(type, type));
    const using = [...select.options].find((o) => o.value && o.value === enclosureDefault)?.textContent;
    select.options[0].textContent = type !== 'UNSET' ? placeholder : using ? t('not set, using {enclosure}', { enclosure: using }) : t('not set');
    select.value = known ? type : '';
    select.disabled = type === null;
  }
  
  /** The enclosure in a SPECS line, or null. */
  function enclosureIn(reply) {
    return /^SPECS,.*\benclosure=([A-Z0-9_]+)/.exec(reply || '')?.[1] ?? null;
  }
  
  /** Read what the device says it is; returns its answer, or null without one. */
  async function readDeviceSpecs(seq) {
    const reply = await request('$GET_SPECS', (l) => l.startsWith('SPECS,') || l.includes('Unknown command: GET_SPECS'), 5000);
    if (seq !== connectionSeq) return null;
    enclosureDefault = /^SPECS,.*\bdefault=([A-Z0-9_]+)/.exec(reply || '')?.[1] ?? null;
    showEnclosure(enclosureIn(reply), reply?.includes('Unknown command') ? t('needs newer firmware') : '--');
    return reply;
  }
  
  async function askEnclosureOnce(seq) {
    if (enclosure !== 'UNSET') return;
    await firmwareOfferClosed();
    if (seq !== connectionSeq || fw.busy || enclosure !== 'UNSET' || enclosureSkipped.has(connectedDevice?.id)) return;
    await askEnclosure(seq);
  }
  
  /** Resolves when the firmware question is not (or no longer) on screen. */
  function firmwareOfferClosed() {
    const modal = byId('fw-modal');
    if (!modal.classList.contains('show')) return Promise.resolve();
    return new Promise((resolve) => modal.addEventListener('hidden.bs.modal', resolve, { once: true }));
  }
  
  /** Show the enclosure dialog after any open one and save the answer on the device. */
  async function askEnclosure(seq) {
    const ask = () => new Promise((resolve) => {
      if (seq !== connectionSeq) return resolve(null);
      const el = byId('enclosure-modal');
      const modal = bootstrap.Modal.getOrCreateInstance(el);
      let shown = false;
      let answer;                    // undefined until answered; null = not now or disconnected
      const finish = (result) => {
        if (answer !== undefined) return;
        answer = result;
        if (shown) modal.hide();     // Bootstrap ignores hide() while it is still fading in
      };
      el.addEventListener('shown.bs.modal', () => { shown = true; if (answer !== undefined) modal.hide(); }, { once: true });
      el.addEventListener('hidden.bs.modal', () => { closeEnclosureDialog = () => {}; resolve(answer); }, { once: true });
      for (const button of el.querySelectorAll('[data-enclosure]')) button.onclick = () => finish(button.dataset.enclosure);
      byId('enclosure-skip').onclick = () => {
        if (connectedDevice) enclosureSkipped.add(connectedDevice.id);
        finish(null);
      };
      closeEnclosureDialog = () => finish(null);
      modal.show();
    });
    nameDialogs = nameDialogs.then(ask);
    const type = await nameDialogs;
    if (type && seq === connectionSeq) await saveEnclosure(seq, type);
  }
  
  async function saveEnclosure(seq, type) {
    if (!isConnected || !type) return;
    const before = enclosure;
    const status = byId('set-status');
    status.className = 'muted small-text';
    status.textContent = t('Waiting for the device to finish what it is doing…');
    byId('set-enclosure').value = type;
    byId('set-enclosure').disabled = true;
    if (historySync) await historySync.catch(() => {});   // the device is busy sending its records
    const reply = seq === connectionSeq && (await waitForDeviceReady(seq))
      ? await request(`$SET_ENCLOSURE,${type}`, (l) => /^(SPECS,|Enclosure not saved|Unknown enclosure)/.test(l), 5000)
      : null;
    if (seq !== connectionSeq) return;
    const saved = enclosureIn(reply) === type;
    showEnclosure(saved ? type : before);
    status.className = `small-text ${saved ? 'success' : 'danger'}`;
    status.textContent = saved
      ? t('Saved on Odak at {time}.', { time: new Date().toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) })
      : t('The enclosure type was not saved');
    if (!saved) displayError({ message: t('The enclosure type was not saved'), details: reply || t('The device did not respond.') });
  }
  
  // ─── Calibration ────────────────────────────────────────────────────────────
  // The app keeps a copy of each Odak's calibration ($CAL_PRINT) in the archive database. Before a
  // firmware update it reads the values again; when the device is back it compares them and writes
  // back what changed. A device that comes back empty or with impossible values is offered its last
  // copy. Calibration files carry the values to another computer. See docs/CALIBRATION.md.
  const calibrationDeclined = new Set();   // devices whose restore was answered "Not now" (until restart)
  let calibrationTask = Promise.resolve(); // reading and writing calibration: one job at a time
  let calibrationJobs = 0;
  let lastCalibration = null;              // { seq, values } read during this connection
  let calibrationBeforeUpdate = null;      // { id, values } read before the update in progress
  let quietCalibration = false;            // the app itself asked for $CAL_PRINT: keep it out of the console
  let calibrationCopyTimer = null;
  let closeCalibrationDialog = () => {};
  const CALIBRATION_CHECK_MS = 24 * 60 * 60 * 1000;   // how long after an update changes are undone by themselves
  
  /** Nothing is stored for devices that can't be told apart. */
  const canStoreCalibration = hasOwnId;
  
  function setCalibrationStatus(text, kind = 'muted') {
    const el = byId('cal-status');
    el.className = `status-line ${kind}`;
    el.textContent = text;
  }
  
  function renderCalibrationButtons() {
    const lite = isLite(isConnected ? fw.model : modelOf(viewedDevice));
    for (const button of document.querySelectorAll('[data-cmd^="CAL_PM"], [data-cmd^="CAL_VOC"]')) button.classList.toggle('d-none', lite);
    for (const id of ['cal-restore', 'cal-open', 'cal-save']) byId(id).disabled = !isConnected || calibrationJobs > 0;
  }
  
  /** Run `work` after any other calibration job. */
  function runCalibration(work) {
    calibrationJobs++;
    renderCalibrationButtons();
    const job = calibrationTask.then(work).finally(() => { calibrationJobs--; renderCalibrationButtons(); });
    calibrationTask = job.catch((error) => displayError({ message: t('Calibration error'), details: error.message }));
    return job;
  }
  
  /**
   * The calibration stored on the device: the values, 'unsupported', or null when it can't be read.
   * Only two equal readings in a row count, because a single one can be disturbed.
   */
  async function readCalibration(seq, readyTimeoutMs = DEVICE_READY_TIMEOUT_MS) {
    if (historySync) await historySync.catch(() => {});   // the device is busy sending its records
    if (seq !== connectionSeq) return null;
    const ready = await request('$GET_SETTINGS', (l) => l.startsWith('Language:'), readyTimeoutMs);
    if (ready === null) return null;
    let previous = null;
    let failures = 0;
    let dustless = 0;
    quietCalibration = true;
    try {
      for (let i = 0; i < 5 && failures < 2 && seq === connectionSeq; i++) {
        const values = {};
        const last = await request('$CAL_PRINT', (l) => {
          if (l.includes('Unknown command: CAL_PRINT')) return true;
          const line = parseCalibrationLine(l);
          if (line) values[line.key] = { mult: line.mult, offset: line.offset };
          return !!line && isComplete(values);
        }, 5000);
        if (last === null) {
          failures++;
          // The first Odak Lites (2.8) print every other value, but no line for dust and TVOC
          if (values.co2 && values.temp && values.hum && values.batt && !['pm1', 'pm25', 'pm10', 'voc'].some((k) => values[k]) && ++dustless === 2) learnModel(LITE);
          continue;
        }
        if (last.includes('Unknown command')) return 'unsupported';
        if (previous && !differences(previous, values).length) {
          lastCalibration = { seq, values };
          return values;
        }
        previous = values;
      }
    } finally {
      quietCalibration = false;
    }
    return null;
  }
  
  /** Write `wanted` to the device and read it back. Resolves the values now stored, or null. */
  async function writeCalibration(seq, wanted) {
    let current = await readCalibration(seq);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!current || current === 'unsupported') return null;
      const commands = commandsFor(current, wanted);
      if (!commands.length) return current;
      for (const command of commands) {
        if (seq !== connectionSeq) return null;
        await request(command, isSetReply, 5000);
      }
      current = await readCalibration(seq);
    }
    return current && current !== 'unsupported' && !differences(current, wanted).length ? current : null;
  }
  
  /** The copies of a device, newest first. */
  async function calibrationCopies(id) {
    if (!canStoreCalibration(id)) return [];
    const result = await window.api.calibrations(id);
    return result.success ? result.entries : [];
  }
  
  /** Keep a copy on this computer. Resolves false when it could not be stored. */
  async function keepCalibration(id, values, toCheck = false) {
    if (!canStoreCalibration(id)) return true;
    const result = await window.api.saveCalibration({ device: id, firmware: fw.version, values, toCheck });
    if (!result.success) displayError({ message: t('Could not save the calibration copy'), details: result.error });
    return result.success;
  }
  
  /** The newest copy of a calibrated device that differs from `current`. */
  const restorableCopy = (copies, current) => copies.find((c) => calibrationState(c.values) === 'set' && differences(current, c.values).length) || null;
  
  const formatDay = (ms) => new Date(ms).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  
  function showCalibrationKept() {
    setCalibrationStatus(canStoreCalibration(connectedDevice?.id)
      ? t('Copy kept on this computer, {date}.', { date: formatDay(Date.now()) })
      : t('This Odak has no serial number, so the app can\'t keep a copy. Save a calibration file instead.'), 'success');
  }
  
  /**
   * After connecting: put back what a firmware update changed, and keep a copy of what is there.
   * Resolves the copy to offer when the device has lost its calibration, else null.
   */
  async function checkCalibration(seq) {
    const id = connectedDevice?.id;
    if (!id || seq !== connectionSeq) return null;
    let values = await readCalibration(seq);
    if (seq !== connectionSeq) return null;
    if (values === 'unsupported') {
      setCalibrationStatus(t('This firmware has no calibration commands.'));
      return null;
    }
    const copies = await calibrationCopies(id);
    // A copy from long ago is not written back by itself: the device may have been calibrated again since
    const recent = copies[0]?.toCheck && Date.now() - copies[0].t < CALIBRATION_CHECK_MS;
    const before = calibrationBeforeUpdate?.id === id ? calibrationBeforeUpdate.values : recent ? copies[0].values : null;
    if (!values) {
      // After an update the copy stays marked, so the next connection checks again
      if (before) reportAfterUpdate(t('The app could not check the calibration after the update. Unplug Odak and plug it in again; the app then checks again.'), 'danger');
      else setCalibrationStatus(t('The calibration could not be read from Odak.'), 'warning');
      return null;
    }
    if (before) {
      const changed = differences(values, before).length > 0;
      if (changed) {
        setCalibrationStatus(t('The update changed the calibration. Writing it back…'));
        values = await writeCalibration(seq, before);
        if (seq !== connectionSeq) return null;
        if (!values) {
          reportAfterUpdate(t('The update changed the calibration and the app could not write it back. Unplug Odak and plug it in again; the app then tries again.'), 'danger');
          return null;
        }
      }
      calibrationBeforeUpdate = null;
      if (canStoreCalibration(id)) await window.api.calibrationChecked(id);
      reportAfterUpdate(changed
        ? t('The update had changed the calibration. The app wrote your values back and checked them.')
        : t('Calibration checked after the update: nothing changed.'), 'success');
      return null;
    }
    
    const state = calibrationState(values);
    if (state === 'set') {
      if (await keepCalibration(id, values)) showCalibrationKept();
      return null;
    }
    const copy = restorableCopy(copies, values);
    if (state === 'default') {
      // Reset on purpose in the app (that keeps a copy of the empty calibration), or never calibrated
      const known = copies[0] && !differences(values, copies[0].values).length;
      if (known || !copy) {
        if (!known) await keepCalibration(id, values);
        setCalibrationStatus(t('This Odak has no calibration: every offset is 0 and every multiplier is 1.'));
        return null;
      }
      setCalibrationStatus(t('This Odak has lost its calibration. The app has a copy from {date}.', { date: formatDay(copy.t) }), 'warning');
    } else if (copy) {
      setCalibrationStatus(t('The calibration on this Odak can\'t be right. The app has a copy from {date}.', { date: formatDay(copy.t) }), 'danger');
    } else {
      const message = t('The calibration on this Odak can\'t be right, and this computer has no copy. Ask Mountain Labs for its calibration file.');
      setCalibrationStatus(message, 'danger');
      displayError({ message });
    }
    return copy;
  }
  
  /** The result of the check after an update, under Calibration and under the update itself. */
  function reportAfterUpdate(text, kind) {
    setCalibrationStatus(text, kind);
    const note = document.createElement('div');
    note.className = `alert alert-${kind}`;
    note.textContent = text;
    updateStatus.appendChild(note);
    if (kind === 'danger') displayError({ message: text });
  }
  
  /** A device without its calibration: offer the copy, once per start of the app. */
  async function offerCalibrationCopy(seq, copy) {
    const id = connectedDevice?.id;
    if (!copy || seq !== connectionSeq || fw.busy || calibrationDeclined.has(id)) return;
    await firmwareOfferClosed();
    if (seq !== connectionSeq || fw.busy) return;
    await runCalibration(async () => {
      const current = lastCalibration?.seq === seq ? lastCalibration.values : null;
      // It may have been restored by hand in the meantime
      if (!current || calibrationState(current) === 'set') return;
      const ok = await askCalibration({
        title: t('This Odak has lost its calibration'),
        text: t('Without it the readings are less accurate. The app has a copy from {date}. Write it back to Odak?', { date: formatDay(copy.t) }),
        rows: differences(current, copy.values),
        ok: t('Restore'),
      });
      if (ok) await applyCalibration(seq, copy.values);
      else if (seq === connectionSeq) calibrationDeclined.add(id);
    });
  }
  
  /** Write values the user agreed to, keep a copy, and say how it went. */
  async function applyCalibration(seq, wanted) {
    const id = connectedDevice?.id;
    setCalibrationStatus(t('Writing the calibration to Odak…'));
    const values = await writeCalibration(seq, wanted);
    if (!values) {
      const message = t('The calibration could not be written to Odak. Check the connection and try again.');
      setCalibrationStatus(message, 'danger');
      displayError({ message });
      return;
    }
    await keepCalibration(id, values);
    setCalibrationStatus(t('Calibration written to Odak and checked, {date}.', { date: formatDay(Date.now()) }), 'success');
  }
  
  /** Read the calibration for one of the buttons, or say why not. */
  async function currentCalibration(seq) {
    setCalibrationStatus(t('Reading the calibration from Odak…'));
    const values = await readCalibration(seq);
    if (values && values !== 'unsupported') {
      setCalibrationStatus('');
      return values;
    }
    setCalibrationStatus(values ? t('This firmware has no calibration commands.') : t('The calibration could not be read from Odak.'), 'danger');
    return null;
  }
  
  function restoreCalibration() {
    const seq = connectionSeq;
    return runCalibration(async () => {
      const current = await currentCalibration(seq);
      if (!current) return;
      const copy = restorableCopy(await calibrationCopies(connectedDevice?.id), current);
      if (!copy) return setCalibrationStatus(t('There is no other calibration of this Odak on this computer.'));
      const ok = await askCalibration({
        title: t('Restore the calibration?'),
        text: t('These values from {date} replace the ones on Odak.', { date: formatDay(copy.t) }),
        rows: differences(current, copy.values),
        ok: t('Restore'),
      });
      if (ok) await applyCalibration(seq, copy.values);
    });
  }
  
  async function openCalibrationFile() {
    const result = await window.api.openCalibrationFile();
    if (result.success) await importCalibration(result.content);
    else if (!result.canceled) setCalibrationStatus(t('Could not open the file: {error}', { error: result.error }), 'danger');
  }
  
  /** Write a calibration file to the connected Odak, after showing what changes. */
  function importCalibration(text) {
    byId('adv-calibration').open = true;
    if (!isConnected || !connectedDevice) return setCalibrationStatus(t('Connect Odak with USB, then open the calibration file again.'), 'warning');
    let file;
    try {
      file = parseCalibrationFile(text);
    } catch (error) {
      return setCalibrationStatus(t(error.message), 'danger');
    }
    const id = connectedDevice.id;
    const known = canStoreCalibration(id) && !!file.device;
    if (known && !sameDevice(file.device, id)) {
      return setCalibrationStatus(t('This file is for another Odak (serial number {file}). The connected one is {device}. Nothing was changed.', { file: file.device, device: id }), 'danger');
    }
    const seq = connectionSeq;
    return runCalibration(async () => {
      const current = await currentCalibration(seq);
      if (!current) return;
      const rows = differences(current, file.values);
      if (!rows.length) return setCalibrationStatus(t('Odak already has the values in this file.'), 'success');
      if (calibrationState(current) === 'set') await keepCalibration(id, current);   // so it can be undone
      const ok = await askCalibration({
        title: t('Write this calibration to Odak?'),
        text: known
          ? t('The file is for this Odak. These values change:')
          : t('The app can\'t check that this file is for this Odak. Only continue if you are sure. These values change:'),
        rows,
        ok: t('Write to Odak'),
      });
      if (ok) await applyCalibration(seq, file.values);
    });
  }
  
  function saveCalibrationFile() {
    const seq = connectionSeq;
    return runCalibration(async () => {
      const values = await currentCalibration(seq);
      if (!values) return;
      if (calibrationState(values) === 'invalid') return setCalibrationStatus(t('The calibration on this Odak can\'t be right, so there is nothing to save.'), 'danger');
      const { id, name } = connectedDevice;
      const result = await window.api.saveCalibrationFile({
        label: deviceLabel(id, name),
        data: {
          schema: CALIBRATION_SCHEMA,
          device: canStoreCalibration(id) ? id : null,
          name: name || null,
          firmware: fw.version,
          created_at: new Date().toISOString(),
          values,
        },
      });
      if (result.success) setCalibrationStatus(t('Calibration file saved to {file}', { file: result.filePath }), 'success');
      else if (!result.canceled) setCalibrationStatus(t('Could not save the calibration file: {error}', { error: result.error }), 'danger');
    });
  }
  
  /**
   * Before a firmware update: read the calibration and keep a copy to compare with afterwards.
   * Resolves false when the update must not go on.
   */
  function protectCalibration() {
    // Already in update mode: nothing can be read. The check after connecting still finds a loss.
    if (!isConnected || !connectedDevice) return Promise.resolve(true);
    const seq = connectionSeq;
    const id = connectedDevice.id;
    return runCalibration(async () => {
      calibrationBeforeUpdate = null;
      let values = await readCalibration(seq, fw.readState === 'no-reply' ? 15000 : DEVICE_READY_TIMEOUT_MS);
      if (seq !== connectionSeq) return false;
      if (values === 'unsupported') return true;
      if (!values && lastCalibration?.seq === seq) values = lastCalibration.values;
      if (values) {
        const copies = await calibrationCopies(id);
        // An earlier update is still waiting for its values to be written back: keep those
        if (copies[0]?.toCheck && Date.now() - copies[0].t < CALIBRATION_CHECK_MS && differences(values, copies[0].values).length) {
          calibrationBeforeUpdate = { id, values: copies[0].values };
          return true;
        }
        const state = calibrationState(values);
        if (state === 'invalid') return true;   // nothing worth keeping; the check afterwards offers the last copy
        // An empty calibration does not replace the copy of a real one
        const lost = state === 'default' && restorableCopy(copies, values) && differences(values, copies[0].values).length;
        if (lost || (await keepCalibration(id, values, true))) {
          calibrationBeforeUpdate = { id, values };
          return true;
        }
      }
      return askCalibration({
        title: t('Update without a copy of the calibration?'),
        text: t('The app could not back up the calibration of this Odak. If the update changes it, the app can\'t put it back. Unplug Odak, plug it in again and retry. Only continue if Odak no longer answers.'),
        ok: t('Update anyway'),
        danger: true,
      });
    });
  }
  
  /** $CAL_RESET and $FACTORY_RESET erase the calibration: keep a copy and ask first. */
  function confirmCalibrationReset(command) {
    const seq = connectionSeq;
    const factory = /FACTORY_RESET/i.test(command);
    return runCalibration(async () => {
      setCalibrationStatus(t('Reading the calibration from Odak…'));
      const values = await readCalibration(seq, 15000);
      setCalibrationStatus('');
      if (seq !== connectionSeq) return false;
      const id = connectedDevice?.id;
      const readable = values && values !== 'unsupported';
      const empty = readable && calibrationState(values) === 'default';
      const kept = readable && calibrationState(values) === 'set' && canStoreCalibration(id) && await keepCalibration(id, values);
      return askCalibration({
        title: factory ? t('Reset Odak to factory settings?') : t('Erase the calibration?'),
        text: sentences(
          factory
            ? t('This erases the calibration and all settings on Odak.')
            : t('Every offset goes back to 0 and every multiplier to 1, so the readings become less accurate.'),
          empty ? '' : kept
            ? t('The app keeps a copy of the calibration on this computer; "Restore backup" brings it back.')
            : t('The app could not make a copy of the calibration, so it can\'t be brought back.'),
        ),
        ok: factory ? t('Reset Odak') : t('Erase'),
        danger: true,
      });
    });
  }
  
  /** The user changed the calibration in the command line: keep the new values too. */
  function keepCalibrationSoon() {
    clearTimeout(calibrationCopyTimer);
    const seq = connectionSeq;
    calibrationCopyTimer = setTimeout(() => {
      if (seq !== connectionSeq || firmwareUpdating) return;
      runCalibration(async () => {
        const values = await readCalibration(seq);
        if (!values || values === 'unsupported' || calibrationState(values) === 'invalid') return;
        if (await keepCalibration(connectedDevice?.id, values)) showCalibrationKept();
      }).catch(() => {});
    }, 3000);
  }
  
  /** Ask before changing the calibration; `rows` from differences(). Resolves true or false. */
  function askCalibration({ title, text, rows = [], ok, danger = false }) {
    const seq = connectionSeq;
    const ask = () => new Promise((resolve) => {
      if (seq !== connectionSeq) return resolve(false);
      const el = byId('cal-modal');
      const modal = bootstrap.Modal.getOrCreateInstance(el);
      const number = (v) => v.toLocaleString(locale, { maximumFractionDigits: 3 });
      const cell = (v) => (v && Math.abs(v.mult) <= 10000 && Math.abs(v.offset) <= 10000 ? `× ${number(v.mult)}  ${v.offset < 0 ? '−' : '+'} ${number(Math.abs(v.offset))}` : t('not valid'));
      byId('cal-modal-title').textContent = title;
      byId('cal-modal-text').textContent = text;
      byId('cal-modal-table').classList.toggle('d-none', !rows.length);
      byId('cal-modal-rows').replaceChildren(...rows.map(({ sensor, from, to }) => {
        const tr = document.createElement('tr');
        for (const value of [t(sensor.label), cell(from), cell(to)]) tr.insertCell().textContent = value;
        return tr;
      }));
      const okButton = byId('cal-modal-ok');
      okButton.textContent = ok;
      okButton.className = `btn-ml ${danger ? 'danger' : 'primary'}`;
      let shown = false;
      let answer;                    // undefined until answered
      const finish = (result) => {
        if (answer !== undefined) return;
        answer = result;
        if (shown) modal.hide();     // Bootstrap ignores hide() while it is still fading in
      };
      el.addEventListener('shown.bs.modal', () => {
        shown = true;
        if (answer !== undefined) modal.hide();
        else byId(danger ? 'cal-modal-cancel' : 'cal-modal-ok').focus();
      }, { once: true });
      el.addEventListener('hidden.bs.modal', () => { closeCalibrationDialog = () => {}; resolve(answer === true); }, { once: true });
      okButton.onclick = () => finish(true);
      byId('cal-modal-cancel').onclick = () => finish(false);
      closeCalibrationDialog = () => finish(false);
      modal.show();
    });
    const answer = nameDialogs.then(ask);
    nameDialogs = answer;
    return answer;
  }
  
  // ─── Device clock ───────────────────────────────────────────────────────────
  // Protocol: $SET_TIME,<unix seconds, UTC>,<UTC offset in minutes>; $GET_TIME reads it back
  function formatOffset(minutes) {
    const sign = minutes >= 0 ? '+' : '-';
    const abs = Math.abs(minutes);
    return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
  }
  
  function tickClock() {
    const now = new Date();
    clockNow.textContent = now.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'medium' });
    const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    clockTz.textContent = `${formatOffset(-now.getTimezoneOffset())} ${tzName}`;
  }
  
  function setClockStatus(text, kind = 'muted') {
    clockStatus.className = `small-text ${kind}`;
    clockStatus.textContent = text;
  }
  
  // Show the device's own clock ($GET_TIME)
  async function refreshDeviceTime(seq = connectionSeq) {
    const reply = await request('$GET_TIME', (l) => l.startsWith('Time:') || l.includes('Unknown command: GET_TIME'), 5000);
    if (seq !== connectionSeq) return;
    if (reply === null) {
      clockDevice.textContent = '';
    } else if (reply.includes('Unknown command')) {
      clockDevice.textContent = t('Device clock: not available in this firmware');
    } else if (reply.startsWith('Time: not set')) {
      clockDevice.innerHTML = `<span class="pill mid">${t('Device clock is not set')}</span>`;
    } else {
      // "Time: 2026-10-15 09:18:18 UTC (local 2026-10-15 12:18:18, offset +180 min)"
      const local = /local ([\d-]+ [\d:]+)/.exec(reply);
      clockDevice.textContent = t('Device clock: {time}', { time: local ? local[1] : reply.slice(6) });
    }
  }
  
  async function setDeviceTime({ seq = connectionSeq, alreadyReady = false } = {}) {
    if (!isConnected) return;
    setTimeBtn.disabled = true;
    try {
      if (!alreadyReady) {
        setClockStatus(t('Waiting for the device to finish what it is doing…'));
        if (!(await waitForDeviceReady(seq))) {
          if (seq === connectionSeq) setClockStatus(t('The device did not respond.'), 'danger');
          return;
        }
      }
      // Take the time right before sending so it isn't stale
      const now = new Date();
      const epoch = Math.floor(now.getTime() / 1000);
      const offset = -now.getTimezoneOffset();
      const reply = await request(
        `$SET_TIME,${epoch},${offset}`,
        (l) => l.startsWith('Time set') || l.startsWith('SET_TIME error') || l.includes('Unknown command: SET_TIME'),
        5000,
      );
      if (seq !== connectionSeq) return;
      if (reply === null) {
        setClockStatus(t('No answer to SET_TIME.'), 'danger');
      } else if (reply.includes('Unknown command')) {
        setClockStatus(t('This firmware does not support setting the time yet.'), 'warning');
      } else if (reply.startsWith('SET_TIME error')) {
        setClockStatus(t('The device rejected the time: {reply}', { reply }), 'danger');
      } else {
        setClockStatus(t('Device time set at {time} ({offset}).', { time: now.toLocaleTimeString(locale), offset: formatOffset(offset) }), 'success');
        await refreshDeviceTime(seq);
      }
    } catch (error) {
      setClockStatus(t('Failed: {error}', { error: error.message }), 'danger');
    } finally {
      setTimeBtn.disabled = !isConnected;
    }
  }
  
  // ─── Daily schedule ─────────────────────────────────────────────────────────
  // Protocol: $SET_SCHEDULE,<weekday|weekend>,<wake>,<focus>,<rest>,<sleep>  (HH:MM)
  //           $GET_SCHEDULE -> "Schedule weekday: wake 07:00, focus 09:00, rest 18:00, sleep 23:00"
  //                            "Schedule weekend: ..."  or  "Schedule: not set"
  function byId(id) { return document.getElementById(id); }

  function setScheduleStatus(text, kind = 'muted') {
    const el = byId('sched-status');
    el.className = `status-line ${kind}`;
    el.textContent = text;
  }

  // Point at the day plan that has a problem
  function showScheduleProfile(profile) {
    const el = document.querySelector(`.schedule-profile[data-profile="${profile}"]`);
    el.classList.add('has-error');
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  
  /** The schedule in the form as minutes, for Analyses; null while it has an error. */
  function getSchedule() {
    const result = {};
    for (const profile of SCHEDULE_PROFILES) {
      const plan = readSchedulePlan(profile);
      if (plan.error) return null;
      result[profile] = plan.times.map(toMinutes);
    }
    return result;
  }
  
  function formatDuration(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h && m ? t('{h} h {m} min', { h, m }) : h ? t('{h} h', { h }) : t('{m} min', { m });
  }
  
  /** Coloured 24-hour bar for a day plan (minutes of wake, focus, rest, sleep). */
  function scheduleBarHtml(plan, { ticks = true } = {}) {
    const marks = [...new Set([0, ...plan, 1440])].sort((a, b) => a - b);
    const segments = [];
    for (let i = 0; i < marks.length - 1; i++) {
      const from = marks[i];
      const to = marks[i + 1];
      if (to <= from) continue;
      // The phase running at `from` is the one that started most recently
      let phase = 0;
      let back = 1440;
      plan.forEach((start, p) => {
        const d = (from - start + 1440) % 1440;
        if (d < back) { back = d; phase = p; }
      });
      const width = ((to - from) / 1440) * 100;
      const p = PHASES[phase];
      segments.push(`<div class="sched-seg" style="width:${width}%;background:${p.color}" title="${p.name}"></div>`);
    }
    const tickHtml = ticks ? `<div class="sched-ticks">${[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => `<span style="left:${(h / 24) * 100}%">${String(h).padStart(2, '0')}</span>`).join('')}</div>` : '';
    return `<div class="sched-segs">${segments.join('')}</div>${tickHtml}`;
  }
  
  // Redraw durations, the two day bars and the week overview from the form
  function renderScheduleVisuals() {
    const plans = {};
    for (const profile of SCHEDULE_PROFILES) {
      const plan = readSchedulePlan(profile);
      const box = document.querySelector(`.schedule-profile[data-profile="${profile}"]`);
      box.classList.toggle('has-error', !!plan.error);
      if (plan.error) {
        byId(`sched-bar-${profile}`).innerHTML = `<div class="sched-error">${plan.error.replace(/^[^:]+: /, '')}</div>`;
        SCHEDULE_PHASES.forEach((_, i) => { byId(`sched-dur-${profile}-${i}`).textContent = ''; });
        continue;
      }
      const minutes = plan.times.map(toMinutes);
      plans[profile] = minutes;
      minutes.forEach((start, i) => {
        const next = minutes[(i + 1) % 4];
        byId(`sched-dur-${profile}-${i}`).textContent = formatDuration((next - start + 1440) % 1440);
      });
      byId(`sched-bar-${profile}`).innerHTML = scheduleBarHtml(minutes);
    }
  }

  function setScheduleButtons(enabled) {
    byId('plan-save').disabled = !enabled;
  }

  const toMinutes = (hhmm) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };

  /** Times of one profile from the form, or an error message (same rules as the firmware). */
  function readSchedulePlan(profile) {
    const times = SCHEDULE_PHASES.map((_, i) => byId(`sched-${profile}-${i}`).value);
    const minutes = times.map(toMinutes);
    const label = profile === 'weekday' ? t('Mon–Fri') : t('Sat–Sun');
    const phaseName = (i) => t(SCHEDULE_PHASES[i]).toLocaleLowerCase(locale);
    const missing = minutes.findIndex(Number.isNaN);
    if (missing >= 0) return { error: t('{label}: enter a {phase} time.', { label, phase: phaseName(missing) }) };
    // Going around the clock from wake, each part must start after the previous one.
    let prev = 0;
    for (let i = 1; i < 4; i++) {
      const d = (minutes[i] - minutes[0] + 1440) % 1440;
      if (d <= prev) {
        return { error: t('{label}: {phase} must come after {previous} (order: wake, focus, rest, sleep).', { label, phase: phaseName(i), previous: phaseName(i - 1) }) };
      }
      prev = d;
    }
    return { times };
  }

  /** Wait for the device, then run `task`; keeps the buttons and status in step. */
  async function withDevice(seq, alreadyReady, task) {
    if (!isConnected) return;
    setScheduleButtons(false);
    try {
      if (!alreadyReady) {
        setScheduleStatus(t('Waiting for the device to finish what it is doing…'));
        if (!(await waitForDeviceReady(seq))) {
          if (seq === connectionSeq) setScheduleStatus(t('The device did not respond.'), 'danger');
          return;
        }
      }
      await task();
    } catch (err) {
      setScheduleStatus(t('Failed: {error}', { error: err.message }), 'danger');
    } finally {
      setScheduleButtons(isConnected);
    }
  }

  async function readDeviceSchedule({ seq = connectionSeq, alreadyReady = false } = {}) {
    await withDevice(seq, alreadyReady, async () => {
      const unknown = (l) => l.includes('Unknown command: GET_SCHEDULE');
      const notSet = (l) => l.startsWith('Schedule: not set');
      const replies = SCHEDULE_PROFILES.map((p) => waitForLine((l) => l.startsWith(`Schedule ${p}:`) || notSet(l) || unknown(l), 5000));
      const sent = await window.api.sendCommand('$GET_SCHEDULE');
      if (!sent.success) cancelLineWaiters();
      const [weekday, weekend] = await Promise.all(replies);
      if (seq !== connectionSeq) return;
      if (weekday === null) return setScheduleStatus(t('No answer to GET_SCHEDULE.'), 'danger');
      if (unknown(weekday)) return setScheduleStatus(t('This firmware does not support schedules yet.'), 'warning');
      if (notSet(weekday)) return setScheduleStatus(t('No schedule on the device yet — adjust the times and save.'), 'warning');
      for (const [profile, line] of [['weekday', weekday], ['weekend', weekend]]) {
        const times = line ? line.match(/\d{2}:\d{2}/g) : null;
        if (times && times.length === 4) times.forEach((t, i) => { byId(`sched-${profile}-${i}`).value = t; });
      }
      renderScheduleVisuals();
      setScheduleStatus(t('Showing the schedule stored on the device.'), 'success');
    });
  }

  /** My Plan: write both day plans to Odak. Allergy and fatigue triggers are always watched; there is nothing to choose. */
  async function savePlan() {
    const plans = SCHEDULE_PROFILES.map(readSchedulePlan);
    const badIndex = plans.findIndex((p) => p.error);
    if (badIndex >= 0) {
      showScheduleProfile(SCHEDULE_PROFILES[badIndex]);
      return setScheduleStatus(plans[badIndex].error, 'danger');
    }
    const seq = connectionSeq;
    await withDevice(seq, false, async () => {
      for (let i = 0; i < SCHEDULE_PROFILES.length; i++) {
        const profile = SCHEDULE_PROFILES[i];
        const reply = await request(
          `$SET_SCHEDULE,${profile},${plans[i].times.join(',')}`,
          (l) => l.startsWith('Schedule set') || l.startsWith('SET_SCHEDULE error') || l.includes('Unknown command: SET_SCHEDULE'),
          5000,
        );
        if (seq !== connectionSeq) return;
        if (reply === null) return setScheduleStatus(t('No answer to SET_SCHEDULE.'), 'danger');
        if (reply.includes('Unknown command')) return setScheduleStatus(t('This firmware does not support schedules yet.'), 'warning');
        if (reply.startsWith('SET_SCHEDULE error')) return setScheduleStatus(t(profile === 'weekday' ? 'The device rejected the weekday schedule.' : 'The device rejected the weekend schedule.'), 'danger');
      }
      setScheduleStatus(t('Saved on Odak at {time}.', { time: new Date().toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) }), 'success');
    });
  }
  
  /** Put a plan from a backup into the form ({ schedule: { weekday, weekend } in minutes }). */
  function applyPlan(plan) {
    if (plan.schedule) {
      for (const profile of SCHEDULE_PROFILES) {
        const minutes = plan.schedule[profile];
        if (!Array.isArray(minutes) || minutes.length !== 4) continue;
        minutes.forEach((m, i) => { byId(`sched-${profile}-${i}`).value = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; });
      }
      renderScheduleVisuals();
    }
  }
  // ─── Device history ($DATA_DUMP) ────────────────────────────────────────────
  // Protocol: $DATA_DUMP[,<from seq>] answers
  //   DATA_BEGIN,<count>
  //   seq,time_utc,time_valid,co2_ppm,...   (CSV header)
  //   <count> CSV rows, oldest first
  //   DATA_END,<sent>
  // Firmware without a data log answers "Data log: not available ..." or "Unknown command: DATA_DUMP".
  const HISTORY_IDLE_TIMEOUT_MS = 15000;
  // Returns true when the line belongs to the download
  function collectHistoryLine(line) {
    const dump = historyDump;
    if (line.startsWith('{')) return false;  // live sensor JSON
    dump.lastLineAt = Date.now();
    
    if (dump.state === 'waiting') {
      if (line.startsWith('DATA_BEGIN,')) {
        dump.expected = parseInt(line.split(',')[1], 10) || 0;
        dump.state = 'header';
        return true;
      }
      if (line.startsWith('Data log: not available')) {
        finishHistoryDump(t('This device has no data log (flash not available).'));
      } else if (line.includes('Unknown command: DATA_DUMP')) {
        finishHistoryDump(t('This firmware does not store history yet. Update the firmware first.'));
      }
      return false;
    }
    if (dump.state === 'header') {
      dump.columns = line.split(',').map(c => c.trim());
      dump.state = 'rows';
      return true;
    }
    if (line.startsWith('DATA_END,')) {
      const sent = parseInt(line.split(',')[1], 10);
      if (sent !== dump.rows.length) {
        finishHistoryDump(t('Download incomplete: received {got} of {sent} records.', { got: dump.rows.length, sent }));
      } else {
        finishHistoryDump(null);
      }
      return true;
    }
    dump.rows.push(line.split(','));
    if (dump.rows.length % 50 === 0 && dump.expected > 0) dump.onProgress(dump.rows.length, dump.expected);
    return true;
  }
  
  // Ends the download; `error` is null on success
  function finishHistoryDump(error) {
    const dump = historyDump;
    if (!dump) return;
    historyDump = null;
    clearInterval(dump.watchdog);
    dump.resolve({ error, columns: dump.columns, rows: dump.rows });
  }
  
  /** Run $DATA_DUMP[,from] and collect the rows. Resolves { error, columns, rows }. */
  async function dumpHistory(fromSeq, onProgress) {
    const done = new Promise((resolve) => {
      historyDump = { state: 'waiting', expected: 0, columns: [], rows: [], lastLineAt: Date.now(), onProgress, resolve };
    });
    historyDump.watchdog = setInterval(() => {
      if (historyDump && Date.now() - historyDump.lastLineAt > HISTORY_IDLE_TIMEOUT_MS) {
        finishHistoryDump(historyDump.state === 'waiting' ? t('No answer to DATA_DUMP.') : t('The device stopped sending data.'));
      }
    }, 1000);
    const sent = await window.api.sendCommand(fromSeq > 0 ? `$DATA_DUMP,${fromSeq}` : '$DATA_DUMP');
    if (!sent.success) finishHistoryDump(sent.error || t('Could not send DATA_DUMP.'));
    return done;
  }
  
  /**
   * $DATA_STATUS -> "Data log: 432 records, 3 of 1024 KB used"
   *                 "  oldest #1  2026-10-15 19:16:06 UTC"   "  newest #432  2026-10-16 16:24:00 UTC"
   * Resolves { count, oldest: { seq, time }, newest: { seq, time }, usedKb, totalKb } or { error }.
   */
  async function readDataStatus() {
    const record = (which) => waitForLine((l) => l.startsWith(`  ${which} #`), 3000);
    const oldestLine = record('oldest');
    const newestLine = record('newest');
    const head = await request('$DATA_STATUS', (l) => l.startsWith('Data log:') || l.includes('Unknown command: DATA_STATUS'), 5000);
    const parse = (line) => {
      const m = line && /#(\d+)\s+(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) UTC/.exec(line);
      return m ? { seq: Number(m[1]), time: Date.UTC(m[2], m[3] - 1, m[4], m[5], m[6], m[7]) / 1000 } : null;
    };
    if (head === null) return { error: t('No answer to DATA_STATUS.') };
    if (head.includes('Unknown command')) return { error: t('This firmware does not store history yet. Update the firmware first.') };
    if (head.startsWith('Data log: not available')) return { error: t('This device has no data log (flash not available).') };
    const count = Number((/Data log: (\d+) records/.exec(head) || [])[1] || 0);
    const kb = /(\d+) of (\d+) KB used/.exec(head);
    const usage = kb ? { usedKb: Number(kb[1]), totalKb: Number(kb[2]) } : {};
    if (count === 0) {
      cancelLineWaiters();
      return { count: 0, ...usage };
    }
    const [oldest, newest] = (await Promise.all([oldestLine, newestLine])).map(parse);
    return { count, oldest, newest, ...usage };
  }
  
  /**
   * $CARE_LOG -> CARE_BEGIN,<n> / header / rows / CARE_END,shown=..,done=..,improved=..,prevented=..
   * Resolves the parsed entries, or null on firmware without the Air Coach.
   */
  async function readCareLog() {
    const lines = [];
    let collecting = false;
    const end = waitForLine((l) => {
      if (l.startsWith('CARE_BEGIN,')) { collecting = true; return false; }
      if (l.startsWith('CARE_END') || l.includes('Unknown command: CARE_LOG')) return true;
      if (collecting && !l.startsWith('local_time,') && !l.startsWith('{')) lines.push(l);
      return false;
    }, 15000);
    quietCareLog = true;  // keep the rows out of the console
    const sent = await window.api.sendCommand('$CARE_LOG');
    if (!sent.success) { cancelLineWaiters(); quietCareLog = false; return null; }
    const last = await end;
    quietCareLog = false;
    if (last === null || last.includes('Unknown command')) return null;
    return parseCareLog(lines);
  }
  
  // ─── Archive and sync ───────────────────────────────────────────────────────
  // Everything downloaded so far stays in the archive (src/history-db.js), in the folder the user
  // chose. A sync only asks the device for records newer than the last one stored, and nothing is
  // ever removed: the data of a device that was erased or swapped stays, and its new records join it.
  let knownPorts = [];             // the latest port list
  let deviceList = [];             // [{ id, name, model, count, first, last, lastSeen, syncedAt }] from the archive
  let connectedDevice = null;      // { id, name, model } of the Odak connected now
  let deviceIdentified = Promise.resolve();
  let viewedDevice = null;         // the device the pages show
  let historyInfo = null;          // { count, lastSeq, syncedAt } of that device; null while empty
  let deviceSamples = [];
  let deviceCare = [];
  let importedFile = null;         // name of an opened backup shown instead of the archive
  let historySync = null;          // sync in progress (promise)
  let lastSyncAt = 0;
  let syncError = null;
  
  const limitsView = new LimitsView(byId('limits-modal'));
  byId('an-limits').addEventListener('click', () => openLimits(analysisView.shownMetric));
  const todayView = new TodayView({
    metric: byId('today-metric'),
    ranges: byId('today-ranges'),
    custom: byId('today-custom'),
    customStart: byId('custom-start'),
    customEnd: byId('custom-end'),
    customApply: byId('custom-apply'),
    heroTitle: byId('hero-title'),
    heroSub: byId('hero-sub'),
    heroAvg: byId('hero-avg'),
    heroMax: byId('hero-max'),
    heroGood: byId('hero-good'),
    charging: byId('today-charging'),
    metrics: byId('today-metrics'),
    coachText: byId('today-coach-text'),
    coachCount: byId('today-coach-count'),
    chartCanvas: byId('today-chart'),
    chartNote: byId('today-chart-note'),
  });
  
  const analysisView = new AnalysisView({
    metric: byId('an-metric'),
    prev: byId('an-prev'),
    next: byId('an-next'),
    title: byId('an-title'),
    date: byId('an-date'),
    today: byId('an-today'),
    body: byId('an-body'),
    assess: byId('an-assess'),
    quick: byId('an-quick'),
    quickRow: byId('an-quick-row'),
    range: byId('an-range'),
    nav: byId('an-nav'),
    custom: byId('an-custom'),
    from: byId('an-from'),
    to: byId('an-to'),
    parts: byId('an-parts'),
    chartTitle: byId('an-chart-title'),
    chartCanvas: byId('an-chart'),
    caption: byId('an-caption'),
    coach: byId('an-coach'),
    coachCount: byId('an-coach-count'),
    coachStats: byId('an-coach-stats'),
    coachActions: byId('an-coach-actions'),
    empty: byId('an-empty'),
    emptyText: byId('an-empty-text'),
    footer: byId('an-footer'),
  }, getSchedule);
  
  /** Read a device's archive into the pages; without `device`, the most recently seen one. */
  async function loadDeviceHistory(device) {
    const result = await window.api.loadHistory(device ?? undefined);
    if (!result.success) {
      displayError({ message: t('Could not open the archive'), details: result.error });
      return;
    }
    deviceList = result.devices;
    viewedDevice = result.device;
    historyInfo = result.info;
    deviceSamples = result.series ? samplesFromSeries(result.series) : [];
    deviceCare = result.care;
    importedFile = null;
    showSamples(deviceSamples, deviceCare, modelOf(viewedDevice));
    renderShell();
  }
  
  /** Put measurements on the pages, for the model they come from. */
  function showSamples(samples, care, model) {
    const known = model ?? modelOfSamples(samples);
    const shown = isLite(known) ? samples.map((s) => onlyMeasured(s, known)) : samples;
    for (const view of [todayView, analysisView]) {
      view.setModel(known);
      view.setData(shown, care);
    }
    limitsView.setModel(known);
    birdView.setModel(known);
  }
  
  function setArchiveStatus(text, kind = 'muted') {
    const el = byId('ar-status');
    el.className = `status-line ${kind}`;
    el.textContent = text;
  }
  
  /**
   * Bring the archive up to date with the device. `ui` = { status(text, kind), progress(percent) }.
   * Resolves { added, careAdded, total } or { error }.
   */
  function syncHistory(ui) {
    if (historySync) return historySync;
    historySync = (async () => {
      const seq = connectionSeq;
      try {
        ui.status(t('Waiting for the device to finish what it is doing…'));
        if (!(await waitForDeviceReady(seq))) return { error: t('The device did not respond.') };
        
        const status = await readDataStatus();
        await deviceIdentified;
        const device = connectedDevice?.id ?? 'odak';
        if (!status.error) deviceMemory.set(device, { ...status, readAt: Date.now() });
        if (status.error) return status;
        
        // Carry on from the last stored record, unless the device was erased
        const start = await window.api.historySyncStart({ device, oldest: status.oldest ?? null });
        if (!start.success) return { error: start.error };
        let from = 0;
        if (start.lastSeq >= 0 && status.count > 0 && start.known && status.newest?.seq >= start.lastSeq) from = start.lastSeq + 1;
        
        let dump = null;
        if (status.count > 0 && from <= status.newest.seq) {
          ui.status(t('Reading stored measurements…'));
          dump = await dumpHistory(from, (got, total) => {
            ui.progress(Math.min(99, Math.round((got / total) * 100)));
            ui.status(t('Downloading… {got} of {total} records', { got, total }));
          });
          if (dump.error) return { error: dump.error };
        }
        
        // Air Coach log ($CARE_LOG): the device keeps the last 480 cards, the archive keeps all.
        // New cards, or cards whose answer / outcome changed since the last sync.
        const known = new Map(start.care.map(e => [`${e.t}|${e.action}`, `${e.answer}|${e.outcome}`]));
        const care = ((await readCareLog()) || []).filter(e => known.get(`${e.t}|${e.action}`) !== `${e.answer}|${e.outcome}`);
        
        const saved = await window.api.addHistory({
          device,
          columns: dump?.columns,
          rows: dump?.rows,
          care,
          lastSeq: status.count > 0 ? status.newest.seq : undefined,
          syncedAt: Date.now(),
        });
        if (!saved.success) return { error: t('Could not save to the archive: {error}', { error: saved.error }) };
        lastSyncAt = Date.now();
        const check = await window.api.verifyArchive(device);
        if (check.success) integrity.set(device, check);
        // Show the new data if this device is the one on screen (or nothing is)
        if (!importedFile && (viewedDevice === null || viewedDevice === device || !viewedByUser || !deviceById(viewedDevice)?.count)) await loadDeviceHistory(device);
        else await refreshDeviceList();
        return { added: saved.added, careAdded: care.length, total: historyInfo ? historyInfo.count : 0 };
      } catch (error) {
        finishHistoryDump(error.message);
        return { error: error.message };
      }
    })();
    return historySync;
  }
  
  /** Sync now (menu, ⌘R / Ctrl+R, the buttons, after connecting and every few minutes). */
  async function syncNow({ quiet = false } = {}) {
    if (!isConnected) {
      if (!quiet) {
        setArchiveStatus(t('Connect Odak with USB to sync.'), 'warning');
        if (currentPage !== 'archive') displayError({ message: t('Connect Odak with USB to sync.') });
      }
      return;
    }
    if (historySync) return historySync;
    if (firmwareUpdating) return;
    const buttons = [byId('today-sync'), byId('ar-sync')];
    for (const b of buttons) b.disabled = true;
    const sub = byId('sb-archive-sub');
    const promise = syncHistory({
      status: (text) => { setArchiveStatus(text); sub.textContent = text; },
      progress: () => {},
    });
    renderSidebar();
    try {
      const result = await promise;
      syncError = result.error || null;
      if (result.error) {
        setArchiveStatus(result.error, 'danger');
      } else {
        const parts = [];
        if (result.added > 0) parts.push(t('{count} new measurements', { count: result.added.toLocaleString(locale) }));
        if (result.careAdded > 0) parts.push(t('{count} coach updates', { count: result.careAdded }));
        setArchiveStatus(parts.length ? t('Synced: {what}.', { what: parts.join(t(' and ')) }) : t('Up to date.'), 'success');
      }
    } finally {
      historySync = null;
      for (const b of buttons) b.disabled = !isConnected;
      renderShell();
    }
  }
  
  // Keep syncing in the background while Odak is connected (the window may be hidden)
  setInterval(() => {
    if (isConnected && !historySync && !historyDump && !firmwareUpdating && Date.now() - lastSyncAt >= BACKGROUND_SYNC_MS - 5000) syncNow({ quiet: true });
  }, 60 * 1000);
  
  /** Quitting: let a sync in progress finish (the main process waits a few seconds at most). */
  async function prepareQuit() {
    try {
      if (historySync) await historySync;
    } finally {
      window.api.quitReady();
    }
  }
  
  // ─── Today ──────────────────────────────────────────────────────────────────
  function viewedName() {
    if (importedFile) return importedFile;
    const known = deviceById(viewedDevice);
    const name = known?.name ?? (connectedDevice?.id === viewedDevice ? connectedDevice.name : null);
    return deviceLabel(viewedDevice, name);
  }
  
  function renderToday() {
    const live = isConnected && !!connectedDevice && connectedDevice.id === viewedDevice && !importedFile;
    const name = viewedName();
    const last = deviceSamples.length ? deviceSamples[deviceSamples.length - 1] : null;
    byId('today-sub').textContent = viewedDevice === null && !importedFile
      ? t('No Odak yet')
      : live ? t('{name} · live, connected with USB', { name })
        : last ? t('{name} · last measurement {when}', { name, when: relativeTime(last.t) }) : name;
    byId('today-sync').disabled = !isConnected || !!historySync;
    byId('today-export').disabled = !historyInfo;
    
    // Another Odak is plugged in than the one shown
    const other = isConnected && connectedDevice && connectedDevice.id !== viewedDevice;
    byId('today-banner').classList.toggle('d-none', !other);
    if (other) {
      const connectedName = deviceLabel(connectedDevice.id, connectedDevice.name);
      byId('today-banner-text').textContent = t('{connected} is connected. You are looking at {viewed}.', { connected: connectedName, viewed: name });
      byId('today-banner-switch').textContent = t('Show {name}', { name: connectedName });
    }
    
    // Today is about the air now: without a live Odak, point to the archive
    byId('today-live').classList.toggle('d-none', !live);
    byId('today-offline').classList.toggle('d-none', live);
    if (!live) {
      const anyData = deviceSamples.length > 0;
      byId('offline-actions').classList.toggle('d-none', !anyData);
      if (importedFile) {
        byId('offline-title').textContent = t('Showing {file}', { file: importedFile });
        byId('offline-text').textContent = t('An opened backup has no live readings. See its days in Analyses.');
      } else if (!anyData) {
        byId('offline-title').textContent = t('Connect Odak with USB');
        byId('offline-text').textContent = t('The app copies everything Odak has measured into your archive and shows the air live while it is connected.');
      } else {
        byId('offline-title').textContent = t('{name} is not connected', { name });
        const synced = deviceById(viewedDevice)?.syncedAt;
        byId('offline-text').textContent = sentences(synced && t('Last synced {when}.', { when: relativeTime(synced) }), t('Its measurements are safe in the archive. Plug it in with USB to see the air now.'));
      }
    } else {
      todayView.render();
    }
  }
  
  // ─── Archive page ───────────────────────────────────────────────────────────
  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString(locale, { maximumFractionDigits: 0 })} KB`;
    return `${(bytes / 1024 / 1024).toLocaleString(locale, { maximumFractionDigits: 1 })} MB`;
  }
  
  const dateOf = (seconds) => (seconds ? new Date(seconds * 1000).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  
  function factLine(text, ok) {
    const span = document.createElement('span');
    span.innerHTML = ok === null
      ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5F5E58" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>'
      : ok
        ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#1E5A38" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 12 10 17 19 7"/></svg>'
        : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#7A4A00" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="7" x2="12" y2="13"/><circle cx="12" cy="17" r="0.6"/></svg>';
    span.append(text);
    return span;
  }
  
  let archiveRender = 0;
  async function renderArchive() {
    const run = ++archiveRender;
    byId('ar-sync').disabled = !isConnected || !!historySync;
    byId('ar-reveal').textContent = platform === 'mac' ? t('Show in Finder') : t('Show in folder');
    byId('ar-intro').textContent = t('Everything your Odaks have measured is kept here, on this computer, in a folder you choose. Odak itself overwrites its oldest records when its memory is full; the archive keeps them.');
    const stats = await window.api.archiveStats();
    if (run !== archiveRender) return;
    if (!stats.success) {
      setArchiveStatus(t('Could not open the archive: {error}', { error: stats.error }), 'danger');
      return;
    }
    
    // Location
    byId('ar-path').textContent = stats.dir;
    const facts = [factLine(t('{size} · a plain SQLite file anyone can open', { size: formatBytes(stats.bytes) }), null)];
    if (stats.backup?.kind === 'onedrive') facts.push(factLine(stats.backup.inside ? t('Inside OneDrive: copied to the cloud too') : t('Not inside OneDrive or another synced folder'), stats.backup.inside));
    byId('ar-facts').replaceChildren(...facts);
    
    // Integrity of the device shown
    const device = stats.devices.find((d) => d.id === viewedDevice);
    const check = integrity.get(viewedDevice);
    const badge = byId('ar-integrity-badge');
    if (!device || !device.count) {
      badge.className = 'pill info';
      badge.textContent = t('Nothing to check yet');
    } else if (check && !check.ok) {
      badge.className = 'pill high';
      badge.textContent = t('Could not verify · sync again');
    } else if (check) {
      badge.className = 'pill good';
      badge.textContent = t('No damage');
    } else if (verifyFailed.has(viewedDevice)) {
      badge.className = 'pill info';
      badge.textContent = t('Not checked yet');
    } else {
      badge.className = 'pill info';
      badge.textContent = t('Checking…');
      // First look at this device's archive: check it now, quietly (once; "Check now" tries again)
      if (!verifying.has(viewedDevice)) {
        const device = viewedDevice;
        verifying.add(device);
        verifyArchive(device).finally(() => {
          verifying.delete(device);
          if (!integrity.has(device)) verifyFailed.add(device);
          if (currentPage === 'archive') renderArchive();
        });
      }
    }
    const digest = check?.digest || device?.integrity?.digest || '';
    const rows = [
      [t('Device'), viewedName()],
      [t('Records'), device ? device.count.toLocaleString(locale) : '0'],
      [t('Fingerprint'), digest ? `sha256:${digest.slice(0, 16)}…` : '—'],
      [t('File'), check ? (check.fileOk ? t('Intact') : t('Damaged')) : t('Not checked yet')],
      [t('Last check'), check ? relativeTime(check.checkedAt) : '—'],
    ];
    const kv = byId('ar-integrity');
    kv.replaceChildren(...rows.flatMap(([k, v]) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      if (k === t('Fingerprint')) dd.className = 'mono';
      return [dt, dd];
    }));
    byId('ar-verify').disabled = !device || !device.count;
    
    // Odak's memory (read at the last sync)
    const memory = deviceMemory.get(viewedDevice);
    byId('ar-memory-device').textContent = viewedName();
    const bar = byId('ar-memory-bar');
    if (!memory || !memory.totalKb) {
      bar.style.width = '0';
      byId('ar-memory-left').textContent = t('Connect Odak and sync to read its memory.');
      byId('ar-memory-right').textContent = '';
    } else {
      const share = Math.min(1, memory.usedKb / memory.totalKb);
      bar.style.width = `${(share * 100).toFixed(1)}%`;
      byId('ar-memory-meter').setAttribute('aria-label', t('{used} of {total} KB used', { used: memory.usedKb, total: memory.totalKb }));
      byId('ar-memory-left').textContent = t('{used} of {total} KB used · {count} records', { used: memory.usedKb.toLocaleString(locale), total: memory.totalKb.toLocaleString(locale), count: (memory.count || 0).toLocaleString(locale) });
      const lastSeq = historyInfo?.lastSeq ?? -1;
      const behind = memory.newest ? Math.max(0, memory.newest.seq - lastSeq) : 0;
      byId('ar-memory-right').textContent = behind ? t('{count} records not in the archive yet', { count: behind.toLocaleString(locale) }) : t('All in the archive');
    }
    
    // Devices
    const list = stats.devices.filter((d) => d.count > 0 || d.id === connectedDevice?.id);
    const table = byId('ar-devices');
    if (!list.length) {
      table.innerHTML = `<span class="empty-row">${t('No devices yet. Connect Odak with USB.')}</span>`;
    } else {
      table.replaceChildren(...list.map((d) => {
        const row = document.createElement('div');
        row.innerHTML = '<span class="dev-name"><input class="input-ml" maxlength="40"></span><span></span><span></span><span></span><button type="button" class="link-btn"></button>';
        const input = row.querySelector('input');
        input.value = d.name || '';
        input.placeholder = deviceLabel(d.id, null);
        input.setAttribute('aria-label', t('Name of {name}', { name: deviceLabel(d.id, d.name) }));
        input.addEventListener('change', () => renameDevice(d.id, input.value));
        input.addEventListener('keydown', (event) => { if (event.key === 'Enter') input.blur(); });
        const cells = row.querySelectorAll('span:not(.dev-name)');
        cells[0].textContent = t('{count} records', { count: d.count.toLocaleString(locale) });
        cells[1].textContent = d.count ? `${dateOf(d.first)} – ${dateOf(d.last)}` : '—';
        cells[2].textContent = isConnected && d.id === connectedDevice?.id ? t('Connected') : d.syncedAt ? t('Synced {when}', { when: relativeTime(d.syncedAt) }) : '—';
        const show = row.querySelector('button');
        show.textContent = d.id === viewedDevice ? t('Shown') : t('Show');
        show.disabled = d.id === viewedDevice;
        show.addEventListener('click', () => selectDevice(d.id));
        // Remove: not while it is plugged in (it would sync straight back)
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'link-btn danger';
        remove.textContent = t('Remove');
        const plugged = isConnected && d.id === connectedDevice?.id;
        remove.disabled = plugged;
        remove.title = plugged ? t('Unplug it to remove it') : '';
        remove.setAttribute('aria-label', t('Remove {name}', { name: deviceLabel(d.id, d.name) }));
        remove.addEventListener('click', () => removeDevice(d));
        row.append(remove);
        return row;
      }));
    }
    
    // What an export's manifest looks like
    const preview = {
      schema: 'odak.measurements/1',
      device: viewedDevice || null,
      name: device?.name || null,
      rows: device?.count || 0,
      time_range: device?.count ? [new Date(device.first * 1000).toISOString(), new Date(device.last * 1000).toISOString()] : null,
      units: { co2_ppm: 'ppm', pm25: 'ug/m3', voc_index: 'index', temp_c: 'C', hum_pct: '%' },
      archive_digest: digest ? `sha256:${digest.slice(0, 16)}…` : null,
    };
    byId('ar-manifest').textContent = `manifest.json\n${JSON.stringify(preview, null, 2)}`;
    byId('ar-export').disabled = !device || !device.count;
  }
  
  async function verifyArchive(device, { show = false } = {}) {
    if (device === null || device === undefined) return;
    const result = await window.api.verifyArchive(device);
    if (!result.success) {
      setArchiveStatus(t('Could not check the archive: {error}', { error: result.error }), 'danger');
      return;
    }
    integrity.set(device, result);
    verifyFailed.delete(device);
    if (show) setArchiveStatus(result.ok ? t('Checked {count} records: no damage found.', { count: result.rows.toLocaleString(locale) }) : t('The archive does not match its fingerprint. Sync again to repair it.'), result.ok ? 'success' : 'danger');
    renderShell();
  }
  
  async function changeArchiveFolder() {
    const result = await window.api.chooseArchive();
    if (!result.success) {
      if (!result.canceled) setArchiveStatus(t('Could not use that folder: {error}', { error: result.error }), 'danger');
      return;
    }
    integrity.clear();
    setArchiveStatus(result.mode === 'moved' ? t('Archive moved to {dir}.', { dir: result.dir }) : t('Now using the archive in {dir}.', { dir: result.dir }), 'success');
    await loadDeviceHistory(viewedDevice ?? undefined);
  }
  
  /** Export the device shown: CSV with a manifest beside it, or an Odak backup (.json). */
  async function exportArchive(format) {
    if (!historyInfo) {
      displayError({ message: t('Nothing to export yet.') });
      return;
    }
    if (format === 'backup') return exportBackup();
    const result = await window.api.exportArchive({
      device: viewedDevice,
      name: deviceById(viewedDevice)?.name || null,
      model: modelOf(viewedDevice) ?? modelOfSamples(deviceSamples),
      firmware: fw.version && connectedDevice?.id === viewedDevice ? fw.version : null,
      board: fw.board && connectedDevice?.id === viewedDevice ? fw.board : null,
    });
    if (result.success) setArchiveStatus(t('Exported {count} records to {file}, with its manifest beside it.', { count: result.rows.toLocaleString(locale), file: result.filePath }), 'success');
    else if (!result.canceled) setArchiveStatus(t('Could not export: {error}', { error: result.error }), 'danger');
    if (!result.canceled && currentPage !== 'archive' && !result.success) displayError({ message: t('Could not export'), details: result.error });
  }
  
  // A single file with everything: measurements, coach log and the plan
  async function exportBackup() {
    const stored = await window.api.exportHistory(viewedDevice);
    if (!stored.success) {
      setArchiveStatus(t('Could not save the backup: {error}', { error: stored.error }), 'danger');
      return;
    }
    const backup = {
      format: 'odak-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      device: { id: viewedDevice, name: deviceById(viewedDevice)?.name || null, model: modelOf(viewedDevice) ?? modelOfSamples(deviceSamples) },
      app: 'Mountain Labs',
      plan: { schedule: getSchedule() },
      columns: stored.columns,
      rows: stored.rows,
      care: stored.care,
    };
    const result = await window.api.saveBackup(backup);
    if (result.success) setArchiveStatus(t('Backup saved to {file}', { file: result.filePath }), 'success');
    else if (!result.canceled) setArchiveStatus(t('Could not save the backup: {error}', { error: result.error }), 'danger');
  }
  
  /** Show an opened file (backup or history) in Today and Analyses; the archive is not changed. */
  function importText(text, fileName) {
    if (/"schema"\s*:\s*"odak\.calibration\//.test(text)) {
      showPage('device');
      importCalibration(text);
      return;
    }
    try {
      const data = parseImportFile(text, fileName);
      const samples = samplesFromHistory(data.columns, data.rows);
      if (samples.length === 0) {
        setArchiveStatus(t('No measurements found in that file.'), 'warning');
        return;
      }
      // A backup carries its owner's plan; use it while no device is connected
      if (data.plan && !isConnected) applyPlan(data.plan);
      importedFile = fileName;
      showSamples(samples, data.care, data.model);
      setArchiveStatus(t('Showing {file} in Analyses. Pick a device in the sidebar to go back to the archive.', { file: fileName }), 'success');
      renderShell();
      showPage('analyses');
    } catch (error) {
      setArchiveStatus(t('Could not read the file: {error}', { error: error.message }), 'danger');
    }
  }
  
  async function openHistoryFile() {
    const result = await window.api.openHistoryFile();
    if (!result.success) {
      if (!result.canceled) setArchiveStatus(t('Could not open the file: {error}', { error: result.error }), 'danger');
      return;
    }
    importText(result.content, result.filePath.split(/[\\/]/).pop());
  }
  
  // Drop a backup or history file anywhere on the Archive page
  function setupDropImport() {
    const pane = byId('page-archive');
    pane.addEventListener('dragover', (e) => e.preventDefault());
    pane.addEventListener('drop', async (e) => {
      e.preventDefault();
      const file = e.dataTransfer.files[0];
      if (!file) return;
      if (!/\.(csv|json)$/i.test(file.name)) {
        setArchiveStatus(t('Drop an Odak backup (.json) or a history file (.csv / .json).'), 'warning');
        return;
      }
      importText(await file.text(), file.name);
    });
  }
  
  // ─── Device page ────────────────────────────────────────────────────────────
  function renderDevicePage() {
    const id = viewedDevice;
    const live = isConnected && connectedDevice?.id === id;
    const name = viewedName();
    const known = deviceById(id);
    byId('dev-sub').textContent = live
      ? t('{name} · connected with USB', { name })
      : id === null ? t('Connect Odak with USB to set it up.') : t('{name} · not connected; settings can be changed while it is plugged in', { name });
    const input = byId('dev-name');
    input.disabled = id === null || id === '';
    if (document.activeElement !== input) input.value = known?.name || (live ? connectedDevice.name || '' : '');
    input.placeholder = deviceLabel(id, null);
    byId('dev-name-hint').textContent = t('Shown in the sidebar and in exports. Without a name: {name}.', { name: deviceLabel(id, null) });
    byId('dev-serial').textContent = id && id !== 'odak' ? id : '—';
    byId('dev-model').textContent = modelOf(id) ? modelName(modelOf(id)) : '—';
    byId('dev-board').textContent = live && fw.board ? (fw.board === 'v1' ? 'v1.x' : 'v2.x') : '—';
    if (!live) infoBatteryV.textContent = '—';
    renderDeviceSettings();
    renderCalibrationButtons();
    renderFirmware();
  }
  
  // CLI Interface Functions
  async function sendCommand() {
    if (!isConnected) {
      displayError({ message: t('Not connected to device') });
      return;
    }
    
    const command = cliInput.value.trim();
    if (!command) return;
    if (erasesCalibration(command)) {
      cliInput.value = '';
      if (!(await confirmCalibrationReset(command).catch(() => false)) || !isConnected) return;
    }
    
    try {
      // Add to history
      commandHistory.push(command);
      commandIndex = commandHistory.length;
      
      // Display command in output
      addToCliOutput(`$ ${command.replace(/^\$/, '')}`, 'cli-command');
      
      // Send command
      const formattedCommand = command.startsWith('$') ? command : `$${command}`;
      const result = await window.api.sendCommand(formattedCommand);
      
      if (!result.success) {
        addToCliOutput(t('Error: {message}', { message: result.error }), 'cli-error');
      } else if (/^\$?CAL_(RESET|\w+,)/i.test(command)) {
        keepCalibrationSoon();
      }
      
      // The device restarts after SYS_RST; auto-reconnect brings it back
      if (result.success && (result.isSystemReset || command.toUpperCase().includes('SYS_RST'))) {
        addToCliOutput(t('System reset sent. Reconnecting automatically when the device is back...'), 'cli-info');
      }
      
      // Clear input
      cliInput.value = '';
    } catch (error) {
      displayError({ message: t('Command error'), details: error.message });
    }
  }
  
  // Enhance CLI with colored output and timestamps
  function addToCliOutput(text, className = 'cli-output') {
    const line = document.createElement('div');
    line.className = className;
    
    // Add timestamp prefix to each line
    const timestamp = new Date().toTimeString().split(' ')[0] + '.' + String(new Date().getMilliseconds()).padStart(3, '0'); // Format as HH:MM:SS.mmm
    
    // Enhanced colored output based on content
    if (className === 'cli-output') {
      if (text.includes('ERROR ') || text.startsWith('Unknown command')) {
        line.className = 'cli-error';
      } else if (text.includes('WARNING ') || text.includes('WARN ')) {
        line.className = 'cli-warning';
      } else if (text.includes('INFO ') || text.includes('success') || text.includes('Success')) {
        line.className = 'cli-info';
      } else if (text.includes('TRACE ') || text.includes('DEBUG ')) {
        line.className = 'cli-debug';
      } else if (text.includes('FATAL ')) {
        line.className = 'cli-fatal';
      }
    }
    
    // Add timestamp prefix except for command lines (which already have $ prefix)
    if (className === 'cli-command') {
      line.textContent = text;
    } else {
      line.textContent = `[${timestamp}] ${text}`;
    }
    
    // Only follow new output if the user hasn't scrolled up to read something
    const atBottom = cliOutput.scrollHeight - cliOutput.scrollTop - cliOutput.clientHeight < 40;
    cliOutput.appendChild(line);
    while (cliOutput.childElementCount > MAX_CLI_LINES) cliOutput.firstElementChild.remove();
    if (atBottom) cliOutput.scrollTop = cliOutput.scrollHeight;
  }
  
  function handleCliInputKeydown(event) {
    if (event.key === 'Enter') {
      sendCommand();
    } else if (event.key === 'ArrowUp') {
      navigateCommandHistory(-1);
      event.preventDefault();
    } else if (event.key === 'ArrowDown') {
      navigateCommandHistory(1);
      event.preventDefault();
    }
  }
  
  function navigateCommandHistory(direction) {
    if (commandHistory.length === 0) return;
    
    commandIndex += direction;
    
    if (commandIndex < 0) {
      commandIndex = 0;
    } else if (commandIndex >= commandHistory.length) {
      commandIndex = commandHistory.length;
      cliInput.value = '';
      return;
    }
    
    cliInput.value = commandHistory[commandIndex];
    
    // Move cursor to end
    setTimeout(() => {
      cliInput.selectionStart = cliInput.value.length;
      cliInput.selectionEnd = cliInput.value.length;
    }, 0);
  }
  
  // Data Processing
  function processSerialData(data) {
    deliverToWaiters(data);
    for (const listen of [...lineListeners]) listen(data);
    
    // History rows go to the download, not the console
    if (historyDump && collectHistoryLine(data)) return;
    if (quietCareLog && !data.startsWith('{')) return;
    if (quietPet && (isPetLine(data) || data.includes('Unknown command: PET'))) return;
    if (quietCalibration && (parseCalibrationLine(data) || data.startsWith('BME_BASE = '))) return;
    
    // The main process writes the line to the log file; count it here
    if (loggingToggle.checked && logFilePath.textContent) {
      loggedLines++;
      logCount.textContent = t(loggedLines === 1 ? '1 line recorded' : '{count} lines recorded', { count: loggedLines });
    }
    
    // Try to parse as JSON
    try {
      if (data.startsWith('{') && data.endsWith('}')) {
        const jsonData = JSON.parse(data);
        updateSensorReadings(jsonData);
      } else {
        // Add as terminal output
        addToCliOutput(data);
      }
    } catch (error) {
      // Not JSON, treat as text output
      addToCliOutput(data);
    }
  }
  
  /** A live reading (one JSON line every measurement) for Today, while the shown device is the connected one. */
  function updateSensorReadings(data) {
    const n = (v) => (v === undefined || v === null || Number.isNaN(Number(v)) ? NaN : Number(v));
    if (Number.isFinite(n(data.batteryV))) infoBatteryV.textContent = `${n(data.batteryV).toFixed(2)} V`;
    // Firmware from 2.9.23 / 1.8.2 on takes the charger's heat out and reports it as heat_rise. Older
    // firmware does not say whether it charges: plugged in and not full means it does.
    const heatRise = n(data.heat_rise);
    const reading = {
      t: Date.now(),
      co2: n(data.co2),
      pm1: n(data.pm1),
      pm25: n(data['pm2.5']),
      pm10: n(data.pm10),
      voc: n(data.voc),
      temp: n(data.temperature),
      hum: n(data.humidity),
      pressure: n(data.pressure),
      elevation: n(data.elevation),
      aqi: n(data.aqi),
      battery: n(data.battery),
      charging: !Number.isFinite(heatRise) && n(data.battery) < 100,
      heatRise,
    };
    lastReading = { at: new Date(), line: JSON.stringify(data) };
    learnModel(modelOfReading(data));
    if (settleModel(reading)) checkFirmwareAfterConnect(connectionSeq);
    checkModelAgain(connectionSeq, reading).catch(() => {});
    const measured = onlyMeasured(reading, modelOf(connectedDevice?.id));
    alertAbout(measured);
    if (currentPage === 'today') readBird(connectionSeq);
    if (!connectedDevice || connectedDevice.id !== viewedDevice || importedFile) return;
    todayView.setLive(measured);
    if (currentPage === 'today') renderToday();
  }
  
  // ─── Air alerts (modules/alerts.js) ─────────────────────────────────────────
  const ALERTS_KEY = 'odak.airAlerts';
  const airAlerts = new AirAlerts();
  let alertsFor = null;             // the device the alerts are about
  let lastReading = null;           // { at, line } for the support report
  
  function alertsOn() {
    try { return localStorage.getItem(ALERTS_KEY) !== 'false'; } catch (e) { return true; }
  }
  
  function alertAbout(reading) {
    if (connectedDevice && connectedDevice.id !== alertsFor) {
      alertsFor = connectedDevice.id;
      airAlerts.reset();
    }
    const alert = airAlerts.check(reading);
    if (!alert || !alertsOn()) return;
    const name = connectedDevice ? deviceLabel(connectedDevice.id, connectedDevice.name) : 'Odak';
    window.api.notify({ title: alert.title, body: `${name}: ${alert.body}` });
  }
  
  // ─── Bird (modules/bird.js) ─────────────────────────────────────────────────
  const birdView = new BirdView(byId('today-bird'));
  const BIRD_EVERY_MS = 60 * 1000;
  let birdReadAt = 0;
  let birdUnknownSeq = -1;          // the connection whose firmware has no $PET
  
  /** Read the bird of the connected Odak, unless it is busy or was just read. */
  async function readBird(seq, { connecting = false } = {}) {
    if (!isConnected || seq !== connectionSeq || quietPet || seq === birdUnknownSeq) return;
    if (!connecting && (!connectTasksDone || Date.now() - birdReadAt < BIRD_EVERY_MS)) return;
    if (historySync || fw.busy || firmwareUpdating || calibrationJobs || reportBusy) return;
    quietPet = true;
    const lines = [];
    const listen = (line) => { if (isPetLine(line)) lines.push(line); };
    lineListeners.add(listen);
    try {
      // Odak answers when its measurement and screen update are done
      const end = await request('$PET', endsPet, 45000);
      if (end === null || seq !== connectionSeq) return;
      birdReadAt = Date.now();
      if (!isPetLine(end)) birdUnknownSeq = seq;
      birdView.show(parsePet(lines));
    } finally {
      lineListeners.delete(listen);
      quietPet = false;
    }
  }
  
  // ─── Support report ─────────────────────────────────────────────────────────
  // A text file for Mountain Labs, in English. The app never sends it: the user does.
  const REPORT_COMMANDS = ['$PRINT_VERSION', '$GET_SPECS', '$GET_MODEL', '$GET_TIME', '$DATA_STATUS', '$CAL_PRINT', '$PET', '$DIAG'];
  let reportBusy = false;
  
  async function saveSupportReport() {
    if (reportBusy) return;
    const button = byId('support-save');
    const status = byId('support-status');
    const say = (text, kind = 'muted') => { status.className = `small-text ${kind}`; status.textContent = text; };
    reportBusy = true;
    button.disabled = true;
    try {
      say(isConnected ? t('Reading Odak. This can take a minute or two…') : '');
      const result = await window.api.saveSupportReport(await buildSupportReport());
      if (result.success) say(t('Saved to {file}', { file: result.filePath }), 'success');
      else say(result.canceled ? '' : t('Could not save the report: {error}', { error: result.error }), 'danger');
    } finally {
      reportBusy = false;
      button.disabled = false;
    }
  }
  
  async function buildSupportReport() {
    const port = knownPorts.find((p) => p.path === lastConnectedPort);
    const out = [
      'Mountain Labs support report',
      `Created   ${new Date().toISOString()} (UTC offset ${-new Date().getTimezoneOffset()} min)`,
      `App       ${appInfo.version || '?'}${appInfo.fromStore ? ' (store)' : ''}, language ${lang}`,
      `Computer  ${appInfo.system || platform}`,
      `USB       ${knownPorts.map((p) => `${p.path.split('/').pop()} ${p.vendorId || '-'}:${p.productId || '-'}`).join(', ') || 'no serial ports'}`,
    ];
    if (!isConnected) return `${[...out, 'Odak      not connected'].join('\n')}\n`;
    
    out.push(`Odak      connected, serial number ${port?.serialNumber || '-'}`);
    if (lastReading) out.push('', `== Last reading, ${lastReading.at.toISOString()}`, lastReading.line);
    const seq = connectionSeq;
    await connectTasks;                                     // not in between the app's own questions
    if (historySync) await historySync.catch(() => {});
    await calibrationTask;
    while (quietPet) await new Promise((resolve) => setTimeout(resolve, 200));
    const settings = seq === connectionSeq ? await collectLines('$GET_SETTINGS', DEVICE_READY_TIMEOUT_MS) : [];
    out.push('', '== $GET_SETTINGS', ...(settings.length ? settings : ['no answer']));
    for (const command of settings.length ? REPORT_COMMANDS : []) {
      if (seq !== connectionSeq) { out.push('', 'Odak was disconnected here'); break; }
      const lines = await collectLines(command);
      out.push('', `== ${command}`, ...(lines.length ? lines : ['no answer']));
    }
    return `${out.join('\n')}\n`;
  }
  
  // Data Logging Functions
  async function selectLogFile() {
    try {
      const result = await window.api.selectLogFile();
      
      if (result.success) {
        logFilePath.textContent = result.filePath;
        loggedLines = 0;
        logCount.textContent = '';
      }
    } catch (error) {
      displayError({ message: t('File selection error'), details: error.message });
    }
  }
  
  async function toggleLogging() {
    try {
      const isEnabled = loggingToggle.checked;
      
      if (isEnabled && !logFilePath.textContent) {
        await selectLogFile();
        if (!logFilePath.textContent) {
          loggingToggle.checked = false;
          return;
        }
      }
      
      const result = await window.api.toggleLogging(isEnabled);
      
      if (!result.success) {
        displayError({ message: t('Failed to toggle logging') });
        loggingToggle.checked = !isEnabled;
      }
    } catch (error) {
      displayError({ message: t('Logging error'), details: error.message });
      loggingToggle.checked = false;
    }
  }
  
  // ─── New versions of the app ────────────────────────────────────────────────
  let appUpdateDismissed = null;    // the version answered "Not now" (until the app restarts)
  
  /** Show a line at the top when GitHub has a newer version. `asked`: the user clicked "Check for updates". */
  async function checkAppUpdate({ asked = false } = {}) {
    if (appInfo.fromStore || !appInfo.version) return;
    const answer = byId('settings-check-result');
    if (asked) answer.textContent = t('Checking for updates…');
    const result = await window.api.appVersions();
    if (!result.success) {
      if (asked) answer.textContent = t('Could not check for updates: {error}', { error: result.error });
      return;
    }
    const newest = result.versions.reduce((a, b) => (!a || compareVersions(b.version, a.version) > 0 ? b : a), null);
    const newer = !!newest && compareVersions(newest.version, appInfo.version) > 0;
    if (asked) answer.textContent = newer ? t('Version {version} is available.', { version: newest.version }) : t('You have the latest version.');
    if (asked) appUpdateDismissed = null;
    const banner = byId('app-update');
    banner.classList.toggle('d-none', !newer || appUpdateDismissed === newest.version);
    if (!newer) return;
    banner.dataset.version = newest.version;
    byId('app-update-text').textContent = t('Mountain Labs {version} is available. You have {installed}.', { version: newest.version, installed: appInfo.version });
    byId('app-update-link').href = newest.url;
  }
  
  // ─── Firmware updates ───────────────────────────────────────────────────────
  // The app reads the firmware version ($PRINT_VERSION, "v2.9"): firmware 1.x runs on the original
  // board (v1), 2.x on the new board (v2). It compares that with the firmware list, offers the
  // update, downloads the right file for the board and flashes it. The install button stays off until
  // the version has been read. When it can't be read, the user reads it on Odak's start-up screen and
  // picks the board.
  
  function compareVersions(a, b) {
    const pa = String(a).split('.').map(Number);
    const pb = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  }
  
  /** Release notes in the interface language when the firmware list has them (notes_tr). */
  function releaseNotes(entry) {
    return (lang === 'tr' && entry.notesTr) || (lang === 'de' && entry.notesDe) || entry.notes || '';
  }
  
  function chosenBoard() {
    const v = byId('fw-board-select').value;
    return v || null;
  }
  
  /**
   * The entry of the firmware list for this Odak: its board and model ('v1', 'v2', 'v2-lite'), read
   * from the device. Only when the device can't say it, the one the user picked for it. Never a board
   * remembered from before: it may have been another Odak. null while the model is not known: the
   * firmware for one model must not go on the other.
   */
  function targetBoard() {
    if (fw.readState === 'checking') return null;
    if (isLite(fw.model)) return firmwareChannel(fw.board || LITE_BOARD, fw.model);
    if (fw.board && fw.model) return firmwareChannel(fw.board, fw.model);
    if (fw.board) return modelUntold() && fw.logRead && chosenBoard()?.startsWith(fw.board) ? chosenBoard() : null;
    return chosenBoard();
  }
  
  /**
   * Called with the $PRINT_VERSION reply (null = no reply), or with a state: 'checking' (being read,
   * or restarting after an update) or 'none' (not connected). Both forget the last device.
   */
  function setDeviceFirmware(reply, state, model = null) {
    fw.model = state ? null : model;
    fw.modelAsked = false;
    fw.modelTries = 0;
    if (state) {
      fw.logRead = false;
      readingModel = null;
      fw.version = null;
      fw.board = null;
      fw.readState = state;
      byId('fw-board-select').value = '';
    } else if (reply && /^v\d+\.\d+/.test(reply)) {
      fw.version = reply.slice(1).trim();
      fw.board = `v${fw.version.split('.')[0]}`;
      fw.readState = 'ok';
    } else {
      fw.version = null;
      fw.board = null;
      fw.readState = reply === null ? 'no-reply' : 'unknown';
    }
    renderDeviceSettings();   // the languages on offer depend on the version
    renderCalibrationButtons();   // and the calibration values on the model
    renderFirmware();
  }
  
  async function loadFirmwareList() {
    if (fw.loading) return;
    fw.loading = true;
    renderFirmware();
    const result = await window.api.getFirmwareManifest();
    fw.loading = false;
    fw.boards = result.success ? result.boards : null;
    fw.listError = result.success ? null : result.error;
    renderFirmware();
  }
  
  function setFirmwareState(icon, text, kind) {
    const state = byId('fw-state');
    state.className = `fw-state ${kind || ''}`;
    state.querySelector('i').className = `bi ${icon}`;
    byId('fw-state-text').textContent = text;
    const badge = byId('fw-badge');
    badge.className = `pill ${kind === 'ok' ? 'good' : kind === 'update' ? 'mid' : kind === 'warn' ? 'high' : 'info'}`;
    badge.textContent = kind === 'ok' ? t('Up to date') : kind === 'update' ? t('Update available') : kind === 'warn' ? t('Check') : '';
  }
  
  /** Redraw the Firmware tab from what we know. Returns the update on offer, if any. */
  function renderFirmware() {
    const board = targetBoard();
    const entry = board && fw.boards ? fw.boards[board] : null;
    const lite = isLite(channelModel(board));
    const boardName = (b) => (isLite(channelModel(b)) ? modelName(LITE) : b === 'v1' || b === 'v2' ? `${b}.x` : b);
  
    // Your Odak
    if (!isConnected && fw.readState === 'none') {
      byId('fw-board').textContent = board ? boardName(board) : t('Not connected');
      byId('fw-installed').textContent = t('Connect Odak to check its firmware');
    } else if (fw.readState === 'checking') {
      byId('fw-board').textContent = t('Checking…');
      byId('fw-installed').textContent = t('Reading the firmware version');
    } else if (fw.readState === 'ok') {
      byId('fw-board').textContent = boardName(board || fw.board);
      byId('fw-installed').textContent = t('Firmware v{version}', { version: fw.version });
    } else {
      byId('fw-board').textContent = board ? boardName(board) : t('Unknown board');
      byId('fw-installed').textContent = t('Version could not be read');
    }
  
    // Latest firmware
    byId('fw-latest').textContent = entry ? `v${entry.version}` : '—';
    byId('fw-latest-date').textContent = entry && entry.date ? t('Released {date}', { date: entry.date }) : (board && fw.boards && !entry ? t('None published for {board}', { board: boardName(board) }) : '');
    const notes = byId('fw-notes');
    const notesText = entry ? releaseNotes(entry) : '';
    notes.classList.toggle('d-none', !notesText);
    notes.textContent = notesText;
  
    // Ask for the board when the device can't tell us. That the archive knows a normal Odak does not
    // tell its board (v1 or v2); an Odak Lite has only one.
    const untold = modelUntold();
    const needBoard = (untold && fw.logRead) || !isLite(fw.model) && (fw.readState === 'unknown' || fw.readState === 'no-reply' || (!isConnected && fw.readState === 'none'));
    byId('fw-unknown').classList.toggle('d-none', !needBoard);
    byId('fw-unknown-steps').classList.toggle('d-none', untold);   // its version is known: no need to look it up
    byId('fw-board-select').querySelector('[value="v1"]').hidden = untold;
    byId('fw-board-select').querySelector('[value="v2-lite"]').hidden = fw.model === STANDARD;
    byId('fw-unknown-why').textContent = untold
      ? t('This firmware does not say whether it is an Odak or an Odak Lite, and its dust values do not show it yet.')
      : fw.readState === 'unknown'
      ? t('This Odak runs firmware that is too old to report its version.')
      : fw.readState === 'no-reply'
        ? t('Odak did not answer when asked for its version.')
        : t('Odak is not connected. If it does not connect any more, you can still reinstall its firmware.');
  
    // State and the install button
    const install = byId('fw-install');
    const note = byId('fw-install-note');
    let offer = null;
    install.className = 'btn-ml primary';
    if (fw.busy) {
      install.disabled = true;
      return null;
    }
    if (fw.listError) {
      setFirmwareState('bi-wifi-off', t('Could not get the firmware list: {error}', { error: fw.listError }), 'warn');
      install.disabled = true;
      byId('fw-install-text').textContent = t('Install update');
      note.textContent = t('Check your internet connection and click "Check for updates".');
      return null;
    }
    if (!fw.boards) {
      setFirmwareState('bi-hourglass', fw.loading ? t('Checking for updates…') : t('Click "Check for updates"'), '');
      install.disabled = true;
      note.textContent = '';
      return null;
    }
    if (!board && untold && !fw.logRead) {
      setFirmwareState('bi-hourglass', t('Checking…'), '');
      install.disabled = true;
      byId('fw-install-text').textContent = t('Install update');
      note.textContent = '';
      return null;
    }
    if (!board && fw.readState === 'ok' && !untold) {
      setFirmwareState('bi-question-circle', t('Odak did not say which model it is. Unplug it and plug it in again.'), 'warn');
      install.disabled = true;
      byId('fw-install-text').textContent = t('Install update');
      note.textContent = '';
      return null;
    }
    if (!board) {
      setFirmwareState('bi-question-circle', isConnected && fw.readState !== 'checking' ? t('Choose your board below') : t('Waiting for the device'), '');
      install.disabled = true;
      byId('fw-install-text').textContent = t('Install update');
      note.textContent = '';
      return null;
    }
    if (!entry) {
      setFirmwareState('bi-dash-circle', lite ? t('No firmware published for the Odak Lite yet') : t('No firmware published for board {board} yet', { board: boardName(board) }), '');
      install.disabled = true;
      note.textContent = '';
      return null;
    }
    if (fw.readState === 'ok') {
      // "v2.9" counts as 2.9.0, so the July 2.9 release is offered 2.9.5. Firmware must report its
      // full version from 2.9.5 on, or a device that has it would be offered it again.
      const diff = compareVersions(entry.version, fw.version);
      if (diff > 0) {
        setFirmwareState('bi-arrow-up-circle-fill', t('Update available: v{from} → v{to}', { from: fw.version, to: entry.version }), 'update');
        byId('fw-install-text').textContent = t('Install v{version}', { version: entry.version });
        note.textContent = '';
        offer = entry;
      } else if (diff < 0) {
        // Newer than the published one (a test version, or a new model shipped with it): the
        // published one may not know this Odak, for example an Odak Lite before 2.9.33
        setFirmwareState('bi-check-circle-fill', t('Your Odak has a newer version (v{version})', { version: fw.version }), 'ok');
        install.disabled = true;
        install.className = 'btn-ml';
        byId('fw-install-text').textContent = t('Install update');
        note.textContent = '';
        return null;
      } else {
        setFirmwareState('bi-check-circle-fill', t('Up to date (v{version})', { version: fw.version }), 'ok');
        install.className = 'btn-ml';
        byId('fw-install-text').textContent = t('Reinstall v{version}', { version: entry.version });
        note.textContent = t('Only needed if Odak misbehaves.');
      }
    } else {
      setFirmwareState('bi-info-circle', lite ? t('Ready to install v{version} on your Odak Lite', { version: entry.version }) : t('Ready to install v{version} for board {board}', { version: entry.version, board: boardName(board) }), 'update');
      byId('fw-install-text').textContent = t('Install v{version}', { version: entry.version });
      note.textContent = isConnected ? '' : t('Connect Odak first so the app can restart it into update mode. Only if it no longer connects: hold BOOTSEL while plugging it in.');
    }
    install.disabled = false;
    return offer;
  }
  
  /** After connecting: fetch the list and offer a newer firmware once per session. */
  async function checkFirmwareAfterConnect(seq) {
    if (!fw.boards) await loadFirmwareList();
    if (seq !== connectionSeq || fw.busy) return;
    const offer = renderFirmware();
    const key = offer ? `${targetBoard()}-${offer.version}` : null;
    if (!offer || fw.offered.has(key)) return;
    fw.offered.add(key);
    await deviceIdentified;   // not on top of the question about the device's name
    await nameDialogs;        // or about its enclosure
    if (seq !== connectionSeq) { fw.offered.delete(key); return; }
    byId('fw-modal-text').textContent = t(isLite(fw.model)
      ? 'Odak Lite firmware v{version} is available. You have v{installed}. Update now?'
      : fw.board === 'v1'
      ? 'Odak firmware v{version} is available for your original (v1) board. You have v{installed}. Update now?'
      : 'Odak firmware v{version} is available for your v2 board. You have v{installed}. Update now?', { version: offer.version, installed: fw.version });
    byId('fw-modal-notes').textContent = releaseNotes(offer);
    bootstrap.Modal.getOrCreateInstance(byId('fw-modal')).show();
  }
  
  /**
   * Firmware that does not know the Odak Lite, for an Odak whose model nothing has told: only a yes to
   * "does its dust value change?" installs it. Resolves to true when it may be installed.
   */
  function notForLite(version) {
    const known = version && compareVersions(version, FINDS_MODEL_SINCE) >= 0;
    if (known || fw.model || fw.board === 'v1' || (isConnected && dustSeen())) return Promise.resolve(true);
    return new Promise((resolve) => {
      const el = byId('dust-modal');
      let answer = false;
      byId('dust-yes').onclick = () => { answer = true; };
      el.addEventListener('hidden.bs.modal', () => {
        const info = document.createElement('div');
        info.className = 'alert alert-info';
        info.textContent = t('Nothing was installed. If the dust value never changes, choose Odak Lite in the list.');
        updateStatus.replaceChildren(...(answer ? [] : [info]));
        resolve(answer);
      }, { once: true });
      bootstrap.Modal.getOrCreateInstance(el).show();
    });
  }
  
  /** Download the latest firmware for the board and flash it. */
  async function installLatestFirmware() {
    const board = targetBoard();
    const entry = board && fw.boards ? fw.boards[board] : null;
    if (!entry || fw.busy) return;
    if (fw.version && compareVersions(entry.version, fw.version) < 0) return;   // never an older one
    if (board === LITE_BOARD && !(await notForLite(entry.version))) return;
    if (fw.busy) return;
    fw.busy = true;
    renderFirmware();
    // Copy what Odak has not handed over yet before the flash restarts it
    if (isConnected) await syncNow({ quiet: true });
    updateProgressContainer.classList.remove('d-none');
    updateProgressContainer.classList.remove('danger');
    updateProgress.style.width = '0%';
    updateStatus.innerHTML = `<div class="alert alert-info">${t('Downloading firmware v{version}…', { version: entry.version })}</div>`;
    const stop = window.api.onFirmwareDownloadProgress(({ received, total }) => {
      if (total) updateProgress.style.width = `${Math.round((received / total) * 40)}%`;
    });
    let file = null;
    try {
      const result = await window.api.downloadFirmware(board);
      if (!result.success) {
                updateProgressContainer.classList.add('danger');
        updateProgress.style.width = '100%';
        updateStatus.innerHTML = '';
        const alert = document.createElement('div');
        alert.className = 'alert alert-danger';
        alert.textContent = t('Download failed: {error}', { error: result.error });
        updateStatus.appendChild(alert);
        return;
      }
      file = result.path;
    } finally {
      stop();
      if (!file) { fw.busy = false; renderFirmware(); }
    }
    await flashFirmware(file, `v${entry.version}`);
    fw.busy = false;
    renderFirmware();
  }
  
  // Advanced: a firmware file picked by hand
  async function selectFirmwareFile() {
    try {
      const result = await window.api.selectFirmwareFile();
      
      if (result.success) {
        selectedFirmwarePath = result.filePath;
        firmwareFileInput.value = selectedFirmwarePath;
        updateFirmwareBtn.disabled = false;
      }
    } catch (error) {
      displayError({ message: t('File selection error'), details: error.message });
    }
  }
  
  /**
   * Is this file for the connected Odak, or for the one chosen in the list when the device does not say
   * what it is? Firmware from 2.9.34 on carries a mark with its board and model. A file without one is
   * older: it does not run on an Odak Lite, and only the user can tell which board it is for.
   */
  async function fileFits(path) {
    const file = await window.api.inspectFirmwareFile(path);
    if (!file.success) {
      displayError({ message: t('File selection error'), details: file.error });
      return false;
    }
    const { mark } = file;
    const channel = targetBoard();
    const chosen = !!channel && !isLite(fw.model) && !(fw.board && fw.model);   // by the user, in the list
    const board = fw.board || (channel ? channel.replace(/-lite$/, '') : null);
    const model = fw.model || (channel ? channelModel(channel) : null);
    const wrong = mark
      ? (!!board && mark.board !== board) || (!!model && mark.model !== model)
      : isLite(model);
    if (!wrong) return mark ? true : notForLite(null);
    const name = (b, m) => (isLite(m) ? modelName(LITE) : `Odak ${b}.x`);
    const why = mark
      ? t(chosen ? 'The file is for {file}; you chose {device} in the list.' : 'The file is for {file}; {device} is connected.', { file: `${name(mark.board, mark.model)} (v${mark.version})`, device: name(board, model) })
      : t('The file does not say that it is for the Odak Lite.');
    displayError({ message: `${t(chosen ? 'This file is not for the Odak you chose, so it was not installed.' : 'This file is not for the connected Odak, so it was not installed.')} ${why}` });
    return false;
  }
  
  async function updateFirmware() {
    if (!selectedFirmwarePath || fw.busy) return;
    if (!(await fileFits(selectedFirmwarePath)) || fw.busy) return;
    fw.busy = true;
    renderFirmware();
    await flashFirmware(selectedFirmwarePath, t('the selected file'));
    fw.busy = false;
    renderFirmware();
  }
  
  /** Put a .uf2 file on Odak; the device restarts and the app reconnects. */
  async function flashFirmware(firmwarePath, label) {
    // The flasher closes the port; reconnect to the device once it is back
    const wasConnected = isConnected;
    if (wasConnected) {
      updateProgressContainer.classList.remove('d-none', 'danger');
      updateProgress.style.width = '40%';
      updateStatus.innerHTML = `<div class="alert alert-info">${t('Backing up the calibration…')}</div>`;
    }
    if (!(await protectCalibration().catch(() => false))) {
      updateProgressContainer.classList.add('d-none');
      updateStatus.innerHTML = `<div class="alert alert-info">${t('Update stopped. Nothing was changed on Odak.')}</div>`;
      return;
    }
    firmwareUpdating = true;
    stopReconnectWait();
    
    try {
      updateFirmwareBtn.disabled = true;
      updateProgressContainer.classList.remove('danger');
      updateProgressContainer.classList.remove('d-none');
      updateProgress.style.width = '40%';
      updateStatus.innerHTML = `<div class="alert alert-info">${t('Installing {label}…', { label })}</div>`;
      
      // Move the bar along while the device restarts and takes the file
      let progress = 40;
      const progressInterval = setInterval(() => {
        progress += 3;
        if (progress > 95) {
          clearInterval(progressInterval);
        } else {
          updateProgress.style.width = `${progress}%`;
        }
      }, 500);
      
      const result = await window.api.updateFirmware({ firmwarePath });
      
      clearInterval(progressInterval);
      
      if (result.success) {
        updateProgress.style.width = '100%';
                        updateStatus.innerHTML = wasConnected
          ? `<div class="alert alert-success">${t('Installed {label}. Odak is restarting; the app reconnects by itself.', { label })}</div>`
          : `<div class="alert alert-success">${t('Installed {label}.', { label })}</div>`;
        // The version is a new one now: nothing to install until Odak is back and has reported it
        setDeviceFirmware(null, 'checking');
        setTimeout(() => { if (!isConnected && !firmwareUpdating && fw.readState === 'checking') setDeviceFirmware(null, 'none'); }, RESTART_MS);
      } else {
        updateProgress.style.width = '100%';
                updateProgressContainer.classList.add('danger');
        updateStatus.innerHTML = '';
        const alert = document.createElement('div');
        alert.className = 'alert alert-danger fw-error';
        alert.textContent = t('Firmware update failed: {error}', { error: result.error });
        updateStatus.appendChild(alert);
      }
    } catch (error) {
      updateProgress.style.width = '100%';
            updateProgressContainer.classList.add('danger');
      updateStatus.innerHTML = `<div class="alert alert-danger">${t('Error: {message}', { message: error.message })}</div>`;
      displayError({ message: t('Firmware update error'), details: error.message });
    } finally {
      updateFirmwareBtn.disabled = !selectedFirmwarePath;
      firmwareUpdating = false;
      if (wasConnected && !isConnected) startReconnectWait();
    }
  }
  
  // Progress lines from the flasher. The main process translates them and tags each with its stage
  // ('reset' | 'wait' | 'copy' | 'done' | 'error'); untagged lines (script output) just go to the console.
  function updateFirmwareProgress(data) {
    if (!data || !data.message) return;
    const line = data.message.trim();
    if (!line) return;
    const show = (kind) => {
      updateStatus.innerHTML = '';
      const alert = document.createElement('div');
      alert.className = `alert alert-${kind}`;
      alert.textContent = line;
      updateStatus.appendChild(alert);
    };
    switch (data.stage) {
      case 'reset':
        show('info');
        updateProgress.style.width = '10%';
        break;
      case 'wait':
        show('info');
        updateProgress.style.width = '30%';
        break;
      case 'copy':
        show('info');
        updateProgress.style.width = '70%';
        break;
      case 'done':
        show('success');
        updateProgress.style.width = '100%';
                break;
      case 'error':
        show('danger');
                updateProgressContainer.classList.add('danger');
        break;
      default:
        if (line === '.') {
          // Dots while waiting: grow the message up to three, then start over
          const alert = updateStatus.querySelector('.alert');
          if (alert) alert.textContent = alert.textContent.endsWith('...') ? alert.textContent.replace(/\.\.\.$/, '.') : `${alert.textContent}.`;
        } else {
          addToCliOutput(line);
        }
    }
  }
  
  // Chart Functions
  // Exports the console output to a file
  async function exportConsoleOutput() {
    try {
      const consoleContent = Array.from(cliOutput.children)
        .map(line => line.textContent)
        .join('\n');
      const header = `${t('Odak console export - {time}', { time: new Date().toLocaleString(locale) })}\n${'='.repeat(50)}\n\n`;
      const result = await window.api.exportConsoleOutput(header + consoleContent);
      if (result.success) {
        addToCliOutput(t('Console content exported to: {file}', { file: result.filePath }), 'cli-info');
      } else if (!result.canceled) {
        displayError({ message: t('Failed to export console content'), details: result.error });
      }
    } catch (error) {
      displayError({ message: t('Export error'), details: error.message });
    }
  }
  
  function clearCliOutput() {
    cliOutput.innerHTML = '';
    addToCliOutput(t('Console cleared'), 'cli-info');
  }
  
  // Error handling: a short note at the top of the page, the details in the console
  let errorTimer = null;
  function displayError(error) {
    console.error(error);
    errorMessage.textContent = error.message || t('An error occurred');
    clearTimeout(errorTimer);
    errorTimer = setTimeout(() => { errorMessage.textContent = ''; }, 6000);
    if (error.details) {
      addToCliOutput(t('Error: {message}', { message: `${error.message} - ${error.details}` }), 'cli-error');
    } else {
      addToCliOutput(t('Error: {message}', { message: error.message }), 'cli-error');
    }
  }
  
  // ─── First start: language, archive folder, name ────────────────────────────
  function runSetup() {
    return new Promise((resolve) => {
      const setup = byId('setup');
      const dir = (appInfo.suggestedDirs && appInfo.suggestedDirs[lang]) || appInfo.archiveDir || '';
      for (const button of document.querySelectorAll('#setup-langs [data-lang]')) {
        const on = button.dataset.lang === lang;
        button.classList.toggle('on', on);
        button.setAttribute('aria-pressed', String(on));
        button.addEventListener('click', () => {
          if (button.dataset.lang === lang) return;
          try { localStorage.setItem(USER_NAME_KEY, byId('setup-name').value.trim()); } catch (e) { /* ignore */ }
          changeLanguage(button.dataset.lang);
        });
      }
      byId('setup-suggested-title').textContent = t('Suggested: {folder}', { folder: dir.split(/[\\/]/).pop() });
      byId('setup-suggested-body').textContent = dir;
      byId('setup-other-body').textContent = t('For example a synced folder, an external disk or a network drive.');
      byId('setup-tray-row').classList.toggle('d-none', platform !== 'win');
      byId('setup-tray').checked = appInfo.closeToTray !== false;
      byId('setup-name').value = userName() || '';
      byId('setup-note').textContent = t('Measurements never leave this computer. You can move the archive later on the Archive page.');
      setup.classList.remove('d-none');
      
      const error = byId('setup-error');
      const finish = async () => {
        try { localStorage.setItem(USER_NAME_KEY, byId('setup-name').value.trim()); } catch (e) { /* ignore */ }
        const changes = { setupDone: true };
        if (platform === 'win') changes.closeToTray = byId('setup-tray').checked;
        await window.api.setSettings(changes);
        appInfo = { ...appInfo, ...(await window.api.appInfo()) };
        setup.classList.add('d-none');
        resolve();
      };
      byId('setup-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        error.classList.add('d-none');
        const choice = document.querySelector('input[name="setup-loc"]:checked')?.value || 'suggested';
        const continueBtn = byId('setup-continue');
        continueBtn.disabled = true;
        try {
          const result = await window.api.setupArchive({ choice, lang });
          if (!result.success) {
            if (!result.canceled) {
              error.textContent = t('Could not use that folder: {error}', { error: result.error });
              error.classList.remove('d-none');
            }
            return;
          }
          await finish();
        } finally {
          continueBtn.disabled = false;
        }
      });
      byId('setup-skip').addEventListener('click', async () => {
        await window.api.setupArchive({ choice: 'skip', lang });
        await finish();
      });
      byId('setup-continue').focus();
    });
  }
  
  // ─── Start ──────────────────────────────────────────────────────────────────
  setupEventListeners();
  setupApiCommunication();
  renderScheduleVisuals();
  showPage('today');
  startUp();
  
  /** Splash while the archive opens, the first-start questions once, then connect to Odak. */
  async function startUp() {
    const splash = byId('splash');
    const name = userName();
    if (name) byId('splash-greeting').textContent = t('Hello, {name}', { name });
    try {
      appInfo = { ...appInfo, ...(await window.api.appInfo()) };
    } catch (e) { /* keep defaults */ }
    const note = appInfo.mas ? byId('fw-note-mas') : platform === 'mac' ? byId('fw-note-mac') : null;
    if (note) {
      byId('fw-platform-note').append(note.content.cloneNode(true));
      translatePage(byId('fw-platform-note'));
    }
    await Promise.all([
      openArchive().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 1200)),
    ]);
    splash.classList.add('done');
    setTimeout(() => splash.remove(), 500);
    if (!appInfo.setupDone) {
      await runSetup();
      await openArchive().catch(() => {});
    }
    appReady = true;
    checkAppUpdate();
    setInterval(checkAppUpdate, 24 * 60 * 60 * 1000);
    refreshPorts();   // the list sent at start-up can arrive before this page listens; this also auto-connects
  }
  
  /** Show the device looked at last time (or the most recent one), and check it for damage. */
  async function openArchive() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(VIEWED_KEY) || 'null'); } catch (e) { /* ignore */ }
    await loadDeviceHistory();
    if (saved !== null && saved !== viewedDevice && deviceById(saved)?.count) {
      viewedByUser = true;
      await loadDeviceHistory(saved);
    }
    if (viewedDevice !== null && historyInfo) verifyArchive(viewedDevice);
  }
});

/** Chart.js look shared by Today and Analyses. */
function setupChartDefaults() {
  Chart.defaults.locale = locale;
  Chart.defaults.font.family = "'Inter', sans-serif";
  Chart.defaults.font.size = 12;
  Chart.defaults.color = '#5F5E58';
  Chart.defaults.plugins.tooltip.backgroundColor = 'rgba(28, 28, 26, 0.88)';
  Chart.defaults.plugins.tooltip.padding = 10;
  Chart.defaults.plugins.tooltip.cornerRadius = 8;
  Chart.defaults.plugins.tooltip.titleFont = { weight: '600', size: 12 };
}
