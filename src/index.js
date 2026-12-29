// Main process entry point for Mountain Labs (Odak) desktop app
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, Tray, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { SerialPort } = require('serialport');
const { ReadlineParser } = require('@serialport/parser-readline');
const { spawn } = require('child_process');
const { flashLinux } = require('./linux-flash');
const { flashMac } = require('./mac-flash');
const firmwareUpdates = require('./firmware-updates');
const appUpdates = require('./app-updates');
const historyDb = require('./history-db');
const appConfig = require('./app-config');
const i18n = require('./main-i18n');

// Handle creating/removing shortcuts on Windows when installing/uninstalling
if (require('electron-squirrel-startup')) {
  app.quit();
}

// Up to 0.6 the app was called "ODAK Air Quality Monitor" and kept its data (history cache,
// firmware downloads, settings) in a folder of that name; keep using it so nothing is lost
const legacyUserData = path.join(app.getPath('appData'), 'ODAK Air Quality Monitor');
if (fs.existsSync(legacyUserData)) {
  app.setPath('userData', legacyUserData);
}

// Linux (e.g. Pardus/Debian GNOME): Electron 36 can load GTK 4 alongside GTK 3
// and abort with "GTK 2/3 symbols detected". Force GTK 3 to avoid the crash.
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('gtk-version', '3');
}

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';

// One copy of the app: a second start shows the running one (it may be hidden in the tray)
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showMainWindow());
}

// Keep a global reference of objects
let mainWindow;
let aboutWindow = null;
let tray = null;
let trayStatus = '';
let serialConnection = null;
let parser = null;
let dataLogger = null;
let loggingEnabled = false;
let logFilePath = null;
let portRefreshInterval;
let inDataDump = false; // between DATA_BEGIN and DATA_END of a history download
let uiLang = null;        // 'en' | 'tr' | 'de' | 'ja', as chosen in the window; null until it tells us
let quitting = false;     // the user asked to quit: let the window close
let quitReady = false;    // the window finished its sync: really quit

/** The interface language: the window's choice, else the system's. */
function language() {
  return uiLang || i18n.systemLanguage(app.getLocale());
}
const tm = (text, vars) => i18n.translate(language(), text, vars);

/** Events can outlive the window: the serial port closes after it, for one. */
function sendToWindow(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, data);
}

/** Send flasher output to the window line by line, translated and tagged with its stage. */
function sendFirmwareProgress(output) {
  for (const line of String(output).split('\n')) {
    if (!line.trim()) continue;
    sendToWindow('firmware-progress', { message: tm(line.trim()), stage: i18n.progressStage(line) });
  }
}

function iconPath() {
  if (isMac) return path.join(__dirname, '../assets/icons', 'odak.icns');
  if (isWin) return path.join(__dirname, '../assets/icons', 'odak.ico');
  return path.join(__dirname, '../assets/icons', 'odak.png');
}

// Create the main window. It is hidden rather than closed (macOS: ✕; Windows: ✕ with the tray
// option on), so the page keeps running and keeps the archive in sync while Odak is plugged in.
const createWindow = ({ hidden = false } = {}) => {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    show: false,                // shown once the page's splash is ready, without a white flash
    backgroundColor: '#2c5944',
    title: 'Mountain Labs',
    // macOS: the system's own window buttons in their usual place over the sidebar, like Finder or Notes
    ...(isMac ? { titleBarStyle: 'hiddenInset' } : {}),
    ...(isWin ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#ECEAE4', symbolColor: '#1C1C1A', height: 36 } } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,   // keep syncing while the window is hidden
    },
    icon: iconPath()
  });

  if (!hidden) mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('close', (event) => {
    if (quitting || !keepRunningOnClose()) return;
    event.preventDefault();
    hideMainWindow();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  for (const name of ['show', 'hide']) mainWindow.on(name, () => createMenu());
  openNewWindowsExternally(mainWindow);
  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  // Developer items only in development (see createMenu)
  if (!app.isPackaged) {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) mainWindow.webContents.toggleDevTools();
      if (input.key === 'F5') mainWindow.webContents.reload();
    });
  }

  // Start port list refresh interval
  startPortRefresh();
};

/** macOS always keeps running (Window › Mountain Labs ⌘0 or the Dock brings it back); Windows if the tray is on. */
function keepRunningOnClose() {
  if (isMac) return true;
  if (isWin) return appConfig.get('closeToTray');
  return false;
}

function hideMainWindow() {
  if (!mainWindow) return;
  if (mainWindow.isFullScreen()) {
    // A hidden full-screen window leaves a black space behind; leave full screen first
    mainWindow.once('leave-full-screen', () => mainWindow.hide());
    mainWindow.setFullScreen(false);
  } else {
    mainWindow.hide();
  }
  if (isWin && !appConfig.get('trayHintShown') && Notification.isSupported()) {
    new Notification({
      title: tm('Still running in the background'),
      body: tm('The archive keeps syncing while Odak is plugged in. To quit, right-click the icon in the notification area › Quit.'),
      icon: iconPath(),
    }).show();
    appConfig.save({ trayHintShown: true });
  }
}

function showMainWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// Open links in the user's browser instead of inside the app (https only)
function openNewWindowsExternally(window) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function openLinksExternally(window) {
  openNewWindowsExternally(window);
  window.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    if (url.startsWith('https://')) shell.openExternal(url);
  });
}

