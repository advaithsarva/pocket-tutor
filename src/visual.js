// The math clip under an explanation: a short ManimGL (3b1b/manim) animation that typesets a formula, builds
// it piece by piece, then gives each part its own colour, a brace and a plain-English note, and ends on one
// takeaway line. Only for math: the planner turns it on when the selection is a formula or an equation.
// The model only fills a small JSON spec; scripts/visual_scene.py is the one fixed scene that draws it, so
// nothing the model writes is ever run as code. The rules a spec must meet are in docs/CLIP_RULES.md:
// checkSpec enforces R1-R4 and R7 here, scripts/clip-judge.js measures R3 and R5-R8 on rendered frames.
// Needs `pocket-tutor setup-visuals` once (a Python venv in the settings folder with manimgl, matplotlib and ffmpeg).
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')

const ROOT = path.join(__dirname, '..')
const VENV = path.join(require('./config').HOME, 'venv', 'Scripts')   // not inside the package: a global npm install may be read-only
const SCENE = path.join(ROOT, 'scripts', 'visual_scene.py')

// R2: the LaTeX commands matplotlib's mathtext (STIX) typesets, measured 2026-11-24 by rendering each one.
// \le, \ge, \lVert and \rVert are NOT among them; \leq and \geq are.
const TEX_OK = new Set(('frac sqrt sum prod int oint lim log ln exp max min arg sin cos tan det mathrm mathbf mathit ' +
  'mathcal mathbb mathsf mathtt text operatorname hat bar tilde vec dot ddot overline widehat widetilde cdot times div ' +
  'pm mp leq geq ne neq approx sim propto equiv to rightarrow leftarrow Rightarrow mapsto in notin subset subseteq cup ' +
  'cap infty partial nabla top prime ldots cdots dots quad qquad ell circ odot oplus otimes langle rangle mid forall ' +
  'exists neg wedge vee left right ' + GREEK_NAMES()).split(' ').filter(Boolean))
function GREEK_NAMES() {
  return 'alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi rho sigma ' +
    'tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega'
}
const GREEK = new Set(GREEK_NAMES().split(' '))
const UNICODE_GREEK = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', θ: 'theta', λ: 'lambda', μ: 'mu', π: 'pi', σ: 'sigma', τ: 'tau', φ: 'phi', ω: 'omega', Σ: 'Sigma' }
const SUGGEST = { le: 'leq', ge: 'geq', lVert: '|', rVert: '|', softmax: 'mathrm{softmax}', argmax: 'arg\\max', T: 'top' }

const text = (v, n) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, n)

