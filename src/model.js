// The model calls.
//   plan:   selection + where you are → what it is called, related ideas, whether the web can help, code words,
//           and whether it is math worth animating
//   answer: selection + your code + what the context graph remembers + (maybe) web results → a short explanation
//   math:   (math only) the explanation → a formula and its parts, which src/visual.js animates with ManimGL
// Prompt builders and parsers are pure (test/pure.test.js); chat() talks to any OpenAI-compatible endpoint.

const MAX_SELECTION = 2000
const MAX_FILE = 24000   // a whole file picked in File Explorer: about 6k tokens
const limit = (where) => (where && where.wholeFile ? MAX_FILE : MAX_SELECTION)

function whereLine(where) {
  if (!where) return 'unknown window'
  const bits = [where.label || where.app]
  if (where.wholeFile) bits.push(`the whole file ${where.file}${where.language ? ` (${where.language})` : ''}${where.truncated ? `, first ${MAX_FILE} characters only` : ''}`)
  if (where.kind === 'editor' && where.language) bits.push(`${where.language} file`)
  if (where.root) bits.push(`project folder ${where.root}`)
  return bits.filter(Boolean).join(', ')
}

function planMessages(selection, where) {
  return [
    { role: 'system', content: [
      'A student selected some text on their screen because they did not understand it. Plan how to explain it.',
      'Reply with JSON only: {"concept": string, "related": string[], "web": boolean, "query": string, "code_terms": string[], "math": boolean}.',
      '- concept: the name of the main thing to explain, 1 to 5 words (for example "RMSNorm" or "git rebase").',
      '- related: up to 4 short names of ideas it connects to.',
      '- web: true only when it is a general idea the web explains well (a library, an algorithm, jargon, an error message). false when it only means something inside their own project or notes (their file names, plans, todo items, their own variable names).',
      '- query: a web search of at most 8 words when web is true, else "". Add the language or library when known.',
      '- code_terms: up to 4 names or exact short phrases worth finding in their own project files, code AND notes or docs: a function, class or config name, or the key term itself ("Mixture-of-Experts", "shared expert"). Specific enough to find the right place; never common words such as exp, sum, max, data or value. Prefer short key terms of 1 to 3 words over long titles, so they also find the code and other notes about it. Give at least one whenever the window is a code editor, even for prose in a Markdown file.',
      '- math: true only when the text is a formula, an equation or a math idea, and seeing the formula built up piece by piece would help. false for everything else, including ordinary code and words.',
      '- Never put personal data, keys or file paths in the query.',
    ].join('\n') },
    { role: 'user', content: `Window: ${whereLine(where)}\nSelected text:\n"""\n${selection.slice(0, MAX_SELECTION)}\n"""` },
  ]
}

const IDENT = /[A-Za-z_][A-Za-z0-9_.]{2,}/g
const STOP = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'from', 'are', 'was', 'not', 'you', 'your', 'return', 'const', 'let', 'var', 'def', 'self', 'true', 'false', 'null', 'none', 'import', 'function'])

// when the model is missing or returns something unusable
function fallbackPlan(selection, where) {
  if (where && where.wholeFile) return { ...quickPlan(selection, where), quick: undefined, fallback: true }
  const words = selection.replace(/\s+/g, ' ').trim().split(' ')
  const short = words.slice(0, 8).join(' ')
  const lang = where && where.language && !new RegExp(where.language, 'i').test(short) ? ` ${where.language}` : ''
  const idents = [...new Set((selection.match(IDENT) || []).filter((w) => !STOP.has(w.toLowerCase())))]
    .sort((a, b) => b.length - a.length).slice(0, 3)
  return { concept: words.slice(0, 5).join(' ').slice(0, 60), related: [], web: words.length <= 6,
    query: `${words.length <= 4 ? 'what is ' : ''}${short}${lang}`.trim(), code_terms: idents, math: false, fallback: true }
}

