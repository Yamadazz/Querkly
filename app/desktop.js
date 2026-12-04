const api = window.querkly;
const toast = document.querySelector('#toast');
const codeEl = document.querySelector('#code');
const addressesEl = document.querySelector('#addresses');
const devicesEl = document.querySelector('#devices');
const bindList = document.querySelector('#bindList');
const autoStart = document.querySelector('#autoStart');
let toastTimer;
let current = { code: '', addresses: [], bindings: [] };

function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
}

function deviceName(device) {
  const agent = device.agent || '';
  if (/iphone/i.test(agent)) return 'iPhone';
  if (/ipad/i.test(agent)) return 'iPad';
  if (/android/i.test(agent)) return 'Android';
  if (/windows/i.test(agent)) return 'Компьютер';
  if (/macintosh|mac os/i.test(agent)) return 'Mac';
  return 'Браузер';
}

function ago(timestamp) {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 15) return 'сейчас';
  if (seconds < 60) return `${seconds} сек назад`;
  return `${Math.round(seconds / 60)} мин назад`;
}

function render() {
  codeEl.textContent = current.code;
  addressesEl.innerHTML = '';
  if (!current.addresses.length) {
    addressesEl.innerHTML = '<p class="hint-line">Нет подключённых сетевых интерфейсов. Подключите Wi-Fi или Ethernet.</p>';
  }
  for (const address of current.addresses) {
    const url = `http://${address}:${current.port}`;
    const row = document.createElement('button');
    row.className = 'address-row';
    row.type = 'button';
    row.innerHTML = '<span><b></b><small>Открыть в браузере</small></span><i>↗</i>';
    row.querySelector('b').textContent = url;
    row.addEventListener('click', () => api.openAddress(address));
    addressesEl.append(row);
  }
  document.querySelector('#deviceCount').textContent = String(current.devices.length).padStart(2, '0');
  devicesEl.innerHTML = '';
  if (!current.devices.length) {
    devicesEl.innerHTML = '<p class="hint-line">Пока никто не подключён. Откройте адрес выше на телефоне.</p>';
  }
  for (const device of current.devices) {
    const row = document.createElement('div');
    row.className = 'device-row';
    row.innerHTML = '<span class="device-badge"></span><span class="device-meta"><b></b><small></small></span><button class="revoke-button" type="button">Отключить</button>';
    row.querySelector('.device-badge').textContent = device.authorized ? '◉' : '○';
    row.querySelector('.device-badge').classList.toggle('live', device.authorized);
    row.querySelector('b').textContent = deviceName(device);
    row.querySelector('small').textContent = `${device.address} · ${device.authorized ? 'доступ разрешён' : 'не авторизован'} · ${ago(device.lastSeen)}`;
    row.querySelector('.revoke-button').addEventListener('click', async () => { await api.revoke(device.id); notify('Доступ отключён'); refresh(); });
    devicesEl.append(row);
  }
  document.querySelector('#bindCount').textContent = String(current.bindings.length).padStart(2, '0');
}

function field(label, binding, key, placeholder) {
  const wrap = document.createElement('label');
  wrap.className = 'bind-field';
  const caption = document.createElement('span');
  caption.textContent = label;
  const input = document.createElement('input');
  input.type = 'text';
  input.value = binding[key] || '';
  input.placeholder = placeholder || '';
  input.addEventListener('input', () => {
    binding[key] = input.value;
    if (key === 'label') {
      const title = wrap.closest('.bind-card')?.querySelector('.bind-head b');
      if (title) title.textContent = input.value || 'Новое приложение';
    }
  });
  input.addEventListener('change', () => persistBindings(true));
  wrap.addEventListener('click', event => event.stopPropagation());
  wrap.append(caption, input);
  if (key === 'exe') {
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'pick-button';
    pick.textContent = 'Обзор';
    pick.addEventListener('click', async () => {
      const file = await api.pickExe();
      if (!file) return;
      input.value = file;
      binding.exe = file;
      persistBindings(true);
    });
    const row = document.createElement('div');
    row.className = 'bind-input-row';
    row.append(input, pick);
    wrap.replaceChildren(caption, row);
  }
  return wrap;
}

const bindCards = new Map();

function renderBind(binding) {
  if (bindCards.has(binding.id)) return;
  const card = document.createElement('div');
  card.className = 'bind-card';
  const head = document.createElement('div');
  head.className = 'bind-head';
  head.innerHTML = '<span class="launcher-icon">↗</span><b></b><button type="button" class="revoke-button">Удалить</button>';
  head.querySelector('b').textContent = binding.label || 'Новое приложение';
  head.querySelector('button').addEventListener('click', () => {
    const index = current.bindings.findIndex(item => item.id === binding.id);
    if (index !== -1) current.bindings.splice(index, 1);
    card.remove();
    bindCards.delete(binding.id);
    if (!current.bindings.length) renderEmpty();
    persistBindings(true);
  });
  card.append(
    head,
    field('Название', binding, 'label', 'Например, Spotify'),
    field('Путь или программа', binding, 'exe', 'C:\\Program Files\\... или notepad.exe'),
    field('Подпись', binding, 'hint', 'Краткое описание')
  );
  bindCards.set(binding.id, card);
  bindList.append(card);
}

