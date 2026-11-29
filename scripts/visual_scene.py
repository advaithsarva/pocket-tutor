# The one ManimGL scene Explain Lens renders (3b1b/manim, `manimgl`), only for math. It teaches one formula the
# way 3Blue1Brown does: the formula is written piece by piece, then each part in turn gets its own colour, a
# brace and a plain-English note while the rest dims, and it ends on one takeaway line with every part still in
# its colour. The rules it follows are in docs/CLIP_RULES.md; scripts/clip-judge.js checks the frames.
#
# The model only fills in a JSON spec; it never writes Python, so nothing it says is run as code. The formula
# is a small LaTeX subset typeset by matplotlib's mathtext (outlines, no LaTeX install): each part becomes its
# own path, so it can be coloured and braced on its own. If mathtext can't read it, the formula is drawn as
# plain Unicode text instead.
#
#   EXPLAIN_LENS_SPEC=spec.json manimgl visual_scene.py Formula -w -r 960x540 --video_dir <dir> --file_name lens --config_file cfg.yml
#
# spec.json: {"title": "Cost of one forward pass", "formula": "\\mathcal{O}(N_L(Ld^2 + L^2 d))",
#             "parts": [{"tex": "N_L", "note": "repeated once per layer"}, ...],      (1-4 parts, each tex in formula)
#             "takeaway": "Long inputs cost most: L² grows fastest"}
import json
import os
import re

import matplotlib

matplotlib.use("Agg")
from matplotlib.font_manager import FontProperties  # noqa: E402
from matplotlib.path import Path  # noqa: E402
from matplotlib.transforms import Affine2D  # noqa: E402
from matplotlib.textpath import TextPath, TextToPath  # noqa: E402
from manimlib import (DOWN, UP, RIGHT, FRAME_WIDTH, GREY_B, FadeIn, FadeOut, GrowFromCenter, LaggedStart, Scene,  # noqa: E402
                      SVGMobject, Text, VGroup, VMobject, Write)

FONT = "Segoe UI"                      # words; ManimGL's default (Consolas) made the first clips look like a terminal
COLORS = ["#58C4DD", "#F4D345", "#83C167", "#FC6255"]   # 3b1b's blue, yellow, green, red: one per part, kept to the end
SIZE = 10.0                            # mathtext units; the formula is scaled to the frame afterwards
MATH_FONT = "stix"                     # STIX sets L²d tight; mathtext's Computer Modern leaves a gap before every superscript
BINARY = {"+", "-", "=", "\\cdot", "\\times", "\\approx", "\\le", "\\leq", "\\ge", "\\geq", "\\to", "\\propto", "\\neq", "<", ">"}
MAX_W, MAX_H = 11.5, 2.6              # frame units (the frame is 14.2 × 8): big, but never touching the edges


def load_spec():
    with open(os.environ["EXPLAIN_LENS_SPEC"], encoding="utf-8") as f:
        spec = json.load(f)
    clip = lambda s, n: str(s or "").replace("\n", " ").strip()[:n]
    formula = clip(spec.get("formula"), 120)
    parts = [{"tex": clip(p.get("tex") or p.get("text"), 60), "note": clip(p.get("note"), 70)}
             for p in spec.get("parts", []) if isinstance(p, dict)]
    parts = [p for p in parts if p["tex"] and p["tex"] in formula][:4]
    return clip(spec.get("title"), 48), formula, parts, clip(spec.get("takeaway"), 80)


def parses(tex):
    try:
        TextPath((0, 0), f"${tex}$", prop=FontProperties(size=SIZE, math_fontfamily=MATH_FONT))
        return True
    except Exception:
        return False


