// Unit tests for Store.importAll (merge & replace) in js/store.js.
// Run: node --test tests/store.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORE_SRC = fs.readFileSync(path.join(__dirname, "..", "js", "store.js"), "utf8");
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
  return vm.runInContext(`${STORE_SRC}\nStore;`, sandbox);
}

function makeBackup(overrides = {}) {
  return {
    app: "so-hoc-tieng-hoa",
    version: 1,
    srs: {},
    stats: {},
    inbox: {},
    kv: {},
    ...overrides,
  };
}

test("importAll rejects invalid backup payloads", async () => {
  const Store = createStore();
  await assert.rejects(() => Store.importAll(null, "merge"), /không phải bản sao lưu/);
  await assert.rejects(() => Store.importAll({ app: "other-app" }, "merge"), /không phải bản sao lưu/);
});

test("importAll merge (srs): newer last wins, ties break by higher reps, local-only kept", async () => {
  const Store = createStore();
  await Store.putMany("srs", [
    ["local-only", { last: 100, reps: 2, ivl: 5 }],
    ["local-newer", { last: 500, reps: 1, ivl: 10 }],
    ["incoming-newer", { last: 200, reps: 5, ivl: 3 }],
    ["tie-local-wins", { last: 300, reps: 4, ivl: 8 }],
    ["tie-incoming-wins", { last: 300, reps: 2, ivl: 4 }],
    ["tie-equal", { last: 300, reps: 3, ivl: 6 }],
  ]);

  await Store.importAll(
    makeBackup({
      srs: {
        "incoming-only": { last: 150, reps: 1, ivl: 1 },
        "local-newer": { last: 400, reps: 9, ivl: 99 },
        "incoming-newer": { last: 250, reps: 1, ivl: 2 },
        "tie-local-wins": { last: 300, reps: 3, ivl: 7 },
        "tie-incoming-wins": { last: 300, reps: 5, ivl: 12 },
        "tie-equal": { last: 300, reps: 3, ivl: 99 },
      },
    }),
    "merge"
  );

  const srs = await Store.all("srs");
  assert.deepEqual(plain(srs.get("local-only")), { last: 100, reps: 2, ivl: 5 });
  assert.deepEqual(plain(srs.get("incoming-only")), { last: 150, reps: 1, ivl: 1 });
  assert.deepEqual(plain(srs.get("local-newer")), { last: 500, reps: 1, ivl: 10 });
  assert.deepEqual(plain(srs.get("incoming-newer")), { last: 250, reps: 1, ivl: 2 });
  assert.deepEqual(plain(srs.get("tie-local-wins")), { last: 300, reps: 4, ivl: 8 });
  assert.deepEqual(plain(srs.get("tie-incoming-wins")), { last: 300, reps: 5, ivl: 12 });
  assert.deepEqual(plain(srs.get("tie-equal")), { last: 300, reps: 3, ivl: 6 });
});

test("importAll merge (stats): takes per-field max across devices and keeps distinct dates", async () => {
  const Store = createStore();
  await Store.putMany("stats", [
    ["2026-11-22", { reviews: 20, again: 3, newCards: 5 }],
    ["2026-11-23", { reviews: 10, again: 4, newCards: 8 }],
  ]);

  await Store.importAll(
    makeBackup({
      stats: {
        "2026-11-23": { reviews: 25, again: 2, newCards: 6 },
        "2026-11-24": { reviews: 15, again: 1, newCards: 10 },
      },
    }),
    "merge"
  );

  const stats = await Store.all("stats");
  assert.deepEqual(plain(stats.get("2026-11-22")), { reviews: 20, again: 3, newCards: 5 });
  assert.deepEqual(plain(stats.get("2026-11-23")), { reviews: 25, again: 4, newCards: 8 });
  assert.deepEqual(plain(stats.get("2026-11-24")), { reviews: 15, again: 1, newCards: 10 });
});

