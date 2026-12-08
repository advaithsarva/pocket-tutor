// Pocket Tutor: select text anywhere, press the hotkey, and a small black box at the cursor explains it.
//
//   hotkey ─▶ which window? (helper: fg) ─▶ privacy check ─▶ Ctrl+C (helper: copy) ─▶ read + restore clipboard
//          ─▶ box at the cursor ─▶ plan (model: concept, related ideas, web or not, code words, math or not)
//                               ─▶ code snippets (git grep in the window's project) ┐
//                               ─▶ context graph (what earlier lookups taught)      ├▶ answer (model, streamed)
//                               ─▶ web results, only for general ideas (no key)     ┘
//                               ─▶ remember the lookup in the graph; for math only, a ManimGL clip of the formula
//   The box shows only the explanation (and, for math, the clip). Close and minimize are its only buttons.
//   path:line in the answer opens the file in VS Code.
const { app, BrowserWindow, globalShortcut, clipboard, screen, ipcMain, shell, Tray, Menu, nativeImage } = require('electron')
const fs = require('fs')
const path = require('path')
const config = require('./config')
const { Native } = require('./native')
const { blocked, mask } = require('./privacy')
const project = require('./project')
const search = require('./search')
const model = require('./model')
const graph = require('./graph')
const visual = require('./visual')
const { placeNear, fitBox, BOX } = require('./place')
const { openUrl, openInEditor } = require('./browser')

const DOT = 48                               // minimized: a small "0" at the same spot
let cfg = config.load()
let native, popup, tray, detail
let pending = null   // the window you pressed the hotkey in with nothing selected: the next question is asked about it
let run = 0          // each hotkey press gets a number; work for an older press is dropped
let current = null   // { root } of the latest lookup, for opening code links
let minimized = null // the box's size before it was minimized
let last = null      // the latest finished lookup, for the detail window: { id, selection, where, plan, snippets, web, notes, video, detail }

// the self-test runs beside a normal copy: its own profile, no lock, no hotkey, no tray
const SELFTEST = process.env.POCKET_TUTOR_SELFTEST
if (SELFTEST) app.setPath('userData', path.join(require('os').tmpdir(), 'pocket-tutor-selftest'))
if (!SELFTEST && !app.requestSingleInstanceLock()) app.quit()
else app.whenReady().then(start)

const log = (...a) => console.log('[lens]', ...a)

function start() {
  app.setAppUserModelId('pocket-tutor')   // groups the windows under one taskbar entry with the lens icon
  native = new Native(log)
  createPopup()
  if (!SELFTEST) {
    createTray(); registerHotkey()
    console.log(`Pocket Tutor is running in the system tray.\nSelect text and press ${cfg.hotkey} to explain it. Press it with nothing selected to ask anything.\nQuit from the tray icon, or press Ctrl+C here.\n`)
  }
  ipcMain.on('open-url', (_e, url) => openUrl(url, cfg, shell))
  ipcMain.on('open-code', (_e, { file, line }) => current && openInEditor(current.root, file, line, shell))
  ipcMain.on('close', () => hide())
  ipcMain.on('fit', (_e, m) => fit(m && m.height, m && m.width))
  ipcMain.on('minimize', () => minimize())
  ipcMain.on('restore', () => restore())
  ipcMain.on('detail', () => openDetail().catch((e) => log('detail:', e.message)))
  ipcMain.on('ask', (_e, m) => ask(m).catch((e) => log('ask:', e.message)))
  ipcMain.on('detail-close', () => { if (detail && !detail.isDestroyed()) detail.hide() })
  if (SELFTEST) selfTest(SELFTEST)
}