function renderEmpty() {
  const exists = bindList.querySelector('.empty-bind-note');
  if (!current.bindings.length && !exists) bindList.insertAdjacentHTML('beforeend', '<p class="hint-line empty-bind-note">Добавьте приложения, которые хотите запускать с телефона.</p>');
  if (current.bindings.length) bindList.querySelector('.empty-bind-note')?.remove();
}

let saveTimer = null;
async function persistBindings(showToast = false) {
  clearTimeout(saveTimer);
  const payload = current.bindings.map(({ id, label, hint, icon, exe, args }) => ({ id, label, hint, icon, exe, args }));
  try {
    const result = await api.saveBindings(payload);
    current.bindingsRevision = result.revision;
    const ids = new Set(result.bindings.map(item => item.id));
    for (const [id, node] of bindCards) {
      if (!ids.has(id)) { node.remove(); bindCards.delete(id); }
    }
    current.bindings = result.bindings.map(item => {
      const existing = current.bindings.find(binding => binding.id === item.id);
      if (!existing) return { ...item };
      existing.label = item.label;
      existing.hint = item.hint;
      existing.exe = item.exe;
      existing.icon = item.icon;
      return existing;
    });
    renderEmpty();
    document.querySelector('#bindCount').textContent = String(current.bindings.length).padStart(2, '0');
    if (showToast) notify('Приложения сохранены');
  } catch (error) {
    notify(error.message || 'Не удалось сохранить приложения');
  }
}

function syncBindings(list) {
  const ids = new Set(list.map(item => item.id));
  for (const [id, node] of bindCards) {
    if (!ids.has(id)) { node.remove(); bindCards.delete(id); }
  }
  current.bindings = list.map(item => {
    const existing = current.bindings.find(binding => binding.id === item.id);
    if (!existing) return { ...item };
    existing.label = item.label;
    existing.hint = item.hint;
    existing.exe = item.exe;
    existing.icon = item.icon;
    return existing;
  });
  for (const binding of current.bindings) renderBind(binding);
  renderEmpty();
  document.querySelector('#bindCount').textContent = String(current.bindings.length).padStart(2, '0');
}

async function refresh() {
  const data = await api.dashboard();
  const changed = data.bindingsRevision !== current.bindingsRevision;
  current = { ...current, ...data, bindings: current.bindings };
  if (changed) syncBindings(data.bindings);
  render();
}

function bootBindings(list) {
  bindList.innerHTML = '';
  bindCards.clear();
  current.bindings = list.map(item => ({ ...item }));
  for (const binding of current.bindings) renderBind(binding);
  renderEmpty();
  document.querySelector('#bindCount').textContent = String(current.bindings.length).padStart(2, '0');
}

document.querySelector('#rotate').addEventListener('click', async () => {
  current.code = await api.rotateCode();
  notify('Новый код создан. Старые подключения сброшены.');
  refresh();
});

document.querySelector('#revokeAll').addEventListener('click', async () => {
  await api.revoke();
  notify('Все устройства отключены');
  refresh();
});

document.querySelector('#addBind').addEventListener('click', () => {
  const binding = { id: `app_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, label: 'Новое приложение', hint: 'Запустить на ПК', icon: '↗', exe: '', args: [] };
  current.bindings.push(binding);
  bindCards.delete(binding.id);
  renderBind(binding);
  renderEmpty();
  document.querySelector('#bindCount').textContent = String(current.bindings.length).padStart(2, '0');
  persistBindings(false);
  notify('Введите путь к программе и нажмите Tab или кликните вне поля');
});

autoStart.addEventListener('change', async () => {
  autoStart.disabled = true;
  try {
    autoStart.checked = await api.setStartup(autoStart.checked);
    notify(autoStart.checked ? 'Автозапуск включён' : 'Автозапуск выключен');
  } catch (error) {
    autoStart.checked = !autoStart.checked;
    notify(error.message || 'Не удалось изменить автозапуск');
  } finally { autoStart.disabled = false; }
});

document.querySelector('#minimize').addEventListener('click', () => api.minimize());
document.querySelector('#quitApp').addEventListener('click', () => api.quit());

api.onChange(() => refresh());
api.getStartup().then(value => { autoStart.checked = Boolean(value); });
api.dashboard().then(data => {
  current = { ...current, ...data, bindings: data.bindings };
  bootBindings(data.bindings);
  render();
}).catch(error => notify(error.message || 'Не удалось загрузить настройки'));
setInterval(() => { refresh().catch(() => {}); }, 10000);