test("importAll merge (settings.dictation): unions doneMap with 'ok' winning and takes furthest pos", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", {
    theme: "light",
    bands: { B1: true },
    dictation: {
      speed: 0.9,
      doneMap: {
        "lesson-a": { "0": "ok", "1": "try", "2": "ok" },
        "lesson-local": { "0": "ok" },
      },
      pos: { "lesson-a": 5, "lesson-local": 3 },
    },
  });

  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          theme: "dark",
          bands: { B2: true },
          dictation: {
            speed: 1.0,
            doneMap: {
              "lesson-a": { "0": "try", "1": "ok", "3": "ok" },
              "lesson-remote": { "0": "ok" },
            },
            pos: { "lesson-a": 2, "lesson-remote": 4 },
          },
        },
      },
    }),
    "merge"
  );

  const settings = plain(await Store.get("kv", "settings"));
  assert.equal(settings.theme, "dark");
  assert.deepEqual(settings.bands, { B1: true, B2: true });
  assert.deepEqual(settings.dictation.doneMap, {
    "lesson-a": { "0": "ok", "1": "ok", "2": "ok", "3": "ok" },
    "lesson-local": { "0": "ok" },
    "lesson-remote": { "0": "ok" },
  });
  assert.deepEqual(settings.dictation.pos, {
    "lesson-a": 5,
    "lesson-local": 3,
    "lesson-remote": 4,
  });
});

test("importAll preserves local sync secrets and mockTests in both merge and replace modes", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", {
    syncToken: "local-secret-placeholder",
    syncGistId: "gist-local-123",
    lastSyncTime: 1700000000,
    dailyNew: 20,
  });
  await Store.put("kv", "mockTests", [{ id: "private-pack" }]);

  // Incoming maliciously/accidentally tries to overwrite secrets and mockTests
  const incoming = makeBackup({
    srs: { "新": { last: 999, reps: 1, ivl: 1 } },
    kv: {
      settings: {
        syncToken: "foreign-token",
        syncGistId: "foreign-gist",
        lastSyncTime: 9999999999,
        dailyNew: 30,
      },
      mockTests: [{ id: "should-be-ignored" }],
    },
  });

  await Store.importAll(incoming, "merge");
  let settings = plain(await Store.get("kv", "settings"));
  assert.equal(settings.syncToken, "local-secret-placeholder");
  assert.equal(settings.syncGistId, "gist-local-123");
  assert.equal(settings.lastSyncTime, 1700000000);
  assert.equal(settings.dailyNew, 30);
  assert.deepEqual(plain(await Store.get("kv", "mockTests")), [{ id: "private-pack" }]);

  // Replace mode clears srs/stats, applies incoming settings, but still keeps local secrets & mockTests
  await Store.put("srs", "old-card", { last: 1, reps: 1 });
  await Store.importAll(incoming, "replace");
  const srsAfterReplace = await Store.all("srs");
  assert.equal(srsAfterReplace.has("old-card"), false);
  assert.equal(srsAfterReplace.has("新"), true);
  settings = plain(await Store.get("kv", "settings"));
  assert.equal(settings.syncToken, "local-secret-placeholder");
  assert.equal(settings.syncGistId, "gist-local-123");
  assert.deepEqual(plain(await Store.get("kv", "mockTests")), [{ id: "private-pack" }]);

  // exportAll strips secrets and mockTests
  const exported = await Store.exportAll();
  assert.equal(exported.kv.settings.syncToken, undefined);
  assert.equal(exported.kv.settings.syncGistId, undefined);
  assert.equal(exported.kv.settings.lastSyncTime, undefined);
  assert.equal(exported.kv.mockTests, undefined);
});

test("importAll merge (completion): unions grammarDone and dictation.completed keeping latest timestamp", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", {
    grammarDone: { ba: 1000, bei: 5000 },
    dictation: {
      doneMap: { t1: { "0": "ok" } },
      pos: { t1: 1 },
      completed: { t1: 2000, t2: 6000 },
    },
  });

  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          grammarDone: { bei: 3000, yue: 7000 },
          dictation: {
            doneMap: { t3: { "0": "ok" } },
            pos: { t3: 2 },
            completed: { t2: 4000, t3: 8000 },
          },
        },
      },
    }),
    "merge"
  );

  const settings = plain(await Store.get("kv", "settings"));
  assert.deepEqual(settings.grammarDone, { ba: 1000, bei: 5000, yue: 7000 });
  assert.deepEqual(settings.dictation.completed, { t1: 2000, t2: 6000, t3: 8000 });
});

