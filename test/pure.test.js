// Tests for the pure parts: privacy, window parsing, code search, search parsing, prompts, placement, context graph, clip specs, settings, box state.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const { blocked, secretFile, mask } = require('../src/privacy')
const project = require('../src/project')
const search = require('../src/search')
const model = require('../src/model')
const { placeNear, fitBox, BOX } = require('../src/place')
const config = require('../src/config')
const ui = require('../src/ui/state')
const graph = require('../src/graph')
const visual = require('../src/visual')

test('privacy: password managers and private windows are refused', () => {
  assert.equal(blocked('1Password', 'Vault'), 'a password manager')
  assert.equal(blocked('msedge', 'New tab - [InPrivate] - Microsoft Edge'), 'a private browser window')
  assert.equal(blocked('chrome', 'Incognito - Google Chrome'), 'a private browser window')
  assert.equal(blocked('code', 'main.py - my-project - Visual Studio Code'), null)
})

test('privacy: secret files are recognised', () => {
  for (const f of ['.env', 'config/.env.local', 'id_rsa', 'certs/server.pem', 'secrets.yaml', 'credentials.json']) assert.ok(secretFile(f), f)
  for (const f of ['src/env.js', 'README.md', 'secret_sauce.py']) assert.ok(!secretFile(f), f)
})

test('privacy: keys, tokens and emails are masked', () => {
  const s = mask('key gsk_abcdefghijklmnop1234 and sk-proj-ABCDEFGHIJKLMNOPQRSTUV, mail me@x.com, password = "hunter22"')
  assert.ok(!s.includes('gsk_abc') && !s.includes('sk-proj') && !s.includes('me@x.com') && !s.includes('hunter22'), s)
  assert.ok(s.includes('[key]') && s.includes('[email]') && s.includes('[hidden]'), s)
  assert.equal(mask('def attention(q, k, v):'), 'def attention(q, k, v):')
})

test('window: VS Code title gives folder, file and language', () => {
  const w = project.parseWindow('Code', '● model.py - my-project - Visual Studio Code')
  assert.equal(w.kind, 'editor'); assert.equal(w.folder, 'my-project'); assert.equal(w.file, 'model.py'); assert.equal(w.language, 'Python')
  const only = project.parseWindow('code', 'my-project - Visual Studio Code')
  assert.equal(only.folder, 'my-project'); assert.equal(only.file, null)
  assert.equal(project.parseWindow('WindowsTerminal', 'PowerShell').kind, 'terminal')
  const b = project.parseWindow('chrome', 'Attention Is All You Need - Google Chrome')
  assert.equal(b.kind, 'browser'); assert.equal(b.label, 'Attention Is All You Need')
})

test('window: file URIs from the editor become paths', () => {
  assert.equal(project.fileUriToPath('file:///c%3A/Projects/my-project'), path.normalize('C:/Projects/my-project'))
  assert.equal(project.fileUriToPath('vscode-remote://x'), null)
})

test('code: git grep output is parsed, secret files dropped, one hit per file', () => {
  const hits = project.parseGrep('src/a.py:12:def rope(x):\nsrc/a.py:40:    rope(y)\n.env:1:ROPE_KEY=1\ntests/test_a.py:3:rope(z)\n')
  assert.equal(hits.length, 4)
  const picked = project.pickHits(hits, ['rope'], 'def rope(x):', 5)
  assert.deepEqual(picked.map((h) => `${h.file}:${h.line}`), ['src/a.py:12', 'tests/test_a.py:3'])
})

