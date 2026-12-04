const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { runPowerShell } = require('./tasks');

const SESSION_COOKIE = 'qk_session';
const SESSION_TTL = 12 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const BLOCK_TIME = 60 * 1000;
const MAX_BODY = 64 * 1024;
const DEVICE_TTL = 90 * 1000;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

class RemoteServer {
  constructor({ root, audio, bindings }) {
    this.root = root;
    this.audio = audio;
    this.bindings = bindings;
    this.port = 47821;
    this.host = '0.0.0.0';
    this.addresses = [];
    this.pin = process.env.QUERKLY_PIN ? String(process.env.QUERKLY_PIN) : this.newPin();
    // deviceKey -> { address, agent, connectedAt, lastSeen }
    this.devices = new Map();
    // cookie token -> { deviceKey, created, seen }
    this.sessions = new Map();
    this.failed = new Map();
    this.listeners = new Set();
    this.server = null;
  }

  newPin() {
    return String(crypto.randomInt(10000, 100000));
  }

  get code() {
    return this.pin;
  }

  rotatePin() {
    this.pin = this.newPin();
    this.sessions.clear();
    this.emit();
    return this.pin;
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit() {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* UI may be closed */ }
    }
  }

  deviceKeyFor(address, agent) {
    return crypto.createHash('sha256').update(`${address}|${agent}`).digest('hex').slice(0, 16);
  }

  tracker(req) {
    const address = String(req.socket.remoteAddress || '').replace('::ffff:', '');
    const agent = String(req.headers['user-agent'] || 'Неизвестное устройство').slice(0, 160);
    const key = this.deviceKeyFor(address, agent);
    const existing = this.devices.get(key);
    if (existing) {
      existing.lastSeen = Date.now();
      existing.address = address;
      return key;
    }
    this.devices.set(key, { address, agent, connectedAt: Date.now(), lastSeen: Date.now() });
    return key;
  }

  authorizedKeys() {
    const keys = new Set();
    for (const session of this.sessions.values()) keys.add(session.deviceKey);
    return keys;
  }

  // Devices seen in the last 90 seconds count as connected.
  listDevices() {
    const now = Date.now();
    const authorized = this.authorizedKeys();
    const list = [];
    for (const [id, device] of this.devices) {
      if (now - device.lastSeen > DEVICE_TTL) { this.devices.delete(id); continue; }
      list.push({
        id,
        address: device.address,
        agent: device.agent,
        authorized: authorized.has(id),
        connectedAt: device.connectedAt,
        lastSeen: device.lastSeen
      });
    }
    return list.sort((a, b) => Number(b.authorized) - Number(a.authorized) || b.lastSeen - a.lastSeen);
  }

  revoke(id) {
    for (const [token, session] of this.sessions) {
      if (!id || session.deviceKey === id) this.sessions.delete(token);
    }
    if (!id) this.devices.clear();
    this.emit();
  }

  refresh() {
    this.listDevices();
    this.emit();
  }

  sessionFor(req) {
    const cookies = String(req.headers.cookie || '').split(';');
    for (const cookie of cookies) {
      const [name, value] = cookie.trim().split('=');
      if (name !== SESSION_COOKIE || !value) continue;
      const session = this.sessions.get(value);
      if (!session) return null;
      if (Date.now() - session.created > SESSION_TTL) { this.sessions.delete(value); return null; }
      session.seen = Date.now();
      const device = this.devices.get(session.deviceKey);
      if (device) device.lastSeen = Date.now();
      return { token: value, session };
    }
    return null;
  }

  async dispatch(command, value, target) {
    switch (command) {
      case 'state': return (await this.audio.call('state')).state;
      case 'volumeUp': return (await this.audio.call('volume.up')).state;
      case 'volumeDown': return (await this.audio.call('volume.down')).state;
      case 'volumeSet': {
        const level = Number(value);
        if (!Number.isInteger(level) || level < 0 || level > 100) throw new Error('Недопустимая громкость');
        return (await this.audio.call('volume.set', level)).state;
      }
      case 'mute': return (await this.audio.call('volume.mute')).state;
      case 'micToggle': return (await this.audio.call('mic.toggle')).state;
      case 'playPause': await this.audio.call('media.playPause'); return null;
      case 'next': await this.audio.call('media.next'); return null;
      case 'previous': await this.audio.call('media.previous'); return null;
      case 'taskManager': await runPowerShell('Start-Process taskmgr.exe'); return null;
      case 'showDesktop': await runPowerShell('(New-Object -ComObject Shell.Application).ToggleDesktop()'); return null;
      case 'powerOff': await runPowerShell('shutdown.exe /s /t 5 /f'); return null;
      case 'restart': await runPowerShell('shutdown.exe /r /t 5 /f'); return null;
      case 'sleep': await runPowerShell('rundll32.exe powrprof.dll,SetSuspendState 0,1,0'); return null;
      case 'launch': this.bindings.launch(String(target || '')); return null;
      default: throw new Error('Неизвестная команда');
    }
  }

  async safeState() {
    try { return (await this.audio.call('state')).state; } catch { return null; }
  }

  async info() {
    return {
      name: os.hostname(),
      port: this.port,
      addresses: this.addresses,
      bindings: this.bindings.publicList(),
      state: await this.safeState()
    };
  }

  readBody(req) {
    return new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', chunk => {
        raw += chunk;
        if (raw.length > MAX_BODY) { reject(new Error('Слишком большой запрос')); req.destroy(); }
      });
      req.on('end', () => {
        try { resolve(JSON.parse(raw || '{}')); } catch { reject(new Error('Некорректный запрос')); }
      });
      req.on('error', reject);
    });
  }

  json(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(body));
  }

  async api(req, res, url) {
    const key = this.tracker(req);

    if (req.method === 'GET' && url.pathname === '/api/info') {
      return this.json(res, 200, await this.info());
    }

    if (req.method === 'GET' && url.pathname === '/api/session') {
      const found = this.sessionFor(req);
      if (!found) return this.json(res, 401, { error: 'Требуется авторизация' });
      return this.json(res, 200, {
        ok: true,
        name: os.hostname(),
        state: await this.safeState(),
        bindings: this.bindings.publicList()
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/auth') {
      const data = await this.readBody(req);
      const attempt = this.failed.get(key) || { count: 0, until: 0 };
      if (attempt.until > Date.now()) return this.json(res, 429, { error: 'Слишком много попыток. Подождите минуту.' });
      if (String(data.pin || '') !== this.pin) {
        attempt.count += 1;
        if (attempt.count >= MAX_FAILED_ATTEMPTS) { attempt.count = 0; attempt.until = Date.now() + BLOCK_TIME; }
        this.failed.set(key, attempt);
        return this.json(res, 401, { error: 'Неверный код подключения' });
      }
      this.failed.delete(key);
      const token = crypto.randomBytes(32).toString('base64url');
      this.sessions.set(token, { deviceKey: key, created: Date.now(), seen: Date.now() });
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200`);
      this.emit();
      return this.json(res, 200, {
        ok: true,
        name: os.hostname(),
        state: await this.safeState(),
        bindings: this.bindings.publicList()
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/action') {
      const found = this.sessionFor(req);
      if (!found) return this.json(res, 401, { error: 'Сессия истекла. Введите код снова.' });
      const data = await this.readBody(req);
      const state = await this.dispatch(data.command, data.value, data.target);
      return this.json(res, 200, { ok: true, state });
    }

    if (req.method === 'POST' && url.pathname === '/api/logout') {
      const found = this.sessionFor(req);
      if (found) this.sessions.delete(found.token);
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
      this.emit();
      return this.json(res, 200, { ok: true });
    }

    return this.json(res, 404, { error: 'Не найдено' });
  }

  staticFile(res, url) {
    const pathname = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const file = path.resolve(this.root, `.${pathname}`);
    if (!file.startsWith(`${this.root}${path.sep}`)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Forbidden');
    }
    fs.readFile(file, (error, data) => {
      if (error) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not found');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(data);
    });
  }

  async listen(port = 47821) {
    this.port = port;
    this.server = http.createServer(async (req, res) => {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      try {
        if (url.pathname.startsWith('/api/')) return await this.api(req, res, url);
        return this.staticFile(res, url);
      } catch (error) {
        return this.json(res, 500, { error: error.message || 'Внутренняя ошибка' });
      }
    });
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, this.host, resolve);
    });
    this.addresses = this.ipList();
    this.refreshTimer = setInterval(() => this.refresh(), 20000);
    this.refreshTimer.unref?.();
    return this.port;
  }

  ipList() {
    const found = [];
    for (const list of Object.values(os.networkInterfaces())) {
      for (const item of list || []) if (item.family === 'IPv4' && !item.internal) found.push(item.address);
    }
    return [...new Set(found)];
  }

  close() {
    clearInterval(this.refreshTimer);
    this.server?.close();
  }
}

module.exports = { RemoteServer };