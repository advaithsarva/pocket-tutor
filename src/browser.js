// Opens links in a new Chrome window (falls back to the default browser), and code hits in VS Code.
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')

function findChrome(configured) {
  const candidates = [configured,
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe')]
  return candidates.find((p) => p && fs.existsSync(p)) || null
}

const isWeb = (url) => /^https?:\/\//i.test(String(url || ''))

function openUrl(url, cfg, shell) {
  if (!isWeb(url)) return false
  const chrome = findChrome(cfg.browser)
  if (chrome) {
    const child = spawn(chrome, ['--new-window', url], { detached: true, stdio: 'ignore', windowsHide: false })
    child.on('error', () => shell.openExternal(url))
    child.unref()
  } else {
    shell.openExternal(url)
  }
  return true
}

// vscode://file/C:/path/file.js:12 opens the file at that line in VS Code
function openInEditor(root, file, line, shell) {
  if (!root || !file) return false
  const full = path.resolve(root, file)
  if (!full.startsWith(path.resolve(root) + path.sep)) return false
  shell.openExternal(`vscode://file/${full.replace(/\\/g, '/')}:${Number(line) || 1}`)
  return true
}

module.exports = { openUrl, openInEditor, findChrome, isWeb }
