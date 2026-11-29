// Any OpenAI-compatible server: provider choice from settings and environment, and a client that copes with
// servers that reject a parameter. A fake server stands in for the real ones, so no key or network is needed.
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('http')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const config = require('../src/config')
const model = require('../src/model')

test('providers: your own endpoint beats presets, local servers need no key, keys pick a preset', () => {
  assert.equal(config.resolve({}, { OPENAI_API_KEY: 'k' }).provider, 'openai')
  assert.equal(config.resolve({}, { OPENAI_API_KEY: 'k' }).model, 'gpt-4o-mini')
  assert.equal(config.resolve({}, { OPENROUTER_API_KEY: 'k' }).base_url, 'https://openrouter.ai/api/v1')
  assert.equal(config.resolve({}, { AI_GATEWAY_API_KEY: 'k', OPENAI_API_KEY: 'o' }).provider, 'vercel')
  const own = config.resolve({}, { OPENAI_API_KEY: 'k', OPENAI_BASE_URL: 'https://example.invalid/v1', POCKET_TUTOR_MODEL: 'm1' })
  assert.deepEqual([own.provider, own.base_url, own.model, own.plan_model, own.llm_key], ['custom', 'https://example.invalid/v1', 'm1', 'm1', 'k'])
  const local = config.resolve({}, { POCKET_TUTOR_BASE_URL: 'http://localhost:11434/v1', POCKET_TUTOR_MODEL: 'llama3.2' })
  assert.ok(local.llm_key, 'a localhost server works without a key')
  assert.equal(config.resolve({}, {}).llm_key, '', 'nothing configured: no key, so the app says what to set')
  assert.equal(config.isLocal('https://localhost.evil.com/v1'), false)
})

// a strict server: no max_tokens (newer OpenAI models), no custom temperature, streams Server-Sent Events
function strictServer(seen) {
  return http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      const b = JSON.parse(raw)
      seen.push(Object.keys(b))
      const bad = (msg) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: msg } })) }
      if ('max_tokens' in b) return bad("Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.")
      if ('temperature' in b) return bad("Unsupported value: 'temperature' does not support 0.2 with this model.")
      if (b.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        for (const w of ['It ', 'works.']) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`)
        return res.end('data: [DONE]\n\n')
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: 'It works.' } }] }))
    })
  })
}

test('client: adapts to a server that rejects max_tokens and temperature, streaming and not', async () => {
  const seen = []
  const srv = strictServer(seen)
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const cfg = { base_url: `http://127.0.0.1:${srv.address().port}/v1`, llm_key: 'k', fallback_model: null }
  try {
    assert.equal(await model.chat(cfg, 'gpt-5', [{ role: 'user', content: 'hi' }]), 'It works.')
    let last = ''
    assert.equal(await model.chat(cfg, 'gpt-5', [{ role: 'user', content: 'hi' }], { onChunk: (t) => { last = t } }), 'It works.')
    assert.equal(last, 'It works.')
    assert.ok(seen.flat().includes('max_completion_tokens'))
  } finally { srv.close() }
})

test('terminal: pocket-tutor explain works end to end against an OpenAI-compatible server', async () => {
  const srv = strictServer([])
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  try {
    const out = await new Promise((resolve, reject) => {
      const env = { ...process.env, POCKET_TUTOR_HOME: path.join(os.tmpdir(), 'pocket-tutor-cli-test'), POCKET_TUTOR_BASE_URL: `http://127.0.0.1:${srv.address().port}/v1`, POCKET_TUTOR_MODEL: 'gpt-5' }
      require('child_process').execFile(process.execPath, [path.join(__dirname, '..', 'bin', 'pocket-tutor.js'), 'explain', 'RMSNorm'], { env }, (e, so, se) => e ? reject(new Error(se || e.message)) : resolve(so))
    })
    assert.equal(out.trim(), 'It works.')
  } finally { srv.close() }
  assert.match(execFileSync(process.execPath, [path.join(__dirname, '..', 'bin', 'pocket-tutor.js'), 'help'], { encoding: 'utf8' }), /OpenAI-compatible/)
})
