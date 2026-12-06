// Hebrew Whisper - the desktop shell (Electron). A THIN window around the local Python engine:
//   shows splash.html at once, starts <root>\python\python.exe -X utf8 <root>\app\server.py hidden,
//   waits for /api/ping, then loads the engine's page in the same window.
// <root> = the install folder: <root>\shell\HebrewWhisper.exe (dev override: env HW_ROOT).
// Plain JS, no npm dependencies. Docs: docs/superpowers/specs/2026-12-06-hebrew-whisper-v2-design.md

'use strict'

const { app, BrowserWindow, dialog, ipcMain, shell, Menu } = require('electron')
const { spawn, execFile } = require('child_process')
const fs = require('fs')
const http = require('http')
const path = require('path')

const APP_ID = 'hebrew-whisper'
const APP_NAME = 'תמלול עברית'
const EXIT_UPDATE = 3          // server.py exits with this while an update kit installs
const DEV = process.argv.includes('--dev')
const ROOT = process.env.HW_ROOT || path.dirname(path.dirname(process.execPath))
const PY = path.join(ROOT, 'python', 'python.exe')
const SERVER = path.join(ROOT, 'app', 'server.py')
const ICON = path.join(ROOT, 'app', 'icon.ico')
const PORTS = [8765, 8766, 8767, 8768, 8769, 8770]
if (process.env.HW_PORT && !PORTS.includes(+process.env.HW_PORT)) PORTS.unshift(+process.env.HW_PORT)

let win = null
let engine = null          // the python child we started (null when an engine was already running)
let engineErr = ''         // its last stderr lines (startup errors happen before it opens its log)
let port = null
let outDir = null          // from /api/status, for the log path on the error page
let quitting = false
let closingWin = false     // the window's close was asked (vs. a reload)
let leaving = false        // close confirmed / engine stopping

app.setAppUserModelId('HebrewWhisper')
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  app.whenReady().then(start)
}

function appVersion() {
  try {
    const m = /VERSION\s*=\s*"([0-9.]+)"/.exec(fs.readFileSync(path.join(ROOT, 'app', 'version.py'), 'utf8'))
    return m ? m[1] : ''
  } catch (e) {
    return ''
  }
}

// ---- window bounds ------------------------------------------------------------------------
const BOUNDS = () => path.join(app.getPath('userData'), 'window.json')
function loadBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(BOUNDS(), 'utf8'))
    if (b && b.width >= 800 && b.height >= 560) return b
  } catch (e) { /* first run */ }
  return { width: 1320, height: 860 }
}
function saveBounds() {
  if (!win || win.isDestroyed()) return
  try {
    const b = win.isMaximized() || win.isMinimized() ? win.getNormalBounds() : win.getBounds()
    b.maximized = win.isMaximized()
    fs.writeFileSync(BOUNDS(), JSON.stringify(b))
  } catch (e) { /* not important */ }
}

// ---- the engine ---------------------------------------------------------------------------
function ping(p, timeout = 800) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: p, path: '/api/ping', timeout }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { body += c })
      res.on('end', () => {
        try { resolve(JSON.parse(body).app === APP_ID) } catch (e) { resolve(false) }
      })
    })
    req.on('timeout', () => { req.destroy(); resolve(false) })
    req.on('error', () => resolve(false))
  })
}

async function findEngine() {
  const hits = await Promise.all(PORTS.map((p) => ping(p)))
  const i = hits.indexOf(true)
  return i >= 0 ? PORTS[i] : null
}

function getJson(p, urlPath, timeout = 1500) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: p, path: urlPath, timeout }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { body += c })
      res.on('end', () => { try { resolve(JSON.parse(body)) } catch (e) { resolve(null) } })
    })
    req.on('timeout', () => { req.destroy(); resolve(null) })
    req.on('error', () => resolve(null))
  })
}

