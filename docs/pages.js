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
      p.kind = 'recipe'; p.site = a.hostname.replace(/^www\./, '');
      if (d.page === 'cook' && li) p.dish = li.querySelector('a').textContent; // on a cook's page each row starts with its dish
      track('Clicked out', p);
    } else if (a.origin === location.origin && /^\/(uat\/)?$/.test(a.pathname)) {
      p.spot = a.dataset.spot || 'link';
      track('Opened map', p);
    }
  }, true);
})();
