#!/usr/bin/env node
// pocket-tutor: the command line for the package.
//   pocket-tutor                  start the tray app (Windows): select text anywhere, press the hotkey
//   pocket-tutor explain [text]   explain text in the terminal (any OS); reads stdin when no text is given
//   pocket-tutor setup            pick a model and save it (no JSON editing)
//   pocket-tutor diff [git args]  what a code change does and what could break
//   pocket-tutor review           a short quiz on what you keep looking up
//   pocket-tutor explain --image file.png   explain a screenshot (needs a model that reads images)
//   pocket-tutor doctor           check the model, web search, math clips and git
//   pocket-tutor setup-visuals    optional: install ManimGL for math animations
const path = require('path')
const { spawn } = require('child_process')

const ROOT = path.join(__dirname, '..')
const HELP = `Pocket Tutor: select any text, get a short explanation in plain English.

  pocket-tutor                  start the tray app (Windows). Select text, press Ctrl+Alt+Space
  pocket-tutor explain [text]   explain text here in the terminal; reads stdin if no text is given
  pocket-tutor setup            pick a model and save it, no JSON editing
  pocket-tutor diff [git args]  explain a code change and what could break (default: all uncommitted changes)
  pocket-tutor review           a short quiz on the things you keep looking up
  pocket-tutor explain --image file.png   explain a screenshot or chart (needs a model that reads images)
  pocket-tutor doctor           check the model, web search, math animations and git
  pocket-tutor setup-visuals    optional: install ManimGL, which draws math animations

Model: any OpenAI-compatible server. Examples (PowerShell):
  $env:OPENAI_API_KEY="..."                                            OpenAI
  $env:POCKET_TUTOR_BASE_URL="http://localhost:11434/v1"; $env:POCKET_TUTOR_MODEL="llama3.2"   Ollama, no key
  $env:AI_GATEWAY_API_KEY="..."                                        Vercel AI Gateway
More: https://github.com/advaithsarva/pocket-tutor`

function stream(model, cfg, messages, maxTokens = 1200, name = cfg.model) {
  let shown = 0
  return model.chat(cfg, name, messages, { maxTokens, onChunk: (t) => { process.stdout.write(t.slice(shown)); shown = t.length } })
    .then((out) => { process.stdout.write(out.slice(shown) + '\n'); return 0 })
}

function ready() {
  const cfg = require('../src/config').load()
  if (!cfg.llm_key) { console.error('No model set up. Run: pocket-tutor setup'); return null }
  return cfg
}

async function diff(args) {
  const model = require('../src/model'), tools = require('../src/tools')
  const cfg = ready(); if (!cfg) return 2
  let d
  try { d = tools.readDiff(args) } catch (e) { console.error(`Could not read the diff: ${e.stderr ? String(e.stderr).trim() : e.message}`); return 2 }
  if (!d.trim()) { console.error('No changes to explain.'); return 2 }
  try { return await stream(model, cfg, tools.diffMessages(d, require('../src/project').profile(process.cwd()))) }
  catch (e) { console.error(`Could not explain this: ${e.message}`); return 1 }
}

async function review() {
  const model = require('../src/model'), tools = require('../src/tools'), config = require('../src/config'), graph = require('../src/graph')
  const cfg = ready(); if (!cfg) return 2
  const concepts = tools.pickConcepts(graph.load(config.GRAPH))
  if (!concepts.length) { console.error('Nothing to review yet. Look a few things up first, then run this again.'); return 2 }
  const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout })
  // read lines from a queue made up front, so piped input that ends early still works
  const lines = rl[Symbol.asyncIterator]()
  const ask = async (q) => { process.stdout.write(q); const l = await lines.next(); return l.done ? '' : l.value }
  try {
    const quiz = tools.parseQuiz(await model.chat(cfg, cfg.model, tools.quizMessages(concepts), { json: true, maxTokens: 600 }), concepts)
    let n = 0
    for (const q of quiz) {
      const a = (await ask(`
${q.concept}: ${q.question}
> `)).trim()
      const g = await model.chat(cfg, cfg.model, tools.gradeMessages(q, a), { maxTokens: 120 })
      console.log(g); if (/^right/i.test(g)) n++
    }
    console.log(`
${n} of ${quiz.length} right.`)
    return 0
  } catch (e) { console.error(`Could not run the review: ${e.message}`); return 1 }
  finally { rl.close() }
}

async function explain(args) {
  const config = require('../src/config')
  const model = require('../src/model')
  const { mask } = require('../src/privacy')
  const at = args.indexOf('--image')
  if (at >= 0) {
    const tools = require('../src/tools')
    const file = args[at + 1]
    if (!file) { console.error('Pass the image: pocket-tutor explain --image screenshot.png ["a question"]'); return 2 }
    const cfg = ready(); if (!cfg) return 2
    try {
      const q = mask(args.filter((_, i) => i !== at && i !== at + 1).join(' ').trim())
      return await stream(model, cfg, tools.imageMessages(tools.imageDataUrl(file), q), 1200, cfg.vision_model || cfg.model)
    } catch (e) { console.error(`Could not explain this image: ${String(e.message).replace(/\.$/, '')}. The model may not read images. Set POCKET_TUTOR_VISION_MODEL to an image-capable model offered by the same provider.`); return 1 }
  }
  let text = args.join(' ').trim()
  if (!text && !process.stdin.isTTY) { let s = ''; for await (const c of process.stdin) s += c; text = s.trim() }
  if (!text) { console.error('Nothing to explain. Pass some text, or pipe it in: echo "RMSNorm" | pocket-tutor explain'); return 2 }
  const cfg = config.load()
  if (!cfg.llm_key) { console.error('No model set up. Run: pocket-tutor setup'); return 2 }
  const selection = mask(text).slice(0, model.MAX_SELECTION)
  let shown = 0
  try {
    const out = await model.chat(cfg, cfg.model, model.answerMessages(selection, { label: 'terminal' }, [], [], []), {
      maxTokens: 1200, onChunk: (t) => { process.stdout.write(t.slice(shown)); shown = t.length } })
    process.stdout.write(out.slice(shown) + '\n')
    return 0
  } catch (e) { console.error(`Could not explain this: ${e.message}`); return 1 }
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') return console.log(HELP)
  if (cmd === 'explain') return process.exit(await explain(rest))
  if (cmd === 'setup') return process.exit(await require('../src/setup').run())
  if (cmd === 'diff') return process.exit(await diff(rest))
  if (cmd === 'review') return process.exit(await review())
  if (cmd === 'doctor') return require('../scripts/doctor.js')
  if (cmd === 'setup-visuals') return require('../scripts/setup-visuals.js')
  if (cmd && cmd !== 'start') { console.error(`Unknown command "${cmd}".\n\n${HELP}`); return process.exit(2) }
  if (process.platform !== 'win32') { console.error('The tray app needs Windows (it reads the selection with Windows APIs). The terminal command works everywhere: pocket-tutor explain "text"'); return process.exit(1) }
  // a detached Electron process, so the terminal is free again
  const child = spawn(require('electron'), [ROOT], { detached: true, stdio: 'ignore', windowsHide: false })
  child.unref()
  console.log('Pocket Tutor is running in the system tray. Select text anywhere and press Ctrl+Alt+Space.')
}

main()
