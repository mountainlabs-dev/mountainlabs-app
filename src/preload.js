// Preload script - Secure bridge between renderer and main processes
const { contextBridge, ipcRenderer } = require('electron');

// Expose protected APIs to renderer process
contextBridge.exposeInMainWorld('api', {
  // Interface language ('en' | 'tr' | 'de') for the menus and dialogs of the main process
  setLanguage: (lang) => ipcRenderer.send('set-language', lang),

  // App setup, settings and the archive folder
  appInfo: () => ipcRenderer.invoke('app-info'),
  setSettings: (changes) => ipcRenderer.invoke('settings-set', changes),
  setupArchive: (request) => ipcRenderer.invoke('setup-archive', request),
  chooseArchive: () => ipcRenderer.invoke('archive-choose'),
  revealArchive: () => ipcRenderer.invoke('archive-reveal'),
  archiveStats: () => ipcRenderer.invoke('archive-stats'),
  verifyArchive: (device) => ipcRenderer.invoke('archive-verify', device),
  exportArchive: (meta) => ipcRenderer.invoke('archive-export', meta),
  setTrayStatus: (text) => ipcRenderer.send('tray-status', text),
  quitReady: () => ipcRenderer.send('quit-ready'),
  notify: (notification) => ipcRenderer.send('notify', notification),   // { title, body }
  appVersions: () => ipcRenderer.invoke('app-versions'),
  openGuide: () => ipcRenderer.send('open-guide'),
  saveSupportReport: (content) => ipcRenderer.invoke('support-report-save', content),
  // Menu, tray and quit: { name: 'page' | 'sync' | 'export' | 'settings' | 'quit', data }
  onAppCommand: (callback) => {
    ipcRenderer.on('app-command', (event, data) => callback(data));
    return () => ipcRenderer.removeAllListeners('app-command');
  },

  // Serial communication
  getPorts: () => ipcRenderer.on('ports-list', (event, ports) => ports),
  connectToPort: (portConfig) => ipcRenderer.invoke('connect-port', portConfig),
  disconnectPort: () => ipcRenderer.invoke('disconnect-port'),
  sendCommand: (command) => ipcRenderer.invoke('send-command', command),
  refreshPorts: () => ipcRenderer.invoke('refresh-ports'),
  
  // Data logging
  selectLogFile: () => ipcRenderer.invoke('select-log-file'),
  toggleLogging: (enabled) => ipcRenderer.invoke('toggle-logging', enabled),
  
  // CLI export
  exportConsoleOutput: (content) => ipcRenderer.invoke('export-console-output', content),
  
  // Device history (measurements stored in the device's flash)
  saveHistory: (history) => ipcRenderer.invoke('save-history', history),
  loadHistory: (device) => ipcRenderer.invoke('history-load', device),
  historySyncStart: (request) => ipcRenderer.invoke('history-sync-start', request),
  addHistory: (sync) => ipcRenderer.invoke('history-add', sync),
  exportHistory: (device) => ipcRenderer.invoke('history-export', device),
  
  // Devices, told apart by their USB serial number
  deviceSeen: (id) => ipcRenderer.invoke('device-seen', id),
  renameDevice: (id, name) => ipcRenderer.invoke('device-rename', id, name),
  setDeviceModel: (id, model) => ipcRenderer.invoke('device-model', id, model),   // 'STANDARD' | 'LITE'
  removeDevice: (id, label, count) => ipcRenderer.invoke('device-remove', id, label, count),
  openHistoryFile: () => ipcRenderer.invoke('open-history-file'),
  saveBackup: (backup) => ipcRenderer.invoke('save-backup', backup),
  
  // Calibration: the copies kept on this computer, and calibration files
  calibrations: (device) => ipcRenderer.invoke('calibration-list', device),
  saveCalibration: (entry) => ipcRenderer.invoke('calibration-save', entry),
  calibrationChecked: (device) => ipcRenderer.invoke('calibration-checked', device),
  saveCalibrationFile: (file) => ipcRenderer.invoke('calibration-file-save', file),
  openCalibrationFile: () => ipcRenderer.invoke('calibration-file-open'),
  
  // Firmware update
  selectFirmwareFile: () => ipcRenderer.invoke('select-firmware-file'),
  inspectFirmwareFile: (file) => ipcRenderer.invoke('inspect-firmware-file', file),   // { mark: { board, model, version } | null }
  updateFirmware: (options) => ipcRenderer.invoke('update-firmware', options),
  getFirmwareManifest: () => ipcRenderer.invoke('firmware-manifest'),
  downloadFirmware: (board) => ipcRenderer.invoke('firmware-download', board),
  onFirmwareDownloadProgress: (callback) => {
    ipcRenderer.on('firmware-download-progress', (event, data) => callback(data));
    return () => ipcRenderer.removeAllListeners('firmware-download-progress');
  },
  
  // Event listeners
  onPortsList: (callback) => {
    ipcRenderer.on('ports-list', (event, ports) => callback(ports));
    return () => {
      ipcRenderer.removeAllListeners('ports-list');
    };
  },
  
  onConnectionStatus: (callback) => {
    ipcRenderer.on('connection-status', (event, status) => callback(status));
    return () => {
      ipcRenderer.removeAllListeners('connection-status');
    };
  },
  
  onSerialData: (callback) => {
    ipcRenderer.on('serial-data', (event, data) => callback(data));
    return () => {
      ipcRenderer.removeAllListeners('serial-data');
    };
  },
  
  onError: (callback) => {
    ipcRenderer.on('error', (event, error) => callback(error));
    return () => {
      ipcRenderer.removeAllListeners('error');
    };
  },
  
  onFirmwareProgress: (callback) => {
    ipcRenderer.on('firmware-progress', (event, data) => callback(data));
    return () => {
      ipcRenderer.removeAllListeners('firmware-progress');
    };
  },
});

contextBridge.exposeInMainWorld('odakPlatform', {
  platform: process.platform,
  mas: !!process.mas  // Mac App Store build (sandboxed)
});