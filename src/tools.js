// The terminal-only extras (they work on any OS, no tray app needed):
//   diff    pocket-tutor diff [git args]    what a change does and what could break
//   review  pocket-tutor review             a short quiz on the things you keep looking up
//   image   pocket-tutor explain --image f  a screenshot, chart or diagram
// Pure message builders live here so the tests can check them without a model.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { secretFile, mask } = require('./privacy')

const MAX_DIFF = 14000

// ---- diff ------------------------------------------------------------------------------------------

// Drop the parts of a diff that touch secret files, then mask anything key-shaped, then cut to size.
function cleanDiff(raw) {
  const parts = String(raw).split(/^(?=diff --git )/m)
  const kept = parts.filter((p) => {
    const m = /^diff --git a\/(.+?) b\//.exec(p)
    return !m || !secretFile(m[1])
  })
  const text = mask(kept.join(''))
  return text.length > MAX_DIFF ? text.slice(0, MAX_DIFF) + '\n[diff cut here: it was longer]' : text
}

function readDiff(args = [], cwd = process.cwd()) {
  // no argument: the unstaged and staged changes; "--staged" or a commit/range goes straight to git
  const git = (a) => execFileSync('git', ['--no-pager', 'diff', '--no-color', ...a], { cwd, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
  return cleanDiff(args.length ? git(args) : git(['HEAD']))
}

function diffMessages(diff, profile = '') {
  return [
    { role: 'system', content: [
      'You review a code change for someone who let an AI write much of it and has not read every line.',
      'Plain English, short sentences. At most 170 words, in this order:',
      '1. What this change does, in two sentences.',
      '2. The riskiest parts: up to three bullets, each naming a file and what could break or go wrong.',
      '3. One thing to check by hand before trusting it.',
      'Only use what is in the diff. If the diff is too small or too cut off to judge something, say so in a few words. Do not invent files or behaviour.',
      'Markdown allowed: **bold**, `code`, short lists. No headings.',
    ].join('\n') },
    { role: 'user', content: `${profile ? `Project:\n${profile}\n\n` : ''}Diff:\n\`\`\`diff\n${diff}\n\`\`\`` },
  ]
}

// ---- review quiz -----------------------------------------------------------------------------------

// The concepts worth a quiz: the ones looked up most, with a saved summary, most recent first on a tie.
function pickConcepts(graph, n = 4) {
  return Object.values(graph.nodes || {})
    .filter((x) => x.type === 'concept' && x.summary)
    .sort((a, b) => (b.count - a.count) || (b.last - a.last))
    .slice(0, n)
}

function quizMessages(concepts) {
  return [
    { role: 'system', content: 'You write one short quiz question per concept for a student. Each question must be answerable in one or two sentences, in plain English, and must test understanding, not a definition copied word for word. Reply with only JSON: {"questions":[{"concept":"...","question":"..."}]} in the same order as given.' },
    { role: 'user', content: concepts.map((c, i) => `${i + 1}. ${c.label}: ${c.summary}`).join('\n') },
  ]
}

function parseQuiz(text, concepts) {
  const m = /\{[\s\S]*\}/.exec(String(text))
  let qs = []
  try { qs = JSON.parse(m ? m[0] : '{}').questions || [] } catch { /* fall back below */ }
  const byConcept = new Map(qs.filter((q) => q && q.question).map((q) => [String(q.concept).toLowerCase(), q.question]))
  // a missing question becomes a plain one, so the quiz never shrinks because the model stumbled
  return concepts.map((c) => ({ concept: c.label, summary: c.summary, question: byConcept.get(c.label.toLowerCase()) || `In your own words, what is ${c.label}?` }))
}

function gradeMessages(q, answer) {
  return [
    { role: 'system', content: 'You mark a student\'s short answer. Reply in at most 40 words: start with "Right.", "Partly." or "Not yet.", then say what is missing or wrong in plain English. Be kind and specific. Use the reference only to judge.' },
    { role: 'user', content: `Question: ${q.question}\nReference: ${q.summary}\nStudent answer: ${answer || '(no answer)'}` },
  ]
}

// ---- image -----------------------------------------------------------------------------------------

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }

function imageDataUrl(file) {
  const mime = MIME[path.extname(file).toLowerCase()]
  if (!mime) throw new Error('use a .png, .jpg, .gif or .webp image')
  const buf = fs.readFileSync(file)
  if (buf.length > 8 * 1024 * 1024) throw new Error('the image is over 8 MB. Crop it or save a smaller copy.')
  return `data:${mime};base64,${buf.toString('base64')}`
}

function imageMessages(dataUrl, question = '') {
  return [
    { role: 'system', content: 'You explain what is on a screenshot, chart, error dialog or diagram to a student, in plain English and short sentences, at most 120 words. Say what it shows, what it means, and what to do about it if it is a problem. Do not guess at text you cannot read; say it is unclear. Markdown allowed: **bold**, `code`, short lists. No headings.' },
    { role: 'user', content: [
      { type: 'text', text: question || 'Explain this image.' },
      { type: 'image_url', image_url: { url: dataUrl } },
    ] },
  ]
}

module.exports = { cleanDiff, readDiff, diffMessages, pickConcepts, quizMessages, parseQuiz, gradeMessages, imageDataUrl, imageMessages, MAX_DIFF }
