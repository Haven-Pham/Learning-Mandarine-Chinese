import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const WritingStudio = require("../js/writing.js");

test("countHanChars counts only Han characters and excludes punctuation, digits, and Latin letters", () => {
  assert.equal(WritingStudio.countHanChars("組長不好意思，MRT 延誤 15 分鐘！"), 10);
  assert.equal(WritingStudio.countHanChars("Hello 123 !?"), 0);
  assert.equal(WritingStudio.countHanChars(""), 0);
});

test("extractUniqueHanChars deduplicates characters, strips non-Han, and respects limit", () => {
  const chars = WritingStudio.extractUniqueHanChars(["學習", "台灣學中文！", "123"], 5);
  assert.deepEqual(chars, ["學", "習", "台", "灣", "中"]);

  const converted = WritingStudio.extractUniqueHanChars("学习台湾", 10, (s) =>
    s.replace("学", "學").replace("习", "習").replace("湾", "灣")
  );
  assert.deepEqual(converted, ["學", "習", "台", "灣"]);
});

test("evaluateChecklist matches any pattern variant and supports Simplified-to-Traditional normalization", () => {
  const checklist = [
    { id: "k1", label: "Xin lỗi", patterns: ["不好意思", "抱歉"] },
    { id: "k2", label: "MRT", patterns: ["捷運", "延誤"] },
    { id: "k3", label: "Nhờ trước", patterns: ["麻煩", "先開始"] },
  ];
  const toTrad = (s) => s.replace("运", "運").replace("麻烦", "麻煩");
  const res = WritingStudio.evaluateChecklist("抱歉，捷运出問題，麻烦先等我", checklist, toTrad);
  assert.equal(res.passedCount, 3);
  assert.equal(res.totalCount, 3);
  assert.equal(res.results[0].hitPattern, "抱歉");
  assert.equal(res.results[1].hitPattern, "捷運");
  assert.equal(res.results[2].hitPattern, "麻煩");
});

test("normalizeSentenceForCompare ignores fullwidth/halfwidth punctuation and spaces", () => {
  const a = WritingStudio.normalizeSentenceForCompare("不好意思，因為捷運臨時延誤，我會晚一點到。");
  const b = WritingStudio.normalizeSentenceForCompare("不好意思, 因為捷運臨時延誤 我會晚一點到");
  assert.equal(a, b);
});

test("computeWritingSummary aggregates practicedChars, blindMasteredChars, completedPrompts, and savedDrafts", () => {
  const sum = WritingStudio.computeWritingSummary(
    {
      charStats: {
        "學": { ok: 3, miss: 0, blindOk: 2, last: 100 },
        "習": { ok: 1, miss: 2, blindOk: 0, last: 90 },
        "bad": { ok: 5, miss: 0, blindOk: 5, last: 200 },
      },
      completed: { wr_a2_line_late: 1000, wr_b1_leave_email: 2000 },
      drafts: { wr_a2_line_late: { text: "組長不好意思", at: 1000 }, wr_empty: { text: "   ", at: 500 } },
    },
    12
  );
  assert.deepEqual(sum, {
    practicedChars: 2,
    blindMasteredChars: 1,
    completedPrompts: 2,
    totalPrompts: 12,
    savedDrafts: 1,
  });
});

test("data/writing_prompts.json has 12 valid Taiwan prompts across A2, B1, B2 with exact tokens and non-identity shuffles", () => {
  const fp = path.resolve(__dirname, "..", "data", "writing_prompts.json");
  const prompts = JSON.parse(fs.readFileSync(fp, "utf8"));
  assert.equal(prompts.length, 12);

  const bands = { A2: 0, B1: 0, B2: 0 };
  const ids = new Set();
  for (const p of prompts) {
    assert.ok(p.id && !ids.has(p.id), `Duplicate or missing id: ${p.id}`);
    ids.add(p.id);
    assert.ok(p.band in bands, `Invalid band ${p.band}`);
    bands[p.band]++;
    assert.ok(p.minChars > 0 && p.maxChars > p.minChars, `Invalid char range on ${p.id}`);
    assert.ok(Array.isArray(p.outline) && p.outline.length === 3, `Outline length on ${p.id}`);
    assert.ok(Array.isArray(p.checklist) && p.checklist.length >= 4, `Checklist length on ${p.id}`);
    assert.ok(Array.isArray(p.sentenceDrills) && p.sentenceDrills.length === 3, `Drills length on ${p.id}`);
    p.sentenceDrills.forEach((d, dIdx) => {
      assert.equal(d.tokens.join(""), d.zh, `Tokens must reconstruct zh exactly in ${p.id}`);
      const shuf = WritingStudio.shuffleNonIdentity(d.tokens.length, dIdx * 31 + p.id.length * 7 + 13);
      assert.equal(shuf.every((v, i) => v === i), false, `Drill ${dIdx} in ${p.id} shuffled to identity order`);
    });
    assert.ok(Array.isArray(p.rubric) && p.rubric.length === 4, `Rubric length on ${p.id}`);
    assert.ok(p.model && WritingStudio.countHanChars(p.model.zh) >= p.minChars, `Model too short in ${p.id}`);
    const chk = WritingStudio.evaluateChecklist(p.model.zh, p.checklist);
    assert.ok(chk.passedCount >= 3, `Model failed checklist (${chk.passedCount}/${chk.totalCount}) in ${p.id}`);
  }
  assert.deepEqual(bands, { A2: 4, B1: 4, B2: 4 });
});

test("TOCFL_BANDS uses exact tocfl.json band names (Novice 1 / Novice 2 / A1..C)", () => {
  const vals = WritingStudio.TOCFL_BANDS.map((b) => b.value);
  assert.deepEqual(vals, ["Novice 1", "Novice 2", "A1", "A2", "B1", "B2", "C"]);
});