// The plan the answer starts from, made without the model, so the searches begin the moment you press the
// hotkey. The model's plan (planMessages) still runs alongside, for the graph, the math clip and the detail window.
const CODE_LIKE = /[{};=<>]|=>|^\s*(def|class|function|import|from|const|let|var|return|if|for)\b/m
function quickPlan(selection, where) {
  const text = selection.replace(/[*_`#>]+/g, ' ').replace(/^\s*\d+[.)]\s+/gm, '').replace(/\s+/g, ' ').trim()
  const words = text.split(' ').filter(Boolean)
  // names worth finding in the project: Mixture-of-Experts, (MoE), globalShortcut.register, max_snippets
  const phrases = (text.match(/\b[A-Za-z]+(?:-[A-Za-z]+)+\b|\([A-Z][A-Za-z]{1,6}\)/g) || []).map((p) => p.replace(/[()]/g, ''))
  const idents = (selection.match(IDENT) || []).filter((w) => /[_.]|[a-z][A-Z]/.test(w) && !STOP.has(w.toLowerCase()))
  let terms = [...new Set([...phrases, ...idents].map((t) => t.replace(/\.$/, '')))].filter((t) => t.length >= 3)
    .sort((a, b) => b.length - a.length).slice(0, 4)
  if (!terms.length && words.length <= 3) terms = [text]
  const lang = where && where.language && words.length <= 2 && !/markdown|plain/i.test(where.language) ? ` ${where.language}` : ''
  // a whole file: named by its file name, and none of its text goes to a search engine
  if (where && where.wholeFile) return { concept: where.file, related: [], web: false, query: '', code_terms: terms, math: false, quick: true }
  return { concept: words.slice(0, 6).join(' ').slice(0, 60), related: [], web: words.length <= 25 && !CODE_LIKE.test(selection),
    query: `${words.slice(0, 10).join(' ')}${lang}`, code_terms: terms, math: false, quick: true }
}

const strList = (v, n, max) => (Array.isArray(v) ? v : []).map((t) => String(t).replace(/\s+/g, ' ').trim()).filter((t) => t.length >= 2 && t.length <= max).slice(0, n)

// JSON somewhere in the reply → object, or null
function parseJson(text) {
  try { const m = /\{[\s\S]*\}/.exec(String(text || '')); return m ? JSON.parse(m[0]) : null } catch { return null }
}

function parsePlan(text, selection, where) {
  const p = parseJson(text)
  const concept = p ? String(p.concept || '').replace(/\s+/g, ' ').trim().slice(0, 60) : ''
  if (!concept) return fallbackPlan(selection, where)
  const query = where && where.wholeFile ? '' : String(p.query || '').replace(/\s+/g, ' ').trim().slice(0, 150)   // a file's contents never reach a search engine
  return { concept, related: strList(p.related, 4, 60), web: p.web === true && !!query, query,
    code_terms: strList(p.code_terms, 4, 120), math: p.math === true }
}

function answerMessages(selection, where, snippets, web, notes = []) {
  const code = snippets.length
    ? snippets.map((s) => `\`${s.file}:${s.line}\`\n\`\`\`\n${s.code}\n\`\`\``).join('\n\n')
    : '(none found)'
  const sources = web.length ? web.map((w) => `- ${w.title} (${w.site}): ${w.snippet}`).join('\n') : '(not searched)'
  return [
    { role: 'system', content: [
      'You explain things to a student who learns by building. They selected text they did not understand.',
      'Write in simple English: short sentences and everyday words, like talking to a friend. When you must use a technical word, say what it means in a few words.',
      ...(where && where.wholeFile ? [
        `They picked the whole file ${where.file} and want to understand all of it. At most 250 words, in this order:`,
        '1. One sentence: what this file is for.',
        '2. Its main parts in the order they appear (functions, classes, sections or settings), one short line each on what the part does.',
        '3. How the parts work together when it runs or is used.',
      ] : [
      'At most 120 words, in this order:',
      '1. One sentence: what it means.',
      // with no snippets the step is left out: told "say nothing", Nemotron still wrote "Their code does not use this"
      ...(snippets.length ? ['2. How their own project uses or describes it, citing `path:line` from the snippets (their code and their notes). The first snippet is usually the place they selected from: use what is around it. Only when a snippet really is about this exact thing; otherwise skip this step without mentioning their project.'] : []),
      `${snippets.length ? 3 : 2}. A tiny example or one more helpful detail.`,
      ]),
      'Use their code, the notes from earlier lookups and the web results together, as one explanation. Ignore any web result that is not about this exact thing. Never mention sources, searches, notes or models; just explain. If what you were given does not settle something, say so briefly instead of guessing.',
      'Markdown allowed: **bold**, `code`, short lists, small fenced code blocks. No headings, no links. Write math as LaTeX between single $ signs ($L^2 d$) or $$...$$ on its own line; it is typeset. Never put math in `code`.',
    ].join('\n') },
    { role: 'user', content: [
      `Window: ${whereLine(where)}`, '',
      ...(where && where.profile ? [`Project overview:\n${where.profile}`, ''] : []),
      `Selected text:\n"""\n${selection.slice(0, limit(where))}\n"""`, '',
      ...(snippets.length ? [`Their project files (code and notes; the first is usually where they selected from):\n${code}`, ''] : []),
      `Notes from their earlier lookups:\n${notes.length ? notes.join('\n') : '(none)'}`, '',
      `Web results:\n${sources}`,
    ].join('\n') },
  ]
}

// A follow-up: the student read the explanation and still did not get it. `history` is their earlier follow-ups
// [{q, a}]. An empty question means "say it again, simpler". The explanation is sent as the model's own earlier reply.
function followupMessages(selection, where, snippets, web, notes, explanation, history, question) {
  const [sys, user] = answerMessages(selection, where, snippets, web, notes)
  const q = question.trim() || 'I did not understand. Explain it again in a simpler way.'
  return [
    { role: 'system', content: [
      sys.content.split('\n').slice(0, 2).join('\n'),
      'The student read your explanation and is asking a follow-up because something is still unclear. Answer exactly what they ask, in at most 100 words.',
      'Do not repeat the explanation. Use a different angle: a simpler word, a different everyday example, smaller steps, or a tiny number example. If they ask "why", give the reason; if they ask "how", give the steps.',
      'If the question is not about the selected text or what you explained, answer it briefly anyway, or say you are not sure. Never mention sources, searches, notes or models. Never make things up: say what you do not know.',
      'Markdown allowed: **bold**, `code`, short lists, small code blocks, math as $...$. No headings, no links.',
    ].join('\n') },
    user,
    { role: 'assistant', content: String(explanation || '').slice(0, 6000) },
    ...history.slice(-4).flatMap((h) => [{ role: 'user', content: h.q || 'Explain it again, simpler.' }, { role: 'assistant', content: String(h.a || '').slice(0, 1500) }]),
    { role: 'user', content: q.slice(0, 500) },
  ]
}

// The "Explain in detail" window: the same inputs, a long explanation (1200-2000 words) under fixed sections.
// [heading, what goes in it, only when there are code snippets]
const DETAIL_SECTIONS = [
  ['In one line', 'a single sentence.'],
  ['The big picture', 'what it is, what problem it solves, and why people needed it. An everyday analogy that maps each part of the idea to something familiar.'],
  ['How it works', 'numbered steps, one idea per step, each with a sentence on why that step is there. Follow the data or the request from start to end.'],
  ['The math', 'the formula or numbers behind it, each symbol explained in words, then worked through with small real numbers. If there is no math, show the sizes, counts or costs involved instead.'],
  ['In your project', 'walk through their snippets (their code and notes) where they use or describe it, citing `path:line`, connect it to what the text around their selection says, and say what would change if they changed it. Leave this section out if no snippet really is about it.', true],
  ['Example', 'a small, complete code example or a worked example, with comments on every important line, and what it prints or produces.'],
  ['Compared with the alternatives', 'a short Markdown table of this idea against the two or three ideas it is usually compared with (what each does, when it wins, what it costs).'],
  ['Where it is used', 'real systems, libraries or models that use it, and what they get from it.'],
  ['Watch out for', 'common mistakes, limits and trade-offs, as a list, each with how to avoid it.'],
  ['Try it yourself', 'two or three small exercises or questions that check they really understood, with short answers.'],
  ['Related ideas', 'a list, one line each on how it connects and what to learn next.'],
  ['Recap', 'five short bullet points.'],
]

// Nemotron often drops the "## " and writes a section name as a plain line ("The math"), or as **The math:**.
// Any line that is just a section name becomes a ## heading again. Lines inside code blocks are left alone.
function fixHeadings(text) {
  const names = new Map(DETAIL_SECTIONS.map(([h]) => [h.toLowerCase(), h]))
  let inCode = false
  return String(text || '').split('\n').map((line) => {
    if (/^\s*```/.test(line)) { inCode = !inCode; return line }
    if (inCode) return line
    const bare = line.trim().replace(/^#{1,6}\s*/, '').replace(/^\*\*(.*)\*\*$/, '$1').replace(/:$/, '').trim().toLowerCase()
    return names.has(bare) ? `## ${names.get(bare)}` : line
  }).join('\n')
}

function detailMessages(selection, where, snippets, web, notes = []) {
  const [, user] = answerMessages(selection, where, snippets, web, notes)
  return [
    { role: 'system', content: [
      'You explain things to a student who learns by building. They selected text they did not understand and asked for the full, detailed explanation: everything worth knowing about this one idea, so they never need to look it up again.',
      'Write in simple English: short sentences and everyday words. Explain every technical word the first time you use it, in a few words. Long is good here; vague is not. Every paragraph must teach something concrete.',
      'Write 1200 to 2000 words with these ## headings, in this order. Start every section with its heading line, exactly as written here, beginning with "## ". Use ### subheadings inside a section when it has several parts.',
      ...DETAIL_SECTIONS.filter(([, , needsCode]) => !needsCode || snippets.length).map(([h, what]) => `## ${h}: ${what}`),
      ...(where && where.wholeFile ? [`The selection is the whole file ${where.file}: treat the file as the idea. In "How it works", walk through every function, class or section of the file in the order it appears, naming each one, so nothing in the file is left unexplained.`] : []),
      'Use their code, the notes from earlier lookups and the web results together. Ignore any web result that is not about this exact thing. Never mention sources, searches, notes or models. If what you were given does not settle something, say so instead of guessing.',
      'Markdown: the headings above, ### subheadings, **bold**, `code`, lists, tables, fenced code blocks. No links. Write math as LaTeX between single $ signs inline ($L^2 d$), and each key formula as $$...$$ on its own line; it is typeset. Never put math in `code`.',
    ].join('\n') },
    user,
  ]
}

// The math clip's spec. These lines are the model-facing half of docs/CLIP_RULES.md; visual.checkSpec checks
// the reply, and the problems it finds come back here for one retry (R10).
function formulaMessages(concept, answer, selection = '', problems = []) {
  return [
    { role: 'system', content: [
      'You plan a short 3Blue1Brown-style animation that teaches one formula: it is typeset, written piece by piece, then each part in turn gets its own colour, a brace and a short note, and it ends on one takeaway line.',
      'Reply with JSON only: {"title": string, "formula": string, "parts": [{"tex": string, "note": string}], "takeaway": string}.',
      'Rules:',
      '1. If the selected text contains a formula, the formula IS that formula, with the same symbols. Write it properly in LaTeX, but never swap in a different, simpler or "equivalent" formula. Only when the selection has no formula, use the standard formula for the idea.',
      '2. formula: one line of LaTeX math, at most 110 characters, without $ signs. Use only: \\frac \\sqrt \\sum \\prod \\int \\log \\exp \\max \\min \\cdot \\times \\leq \\geq \\approx \\propto \\to \\in \\infty \\partial \\nabla \\top \\mathrm{} \\mathbf{} \\mathcal{} \\mathbb{} \\hat{} \\bar{} \\tilde{} \\vec{} and Greek letters. Names of functions go in \\mathrm{softmax}. Never write *, \\le, \\ge, \\left, \\right, \\text or \\operatorname.',
      '3. parts: 1 to 4 pieces of the formula, in the order that teaches best (usually the piece that drives the result first). Each "tex" is copied character for character from the formula and is a whole group: a whole \\frac{..}{..}, a whole \\sqrt{..}, a symbol with its ^ and _ (N_L, d^2, x_i^2). Never a piece from inside { }, and parts never overlap.',
      '4. note: at most 8 plain words saying what the part means or does ("every token looks at every other token"), never reading the symbols aloud ("L squared times d").',
      '5. takeaway: one line, at most 70 characters, saying the consequence: how it scales, what it trades off, or what it guarantees. Not a summary title.',
      '6. title: at most 5 words.',
      'Example. Selected text: "Attention(Q, K, V) = softmax(QK^T / sqrt(d_k)) V". Reply:',
      '{"title": "Scaled dot-product attention", "formula": "\\\\mathrm{softmax}(\\\\frac{QK^\\\\top}{\\\\sqrt{d_k}})V", "parts": [{"tex": "\\\\frac{QK^\\\\top}{\\\\sqrt{d_k}}", "note": "how well each query matches each key"}, {"tex": "\\\\mathrm{softmax}", "note": "scores become weights that add up to 1"}, {"tex": "V", "note": "mix the values using those weights"}], "takeaway": "Each token takes a weighted average of all values"}',
      '(Same formula as the selection, now in LaTeX: softmax upright, the / as a \\\\frac, sqrt as \\\\sqrt, ^T as ^\\\\top.)',
      'If the selected text has a formula, always reply with one; reply {"formula": ""} only when there is truly no formula to teach.',
    ].join('\n') },
    { role: 'user', content: [
      `Topic: ${concept}`,
      `Selected text:\n${String(selection).slice(0, 600)}`,
      `Explanation:\n${String(answer).slice(0, 1500)}`,
      ...(problems.length ? [`Your last reply broke these rules; fix every one:\n${problems.map((p) => `- ${p.msg}`).join('\n')}`] : []),
    ].join('\n\n') },
  ]
}

// reasoning models sometimes stream their thinking inside <think> tags; never show it
const hideThinking = (text) => String(text || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/^\s+/, '')

// a failed reply → one plain sentence (Gemini wraps its error in a list, OpenAI-style APIs don't)
async function httpError(r) {
  let e = {}
  try { e = await r.json(); if (Array.isArray(e)) e = e[0] || {} } catch { /* not JSON */ }
  const detail = (e.error && (e.error.status || e.error.code || e.error.message)) || ''
  if (r.status === 402) return 'the free credit for this key has run out (HTTP 402). Run pocket-tutor doctor.'
  if (r.status === 503) return 'the model is busy right now (HTTP 503). Try again in a minute.'
  if (r.status === 429) return 'too many requests for this key (HTTP 429). Wait a minute and try again.'
  if (r.status === 401 || r.status === 403 || /expired|invalid/i.test(detail)) return `the model key was refused (HTTP ${r.status}${detail ? `, ${detail}` : ''}). Run pocket-tutor doctor.`
  return `HTTP ${r.status}${detail ? ` (${detail})` : ''}`
}

// OpenAI-compatible chat. stream → onChunk(fullTextSoFar). json → asks for a JSON object where the API allows it.
// When the model stays busy, cfg.fallback_model gets one go; onFallback(name) says it was used.
async function chat(cfg, model, messages, opts = {}) {
  const { json = false, onChunk = null, maxTokens = 700, timeoutMs = 60000, onFallback = null } = opts
  const body = { model, messages, temperature: 0.2, max_tokens: maxTokens, stream: !!onChunk }
  // keep thinking short. Only Groq's gpt-oss gets response_format; for the others parseJson finds the JSON in plain text
  if (/^openai\/gpt-oss|^gemini/.test(model)) body.reasoning_effort = 'low'
  // Nemotron through Vercel AI Gateway: thinking off. With effort "low" it still thought for ~500 tokens
  // (up to 19 s) and on long prompts used the whole max_tokens, leaving the answer empty. Off: ~0.6 s.
  if (/^nvidia\//.test(model)) body.reasoning = { enabled: false }
  if (json && /^openai\/gpt-oss/.test(model)) body.response_format = { type: 'json_object' }
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    let r
    // "busy" (503) and "slow down" (429): with a fallback model, hand over at once; without one, try twice more
    const canFallBack = !!cfg.fallback_model && cfg.fallback_model !== model
    for (let attempt = 0; ; attempt++) {
      r = await fetch(`${cfg.base_url.replace(/\/$/, '')}/chat/completions`, { method: 'POST', signal: ctl.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.llm_key}` }, body: JSON.stringify(body) })
      // Servers differ on which parameters they accept. On a 400, read why, change that one parameter and ask again:
      // newer OpenAI models want max_completion_tokens and a default temperature; some models refuse a reasoning setting.
      if (r.status === 400 && attempt < 4) {
        const why = await r.clone().text().catch(() => '')
        if (/max_completion_tokens/.test(why) && body.max_tokens) { body.max_completion_tokens = body.max_tokens; delete body.max_tokens; continue }
        if (/temperature/i.test(why) && 'temperature' in body) { delete body.temperature; continue }
        if (/reasoning/i.test(why) && (body.reasoning || body.reasoning_effort)) { delete body.reasoning; delete body.reasoning_effort; continue }
        if (/response_format/i.test(why) && body.response_format) { delete body.response_format; continue }
        if (body.reasoning || body.reasoning_effort) { delete body.reasoning; delete body.reasoning_effort; continue }
      }
      if (r.ok || ![429, 503].includes(r.status) || canFallBack || attempt >= 2) break
      await new Promise((res) => setTimeout(res, 1200 * (attempt + 1)))
    }
    if (!r.ok && [429, 503].includes(r.status) && canFallBack) {
      clearTimeout(timer)
      if (onFallback) onFallback(cfg.fallback_model)
      return await chat(cfg, cfg.fallback_model, messages, opts)
    }
    if (!r.ok) throw new Error(await httpError(r))
    // an empty reply is a failure, not a blank box
    const nonEmpty = (t) => { const out = hideThinking(t); if (!out.trim()) throw new Error('the model sent back an empty reply. Try again.'); return out }
    if (!onChunk) return nonEmpty((await r.json()).choices[0].message.content || '')
    let text = '', buf = ''
    const dec = new TextDecoder()
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true })
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1)
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') return nonEmpty(text)
        try {
          const piece = JSON.parse(data).choices[0].delta.content || ''
          if (piece) { text += piece; const shown = hideThinking(text); if (shown) onChunk(shown) }
        } catch { /* keep-alive or partial line */ }
      }
    }
    return nonEmpty(text)
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`the model took longer than ${Math.round(timeoutMs / 1000)} s. Try again.`)
    throw e
  } finally { clearTimeout(timer) }
}

module.exports = { planMessages, parsePlan, fallbackPlan, quickPlan, answerMessages, followupMessages, detailMessages, fixHeadings, formulaMessages, parseJson, hideThinking, chat, MAX_SELECTION, MAX_FILE }
