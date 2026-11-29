// Web results from DuckDuckGo's plain HTML page (no key, the default), Brave or a SearXNG instance.
// The results are never shown: they only feed the explanation, and only when the planner says the
// selection is a general idea worth looking up. relevant() drops results that don't share the query's words.
const UA = 'pocket-tutor/0.3 (desktop lookup tool)'
const BRAVE = 'https://api.search.brave.com/res/v1'

const ENT = { quot: '"', amp: '&', lt: '<', gt: '>', nbsp: ' ', '#39': "'", '#x27': "'" }
const stripTags = (s) => String(s || '').replace(/<[^>]+>/g, '')
  .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => ENT[e.toLowerCase()] ??
    (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : m))
  .replace(/\s+/g, ' ').trim()

function site(url) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}

const isVideo = (url) => /^https?:\/\/(www\.|m\.)?(youtube\.com\/(watch|shorts)|youtu\.be\/|vimeo\.com\/\d)/.test(url)

async function get(url, { headers = {}, timeoutMs = 8000, json = false } = {}) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'user-agent': UA, accept: 'text/html,application/json', 'accept-language': 'en', ...headers } })
    if (!r.ok) throw new Error(`${site(url)}: HTTP ${r.status}`)
    return json ? await r.json() : await r.text()
  } finally { clearTimeout(timer) }
}

// ---- DuckDuckGo (no key) --------------------------------------------------------------------------

// DuckDuckGo answers a bare request (no accept headers) with a captcha page, so get() always sends them.
// DuckDuckGo wraps each link as //duckduckgo.com/l/?uddg=<real url>
function unwrap(href) {
  const h = stripTags(href)
  try {
    const u = new URL(h, 'https://duckduckgo.com')
    return u.searchParams.get('uddg') || (u.hostname.endsWith('duckduckgo.com') ? null : u.href)
  } catch { return null }
}

// html.duckduckgo.com page → [{title, url, site, snippet}], ads dropped
function parseDdg(html) {
  const out = []
  const blocks = String(html || '').split(/<div[^>]+class="[^"]*\bresult\b/).slice(1)
  for (const b of blocks) {
    if (/result--ad\b/.test(b.slice(0, 200))) continue
    const a = /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(b)
    if (!a) continue
    const url = unwrap(a[1])
    if (!url || /duckduckgo\.com\/y\.js/.test(url)) continue
    const sn = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(b)
    out.push({ title: stripTags(a[2]), url, site: site(url), snippet: sn ? stripTags(sn[1]).slice(0, 400) : '' })
  }
  return out
}

async function ddgSearch(query) {
  const html = await get(`https://html.duckduckgo.com/html/?${new URLSearchParams({ q: query, kl: 'wt-wt' })}`)
  if (/anomaly|captcha/i.test(html) && !/result__a/.test(html)) throw new Error('DuckDuckGo asked for a captcha; try again in a minute')
  return parseDdg(html)
}

// ---- Brave (optional key) -------------------------------------------------------------------------

function normalizeBrave(d) {
  return ((d && d.web && d.web.results) || []).map((x) => ({ title: stripTags(x.title), url: x.url, site: site(x.url), snippet: stripTags(x.description).slice(0, 400) }))
}

// ---- SearXNG: your own instance, with the JSON format switched on ---------------------------------

function normalizeSearxng(d) {
  return ((d && d.results) || []).map((x) => ({ title: stripTags(x.title), url: x.url, site: site(x.url), snippet: stripTags(x.content).slice(0, 400) }))
}

// ---- relevance ------------------------------------------------------------------------------------

const STOP = new Set(['the', 'and', 'for', 'with', 'what', 'how', 'does', 'why', 'is', 'are', 'in', 'of', 'to', 'a', 'an', 'on', 'it', 'its', 'explained', 'meaning', 'example', 'use', 'using'])
const words = (s) => (String(s || '').toLowerCase().match(/[a-z0-9_+#.]{2,}/g) || []).map((w) => w.replace(/\.+$/, '')).filter((w) => w.length >= 2 && !STOP.has(w))

// keep a result only if it shares enough of the query's words: one for a short query, two for a longer one.
// A rough net only. The real guard against off-topic results (a search for a made-up project name once
// brought back unrelated shops) is the planner: for words that only mean something in your own project it
// says web: false, and no search runs.
function relevant(results, query) {
  const q = [...new Set(words(query))]
  if (!q.length) return results
  const need = q.length >= 3 ? 2 : 1
  return results.filter((r) => {
    const text = new Set(words(`${r.title} ${r.snippet} ${r.url}`))
    return q.filter((w) => text.has(w)).length >= need
  })
}

// ---- what main.js calls ---------------------------------------------------------------------------

// cfg: the settings (search_engine, brave_key, searxng_url). A search that fails falls back
// to DuckDuckGo once, so a wrong key or a quota limit doesn't leave the answer without web context.
async function webSearch(query, cfg = {}, count = 5) {
  const engine = cfg.search_engine || 'duckduckgo'
  const run = async () => {
    if (engine === 'brave') return normalizeBrave(await get(`${BRAVE}/web/search?${new URLSearchParams({ q: query, count: String(count + 3), result_filter: 'web', safesearch: 'moderate' })}`,
      { json: true, headers: { accept: 'application/json', 'x-subscription-token': cfg.brave_key } }))
    if (engine === 'searxng') return normalizeSearxng(await get(`${String(cfg.searxng_url).replace(/\/$/, '')}/search?${new URLSearchParams({ q: query, format: 'json' })}`, { json: true }))
    return ddgSearch(query)
  }
  let all
  try { all = await run() } catch (e) { if (engine === 'duckduckgo') throw e; all = await ddgSearch(query) }
  return relevant(all.filter((r) => !isVideo(r.url)), query).slice(0, count)
}

module.exports = { webSearch, parseDdg, normalizeBrave, normalizeSearxng, relevant, stripTags, isVideo }
