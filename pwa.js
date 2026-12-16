/* =================================================================
   SmallWins — pwa.js
   1. Registers the service worker (offline + installable).
   2. Asks the browser to keep this site's saved data (not clear it under
      storage pressure).
   3. Offers an "Add to home screen" button where the browser supports it.
   ================================================================= */
(function () {
  'use strict';

  var isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  var secure = location.protocol === 'https:' || isLocal;

  if ('serviceWorker' in navigator && secure) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () { /* offline use is a bonus */ });
    });
  }

  if (navigator.storage && navigator.storage.persisted && navigator.storage.persist) {
    navigator.storage.persisted().then(function (already) {
      if (!already) navigator.storage.persist().catch(function () { /* browser decides */ });
    });
  }

  // Android / desktop Chrome and Edge: the browser offers an install prompt we can trigger.
  var deferred = null;
  var installBtn = document.getElementById('installBtn');
  window.addEventListener('beforeinstallprompt', function (ev) {
    ev.preventDefault();
    deferred = ev;
    if (installBtn) installBtn.hidden = false;
  });
  if (installBtn) {
    installBtn.addEventListener('click', function () {
      if (!deferred) return;
      deferred.prompt();
      deferred.userChoice.finally(function () {
        deferred = null;
        installBtn.hidden = true;
      });
    });
  }
  window.addEventListener('appinstalled', function () {
    if (installBtn) installBtn.hidden = true;
  });
})();
