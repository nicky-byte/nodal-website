/* Ads measurement for usenodal.app.
   1. UK, EU and everywhere else: a one-line consent bar. Nothing from Meta loads until the visitor taps Accept.
      United States, Australia and New Zealand (by the browser's time zone): the Pixel loads by default with a notice and an Opt out button,
      and never loads when the browser sends Global Privacy Control.
   2. After Accept: the Meta Pixel (PageView, and AppStoreClick when an App Store button is tapped).
   3. Always (no cookies, no third party): visitors who arrive from a Meta ad get Apple's campaign code on the
      App Store links, so App Store Connect can count the downloads and sales that came from Meta. */
(function () {
  'use strict';
  var PIXEL_ID = '3280450518810650';                 // set once the Meta dataset exists
  var APPLE_PT = '';                 // App Store Connect provider token (pt)
  var KEY = 'nodal-consent';

  // Where the visit came from (kept for the session so the campaign code survives clicking around).
  var q = new URLSearchParams(location.search);
  var src = q.get('utm_source') || (q.get('fbclid') ? 'meta' : '');
  try {
    if (src) sessionStorage.setItem('nodal-src', src.toLowerCase());
    src = sessionStorage.getItem('nodal-src') || '';
  } catch (e) {}
  var camp = (q.get('utm_campaign') || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 30);
  if (src && APPLE_PT) {
    var ct = ((/facebook|instagram|meta|fb|ig/.test(src) ? 'meta' : src) + (camp ? '-' + camp : '')).slice(0, 40);
    document.querySelectorAll('a[href*="apps.apple.com"]').forEach(function (a) {
      try {
        var u = new URL(a.href);
        u.searchParams.set('pt', APPLE_PT); u.searchParams.set('ct', ct); u.searchParams.set('mt', '8');
        a.href = u.toString();
      } catch (e) {}
    });
  }

  function loadPixel() {
    if (!PIXEL_ID || window.fbq) return;
    !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
    n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
    n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
    t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
    document,'script','https://connect.facebook.net/en_US/fbevents.js');
    window.fbq('init', PIXEL_ID);
    window.fbq('track', 'PageView');
    document.addEventListener('click', function (ev) {
      var a = ev.target.closest && ev.target.closest('a[href*="apps.apple.com"]');
      if (a && window.fbq) {
        window.fbq('track', 'InitiateCheckout', { content_name: 'Nodal', currency: 'USD', value: 16.99 });
        window.fbq('trackCustom', 'AppStoreClick', { page: location.pathname });
      }
    }, true);
  }

  var choice = null;
  try { choice = localStorage.getItem(KEY); } catch (e) {}
  if (choice === 'yes') { loadPixel(); return; }
  if (choice === 'no' || !PIXEL_ID) return;

  var tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
  var US = /^(America\/(New_York|Detroit|Kentucky\/.+|Indiana\/.+|Chicago|Menominee|North_Dakota\/.+|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak)|Pacific\/Honolulu|US\/.+|Australia\/.+|Pacific\/(Auckland|Chatham)|NZ.*)$/.test(tz);   // US, Australia, New Zealand
  var gpc = navigator.globalPrivacyControl === true;
  if (US && gpc) return;              // Global Privacy Control counts as an opt-out
  if (US) loadPixel();                // US: on by default, with a notice and an opt-out below

  function save(c) { try { localStorage.setItem(KEY, c); } catch (e) {} }
  function optOut() {
    save('no');
    if (window.fbq) window.fbq('consent', 'revoke');
    document.cookie = '_fbp=; Max-Age=0; path=/; domain=' + location.hostname.replace(/^www\./, '');
    document.cookie = '_fbp=; Max-Age=0; path=/';
  }

  var bar = document.createElement('div');
  bar.className = 'consent-bar';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Cookies');
  bar.innerHTML = US
    ? '<p>We use a Meta cookie to see which ads bring visitors. The app itself collects nothing. <a href="/privacy/#website">More</a></p>' +
      '<div class="consent-actions"><button type="button" data-c="no">Opt out</button><button type="button" data-c="yes">OK</button></div>'
    : '<p>We use a Meta cookie to see which ads bring visitors. The app itself collects nothing. <a href="/privacy/#website">More</a></p>' +
      '<div class="consent-actions"><button type="button" data-c="no">Decline</button><button type="button" data-c="yes">Accept</button></div>';
  bar.addEventListener('click', function (ev) {
    var c = ev.target.getAttribute && ev.target.getAttribute('data-c');
    if (!c) return;
    bar.remove();
    if (c === 'yes') { save('yes'); loadPixel(); } else if (US) optOut(); else save('no');
  });
  document.body.appendChild(bar);
})();
