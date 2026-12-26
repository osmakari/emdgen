const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('emdgenElectron', {
  isElectron: true,
  platform: process.platform,
  mcpStatus: () => ipcRenderer.invoke('emdgen:mcp-status'),
  saveFile: (options) => ipcRenderer.invoke('emdgen:save-file', options),
});
