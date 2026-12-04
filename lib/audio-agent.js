const { spawn } = require('node:child_process');

// Long-lived PowerShell process that talks JSON over stdin/stdout.
// Keeping it alive means volume, mute and mic calls take milliseconds
// instead of paying PowerShell startup cost on every button press.
class AudioAgent {
  constructor(scriptPath) {
    this.scriptPath = scriptPath;
    this.child = null;
    this.buffer = '';
    this.pending = new Map();
    this.nextId = 1;
    this.starting = null;
    this.retryAt = 0;
  }

  async ensure() {
    if (this.child && !this.child.killed) return this.child;
    if (this.starting) return this.starting;
    if (Date.now() < this.retryAt) throw new Error('Аудио-агент запускается, повторите через секунду');
    this.starting = new Promise((resolve, reject) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      let settled = false;
      const fail = () => {
        if (settled) return;
        settled = true;
        this.child = null;
        this.retryAt = Date.now() + 2000;
        reject(new Error('Не удалось запустить аудио-агент'));
      };
      child.on('error', fail);
      child.on('exit', () => {
        this.child = null;
        for (const item of this.pending.values()) item.reject(new Error('Аудио-агент остановлен'));
        this.pending.clear();
        fail();
      });
      child.stderr.on('data', chunk => { process.stderr.write(`[agent] ${chunk}`); });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => this.consume(chunk));
      child.stdin.write('{"id":0,"cmd":"state"}\n');
      this.child = child;
      const timer = setTimeout(() => fail(), 15000);
      this.pending.set(0, {
        resolve: () => { clearTimeout(timer); if (!settled) { settled = true; resolve(child); } },
        reject: () => { clearTimeout(timer); fail(); }
      });
    }).finally(() => { this.starting = null; });
    return this.starting;
  }

  consume(chunk) {
    this.buffer += chunk;
    let index;
    while ((index = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line.startsWith('{')) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      const item = this.pending.get(message.id);
      if (!item) continue;
      this.pending.delete(message.id);
      if (message.ok) item.resolve(message);
      else item.reject(new Error(message.error || 'Ошибка аудио-агента'));
    }
  }

  async call(cmd, value) {
    const child = await this.ensure();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Аудио-агент не ответил'));
      }, 8000);
      this.pending.set(id, {
        resolve: message => { clearTimeout(timer); resolve(message); },
        reject: error => { clearTimeout(timer); reject(error); }
      });
      child.stdin.write(`${JSON.stringify({ id, cmd, value })}\n`);
    });
  }

  stop() {
    if (this.child) this.child.kill();
    this.child = null;
  }
}

module.exports = { AudioAgent };