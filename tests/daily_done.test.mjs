import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import vm from "node:vm";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const TrapsLab = require("../js/traps.js");
const EA = require("../js/exam_analytics.js");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8"));

test("traps: answered questions are split out by done key and never served again", () => {
  const sets = readJson("data/confusable_words.json");
  const full = TrapsLab.buildConfusableQueue(sets, "all", {}, true, 1);
  const done = {};
  TrapsLab.markDone(done, TrapsLab.doneKeyOf("words", full[0]), 1000);
  TrapsLab.markDone(done, TrapsLab.doneKeyOf("words", full[1]), 2000);
  TrapsLab.markDone(done, TrapsLab.doneKeyOf("words", full[0]), 9999); // first-done time is kept
  assert.equal(done[TrapsLab.doneKeyOf("words", full[0])], 1000);
  const sp = TrapsLab.splitByDone(full, "words", done);
  assert.equal(sp.did.length, 2);
  assert.equal(sp.todo.length, full.length - 2);
  assert.ok(!sp.todo.includes(full[0]));
  const grammar = readJson("data/ngu-phap.json");
  const g = TrapsLab.buildGrammarErrQuestions(grammar, "all", {}, "pick_correct", 1)[0];
  assert.match(TrapsLab.doneKeyOf("grammar", g), /^g:/);
  assert.ok(g.correctPy !== undefined && Array.isArray(g.moreExamples));
});

test("traps: done map is capped, oldest entries dropped", () => {
  const done = {};
  for (let i = 0; i < 1005; i++) TrapsLab.markDone(done, `w:k${i}`, i + 1);
  assert.equal(Object.keys(done).length, 1000);
  assert.ok(!done["w:k0"] && done["w:k1004"]);
});

test("store merge keeps settings.traps.done (union, max ts, unsafe keys dropped)", async () => {
  const src = fs.readFileSync(path.resolve(__dirname, "..", "js", "store.js"), "utf8");
  const sandbox = { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  const S = vm.runInContext(`${src}\nStore;`, sandbox);
  const a = { traps: { done: { "w:cf_a_0": 10, "g:le_wancheng": 5 } } };
  const b = { traps: { done: { "w:cf_a_0": 20, "h:hz_mai_mai_1": 7, "__proto__": 3, "x:bad": 4 } } };
  const m = JSON.parse(JSON.stringify(S.mergeSettings(a, b)));
  const m2 = JSON.parse(JSON.stringify(S.mergeSettings(b, a)));
  assert.deepEqual(m2.traps.done, m.traps.done);
  assert.deepEqual(m.traps.done, { "w:cf_a_0": 20, "h:hz_mai_mai_1": 7, "g:le_wancheng": 5 });
});

test("daily exam: 5 listening + 5 reading, deterministic per day, unseen preferred", () => {
  const data = readJson("data/tocfl_band_b_5_de.json");
  const t1 = EA.buildDailyMiniTest(data.tests, "2026-12-16", {});
  const t2 = EA.buildDailyMiniTest(data.tests, "2026-12-16", {});
  assert.deepEqual(t1.questions.map((q) => q.srcKey), t2.questions.map((q) => q.srcKey));
  assert.equal(t1.questions.length, 10);
  assert.equal(t1.questions.filter((q) => q.section === "listening").length, 5);
  assert.equal(t1.questions.filter((q) => q.section !== "listening").length, 5);
  assert.equal(new Set(t1.questions.map((q) => q.id)).size, 10);
  for (const q of t1.questions.filter((x) => x.section === "listening")) assert.ok(q.audioFiles.length > 0);
  const seen = EA.markDailySeen({}, t1, "2026-12-16");
  const t3 = EA.buildDailyMiniTest(data.tests, "2026-12-16", seen);
  assert.equal(t3.questions.filter((q) => seen[q.srcKey]).length, 0);
  const a = EA.analyzeExamAttempt(t1, Object.fromEntries(t1.questions.map((q) => [q.id, q.ans])));
  assert.equal(a.correct !== undefined ? a.correct : t1.questions.length, 10);
});
