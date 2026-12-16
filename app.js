/* =================================================================
   SmallWins — app.js
   Views, navigation, dialogs, memories list, rediscover, backups.
   Depends on store.js and jar.js.
   ================================================================= */
(function (global) {
  'use strict';

  var SW = global.SW;
  var store = SW.store;
  var jar = SW.jar;
  var CATS = SW.CATEGORIES;
  var CAT_IDS = SW.CATEGORY_IDS;
  var MAX_LEN = SW.MAX_LEN;
  var PAGE_SIZE = 40;
  var VIEWS = ['jar', 'memories', 'about'];

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var state = {
    view: 'jar',
    filter: 'all',
    query: '',
    limit: PAGE_SIZE,
    editingId: null,
    rdBag: [],
    rdLast: null,
    lastCheer: -1,
    memScope: 'jar'   // My Memories shows: 'jar' = the open jar, 'all' = every jar
  };

  var CHEERS = [
    'Another little thing worth keeping.',
    'Into your jar it goes!',
    'One more reason to smile.',
    'Tucked safely in your jar.',
    'That one deserves a place here.',
    'A little brighter in here now.'
  ];

  /* ---------------------------------------------------------------
     Utilities
     --------------------------------------------------------------- */
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function highlight(text, query) {
    if (!query) return escapeHtml(text);
    var re = new RegExp('(' + escapeRegExp(query) + ')', 'ig');
    return text.split(re).map(function (part, i) {
      return i % 2 ? '<mark>' + escapeHtml(part) + '</mark>' : escapeHtml(part);
    }).join('');
  }

  function parseDate(iso) {
    var p = iso.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }

  function formatDate(iso, opts) {
    try {
      return parseDate(iso).toLocaleDateString(undefined, opts || { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) {
      return iso;
    }
  }

  function friendlyDate(iso) {
    var today = store.todayISO();
    var diff = Math.round((parseDate(today) - parseDate(iso)) / 86400000);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Yesterday';
    if (diff > 1 && diff < 7) return formatDate(iso, { weekday: 'long' });
    return formatDate(iso, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function debounce(fn, ms) {
    var t;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  function icon(cat) {
    return '<svg viewBox="0 0 40 40" aria-hidden="true"><use href="#c-' + cat + '"/></svg>';
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function prefersReducedMotion() {
    return global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /* ---------------------------------------------------------------
     Toasts
     --------------------------------------------------------------- */
  var toastRegion = $('#toastRegion');

  function toast(message, opts) {
    opts = opts || {};
    var el = document.createElement('div');
    el.className = 'toast' + (opts.action ? '' : ' no-action');
    el.innerHTML = '<svg aria-hidden="true"><use href="#i-sparkle"/></svg><span></span>';
    el.querySelector('span').textContent = message;
    var timer;
    function dismiss() {
      clearTimeout(timer);
      el.classList.add('leaving');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 300);
    }
    if (opts.action) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = opts.action.label;
      b.addEventListener('click', function () { dismiss(); opts.action.onClick(); });
      el.appendChild(b);
    }
    // Keep at most two toasts on screen.
    while (toastRegion.children.length >= 2) toastRegion.removeChild(toastRegion.firstChild);
    toastRegion.appendChild(el);
    timer = setTimeout(dismiss, opts.duration || (opts.action ? 6000 : 3200));
  }

  /* ---------------------------------------------------------------
     Banner (storage problems)
     --------------------------------------------------------------- */
  function showBanner(text) {
    $('#bannerText').textContent = text;
    $('#banner').hidden = false;
  }
  $('#bannerClose').addEventListener('click', function () { $('#banner').hidden = true; });

  function reportLoadIssue() {
    var issue = store.loadIssue();
    var key = store.recoveryKey();
    if (issue === 'unavailable') {
      showBanner("Your browser isn't letting SmallWins save right now (private browsing or blocked storage). You can still add little things, but they'll disappear when you close this tab.");
    } else if (issue === 'corrupt') {
      showBanner("We couldn't read your saved jar, so we started fresh. Your old data hasn't been deleted" + (key ? ' — a copy is kept in this browser under "' + key + '".' : '.') + ' If you have a backup, you can restore it from My Memories.');
    } else if (issue === 'partial') {
      showBanner('A few saved entries looked damaged and were skipped. Everything else is safe' + (key ? ', and an untouched copy is kept under "' + key + '".' : '.'));
    }
  }

  /* ---------------------------------------------------------------
     Dialog helpers (native <dialog> for focus trapping & Esc)
     --------------------------------------------------------------- */
  function openDialog(dlg) {
    if (dlg.open) return;
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    document.documentElement.classList.add('no-scroll');
  }

  function closeDialog(dlg) {
    if (!dlg.open) return;
    if (typeof dlg.close === 'function') dlg.close();
    else { dlg.removeAttribute('open'); dlg.dispatchEvent(new Event('close')); }
  }

  $$('dialog.sheet').forEach(function (dlg) {
    dlg.addEventListener('close', function () {
      if (!$$('dialog.sheet').some(function (d) { return d.open; })) {
        document.documentElement.classList.remove('no-scroll');
      }
    });
    // Click on the backdrop (outside the panel) closes.
    dlg.addEventListener('click', function (ev) {
      if (ev.target !== dlg) return;
      var r = dlg.getBoundingClientRect();
      var inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
      if (!inside) closeDialog(dlg);
    });
    $$('[data-close]', dlg).forEach(function (btn) {
      btn.addEventListener('click', function () { closeDialog(dlg); });
    });
  });

  /** Friendly confirm / choice dialog. Resolves with the chosen value or null. */
  var confirmDlg = $('#confirmDialog');
  function ask(opts) {
    return new Promise(function (resolve) {
      $('#confirmTitle').textContent = opts.title;
      $('#confirmText').textContent = opts.message;
      $('#confirmArt').innerHTML = opts.icon ? icon(opts.icon) : '';
      var actions = $('#confirmActions');
      actions.innerHTML = '';
      var settled = false;
      function finish(value) {
        if (settled) return;
        settled = true;
        confirmDlg.removeEventListener('close', onClose);
        closeDialog(confirmDlg);
        resolve(value);
      }
      // A previous ask()'s close event can arrive after this one re-opened the dialog: ignore it.
      function onClose() { if (!confirmDlg.open) finish(null); }
      opts.buttons.forEach(function (b) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn ' + (b.style === 'danger' ? 'btn-danger' : b.style === 'primary' ? 'btn-primary' : b.style === 'soft' ? 'btn-soft' : 'btn-ghost');
        btn.textContent = b.label;
        btn.addEventListener('click', function () { finish(b.value); });
        actions.appendChild(btn);
        if (b.autofocus) setTimeout(function () { btn.focus(); }, 30);
      });
      confirmDlg.addEventListener('close', onClose);
      openDialog(confirmDlg);
    });
  }

  /* ---------------------------------------------------------------
     Navigation
     --------------------------------------------------------------- */
  function viewFromHash() {
    var h = (location.hash || '').replace('#', '');
    return VIEWS.indexOf(h) !== -1 ? h : 'jar';
  }

  function showView(view, focusHeading) {
    state.view = view;
    $$('.view').forEach(function (v) { v.hidden = v.dataset.view !== view; });
    $$('[data-nav]').forEach(function (a) {
      if (a.dataset.nav === view) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    var titles = { jar: 'SmallWins — The Little Things Jar', memories: 'My Memories · SmallWins', about: 'About · SmallWins' };
    document.title = titles[view];
    if (view === 'memories') renderMemories();
    global.scrollTo(0, 0);
    if (focusHeading) {
      var h = $('#view-' + view + ' h1');
      if (h) h.focus({ preventScroll: true });
    }
  }

  function goTo(view) {
    if (state.view !== view) showView(view, false);
    if (location.hash !== '#' + view) {
      if (global.history && history.replaceState) history.replaceState(null, '', '#' + view);
      else location.hash = view;
    }
  }

  global.addEventListener('hashchange', function () {
    var v = viewFromHash();
    if (v !== state.view) showView(v, true);
  });

  /* ---------------------------------------------------------------
     Jar view
     --------------------------------------------------------------- */
  var countNum = $('#countNum');

  function updateCount(bump) {
    var n = store.count();
    countNum.textContent = n;
    $('#countLabel').textContent = n === 1 ? 'little thing collected' : 'little things collected';
    var over = n - jar.capacity;
    var note = $('#overflowNote');
    note.hidden = over <= 0;
    if (over > 0) note.textContent = 'Your jar is overflowing! All ' + n + ' little things are safely kept — the jar just shows the first ' + jar.capacity + '.';
    $('#jarEmptyNote').hidden = n > 0;
    $('#sampleBtn').hidden = n > 0;
    if (bump && !prefersReducedMotion()) {
      countNum.classList.remove('bump');
      void countNum.offsetWidth;
      countNum.classList.add('bump');
    }
  }

  function renderRecent() {
    var items = store.recent(3);
    $('#recentSection').hidden = items.length === 0;
    $('#recentList').innerHTML = items.map(function (e) {
      return '<li class="recent-item cat-' + e.category + '">' +
        '<span class="icon-bubble">' + icon(e.category) + '</span>' +
        '<div><p>' + escapeHtml(e.text) + '</p>' +
        '<time datetime="' + e.date + '">' + escapeHtml(CATS[e.category].label) + ' · ' + escapeHtml(friendlyDate(e.date)) + '</time></div>' +
        '</li>';
    }).join('');
  }

  function renderJarHeader() {
    var active = store.activeJar();
    $('#jar-title').textContent = active.name;
    var jarsList = store.jars();
    $('#jarSwitchCount').textContent = jarsList.length;
    $$('.jar-switch').forEach(function (b) {
      b.setAttribute('aria-label', 'My jars: ' + plural(jarsList.length, 'jar', 'jars') + ', “' + active.name + '” is open');
    });
    updateBackupNudge();
  }

  function renderJarView() {
    jar.render(store.byCreated());
    renderJarHeader();
    updateCount(false);
    renderRecent();
  }

  /* ---------------------------------------------------------------
     Memories view
     --------------------------------------------------------------- */
  var chipsEl = $('#filterChips');
  var cardList = $('#cardList');

  function renderChips(all) {
    var counts = { all: all.length };
    CAT_IDS.forEach(function (c) { counts[c] = 0; });
    all.forEach(function (e) { counts[e.category]++; });
    var html = '<button type="button" class="chip" data-filter="all" aria-pressed="' + (state.filter === 'all') + '">All <span class="chip-count">' + counts.all + '</span></button>';
    CAT_IDS.forEach(function (c) {
      html += '<button type="button" class="chip cat-' + c + '" data-filter="' + c + '" aria-pressed="' + (state.filter === c) + '">' +
        icon(c) + escapeHtml(CATS[c].label) + ' <span class="chip-count">' + counts[c] + '</span></button>';
    });
    chipsEl.innerHTML = html;
  }

  function filtered(all) {
    var q = state.query.toLowerCase();
    return all.filter(function (e) {
      if (state.filter !== 'all' && e.category !== state.filter) return false;
      if (q && e.text.toLowerCase().indexOf(q) === -1 && CATS[e.category].label.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }

  function cardHtml(e, i) {
    var tilt = [-0.8, 0.6, -0.3, 0.9, -0.6, 0.4][i % 6];
    var label = CATS[e.category].label;
    var snippet = e.text.length > 40 ? e.text.slice(0, 40) + '…' : e.text;
    return '<li class="card cat-' + e.category + '" style="--tilt:' + tilt + 'deg">' +
      '<span class="tape" aria-hidden="true"></span>' +
      '<div class="card-top"><span class="icon-bubble">' + icon(e.category) + '</span>' +
      '<span class="pill card-cat">' + escapeHtml(label) + '</span></div>' +
      '<p class="card-text">' + highlight(e.text, state.query) + '</p>' +
      '<div class="card-foot"><span class="card-when"><time datetime="' + e.date + '">' + escapeHtml(formatDate(e.date)) + '</time>' +
      (state.memScope === 'all' ? '<span class="card-jar" title="' + escapeHtml(jarNames[e.jarId] || '') + '">' + escapeHtml(jarNames[e.jarId] || '') + '</span>' : '') +
      '</span>' +
      '<div class="card-actions">' +
      '<button type="button" class="icon-btn" data-act="edit" data-id="' + escapeHtml(e.id) + '" aria-label="Edit “' + escapeHtml(snippet) + '”"><svg aria-hidden="true"><use href="#i-edit"/></svg></button>' +
      '<button type="button" class="icon-btn" data-act="delete" data-id="' + escapeHtml(e.id) + '" aria-label="Delete “' + escapeHtml(snippet) + '”"><svg aria-hidden="true"><use href="#i-trash"/></svg></button>' +
      '</div></div></li>';
  }

  var jarNames = {};

  /** Jar chips at the top of My Memories (only when there's more than one jar). */
  function renderJarChips(jarsList) {
    var wrap = $('#memJarChips');
    wrap.hidden = jarsList.length < 2;
    if (wrap.hidden) return;
    var total = jarsList.reduce(function (sum, j) { return sum + j.count; }, 0);
    var html = '<button type="button" class="jar-chip" data-jar-scope="all" aria-pressed="' + (state.memScope === 'all') + '">' +
      '<svg aria-hidden="true"><use href="#i-jars"/></svg><span class="jar-chip-name">All jars</span><span class="chip-count">' + total + '</span></button>';
    jarsList.forEach(function (j) {
      var on = state.memScope !== 'all' && j.active;
      html += '<button type="button" class="jar-chip" data-jar-scope="' + escapeHtml(j.id) + '" aria-pressed="' + on + '" title="' + escapeHtml(j.name) + '">' +
        '<svg aria-hidden="true"><use href="#i-jar"/></svg><span class="jar-chip-name">' + escapeHtml(j.name) + '</span><span class="chip-count">' + j.count + '</span></button>';
    });
    wrap.innerHTML = html;
  }

  function renderMemories() {
    var jarsList = store.jars();
    if (jarsList.length < 2) state.memScope = 'jar';
    jarNames = {};
    jarsList.forEach(function (j) { jarNames[j.id] = j.name; });
    renderJarChips(jarsList);

    var allJars = state.memScope === 'all';
    var all = store.byDateDesc(allJars ? 'all' : undefined);
    var list = filtered(all);
    renderChips(all);

    var jarName = store.activeJar().name;
    $('#memSummary').textContent = allJars
      ? plural(all.length, 'little thing', 'little things') + ' across ' + plural(jarsList.length, 'jar', 'jars') + ', newest first.'
      : all.length
        ? plural(all.length, 'little thing', 'little things') + ' in “' + jarName + '”, newest first.'
        : 'Everything you keep in “' + jarName + '” will live here.';
    $('#memSummary').nextElementSibling.hidden = jarsList.length > 1; // chips replace the "Switch jar" link

    var empty = $('#memEmpty');
    var toolbar = $('#memToolbar');
    toolbar.hidden = all.length === 0;

    if (all.length === 0) {
      empty.hidden = false;
      $('#memEmptyTitle').textContent = 'Your jar is waiting for its first little thing.';
      $('#memEmptyText').textContent = 'A kind word, a finished task, a lovely afternoon — anything that made today a little better.';
      $('#memEmptyAction').hidden = false;
      cardList.innerHTML = '';
      $('#resultsNote').textContent = '';
      $('#moreBtn').hidden = true;
      return;
    }

    if (list.length === 0) {
      empty.hidden = false;
      $('#memEmptyTitle').textContent = 'Nothing matches just yet.';
      $('#memEmptyText').textContent = state.query
        ? 'No little things mention “' + state.query + '”. Try another word or clear the filter.'
        : 'No ' + CATS[state.filter].label.toLowerCase() + ' entries yet — maybe the next one?';
      $('#memEmptyAction').hidden = true;
      cardList.innerHTML = '';
      $('#resultsNote').textContent = '';
      $('#moreBtn').hidden = true;
      return;
    }

    empty.hidden = true;
    var shown = list.slice(0, state.limit);
    cardList.innerHTML = shown.map(cardHtml).join('');
    var isFiltered = state.filter !== 'all' || state.query;
    $('#resultsNote').textContent = isFiltered
      ? 'Showing ' + plural(list.length, 'little thing', 'little things') + (state.query ? ' matching “' + state.query + '”' : '') + (state.filter !== 'all' ? ' in ' + CATS[state.filter].label : '') + '.'
      : '';
    var more = $('#moreBtn');
    more.hidden = list.length <= state.limit;
    more.textContent = 'Show more little things (' + (list.length - state.limit) + ' left)';
  }

  // Picking a jar here also opens it, so "Add a little thing" goes where you're looking.
  $('#memJarChips').addEventListener('click', function (ev) {
    var chip = ev.target.closest('.jar-chip');
    if (!chip) return;
    var scope = chip.dataset.jarScope;
    state.limit = PAGE_SIZE;
    if (scope === 'all') {
      state.memScope = 'all';
    } else {
      if (scope !== store.activeJar().id && !store.setActiveJar(scope).ok) { toast("Hmm, that jar couldn't be opened."); return; }
      state.memScope = 'jar';
      state.rdBag = [];
      renderJarView(); // keep My Jar in step with the chosen jar
    }
    renderMemories();
    var again = $('#memJarChips').querySelector('[data-jar-scope="' + scope + '"]');
    if (again) again.focus();
  });

  chipsEl.addEventListener('click', function (ev) {
    var chip = ev.target.closest('.chip');
    if (!chip) return;
    state.filter = chip.dataset.filter;
    state.limit = PAGE_SIZE;
    renderMemories();
    var again = chipsEl.querySelector('[data-filter="' + state.filter + '"]');
    if (again) again.focus();
  });

  $('#searchInput').addEventListener('input', debounce(function (ev) {
    state.query = ev.target.value.trim();
    state.limit = PAGE_SIZE;
    renderMemories();
  }, 140));

  $('#moreBtn').addEventListener('click', function () {
    state.limit += PAGE_SIZE;
    renderMemories();
  });

  cardList.addEventListener('click', function (ev) {
    var btn = ev.target.closest('[data-act]');
    if (!btn) return;
    var entry = store.get(btn.dataset.id);
    if (!entry) return;
    if (btn.dataset.act === 'edit') openEntry(entry);
    else confirmDelete(entry);
  });

  function confirmDelete(entry) {
    ask({
      title: 'Let this one go?',
      message: '“' + (entry.text.length > 90 ? entry.text.slice(0, 90) + '…' : entry.text) + '” will be taken out of your jar.',
      icon: entry.category,
      buttons: [
        { label: 'Keep it', value: false, style: 'soft', autofocus: true },
        { label: 'Remove from jar', value: true, style: 'danger' }
      ]
    }).then(function (yes) {
      if (!yes) return;
      var res = store.remove(entry.id);
      if (!res.ok) { toast("Hmm, that couldn't be removed. Please try again."); return; }
      refreshAll();
      toast('Removed from your jar.', {
        action: {
          label: 'Undo',
          onClick: function () {
            if (store.restore(res.entry).ok) { refreshAll(); toast("It's back in your jar."); }
          }
        }
      });
    });
  }

  /* ---------------------------------------------------------------
     Add / edit entry
     --------------------------------------------------------------- */
  var entryDlg = $('#entryDialog');
  var entryForm = $('#entryForm');
  var textEl = $('#entryText');
  var dateEl = $('#entryDate');
  var errorEl = $('#entryError');
  var countEl = $('#charCount');

  function updateCharCount() {
    var n = textEl.value.trim().length;
    countEl.textContent = n + ' / ' + MAX_LEN;
    countEl.classList.toggle('near', n > MAX_LEN - 50 && n <= MAX_LEN);
    countEl.classList.toggle('over', n > MAX_LEN);
  }

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
    // restart the nudge animation
    errorEl.style.animation = 'none';
    void errorEl.offsetWidth;
    errorEl.style.animation = '';
  }

  function clearError() {
    errorEl.hidden = true;
    errorEl.textContent = '';
    textEl.removeAttribute('aria-invalid');
  }

  function openEntry(entry) {
    state.editingId = entry ? entry.id : null;
    $('#entryTitle').textContent = entry ? 'Edit this little thing' : 'What would you like to remember?';
    $('#entrySub').textContent = entry ? 'Change the words, the kind, or the day it happened.' : 'Big or small, it deserves a place here.';
    $('#entrySubmit').textContent = entry ? 'Save changes' : 'Put it in my jar ✨';
    textEl.value = entry ? entry.text : '';
    var cat = entry ? entry.category : (entryForm.dataset.lastCat || 'happy');
    entryForm.querySelector('input[value="' + cat + '"]').checked = true;
    var today = store.todayISO();
    dateEl.max = today;
    dateEl.value = entry ? entry.date : today;
    clearError();
    updateCharCount();
    openDialog(entryDlg);
    setTimeout(function () {
      textEl.focus();
      if (entry) textEl.setSelectionRange(textEl.value.length, textEl.value.length);
    }, 60);
  }

  textEl.addEventListener('input', function () {
    updateCharCount();
    if (!errorEl.hidden) clearError();
  });

  // Ctrl/Cmd + Enter saves from the text field.
  textEl.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      if (entryForm.requestSubmit) entryForm.requestSubmit();
      else entryForm.dispatchEvent(new Event('submit', { cancelable: true }));
    }
  });

  entryForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var fields = {
      text: textEl.value,
      category: (entryForm.querySelector('input[name="category"]:checked') || {}).value,
      date: dateEl.value || store.todayISO()
    };

    var res = state.editingId ? store.update(state.editingId, fields) : store.add(fields);

    if (!res.ok) {
      var e = res.error || {};
      if (e.reason === 'empty') {
        showError('Write a few words first — even the tiniest thing counts.');
        textEl.setAttribute('aria-invalid', 'true');
        textEl.focus();
      } else if (e.reason === 'too-long') {
        showError('That’s a lovely lot of words! Please trim ' + plural(e.over, 'character', 'characters') + ' so it fits in 500.');
        textEl.setAttribute('aria-invalid', 'true');
        textEl.focus();
      } else if (e.reason === 'future') {
        showError('That day hasn’t happened yet — pick today or an earlier day.');
        dateEl.focus();
      } else if (e.reason === 'date') {
        showError('That date doesn’t look quite right. Try picking it again.');
        dateEl.focus();
      } else if (e.reason === 'category') {
        showError('Pick what kind of little thing this is.');
      } else if (e.reason === 'missing') {
        showError('This little thing seems to have been removed elsewhere.');
      } else {
        showError('Your browser wouldn’t let us save that — storage may be full or turned off. Your words are still here.');
      }
      return;
    }

    entryForm.dataset.lastCat = fields.category;
    var wasEditing = !!state.editingId;
    state.editingId = null;
    closeDialog(entryDlg);

    if (wasEditing) {
      refreshAll();
      toast('All updated.');
      return;
    }
    celebrateNewEntry(res.entry);
  });

  function celebrateNewEntry(entry) {
    goTo('jar');
    renderJarHeader();
    renderRecent();
    updateCount(false);
    var stageEl = $('#jarStage');
    var rect = stageEl.getBoundingClientRect();
    var needsScroll = rect.top < 0 || rect.bottom > global.innerHeight;
    if (needsScroll) stageEl.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
    setTimeout(function () {
      jar.drop(store.byCreated(), entry.id, function () {
        updateCount(true);
      });
      setTimeout(function () { toast(pickCheer()); }, prefersReducedMotion() ? 0 : 700);
    }, needsScroll ? 380 : 60);
  }

  function pickCheer() {
    var i;
    do { i = Math.floor(Math.random() * CHEERS.length); } while (i === state.lastCheer && CHEERS.length > 1);
    state.lastCheer = i;
    return CHEERS[i];
  }

  /* ---------------------------------------------------------------
     Rediscover
     --------------------------------------------------------------- */
  var rdDlg = $('#rediscoverDialog');

  function shuffle(arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  /** Draw from a shuffled bag so every memory comes up before any repeats. */
  function nextMemory() {
    var all = store.getAll();
    if (!all.length) return null;
    var ids = {};
    all.forEach(function (e) { ids[e.id] = true; });
    state.rdBag = state.rdBag.filter(function (id) { return ids[id]; });
    if (!state.rdBag.length) {
      state.rdBag = shuffle(all.map(function (e) { return e.id; }));
      var last = state.rdBag.length - 1;
      if (all.length > 1 && state.rdBag[last] === state.rdLast) {
        var t = state.rdBag[0]; state.rdBag[0] = state.rdBag[last]; state.rdBag[last] = t;
      }
    }
    var id = state.rdBag.pop();
    state.rdLast = id;
    return store.get(id);
  }

  function showMemory(entry, animate) {
    var card = $('#rdCard');
    var another = $('#rdAnother');
    card.className = 'rd-card';
    if (!entry) {
      card.classList.add('cat-happy', 'is-empty');
      $('#rdUse').setAttribute('href', '#c-happy');
      $('#rdTitle').textContent = 'Your jar is waiting for its first memory.';
      $('#rdText').textContent = 'Add a little thing, and one day you can come back and rediscover it here.';
      $('#rdMeta').hidden = true;
      another.innerHTML = '<svg aria-hidden="true"><use href="#i-plus"/></svg>Add a little thing';
      another.dataset.mode = 'add';
      return;
    }
    card.classList.add('cat-' + entry.category);
    $('#rdUse').setAttribute('href', '#c-' + entry.category);
    $('#rdTitle').textContent = 'Remember this little thing?';
    $('#rdText').textContent = entry.text;
    $('#rdMeta').hidden = false;
    $('#rdCat').textContent = CATS[entry.category].label;
    var dateEl2 = $('#rdDate');
    dateEl2.dateTime = entry.date;
    dateEl2.textContent = formatDate(entry.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    var single = store.count() === 1;
    another.innerHTML = '<svg aria-hidden="true"><use href="#i-sparkle"/></svg>' + (single ? 'Add another little thing' : 'Rediscover another');
    another.dataset.mode = single ? 'add' : 'next';
    if (animate) {
      void card.offsetWidth;
      card.classList.add('flip');
    }
  }

  function openRediscover() {
    showMemory(nextMemory(), false);
    openDialog(rdDlg);
    setTimeout(function () { $('#rdAnother').focus(); }, 40);
  }

  $('#rdAnother').addEventListener('click', function () {
    if (this.dataset.mode === 'add') {
      closeDialog(rdDlg);
      openEntry(null);
      return;
    }
    showMemory(nextMemory(), true);
  });

  /* ---------------------------------------------------------------
     Sample data (explicit, user-triggered)
     --------------------------------------------------------------- */
  function addSamples() {
    var samples = [
      ['memory', 'Picnic by the lake — the ducks stole half our sandwiches.', 40],
      ['win', "Finally replied to that email I'd been avoiding for two weeks.", 34],
      ['gratitude', 'Grateful for my sister calling just to check in.', 30],
      ['happy', 'Laughed so hard at dinner that I cried a little.', 27],
      ['win', "Went for a walk even though I really didn't feel like it.", 22],
      ['memory', 'Dancing in the living room to our old favourite song.', 19],
      ['gratitude', 'A warm bowl of soup on a rainy evening.', 15],
      ['happy', 'The barista remembered my order and drew a heart on my cup.', 12],
      ['win', 'Fixed the wobbly chair all by myself.', 9],
      ['memory', 'Grandma teaching me how to fold dumplings.', 7],
      ['gratitude', 'My friend lent me her umbrella and walked me to the bus.', 5],
      ['happy', 'Sunlight through the kitchen window at exactly the right angle.', 3],
      ['win', 'Got through a really hard day. That counts.', 2],
      ['memory', 'First snow of the year, and we stayed out until our noses were pink.', 1]
    ];
    var base = Date.now();
    var list = samples.map(function (s, i) {
      var d = new Date(base - s[2] * 86400000);
      var iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      var created = new Date(base - (samples.length - i) * 60000).toISOString();
      return { id: 'sample-' + (i + 1) + '-' + base.toString(36), category: s[0], text: s[1], date: iso, createdAt: created, updatedAt: created };
    });
    var res = store.addMany(list);
    if (!res.ok) { toast("Your browser wouldn't let us save the examples."); return; }
    refreshAll();
    toast('Added a few examples — edit or remove them any time in My Memories.', { duration: 4500 });
  }

  /* ---------------------------------------------------------------
     Export / import
     --------------------------------------------------------------- */
  function exportBackup(opts) {
    if (!store.totalCount()) { toast('Nothing to back up yet — your jars are empty.'); return false; }
    var blob = new Blob([store.exportJSON()], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'smallwins-backup-' + store.todayISO() + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
    store.markBackedUp();
    updateBackupNudge();
    if (!(opts && opts.quiet)) toast('Backup downloaded — keep it somewhere safe.');
    return true;
  }

  /** Wiggle + badge on the top "Download backup" button while anything isn't backed up. */
  function updateBackupNudge() {
    var btn = $('#topExport');
    var badge = $('#backupBadge');
    var n = store.totalCount() ? store.unbackedCount() : 0;
    btn.classList.toggle('needs-backup', n > 0);
    badge.hidden = n === 0;
    badge.innerHTML = (n > 99 ? '99+' : n) + '<span class="badge-word"> new</span>';
    var label = n > 0
      ? 'Download backup — ' + plural(n, 'little thing isn’t', 'little things aren’t') + ' in a backup yet'
      : (store.lastBackupAt() ? 'Download backup — everything is backed up' : 'Download backup');
    btn.setAttribute('aria-label', label);
    btn.title = label;
  }

  var fileInput = $('#importFile');

  function startImport() {
    fileInput.value = '';
    fileInput.click();
  }

  function readFile(file) {
    if (file.text) return file.text();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = reject;
      r.readAsText(file);
    });
  }

  fileInput.addEventListener('change', function () {
    var file = fileInput.files && fileInput.files[0];
    if (!file) return;
    fileInput.value = ''; // so choosing the same file again still triggers a restore
    if (file.size > 5 * 1024 * 1024) {
      ask({ title: 'That file is too big', message: "SmallWins backups are small text files. This one is over 5 MB, so it probably isn't a SmallWins backup.", buttons: [{ label: 'OK', value: true, style: 'primary', autofocus: true }] });
      return;
    }
    readFile(file).then(handleBackupText, function () {
      toast("That file couldn't be read. Please try again.");
    });
  });

  function handleBackupText(text) {
    var parsed = store.parseBackup(text);
    if (!parsed.ok) {
      var messages = {
        'not-json': "This file isn't a SmallWins backup — it couldn't be read as JSON.",
        shape: "This file doesn't look like a SmallWins backup.",
        'no-valid': "None of the entries in this file could be used, so nothing was changed.",
        empty: 'This backup has no little things in it, so nothing was changed.',
        'too-big': 'This backup is larger than SmallWins can safely import.'
      };
      ask({ title: 'Nothing was imported', message: messages[parsed.reason] + ' Your jars are untouched.', buttons: [{ label: 'OK', value: true, style: 'primary', autofocus: true }] });
      return;
    }
    openRestore(parsed);
  }

  /* ----- Restore dialog: choose which jar the backup goes into ----- */
  var restoreDlg = $('#restoreDialog');
  var restoreForm = $('#restoreForm');
  var restoreReplace = $('#restoreReplace');
  var restoreNameInput = $('#restoreJarName');
  var restoreError = $('#restoreError');
  var pendingBackup = null;

  function backupJarSummary(parsed) {
    if (!parsed.jars) return [];
    var counts = {};
    parsed.entries.forEach(function (e) { counts[e.jarId] = (counts[e.jarId] || 0) + 1; });
    return parsed.jars.filter(function (j) { return counts[j.id]; }).map(function (j) { return { name: j.name, count: counts[j.id] }; });
  }

  function uniqueJarName(name) {
    var taken = store.jars().map(function (j) { return j.name.toLowerCase(); });
    if (taken.indexOf(name.toLowerCase()) === -1) return name;
    var candidate = (name + ' (restored)').slice(0, SW.MAX_JAR_NAME);
    for (var i = 2; taken.indexOf(candidate.toLowerCase()) !== -1; i++) candidate = (name + ' (restored ' + i + ')').slice(0, SW.MAX_JAR_NAME);
    return candidate;
  }

  function restoreOption(value, name, detail, checked, special) {
    return '<label class="restore-opt' + (special ? ' is-special' : '') + '">' +
      '<input type="radio" name="restoreTarget" value="' + escapeHtml(value) + '"' + (checked ? ' checked' : '') + '>' +
      '<span class="restore-card">' +
      '<span class="jar-row-icon" aria-hidden="true"><svg><use href="#' + (value === 'new' ? 'i-plus' : value === 'original' ? 'i-jars' : 'i-jar') + '"/></svg></span>' +
      '<span><span class="jar-row-name">' + escapeHtml(name) + '</span><span class="jar-row-count">' + escapeHtml(detail) + '</span></span>' +
      '<span class="restore-dot" aria-hidden="true"></span>' +
      '</span></label>';
  }

  function openRestore(parsed) {
    pendingBackup = parsed;
    var groups = backupJarSummary(parsed);
    var multi = groups.length > 1;
    var n = parsed.entries.length;

    var summary = 'This backup has ' + plural(n, 'little thing', 'little things');
    if (multi) summary += ' from ' + groups.length + ' jars: ' + groups.map(function (g) { return g.name + ' (' + g.count + ')'; }).join(', ');
    else if (groups.length === 1) summary += ' from “' + groups[0].name + '”';
    summary += '.';
    if (parsed.skipped) summary += ' ' + plural(parsed.skipped, 'damaged entry', 'damaged entries') + ' will be skipped.';
    $('#restoreSummary').textContent = summary;

    // Default: a full recovery on a fresh start goes back to the original jars; otherwise the open jar.
    var mine = store.jars();
    var fresh = store.totalCount() === 0;
    var defaultValue = multi && fresh ? 'original' : store.activeJar().id;

    var html = '';
    if (multi) html += restoreOption('original', 'Back into their original jars', 'Recreates ' + groups.map(function (g) { return g.name; }).join(', '), defaultValue === 'original', true);
    mine.forEach(function (j) {
      html += restoreOption(j.id, j.name, plural(j.count, 'little thing', 'little things') + ' now' + (j.active ? ' · open' : ''), defaultValue === j.id);
    });
    html += restoreOption('new', 'A new jar', 'Start a fresh jar just for this backup', false, true);
    $('#restoreList').innerHTML = html;

    restoreNameInput.value = uniqueJarName(groups.length === 1 ? groups[0].name : 'Restored jar');
    restoreReplace.checked = false;
    restoreError.hidden = true;
    updateRestoreForm();
    openDialog(restoreDlg);
    setTimeout(function () {
      var checked = restoreForm.querySelector('input[name="restoreTarget"]:checked');
      if (checked) checked.focus();
    }, 50);
  }

  function restoreTarget() {
    var el = restoreForm.querySelector('input[name="restoreTarget"]:checked');
    return el ? el.value : null;
  }

  function updateRestoreForm() {
    var target = restoreTarget();
    var isNew = target === 'new';
    var isOriginal = target === 'original';
    $('#restoreNewName').hidden = !isNew;
    var row = $('#restoreReplaceRow');
    row.hidden = isNew || isOriginal;
    var jarInfo = store.jars().filter(function (j) { return j.id === target; })[0];
    var count = jarInfo ? jarInfo.count : 0;
    restoreReplace.disabled = count === 0;
    if (count === 0) restoreReplace.checked = false;
    $('#restoreReplaceHint').textContent = count === 0
      ? 'This jar is empty, so nothing will be replaced.'
      : restoreReplace.checked
        ? 'Its ' + plural(count, 'little thing', 'little things') + ' will be swapped for the backup.'
        : 'Leave unticked to add the backup alongside its ' + plural(count, 'little thing', 'little things') + '.';
    $('#restoreSubmit').textContent = isOriginal ? 'Restore jars'
      : isNew ? 'Restore to new jar'
      : (restoreReplace.checked ? 'Replace & restore' : 'Restore here');
    restoreError.hidden = true;
  }

  restoreForm.addEventListener('change', function (ev) {
    updateRestoreForm();
    if (ev.target.name === 'restoreTarget' && ev.target.value === 'new') restoreNameInput.focus();
  });
  restoreNameInput.addEventListener('input', function () { restoreError.hidden = true; });

  restoreForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var parsed = pendingBackup;
    var target = restoreTarget();
    if (!parsed || !target) return;

    if (target === 'new') {
      var name = restoreNameInput.value.trim();
      var clash = store.jars().some(function (j) { return j.name.toLowerCase() === name.toLowerCase(); });
      if (!name || clash) {
        restoreError.textContent = !name ? 'Give the new jar a name first.' : 'You already have a jar called “' + name + '”. Try another name.';
        restoreError.hidden = false;
        restoreNameInput.focus();
        return;
      }
      closeDialog(restoreDlg);
      finishRestore(store.importInto(parsed, { newJarName: name }), false);
      return;
    }

    if (target === 'original') {
      closeDialog(restoreDlg);
      restoreOriginalJars(parsed);
      return;
    }

    var jarInfo = store.jars().filter(function (j) { return j.id === target; })[0];
    var replacing = restoreReplace.checked && jarInfo && jarInfo.count > 0;
    closeDialog(restoreDlg);
    if (!replacing) { finishRestore(store.importInto(parsed, { jarId: target }), false); return; }
    ask({
      title: 'Replace what’s in “' + jarInfo.name + '”?',
      message: 'Its ' + plural(jarInfo.count, 'little thing', 'little things') + ' will be swapped for the ' + parsed.entries.length + ' in the backup. Your other jars stay as they are.',
      buttons: [
        { label: 'Go back', value: null, style: 'soft', autofocus: true },
        { label: 'Yes, replace', value: true, style: 'danger' }
      ]
    }).then(function (yes) {
      if (yes) finishRestore(store.importInto(parsed, { jarId: target, replace: true }), true);
      else openDialog(restoreDlg);
    });
  });

  function restoreOriginalJars(parsed) {
    // On a completely fresh start, swap the empty default jar for the backup's jars.
    var mode = store.totalCount() === 0 && store.jars().length === 1 ? 'replace' : 'merge';
    var res = store.importBackup(parsed, mode);
    if (res.ok && store.count() === 0 && parsed.jars) store.setActiveJar(parsed.jars[0].id);
    finishRestore(res, mode === 'replace', 'Restored ' + plural(res.added || 0, 'little thing', 'little things') + ' into ' + plural(backupJarSummary(parsed).length, 'jar', 'jars') + '.');
  }

  function finishRestore(res, replaced, customMessage) {
    pendingBackup = null;
    if (!res.ok) { toast("Your browser wouldn't let us save the backup. Nothing was changed."); return; }
    resetFilters();
    var jarName = store.activeJar().name;
    if (!res.added && !res.updated && !replaced) {
      refreshAll();
      toast('Everything in that backup is already in “' + jarName + '”.');
      return;
    }
    var message = customMessage || (replaced ? 'Restored ' : 'Added ') + plural(res.added, 'little thing', 'little things') +
      (res.updated ? ' and refreshed ' + res.updated : '') + ' to “' + jarName + '”.';
    fillJarCeremony(message);
  }

  /**
   * Go to the jar and watch it fill, ball by ball. Tap the jar to skip.
   * Used after a restore, and (quicker) when opening another jar.
   */
  function fillJarCeremony(message, quick) {
    goTo('jar');
    renderJarHeader();
    renderRecent();
    updateCount(false);
    var label = $('#countLabel');
    var setCount = function (n) {
      countNum.textContent = n;
      label.textContent = n === 1 ? 'little thing collected' : 'little things collected';
    };
    setCount(0);
    var stageEl = $('#jarStage');
    var r = stageEl.getBoundingClientRect();
    if (r.top < 0 || r.bottom > global.innerHeight) stageEl.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
    if (!prefersReducedMotion() && !quick && store.count() > 0) toast('Watch your jar fill up — tap the jar to skip.', { duration: 2600 });
    jar.fill(store.byCreated(), setCount, function () {
      updateCount(true);
      if (message) toast(message);
    }, quick ? { total: 1400 } : null);
  }

  /* ---------------------------------------------------------------
     Global actions & wiring
     --------------------------------------------------------------- */
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-action]');
    if (!el) return;
    var action = el.dataset.action;
    if (action === 'add') openEntry(null);
    else if (action === 'rediscover') openRediscover();
    else if (action === 'samples') addSamples();
    else if (action === 'export') exportBackup();
    else if (action === 'import') startImport();
    else if (action === 'jars') openJars();
  });

  /* ---------------------------------------------------------------
     Jars: switch, create, rename, empty, delete
     --------------------------------------------------------------- */
  var jarsDlg = $('#jarsDialog');
  var nameDlg = $('#nameDialog');
  var nameForm = $('#nameForm');
  var nameInput = $('#jarName');
  var nameError = $('#nameError');
  var nameMode = 'new';

  function resetFilters() {
    state.filter = 'all';
    state.query = '';
    state.limit = PAGE_SIZE;
    state.rdBag = [];
    state.memScope = 'jar';
    $('#searchInput').value = '';
  }

  function renderJarList() {
    var list = store.jars();
    $('#jarList').innerHTML = list.map(function (j) {
      return '<li><button type="button" class="jar-row" data-jar-id="' + escapeHtml(j.id) + '" aria-current="' + j.active + '">' +
        '<span class="jar-row-icon" aria-hidden="true"><svg><use href="#i-jar"/></svg></span>' +
        '<span><span class="jar-row-name">' + escapeHtml(j.name) + '</span>' +
        '<span class="jar-row-count">' + plural(j.count, 'little thing', 'little things') + '</span></span>' +
        (j.active ? '<span class="jar-row-tag">Open</span>' : '<span class="jar-row-tag" aria-hidden="true">›</span>') +
        '</button></li>';
    }).join('');
    $('#jarsActiveName').textContent = store.activeJar().name;
    jarsDlg.querySelector('[data-jar-act="delete"]').hidden = list.length < 2;
  }

  function openJars() {
    renderJarList();
    openDialog(jarsDlg);
    setTimeout(function () {
      var cur = jarsDlg.querySelector('.jar-row[aria-current="true"]');
      if (cur) cur.focus();
    }, 40);
  }

  $('#jarList').addEventListener('click', function (ev) {
    var row = ev.target.closest('.jar-row');
    if (!row) return;
    var id = row.dataset.jarId;
    closeDialog(jarsDlg);
    if (id === store.activeJar().id) { goTo('jar'); return; }
    if (!store.setActiveJar(id).ok) { toast("Hmm, that jar couldn't be opened."); return; }
    resetFilters();
    var opened = 'Opened “' + store.activeJar().name + '”.';
    if (state.view === 'memories') { refreshAll(); toast(opened); return; }
    fillJarCeremony(opened, true);
  });

  jarsDlg.addEventListener('click', function (ev) {
    var btn = ev.target.closest('[data-jar-act]');
    if (!btn) return;
    var act = btn.dataset.jarAct;
    closeDialog(jarsDlg);
    if (act === 'new') openNameDialog('new');
    else if (act === 'rename') openNameDialog('rename');
    else if (act === 'empty') confirmEmptyJar();
    else if (act === 'delete') confirmDeleteJar();
  });

  function openNameDialog(mode) {
    nameMode = mode;
    var renaming = mode === 'rename';
    $('#nameTitle').textContent = renaming ? 'Rename this jar' : 'Start a new jar';
    $('#nameSub').textContent = renaming ? 'Pick a name that feels right.' : 'Give it a name. You can change it any time.';
    $('#nameSubmit').textContent = renaming ? 'Save name' : 'Create jar';
    nameInput.value = renaming ? store.activeJar().name : '';
    nameError.hidden = true;
    var ideas = renaming ? [] : [String(new Date().getFullYear() + 1), 'Work wins', 'Family', 'Travel', 'Self-care'];
    $('#nameSuggest').innerHTML = ideas.map(function (t) {
      return '<button type="button" class="chip" data-name="' + escapeHtml(t) + '">' + escapeHtml(t) + '</button>';
    }).join('');
    $('#nameSuggest').hidden = !ideas.length;
    openDialog(nameDlg);
    setTimeout(function () { nameInput.focus(); nameInput.select(); }, 60);
  }

  $('#nameSuggest').addEventListener('click', function (ev) {
    var chip = ev.target.closest('[data-name]');
    if (!chip) return;
    nameInput.value = chip.dataset.name;
    nameError.hidden = true;
    nameInput.focus();
  });
  nameInput.addEventListener('input', function () { nameError.hidden = true; });

  function showNameError(msg) {
    nameError.textContent = msg;
    nameError.hidden = false;
    nameInput.focus();
  }

  nameForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var name = nameInput.value.trim();
    if (!name) { showNameError('Every jar needs a name — even a tiny one.'); return; }
    var taken = store.jars().some(function (j) {
      return j.name.toLowerCase() === name.toLowerCase() && (nameMode === 'new' || !j.active);
    });
    if (taken) { showNameError('You already have a jar called “' + name + '”. Try another name.'); return; }
    var res = nameMode === 'new' ? store.createJar(name) : store.renameJar(store.activeJar().id, name);
    if (!res.ok) { showNameError('Your browser wouldn’t let us save that. Please try again.'); return; }
    closeDialog(nameDlg);
    resetFilters();
    goTo('jar');
    refreshAll();
    toast(nameMode === 'new'
      ? '“' + store.activeJar().name + '” is ready for its first little thing.'
      : 'Renamed to “' + store.activeJar().name + '”.');
  });

  function confirmEmptyJar() {
    var active = store.activeJar();
    var n = store.count();
    if (!n) { toast('“' + active.name + '” is already empty.'); return; }
    ask({
      title: 'Empty “' + active.name + '”?',
      message: 'All ' + plural(n, 'little thing', 'little things') + ' in this jar will be taken out. Download a backup first so you can always get them back.',
      buttons: [
        { label: 'Keep them', value: null, style: 'soft', autofocus: true },
        { label: 'Empty without backup', value: 'plain', style: 'danger' },
        { label: 'Back up & empty', value: 'backup', style: 'primary' }
      ]
    }).then(function (choice) {
      if (!choice) return;
      if (choice === 'backup' && !exportBackup({ quiet: true })) return;
      var res = store.emptyJar(active.id);
      if (!res.ok) { toast("Hmm, the jar couldn't be emptied. Please try again."); return; }
      resetFilters();
      goTo('jar');
      pourOut(function () {
        refreshAll();
        toast((choice === 'backup' ? 'Backed up and emptied' : 'Emptied') + ' “' + active.name + '”.', {
          action: {
            label: 'Undo',
            onClick: function () {
              if (store.restoreJar(null, res.removed).ok) { refreshAll(); toast('Everything is back in your jar.'); }
            }
          }
        });
      });
    });
  }

  function confirmDeleteJar() {
    var active = store.activeJar();
    var n = store.count();
    ask({
      title: 'Delete “' + active.name + '”?',
      message: (n ? 'This jar and its ' + plural(n, 'little thing', 'little things') + ' will be removed.' : 'This empty jar will be removed.') + ' Your other jars stay as they are.',
      buttons: [
        { label: 'Keep it', value: null, style: 'soft', autofocus: true },
        { label: 'Delete jar', value: true, style: 'danger' }
      ]
    }).then(function (yes) {
      if (!yes) return;
      var res = store.deleteJar(active.id);
      if (!res.ok) {
        toast(res.error && res.error.reason === 'last' ? 'You need at least one jar — try emptying it instead.' : "Hmm, that jar couldn't be deleted.");
        return;
      }
      resetFilters();
      goTo('jar');
      refreshAll();
      toast('Deleted “' + res.jar.name + '”.', {
        action: {
          label: 'Undo',
          onClick: function () {
            if (store.restoreJar(res.jar, res.removed, res.index).ok) { refreshAll(); toast('“' + res.jar.name + '” is back.'); }
          }
        }
      });
    });
  }

  /** A little "everything floats out" moment before the jar re-renders empty. */
  function pourOut(next) {
    var svg = $('#jarSvg');
    if (prefersReducedMotion() || !svg.querySelector('.jar-obj')) { next(); return; }
    svg.classList.add('lid-open', 'emptying');
    setTimeout(function () {
      svg.classList.remove('emptying');
      next();
    }, 650);
  }

  function refreshAll() {
    renderJarView();
    if (state.view === 'memories') renderMemories();
  }

  store.onExternalChange(function () {
    refreshAll();
    toast('Your jar was updated in another tab.');
  });

  /* ---------------------------------------------------------------
     Boot
     --------------------------------------------------------------- */
  jar.init({ svg: $('#jarSvg'), front: $('#jarFront'), back: $('#jarBack'), stage: $('#jarStage') });
  renderJarView();
  showView(viewFromHash(), false);
  if (!location.hash) history.replaceState && history.replaceState(null, '', '#jar');
  reportLoadIssue();

  // Exposed for debugging / automated checks only.
  SW.app = { refreshAll: refreshAll, state: state, updateBackupNudge: updateBackupNudge };
})(window);