function showAboutWindow() {
  if (aboutWindow) {
    aboutWindow.focus();
    return;
  }

  aboutWindow = new BrowserWindow({
    width: 560,
    height: 680,
    resizable: false,
    minimizable: false,
    maximizable: false,
    parent: mainWindow && mainWindow.isVisible() ? mainWindow : undefined,
    modal: !isMac && !!mainWindow && mainWindow.isVisible(),
    title: tm('About Mountain Labs'),
    icon: path.join(__dirname, '../assets/icons', 'odak.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  aboutWindow.removeMenu();
  openLinksExternally(aboutWindow);
  aboutWindow.loadFile(path.join(__dirname, 'about.html'), { query: { version: app.getVersion(), lang: language() } });
  aboutWindow.on('closed', () => {
    aboutWindow = null;
  });
}

// The user guide in the app's language. The website redirects these addresses to the current guide,
// so a new edition needs no new app. The Japanese one ends in "jp".
const GUIDE_URLS = {
  en: 'https://mountainlabs.io/odak_guide_en',
  tr: 'https://mountainlabs.io/odak_guide_tr',
  de: 'https://mountainlabs.io/odak_guide_de',
  ja: 'https://mountainlabs.io/odak_guide_jp',
};
const openGuide = () => shell.openExternal(GUIDE_URLS[language()]);
ipcMain.on('open-guide', openGuide);

/** Ask the window to do something (menu, tray); shows it first. */
function command(name, data) {
  showMainWindow();
  sendToWindow('app-command', { name, data });
}

const PAGES = ['today', 'analyses', 'plan', 'archive', 'device'];
const PAGE_LABELS = { today: 'Today', analyses: 'Analyses', plan: 'My Plan', archive: 'Archive', device: 'Device' };

// macOS has the full menu bar. Windows has none (the window has its own title bar; shortcuts are
// handled in the page). Linux keeps a plain menu.
function createMenu() {
  if (isWin) {
    Menu.setApplicationMenu(null);
    updateTray();
    return;
  }
  const mod = isMac ? 'Cmd' : 'Ctrl';
  const item = (role, label, extra = {}) => ({ role, label: tm(label), ...extra });
  const sep = { type: 'separator' };
  const visible = !!mainWindow && mainWindow.isVisible();
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { label: tm('About Mountain Labs'), click: showAboutWindow },
        sep,
        { label: tm('Settings…'), accelerator: 'Cmd+,', click: () => command('settings') },
        sep,
        item('services', 'Services'),
        sep,
        item('hide', 'Hide Mountain Labs'),
        item('hideOthers', 'Hide Others'),
        item('unhide', 'Show All'),
        sep,
        item('quit', 'Quit Mountain Labs'),
      ],
    }] : []),
    {
      label: tm('File'),
      submenu: [
        { label: tm('Export…'), accelerator: `${mod}+Shift+E`, click: () => command('export') },
        { label: tm(isMac ? 'Show Archive in Finder' : 'Show Archive Folder'), click: () => shell.openPath(appConfig.archiveDir()) },
        { label: tm('Sync from Device'), accelerator: `${mod}+R`, click: () => command('sync') },
        sep,
        ...(isMac ? [item('close', 'Close Window')] : [{ label: tm('Settings…'), accelerator: 'Ctrl+,', click: () => command('settings') }, sep, item('quit', 'Quit')]),
      ],
    },
    {
      label: tm('Edit'),
      submenu: [item('undo', 'Undo'), item('redo', 'Redo'), sep, item('cut', 'Cut'), item('copy', 'Copy'), item('paste', 'Paste'), item('selectAll', 'Select All')],
    },
    {
      label: tm('View'),
      submenu: [
        ...PAGES.map((page, i) => ({ label: tm(PAGE_LABELS[page]), accelerator: `${mod}+${i + 1}`, click: () => command('page', page) })),
        sep,
        ...(app.isPackaged ? [] : [item('reload', 'Reload', { accelerator: `${mod}+Shift+R` }), item('toggleDevTools', 'Toggle Developer Tools'), sep]),
        item('resetZoom', 'Actual Size'), item('zoomIn', 'Zoom In'), item('zoomOut', 'Zoom Out'), sep,
        item('togglefullscreen', 'Toggle Full Screen'),
      ],
    },
    {
      label: tm('Window'),
      role: 'window',
      submenu: [
        item('minimize', 'Minimize'),
        ...(isMac ? [
          item('zoom', 'Zoom'),
          sep,
          { label: 'Mountain Labs', type: 'checkbox', checked: visible, accelerator: 'Cmd+0', click: () => { showMainWindow(); createMenu(); } },
          sep,
          item('front', 'Bring All to Front'),
        ] : [item('close', 'Close')]),
      ],
    },
    {
      label: tm('Help'),
      role: 'help',
      submenu: [
        { label: tm('User Guide'), click: openGuide },
        { label: tm('Limits and Sources'), click: () => command('limits') },
        sep,
        {
          label: tm('Mountain Labs Website'),
          click: () => shell.openExternal('https://mountainlabs.io'),
        },
        sep,
        {
          label: tm('About Mountain Labs'),
          click: showAboutWindow,
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Windows: the notification area icon. Open, Sync now, the archive's state, Quit.
function updateTray() {
  if (!isWin) return;
  if (!tray) {
    tray = new Tray(iconPath());
    tray.setToolTip('Mountain Labs');
    tray.on('double-click', showMainWindow);
    tray.on('click', showMainWindow);
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: tm('Open Mountain Labs'), click: showMainWindow },
    { label: tm('Sync now'), click: () => sendToWindow('app-command', { name: 'sync' }) },
    ...(trayStatus ? [{ label: trayStatus, enabled: false }] : []),
    { type: 'separator' },
    { label: tm('Quit'), click: () => app.quit() },
  ]));
}

// The window reports its language at start-up and after the user changes it
ipcMain.on('set-language', (event, lang) => {
  if (!i18n.LANGUAGES.includes(lang)) return;
  uiLang = lang;
  createMenu();
});

