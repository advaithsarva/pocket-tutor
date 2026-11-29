// What the box shows, built up from the phases main.js sends. Pure, so test/pure.test.js can drive it.
// Every message carries the lookup's id: older lookups are ignored, a newer one starts clean.
// The box shows the explanation and nothing else: no sources, no searches, no model names.

function fresh(id = 0) {
  return { id, answer: '', busy: false, status: '', error: false, snippets: [], drawing: false, video: null, qa: [], asking: false, ready: false }
}

function reduce(prev, s) {
  if (!s || s.id < prev.id) return prev
  const st = s.id > prev.id ? fresh(s.id) : { ...prev }
  switch (s.phase) {
    case 'blocked':
    case 'empty':
      return { ...st, status: s.message, error: s.phase === 'blocked', busy: false }
    case 'ready':
      return { ...st, ready: true, busy: false, error: false, status: '' }
    case 'start':
      return { ...st, ready: false, busy: true, error: false, status: 'Thinking…' }
    case 'sources':
      return { ...st, snippets: s.snippets || [] }
    case 'answer':
      return { ...st, answer: String(s.text || ''), status: '' }
    case 'done':
      if (s.error) return { ...st, busy: false, drawing: false, status: `Couldn't explain this: ${s.error}`, error: true }
      return { ...st, busy: false, status: '', drawing: !!s.drawing }
    case 'visual':
      return { ...st, drawing: false, video: s.video || null }
    default:
      return reduceAsk(st, s) || st
  }
}

// Follow-up questions ("I didn't understand"): each one adds { q, a } under the explanation; the answer streams in.
// Shared by the box and the detail window. Returns null for any other phase.
function reduceAsk(st, s) {
  const lastTo = (a) => st.qa.map((x, i) => (i === st.qa.length - 1 ? { ...x, a } : x))
  switch (s.phase) {
    case 'ask-start': return { ...st, asking: true, qa: [...st.qa, { q: String(s.q || ''), a: '' }] }
    case 'ask-answer': return st.qa.length ? { ...st, qa: lastTo(String(s.text || '')) } : st
    case 'ask-done': return { ...st, asking: false }
    case 'ask-error': return { ...st, asking: false, qa: st.qa.length ? lastTo(`Couldn't answer that: ${s.message}`) : st.qa }
    default: return null
  }
}

// The detail window: the full explanation, plus what the small box leaves out (code, related ideas, the
// clip, web links to read more). Still no model names.
function freshDetail(id = 0) {
  return { id, title: '', text: '', busy: false, error: '', snippets: [], web: [], related: [], video: null, qa: [], asking: false }
}

function reduceDetail(prev, s) {
  if (!s || s.id < prev.id) return prev
  const st = s.id > prev.id ? freshDetail(s.id) : { ...prev }
  switch (s.phase) {
    case 'start':
      return { ...st, title: s.title || '', snippets: s.snippets || [], web: s.web || [], related: s.related || [],
        video: s.video || null, busy: !st.text, error: '' }
    case 'answer':
      return { ...st, text: String(s.text || ''), busy: !s.done }
    case 'error':
      return { ...st, busy: false, error: `Couldn't write the detailed explanation: ${s.message}` }
    default:
      return reduceAsk(st, s) || st
  }
}

// `path:line` in the answer → the snippet it points at, if that file was one of the snippets
function codeRef(text, snippets) {
  const m = /^([\w.\-/\\]+):(\d+)$/.exec(String(text).trim())
  if (!m) return null
  const file = m[1].replace(/\\/g, '/')
  return snippets.some((s) => s.file === file) ? { file, line: Number(m[2]) } : null
}

// While an answer streams, its end is half-written: an open code fence, an open $$ or $ formula. Rendered as is, the
// page flips between raw text and typeset text on every update, which looked like shaking. This cuts the unfinished
// piece off, so only complete pieces are drawn. Only used while writing; the finished text is shown as it is.
function settleMarkdown(text) {
  let t = String(text || '')
  if (((t.match(/^```/gm) || []).length) % 2) return t + '\n```'                 // inside a code block: close it
  if (((t.match(/\$\$/g) || []).length) % 2) t = t.slice(0, t.lastIndexOf('$$'))  // an open display formula
  const nl = t.lastIndexOf('\n'), tail = t.slice(nl + 1)
  if (((tail.replace(/\$\$/g, '').match(/\$/g) || []).length) % 2) t = t.slice(0, nl + 1 + tail.lastIndexOf('$'))   // an open inline formula
  return t
}

module.exports = { fresh, reduce, freshDetail, reduceDetail, codeRef, settleMarkdown }
