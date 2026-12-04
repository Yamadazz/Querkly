const pinInput = document.querySelector('#pin');
const toast = document.querySelector('#toast');
const authView = document.querySelector('#authView');
const controlView = document.querySelector('#controlView');
const authError = document.querySelector('#authError');
const volumeValue = document.querySelector('#volumeValue');
const volumeCaption = document.querySelector('#volumeCaption');
const speakerIcon = document.querySelector('#speakerIcon');
const muteLabel = document.querySelector('#muteLabel');
const micIcon = document.querySelector('#micIcon');
const micLabel = document.querySelector('#micLabel');
const launcherGrid = document.querySelector('#launcherGrid');
const bindCount = document.querySelector('#bindCount');
let toastTimer;
let authorized = false;
let busy = false;

const confirmations = {
  powerOff: { text: 'Выключить компьютер? Несохранённые данные могут быть потеряны.', ok: 'Выключить' },
  restart: { text: 'Перезагрузить компьютер?', ok: 'Перезагрузить' },
  sleep: { text: 'Перевести компьютер в спящий режим?', ok: 'В сон' }
};

function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3000);
}

function renderState(state) {
  if (!state) return;
  volumeValue.textContent = state.volume;
  volumeCaption.textContent = state.volume === 0 ? 'БЕЗ ЗВУКА' : state.volume > 60 ? 'ГРОМКО' : 'КОМФОРТНО';
  speakerIcon.textContent = state.muted ? '◌' : '◖';
  speakerIcon.classList.toggle('muted', Boolean(state.muted));
  muteLabel.textContent = state.muted ? 'Включить звук' : 'Выключить звук';
  micIcon.classList.toggle('muted', Boolean(state.micMuted));
  micLabel.textContent = !state.micAvailable ? 'Микрофон не найден' : state.micMuted ? 'Включить микрофон' : 'Выключить микрофон';
}

function showAuth(message = '') {
  authorized = false;
  controlView.classList.add('hidden');
  authView.classList.remove('hidden');
  authError.textContent = message;
}

function renderBindings(bindings) {
  launcherGrid.innerHTML = '';
  bindCount.textContent = String(bindings.length).padStart(2, '0');
  if (!bindings.length) {
    launcherGrid.innerHTML = '<p class="empty-note">Приложения можно добавить в окне Querkly на ПК</p>';
    return;
  }
  for (const binding of bindings) {
    const button = document.createElement('button');
    button.className = 'launcher-tile';
    button.dataset.command = 'launch';
    button.dataset.target = binding.id;
    button.innerHTML = '<span class="launcher-icon"></span><span><b></b><small></small></span><i>▶</i>';
    button.querySelector('.launcher-icon').textContent = binding.icon || '↗';
    button.querySelector('b').textContent = binding.label || binding.id;
    button.querySelector('small').textContent = binding.hint || 'Запустить на ПК';
    button.addEventListener('click', () => run(button));
    launcherGrid.append(button);
  }
}

async function request(command, value, target) {
  const response = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command, value, target }) });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) showAuth(result.error || 'Сессия истекла. Введите код снова.');
    throw new Error(result.error || 'Команда не выполнена');
  }
  renderState(result.state);
  return result;
}

function askConfirmation(button) {
  const config = confirmations[button.dataset.command];
  if (!config) return Promise.resolve(true);
  return new Promise(resolve => {
    const bar = document.createElement('div');
    bar.className = 'confirm-bar';
    const yes = document.createElement('button');
    yes.type = 'button';
    yes.className = 'confirm-danger';
    yes.textContent = config.ok;
    const no = document.createElement('button');
    no.type = 'button';
    no.textContent = 'Отмена';
    const close = () => { bar.remove(); button.style.display = ''; };
    yes.addEventListener('click', () => { close(); resolve(true); });
    no.addEventListener('click', () => { close(); resolve(false); });
    bar.append(yes, no);
    button.style.display = 'none';
    button.parentElement.insertBefore(bar, button.nextSibling);
    notify(config.text);
  });
}

async function run(button) {
  if (busy) return;
  if (!authorized) return showAuth();
  if (!(await askConfirmation(button))) return;
  busy = true;
  button.disabled = true;
  try {
    await request(button.dataset.command, button.dataset.value, button.dataset.target);
    const success = { powerOff: 'Компьютер выключается', restart: 'Компьютер перезагружается', sleep: 'Компьютер засыпает', launch: 'Команда отправлена' }[button.dataset.command];
    if (success) notify(success);
  } catch (error) {
    notify(error.message || 'Не удалось связаться с ПК');
  } finally {
    busy = false;
    button.disabled = false;
  }
}

document.querySelector('#showPin').addEventListener('click', () => {
  pinInput.type = pinInput.type === 'password' ? 'text' : 'password';
});

document.querySelector('#authForm').addEventListener('submit', async event => {
  event.preventDefault();
  const pin = pinInput.value.trim();
  if (!/^\d{5}$/.test(pin)) {
    authError.textContent = 'Введите 5-значный код из окна Querkly на ПК.';
    return;
  }
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  authError.textContent = '';
  try {
    const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Авторизация не выполнена');
    authorized = true;
    pinInput.value = '';
    authView.classList.add('hidden');
    controlView.classList.remove('hidden');
    renderState(result.state);
    renderBindings(result.bindings || []);
    notify('Компьютер подключён');
  } catch (error) {
    authError.textContent = error.message || 'Не удалось связаться с ПК.';
  } finally { button.disabled = false; }
});

document.querySelector('#disconnect').addEventListener('click', async () => {
  try { await fetch('/api/logout', { method: 'POST' }); } catch { /* offline */ }
  showAuth();
});

// Restore an existing session after a page reload.
fetch('/api/session').then(response => {
  if (!response.ok) throw new Error('no session');
  return response.json();
}).then(result => {
  authorized = true;
  authView.classList.add('hidden');
  controlView.classList.remove('hidden');
  renderState(result.state);
  renderBindings(result.bindings || []);
  if (result.name) document.querySelector('#pcName').textContent = result.name;
}).catch(() => {});

fetch('/api/info').then(response => response.json()).then(info => {
  document.querySelector('#pcName').textContent = info.name;
  if (!authorized) renderBindings(info.bindings || []);
}).catch(() => {
  document.querySelector('#statusText').textContent = 'Нет связи';
});

document.querySelectorAll('[data-command]').forEach(button => button.addEventListener('click', () => run(button)));
// Keep the web panel's current volume fresh after actions from other devices.
setInterval(async () => {
  if (!authorized || busy) return;
  try {
    const response = await fetch('/api/session');
    if (!response.ok) return;
    const result = await response.json();
    renderState(result.state);
  } catch { /* offline */ }
}, 12000);