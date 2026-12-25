// Written by pipeline/build_pages.py. Counts recipe clicks ('Clicked out', same as the app) and clicks into the map.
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
      p.kind = 'recipe'; p.site = a.hostname.replace(/^www\./, '');
      if (d.page === 'cook' && li) p.dish = li.querySelector('a').textContent; // on a cook's page each row starts with its dish
      track('Clicked out', p);
    } else if (a.origin === location.origin && /^\/(uat\/)?$/.test(a.pathname)) {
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
