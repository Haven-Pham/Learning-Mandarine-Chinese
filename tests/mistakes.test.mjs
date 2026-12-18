import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const MB = require("../js/mistakes.js");
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const readJson = (rel) => JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8"));
const at = (s) => new Date(s).getTime();

test("wrong → due now; right once → due next study day; right again on another day → cleared", () => {
  const book = {};
  MB.recordWrong(book, "e:mock_b1:13", at("2027-01-05T10:00:00"));
  assert.equal(MB.isDue(book["e:mock_b1:13"], at("2027-01-05T10:05:00")), true);
  MB.recordRight(book, "e:mock_b1:13", at("2027-01-05T20:00:00"));
  assert.equal(book["e:mock_b1:13"].s, 1);
  assert.equal(MB.isDue(book["e:mock_b1:13"], at("2027-01-05T23:00:00")), false);
  assert.equal(MB.isDue(book["e:mock_b1:13"], at("2027-01-06T05:00:00")), true);
  MB.recordRight(book, "e:mock_b1:13", at("2027-01-05T21:00:00")); // same day: not cleared
  assert.equal(book["e:mock_b1:13"].x, 0);
  MB.recordRight(book, "e:mock_b1:13", at("2027-01-06T09:00:00"));
  assert.ok(book["e:mock_b1:13"].x > 0);
  assert.equal(MB.summarize(book, at("2027-01-06T10:00:00")).cleared, 1);
  MB.recordWrong(book, "e:mock_b1:13", at("2027-01-07T09:00:00")); // wrong again re-opens it
  assert.equal(book["e:mock_b1:13"].x, 0);
  assert.equal(book["e:mock_b1:13"].n, 2);
  MB.recordWrong(book, "bad key!", 1);
  assert.equal(book["bad key!"], undefined);
});

test("session picks due items only, never-right and most-missed first, filtered by source", () => {
  const book = {};
  const t = at("2027-01-10T10:00:00");
  MB.recordWrong(book, "w:cf_a2_gangcai_zuijin_0", t);
  MB.recordWrong(book, "e:mock_b2:60", t);
  MB.recordWrong(book, "e:mock_b2:60", t + 1);
  MB.recordWrong(book, "g:le_wancheng", t);
  MB.recordRight(book, "g:le_wancheng", t + 2);
  const all = MB.pickSession(book, t + 10);
  assert.deepEqual(all, ["e:mock_b2:60", "w:cf_a2_gangcai_zuijin_0"]);
  assert.deepEqual(MB.pickSession(book, t + 10, "trap"), ["w:cf_a2_gangcai_zuijin_0"]);
  const s = MB.summarize(book, t + 10);
  assert.equal(s.active, 3);
  assert.equal(s.due, 2);
  assert.equal(s.exam, 1);
});

test("resolveItem turns every key kind back into a question", () => {
  const words = readJson("data/confusable_words.json");
  const hanzi = readJson("data/confusable_hanzi.json");
  const grammar = readJson("data/ngu-phap.json");
  const tests = readJson("data/tocfl_band_b_5_de.json").tests;
  const data = { words: new Map(words.map((x) => [x.id, x])), hanzi: new Map(hanzi.map((x) => [x.id, x])), grammar: new Map(grammar.map((x) => [x.id, x])), tests };
  const w = MB.resolveItem(`w:${words[0].id}_1`, data);
  assert.equal(w.kind, "word");
  assert.equal(w.options[w.ans], words[0].questions[1].answer);
  const h = MB.resolveItem(`h:${hanzi[0].id}_0`, data);
  assert.equal(h.options[h.ans], hanzi[0].questions[0].answer);
  const g = MB.resolveItem("g:le_wancheng", data);
  assert.equal(g.kind, "grammar");
  assert.notEqual(g.options[g.ans], g.g.wrong.zh);
  const e = MB.resolveItem("e:mock_b3:13", data);
  assert.equal(e.kind, "listen");
  assert.equal(e.label, "Đề 3 · Nghe câu 13");
  assert.equal(MB.resolveItem("e:mock_b3:81", data).kind, "read");
  assert.equal(MB.resolveItem("e:nope:1", data), null);
});

test("store merge of settings.mistakes matches mergeBooks (latest activity wins, commutative)", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "js", "store.js"), "utf8");
  const sandbox = { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  const Store = vm.runInContext(`${src}\nStore;`, sandbox);
  const now = Date.now();
  const a = { mistakes: { "e:mock_b1:3": { w: now - 5000, o: 0, s: 0, n: 1, x: 0 }, "g:le_bianhua": { w: now - 9000, o: now - 100, s: 1, n: 2, x: 0 } } };
  const b = { mistakes: { "e:mock_b1:3": { w: now - 5000, o: now - 1000, s: 1, n: 1, x: 0 }, "h:hz_mai_mai_1": { w: now - 50, o: 0, s: 0, n: 1, x: 0 }, "zz": { w: 1 } } };
  const ab = JSON.parse(JSON.stringify(Store.mergeSettings(a, b))).mistakes;
  const ba = JSON.parse(JSON.stringify(Store.mergeSettings(b, a))).mistakes;
  assert.deepEqual(ab, ba);
  assert.equal(ab["e:mock_b1:3"].s, 1);
  assert.ok(ab["h:hz_mai_mai_1"] && ab["g:le_bianhua"] && !ab.zz);
  assert.deepEqual(Object.keys(MB.mergeBooks(a.mistakes, b.mistakes, now)).sort(), Object.keys(ab).sort());
});
