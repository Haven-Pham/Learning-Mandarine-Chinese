// Regression tests for the full-app audit fixes (Waves 1-4).
// Run: node --test tests/audit_regressions.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v));

function createStore() {
  const storage = new Map();
  const sandbox = {
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
      removeItem: (k) => { storage.delete(k); },
    },
    setTimeout,
    clearTimeout,
  };
  vm.createContext(sandbox);
  return vm.runInContext(`${read("js/store.js")}\nStore;`, sandbox);
}

function makeBackup(overrides = {}) {
  return { app: "so-hoc-tieng-hoa", version: 1, srs: {}, stats: {}, inbox: {}, kv: {}, ...overrides };
}

test("C1: prefsUpdatedAt LWW keeps newer local bands/decks/ruby/dictation prefs over older remote snapshot", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", {
    bands: { A1: true, B1: false },
    decks: { "d1": false },
    ruby: false,
    gradeAll: false,
    prefsUpdatedAt: 2000,
    dictation: { last: "topic_new", speed: 0.75, prefsUpdatedAt: 2000, doneMap: {}, pos: {} },
  });

  await Store.importAll(makeBackup({
    kv: {
      settings: {
        bands: { A1: true, B1: true },
        decks: { "d1": true },
        ruby: true,
        gradeAll: true,
        prefsUpdatedAt: 1000,
        dictation: { last: "topic_old", speed: 1.25, prefsUpdatedAt: 1000, doneMap: {}, pos: {} },
      },
    },
  }), "merge");

  const s = plain(await Store.get("kv", "settings"));
  assert.equal(s.bands.B1, false);
  assert.equal(s.decks.d1, false);
  assert.equal(s.ruby, false);
  assert.equal(s.gradeAll, false);
  assert.equal(s.dictation.last, "topic_new");
  assert.equal(s.dictation.speed, 0.75);
});

test("C4: tocfl_daily_set stays strictly local (never exported, imported, or wiped by replace)", async () => {
  const Store = createStore();
  await Store.put("kv", "tocfl_daily_set", { dayKey: "2026-12-17", test: { id: "daily_2026-12-17", questions: [{ id: 1 }] } });

  const exported = await Store.exportAll();
  assert.equal(exported.kv.tocfl_daily_set, undefined);

  await Store.importAll(makeBackup({
    kv: { tocfl_daily_set: { dayKey: "2026-01-01", test: { id: "foreign" } } },
  }), "merge");
  assert.equal((await Store.get("kv", "tocfl_daily_set")).dayKey, "2026-12-17");

  await Store.importAll(makeBackup({ kv: {} }), "replace");
  assert.equal((await Store.get("kv", "tocfl_daily_set")).dayKey, "2026-12-17");
});

test("H2: merge mode commutatively merges tocfl_history, tocfl_daily_seen, packs, vi_*, and inbox", async () => {
  const Store = createStore();
  await Store.put("kv", "tocfl_history", [{ id: "a1", testId: "mock_b1", at: 1000, score: 60, total: 100 }]);
  await Store.put("kv", "tocfl_daily_seen", { "mock_b1:1": "2026-12-10", "mock_b1:2": "2026-12-15" });
  await Store.put("kv", "packs", [{ id: "p1", name: "Old", updatedAt: 100 }]);
  await Store.put("kv", "vi_學習", { vn: "học tập cũ", updatedAt: 100 });
  await Store.put("inbox", "w1", { id: "w1", w: "學習", note: "ghi chú mới hơn", updatedAt: 500 });

  await Store.importAll(makeBackup({
    kv: {
      tocfl_history: [
        { id: "a1", testId: "mock_b1", at: 1000, score: 60, total: 100 },
        { id: "a2", testId: "mock_b2", at: 2000, score: 75, total: 100 },
      ],
      tocfl_daily_seen: { "mock_b1:1": "2026-12-16", "mock_b2:5": "2026-12-14" },
      packs: [{ id: "p1", name: "New", updatedAt: 300 }, { id: "p2", name: "Second", updatedAt: 200 }],
      vi_學習: { vn: "học tập mới", _custom: true, updatedAt: 400 },
    },
    inbox: {
      w1: { id: "w1", w: "學習", note: "ghi chú cũ hơn", updatedAt: 200 },
    },
  }), "merge");

  const hist = plain(await Store.get("kv", "tocfl_history"));
  assert.equal(hist.length, 2);
  assert.equal(hist[0].id, "a2");

  const seen = plain(await Store.get("kv", "tocfl_daily_seen"));
  assert.equal(seen["mock_b1:1"], "2026-12-16");
  assert.equal(seen["mock_b1:2"], "2026-12-15");
  assert.equal(seen["mock_b2:5"], "2026-12-14");

  const packs = plain(await Store.get("kv", "packs"));
  assert.equal(packs.length, 2);
  assert.equal(packs.find((p) => p.id === "p1").name, "New");

  const vi = plain(await Store.get("kv", "vi_學習"));
  assert.equal(vi.vn, "học tập mới");

  const inbox = plain(await Store.get("inbox", "w1"));
  assert.equal(inbox.note, "ghi chú mới hơn");
});

