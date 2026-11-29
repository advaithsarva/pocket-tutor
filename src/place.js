// Where the box goes and how big it is. Pure, tested in test/pure.test.js.
const GAP = 14

// just below-right of the cursor, flipped and clamped so it stays on the screen the cursor is on
function placeNear(cursor, size, area) {
  let x = cursor.x + GAP
  let y = cursor.y + GAP
  if (x + size.w > area.x + area.width) x = cursor.x - GAP - size.w
  if (y + size.h > area.y + area.height) y = cursor.y - GAP - size.h
  x = Math.max(area.x, Math.min(x, area.x + area.width - size.w))
  y = Math.max(area.y, Math.min(y, area.y + area.height - size.h))
  return { x: Math.round(x), y: Math.round(y) }
}

// The box is always wider than tall  and as long as the text needs.
// contentH: the content's height at the current width w. When it would be taller than RATIO × w, the box
// widens a step; the text reflows, the page reports again, and this runs again. Only at maxW does it scroll.
// work: the size it opens at and keeps while the answer is written (a typical answer ends up close to it)
const BOX = { minW: 420, maxW: 960, step: 90, ratio: 0.72, minH: 96, work: { w: 460, h: 250 } }   // ratio: at most about 3:4 high, clearly landscape

function fitBox(contentH, w, maxW = BOX.maxW) {
  const top = Math.max(BOX.minW, Math.min(maxW, BOX.maxW))
  let width = Math.max(BOX.minW, Math.min(w, top))
  if (contentH > width * BOX.ratio && width < top) width = Math.min(top, width + BOX.step)
  const height = Math.round(Math.max(BOX.minH, Math.min(contentH, width * BOX.ratio)))
  return { w: width, h: height }
}

module.exports = { placeNear, fitBox, BOX }
