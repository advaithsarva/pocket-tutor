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

test('whole file: a picked file is read whole, but never a secret, a binary or a folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-file-'))
  const code = path.join(dir, 'app.py'); fs.writeFileSync(code, 'def main():\n    print("hi")\n')
  fs.writeFileSync(path.join(dir, '.env'), 'KEY=1'); fs.writeFileSync(path.join(dir, 'img.png'), Buffer.from([137, 80, 0, 1]))
  assert.deepEqual(project.readWholeFile(code, 100), { text: 'def main():\n    print("hi")\n', truncated: false })
  assert.equal(project.readWholeFile(code, 5).truncated, true)
  assert.equal(project.readWholeFile(code, 5).text, 'def m')
  assert.equal(project.readWholeFile(path.join(dir, '.env'), 100), null)
  assert.equal(project.readWholeFile(path.join(dir, 'img.png'), 100), null)
  assert.equal(project.readWholeFile(dir, 100), null)
  // a selected path counts only when it is one line naming a file that exists
  assert.equal(project.filePath(`"${code}"`), code)
  assert.equal(project.filePath(dir), null)
  assert.equal(project.filePath(`${code}\nmore`), null)
  assert.equal(project.filePath('app.py'), null)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('whole file: the prompt asks for every part, and none of the file goes to web search', () => {
  const where = { label: 'Downloads', wholeFile: true, file: 'app.py', language: 'Python' }
  const text = 'def load_data(path):\n    return open(path).read()\n'
  const big = 'x'.repeat(model.MAX_SELECTION + 10)
  const msgs = model.answerMessages(big, where, [], [], [])
  assert.match(msgs[0].content, /whole file app\.py/)
  assert.ok(msgs[1].content.includes(big), 'a file is not cut at the selection limit')
  assert.match(model.detailMessages(text, where, [], [], [])[0].content, /every function, class or section/)
  const q = model.quickPlan(text, where)
  assert.equal(q.concept, 'app.py'); assert.equal(q.web, false); assert.equal(q.query, '')
  assert.equal(model.parsePlan('{"concept":"loader","web":true,"query":"load_data python"}', text, where).query, '')
  assert.equal(model.fallbackPlan(text, where).query, '')
})