// Air alerts (modules/alerts.js). A click brings the window to Today.
const shownNotifications = new Set();   // a notification that is garbage collected loses its click
ipcMain.on('notify', (event, { title, body } = {}) => {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title: String(title).slice(0, 120), body: String(body).slice(0, 240), ...(isMac ? {} : { icon: iconPath() }) });
  shownNotifications.add(notification);
  notification.on('close', () => shownNotifications.delete(notification));
  notification.on('click', () => {
    shownNotifications.delete(notification);
    command('page', 'today');
  });
  notification.show();
});

ipcMain.on('tray-status', (event, text) => {
  trayStatus = typeof text === 'string' ? text.slice(0, 80) : '';
  updateTray();
});

// Start application when ready
app.on('ready', () => {
  appConfig.startAccess();
  // npm start runs inside the stock Electron.app, so the Dock would show Electron's logo.
  // Packaged builds take the icon from odak.icns and need nothing here.
  if (isMac && !app.isPackaged && app.dock) app.dock.setIcon(path.join(__dirname, '../assets/icons', 'odak-mac.png'));
  // Started with Windows: stay in the notification area
  const hidden = isWin && process.argv.includes('--hidden') && appConfig.get('closeToTray');
  createMenu();
  createWindow({ hidden });
});

// ⌘Q / Quit: let the window finish a running sync (a few seconds at most), then close the archive
// and the serial port
app.on('before-quit', (event) => {
  quitting = true;
  if (quitReady || !mainWindow || mainWindow.isDestroyed()) return;
  event.preventDefault();
  sendToWindow('app-command', { name: 'quit' });
  setTimeout(finishQuit, 8000);
});

ipcMain.on('quit-ready', finishQuit);

function finishQuit() {
  if (quitReady) return;
  quitReady = true;
  try {
    if (serialConnection && serialConnection.isOpen) serialConnection.close();
  } catch (e) { /* closing anyway */ }
  app.quit();
}

app.on('will-quit', () => {
  historyDb.close();
  appConfig.endAccess();
});

// Quit when all windows are closed (only Linux gets here: macOS and the tray hide the window)
app.on('window-all-closed', () => {
  if (!isMac) {
    app.quit();
  }
  
  // Clean up
  if (serialConnection && serialConnection.isOpen) {
    serialConnection.close();
  }
  
  if (portRefreshInterval) {
    clearInterval(portRefreshInterval);
  }
});

app.on('activate', () => showMainWindow());

// Serial port functionality
function startPortRefresh() {
  clearInterval(portRefreshInterval);
  // Initial port list
  listSerialPorts();
  
  // Refresh less frequently (every 5 seconds) to reduce the chance 
  // of interfering with user selections
  portRefreshInterval = setInterval(listSerialPorts, 5000);
}

async function listSerialPorts() {
  try {
    const ports = await SerialPort.list();
    // Send the connection state along with the ports list
    sendToWindow('ports-list', {
      ports: ports,
      isConnected: serialConnection && serialConnection.isOpen,
      currentPort: serialConnection ? serialConnection.path : null
    });
  } catch (error) {
    console.error('Error listing ports:', error);
    sendToWindow('error', { message: tm('Failed to list serial ports'), details: error.message });
  }
}

