// Settings: ~/.explain-lens/config.json, then environment variables for the keys.
// No Electron here, so scripts/doctor.js and the tests can use it too.
const fs = require('fs')
const os = require('os')
const path = require('path')

const HOME = process.env.EXPLAIN_LENS_HOME || path.join(os.homedir(), '.explain-lens')
const FILE = path.join(HOME, 'config.json')
const GRAPH = path.join(HOME, 'graph.json')

// Any OpenAI-compatible endpoint works. The default is NVIDIA's Nemotron 3.5 Lightning through Vercel's
// AI Gateway, free as `nvidia/nemotron-3.5-lightning-free` (key: AI_GATEWAY_API_KEY). Gemini and Groq stay as
// presets for when only their key is set. The popup never names the model.
const PROVIDERS = {
  vercel: { base_url: 'https://ai-gateway.vercel.sh/v1', model: 'nvidia/nemotron-3.5-lightning-free', plan_model: 'nvidia/nemotron-3.5-lightning-free', fallback_model: null },
  // fallback_model answers when the main model says it is busy (Hydrogen often is, right after launch)
  // the plan is only a search query, so the fast lite model does it; Hydrogen writes the answer
  gemini: { base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-4-hydrogen', plan_model: 'gemini-flash-lite-latest', fallback_model: 'gemini-flash-lite-latest' },
  groq: { base_url: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', plan_model: 'openai/gpt-oss-20b', fallback_model: null },
}

const DEFAULTS = {
  hotkey: 'CommandOrControl+Shift+Space',
  provider: 'vercel',
  ...PROVIDERS.vercel,
  // where to look for a project folder when the editor's title only gives its name
  roots: ['C:\\Projects'],
  browser: null,                       // path to chrome.exe; found automatically when null
  max_snippets: 6,
  web_results: 5,
  visuals: true,                       // for math only: a short ManimGL clip of the formula (npm run setup-visuals)
  remember: true,                      // keep the context graph in ~/.explain-lens/graph.json
}

// file settings + environment → the settings the app uses. Pure, so tests can pass their own env.
function resolve(file = {}, env = {}) {
  const vercel = file.vercel_api_key || env.AI_GATEWAY_API_KEY || ''
  const gemini = file.gemini_api_key || env.GEMINI_API_KEY || env.GOOGLE_API_KEY || ''
  const groq = file.groq_api_key || env.GROQ_API_KEY || ''
  const custom = file.llm_api_key || env.EXPLAIN_LENS_LLM_KEY || ''
  // the provider: what the file says, else whichever key there is (Vercel first)
  const provider = file.provider || (custom && file.base_url ? 'custom' : vercel ? 'vercel' : gemini ? 'gemini' : groq ? 'groq' : 'vercel')
  const cfg = { ...DEFAULTS, ...(PROVIDERS[provider] || {}), ...file, provider }
  cfg.llm_key = custom || ({ vercel, gemini, groq }[provider] || '')
  // Brave is optional: without it, search goes through DuckDuckGo and Wikipedia with no key
  cfg.brave_key = file.brave_api_key || env.BRAVE_API_KEY || env.BRAVE_SEARCH_API_KEY || ''
  return cfg
}

function load() {
  let file = {}
  try { file = JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch { /* no config yet: defaults and env */ }
  return resolve(file, process.env)
}

module.exports = { load, resolve, HOME, FILE, GRAPH, DEFAULTS, PROVIDERS }
