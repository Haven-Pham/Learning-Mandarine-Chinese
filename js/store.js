// Progress storage in the browser, with backup/restore to a JSON file.
// Uses IndexedDB (waits for it even when slow); falls back to localStorage only if IndexedDB is missing, fails or never answers.
const Store = (() => {
  const NAME = "so-hoc-tieng-hoa", VERSION = 1, STORES = ["srs", "stats", "inbox", "kv"];
  let backendP = null;

  function idbBackend(db) {
    const all = (store) => new Promise((resolve, reject) => {
      const t = db.transaction(store, "readonly"); const s = t.objectStore(store); let keys = [], vals = [];
      s.getAllKeys().onsuccess = (e) => { keys = e.target.result; };
      s.getAll().onsuccess = (e) => { vals = e.target.result; };
      t.oncomplete = () => { const m = new Map(); keys.forEach((k, i) => m.set(k, vals[i])); resolve(m); };
      t.onerror = () => reject(t.error);
    });
    const write = (store, fn) => new Promise((resolve, reject) => {
      const t = db.transaction(store, "readwrite"); fn(t.objectStore(store));
      t.oncomplete = () => resolve(); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
    });
    const updateMany = (store, entries, change) => new Promise((resolve, reject) => {
      const t = db.transaction(store, "readwrite");
      const s = t.objectStore(store);
      let value;
      for (const [key, incoming] of entries) s.get(key).onsuccess = (event) => {
        try {
          const current = event.target.result;
          value = change(current, incoming);
          if (value !== current) s.put(value, key);
        } catch (error) { reject(error); t.abort(); }
      };
      t.oncomplete = () => resolve(value);
      t.onabort = () => reject(t.error || new Error("Không lưu được tiến độ."));
    });
    return {
      kind: "indexeddb", all,
      updateMany,
      putMany: (store, entries) => write(store, (s) => { for (const [k, v] of entries) s.put(v, k); }),
      del: (store, key) => write(store, (s) => s.delete(key)),
      clear: (store) => write(store, (s) => s.clear()),
    };
  }
  function lsBackend() {
    const key = (store) => `${NAME}:${store}`;
    const load = (store) => { try { return new Map(Object.entries(JSON.parse(localStorage.getItem(key(store)) || "{}"))); } catch (e) { return new Map(); } };
    const cache = {}; for (const s of STORES) cache[s] = load(s);
    const save = (store) => { localStorage.setItem(key(store), JSON.stringify(Object.fromEntries(cache[store]))); };
    return {
      kind: "localstorage",
      updateMany: async (store, entries, change) => {
        cache[store] = load(store);
        let value;
        for (const [k, incoming] of entries) {
          value = change(cache[store].get(k), incoming);
          cache[store].set(k, value);
        }
        save(store);
        return value;
      },
      all: async (store) => load(store),
      putMany: async (store, entries) => { cache[store] = load(store); for (const [k, v] of entries) cache[store].set(k, v); save(store); },
      del: async (store, k) => { cache[store] = load(store); cache[store].delete(k); save(store); },
      clear: async (store) => { cache[store].clear(); save(store); },
    };
  }
  // A slow IndexedDB must never swap in an empty localStorage store (progress looked "lost").
  // Wait for IndexedDB; use localStorage only if it is missing, fails, or stays silent for a long time.
  const IDB_GIVE_UP_MS = 30000;
  function openBackend() {
    return new Promise((resolve, reject) => {
      let done = false;
      const fallback = () => { if (done) return; done = true; try { resolve(lsBackend()); } catch (e) { reject(e); } };
      const timer = setTimeout(fallback, IDB_GIVE_UP_MS);
      try {
        if (typeof indexedDB === "undefined" || !indexedDB) throw new Error("IndexedDB unavailable");
        const req = indexedDB.open(NAME, VERSION);
        req.onupgradeneeded = () => { for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
        req.onsuccess = () => {
          const db = req.result;
          if (done) { try { db.close(); } catch (e) {} return; }
          done = true; clearTimeout(timer);
          db.onversionchange = () => { try { db.close(); } catch (e) {} };
          resolve(idbBackend(db));
        };
        req.onerror = () => { clearTimeout(timer); fallback(); };
      } catch (e) { clearTimeout(timer); fallback(); }
    });
  }
  // Progress written to localStorage during an earlier fallback session is merged back into IndexedDB,
  // then kept under one backup key (never deleted) so nothing studied in that session is lost.
  const FALLBACK_BACKUP_KEY = `${NAME}:fallback-backup`;
  async function rescueFallbackProgress(b) {
    let ls;
    try { ls = typeof localStorage !== "undefined" ? localStorage : null; } catch (e) { ls = null; }
    if (!ls) return;
    const data = { app: NAME, version: 1 };
    const raw = {};
    let found = false;
    for (const s of STORES) {
      const text = ls.getItem(`${NAME}:${s}`);
      if (text === null) continue;
      raw[s] = text;
      try {
        const obj = JSON.parse(text);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          data[s] = obj;
          if (Object.keys(obj).length) found = true;
        }
      } catch (e) {}
    }
    if (!Object.keys(raw).length) return;
    if (found) {
      try { await importInto(b, data, "merge"); } catch (e) { console.warn("Could not merge fallback progress:", e); return; }
    }
    let previous = [];
    try { const p = JSON.parse(ls.getItem(FALLBACK_BACKUP_KEY) || "[]"); if (Array.isArray(p)) previous = p; } catch (e) {}
    const entry = { savedAt: new Date().toISOString(), stores: raw };
    for (const s of Object.keys(raw)) ls.removeItem(`${NAME}:${s}`);
    try {
      ls.setItem(FALLBACK_BACKUP_KEY, JSON.stringify(previous.concat(found ? [entry] : []).slice(-3)));
    } catch (e) {
      // No room for the backup copy: put the originals back (already merged; merging again is harmless for SRS and stats).
      for (const [s, text] of Object.entries(raw)) { try { ls.setItem(`${NAME}:${s}`, text); } catch (err) {} }
    }
  }
  function backend() {
    if (backendP) return backendP;
    backendP = openBackend().then(async (b) => {
      if (b.kind === "indexeddb") {
        try { await rescueFallbackProgress(b); } catch (e) { console.warn("Fallback rescue failed:", e); }
      }
      return b;
    });
    return backendP;
  }
  const all = async (store) => (await backend()).all(store);
  const put = async (store, key, val) => (await backend()).putMany(store, [[key, val]]);
  const putMany = async (store, entries) => (await backend()).putMany(store, entries);
  const del = async (store, key) => (await backend()).del(store, key);
  const kind = async () => (await backend()).kind;
  const get = async (store, key) => (await all(store)).get(key);
  const update = async (store, key, change) => (await backend()).updateMany(store, [[key]], change);

  const COUNTERS = ["reviews", "again", "newCards"];
  const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const maxCounters = (a, b) => Object.fromEntries(COUNTERS.map((key) => [key, Math.max(count(a?.[key]), count(b?.[key]))]));
  const statsBase = (row) => row?.byDevice ? row.base : row;
  function newerCard(current, incoming) {
    if (!current || (incoming.last || 0) > (current.last || 0)) return incoming;
    if ((incoming.last || 0) === (current.last || 0) && (incoming.reps || 0) > (current.reps || 0)) return incoming;
    return current;
  }
  function mergeStats(a, b) {
    const base = maxCounters(statsBase(a), statsBase(b));
    if (!a?.byDevice && !b?.byDevice) return base;
    const byDevice = {};
    for (const row of [a, b]) for (const [id, counts] of Object.entries(row?.byDevice || {})) {
      if (/^[0-9a-f-]{36}$/i.test(id)) byDevice[id] = maxCounters(byDevice[id], counts);
    }
    const totals = { ...base };
    for (const counts of Object.values(byDevice)) for (const key of COUNTERS) totals[key] += counts[key] || 0;
    return { ...totals, base, byDevice };
  }

  const deviceId = () => update("kv", "syncDeviceId", (id) => id || crypto.randomUUID());
  async function incrementStats(day, delta) {
    const id = await deviceId();
    return update("stats", day, (row) => {
      const previous = row?.byDevice?.[id] || {};
      const counts = Object.fromEntries(COUNTERS.map((key) => [key, count(previous[key]) + count(delta[key])]));
      return mergeStats(row, { base: statsBase(row), byDevice: { [id]: counts } });
    });
  }

  // Sync secrets and device-local sync preferences stay on this device only: never in backups, Gist content or progress codes.
  const SECRET_KEYS = ["syncToken", "syncGistId", "lastSyncTime", "autoSync"];
  // kv entries that stay on this device: never exported, synced, or wiped by a restore (private, copyrighted test packs)
  const LOCAL_KV = ["mockTests", "syncDeviceId", "tocfl_daily_set"];
  function publicSettings(s) { const c = JSON.parse(JSON.stringify(s || {})); for (const k of SECRET_KEYS) delete c[k]; return c; }
  async function exportAll() {
    const out = { app: "so-hoc-tieng-hoa", version: 1, exportedAt: new Date().toISOString() };
    for (const s of STORES) out[s] = Object.fromEntries(await all(s));
    if (out.kv && out.kv.settings) out.kv.settings = publicSettings(out.kv.settings);
    if (out.kv) for (const k of LOCAL_KV) delete out.kv[k];
    return out;
  }
  // mode "replace": wipe then load; "merge": keep the newer state per card
  function validateBackup(data) {
    if (!data || data.app !== "so-hoc-tieng-hoa") throw new Error("File này không phải bản sao lưu của Sổ học tiếng Hoa.");
    for (const store of STORES) {
      const value = data[store];
      if (value === undefined) continue;
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Bản sao lưu có dữ liệu không hợp lệ.");
      if ((store === "stats" || store === "srs") && Object.values(value).some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
        throw new Error("Bản sao lưu có dữ liệu tiến độ không hợp lệ.");
      }
    }
  }
  function mergeSettingsRecord(c, v) {
    const isPlainObj = (o) => Boolean(o && typeof o === "object" && !Array.isArray(o));
    const cur = isPlainObj(c) ? c : {};
    const inc = isPlainObj(v) ? v : {};
    const merged = Object.assign({}, cur, inc);
    const posNum = (x) => (typeof x === "number" && Number.isFinite(x) && x > 0) ? x : (x === true ? 1 : 0);
    const localPrefsTs = posNum(cur.prefsUpdatedAt), remotePrefsTs = posNum(inc.prefsUpdatedAt);
    const hasPrefsTs = localPrefsTs > 0 || remotePrefsTs > 0;
    const remotePrefsWin = remotePrefsTs > localPrefsTs;
    if (hasPrefsTs) {
      const winPrefs = remotePrefsWin ? inc : cur;
      const losePrefs = remotePrefsWin ? cur : inc;
      for (const pk of ["bands", "decks", "extra"]) {
        if (isPlainObj(winPrefs[pk])) merged[pk] = Object.assign({}, winPrefs[pk]);
        else if (isPlainObj(losePrefs[pk])) merged[pk] = Object.assign({}, losePrefs[pk]);
      }
      for (const sk of ["ruby", "gradeAll"]) {
        if (winPrefs[sk] !== undefined) merged[sk] = winPrefs[sk];
        else if (losePrefs[sk] !== undefined) merged[sk] = losePrefs[sk];
      }
      merged.prefsUpdatedAt = Math.max(localPrefsTs, remotePrefsTs);
    } else {
      if (cur.bands || inc.bands) merged.bands = Object.assign({}, isPlainObj(cur.bands) ? cur.bands : {}, isPlainObj(inc.bands) ? inc.bands : {});
      if (cur.decks || inc.decks) merged.decks = Object.assign({}, isPlainObj(cur.decks) ? cur.decks : {}, isPlainObj(inc.decks) ? inc.decks : {});
      if (cur.extra || inc.extra) merged.extra = Object.assign({}, isPlainObj(cur.extra) ? cur.extra : {}, isPlainObj(inc.extra) ? inc.extra : {});
      delete merged.prefsUpdatedAt;
    }
    const validGoal = (x) => typeof x === "number" && Number.isFinite(x) && x >= 1;
    const localGoalsTs = posNum(cur.goalsUpdatedAt), remoteGoalsTs = posNum(inc.goalsUpdatedAt);
    // Strictly newer remote wins; ties (including both 0 / legacy snapshots) preserve local values.
    const remoteGoalsWin = remoteGoalsTs > localGoalsTs;
    for (const gk of ["newPerDay", "reviewPerDay", "grammarPerDay", "dictPerDay", "writePerDay", "trapsPerDay", "listenPerDay", "examPerDay"]) {
      const first = remoteGoalsWin ? inc[gk] : cur[gk];
      const second = remoteGoalsWin ? cur[gk] : inc[gk];
      if (validGoal(first)) merged[gk] = first;
      else if (validGoal(second)) merged[gk] = second;
      else delete merged[gk];
    }
    if (Math.max(localGoalsTs, remoteGoalsTs) > 0) merged.goalsUpdatedAt = Math.max(localGoalsTs, remoteGoalsTs);
    else delete merged.goalsUpdatedAt;
    const safeKey = (k) => typeof k === "string" && k.length > 0 && k !== "__proto__" && k !== "constructor" && k !== "prototype";
    const mergeDoneWithTombstones = (doneA, remA, doneB, remB) => {
      const dA = isPlainObj(doneA) ? doneA : {}, rA = isPlainObj(remA) ? remA : {};
      const dB = isPlainObj(doneB) ? doneB : {}, rB = isPlainObj(remB) ? remB : {};
      const done = {}, removed = {};
      const ids = new Set([...Object.keys(dA), ...Object.keys(rA), ...Object.keys(dB), ...Object.keys(rB)]);
      for (const id of ids) {
        if (!safeKey(id)) continue;
        const bestDone = Math.max(posNum(dA[id]), posNum(dB[id]));
        const bestRem = Math.max(posNum(rA[id]), posNum(rB[id]));
        if (bestDone > 0 && bestDone >= bestRem) done[id] = bestDone;
        else if (bestRem > 0) removed[id] = bestRem;
      }
      return { done, removed };
    };
    if (cur.grammarDone || inc.grammarDone || cur.grammarDoneRemoved || inc.grammarDoneRemoved) {   // grammar completion: LWW merge with removal tombstones
      const res = mergeDoneWithTombstones(cur.grammarDone, cur.grammarDoneRemoved, inc.grammarDone, inc.grammarDoneRemoved);
      merged.grammarDone = res.done;
      merged.grammarDoneRemoved = res.removed;
    }
    if (cur.grammarSentences || inc.grammarSentences || cur.grammarSentencesRemoved || inc.grammarSentencesRemoved) {
      const sA = isPlainObj(cur.grammarSentences) ? cur.grammarSentences : {};
      const sB = isPlainObj(inc.grammarSentences) ? inc.grammarSentences : {};
      const rA = isPlainObj(cur.grammarSentencesRemoved) ? cur.grammarSentencesRemoved : {};
      const rB = isPlainObj(inc.grammarSentencesRemoved) ? inc.grammarSentencesRemoved : {};
      const remPairs = [];
      for (const sid of new Set([...Object.keys(rA), ...Object.keys(rB)])) {
        if (!safeKey(sid)) continue;
        const ts = Math.max(posNum(rA[sid]), posNum(rB[sid]));
        if (ts > 0) remPairs.push([sid, ts]);
      }
      remPairs.sort((a, b) => b[1] - a[1]);
      const rem = {};
      for (const [sid, ts] of remPairs.slice(0, 500)) rem[sid] = ts;
      const nextSent = {};
      for (const gid of new Set([...Object.keys(sA), ...Object.keys(sB)])) {
        if (!safeKey(gid)) continue;
        const byId = new Map();
        for (const src of [sA[gid], sB[gid]]) {
          if (!Array.isArray(src)) continue;
          for (const row of src) {
            if (!row || typeof row !== "object" || !safeKey(row.id)) continue;
            const zh = String(row.zh || "").trim().slice(0, 240);
            if (!zh) continue;
            const at = posNum(row.at) || 1;
            const prev = byId.get(row.id);
            if (!prev || at >= prev.at) {
              byId.set(row.id, {
                id: row.id,
                zh,
                py: String(row.py || "").trim().slice(0, 500),
                vn: String(row.vn || "").trim().slice(0, 240),
                at
              });
            }
          }
        }
        const alive = [...byId.values()]
          .filter((row) => !(rem[row.id] && rem[row.id] >= row.at))
          .sort((a, b) => b.at - a.at)
          .slice(0, 20);
        if (alive.length) nextSent[gid] = alive;
      }
      merged.grammarSentences = nextSent;
      merged.grammarSentencesRemoved = rem;
    }
    if (cur.dictation || inc.dictation) {   // dictation progress: commutative lattice for doneMap ("ok" > "miss" > "skip"), furthest position & LWW completed topics per lesson
      const a = isPlainObj(cur.dictation) ? cur.dictation : {}, b2 = isPlainObj(inc.dictation) ? inc.dictation : {};
      const dm = {}, pos = Object.assign({}, isPlainObj(a.pos) ? a.pos : {}, isPlainObj(b2.pos) ? b2.pos : {});
      const statusRank = (st) => (st === "ok" ? 3 : st === "miss" ? 2 : st ? 1 : 0);
      for (const id of new Set([...Object.keys(isPlainObj(a.doneMap) ? a.doneMap : {}), ...Object.keys(isPlainObj(b2.doneMap) ? b2.doneMap : {})])) {
        const x = (isPlainObj(a.doneMap) && isPlainObj(a.doneMap[id])) ? a.doneMap[id] : {};
        const y = (isPlainObj(b2.doneMap) && isPlainObj(b2.doneMap[id])) ? b2.doneMap[id] : {};
        dm[id] = {};
        for (const i of new Set([...Object.keys(x), ...Object.keys(y)])) {
          dm[id][i] = statusRank(x[i]) >= statusRank(y[i]) ? x[i] : y[i];
        }
      }
      if (isPlainObj(a.pos)) for (const id of Object.keys(a.pos)) pos[id] = Math.max(a.pos[id] || 0, (isPlainObj(b2.pos) ? b2.pos[id] : 0) || 0);
      const localDictTs = posNum(a.prefsUpdatedAt);
      const remoteDictTs = posNum(b2.prefsUpdatedAt);
      const nextDict = Object.assign({}, a, b2, { doneMap: dm, pos });
      if (localDictTs > 0 && localDictTs >= remoteDictTs) {
        if (a.last !== undefined) nextDict.last = a.last;
        if (a.speed !== undefined) nextDict.speed = a.speed;
      }
      const bestDictTs = Math.max(localDictTs, remoteDictTs);
      if (bestDictTs > 0) nextDict.prefsUpdatedAt = bestDictTs;
      else delete nextDict.prefsUpdatedAt;
      if (a.completed || b2.completed || a.completedRemoved || b2.completedRemoved) {
        const res = mergeDoneWithTombstones(a.completed, a.completedRemoved, b2.completed, b2.completedRemoved);
        nextDict.completed = res.done;
        nextDict.completedRemoved = res.removed;
      }
      merged.dictation = nextDict;
    }
    const mergeMaxMap = (mA, mB, cap) => {
      const aObj = isPlainObj(mA) ? mA : {}, bObj = isPlainObj(mB) ? mB : {};
      const out = {};
      for (const id of new Set([...Object.keys(aObj), ...Object.keys(bObj)])) {
        if (!safeKey(id)) continue;
        const v = Math.max(posNum(aObj[id]), posNum(bObj[id]));
        if (v > 0) out[id] = cap ? Math.min(cap, Math.round(v)) : Math.round(v);
      }
      return out;
    };
    if (cur.reading || inc.reading) {
      const rA = isPlainObj(cur.reading) ? cur.reading : {};
      const rB = isPlainObj(inc.reading) ? inc.reading : {};
      const nextRead = {};
      if (rA.completed || rB.completed || rA.completedRemoved || rB.completedRemoved) {
        const res = mergeDoneWithTombstones(rA.completed, rA.completedRemoved, rB.completed, rB.completedRemoved);
        nextRead.completed = res.done;
        nextRead.completedRemoved = res.removed;
      }
      if (rA.bestCpm || rB.bestCpm) nextRead.bestCpm = mergeMaxMap(rA.bestCpm, rB.bestCpm, 2000);
      if (rA.quizBest || rB.quizBest) nextRead.quizBest = mergeMaxMap(rA.quizBest, rB.quizBest, 100);
      merged.reading = nextRead;
    }
    if (cur.speaking || inc.speaking) {
      const spA = isPlainObj(cur.speaking) ? cur.speaking : {};
      const spB = isPlainObj(inc.speaking) ? inc.speaking : {};
      const nextSpeak = {};
      if (spA.completed || spB.completed || spA.completedRemoved || spB.completedRemoved) {
        const res = mergeDoneWithTombstones(spA.completed, spA.completedRemoved, spB.completed, spB.completedRemoved);
        nextSpeak.completed = res.done;
        nextSpeak.completedRemoved = res.removed;
      }
      if (spA.drillBest || spB.drillBest) nextSpeak.drillBest = mergeMaxMap(spA.drillBest, spB.drillBest, 100);
      const swaps = Math.max(posNum(spA.swapsCount), posNum(spB.swapsCount));
      if (swaps > 0) nextSpeak.swapsCount = Math.min(100000, Math.round(swaps));
      merged.speaking = nextSpeak;
    }
    if (cur.writing || inc.writing) {
      const wA = isPlainObj(cur.writing) ? cur.writing : {};
      const wB = isPlainObj(inc.writing) ? inc.writing : {};
      const nextWrite = {};
      if (wA.completed || wB.completed || wA.completedRemoved || wB.completedRemoved) {
        const res = mergeDoneWithTombstones(wA.completed, wA.completedRemoved, wB.completed, wB.completedRemoved);
        nextWrite.completed = res.done;
        nextWrite.completedRemoved = res.removed;
      }
      if (wA.drillBest || wB.drillBest) nextWrite.drillBest = mergeMaxMap(wA.drillBest, wB.drillBest, 100);
      if (wA.charStats || wB.charStats) {
        const csA = isPlainObj(wA.charStats) ? wA.charStats : {};
        const csB = isPlainObj(wB.charStats) ? wB.charStats : {};
        const rows = [];
        for (const ch of new Set([...Object.keys(csA), ...Object.keys(csB)])) {
          if (!safeKey(ch) || [...ch].length !== 1 || !/\p{Script=Han}/u.test(ch)) continue;
          const a = isPlainObj(csA[ch]) ? csA[ch] : {};
          const b = isPlainObj(csB[ch]) ? csB[ch] : {};
          const ok = Math.min(10000, Math.max(count(a.ok), count(b.ok)));
          const miss = Math.min(10000, Math.max(count(a.miss), count(b.miss)));
          const blindOk = Math.min(10000, Math.max(count(a.blindOk), count(b.blindOk)));
          const last = Math.max(posNum(a.last), posNum(b.last));
          const hasLastOk = a.lastOk !== undefined || b.lastOk !== undefined;
          const okTsOf = (x) => posNum(x.lastOk) || (count(x.ok) > 0 && x.lastOk === undefined ? posNum(x.last) : 0);
          const lastOk = hasLastOk ? Math.max(okTsOf(a), okTsOf(b)) : 0;
          const rec = { ok, miss, blindOk, last };
          if (hasLastOk) rec.lastOk = lastOk;
          if (ok + miss + blindOk > 0) rows.push([ch, rec]);
        }
        rows.sort((x, y) => y[1].last - x[1].last);
        const nextCs = {};
        for (const [ch, st] of rows.slice(0, 600)) nextCs[ch] = st;
        nextWrite.charStats = nextCs;
      }
      if (wA.drafts || wB.drafts || wA.draftsRemoved || wB.draftsRemoved) {
        const dA = isPlainObj(wA.drafts) ? wA.drafts : {};
        const dB = isPlainObj(wB.drafts) ? wB.drafts : {};
        const rA = isPlainObj(wA.draftsRemoved) ? wA.draftsRemoved : {};
        const rB = isPlainObj(wB.draftsRemoved) ? wB.draftsRemoved : {};
        const remPairs = [];
        for (const id of new Set([...Object.keys(rA), ...Object.keys(rB)])) {
          if (!safeKey(id)) continue;
          const ts = Math.max(posNum(rA[id]), posNum(rB[id]));
          if (ts > 0) remPairs.push([id, ts]);
        }
        remPairs.sort((x, y) => y[1] - x[1]);
        const rem = {};
        for (const [id, ts] of remPairs.slice(0, 100)) rem[id] = ts;
        const alive = [];
        for (const id of new Set([...Object.keys(dA), ...Object.keys(dB)])) {
          if (!safeKey(id)) continue;
          const picks = [dA[id], dB[id]].filter((x) => isPlainObj(x));
          let best = null;
          for (const row of picks) {
            const text = typeof row.text === "string" ? row.text.slice(0, 1500) : "";
            const selfScore = Math.min(5, Math.max(0, Math.round(posNum(row.selfScore))));
            const hanCount = Math.min(5000, Math.max(0, Math.round(posNum(row.hanCount))));
            const at = posNum(row.at) || 1;
            if (!text.trim() && selfScore === 0) continue;
            const wins =
              !best ||
              at > best.at ||
              (at === best.at && (text.length > best.text.length || (text.length === best.text.length && (text > best.text || (text === best.text && selfScore > best.selfScore)))));
            if (wins) best = { text, selfScore, hanCount, at };
          }
          if (best) {
            if (rem[id] && rem[id] >= best.at) continue;
            if (rem[id] && best.at > rem[id]) delete rem[id];
            alive.push([id, best]);
          }
        }
        alive.sort((x, y) => y[1].at - x[1].at);
        const nextDrafts = {};
        for (const [id, d] of alive.slice(0, 30)) nextDrafts[id] = d;
        nextWrite.drafts = nextDrafts;
        nextWrite.draftsRemoved = rem;
      }
      merged.writing = nextWrite;
    }
    const mergeCappedMaxMap = (mA, mB, valCap, keyCap) => {
      const mergedMap = mergeMaxMap(mA, mB, valCap);
      const pairs = Object.entries(mergedMap);
      if (!keyCap || pairs.length <= keyCap) return mergedMap;
      pairs.sort((x, y) => (y[1] - x[1]) || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
      const out = {};
      for (const [k, v] of pairs.slice(0, keyCap)) out[k] = v;
      return out;
    };
    const mergeDailyCountMap = (mA, mB, valCap = 10000, maxDays = 60) => {
      const aObj = isPlainObj(mA) ? mA : {}, bObj = isPlainObj(mB) ? mB : {};
      const rows = [];
      for (const dk of new Set([...Object.keys(aObj), ...Object.keys(bObj)])) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) continue;
        const v = Math.min(valCap, Math.max(count(aObj[dk]), count(bObj[dk])));
        if (v > 0) rows.push([dk, v]);
      }
      rows.sort((x, y) => (x[0] < y[0] ? 1 : x[0] > y[0] ? -1 : 0));
      const out = {};
      for (const [dk, v] of rows.slice(0, maxDays)) out[dk] = v;
      return out;
    };
    if (cur.mistakes || inc.mistakes) {   // Sổ lỗi sai (js/mistakes.js mergeBooks): per key the record with the latest activity wins
      const mA = isPlainObj(cur.mistakes) ? cur.mistakes : {}, mB = isPlainObj(inc.mistakes) ? inc.mistakes : {};
      const keyOk = (k) => /^[ewgh]:[A-Za-z0-9_:\-]{1,120}$/.test(k);
      const cleanM = (r) => {
        if (!isPlainObj(r)) return null;
        const o = { w: posNum(r.w), o: posNum(r.o), s: Math.max(0, Math.min(2, Math.round(posNum(r.s)))), n: Math.max(0, Math.min(999, Math.round(posNum(r.n)))), x: posNum(r.x) };
        return o.w || o.o || o.x ? o : null;
      };
      const last = (r) => Math.max(r.w, r.o, r.x);
      const rows = [];
      for (const k of new Set([...Object.keys(mA), ...Object.keys(mB)])) {
        if (!keyOk(k)) continue;
        const ra = cleanM(mA[k]), rb = cleanM(mB[k]);
        const win = !ra ? rb : !rb ? ra : (last(rb) > last(ra) || (last(rb) === last(ra) && rb.n > ra.n) ? rb : ra);
        if (win && !(win.x && Date.now() - win.x > 60 * 86400000)) rows.push([k, win]);
      }
      rows.sort((a, b) => ((a[1].x ? 1 : 0) - (b[1].x ? 1 : 0)) || (last(b[1]) - last(a[1])));
      const nextM = {};
      for (const [k, r] of rows.slice(0, 800)) nextM[k] = r;
      merged.mistakes = nextM;
    }
    if (cur.examPlan || inc.examPlan) {   // exam roadmap settings: newer updatedAt wins as a whole record
      const clean = (p) => {
        if (!isPlainObj(p)) return null;
        const out = { updatedAt: posNum(p.updatedAt) };
        if (typeof p.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.date)) out.date = p.date;
        if (p.target === "B1" || p.target === "B2") out.target = p.target;
        if (typeof p.registered === "boolean") out.registered = p.registered;
        return out;
      };
      const pA = clean(cur.examPlan), pB = clean(inc.examPlan);
      const win = !pA ? pB : !pB ? pA : (pB.updatedAt > pA.updatedAt ? pB : pA);
      if (win) merged.examPlan = win; else delete merged.examPlan;
    }
    if (cur.traps || inc.traps) {
      const tA = isPlainObj(cur.traps) ? cur.traps : {};
      const tB = isPlainObj(inc.traps) ? inc.traps : {};
      const nextTraps = {};
      if (tA.confusableOk || tB.confusableOk) nextTraps.confusableOk = mergeCappedMaxMap(tA.confusableOk, tB.confusableOk, 10000, 300);
      if (tA.grammarErrOk || tB.grammarErrOk) nextTraps.grammarErrOk = mergeCappedMaxMap(tA.grammarErrOk, tB.grammarErrOk, 10000, 200);
      if (tA.hanziOk || tB.hanziOk) nextTraps.hanziOk = mergeCappedMaxMap(tA.hanziOk, tB.hanziOk, 10000, 150);
      if (tA.dailyDone || tB.dailyDone) nextTraps.dailyDone = mergeDailyCountMap(tA.dailyDone, tB.dailyDone, 10000, 60);
      if (tA.done || tB.done) {   // questions already answered ("w:"/"g:"/"h:" + id -> first-done timestamp, newest kept)
        const dA = isPlainObj(tA.done) ? tA.done : {}, dB = isPlainObj(tB.done) ? tB.done : {};
        const rows = [];
        for (const k of new Set([...Object.keys(dA), ...Object.keys(dB)])) {
          if (!/^[wgh]:[A-Za-z0-9_\-]{1,100}$/.test(k)) continue;
          const v = Math.max(posNum(dA[k]), posNum(dB[k]));
          if (v > 0) rows.push([k, Math.round(v)]);
        }
        rows.sort((x, y) => (y[1] - x[1]) || (x[0] < y[0] ? -1 : 1));
        const nextDone = {};
        for (const [k, v] of rows.slice(0, 1000)) nextDone[k] = v;
        nextTraps.done = nextDone;
      }
      const bestStreak = Math.min(10000, Math.max(count(tA.bestStreak), count(tB.bestStreak)));
      const totalOk = Math.min(1000000, Math.max(count(tA.totalOk), count(tB.totalOk)));
      const totalAttempts = Math.min(1000000, Math.max(count(tA.totalAttempts), count(tB.totalAttempts), totalOk));
      if (bestStreak > 0) nextTraps.bestStreak = bestStreak;
      if (totalOk > 0) nextTraps.totalOk = totalOk;
      if (totalAttempts > 0) nextTraps.totalAttempts = totalAttempts;
      merged.traps = nextTraps;
    }
    if (cur.listening || inc.listening) {
      const lA = isPlainObj(cur.listening) ? cur.listening : {};
      const lB = isPlainObj(inc.listening) ? inc.listening : {};
      const nextListen = {};
      if (lA.completed || lB.completed || lA.completedRemoved || lB.completedRemoved) {
        const res = mergeDoneWithTombstones(lA.completed, lA.completedRemoved, lB.completed, lB.completedRemoved);
        nextListen.completed = res.done;
        nextListen.completedRemoved = res.removed;
      }
      if (lA.quizBest || lB.quizBest) nextListen.quizBest = mergeCappedMaxMap(lA.quizBest, lB.quizBest, 100, 100);
      if (lA.dailyTone || lB.dailyTone) nextListen.dailyTone = mergeDailyCountMap(lA.dailyTone, lB.dailyTone, 10000, 60);
      if (lA.toneStats || lB.toneStats) {
        const tsA = isPlainObj(lA.toneStats) ? lA.toneStats : {};
        const tsB = isPlainObj(lB.toneStats) ? lB.toneStats : {};
        const nextTs = {};
        for (const k of ["tone23Ok", "tone23Miss", "aspOk", "aspMiss", "retroOk", "retroMiss", "pairOk", "pairMiss"]) {
          const v = Math.min(100000, Math.max(count(tsA[k]), count(tsB[k])));
          if (v > 0) nextTs[k] = v;
        }
        nextListen.toneStats = nextTs;
      }
      merged.listening = nextListen;
    }
    if (cur.examAnalytics || inc.examAnalytics) {
      const eA = isPlainObj(cur.examAnalytics) ? cur.examAnalytics : {};
      const eB = isPlainObj(inc.examAnalytics) ? inc.examAnalytics : {};
      const nextEx = {};
      if (eA.dailyDone || eB.dailyDone) nextEx.dailyDone = mergeDailyCountMap(eA.dailyDone, eB.dailyDone, 1000, 60);
      const pA = isPlainObj(eA.parts) ? eA.parts : {};
      const pB = isPlainObj(eB.parts) ? eB.parts : {};
      const nextParts = {};
      for (const pk of ["listen_dialogue", "listen_passage", "read_cloze", "read_comp"]) {
        const aP = isPlainObj(pA[pk]) ? pA[pk] : {};
        const bP = isPlainObj(pB[pk]) ? pB[pk] : {};
        const ok = Math.min(100000, Math.max(count(aP.ok), count(bP.ok)));
        const total = Math.min(100000, Math.max(count(aP.total), count(bP.total), ok));
        if (total > 0) nextParts[pk] = { ok, total };
      }
      if (Object.keys(nextParts).length) nextEx.parts = nextParts;
      const attemptsCount = Math.min(10000, Math.max(count(eA.attemptsCount), count(eB.attemptsCount)));
      if (attemptsCount > 0) nextEx.attemptsCount = attemptsCount;
      const aAt = posNum(eA.lastAt), bAt = posNum(eB.lastAt);
      const lastAt = Math.max(aAt, bAt);
      if (lastAt > 0) nextEx.lastAt = lastAt;
      const cleanWords = (arr) => Array.isArray(arr)
        ? [...new Set(arr.filter((w) => typeof w === "string" && w.trim().length > 0 && w.length <= 12).map((w) => w.trim()))].slice(0, 30)
        : [];
      const wA = cleanWords(eA.lastWeakWords);
      const wB = cleanWords(eB.lastWeakWords);
      let pickedWords = [];
      if (aAt > bAt) pickedWords = wA.length ? wA : wB;
      else if (bAt > aAt) pickedWords = wB.length ? wB : wA;
      else {
        const sA = wA.join("\0"), sB = wB.join("\0");
        pickedWords = wA.length !== wB.length ? (wA.length > wB.length ? wA : wB) : (sA >= sB ? wA : wB);
      }
      if (pickedWords.length) nextEx.lastWeakWords = pickedWords;
      merged.examAnalytics = nextEx;
    }
    if (cur.inboxRemoved || inc.inboxRemoved) {
      const rA = isPlainObj(cur.inboxRemoved) ? cur.inboxRemoved : {};
      const rB = isPlainObj(inc.inboxRemoved) ? inc.inboxRemoved : {};
      const pairs = [];
      for (const id of new Set([...Object.keys(rA), ...Object.keys(rB)])) {
        if (!safeKey(id)) continue;
        const ts = Math.max(posNum(rA[id]), posNum(rB[id]));
        if (ts > 0) pairs.push([id, Math.round(ts)]);
      }
      pairs.sort((x, y) => (y[1] - x[1]) || (x[0] < y[0] ? -1 : 1));
      const nextRem = {};
      for (const [id, ts] of pairs.slice(0, 500)) nextRem[id] = ts;
      merged.inboxRemoved = nextRem;
    }
    return merged;
  }
  function mergeKvValue(key, cur, inc) {
    const isPlainObj = (o) => Boolean(o && typeof o === "object" && !Array.isArray(o));
    const posNum = (x) => (typeof x === "number" && Number.isFinite(x) && x > 0) ? x : 0;
    if (key === "tocfl_history") {
      const listA = Array.isArray(cur) ? cur : [];
      const listB = Array.isArray(inc) ? inc : [];
      const byKey = new Map();
      const rowKey = (r) => r.id || `${r.testId || ""}|${r.at || r.date || ""}|${r.score ?? ""}|${r.total ?? ""}`;
      for (const row of [...listA, ...listB]) {
        if (!isPlainObj(row)) continue;
        const rk = rowKey(row);
        const prev = byKey.get(rk);
        if (!prev || posNum(row.at) > posNum(prev.at) || (posNum(row.at) === posNum(prev.at) && Object.keys(row).length > Object.keys(prev).length)) {
          byKey.set(rk, row);
        }
      }
      return [...byKey.values()]
        .sort((a, b) => (posNum(b.at) - posNum(a.at)) || String(b.date || "").localeCompare(String(a.date || "")))
        .slice(0, 200);
    }
    if (key === "tocfl_daily_seen") {
      const a = isPlainObj(cur) ? cur : {};
      const b = isPlainObj(inc) ? inc : {};
      const pairs = [];
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!k || k === "__proto__" || k === "constructor" || k === "prototype") continue;
        const vA = typeof a[k] === "string" ? a[k] : "";
        const vB = typeof b[k] === "string" ? b[k] : "";
        const win = vB > vA ? vB : vA;
        if (win) pairs.push([k, win]);
      }
      pairs.sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : x[0].localeCompare(y[0])));
      return Object.fromEntries(pairs.slice(0, 2000));
    }
    if (key === "packs") {
      const listA = Array.isArray(cur) ? cur : [];
      const listB = Array.isArray(inc) ? inc : [];
      const byId = new Map();
      for (const p of [...listA, ...listB]) {
        if (!isPlainObj(p)) continue;
        const pid = String(p.id || p.name || "");
        if (!pid) continue;
        const prev = byId.get(pid);
        const pTs = posNum(p.updatedAt) || posNum(p.at);
        const prevTs = prev ? (posNum(prev.updatedAt) || posNum(prev.at)) : -1;
        if (!prev || pTs > prevTs) byId.set(pid, p);
      }
      return [...byId.values()];
    }
    if (key.startsWith("vi_")) {
      const cOk = isPlainObj(cur), iOk = isPlainObj(inc);
      if (!cOk && !iOk) return cur;
      if (!cOk) return Object.assign({}, inc);
      if (!iOk) return cur;
      const cTs = posNum(cur.updatedAt), iTs = posNum(inc.updatedAt);
      if (iTs > cTs) return Object.assign({}, cur, inc);
      if (cTs > iTs) return Object.assign({}, inc, cur);
      const cVn = String(cur.vn || ""), iVn = String(inc.vn || "");
      return (iVn.length > cVn.length || (iVn.length === cVn.length && iVn > cVn))
        ? Object.assign({}, cur, inc)
        : Object.assign({}, inc, cur);
    }
    return cur !== undefined ? cur : inc;
  }
  function mergeInboxRecord(cur, inc) {
    const isPlainObj = (o) => Boolean(o && typeof o === "object" && !Array.isArray(o));
    const c = isPlainObj(cur) ? cur : {};
    const v = isPlainObj(inc) ? inc : {};
    const posNum = (x) => (typeof x === "number" && Number.isFinite(x) && x > 0) ? x : 0;
    const cTs = posNum(c.updatedAt) || posNum(c.at);
    const vTs = posNum(v.updatedAt) || posNum(v.at);
    if (vTs > cTs) return Object.assign({}, c, v);
    if (cTs > vTs) return Object.assign({}, v, c);
    const cNote = String(c.note || ""), vNote = String(v.note || "");
    return vNote.length > cNote.length ? Object.assign({}, c, v) : Object.assign({}, v, c);
  }
  async function importAll(data, mode) {
    return importInto(await backend(), data, mode);
  }
  async function importInto(b, data, mode) {
    validateBackup(data);
    const localKv = await b.all("kv"); const localSettings = localKv.get("settings") || {};
    const keepSecrets = (v, secSrc = localSettings) => { const c = Object.assign({}, v); for (const k of SECRET_KEYS) { delete c[k]; if (secSrc && secSrc[k] !== undefined) c[k] = secSrc[k]; } return c; };
    const hasSecrets = SECRET_KEYS.some((k) => localSettings && localSettings[k] !== undefined);
    if (data.kv && data.kv.settings) {
      data = Object.assign({}, data, { kv: Object.assign({}, data.kv, { settings: keepSecrets(data.kv.settings) }) });
    } else if (mode === "replace" && hasSecrets) {
      data = Object.assign({}, data, { kv: Object.assign({}, data.kv || {}, { settings: keepSecrets({}) }) });
    }
    for (const s of STORES) {
      const incoming = Object.entries(data[s] || {});
      if (mode === "replace") {
        const keepLocal = s === "kv" ? LOCAL_KV.filter((k) => localKv.has(k)).map((k) => [k, localKv.get(k)]) : [];
        await b.clear(s); await b.putMany(s, incoming.filter(([k]) => !(s === "kv" && LOCAL_KV.includes(k))).concat(keepLocal)); continue;
      }
      if (s === "stats" || s === "srs") {
        if (incoming.length) await b.updateMany(s, incoming, s === "stats" ? mergeStats : newerCard);
        continue;
      }
      const cur = await b.all(s); const keep = [];
      let incomingSettings = null;
      for (const [k, v] of incoming) {
        if (s === "kv" && LOCAL_KV.includes(k)) continue;
        if (s === "kv" && k === "settings") { incomingSettings = v; continue; }
        const c = cur.get(k);
        if (s === "kv" && (k === "tocfl_history" || k === "tocfl_daily_seen" || k === "packs" || k.startsWith("vi_"))) {
          const mergedKv = mergeKvValue(k, c, v);
          if (mergedKv !== c && mergedKv !== undefined) keep.push([k, mergedKv]);
        } else if (!c) {
          keep.push([k, v]);
        } else if (s === "inbox") {
          keep.push([k, mergeInboxRecord(c, v)]);
        }
      }
      if (keep.length) await b.putMany(s, keep);
      if (s === "kv" && incomingSettings) {
        // Atomic read-modify-write so concurrent local saveSettings() cannot be clobbered by background sync.
        await b.updateMany("kv", [["settings", incomingSettings]], (curSettings, inc) => {
          const safeInc = keepSecrets(inc, curSettings || localSettings);
          return mergeSettingsRecord(curSettings, safeInc);
        });
      }
    }
    if (mode === "merge") {
      const finalKv = await b.all("kv");
      const finalSettings = finalKv.get("settings");
      const rem = finalSettings && typeof finalSettings === "object" ? finalSettings.inboxRemoved : null;
      if (rem && typeof rem === "object") {
        const allInbox = await b.all("inbox");
        for (const [id, entry] of allInbox.entries()) {
          const remTs = typeof rem[id] === "number" && Number.isFinite(rem[id]) ? rem[id] : 0;
          const entryTs = (entry && (Number(entry.updatedAt) || Number(entry.at))) || 0;
          if (remTs > 0 && remTs >= entryTs) {
            await b.del("inbox", id);
          }
        }
      }
    }
  }
  return { all, get, put, del, putMany, update, exportAll, importAll, validateBackup, incrementStats, deviceId, kind, publicSettings, mergeSettings: mergeSettingsRecord };
})();
