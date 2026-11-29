// diff, review, image and setup: pure pieces first, then each command end to end against a fake server.
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('http')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile, execFileSync } = require('child_process')
const tools = require('../src/tools')
const setup = require('../src/setup')
const config = require('../src/config')

const BIN = path.join(__dirname, '..', 'bin', 'pocket-tutor.js')

// built in pieces so secret scanners do not mistake the test data for a real key
const FAKE_KEY = 'sk-' + 'abcdefghijklmnopqrstuvwxyz' + '0123456789'

test('diff: secret files are dropped, keys masked, long diffs cut', () => {
  const raw = [
    'diff --git a/src/app.js b/src/app.js\n+const key = "' + FAKE_KEY + '"\n+run()\n',
    'diff --git a/.env b/.env\n+TOKEN=hunter2hunter2\n',
  ].join('')
  const out = tools.cleanDiff(raw)
  assert.match(out, /src\/app\.js/); assert.match(out, /run\(\)/)
  assert.doesNotMatch(out, /\.env|hunter2|abcdefghijklmnopqrstuvwxyz0123456789/)
  const long = tools.cleanDiff('diff --git a/x b/x\n' + '+let total = items.length\n'.repeat(tools.MAX_DIFF))
  assert.ok(long.length < tools.MAX_DIFF + 100); assert.match(long, /diff cut here/)
})

test('review: the most looked-up concepts with a summary are picked; a missing question gets a plain one', () => {
  const g = { nodes: {
    a: { type: 'concept', label: 'RMSNorm', count: 5, last: 1, summary: 'Scales a vector by its root mean square.' },
    b: { type: 'concept', label: 'softmax', count: 2, last: 2, summary: 'Turns scores into probabilities.' },
    c: { type: 'concept', label: 'no summary', count: 9, last: 3 },
    d: { type: 'file', label: 'x', count: 9, last: 3, summary: 'ignored' },
  }, edges: [] }
  const picked = tools.pickConcepts(g, 5)
  assert.deepEqual(picked.map((c) => c.label), ['RMSNorm', 'softmax'])
  const quiz = tools.parseQuiz('Here: {"questions":[{"concept":"rmsnorm","question":"Why divide by the RMS?"}]}', picked)
  assert.equal(quiz[0].question, 'Why divide by the RMS?')
  assert.equal(quiz[1].question, 'In your own words, what is softmax?')
  assert.equal(tools.parseQuiz('not json', picked).length, 2)
})

test('image: the request carries the picture; only real image types are accepted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-img-'))
  const png = path.join(dir, 'a.png'); fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const url = tools.imageDataUrl(png)
  assert.match(url, /^data:image\/png;base64,/)
  assert.throws(() => tools.imageDataUrl(path.join(dir, 'a.txt')), /png/)
  const m = tools.imageMessages(url, 'what is this?')
  assert.equal(m[1].content[1].type, 'image_url'); assert.equal(m[1].content[1].image_url.url, url)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('setup: the answer becomes a settings file for the chosen model', () => {
  const vercel = setup.CHOICES.find((c) => c.id === 'vercel'), ollama = setup.CHOICES.find((c) => c.id === 'ollama'), custom = setup.CHOICES.find((c) => c.id === 'custom')
  assert.deepEqual(setup.buildSettings({ roots: ['C:\\x'] }, vercel, { key: 'k1' }), { roots: ['C:\\x'], provider: 'vercel', vercel_api_key: 'k1' })
  assert.deepEqual(setup.buildSettings({}, ollama, { modelName: 'llama3.2' }), { provider: 'ollama', model: 'llama3.2' })
  const c = setup.buildSettings({}, custom, { key: 'k', baseUrl: 'http://localhost:1234/v1' })
  assert.equal(config.resolve(c, {}).base_url, 'http://localhost:1234/v1')
  assert.ok(config.resolve(c, {}).llm_key)
})

// a server that records what it was asked and replies by what the request looks like
function fake(seen) {
  return http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      const b = JSON.parse(raw); seen.push(b)
      const sys = b.messages[0].content
      const reply = /JSON/.test(sys) ? '{"questions":[{"concept":"RMSNorm","question":"Why divide by the RMS?"}]}'
        : /mark a student/.test(sys) ? 'Right. Well done.' : 'Looks fine.'
      if (b.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n`)
        return res.end('data: [DONE]\n\n')
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }))
    })
  })
}

function run(srv, home, args, input, cwd) {
  const env = { ...process.env, POCKET_TUTOR_HOME: home, POCKET_TUTOR_BASE_URL: `http://127.0.0.1:${srv.address().port}/v1`, POCKET_TUTOR_MODEL: 'm' }
  return new Promise((resolve) => {
    const p = execFile(process.execPath, [BIN, ...args], { env, cwd }, (e, so, se) => resolve({ code: e ? e.code : 0, out: so, err: se }))
    if (input != null) p.stdin.end(input)
  })
}

test('commands: diff, explain --image and review work end to end against a server', async () => {
  const seen = []
  const srv = fake(seen)
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-home-'))
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-repo-'))
  try {
    const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo })
    git('init', '-q'); fs.writeFileSync(path.join(repo, 'a.js'), 'let x = 1\n'); git('add', '.'); git('commit', '-qm', 'one')
    fs.writeFileSync(path.join(repo, 'a.js'), 'let x = 2\n'); fs.writeFileSync(path.join(repo, '.env'), 'K=1\n')

    let r = await run(srv, home, ['diff'], null, repo)
    assert.equal(r.code, 0, r.err); assert.match(r.out, /Looks fine/)
    assert.match(seen.at(-1).messages[1].content, /let x = 2/)

    const png = path.join(repo, 'p.png'); fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    r = await run(srv, home, ['explain', '--image', png, 'what is this?'], null, repo)
    assert.equal(r.code, 0, r.err)
    const parts = seen.at(-1).messages[1].content
    assert.equal(parts[0].text, 'what is this?'); assert.match(parts[1].image_url.url, /^data:image\/png;base64,/)

    r = await run(srv, home, ['review'], '', repo)
    assert.equal(r.code, 2); assert.match(r.err, /Nothing to review/)
    fs.writeFileSync(path.join(home, 'graph.json'), JSON.stringify({ version: 1, edges: [], nodes: { 'concept:rmsnorm': { type: 'concept', label: 'RMSNorm', count: 3, last: 1, summary: 'Scales by root mean square.' } } }))
    r = await run(srv, home, ['review'], 'because it keeps sizes steady\n', repo)
    assert.equal(r.code, 0, r.err); assert.match(r.out, /Why divide by the RMS\?/); assert.match(r.out, /Right\. Well done\./); assert.match(r.out, /1 of 1 right/)
  } finally { srv.close(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true }) }
})

test('vision: same provider and key; only the model name differs, and a setting overrides the preset', () => {
  const openai = config.resolve({}, { OPENAI_API_KEY: 'k' })
  assert.deepEqual([openai.vision_model, openai.base_url, openai.llm_key], ['gpt-4o-mini', 'https://api.openai.com/v1', 'k'])
  assert.equal(config.resolve({}, { AI_GATEWAY_API_KEY: 'k' }).vision_model, '', 'no vision model unless the provider has a known one')
  assert.equal(config.resolve({}, { AI_GATEWAY_API_KEY: 'k', POCKET_TUTOR_VISION_MODEL: 'some/vision-model' }).vision_model, 'some/vision-model')
  assert.equal(config.resolve({ vision_model: 'm2' }, { OPENAI_API_KEY: 'k' }).vision_model, 'm2')
})