def split(formula, parts):
    """formula → ordered pieces [(tex, part_index or None)], every piece typesettable on its own.
    A part that can't be cut out cleanly (it would split a \\frac or a brace group) is dropped, not faked."""
    keep = list(parts)
    while True:
        spans, used = [], []
        for i, p in enumerate(keep):
            start = 0
            while True:
                j = formula.find(p["tex"], start)
                if j < 0:
                    break
                end = j + len(p["tex"])
                if all(end <= a or j >= b for a, b, _ in spans):
                    spans.append((j, end, i))
                    break
                start = j + 1
        spans.sort()
        pieces, pos = [], 0
        for a, b, i in spans:
            if formula[pos:a].strip():
                pieces.append((formula[pos:a].strip(), None))
            pieces.append((formula[a:b].strip(), i))
            pos = b
        if formula[pos:].strip():
            pieces.append((formula[pos:].strip(), None))
        pieces = peel(pieces)
        bad = [i for tex, i in pieces if not parses(tex)]
        if not bad:
            return pieces, keep
        cut = next((i for i in bad if i is not None), None)
        if cut is None:                 # a gap between parts won't parse: give up on cutting at all
            if not keep:
                return [(formula, None)], []
            keep = keep[:-1]
        else:
            keep = [p for k, p in enumerate(keep) if k != cut]


OPEN, CLOSE = "([", ")]"


def peel(pieces):
    """Give each bracket at the edge of an unexplained piece its own piece ("\\mathrm{softmax}(" → two), so
    formula_svg can stretch it to the fraction beside it, as LaTeX's \\left( \\right) would."""
    out = []
    for tex, i in pieces:
        if i is not None:
            out.append((tex, i))
            continue
        head, tail = [], []
        while len(tex) > 1 and tex[0] in CLOSE:
            head.append((tex[0], None)); tex = tex[1:].strip()
        while len(tex) > 1 and tex[-1] in OPEN and not tex.endswith("\\" + tex[-1]):
            tail.insert(0, (tex[-1], None)); tex = tex[:-1].strip()
        out += head + ([(tex, None)] if tex else []) + tail
    return out


def formula_svg(pieces, path):
    """One SVG with one <path> per piece, baselines aligned, so ManimGL sees each piece as its own submobject.
    A lone bracket is stretched to the piece it encloses: plain ( ) stayed short beside QKᵀ/√d_k."""
    prop = FontProperties(size=SIZE, math_fontfamily=MATH_FONT)
    t2p = TextToPath()
    metrics = [t2p.get_text_width_height_descent(f"${tex}$", prop, ismath=True) for tex, _ in pieces]

    def neighbour(k, step):   # the nearest piece that isn't a bracket, looking inwards
        j = k + step
        while 0 <= j < len(pieces) and pieces[j][0] in OPEN + CLOSE:
            j += step
        return metrics[j] if 0 <= j < len(pieces) else None

    x, out, top, bottom = 0.0, [], 0.0, 0.0
    for k, (tex, _) in enumerate(pieces):
        gap = 0.28 * SIZE if tex in BINARY or (k and pieces[k - 1][0] in BINARY) else 0.02 * SIZE
        if k:
            x += gap
        w, h, d = metrics[k]                       # h is the full height, d the part below the baseline
        p = TextPath((x, 0), f"${tex}$", prop=prop)
        hi, lo = h - d, -d                         # the piece's extent above and below the baseline
        nb = neighbour(k, 1 if tex in OPEN else -1) if tex in OPEN + CLOSE else None
        if nb and nb[1] > 1.2 * h:
            s = 1.08 * nb[1] / h                   # a little taller than what it encloses
            sx = 1 + 0.3 * (s - 1)                 # and a little wider, as TeX's big delimiters are
            c, cn = (h - 2 * d) / 2, (nb[1] - 2 * nb[2]) / 2   # vertical centres of the bracket and its content
            p = p.transformed(Affine2D().translate(-x, -c).scale(sx, s).translate(x, cn))
            w, hi, lo = w * sx, cn + h * s / 2, cn - h * s / 2
        out.append(svg_d(p))
        top, bottom = max(top, hi), min(bottom, lo)
        x += w
    pad = 0.5
    paths = "".join(f'<path d="{d}" fill="#ffffff"/>' for d in out)
    with open(path, "w", encoding="utf-8") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{-pad} {-top - pad} {x + 2 * pad} {top - bottom + 2 * pad}">{paths}</svg>')


