// "The codebase" = the project open in the window you selected from.
//   1. parseWindow: app + title → editor? which folder and file (VS Code / Cursor put "file - folder - Editor" in the title)
//   2. resolveFolder: folder name → a path (editor's recent-folder list, then a scan of the configured roots)
//   3. searchCode: the plan's code terms → a few snippets with file:line, never from secret files, masked
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')
const { secretFile, mask } = require('./privacy')

const EDITORS = new Set(['code', 'code - insiders', 'cursor', 'windsurf', 'vscodium'])
const TERMINALS = new Set(['windowsterminal', 'cmd', 'powershell', 'pwsh', 'conhost', 'wezterm-gui', 'alacritty', 'mintty'])

const LANG = {
  py: 'Python', ipynb: 'Python', js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript (React)',
  ts: 'TypeScript', tsx: 'TypeScript (React)', rs: 'Rust', go: 'Go', java: 'Java', c: 'C', h: 'C', cpp: 'C++', cc: 'C++',
  cs: 'C#', rb: 'Ruby', php: 'PHP', sql: 'SQL', r: 'R', md: 'Markdown', html: 'HTML', css: 'CSS', json: 'JSON',
  yml: 'YAML', yaml: 'YAML', toml: 'TOML', sh: 'Shell', ps1: 'PowerShell', tex: 'LaTeX', kt: 'Kotlin', swift: 'Swift',
}

function language(file) {
  const m = /\.([A-Za-z0-9]+)$/.exec(file || '')
  return m ? LANG[m[1].toLowerCase()] || m[1].toLowerCase() : null
}

// editor titles start with unsaved/spinner markers and may end with "[Administrator]"
function cleanTitle(title = '') {
  return String(title).replace(/^[\s●○◐◑◒◓⠁-⣿•*]+/u, '').replace(/\s+\[(Administrator|Extension Development Host)\]$/, '').trim()
}

function parseWindow(app, title) {
  const a = String(app || '').toLowerCase()
  const t = cleanTitle(title)
  if (EDITORS.has(a)) {
    const parts = t.split(' - ').map((s) => s.trim()).filter(Boolean)
    parts.pop() // editor name
    const folder = parts.length >= 2 ? parts[parts.length - 1] : parts[0] || null
    const file = parts.length >= 2 ? parts[0] : null
    return { kind: 'editor', app: a, folder, file, language: language(file), label: [folder, file].filter(Boolean).join(' · ') || t }
  }
  if (TERMINALS.has(a)) return { kind: 'terminal', app: a, label: t || a }
  const browser = /^(chrome|msedge|brave|firefox|opera|vivaldi|arc)$/.test(a)
  const page = t.replace(/\s+[-–—]\s+(Google Chrome|Microsoft\u200b?\s*Edge|Brave|Mozilla Firefox|Opera|Vivaldi)$/i, '')
  return { kind: browser ? 'browser' : 'app', app: a, label: page || a }
}

// ---- the workspace, found without asking ----------------------------------------------------------

// Terminals often put the folder in the title (C:\Projects\app, PS C:\Projects\app>). Only a folder that exists counts.
function terminalFolder(title) {
  const m = /[A-Za-z]:\\[^"*?<>|\r\n]*/.exec(String(title || ''))
  if (!m) return null
  let p = m[0].replace(/[>\s]+$/, '')
  while (p.length > 3) {
    try { if (fs.statSync(p).isDirectory()) return p } catch { /* try the parent */ }
    p = path.dirname(p)
  }
  return null
}

// The folder to search for the window you are in: the editor's project (from its title, else the folder it had open
// last), or a terminal's current folder. null for other apps.
function workspaceRoot(where, title, roots) {
  if (where.kind === 'editor') return (where.folder && resolveFolder(where.folder, roots)) || (!where.folder ? editorFolders()[0] || null : null)
  if (where.kind === 'terminal') return terminalFolder(title)
  return null
}

// A few lines about the project, so the model knows what it is even when no snippet matches: the README's start,
// package.json's name, description and dependencies, pyproject.toml's name. Masked like everything else.
function profile(root) {
  if (!root) return ''
  const read = (f, n = 4000) => { try { return fs.readFileSync(path.join(root, f), 'utf8').slice(0, n) } catch { return '' } }
  const out = [`Folder: ${path.basename(root)}`]
  try {
    const p = JSON.parse(read('package.json', 20000))
    out.push(`package.json: ${[p.name, p.description].filter(Boolean).join(': ')}`)
    const deps = Object.keys({ ...p.dependencies, ...p.devDependencies }).slice(0, 15)
    if (deps.length) out.push(`Dependencies: ${deps.join(', ')}`)
  } catch { /* no package.json */ }
  const py = /^name\s*=\s*"([^"]+)"/m.exec(read('pyproject.toml'))
  if (py) out.push(`Python project: ${py[1]}`)
  const readme = read('README.md').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 8).join(' ').slice(0, 500)
  if (readme) out.push(`README: ${readme}`)
  return mask(out.join('\n'))
}

