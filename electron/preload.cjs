const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, cb) {
  const handler = () => cb();
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('vhdlDesktop', {
  isDesktop: true,
  openVhd: () => ipcRenderer.invoke('dialog:openVhd'),
  saveVhd: (payload) => ipcRenderer.invoke('dialog:saveVhd', payload),
  onMenuOpen: (cb) => subscribe('menu-open-vhd', cb),
  onMenuSave: (cb) => subscribe('menu-save-vhd', cb),
  onMenuCompile: (cb) => subscribe('menu-compile', cb),
  onMenuToggleExamples: (cb) => subscribe('menu-toggle-examples', cb),
});
