// Search engine choice and result shapes. A local server stands in for SearXNG; no key or network is needed.
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('http')
const config = require('../src/config')
const search = require('../src/search')

test('search: DuckDuckGo is the default, keys and URLs switch it, an explicit choice wins', () => {
  assert.equal(config.resolve({}, {}).search_engine, 'duckduckgo')
  assert.equal(config.resolve({}, { GOOGLE_API_KEY: 'gemini-only' }).search_engine, 'duckduckgo', 'the Gemini key does not change search')
  assert.equal(config.resolve({}, { BRAVE_API_KEY: 'k' }).search_engine, 'brave')
  assert.equal(config.resolve({}, { SEARXNG_URL: 'http://localhost:8080' }).search_engine, 'searxng')
  assert.equal(config.resolve({ search_engine: 'duckduckgo' }, { BRAVE_API_KEY: 'k' }).search_engine, 'duckduckgo')
})

test('search: SearXNG results are turned into the same shape as the others', () => {
  assert.equal(search.normalizeSearxng({ results: [{ title: 't', url: 'https://b.org/p', content: 'c' }] })[0].site, 'b.org')
  assert.deepEqual(search.normalizeSearxng({}), [])
})

test('search: a SearXNG server gets ?q=…&format=json and its off-topic results are dropped', async () => {
  let url = ''
  const srv = http.createServer((req, res) => {
    url = req.url
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ results: [
      { title: 'RMSNorm explained', url: 'https://a.dev/x', content: 'root mean square norm' },
      { title: 'Cheap shoes', url: 'https://shop.example/s', content: 'buy shoes' }] }))
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  try {
    const out = await search.webSearch('RMSNorm', { search_engine: 'searxng', searxng_url: `http://127.0.0.1:${srv.address().port}` }, 5)
    assert.match(url, /q=RMSNorm&format=json/)
    assert.deepEqual(out.map((r) => r.site), ['a.dev'])
  } finally { srv.close() }
})
