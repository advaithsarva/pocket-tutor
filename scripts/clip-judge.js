// npm run judge-clips: the outside judge for the math clip. It renders every case in test/clips/cases.json
// through the app's own visual.render, decodes the frames with ffmpeg and measures them, so "the clip is
// good" is a number, not an opinion. Rules it checks are in docs/CLIP_RULES.md (R-numbers below).
//   node scripts/clip-judge.js [case-name ...]      → a table, contact sheets in <tmp>/explain-lens-judge, exit 1 on a failure
// Needs `explain-lens setup-visuals`. Doesn't call any model and needs no key.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const visual = require('../src/visual')

const ROOT = path.join(__dirname, '..')
const FFMPEG = path.join(require('../src/config').HOME, 'venv', 'Scripts', 'ffmpeg.exe')
const OUT = path.join(os.tmpdir(), 'explain-lens-judge')
const W = 320, H = 180, FPS = 6
const PALETTE = [[0x58, 0xC4, 0xDD], [0xF4, 0xD3, 0x45], [0x83, 0xC1, 0x67], [0xFC, 0x62, 0x55]]
// hue in degrees, or null for pixels too dark or too grey to have one (black, white, the dimmed formula)
function hue(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), c = max - min
  if (max < 70 || c / max < 0.35) return null
  const h = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4
  return (h * 60 + 360) % 360
}
const PAL_HUES = PALETTE.map(([r, g, b]) => hue(r, g, b))
const LIMITS = { renderMs: 12000, bytes: 500 * 1024, minS: 5, maxS: 24, minWidth: 0.5, minHeight: 0.16, edge: 0.02 }

function frames(mp4) {
  const raw = execFileSync(FFMPEG, ['-v', 'error', '-i', mp4, '-vf', `fps=${FPS},scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
    { maxBuffer: 1 << 28 })
  const n = Math.floor(raw.length / (W * H * 3))
  return Array.from({ length: n }, (_, i) => raw.subarray(i * W * H * 3, (i + 1) * W * H * 3))
}

function measure(fr) {
  const ink = (f, x, y) => { const i = (y * W + x) * 3; return f[i] + f[i + 1] + f[i + 2] > 150 }
  const ex = Math.ceil(W * LIMITS.edge), ey = Math.ceil(H * LIMITS.edge)
  let edgeHits = 0, bestW = 0, bestH = 0
  const colourFrames = PALETTE.map(() => 0)
  for (const f of fr) {
    // R6: nothing touches the frame's edge
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if ((x < ex || x >= W - ex || y < ey || y >= H - ey) && ink(f, x, y)) edgeHits++
    }
    // R5: the formula is big: ink extent in the formula band (between the title and the notes)
    let x0 = W, x1 = -1, y0 = H, y1 = -1
    for (let y = Math.floor(H * 0.16); y < Math.floor(H * 0.62); y++) for (let x = 0; x < W; x++) {
      if (ink(f, x, y)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    }
    if (x1 >= 0) { bestW = Math.max(bestW, (x1 - x0) / W); bestH = Math.max(bestH, (y1 - y0) / H) }
    // R3: each part gets its own colour. Matched by hue, not RGB distance: small antialiased text (a yellow g,
    // its note) is blended with black at this size, so an exact-colour match missed a part that was plainly there.
    const hits = PALETTE.map(() => 0)
    for (let i = 0; i < f.length; i += 3) {
      const h = hue(f[i], f[i + 1], f[i + 2])
      if (h == null) continue
      PAL_HUES.forEach((ph, k) => { if (Math.min(Math.abs(h - ph), 360 - Math.abs(h - ph)) < 16) hits[k]++ })
    }
    hits.forEach((n, k) => { if (n >= 12) colourFrames[k]++ })
  }
  // R7: the last frame has the takeaway line near the bottom
  const last = fr[fr.length - 1]
  let bottomInk = 0
  for (let y = Math.floor(H * 0.78); y < H - ey; y++) for (let x = 0; x < W; x++) if (ink(last, x, y)) bottomInk++
  return { edgeHits, bestW, bestH, colours: colourFrames.filter((c) => c >= 2).length, bottomInk }
}

async function judge(c) {
  const t = Date.now()
  let bytes
  try { bytes = await visual.render(visual.cleanSpec(c.spec) || c.spec) } catch (e) { return { name: c.name, fail: [`render failed: ${e.message}`] } }
  const ms = Date.now() - t
  const mp4 = path.join(OUT, `${c.name}.mp4`)
  fs.writeFileSync(mp4, bytes)
  const fr = frames(mp4)
  const secs = fr.length / FPS
  const m = measure(fr)
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', mp4, '-vf', `fps=${(12 / secs).toFixed(3)},scale=480:-1,tile=3x4:padding=4:color=gray`, '-frames:v', '1', path.join(OUT, `${c.name}.png`)])
  const fail = []
  if (ms > LIMITS.renderMs) fail.push(`R8 render ${ms} ms > ${LIMITS.renderMs}`)
  if (bytes.length > LIMITS.bytes) fail.push(`R8 ${Math.round(bytes.length / 1024)} KB > ${LIMITS.bytes / 1024}`)
  if (secs < LIMITS.minS || secs > LIMITS.maxS) fail.push(`R8 length ${secs.toFixed(1)} s outside ${LIMITS.minS}-${LIMITS.maxS}`)
  if (m.edgeHits > 0) fail.push(`R6 ink touches the frame edge (${m.edgeHits} px)`)
  if (m.bestW < LIMITS.minWidth && m.bestH < LIMITS.minHeight) fail.push(`R5 formula too small (${Math.round(m.bestW * 100)}% wide, ${Math.round(m.bestH * 100)}% tall)`)
  if (m.colours < c.expect.colours) fail.push(`R3 ${m.colours} part colours seen, want ${c.expect.colours}`)
  if (c.expect.takeaway && m.bottomInk < 40) fail.push('R7 no takeaway line on the last frame')
  return { name: c.name, ms, kb: Math.round(bytes.length / 1024), secs, ...m, fail }
}

async function main() {
  if (!visual.available()) { console.log('ManimGL is not set up: run explain-lens setup-visuals'); process.exit(2) }
  fs.mkdirSync(OUT, { recursive: true })
  const only = process.argv.slice(2)
  const cases = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'clips', 'cases.json'), 'utf8')).filter((c) => !only.length || only.includes(c.name))
  let bad = 0
  for (const c of cases) {
    const r = await judge(c)
    const stats = r.ms ? `${(r.ms / 1000).toFixed(1)} s render · ${r.kb} KB · ${r.secs.toFixed(1)} s clip · ${Math.round(r.bestW * 100)}% wide · ${r.colours} colours` : ''
    console.log(`${r.fail.length ? 'FAIL' : 'pass'}  ${c.name.padEnd(26)} ${stats}`)
    for (const f of r.fail) console.log(`        ${f}`)
    bad += r.fail.length ? 1 : 0
  }
  console.log(`\n${cases.length - bad}/${cases.length} clips pass. Contact sheets: ${OUT}`)
  process.exit(bad ? 1 : 0)
}

main()
