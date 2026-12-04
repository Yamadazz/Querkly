const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');

const MAX_BINDINGS = 40;

function runPowerShell(script) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 10000, windowsHide: true, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) return reject(new Error((stderr || error.message).trim()));
      resolve(stdout.trim());
    });
  });
}

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizeBindings(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of input.slice(0, MAX_BINDINGS)) {
    const id = cleanText(raw?.id, 32).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      label: cleanText(raw?.label, 40) || id,
      hint: cleanText(raw?.hint, 60) || 'Запустить на ПК',
      icon: cleanText(raw?.icon, 4) || '↗',
      // An empty path is allowed while editing. Launching it fails with a clear message.
      exe: cleanText(raw?.exe, 512),
      args: Array.isArray(raw?.args) ? raw.args.map(arg => cleanText(arg, 512)).filter(Boolean).slice(0, 12) : []
    });
  }
  return result;
}

class BindingStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.bindings = [];
    this.revision = 0;
    this.reload();
  }

  reload() {
    try {
      this.bindings = normalizeBindings(JSON.parse(fs.readFileSync(this.filePath, 'utf8')).bindings);
    } catch {
      this.bindings = [];
    }
    this.revision += 1;
    return this.bindings;
  }

  list() {
    return this.bindings;
  }

  publicList() {
    return this.bindings.map(({ id, label, hint, icon }) => ({ id, label, hint, icon }));
  }

  save(input) {
    const bindings = normalizeBindings(input);
    fs.writeFileSync(this.filePath, `${JSON.stringify({ bindings }, null, 2)}\n`, 'utf8');
    this.bindings = bindings;
    this.revision += 1;
    return bindings;
  }

  launch(id) {
    const binding = this.bindings.find(item => item.id === id);
    if (!binding) throw new Error('Приложение не найдено в config.json');
    if (!binding.exe) throw new Error('Укажите путь к программе в настройках на ПК');
    const child = spawn(binding.exe, binding.args, { detached: true, stdio: 'ignore', windowsHide: false, shell: false });
    child.on('error', () => {});
    child.unref();
  }
}

module.exports = { BindingStore, runPowerShell, normalizeBindings };