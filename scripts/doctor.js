// npm run doctor: checks the settings, the model key and model name, web search, the math clips, the
// context graph, Chrome and git. Prints which keys are set, never the keys themselves.
const fs = require('fs')
const { execFileSync } = require('child_process')
const config = require('../src/config')
const graph = require('../src/graph')
const visual = require('../src/visual')
const { findChrome } = require('../src/browser')
const { webSearch } = require('../src/search')

const ok = (m) => console.log(`  ok    ${m}`)
const bad = (m) => console.log(`  FIX   ${m}`)
const KEYS = { vercel: 'vercel.com → AI Gateway → API Keys (free)', gemini: 'aistudio.google.com/apikey (free)', groq: 'console.groq.com/keys' }

async function main() {
  const cfg = config.load()
  console.log(`Explain Lens doctor (settings: ${config.FILE})`)
  console.log(`  hotkey ${cfg.hotkey} · ${cfg.provider}: ${cfg.model}${cfg.plan_model !== cfg.model ? ` (planner ${cfg.plan_model})` : ''} · roots ${cfg.roots.join(', ')}`)

  if (!cfg.llm_key) bad(`no model key: set AI_GATEWAY_API_KEY (or "vercel_api_key" in the settings file). Get one at ${KEYS.vercel}`)
  else {
    try {
      // one tiny request: proves the key, the model name and that there is credit left
      const r = await fetch(`${cfg.base_url.replace(/\/$/, '')}/chat/completions`, { method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.llm_key}` },
        body: JSON.stringify({ model: cfg.model, messages: [{ role: 'user', content: 'Say ok.' }], max_tokens: 200 }) })
      let d = {}
      try { d = await r.json() } catch { /* not JSON */ }
      if (Array.isArray(d)) d = d[0] || {}   // Gemini wraps errors in a list
      if (r.ok) ok(`model ${cfg.model} answered`)
      else bad(`model ${cfg.model}: HTTP ${r.status} ${(d.error && (d.error.message || d.error.code)) || ''}`.trim() + (r.status === 401 || r.status === 403 ? `. Make a new key at ${KEYS[cfg.provider] || 'your provider'}` : ''))
    } catch (e) { bad(`could not reach ${cfg.base_url}: ${e.message}`) }
  }
  if (cfg.provider !== 'vercel') console.log(`        (the default is Nemotron 3.5 Lightning, free through Vercel's AI Gateway: set AI_GATEWAY_API_KEY from ${KEYS.vercel})`)

  try {
    const r = await webSearch('rotary position embedding', cfg.brave_key, 3)
    ;(r.length ? ok : bad)(`web search (${cfg.brave_key ? 'Brave' : 'DuckDuckGo, no key'}) gave ${r.length} results`)
  } catch (e) { bad(`web search failed: ${e.message}`) }

  if (!cfg.visuals) ok('math clips are off ("visuals": false)')
  else if (!visual.available()) bad('math clips need ManimGL: run npm run setup-visuals once')
  else {
    try {
      const t = Date.now()
      const mp4 = await visual.render({ title: 'Check', formula: 'a² + b² = c²', parts: [{ text: 'c²', note: 'the long side, squared' }] })
      ok(`ManimGL rendered a test clip (${Math.round(mp4.length / 1024)} KB in ${((Date.now() - t) / 1000).toFixed(1)} s)`)
    } catch (e) { bad(`ManimGL failed: ${e.message}`) }
  }

  if (!cfg.remember) ok('context graph is off ("remember": false)')
  else {
    const g = graph.load(config.GRAPH)
    ok(`context graph: ${Object.keys(g.nodes).length} nodes, ${g.edges.length} links${fs.existsSync(config.GRAPH) ? ` (${config.GRAPH})` : ' (made on the first lookup)'}`)
  }

  const chrome = findChrome(cfg.browser)
  chrome ? ok(`Chrome: ${chrome}`) : bad('Chrome not found; links will open in the default browser')
  try { ok(`git: ${execFileSync('git', ['--version'], { encoding: 'utf8' }).trim()}`) } catch { bad('git not found; code search falls back to a slower file walk') }
}

main()