def svg_d(p):
    d, i, v, codes = [], 0, p.vertices, p.codes
    while i < len(v):
        c = codes[i]
        if c == Path.MOVETO:
            d.append(f"M{v[i][0]:.3f} {-v[i][1]:.3f}"); i += 1
        elif c == Path.LINETO:
            d.append(f"L{v[i][0]:.3f} {-v[i][1]:.3f}"); i += 1
        elif c == Path.CURVE3:
            d.append(f"Q{v[i][0]:.3f} {-v[i][1]:.3f} {v[i + 1][0]:.3f} {-v[i + 1][1]:.3f}"); i += 2
        elif c == Path.CURVE4:
            d.append(f"C{v[i][0]:.3f} {-v[i][1]:.3f} {v[i + 1][0]:.3f} {-v[i + 1][1]:.3f} {v[i + 2][0]:.3f} {-v[i + 2][1]:.3f}"); i += 3
        else:
            d.append("Z"); i += 1
    return " ".join(d)


def brace(piece, color, floor):
    """3b1b's under-brace, drawn as a curve (ManimGL's Brace needs a LaTeX install). It hangs from the
    formula's bottom line, not the part's: a note under `g` once sat on top of the tall fraction beside it."""
    x0, x1 = piece.get_left()[0] - 0.04, piece.get_right()[0] + 0.04
    y, xm, dep = floor - 0.14, (x0 + x1) / 2, 0.26
    r = min(0.14, (x1 - x0) / 6)
    b = VMobject(stroke_color=color, stroke_width=4)
    b.start_new_path([x0, y, 0])
    b.add_quadratic_bezier_curve_to([x0, y - dep / 2, 0], [x0 + r, y - dep / 2, 0])
    b.add_line_to([xm - r, y - dep / 2, 0])
    b.add_quadratic_bezier_curve_to([xm, y - dep / 2, 0], [xm, y - dep, 0])
    b.add_quadratic_bezier_curve_to([xm, y - dep / 2, 0], [xm + r, y - dep / 2, 0])
    b.add_line_to([x1 - r, y - dep / 2, 0])
    b.add_quadratic_bezier_curve_to([x1, y - dep / 2, 0], [x1, y, 0])
    return b


def words(text, size, color, max_w=12.4):
    t = Text(text, font=FONT, font_size=size).set_color(color)   # Text(color=...) is ignored
    if t.get_width() > max_w:
        t.set_width(max_w)
    return t


def inside(m, margin=0.45):
    """Slide m back into the frame. A note centred under a part near the edge once ran off the right side."""
    half = FRAME_WIDTH / 2 - margin
    if m.get_right()[0] > half:
        m.shift((half - m.get_right()[0]) * RIGHT)
    if m.get_left()[0] < -half:
        m.shift((-half - m.get_left()[0]) * RIGHT)
    return m


def repair(formula, parts):
    r"""An unknown command is usually a made-up operator name (\softmax, \argmax): typeset it upright as
    \mathrm{name} instead of giving up on the typesetting. Parts get the same change, so they still match."""
    if parses(formula):
        return formula, parts
    for name in sorted(set(re.findall(r"\\([A-Za-z]+)", formula)), key=len, reverse=True):
        if not (parses(f"\\{name} x") or parses(f"\\{name}{{x}}{{y}}")):
            fix = lambda t: re.sub(rf"\\{name}(?![A-Za-z])", lambda _: f"\\mathrm{{{name}}}", t)
            formula = fix(formula)
            parts = [{**p, "tex": fix(p["tex"])} for p in parts]
    return formula, parts