// R2: plain-text math → LaTeX, the same way for the formula and each part (so parts still match). The model
// copies the selection literally (R1 says "same symbols"), and these were seen from Nemotron on 2026-11-24:
// "x / sqrt(mean(x^2) + eps) * g" kept its * even after a retry; "softmax(QK^T / sqrt(d_k))" would have drawn
// s·q·r·t in italics; "2F_FFN(L, d)" made only the first F a subscript.
const BACKSLASH_WORDS = new Set(['exp', 'log', 'ln', 'max', 'min', 'sin', 'cos', 'tan', 'det', 'lim', 'arg'])
const FONT_ARG = /\\(?:mathrm|mathbf|mathit|mathcal|mathbb|mathsf|mathtt|text|operatorname)\{$/
function normalizeTex(s) {
  let t = String(s)
  // sqrt(...) with balanced brackets → \sqrt{...}
  for (let i = t.search(/(?<![\\A-Za-z])sqrt\(/); i >= 0; i = t.search(/(?<![\\A-Za-z])sqrt\(/)) {
    let depth = 0, j = i + 4
    for (; j < t.length; j++) { if (t[j] === '(') depth++; else if (t[j] === ')' && --depth === 0) break }
    if (j >= t.length) break
    t = `${t.slice(0, i)}\\sqrt{${t.slice(i + 5, j)}}${t.slice(j + 1)}`
  }
  t = t.replace(/\*\*/g, '^').replace(/\s*\*\s*/g, ' \\cdot ')
  t = t.replace(/\^T(?![A-Za-z])/g, '^\\top')
  // a subscript or superscript of several letters needs braces: F_FFN → F_{\mathrm{FFN}}, x_ij → x_{ij}
  t = t.replace(/(?<!\\[A-Za-z]*)([_^])([A-Za-z]{2,})/g, (_, op, w) => {
    if (GREEK.has(w)) return `${op}{\\${w}}`                    // N^alpha → N^{\alpha}
    if (w === 'eps') return `${op}{\\epsilon}`
    return /[a-z].*[a-z]|^[A-Z]{3,}$/.test(w) && w.length >= 3 ? `${op}{\\mathrm{${w}}}` : `${op}{${w}}`
  })
  // words: a known function gets its command (\exp), any other word is set upright (\mathrm{softmax})
  t = t.replace(/(^|[^\\A-Za-z])([A-Za-z]{3,})(?![A-Za-z])/g, (m, pre, w, off, str) => {
    if (FONT_ARG.test(str.slice(0, off + pre.length)) || TEX_OK.has(w) && str[off + pre.length - 1] === '\\') return m
    if ((w.match(/[a-z]/g) || []).length < 2) return m          // QKV, ABC: a product of variables, keep italic
    if (BACKSLASH_WORDS.has(w) || GREEK.has(w)) return `${pre}\\${w}`
    if (w === 'eps') return `${pre}\\epsilon`
    return `${pre}\\mathrm{${w}}`
  })
  return t.replace(/\s+/g, ' ').trim()
}

// whatever the model sent → a safe spec, or null when there's no formula to show
function cleanSpec(raw) {
  if (!raw || typeof raw !== 'object') return null
  const formula = normalizeTex(text(raw.formula, 120))
  if (!formula) return null
  const parts = (Array.isArray(raw.parts) ? raw.parts : [])
    .map((p) => ({ tex: trimOps(normalizeTex(text(p && (p.tex != null ? p.tex : p.text), 80))), note: text(p && p.note, 70) }))
    .filter((p) => p.tex && formula.includes(p.tex)).slice(0, 4)
  return { title: text(raw.title, 48), formula, parts, takeaway: text(raw.takeaway, 80) }
}

// R3: a part is a term, not the operator joining it ("\cdot g" from Nemotron → "g")
const EDGE_OP = /^(?:\\cdot|\\times|[+\-=])\s*|\s*(?:\\cdot|\\times|[+\-=])$/
function trimOps(tex) {
  let t = tex
  while (EDGE_OP.test(t) && t.replace(EDGE_OP, '').trim()) t = t.replace(EDGE_OP, '').trim()
  return t
}

// R3: the whole group a part sits inside, so the retry can name it ("\sqrt{\mathrm{mean}(x^2) + \epsilon}")
function enclosingGroup(formula, at) {
  let depth = 0, open = -1
  for (let i = at - 1; i >= 0; i--) {
    if (formula[i] === '}' && formula[i - 1] !== '\\') depth++
    else if (formula[i] === '{' && formula[i - 1] !== '\\') { if (depth === 0) { open = i; break } depth-- }
  }
  if (open < 0) return null
  let start = open
  const cmd = /\\[A-Za-z]+$/.exec(formula.slice(0, open))
  if (cmd) start = open - cmd[0].length
  else if (formula[open - 1] === '}') return enclosingGroup(formula, open)   // the second argument of a \frac
  let end = open
  for (let d = 0; end < formula.length; end++) {
    if (formula[end] === '{') d++
    else if (formula[end] === '}' && --d === 0) break
  }
  if (cmd && cmd[0] === '\\frac' && formula[end + 1] === '{') {               // \frac takes two groups
    for (let d = 0, j = end + 1; j < formula.length; j++) {
      if (formula[j] === '{') d++
      else if (formula[j] === '}' && --d === 0) { end = j; break }
    }
  }
  const group = formula.slice(start, end + 1)
  return /^\\(?:mathrm|mathbf|mathit|mathcal|mathbb|text|operatorname)\{/.test(group) ? enclosingGroup(formula, start) || group : group
}

// R1: the single-letter variables (and Greek names) in some math, ignoring words such as softmax, sqrt or mean
function mathVars(s) {
  let t = String(s || '').replace(/[αβγδεθλμπστφωΣ]/g, (c) => ` ${UNICODE_GREEK[c]} `)
  t = t.replace(/\\(?:mathcal|mathrm|mathbf|mathit|mathbb|mathsf|text|operatorname)\{([^{}]*)\}/g, ' $1 ')
  t = t.replace(/\\top\b/g, ' T ').replace(/\\([A-Za-z]+)/g, (_, c) => (GREEK.has(c) ? ` ${c} ` : ' '))
  const vars = new Set()
  for (const w of t.match(/[A-Za-z]+/g) || []) {
    if (GREEK.has(w)) vars.add(w)
    else if (w.length <= 2) for (const ch of w) vars.add(ch)
  }
  return vars
}

// R1: the formulas inside a selection: runs of tokens that hold a math sign, joined by short tokens between
// them. A selection can hold several (one line had both O(N_L(Ld^2 + L^2 d)) and 8Ld^2 + 4L^2 d + 2F_FFN(L, d)).
function selectionMath(selection) {
  const sign = /[\\^_=+*/()²³·×√Σ∑]|[A-Za-z]\d|\d[A-Za-z]/
  const runs = []
  let run = []
  for (const tok of String(selection || '').split(/\s+/).filter(Boolean)) {
    if (sign.test(tok) || tok.length <= 2) run.push(tok)
    else { if (run.some((x) => sign.test(x))) runs.push(run.join(' ')); run = [] }
  }
  if (run.some((x) => sign.test(x))) runs.push(run.join(' '))
  return runs.filter((r) => mathVars(r).size)
}

function texProblems(tex) {
  const out = []
  for (const [, c] of tex.matchAll(/\\([A-Za-z]+)/g)) {
    if (!TEX_OK.has(c)) out.push(`\\${c} can't be typeset${SUGGEST[c] ? `; use \\${SUGGEST[c]}` : ''}`)
  }
  let depth = 0
  for (const ch of tex.replace(/\\[{}]/g, '')) { depth += ch === '{' ? 1 : ch === '}' ? -1 : 0; if (depth < 0) break }
  if (depth !== 0) out.push('its { } braces are unbalanced')
  return out
}

// the rules a spec must meet before it's rendered → a list of problems, [] when it's fine.
// Each problem says where it is ({ part: i } or the formula) so a part can be dropped without losing the clip.
function checkSpec(spec, selection = '') {
  if (!spec || !spec.formula) return [{ msg: 'no formula' }]
  const f = spec.formula
  const out = texProblems(f).map((msg) => ({ msg: `formula: ${msg}` }))                       // R2
  if (/[^\\]\*|^\*/.test(f)) out.push({ msg: 'formula: write products as \\cdot or side by side, never *' })
  const runs = selectionMath(selection)
  if (runs.length) {                                                                          // R1: matches ANY one of them
    const have = mathVars(f)
    const score = (run) => {
      const want = mathVars(run)
      const kept = [...want].filter((v) => have.has(v)).length / want.size
      const own = have.size ? [...have].filter((v) => want.has(v)).length / have.size : 0
      return { run, want, kept, own, ok: kept >= 0.75 && own >= 0.4 }
    }
    const scored = runs.map(score)
    if (!scored.some((r) => r.ok)) {
      const best = scored.sort((a, b) => b.kept - a.kept)[0]
      out.push({ msg: `formula: it must be the formula in the selection (${best.run.slice(0, 80)}); it is missing ${[...best.want].filter((v) => !have.has(v)).join(', ') || 'its symbols'}` })
    }
  }
  if (!spec.parts.length) out.push({ msg: 'give 1 to 4 parts' })                              // R3
  const spans = []
  spec.parts.forEach((p, i) => {
    const at = f.indexOf(p.tex)
    for (const m of texProblems(p.tex)) out.push({ part: i, msg: `part "${p.tex}": ${m}` })
    let depth = 0
    for (const ch of f.slice(0, at).replace(/\\[{}]/g, '')) depth += ch === '{' ? 1 : ch === '}' ? -1 : 0
    if (depth > 0) {
      const g = enclosingGroup(f, at)
      out.push({ part: i, msg: `part "${p.tex}" sits inside { }: use the whole group${g ? ` "${g}"` : ' it belongs to'} as the part instead` })
    }
    if (/^[\^_]|[\^_\\]$/.test(p.tex)) out.push({ part: i, msg: `part "${p.tex}" cuts a ^ or _ off its base` })
    if (spans.some(([a, b]) => at < b && at + p.tex.length > a)) out.push({ part: i, msg: `part "${p.tex}" overlaps another part` })
    spans.push([at, at + p.tex.length])
    const words = p.note.split(/\s+/).filter(Boolean).length                                  // R4
    if (!words) out.push({ part: i, msg: `part "${p.tex}" has no note` })
    else if (words > 9) out.push({ part: i, msg: `part "${p.tex}": the note has ${words} words; at most 8` })
  })
  if (spec.parts.length >= 2 && !spec.takeaway) out.push({ msg: 'add a takeaway line' })      // R7
  return out
}

// R10: after the one retry, drop the parts that still break a rule; a broken formula means no clip at all
function settle(spec, problems) {
  if (!spec || problems.some((p) => p.part == null && p.msg !== 'add a takeaway line' && p.msg !== 'give 1 to 4 parts')) return null
  const bad = new Set(problems.filter((p) => p.part != null).map((p) => p.part))
  return { ...spec, parts: spec.parts.filter((_, i) => !bad.has(i)) }
}

const available = () => fs.existsSync(path.join(VENV, 'manimgl.exe')) && fs.existsSync(path.join(VENV, 'ffmpeg.exe'))

// spec → mp4 bytes. 960×540 at 24 fps: sharp enough for typeset math in the box and the detail window.
function render(spec, { timeoutMs = 45000 } = {}) {
  return new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-tutor-'))
    const done = (err, val) => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* in use */ } err ? reject(err) : resolve(val) }
    fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(spec))
    fs.writeFileSync(path.join(dir, 'manim.yml'), 'camera:\n  background_color: "#000000"\n  fps: 24\n')
    const child = spawn(path.join(VENV, 'manimgl.exe'),
      [SCENE, 'Formula', '-w', '-r', '960x540', '--video_dir', dir, '--file_name', 'lens', '--config_file', path.join(dir, 'manim.yml')],
      { cwd: dir, windowsHide: true, env: { ...process.env, PATH: `${VENV};${process.env.PATH}`, POCKET_TUTOR_SPEC: path.join(dir, 'spec.json'), PYTHONIOENCODING: 'utf-8' } })
    let err = ''
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000) })
    child.stdout.on('data', () => {})
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.on('error', (e) => { clearTimeout(timer); done(e) })
    child.on('close', (code) => {
      clearTimeout(timer)
      const out = path.join(dir, 'lens.mp4')
      if (code === 0 && fs.existsSync(out)) done(null, fs.readFileSync(out))
      else done(new Error(`manimgl exited ${code}: ${err.split('\n').filter(Boolean).slice(-2).join(' ')}`))
    })
  })
}

module.exports = { cleanSpec, normalizeTex, checkSpec, settle, mathVars, selectionMath, render, available }