test("importAll merge (completion tombstones): unmarking beats older remote done, re-marking beats older tombstone, arrays ignored", async () => {
  const Store = createStore();
  // Local device unmarked 'ba' at t=2000 and unmarked dictation 't1' at t=2500
  await Store.put("kv", "settings", {
    grammarDone: { bei: 5000 },
    grammarDoneRemoved: { ba: 2000 },
    dictation: {
      doneMap: {},
      pos: {},
      completed: { t2: 6000 },
      completedRemoved: { t1: 2500 },
    },
  });

  // Stale remote snapshot still has 'ba' done at 1000 and 't1' done at 2000, plus a malformed array field
  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          grammarDone: { ba: 1000, yue: 7000 },
          grammarDoneRemoved: ["bad-array"],
          dictation: {
            doneMap: {},
            pos: {},
            completed: { t1: 2000, t3: 8000 },
            completedRemoved: ["bad-array"],
          },
        },
      },
    }),
    "merge"
  );

  let settings = plain(await Store.get("kv", "settings"));
  assert.deepEqual(settings.grammarDone, { bei: 5000, yue: 7000 });
  assert.deepEqual(settings.grammarDoneRemoved, { ba: 2000 });
  assert.deepEqual(settings.dictation.completed, { t2: 6000, t3: 8000 });
  assert.deepEqual(settings.dictation.completedRemoved, { t1: 2500 });

  // Later device re-marks 'ba' at t=3000 and 't1' at t=3500 -> overrides older tombstones
  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          grammarDone: { ba: 3000 },
          dictation: { completed: { t1: 3500 } },
        },
      },
    }),
    "merge"
  );

  settings = plain(await Store.get("kv", "settings"));
  assert.deepEqual(settings.grammarDone, { ba: 3000, bei: 5000, yue: 7000 });
  assert.deepEqual(settings.grammarDoneRemoved, {});
  assert.deepEqual(settings.dictation.completed, { t1: 3500, t2: 6000, t3: 8000 });
  assert.deepEqual(settings.dictation.completedRemoved, {});
});

test("exportAll / importAll merges daily targets LWW via goalsUpdatedAt and rejects invalid remote values", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", {
    newPerDay: 12,
    reviewPerDay: 40,
    grammarPerDay: 3,
    dictPerDay: 2,
    goalsUpdatedAt: 5000,
  });
  const exported = plain(await Store.exportAll());
  assert.equal(exported.kv.settings.grammarPerDay, 3);
  assert.equal(exported.kv.settings.dictPerDay, 2);

  // Stale remote snapshot (older goalsUpdatedAt) must NOT revert newer local goals
  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          newPerDay: 8,
          reviewPerDay: 30,
          grammarPerDay: 1,
          dictPerDay: 1,
          goalsUpdatedAt: 1000,
        },
      },
    }),
    "merge"
  );
  let synced = plain(await Store.get("kv", "settings"));
  assert.equal(synced.newPerDay, 12);
  assert.equal(synced.reviewPerDay, 40);
  assert.equal(synced.grammarPerDay, 3);
  assert.equal(synced.dictPerDay, 2);
  assert.equal(synced.goalsUpdatedAt, 5000);

  // Newer remote snapshot updates valid goals, while ignoring invalid (null/0/string) values
  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          newPerDay: 15,
          reviewPerDay: null,
          grammarPerDay: 4,
          dictPerDay: "bad",
          goalsUpdatedAt: 9000,
        },
      },
    }),
    "merge"
  );
  synced = plain(await Store.get("kv", "settings"));
  assert.equal(synced.newPerDay, 15);
  assert.equal(synced.reviewPerDay, 40);
  assert.equal(synced.grammarPerDay, 4);
  assert.equal(synced.dictPerDay, 2);
  assert.equal(synced.goalsUpdatedAt, 9000);

  // Equal-timestamp or legacy (no timestamp) remote snapshot preserves local goals
  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          newPerDay: 99,
          reviewPerDay: 99,
          grammarPerDay: 9,
          dictPerDay: 9,
          goalsUpdatedAt: 9000,
        },
      },
    }),
    "merge"
  );
  synced = plain(await Store.get("kv", "settings"));
  assert.equal(synced.newPerDay, 15);
  assert.equal(synced.reviewPerDay, 40);
  assert.equal(synced.grammarPerDay, 4);
  assert.equal(synced.dictPerDay, 2);

  // Legacy remote snapshot with omitted goalsUpdatedAt must also preserve local goals
  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          newPerDay: 8,
          reviewPerDay: 30,
          grammarPerDay: 1,
          dictPerDay: 1,
        },
      },
    }),
    "merge"
  );
  synced = plain(await Store.get("kv", "settings"));
  assert.equal(synced.newPerDay, 15);
  assert.equal(synced.reviewPerDay, 40);
  assert.equal(synced.grammarPerDay, 4);
  assert.equal(synced.dictPerDay, 2);
});

