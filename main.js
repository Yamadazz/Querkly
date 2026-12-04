const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, shell, Notification, dialog } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { AudioAgent } = require('./lib/audio-agent');
const { RemoteServer } = require('./lib/server');
const { BindingStore } = require('./lib/tasks');
const { isAutoStartEnabled, setAutoStart, readStartupIcon } = require('./lib/startup');

const ROOT = __dirname;
const APP_ROOT = path.join(ROOT, 'app');
function fsSafe(dir) { return path.join(ROOT, dir); }
let mainWindow = null;
let tray = null;
let audio = null;
let remote = null;
let bindings = null;
let quitting = false;

function fsSafe(dir) { return path.join(ROOT, dir); }

function makeTrayIcon() {
  const iconFile = readStartupIcon();
  if (iconFile) return nativeImage.createFromPath(iconFile).resize({ width: 16, height: 16 });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" rx="9" fill="#b9f36b"/><text x="16" y="23" font-family="Segoe UI" font-size="19" font-weight="700" text-anchor="middle" fill="#141610">Q</text></svg>`;
  return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`);
}

function deviceLabel(device) {
  const agent = device.agent || 'Устройство';
  const match = agent.match(/iPhone|iPad|Android|Windows|Macintosh|Linux/i);
  return match ? match[0] : agent.slice(0, 24);
}

function notify(message) {
  if (!Notification.isSupported()) return;
  new Notification({ title: 'Querkly', body: message, silent: true }).show();
}

function broadcast() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('state-changed');
  if (tray) {
    const devices = remote ? remote.listDevices() : [];
    tray.setContextMenu(buildMenu(devices));
  }
}

function buildMenu(devices = []) {
  const items = [
    { label: 'Открыть панель', click: () => showWindow() },
    { type: 'separator' },
    { label: `Код: ${remote?.code ?? '----'}`, enabled: false }
  ];
  if (devices.length) {
    items.push({ type: 'separator' }, { label: 'Подключённые устройства', enabled: false });
    for (const device of devices) {
      items.push({
        label: `${deviceLabel(device)} · ${device.address}`,
        submenu: [{ label: 'Отключить доступ', click: () => { remote.revoke(device.id); broadcast(); } }]
      });
    }
  }
  items.push(
    { type: 'separator' },
    { label: 'Сменить код', click: () => { remote.rotatePin(); broadcast(); } },
    { label: 'Отключить все устройства', click: () => { remote.revoke(); broadcast(); } },
    { type: 'separator' },
    { label: 'Выход', click: () => { quitting = true; app.quit(); } }
  );
  return Menu.buildFromTemplate(items);
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  mainWindow.show();
  mainWindow.focus();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 460,
    height: 760,
    minWidth: 400,
    minHeight: 620,
    show: false,
    backgroundColor: '#0a0a13',
    autoHideMenuBar: true,
    icon: readStartupIcon() || undefined,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadFile(path.join(APP_ROOT, 'desktop.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('close', event => {
    if (quitting) return;
    event.preventDefault();
    mainWindow.hide();
    notify('Querkly продолжает работать в трее');
  });
}

function trayImage() {
  return makeTrayIcon();
}

function createTray() {
  tray = new Tray(trayImage());
  tray.setToolTip('Querkly — локальный пульт');
  tray.setContextMenu(buildMenu([]));
  tray.on('double-click', showWindow);
  tray.on('click', showWindow);
}

async function ipc() {
  ipcMain.handle('dashboard:get', async () => ({
    name: os.hostname(),
    code: remote.code,
    addresses: remote.addresses || [],
    port: remote.port,
    devices: remote.listDevices(),
    bindings: bindings.list(),
    bindingsRevision: bindings.revision,
    autoStart: await isAutoStartEnabled(),
    version: app.getVersion()
  }));

  ipcMain.handle('dashboard:rotate-code', () => { const code = remote.rotatePin(); broadcast(); return code; });
  ipcMain.handle('dashboard:revoke', (_event, id) => { remote.revoke(id); broadcast(); return true; });
  ipcMain.handle('dashboard:open-address', (_event, address) => shell.openExternal(`http://${address}:${remote.port}`));

  ipcMain.handle('bindings:save', (_event, list) => {
    const saved = bindings.save(list);
    broadcast();
    return { bindings: saved, revision: bindings.revision };
  });

  ipcMain.handle('bindings:pick', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Выберите программу',
      properties: ['openFile'],
      filters: [
        { name: 'Программы', extensions: ['exe', 'bat', 'cmd', 'lnk'] },
        { name: 'Все файлы', extensions: ['*'] }
      ]
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('startup:get', () => isAutoStartEnabled());
  ipcMain.handle('startup:set', async (_event, enabled) => {
    await setAutoStart(Boolean(enabled));
    return isAutoStartEnabled();
  });

  ipcMain.handle('app:quit', () => { quitting = true; app.quit(); });
  ipcMain.handle('app:minimize', () => mainWindow?.hide());
}

async function start() {
  // The packaged app cannot write inside app.asar, so keep a writable copy
  // of the bindings in the user data directory.
  const configPath = app.isPackaged
    ? path.join(app.getPath('userData'), 'config.json')
    : path.join(ROOT, 'config.json');
  if (app.isPackaged && !fs.existsSync(configPath)) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'config.json'), configPath);
  }
  bindings = new BindingStore(configPath);
  const agentPath = path.join(ROOT, 'agent', 'PcControl.ps1').replace('app.asar', 'app.asar.unpacked');
  audio = new AudioAgent(agentPath);
  remote = new RemoteServer({ root: APP_ROOT, audio, bindings });
  remote.onChange(() => broadcast());
  await remote.listen(47821);
  audio.ensure().catch(error => console.error(`Аудио-агент: ${error.message}`));
  console.log(`Querkly запущен. Адрес: http://localhost:${remote.port}. Код: ${remote.code}`);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('Querkly.LocalRemote');
    await ipc();
    await start();
    createWindow();
    createTray();
  });
}

app.on('window-all-closed', event => event.preventDefault());
app.on('before-quit', () => { quitting = true; audio?.stop(); remote?.close(); });