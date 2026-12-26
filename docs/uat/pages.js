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
    if (d.cook) p.cook = d.cook;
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
  // v75, v80: a dish or cook page is the live map with this page's text as the sheet. The page shows at once with a picture of the whole
  // plate; the live map loads behind it in a frame, starts from the same view, the picture fades, and the map flies to the dish or dishes. dishPage is what the two share.
  var top = document.querySelector('a.top'), sheet = document.querySelector('.sheet'); if (!top || !sheet) return;
  var base = top.pathname, root = document.documentElement, frame = null, page = null, t0 = 0, label = top.querySelector('.go').textContent, via = d.page + ' page';
  function live() {
    if (frame) return;
    frame = document.createElement('iframe'); frame.className = 'live'; frame.title = 'Recipedia map'; t0 = performance.now();
    page = frame.dishPage = {
      box: function () { return top.querySelector('.pl').getBoundingClientRect(); },
      sheet: function () { return Math.max(0, innerHeight - parseFloat(getComputedStyle(sheet).marginTop)); },
      ready: function () {
        root.classList.add('islive'); track('Live map ready', { via: via, dish: d.dish, cook: d.cook, ms: Math.round(performance.now() - t0), since_open: Math.round(performance.now()) });
      },
      failed: function () { frame.remove(); frame = page = null; top.classList.remove('wait'); top.querySelector('.go').textContent = label; }, // the picture stays; a tap tries again
      left: function (how) { // the map's own sheet takes over: this page's sheet goes, and the address follows the map
        track('Opened map', { via: via, spot: 'live', how: how, dish: d.dish, cook: d.cook });
        scrollTo(0, 0); root.classList.add('left'); document.title = 'Recipedia'; follow();
        frame.contentWindow.addEventListener('hashchange', follow); frame.focus();
      }
    };
    frame.src = top.getAttribute('href'); document.body.insertBefore(frame, top);
  }
  function follow() { try { history.replaceState(null, '', base + frame.contentWindow.location.hash); } catch (e) {} }
  // a tap on the picture before the live map is in loads it now
  top.addEventListener('click', function (e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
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
  // load it by itself as soon as the page's text is on screen (v75 waited for the whole page), except with data saver on or on a 2g connection, where a tap does it.
  // v81: 3g no longer waits. Chrome and Edge guess the speed, and on a first visit they can call a fine connection 3g
  var c = navigator.connection || {}; if (c.saveData || /2g/.test(c.effectiveType || '')) return;
  requestAnimationFrame(function () { setTimeout(live, 0); }); setTimeout(live, 1000); // the second is for a tab opened in the background, where frames don't run
})();