// POCKET_TUTOR_SELFTEST=out.png npm start: render a sample lookup into the box, save a screenshot, quit.
// POCKET_TUTOR_SELFTEST_VIDEO=clip.mp4 adds a clip; POCKET_TUTOR_SELFTEST_MIN=1 also shoots the minimized dot.
// Checks the window and the renderer without keys or keystrokes.
function selfTest(out) {
  popup.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') log('popup:', e.message) })
  popup.webContents.once('did-finish-load', async () => {
    // POCKET_TUTOR_SELFTEST_STREAM=1: stream an answer word by word and log the box size as it goes;
    // the size must not change until the answer is done
    if (process.env.POCKET_TUTOR_SELFTEST_STREAM) {
      const words = ('**RMSNorm** keeps the numbers in a layer at a steady size. It divides each vector by its average size, the *root mean square*, then multiplies by a learned scale. '.repeat(4)).split(' ')
      show()
      send('state', { id: 1, phase: 'start' })
      const sizes = []
      for (let i = 1; i <= words.length; i += 4) {
        send('state', { id: 1, phase: 'answer', text: words.slice(0, i).join(' ') })
        await new Promise((r) => setTimeout(r, 150))
        sizes.push(popup.getSize().join('x'))
      }
      log('while writing', [...new Set(sizes)].join(' → '))
      send('state', { id: 1, phase: 'done' })
      await new Promise((r) => setTimeout(r, 1500))
      log('when done', popup.getSize().join('x'))
      fs.writeFileSync(out, (await popup.webContents.capturePage()).toPNG())
      return app.exit(0)
    }
    // POCKET_TUTOR_SELFTEST_SHAKE=1: stream a long answer into the detail window in small chunks and measure, after
    // every chunk, whether any block that was already on screen moved or vanished. Appending text must never do that.
    if (process.env.POCKET_TUTOR_SELFTEST_SHAKE) {
      last = { id: 1, selection: 'RMSNorm', where: {}, plan: { concept: 'RMSNorm', related: ['LayerNorm'] }, snippets: [], web: [], notes: [], video: null, detail: '' }
      await createDetail()
      detail.show()
      sendDetail({ id: 1, phase: 'start', title: 'RMSNorm', snippets: [], web: [], related: ['LayerNorm'], notes: [], video: null })
      const para = 'RMSNorm keeps the numbers in a layer at a steady size, so training stays stable and the next layer sees values it can use. '
      const doc = ['## What it is', para.repeat(3), '## How it works', '1. Square every number in the vector.\n2. Average the squares.\n3. Take the square root and divide.',
        '```python\nclass RMSNorm(nn.Module):\n    def forward(self, x):\n        return x / x.pow(2).mean(-1, keepdim=True).sqrt()\n```',
        'The scale is $\gamma \cdot \frac{x}{\sqrt{\frac{1}{d}\sum_i x_i^2}}$ for each vector.', '$$y = \frac{x}{\text{RMS}(x)} \cdot g$$',
        '## Why it matters', para.repeat(6), '## Example', para.repeat(4)].join('\n\n')
      const probe = `(() => [...document.querySelectorAll('h1,h2,h3,p,li,pre')].map((e) => [(e.textContent || '').trim().slice(0, 24), Math.round(e.getBoundingClientRect().top + window.scrollY)]))()`
      let prev = [], moved = 0, vanished = 0, frames = 0, shrank = 0, lastH = 0
      const lines = []
      for (let i = 40; i <= doc.length + 40; i += 40) {
        sendDetail({ id: 1, phase: 'answer', text: model.fixHeadings(doc.slice(0, i)) })
        await new Promise((r) => setTimeout(r, 140))
        const now = await detail.webContents.executeJavaScript(probe)
        frames++
        // the page must only grow while text is added: a shrink means something was drawn one way, then redrawn
        const h = await detail.webContents.executeJavaScript('document.documentElement.scrollHeight')
        if (h < lastH - 2) { shrank++; lines.push(`frame ${frames}: page got shorter ${lastH} -> ${h}`) }
        lastH = h
        // every block but the newest one was complete before this chunk: it must still be there, in the same place
        for (let k = 0; k < prev.length - 1; k++) {
          if (!now[k] || now[k][0] !== prev[k][0]) { vanished++; lines.push(`frame ${frames}: block ${k} "${prev[k][0]}" changed or vanished`); break }
          if (now[k][1] !== prev[k][1]) { moved++; lines.push(`frame ${frames}: block ${k} "${prev[k][0]}" moved ${prev[k][1]} -> ${now[k][1]}`) }
        }
        prev = now
      }
      sendDetail({ id: 1, phase: 'answer', text: model.fixHeadings(doc), done: true })
      log(`shake test: ${frames} frames, ${moved} moves of earlier blocks, ${vanished} vanished or rewritten blocks, ${shrank} times the page got shorter`)
      for (const l of lines.slice(0, 12)) log('  ', l)
      return app.exit(moved || vanished || shrank ? 1 : 0)
    }
    send('state', { id: 1, phase: 'start' })
    send('state', { id: 1, phase: 'sources', snippets: [{ file: 'src/model/norm.py', line: 7 }] })
    send('state', { id: 1, phase: 'answer', text: '**RMSNorm** keeps the numbers in a layer at a steady size. It divides each vector by its average size, the *root mean square*, so the $L^2 d$ attention cost is untouched.\n\n$$y = \\frac{x}{\\sqrt{\\mathrm{mean}(x^2) + \\epsilon}} \\cdot g$$\n\nIn your code, `src/model/norm.py:7` defines it as a small module with one learned scale $g$.' })
    const clip = process.env.POCKET_TUTOR_SELFTEST_VIDEO
    send('state', { id: 1, phase: 'done', drawing: !!clip })
    if (clip) send('state', { id: 1, phase: 'visual', video: `data:video/mp4;base64,${fs.readFileSync(clip).toString('base64')}` })
    show()
    await new Promise((r) => setTimeout(r, 3000))
    fs.writeFileSync(out, (await popup.webContents.capturePage()).toPNG())
    log('box size', popup.getSize().join('x'))
    if (process.env.POCKET_TUTOR_SELFTEST_DETAIL) {
      const video = clip ? `data:video/mp4;base64,${fs.readFileSync(clip).toString('base64')}` : null
      last = { id: 1, selection: 'RMSNorm', where: {}, plan: { concept: 'RMSNorm', related: ['LayerNorm', 'Pre-norm Transformer'] },
        snippets: [{ file: 'src/model/norm.py', line: 7, from: 5, code: 'import torch\n\nclass RMSNorm(nn.Module):\n    def __init__(self, d, eps=1e-6):\n        super().__init__()' }],
        web: [{ title: 'Root Mean Square Layer Normalization', url: 'https://arxiv.org/abs/1910.07467', site: 'arxiv.org' }],
        notes: ['- LayerNorm: normalizes with mean and variance'], video,
        detail: '## What it is\n\n**RMSNorm** keeps the numbers flowing through a layer at a steady size, so training stays stable.\n\n## How it works\n\n1. Square every number in the vector.\n2. Take the average of the squares.\n3. Take the square root: that is the *root mean square*.\n4. Divide every number by it, then multiply by a learned scale `g`.\n\n## In your code\n\n`src/model/norm.py:7` defines it as a small module with one learned scale.\n\n## Example\n\n```python\nx = [3, 4]\nrms = sqrt((9 + 16) / 2)  # 3.54\ny = [3 / 3.54, 4 / 3.54]  # [0.85, 1.13]\n```\n\n## Watch out for\n\n- `eps` stops a divide-by-zero when all numbers are 0.\n\n## Related ideas\n\n- LayerNorm, which also subtracts the mean.' }
      await openDetail()
      await new Promise((r) => setTimeout(r, 2500))
      fs.writeFileSync(out.replace(/\.png$/, '_detail.png'), (await detail.webContents.capturePage()).toPNG())
      log('detail size', detail.getSize().join('x'))
      quitting = true
    }
    if (process.env.POCKET_TUTOR_SELFTEST_MIN) {
      minimize()
      await new Promise((r) => setTimeout(r, 800))
      fs.writeFileSync(out.replace(/\.png$/, '_min.png'), (await popup.webContents.capturePage()).toPNG())
      log('dot size', popup.getSize().join('x'))
    }
    app.quit()
  })
}

