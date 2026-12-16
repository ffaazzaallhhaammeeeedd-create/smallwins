/* =================================================================
   SmallWins — store.js
   Data model, localStorage persistence, validation, import/export.

   Data (v2):
     { app, version: 2, activeJarId, lastBackupAt,
       jars:    [{ id, name, createdAt }],
       entries: [{ id, jarId, text, category, date, createdAt, updatedAt }] }

   v1 data (a flat list of entries) is migrated into a first jar on load;
   the old v1 key is left untouched as a safety copy.
   Exposes window.SW.store and window.SW.CATEGORIES.
   ================================================================= */
(function (global) {
  'use strict';

  var SW = (global.SW = global.SW || {});

  var STORAGE_KEY = 'smallwins:data:v2';
  var LEGACY_KEY = 'smallwins:entries:v1';
  var RECOVERY_PREFIX = 'smallwins:recovered:';
  var PRE_IMPORT_KEY = 'smallwins:before-last-import';
  var MAX_LEN = 500;
  var MAX_JAR_NAME = 40;
  var DEFAULT_JAR_NAME = 'Your Little Things Jar';

  var CATEGORIES = {
    happy: { id: 'happy', label: 'Happy moment', thing: 'heart' },
    win: { id: 'win', label: 'Little win', thing: 'star' },
    gratitude: { id: 'gratitude', label: 'Gratitude', thing: 'flower' },
    memory: { id: 'memory', label: 'Good memory', thing: 'butterfly' }
  };
  var CATEGORY_IDS = Object.keys(CATEGORIES);

  var data = emptyData();
  var persistent = true;   // false when localStorage is unavailable
  var loadIssue = null;    // null | 'unavailable' | 'corrupt' | 'partial'
  var recoveryKey = null;
  var listeners = [];

  /* ---------- helpers ---------- */
  function uid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      try { return global.crypto.randomUUID(); } catch (e) { /* insecure context */ }
    }
    return 'sw-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function isValidISODate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var p = s.split('-').map(Number);
    var d = new Date(p[0], p[1] - 1, p[2]);
    return d.getFullYear() === p[0] && d.getMonth() === p[1] - 1 && d.getDate() === p[2];
  }

  function isValidTimestamp(s) {
    return typeof s === 'string' && s.length < 40 && !isNaN(Date.parse(s));
  }

  function newJar(name) {
    return { id: uid(), name: name || DEFAULT_JAR_NAME, createdAt: new Date().toISOString() };
  }

  function emptyData() {
    var jar = newJar();
    return { jars: [jar], activeJarId: jar.id, lastBackupAt: null, entries: [] };
  }

  function cleanName(name) {
    return typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_JAR_NAME) : '';
  }

  function normalizeJar(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var name = cleanName(raw.name);
    if (!name) return null;
    var id = typeof raw.id === 'string' && raw.id.length > 0 && raw.id.length <= 100 ? raw.id : uid();
    var createdAt = isValidTimestamp(raw.createdAt) ? new Date(raw.createdAt).toISOString() : new Date().toISOString();
    return { id: id, name: name, createdAt: createdAt };
  }

  /** Turn arbitrary input into a clean entry, or null if it can't be trusted. */
  function normalizeEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var text = typeof raw.text === 'string' ? raw.text.trim() : '';
    if (!text || text.length > MAX_LEN) return null;
    if (CATEGORY_IDS.indexOf(raw.category) === -1) return null;

    var createdAt = isValidTimestamp(raw.createdAt) ? new Date(raw.createdAt).toISOString() : null;
    var date = isValidISODate(raw.date) ? raw.date : null;
    if (!date && createdAt) {
      var c = new Date(createdAt);
      date = c.getFullYear() + '-' + pad(c.getMonth() + 1) + '-' + pad(c.getDate());
    }
    if (!date) return null;
    if (!createdAt) createdAt = new Date(date + 'T12:00:00').toISOString();
    var updatedAt = isValidTimestamp(raw.updatedAt) ? new Date(raw.updatedAt).toISOString() : createdAt;
    var id = typeof raw.id === 'string' && raw.id.length > 0 && raw.id.length <= 100 ? raw.id : uid();
    var jarId = typeof raw.jarId === 'string' && raw.jarId.length <= 100 ? raw.jarId : null;

    return { id: id, jarId: jarId, text: text, category: raw.category, date: date, createdAt: createdAt, updatedAt: updatedAt };
  }

  /** Normalise a list; drops invalid items and de-duplicates ids. */
  function normalizeList(list, normalizer) {
    var seen = Object.create(null);
    var valid = [];
    var invalid = 0;
    for (var i = 0; i < list.length; i++) {
      var e = normalizer(list[i]);
      if (!e) { invalid++; continue; }
      if (seen[e.id]) e.id = uid();
      seen[e.id] = true;
      valid.push(e);
    }
    return { valid: valid, invalid: invalid };
  }

  /**
   * Accepts v2 objects, v1 objects ({entries}) and bare arrays.
   * Returns { jars: [...] | null, entries: [...], skipped } or null if unusable.
   */
  function parseShape(raw) {
    var entriesRaw = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray(raw.entries) ? raw.entries : null;
    if (!entriesRaw) return null;
    var jars = null;
    if (raw && Array.isArray(raw.jars)) {
      jars = normalizeList(raw.jars, normalizeJar).valid;
      if (!jars.length) jars = null;
    }
    var res = normalizeList(entriesRaw, normalizeEntry);
    return { jars: jars, entries: res.valid, skipped: res.invalid, activeJarId: raw && raw.activeJarId, lastBackupAt: raw && raw.lastBackupAt };
  }

  /** Make sure every entry points at an existing jar and the active jar exists. */
  function settle(d, fallbackJarId) {
    if (!d.jars.length) d.jars.push(newJar());
    var ids = Object.create(null);
    d.jars.forEach(function (j) { ids[j.id] = true; });
    if (!ids[d.activeJarId]) d.activeJarId = d.jars[0].id;
    var fallback = ids[fallbackJarId] ? fallbackJarId : d.activeJarId;
    d.entries.forEach(function (e) { if (!ids[e.jarId]) e.jarId = fallback; });
    return d;
  }

  function storageWorks() {
    try {
      var k = '__smallwins_test__';
      global.localStorage.setItem(k, k);
      global.localStorage.removeItem(k);
      return true;
    } catch (e) {
      return false;
    }
  }

  /** Keep a copy of unreadable data instead of ever overwriting it silently. */
  function keepRecoveryCopy(raw) {
    try {
      recoveryKey = RECOVERY_PREFIX + new Date().toISOString();
      global.localStorage.setItem(recoveryKey, raw);
    } catch (e) {
      recoveryKey = null;
    }
  }

  function serialize(d) {
    return JSON.stringify({
      app: 'SmallWins', version: 2, savedAt: new Date().toISOString(),
      activeJarId: d.activeJarId, lastBackupAt: d.lastBackupAt, jars: d.jars, entries: d.entries
    });
  }

  function clone(d) {
    return {
      jars: d.jars.map(function (j) { return { id: j.id, name: j.name, createdAt: j.createdAt }; }),
      activeJarId: d.activeJarId,
      lastBackupAt: d.lastBackupAt,
      entries: d.entries.slice()
    };
  }

  /* ---------- load / save ---------- */
  function load() {
    loadIssue = null;
    if (!storageWorks()) {
      persistent = false;
      loadIssue = 'unavailable';
      data = emptyData();
      return;
    }
    var raw = global.localStorage.getItem(STORAGE_KEY);
    var migrating = false;
    if (raw == null || raw === '') {
      raw = global.localStorage.getItem(LEGACY_KEY);
      migrating = true;
      if (raw == null || raw === '') { data = emptyData(); return; }
    }
    try {
      var parsed = parseShape(JSON.parse(raw));
      if (!parsed) throw new Error('Unexpected data shape');
      var d = {
        jars: parsed.jars || [],
        activeJarId: parsed.activeJarId,
        lastBackupAt: isValidTimestamp(parsed.lastBackupAt) ? parsed.lastBackupAt : null,
        entries: parsed.entries
      };
      data = settle(d);
      if (parsed.skipped > 0) {
        keepRecoveryCopy(raw);
        loadIssue = 'partial';
      }
      // Write the migrated v2 copy; the legacy key is left as it was.
      if (migrating) commit(data);
    } catch (err) {
      keepRecoveryCopy(raw);
      loadIssue = 'corrupt';
      data = emptyData();
    }
  }

  /** Try to persist `next`. Only commits in memory if the write succeeded. */
  function commit(next) {
    if (persistent) {
      try {
        global.localStorage.setItem(STORAGE_KEY, serialize(next));
      } catch (err) {
        return false;
      }
    }
    data = next;
    return true;
  }

  function withEntries(entries) {
    var d = clone(data);
    d.entries = entries;
    return d;
  }

  /* ---------- queries (scoped to the active jar unless noted) ---------- */
  function copy(e) { return { id: e.id, jarId: e.jarId, text: e.text, category: e.category, date: e.date, createdAt: e.createdAt, updatedAt: e.updatedAt }; }

  function inJar(jarId) { return data.entries.filter(function (e) { return e.jarId === jarId; }); }

  function getAll() { return inJar(data.activeJarId).map(copy); }

  function get(id) {
    for (var i = 0; i < data.entries.length; i++) if (data.entries[i].id === id) return copy(data.entries[i]);
    return null;
  }

  function count() { return inJar(data.activeJarId).length; }
  function totalCount() { return data.entries.length; }

  /** Oldest first by creation: the order things went into the jar. */
  function byCreated() {
    return getAll().sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0; });
  }

  /**
   * Newest first by the date it happened, then by creation time.
   * scope: omitted = the open jar, 'all' = every jar, or a jar id.
   */
  function byDateDesc(scope) {
    var list = scope === 'all' ? data.entries.map(copy) : scope ? inJar(scope).map(copy) : getAll();
    return list.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
    });
  }

  /** Most recently added first. */
  function recent(n) { return byCreated().reverse().slice(0, n); }

  /* ---------- jars ---------- */
  function jars() {
    var counts = Object.create(null);
    data.entries.forEach(function (e) { counts[e.jarId] = (counts[e.jarId] || 0) + 1; });
    return data.jars.map(function (j) {
      return { id: j.id, name: j.name, createdAt: j.createdAt, count: counts[j.id] || 0, active: j.id === data.activeJarId };
    });
  }

  function activeJar() {
    for (var i = 0; i < data.jars.length; i++) if (data.jars[i].id === data.activeJarId) return { id: data.jars[i].id, name: data.jars[i].name };
    return { id: data.activeJarId, name: DEFAULT_JAR_NAME };
  }

  function findJar(id) {
    for (var i = 0; i < data.jars.length; i++) if (data.jars[i].id === id) return data.jars[i];
    return null;
  }

  function setActiveJar(id) {
    if (!findJar(id)) return { ok: false };
    var d = clone(data);
    d.activeJarId = id;
    return commit(d) ? { ok: true } : { ok: false, error: { reason: 'storage' } };
  }

  function createJar(name) {
    var n = cleanName(name);
    if (!n) return { ok: false, error: { reason: 'empty' } };
    var jar = newJar(n);
    var d = clone(data);
    d.jars.push(jar);
    d.activeJarId = jar.id;
    return commit(d) ? { ok: true, jar: { id: jar.id, name: jar.name } } : { ok: false, error: { reason: 'storage' } };
  }

  function renameJar(id, name) {
    var n = cleanName(name);
    if (!n) return { ok: false, error: { reason: 'empty' } };
    if (!findJar(id)) return { ok: false, error: { reason: 'missing' } };
    var d = clone(data);
    d.jars.forEach(function (j) { if (j.id === id) j.name = n; });
    return commit(d) ? { ok: true } : { ok: false, error: { reason: 'storage' } };
  }

  /** Remove every entry in a jar (the jar itself stays). Returns what was removed, for Undo. */
  function emptyJar(id) {
    var removed = inJar(id).map(copy);
    if (!removed.length) return { ok: true, removed: [] };
    var next = withEntries(data.entries.filter(function (e) { return e.jarId !== id; }));
    return commit(next) ? { ok: true, removed: removed } : { ok: false, error: { reason: 'storage' } };
  }

  /** Delete a jar and its entries. The last remaining jar can't be deleted (empty it instead). */
  function deleteJar(id) {
    var jar = findJar(id);
    if (!jar) return { ok: false, error: { reason: 'missing' } };
    if (data.jars.length < 2) return { ok: false, error: { reason: 'last' } };
    var removed = inJar(id).map(copy);
    var d = clone(data);
    var index = d.jars.findIndex(function (j) { return j.id === id; });
    d.jars.splice(index, 1);
    d.entries = d.entries.filter(function (e) { return e.jarId !== id; });
    if (d.activeJarId === id) d.activeJarId = d.jars[Math.max(0, index - 1)].id;
    return commit(d)
      ? { ok: true, jar: { id: jar.id, name: jar.name, createdAt: jar.createdAt }, removed: removed, index: index }
      : { ok: false, error: { reason: 'storage' } };
  }

  /** Undo for emptyJar / deleteJar. */
  function restoreJar(jar, entries, index) {
    var d = clone(data);
    if (jar && !findJar(jar.id)) {
      d.jars.splice(Math.min(index == null ? d.jars.length : index, d.jars.length), 0, { id: jar.id, name: jar.name, createdAt: jar.createdAt });
      d.activeJarId = jar.id;
    }
    var have = Object.create(null);
    d.entries.forEach(function (e) { have[e.id] = true; });
    entries.forEach(function (e) { if (!have[e.id]) d.entries.push(copy(e)); });
    return commit(settle(d)) ? { ok: true } : { ok: false, error: { reason: 'storage' } };
  }

  /* ---------- validation for the form ---------- */
  function validateInput(fields) {
    var text = typeof fields.text === 'string' ? fields.text.trim() : '';
    if (!text) return { ok: false, field: 'text', reason: 'empty' };
    if (text.length > MAX_LEN) return { ok: false, field: 'text', reason: 'too-long', over: text.length - MAX_LEN };
    if (CATEGORY_IDS.indexOf(fields.category) === -1) return { ok: false, field: 'category', reason: 'category' };
    var date = fields.date || todayISO();
    if (!isValidISODate(date)) return { ok: false, field: 'date', reason: 'date' };
    if (date > todayISO()) return { ok: false, field: 'date', reason: 'future' };
    return { ok: true, value: { text: text, category: fields.category, date: date } };
  }

  /* ---------- entry mutations ---------- */
  function add(fields) {
    var v = validateInput(fields);
    if (!v.ok) return { ok: false, error: v };
    var now = new Date().toISOString();
    var entry = { id: uid(), jarId: data.activeJarId, text: v.value.text, category: v.value.category, date: v.value.date, createdAt: now, updatedAt: now };
    if (!commit(withEntries(data.entries.concat([entry])))) return { ok: false, error: { reason: 'storage' } };
    return { ok: true, entry: copy(entry) };
  }

  function update(id, fields) {
    var v = validateInput(fields);
    if (!v.ok) return { ok: false, error: v };
    var found = null;
    var next = data.entries.map(function (e) {
      if (e.id !== id) return e;
      found = { id: e.id, jarId: e.jarId, text: v.value.text, category: v.value.category, date: v.value.date, createdAt: e.createdAt, updatedAt: new Date().toISOString() };
      return found;
    });
    if (!found) return { ok: false, error: { reason: 'missing' } };
    if (!commit(withEntries(next))) return { ok: false, error: { reason: 'storage' } };
    return { ok: true, entry: copy(found) };
  }

  function remove(id) {
    var removed = get(id);
    if (!removed) return { ok: false, error: { reason: 'missing' } };
    if (!commit(withEntries(data.entries.filter(function (e) { return e.id !== id; })))) return { ok: false, error: { reason: 'storage' } };
    return { ok: true, entry: removed };
  }

  /** Put a removed entry back exactly as it was (used by Undo). */
  function restore(entry) {
    var clean = normalizeEntry(entry);
    if (!clean || get(clean.id)) return { ok: false };
    var d = withEntries(data.entries.concat([clean]));
    return commit(settle(d)) ? { ok: true, entry: copy(clean) } : { ok: false, error: { reason: 'storage' } };
  }

  /** Add several entries to the active jar (sample data). */
  function addMany(list) {
    var result = normalizeList(list, normalizeEntry);
    var existing = Object.create(null);
    data.entries.forEach(function (e) { existing[e.id] = true; });
    var fresh = result.valid.filter(function (e) { return !existing[e.id]; });
    fresh.forEach(function (e) { e.jarId = data.activeJarId; });
    if (!commit(withEntries(data.entries.concat(fresh)))) return { ok: false, error: { reason: 'storage' } };
    return { ok: true, added: fresh.length };
  }

  /* ---------- backups ---------- */
  function exportJSON() {
    var entries = data.entries.map(copy).sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });
    return JSON.stringify({
      app: 'SmallWins',
      version: 2,
      exportedAt: new Date().toISOString(),
      count: entries.length,
      activeJarId: data.activeJarId,
      jars: data.jars,
      entries: entries
    }, null, 2);
  }

  /** Call after a successful download. */
  function markBackedUp() {
    var d = clone(data);
    d.lastBackupAt = new Date().toISOString();
    return commit(d);
  }

  /** Entries (in any jar) added or changed since the last backup. */
  function unbackedCount() {
    var since = data.lastBackupAt;
    if (!since) return data.entries.length;
    return data.entries.filter(function (e) { return e.updatedAt > since; }).length;
  }

  function lastBackupAt() { return data.lastBackupAt; }

  /** Parse and validate a backup file's text. Never touches stored data. */
  function parseBackup(text) {
    var raw;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      return { ok: false, reason: 'not-json' };
    }
    var list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.entries) ? raw.entries : null;
    if (!list) return { ok: false, reason: 'shape' };
    if (list.length > 20000) return { ok: false, reason: 'too-big' };
    var parsed = parseShape(raw);
    if (!parsed.entries.length) return { ok: false, reason: list.length ? 'no-valid' : 'empty' };
    return { ok: true, jars: parsed.jars, entries: parsed.entries, skipped: parsed.skipped };
  }

  /**
   * mode 'merge': add jars and entries that aren't here yet; for matching entry ids
   *               keep whichever was updated last. Entries from a backup without
   *               jars go into the active jar.
   * mode 'replace': swap everything for the backup (a copy of the old data is kept first).
   */
  function importBackup(parsed, mode) {
    if (mode === 'replace') {
      if (persistent && data.entries.length) {
        try { global.localStorage.setItem(PRE_IMPORT_KEY, serialize(data)); } catch (e) { /* best effort */ }
      }
      var jarsIn = parsed.jars ? parsed.jars.map(function (j) { return { id: j.id, name: j.name, createdAt: j.createdAt }; }) : [newJar()];
      var d = { jars: jarsIn, activeJarId: jarsIn[0].id, lastBackupAt: data.lastBackupAt, entries: parsed.entries.map(copy) };
      settle(d, jarsIn[0].id);
      return commit(d) ? { ok: true, added: d.entries.length, updated: 0 } : { ok: false, reason: 'storage' };
    }

    var next = clone(data);
    if (parsed.jars) {
      parsed.jars.forEach(function (j) {
        if (!next.jars.some(function (x) { return x.id === j.id; })) next.jars.push({ id: j.id, name: j.name, createdAt: j.createdAt });
      });
    }
    var map = Object.create(null);
    next.entries.forEach(function (e, i) { map[e.id] = i; });
    var added = 0, updated = 0;
    parsed.entries.forEach(function (e) {
      var item = copy(e);
      if (!parsed.jars) item.jarId = next.activeJarId;
      if (map[e.id] === undefined) {
        next.entries.push(item); added++;
      } else if (e.updatedAt > next.entries[map[e.id]].updatedAt) {
        next.entries[map[e.id]] = item; updated++;
      }
    });
    settle(next, next.activeJarId);
    if (!added && !updated && next.jars.length === data.jars.length) return { ok: true, added: 0, updated: 0 };
    return commit(next) ? { ok: true, added: added, updated: updated } : { ok: false, reason: 'storage' };
  }

  /**
   * Restore a parsed backup into one chosen jar.
   * opts: { jarId } an existing jar, or { newJarName } to create one;
   *       replace: true to clear that jar first (a copy of all data is kept).
   * Entries already in the target jar (same id) are refreshed if the backup copy is newer;
   * entries whose id lives in another jar are added to the target as copies (new ids).
   */
  function importInto(parsed, opts) {
    var next = clone(data);
    var jarId = opts.jarId;
    var created = null;
    if (!jarId) {
      var name = cleanName(opts.newJarName);
      if (!name) return { ok: false, reason: 'name' };
      created = newJar(name);
      next.jars.push(created);
      jarId = created.id;
    } else if (!findJar(jarId)) {
      return { ok: false, reason: 'missing' };
    }
    if (opts.replace) {
      if (persistent && data.entries.length) {
        try { global.localStorage.setItem(PRE_IMPORT_KEY, serialize(data)); } catch (e) { /* best effort */ }
      }
      next.entries = next.entries.filter(function (e) { return e.jarId !== jarId; });
    }
    var where = Object.create(null);
    next.entries.forEach(function (e, i) { where[e.id] = i; });
    var added = 0, updated = 0;
    parsed.entries.forEach(function (e) {
      var item = copy(e);
      item.jarId = jarId;
      // If this id already lives in a different jar, the copy gets a stable id derived
      // from the original + target jar, so restoring the same backup again won't duplicate it.
      var i = where[e.id];
      if (i !== undefined && next.entries[i].jarId !== jarId) {
        item.id = (e.id + '~' + jarId).slice(0, 100);
        i = where[item.id];
      }
      if (i === undefined) {
        where[item.id] = next.entries.length;
        next.entries.push(item); added++;
      } else if (e.updatedAt > next.entries[i].updatedAt) {
        next.entries[i] = item; updated++;
      }
    });
    next.activeJarId = jarId;
    return commit(next) ? { ok: true, added: added, updated: updated, jarId: jarId } : { ok: false, reason: 'storage' };
  }

  /* ---------- other tabs ---------- */
  global.addEventListener('storage', function (ev) {
    if (ev.key !== STORAGE_KEY && ev.key !== null) return;
    load();
    listeners.forEach(function (fn) { fn(); });
  });

  function onExternalChange(fn) { listeners.push(fn); }

  load();

  SW.CATEGORIES = CATEGORIES;
  SW.CATEGORY_IDS = CATEGORY_IDS;
  SW.MAX_LEN = MAX_LEN;
  SW.MAX_JAR_NAME = MAX_JAR_NAME;
  SW.store = {
    // entries (active jar)
    getAll: getAll,
    get: get,
    count: count,
    totalCount: totalCount,
    byCreated: byCreated,
    byDateDesc: byDateDesc,
    recent: recent,
    validateInput: validateInput,
    add: add,
    update: update,
    remove: remove,
    restore: restore,
    addMany: addMany,
    // jars
    jars: jars,
    activeJar: activeJar,
    setActiveJar: setActiveJar,
    createJar: createJar,
    renameJar: renameJar,
    emptyJar: emptyJar,
    deleteJar: deleteJar,
    restoreJar: restoreJar,
    // backups
    exportJSON: exportJSON,
    markBackedUp: markBackedUp,
    unbackedCount: unbackedCount,
    lastBackupAt: lastBackupAt,
    parseBackup: parseBackup,
    importBackup: importBackup,
    importInto: importInto,
    // misc
    onExternalChange: onExternalChange,
    todayISO: todayISO,
    isPersistent: function () { return persistent; },
    loadIssue: function () { return loadIssue; },
    recoveryKey: function () { return recoveryKey; }
  };
})(window);
