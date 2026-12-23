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
  // v74: a dish page is a picture of the map with the dish open. A tap on another dish in the picture opens that one on the live map.
  var top = document.querySelector('a.top'); if (!top) return;
  var base = top.pathname;
  top.addEventListener('click', function (e) {
    var id = e.target.getAttribute && e.target.getAttribute('data-d');
    if (id && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); location.href = base + '#d-' + id; }
  });
  // and the live map's files are fetched once this page is done and idle, so opening it is quick. Not on slow or metered connections.
  function ahead() {
    var c = navigator.connection || {}; if (c.saveData || /2g|3g/.test(c.effectiveType || '')) return;
    var get = function (u) { return fetch(base + u, { priority: 'low' }); };
    get('').then(function (r) { return r.text(); }).then(function (t) {
      (t.match(/(?:src|href)="(?:app|d3)[^"]+"/g) || []).map(function (x) { return x.split('"')[1]; }).concat('data-core.json')
        .forEach(function (u) { get(u).then(function (r) { return r.blob(); }).catch(function () {}); });
    }).catch(function () {});
  }
  addEventListener('load', function () { setTimeout(function () { (window.requestIdleCallback || setTimeout)(ahead); }, 1500); });
})();
