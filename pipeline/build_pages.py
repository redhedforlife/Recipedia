#!/usr/bin/env python3
"""Build the plain, crawlable pages: one per dish, one per cuisine, an index, sitemap.xml and llms.txt.

    python3 pipeline/build_pages.py            # same as --uat: writes docs/uat/ (noindex)
    python3 pipeline/build_pages.py --uat
    python3 pipeline/build_pages.py --prod     # writes docs/ (indexable) and adds the Sitemap line to docs/robots.txt
    python3 pipeline/build_pages.py --out DIR  # write under DIR instead (noindex, like --uat)

It reads data/source/ through build_data.load_sources, so it checks the data the same way the app build does.
Styles live in one shared pages.css (written next to the pages) so each page stays small.
Output is deterministic and files are only rewritten when their text changes. Pages for dishes or
cuisines that no longer exist are deleted. The pages read fine without JavaScript. PostHog loads on prod only.

v62: sitemap.xml lists only dishes with SITEMAP_MIN_RECIPES or more recipes, prod dish pages with no recipe get
noindex, and dishes with CARD_MIN_RECIPES or more get their own preview image at og/dish/<id>.png, drawn by
pipeline/og/cards.py (needs Pillow: pip install -r pipeline/requirements.txt). All three are counted from the data
on each build, so they grow as recipes are added.

v68: titles and descriptions sized to what Google shows and aimed at real searches, links to more of the same family
(here and in other cuisines) on dish pages, popular dishes and neighboring cuisines on cuisine pages. tests/seo_check.py
checks the result.

v72: pages.js (one shared file) counts recipe clicks and clicks into the map, and dish pages get a map card: a small
picture of the plate with the cuisine lit (map/<cuisine>.svg, one per cuisine) and a dot where the dish sits.

v73: every dish page opens with the plate itself, zoomed to the dish: its tile lit among its neighbors, drawn into the page
as a small SVG (plate_top). The words, titles and recipe links under it are the same as before.

v74: the dish page looks like the app with a dish open: that picture fills the screen and the page's own text sits in the dish
sheet over it (a side panel on a desktop). The picture is only there for the first moment.

v77: sitemap.xml also lists dishes with one recipe when they have a written intro (SITEMAP_MIN_WITH_INTRO).
v78: only from popularity SITEMAP_INTRO_MIN_POP up, now that nearly every dish with a recipe has an intro.

v75: pages.js loads the live map (the app itself, in a frame) behind the sheet and fades the picture out, so the map can be
pinched and dragged with the sheet open. Picking another dish hands over to the app's own sheet.
"""
import argparse
import csv
import html
import io
import json
import os
import re
import shutil
import sys
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_data  # noqa: E402

ROOT = build_data.ROOT
SITE = 'https://tryrecipedia.com'

# v62: which dish pages we ask search engines for. Counted from the data on every build, so the lists grow as recipes land.
SITEMAP_MIN_RECIPES = 2   # sitemap.xml lists dishes with at least this many recipes (plus cuisines, the index and cooks with 2+)
SITEMAP_MIN_WITH_INTRO = 1  # v77: a dish with a written intro (dish-intros.csv) is listed from this many recipes...
SITEMAP_INTRO_MIN_POP = 30  # v78: ...if it is at least this popular. Lower it in steps as Search Console shows the last step indexed
INDEX_MIN_RECIPES = 1     # dish pages with fewer recipes than this get noindex (they are still built and linked)
CARD_MIN_RECIPES = 2      # dishes with at least this many recipes get their own preview image; the rest use preview.png

# v68: Google shows about 60 characters of a title and about 155 of a description; past that it cuts them.
TITLE_MAX = 60            # the searchable part of a dish title, before " | Recipedia"
TITLE_LIMIT = 70          # " | Recipedia" is only added while the whole title stays within this
DESC_MAX = 158            # meta descriptions are built from whole sentences up to this length
NEAR_MAX = 8              # v68: "More <family> in <cuisine>" links on a dish page
FAR_MAX = 8               # v68: "<family> in other cuisines" links on a dish page, at most FAR_PER_CUISINE from one cuisine
FAR_PER_CUISINE = 2

# v72: the small plate on a dish page's map card. Region colors are app.css :root, light and dark; washes at rest, more when lit.
MAP_LIGHT = {'na': '#B04E27', 'latam': '#A0406C', 'eu': '#8C9A45', 'mena': '#93393F', 'ssa': '#2F4A7E',
             'sa': '#C99A2B', 'ea': '#9C74B4', 'sea': '#1F6F74', 'oce': '#3E86A8'}
MAP_DARK = {'na': '#D9774A', 'latam': '#CF6E97', 'eu': '#A9B862', 'mena': '#C9636B', 'ssa': '#7F98CC',
            'sa': '#DDB24E', 'ea': '#B99AD3', 'sea': '#4FA6A9', 'oce': '#6FB0CF'}
MAP_R = 1010              # half the picture's width in plate units; the plate's radius is 1000

# v73, v74: the piece of plate behind a dish page. The picture is TOP_W x TOP_H with the dish in the middle. A phone shows the
# middle 390 x 320 or so at full size; a desktop scales the whole picture up to fill the window beside the panel.
TOP_W, TOP_H = 860, 600
TOP_R = 50                # the dish's tile is drawn at about this radius, whatever its size on the plate
TOP_TILE = (240, 150)     # and never larger than this
TOP_LABELS = 34           # at most this many neighbors are named
TOP_KEEP = [(340, 376, 616, 424), (540, 548, 860, 600),  # no names under the button (phone, desktop) or the header (phone, desktop)
            (235, 125, 385, 180), (520, 125, 625, 180), (50, 0, 250, 46), (640, 0, 860, 46)]
GRID = 250                # square size for finding a tile's neighbors, in tenths of a plate unit

HEAT = ['Mild', 'Warm', 'Hot', 'Fiery']
RICH = ['Light', 'Moderate', 'Rich', 'Very rich']
EFFORT = {1: ('Weeknight', 'quick enough for a work night'), 2: ('Some time', 'a bit of time and attention'),
          3: ('A project', 'best kept for a weekend')}
HEAT_NOTE = ['no real heat', 'a little warmth', 'clearly spicy', 'very spicy']
KIND = {'cousin': 'Cousin', 'origin': 'Where it comes from', 'variant': 'Variant', 'version': 'Version',
        'sibling': 'Sibling', 'pairs': 'Goes with', 'shares': 'Shares a technique', 'cook': 'Cooked alongside'}
NOUN = {
    'bbq': 'barbecue dish', 'beans': 'bean dish', 'boil': 'boiled dish', 'bowl': 'bowl', 'braise': 'braise',
    'bread': 'bread', 'bun': 'bun', 'cake': 'cake', 'candy': 'candy', 'casserole': 'casserole', 'cookie': 'cookie',
    'curry': 'curry', 'custard': 'custard', 'cutlet': 'cutlet dish', 'dip': 'dip', 'dumpling': 'dumpling dish',
    'eggs': 'egg dish', 'flatbread': 'flatbread', 'fried': 'fried dish', 'fried-dough': 'fried dough',
    'frozen': 'frozen dessert', 'grits': 'grits dish', 'hotpot': 'hot pot', 'ingredient': 'ingredient',
    'noodles': 'noodle dish', 'pancake': 'pancake', 'pasta': 'pasta dish', 'pastry': 'pastry', 'patty': 'patty',
    'pie': 'pie', 'pizza': 'pizza', 'platter': 'platter', 'porridge': 'porridge', 'raw': 'raw dish',
    'rice': 'rice dish', 'ricecake': 'rice cake dish', 'roast': 'roast', 'salad': 'salad', 'sandwich': 'sandwich',
    'sauce': 'sauce', 'sausage': 'sausage', 'side': 'side dish', 'skewer': 'skewered dish', 'snack': 'snack',
    'soup': 'soup', 'steak': 'steak dish', 'stew': 'stew', 'stir-fry': 'stir-fry', 'sushi': 'sushi dish',
    'sweet': 'dessert', 'taco': 'taco dish', 'wrap': 'wrap',
}
PROTEIN = {'cured-pork': 'cured pork', 'legume': 'legumes', 'veg': 'vegetables (no meat or fish)',
           'egg': 'egg', 'cheese': 'cheese', 'game': 'game'}

# v70: Recipedia's own social accounts, linked from every page footer and listed as sameAs in the structured data
SOCIAL = [
    ('Instagram', 'https://www.instagram.com/tryrecipedia/',
     '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r=".9" fill="currentColor" stroke="none"/>'),
    ('TikTok', 'https://www.tiktok.com/@try.recipedia',
     '<path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5"/><path d="M14 3c.4 2.6 2.4 4.6 5 5"/>'),
    ('X', 'https://x.com/TryRecipedia', '<path d="M4 4h4.5L20 20h-4.5z"/><path d="M20 4l-6.6 7.4M4 20l6.6-7.4"/>'),
]
ORG = {'@type': 'Organization', '@id': 'https://tryrecipedia.com/#org', 'name': 'Recipedia', 'url': 'https://tryrecipedia.com/',
       'logo': 'https://tryrecipedia.com/brand/recipedia-icon-512.png', 'sameAs': [u for _, u, _ in SOCIAL]}