test("importAll merge on brand-new store sanitizes invalid goals and malformed tombstone arrays", async () => {
  const Store = createStore();
  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          newPerDay: -5,
          reviewPerDay: "bad",
          grammarPerDay: 3,
          dictPerDay: null,
          grammarDone: { ba: 1234567890 },
          grammarDoneRemoved: ["bad-array"],
        },
      },
    }),
    "merge"
  );
  const s = plain(await Store.get("kv", "settings"));
  assert.equal(s.newPerDay, undefined);
  assert.equal(s.reviewPerDay, undefined);
  assert.equal(s.grammarPerDay, 3);
  assert.equal(s.dictPerDay, undefined);
  assert.deepEqual(s.grammarDone, { ba: 1234567890 });
  assert.deepEqual(s.grammarDoneRemoved, {});
});

test("mergeSettings dictation doneMap is a commutative lattice (ok > miss > skip)", async () => {
  const Store = createStore();
  const a = { dictation: { doneMap: { t1: { "0": "miss", "1": "skip", "2": "ok" } }, pos: { t1: 2 } } };
  const b = { dictation: { doneMap: { t1: { "0": "skip", "1": "miss", "2": "miss", "3": "skip" } }, pos: { t1: 3 } } };
  const ab = plain(Store.mergeSettings(a, b));
  const ba = plain(Store.mergeSettings(b, a));
  assert.deepEqual(ab.dictation.doneMap, { t1: { "0": "miss", "1": "miss", "2": "ok", "3": "skip" } });
  assert.deepEqual(ba.dictation.doneMap, ab.dictation.doneMap);
  assert.equal(ab.dictation.pos.t1, 3);
  assert.equal(ba.dictation.pos.t1, 3);
});

test("importAll merge keeps both completed dictation lessons and newer re-practice timestamps across sync", async () => {
  const Store = createStore();
  const yesterday = 1796000000000;
  const today1 = 1796500000000;
  const today2 = 1796500060000;
  await Store.put("kv", "settings", {
    dictPerDay: 2,
    goalsUpdatedAt: today1,
    dictation: {
      doneMap: { a_tu_gioi_thieu: { "0": "ok", "7": "ok" }, a_mua_tra_sua: { "7": "miss" } },
      pos: { a_tu_gioi_thieu: 7, a_mua_tra_sua: 7 },
      completed: { a_tu_gioi_thieu: today1, a_mua_tra_sua: today2 },
      completedRemoved: {},
    },
  });
  // Older remote snapshot has only yesterday's timestamp on lesson 1 and no completed entry on lesson 2
  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          dictation: {
            doneMap: { a_tu_gioi_thieu: { "0": "ok" } },
            pos: { a_tu_gioi_thieu: 3 },
            completed: { a_tu_gioi_thieu: yesterday },
          },
        },
      },
    }),
    "merge"
  );
  const s = plain(await Store.get("kv", "settings"));
  assert.equal(s.dictation.completed.a_tu_gioi_thieu, today1);
  assert.equal(s.dictation.completed.a_mua_tra_sua, today2);
  assert.equal(s.dictPerDay, 2);
});

