"use strict";
// TOCFL exam roadmap (Nghe–Đọc 6–7/3/2027): phases, countdown, registration window, daily goal suggestions, readiness.
(function (root) {
  function isPlainObj(o) {
    return Boolean(o && typeof o === "object" && !Array.isArray(o));
  }

  const PLAN_2027_03 = {
    id: "tocfl-2027-03",
    examDate: "2027-03-06",
    examDateEnd: "2027-03-07",
    regStart: "2027-01-18",
    regEnd: "2027-01-29",
    regNoticeFrom: "2027-01-11",
    scoreDate: "2027-03-26",
    regUrl: "https://tocfl.edu.tw/",
    phases: [
      {
        key: "p1", n: 1, name: "Nền tảng", start: "2026-12-16", end: "2027-01-10",
        focus: "Đã vững A2: học nhanh hết từ B1 còn thiếu và 30 mẫu ngữ pháp B1, ôn lại từ A2 hay quên.",
        goals: { newPerDay: 30, reviewPerDay: 150, grammarPerDay: 2, dictPerDay: 1, writePerDay: 3, trapsPerDay: 15, listenPerDay: 15, examPerDay: 1 },
        mockWeekdays: [],
      },
      {
        key: "p2", n: 2, name: "Chắc B1", start: "2027-01-11", end: "2027-02-07",
        focus: "Chốt B1, chuyển sang từ B2 hay gặp và ngữ pháp B2. Đăng ký thi 18–29/1. Chủ nhật làm 1 đề đầy đủ.",
        goals: { newPerDay: 30, reviewPerDay: 180, grammarPerDay: 2, dictPerDay: 1, writePerDay: 3, trapsPerDay: 15, listenPerDay: 20, examPerDay: 1 },
        mockWeekdays: [0],
      },
      {
        key: "p3", n: 3, name: "Lên B2 + luyện đề", start: "2027-02-08", end: "2027-02-27",
        focus: "Đẩy B2: từ yếu rút ra từ câu sai, hết 25 mẫu ngữ pháp B2. Thứ Tư và Chủ nhật làm đề đầy đủ rồi làm lại câu sai.",
        goals: { newPerDay: 25, reviewPerDay: 200, grammarPerDay: 2, dictPerDay: 1, writePerDay: 3, trapsPerDay: 20, listenPerDay: 20, examPerDay: 1 },
        mockWeekdays: [0, 3],
      },
      {
        key: "p4", n: 4, name: "Nước rút", start: "2027-02-28", end: "2027-03-05",
        focus: "Không học từ mới. Ôn từ yếu và câu từng sai. 28/2 thi thử tổng, 5/3 học nhẹ.",
        goals: { newPerDay: 1, reviewPerDay: 250, grammarPerDay: 1, dictPerDay: 1, writePerDay: 1, trapsPerDay: 15, listenPerDay: 15, examPerDay: 1 },
        mockDates: ["2027-02-28"],
        mockWeekdays: [],
      },
    ],
    // Indicative cut scores (Band B paper test score tables already used in Thi thử)
    cut: { B1: { listen: 46, read: 48 }, B2: { listen: 61, read: 64 } },
    // Cumulative TOCFL vocabulary needed per target band
    vocabBands: { B1: ["Novice 1", "Novice 2", "A1", "A2", "B1"], B2: ["Novice 1", "Novice 2", "A1", "A2", "B1", "B2"] },
  };

  const DK_RE = /^\d{4}-\d{2}-\d{2}$/;
  function dayNum(dk) {
    if (!DK_RE.test(String(dk || ""))) return NaN;
    const [y, m, d] = String(dk).split("-").map(Number);
    return Math.round(Date.UTC(y, m - 1, d) / 86400000);
  }
  function daysUntil(fromDk, toDk) {
    return dayNum(toDk) - dayNum(fromDk);
  }
  function weekdayOf(dk) {
    const n = dayNum(dk);
    return Number.isFinite(n) ? (((n + 4) % 7) + 7) % 7 : -1; // 1970-01-01 was a Thursday (4)
  }
  function localDayKey(now = Date.now()) {
    if (typeof root !== "undefined" && typeof root.dayKey === "function") return root.dayKey(now);
    const d = new Date(now);
    if (d.getHours() < 4) d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  // "pre" | phase object | "exam" | "done"
  function phaseFor(dk, plan = PLAN_2027_03) {
    const n = dayNum(dk);
    if (!Number.isFinite(n)) return null;
    const ph = plan.phases;
    if (n < dayNum(ph[0].start)) return Object.assign({ status: "phase" }, ph[0]);
    for (const p of ph) if (n >= dayNum(p.start) && n <= dayNum(p.end)) return Object.assign({ status: "phase" }, p);
    if (n <= dayNum(plan.examDateEnd)) return { status: "exam", key: "exam", n: 5, name: "Ngày thi", focus: "Ngủ đủ, mang giấy tờ, đến sớm 30 phút.", mockWeekdays: [] };
    return { status: "done", key: "done", n: 6, name: "Đã thi xong", focus: `Kết quả công bố ngày ${plan.scoreDate.split("-").reverse().join("/")}.`, mockWeekdays: [] };
  }

  function isMockDay(dk, plan = PLAN_2027_03) {
    const p = phaseFor(dk, plan);
    if (!p || p.status !== "phase") return false;
    if (Array.isArray(p.mockDates) && p.mockDates.includes(dk)) return true;
    return (p.mockWeekdays || []).includes(weekdayOf(dk));
  }

  // All mock days from dk to the end of the roadmap (for the weekly calendar)
  function mockDaysBetween(fromDk, toDk, plan = PLAN_2027_03) {
    const out = [];
    const a = dayNum(fromDk), b = dayNum(toDk);
    for (let n = a; n <= b; n++) {
      const d = new Date(n * 86400000);
      const dk = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
      if (isMockDay(dk, plan)) out.push(dk);
    }
    return out;
  }

  function registrationStatus(dk, registered = false, plan = PLAN_2027_03) {
    const n = dayNum(dk);
    if (registered) return { state: "registered", label: "Đã đăng ký thi" };
    if (n < dayNum(plan.regNoticeFrom)) return { state: "later", label: `Đăng ký thi mở từ 18/1 đến 29/1/2027`, daysToOpen: dayNum(plan.regStart) - n };
    if (n < dayNum(plan.regStart)) return { state: "soon", label: `Còn ${dayNum(plan.regStart) - n} ngày nữa mở đăng ký (18/1)`, daysToOpen: dayNum(plan.regStart) - n };
    if (n <= dayNum(plan.regEnd)) return { state: "open", label: `Đang mở đăng ký · còn ${dayNum(plan.regEnd) - n + 1} ngày (hạn 29/1)`, daysLeft: dayNum(plan.regEnd) - n + 1 };
    return { state: "closed", label: "Đã hết hạn đăng ký chính thức (có thể còn đợt bổ sung nếu còn chỗ)" };
  }

  const GOAL_LIMITS = {
    newPerDay: [1, 200], reviewPerDay: [5, 500], grammarPerDay: [1, 20], dictPerDay: [1, 10],
    writePerDay: [1, 50], trapsPerDay: [3, 50], listenPerDay: [3, 50], examPerDay: [1, 5],
  };
  function clampGoals(g) {
    const out = {};
    for (const [k, [lo, hi]] of Object.entries(GOAL_LIMITS)) {
      const v = Math.round(Number(g && g[k]));
      out[k] = Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo;
    }
    return out;
  }

  // Phase goals. Learner is already near B1: the B1 words still missing should be finished inside the current
  // phase (by 10/1 in phase 1), then the same pace continues on B2 words. Never below the phase base pace.
  function suggestedGoals(phase, opts = {}, plan = PLAN_2027_03) {
    if (!phase || phase.status !== "phase") return null;
    const g = Object.assign({}, phase.goals);
    const today = opts.today;
    const remB1 = Number(opts.remainingB1);
    const remB2 = Number(opts.remainingB2);
    if (today && (phase.key === "p1" || phase.key === "p2") && Number.isFinite(remB1) && remB1 > 0) {
      const days = Math.max(1, daysUntil(today, phase.end) + 1);
      g.newPerDay = Math.max(phase.goals.newPerDay, Math.min(40, Math.ceil(remB1 / days)));
    } else if (phase.key === "p3" && Number.isFinite(remB2) && remB2 <= 0) {
      g.newPerDay = 10;
    }
    return clampGoals(g);
  }

  function goalsDiffer(current, suggested) {
    if (!suggested) return false;
    return Object.keys(GOAL_LIMITS).some((k) => Math.round(Number(current && current[k])) !== suggested[k]);
  }

  // coverage: { [band]: { learned, total } }; history: tocfl_history attempts (newest first)
  function readiness(coverage, history, plan = PLAN_2027_03) {
    const cov = isPlainObj(coverage) ? coverage : {};
    const sumBands = (bands) => bands.reduce((acc, b) => {
      const c = cov[b] || {};
      acc.learned += Math.max(0, Number(c.learned) || 0);
      acc.total += Math.max(0, Number(c.total) || 0);
      return acc;
    }, { learned: 0, total: 0 });
    const vB1 = sumBands(plan.vocabBands.B1);
    const vB2 = sumBands(plan.vocabBands.B2);
    const full = (Array.isArray(history) ? history : []).filter((h) => h && !String(h.testId || "").startsWith("daily_") && Number.isFinite(Number(h.listenScaled)) && Number.isFinite(Number(h.readScaled)));
    const last = full.slice(0, 2);
    const avg = (k) => (last.length ? Math.round(last.reduce((a, h) => a + Number(h[k]), 0) / last.length) : null);
    const listen = avg("listenScaled");
    const read = avg("readScaled");
    const skillLabel = (v, kind) => {
      if (v === null) return "Chưa có đề đầy đủ";
      if (v >= plan.cut.B2[kind]) return "Đạt mức B2";
      if (v >= plan.cut.B1[kind]) return "Đạt mức B1";
      if (v >= plan.cut.B1[kind] - 8) return "Gần B1";
      return "Chưa đạt B1";
    };
    return {
      vocab: {
        B1: { learned: vB1.learned, total: vB1.total, pct: vB1.total ? Math.round((vB1.learned / vB1.total) * 100) : 0, remaining: Math.max(0, vB1.total - vB1.learned) },
        B2: { learned: vB2.learned, total: vB2.total, pct: vB2.total ? Math.round((vB2.learned / vB2.total) * 100) : 0, remaining: Math.max(0, vB2.total - vB2.learned) },
      },
      mocks: full.length,
      listen, read,
      listenLabel: skillLabel(listen, "listen"),
      readLabel: skillLabel(read, "read"),
      trend: full.slice(0, 10).reverse().map((h) => ({ date: h.date || "", testTitle: h.testTitle || h.testId || "", listen: Number(h.listenScaled), read: Number(h.readScaled) })),
    };
  }

  // Which full test to take on a mock day: first one never submitted, else the lowest-scoring one (redo).
  function pickMockTest(tests, history) {
    const list = (Array.isArray(tests) ? tests : []).filter((t) => t && t.id && !String(t.id).startsWith("daily_"));
    if (!list.length) return null;
    const hist = (Array.isArray(history) ? history : []).filter((h) => h && h.testId);
    const done = new Set(hist.map((h) => h.testId));
    const fresh = list.find((t) => !done.has(t.id));
    if (fresh) return { test: fresh, redo: false };
    const best = {};
    for (const h of hist) {
      const s = Number(h.listenScaled) + Number(h.readScaled);
      if (Number.isFinite(s)) best[h.testId] = Math.max(best[h.testId] ?? -1, s);
    }
    const sorted = list.slice().sort((a, b) => (best[a.id] ?? -1) - (best[b.id] ?? -1));
    return { test: sorted[0], redo: true };
  }

  // ---------- Weekly report: this week (today and the 6 days before) vs the 7 days before that ----------
  function dkFromNum(n) {
    const d = new Date(n * 86400000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  }
  function weekDays(todayDk) {
    const t = dayNum(todayDk);
    const cur = [], prev = [];
    for (let i = 6; i >= 0; i--) cur.push(dkFromNum(t - i));
    for (let i = 13; i >= 7; i--) prev.push(dkFromNum(t - i));
    return { cur, prev };
  }
  // src: { stats: {dk: {reviews,newCards}}, traps: {dk: n}, tones: {dk: n}, history: [{testId, at, score, total, readSec}],
  //        mistakes: {key: {w, x}}, dayKeyOf: (ts) => dk }
  function weeklyReport(todayDk, src) {
    const { cur, prev } = weekDays(todayDk);
    const s = src || {};
    const dkOf = typeof s.dayKeyOf === "function" ? s.dayKeyOf : (ts) => localDayKey(ts);
    const sumMap = (m, days, field) => days.reduce((a, d) => {
      const v = m && m[d];
      return a + (field ? (Number(v && v[field]) || 0) : (Number(v) || 0));
    }, 0);
    const activeDays = (days) => days.filter((d) => (Number(s.stats && s.stats[d] && s.stats[d].reviews) || 0) + (Number(s.traps && s.traps[d]) || 0) + (Number(s.tones && s.tones[d]) || 0) > 0
      || (s.history || []).some((h) => h && ((h.at && dkOf(h.at) === d) || String(h.testId || "") === `daily_${d}`))).length;
    const exams = (days) => {
      const set = new Set(days);
      const rows = (Array.isArray(s.history) ? s.history : []).filter((h) => h && h.total > 0 && (String(h.testId || "").startsWith("daily_") ? set.has(String(h.testId).slice(6)) : (h.at && set.has(dkOf(h.at)))));
      const pct = rows.length ? Math.round(rows.reduce((a, h) => a + (h.score / h.total) * 100, 0) / rows.length) : null;
      const paced = rows.filter((h) => Number(h.readSec) > 0);
      const readSec = paced.length ? Math.round(paced.reduce((a, h) => a + Number(h.readSec), 0) / paced.length) : null;
      return { n: rows.length, pct, readSec };
    };
    const mk = (days) => {
      const set = new Set(days);
      let added = 0, cleared = 0;
      for (const r of Object.values(s.mistakes || {})) {
        if (!r) continue;
        if (r.w && set.has(dkOf(r.w))) added++;
        if (r.x && set.has(dkOf(r.x))) cleared++;
      }
      return { added, cleared };
    };
    const side = (days) => ({
      activeDays: activeDays(days),
      reviews: sumMap(s.stats, days, "reviews"),
      newCards: sumMap(s.stats, days, "newCards"),
      traps: sumMap(s.traps, days),
      tones: sumMap(s.tones, days),
      exam: exams(days),
      mistakes: mk(days),
    });
    return { from: cur[0], to: cur[6], cur: side(cur), prev: side(prev) };
  }

  const api = {
    weekDays,
    weeklyReport,
    PLAN_2027_03,
    GOAL_LIMITS,
    dayNum,
    daysUntil,
    weekdayOf,
    localDayKey,
    phaseFor,
    isMockDay,
    mockDaysBetween,
    registrationStatus,
    suggestedGoals,
    goalsDiffer,
    clampGoals,
    readiness,
    pickMockTest,
  };

  if (typeof root !== "undefined") root.ExamPlan = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
