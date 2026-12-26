// Единственное, что страница может попросить у системы.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hkDesktop', {
  notify: (title, body, page) => ipcRenderer.send('notify', { title, body, page }),
  badge: (n) => ipcRenderer.send('badge', n),
  look: (theme, dim) => ipcRenderer.send('look', theme, dim),
  publicPage: (nick) => ipcRenderer.send('public-page', nick),
  // Новая версия программы: узнать состояние, проверить, скачать, перезапустить. Откуда и что качать, решает только программа.
  update: (act) => ipcRenderer.invoke('update', String(act)),
  onUpdate: (fn) => { ipcRenderer.on('update', (_e, s) => fn(s)); },
  onOpen: (fn) => { ipcRenderer.on('open', (_e, page) => fn(String(page))); },
});