// ---- folder name → path ---------------------------------------------------------------------------

function fileUriToPath(uri) {
  if (!/^file:\/\//i.test(uri || '')) return null
  let p = decodeURIComponent(uri.replace(/^file:\/\/\/?/i, ''))
  if (/^[a-z]:/i.test(p)) p = p[0].toUpperCase() + p.slice(1)
  return path.normalize(p)
}

// every folder the editors remember (VS Code and Cursor keep this in storage.json)
function editorFolders() {
  const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  const out = []
  for (const product of ['Code', 'Code - Insiders', 'Cursor', 'Windsurf', 'VSCodium']) {
    let d
    try { d = JSON.parse(fs.readFileSync(path.join(appdata, product, 'User', 'globalStorage', 'storage.json'), 'utf8')) } catch { continue }
    const ws = d.windowsState || {}
    const uris = [ws.lastActiveWindow && ws.lastActiveWindow.folder,
      ...(ws.openedWindows || []).map((w) => w.folder),
      ...((d.backupWorkspaces && d.backupWorkspaces.folders) || []).map((f) => f.folderUri)]
    for (const u of uris) { const p = fileUriToPath(u); if (p) out.push(p) }
  }
  return out
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', 'target', '.cache'])

// breadth-first, depth ≤ 3, so a name under C:\Projects\my-app\... is found without walking whole trees
function scanRoots(name, roots, maxDepth = 3) {
  const want = name.toLowerCase()
  let level = roots.filter((r) => { try { return fs.statSync(r).isDirectory() } catch { return false } })
  for (let depth = 0; depth <= maxDepth && level.length; depth++) {
    const next = []
    for (const dir of level) {
      if (path.basename(dir).toLowerCase() === want) return dir
      let entries = []
      try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }
      for (const e of entries) if (e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) next.push(path.join(dir, e.name))
    }
    level = next
  }
  return null
}

const cache = new Map()
function resolveFolder(name, roots, folders = editorFolders()) {
  if (!name) return null
  if (cache.has(name)) return cache.get(name)
  const exists = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }
  const hit = folders.find((p) => path.basename(p).toLowerCase() === name.toLowerCase() && exists(p)) || scanRoots(name, roots)
  if (hit) cache.set(name, hit)
  return hit
}

// ---- code search ----------------------------------------------------------------------------------

// "src/a.js:12:text" → { file, line, text }
function parseGrep(out) {
  const hits = []
  for (const raw of String(out || '').split(/\r?\n/)) {
    const m = /^(.+?):(\d+):(.*)$/.exec(raw)
    if (m) hits.push({ file: m[1], line: Number(m[2]), text: m[3] })
  }
  return hits
}

function gitGrep(root, terms) {
  // --untracked: new files you haven't committed yet count too (.gitignore still keeps node_modules etc. out)
  const args = ['-C', root, 'grep', '--untracked', '-n', '-I', '-i', '-F', '--max-count=3', ...terms.flatMap((t) => ['-e', t]),
    '--', '.', ':(exclude)*.lock', ':(exclude)package-lock.json', ':(exclude)*.min.*', ':(exclude)*.map']
  return new Promise((resolve) => {
    execFile('git', args, { timeout: 4000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err && err.code === 1) return resolve([])                    // no matches
      if (err && /not a git repository/i.test(stderr || '')) return resolve(null)
      resolve(err && !stdout ? null : parseGrep(stdout))
    })
  })
}

const TEXT_EXT = /\.(py|ipynb|js|mjs|cjs|jsx|ts|tsx|rs|go|java|c|h|cpp|cc|cs|rb|php|sql|r|md|html|css|json|ya?ml|toml|sh|ps1|tex|kt|swift|txt)$/i

// for folders that aren't git repositories: a bounded walk
function walkGrep(root, terms, limitFiles = 3000) {
  const want = terms.map((t) => t.toLowerCase())
  const hits = []
  const stack = [root]
  let seen = 0
  while (stack.length && seen < limitFiles && hits.length < 60) {
    const dir = stack.pop()
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) stack.push(p); continue }
      if (!TEXT_EXT.test(e.name) || secretFile(p)) continue
      seen++
      let text
      try { if (fs.statSync(p).size > 300 * 1024) continue; text = fs.readFileSync(p, 'utf8') } catch { continue }
      const lines = text.split(/\r?\n/)
      let n = 0
      for (let i = 0; i < lines.length && n < 3; i++) {
        const l = lines[i].toLowerCase()
        if (want.some((t) => l.includes(t))) { hits.push({ file: path.relative(root, p), line: i + 1, text: lines[i] }); n++ }
      }
    }
  }
  return hits
}