test('code: searchCode finds a term in a real git repo, with context, and skips .env', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-'))
  fs.writeFileSync(path.join(dir, 'model.py'), 'import torch\n\ndef apply_rope(x):\n    return x\n')
  fs.writeFileSync(path.join(dir, '.env'), 'APPLY_ROPE=secret\n')
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['add', '-A'], { cwd: dir })
  const snips = await project.searchCode(dir, ['apply_rope'], { max: 5 })
  assert.equal(snips.length, 1)
  assert.equal(snips[0].file, 'model.py'); assert.equal(snips[0].line, 3)
  assert.ok(snips[0].code.includes('def apply_rope'))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('code: a folder that is not a git repo is walked instead', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-nogit-'))
  fs.mkdirSync(path.join(dir, 'src'))
  fs.writeFileSync(path.join(dir, 'src', 'train.js'), 'const warmupSteps = 100\n')
  const snips = await project.searchCode(dir, ['warmupSteps'], { max: 5 })
  assert.equal(snips.length, 1); assert.equal(snips[0].file, 'src/train.js')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('search: Brave results are normalised and tags stripped', () => {
  const r = search.normalizeBrave({ web: { results: [{ title: 'RoPE <strong>explained</strong>', url: 'https://www.example.com/a', description: 'Rotary &amp; <strong>position</strong>' }] } })
  assert.deepEqual(r[0], { title: 'RoPE explained', url: 'https://www.example.com/a', site: 'example.com', snippet: 'Rotary & position' })
})

test('search: DuckDuckGo HTML gives real URLs and snippets and drops ads', () => {
  const html = [
    '<div class="result results_links result--ad"><a class="result__a" href="//duckduckgo.com/y.js?ad=1">Ad</a></div>',
    '<div class="result results_links"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Farxiv.org%2Fabs%2F1910.07467&amp;rut=x">Root Mean Square <b>Layer</b> Norm</a>',
    '<a class="result__snippet" href="#">RMSNorm &amp; <b>LayerNorm</b>&#x27;s cousin</a></div>',
    '<div class="result results_links"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D4Bdc55j80l8">A video</a></div>',
  ].join('\n')
  const all = search.parseDdg(html)
  assert.equal(all.length, 2)
  assert.deepEqual(all[0], { title: 'Root Mean Square Layer Norm', url: 'https://arxiv.org/abs/1910.07467', site: 'arxiv.org', snippet: "RMSNorm & LayerNorm's cousin" })
  assert.ok(search.isVideo(all[1].url))
})

test('search: results that share too few of the query words are dropped', () => {
  const rs = [
    { title: 'RMSNorm explained', snippet: 'root mean square layer normalization', url: 'https://a' },
    { title: 'Umbrella shop', snippet: 'buy a folding umbrella', url: 'https://b' },
    { title: 'Layer normalization', snippet: 'normalizes activations', url: 'https://c' },
  ]
  assert.deepEqual(search.relevant(rs, 'RMSNorm layer normalization').map((r) => r.url), ['https://a', 'https://c'])
  assert.deepEqual(search.relevant(rs, 'umbrella').map((r) => r.url), ['https://b'])
})

test('model: plan JSON is parsed, and bad JSON falls back to a simple plan', () => {
  const p = model.parsePlan('Sure! {"concept":"RoPE","related":["attention"],"web":true,"query":"rotary position embedding pytorch","code_terms":["apply_rope","x"],"math":true}', 'apply_rope', null)
  assert.equal(p.concept, 'RoPE'); assert.equal(p.web, true); assert.deepEqual(p.code_terms, ['apply_rope']); assert.equal(p.math, true)
  assert.equal(model.parsePlan('{"concept":"my plan","web":true,"query":""}', 'x', null).web, false)   // no query, no search
  const f = model.parsePlan('not json', 'KV cache', { kind: 'editor', language: 'Python' })
  assert.ok(f.fallback); assert.equal(f.query, 'what is KV cache Python'); assert.equal(f.math, false); assert.equal(f.concept, 'KV cache')
  assert.ok(model.fallbackPlan('def apply_rope(q, k, cos, sin):', null).code_terms.includes('apply_rope'))
})

test('model: the answer prompt carries code, graph notes and web results, and asks not to name sources', () => {
  const msgs = model.answerMessages('RoPE', { kind: 'editor', label: 'my-project · model.py', language: 'Python' },
    [{ file: 'src/model.py', line: 12, code: 'def rope(x): ...' }], [{ title: 'RoPE paper', site: 'arxiv.org', snippet: 'Rotary...' }],
    ['- RoPE: rotates query and key vectors'])
  assert.match(msgs[1].content, /`src\/model\.py:12`/)
  assert.match(msgs[1].content, /RoPE paper \(arxiv\.org\)/)
  assert.match(msgs[1].content, /rotates query and key vectors/)
  assert.match(msgs[0].content, /Never mention sources, searches, notes or models/)
  assert.match(model.answerMessages('x', null, [], [], [])[1].content, /\(not searched\)/)
})

test('model: thinking tags never reach the box', () => {
  assert.equal(model.hideThinking('<think>hmm, let me see</think>\n**RMSNorm** is…'), '**RMSNorm** is…')
  assert.equal(model.hideThinking('<think>still thinking'), '')
})

test('place: box stays on screen, flipping near edges', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }
  assert.deepEqual(placeNear({ x: 100, y: 100 }, { w: 460, h: 560 }, area), { x: 114, y: 114 })
  assert.deepEqual(placeNear({ x: 1900, y: 1000 }, { w: 460, h: 560 }, area), { x: 1426, y: 426 })
  assert.deepEqual(placeNear({ x: 10, y: 600 }, { w: 460, h: 560 }, { x: 0, y: 0, width: 400, height: 700 }), { x: 0, y: 26 })
})