function registerHotkey() {
  globalShortcut.unregisterAll()
  const ok = globalShortcut.register(cfg.hotkey, () => lookup().catch((e) => log('lookup failed:', e.message)))
  log(ok ? `hotkey ${cfg.hotkey}` : `could not register ${cfg.hotkey}; another app owns it. Set "hotkey" in ${config.FILE}`)
  if (tray) tray.setToolTip(ok ? `Pocket Tutor: select text, then ${cfg.hotkey}` : `Pocket Tutor: hotkey ${cfg.hotkey} is taken`)
}

// ---- the box ----------------------------------------------------------------------------------------

function createPopup() {
  popup = new BrowserWindow({
    width: BOX.minW, height: BOX.minH, show: false, frame: false, icon: lensIcon(256), resizable: false, skipTaskbar: true, alwaysOnTop: true,
    minimizable: false, maximizable: false, fullscreenable: false, backgroundColor: '#000000', transparent: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  popup.loadFile(path.join(__dirname, 'ui', 'popup.html'))
  // links never navigate the box itself
  popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  popup.webContents.on('will-navigate', (e) => e.preventDefault())
}

function hide() { if (popup && !popup.isDestroyed()) popup.hide() }

function show() {
  if (minimized) restore()
  const cursor = screen.getCursorScreenPoint()
  const area = screen.getDisplayNearestPoint(cursor).workArea
  // each lookup opens at one landscape size and keeps it while the answer is written; fit() runs once it is done
  const { x, y } = placeNear(cursor, BOX.work, area)
  popup.setBounds({ x, y, width: BOX.work.w, height: BOX.work.h })
  popup.show()
  popup.focus()
}

// the page says how tall its content is at the current width; the box follows, always wider than tall,
// widening when the text gets long (place.js fitBox), and kept on the screen
function fit(h, measuredAt) {
  if (!popup || popup.isDestroyed() || minimized) return
  const b = popup.getBounds()
  // a report measured before the last resize is stale; acting on it widened the box all the way to the maximum
  if (process.env.POCKET_TUTOR_DEBUG_FIT) log('fit', h, 'measured at', measuredAt, 'window', b.width)
  if (measuredAt && Math.abs(measuredAt - b.width) > 4) return
  const area = screen.getDisplayMatching(b).workArea
  // never bigger than it opened: a long answer scrolls
  const fitted = fitBox(Math.ceil(Number(h) || 0), b.width, area.width - 40)
  const w = Math.min(fitted.w, b.width), height = Math.min(fitted.h, b.height)
  const x = Math.max(area.x, Math.min(b.x, area.x + area.width - w))
  const y = Math.max(area.y, Math.min(b.y, area.y + area.height - height))
  if (w !== b.width || height !== b.height || x !== b.x || y !== b.y) popup.setBounds({ x, y, width: w, height })
}

function minimize() {
  if (!popup || popup.isDestroyed() || minimized) return
  minimized = popup.getBounds()
  send('mode', 'min')
  popup.setBounds({ x: minimized.x + minimized.width - DOT, y: minimized.y, width: DOT, height: DOT })
}

function restore() {
  if (!popup || popup.isDestroyed() || !minimized) return
  const b = minimized
  minimized = null
  popup.setBounds(b)
  send('mode', 'full')
}

const send = (channel, data) => { if (popup && !popup.isDestroyed()) popup.webContents.send(channel, data) }
const sendDetail = (data) => { if (detail && !detail.isDestroyed()) detail.webContents.send('detail', data) }

// ---- the detail window: a big landscape window with the full explanation and everything behind it ----

function createDetail() {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const w = Math.min(1180, area.width - 80), h = Math.min(Math.round(w * 0.62), area.height - 60)
  detail = new BrowserWindow({
    width: w, height: h, x: area.x + Math.round((area.width - w) / 2), y: area.y + Math.round((area.height - h) / 2),
    show: false, frame: false, icon: lensIcon(256), resizable: true, minWidth: 720, minHeight: 420, backgroundColor: '#000000', title: 'Pocket Tutor',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  detail.loadFile(path.join(__dirname, 'ui', 'popup.html'), { query: { view: 'detail' } })
  detail.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  detail.webContents.on('will-navigate', (e) => e.preventDefault())
  detail.on('close', (e) => { if (!quitting) { e.preventDefault(); detail.hide() } })
  return new Promise((r) => detail.webContents.once('did-finish-load', r))
}

async function openDetail() {
  if (!last) return
  const fresh = !detail || detail.isDestroyed()
  if (fresh) await createDetail()
  const L = last
  const start = () => sendDetail({ id: L.id, phase: 'start', title: L.plan.concept, snippets: L.snippets, web: L.web,
    related: L.plan.related, notes: L.notes, video: L.video })
  start()
  detail.show(); detail.focus()
  if (L.detail) return sendDetail({ id: L.id, phase: 'answer', text: L.detail, done: true })   // already written
  // more information, not just more room: gather wider before writing.
  // Twice the code snippets, more of the graph, and the web when the box didn't search (unless the words
  // only mean something in this project).
  if (!L.gathered) {
    L.gathered = true
    const [more, web] = await Promise.all([
      L.where.root ? project.searchCode(L.where.root, searchTerms(L.plan), { exact: firstLine(L.selection), max: cfg.max_snippets * 2, openFile: L.where.file }).catch(() => L.snippets) : L.snippets,
      L.web.length || !L.plan.query ? L.web : search.webSearch(L.plan.query, cfg, cfg.web_results).catch(() => []),
    ])
    L.snippets = more.length >= L.snippets.length ? more : L.snippets
    L.web = web
    const g = cfg.remember ? graph.load(config.GRAPH) : graph.empty()
    L.notes = graph.recall(g, `${L.plan.concept} ${L.plan.related.join(' ')} ${L.selection}`, L.where.root || null, 12)
    start()
  }
  try {
    const push = throttled((t) => sendDetail({ id: L.id, phase: 'answer', text: model.fixHeadings(t) }))
    let text
    try {
      text = await model.chat(cfg, cfg.model, model.detailMessages(L.selection, L.where, L.snippets, L.web, L.notes), {
        maxTokens: 8000, timeoutMs: 180000, onChunk: push })
    } finally { push.cancel() }
    L.detail = model.fixHeadings(text)
    sendDetail({ id: L.id, phase: 'answer', text: L.detail, done: true })
  } catch (e) { sendDetail({ id: L.id, phase: 'error', message: e.message }) }
}

// ---- follow-up questions: "I didn't understand", asked in the box or in the detail window ----
// The question is masked like the selection, the model is told the explanation it gave, and the answer streams
// back into the window it was asked in. One at a time per lookup; a new lookup drops it.
async function ask({ question, view }) {
  if (pending && view !== 'detail') {
    const { id, where, title } = pending
    pending = null
    const text = mask(String(question || '')).trim().slice(0, model.MAX_SELECTION)
    if (!text || id !== run) return
    where.root = project.workspaceRoot(where, title, cfg.roots)
    where.profile = project.profile(where.root)
    current = { root: where.root || null }
    send('state', { id, phase: 'start' })
    return log(await explain(id, text, where))
  }
  const L = last
  if (!L || L.asking || !cfg.llm_key) return
  const to = view === 'detail' ? sendDetail : (d) => send('state', d)
  const q = mask(String(question || '')).trim().slice(0, 500)
  const history = L.qa[view === 'detail' ? 'detail' : 'box']
  const explanation = view === 'detail' && L.detail ? L.detail : L.answer
  L.asking = true
  to({ id: L.id, phase: 'ask-start', q })
  try {
    const push = throttled((t) => last === L && to({ id: L.id, phase: 'ask-answer', text: t }))
    let text
    try {
      text = await model.chat(cfg, cfg.model, model.followupMessages(L.selection, L.where, L.snippets, L.web, L.notes, explanation, history, q), {
        maxTokens: 700, onChunk: push })
    } finally { push.cancel() }
    history.push({ q, a: text })
    if (last === L) { to({ id: L.id, phase: 'ask-answer', text }); to({ id: L.id, phase: 'ask-done' }) }
  } catch (e) { if (last === L) to({ id: L.id, phase: 'ask-error', message: e.message }) }
  finally { L.asking = false }
}

// Streamed text arrives on every token (dozens a second). Redrawing the whole Markdown each time made the text shake.
// This passes the latest value on at most once per `ms`; cancel() before the final send so a late one can't overwrite it.
function throttled(fn, ms = 120) {
  let lastRun = 0, timer = null, pending
  const run = () => { timer = null; lastRun = Date.now(); fn(pending) }
  const f = (v) => { pending = v; const wait = ms - (Date.now() - lastRun); if (wait <= 0) { clearTimeout(timer); run() } else if (!timer) timer = setTimeout(run, wait) }
  f.cancel = () => { clearTimeout(timer); timer = null }
  return f
}

let quitting = false
app.on('before-quit', () => { quitting = true })

// the app icon: a white lens on a dark rounded square, drawn into a BGRA bitmap at any size so no image file is needed
function lensIcon(n = 16) {
  const buf = Buffer.alloc(n * n * 4)
  const cx = n * 0.42, r = n * 0.26, w = Math.max(1.2, n * 0.075)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    // the dark rounded square
    const dx = Math.max(Math.abs(x + 0.5 - n / 2) - (n / 2 - n * 0.2), 0), dy = Math.max(Math.abs(y + 0.5 - n / 2) - (n / 2 - n * 0.2), 0)
    const inside = Math.hypot(dx, dy) <= n * 0.2
    if (!inside) continue
    let v = 0x14
    // the ring and the handle, anti-aliased by distance
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cx)
    const ring = Math.max(0, Math.min(1, w / 2 + 0.5 - Math.abs(d - r)))
    const t = ((x + 0.5 - cx) + (y + 0.5 - cx)) / Math.SQRT2 - r            // along the diagonal, from the ring outwards
    const across = Math.abs((x + 0.5 - cx) - (y + 0.5 - cx)) / Math.SQRT2
    const handle = t > -w * 0.2 && t < n * 0.26 ? Math.max(0, Math.min(1, w / 2 + 0.5 - across)) : 0
    const a = Math.max(ring, handle)
    v = Math.round(v + (0xf2 - v) * a)
    buf.set([v, v, v, 0xff], (y * n + x) * 4)
  }
  return nativeImage.createFromBitmap(buf, { width: n, height: n })
}

function createTray() {
  tray = new Tray(lensIcon(32))
  tray.setToolTip(`Pocket Tutor: select text, then ${cfg.hotkey}`)
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Explain selection (${cfg.hotkey})`, enabled: false },
    { label: 'Reload settings', click: () => { cfg = config.load(); registerHotkey() } },
    { label: 'Open settings folder', click: () => shell.openPath(config.HOME) },
    { label: 'Forget saved context', click: () => { try { fs.rmSync(config.GRAPH, { force: true }) } catch (e) { log('forget:', e.message) } } },
    { type: 'separator' },
    { label: 'Quit Pocket Tutor', click: () => app.quit() },
  ]))
}

// ---- the selection --------------------------------------------------------------------------------

// Copy what is selected in the window you were in, without losing what was on your clipboard.
// → { text, file }: the selected text, or the path of a file selected in File Explorer.
async function grabSelection(terminal) {
  const saved = { text: clipboard.readText(), html: clipboard.readHTML(), image: clipboard.readImage() }
  clipboard.clear()
  let text = '', file = ''
  try {
    await native.copy(terminal)
    for (let i = 0; i < 20 && !text && !file; i++) {  // apps take a moment to fill the clipboard
      await new Promise((r) => setTimeout(r, 40))
      text = clipboard.readText()
      // File Explorer copies a file as a file, not as text; Windows also offers its path as FileNameW.
      // shortcut: with several files selected only the first is read; read CF_HDROP if people ask for more.
      if (!text) file = clipboard.readBuffer('FileNameW').toString('ucs2').replace(/\0[\s\S]*$/, '')
    }
  } finally {
    const restore = {}
    if (saved.text) restore.text = saved.text
    if (saved.html) restore.html = saved.html
    if (!saved.image.isEmpty()) restore.image = saved.image
    if (Object.keys(restore).length) clipboard.write(restore)
    else clipboard.clear()
  }
  text = text.trim()
  return { text, file: file || project.filePath(text) }
}

// ---- one lookup -----------------------------------------------------------------------------------

const NO_MODEL = 'Pocket Tutor needs a model. Set an API key, or point it at any OpenAI-compatible server. Run pocket-tutor setup, or see the README.'

async function lookup() {
  const id = ++run
  const fresh = () => id === run
  let fg
  try { fg = await native.foreground() } catch (e) { log('foreground:', e.message); return }
  if (fg.pid === process.pid) return                    // the hotkey was pressed inside the box

  const why = blocked(fg.app, fg.title)
  const where = project.parseWindow(fg.app, fg.title)
  if (why) {
    send('state', { id, phase: 'blocked', message: `Pocket Tutor doesn't read text from ${why}.` })
    return show()
  }

  pending = null
  let { text: raw, file } = await grabSelection(where.kind === 'terminal')
  if (!fresh()) return
  if (file) {
    // a whole file: explain everything in it, searching the repository it sits in
    const whole = project.readWholeFile(file, model.MAX_FILE)
    if (!whole) {
      send('state', { id, phase: 'blocked', message: `Pocket Tutor doesn't read ${path.basename(file)}: it is a folder, a secret file, a binary file, or could not be opened.` })
      return show()
    }
    raw = whole.text.trim() || '(empty file)'
    Object.assign(where, { wholeFile: true, file: path.basename(file), language: project.language(file), truncated: whole.truncated, path: file })
  }
  if (!raw) {
    // nothing selected: the box opens as a question line, and what you type is explained like a selection
    if (!cfg.llm_key) { send('state', { id, phase: 'empty', message: NO_MODEL }); return show() }
    pending = { id, where, title: fg.title }
    send('state', { id, phase: 'ready' })
    return show()
  }
  const selection = mask(raw).slice(0, where.wholeFile ? model.MAX_FILE : model.MAX_SELECTION)
  where.root = where.wholeFile ? project.gitRoot(where.path) : project.workspaceRoot(where, fg.title, cfg.roots)
  where.profile = project.profile(where.root)
  current = { root: where.root || null }

  if (!cfg.llm_key) {
    send('state', { id, phase: 'empty', message: NO_MODEL })
    return show()
  }
  send('state', { id, phase: 'start' })
  show()
  const steps = await explain(id, selection, where)
  log(steps)
}

// selection → plan → code + graph + web → answer → remember → picture. Sends each phase to the box.
async function explain(id, selection, where) {
  const fresh = () => id === run
  const t0 = Date.now()
  const ms = () => `${Date.now() - t0} ms`

  // 1. The answer doesn't wait for the planner (a whole model call, 1-1.6 s, and the free tier's rate limit
  //    counts it). A quick plan made without the model starts the searches at once; the planner runs
  //    alongside and feeds what comes after the answer: the graph, the math clip and the detail window.
  const quick = model.quickPlan(selection, where)
  const planP = model.chat(cfg, cfg.plan_model, model.planMessages(selection, where), { json: true, maxTokens: 400, timeoutMs: 20000 })
    .then((r) => model.parsePlan(r, selection, where))
    .catch((e) => { log('plan:', e.message); return model.fallbackPlan(selection, where) })

  // 2. code, earlier context and the web, side by side. The web gets at most 2.5 s.
  const g = cfg.remember ? graph.load(config.GRAPH) : graph.empty()
  const notes = graph.recall(g, `${quick.concept} ${selection}`, where.root || null)
  const codeP = where.root
    ? project.searchCode(where.root, searchTerms(quick), { exact: firstLine(selection), max: cfg.max_snippets, openFile: where.file }).catch((e) => { log('code:', e.message); return [] })
    : Promise.resolve([])
  const webP = quick.web
    ? Promise.race([search.webSearch(quick.query, cfg, cfg.web_results), new Promise((res) => setTimeout(() => res([]), 2500))]).catch((e) => { log('web:', e.message); return [] })
    : Promise.resolve([])
  const [snippets, web] = await Promise.all([codeP, webP])
  if (!fresh()) return 'dropped after sources'
  const tPlan = ms()
  send('state', { id, phase: 'sources', snippets })

  // 3. the answer
  let answer = ''
  try {
    const push = throttled((text) => fresh() && send('state', { id, phase: 'answer', text }))
    try {
      answer = await model.chat(cfg, cfg.model, model.answerMessages(selection, where, snippets, web, notes), { maxTokens: 1200, onChunk: push })
    } finally { push.cancel() }
    if (fresh()) send('state', { id, phase: 'answer', text: answer })
  } catch (e) {
    if (fresh()) send('state', { id, phase: 'done', error: e.message })
    return `answer failed: ${e.message}`
  }
  if (!fresh()) return 'dropped after answer'
  // the planner has almost always finished by now; the box never waits more than 1.5 s more for it
  const plan = (await Promise.race([planP, new Promise((res) => setTimeout(() => res(null), 1500))])) || quick
  if (!fresh()) return 'dropped after plan'
  const wantsPicture = plan.math && !where.wholeFile && cfg.visuals && visual.available()
  last = { id, selection, where, plan, snippets, web, notes, video: null, detail: null, answer, qa: { box: [], detail: [] }, asking: false }
  if (plan === quick) planP.then((p) => { if (last && last.id === id) last.plan = p })
  send('state', { id, phase: 'done', drawing: wantsPicture })
  const tAnswer = ms()

  // 4. remember it: the concept, what it connects to, and where it sits in this project
  if (cfg.remember && answer) {
    try {
      const cited = snippets.filter((s) => answer.includes(`${s.file}:`))
      graph.save(config.GRAPH, graph.remember(g, { concept: plan.concept, summary: mask(graph.summaryOf(answer)), related: plan.related,
        files: (cited.length ? cited : snippets.slice(0, 2)).map((s) => ({ file: s.file, line: s.line })), root: where.root || null }))
    } catch (e) { log('graph:', e.message) }
  }

  // 5. math only: a short ManimGL clip that builds the formula and explains each part
  let drew = 'no clip'
  if (wantsPicture) {
    let video = null
    try {
      // the clip shows the selection's own formula, checked against docs/CLIP_RULES.md; one retry with the
      // problems listed, then whatever still breaks a rule is dropped. A wrong clip is worse than none (R10).
      const ask = async (problems) => visual.cleanSpec(model.parseJson(await model.chat(cfg, cfg.plan_model,
        model.formulaMessages(plan.concept, answer, selection, problems), { json: true, maxTokens: 600, timeoutMs: 20000 })))
      let spec = await ask([])
      let problems = visual.checkSpec(spec, selection)
      let tries = 1
      if (spec && problems.length && fresh()) { spec = await ask(problems); problems = visual.checkSpec(spec, selection); tries = 2 }
      spec = visual.settle(spec, problems)
      if (spec && fresh()) video = `data:video/mp4;base64,${(await visual.render(spec)).toString('base64')}`
      drew = spec ? `formula clip with ${spec.parts.length} parts after ${tries} ${tries > 1 ? 'tries' : 'try'} at ${ms()}`
        : `no clip (${problems.map((p) => p.msg).join('; ').slice(0, 160) || 'no formula'})`
    } catch (e) { drew = `math clip failed: ${e.message}${/trampoline|canonicalize|ENOENT/i.test(e.message) ? ' (run pocket-tutor setup-visuals again: the Python environment was moved or is broken)' : ''}` }
    if (fresh()) { send('state', { id, phase: 'visual', video }); if (last && last.id === id) last.video = video }
  }
  return `"${plan.concept}"${plan.fallback ? ' (simple plan)' : ''} | sources at ${tPlan} | web ${quick.web ? web.length : 'skipped'} | ${snippets.length} snippets | ${notes.length} notes | answer ${tAnswer} | ${drew}`
}

// what to look for in the project: the planner's words, or at least the idea's own name (notes and docs
// talk about ideas by name; a Markdown selection once got no search words at all)
function searchTerms(plan) {
  return plan.code_terms && plan.code_terms.length ? plan.code_terms : [plan.concept].filter(Boolean)
}

// the first line of a code selection, to find exactly where it sits in the project
function firstLine(selection) {
  const line = selection.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length >= 4)
  return line && line.length <= 120 ? line : null
}

app.on('will-quit', () => { globalShortcut.unregisterAll(); if (native) native.stop() })
app.on('window-all-closed', (e) => e.preventDefault())
