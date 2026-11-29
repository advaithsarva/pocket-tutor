// explain-lens doctor: checks the settings, the model key and model name, web search, the math clips, the
// context graph, Chrome and git. Prints which keys are set, never the keys themselves.
const fs = require('fs')
const { execFileSync } = require('child_process')
const config = require('../src/config')
const model = require('../src/model')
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

  if (!cfg.llm_key) bad(`no model set up. Any OpenAI-compatible server works. Pick one:
        OPENAI_API_KEY (OpenAI) · OPENROUTER_API_KEY · AI_GATEWAY_API_KEY (free Nemotron: ${KEYS.vercel})
        or a local server with no key: EXPLAIN_LENS_BASE_URL=http://localhost:11434/v1 and EXPLAIN_LENS_MODEL=llama3.2 (Ollama)`)
  else {
    try {
      // one tiny request through the app's own client: proves the key, the model name and that there is credit left
      await model.chat(cfg, cfg.model, [{ role: 'user', content: 'Say ok.' }], { maxTokens: 200, timeoutMs: 30000 })
      ok(`model ${cfg.model} answered (${cfg.base_url})`)
    } catch (e) { bad(`model ${cfg.model} at ${cfg.base_url}: ${e.message}`) }
  }

  try {
    const r = await webSearch('rotary position embedding', cfg, 3)
    ;(r.length ? ok : bad)(`web search (${cfg.search_engine}) gave ${r.length} results`)
  } catch (e) { bad(`web search failed: ${e.message}`) }

  if (!cfg.visuals) ok('math clips are off ("visuals": false)')
  else if (!visual.available()) bad('math clips need ManimGL (optional): run explain-lens setup-visuals once')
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
