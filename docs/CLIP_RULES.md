# Math clip rules

The math clip is Explain Lens's short ManimGL animation for a formula. It should teach the way a 3Blue1Brown video does: the formula is typeset properly and written piece by piece; then each part in turn gets its own colour, a brace and a few plain words while the rest dims; it ends on the one line worth remembering.

These rules came from a clip that failed every one of them (2026-11-24). The selection read "Forward pass requires O(N_L(Ld^2 + L^2 d)) FLOPs". The clip showed `4 * L * d * (d + L)`, a formula the model made up, in Consolas, inside one yellow box labelled "total FLOPs per layer", on a mostly empty 640×360 frame. The text box above it showed raw `$L^2 d$`.

Each rule names the bug it prevents and what enforces it:
- **Prompt:** the model-facing lines in `model.formulaMessages`.
- **checkSpec:** `visual.checkSpec`, run on every reply. Problems go back to the model for one retry.
- **Scene:** fixed behaviour of `scripts/visual_scene.py`.
- **Judge:** `npm run judge-clips`, which measures rendered frames.

| # | Rule | Prevents | Enforced by |
|---|---|---|---|
| R1 | **Faithful.** If the selection contains a formula, the clip shows that formula, with the same symbols. It may be rewritten in proper LaTeX, but never swapped for a different, simpler or "equivalent" one. Only a selection without a formula gets the standard formula for the idea. | The screenshot clip: `4·L·d·(d+L)` for a selection about `O(N_L(Ld²+L²d))`. The model had never been shown the selection. | Prompt; checkSpec (the selection's single-letter variables and Greek names must be ≥ 75% present in the formula, and ≥ 40% of the formula's must come from the selection); the selection is now passed in |
| R2 | **Typeset.** The formula is LaTeX math in the subset that matplotlib's mathtext renders with STIX. No `*`. Function names go in `\mathrm{}`. | Consolas ASCII (`4 * L * d`); `\le` and `\ge`, which mathtext can't render (it can render `\leq` and `\geq`). | checkSpec (`TEX_OK` allow-list, measured by rendering each command; balanced braces; no `*`); the scene repairs an unknown name (`\softmax` → `\mathrm{softmax}`) and only as a last resort draws readable Unicode |
| R3 | **One colour per part.** 1–4 parts, each a whole group (a whole `\frac{..}{..}`, `\sqrt{..}`, or a symbol with its `^` and `_`), never cut from inside `{ }`, never overlapping. Each part keeps its colour to the end. | One box around everything; a part that can't be cut out and silently vanishes. | Prompt; checkSpec (inside-braces, cut-off script, overlap); the scene drops a part it can't typeset alone rather than faking it; the judge counts the part colours by hue |
| R4 | **Notes are meaning, not symbols.** At most 8 plain words on what the part does ("every token looks at every other token"), never the symbols read aloud. | "total FLOPs per layer" as the only explanation. | Prompt; checkSpec (at most 9 words, never empty) |
| R5 | **Big.** The formula is as large as the frame allows: up to 11.5 × 2.6 of the 14.2 × 8 frame units. | A small formula on an empty frame. | Scene; the judge requires ≥ 50% of the frame width or ≥ 16% of its height |
| R6 | **Inside the frame.** Nothing touches the edges. Braces hang from the formula's bottom line, notes sit under the braces, and both are slid back inside the frame. | A note centred under the last part ran off the right edge; the note under `g` sat on top of the tall fraction beside it. | Scene (`inside`, braces on the formula's floor); the judge allows no ink in the outer 2% of any frame |
| R7 | **Ends on a takeaway.** One line, at most 70 characters, giving the consequence (how it scales, what it trades off), with the formula still coloured above it. | A clip that just stops; a takeaway that only repeats the title. | Prompt; checkSpec (needed when there are 2+ parts); the judge checks for a line near the bottom of the last frame |
| R8 | **Budget.** Rendered in ≤ 12 s, ≤ 500 KB, 5–24 s long, at 960×540 and 24 fps. | Sending the box a slow or huge clip; a 4-second loop that flashes past. | `visual.render` settings; the judge |
| R9 | **3b1b's moves, in this order.** Write the formula left to right; then for each part, colour it, dim the rest, grow a brace and fade the note in; at the end, bring everything back in its colours. Lone brackets are stretched to the fraction they enclose, as `\left( \right)` would be. | The whole formula appearing at once; short brackets beside a tall fraction. | Scene |
| R10 | **A wrong clip is worse than none.** One retry with the problems listed. After that, parts that still break a rule are dropped, and a formula that still breaks one means no clip at all. | Showing a confident, wrong animation under a correct explanation. | `main.js` with `visual.settle` |
| R11 | **The spec is data.** The model writes JSON only. The scene is fixed code, and mathtext only parses. | A prompt injected through a web page or selection running Python on the laptop. | `visual.cleanSpec`; the scene file (already a project rule) |

## The same rule in the text box

The explanation's math is typeset too. The answer and detail prompts ask for `$…$` and `$$…$$`, and the box renders them with KaTeX (`trust: false`, so no `\href`). If KaTeX can't read a formula, it is shown as code, never as raw dollar signs.

## Checking a change

```bash
npm test               # checkSpec and settle on the screenshot spec and the other cases
npm run judge-clips    # renders test/clips/cases.json and measures the frames; all must pass
```

The judge writes a contact sheet (`<name>.png`, 12 frames) for each case to `%TEMP%\explain-lens-judge`. Look at them as well: a frame can pass every measurement and still look wrong. Add a case to `test/clips/cases.json` whenever a real clip fails in a way the judge missed.