test("importAll merge unions grammarSentences across devices and respects removal tombstones", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", {
    grammarSentences: {
      ba: [
        { id: "gs_1", zh: "我把書看完了。", py: "wǒ bǎ shū kàn wán le.", vn: "Tôi đã đọc xong sách.", at: 1000 },
        { id: "gs_local", zh: "請把門關上。", py: "qǐng bǎ mén guān shàng.", vn: "Hãy đóng cửa lại.", at: 3000 },
      ],
    },
    grammarSentencesRemoved: { gs_del: 2500 },
  });

  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          grammarSentences: {
            ba: [
              { id: "gs_del", zh: "已刪除的句子", py: "", vn: "", at: 2000 },
              { id: "gs_remote", zh: "他把手機忘了。", py: "tā bǎ shǒu jī wàng le.", vn: "Anh ấy quên điện thoại.", at: 4000 },
            ],
          },
          grammarSentencesRemoved: { gs_1: 1500 },
        },
      },
    }),
    "merge"
  );

  const s = plain(await Store.get("kv", "settings"));
  assert.deepEqual(
    s.grammarSentences.ba.map((x) => x.id),
    ["gs_remote", "gs_local"]
  );
  assert.equal(s.grammarSentencesRemoved.gs_del, 2500);
  assert.equal(s.grammarSentencesRemoved.gs_1, 1500);

  // Clock-skew delete (tombstone >= future at), length truncation & unsafe key guard
  const longZh = "我".repeat(300);
  const merged = Store.mergeSettings(
    {
      grammarSentences: { ba: [{ id: "gs_future", zh: longZh, py: "", vn: "", at: 9999999999999 }] },
      grammarSentencesRemoved: {},
    },
    {
      grammarSentences: { constructor: [{ id: "bad", zh: "x", at: 1 }], ba: [{ id: "gs_long", zh: longZh, py: "a".repeat(600), vn: "v".repeat(300), at: 5000 }] },
      grammarSentencesRemoved: { gs_future: 9999999999999 + 1 },
    }
  );
  assert.equal(merged.grammarSentences.ba.length, 1);
  assert.equal(merged.grammarSentences.ba[0].id, "gs_long");
  assert.equal(merged.grammarSentences.ba[0].zh.length, 240);
  assert.equal(merged.grammarSentences.ba[0].py.length, 500);
  assert.equal(merged.grammarSentences.ba[0].vn.length, 240);
  assert.equal(Object.prototype.hasOwnProperty.call(merged.grammarSentences, "constructor"), false);
});

test("importAll merge unions reading completed/tombstones and takes max bestCpm & quizBest", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", {
    reading: {
      completed: { rd_a2_breakfast: 3000, rd_b1_nightmarket: 1000 },
      completedRemoved: { rd_a2_mrt: 2500 },
      bestCpm: { rd_a2_breakfast: 145, rd_b1_nightmarket: 110 },
      quizBest: { rd_a2_breakfast: 2 },
    },
  });

  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          reading: {
            completed: { rd_a2_breakfast: 2000, rd_a2_mrt: 2000, rd_b2_ai_workplace: 4000, constructor: 9999 },
            bestCpm: { rd_a2_breakfast: 170, rd_b2_ai_workplace: 130, prototype: 999 },
            quizBest: { rd_a2_breakfast: 3, rd_b2_ai_workplace: 3 },
          },
        },
      },
    }),
    "merge"
  );

  const s = plain(await Store.get("kv", "settings"));
  assert.deepEqual(s.reading.completed, { rd_a2_breakfast: 3000, rd_b1_nightmarket: 1000, rd_b2_ai_workplace: 4000 });
  assert.equal(Object.prototype.hasOwnProperty.call(s.reading.completed, "constructor"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(s.reading.bestCpm, "prototype"), false);
  assert.equal(s.reading.completedRemoved.rd_a2_mrt, 2500);
  assert.deepEqual(s.reading.bestCpm, { rd_a2_breakfast: 170, rd_b1_nightmarket: 110, rd_b2_ai_workplace: 130 });
  assert.deepEqual(s.reading.quizBest, { rd_a2_breakfast: 3, rd_b2_ai_workplace: 3 });
});

