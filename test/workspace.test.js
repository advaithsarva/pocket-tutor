// Finding the workspace without being told, and the "nothing selected: ask anything" state.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const project = require('../src/project')
const model = require('../src/model')
const ui = require('../src/ui/state')

// Windows paths only: the tray app is Windows-only, and C:\ paths mean nothing on Linux CI
test('terminal: the folder in the window title is the workspace, but only if it exists', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-ws-'))
  fs.mkdirSync(path.join(dir, 'app'))
  assert.equal(project.terminalFolder(`PS ${path.join(dir, 'app')}>`), path.join(dir, 'app'))
  assert.equal(project.terminalFolder(path.join(dir, 'app', 'gone', 'deeper')), path.join(dir, 'app'), 'a missing subfolder falls back to its parent')
  assert.equal(project.terminalFolder('Windows PowerShell'), null)
  assert.deepEqual(project.workspaceRoot({ kind: 'app' }, 'Notepad', []), null)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('overview: name, dependencies and the start of the README, with secrets masked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-prof-'))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'shop', description: 'A small shop', dependencies: { express: '^5' } }))
  fs.writeFileSync(path.join(dir, 'README.md'), '# Shop\n\nSells things. Contact me@example.com\n')
  const p = project.profile(dir)
  assert.match(p, /shop: A small shop/); assert.match(p, /express/); assert.match(p, /Sells things/)
  assert.doesNotMatch(p, /me@example\.com/)
  assert.equal(project.profile(null), '')
  const msgs = model.answerMessages('app.use(x)', { label: 'app.js', profile: p }, [], [], [])
  assert.match(msgs[1].content, /Project overview:\nFolder:/)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('ready: with nothing selected the box waits for a question; the next lookup starts clean', () => {
  let st = ui.reduce(ui.fresh(3), { id: 3, phase: 'ready' })
  assert.equal(st.ready, true)
  st = ui.reduce(st, { id: 3, phase: 'start' })
  assert.equal(st.ready, false); assert.equal(st.busy, true)
  assert.equal(ui.reduce(st, { id: 4, phase: 'ready' }).answer, '')
})
