"""Preview images for dish pages: one 1200 x 630 PNG per dish, drawn with Pillow, no browser and no server.

Each card has the wordmark, the dish name, what it is and where from, its recipe count and cooks, and the whole plate
with the dish's cuisine lit and the dish itself marked. Light colors only, the same palette as the app's light theme.
Used by build_pages.py (see OG_MIN_RECIPES there for which dishes get one). Fonts are in fonts/ (Google Fonts, SIL Open Font License).
Needs Pillow (and fontTools to skip cook names the fonts cannot draw): pip install -r pipeline/requirements.txt

The output is deterministic: the same data gives byte-identical files, so a rebuild only rewrites cards that changed.
"""
import io
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
FONTS = os.path.join(HERE, 'fonts')

W, H, S = 1200, 630, 2  # drawn at 2x, then scaled down, so edges are smooth
PAPER, PLATE, INK = (0xF4, 0xEF, 0xE6), (0xFA, 0xF7, 0xF1), (0x1E, 0x1B, 0x16)
GRAPHITE, FAINT, RULE = (0x66, 0x5F, 0x54), (0x8F, 0x86, 0x77), (0xE2, 0xDA, 0xCB)
REGION = {'na': '#B04E27', 'latam': '#A0406C', 'eu': '#8C9A45', 'mena': '#93393F', 'ssa': '#2F4A7E',
          'sa': '#C99A2B', 'ea': '#9C74B4', 'sea': '#1F6F74', 'oce': '#3E86A8'}  # app.css :root, light theme
WASH = 0.2  # region hues are washes: 20% at rest

M = 72                    # left margin
TEXT_W = 560              # text column width
PCX, PCY, PR = 912, 315, 246  # the plate: centre and radius on the 1x card
UNIT = 1000               # plate radius in data units (after the /10 in unflat)


def hexrgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def mix(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def unflat(a):
    out, x, y = [], 0, 0
    for i in range(0, len(a), 2):
        x += a[i]
        y += a[i + 1]
        out.append((x / 10, y / 10))
    return out


def font(name, px):
    return ImageFont.truetype(os.path.join(FONTS, name), px * S)


class Cards:
    def __init__(self, d):
        self.d = d
        self.f_brand = font('Newsreader-Medium.ttf', 40)
        self.f_kind = font('SchibstedGrotesk-Regular.ttf', 28)
        self.f_cooks = font('SchibstedGrotesk-Regular.ttf', 25)
        self.f_count = font('IBMPlexMono-Medium.ttf', 23)
        self.f_site = font('SchibstedGrotesk-Regular.ttf', 23)
        self.cmap = {}
        G, KC, C = d['G'], d['KC'], d['C']
        self.region_of_cuisine = [d['R'][c[2]][0] for c in C]
        self.cuisine_of_dish = [KC[G[x[2]][0]][0] for x in d['D']]
        self.polys = [self.px(unflat(x[7][0])) if x[7] else None for x in d['D']]
        self.groups = [(kc[0], self.px(unflat(kc[2][0]))) for kc in KC]  # (cuisine, polygon): one tile per course in a cuisine
        self.groups_in = {}
        for ci, p in self.groups:
            self.groups_in.setdefault(ci, []).append(p)
        self.base = self.draw_base()

    def px(self, pts):  # plate units -> 2x card pixels
        k = PR * S / UNIT
        return [(PCX * S + x * k, PCY * S + y * k) for x, y in pts]

    def col(self, ci):
        return hexrgb(REGION.get(self.region_of_cuisine[ci], '#8F8677'))

    def draw_tiles(self, g, tiles, t):
        for ci, p in tiles:
            if len(p) > 2:
                g.polygon(p, fill=mix(PLATE, self.col(ci), t), outline=PLATE, width=2 * S)

    def draw_base(self):
        im = Image.new('RGB', (W * S, H * S), PAPER)
        g = ImageDraw.Draw(im)
        c, r = (PCX * S, PCY * S), PR * S
        g.ellipse([c[0] - r - 14 * S, c[1] - r - 14 * S, c[0] + r + 14 * S, c[1] + r + 14 * S], fill=PLATE, outline=RULE, width=2 * S)
        self.draw_tiles(g, [(ci, self.px(unflat(cu[4][0]))) for ci, cu in enumerate(self.d['C'])], WASH)  # cuisines only: the texture is what makes a PNG heavy
        for ci, cu in enumerate(self.d['C']):  # cuisine edges: a wider plate-colored gap, like the app
            p = self.px(unflat(cu[4][0]))
            g.line(p + p[:1], fill=PLATE, width=3 * S, joint='curve')
        for rg in self.d['Rg']:
            p = self.px(unflat(rg[0]))
            g.line(p + p[:1], fill=PLATE, width=5 * S, joint='curve')
        g.text((M * S, 52 * S), 'Recipedia', font=self.f_brand, fill=INK)
        g.text((M * S, (H - 64) * S), 'tryrecipedia.com', font=self.f_site, fill=FAINT)
        return im

    @staticmethod
    def wrap(g, text, f, width):
        lines, line = [], ''
        for w in text.split(' '):
            t = f'{line} {w}' if line else w
            if line and g.textlength(t, font=f) > width:
                lines.append(line)
                line = w
            else:
                line = t
        if line:
            lines.append(line)
        return lines

    def covered(self, fname, text):  # skip names the fonts cannot draw (some cooks write in CJK or Bengali)
        if fname not in self.cmap:
            try:  # Pillow has no cmap API, so read it from the font file once (fontTools; without it nothing is skipped)
                from fontTools.ttLib import TTFont
                self.cmap[fname] = set(TTFont(os.path.join(FONTS, fname)).getBestCmap())
            except Exception:
                self.cmap[fname] = None
        cm = self.cmap[fname]
        return cm is None or all(ord(ch) in cm or ch == ' ' for ch in text)

    def card(self, i, name, kind, n_recipes, cooks):
        """name: the dish; kind: 'A Thai noodle dish'; cooks: names in recipe order. Returns PNG bytes."""
        im = self.base.copy()
        g = ImageDraw.Draw(im)
        ci = self.cuisine_of_dish[i]
        # the plate: this cuisine lit, the dish solid and ringed
        self.draw_tiles(g, [(ci, p) for p in self.groups_in.get(ci, [])], 0.5)  # the cuisine lit, a little under the 62% of a lit tile so the dish itself stands out
        p = self.polys[i]
        x = self.d['D'][i][7]
        if p and len(p) > 2:
            g.polygon(p, fill=mix(PLATE, self.col(ci), 0.95), outline=INK, width=2 * S)
        lx, ly = self.px([(x[1] / 10, x[2] / 10)])[0] if x else (PCX * S, PCY * S)
        rr = max(x[3] / 10 * PR / UNIT if x else 0, 6) + 9
        for k, a in ((rr, 1.0), (rr + 9, 0.45)):
            g.ellipse([lx - k * S, ly - k * S, lx + k * S, ly + k * S], outline=mix(PLATE, INK, a), width=round(2.2 * S if a == 1 else 1.5 * S))

        # the words, a block centred between the wordmark and the address
        for size in (84, 74, 64, 56, 50):
            f_name = font('Newsreader-Regular.ttf', size)
            nl = self.wrap(g, name, f_name, TEXT_W * S)
            if len(nl) <= 2 or size == 50:
                break
        name_lh = round(size * 1.08)
        kl = self.wrap(g, kind, self.f_kind, TEXT_W * S)[:2]
        shown = [c for c in cooks if self.covered('SchibstedGrotesk-Regular.ttf', c)][:3]
        more = len(cooks) - len(shown)
        count = f'{n_recipes} recipe{"s" if n_recipes != 1 else ""}'
        who = ''
        if shown:
            who = 'from ' + (', '.join(shown) + f' and {more} more' if more else
                             (shown[0] if len(shown) == 1 else ', '.join(shown[:-1]) + ' and ' + shown[-1]))
        cl = self.wrap(g, who, self.f_cooks, TEXT_W * S)[:2] if who else []
        h = len(nl) * name_lh + 22 + len(kl) * 38 + 30 + 32 + len(cl) * 34
        y = 128 + max(0, (H - 128 - 92 - h) // 2)
        for line in nl:
            g.text((M * S, y * S), line, font=f_name, fill=INK)
            y += name_lh
        y += 22
        for line in kl:
            g.text((M * S, y * S), line, font=self.f_kind, fill=GRAPHITE)
            y += 38
        y += 30
        g.line([(M * S, (y - 14) * S), ((M + 40) * S, (y - 14) * S)], fill=RULE, width=2 * S)
        g.text((M * S, y * S), count, font=self.f_count, fill=INK)
        y += 32
        for line in cl:
            g.text((M * S, y * S), line, font=self.f_cooks, fill=GRAPHITE)
            y += 34

        out = im.resize((W, H), Image.LANCZOS).quantize(colors=64, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
        b = io.BytesIO()
        out.save(b, 'PNG', optimize=True)
        return b.getvalue()