test("H3: inboxRemoved tombstone deletes older inbox items during merge and prevents resurrection", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", { inboxRemoved: { del1: 5000 } });

  await Store.importAll(makeBackup({
    inbox: {
      del1: { id: "del1", w: "舊詞", at: 3000 },
      keep1: { id: "keep1", w: "新詞", at: 6000 },
    },
  }), "merge");

  assert.equal(await Store.get("inbox", "del1"), undefined);
  assert.equal((await Store.get("inbox", "keep1")).w, "新詞");
});

test("H4: replace mode preserves local sync secrets even when backup lacks kv.settings", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", { syncToken: "tok-keep", syncGistId: "gist-keep", lastSyncTime: "2026-12-17T00:00:00Z" });

  await Store.importAll(makeBackup({ kv: {} }), "replace");
  const s = plain(await Store.get("kv", "settings"));
  assert.equal(s.syncToken, "tok-keep");
  assert.equal(s.syncGistId, "gist-keep");
  assert.equal(s.lastSyncTime, "2026-12-17T00:00:00Z");
});

test("M1: srs.js treats relearn cards without prev.fsrs as relearn and clears reset flag", () => {
  const sandbox = {
    window: {},
    Date,
    Math,
  };
  vm.createContext(sandbox);
  vm.runInContext(read("vendor/ts-fsrs.umd.js"), sandbox);
  const { schedule } = vm.runInContext(`${read("js/srs.js")}\n({ schedule });`, sandbox);
  const now = Date.UTC(2026, 11, 17, 6, 0, 0);
  const next = schedule({ state: "relearn", ivl: 5, reps: 4, lapses: 2, last: now - 86400000, due: now, reset: true }, 3, now);
  assert.equal(next.reset, undefined);
  assert.ok(next.lapses >= 2, "relearn card should preserve lapses");
  assert.ok(next.reps >= 5, "relearn card should advance reps");
});

test("M6 & M7: dictation_topics story_garbage_truck uses Taiwan zh-TW pinyin and app clean() strips 《》", () => {
  const topics = JSON.parse(read("data/dictation_topics.json"));
  const truck = topics.find((t) => t.id === "story_garbage_truck");
  assert.ok(truck, "story_garbage_truck exists");
  const allPy = truck.sentences.map((s) => s.py).join(" ");
  assert.doesNotMatch(allPy, /lājīchē|bāngwǎn|dǎo jìn|tǒng zǐ/i);
  assert.match(allPy, /lèsèchē/i);
  assert.match(allPy, /bàngwǎn/i);
  assert.match(allPy, /dào jìn/i);
  assert.match(allPy, /tǒngzi/i);

  const appSrc = read("js/app.js");
  const cleanLine = appSrc.split(/\r?\n/).find((l) => l.startsWith("const clean ="));
  assert.ok(cleanLine && cleanLine.includes("《》"), "clean() strips book-title marks 《》");
});

