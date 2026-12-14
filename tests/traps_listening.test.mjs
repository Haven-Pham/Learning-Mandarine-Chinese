import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const TrapsLab = require("../js/traps.js");
const ListeningLab = require("../js/listening.js");

const readJson = (rel) => JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8"));

test("data/confusable_words.json has 50 valid Taiwan A2-B2 sets (100 unique cloze questions)", () => {
  const sets = readJson("data/confusable_words.json");
  assert.equal(sets.length, 50);
  const bands = { A2: 0, B1: 0, B2: 0 };
  const ids = new Set();
  for (const s of sets) {
    assert.ok(s.id && !ids.has(s.id), `Duplicate id ${s.id}`);
    ids.add(s.id);
    assert.ok(s.band in bands, `Invalid band ${s.band}`);
    bands[s.band]++;
    assert.ok(Array.isArray(s.words) && s.words.length >= 2);
    assert.ok(s.diff && s.diff.length > 15);
    assert.equal(s.questions.length, 2);
    for (const q of s.questions) {
      assert.ok(q.sentence.includes("______"), `Missing blank in ${s.id}`);
      assert.ok(s.words.includes(q.answer), `Answer ${q.answer} not in words of ${s.id}`);
      assert.ok(q.vn && q.vn.length > 5);
    }
  }
  assert.deepEqual(bands, { A2: 13, B1: 20, B2: 17 });
});

test("data/confusable_hanzi.json has 36 valid Traditional similar-hanzi groups (72 questions)", () => {
  const groups = readJson("data/confusable_hanzi.json");
  assert.equal(groups.length, 36);
  const ids = new Set();
  for (const g of groups) {
    assert.ok(g.id && !ids.has(g.id), `Duplicate id ${g.id}`);
    ids.add(g.id);
    assert.ok(Array.isArray(g.chars) && g.chars.length >= 2);
    const chSet = new Set(g.chars.map((c) => c.ch));
    assert.equal(g.questions.length, 2);
    const testedAnswers = new Set();
    for (const q of g.questions) {
      assert.ok(q.sentence.includes("______"), `Missing blank in ${g.id}`);
      assert.ok(chSet.has(q.answer), `Answer ${q.answer} not in chars of ${g.id}`);
      testedAnswers.add(q.answer);
    }
    assert.equal(testedAnswers.size, 2, `Both questions test the same char in ${g.id}`);
  }
});

test("TrapsLab builds clean grammar error-spotting questions from data/ngu-phap.json with zero note leaks", () => {
  const grammar = readJson("data/ngu-phap.json");
  const pickQs = TrapsLab.buildGrammarErrQuestions(grammar, "all", {}, "pick_correct", 1);
  assert.equal(pickQs.length, 103);
  assert.ok(pickQs.every((q) => q.options.length === 2 && q.options[q.correctIdx].ok === true && q.reason.length > 0));
  assert.ok(pickQs.every((q) => !/[a-zA-ZÀ-ỹ]/.test(q.wrongZh)), "No Vietnamese/Latin note leaks in wrongZh");

  const tfQs = TrapsLab.buildGrammarErrQuestions(grammar, "TOCFL B1", {}, "true_false", 2);
  assert.ok(tfQs.length >= 28 && tfQs.every((q) => !/[a-zA-ZÀ-ỹ]/.test(q.wrongZh)));
});

test("ListeningLab.extractTonePair and buildTonePairMatrixPool parse official Taiwan TOCFL pinyin accurately", () => {
  assert.equal(ListeningLab.extractTonePair("tai2 wan1"), "2-1");
  assert.equal(ListeningLab.extractTonePair("lian4 xi2"), "4-2");
  assert.equal(ListeningLab.extractTonePair("tái wān"), "2-1");
  assert.equal(ListeningLab.extractTonePair("gānjìng"), "1-4");
  assert.equal(ListeningLab.extractTonePair("Zhōngguó"), "1-2");
  assert.equal(ListeningLab.extractTonePair("xǐhuan"), ""); // neutral tone excluded
  assert.equal(ListeningLab.extractTonePair("xi3 huan5"), ""); // neutral tone excluded
  assert.equal(ListeningLab.extractTonePair("yi1 ge4 ren2"), ""); // 3 syllables excluded
  assert.equal(ListeningLab.extractTonePair("chéngjī/chéngjì"), ""); // multi-reading excluded

  const tocflData = readJson("data/tocfl.json");
  const poolA2 = ListeningLab.buildTonePairMatrixPool({ S: { tocfl: tocflData.words } }, "A2", 1);
  assert.equal(poolA2.length, 80);
  assert.ok(poolA2.every((it) => !it.w.startsWith("不") && !it.w.startsWith("一") && /^[1-4]-[1-4]$/.test(it.pair)));
  // Verify Taiwan official pinyin for 乾淨 in full A1 band
  const ganjingRow = tocflData.words.find((r) => r[0] === "乾淨");
  if (ganjingRow) assert.equal(ListeningLab.extractTonePair(ganjingRow[1]), "1-4");
});

test("data/tone_drills.json has 48 valid minimal pairs across 3 Taiwan phonetic categories", () => {
  const pairs = readJson("data/tone_drills.json");
  assert.equal(pairs.length, 48);
  const cats = { tone23: 0, aspirated: 0, taiwan_retro: 0 };
  const ids = new Set();
  for (const p of pairs) {
    assert.ok(p.id && !ids.has(p.id), `Duplicate id ${p.id}`);
    ids.add(p.id);
    assert.ok(p.cat in cats, `Invalid cat ${p.cat}`);
    cats[p.cat]++;
    assert.ok(p.a && p.a.zh && p.a.py && p.a.vn);
    assert.ok(p.b && p.b.zh && p.b.py && p.b.vn);
    assert.notEqual(p.a.zh, p.b.zh);
  }
  assert.deepEqual(cats, { tone23: 16, aspirated: 16, taiwan_retro: 16 });
});

test("data/listening_drills.json has 15 valid Taiwan TOCFL drills (A2/B1/B2) with valid evidenceTurnIdx", () => {
  const drills = readJson("data/listening_drills.json");
  assert.equal(drills.length, 15);
  const bands = { A2: 0, B1: 0, B2: 0 };
  const ids = new Set();
  for (const d of drills) {
    assert.ok(d.id && !ids.has(d.id), `Duplicate id ${d.id}`);
    ids.add(d.id);
    assert.ok(d.band in bands, `Invalid band ${d.band}`);
    bands[d.band]++;
    assert.ok(Array.isArray(d.turns) && d.turns.length >= 3);
    assert.ok(Array.isArray(d.questions) && d.questions.length >= 2);
    for (const q of d.questions) {
      assert.equal(q.options.length, 4);
      assert.ok(q.answerIdx >= 0 && q.answerIdx < 4);
      assert.ok(q.evidenceTurnIdx >= 0 && q.evidenceTurnIdx < d.turns.length, `Bad evidenceTurnIdx in ${d.id}`);
      assert.ok(q.explainVi && q.explainVi.length > 5);
    }
  }
  assert.deepEqual(bands, { A2: 5, B1: 5, B2: 5 });
});