// IPC Handlers for renderer process communication
ipcMain.handle('refresh-ports', async () => {
  try {
    await listSerialPorts();
    return { success: true };
  } catch (error) {
    console.error('Error refreshing ports:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('connect-port', async (event, portConfig) => {
  try {
    // Close any existing connection
    if (serialConnection && serialConnection.isOpen) {
      await new Promise(resolve => serialConnection.close(resolve));

      // Add a small delay after closing to ensure port is fully released
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    
    // Add a small delay before attempting to reopen
    await new Promise(resolve => setTimeout(resolve, 200));
    
    serialConnection = new SerialPort({
      path: portConfig.path,
      baudRate: 115200,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      rtscts: false,
      xon: true,
      xoff: true,
      autoOpen: false
    });
    
    parser = serialConnection.pipe(new ReadlineParser({ delimiter: '\r\n' }));
    
    // Set up event listeners
    serialConnection.on('open', () => {
      sendToWindow('connection-status', { connected: true, port: portConfig.path });
    });
    
    const connection = serialConnection;
    connection.on('close', (err) => {
      // Ignore closes of a connection that has already been replaced
      if (connection !== serialConnection) return;
      // err.disconnected is set when the device vanished (unplug, reset, firmware update)
      sendToWindow('connection-status', { connected: false, lost: !!(err && err.disconnected) });
    });
    
    serialConnection.on('error', (err) => {
      console.error('Serial port error:', err);
      const details = isLinuxPermissionError(err) ? linuxSerialPermissionMessage(portConfig.path) : err.message;
      sendToWindow('error', { message: tm('Serial port error'), details });
    });
    
    parser.on('data', (data) => {
      try {
        // Process incoming data
        sendToWindow('serial-data', data);
        
        // Log data if enabled (history downloads are saved separately, not into the live log)
        if (data.startsWith('DATA_BEGIN,')) inDataDump = true;
        if (loggingEnabled && logFilePath && !inDataDump) {
          logData(data);
        }
        if (data.startsWith('DATA_END,')) inDataDump = false;
      } catch (error) {
        console.error('Error processing data:', error);
      }
    });
    
    // Wait for the port to actually open so the renderer gets a real result
    await new Promise((resolve, reject) => {
      serialConnection.open((err) => (err ? reject(err) : resolve()));
    });

    return { success: true };
  } catch (error) {
    console.error('Connection error:', error);
    const details = isLinuxPermissionError(error) ? linuxSerialPermissionMessage(portConfig.path) : error.message;
    return { success: false, error: details };
  }
});

ipcMain.handle('disconnect-port', async () => {
  try {
    if (serialConnection && serialConnection.isOpen) {
      await new Promise(resolve => serialConnection.close(resolve));
      return { success: true };
    }
    return { success: true, message: 'Not connected' };
  } catch (error) {
    console.error('Disconnect error:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('send-command', async (event, command) => {
  try {
    if (!serialConnection || !serialConnection.isOpen) {
      return { success: false, error: tm('Not connected to device') };
    }
    
    await new Promise((resolve, reject) => {
      serialConnection.write(command + '\n', (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
    
    // Check if this is a system reset command (case-insensitive)
    const isSystemReset = command.toUpperCase().includes('SYS_RST');
    
    return { 
      success: true, 
      isSystemReset: isSystemReset,
      devicePath: serialConnection.path // Return the current port for auto-reconnect
    };
  } catch (error) {
    console.error('Command send error:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('select-log-file', async () => {
  try {
    const result = await dialog.showSaveDialog({
      filters: [
        { name: tm('JSON Files'), extensions: ['json'] },
        { name: tm('CSV Files'), extensions: ['csv'] },
      ],
      properties: ['createDirectory']
    });
    
    if (!result.canceled && result.filePath) {
      logFilePath = result.filePath;
      return { success: true, filePath: logFilePath };
    } else {
      return { success: false, canceled: true };
    }
  } catch (error) {
    console.error('File selection error:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('toggle-logging', (event, enabled) => {
  loggingEnabled = enabled;
  return { success: true, enabled: loggingEnabled };
});

ipcMain.handle('select-firmware-file', async () => {
  try {
    const result = await dialog.showOpenDialog({
      filters: [
        { name: tm('UF2 Files'), extensions: ['uf2'] }
      ],
      properties: ['openFile']
    });
    
    if (!result.canceled && result.filePaths.length > 0) {
      return { success: true, filePath: result.filePaths[0] };
    } else {
      return { success: false, canceled: true };
    }
  } catch (error) {
    console.error('Firmware file selection error:', error);
    return { success: false, error: error.message };
  }
});

// Which board and model the chosen file is for: { mark: { board, model, version } }, or mark null
ipcMain.handle('inspect-firmware-file', async (event, file) => {
  try {
    return { success: true, mark: await firmwareUpdates.inspectFirmware(file) };
  } catch (error) {
    return { success: false, error: tm(error.message) };
  }
});

// Latest firmware per board, from the firmware list (see src/firmware-updates.js)
ipcMain.handle('firmware-manifest', async () => {
  try {
    return { success: true, boards: await firmwareUpdates.getManifest() };
  } catch (error) {
    console.error('Firmware list error:', error);
    return { success: false, error: error.message };
  }
});

// Download (and verify) the latest firmware for a board; returns the file to flash
ipcMain.handle('firmware-download', async (event, board) => {
  try {
    const boards = await firmwareUpdates.getManifest();
    const entry = boards[board];
    if (!entry) return { success: false, error: tm(`No firmware is published for board ${board}.`) };
    const dir = path.join(app.getPath('userData'), 'firmware');
    const file = await firmwareUpdates.downloadFirmware(entry, dir, (received, total) => {
      sendToWindow('firmware-download-progress', { received, total });
    });
    return { success: true, path: file, version: entry.version };
  } catch (error) {
    console.error('Firmware download error:', error);
    return { success: false, error: tm(error.message) };
  }
});

ipcMain.handle('update-firmware', async (event, options) => {
  try {
    let comPort = null;
    
    // Get COM port if connected
    if (serialConnection && serialConnection.isOpen) {
      comPort = serialConnection.path;
      
      // Close connection to allow reset
      await new Promise(resolve => serialConnection.close(resolve));
    }

    if (process.platform === 'linux') {
      // Linux: the app flashes the device itself (no scripts, so it also works inside a snap)
      try {
        await flashLinux({
          portPath: comPort,
          firmwarePath: options.firmwarePath,
          progress: sendFirmwareProgress,
        });
        return { success: true };
      } catch (error) {
        const message = error.code === 'permission' ? linuxSerialPermissionMessage(comPort) : tm(error.message);
        return { success: false, error: message };
      }
    } else if (process.mas) {
      // Mac App Store: sandboxed, so no scripts; the user picks the RPI-RP2 drive to allow the copy
      try {
        await flashMac({
          portPath: comPort,
          firmwarePath: options.firmwarePath,
          progress: sendFirmwareProgress,
          chooseDrive: async (defaultPath) => {
            const result = await dialog.showOpenDialog(mainWindow, {
              title: tm('Choose the RPI-RP2 drive'),
              message: tm('Odak is in update mode. Choose the RPI-RP2 drive to install the firmware.'),
              buttonLabel: tm('Install Firmware'),
              defaultPath,
              properties: ['openDirectory'],
            });
            return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
          },
        });
        return { success: true };
      } catch (error) {
        return { success: false, error: tm(error.message) };
      }
    } else if (process.platform === 'darwin') {
      // macOS: Use the flash.sh script from the scripts folder, extracted to temp if in ASAR
      const scriptName = 'flash.sh';
      return new Promise((resolve, reject) => {
        const flashScriptAsar = path.join(__dirname, '..', 'scripts', scriptName);
        const os = require('os');
        const crypto = require('crypto');
        const tempDir = os.tmpdir();
        const tempScriptName = `flash_${crypto.randomBytes(6).toString('hex')}.sh`;
        const tempScriptPath = path.join(tempDir, tempScriptName);

        // Copy the script out of ASAR to a temp location
        try {
          fs.copyFileSync(flashScriptAsar, tempScriptPath);
          fs.chmodSync(tempScriptPath, '755');
        } catch (copyErr) {
          return reject(new Error(`Failed to extract ${scriptName}: ${copyErr.message}`));
        }

        // Port number
        const portNumber = comPort;

        // Run the flash script with the port number and firmware path as arguments
        const bash = spawn('bash', [tempScriptPath, portNumber || '', options.firmwarePath]);
        
        let stdout = '';
        let stderr = '';
        
        bash.stdout.on('data', (data) => {
          const output = data.toString();
          stdout += output;
          sendFirmwareProgress(output);
        });
        
        bash.stderr.on('data', (data) => {
          stderr += data.toString();
        });
        
        bash.on('close', (code) => {
          // Clean up temp script
          try { fs.unlinkSync(tempScriptPath); } catch (e) { /* ignore */ }
          if (code === 0) {
            resolve({ success: true, message: stdout });
          } else if (code === 11) {
            // Exit code 11: Full Disk Access permission error from flash.sh
            // Extract and show the explanatory message from stdout
            const fdaMsg = stdout.match(/=+ PERMISSION ERROR =+[\s\S]*?=+/);
            resolve({
              success: false,
              error: fdaMsg ? fdaMsg[0] : tm('macOS Full Disk Access is required.\n\nTo grant access:\n1. Open System Settings > Privacy & Security > Full Disk Access.\n2. Add and enable this app (or your Terminal if running from CLI).\n3. Restart the app and try again.')
            });
          } else if (code === 12) {
            // Exit code 12: Copy timeout
            const timeoutMsg = stdout.match(/=+ COPY (TIMEOUT|FAILED) =+[\s\S]*?=+/);
            resolve({
              success: false,
              error: timeoutMsg ? timeoutMsg[0] : tm('Copying the firmware file timed out. Please check the Odak connection and try again.')
            });
          } else {
            reject(new Error(stderr || stdout || `Process exited with code ${code}`));
          }
        });
        
        bash.on('error', (err) => {
          // Clean up temp script
          try { fs.unlinkSync(tempScriptPath); } catch (e) { /* ignore */ }
          reject(err);
        });
      });
    } else {
      // Windows: Use flash.ps1 script from scripts folder
      return new Promise((resolve, reject) => {
        // Get the path to the PowerShell script inside ASAR or unpacked
        const flashScriptAsar = path.join(__dirname, '..', 'scripts', 'flash.ps1');
        const os = require('os');
        const crypto = require('crypto');
        const tempDir = os.tmpdir();
        const tempScriptName = `flash_${crypto.randomBytes(6).toString('hex')}.ps1`;
        const tempScriptPath = path.join(tempDir, tempScriptName);

        // Make sure the firmware file exists
        if (!fs.existsSync(options.firmwarePath)) {
          throw new Error(`Firmware file not found at: ${options.firmwarePath}`);
        }

        // Copy the script out of ASAR to a temp location
        try {
          fs.copyFileSync(flashScriptAsar, tempScriptPath);
        } catch (copyErr) {
          return reject(new Error(`Failed to extract flash.ps1: ${copyErr.message}`));
        }

        // Run PowerShell script with parameters
        const ps = spawn('powershell', [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy', 'Bypass',
          '-File', tempScriptPath,
          '-ComPort', comPort || '',
          '-FirmwarePath', options.firmwarePath
        ]);
        
        let stdout = '';
        let stderr = '';
        
        ps.stdout.on('data', (data) => {
          const output = data.toString();
          stdout += output;
          sendFirmwareProgress(output);
        });
        
        ps.stderr.on('data', (data) => {
          stderr += data.toString();
        });
        
        ps.on('close', (code) => {
          // Clean up temp script
          try { fs.unlinkSync(tempScriptPath); } catch (e) { /* ignore */ }
          if (code === 0) {
            resolve({ success: true, message: stdout });
          } else {
            reject(new Error(stderr || `Process exited with code ${code}`));
          }
        });
        
        ps.on('error', (err) => {
          // Clean up temp script
          try { fs.unlinkSync(tempScriptPath); } catch (e) { /* ignore */ }
          reject(err);
        });
      });
    }
  } catch (error) {
    console.error('Firmware update error:', error);
    return { success: false, error: tm(error.message) || 'Unknown error during firmware update' };
  }
});

// Save the measurement history downloaded from the device as CSV or JSON
// history = { columns: [...], records: [{ column: value, ... }] }
ipcMain.handle('save-history', async (event, history) => {
  try {
    const result = await dialog.showSaveDialog({
      title: tm('Save Device History'),
      defaultPath: `ODAK_History_${new Date().toISOString().replace(/:/g, '-').substring(0, 19)}.csv`,
      filters: [
        { name: tm('CSV Files'), extensions: ['csv'] },
        { name: tm('JSON Files'), extensions: ['json'] }
      ],
      properties: ['createDirectory']
    });

    if (result.canceled || !result.filePath) {
      return { success: false, canceled: true };
    }

    let content;
    if (result.filePath.toLowerCase().endsWith('.json')) {
      content = JSON.stringify(history.records, null, 2);
    } else {
      const csvValue = (value) => {
        const text = value === null || value === undefined ? '' : String(value);
        return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
      };
      const lines = [history.columns.join(',')];
      for (const record of history.records) {
        lines.push(history.columns.map(column => csvValue(record[column])).join(','));
      }
      content = lines.join('\n') + '\n';
    }

    fs.writeFileSync(result.filePath, content);
    return { success: true, filePath: result.filePath };
  } catch (error) {
    console.error('History save error:', error);
    return { success: false, error: error.message };
  }
});

// History: everything downloaded so far stays in a local database (src/history-db.js), so later
// syncs only fetch new readings and older data survives the device overwriting its oldest records
function historyDatabase() {
  if (!historyDb.isOpen()) historyDb.open(appConfig.archiveDir());
  return historyDb;
}

// `device` undefined: the most recently seen device with data
ipcMain.handle('history-load', async (event, device) => {
  try {
    const database = historyDatabase();
    const devices = database.listDevices();
    const id = device ?? devices.find((d) => d.count > 0)?.id ?? null;
    const info = id === null ? null : database.info(id);
    return { success: true, device: id, devices, info, series: info ? database.series(id) : null, care: id === null ? [] : database.shownCareLog(id) };
  } catch (error) {
    console.error('History load error:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('history-sync-start', async (event, request) => {
  try {
    return { success: true, ...historyDatabase().syncStart(request) };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('history-add', async (event, sync) => {
  try {
    return { success: true, added: historyDatabase().addSync(sync) };
  } catch (error) {
    console.error('History save error:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('history-export', async (event, device) => {
  try {
    const database = historyDatabase();
    return { success: true, ...database.allRows(device), care: database.careLog(device) };
  } catch (error) {
    console.error('History export error:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('device-seen', async (event, id) => {
  try {
    return { success: true, device: historyDatabase().deviceSeen(id) };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('device-rename', async (event, id, name) => {
  try {
    historyDatabase().renameDevice(id, name);
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// The model the device reported ('STANDARD' | 'LITE')
ipcMain.handle('device-model', async (event, id, model) => {
  try {
    historyDatabase().setDeviceModel(id, model);
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Removing a device deletes its records for good, so ask first (the window can't skip this)
ipcMain.handle('device-remove', async (event, id, label, count) => {
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: [tm('Remove'), tm('Cancel')],
      defaultId: 1,
      cancelId: 1,
      message: tm('Remove {name} from the archive?', { name: String(label || id) }),
      detail: tm('Its {count} records and Air Coach history are deleted from this computer. This cannot be undone. Export it first if you want to keep a copy. If you connect it again, it starts with what is still in its memory.', { count: String(count ?? 0) }),
    });
    if (response !== 0) return { success: false, canceled: true };
    return { success: true, removed: historyDatabase().removeDevice(id) };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// ─── App setup, settings and the archive folder ─────────────────────────────
ipcMain.handle('app-info', () => {
  const config = appConfig.load();
  return {
    platform: process.platform,
    mas: !!process.mas,
    store: !!process.windowsStore,
    packaged: app.isPackaged,
    version: app.getVersion(),
    system: `${os.type()} ${os.release()} ${process.arch}`,
    fromStore: appUpdates.fromStore(),
    setupDone: config.setupDone,
    archiveDir: appConfig.archiveDir(),
    archiveChosen: !!config.archiveDir,
    suggestedDirs: Object.fromEntries(Object.keys(appConfig.FOLDER_NAMES).map((lang) => [lang, appConfig.suggestedDir(lang)])),
    closeToTray: config.closeToTray,
    openAtLogin: config.openAtLogin,
  };
});

ipcMain.handle('settings-set', (event, changes) => {
  const allowed = {};
  if (typeof changes.closeToTray === 'boolean') allowed.closeToTray = changes.closeToTray;
  if (typeof changes.openAtLogin === 'boolean' && isWin && !process.windowsStore) {
    allowed.openAtLogin = changes.openAtLogin;
    app.setLoginItemSettings({ openAtLogin: changes.openAtLogin, args: ['--hidden'] });
  }
  if (changes.setupDone === true) allowed.setupDone = true;
  appConfig.save(allowed);
  return { success: true };
});

/**
 * Use `dir` as the archive. The database and devices.json move there, unless the folder already
 * holds an archive (copied from another computer, say): then that one is opened and the current
 * one stays where it is.
 */
function switchArchive(dir, bookmark = null) {
  const from = appConfig.archiveDir();
  const previous = { archiveDir: appConfig.get('archiveDir'), archiveBookmark: appConfig.get('archiveBookmark') };
  if (path.resolve(dir) === path.resolve(from)) {
    appConfig.save({ archiveDir: dir, archiveBookmark: bookmark || previous.archiveBookmark });
    return { success: true, dir, mode: 'same' };
  }
  historyDb.close();
  appConfig.endAccess();
  appConfig.save({ archiveDir: dir, archiveBookmark: bookmark });
  appConfig.startAccess();
  const files = [historyDb.DB_FILE, `${historyDb.DB_FILE}-wal`, historyDb.DEVICES_FILE];
  let mode = 'opened';
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(path.join(dir, historyDb.DB_FILE))) {
      mode = 'moved';
      for (const file of files) {
        if (fs.existsSync(path.join(from, file))) fs.copyFileSync(path.join(from, file), path.join(dir, file));
      }
    }
    historyDb.open(dir);
  } catch (error) {
    // Back to the folder that worked
    historyDb.close();
    appConfig.endAccess();
    appConfig.save(previous);
    appConfig.startAccess();
    try { historyDb.open(from); } catch (e) { /* reported below */ }
    return { success: false, error: error.message };
  }
  if (mode === 'moved') {
    for (const file of [...files, `${historyDb.DB_FILE}-shm`]) {
      try { fs.rmSync(path.join(from, file), { force: true }); } catch (e) { /* left behind */ }
    }
  }
  return { success: true, dir, mode };
}

/** First start: 'suggested' folder, 'other' (pick one), or 'skip' (stay in the app's data folder). */
ipcMain.handle('setup-archive', async (event, { choice, lang }) => {
  try {
    if (choice === 'skip') return { success: true, dir: appConfig.archiveDir() };
    if (choice === 'suggested') return switchArchive(appConfig.suggestedDir(lang));
    return await chooseArchiveFolder();
  } catch (error) {
    return { success: false, error: error.message };
  }
});

async function chooseArchiveFolder() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: tm('Choose the archive folder'),
    buttonLabel: tm('Use this folder'),
    defaultPath: appConfig.archiveDir(),
    properties: ['openDirectory', 'createDirectory'],
    securityScopedBookmarks: !!process.mas,
  });
  if (result.canceled || !result.filePaths.length) return { success: false, canceled: true };
  return switchArchive(result.filePaths[0], result.bookmarks ? result.bookmarks[0] : null);
}

ipcMain.handle('archive-choose', async () => {
  try {
    return await chooseArchiveFolder();
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('archive-reveal', async () => {
  const error = await shell.openPath(appConfig.archiveDir());
  return { success: !error, error };
});

ipcMain.handle('archive-stats', async () => {
  try {
    const stats = historyDatabase().stats();
    return { success: true, ...stats, backup: await backupStatus(stats.dir) };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('archive-verify', async (event, device) => {
  try {
    return { success: true, ...historyDatabase().verify(device) };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

/** Is the archive folder backed up? Windows: say when it is inside OneDrive. */
function backupStatus(dir) {
  if (isWin) return Promise.resolve({ kind: 'onedrive', inside: appConfig.inOneDrive(dir) });
  return Promise.resolve(null);
}

/**
 * Export a device's records as CSV, with a manifest beside it (file.manifest.json): schema, units,
 * columns, time range, the archive digest and a hash of the CSV, so the file can be read and
 * checked years later without this app. `meta` = { device, name, model, firmware, board }.
 */
ipcMain.handle('archive-export', async (event, meta) => {
  try {
    const database = historyDatabase();
    const { columns, rows } = database.allRows(meta.device);
    if (!rows.length) return { success: false, error: tm('Nothing to export yet.') };
    const label = (meta.name || meta.device || 'Odak').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'Odak';
    const fileName = `${label} ${new Date().toISOString().substring(0, 10)}.csv`;
    let result;
    if (process.mas) {
      // The sandbox only opens what the user picked: pick a folder, so the manifest can go beside the CSV
      const picked = await dialog.showOpenDialog(mainWindow, {
        title: tm('Choose where to save the export'),
        buttonLabel: tm('Export here'),
        defaultPath: app.getPath('documents'),
        properties: ['openDirectory', 'createDirectory'],
      });
      result = { canceled: picked.canceled || !picked.filePaths.length, filePath: picked.filePaths[0] && path.join(picked.filePaths[0], fileName) };
    } else {
      result = await dialog.showSaveDialog(mainWindow, {
        title: tm('Export'),
        defaultPath: path.join(app.getPath('documents'), fileName),
        filters: [{ name: tm('CSV Files'), extensions: ['csv'] }],
        properties: ['createDirectory'],
      });
    }
    if (result.canceled || !result.filePath) return { success: false, canceled: true };
    const csvValue = (value) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
    const csv = `${[columns.join(','), ...rows.map((row) => row.map(csvValue).join(','))].join('\n')}\n`;
    await fs.promises.writeFile(result.filePath, csv);
    const timeAt = columns.indexOf('time_utc');
    const seqAt = columns.indexOf('seq');
    // Spread (Math.min(...list)) overflows the stack with years of records: one pass instead
    const range = (index) => {
      let min = Infinity; let max = -Infinity;
      if (index >= 0) for (const r of rows) { const v = Number(r[index]); if (Number.isFinite(v)) { if (v < min) min = v; if (v > max) max = v; } }
      return min <= max ? [min, max] : null;
    };
    const times = range(timeAt);
    const seqs = range(seqAt);
    const integrity = database.verify(meta.device);
    const UNITS = {
      co2_ppm: 'ppm', pm1: 'ug/m3', pm25: 'ug/m3', pm10: 'ug/m3', voc_index: 'index', temp_c: 'C', hum_pct: '%',
      pressure_hpa: 'hPa', elevation_m: 'm', battery_pct: '%', time_utc: 's since 1970-01-01 UTC',
    };
    const manifest = {
      schema: 'odak.measurements/1',
      exported_at: new Date().toISOString(),
      app: `Mountain Labs ${app.getVersion()}`,
      device: meta.device || null,
      name: meta.name || null,
      model: meta.model || null,
      board: meta.board || null,
      firmware: meta.firmware || null,
      file: path.basename(result.filePath),
      file_sha256: require('crypto').createHash('sha256').update(csv).digest('hex'),
      rows: rows.length,
      columns,
      units: Object.fromEntries(columns.filter((c) => UNITS[c]).map((c) => [c, UNITS[c]])),
      // The Odak Lite writes 0 in these columns; that is not a measurement
      not_measured: meta.model === 'LITE' ? columns.filter((c) => ['pm1', 'pm25', 'pm10', 'voc_index'].includes(c)) : [],
      time_range: times ? [new Date(times[0] * 1000).toISOString(), new Date(times[1] * 1000).toISOString()] : null,
      seq: seqs,
      archive_digest: `sha256:${integrity.digest}`,
      flags: columns.includes('charging') ? ['charging'] : [],
    };
    const manifestPath = result.filePath.replace(/\.csv$/i, '') + '.manifest.json';
    await fs.promises.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    return { success: true, filePath: result.filePath, manifestPath, rows: rows.length };
  } catch (error) {
    console.error('Export error:', error);
    return { success: false, error: error.message };
  }
});

// Save a backup (measurements, Air Coach log and plan) people can import later or elsewhere
ipcMain.handle('save-backup', async (event, backup) => {
  try {
    const result = await dialog.showSaveDialog({
      title: tm('Export Odak Backup'),
      defaultPath: `Odak_Backup_${new Date().toISOString().substring(0, 10)}.json`,
      filters: [{ name: tm('Odak Backup'), extensions: ['json'] }],
      properties: ['createDirectory']
    });
    if (result.canceled || !result.filePath) return { success: false, canceled: true };
    await fs.promises.writeFile(result.filePath, JSON.stringify(backup));
    return { success: true, filePath: result.filePath };
  } catch (error) {
    console.error('Backup save error:', error);
    return { success: false, error: error.message };
  }
});

// Open a history file saved earlier (CSV or JSON) to view it in Insights
ipcMain.handle('open-history-file', async () => {
  try {
    const result = await dialog.showOpenDialog({
      title: tm('Import Odak Backup or History'),
      filters: [{ name: tm('Odak Backup or History'), extensions: ['json', 'csv'] }],
      properties: ['openFile']
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, canceled: true };
    const filePath = result.filePaths[0];
    const content = await fs.promises.readFile(filePath, 'utf8');
    return { success: true, filePath, content };
  } catch (error) {
    console.error('History file open error:', error);
    return { success: false, error: error.message };
  }
});

// ─── Calibration: copies kept in the archive database, and calibration files (docs/CALIBRATION.md) ───
ipcMain.handle('calibration-list', async (event, device) => {
  try {
    return { success: true, entries: historyDatabase().calibrations(device) };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('calibration-save', async (event, entry) => {
  try {
    historyDatabase().saveCalibration(entry);
    return { success: true };
  } catch (error) {
    console.error('Calibration save error:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('calibration-checked', async (event, device) => {
  try {
    historyDatabase().calibrationChecked(device);
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// `file` = { label, data }: data is the content, label names the device in the file name
ipcMain.handle('calibration-file-save', async (event, { label, data }) => {
  try {
    const name = String(label || 'Odak').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'Odak';
    const result = await dialog.showSaveDialog(mainWindow, {
      title: tm('Save Calibration File'),
      defaultPath: path.join(app.getPath('documents'), `${name} calibration.json`),
      filters: [{ name: tm('Calibration File'), extensions: ['json'] }],
      properties: ['createDirectory'],
    });
    if (result.canceled || !result.filePath) return { success: false, canceled: true };
    await fs.promises.writeFile(result.filePath, `${JSON.stringify(data, null, 2)}\n`);
    return { success: true, filePath: result.filePath };
  } catch (error) {
    console.error('Calibration file save error:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('calibration-file-open', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: tm('Open Calibration File'),
      filters: [{ name: tm('Calibration File'), extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths.length) return { success: false, canceled: true };
    return { success: true, content: await fs.promises.readFile(result.filePaths[0], 'utf8') };
  } catch (error) {
    console.error('Calibration file open error:', error);
    return { success: false, error: error.message };
  }
});

// Add handler for exporting console output
ipcMain.handle('export-console-output', async (event, content) => {
  try {
    const result = await dialog.showSaveDialog({
      title: tm('Export Console Output'),
      filters: [
        { name: tm('Text Files'), extensions: ['txt'] },
        { name: tm('HTML Files'), extensions: ['html'] }
      ],
      defaultPath: `ODAK_Console_${new Date().toISOString().replace(/:/g, '-').substring(0, 19)}.txt`,
      properties: ['createDirectory']
    });
    
    if (!result.canceled && result.filePath) {
      // Write content to file
      fs.writeFileSync(result.filePath, content);
      return { success: true, filePath: result.filePath };
    } else {
      return { success: false, canceled: true };
    }
  } catch (error) {
    console.error('Console export error:', error);
    return { success: false, error: error.message };
  }
});

/** The support report (renderer.js saveSupportReport): a text file where the user wants it. */
ipcMain.handle('support-report-save', async (event, content) => {
  try {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: tm('Save Support Report'),
      filters: [{ name: tm('Text Files'), extensions: ['txt'] }],
      defaultPath: `Odak-support-${new Date().toISOString().slice(0, 10)}.txt`,
      properties: ['createDirectory'],
    });
    if (result.canceled || !result.filePath) return { success: false, canceled: true };
    fs.writeFileSync(result.filePath, String(content));
    return { success: true, filePath: result.filePath };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

/** The published versions of this app: [{ version, url }]. */
ipcMain.handle('app-versions', async () => {
  try {
    return { success: true, versions: await appUpdates.getAppVersions() };
  } catch (error) {
    return { success: false, error: tm(error.message) };
  }
});

// On Linux, serial ports belong to the 'dialout' group; users outside it get EACCES
function isLinuxPermissionError(err) {
  return process.platform === 'linux' && /permission denied|EACCES/i.test(err && err.message);
}

function linuxSerialPermissionMessage(port) {
  // Inside the snap, USB access is an interface the user may have to connect first
  return i18n.linuxSerialPermissionMessage(language(), port, !!process.env.SNAP);
}

function logData(data) {
  try {
    if (!logFilePath) return;
    
    const timestamp = new Date().toISOString();
    const entry = { timestamp, data };
    
    if (logFilePath.endsWith('.json')) {
      // JSON logging
      let existingData = [];
      
      if (fs.existsSync(logFilePath)) {
        try {
          const fileContent = fs.readFileSync(logFilePath, 'utf8');
          existingData = JSON.parse(fileContent);
        } catch (e) {
          existingData = [];
        }
      }
      
      existingData.push(entry);
      fs.writeFileSync(logFilePath, JSON.stringify(existingData, null, 2));
    } else if (logFilePath.endsWith('.csv')) {
      // CSV logging
      let csvLine = `${timestamp},"${data.replace(/"/g, '""')}"\n`;
      
      if (!fs.existsSync(logFilePath)) {
        // Create header if new file
        fs.writeFileSync(logFilePath, 'timestamp,data\n');
      }
      
      fs.appendFileSync(logFilePath, csvLine);
    }
  } catch (error) {
    console.error('Data logging error:', error);
    // Notify renderer about logging error
    sendToWindow('error', { message: tm('Data logging error'), details: error.message });
  }
}