test('graph: a lookup is remembered and recalled, with neighbours and this project\'s files only', () => {
  let g = graph.empty()
  g = graph.remember(g, { concept: 'RMSNorm', summary: 'Keeps layer numbers at a steady size.', related: ['LayerNorm', 'RMSNorm'],
    files: [{ file: 'src/norm.py', line: 7 }], root: 'C:\\P\\my-project' }, 1)
  g = graph.remember(g, { concept: 'LayerNorm', summary: 'Normalizes with mean and variance.', related: [], files: [], root: 'C:\\P\\other' }, 2)
  assert.equal(g.edges.filter((e) => e.rel === 'related').length, 1)   // no self-link, no duplicate
  const here = graph.recall(g, 'why does RMSNorm divide by this?', 'C:\\P\\my-project')
  assert.equal(here.length, 1)
  assert.match(here[0], /RMSNorm: Keeps layer numbers/); assert.match(here[0], /connects to LayerNorm/); assert.match(here[0], /src\/norm\.py:7/)
  assert.doesNotMatch(graph.recall(g, 'RMSNorm', 'C:\\P\\other')[0], /src\/norm\.py/)
  assert.equal(graph.recall(g, 'RMSNormalizer', null).length, 0)        // whole words only
  assert.equal(graph.recall(g, 'layernorm vs rmsnorm', null).length, 2)
})

test('graph: summary is the first plain sentence; the graph is pruned and saved atomically', () => {
  assert.equal(graph.summaryOf('**RMSNorm** keeps numbers steady. It divides by the RMS.'), 'RMSNorm keeps numbers steady.')
  let g = graph.empty()
  for (let i = 0; i < 12; i++) g = graph.remember(g, { concept: `c${i}`, related: [] }, i)
  graph.prune(g, 5)
  assert.equal(Object.keys(g.nodes).length, 5); assert.ok(g.nodes[graph.keyOf('concept', 'c11')])
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lens-g-')), 'graph.json')
  assert.equal(Object.keys(graph.load(file).nodes).length, 0)
  graph.save(file, g)
  assert.equal(Object.keys(graph.load(file).nodes).length, 5)
})

test('visual: only a real formula with parts found in it becomes a clip spec', () => {
  const s = visual.cleanSpec({ title: 'RMSNorm', formula: 'y = \\frac{x}{\\mathrm{rms}(x)} \\cdot g\n', takeaway: 'same size out',
    parts: [{ tex: 'g', note: 'a learned scale' }, { tex: 'not there', note: 'x' }, 'bad', { text: '\\mathrm{rms}(x)', note: 'old field name still read' }] })
  assert.deepEqual(s, { title: 'RMSNorm', formula: 'y = \\frac{x}{\\mathrm{rms}(x)} \\cdot g', takeaway: 'same size out',
    parts: [{ tex: 'g', note: 'a learned scale' }, { tex: '\\mathrm{rms}(x)', note: 'old field name still read' }] })
  assert.equal(visual.cleanSpec({ formula: '' }), null)
  assert.equal(visual.cleanSpec('import os'), null)
})

