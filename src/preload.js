// The only things the box's page can ask the main process to do.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('lens', {
  onState: (cb) => ipcRenderer.on('state', (_e, data) => cb(data)),
  onMode: (cb) => ipcRenderer.on('mode', (_e, mode) => cb(mode === 'min' ? 'min' : 'full')),
  openUrl: (url) => ipcRenderer.send('open-url', String(url)),
  openCode: (file, line) => ipcRenderer.send('open-code', { file: String(file), line: Number(line) }),
  close: () => ipcRenderer.send('close'),
  fit: (height, width) => ipcRenderer.send('fit', { height: Number(height), width: Number(width) }),
  minimize: () => ipcRenderer.send('minimize'),
  restore: () => ipcRenderer.send('restore'),
  openDetail: () => ipcRenderer.send('detail'),
  ask: (question, view) => ipcRenderer.send('ask', { question: String(question || ''), view: view === 'detail' ? 'detail' : 'box' }),
  onDetail: (cb) => ipcRenderer.on('detail', (_e, data) => cb(data)),
  closeDetail: () => ipcRenderer.send('detail-close'),
})
