// pocket-tutor setup: ask which model to use, test it, save ~/.pocket-tutor/config.json. No JSON editing.
const fs = require('fs')
const readline = require('readline')
const config = require('./config')
const model = require('./model')

const CHOICES = [
  { id: 'vercel', label: 'Vercel AI Gateway (free Nemotron model)', key: 'vercel_api_key', hint: 'free key at https://vercel.com/ai-gateway' },
  { id: 'openai', label: 'OpenAI', key: 'openai_api_key', hint: 'https://platform.openai.com/api-keys' },
  { id: 'openrouter', label: 'OpenRouter', key: 'openrouter_api_key', hint: 'https://openrouter.ai/keys' },
  { id: 'gemini', label: 'Google Gemini', key: 'gemini_api_key', hint: 'https://aistudio.google.com/apikey' },
  { id: 'groq', label: 'Groq', key: 'groq_api_key', hint: 'https://console.groq.com/keys' },
  { id: 'ollama', label: 'Ollama on this computer (no key)', key: null, hint: 'install from https://ollama.com, then: ollama pull llama3.2' },
  { id: 'custom', label: 'Another OpenAI-compatible server (you give the address)', key: 'llm_api_key', hint: '' },
]

// the settings file content for an answer, kept pure so it can be tested
function buildSettings(existing, choice, { key = '', baseUrl = '', modelName = '' } = {}) {
  const next = { ...existing, provider: choice.id }
  if (choice.key && key) next[choice.key] = key
  if (choice.id === 'custom') next.base_url = baseUrl
  if (modelName) next.model = modelName
  return next
}

async function run() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  const ask = (q) => new Promise((res) => rl.question(q, (a) => res(a.trim())))
  try {
    console.log('Pocket Tutor setup\n\nWhich model should answer?')
    CHOICES.forEach((c, i) => console.log(`  ${i + 1}. ${c.label}`))
    const pick = CHOICES[Number(await ask('\nNumber: ')) - 1]
    if (!pick) { console.log('No choice made. Run pocket-tutor setup again.'); return 2 }
    if (pick.hint) console.log(`\nKey: ${pick.hint}`)
    const opts = {}
    if (pick.id === 'custom') opts.baseUrl = await ask('Server address (it ends in /v1), for example http://localhost:1234/v1: ')
    if (pick.key) opts.key = await ask('Paste the key (it is saved only in your settings file): ')
    opts.modelName = await ask('Model name (Enter for the default): ')
    let existing = {}
    try { existing = JSON.parse(fs.readFileSync(config.FILE, 'utf8')) } catch { /* new file */ }
    const settings = buildSettings(existing, pick, opts)

    const cfg = config.resolve(settings, {})
    if (!cfg.llm_key) { console.log('\nThat needs a key. Nothing saved. Run pocket-tutor setup again.'); return 2 }
    process.stdout.write('\nTesting the model... ')
    try {
      await model.chat(cfg, cfg.model, [{ role: 'user', content: 'Reply with the single word: ready' }], { maxTokens: 20, timeoutMs: 30000 })
      console.log('it answered.')
    } catch (e) {
      console.log(`failed: ${e.message}\nNothing saved. Check the key, the address and the model name, then run setup again.`)
      return 1
    }
    fs.mkdirSync(config.HOME, { recursive: true })
    fs.writeFileSync(config.FILE, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 })
    console.log(`Saved to ${config.FILE}.\nNext: pocket-tutor   (then select text anywhere and press Ctrl+Alt+Space)`)
    return 0
  } finally { rl.close() }
}

module.exports = { run, buildSettings, CHOICES }