test("importAll merge unions speaking completed/tombstones and takes max drillBest & swapsCount", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", {
    speaking: {
      completed: { sp_a2_order_food: 3000, sp_b1_clinic: 1000 },
      completedRemoved: { sp_a2_ask_way: 2500 },
      drillBest: { sp_a2_order_food: 2, sp_b1_clinic: 4 },
      swapsCount: 12,
    },
  });

  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          speaking: {
            completed: { sp_a2_order_food: 2000, sp_a2_ask_way: 2000, sp_b2_negotiate: 4000, constructor: 9999 },
            drillBest: { sp_a2_order_food: 4, sp_b2_negotiate: 3, prototype: 50 },
            swapsCount: 25,
          },
        },
      },
    }),
    "merge"
  );

  const s = plain(await Store.get("kv", "settings"));
  assert.deepEqual(s.speaking.completed, { sp_a2_order_food: 3000, sp_b1_clinic: 1000, sp_b2_negotiate: 4000 });
  assert.equal(Object.prototype.hasOwnProperty.call(s.speaking.completed, "constructor"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(s.speaking.drillBest, "prototype"), false);
  assert.equal(s.speaking.completedRemoved.sp_a2_ask_way, 2500);
  assert.deepEqual(s.speaking.drillBest, { sp_a2_order_food: 4, sp_b1_clinic: 4, sp_b2_negotiate: 3 });
  assert.equal(s.speaking.swapsCount, 25);
});

