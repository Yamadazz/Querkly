const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('querkly', {
  dashboard: () => ipcRenderer.invoke('dashboard:get'),
  rotateCode: () => ipcRenderer.invoke('dashboard:rotate-code'),
  revoke: id => ipcRenderer.invoke('dashboard:revoke', id),
  openAddress: address => ipcRenderer.invoke('dashboard:open-address', address),
  saveBindings: list => ipcRenderer.invoke('bindings:save', list),
  pickExe: () => ipcRenderer.invoke('bindings:pick'),
  getStartup: () => ipcRenderer.invoke('startup:get'),
  setStartup: enabled => ipcRenderer.invoke('startup:set', enabled),
  quit: () => ipcRenderer.invoke('app:quit'),
  minimize: () => ipcRenderer.invoke('app:minimize'),
  onChange: callback => {
    const handler = () => callback();
    ipcRenderer.on('state-changed', handler);
    return () => ipcRenderer.removeListener('state-changed', handler);
  }
});