// docs/CLIP_RULES.md. The selection and the bad spec are the 2026-11-24 screenshot.
const FLOPS_SELECTION = 'Forward pass requires O(N_L(Ld^2 + L^2 d)) FLOPs'
const GOOD_FLOPS = { title: 'Cost of one forward pass', formula: '\\mathcal{O}(N_L(L d^2 + L^2 d))', takeaway: 'Double the length: L²d grows fourfold',
  parts: [{ tex: 'N_L', note: 'once per layer' }, { tex: 'L d^2', note: "each token's own work" }, { tex: 'L^2 d', note: 'every token looks at every other' }] }

test('clip rules R1: the screenshot clip (a made-up 4·L·d·(d+L)) is rejected, the selection\'s own formula passes', () => {
  assert.deepEqual(visual.checkSpec(GOOD_FLOPS, FLOPS_SELECTION), [])
  const screenshot = visual.cleanSpec({ title: 'Transformer FLOPs', formula: '4 * L * d * (d + L)', parts: [{ tex: '4 * L * d * (d + L)', note: 'total FLOPs per layer' }] })
  assert.equal(screenshot.formula, '4 \\cdot L \\cdot d \\cdot (d + L)')   // R2: the * is repaired, not just rejected...
  const msgs = visual.checkSpec(screenshot, FLOPS_SELECTION).map((p) => p.msg).join(' | ')
  assert.match(msgs, /must be the formula in the selection/)            // ...but a made-up formula can't be repaired
  assert.match(visual.checkSpec({ ...GOOD_FLOPS, formula: 'a * b' }).map((p) => p.msg).join(), /never \*/)   // a raw spec is still checked
  assert.equal(visual.settle(screenshot, visual.checkSpec(screenshot, FLOPS_SELECTION)), null)   // R10: no clip
  const simpler = { ...GOOD_FLOPS, formula: 'L^2 d', parts: [{ tex: 'L^2 d', note: 'pairs of tokens' }] }
  assert.match(visual.checkSpec(simpler, FLOPS_SELECTION)[0].msg, /missing N, O|missing O, N/)
})

test('clip rules R1: what counts as the formula in a selection', () => {
  assert.deepEqual(visual.selectionMath(FLOPS_SELECTION), ['O(N_L(Ld^2 + L^2 d))'])
  const two = 'Forward pass requires O(N_L(Ld^2 + L^2 d)) FLOPs; exact GEMM FLOPs per layer are 8Ld^2 + 4L^2 d + 2F_FFN(L, d).'
  assert.deepEqual(visual.selectionMath(two), ['O(N_L(Ld^2 + L^2 d))', '8Ld^2 + 4L^2 d + 2F_FFN(L, d).'])
  assert.deepEqual(visual.checkSpec(GOOD_FLOPS, two), [])   // a selection with two formulas: either one is faithful
  assert.deepEqual(visual.selectionMath('the cost grows with the length of a long input'), [])   // prose: no R1 check
  assert.deepEqual([...visual.mathVars('\\mathrm{softmax}(\\frac{QK^\\top}{\\sqrt{d_k}})V')].sort(), ['K', 'Q', 'T', 'V', 'd', 'k'])
  assert.deepEqual([...visual.mathVars('L(N, D) = E + A / N^α')].sort(), ['A', 'D', 'E', 'L', 'N', 'alpha'])
  // a selection with no formula leaves the model free to write the standard one
  assert.deepEqual(visual.checkSpec({ ...GOOD_FLOPS }, 'why are long prompts so expensive'), [])
})

