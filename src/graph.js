// The context graph: what you have looked up before, kept only on this laptop (~/.explain-lens/graph.json).
//
//   concept ──related── concept          "RMSNorm" ── "LayerNorm"
//   concept ──seen_in── file (line)      "RMSNorm" ── my-project/src/model/norm.py:7
//   file    ──part_of── project          norm.py   ── C:\Projects\my-project
//
// Each lookup adds to it (remember). Before the next answer, recall() finds the concepts the selection
// mentions, walks one step to their neighbours, and hands the model a few short lines: what you were told
// before, what it connects to, and where it sits in your code. That's the "RAG" part, with no vector store.
// Everything here except load/save is pure, so test/pure.test.js drives it with an in-memory graph.
const fs = require('fs')
const path = require('path')

const MAX_NODES = 3000
const empty = () => ({ version: 1, nodes: {}, edges: [] })
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim()
const keyOf = (type, label) => `${type}:${norm(label).toLowerCase()}`

function upsert(g, type, label, extra = {}, now = Date.now()) {
  const id = keyOf(type, label)
  const n = g.nodes[id] || (g.nodes[id] = { type, label: norm(label), count: 0 })
  Object.assign(n, extra, { last: now })
  return n
}

function link(g, a, rel, b, line = null) {
  if (a === b) return
  const e = g.edges.find((x) => x.rel === rel && ((x.a === a && x.b === b) || (rel === 'related' && x.a === b && x.b === a)))
  if (e) { if (line) e.line = line; return }
  g.edges.push(line ? { a, rel, b, line } : { a, rel, b })
}

// one lookup → the graph. lookup: { concept, summary, related[], files: [{file, line}], root }
function remember(g, lookup, now = Date.now()) {
  const concept = norm(lookup.concept).slice(0, 80)
  if (!concept) return g
  const c = upsert(g, 'concept', concept, lookup.summary ? { summary: norm(lookup.summary).slice(0, 240) } : {}, now)
  c.count++
  const cid = keyOf('concept', concept)
  for (const r of (lookup.related || []).slice(0, 6)) {
    const label = norm(r).slice(0, 80)
    if (!label || label.toLowerCase() === concept.toLowerCase()) continue
    upsert(g, 'concept', label, {}, now)
    link(g, cid, 'related', keyOf('concept', label))
  }
  if (lookup.root) {
    upsert(g, 'project', lookup.root, { name: path.basename(lookup.root) }, now)
    for (const f of (lookup.files || []).slice(0, 4)) {
      const fileLabel = `${lookup.root}|${f.file}`
      upsert(g, 'file', fileLabel, { file: f.file, root: lookup.root }, now)
      link(g, cid, 'seen_in', keyOf('file', fileLabel), f.line || null)
      link(g, keyOf('file', fileLabel), 'part_of', keyOf('project', lookup.root))
    }
  }
  return prune(g)
}

// keep the graph small: drop the least used, oldest nodes and their edges
function prune(g, max = MAX_NODES) {
  const ids = Object.keys(g.nodes)
  if (ids.length <= max) return g
  const drop = new Set(ids.sort((a, b) => (g.nodes[a].count - g.nodes[b].count) || (g.nodes[a].last - g.nodes[b].last)).slice(0, ids.length - max))
  for (const id of drop) delete g.nodes[id]
  g.edges = g.edges.filter((e) => !drop.has(e.a) && !drop.has(e.b))
  return g
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// the selection → a few lines of what the graph already knows. root: the current project, preferred.
function recall(g, text, root = null, limit = 6) {
  const hay = ` ${norm(text).toLowerCase()} `
  const hits = Object.entries(g.nodes)
    .filter(([, n]) => n.type === 'concept' && n.label.length >= 2 &&
      new RegExp(`(^|[^a-z0-9_])${escapeRe(n.label.toLowerCase())}($|[^a-z0-9_])`).test(hay))
    .sort((a, b) => b[1].label.length - a[1].label.length || b[1].count - a[1].count)
    .slice(0, limit)
  const lines = []
  for (const [id, n] of hits) {
    const near = g.edges.filter((e) => e.a === id || e.b === id)
    const related = near.filter((e) => e.rel === 'related').map((e) => g.nodes[e.a === id ? e.b : e.a]).filter(Boolean).map((x) => x.label)
    const files = near.filter((e) => e.rel === 'seen_in').map((e) => ({ f: g.nodes[e.b], line: e.line }))
      .filter((x) => x.f && (!root || x.f.root === root)).map((x) => `${x.f.file}${x.line ? `:${x.line}` : ''}`)
    const bits = [n.summary ? `${n.label}: ${n.summary}` : n.label]
    if (related.length) bits.push(`connects to ${related.slice(0, 5).join(', ')}`)
    if (files.length) bits.push(`seen in this project at ${files.slice(0, 3).join(', ')}`)
    lines.push(`- ${bits.join('; ')}`)
  }
  return lines
}

// the first sentence of an answer, without Markdown, as the concept's short summary
function summaryOf(answer) {
  const plain = String(answer || '').replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim()
  const m = /^(.{20,240}?[.!?])(\s|$)/.exec(plain)
  return (m ? m[1] : plain.slice(0, 240)).trim()
}

function load(file) {
  try {
    const g = JSON.parse(fs.readFileSync(file, 'utf8'))
    return g && g.nodes && Array.isArray(g.edges) ? g : empty()
  } catch { return empty() }
}

// write to a temp file, then rename, so a crash never leaves half a graph
function save(file, g) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(g))
  fs.renameSync(tmp, file)
}

module.exports = { empty, remember, recall, summaryOf, prune, load, save, keyOf }
