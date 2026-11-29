# Explain Lens: select any text, get a simple explanation (free AI study tool for Windows and VS Code)

**Explain Lens is a free desktop tool that explains whatever you select.** Highlight a word, a line of code, an error message or a formula in VS Code, your browser, a PDF or any Windows app, press **Ctrl+Shift+Space**, and a small black box opens at your cursor with a short answer in plain English. Built for students, self-learners and developers who keep hitting words they do not understand.

> Keywords: explain selected text, AI tutor, study helper, ELI5, code explainer, VS Code extension alternative, explain error messages, math formula animation, free LLM, Nemotron, Windows desktop app, Electron.

## Why people use it

- **No tab switching.** Select, press the hotkey, read. The answer shows up where you are looking.
- **Explains *your* code.** In VS Code, Cursor, Windsurf and VSCodium it searches your project (and your notes) and points to `path:line`.
- **Plain English.** Short sentences, everyday words, a tiny example. Not a wall of jargon.
- **Ask again if you did not get it.** A follow-up line under every answer: type a question, or press Enter on an empty line for "explain it simpler".
- **Go deeper with one click.** "Explain in detail" writes a 1,200 to 2,000 word lesson with an analogy, the maths worked with small numbers, a commented example, a comparison table and practice questions.
- **Maths that moves.** For formulas it builds a short animation, piece by piece, in the style of a maths video.
- **Remembers what you learned.** It keeps a small local graph of ideas you looked up, so the next answer builds on the last.
- **Free to run.** The default model is free through Vercel AI Gateway. Bring your own key, or use Gemini, Groq or any OpenAI-compatible endpoint.
- **Private by design.** Keys, tokens and emails are masked before anything leaves your laptop. Password managers and private windows are never read. See [Privacy](#privacy).

## What it looks like

A small landscape box with the explanation and four things you can do: ask a follow-up, explain in detail, minimize to a small "0", or close with Esc. It never shows search results, sources or model names.

## Quick start (Windows 10 or 11)

You need [Node.js 24+](https://nodejs.org) and [git](https://git-scm.com). Python 3.12 is only needed for the math animations.

```powershell
git clone https://github.com/advaithsarva/explain-lens.git
cd explain-lens
npm install
npm run setup-visuals   # optional, once: math animations (ManimGL and ffmpeg)
npm run doctor          # checks your key, model, web search, math clips and git
npm start               # builds the box and runs in the system tray
```

Then select some text anywhere and press **Ctrl+Shift+Space**.

**You need one free key.** The default model is NVIDIA's Nemotron 3.5 Lightning, free through Vercel's AI Gateway as `nvidia/nemotron-3.5-lightning-free`:

1. Sign in at [vercel.com](https://vercel.com), open **AI Gateway, then API Keys**, and create a key.
2. Save it as a user environment variable and restart the terminal:
   ```powershell
   setx AI_GATEWAY_API_KEY "your-key"
   ```
   or put `"vercel_api_key": "your-key"` in `%USERPROFILE%\.explain-lens\config.json`.

Your key stays on your machine. This repository contains no keys.

## How an explanation is made

```
select text, press Ctrl+Shift+Space
   |- which window are you in?   VS Code: the project folder and file, from the title
   |- copy the selection          your clipboard is put back afterwards
   |- code     git grep in that project and its notes, with file:line
   |- graph    what your earlier lookups taught
   |- web      short prose selections only (not code): DuckDuckGo, no key needed
   |- answer   all of it combined into one explanation, streamed into the box
   |- remember the idea and where it was found go into the local graph
   `- math     only for formulas: a short animation
```

## Frequently asked questions

**How do I explain selected text without leaving what I am doing?** Select it, press Ctrl+Shift+Space. The box opens at your cursor.

**Is Explain Lens free?** The app is open source (MIT). The default AI model is free through Vercel AI Gateway; free tiers have rate limits.

**Does it work in the browser, PDFs and other apps?** Yes, in any Windows app where you can select and copy text. Code-aware answers need VS Code, Cursor, Windsurf or VSCodium.

**Does it send my code to the cloud?** Only the selection and a few nearby snippets, with secrets masked, go to the model you configured. Nothing is sent until you press the hotkey. See [Privacy](#privacy).

**Can I use my own model?** Yes. Set `base_url`, `model` and `llm_api_key` for any OpenAI-compatible endpoint, or use a Gemini or Groq key.

**Does it work on macOS or Linux?** Not yet. The window and clipboard helper uses Windows APIs.

**The hotkey does nothing.** Another app may own it. The tray tooltip says so; set a different `hotkey` and choose Reload settings.

## Settings

`%USERPROFILE%\.explain-lens\config.json`. Every field is optional. See `config.example.json`.

| Key | Default | Meaning |
|---|---|---|
| `hotkey` | `CommandOrControl+Shift+Space` | Any [Electron accelerator](https://www.electronjs.org/docs/latest/api/accelerator) |
| `provider` | `vercel` (`gemini` or `groq` when only that key is set) | Picks `base_url` and the models below |
| `base_url` | `https://ai-gateway.vercel.sh/v1` | Any OpenAI-compatible endpoint (with `llm_api_key`) |
| `model`, `plan_model` | `nvidia/nemotron-3.5-lightning-free` | The model that writes the answer, and the one that plans and writes the clip spec |
| `visuals` | `true` | Math clips with ManimGL |
| `remember` | `true` | Keep the context graph |
| `roots` | `["C:\\Projects"]` | Folders searched (3 levels deep) for the project named in the editor's title |
| `max_snippets`, `web_results` | 6, 5 | How much context goes to the model |

After editing, choose **Reload settings** in the tray menu.

## Which code it reads

Only when you select from a code editor (VS Code, Cursor, Windsurf, VSCodium). The title bar names the project folder; Explain Lens finds its path in the editor's recent-folders list, or else by searching `roots`. It then runs `git grep` there, including files you haven't committed yet but not git-ignored ones, and inside each git submodule (so a selection in a monorepo finds the files of each submodule). Notes and Markdown count, not just code. For a folder that isn't a git repo, it walks a limited number of files instead. `path:line` in an answer opens that line in VS Code.

## Privacy

- It reads nothing until you press the hotkey, and then only the selection and the window's title.
- It refuses password managers (1Password, Bitwarden, KeePass and others) and private or incognito browser windows. In those it doesn't even copy.
- Before anything leaves the laptop, keys, tokens, passwords, emails and private keys are masked, in the selection and the code snippets. Secret files (`.env`, `*.pem`, `id_rsa`, `credentials.json` and similar) are never searched.
- **What is sent:** to the model, the selection, the window title, at most 6 snippets of ±3 lines (±10 for the line you selected) and a few lines from the graph. To DuckDuckGo (or Brave): for a short prose selection (25 words or fewer, not code), its first 10 words. Code selections are never sent to the web.
- **What is stored:** only the context graph (`graph.json`): idea names, one-sentence summaries, and file paths with line numbers. No code and no selections.
- **The math clip:** the model fills in a small JSON spec (formula, parts, notes). One fixed ManimGL scene (`scripts/visual_scene.py`) draws it, so nothing the model writes ever runs as code.

## Good to know

- **VS Code with nothing selected:** Ctrl+C copies the whole current line, so Explain Lens explains that line.
- **Terminals:** Explain Lens presses Ctrl+Shift+C there, because Ctrl+C would stop the running program.
- **Hotkey already taken:** the tray tooltip says so. Set another `hotkey` and reload.
- **Math is typeset** with KaTeX in the answer, and a short animation is made for formulas.

## Develop

```powershell
npm test           # unit tests for the pure parts (no keys, no network)
npm run build      # bundles the box into src/ui/dist/ (npm start does this first)
$env:EXPLAIN_LENS_SELFTEST="$env:TEMP\box.png"; npx electron .   # renders a sample into the box and saves a screenshot
```

The box is built with [Astryx](https://www.npmjs.com/package/@astryxdesign/core) components on a black theme, `lens`, made with the Astryx theme editor (`themes/lens/`). To change the look, use `npx astryx experimental theme editor set lens …`, not CSS.

| File | Job |
|---|---|
| `src/main.js` | Hotkey, clipboard, the explain pipeline, the box (fit, minimize, close) and tray |
| `src/helper.ps1` + `src/native.js` | A long-running PowerShell helper: which window is in front; press Ctrl+C after you let go of the hotkey |
| `src/project.js` | Window title → project folder → `git grep` snippets |
| `src/graph.js` | The context graph: remember a lookup, recall what's related |
| `src/search.js` | DuckDuckGo (or Brave) web results, with the off-topic ones dropped |
| `src/model.js` | Quick plan (no model), plan, answer, detail and formula prompts, OpenAI-compatible streaming, retries |
| `src/visual.js` + `scripts/visual_scene.py` | The math clip: clean the spec, render it with ManimGL |
| `src/config.js` | Settings and keys; Vercel, Gemini and Groq presets |
| `src/privacy.js` | Blocked apps, secret files, masking |
| `src/ui/app.jsx`, `src/ui/state.js` | The box in Astryx components; what it shows, built from each phase (tested) |
| `themes/lens/`, `src/themes/lens/` | The black theme: editor settings, and the copy the app imports |
| `scripts/doctor.js`, `scripts/setup-visuals.js`, `scripts/build-ui.mjs` | Setup checks; the ManimGL install; the box build |

## License

MIT. See [LICENSE](LICENSE).