function startEngine() {
  engineErr = ''
  const env = Object.assign({}, process.env, {
    HW_SHELL: '1', HW_NO_BROWSER: '1', HW_PARENT_PID: String(process.pid), PYTHONIOENCODING: 'utf-8',
  })
  // stdin stays a pipe: closing it is the engine's "save and stop" signal.
  const child = spawn(PY, ['-X', 'utf8', SERVER], {
    cwd: ROOT, env, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'],
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (d) => { engineErr = (engineErr + d).slice(-3000) })
  child.on('error', (e) => { engineErr += '\n' + e.message })
  child.on('exit', (code) => onEngineExit(child, code))
  engine = child
}

function onEngineExit(child, code) {
  if (child !== engine) return
  engine = null
  if (leaving || quitting) return
  if (code === EXIT_UPDATE) {
    // apply_update.py is installing and starts the new version itself: just go.
    quitting = true
    port = null
    saveBounds()
    app.quit()
    return
  }
  port = null   // the page may ask "leave with unsaved work?": the engine autosaved, do not ask
  showError(code)
}

function showError(code) {
  if (!win || win.isDestroyed()) return
  const log = path.join(outDir || path.join(app.getPath('documents'), 'Hebrew-Whisper-Output'), '_log.txt')
  const q = new URLSearchParams({ mode: 'error', code: code == null ? '' : String(code), log, err: engineErr.slice(-1200) })
  win.loadFile(path.join(__dirname, 'splash.html'), { search: q.toString() })
}

let connecting = false
async function connect() {
  // one at a time: F5 / retry while the engine is still starting must not spawn a second engine
  if (connecting || !win || win.isDestroyed()) return
  connecting = true
  try { await connectOnce() } finally { connecting = false }
}

async function connectOnce() {
  win.loadFile(path.join(__dirname, 'splash.html'))
  port = await findEngine()
  if (port == null) {
    if (!fs.existsSync(PY) || !fs.existsSync(SERVER)) {
      engineErr = 'לא נמצא: ' + (fs.existsSync(PY) ? SERVER : PY)
      return showError(null)
    }
    if (!engine) startEngine()
    const t0 = Date.now()
    while (port == null) {
      if (!engine) return                        // it exited: onEngineExit shows the error
      if (Date.now() - t0 > 120000) { engineErr += '\nהמנוע לא ענה תוך 2 דקות'; return showError(null) }
      await new Promise((r) => setTimeout(r, 250))
      port = await findEngine()
    }
  }
  if (!win || win.isDestroyed()) return
  const st = await getJson(port, '/api/status')
  if (st && st.out_dir) outDir = st.out_dir
  win.loadURL('http://127.0.0.1:' + port + '/')
}

function stopEngine() {
  // Graceful: close stdin (the engine autosaves and exits), then kill the whole tree.
  return new Promise((resolve) => {
    const child = engine
    if (!child) return resolve()
    let done = false
    const finish = () => { if (!done) { done = true; resolve() } }
    child.once('exit', finish)
    try { child.stdin.end() } catch (e) { /* already closed */ }
    setTimeout(() => {
      if (done) return
      const tk = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
      execFile(tk, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => setTimeout(finish, 300))
    }, 4000)
  })
}

// ---- shortcuts ----------------------------------------------------------------------------
function ensureShortcuts() {
  if (process.platform !== 'win32' || process.env.HW_NO_SHORTCUT === '1' || !fs.existsSync(ICON)) return
  const exe = process.execPath
  if (path.basename(exe).toLowerCase() !== 'hebrewwhisper.exe') return   // dev run of a bare electron.exe
  const dirs = [app.getPath('desktop'),
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')]
  for (const d of dirs) {
    try {
      if (!fs.existsSync(d)) continue
      const lnk = path.join(d, APP_NAME + '.lnk')
      let cur = null
      try { cur = shell.readShortcutLink(lnk) } catch (e) { /* none yet */ }
      if (cur && cur.target && cur.target.toLowerCase() === exe.toLowerCase()) continue
      shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', {
        target: exe, cwd: ROOT, icon: ICON, iconIndex: 0, appUserModelId: 'HebrewWhisper',
        description: APP_NAME,
      })
    } catch (e) { console.warn('shortcut', e) }
  }
}

// ---- the window ---------------------------------------------------------------------------
function isOurs(url) {
  return port != null && (url.startsWith('http://127.0.0.1:' + port + '/') || url.startsWith('http://localhost:' + port + '/'))
}

