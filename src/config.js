// Settings: ~/.pocket-tutor/config.json, then environment variables for the keys.
// No Electron here, so scripts/doctor.js and the tests can use it too.
const fs = require('fs')
const os = require('os')
const path = require('path')

const HOME = process.env.POCKET_TUTOR_HOME || path.join(os.homedir(), '.pocket-tutor')
// settings from the first release (named explain-lens) move over once
if (!process.env.POCKET_TUTOR_HOME) {
  const old = path.join(os.homedir(), '.explain-lens')
  try { if (fs.existsSync(old) && !fs.existsSync(HOME)) fs.cpSync(old, HOME, { recursive: true }) } catch { /* start fresh */ }
}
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
  // Any OpenAI-compatible server works through these presets or through base_url + llm_api_key. Change `model` freely.
  openai: { base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini', plan_model: 'gpt-4o-mini', fallback_model: null, vision_model: 'gpt-4o-mini' },
  openrouter: { base_url: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini', plan_model: 'openai/gpt-4o-mini', fallback_model: null, vision_model: 'openai/gpt-4o-mini' },
  ollama: { base_url: 'http://localhost:11434/v1', model: 'llama3.2', plan_model: 'llama3.2', fallback_model: null },   // local, no key
}

const DEFAULTS = {
  hotkey: 'CommandOrControl+Alt+Space',
  provider: 'vercel',
  ...PROVIDERS.vercel,
  // where to look for a project folder when the editor's title only gives its name
  roots: ['C:\\Projects'],
  browser: null,                       // path to chrome.exe; found automatically when null
  max_snippets: 6,
  web_results: 5,
  visuals: true,                       // for math only: a short ManimGL clip of the formula (pocket-tutor setup-visuals)
  remember: true,                      // keep the context graph in ~/.pocket-tutor/graph.json
}

// A server on this machine needs no key (Ollama, LM Studio, llama.cpp, vLLM).
const isLocal = (url) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(String(url || ''))

// file settings + environment → the settings the app uses. Pure, so tests can pass their own env.
// Provider order when none is named: your own endpoint (POCKET_TUTOR_BASE_URL or OPENAI_BASE_URL), then the
// first key found: Vercel, OpenAI, OpenRouter, Gemini, Groq.
function resolve(file = {}, env = {}) {
  const keys = {
    vercel: file.vercel_api_key || env.AI_GATEWAY_API_KEY || '',
    openai: file.openai_api_key || env.OPENAI_API_KEY || '',
    openrouter: file.openrouter_api_key || env.OPENROUTER_API_KEY || '',
    gemini: file.gemini_api_key || env.GEMINI_API_KEY || env.GOOGLE_API_KEY || '',
    groq: file.groq_api_key || env.GROQ_API_KEY || '',
  }
  const custom = file.llm_api_key || env.POCKET_TUTOR_LLM_KEY || ''
  const baseUrl = file.base_url || env.POCKET_TUTOR_BASE_URL || env.OPENAI_BASE_URL || ''
  const named = file.provider || env.POCKET_TUTOR_PROVIDER || ''
  const firstKey = Object.keys(keys).find((p) => keys[p])
  // a base_url of your own beats the presets: OPENAI_API_KEY + OPENAI_BASE_URL is the usual way to point at another server
  const provider = named || (baseUrl ? 'custom' : firstKey || 'vercel')
  const cfg = { ...DEFAULTS, ...(PROVIDERS[provider] || {}), ...file, provider }
  if (baseUrl) cfg.base_url = baseUrl
  const model = file.model || env.POCKET_TUTOR_MODEL
  if (model) { cfg.model = model; cfg.plan_model = file.plan_model || env.POCKET_TUTOR_PLAN_MODEL || model; cfg.fallback_model = null }
  // Images go to the same endpoint with the same key. Only the model name differs, so one provider covers both.
  cfg.vision_model = file.vision_model || env.POCKET_TUTOR_VISION_MODEL || cfg.vision_model || ''
  cfg.llm_key = custom || keys[provider] || (provider === 'custom' ? env.OPENAI_API_KEY || '' : '') || (isLocal(cfg.base_url) ? 'local' : '')
  // Brave is optional: without it, search goes through DuckDuckGo and Wikipedia with no key
  cfg.brave_key = file.brave_api_key || env.BRAVE_API_KEY || env.BRAVE_SEARCH_API_KEY || ''
  // Search engines: duckduckgo (no key, the default), brave (key), searxng (your own instance).
  cfg.searxng_url = file.searxng_url || env.SEARXNG_URL || ''
  cfg.search_engine = file.search_engine || env.POCKET_TUTOR_SEARCH ||
    (cfg.brave_key ? 'brave' : cfg.searxng_url ? 'searxng' : 'duckduckgo')
  return cfg
}

function load() {
  let file = {}
  try { file = JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch { /* no config yet: defaults and env */ }
  return resolve(file, process.env)
}

module.exports = { load, resolve, isLocal, HOME, FILE, GRAPH, DEFAULTS, PROVIDERS }