test('clip rules R2-R4, R7: typesetting, whole-group parts, short notes, a takeaway', () => {
  const p = (spec) => visual.checkSpec(visual.cleanSpec(spec)).map((x) => x.msg)
  assert.match(p({ formula: 'a \\le b', parts: [{ tex: 'a', note: 'n' }] })[0], /\\le can't be typeset; use \\leq/)
  assert.match(p({ formula: '\\softmax(x)', parts: [{ tex: 'x', note: 'n' }] })[0], /use \\mathrm\{softmax\}/)
  assert.match(p({ formula: '\\frac{a}{b', parts: [{ tex: 'a', note: 'n' }] }).join(), /unbalanced/)
  assert.match(p({ formula: '\\frac{QK}{d}', parts: [{ tex: 'QK', note: 'n' }] }).join(), /inside \{ \}/)
  assert.match(p({ formula: 'x^2 + y', parts: [{ tex: '^2', note: 'n' }] }).join(), /cuts a \^ or _/)
  assert.match(p({ formula: 'a + b', parts: [{ tex: 'a + b', note: 'n' }, { tex: 'b', note: 'n' }], takeaway: 't' }).join(), /overlaps/)
  assert.match(p({ formula: 'a', parts: [{ tex: 'a', note: 'one two three four five six seven eight nine ten' }] }).join(), /at most 8/)
  assert.match(p({ formula: 'a + b', parts: [{ tex: 'a', note: 'n' }, { tex: 'b', note: 'n' }] }).join(), /takeaway/)
})

test('clip rules R2: plain-text math from the model becomes LaTeX, and proper LaTeX is left alone', () => {
  const n = visual.normalizeTex
  // the three Nemotron replies seen live on 2026-11-24
  assert.equal(n('y = x / sqrt(mean(x^2) + eps) * g'), 'y = x / \\sqrt{\\mathrm{mean}(x^2) + \\epsilon} \\cdot g')
  assert.equal(n('softmax(QK^T / sqrt(d_k)) V'), '\\mathrm{softmax}(QK^\\top / \\sqrt{d_k}) V')
  assert.equal(n('8Ld^2 + 4L^2 d + 2F_FFN(L, d)'), '8Ld^2 + 4L^2 d + 2F_{\\mathrm{FFN}}(L, d)')
  assert.equal(n('L(N, D) = E + A / N^alpha + B / D^beta'), 'L(N, D) = E + A / N^{\\alpha} + B / D^{\\beta}')
  assert.equal(n('x_ij + exp(-x)'), 'x_{ij} + \\exp(-x)')
  for (const ok of ['\\mathcal{O}(N_L(L d^2 + L^2 d))', '\\mathrm{softmax}(\\frac{QK^\\top}{\\sqrt{d_k}})V', 'E = mc^2', 'QKV = W x',
    'y = \\frac{x}{\\sqrt{\\frac{1}{d}\\sum_{i=1}^{d} x_i^2 + \\epsilon}} \\cdot g', 'L(N, D) = E + \\frac{A}{N^{\\alpha}}']) assert.equal(n(ok), ok)
  // parts are normalised the same way, so they still match the formula
  const s = visual.cleanSpec({ formula: 'y = x / sqrt(mean(x^2) + eps) * g', parts: [{ tex: 'sqrt(mean(x^2) + eps)', note: 'the size' }, { tex: 'g', note: 'scale' }] })
  assert.deepEqual(s.parts.map((p) => p.tex), ['\\sqrt{\\mathrm{mean}(x^2) + \\epsilon}', 'g'])
})

test('clip rules R3: parts lose a dangling operator, and a part inside { } is told the whole group to use', () => {
  const s = visual.cleanSpec({ formula: 'y = x / \\sqrt{\\mathrm{mean}(x^2) + \\epsilon} \\cdot g', parts: [{ tex: '\\cdot g', note: 'scale' }, { tex: '+ \\epsilon', note: 'n' }] })
  assert.deepEqual(s.parts.map((p) => p.tex), ['g', '\\epsilon'])
  const msg = (formula, tex) => visual.checkSpec(visual.cleanSpec({ formula, parts: [{ tex, note: 'n' }] })).map((p) => p.msg).join()
  assert.match(msg('y = x / \\sqrt{\\mathrm{mean}(x^2) + \\epsilon} \\cdot g', '\\mathrm{mean}(x^2)'), /use the whole group "\\sqrt\{\\mathrm\{mean\}\(x\^2\) \+ \\epsilon\}"/)
  assert.match(msg('\\mathrm{softmax}(\\frac{QK^\\top}{\\sqrt{d_k}})V', 'QK^\\top'), /use the whole group "\\frac\{QK\^\\top\}\{\\sqrt\{d_k\}\}"/)
  assert.match(msg('\\mathrm{softmax}(\\frac{QK^\\top}{\\sqrt{d_k}})V', 'd_k'), /use the whole group "\\frac\{QK\^\\top\}\{\\sqrt\{d_k\}\}"|"\\sqrt\{d_k\}"/)
})

test('clip rules R10: a part that still breaks a rule is dropped; a broken formula means no clip', () => {
  const spec = { ...GOOD_FLOPS, parts: [...GOOD_FLOPS.parts, { tex: '^2', note: 'n' }] }
  const kept = visual.settle(spec, visual.checkSpec(spec, FLOPS_SELECTION))
  assert.deepEqual(kept.parts.map((x) => x.tex), ['N_L', 'L d^2', 'L^2 d'])
  assert.equal(visual.settle({ ...GOOD_FLOPS, formula: '\\le' }, [{ msg: 'formula: \\le can\'t be typeset' }]), null)
})

test('clip rules: the prompt carries the selection, the rules and the last problems', () => {
  const [sys, user] = model.formulaMessages('FLOPs', 'answer text', FLOPS_SELECTION, [{ msg: 'formula: it must be the formula in the selection' }])
  assert.match(sys.content, /IS that formula/)
  assert.match(sys.content, /never \*|Never write \*/i)
  assert.match(user.content, /O\(N_L\(Ld\^2 \+ L\^2 d\)\)/)
  assert.match(user.content, /broke these rules[\s\S]*must be the formula in the selection/)
  assert.doesNotMatch(model.formulaMessages('x', 'y', 'z')[1].content, /broke these rules/)
})

test('clip rules: every judge case passes checkSpec, except the one meant to test the scene\'s repair', () => {
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'clips', 'cases.json'), 'utf8'))
  for (const c of cases) {
    const problems = visual.checkSpec(visual.cleanSpec(c.spec), c.selection)
    if (c.name === 'unknown-command-fallback') assert.match(problems.map((p) => p.msg).join(), /\\softmax/)
    else assert.deepEqual(problems, [], c.name)
  }
})