test("M10: Store.mergeSettings preserves writing.charStats.lastOk across sync", async () => {
  const Store = createStore();
  const merged = Store.mergeSettings(
    { writing: { charStats: { "學": { ok: 1, miss: 0, blindOk: 0, last: 1000, lastOk: 1000 } } } },
    { writing: { charStats: { "學": { ok: 1, miss: 2, blindOk: 0, last: 5000, lastOk: 1000 } } } }
  );
  assert.equal(merged.writing.charStats["學"].last, 5000);
  assert.equal(merged.writing.charStats["學"].lastOk, 1000);
});

test("H11 & M12: listening.js skips 3-3 sandhi pairs and retries after failed fetch", async () => {
  const sandbox = { window: {}, document: {}, location: { hash: "" } };
  vm.createContext(sandbox);
  vm.runInContext(read("js/listening.js"), sandbox);
  const lab = sandbox.window.ListeningLab;
  assert.ok(lab);
  // Check 3-3 sandhi exclusion in source
  const listenSrc = read("js/listening.js");
  assert.match(listenSrc, /pair === "3-3"/);
  // Check retry logic doesn't permanently cache failed fetch []
  assert.match(listenSrc, /catch\(\(\) => null\)/);
  const trapsSrc = read("js/traps.js");
  assert.match(trapsSrc, /catch\(\(\) => null\)/);
});

test("QA-1..5: autoSync stays device-local, dictation merge is associative, first-import kv sanitizes, legacy writing lastOk preserved, SM-2 clears reset", async () => {
  const Store = createStore();
  // QA-1: autoSync stays device-local (not exported, not overwritten by remote merge)
  await Store.put("kv", "settings", { autoSync: true, prefsUpdatedAt: 100 });
  const exp = await Store.exportAll();
  assert.equal(exp.kv.settings.autoSync, undefined);
  await Store.importAll(makeBackup({ kv: { settings: { autoSync: false, prefsUpdatedAt: 9999 } } }), "merge");
  assert.equal((await Store.get("kv", "settings")).autoSync, true);

  // QA-2: dictation.prefsUpdatedAt associativity independent of top-level prefsUpdatedAt
  const A = { dictation: { last: "A", speed: 0.75, prefsUpdatedAt: 2000 } };
  const B = { prefsUpdatedAt: 3000, dictation: { last: "B", speed: 1.0 } };
  const C = { dictation: { last: "C", speed: 1.25, prefsUpdatedAt: 2500 } };
  const left = Store.mergeSettings(Store.mergeSettings(A, B), C);
  const right = Store.mergeSettings(A, Store.mergeSettings(B, C));
  assert.equal(left.dictation.last, "C");
  assert.equal(right.dictation.last, "C");

  // QA-3: first-import kv sanitizes malformed entries
  const Store2 = createStore();
  await Store2.importAll(makeBackup({
    kv: {
      tocfl_history: [{ id: "h1", testId: "mock_b1", at: 100, score: 50, total: 100 }, null, 42],
      tocfl_daily_seen: { "mock_b1:1": "2026-12-17", badNum: 123 },
      packs: [{ id: "p1", name: "Valid" }, "bad-row"],
    },
  }), "merge");
  assert.equal((await Store2.get("kv", "tocfl_history")).length, 1);
  assert.deepEqual(plain(await Store2.get("kv", "tocfl_daily_seen")), { "mock_b1:1": "2026-12-17" });
  assert.equal((await Store2.get("kv", "packs")).length, 1);

  // QA-4: legacy writing charStats ok>0 without lastOk preserves yesterday's lastOk when merged with today's miss
  const mWrite = Store.mergeSettings(
    { writing: { charStats: { "好": { ok: 1, miss: 0, blindOk: 0, last: 1000 } } } },
    { writing: { charStats: { "好": { ok: 0, miss: 1, blindOk: 0, last: 5000, lastOk: 0 } } } }
  );
  assert.equal(mWrite.writing.charStats["好"].last, 5000);
  assert.equal(mWrite.writing.charStats["好"].lastOk, 1000);

  // QA-5: SM-2 fallback clears reset flag
  const sandbox = { window: {}, Date, Math };
  vm.createContext(sandbox);
  const { schedule } = vm.runInContext(`${read("js/srs.js")}\n({ schedule });`, sandbox);
  const sm2Next = schedule({ state: "new", reset: true }, 3, Date.now());
  assert.equal(sm2Next.reset, undefined);
});
