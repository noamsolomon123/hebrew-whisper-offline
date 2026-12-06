// window.hwShell for the page (contextIsolation + sandbox: only these functions cross over).
// The UI must also work in a plain browser, where window.hwShell is undefined.
'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('hwShell', {
  isShell: true,
  version: ipcRenderer.sendSync('hw:version'),
  // -> array of full paths (empty when cancelled)
  openFiles: () => ipcRenderer.invoke('hw:openFiles'),
  // downloads url (same server) to a path the user picks -> the path, or null when cancelled
  saveFile: (defaultName, url) => ipcRenderer.invoke('hw:saveFile', String(defaultName || ''), String(url || '')),
  // used by splash.html (error page)
  retry: () => ipcRenderer.send('hw:retry'),
  openLog: (p) => ipcRenderer.send('hw:openLog', String(p || '')),
})