test('config: Vercel Nemotron by default, other keys only when they are the one there, keys never mixed up', () => {
  const d = config.resolve({}, {})
  assert.equal(d.provider, 'vercel'); assert.equal(d.model, 'nvidia/nemotron-3.5-lightning-free'); assert.equal(d.llm_key, '')
  const v = config.resolve({}, { AI_GATEWAY_API_KEY: 'v', GEMINI_API_KEY: 'g' })
  assert.equal(v.provider, 'vercel'); assert.equal(v.llm_key, 'v'); assert.match(v.base_url, /ai-gateway\.vercel\.sh/)
  const g = config.resolve({}, { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' })
  assert.equal(g.provider, 'gemini'); assert.equal(g.llm_key, 'g')
  assert.equal(config.resolve({}, { GROQ_API_KEY: 'q' }).llm_key, 'q')
  assert.equal(config.resolve({ provider: 'groq' }, { AI_GATEWAY_API_KEY: 'v' }).llm_key, '')
  assert.equal(d.visuals, true); assert.equal(d.remember, true)
})

test('box state: phases build up, an older lookup is ignored, a newer one starts clean', () => {
  let st = ui.fresh()
  st = ui.reduce(st, { id: 2, phase: 'start' })
  assert.ok(st.busy); assert.equal(st.status, 'Thinking…')
  st = ui.reduce(st, { id: 2, phase: 'sources', snippets: [{ file: 'src/n.py', line: 7 }] })
  st = ui.reduce(st, { id: 2, phase: 'answer', text: 'RMSNorm is…' })
  assert.equal(st.status, ''); assert.equal(st.answer, 'RMSNorm is…')
  st = ui.reduce(st, { id: 2, phase: 'done', drawing: true })
  assert.equal(st.busy, false); assert.equal(st.drawing, true)
  st = ui.reduce(st, { id: 2, phase: 'visual', video: 'data:video/mp4;base64,AA' })
  assert.equal(st.drawing, false); assert.match(st.video, /^data:video/)
  assert.equal(ui.reduce(st, { id: 1, phase: 'answer', text: 'old' }), st)
  const next = ui.reduce(st, { id: 3, phase: 'empty', message: 'Select some text first' })
  assert.equal(next.snippets.length, 0); assert.equal(next.video, null); assert.equal(next.busy, false)
  assert.match(ui.reduce(st, { id: 2, phase: 'done', error: 'HTTP 429' }).status, /Couldn't explain this: HTTP 429/)
  assert.deepEqual(ui.codeRef('src/n.py:7', st.snippets), { file: 'src/n.py', line: 7 })
  assert.equal(ui.codeRef('src/other.py:7', st.snippets), null)
})

test('box size: always wider than tall; long text widens it before it scrolls', () => {
  assert.deepEqual(fitBox(60, 420), { w: 420, h: BOX.minH })                 // one line: the smallest box
  assert.deepEqual(fitBox(200, 420), { w: 420, h: 200 })                     // fits: grows down only
  const wider = fitBox(400, 420)                                             // too tall for 420 wide: widen a step
  assert.equal(wider.w, 420 + BOX.step); assert.ok(wider.h < wider.w)
  const top = fitBox(2000, BOX.maxW)                                         // very long text at the widest: scrolls
  assert.equal(top.w, BOX.maxW); assert.equal(top.h, Math.round(BOX.maxW * BOX.ratio))
  assert.equal(fitBox(2000, 900, 700).w, 700)                                // a narrow screen caps the width
  for (const [h, w] of [[50, 420], [300, 500], [700, 700], [5000, 960]]) { const b = fitBox(h, w); assert.ok(b.h < b.w, `${h}@${w}`) }
})

test('detail window: state and prompt', () => {
  let st = ui.freshDetail()
  st = ui.reduceDetail(st, { id: 4, phase: 'start', title: 'RMSNorm', snippets: [{ file: 'a.py', line: 1 }], web: [], related: ['LayerNorm'], video: null })
  assert.ok(st.busy); assert.equal(st.title, 'RMSNorm'); assert.deepEqual(st.related, ['LayerNorm'])
  st = ui.reduceDetail(st, { id: 4, phase: 'answer', text: '## What it is' })
  assert.ok(st.busy)
  st = ui.reduceDetail(st, { id: 4, phase: 'answer', text: '## What it is\n\nDone.', done: true })
  assert.equal(st.busy, false)
  assert.match(ui.reduceDetail(st, { id: 4, phase: 'error', message: 'HTTP 429' }).error, /HTTP 429/)
  assert.equal(ui.reduceDetail(st, { id: 3, phase: 'answer', text: 'old' }), st)
  const m = model.detailMessages('RMSNorm', null, [], [], [])
  assert.match(m[0].content, /## How it works/); assert.match(m[0].content, /1200 to 2000 words/); assert.match(m[0].content, /## The math/); assert.doesNotMatch(m[0].content, /## In your project/)
  assert.match(model.detailMessages('x', null, [{ file: 'a.py', line: 1, code: 'x' }], [], [])[0].content, /## In your project/)
})

test('detail: section names the model wrote without ## become headings again, but not inside code', () => {
  const fixed = model.fixHeadings('## In one line\nIt routes tokens.\n\nThe math\nE experts.\n**Watch out for:**\n- k too small\n```\nThe math\n```')
  assert.deepEqual(fixed.match(/^## .*/gm), ['## In one line', '## The math', '## Watch out for'])
  assert.match(fixed, /```\nThe math\n```/)
  assert.equal(model.fixHeadings('The math is hard.'), 'The math is hard.')
})

test('code: a folder of git submodules is searched inside each one, and the selected line gets more around it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-mono-'))
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'ignore' })
  git(root, 'init', '-q')
  const sub = path.join(root, 'MY-PROJECT')
  fs.mkdirSync(path.join(sub, 'notes'), { recursive: true })
  git(sub, 'init', '-q')
  fs.writeFileSync(path.join(sub, '.git-placeholder'), '')
  const doc = Array.from({ length: 30 }, (_, i) => (i === 15 ? '1. **Fine-Grained Mixture-of-Experts with Shared & Routed Partitioning:**' : `line ${i + 1}`)).join('\n')
  fs.writeFileSync(path.join(sub, 'notes', 'moe.md'), doc)
  fs.writeFileSync(path.join(root, '.gitmodules'), '[submodule "MY-PROJECT"]\n\tpath = MY-PROJECT\n\turl = https://example.invalid/my-project\n')
  assert.deepEqual(project.submodulePaths(root), ['MY-PROJECT'])
  const snips = await project.searchCode(root, ['Mixture-of-Experts'], { exact: '1. **Fine-Grained Mixture-of-Experts with Shared & Routed Partitioning:**', max: 3, openFile: 'moe.md' })
  assert.equal(snips[0].file, 'MY-PROJECT/notes/moe.md'); assert.equal(snips[0].line, 16)
  assert.ok(snips[0].code.split('\n').length >= 19, 'the selected line comes with ±10 lines')
  fs.rmSync(root, { recursive: true, force: true })
})

test('quick plan: the searches can start without the model', () => {
  const p = model.quickPlan('1. **Ultra-Sparse Fine-Grained Mixture-of-Experts (MoE) with Shared & Routed Partitioning:**', { language: 'Markdown' })
  assert.ok(p.code_terms.includes('Mixture-of-Experts') && p.code_terms.includes('MoE'))
  assert.equal(p.web, true)
  assert.doesNotMatch(p.query, /\*\*|^1\./)
  assert.equal(model.quickPlan('const x = a.map((v) => v * 2)', { language: 'JavaScript' }).web, false)
  assert.deepEqual(model.quickPlan('globalShortcut.register', {}).code_terms, ['globalShortcut.register'])
  assert.ok(BOX.work.w > BOX.work.h, 'the working size is landscape too')
})

test('follow-up: question and answer land under the explanation, and a new lookup clears them', () => {
  let st = ui.reduce(ui.fresh(1), { id: 1, phase: 'answer', text: 'It means X.' })
  st = ui.reduce(st, { id: 1, phase: 'ask-start', q: 'why X?' })
  assert.equal(st.asking, true)
  st = ui.reduce(st, { id: 1, phase: 'ask-answer', text: 'Because Y.' })
  st = ui.reduce(st, { id: 1, phase: 'ask-done' })
  assert.deepEqual(st.qa, [{ q: 'why X?', a: 'Because Y.' }]); assert.equal(st.asking, false)
  st = ui.reduce(st, { id: 1, phase: 'ask-start', q: '' }); st = ui.reduce(st, { id: 1, phase: 'ask-error', message: 'busy' })
  assert.match(st.qa[1].a, /busy/); assert.equal(st.asking, false)
  assert.deepEqual(ui.reduce(st, { id: 2, phase: 'start' }).qa, [])
  let d = ui.reduceDetail(ui.freshDetail(1), { id: 1, phase: 'ask-start', q: 'what is eps?' })
  d = ui.reduceDetail(d, { id: 1, phase: 'ask-answer', text: 'A tiny number.' })
  assert.equal(d.qa[0].a, 'A tiny number.')
})

test('follow-up prompt: shows the model its own explanation, the earlier follow-ups and the question', () => {
  const m = model.followupMessages('RMSNorm', {}, [], [], [], 'It rescales.', [{ q: 'why?', a: 'To stay stable.' }], 'what is eps?')
  assert.equal(m[m.length - 1].content, 'what is eps?')
  assert.ok(m.some((x) => x.role === 'assistant' && x.content === 'It rescales.'))
  assert.ok(m.some((x) => x.role === 'assistant' && x.content === 'To stay stable.'))
  assert.match(model.followupMessages('a', {}, [], [], [], 'e', [], '  ').pop().content, /simpler/)   // empty question = simpler
})

test('streaming: an unfinished code block or formula is cut or closed so the text does not flip while it is written', () => {
  const { settleMarkdown } = ui
  assert.equal(settleMarkdown('Step one.\n\n```python\nx = 1'), 'Step one.\n\n```python\nx = 1\n```')
  assert.equal(settleMarkdown('It costs $$a +'), 'It costs ')
  assert.equal(settleMarkdown('The cost is $L^2 d$ and $O(N'), 'The cost is $L^2 d$ and ')
  assert.equal(settleMarkdown('Done: $x$ and $$y$$.'), 'Done: $x$ and $$y$$.')
  assert.equal(settleMarkdown(''), '')
})