test("importAll merge unions writing charStats (single Hanzi only), completed/tombstones, drillBest, and LWW drafts", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", {
    writing: {
      charStats: {
        "學": { ok: 3, miss: 1, blindOk: 1, last: 2000 },
        "習": { ok: 1, miss: 2, blindOk: 0, last: 1500 },
      },
      completed: { wr_a2_line_late: 3000 },
      completedRemoved: { wr_a2_order_food: 2500 },
      drillBest: { wr_a2_line_late: 67 },
      drafts: {
        wr_a2_line_late: { text: "組長不好意思，我晚點到。", selfScore: 3, hanCount: 10, at: 3000 },
        wr_a2_order_food: { text: "舊草稿", selfScore: 1, hanCount: 3, at: 1000 },
      },
      draftsRemoved: { wr_a2_order_food: 2000 },
    },
  });

  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          writing: {
            charStats: {
              "學": { ok: 2, miss: 3, blindOk: 2, last: 4000 },
              "寫": { ok: 5, miss: 0, blindOk: 4, last: 5000 },
              "abc": { ok: 9, miss: 0, blindOk: 9, last: 9000 },
              "兩字": { ok: 9, miss: 0, blindOk: 9, last: 9000 },
              constructor: { ok: 9, miss: 0, blindOk: 9, last: 9000 },
            },
            completed: { wr_a2_order_food: 2000, wr_b1_leave_email: 4000, prototype: 9999 },
            drillBest: { wr_a2_line_late: 100, wr_b1_leave_email: 100 },
            drafts: {
              wr_a2_line_late: { text: "新版本草稿，捷運延誤十五分鐘。", selfScore: 4, hanCount: 13, at: 4500 },
              wr_a2_order_food: { text: "Stale remote draft", selfScore: 2, hanCount: 5, at: 1500 },
              wr_b1_leave_email: { text: "請".repeat(2000), selfScore: 9, hanCount: 2000, at: 5000 },
            },
          },
        },
      },
    }),
    "merge"
  );

  const s = plain(await Store.get("kv", "settings"));
  assert.deepEqual(s.writing.charStats["學"], { ok: 3, miss: 3, blindOk: 2, last: 4000 });
  assert.deepEqual(s.writing.charStats["習"], { ok: 1, miss: 2, blindOk: 0, last: 1500 });
  assert.deepEqual(s.writing.charStats["寫"], { ok: 5, miss: 0, blindOk: 4, last: 5000 });
  assert.equal(s.writing.charStats.abc, undefined);
  assert.equal(s.writing.charStats["兩字"], undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(s.writing.charStats, "constructor"), false);

  assert.deepEqual(s.writing.completed, { wr_a2_line_late: 3000, wr_b1_leave_email: 4000 });
  assert.equal(s.writing.completedRemoved.wr_a2_order_food, 2500);
  assert.equal(Object.prototype.hasOwnProperty.call(s.writing.completed, "prototype"), false);
  assert.deepEqual(s.writing.drillBest, { wr_a2_line_late: 100, wr_b1_leave_email: 100 });

  assert.equal(s.writing.drafts.wr_a2_line_late.text, "新版本草稿，捷運延誤十五分鐘。");
  assert.equal(s.writing.drafts.wr_a2_line_late.selfScore, 4);
  assert.equal(s.writing.drafts.wr_a2_order_food, undefined);
  assert.equal(s.writing.drafts.wr_b1_leave_email.text.length, 1500);
  assert.equal(s.writing.drafts.wr_b1_leave_email.selfScore, 5);

  // Newer draft supersedes obsolete tombstone and malformed non-string text is ignored; equal timestamps are commutative
  const m1 = Store.mergeSettings(
    { writing: { drafts: { wr_a2_order_food: { text: "重寫版本", selfScore: 2, hanCount: 4, at: 3000 }, badObj: { text: { x: 1 }, selfScore: 0, at: 1000 } }, draftsRemoved: { wr_a2_order_food: 2000 } } },
    { writing: { drafts: { wr_a2_order_food: { text: "更長重寫版本", selfScore: 3, hanCount: 6, at: 3000 } } } }
  );
  const m2 = Store.mergeSettings(
    { writing: { drafts: { wr_a2_order_food: { text: "更長重寫版本", selfScore: 3, hanCount: 6, at: 3000 } } } },
    { writing: { drafts: { wr_a2_order_food: { text: "重寫版本", selfScore: 2, hanCount: 4, at: 3000 }, badObj: { text: { x: 1 }, selfScore: 0, at: 1000 } }, draftsRemoved: { wr_a2_order_food: 2000 } } }
  );
  assert.deepEqual(m1.writing.drafts, m2.writing.drafts);
  assert.equal(m1.writing.drafts.wr_a2_order_food.text, "更長重寫版本");
  assert.equal(m1.writing.drafts.badObj, undefined);
  assert.equal(m1.writing.draftsRemoved.wr_a2_order_food, undefined);
});

test("importAll merge unions traps and listening progress commutatively with tombstones and key safety", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", {
    traps: {
      confusableOk: { cf_a2_gang_zuijin: 2, cf_b1_suoyou_quanbu: 1 },
      grammarErrOk: { le_wancheng: 3 },
      hanziOk: { hz_ji_yi_si: 2 },
      bestStreak: 6,
      totalOk: 12,
      totalAttempts: 15,
    },
    listening: {
      completed: { ls_a2_mrt: 3000 },
      completedRemoved: { ls_a2_hotpot: 2500 },
      quizBest: { ls_a2_mrt: 67 },
      toneStats: { tone23Ok: 8, tone23Miss: 2, pairOk: 5 },
    },
  });

  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          traps: {
            confusableOk: { cf_a2_gang_zuijin: 1, cf_b2_jiran_suiran: 4, constructor: 99 },
            grammarErrOk: { le_wancheng: 5, prototype: 99 },
            hanziOk: { hz_mai_mai: 3 },
            bestStreak: 9,
            totalOk: 20,
            totalAttempts: 18,
          },
          listening: {
            completed: { ls_a2_hotpot: 2000, ls_b1_dental: 4000, constructor: 9999 },
            quizBest: { ls_a2_mrt: 100, ls_b1_dental: 100 },
            toneStats: { tone23Ok: 12, aspOk: 7, evilKey: 99 },
          },
        },
      },
    }),
    "merge"
  );

  const s = plain(await Store.get("kv", "settings"));
  assert.deepEqual(s.traps.confusableOk, { cf_a2_gang_zuijin: 2, cf_b1_suoyou_quanbu: 1, cf_b2_jiran_suiran: 4 });
  assert.equal(Object.prototype.hasOwnProperty.call(s.traps.confusableOk, "constructor"), false);
  assert.deepEqual(s.traps.grammarErrOk, { le_wancheng: 5 });
  assert.equal(Object.prototype.hasOwnProperty.call(s.traps.grammarErrOk, "prototype"), false);
  assert.deepEqual(s.traps.hanziOk, { hz_ji_yi_si: 2, hz_mai_mai: 3 });
  assert.equal(s.traps.bestStreak, 9);
  assert.equal(s.traps.totalOk, 20);
  assert.equal(s.traps.totalAttempts, 20); // >= totalOk invariant

  assert.deepEqual(s.listening.completed, { ls_a2_mrt: 3000, ls_b1_dental: 4000 });
  assert.equal(s.listening.completedRemoved.ls_a2_hotpot, 2500);
  assert.equal(Object.prototype.hasOwnProperty.call(s.listening.completed, "constructor"), false);
  assert.deepEqual(s.listening.quizBest, { ls_a2_mrt: 100, ls_b1_dental: 100 });
  assert.deepEqual(s.listening.toneStats, { tone23Ok: 12, tone23Miss: 2, aspOk: 7, pairOk: 5 });
});