// pick snippets: the exact selected line first (in the open file, if it is there), then one hit per file
function pickHits(hits, terms, exact, max, openFile = null) {
  const open = openFile ? String(openFile).toLowerCase() : null
  const score = (h) => {
    const l = h.text.toLowerCase()
    let s = terms.filter((t) => l.includes(t.toLowerCase())).length
    if (exact && l.includes(exact.toLowerCase())) s += 10
    if (open && path.basename(h.file).toLowerCase() === open) s += 3
    if (/(^|[\\/])(test|tests|__tests__|spec)[\\/]/i.test(h.file)) s -= 0.5
    // real source beats notes about it
    if (/\.(py|js|mjs|cjs|jsx|ts|tsx|rs|go|java|c|h|cpp|cc|cs|rb|php|kt|swift|sh|ps1)$/i.test(h.file)) s += 1
    if (/(^|[\\/])(archive|docs?|notes?|third_party|vendor)[\\/]/i.test(h.file)) s -= 1
    return s
  }
  const seenFile = new Set()
  return hits
    .filter((h) => !secretFile(h.file))
    .sort((a, b) => score(b) - score(a))
    .filter((h) => (seenFile.has(h.file) ? false : seenFile.add(h.file)))
    .slice(0, max)
}

function withContext(root, hit, around = 3) {
  try {
    const lines = fs.readFileSync(path.join(root, hit.file), 'utf8').split(/\r?\n/)
    const from = Math.max(1, hit.line - around)
    const to = Math.min(lines.length, hit.line + around)
    return { file: hit.file.replace(/\\/g, '/'), line: hit.line, from, code: mask(lines.slice(from - 1, to).join('\n')).slice(0, around > 3 ? 3000 : 1200) }
  } catch {
    return { file: hit.file.replace(/\\/g, '/'), line: hit.line, from: hit.line, code: mask(hit.text).slice(0, 400) }
  }
}

// A folder made of git submodules (a repo made of submodules) keeps its code in other repos. git grep doesn't
// look inside them, and --recurse-submodules can't be combined with --untracked, so each is searched on its own.
function submodulePaths(root) {
  try {
    const text = fs.readFileSync(path.join(root, '.gitmodules'), 'utf8')
    return [...text.matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map((m) => m[1].replace(/\\/g, '/'))
      .filter((p) => !p.includes('..') && fs.existsSync(path.join(root, p, '.git'))).slice(0, 16)
  } catch { return [] }
}

async function searchCode(root, terms, { exact = null, max = 6, openFile = null } = {}) {
  const all = [...new Set([exact, ...terms].filter((t) => t && t.trim().length >= 2).map((t) => t.trim().slice(0, 120)))].slice(0, 6)
  if (!root || !all.length) return []
  const subs = submodulePaths(root)
  const found = await Promise.all([gitGrep(root, all), ...subs.map((sub) =>
    gitGrep(path.join(root, sub), all).then((h) => h && h.map((x) => ({ ...x, file: `${sub}/${x.file}` }))))])
  let hits = found[0] === null && !subs.length ? walkGrep(root, all) : found.flatMap((h) => h || [])
  // the line you selected gets more of the text around it: that's where you are reading
  return pickHits(hits, all, exact, max, openFile).map((h) =>
    withContext(root, h, exact && h.text.toLowerCase().includes(exact.toLowerCase()) ? 10 : 3))
}

// ---- a whole file, picked in File Explorer or selected as its path ----------------------------------

// A selection that is just the full path of an existing file ("C:\app\main.py", as Copy Path gives it) → that path
function filePath(text) {
  const t = String(text || '').trim().replace(/^["']|["']$/g, '')
  if (/[\r\n]/.test(t) || !path.isAbsolute(t)) return null
  try { return fs.statSync(t).isFile() ? t : null } catch { return null }
}

// The file's text, at most `max` characters, masked later like any selection.
// null for secret files (.env, keys), binaries and anything unreadable.
function readWholeFile(file, max) {
  if (!file || secretFile(file)) return null
  try {
    const st = fs.statSync(file)
    if (!st.isFile()) return null
    const size = st.size
    const buf = Buffer.alloc(Math.min(size, max * 4))
    const fd = fs.openSync(file, 'r')
    try { fs.readSync(fd, buf, 0, buf.length, 0) } finally { fs.closeSync(fd) }
    if (buf.includes(0)) return null                       // a NUL byte: not text
    const text = buf.toString('utf8')
    return { text: text.slice(0, max), truncated: text.length > max || size > buf.length }
  } catch { return null }
}

// The repository a file sits in, so its project can be searched like an editor's; null outside git
function gitRoot(file) {
  let dir = path.dirname(file)
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir
    const up = path.dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

module.exports = { terminalFolder, workspaceRoot, profile, parseWindow, cleanTitle, language, fileUriToPath, resolveFolder, scanRoots, parseGrep, pickHits, searchCode, submodulePaths, filePath, readWholeFile, gitRoot, EDITORS, TERMINALS }