def unicode_formula(formula):
    """Last resort when mathtext still can't read the formula: readable Unicode, never raw backslashes."""
    s = formula
    for _ in range(3):   # \frac{a}{b} → (a)/(b), innermost first
        s = re.sub(r"\\frac\{([^{}]*)\}\{([^{}]*)\}", r"(\1)/(\2)", s)
    s = re.sub(r"\\(?:mathcal|mathrm|mathbf|mathit|mathbb|text|operatorname)\{([^{}]*)\}", r"\1", s)
    for k, v in {r"\cdot": "·", r"\times": "×", r"\sqrt": "√", r"\sum": "Σ", r"\top": "ᵀ", r"\leq": "≤",
                 r"\geq": "≥", r"\approx": "≈", r"\alpha": "α", r"\beta": "β", r"\theta": "θ",
                 r"\epsilon": "ε", r"\lambda": "λ", r"\sigma": "σ", r"\mu": "μ", r"\pi": "π",
                 "^{2}": "²", "^{3}": "³", "^2": "²", "^3": "³", r"^{\top}": "ᵀ"}.items():
        s = s.replace(k, v)
    s = re.sub(r"\\([A-Za-z]+)", r"\1", s)            # any other command: its name, upright
    return s.replace("{", "").replace("}", "").replace("\\", "")


class Formula(Scene):
    def construct(self):
        title, formula, parts, takeaway = load_spec()
        if not formula:
            return
        formula, parts = repair(formula, parts)
        pieces, parts = split(formula, parts)
        heading = words(title, 38, GREY_B).to_edge(UP, buff=0.45) if title else None
        if parses(formula):
            svg = os.path.join(os.path.dirname(os.environ["EXPLAIN_LENS_SPEC"]), "formula.svg")
            formula_svg(pieces, svg)
            eq = SVGMobject(svg, stroke_width=0, fill_color="#FFFFFF")
            mobs = list(eq.submobjects)
            if len(mobs) != len(pieces):          # a piece with no ink (a lone space): can't map parts safely
                mobs, parts = [eq], []
        else:
            eq = words(unicode_formula(formula), 56, "#FFFFFF")
            mobs, parts = [eq], []
        eq.scale(min(MAX_W / eq.get_width(), MAX_H / eq.get_height()))   # as big as the frame allows
        eq.move_to(0.55 * UP)
        part_mob = {i: m for m, (_, i) in zip(mobs, pieces) if i is not None} if len(mobs) == len(pieces) else {}

        # 1. title, then the formula written left to right, one piece at a time
        if heading:
            self.play(FadeIn(heading, shift=0.2 * DOWN), run_time=0.4)
        self.play(LaggedStart(*[Write(m) for m in mobs], lag_ratio=0.55), run_time=min(2.4, 0.6 + 0.3 * len(mobs)))
        self.wait(0.4)

        # 2. each part in turn: its colour, a brace and a note under it, everything else dimmed
        for k, p in enumerate(parts):
            m = part_mob.get(k)
            if m is None:
                continue
            color = COLORS[k % len(COLORS)]
            others = [o for o in mobs if o is not m]
            b = brace(m, color, eq.get_bottom()[1])
            note = inside(words(p["note"], 40, color).next_to(b, DOWN, buff=0.2)) if p["note"] else None
            self.play(m.animate.set_fill(color, opacity=1), *[o.animate.set_fill(opacity=0.3) for o in others],
                      GrowFromCenter(b), *([FadeIn(note, shift=0.15 * UP)] if note else []), run_time=0.7)
            self.wait(1.2 + 0.035 * len(p["note"]))
            self.play(FadeOut(b), *([FadeOut(note)] if note else []), run_time=0.35)

        # 3. everything back, each part still in its colour, and the one line to remember
        self.play(*[o.animate.set_fill(opacity=1) for o in mobs], run_time=0.4)
        if takeaway:
            line = words(takeaway, 40, "#FFFFFF").to_edge(DOWN, buff=0.7)
            self.play(FadeIn(line, shift=0.15 * UP), run_time=0.5)
        self.wait(2.0 if parts else 3.5)   # with no parts to explain, hold longer so the loop isn't frantic