function makeWindow() {
  const b = loadBounds()
  win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height, minWidth: 900, minHeight: 600,
    backgroundColor: '#16181c', title: APP_NAME, icon: fs.existsSync(ICON) ? ICON : undefined,
    autoHideMenuBar: true, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true,
      nodeIntegration: false, devTools: DEV, backgroundThrottling: false, spellcheck: false,
    },
  })
  if (b.maximized) win.maximize()
  win.once('ready-to-show', () => win.show())
  win.on('page-title-updated', (e) => { e.preventDefault(); win.setTitle(APP_NAME) })

  const wc = win.webContents
  wc.setWindowOpenHandler(({ url }) => {
    if (isOurs(url)) wc.downloadURL(url)
    else if (/^(https?|mailto):/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  wc.on('will-navigate', (e, url) => {
    if (isOurs(url) || url.startsWith('file:')) return
    e.preventDefault()
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url)
  })
  // The page asks before leaving with unsaved work (beforeunload). Electron cancels silently: ask here.
  wc.on('will-prevent-unload', (e) => {
    // Update installing / engine gone: the engine already autosaved, nothing to ask.
    if (quitting || port == null || !isOurs(wc.getURL())) { e.preventDefault(); return }
    const r = dialog.showMessageBoxSync(win, {
      // (Windows' message box is left-to-right: no sentence-final punctuation, it lands on the wrong side)
      type: 'question', buttons: ['לסגור', 'ביטול'], defaultId: 1, cancelId: 1, noLink: true, title: APP_NAME,
      message: 'יש עבודה שעוד לא נשמרה',
      detail: 'היא נשמרת אוטומטית וחוזרת בפתיחה הבאה',
    })
    // a confirmed reload (F5) is not leaving: only closing the window is
    if (r === 0) { if (closingWin) leaving = true; e.preventDefault() } else closingWin = false
  })
  wc.session.on('will-download', (e, item) => {
    const want = pendingSaves.get(item.getURL())
    if (want) {
      pendingSaves.delete(item.getURL())
      item.setSavePath(want.path)
      item.once('done', (ev, state) => want.resolve(state === 'completed' ? want.path : null))
      return
    }
    item.setSaveDialogOptions({
      title: 'שמירה', defaultPath: path.join(app.getPath('documents'), item.getFilename()),
    })
  })
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) {
      e.preventDefault()
      if (port != null && isOurs(wc.getURL())) wc.reload()
      else connect()
    }
    if (DEV && input.key === 'F12') wc.toggleDevTools()
  })
  win.on('close', () => { closingWin = true })
  win.on('close', saveBounds)
  win.on('closed', () => { win = null })
}

const pendingSaves = new Map()   // url -> {path, resolve}

ipcMain.on('hw:version', (e) => { e.returnValue = appVersion() })
ipcMain.handle('hw:openFiles', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'בחירת קבצי שמע / וידאו', properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'שמע / וידאו', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'wma', 'amr', 'mp4', 'mkv', 'mov', 'avi', 'wmv', 'webm', 'mpeg', 'mpg', '3gp', 'm4v', 'mts'] },
      { name: 'הכול', extensions: ['*'] },
    ],
  })
  return r.canceled ? [] : r.filePaths
})
ipcMain.handle('hw:saveFile', async (e, defaultName, url) => {
  if (typeof url !== 'string') return null
  const full = new URL(url, 'http://127.0.0.1:' + port + '/').toString()
  if (!isOurs(full)) return null
  const r = await dialog.showSaveDialog(win, {
    title: 'שמירה', defaultPath: path.join(app.getPath('documents'), String(defaultName || 'file')),
  })
  if (r.canceled || !r.filePath) return null
  return new Promise((resolve) => {
    pendingSaves.set(full, { path: r.filePath, resolve })
    win.webContents.downloadURL(full)
  })
})
ipcMain.on('hw:retry', () => { connect() })
ipcMain.on('hw:openLog', (e, p) => { if (typeof p === 'string' && p.endsWith('_log.txt')) shell.openPath(p) })

function start() {
  if (!DEV) Menu.setApplicationMenu(null)
  makeWindow()
  connect()
  setTimeout(ensureShortcuts, 3000)
}

app.on('window-all-closed', () => app.quit())
app.on('before-quit', (e) => {
  if (!engine) return
  e.preventDefault()
  leaving = true
  stopEngine().then(() => { engine = null; app.quit() })
})
