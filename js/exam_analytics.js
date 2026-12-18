"use strict";
// Wave D3: TOCFL Mock Exam Mistake Diagnostics & 1-Click Weak Drill Builder
(function (root) {
  const HAN_ONLY_RE = /^[\p{Script=Han}]{2,4}$/u;

  const PART_ORDER = ["listen_dialogue", "listen_passage", "read_cloze", "read_comp"];
  const PART_META = {
    listen_dialogue: {
      key: "listen_dialogue",
      section: "listening",
      label: "Nghe · Phần 1 (Hội thoại)",
      shortLabel: "Nghe Hội thoại",
      actionLabel: "Luyện nghe hội thoại TOCFL →",
      actionHref: "#luyen-nghe/nghe-hieu",
      altLabel: "Luyện thanh điệu & cặp âm",
      altHref: "#luyen-nghe/thanh-dieu",
    },
    listen_passage: {
      key: "listen_passage",
      section: "listening",
      label: "Nghe · Phần 2 (Đoạn văn nói)",
      shortLabel: "Nghe Đoạn văn",
      actionLabel: "Luyện chép chính tả →",
      actionHref: "#chinh-ta",
      altLabel: "Nghe hiểu TOCFL",
      altHref: "#luyen-nghe/nghe-hieu",
    },
    read_cloze: {
      key: "read_cloze",
      section: "reading",
      label: "Đọc · Phần 1 (Điền từ đoạn văn)",
      shortLabel: "Đọc Điền từ",
      actionLabel: "Luyện bẫy từ dễ nhầm →",
      actionHref: "#luyen-bay/tu-nham",
      altLabel: "Bắt lỗi ngữ pháp",
      altHref: "#luyen-bay/ngu-phap",
    },
    read_comp: {
      key: "read_comp",
      section: "reading",
      label: "Đọc · Phần 2 (Đọc hiểu bài dài)",
      shortLabel: "Đọc hiểu",
      actionLabel: "Vào phòng Đọc hiểu →",
      actionHref: "#doc-hieu",
      altLabel: "Phân biệt 形近字",
      altHref: "#luyen-bay/hinh-gan-giong",
    },
  };

  // Prioritize Band B2 > B1 > C > A2 (skip A1/Novice trivial connectors like 但是/如果/可以)
  const BAND_WEIGHT = { B2: 6, B1: 5, C: 4, A2: 2 };
  const COMMON_STOPWORDS = new Set([
    "可以", "工作", "生活", "需要", "比較", "個人", "問題", "時間", "東西", "地方",
    "時候", "大家", "什麼", "怎麼", "因為", "所以", "但是", "如果", "雖然", "可是",
    "覺得", "認為", "知道", "應該", "可能", "一定", "非常", "特別", "比較", "還是",
    "或者", "而且", "不過", "其實", "當然", "已經", "正在", "最近", "現在", "以前",
    "以後", "今天", "明天", "昨天", "大家", "自己", "別人", "很多", "一些", "一樣",
  ]);
  const hasOwn = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);

  function isPlainObj(o) {
    return Boolean(o && typeof o === "object" && !Array.isArray(o));
  }

  // Matches js/srs.js dayKey() (DAY_START_HOUR = 4, so 00:00-03:59 belongs to previous study day)
  function localDayKey(now = Date.now()) {
    if (typeof root !== "undefined" && typeof root.dayKey === "function") return root.dayKey(now);
    const d = new Date(now);
    if (d.getHours() < 4) d.setDate(d.getDate() - 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function classifyQuestionPart(q) {
    if (!q || typeof q !== "object") return "read_comp";
    const sec = String(q.section || "").toLowerCase();
    const part = String(q.part || "");
    if (sec === "listening") {
      if (/段落|Đoạn/i.test(part)) return "listen_passage";
      return "listen_dialogue";
    }
    if (/選詞|填空|Điền/i.test(part)) return "read_cloze";
    return "read_comp";
  }

  function analyzeExamAttempt(test, answers) {
    const qs = test && Array.isArray(test.questions) ? test.questions : [];
    const ansMap = isPlainObj(answers) ? answers : {};
    const parts = {};
    for (const k of PART_ORDER) {
      parts[k] = Object.assign({}, PART_META[k], {
        ok: 0,
        wrong: 0,
        unanswered: 0,
        total: 0,
        pct: 0,
        wrongIds: [],
      });
    }

    const wrongQuestions = [];
    const wrongIds = [];
    let correct = 0;
    let wrongPickedCount = 0;
    let unansweredCount = 0;

    for (const q of qs) {
      if (!q) continue;
      const pk = classifyQuestionPart(q);
      const bucket = parts[pk];
      bucket.total++;
      const picked = ansMap[q.id];
      if (picked === q.ans) {
        bucket.ok++;
        correct++;
      } else {
        if (picked === undefined || picked === null) {
          bucket.unanswered++;
          unansweredCount++;
        } else {
          bucket.wrong++;
          wrongPickedCount++;
        }
        bucket.wrongIds.push(q.id);
        wrongIds.push(q.id);
        wrongQuestions.push(q);
      }
    }

    const partList = PART_ORDER.map((k) => {
      const p = parts[k];
      p.pct = p.total > 0 ? Math.round((p.ok / p.total) * 100) : 0;
      return p;
    }).filter((p) => p.total > 0);

    let weakestPart = null;
    for (const p of partList) {
      if (p.ok < p.total) {
        if (!weakestPart || p.pct < weakestPart.pct || (p.pct === weakestPart.pct && (p.total - p.ok) > (weakestPart.total - weakestPart.ok))) {
          weakestPart = p;
        }
      }
    }

    const total = qs.length;
    return {
      total,
      correct,
      wrongCount: wrongQuestions.length,
      wrongPickedCount,
      unansweredCount,
      pct: total > 0 ? Math.round((correct / total) * 100) : 0,
      parts,
      partList,
      weakestPart,
      wrongQuestions,
      wrongIds,
    };
  }

  function extractWeakVocabFromMistakes(wrongQuestions, tocflWords, viMap, limit = 18) {
    const qs = Array.isArray(wrongQuestions) ? wrongQuestions : [];
    const words = Array.isArray(tocflWords) ? tocflWords : [];
    if (!qs.length || !words.length) return [];

    // Build fast index of TOCFL A1-C 2..4-char Traditional words (skip Novice stopwords)
    const vocabIndex = new Map();
    for (const row of words) {
      const rawW = Array.isArray(row) ? row[0] : (row && row.w);
      const py = Array.isArray(row) ? (row[1] || "") : ((row && row.py) || "");
      const band = Array.isArray(row) ? (row[2] || "") : ((row && row.b) || "");
      if (!rawW || !hasOwn(BAND_WEIGHT, band)) continue;
      const w = String(rawW).split("/")[0].replace(/\([^)]*\)/g, "").trim();
      if (!HAN_ONLY_RE.test(w) || COMMON_STOPWORDS.has(w)) continue;
      const weight = BAND_WEIGHT[band] || 1;
      const prev = vocabIndex.get(w);
      if (!prev || weight > prev.weight) {
        vocabIndex.set(w, { w, py: String(py).trim(), band, weight });
      }
    }
    if (!vocabIndex.size) return [];

    const stats = new Map();
    for (const q of qs) {
      if (!q) continue;
      const text = [
        q.q || "",
        ...(Array.isArray(q.options) ? q.options : []),
        q.dialogue || "",
        q.context || "",
      ].join("\n");
      const chars = [...text];
      const seenInQ = new Set();
      const qLabel = `${q.section === "listening" ? "Nghe" : "Đọc"} ${q.qNum || q.id}`;
      for (let i = 0; i < chars.length; i++) {
        // Only scan when starting on a Han char
        if (!/\p{Script=Han}/u.test(chars[i])) continue;
        for (let len = 4; len >= 2; len--) {
          if (i + len > chars.length) continue;
          const cand = chars.slice(i, i + len).join("");
          const hit = vocabIndex.get(cand);
          if (!hit || seenInQ.has(cand)) continue;
          seenInQ.add(cand);
          let rec = stats.get(cand);
          if (!rec) {
            const viRec = viMap && typeof viMap.get === "function" ? viMap.get(cand) : null;
            const vn = typeof viRec === "string"
              ? viRec
              : (isPlainObj(viRec) && typeof viRec.vn === "string" ? viRec.vn : "");
            rec = { w: hit.w, py: hit.py, band: hit.band, weight: hit.weight, vn, qCount: 0, sampleQNums: [] };
            stats.set(cand, rec);
          }
          rec.qCount++;
          if (rec.sampleQNums.length < 3) rec.sampleQNums.push(qLabel);
        }
      }
    }

    const ranked = [...stats.values()];
    ranked.sort((a, b) => {
      const sa = a.qCount * 10 + a.weight * 3 + (a.vn ? 1 : 0);
      const sb = b.qCount * 10 + b.weight * 3 + (b.vn ? 1 : 0);
      if (sb !== sa) return sb - sa;
      if (b.qCount !== a.qCount) return b.qCount - a.qCount;
      return a.w < b.w ? -1 : a.w > b.w ? 1 : 0;
    });
    return ranked.slice(0, Math.max(1, limit));
  }

  function summarizeAggregateParts(savedAnalytics) {
    const a = isPlainObj(savedAnalytics) ? savedAnalytics : {};
    const pMap = isPlainObj(a.parts) ? a.parts : {};
    const partList = [];
    for (const k of PART_ORDER) {
      const row = isPlainObj(pMap[k]) ? pMap[k] : null;
      if (!row || !(Number(row.total) > 0)) continue;
      const total = Math.round(Number(row.total));
      const ok = Math.min(total, Math.max(0, Math.round(Number(row.ok) || 0)));
      const pct = Math.round((ok / total) * 100);
      partList.push(Object.assign({}, PART_META[k], { ok, total, pct }));
    }
    let weakestPart = null;
    for (const p of partList) {
      if (p.ok < p.total) {
        if (!weakestPart || p.pct < weakestPart.pct) weakestPart = p;
      }
    }
    return {
      attemptsCount: Math.max(0, Math.round(Number(a.attemptsCount) || 0)),
      lastAt: Number(a.lastAt) || 0,
      lastWeakWords: Array.isArray(a.lastWeakWords) ? a.lastWeakWords.filter((w) => typeof w === "string" && w.trim()) : [],
      partList,
      weakestPart,
    };
  }

  function pruneDailyMap(map, maxDays = 60) {
    const src = isPlainObj(map) ? map : {};
    const rows = Object.entries(src).filter(([k, v]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && Number(v) > 0);
    rows.sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
    const out = {};
    for (const [k, v] of rows.slice(0, maxDays)) out[k] = Math.round(Number(v));
    return out;
  }

  function recordExamSubmission(savedAnalytics, analysis, weakWords, now = Date.now()) {
    const target = isPlainObj(savedAnalytics) ? savedAnalytics : {};
    if (!isPlainObj(target.parts)) target.parts = {};
    if (!isPlainObj(target.dailyDone)) target.dailyDone = {};
    for (const p of (analysis && Array.isArray(analysis.partList) ? analysis.partList : [])) {
      if (!p || !hasOwn(PART_META, p.key)) continue;
      const prev = isPlainObj(target.parts[p.key]) ? target.parts[p.key] : { ok: 0, total: 0 };
      target.parts[p.key] = {
        ok: Math.min(100000, (Number(prev.ok) || 0) + (Number(p.ok) || 0)),
        total: Math.min(100000, (Number(prev.total) || 0) + (Number(p.total) || 0)),
      };
    }
    target.attemptsCount = Math.min(10000, (Number(target.attemptsCount) || 0) + 1);
    target.lastAt = now;
    const words = Array.isArray(weakWords)
      ? weakWords.map((x) => (typeof x === "string" ? x : (x && x.w) || "")).filter(Boolean).slice(0, 24)
      : [];
    if (words.length) target.lastWeakWords = words;
    const dk = localDayKey(now);
    target.dailyDone[dk] = Math.min(1000, (Number(target.dailyDone[dk]) || 0) + 1);
    target.dailyDone = pruneDailyMap(target.dailyDone, 60);
    return target;
  }

  function recordExamReviewAction(savedAnalytics, now = Date.now()) {
    const target = isPlainObj(savedAnalytics) ? savedAnalytics : {};
    if (!isPlainObj(target.dailyDone)) target.dailyDone = {};
    const dk = localDayKey(now);
    target.dailyDone[dk] = Math.min(1000, (Number(target.dailyDone[dk]) || 0) + 1);
    target.dailyDone = pruneDailyMap(target.dailyDone, 60);
    target.lastAt = Math.max(Number(target.lastAt) || 0, now);
    return target;
  }

  // Daily mini set: 5 listening + 5 reading questions sampled from the loaded tests.
  // Deterministic per dayKey; questions in seenMap ("testId:qid" -> dayKey) are used last.
  const DAILY_PLAN = { listen_dialogue: 3, listen_passage: 2, read_cloze: 2, read_comp: 3 };
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return h >>> 0;
  }
  // Lean the daily set toward the weaker part of each section (cumulative stats from past submissions):
  // within Nghe and within Đọc, move up to 2 questions from the stronger part to the weaker one (≥1 each, 5 per section).
  function dailyPlanFromAggregate(agg) {
    const plan = Object.assign({}, DAILY_PLAN);
    const parts = {};
    for (const p of (agg && Array.isArray(agg.partList) ? agg.partList : [])) parts[p.key] = p;
    for (const [a, b] of [["listen_dialogue", "listen_passage"], ["read_cloze", "read_comp"]]) {
      const pa = parts[a], pb = parts[b];
      if (!pa || !pb || pa.total < 3 || pb.total < 3) continue;
      const gap = pa.pct - pb.pct;
      if (Math.abs(gap) < 10) continue;
      const shift = Math.abs(gap) >= 30 ? 2 : 1;
      const [weak, strong] = gap < 0 ? [a, b] : [b, a];
      const move = Math.min(shift, plan[strong] - 1);
      plan[weak] += move;
      plan[strong] -= move;
    }
    return plan;
  }

  function buildDailyMiniTest(tests, dayKey, seenMap, planOverride) {
    const plan = isPlainObj(planOverride) ? planOverride : DAILY_PLAN;
    const list = Array.isArray(tests) ? tests.filter((t) => t && t.id && Array.isArray(t.questions)) : [];
    const seen = isPlainObj(seenMap) ? seenMap : {};
    const dk = String(dayKey || localDayKey());
    const pools = { listen_dialogue: [], listen_passage: [], read_cloze: [], read_comp: [] };
    list.forEach((t, ti) => {
      for (const q of t.questions) {
        if (!q || !Array.isArray(q.options) || q.ans === undefined) continue;
        if (q.section === "listening" && !(Array.isArray(q.audioFiles) && q.audioFiles.length) && !q.dialogue && !q.audio) continue;
        const pk = classifyQuestionPart(q);
        const key = `${t.id}:${q.id}`;
        pools[pk].push({ t, ti, q, key, seen: hasOwn(seen, key) ? 1 : 0, h: hashStr(dk + "|" + key) });
      }
    });
    const pickFrom = (pk, n, taken) => {
      const pool = pools[pk].filter((c) => !taken.has(c.key)).sort((a, b) => (a.seen - b.seen) || (a.h - b.h));
      const out = [];
      const usedGroups = new Set();
      for (const c of pool) {
        if (out.length >= n) break;
        const gk = c.q.section === "listening" && Array.isArray(c.q.group) ? `${c.t.id}:${c.q.group.join(",")}` : "";
        if (gk && usedGroups.has(gk)) continue;
        if (gk) usedGroups.add(gk);
        out.push(c);
      }
      out.forEach((c) => taken.add(c.key));
      return out;
    };
    const fill = (keys, total) => {
      const taken = new Set();
      let got = [];
      keys.forEach((k) => { got = got.concat(pickFrom(k, Number(plan[k]) || 0, taken)); });
      for (const k of keys) { if (got.length >= total) break; got = got.concat(pickFrom(k, total - got.length, taken)); }
      return got.slice(0, total);
    };
    const listenPicked = fill(["listen_dialogue", "listen_passage"], 5);
    const readPicked = fill(["read_cloze", "read_comp"], 5);
    const clone = (c, id) => {
      const q = c.q;
      const nq = Object.assign({}, q, {
        id,
        srcTestId: c.t.id,
        srcId: q.id,
        srcKey: c.key,
        srcLabel: `Đề ${c.ti + 1} · ${q.section === "listening" ? "Nghe" : "Đọc"} câu ${q.qNum || q.id}`,
      });
      if (q.section === "listening") {
        delete nq.group;
        nq.context = `Trích từ ${nq.srcLabel} • Nhấn nút Loa để nghe.`;
      }
      return nq;
    };
    const questions = listenPicked.map((c, i) => clone(c, 1001 + i)).concat(readPicked.map((c, i) => clone(c, 2001 + i)));
    return {
      id: `daily_${dk}`,
      isDaily: true,
      dayKey: dk,
      title: `Luyện nhanh hôm nay · ${questions.length} câu`,
      shortTitle: "Luyện nhanh",
      band: "Band B",
      totalQ: questions.length,
      listeningCount: listenPicked.length,
      readingCount: readPicked.length,
      durationSec: 15 * 60,
      plan: Object.assign({}, plan),
      questions,
    };
  }
  function markDailySeen(seenMap, test, dayKey, cap = 2000) {
    const out = isPlainObj(seenMap) ? Object.assign({}, seenMap) : {};
    const dk = String(dayKey || localDayKey());
    const qs = test && Array.isArray(test.questions) ? test.questions : [];
    for (const q of qs) if (q && q.srcKey) out[q.srcKey] = dk;
    const keys = Object.keys(out);
    if (keys.length > cap) keys.sort((a, b) => String(out[a]).localeCompare(String(out[b]))).slice(0, keys.length - cap).forEach((k) => delete out[k]);
    return out;
  }

  const api = {
    buildDailyMiniTest,
    dailyPlanFromAggregate,
    markDailySeen,
    PART_ORDER,
    PART_META,
    localDayKey,
    classifyQuestionPart,
    analyzeExamAttempt,
    extractWeakVocabFromMistakes,
    summarizeAggregateParts,
    recordExamSubmission,
    recordExamReviewAction,
    pruneDailyMap,
  };

  if (typeof root !== "undefined") root.ExamAnalytics = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