test("importAll merge unions examAnalytics, dailyDone/dailyTone maps, and expanded daily goals commutatively", async () => {
  const Store = createStore();
  await Store.put("kv", "settings", {
    writePerDay: 5,
    trapsPerDay: 10,
    listenPerDay: 8,
    examPerDay: 1,
    goalsUpdatedAt: 5000,
    traps: { dailyDone: { "2026-12-13": 6, "2026-12-14": 4 } },
    listening: { dailyTone: { "2026-12-14": 5 } },
    examAnalytics: {
      attemptsCount: 2,
      lastAt: 10000,
      lastWeakWords: ["評估", "供應鏈"],
      dailyDone: { "2026-12-14": 1 },
      parts: {
        listen_dialogue: { ok: 20, total: 30 },
        read_cloze: { ok: 8, total: 15 },
      },
    },
  });

  await Store.importAll(
    makeBackup({
      kv: {
        settings: {
          writePerDay: 8,
          trapsPerDay: 15,
          listenPerDay: 12,
          examPerDay: 2,
          goalsUpdatedAt: 9000,
          traps: { dailyDone: { "2026-12-14": 9, "bad-key": 99 } },
          listening: { dailyTone: { "2026-12-14": 3, "2026-12-12": 7 } },
          examAnalytics: {
            attemptsCount: 3,
            lastAt: 12000,
            lastWeakWords: ["改善", "實施", "改善"],
            dailyDone: { "2026-12-14": 2, "constructor": 99 },
            parts: {
              listen_dialogue: { ok: 25, total: 22 }, // total must stay >= ok
              read_comp: { ok: 28, total: 35 },
              evilPart: { ok: 1, total: 1 },
            },
          },
        },
      },
    }),
    "merge"
  );

  const s = plain(await Store.get("kv", "settings"));
  assert.equal(s.writePerDay, 8);
  assert.equal(s.trapsPerDay, 15);
  assert.equal(s.listenPerDay, 12);
  assert.equal(s.examPerDay, 2);
  assert.deepEqual(s.traps.dailyDone, { "2026-12-14": 9, "2026-12-13": 6 });
  assert.deepEqual(s.listening.dailyTone, { "2026-12-14": 5, "2026-12-12": 7 });
  assert.equal(s.examAnalytics.attemptsCount, 3);
  assert.equal(s.examAnalytics.lastAt, 12000);
  assert.deepEqual(s.examAnalytics.lastWeakWords, ["改善", "實施"]);
  assert.deepEqual(s.examAnalytics.dailyDone, { "2026-12-14": 2 });
  assert.deepEqual(s.examAnalytics.parts, {
    listen_dialogue: { ok: 25, total: 30 },
    read_cloze: { ok: 8, total: 15 },
    read_comp: { ok: 28, total: 35 },
  });
});
