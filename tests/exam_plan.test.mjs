import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const P = require("../js/exam_plan.js");

test("countdown and phase boundaries for the 6/3/2027 exam", () => {
  assert.equal(P.daysUntil("2026-12-16", "2027-03-06"), 80);
  const cases = {
    "2026-12-01": "p1", "2026-12-16": "p1", "2027-01-10": "p1", "2027-01-11": "p2", "2027-02-07": "p2",
    "2027-02-08": "p3", "2027-02-27": "p3", "2027-02-28": "p4", "2027-03-05": "p4",
    "2027-03-06": "exam", "2027-03-07": "exam", "2027-03-08": "done",
  };
  for (const [dk, key] of Object.entries(cases)) assert.equal(P.phaseFor(dk).key, key, dk);
  assert.equal(P.weekdayOf("2027-03-06"), 6); // Saturday
  assert.equal(P.weekdayOf("2027-01-17"), 0); // Sunday
});

test("mock days: Sundays in phase 2, Wed+Sun in phase 3, 28/2 in phase 4", () => {
  assert.equal(P.isMockDay("2026-12-20"), false); // phase 1 Sunday
  assert.equal(P.isMockDay("2027-01-17"), true);
  assert.equal(P.isMockDay("2027-01-20"), false);
  assert.equal(P.isMockDay("2027-02-10"), true);
  assert.equal(P.isMockDay("2027-02-14"), true);
  assert.equal(P.isMockDay("2027-02-28"), true);
  assert.equal(P.isMockDay("2027-03-03"), false);
  assert.deepEqual(P.mockDaysBetween("2027-01-11", "2027-02-07"), ["2027-01-17", "2027-01-24", "2027-01-31", "2027-02-07"]);
});

test("registration window 18/1–29/1", () => {
  assert.equal(P.registrationStatus("2027-01-05").state, "later");
  assert.equal(P.registrationStatus("2027-01-17").state, "soon");
  assert.equal(P.registrationStatus("2027-01-18").state, "open");
  assert.equal(P.registrationStatus("2027-01-29").daysLeft, 1);
  assert.equal(P.registrationStatus("2027-01-30").state, "closed");
  assert.equal(P.registrationStatus("2027-01-20", true).state, "registered");
});

test("suggested goals stay inside applyDailyGoals limits and follow remaining B1 words", () => {
  for (const dk of ["2026-12-16", "2027-01-20", "2027-02-15", "2027-03-01"]) {
    const g = P.suggestedGoals(P.phaseFor(dk), { today: dk, remainingB1: 1200, remainingB2: 2000 });
    for (const [k, [lo, hi]] of Object.entries(P.GOAL_LIMITS)) assert.ok(g[k] >= lo && g[k] <= hi, `${dk} ${k}=${g[k]}`);
  }
  // Near-B1 learner: missing B1 words are finished inside phase 1 (16/12 → 10/1 = 26 days), never below 30/day
  assert.equal(P.suggestedGoals(P.phaseFor("2026-12-16"), { today: "2026-12-16", remainingB1: 300 }).newPerDay, 30);
  assert.equal(P.suggestedGoals(P.phaseFor("2026-12-16"), { today: "2026-12-16", remainingB1: 910 }).newPerDay, 35);
  assert.equal(P.suggestedGoals(P.phaseFor("2026-12-16"), { today: "2026-12-16", remainingB1: 5000 }).newPerDay, 40);
  assert.equal(P.suggestedGoals(P.phaseFor("2027-01-20"), { today: "2027-01-20", remainingB1: 0 }).newPerDay, 30);
  assert.equal(P.suggestedGoals(P.phaseFor("2027-03-06"), {}), null);
});

test("readiness ignores daily mini sets and averages the last two full tests", () => {
  const hist = [
    { testId: "daily_2027-01-02", listenScaled: 80, readScaled: 80 },
    { testId: "mock_b2", listenScaled: 50, readScaled: 60 },
    { testId: "mock_b1", listenScaled: 40, readScaled: 50 },
    { testId: "mock_b3", listenScaled: 10, readScaled: 10 },
  ];
  const cov = { "Novice 1": { learned: 160, total: 160 }, "Novice 2": { learned: 234, total: 234 }, A1: { learned: 347, total: 347 }, A2: { learned: 485, total: 485 }, B1: { learned: 173, total: 1173 }, B2: { learned: 0, total: 2342 } };
  const r = P.readiness(cov, hist);
  assert.equal(r.mocks, 3);
  assert.equal(r.listen, 45);
  assert.equal(r.read, 55);
  assert.equal(r.listenLabel, "Gần B1");
  assert.equal(r.readLabel, "Đạt mức B1");
  assert.equal(r.vocab.B1.remaining, 1000);
  assert.equal(r.vocab.B1.total, 2399);
  const pick = P.pickMockTest([{ id: "mock_b1" }, { id: "mock_b2" }, { id: "mock_b3" }, { id: "mock_b4" }], hist);
  assert.equal(pick.test.id, "mock_b4");
});

test("store merge keeps settings.examPlan (newer updatedAt wins, junk dropped)", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const vm = await import("node:vm");
  const { fileURLToPath } = await import("node:url");
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const src = fs.readFileSync(path.join(dir, "..", "js", "store.js"), "utf8");
  const sandbox = { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  const Store = vm.runInContext(`${src}\nStore;`, sandbox);
  const a = { examPlan: { date: "2027-03-06", target: "B1", registered: false, updatedAt: 10 } };
  const b = { examPlan: { date: "2027-03-06", target: "B2", registered: true, updatedAt: 20, evil: "x" } };
  const ab = JSON.parse(JSON.stringify(Store.mergeSettings(a, b)));
  const ba = JSON.parse(JSON.stringify(Store.mergeSettings(b, a)));
  assert.deepEqual(ab.examPlan, { updatedAt: 20, date: "2027-03-06", target: "B2", registered: true });
  assert.deepEqual(ba.examPlan, ab.examPlan);
});
