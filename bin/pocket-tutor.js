#!/usr/bin/env node
// pocket-tutor: the command line for the package.
//   pocket-tutor                  start the tray app (Windows): select text anywhere, press the hotkey
//   pocket-tutor explain [text]   explain text in the terminal (any OS); reads stdin when no text is given
//   pocket-tutor doctor           check the model, web search, math clips and git
//   pocket-tutor setup-visuals    optional: install ManimGL for math animations
const path = require('path')
const { spawn } = require('child_process')

const ROOT = path.join(__dirname, '..')
const HELP = `Pocket Tutor: select any text, get a short explanation in plain English.

  pocket-tutor                  start the tray app (Windows). Select text, press Ctrl+Alt+Space
  pocket-tutor explain [text]   explain text here in the terminal; reads stdin if no text is given
  pocket-tutor doctor           check the model, web search, math animations and git
  pocket-tutor setup-visuals    optional: install ManimGL, which draws math animations

Model: any OpenAI-compatible server. Examples (PowerShell):
  $env:OPENAI_API_KEY="..."                                            OpenAI
  $env:POCKET_TUTOR_BASE_URL="http://localhost:11434/v1"; $env:POCKET_TUTOR_MODEL="llama3.2"   Ollama, no key
  $env:AI_GATEWAY_API_KEY="..."                                        free Nemotron through Vercel
More: https://github.com/advaithsarva/pocket-tutor`

async function explain(args) {
  const config = require('../src/config')
  const model = require('../src/model')
  const { mask } = require('../src/privacy')
  let text = args.join(' ').trim()
  if (!text && !process.stdin.isTTY) { let s = ''; for await (const c of process.stdin) s += c; text = s.trim() }
  if (!text) { console.error('Nothing to explain. Pass some text, or pipe it in: echo "RMSNorm" | pocket-tutor explain'); return 2 }
  const cfg = config.load()
  if (!cfg.llm_key) { console.error('No model set up. Run: pocket-tutor doctor'); return 2 }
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
