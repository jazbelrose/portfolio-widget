const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('portfolioWidget', {
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (state) => ipcRenderer.invoke('state:save', state),
  fetchPrices: (holdings) => ipcRenderer.invoke('prices:fetch', holdings),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  close: () => ipcRenderer.invoke('window:close'),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('window:alwaysOnTop', enabled),
  setDisplayMode: (mode) => ipcRenderer.invoke('window:displayMode', mode)
});
