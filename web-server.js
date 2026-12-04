const path = require('node:path');
const os = require('node:os');
const { AudioAgent } = require('./lib/audio-agent');
const { RemoteServer } = require('./lib/server');
const { BindingStore } = require('./lib/tasks');

// Browser-only mode for quick testing without Electron.
const audio = new AudioAgent(path.join(__dirname, 'agent', 'PcControl.ps1'));
const bindings = new BindingStore(path.join(__dirname, 'config.json'));
const remote = new RemoteServer({ root: path.join(__dirname, 'app'), audio, bindings });

remote.listen(47821).then(port => {
  console.log(`Пульт запущен. Код подключения: ${remote.code}`);
  console.log(`На этом ПК: http://localhost:${port}`);
  for (const address of remote.addresses) console.log(`В локальной сети: http://${address}:${port}`);
  console.log('Остановить: Ctrl+C');
  audio.ensure().catch(error => console.error(`Аудио-агент: ${error.message}`));
}).catch(error => {
  console.error(`Не удалось запустить сервер: ${error.message}`);
  process.exit(1);
});

process.on('SIGINT', () => { audio.stop(); remote.close(); process.exit(0); });
process.on('SIGTERM', () => { audio.stop(); remote.close(); process.exit(0); });