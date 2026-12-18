import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const ExamAnalytics = require("../js/exam_analytics.js");

const readJson = (rel) => JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8"));

test("ExamAnalytics.classifyQuestionPart maps all 4 TOCFL Band B sections accurately", () => {
  assert.equal(ExamAnalytics.classifyQuestionPart({ section: "listening", part: "第一部分：對話 (Hội thoại)" }), "listen_dialogue");
  assert.equal(ExamAnalytics.classifyQuestionPart({ section: "listening", part: "第二部分：段落 (Đoạn văn nói)" }), "listen_passage");
  assert.equal(ExamAnalytics.classifyQuestionPart({ section: "reading", part: "第一部分：選詞填空 (Điền từ vào đoạn văn)" }), "read_cloze");
  assert.equal(ExamAnalytics.classifyQuestionPart({ section: "reading", part: "第二部分：閱讀理解 (Đọc hiểu)" }), "read_comp");
});

test("ExamAnalytics.analyzeExamAttempt computes per-part accuracy, wrongIds, and weakest part", () => {
  const mockTest = {
    id: "mock_demo",
    questions: [
      { id: 1, qNum: 1, section: "listening", part: "第一部分：對話", ans: 0, q: "Q1", options: ["A", "B", "C", "D"] },
      { id: 2, qNum: 2, section: "listening", part: "第一部分：對話", ans: 1, q: "Q2", options: ["A", "B", "C", "D"] },
      { id: 3, qNum: 3, section: "listening", part: "第二部分：段落", ans: 2, q: "Q3", options: ["A", "B", "C", "D"] },
      { id: 51, qNum: 1, section: "reading", part: "第一部分：選詞填空", ans: 3, q: "Q51", options: ["A", "B", "C", "D"] },
      { id: 52, qNum: 2, section: "reading", part: "第一部分：選詞填空", ans: 1, q: "Q52", options: ["A", "B", "C", "D"] },
      { id: 60, qNum: 10, section: "reading", part: "第二部分：閱讀理解", ans: 0, q: "Q60", options: ["A", "B", "C", "D"] },
    ],
  };
  const answers = { 1: 0, 2: 1, 3: 0, 51: 1, 60: 0 }; // 52 unanswered; 3 & 51 wrong; read_cloze = 0/2 (0%)
  const res = ExamAnalytics.analyzeExamAttempt(mockTest, answers);
  assert.equal(res.total, 6);
  assert.equal(res.correct, 3);
  assert.equal(res.wrongCount, 3);
  assert.equal(res.wrongPickedCount, 2);
  assert.equal(res.unansweredCount, 1);
  assert.deepEqual(res.wrongIds, [3, 51, 52]);
  assert.equal(res.weakestPart.key, "read_cloze");
  assert.equal(res.weakestPart.actionHref, "#luyen-bay/tu-nham");
});

test("ExamAnalytics.extractWeakVocabFromMistakes ranks recurring B1/B2 TOCFL words and skips Novice stopwords", () => {
  const tocfl = readJson("data/tocfl.json").words;
  const wrongQs = [
    { id: 51, qNum: 1, section: "reading", q: "關於公司調整流程的說明，何者正確？", options: ["評估風險", "改善品質", "避免延誤", "維持現狀"], context: "我們持續評估供應鏈風險並調整採購流程。" },
    { id: 52, qNum: 2, section: "reading", q: "為何需要重新評估這個計畫？", options: ["因為評估結果不佳", "為了提升效率", "避免資源浪費", "改善溝通"], context: "" },
  ];
  const viMap = new Map([["評估", { vn: "đánh giá" }], ["改善", { vn: "cải thiện" }]]);
  const weak = ExamAnalytics.extractWeakVocabFromMistakes(wrongQs, tocfl, viMap, 10);
  assert.ok(weak.length >= 3);
  const top3 = weak.slice(0, 3).map((x) => x.w);
  assert.ok(top3.includes("評估") && top3.includes("改善") && top3.includes("避免"), `Expected 改善, 避免, 評估 in top 3, got ${top3}`);
  const pinggu = weak.find((x) => x.w === "評估");
  assert.equal(pinggu.qCount, 2);
  assert.equal(pinggu.vn, "đánh giá");
  assert.ok(weak.every((x) => x.band !== "Novice 1" && x.band !== "Novice 2"));
});

test("ExamAnalytics.recordExamSubmission & summarizeAggregateParts accumulate stats and daily mission count", () => {
  const analysis = {
    partList: [
      { key: "listen_dialogue", ok: 18, total: 30 },
      { key: "read_cloze", ok: 5, total: 15 },
    ],
  };
  const now = new Date(2026, 11, 14, 12, 0, 0).getTime();
  const saved = ExamAnalytics.recordExamSubmission({}, analysis, [{ w: "評估" }, { w: "調整" }], now);
  assert.equal(saved.attemptsCount, 1);
  assert.equal(saved.dailyDone["2026-12-14"], 1);
  assert.deepEqual(saved.lastWeakWords, ["評估", "調整"]);

  const agg = ExamAnalytics.summarizeAggregateParts(saved);
  assert.equal(agg.attemptsCount, 1);
  assert.equal(agg.weakestPart.key, "read_cloze");
  assert.equal(agg.weakestPart.pct, 33);

  // Study-day cutoff matches js/srs.js (DAY_START_HOUR = 4): 02:30 belongs to previous study day
  const lateNight = new Date(2026, 11, 14, 2, 30, 0).getTime();
  assert.equal(ExamAnalytics.localDayKey(lateNight), "2026-12-13");
  const morning = new Date(2026, 11, 14, 4, 5, 0).getTime();
  assert.equal(ExamAnalytics.localDayKey(morning), "2026-12-14");
});

test("daily plan leans toward the weaker part of each section, 5 per section, ≥1 per part", async () => {
  const { createRequire } = await import("node:module");
  const EA2 = createRequire(import.meta.url)("../js/exam_analytics.js");
  const base = EA2.dailyPlanFromAggregate(null);
  assert.deepEqual(base, { listen_dialogue: 3, listen_passage: 2, read_cloze: 2, read_comp: 3 });
  const agg = { partList: [
    { key: "listen_dialogue", total: 20, pct: 90 }, { key: "listen_passage", total: 10, pct: 40 },
    { key: "read_cloze", total: 10, pct: 50 }, { key: "read_comp", total: 20, pct: 55 },
  ] };
  const p = EA2.dailyPlanFromAggregate(agg);
  assert.deepEqual(p, { listen_dialogue: 1, listen_passage: 4, read_cloze: 2, read_comp: 3 }); // gap 50 → move 2; reading gap 5 → unchanged
  const fs = await import("node:fs");
  const data = JSON.parse(fs.readFileSync(new URL("../data/tocfl_band_b_5_de.json", import.meta.url), "utf8"));
  const t = EA2.buildDailyMiniTest(data.tests, "2027-01-03", {}, p);
  const by = {};
  for (const q of t.questions) { const k = EA2.classifyQuestionPart(q); by[k] = (by[k] || 0) + 1; }
  assert.equal(t.questions.length, 10);
  assert.equal(by.listen_passage, 4);
  assert.equal(by.listen_dialogue, 1);
});
