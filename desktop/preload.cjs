// Единственное, что страница может попросить у системы.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hkDesktop', {
  notify: (title, body, page) => ipcRenderer.send('notify', { title, body, page }),
  badge: (n) => ipcRenderer.send('badge', n),
  look: (theme, dim) => ipcRenderer.send('look', theme, dim),
  publicPage: (nick) => ipcRenderer.send('public-page', nick),
  onOpen: (fn) => { ipcRenderer.on('open', (_e, page) => fn(String(page))); },
});
