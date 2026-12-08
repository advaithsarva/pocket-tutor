# Pocket Tutor

Pocket Tutor is an AI-assisted search box for the whole computer. Press **Ctrl+Alt+Space** in any Windows application. If text is selected, a small box opens at the cursor and explains it in plain English. If nothing is selected, the box opens as a question line. It works on a word in a PDF, an error message in a terminal, a line of unfamiliar code or a formula on a lecture slide. It is intended for people who write code with AI assistance and need to understand what they are looking at.

It works with any OpenAI-compatible model: OpenAI, OpenRouter, Vercel AI Gateway, Gemini, Groq, or a local model served by Ollama, which needs no key and sends nothing off the machine. A terminal command set (`explain`, `diff`, `review`) also runs on macOS and Linux.

![The explanation box next to the selected code](docs/images/box.png)

![The detailed lesson window](docs/images/box_detail.png)

*Sample screenshots, rendered with fixed example text.*

## Install

You need [Node.js 24 or newer](https://nodejs.org). The tray app needs Windows 10 or 11.

```powershell
npm install -g pocket-tutor
pocket-tutor doctor     # checks your model, web search and git
pocket-tutor            # starts the tray app
```

Or run it from a clone:

```powershell
git clone https://github.com/advaithsarva/pocket-tutor.git
cd pocket-tutor
npm install
npm start
```

The package installs Electron, so the first install downloads about 100 MB.

## Pick a model

Set one of these, then run `pocket-tutor doctor`. Use `setx` if you want a variable to survive a restart.

| You have | Set |
|---|---|
| An OpenAI key | `OPENAI_API_KEY` (default model `gpt-4o-mini`) |
| An OpenRouter key | `OPENROUTER_API_KEY` |
| A Vercel AI Gateway key | `AI_GATEWAY_API_KEY` |
| A Gemini or Groq key | `GEMINI_API_KEY` or `GROQ_API_KEY` |
| Ollama or LM Studio on this machine | `POCKET_TUTOR_BASE_URL=http://localhost:11434/v1` and `POCKET_TUTOR_MODEL=llama3.2`. No key needed. |
| Any other OpenAI-compatible server | `POCKET_TUTOR_BASE_URL`, `POCKET_TUTOR_MODEL`, and `POCKET_TUTOR_LLM_KEY` (or `OPENAI_API_KEY`) |

`POCKET_TUTOR_MODEL` changes the model for any provider. If you name no provider, the first key found wins, in the order of the table. Some newer OpenAI models reject `max_tokens` or a custom `temperature`. Pocket Tutor reads the error, drops that setting and retries, so there is nothing to configure.

Hosted models are operated by third parties, and some providers retain prompts and replies. The selection and any code snippets sent with it are included. Review your provider's data policy, or use a local model, for confidential work.

**One provider, one key.** Image input uses the same endpoint and key as text. Only the model name differs. OpenAI and OpenRouter default to `gpt-4o-mini`, which accepts images. For any other provider, set `vision_model` (or `POCKET_TUTOR_VISION_MODEL`) to an image-capable model that the same provider offers. No second account or key is required.

## Use it

1. Select text anywhere.
2. Press **Ctrl+Alt+Space**.
3. Read the answer. The box keeps the size it opened at, and a long answer scrolls.

**To explain a whole file**, select it in File Explorer (or select its full path as text, for example after VS Code's Copy Path) and press the hotkey. The box explains what the file is for, its main parts in order and how they fit together; **Explain in detail** walks through every function or section. Up to 24,000 characters are read. Folders, binary files and secret files such as `.env` are refused, and nothing from the file goes to a web search. With several files selected, only the first is read.

**To ask a question instead**, press the hotkey with nothing selected. The box opens with the cursor in a question line, and your question gets the same treatment as a selection: your project, your earlier lookups and the web.

The box has four controls:

- **The text line at the bottom** is for questions. If the answer did not make sense, type what confuses you and press Enter. An empty Enter asks for the same thing again, simpler. It remembers your last four questions about that lookup.
- **Explain in detail** opens a larger window with a full lesson of 1,200 to 2,000 words: an analogy, the steps, the maths with small numbers, a commented example, a comparison table and a few practice questions. It also lists the code it found and links to read more.
- **Minimize** shrinks the box to a small "0". Click it to bring the box back.
- **Close**, or press Esc.

From a terminal, on any system:

```bash
pocket-tutor explain "what is a mutex"
echo "KeyError: 'user_id'" | pocket-tutor explain
```

## It finds your workspace for you

You do not need to say which project you mean. When you press the hotkey, Pocket Tutor looks at the window you are in:

- **VS Code, Cursor, Windsurf, VSCodium:** it reads the project folder from the title bar and finds its path from the editor's recent folders. If the title shows no folder, it uses the folder that editor had open last.
- **Terminals:** it reads the folder from the window title when the title shows one.
- **Any other app:** no workspace, so it answers from the text, your earlier lookups and the web.

With a workspace, the model gets a short overview (the project name, its dependencies and the start of the README) and snippets found with `git grep`, which includes Markdown notes and files you have not committed. Answers point to `path:line`, which opens in your editor.

It also keeps a small graph of what you looked up before (idea names, one-sentence summaries, file paths), so a later answer can build on an earlier one. The graph lives in `%USERPROFILE%\.pocket-tutor\graph.json`. Choose **Forget saved context** in the tray menu to delete it.

## In the terminal

These work on any system, with the same model settings. No tray app is needed.

```
pocket-tutor setup              pick a model, paste a key, test it, save it
pocket-tutor diff               explain your uncommitted changes and what could break
pocket-tutor diff HEAD~1        the same for the last commit (any git diff arguments work)
pocket-tutor review             a short quiz on the things you keep looking up
pocket-tutor explain --image shot.png "what is this?"
```

`diff` drops secret files such as `.env` and masks keys before anything leaves your laptop. It only knows what is in the diff, so check its claims against the code. `review` uses the lookups saved in `~/.pocket-tutor/graph.json`. `--image` sends the picture to `vision_model`, on the same provider and key as text. If the selected model cannot read images, the command reports this.

## Math animations with ManimGL

For a formula, Pocket Tutor can draw a short animation: the formula is typeset, built piece by piece, and each part gets a colour and a plain-English note. It uses [ManimGL](https://github.com/3b1b/manim), the animation engine Grant Sanderson (3Blue1Brown) wrote for his videos. It is MIT licensed, and it is not the separate Manim Community Edition.

The animation is off until you install it, because it needs Python 3.12 and a few hundred MB of packages:

```powershell
pocket-tutor setup-visuals
```

After that, it runs when the model decides the selection is a formula or an equation. Ordinary words and code never trigger it. The model only fills in a small JSON description (formula, parts, notes), and one fixed scene file, `scripts/visual_scene.py`, draws it, so nothing the model writes is run as code. The rules a clip must meet are in [docs/CLIP_RULES.md](docs/CLIP_RULES.md).

## Privacy

- Nothing is read until you press the hotkey. Then it copies the selection and reads the window title.
- Password managers and private browser windows are skipped, and nothing is copied from them.
- Keys, tokens, passwords, private keys and email addresses are masked in the selection and in code snippets before they leave your computer. Files such as `.env`, `*.pem` and `id_rsa` are never searched.
- The model receives the selection, the window title, up to six code snippets and a few lines from your graph. For a short prose selection (25 words or fewer, not code), the first ten words also go to DuckDuckGo, or to the search engine you chose.
- Your clipboard is restored after each copy.
- API keys stay on your machine, in environment variables or in `%USERPROFILE%\.pocket-tutor\config.json`.

## Settings

All settings are optional. The file is `%USERPROFILE%\.pocket-tutor\config.json` (see `config.example.json`):

| Key | Default | What it does |
|---|---|---|
| `hotkey` | `CommandOrControl+Alt+Space` | Any [Electron accelerator](https://www.electronjs.org/docs/latest/api/accelerator) |
| `provider` | the first key found | `vercel`, `openai`, `openrouter`, `gemini`, `groq`, `ollama` or `custom` |
| `base_url`, `model`, `plan_model` | from the provider | Any OpenAI-compatible server. `plan_model` handles the small planning step and can be a less expensive model. |
| `vision_model` | `gpt-4o-mini` for OpenAI and OpenRouter, otherwise unset | Model used for `--image`. Same endpoint and key as `model`. |
| `roots` | `["C:\\Projects"]` | Folders searched for the project named in the editor's title |
| `max_snippets`, `web_results` | 6, 5 | How much context goes to the model |
| `search_engine` | `brave` if a key is set, else `searxng` if a URL is set, else `duckduckgo` | Where web context comes from. See below. |
| `visuals` | `true` | Math animations, once ManimGL is installed |
| `remember` | `true` | Keep the graph of earlier lookups |

Choose **Reload settings** in the tray menu after editing.

### Web search engines

Web results only feed the answer, and only for short prose selections. Code is never sent to a search engine. Pick one:

| Engine | Set | Notes |
|---|---|---|
| DuckDuckGo | nothing | The default. No key. |
| Brave | `BRAVE_API_KEY` | Offers a free usage tier. |
| SearXNG | `SEARXNG_URL` | Your own instance, with `json` listed under `search.formats` in its settings. |

Set `search_engine` (or `POCKET_TUTOR_SEARCH`) to choose one explicitly. If the chosen engine fails, for example a wrong key or a used-up quota, that lookup falls back to DuckDuckGo.

## Frequently asked questions

**Does it only work in VS Code?** No. It works in any app where you can select text and copy it. VS Code, Cursor, Windsurf and VSCodium also get answers that refer to your own project.

**Can I use a local model?** Yes. Start Ollama, set `POCKET_TUTOR_BASE_URL=http://localhost:11434/v1`, and set `POCKET_TUTOR_MODEL` to a model you have pulled. No key is needed.

**Does it run on macOS or Linux?** The tray app does not yet, because it uses Windows calls to find the active window and copy the selection. `pocket-tutor explain` runs anywhere Node runs.

**Why Ctrl+Alt+Space?** Ctrl+Shift+Space is taken by VS Code's parameter hints and several input tools. Ctrl+Alt+Space is rarely bound. Pick your own with `hotkey`.

**The hotkey does nothing.** Another app may already use it. The tray tooltip says so. Set a different `hotkey` and choose **Reload settings**.

**It says no model is set up.** Run `pocket-tutor doctor`. It names what is missing.

**Why are there no math animations?** Either you have not run `pocket-tutor setup-visuals`, or the selection was not a formula. `pocket-tutor doctor` reports whether ManimGL is installed.

## Develop

```powershell
npm test                    # unit tests and a fake OpenAI-compatible server; no key or network
npm run build               # bundles the box into src/ui/dist
npm run judge-clips         # measures rendered math clips (needs ManimGL)
$env:POCKET_TUTOR_SELFTEST="$env:TEMP\box.png"; npx electron .   # renders a sample box to a PNG
```

| File | Job |
|---|---|
| `bin/pocket-tutor.js` | The command line |
| `src/main.js` | Hotkey, clipboard, the explain pipeline, the box and the tray |
| `src/helper.ps1`, `src/native.js` | A PowerShell helper that finds the active window and presses Ctrl+C |
| `src/model.js` | Prompts and an OpenAI-compatible streaming client that adapts to each server |
| `src/config.js` | Provider presets, keys and settings |
| `src/project.js`, `src/graph.js`, `src/search.js` | Code search, the graph of earlier lookups, web search |
| `src/privacy.js` | Blocked apps, secret files, masking |
| `src/visual.js`, `scripts/visual_scene.py` | Math animations with ManimGL |
| `src/ui/` | The box, built with Astryx components |

## Credits

[ManimGL](https://github.com/3b1b/manim) for the math animations, [KaTeX](https://katex.org) for typesetting, [Astryx](https://www.npmjs.com/package/@astryxdesign/core) for the interface, [Electron](https://www.electronjs.org) for the window.

## License

MIT. See [LICENSE](LICENSE).
