const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hat', {
  get: name => ipcRenderer.invoke('store:get', name),
  set: (name, value) => ipcRenderer.invoke('store:set', name, value),
  autocomplete: q => ipcRenderer.invoke('scry:autocomplete', q),
  card: name => ipcRenderer.invoke('scry:named', name),
  fullscreen: () => ipcRenderer.invoke('app:fullscreen'),
  mascot: () => ipcRenderer.invoke('app:mascot'),
  awake: on => ipcRenderer.invoke('app:awake', on),
  dev: () => ipcRenderer.invoke('app:dev')
});
