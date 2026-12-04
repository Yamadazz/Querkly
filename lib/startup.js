const path = require('node:path');
const fs = require('node:fs');
const { app } = require('electron');

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const VALUE_NAME = 'Querkly';

function startupCommand() {
  if (app.isPackaged) return `"${process.execPath}"`;
  return `"${process.execPath}" "${path.join(__dirname, '..')}"`;
}

function isAutoStartEnabled() {
  return new Promise(resolve => {
    const { execFile } = require('node:child_process');
    execFile('reg.exe', ['query', RUN_KEY, '/v', VALUE_NAME], { windowsHide: true }, error => resolve(!error));
  });
}

function setAutoStart(enabled) {
  return new Promise((resolve, reject) => {
    const { execFile } = require('node:child_process');
    const args = enabled
      ? ['add', RUN_KEY, '/v', VALUE_NAME, '/t', 'REG_SZ', '/d', startupCommand(), '/f']
      : ['delete', RUN_KEY, '/v', VALUE_NAME, '/f'];
    execFile('reg.exe', args, { windowsHide: true }, error => {
      if (error && enabled) return reject(new Error('Не удалось включить автозапуск'));
      resolve(Boolean(enabled));
    });
  });
}

function readStartupIcon() {
  for (const file of ['app.png', 'icon.png']) {
    const candidate = path.join(__dirname, '..', 'assets', file);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

module.exports = { isAutoStartEnabled, setAutoStart, readStartupIcon };