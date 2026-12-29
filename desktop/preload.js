// Only the offline page uses this: its "Try again" button asks the app to load the website again.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('euphoriaDesktop', {
  retry: () => ipcRenderer.send('euphoria:retry'),
});