CSS = (
    ':root{--paper:#F4EFE6;--card:#FCFAF6;--ink:#1E1B16;--mute:#665F54;--rule:#E2DACB;--sel:#E4D9C3}'
    '@media(prefers-color-scheme:dark){:root{--paper:#15130F;--card:#1D1A15;--ink:#EEE7DA;--mute:#ADA597;--rule:#342E26;--sel:#3D3529;color-scheme:dark}}'
    '*{box-sizing:border-box}'
    "body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.55 'Schibsted Grotesk',system-ui,-apple-system,'Segoe UI',sans-serif;-webkit-font-smoothing:antialiased}"
    '::selection{background:var(--sel)}'
    'a{color:inherit;text-underline-offset:3px;text-decoration-color:var(--mute)}a:hover{text-decoration-color:var(--ink)}'
    ':focus-visible{outline:2px solid var(--ink);outline-offset:2px;border-radius:3px}'
    'header,main,footer{max-width:720px;margin:0 auto;padding:0 20px}'
    'header{display:flex;justify-content:space-between;align-items:baseline;padding-top:18px;padding-bottom:6px;font-size:15px}'
    ".brand{font:500 22px 'Newsreader',Georgia,serif;text-decoration:none}"
    '.crumbs{font-size:14px;color:var(--mute);margin:14px 0 0}.crumbs a{color:var(--mute)}'
    "h1,h2{font-family:'Newsreader',Georgia,'Times New Roman',serif;font-weight:500;line-height:1.15}"
    'h1{font-size:2.4rem;margin:.35em 0 .2em}h2{font-size:1.4rem;margin:1.9em 0 .5em;padding-top:.6em;border-top:1px solid var(--rule)}'
    '.lede{font-size:1.1rem;margin:0 0 1em}.mute{color:var(--mute)}.small{font-size:14px}'
    '.go{display:inline-block;background:var(--ink);color:var(--paper);padding:.55em 1.1em;border-radius:6px;text-decoration:none;font-weight:500}'
    '.go:hover{opacity:.88}'
    'dl{display:grid;grid-template-columns:max-content 1fr;gap:.35em 1.2em;margin:0}dt{color:var(--mute)}dd{margin:0}'
    'ul{padding-left:1.1em;margin:0}li{margin:.5em 0}ul.plain{list-style:none;padding:0}'
    'ul.cols{columns:2 240px;column-gap:2em}ul.cols li{break-inside:avoid}'
    'ul.two{columns:2 150px;column-gap:1.5em}ul.two{margin-top:.3em}ul.two li{break-inside:avoid;margin:0;padding:.3em 0}ul.two .mute{display:block;font-size:14px}'  # v68: link lists, two across on a phone
    '.note{display:block;color:var(--mute);font-size:15px}'
    '.social{display:flex;gap:14px;margin-top:.8em}.social a{display:inline-flex;color:var(--mute)}.social a:hover{color:var(--ink)}'
    '.social svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linejoin:round;stroke-linecap:round}'
    'footer{margin-top:3em;padding-bottom:2.5em;color:var(--mute);font-size:14px;border-top:1px solid var(--rule);padding-top:1em}'
    '.hl{display:flex;gap:18px}'
    '.map{display:flex;gap:20px;align-items:center;margin:1.8em 0 0;padding:16px;background:var(--card);border:1px solid var(--rule);border-radius:8px;text-decoration:none}'  # v72: the way into the map
    '.map:hover{border-color:var(--mute)}.map .pl{position:relative;flex:0 0 136px;height:136px}.map img{display:block;width:100%;height:100%}'
    '.map i{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:var(--ink);border:2px solid var(--card)}'
    ".map b{display:block;font:500 1.25rem/1.2 'Newsreader',Georgia,serif}.map .mt{display:block;margin:.35em 0 .8em;font-size:15px;line-height:1.4;color:var(--mute)}.map:hover .go{opacity:.88}"
    '@media(max-width:520px){.map{gap:14px;padding:14px}.map .pl{flex-basis:112px;height:112px}}'
    # v73, v74: a dish page is the map with the dish sheet open. --m: where the sheet starts on a phone (in px at most, so a very tall window, as search engines use, keeps the text near the top)
    '.dish{--m:min(50vh,460px);--m:min(50svh,460px);background:var(--card)}'
    '.top{position:fixed;z-index:0;left:0;right:0;top:0;height:calc(var(--m) + 14px);display:block;overflow:hidden;background:var(--card);-webkit-tap-highlight-color:transparent}'
    '.top svg{position:absolute;width:860px;height:600px;left:50%;top:calc((var(--m) + 50px)/2 - 300px);margin-left:-430px}'
    '.top path{stroke:var(--card);stroke-width:1.2;fill-opacity:.16}.top .b{fill-opacity:.27}.top .c{fill-opacity:.4}.top .on{fill-opacity:.75;stroke:var(--ink);stroke-width:2.5}'
    ".top text{font:400 13px 'Schibsted Grotesk',system-ui,sans-serif;text-anchor:middle;pointer-events:none;fill:var(--ink);stroke:var(--card);stroke-width:.23em;stroke-opacity:.75;stroke-linejoin:round;paint-order:stroke}.top .me{font:500 19px 'Newsreader',Georgia,serif}"
    '.top .go{position:absolute;right:12px;bottom:26px;padding:.45em .9em;font-size:15px}.top .go:hover{opacity:1}'
    + ''.join(f'.top .{k}{{fill:{v}}}' for k, v in MAP_LIGHT.items())
    + '@media(prefers-color-scheme:dark){' + ''.join(f'.top .{k}{{fill:{v}}}' for k, v in MAP_DARK.items()) + '}'
    '.dish header{position:fixed;z-index:1;left:0;right:0;top:0;max-width:none;margin:0;padding:12px 14px;align-items:center;pointer-events:none}'
    '.dish header a{pointer-events:auto}.dish .brand{text-shadow:0 0 4px var(--card),0 0 4px var(--card),0 0 8px var(--card)}'
    '.dish .hl a{background:var(--card);border:1px solid var(--mute);border-radius:6px;padding:.4em .8em;text-decoration:none}'
    '.sheet{position:relative;z-index:2;margin-top:var(--m);min-height:calc(100vh - var(--m));background:var(--card);border-top:1px solid var(--rule);border-radius:12px 12px 0 0;box-shadow:0 -8px 24px rgba(30,27,22,.12)}'
    # v75: the live map behind the page, the sheet's handle and X, and what goes when the map takes over
    '.live{position:fixed;z-index:0;left:0;top:0;width:100%;height:100vh;height:100svh;border:0;background:var(--card)}.top{transition:opacity .25s,visibility 0s .25s}.top.wait .go{opacity:.8}'
    '.islive .top,.islive .dish header{opacity:0;visibility:hidden}.left .sheet{display:none}.left .live{height:100dvh}.left body{overflow:hidden}'
    '.bar{position:absolute;left:0;right:0;top:0;height:26px}.bar button{appearance:none;background:none;border:0;padding:0;margin:0;color:inherit;cursor:pointer;position:absolute}'
    '.bar .grab{left:0;right:0;width:100%;height:26px;touch-action:none}.bar .grab::after{content:"";position:absolute;left:50%;top:8px;width:40px;height:5px;margin-left:-20px;border-radius:3px;background:var(--rule)}'
    '.bar .x{display:none;right:10px;top:10px;width:40px;height:40px;background:var(--card);border:1px solid var(--mute);border-radius:6px}.islive .bar .x{display:block}.bar svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;vertical-align:middle}'
    '.sheet main{padding-top:26px}.sheet .crumbs{margin:0 44px 0 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sheet h1{font-size:1.9rem;margin:.25em 0 .2em}'
    '.sheet .lede{font-size:15px;line-height:1.45;color:var(--mute);margin:0}.sheet h2{font-size:1.25rem;margin-top:1.5em}.sheet .map{background:var(--paper)}'
    '.cook{display:block;margin:14px 0 0;padding:10px 15px;background:var(--ink);color:var(--card);border-radius:5px;text-decoration:none;font-weight:500;line-height:1.35}.cook:hover{opacity:.92}'
    '.cook small{display:block;font-size:14px;font-weight:400;opacity:.8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    '@media(min-width:761px){.dish .top{right:408px;height:auto;bottom:0}.top svg{width:100%;height:100%;left:0;top:0;margin:0}.top text{font-size:10.5px}.top .me{font-size:15px}.top .go{right:20px;bottom:20px}'
    '.dish header{right:408px;padding:16px 20px}.sheet{width:408px;margin:0 0 0 auto;min-height:100vh;border:0;border-left:1px solid var(--rule);border-radius:0;box-shadow:none}.sheet main{padding-top:20px}.sheet .map,.bar .grab{display:none}}'  # the map is always in view on a desktop, so no map card there
    '@media(max-width:520px){h1{font-size:2rem}body{font-size:16px}dl{grid-template-columns:1fr;gap:0}dt{margin-top:.6em}}'
    '.sheet dl{grid-template-columns:7.5em 1fr;gap:.35em 1em;font-size:15px}.sheet dt{margin:0}'
)

# v72: usage counts on the plain pages, with the same event the app sends. It does nothing where PostHog is not loaded (UAT, previews).
JS = """// Written by pipeline/build_pages.py. Counts recipe clicks ('Clicked out', same as the app) and clicks into the map.
(function () {
  var q = [], main = document.querySelector('main'), d = main ? main.dataset : {};
  function send(e, p) { posthog.capture(e, p, { send_instantly: true, transport: 'sendBeacon' }); } // the page may be closing
  function track(e, p) { try { if (window.posthog && posthog.__loaded) send(e, p); else q.push([e, p]); } catch (x) {} }
  window.phFlush = function () { q.splice(0).forEach(function (x) { send(x[0], x[1]); }); }; // called once PostHog has loaded
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a'); if (!a) return;
    var p = { via: d.page + ' page' }, li = a.closest('li');
    if (d.dish) p.dish = d.dish;
    if (d.cuisine) p.cuisine = d.cuisine;
    if (a.target === '_blank') { // only recipe links open a new tab
      if (a.dataset.spot) p.spot = a.dataset.spot;
      p.kind = 'recipe'; p.site = a.hostname.replace(/^www\\./, '');
      if (d.page === 'cook' && li) p.dish = li.querySelector('a').textContent; // on a cook's page each row starts with its dish
      track('Clicked out', p);
    } else if (a.origin === location.origin && /^\\/(uat\\/)?$/.test(a.pathname)) {
      p.spot = a.dataset.spot || 'link';
      track('Opened map', p);
    }
  }, true);
  // v75: a dish page is the live map with this page's text as the dish sheet. The page shows at once with a picture of the map;
  // the live map loads behind it in a frame, starts from the same view, and the picture fades. dishPage is what the two share.
  var top = document.querySelector('a.top'), sheet = document.querySelector('.sheet'); if (!top || !sheet) return;
  var base = top.pathname, root = document.documentElement, frame = null, want = null, page = null, t0 = 0, label = top.querySelector('.go').textContent;
  function live() {
    if (frame) return;
    frame = document.createElement('iframe'); frame.className = 'live'; frame.title = 'Recipedia map'; t0 = performance.now();
    page = frame.dishPage = {
      box: function () { return top.querySelector('.on').getBoundingClientRect(); },
      sheet: function () { return Math.max(0, innerHeight - parseFloat(getComputedStyle(sheet).marginTop)); },
      ready: function () {
        root.classList.add('islive'); track('Live map ready', { via: 'dish page', dish: d.dish, ms: Math.round(performance.now() - t0) });
        if (want) page.go(want);
      },
      failed: function () { frame.remove(); frame = page = null; top.classList.remove('wait'); top.querySelector('.go').textContent = label; }, // the picture stays; a tap tries again
      left: function (how) { // the map's own sheet takes over: this page's sheet goes, and the address follows the map
        track('Opened map', { via: 'dish page', spot: 'live', how: how, dish: d.dish });
        scrollTo(0, 0); root.classList.add('left'); document.title = 'Recipedia'; follow();
        frame.contentWindow.addEventListener('hashchange', follow); frame.focus();
      }
    };
    frame.src = top.getAttribute('href'); document.body.insertBefore(frame, top);
  }
  function follow() { try { history.replaceState(null, '', base + frame.contentWindow.location.hash); } catch (e) {} }
  // a tap on the picture before the live map is in: load it now and, if the tap was on another dish, go there
  top.addEventListener('click', function (e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); want = (e.target.getAttribute && e.target.getAttribute('data-d')) || want;
    top.classList.add('wait'); top.querySelector('.go').textContent = 'Loading the map'; live();
  });
  // the sheet's handle and X. Down or X: the map takes over. Up or a tap: more of the text.
  var bar = document.createElement('div'); bar.className = 'bar';
  bar.innerHTML = '<button type="button" class="grab" aria-label="Show more of the text"></button><button type="button" class="x" aria-label="Close and see the map"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>';
  sheet.insertBefore(bar, sheet.firstChild);
  var grab = bar.firstChild, y0 = null, dy = 0;
  var more = function () { scrollTo({ top: innerHeight * 0.4, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); };
  grab.addEventListener('pointerdown', function (e) { y0 = e.clientY; dy = 0; grab.setPointerCapture(e.pointerId); });
  grab.addEventListener('pointermove', function (e) { if (y0 !== null) dy = e.clientY - y0; });
  grab.addEventListener('pointerup', function () {
    y0 = null; if (dy < 16) return; // a tap or a pull up is handled by click
    if (scrollY > 40) scrollTo({ top: 0, behavior: 'smooth' }); else if (page && page.open) page.open();
  });
  grab.addEventListener('click', function () { if (dy < 16) more(); });
  bar.lastChild.addEventListener('click', function () { if (page && page.close) page.close(); });
  // load it by itself once the page is done, except on slow or metered connections, where a tap does it
  addEventListener('load', function () {
    var c = navigator.connection || {}; if (c.saveData || /2g|3g/.test(c.effectiveType || '')) return;
    if (window.requestIdleCallback) requestIdleCallback(live, { timeout: 1000 }); else setTimeout(live, 200); // Safari has no requestIdleCallback
  });
})();
"""

NUM = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']


def cmp_time(m):  # same rounding as cmpTime in app.js
    if not m:
        return ''
    r = lambda v: int(v + 0.5)
    return f'{r(m / 60)} hr' if m >= 360 else f'{r(m / 6) / 10:g} hr' if m >= 90 else f'{m} min'


def load_intros(src, ids, pr):
    """data/source/dish-intros.csv: dish_id -> intro text (pipeline/intros/). Missing file means no intros."""
    path = os.path.join(src, 'dish-intros.csv')
    out = {}
    if not os.path.exists(path):
        return out
    known = set(ids)
    with open(path, encoding='utf-8', newline='') as fh:
        for n, r in enumerate(csv.DictReader(fh), 2):
            did, t = r.get('dish_id', ''), (r.get('intro') or '').strip()
            if did not in known:
                pr.err(f'dish-intros.csv line {n}: unknown dish_id {did!r}')
            elif did in out:
                pr.err(f'dish-intros.csv line {n}: duplicate dish_id {did!r}')
            elif t:
                out[did] = t
    return out


def esc(s):
    return html.escape(s, quote=True)


def a_an(word):
    return 'an' if word[:1].lower() in 'aeiou' and not word.lower().startswith('uk') else 'a'


def sentence(s):
    s = s.strip()
    return s if not s or s[-1] in '.!?' else s + '.'


def lower_first(s):
    return s[:1].lower() + s[1:] if s and not s[:2].isupper() else s


def words(vals, table=None):
    return [(table or {}).get(v, v.replace('-', ' ')) for v in vals]


def join_words(vals):
    vals = list(vals)
    if len(vals) <= 2:
        return ' and '.join(vals)
    return ', '.join(vals[:-1]) + ' and ' + vals[-1]


def clip(s, n):
    if len(s) <= n:
        return s
    cut = s[:n].rsplit(' ', 1)[0].rstrip(',;:')
    return cut + '...'


def cook_slug(name):
    """The app's slug(): accents dropped, lower case, runs of anything else become one hyphen. Matches #a-<slug> on the plate."""
    s = ''.join(ch for ch in unicodedata.normalize('NFD', name) if not 0x300 <= ord(ch) <= 0x36f).lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')


def fit_title(t, short):
    """v68: add the site name only while the title stays short enough to show whole; fall back to the short form."""
    for c in (t, short):
        if len(c) + len(' | Recipedia') <= TITLE_LIMIT:
            return c + ' | Recipedia'
    return t if len(t) <= TITLE_LIMIT else short if len(short) <= TITLE_LIMIT else clip(short, TITLE_LIMIT - 3)


def pack(parts, n):
    """v68: as many whole sentences as fit in n characters, in order; the first is clipped if it alone is too long."""
    out = clip(parts[0], n - 3) if len(parts[0]) > n else parts[0]
    for p in parts[1:]:
        if len(out) + 1 + len(p) <= n:
            out += ' ' + p
    return out


def wraps(name):
    """v73: a name on one line, then split into two as evenly as its spaces allow."""
    yield [name]
    w = name.split(' ')
    if len(w) > 1:
        k = min(range(1, len(w)), key=lambda k: max(len(' '.join(w[:k])), len(' '.join(w[k:]))))
        yield [' '.join(w[:k]), ' '.join(w[k:])]


def clip_box(pts, x0, y0, x1, y1):
    """v73: the part of a convex tile inside a box (Sutherland-Hodgman)."""
    for ax, lim, sign in ((0, x0, 1), (0, x1, -1), (1, y0, 1), (1, y1, -1)):
        out = []
        for a, b in zip(pts, pts[1:] + pts[:1]):
            da, db = (a[ax] - lim) * sign, (b[ax] - lim) * sign
            if da >= 0:
                out.append(a)
            if (da >= 0) != (db >= 0):
                t = da / (da - db)
                out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
        pts = out
    return pts


def jsonld(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')


class Site:
    def __init__(self, d, base, prod, cards=False, intros=None):
        self.d, self.base, self.prod, self.cards = d, base, prod, cards  # base: '' for prod, '/uat' for uat; cards: preview images on
        self.intros = intros or {}  # dish id -> our own short intro (data/source/dish-intros.csv)
        D, F, C, R, G, KC = d['D'], d['F'], d['C'], d['R'], d['G'], d['KC']
        self.n = len(D)
        self.ids = [x[0] for x in D]
        self.cuisine = [C[KC[G[x[2]][0]][0]] for x in D]      # per dish: [id, name, region idx, tags, cell]
        self.family = [F[G[x[2]][1]] for x in D]               # per dish: [id, name, course idx, subs]
        self.profile = {p[0]: p for p in d['P']}              # dish idx -> [x, form, base, protein, flavor, tech, h, r, e]
        self.recipes = {}
        for r in d['Rc']:
            self.recipes.setdefault(r[0], []).append(r)
        self.related = {}
        for a, b, why, kind in d['L']:
            self.related.setdefault(a, []).append((b, why, kind))
            self.related.setdefault(b, []).append((a, why, kind))
        self.hist = {h[0]: h for h in d['H']}
        self.kids = {}
        for h in d['H']:
            for p in h[4]:
                self.kids.setdefault(p, []).append(h[0])
        self.cuisine_dishes = {}
        for i in range(self.n):
            self.cuisine_dishes.setdefault(self.cuisine[i][0], []).append(i)
        self.cuisine_by_id = {c[0]: c for c in C}
        self.family_dishes = {}  # v68: family id -> dishes with a recipe, most popular first
        for i in range(self.n):
            if self.n_recipes(i):
                self.family_dishes.setdefault(self.family[i][0], []).append(i)
        for v in self.family_dishes.values():
            v.sort(key=self.sort_key)
        self._near, self._far, self._tiles, self._grid = {}, {}, [], {}
        self.cooks = {}  # v60: slug -> {'name', 'recipes': [(dish idx, title, source, url, note)]}
        for di, t, cook, src, url, note in d['Rc']:
            k = cook_slug(cook)
            if k:
                self.cooks.setdefault(k, {'name': cook, 'recipes': []})['recipes'].append((di, t, src, url, note))

    # v62: what is asked of search engines, by recipe count
    def n_recipes(self, i):
        return len(self.recipes.get(i, []))

    def in_sitemap(self, i):
        n = self.n_recipes(i)
        by_intro = self.ids[i] in self.intros and self.d['D'][i][3] >= SITEMAP_INTRO_MIN_POP
        return n >= (SITEMAP_MIN_WITH_INTRO if by_intro else SITEMAP_MIN_RECIPES)

    def indexable(self, i):
        return self.n_recipes(i) >= INDEX_MIN_RECIPES

    def has_card(self, i):
        return self.cards and self.n_recipes(i) >= CARD_MIN_RECIPES

    def card_path(self, i):  # under the build root
        return f'og/dish/{self.ids[i]}.png'

    # urls
    def canon_dish(self, i):
        return f'{SITE}/dish/{self.ids[i]}/'

    def href_dish(self, i):
        return f'{self.base}/dish/{self.ids[i]}/'

    def href_cuisine(self, cid, frag=''):
        return f'{self.base}/cuisine/{cid}/{frag}'

    def href_cook(self, name):
        return f'{self.base}/cook/{cook_slug(name)}/'

    def plate(self, frag):
        return f'{self.base}/#{frag}'

    def sort_key(self, i):
        return (-self.d['D'][i][3], self.d['D'][i][1].lower(), self.ids[i])

    def noun(self, i):
        p = self.profile.get(i)
        return NOUN.get(p[1], 'dish') if p else 'dish'

    def recipe_cooks(self, i, recs):  # v61: [(cook, '30 min')] in recipe order, one per cook
        x, seen, out = self.d['X'].get(self.ids[i]), set(), []
        for _, t, cook, src, url, note in recs:
            who = (cook or src).strip()
            if not who or who in seen:
                continue
            seen.add(who)
            v = x and x['r'].get(url)
            m = v[len(x['a'])] if v and len(v) > len(x['a']) else 0
            out.append((who, cmp_time(m) if isinstance(m, (int, float)) else ''))
        return out

    def kind_phrase(self, i):
        c = self.cuisine[i][1]
        return f'{a_an(c)} {c} {self.noun(i)}'

    # shared page shell
    def shell(self, *, title, desc, path, body, crumbs, ld, og_type='website', image=None, image_alt='', index=True, data='', plate='', top=''):
        canon = f'{SITE}{path}'
        if not self.prod:
            robots = '<meta name="robots" content="noindex">\n'  # all of UAT
        else:
            robots = '' if index else '<meta name="robots" content="noindex, follow">\n'  # v62: kept out of search, links still followed
        img = image or f'{SITE}/preview.png'
        alt = f'<meta property="og:image:alt" content="{esc(image_alt)}">\n' if image_alt else ''
        e = esc
        return (
            '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            f'<title>{e(title)}</title>\n<meta name="description" content="{e(desc)}">\n{robots}'
            f'<link rel="canonical" href="{e(canon)}">\n'
            f'<meta property="og:title" content="{e(title)}">\n<meta property="og:description" content="{e(desc)}">\n'
            f'<meta property="og:type" content="{og_type}">\n<meta property="og:site_name" content="Recipedia">\n'
            f'<meta property="og:url" content="{e(canon)}">\n<meta property="og:image" content="{e(img)}">\n'
            f'<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">\n{alt}'
            '<meta name="twitter:card" content="summary_large_image">\n'
            '<link rel="icon" href="data:,">\n'
            '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n'
            '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,400;6..72,500&family=Schibsted+Grotesk:wght@400;500&display=swap">\n'
            f'<link rel="stylesheet" href="{self.base}/pages.css">\n'
            f'<script type="application/ld+json">{jsonld(ld)}</script>\n'
            f'{self.head_scripts(path)}<script defer src="{self.base}/pages.js"></script>\n'
            + ('</head>\n<body class="dish">\n' + top + '\n' if top else '</head>\n<body>\n') +
            f'<header><a class="brand" href="{self.base}/">Recipedia</a><span class="hl"><a href="{self.base}/dishes/">All dishes</a>'
            + (f'</span></header>\n<div class="sheet">\n' if top else  # v74: on a dish page the map itself is the way in
               f'<a href="{self.plate(plate) if plate else self.base + "/"}" data-spot="header">Open the map</a></span></header>\n') +
            f'<main data-page="{path.split("/")[1]}"{data}>\n{crumbs}\n{body}\n</main>\n'
            f'<footer>Recipedia is a map of {self.n:,} dishes from {len(self.d["C"])} cuisines. '
            'We link to recipes on the cooks\' own sites and credit each one. '
            f'<a href="{self.plate("")[:-1]}" data-spot="footer">Open the map</a>.'
            '<div class="social">' + ''.join(f'<a href="{u}" rel="me noopener" aria-label="Recipedia on {n}" title="Recipedia on {n}">'
                                            f'<svg viewBox="0 0 24 24" aria-hidden="true">{svg}</svg></a>' for n, u, svg in SOCIAL)
            + '</div></footer>\n' + ('</div>\n' if top else '') + '</body>\n</html>\n'
        )

    def head_scripts(self, path):
        """Dec 10: a shared dish link (?s=1) sends a person on to the dish on the plate; crawlers read the page itself.
        Prod builds also load PostHog (same project as the app) so visits to these pages show up."""
        out = ''
        if path.startswith('/dish/') or path.startswith('/cook/'):
            key = path.strip('/').split('/')[-1]
            frag = ('d-' if path.startswith('/dish/') else 'a-') + key  # v60: a shared cook link opens that cook's recipes on the plate
            # v73: the rest of the query goes along, so a tagged link (?s=1&utm_source=...) still says where the visit came from
            out += ("<script>if(/[?&]s=1(&|$)/.test(location.search))location.replace(" + json.dumps(self.base + '/')
                    + "+location.search.replace(/[?&]s=1(?=&|$)/,'').replace(/^&/,'?')+" + json.dumps('#' + frag) + ")</script>\n")
        if self.prod:
            out += ("<script>if(/(^|\\.)tryrecipedia\\.com$/.test(location.hostname)){var s=document.createElement('script');s.async=true;"
                    "s.crossOrigin='anonymous';s.src='https://us-assets.i.posthog.com/static/array.full.js';s.onload=function(){try{"
                    "posthog.init('phc_kuto2K4KFKg399SkqTB2GHyFBpuVDs7CChg8fChLqwpk',{api_host:'https://us.i.posthog.com',ui_host:'https://us.posthog.com',"
                    "person_profiles:'identified_only',capture_pageview:true,capture_pageleave:true});window.phFlush&&phFlush()}catch(e){}};document.head.appendChild(s)}</script>\n")
        return out

    def breadcrumbs(self, trail):
        """trail: list of (name, path-or-None). Returns (html, jsonld BreadcrumbList)."""
        parts, items = [], []
        for n, (name, path) in enumerate(trail, 1):
            parts.append(f'<a href="{self.base}{path}">{esc(name)}</a>' if path else esc(name))
            it = {'@type': 'ListItem', 'position': n, 'name': name}
            if path:
                it['item'] = SITE + path
            items.append(it)
        return (f'<nav class="crumbs" aria-label="Breadcrumb">{" &rsaquo; ".join(parts)}</nav>',
                {'@type': 'BreadcrumbList', 'itemListElement': items})

    # v68: titles and descriptions aimed at what people search: "<dish> recipe", a cook's name with the dish, "what is <dish>"
    def dish_title(self, i, cooks):
        name, n = self.d['D'][i][1], self.n_recipes(i)
        if not n:
            kind = self.kind_phrase(i)
            return fit_title(f'What is {name}? {kind[0].upper()}{kind[1:]}', f'{name}: {kind}')
        head = f'{name} recipe' + ('s' if n > 1 else '')
        who = [c for c, _ in cooks]
        t = head
        for k in range(1, len(who) + 1):  # as many cooks as fit
            more = ' and more' if k < len(who) else ''
            cand = f'{head} from {join_words(who[:k]) if not more else ", ".join(who[:k])}{more}'
            if len(cand) > TITLE_MAX:
                break
            t = cand
        if t == head and n > 1:
            t = f'{head}: {n} to compare'
        return fit_title(t, head)

    def dish_desc(self, i, cooks):
        row, prof, n = self.d['D'][i], self.profile.get(i), self.n_recipes(i)
        name, desc = row[1], row[4].strip()
        noun = self.noun(i)
        if noun.split()[0].lower() in name.lower():  # "Sushi is a Japanese dish", not "a Japanese sushi dish"
            noun = 'dish'
        c = self.cuisine[i][1]
        parts = [f'{name} is {a_an(c)} {c} {noun}.']
        if n:
            who = [w for w, _ in cooks]
            parts.append((f'{NUM[n] if n < len(NUM) else n} recipes' if n > 1 else 'A recipe')
                         + (f' from {", ".join(who[:3])} and others.' if len(who) > 3 else f' from {join_words(who)}.'))
        if desc:
            parts.append(sentence(desc))
        if prof:
            parts.append(f'Heat: {HEAT[prof[6]].lower()}. Effort: {EFFORT[prof[8]][0].lower()}.')
        if self.far(i):
            parts.append(f'Plus similar dishes from other cuisines.')
        return pack(parts, DESC_MAX)

    # v68: links to more dishes, so every page leads somewhere useful and the pages with recipes get linked to
    def _linkable(self, j):  # dishes with a recipe first, then by popularity
        return (0 if self.n_recipes(j) else 1,) + self.sort_key(j)

    def near(self, i):
        """More dishes of the same family in the same cuisine, not already listed as related."""
        if i not in self._near:
            skip = {j for j, _, _ in self.related.get(i, [])} | {i}
            fam = self.family[i][0]
            pool = [j for j in self.cuisine_dishes[self.cuisine[i][0]] if self.family[j][0] == fam and j not in skip]
            self._near[i] = sorted(pool, key=self._linkable)[:NEAR_MAX]
        return self._near[i]

    def far(self, i):
        """The same family in other cuisines: dishes with a recipe, most popular first, a few per cuisine."""
        if i not in self._far:
            skip = {j for j, _, _ in self.related.get(i, [])} | {i}
            out, per = [], {}
            for j in self.family_dishes.get(self.family[i][0], []):  # already sorted
                cj = self.cuisine[j][0]
                if j in skip or cj == self.cuisine[i][0] or per.get(cj, 0) >= FAR_PER_CUISINE:
                    continue
                per[cj] = per.get(cj, 0) + 1
                out.append(j)
                if len(out) >= FAR_MAX:
                    break
            self._far[i] = out
        return self._far[i]


    # dish page
    def dish_page(self, i):
        d = self.d
        row = d['D'][i]
        did, name, desc = row[0], row[1], row[4].strip()
        cname, cid = self.cuisine[i][1], self.cuisine[i][0]
        region = d['R'][self.cuisine[i][2]][1]
        fam = self.family[i]
        prof = self.profile.get(i)
        recs = self.recipes.get(i, [])
        kind = self.kind_phrase(i)
        cooks = self.recipe_cooks(i, recs)
        title = self.dish_title(i, cooks)
        meta_desc = self.dish_desc(i, cooks)

        out = [f'<h1>{esc(name)}</h1>']
        lede = f'{kind[0].upper()}{kind[1:]} in the {fam[1]} family.'
        lead = ''  # v61: the first line names the recipes and how long each takes, which is what a searcher wants
        if cooks:
            shown = [f'{c} ({t})' if t else c for c, t in cooks[:4]]
            more = len(cooks) - len(shown)
            n = len(recs)
            lead = (f'{NUM[n] if n < len(NUM) else n} recipe{"s" if n != 1 else ""}, from '
                    + (', '.join(shown) + f' and {more} more' if more else join_words(shown)) + '. ')
        out.append(f'<p class="lede">{esc(lead)}{esc(lede)}'
                   + (f' {esc(sentence(desc))}' if desc else '') + '</p>')
        if recs:  # v74: the app's Cook it button, first recipe
            _, t0, cook0, src0, url0, note0 = recs[0]
            v = self.d['X'].get(did, {}).get('r', {}).get(url0)
            m = v[len(self.d['X'][did]['a'])] if v and len(v) > len(self.d['X'][did]['a']) else 0
            sub = ' · '.join(x for x in (cmp_time(m) if isinstance(m, (int, float)) else '', note0.strip()) if x)
            out.append(f'<a class="cook" href="{esc(url0)}" target="_blank" rel="noopener" data-spot="cook it">Cook it: {esc(cook0.strip() or src0)}\'s recipe &#8599;&#xFE0E;'
                       + (f'<small>{esc(sub)}</small>' if sub else '') + '</a>')
        # recipes (v61: second, right under the lede)
        out.append(f'<h2>Recipes</h2>')
        if recs:
            li = []
            tmx = self.d['X'].get(did)
            for _, t, cook, src, url, note in recs:
                v = tmx and tmx['r'].get(url)
                m = v[len(tmx['a'])] if v and len(v) > len(tmx['a']) else 0
                tm = cmp_time(m) if isinstance(m, (int, float)) else ''
                credit = f'<a href="{self.href_cook(cook)}">{esc(cook)}</a>' if cook_slug(cook) else ''  # v60: the cook's own page
                if src.strip() and src.strip() != cook.strip():
                    credit = f'{credit}, {esc(src)}' if credit else esc(src)
                li.append(f'<li><a href="{esc(url)}" target="_blank" rel="noopener">{esc(t)}</a>'
                          + (f' <span class="mute">by {credit}</span>' if credit else '')
                          + (f' <span class="mute">· {tm}</span>' if tm else '')
                          + (f'<span class="note">{esc(sentence(note))}</span>' if note.strip() else '') + '</li>')
            out.append('<p class="mute small">These recipes are on the cooks\' own sites. Recipedia does not host them.</p>\n<ul class="plain">'
                       + ''.join(li) + '</ul>')
        else:
            out.append(f'<p>No recipe is linked for this dish yet. If you know a good one, you can '
                       f'<a href="{self.plate("d-" + did)}">add it on the plate</a>.</p>')

        out.append(self.map_card(i))

        # intro: what it is, what it tastes like, when you'd eat it, in our own words (pipeline/intros/BRIEF.md)
        if did in self.intros:
            out.append(f'<h2>About {esc(name)}</h2>\n'
                       f'<p>{esc(self.intros[did])}</p>')

        # about / where
        where = [('Cuisine', f'<a href="{self.href_cuisine(cid)}">{esc(cname)}</a> ({esc(region)})')]
        if row[6]:
            where.append(('Regional style', esc(row[6])))
        if row[5]:
            names = [f'<a href="{self.href_cuisine(d["C"][c][0])}">{esc(d["C"][c][1])}</a>' for c in row[5]]
            where.append(('Also cooked in', ', '.join(names)))
        where.append(('Family', f'<a href="{self.href_cuisine(cid, "#" + fam[0])}">{esc(fam[1])}</a> in {esc(cname)} cooking'))
        if d['F'] and fam[3] and row[10] is not None and 0 <= row[10] < len(fam[3]) and fam[3][row[10]] != 'Other':
            where.append(('Group', esc(fam[3][row[10]])))
        out.append('<h2>Where it is from</h2>\n<dl>' + ''.join(f'<dt>{k}</dt><dd>{v}</dd>' for k, v in where) + '</dl>')

        # flavor
        if prof:
            _, form, base, prot, flav, tech, h, r, e = prof
            fl = []
            fl.append(('Heat', f'{HEAT[h]}, {HEAT_NOTE[h]}'))
            fl.append(('Richness', RICH[r]))
            fl.append(('Effort', f'{EFFORT[e][0]}, {EFFORT[e][1]}'))
            if flav:
                fl.append(('Key flavors', join_words(words(flav))))
            if base:
                fl.append(('Built on', join_words(words(base))))
            if prot:
                fl.append(('Main protein', join_words(words(prot, PROTEIN))))
            if tech:
                fl.append(('How it is cooked', join_words(words(tech))))
            out.append('<h2>Flavor</h2>\n<dl>' + ''.join(f'<dt>{k}</dt><dd>{esc(v)}</dd>' for k, v in fl) + '</dl>')

        # history
        h = self.hist.get(i)
        if h:
            _, year, when, conf, parents, story = h
            kids = sorted(self.kids.get(i, []), key=self.sort_key)
            conf_txt = ['', ' (approximate)', ' (a best guess)'][conf]
            hs = [('When', esc(when) + conf_txt)]
            hs.append(('How', esc(sentence(story))))
            if parents:
                hs.append(('Came from', ', '.join(f'<a href="{self.href_dish(p)}">{esc(d["D"][p][1])}</a>' for p in parents)))
            if kids:
                hs.append(('Led to', ', '.join(f'<a href="{self.href_dish(k)}">{esc(d["D"][k][1])}</a>' for k in kids)))
            out.append('<h2>Through time</h2>\n<dl>' + ''.join(f'<dt>{k}</dt><dd>{v}</dd>' for k, v in hs) + '</dl>')

        # related
        rel = {}
        for j, why, k in self.related.get(i, []):
            rel.setdefault(j, (why, k))
        if rel:
            li = []
            for j in sorted(rel, key=self.sort_key):
                why, k = rel[j]
                li.append(f'<li><a href="{self.href_dish(j)}">{esc(d["D"][j][1])}</a> '
                          f'<span class="mute">{esc(self.cuisine[j][1])}. {esc(KIND.get(k, k))}'
                          + (f': {esc(why)}' if why.strip() else '') + '</span></li>')
            out.append('<h2>Related dishes</h2>\n<ul class="plain">' + ''.join(li) + '</ul>')

        # v68: more of the same family, here and in other cuisines
        fam_name = self.family[i][1]
        near = self.near(i)
        if near:
            out.append(f'<h2>More {esc(fam_name.lower() if not fam_name[:2].isupper() else fam_name)} in {esc(cname)} cooking</h2>\n<ul class="plain two">'
                       + ''.join(f'<li><a href="{self.href_dish(j)}">{esc(d["D"][j][1])}</a></li>' for j in near) + '</ul>'
                       + f'<p class="small"><a href="{self.href_cuisine(cid, "#" + self.family[i][0])}">All {esc(cname)} {esc(fam_name.lower())}</a></p>')
        far = self.far(i)
        if far:
            out.append(f'<h2>{esc(fam_name)} in other cuisines</h2>\n<ul class="plain two">'
                       + ''.join(f'<li><a href="{self.href_dish(j)}">{esc(d["D"][j][1])}</a> '
                                 f'<span class="mute">{esc(self.cuisine[j][1])}</span></li>' for j in far) + '</ul>')

        out.append(f'<p style="margin-top:2em"><a class="go" href="{self.plate("d-" + did)}" data-spot="end">See {esc(name)} on the map</a></p>')

        path = f'/dish/{did}/'
        crumbs, bc = self.breadcrumbs([('Recipedia', '/'), ('Dishes', '/dishes/'), (cname, f'/cuisine/{cid}/'), (name, None)])
        img = f'{SITE}{self.base}/{self.card_path(i)}' if self.has_card(i) else None
        # v68: WebPage about the dish, not Recipe. The recipes live on the cooks' sites and we show no ingredients or steps,
        # so Recipe markup here would not match the page (Google's structured data policy) and could cost a manual action.
        ld = {'@context': 'https://schema.org', '@type': 'WebPage', 'name': title, 'url': SITE + path,
              'description': meta_desc, 'inLanguage': 'en',
              'isPartOf': {'@type': 'WebSite', 'name': 'Recipedia', 'url': SITE + '/', 'publisher': ORG},
              'about': {'@type': 'Thing', 'name': name, 'description': sentence(desc) if desc else f'{name} is {kind}.'},
              'breadcrumb': bc}
        if img:
            ld['primaryImageOfPage'] = {'@type': 'ImageObject', 'url': img, 'width': 1200, 'height': 630}
        alt = f'{name}, {kind}, lit on the Recipedia plate' if img else ''
        return self.shell(title=title, desc=meta_desc, path=path, body='\n'.join(out), crumbs=crumbs, ld=ld,
                          image=img, image_alt=alt, index=self.indexable(i),
                          data=f' data-dish="{esc(name)}" data-cuisine="{esc(cname)}"', plate='d-' + did, top=self.plate_top(i))

    # v73: the plate at the top of a dish page
    def tiles(self):
        """Every dish's tile in plate units (tenths): [(x0, y0, x1, y1, points)], and which tiles touch each GRID square. Worked out once."""
        if not self._tiles:
            for row in self.d['D']:
                flat, x, y, pts = row[7][0], 0, 0, []
                for k in range(0, len(flat), 2):
                    x, y = x + flat[k], y + flat[k + 1]
                    pts.append((x, y))
                xs, ys = [p[0] for p in pts], [p[1] for p in pts]
                t = (min(xs), min(ys), max(xs), max(ys), pts)
                for gx in range(int(t[0] // GRID), int(t[2] // GRID) + 1):
                    for gy in range(int(t[1] // GRID), int(t[3] // GRID) + 1):
                        self._grid.setdefault((gx, gy), []).append(len(self._tiles))
                self._tiles.append(t)
        return self._tiles

    def plate_top(self, i):
        """The plate zoomed to one dish: its tile lit, the tiles around it, and the names that fit. One link into the map.
        data-nosnippet keeps the neighbors' names out of Google's snippet for this page."""
        D, tiles = self.d['D'], self.tiles()
        x0, y0, x1, y1, _ = tiles[i]
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        z = min(TOP_R / D[i][7][3], TOP_TILE[0] / (x1 - x0), TOP_TILE[1] / (y1 - y0))  # a long thin tile still shows whole
        put = lambda x, y: ((x - cx) * z + TOP_W / 2, (y - cy) * z + TOP_H / 2)
        hw, up, down = (TOP_W / 2 + 4) / z, (TOP_H / 2 + 4) / z, (TOP_H - TOP_H / 2 + 4) / z
        near = {j for gx in range(int((cx - hw) // GRID), int((cx + hw) // GRID) + 1)
                for gy in range(int((cy - up) // GRID), int((cy + down) // GRID) + 1) for j in self._grid.get((gx, gy), [])}
        seen = [j for j in sorted(near) if j != i and tiles[j][2] > cx - hw and tiles[j][0] < cx + hw and tiles[j][3] > cy - up and tiles[j][1] < cy + down]
        shapes, spot = [], {}  # spot: where a tile's name goes and the room it has
        for j in seen + [i]:  # the dish last, so its outline is on top
            pts = clip_box([put(x, y) for x, y in tiles[j][4]], -4, -4, TOP_W + 4, TOP_H + 4)
            if len(pts) < 3:
                continue
            _, lx, ly, lr = D[j][7]
            lx, ly = put(lx, ly)
            if not (30 < lx < TOP_W - 30 and 14 < ly < TOP_H - 14):  # its middle is out of the picture: name the part that shows
                xs, ys = [p[0] for p in pts], [p[1] for p in pts]
                lx, ly = sum(xs) / len(xs), sum(ys) / len(ys)
                spot[j] = (lx, ly, min(max(xs) - min(xs), 2 * (max(ys) - min(ys))) * .4)
            else:
                spot[j] = (lx, ly, lr * z)
            rid, score = self.d['R'][self.cuisine[j][2]][0], D[j][3]
            tone = ' on' if j == i else ' c' if score >= 70 else ' b' if score >= 45 else ''
            path, last = '', None
            for x, y in pts:
                x, y = round(x), round(y)
                if last is None:
                    path = f'M{x} {y}l'
                elif (x, y) != last:
                    path += f'{x - last[0]} {y - last[1]} '
                last = (x, y)
            shapes.append(f'<path class="{rid}{tone}"{"" if j == i else f' data-d="{D[j][0]}"'} d="{path.strip().replace(" -", "-")}z"/>')
        # names: this dish, then its neighbors, best known first, where the name fits its own tile
        boxes, texts = list(TOP_KEEP), []

        def name_at(j, size, wide, cls=''):
            x, y, r = spot[j]
            for lines in wraps(D[j][1]):
                w, h = max(len(t) for t in lines) * size * .54, len(lines) * size * 1.15
                box = (x - w / 2 - 3, y - h / 2 - 2, x + w / 2 + 3, y + h / 2 + 2)
                if w > 2 * r * wide or box[0] < 4 or box[2] > TOP_W - 4 or box[1] < 4 or box[3] > TOP_H - 4:
                    continue
                if any(box[0] < b[2] and box[2] > b[0] and box[1] < b[3] and box[3] > b[1] for b in boxes):
                    continue
                boxes.append(box)
                texts.append(f'<text{cls} x="{x:.0f}" y="{y:.0f}">' + (f'<tspan dy=".35em">{esc(lines[0])}</tspan>' if len(lines) == 1 else  # in em, so a desktop can set them smaller
                             f'<tspan dy="-.22em">{esc(lines[0])}</tspan><tspan x="{x:.0f}" dy="1.15em">{esc(lines[1])}</tspan>') + '</text>')
                return True
            return False
        name_at(i, 19, 4, ' class="me"')
        n = 0
        for j in sorted((j for j in seen if j in spot), key=self.sort_key):
            n += name_at(j, 13, 1.15)
            if n >= TOP_LABELS:
                break
        return (f'<a class="top" href="{self.plate("d-" + D[i][0])}" data-spot="top" data-nosnippet><svg viewBox="0 0 {TOP_W} {TOP_H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">'
                f'{"".join(shapes)}{"".join(texts)}</svg><span class="go">Explore {self.n:,} dishes on the map</span></a>')

    # v72: the way from a dish page into the map
    def map_card(self, i):
        did, name, cell = self.d['D'][i][0], self.d['D'][i][1], self.d['D'][i][7]
        cid, cname = self.cuisine[i][0], self.cuisine[i][1]
        n = len(self.cuisine_dishes[cid])
        dot = ''
        if cell:
            x, y = ((cell[k] / 10 + MAP_R) / (2 * MAP_R) * 100 for k in (1, 2))
            dot = f'<i style="left:{x:.1f}%;top:{y:.1f}%"></i>'
        return (f'<a class="map" href="{self.plate("d-" + did)}" data-spot="card"><span class="pl"><img src="{self.base}/map/{cid}.svg" width="136" height="136" alt="">{dot}</span>'
                f'<span><b>Find your next dish on the map</b><span class="mt">{esc(name)} sits among {n:,} {esc(cname)} dishes. Zoom out for {self.n:,} from {len(self.d["C"])} cuisines.</span>'
                '<span class="go">Open the map</span></span></a>')

    def map_svg(self, cid):
        """The whole plate, one shape per cuisine, with this cuisine lit. Shared by all its dish pages."""
        d = self.d
        css = ''.join(f'.{r[0]}{{fill:{MAP_LIGHT[r[0]]}}}' for r in d['R'])
        dark = ''.join(f'.{r[0]}{{fill:{MAP_DARK[r[0]]}}}' for r in d['R'])
        shapes = ''
        for c in d['C']:
            pts, x, y = [], 0, 0
            flat = c[4][0]
            for k in range(0, len(flat), 2):
                x, y = x + flat[k], y + flat[k + 1]
                pts.append(f'{round(x / 10)},{round(y / 10)}')
            shapes += f'<polygon class="{d["R"][c[2]][0]}{" on" if c[0] == cid else ""}" points="{" ".join(pts)}"/>'
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{-MAP_R} {-MAP_R} {2 * MAP_R} {2 * MAP_R}"><style>polygon{{fill-opacity:.24;stroke:#FCFAF6;stroke-width:9}}'
                f'.on{{fill-opacity:.75}}{css}@media(prefers-color-scheme:dark){{polygon{{stroke:#1D1A15}}{dark}}}</style>{shapes}</svg>\n')

    def card(self, cards, i):  # v62: the dish's preview image (PNG bytes)
        recs = self.recipes.get(i, [])
        kind = self.kind_phrase(i)
        return cards.card(i, self.d['D'][i][1], kind[0].upper() + kind[1:], len(recs), [c for c, _ in self.recipe_cooks(i, recs)])

    # v60: cook page, one per cook or site credited on a recipe
    def cook_page(self, k):
        d = self.d
        ck = self.cooks[k]
        name, recs = ck['name'], sorted(ck['recipes'], key=lambda r: self.sort_key(r[0]) + (r[1].lower(),))
        cs = []
        for r in recs:
            c = self.cuisine[r[0]][1]
            if c not in cs:
                cs.append(c)
        n, nc = len(recs), len(cs)
        rw = 'recipe' if n == 1 else 'recipes'
        title = fit_title(f'{name}: {n} {rw}', clip(name, TITLE_LIMIT - 3))  # v68: within the length Google shows
        top = [d['D'][r[0]][1] for r in recs[:4]]
        desc = pack([f'{n} {rw} by {name}: {join_words(top[:3])}' + (' and more.' if n > 3 else '.'),  # v68: short enough to show whole
                      f'Each links to the recipe on {name}\'s own page.', f'From Recipedia, a map of {self.n:,} dishes.'], DESC_MAX)
        out = [f'<h1>{esc(name)}</h1>',
               f'<p class="lede">{n} {rw} on Recipedia, across {nc} {"cuisine" if nc == 1 else "cuisines"}. '
               f'Recipedia maps {self.n:,} dishes from {len(d["C"])} cuisines and links to recipes on the cooks\' own sites.</p>',
               f'<p><a class="go" href="{self.plate("a-" + k)}">See {"it" if n == 1 else "them"} on the plate</a></p>']
        by_c = {}
        for r in recs:
            by_c.setdefault(self.cuisine[r[0]][1], []).append(r)
        multi = len(by_c) > 1
        for c in cs:
            li = []
            for di, t, src, url, note in by_c[c]:
                li.append(f'<li><a href="{self.href_dish(di)}">{esc(d["D"][di][1])}</a>: '
                          f'<a href="{esc(url)}" target="_blank" rel="noopener">{esc(t) if t.strip() else esc(src)}</a>'
                          + (f' <span class="mute">{esc(src)}</span>' if src.strip() and src.strip() != name.strip() else '')
                          + (f'<span class="note">{esc(sentence(note))}</span>' if note.strip() else '') + '</li>')
            out.append((f'<h2>{esc(c)} <span class="mute small">({len(by_c[c])})</span></h2>\n' if multi else '<h2>Recipes</h2>\n')
                       + '<ul class="plain">' + ''.join(li) + '</ul>')
        out.append('<p class="mute small">These recipes are on the cook\'s own site. Recipedia does not host or copy them.</p>')
        path = f'/cook/{k}/'
        crumbs, bc = self.breadcrumbs([('Recipedia', '/'), (name, None)])  # v68: a middle crumb with no page broke Google's breadcrumb rules
        ld = {'@context': 'https://schema.org', '@type': 'ProfilePage', 'name': title, 'url': SITE + path, 'description': desc,
              'mainEntity': {'@type': 'Person' if ' ' in name and not any(w in name for w in ('Kitchen', 'Magazine', 'Eats', 'Food', 'Cooking')) else 'Organization', 'name': name},
              'breadcrumb': bc}
        return self.shell(title=title, desc=desc, path=path, body='\n'.join(out), crumbs=crumbs, ld=ld, og_type='profile', plate='a-' + k)

    def cook_redirects(self, path):
        """cook-aliases.csv: a cook once spelled another way. The old page sends people to the cook's one page,
        keeping the rest of the address (utm tags in emails already written)."""
        if not os.path.exists(path):
            return {}
        to = {}
        with open(path, newline='', encoding='utf-8') as f:
            for r in csv.DictReader(f):
                old, new = cook_slug(r['old_name']), cook_slug(r['cook'])
                if old and old not in self.cooks and new in self.cooks:
                    to.setdefault(old, set()).add(new)
        return {old: new.pop() for old, new in to.items() if len(new) == 1}  # a first name two cooks shared goes nowhere

    def cook_redirect_page(self, k):
        name = self.cooks[k]['name']
        href = f'{self.base}/cook/{k}/'
        return (f'<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>{esc(name)} | Recipedia</title>\n'
                f'<meta name="description" content="{esc(pack([f"The recipes by {name} on Recipedia."], DESC_MAX))}">\n'
                f'<meta name="robots" content="noindex, follow">\n<link rel="canonical" href="{SITE}/cook/{k}/">\n'
                f'<script>location.replace("{href}"+location.search+location.hash)</script>\n'
                f'<noscript><meta http-equiv="refresh" content="0;url={href}"></noscript>\n'
                f'</head>\n<body><p><a href="{href}">{esc(name)}</a></p></body>\n</html>\n')

    # cuisine page
    def cuisine_page(self, cid):
        d = self.d
        c = self.cuisine_by_id[cid]
        region = d['R'][c[2]][1]
        dishes = self.cuisine_dishes.get(cid, [])
        by_fam = {}
        for i in dishes:
            by_fam.setdefault(self.family[i][0], []).append(i)
        fams = [f for f in d['F'] if f[0] in by_fam]
        top = [d['D'][i][1] for i in sorted(dishes, key=self.sort_key)[:4]]
        withr = sorted((i for i in dishes if self.n_recipes(i)), key=self.sort_key)
        title = fit_title(f'{c[1]} food: {len(dishes):,} dishes, {len(withr):,} with recipes', f'{c[1]} food: {len(dishes):,} dishes')  # v68
        desc = pack([f'{len(dishes):,} {c[1]} dishes, including {join_words(top[:3])}.',
                     'Flavor and effort for each, and recipes from the cooks who know them.', 'Grouped by family.'], DESC_MAX)
        out = [f'<h1>{esc(c[1])} dishes</h1>',
               f'<p class="lede">{len(dishes):,} dishes from {esc(region)}, in {len(fams)} families.</p>',
               f'<p><a class="go" href="{self.plate("c-" + cid)}">See {esc(c[1])} on the plate</a></p>']
        if c[3]:
            out.append(f'<p class="mute">Regional styles: {esc(join_words(c[3]))}.</p>')
        if withr:  # v68: the best known dishes with a recipe, before the long lists
            out.append(f'<h2>Popular {esc(c[1])} dishes</h2>\n<ul class="plain two">'
                       + ''.join(f'<li><a href="{self.href_dish(i)}">{esc(d["D"][i][1])}</a> '
                                 f'<span class="mute">{self.n_recipes(i)} recipe{"s" if self.n_recipes(i) != 1 else ""}</span></li>'
                                 for i in withr[:12]) + '</ul>')
        out.append('<h2>By family</h2>\n<p class="small mute">' + ' &middot; '.join(
            f'<a href="#{f[0]}">{esc(f[1])}</a>' for f in fams) + '</p>')
        for f in fams:
            items = sorted(by_fam[f[0]], key=self.sort_key)
            out.append(f'<h2 id="{f[0]}">{esc(f[1])} <span class="mute small">({len(items)})</span></h2>\n<ul class="plain">'
                       + ''.join(f'<li><a href="{self.href_dish(i)}">{esc(d["D"][i][1])}</a>'
                                 + (f'<span class="note">{esc(d["D"][i][4])}</span>' if d['D'][i][4].strip() else '') + '</li>'
                                 for i in items) + '</ul>')
        others = [o for o in d['C'] if o[2] == c[2] and o[0] != cid]  # v68: the rest of the region
        if others:
            out.append(f'<h2>More from {esc(region)}</h2>\n<ul class="plain cols">'
                       + ''.join(f'<li><a href="{self.href_cuisine(o[0])}">{esc(o[1])}</a> '
                                 f'<span class="mute">{len(self.cuisine_dishes.get(o[0], [])):,}</span></li>' for o in others) + '</ul>')
        path = f'/cuisine/{cid}/'
        crumbs, bc = self.breadcrumbs([('Recipedia', '/'), ('Dishes', '/dishes/'), (c[1], None)])
        ld = {'@context': 'https://schema.org', '@type': 'CollectionPage', 'name': title, 'url': SITE + path,
              'description': desc, 'isPartOf': {'@type': 'WebSite', 'name': 'Recipedia', 'url': SITE + '/', 'publisher': ORG},
              'breadcrumb': bc}
        return self.shell(title=title, desc=desc, path=path, body='\n'.join(out), crumbs=crumbs, ld=ld)

    def index_page(self):
        d = self.d
        title = f'All {self.n:,} dishes by cuisine and region | Recipedia'
        desc = (f'Browse {self.n:,} dishes from {len(d["C"])} cuisines in {len(d["R"])} world regions. '
                'Each dish has its flavor profile, recipe links from the cooks who know it, and related dishes.')
        out = ['<h1>All dishes</h1>',
               f'<p class="lede">{self.n:,} dishes from {len(d["C"])} cuisines. Pick a cuisine to see its dishes by family, '
               'or <a href="' + self.plate('') [:-1] + '">open the plate</a> to explore them as a map.</p>']
        for ri, (rid, rname) in enumerate(d['R']):
            cs = [c for c in d['C'] if c[2] == ri]
            total = sum(len(self.cuisine_dishes.get(c[0], [])) for c in cs)
            out.append(f'<h2>{esc(rname)} <span class="mute small">({total:,})</span></h2>\n<ul class="plain cols">'
                       + ''.join(f'<li><a href="{self.href_cuisine(c[0])}">{esc(c[1])}</a> '
                                 f'<span class="mute">{len(self.cuisine_dishes.get(c[0], [])):,}</span></li>' for c in cs) + '</ul>')
        crumbs, bc = self.breadcrumbs([('Recipedia', '/'), ('Dishes', None)])
        ld = {'@context': 'https://schema.org', '@type': 'CollectionPage', 'name': title, 'url': SITE + '/dishes/',
              'description': desc, 'isPartOf': {'@type': 'WebSite', 'name': 'Recipedia', 'url': SITE + '/', 'publisher': ORG},
              'breadcrumb': bc}
        return self.shell(title=title, desc=desc, path='/dishes/', body='\n'.join(out), crumbs=crumbs, ld=ld)

    def sitemap(self):
        urls = [SITE + p for p in ['/', '/dishes/', '/mcp/', '/privacy/', '/support/']] if self.prod else [SITE + self.base + p for p in ['/', '/dishes/']]  # Dec 18 2026: /play/ left out while the daily game is sunset (SUNSET.md)
        urls += [f'{SITE}{self.base}/cuisine/{c[0]}/' for c in self.d['C']]
        urls += [f'{SITE}{self.base}/dish/{x}/' for x in sorted(self.ids[i] for i in range(self.n) if self.in_sitemap(i))]  # v62
        urls += [f'{SITE}{self.base}/cook/{k}/' for k in sorted(self.cooks) if len(self.cooks[k]['recipes']) >= 2]  # v60: one-recipe cooks are built but left out
        return ('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
                + ''.join(f'<url><loc>{esc(u)}</loc></url>\n' for u in urls) + '</urlset>\n')

    def llms(self):
        b = SITE + self.base
        d = self.d
        n_rec = len({r[0] for r in d['Rc']})
        return (
            '# Recipedia\n\n'
            f'> Recipedia is a map of {self.n:,} dishes from {len(d["C"])} cuisines. Each dish has a plain page with its '
            'flavor profile (heat, richness, effort, key flavors), the family it belongs to, related dishes, and links to '
            'recipes on the original cooks\' own sites. Some dishes also have a short history. Recipedia does not host or '
            'copy recipes. It links to them and credits each cook.\n\n'
            '## How the pages are organized\n\n'
            f'- Dish pages: {b}/dish/<dish-id>/ ({self.n:,} pages). Each has cuisine, region, family, description, flavor profile, '
            f'recipe links ({n_rec:,} dishes have at least one), a "Through time" history where we have one, and related dishes.\n'
            f'- Cuisine pages: {b}/cuisine/<cuisine-id>/ ({len(d["C"])} pages). Each lists the cuisine\'s dishes by family.\n'
            f'- Cook pages: {b}/cook/<cook-id>/ ({len(self.cooks):,} pages). Each lists one cook\'s or site\'s recipes on Recipedia, by cuisine.\n'
            f'- Index: {b}/dishes/ lists every cuisine by world region.\n'
            f'- The interactive map: {b}/ . Every dish page links to its spot on the map.\n\n'
            '## Key links\n\n'
            f'- [All dishes by cuisine]({b}/dishes/)\n'
            f'- [Sitemap]({b}/sitemap.xml)\n'
            f'- [The plate (interactive map)]({b}/)\n\n'
            '## Notes for citing\n\n'
            '- Flavor profiles and families are Recipedia\'s own editorial work. Recipes belong to the cooks and sites they link to; '
            'cite those sites for the recipe itself.\n'
            '- Histories are short and some are marked as approximate or a best guess.\n'
        )


def write(path, text, keep):
    keep.add(os.path.abspath(path))
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            if f.read() == text:
                return 0
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    return 1


def same_picture(a, b):
    """Same pixels. PNG compression differs between machines, so equal pictures can have different bytes."""
    from PIL import Image
    return Image.open(io.BytesIO(a)).convert('RGB').tobytes() == Image.open(io.BytesIO(b)).convert('RGB').tobytes()


def write_bytes(path, data, keep):
    keep.add(os.path.abspath(path))
    if os.path.exists(path):
        with open(path, 'rb') as f:
            old = f.read()
        if old == data or same_picture(old, data):
            return 0
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(data)
    return 1


def prune(top, keep):
    """Delete files and now-empty folders under top that this run did not write."""
    gone = 0
    if not os.path.isdir(top):
        return 0
    for dp, dns, fns in os.walk(top, topdown=False):
        for fn in fns:
            p = os.path.abspath(os.path.join(dp, fn))
            if p not in keep:
                os.remove(p)
                gone += 1
        if not os.listdir(dp) and dp != top:
            os.rmdir(dp)
    return gone


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--src', default=os.path.join(ROOT, 'data', 'source'))
    g = ap.add_mutually_exclusive_group()
    g.add_argument('--uat', action='store_true', help='write docs/uat/ (noindex); the default')
    g.add_argument('--prod', action='store_true', help='write docs/ (indexable)')
    g.add_argument('--out', help='write under this folder (noindex)')
    ap.add_argument('--no-cards', action='store_true', help='skip the dish preview images (pages then point at preview.png)')
    a = ap.parse_args()

    pr = build_data.Problems()
    d = build_data.load_sources(a.src, pr)
    intros = load_intros(a.src, [x[0] for x in d['D']], pr)
    if pr.errors:
        for m in pr.errors[:50]:
            print('ERROR', m, file=sys.stderr)
        sys.exit('Data has errors, no pages written. Run build_data.py --check.')

    if a.prod:
        root, base, prod = os.path.join(ROOT, 'docs'), '', True
    elif a.out:
        root, base, prod = os.path.abspath(a.out), '/uat', False
    else:
        root, base, prod = os.path.join(ROOT, 'docs', 'uat'), '/uat', False
    cards = None
    if not a.no_cards:
        try:
            sys.path.insert(0, os.path.join(HERE, 'og'))
            from cards import Cards  # noqa: E402
            cards = Cards(d)
        except ImportError as e:
            sys.exit(f'Preview images need Pillow ({e}). Run: pip install -r pipeline/requirements.txt  (or pass --no-cards)')
    s = Site(d, base, prod, cards=bool(cards), intros=intros)

    keep, changed = set(), 0
    n_cards = 0
    if cards:
        for i in range(s.n):
            if s.has_card(i):
                changed += write_bytes(os.path.join(root, s.card_path(i)), s.card(cards, i), keep)
                n_cards += 1
    for i in range(s.n):
        changed += write(os.path.join(root, 'dish', s.ids[i], 'index.html'), s.dish_page(i), keep)
    for c in d['C']:
        changed += write(os.path.join(root, 'cuisine', c[0], 'index.html'), s.cuisine_page(c[0]), keep)
    for k in s.cooks:
        changed += write(os.path.join(root, 'cook', k, 'index.html'), s.cook_page(k), keep)
    redirects = s.cook_redirects(os.path.join(a.src, 'cook-aliases.csv'))
    for old, k in redirects.items():
        changed += write(os.path.join(root, 'cook', old, 'index.html'), s.cook_redirect_page(k), keep)
    changed += write(os.path.join(root, 'dishes', 'index.html'), s.index_page(), keep)
    changed += write(os.path.join(root, 'pages.css'), CSS.replace('}', '}\n').replace('}\n}', '}}\n'), keep)
    changed += write(os.path.join(root, 'pages.js'), JS, keep)
    for c in d['C']:
        changed += write(os.path.join(root, 'map', c[0] + '.svg'), s.map_svg(c[0]), keep)
    changed += write(os.path.join(root, 'sitemap.xml'), s.sitemap(), keep)
    changed += write(os.path.join(root, 'llms.txt'), s.llms(), keep)
    removed = sum(prune(os.path.join(root, sub), keep) for sub in ('dish', 'cuisine', 'dishes', 'cook', 'map') + (('og',) if cards else ()))

    if prod:
        rp = os.path.join(root, 'robots.txt')
        line = f'Sitemap: {SITE}/sitemap.xml'
        txt = open(rp, encoding='utf-8').read() if os.path.exists(rp) else 'User-agent: *\n'
        if line not in txt:
            txt = txt.rstrip('\n') + '\n\n' + line + '\n'
            with open(rp, 'w', encoding='utf-8') as f:
                f.write(txt)
            print('added the Sitemap line to', rp)

    total = sum(os.path.getsize(p) for p in keep)
    in_map = sum(1 for i in range(s.n) if s.in_sitemap(i))
    no_index = sum(1 for i in range(s.n) if not s.indexable(i))
    print(f'{s.n:,} dish pages ({in_map:,} in the sitemap, {no_index:,} noindex), {n_cards:,} preview images, '
          f'{len(d["C"])} cuisine pages, {len(s.cooks):,} cook pages (+{len(redirects):,} old spellings that redirect), index, pages.css, pages.js, map pictures, sitemap.xml, llms.txt under {root} '
          f'| {len(keep):,} files, {total / 1e6:.1f} MB | rewritten {changed:,}, removed {removed:,}'
          f'{"" if prod else " | noindex (UAT)"}')


if __name__ == '__main__':
    main()
