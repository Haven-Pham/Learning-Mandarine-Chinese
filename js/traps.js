"use strict";
// D1: TOCFL Trap Lab (#luyen-bay)
// Tab 1: Từ dễ nhầm & Cận nghĩa (data/confusable_words.json — 45 sets / 90 questions)
// Tab 2: Bắt & Sửa lỗi ngữ pháp (auto-generated from all 108 patterns in data/ngu-phap.json)
// Tab 3: Phân biệt chữ Phồn thể hình gần giống 形近字 (data/confusable_hanzi.json — 36 groups / 72 questions)
(function (root) {
  function isPlainObj(o) {
    return Boolean(o && typeof o === "object" && !Array.isArray(o));
  }

  function shuffleDet(arr, seed = 1) {
    const a = arr.slice();
    let s = (Number(seed) || 1) >>> 0;
    for (let i = a.length - 1; i > 0; i--) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const j = s % (i + 1);
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function buildConfusableQueue(sets, bandFilter = "all", okMap = {}, preferWeak = true, seed = 1) {
    const out = [];
    for (const set of Array.isArray(sets) ? sets : []) {
      if (!set || !Array.isArray(set.questions)) continue;
      if (bandFilter !== "all" && set.band !== bandFilter) continue;
      set.questions.forEach((q, qi) => {
        const qKey = `${set.id}_${qi}`;
        out.push({
          key: qKey,
          setId: set.id,
          band: set.band,
          words: set.words || [],
          diff: set.diff || "",
          sentence: q.sentence || "",
          vn: q.vn || "",
          answer: q.answer || "",
          okCount: Number(okMap[set.id] || 0),
        });
      });
    }
    const shuffled = shuffleDet(out, seed);
    if (preferWeak) {
      shuffled.sort((a, b) => a.okCount - b.okCount);
    }
    return shuffled;
  }

  function buildGrammarErrQuestions(grammarItems, bandFilter = "all", okMap = {}, mode = "pick_correct", seed = 1) {
    const out = [];
    for (const g of Array.isArray(grammarItems) ? grammarItems : []) {
      if (!g || !g.id || !g.wrong || !g.wrong.zh || !Array.isArray(g.examples) || !g.examples.length) continue;
      // Skip entries whose wrong.zh contains inline Vietnamese/Latin pragmatic notes (would leak answer)
      if (/[a-zA-ZÀ-ỹ]/.test(String(g.wrong.zh))) continue;
      if (bandFilter !== "all" && g.band !== bandFilter) continue;
      const ex = g.examples.find((e) => e && e.zh) || g.examples[0];
      if (!ex || !ex.zh) continue;
      const hashSeed = [...g.id].reduce((acc, ch) => acc + ch.charCodeAt(0), seed * 17);
      const wrongFirst = hashSeed % 2 === 0;
      if (mode === "true_false") {
        const showWrong = hashSeed % 2 === 0;
        out.push({
          id: g.id,
          band: g.band || "",
          name: g.name || "",
          formula: g.formula || "",
          mode: "true_false",
          shownZh: showWrong ? g.wrong.zh : ex.zh,
          shownPy: showWrong ? (g.wrong.py || "") : (ex.py || ""),
          isCorrectSentence: !showWrong,
          correctZh: ex.zh,
          correctPy: ex.py || "",
          correctVn: ex.vn || "",
          wrongZh: g.wrong.zh,
          wrongPy: g.wrong.py || "",
          moreExamples: g.examples.filter((e) => e && e.zh && e !== ex).slice(0, 2).map((e) => ({ zh: e.zh, py: e.py || "", vn: e.vn || "" })),
          reason: g.wrong.reason || "",
          okCount: Number(okMap[g.id] || 0),
        });
      } else {
        const opts = wrongFirst
          ? [{ zh: g.wrong.zh, py: g.wrong.py || "", ok: false }, { zh: ex.zh, py: ex.py || "", ok: true }]
          : [{ zh: ex.zh, py: ex.py || "", ok: true }, { zh: g.wrong.zh, py: g.wrong.py || "", ok: false }];
        out.push({
          id: g.id,
          band: g.band || "",
          name: g.name || "",
          formula: g.formula || "",
          mode: "pick_correct",
          options: opts,
          correctIdx: wrongFirst ? 1 : 0,
          correctZh: ex.zh,
          correctPy: ex.py || "",
          correctVn: ex.vn || "",
          wrongZh: g.wrong.zh,
          wrongPy: g.wrong.py || "",
          moreExamples: g.examples.filter((e) => e && e.zh && e !== ex).slice(0, 2).map((e) => ({ zh: e.zh, py: e.py || "", vn: e.vn || "" })),
          reason: g.wrong.reason || "",
          okCount: Number(okMap[g.id] || 0),
        });
      }
    }
    const shuffled = shuffleDet(out, seed);
    shuffled.sort((a, b) => a.okCount - b.okCount);
    return shuffled;
  }

  function buildHanziTrapQueue(groups, bandFilter = "all", okMap = {}, preferWeak = true, seed = 1) {
    const out = [];
    for (const grp of Array.isArray(groups) ? groups : []) {
      if (!grp || !Array.isArray(grp.questions) || !Array.isArray(grp.chars)) continue;
      if (bandFilter !== "all" && grp.band !== bandFilter) continue;
      grp.questions.forEach((q, qi) => {
        out.push({
          key: `${grp.id}_${qi}`,
          groupId: grp.id,
          band: grp.band,
          chars: grp.chars,
          sentence: q.sentence || "",
          vn: q.vn || "",
          answer: q.answer || "",
          okCount: Number(okMap[grp.id] || 0),
        });
      });
    }
    const shuffled = shuffleDet(out, seed);
    if (preferWeak) shuffled.sort((a, b) => a.okCount - b.okCount);
    return shuffled;
  }

  // "Đã làm" tracking: every answered question gets a key in saved.done so it is not served again.
  function doneKeyOf(tab, q) {
    if (!q) return "";
    if (tab === "grammar") return `g:${q.id}`;
    return `${tab === "hanzi" ? "h" : "w"}:${q.key}`;
  }
  function splitByDone(list, tab, doneMap) {
    const done = isPlainObj(doneMap) ? doneMap : {};
    const todo = [], did = [];
    for (const q of Array.isArray(list) ? list : []) (done[doneKeyOf(tab, q)] ? did : todo).push(q);
    return { todo, did };
  }
  function markDone(doneMap, key, now = Date.now(), cap = 1000) {
    const out = isPlainObj(doneMap) ? doneMap : {};
    if (!key) return out;
    if (!out[key]) out[key] = now;
    const keys = Object.keys(out);
    if (keys.length > cap) keys.sort((a, b) => out[a] - out[b]).slice(0, keys.length - cap).forEach((k) => delete out[k]);
    return out;
  }

  function computeTrapsSummary(saved) {
    const s = isPlainObj(saved) ? saved : {};
    const countMastered = (m) => Object.values(isPlainObj(m) ? m : {}).filter((v) => Number(v) > 0).length;
    const totalOk = Number(s.totalOk || 0);
    const totalAttempts = Math.max(totalOk, Number(s.totalAttempts || 0));
    const accuracy = totalAttempts > 0 ? Math.round((totalOk / totalAttempts) * 100) : 0;
    return {
      confusableDone: countMastered(s.confusableOk),
      grammarDone: countMastered(s.grammarErrOk),
      hanziDone: countMastered(s.hanziOk),
      bestStreak: Number(s.bestStreak || 0),
      totalOk,
      totalAttempts,
      accuracy,
    };
  }

  // ===================== BROWSER RUNTIME =====================
  let cache = { words: null, hanzi: null, grammar: null };
  let loadP = null;

  async function loadAllData(getJSON) {
    if (cache.words && cache.hanzi && cache.grammar) return cache;
    if (!loadP) {
      loadP = Promise.all([
        getJSON("data/confusable_words.json").catch(() => null),
        getJSON("data/confusable_hanzi.json").catch(() => null),
        getJSON("data/ngu-phap.json").catch(() => null),
      ]).then(([words, hanzi, grammar]) => {
        const wOk = Array.isArray(words) && words.length > 0;
        const hOk = Array.isArray(hanzi) && hanzi.length > 0;
        const gOk = Array.isArray(grammar) && grammar.length > 0;
        if (wOk) cache.words = words;
        if (hOk) cache.hanzi = hanzi;
        if (gOk) cache.grammar = grammar;
        if (!wOk || !hOk || !gOk) loadP = null;
        return {
          words: cache.words || [],
          hanzi: cache.hanzi || [],
          grammar: cache.grammar || [],
        };
      });
    }
    return loadP;
  }

  function localDayKey(ts = Date.now()) {
    if (typeof root !== "undefined" && typeof root.dayKey === "function") return root.dayKey(ts);
    const d = new Date(ts);
    if (d.getHours() < 4) d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function pruneDailyMap(m, maxDays = 60) {
    const rows = Object.entries(isPlainObj(m) ? m : {}).filter(([k, v]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && Number(v) > 0);
    rows.sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
    const out = {};
    for (const [k, v] of rows.slice(0, maxDays)) out[k] = Math.round(Number(v));
    return out;
  }

  // Sync replaces S.settings with a fresh object; read it live so answers after a sync are not written to a stale copy.
  function liveSaved(read) {
    return new Proxy({}, {
      get: (_, k) => read()[k],
      set: (_, k, v) => { read()[k] = v; return true; },
      has: (_, k) => k in read(),
      deleteProperty: (_, k) => delete read()[k],
      ownKeys: () => Reflect.ownKeys(read()),
      getOwnPropertyDescriptor: (_, k) => { const d = Object.getOwnPropertyDescriptor(read(), k); if (d) d.configurable = true; return d; },
    });
  }

  function getTrapsSaved(S) {
    if (!isPlainObj(S.settings)) S.settings = {};
    if (!isPlainObj(S.settings.traps)) S.settings.traps = {};
    const t = S.settings.traps;
    if (!isPlainObj(t.confusableOk)) t.confusableOk = {};
    if (!isPlainObj(t.grammarErrOk)) t.grammarErrOk = {};
    if (!isPlainObj(t.hanziOk)) t.hanziOk = {};
    if (!isPlainObj(t.dailyDone)) t.dailyDone = {};
    if (!isPlainObj(t.done)) t.done = {};
    if (typeof t.bestStreak !== "number" || !Number.isFinite(t.bestStreak)) t.bestStreak = 0;
    if (typeof t.totalOk !== "number" || !Number.isFinite(t.totalOk)) t.totalOk = 0;
    if (typeof t.totalAttempts !== "number" || !Number.isFinite(t.totalAttempts)) t.totalAttempts = 0;
    return t;
  }

  async function render(arg, ctx) {
    const { S, esc, fmt, getJSON, speak, saveSettings, setView } = ctx;
    const renderSeq = (window._trapsRenderSeq = (window._trapsRenderSeq || 0) + 1);
    window.onkeydown = null;

    if (!S.trapsUI) {
      S.trapsUI = {
        tab: "words", // words | grammar | hanzi
        wordBand: "all",
        grammarBand: "all",
        grammarMode: "pick_correct", // pick_correct | true_false
        hanziBand: "all",
        preferWeak: true,
        showVnHint: false, // Vietnamese gloss often gives the answer away: shown after answering unless toggled on
        seed: 1,
        idx: { words: 0, grammar: 0, hanzi: 0 },
        answered: null, // { choice, ok }
        streak: 0,
        queues: { words: null, grammar: null, hanzi: null },
        qKeys: { words: "", grammar: "", hanzi: "" },
      };
    }
    const ui = S.trapsUI;
    if (!isPlainObj(ui.reviewDone)) ui.reviewDone = { words: false, grammar: false, hanzi: false };

    const prevTab = ui.tab;
    const rawArg = String(arg || "").trim();
    if (rawArg === "tu-nham") ui.tab = "words";
    else if (rawArg === "ngu-phap") ui.tab = "grammar";
    else if (rawArg === "hinh-gan-giong") ui.tab = "hanzi";
    if (ui.tab !== prevTab) ui.answered = null;

    const data = await loadAllData(getJSON);
    if (window._trapsRenderSeq !== renderSeq) return;
    const curH = location.hash || "";
    if (curH !== "#luyen-bay" && !curH.startsWith("#luyen-bay/")) return;

    const saved = liveSaved(() => getTrapsSaved(S));
    const persist = () => {
      saveSettings().catch((e) => console.error("Failed to save traps progress:", e));
      if (window.Sync && typeof window.Sync.onCardGraded === "function") window.Sync.onCardGraded();
    };

    const summary = computeTrapsSummary(saved);
    const todayKey = localDayKey();
    const trapsTodayNow = Number(saved.dailyDone && saved.dailyDone[todayKey]) || 0;
    const trapsTargetNow = typeof ctx.dailyTrapsTarget === "function" ? ctx.dailyTrapsTarget() : 10;
    const trapsTodayDone = trapsTodayNow >= trapsTargetNow;
    const tabBtn = (id, key, icon, label) => {
      const act = ui.tab === key;
      return `<button type="button" role="tab" id="${id}" aria-selected="${act ? "true" : "false"}" aria-controls="trapsBody" class="min-h-[44px] px-4 py-2 rounded-xl text-sm font-semibold inline-flex items-center gap-2 transition-colors ${act ? "bg-primary-container text-on-primary shadow-sm" : "bg-paper-card text-on-surface-variant border border-border-subtle hover:bg-surface-container-high hover:text-on-surface"}">
        <span class="material-symbols-outlined text-[18px]" aria-hidden="true">${icon}</span>
        <span>${esc(label)}</span>
      </button>`;
    };

    const activeTabId = ui.tab === "grammar" ? "trTabGrammar" : (ui.tab === "hanzi" ? "trTabHanzi" : "trTabWords");

    setView(`
      <div class="max-w-6xl mx-auto px-margin-mobile md:px-margin py-space-lg w-full flex flex-col gap-space-lg">
        <section class="bg-paper-card rounded-2xl p-5 md:p-6 border border-border-subtle shadow-sm flex flex-col gap-4">
          <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div class="flex flex-col gap-1.5 min-w-0">
              <div class="flex items-start gap-2.5 min-w-0">
                <span class="w-1.5 h-6 mt-1 rounded-full bg-primary-container shrink-0"></span>
                <div class="flex items-baseline gap-2 flex-wrap min-w-0">
                  <h1 class="font-headline-lg text-headline-lg text-on-surface font-semibold m-0">Luyện bẫy TOCFL</h1>
                  <span class="font-serif text-lg font-semibold text-primary whitespace-nowrap" lang="zh-Hant">辨析 · 改錯 · 形近字</span>
                  <span id="trapsTodayGoalPill" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-code font-semibold ${trapsTodayDone ? "bg-jade-subtle border-secondary/30 text-secondary" : "bg-paper-base border-border-subtle text-on-surface-variant"}" title="Nhiệm vụ luyện bẫy TOCFL hôm nay">
                    ${trapsTodayDone ? `✓ Xong mục tiêu ngày (${fmt(trapsTodayNow)}/${fmt(trapsTargetNow)} câu)` : `Hôm nay: ${fmt(trapsTodayNow)}/${fmt(trapsTargetNow)} câu`}
                  </span>
                </div>
              </div>
              <p class="font-body-sm text-on-surface-variant m-0 max-w-2xl">
                Chuyên trị 3 điểm mất điểm nhiều nhất ở Band A2–B2: phân biệt từ cận nghĩa, bắt lỗi ngữ pháp điển hình của người Việt và nhận diện chữ Phồn thể hình gần giống.
              </p>
            </div>
            <div class="grid grid-cols-3 gap-2.5 shrink-0">
              <div class="px-3 py-2.5 rounded-xl bg-paper-base border border-border-subtle text-center">
                <div class="font-code text-lg font-bold text-on-surface tabular-nums" id="trKpiDone">${fmt(summary.confusableDone + summary.grammarDone + summary.hanziDone)}</div>
                <div class="text-xs font-medium text-on-surface-variant">Bẫy đã vượt</div>
              </div>
              <div class="px-3 py-2.5 rounded-xl bg-jade-subtle border border-secondary/25 text-center">
                <div class="font-code text-lg font-bold text-secondary tabular-nums" id="trKpiAcc">${summary.totalAttempts ? `${summary.accuracy}%` : "—"}</div>
                <div class="text-xs font-medium text-secondary">Độ chính xác</div>
              </div>
              <div class="px-3 py-2.5 rounded-xl bg-amber-subtle border border-tertiary/25 text-center">
                <div class="font-code text-lg font-bold text-tertiary tabular-nums" id="trKpiStreak">${fmt(ui.streak)} / ${fmt(summary.bestStreak)}</div>
                <div class="text-xs font-medium text-tertiary">Chuỗi đúng</div>
              </div>
            </div>
          </div>

          <div class="chip-scroll flex items-center gap-2 flex-wrap pt-2 border-t border-border-subtle" role="tablist" aria-label="Nhóm bài luyện bẫy TOCFL">
            ${tabBtn("trTabWords", "words", "compare_arrows", `Từ dễ nhầm (${data.words.length} bộ)`)}
            ${tabBtn("trTabGrammar", "grammar", "rule", `Bắt lỗi ngữ pháp (${buildGrammarErrQuestions(data.grammar, "all", {}, "pick_correct", 1).length} mẫu)`)}
            ${tabBtn("trTabHanzi", "hanzi", "font_download", `Chữ gần giống 形近字 (${data.hanzi.length} nhóm)`)}
          </div>
        </section>

        <div id="trapsBody" role="tabpanel" aria-labelledby="${activeTabId}"></div>
      </div>
    `);

    const switchTab = (key, slug) => {
      if (ui.tab === key) return;
      ui.tab = key;
      ui.answered = null;
      try { history.replaceState(null, "", `#luyen-bay/${slug}`); } catch (e) {}
      render(slug, ctx);
    };
    const b1 = document.getElementById("trTabWords");
    const b2 = document.getElementById("trTabGrammar");
    const b3 = document.getElementById("trTabHanzi");
    if (b1) b1.addEventListener("click", () => switchTab("words", "tu-nham"));
    if (b2) b2.addEventListener("click", () => switchTab("grammar", "ngu-phap"));
    if (b3) b3.addEventListener("click", () => switchTab("hanzi", "hinh-gan-giong"));

    const body = document.getElementById("trapsBody");
    if (!body) return;

    const recordAnswer = (bucketName, itemId, isOk, doneKey) => {
      saved.totalAttempts = (saved.totalAttempts || 0) + 1;
      if (doneKey) saved.done = markDone(saved.done, doneKey);
      if (!isOk && doneKey && window.MistakeBook) window.MistakeBook.recordWrong(window.MistakeBook.getBook(S), doneKey, Date.now());
      const dk = localDayKey();
      saved.dailyDone[dk] = (Number(saved.dailyDone[dk]) || 0) + 1;
      saved.dailyDone = pruneDailyMap(saved.dailyDone, 60);
      if (isOk) {
        saved.totalOk = (saved.totalOk || 0) + 1;
        saved[bucketName][itemId] = (saved[bucketName][itemId] || 0) + 1;
        ui.streak = (ui.streak || 0) + 1;
        if (ui.streak > (saved.bestStreak || 0)) saved.bestStreak = ui.streak;
      } else {
        ui.streak = 0;
      }
      persist();
      const s2 = computeTrapsSummary(saved);
      const kd = document.getElementById("trKpiDone");
      const ka = document.getElementById("trKpiAcc");
      const ks = document.getElementById("trKpiStreak");
      const kp = document.getElementById("trapsTodayGoalPill");
      if (kd) kd.textContent = fmt(s2.confusableDone + s2.grammarDone + s2.hanziDone);
      if (ka) ka.textContent = `${s2.accuracy}%`;
      if (ks) ks.textContent = `${fmt(ui.streak)} / ${fmt(s2.bestStreak)}`;
      if (kp) {
        const curT = Number(saved.dailyDone[dk]) || 0;
        const done = curT >= trapsTargetNow;
        kp.className = `inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-code font-semibold ${done ? "bg-jade-subtle border-secondary/30 text-secondary" : "bg-paper-base border-border-subtle text-on-surface-variant"}`;
        kp.textContent = done ? `✓ Xong mục tiêu ngày (${fmt(curT)}/${fmt(trapsTargetNow)} câu)` : `Hôm nay: ${fmt(curT)}/${fmt(trapsTargetNow)} câu`;
      }
    };

    if (ui.tab === "grammar") {
      renderGrammarTrapTab(body, data.grammar, ui, saved, ctx, recordAnswer);
    } else if (ui.tab === "hanzi") {
      renderHanziTrapTab(body, data.hanzi, ui, saved, ctx, recordAnswer);
    } else {
      renderWordsTrapTab(body, data.words, ui, saved, ctx, recordAnswer);
    }
  }

  function stopTrapAudio() {
    try { if (typeof window._stopListenPlayback === "function") window._stopListenPlayback(); } catch (e) {}
    try { if ("speechSynthesis" in window) window.speechSynthesis.cancel(); } catch (e) {}
  }

  // Queue of not-yet-done questions (or only done ones in "ôn lại" mode) + counts for the progress chip.
  function prepareTabQueue(tab, full, ui, saved) {
    const sp = splitByDone(full, tab, saved.done);
    return { queue: ui.reviewDone[tab] ? sp.did : sp.todo, doneCount: sp.did.length, poolCount: full.length };
  }

  function doneBarHTML(tab, ui, info, esc) {
    const rv = ui.reviewDone[tab];
    return `<div class="flex items-center gap-2 flex-wrap">
      <span class="px-2.5 py-1 rounded-full bg-jade-subtle text-secondary border border-secondary/25 text-xs font-code font-semibold" title="Câu đã làm sẽ không lặp lại">Đã làm ${info.doneCount}/${info.poolCount}</span>
      ${info.doneCount > 0 ? `<button type="button" data-tr-review="${rv ? "0" : "1"}" aria-pressed="${rv ? "true" : "false"}" class="min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border ${rv ? "bg-amber-subtle border-tertiary/30 text-tertiary" : "bg-paper-base border-border-subtle text-on-surface-variant hover:text-on-surface"}">${rv ? "← Về câu mới" : `Ôn lại câu đã làm (${info.doneCount})`}</button>` : ""}
    </div>`;
  }

  function finishedHTML(tab, ui, info, esc) {
    if (!info.poolCount) return `<div class="bg-paper-card rounded-2xl p-8 border border-border-subtle text-center text-sm text-on-surface-variant">Không có câu hỏi nào trong bộ lọc này.</div>`;
    const rv = ui.reviewDone[tab];
    return `<div class="bg-paper-card rounded-2xl p-8 border border-secondary/30 text-center flex flex-col items-center gap-3">
      <span class="material-symbols-outlined text-[40px] text-secondary" aria-hidden="true">task_alt</span>
      <h3 class="font-headline-md text-lg font-bold text-on-surface m-0">${rv ? "Đã ôn hết các câu đã làm" : `Bạn đã làm hết ${info.poolCount} câu trong bộ lọc này`}</h3>
      <p class="text-sm text-on-surface-variant m-0">Các câu đã làm được đánh dấu và không lặp lại. Chọn band khác, hoặc ôn lại những câu đã làm.</p>
      <div class="flex items-center gap-2 flex-wrap justify-center">
        ${rv ? `<button type="button" data-tr-review="0" class="min-h-[44px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold">← Về câu mới</button>`
          : `<button type="button" data-tr-review="1" class="min-h-[44px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold">Ôn lại ${info.doneCount} câu đã làm</button>`}
      </div>
    </div>`;
  }

  function wireReviewButtons(host, tab, ui, rerender) {
    host.querySelectorAll("[data-tr-review]").forEach((b) => {
      b.addEventListener("click", () => {
        ui.reviewDone[tab] = b.dataset.trReview === "1";
        ui.answered = null;
        stopTrapAudio();
        rerender();
      });
    });
  }

  const pyLine = (esc, py, cls = "") => (py ? `<div class="font-code text-sm text-on-surface-variant leading-relaxed ${cls}">${esc(py)}</div>` : "");

  function wordInfoCardsHTML(esc, words, info, answer) {
    return words.map((w) => {
      const it = info[w] || {};
      return `<div class="p-3 rounded-xl bg-paper-card border ${w === answer ? "border-secondary/40" : "border-border-subtle"} flex flex-col gap-1.5 text-xs">
        <div class="flex items-baseline gap-2 flex-wrap">
          <span class="font-serif text-2xl font-bold ${w === answer ? "text-secondary" : "text-on-surface"}" lang="zh-Hant">${esc(w)}</span>
          ${it.py ? `<span class="font-code text-sm text-primary">${esc(it.py)}</span>` : ""}
          ${it.hv ? `<span class="text-on-surface-variant uppercase tracking-wide">${esc(it.hv)}</span>` : ""}
        </div>
        ${it.vn ? `<div class="text-sm text-on-surface"><strong>Nghĩa:</strong> ${esc(it.vn)}</div>` : ""}
        ${it.ng && it.ng.length ? `<div class="text-on-surface-variant">${esc(it.ng[0])}</div>` : ""}
        ${it.us ? `<div class="text-on-surface"><strong>Cách dùng:</strong> ${esc(it.us)}</div>` : ""}
        ${it.ex ? `<div class="mt-1 pl-2 border-l-2 border-primary/30 flex flex-col gap-0.5">
          <span class="font-serif text-base text-on-surface" lang="zh-Hant">${esc(it.ex.zh)}</span>
          ${it.ex.py ? `<span class="font-code text-on-surface-variant">${esc(it.ex.py)}</span>` : ""}
          ${it.ex.vn ? `<span class="text-on-surface-variant italic">${esc(it.ex.vn)}</span>` : ""}
        </div>` : ""}
      </div>`;
    }).join("");
  }

  function renderWordsTrapTab(host, sets, ui, saved, ctx, recordAnswer) {
    const { esc, speak } = ctx;
    const rerender = () => renderWordsTrapTab(host, sets, ui, saved, ctx, recordAnswer);
    const qKey = `${ui.wordBand}|${ui.preferWeak}|${ui.seed}|${ui.reviewDone.words}`;
    const fullW = buildConfusableQueue(sets, ui.wordBand, saved.confusableOk, ui.preferWeak, ui.seed);
    const infoW = prepareTabQueue("words", fullW, ui, saved);
    if (!Array.isArray(ui.queues.words) || ui.qKeys.words !== qKey) {
      ui.queues.words = infoW.queue;
      ui.qKeys.words = qKey;
      ui.idx.words = 0;
      ui.answered = null;
    }
    const qList = ui.queues.words;
    const q = qList[ui.idx.words] || null;
    const ans = ui.answered;
    const sentPy = (q && ans && typeof ctx.sentencePinyin === "function") ? ctx.sentencePinyin(q.sentence.replace("______", q.answer)) : "";
    const siblings = q ? ((sets.find((s) => s && s.id === q.setId) || {}).questions || []).filter((sq) => sq && sq.sentence && sq.sentence !== q.sentence) : [];

    const chip = (val, label) => {
      const act = ui.wordBand === val;
      return `<button type="button" data-tr-wb="${val}" aria-pressed="${act ? "true" : "false"}" class="min-h-[44px] px-3.5 py-2 rounded-full text-xs font-semibold border transition-colors ${act ? "bg-cinnabar-subtle border-primary text-primary" : "bg-paper-card border-border-subtle text-on-surface-variant hover:border-primary/40 hover:text-on-surface"}">${esc(label)}</button>`;
    };

    const filledSentence = q ? q.sentence.replace("______", q.answer) : "";
    const displaySentence = q
      ? (ans
        ? esc(q.sentence).replace("______", `<strong class="px-2 py-0.5 rounded-lg bg-jade-subtle text-secondary font-bold">${esc(q.answer)}</strong>`)
        : esc(q.sentence).replace("______", `<span class="inline-block px-4 py-0.5 mx-0.5 rounded-lg border-b-2 border-primary bg-cinnabar-subtle text-primary font-code text-base">____</span>`))
      : "";

    host.innerHTML = `
      <div class="flex flex-col gap-space-md">
        <section class="bg-paper-card rounded-2xl p-4 border border-border-subtle flex items-center justify-between gap-3 flex-wrap">
          <div class="chip-scroll min-w-0 flex items-center gap-2 flex-wrap">
            ${chip("all", "Tất cả A2–B2")}
            ${chip("A2", "Band A2")}
            ${chip("B1", "Band B1")}
            ${chip("B2", "Band B2")}
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            ${doneBarHTML("words", ui, infoW, esc)}
            <button type="button" id="trToggleVn" aria-pressed="${ui.showVnHint ? "true" : "false"}" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface-variant hover:text-on-surface">
              ${ui.showVnHint ? "Ẩn nghĩa Việt" : "Hiện nghĩa Việt"}
            </button>
            <button type="button" id="trShuffleW" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface hover:bg-surface-container-high inline-flex items-center gap-1">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">shuffle</span>
              <span>Xáo đề</span>
            </button>
          </div>
        </section>

        ${q ? `
          <section class="bg-paper-card rounded-2xl p-6 border border-border-subtle shadow-sm flex flex-col gap-5">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="px-2.5 py-0.5 rounded-full bg-cinnabar-subtle text-primary font-code text-xs font-bold">Band ${esc(q.band)}</span>
                <span class="px-2.5 py-0.5 rounded-full bg-paper-muted text-on-surface-variant font-serif text-xs font-semibold" lang="zh-Hant">${esc(q.words.join(" vs "))}</span>
                ${ui.reviewDone.words ? `<span class="px-2.5 py-0.5 rounded-full bg-amber-subtle text-tertiary text-xs font-semibold">Đã làm · ôn lại</span>` : ""}
              </div>
              <span class="font-code text-xs text-on-surface-variant">Câu ${ui.idx.words + 1} / ${qList.length} · Phím 1–${q.words.length}, Enter câu kế</span>
            </div>

            <div class="p-5 rounded-2xl bg-paper-base border border-border-subtle flex flex-col gap-2">
              <div class="font-serif text-2xl md:text-[26px] leading-relaxed text-on-surface font-medium" lang="zh-Hant">${displaySentence}</div>
              ${ans ? pyLine(esc, sentPy) : ""}
              ${ui.showVnHint || ans ? `<p class="text-sm text-on-surface-variant m-0">${esc(q.vn)}</p>` : ""}
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              ${q.words.map((w, i) => {
                let cls = "trap-opt-btn";
                if (ans) {
                  if (w === q.answer) cls += " is-correct";
                  else if (ans.choice === w) cls += " is-wrong";
                }
                const wPy = ans && typeof ctx.sentencePinyin === "function" ? ctx.sentencePinyin(w) : "";
                return `<button type="button" data-tr-wopt="${esc(w)}" ${ans ? "disabled" : ""} class="${cls}">
                  <span class="trap-key-badge font-code text-xs px-2 py-0.5 rounded">${i + 1}</span>
                  <span class="font-serif text-xl font-bold" lang="zh-Hant">${esc(w)}</span>
                  ${wPy ? `<span class="font-code text-xs opacity-80">${esc(wPy)}</span>` : ""}
                </button>`;
              }).join("")}
            </div>

            ${ans ? `
              <div class="p-4 rounded-xl border flex flex-col gap-3 ${ans.ok ? "bg-jade-subtle border-secondary/30" : "bg-cinnabar-subtle border-primary/30"}">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <strong class="text-sm ${ans.ok ? "text-secondary" : "text-primary"}">${ans.ok ? "✓ Chính xác!" : `✕ Đáp án đúng là「${esc(q.answer)}」`}</strong>
                  <div class="flex items-center gap-2 flex-wrap">
                    <button type="button" id="trSpeakAns" class="min-h-[44px] px-3.5 py-2 rounded-full bg-paper-card text-secondary border border-secondary/30 text-xs font-semibold inline-flex items-center gap-1">
                      <span class="material-symbols-outlined text-[16px]" aria-hidden="true">volume_up</span>
                      <span>Nghe câu đúng</span>
                    </button>
                    <a href="#tu/${encodeURIComponent(q.answer)}" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-card border border-border-subtle text-xs font-semibold text-primary no-underline inline-flex items-center gap-1">Tra「${esc(q.answer)}」→</a>
                  </div>
                </div>
                <div class="text-sm text-on-surface leading-relaxed"><strong>Phân biệt:</strong> ${esc(q.diff)}</div>
                <div id="trWordInfo" data-key="${esc(q.key)}" class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  ${wordInfoCardsHTML(esc, q.words, {}, q.answer)}
                </div>
                ${siblings.length ? `<div class="flex flex-col gap-1.5">
                  <div class="text-xs font-semibold text-on-surface-variant">Câu đối chiếu trong cùng bộ:</div>
                  ${siblings.map((sq) => {
                    const fz = sq.sentence.replace("______", sq.answer);
                    const fpy = typeof ctx.sentencePinyin === "function" ? ctx.sentencePinyin(fz) : "";
                    return `<div class="p-3 rounded-xl bg-paper-card border border-border-subtle flex flex-col gap-0.5 text-xs">
                      <span class="font-serif text-base text-on-surface" lang="zh-Hant">${esc(sq.sentence).replace("______", `<strong class="text-secondary">${esc(sq.answer)}</strong>`)}</span>
                      ${fpy ? `<span class="font-code text-on-surface-variant">${esc(fpy)}</span>` : ""}
                      ${sq.vn ? `<span class="text-on-surface-variant italic">${esc(sq.vn)}</span>` : ""}
                      <span class="text-on-surface-variant">→ Dùng <strong class="font-serif text-secondary" lang="zh-Hant">${esc(sq.answer)}</strong></span>
                    </div>`;
                  }).join("")}
                </div>` : ""}
                <div class="flex justify-end">
                  <button type="button" id="trNextW" class="min-h-[44px] px-5 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold hover:bg-primary transition-colors">Câu tiếp theo →</button>
                </div>
              </div>
            ` : ""}
          </section>
        ` : finishedHTML("words", ui, infoW, esc)}
      </div>
    `;
    wireReviewButtons(host, "words", ui, rerender);

    if (q && ans && typeof ctx.practiceWordInfo === "function") {
      ctx.practiceWordInfo(q.words, q.sentence.replace("______", q.answer)).then((info) => {
        const box = host.querySelector("#trWordInfo");
        if (box && box.dataset.key === q.key) box.innerHTML = wordInfoCardsHTML(esc, q.words, info || {}, q.answer);
      }).catch(() => {});
    }

    host.querySelectorAll("[data-tr-wb]").forEach((b) => {
      b.addEventListener("click", () => {
        ui.wordBand = b.dataset.trWb;
        ui.answered = null;
        renderWordsTrapTab(host, sets, ui, saved, ctx, recordAnswer);
      });
    });
    const tvn = host.querySelector("#trToggleVn");
    if (tvn) tvn.addEventListener("click", () => { ui.showVnHint = !ui.showVnHint; renderWordsTrapTab(host, sets, ui, saved, ctx, recordAnswer); });
    const shuf = host.querySelector("#trShuffleW");
    if (shuf) shuf.addEventListener("click", () => { ui.seed++; ui.answered = null; renderWordsTrapTab(host, sets, ui, saved, ctx, recordAnswer); });

    if (!q) { window.onkeydown = null; return; }

    const pickOption = (choice) => {
      if (ui.answered) return;
      const ok = choice === q.answer;
      ui.answered = { choice, ok };
      recordAnswer("confusableOk", q.setId, ok, doneKeyOf("words", q));
      if (typeof speak === "function") speak(filledSentence);
      renderWordsTrapTab(host, sets, ui, saved, ctx, recordAnswer);
    };

    host.querySelectorAll("[data-tr-wopt]").forEach((b) => {
      b.addEventListener("click", () => pickOption(b.dataset.trWopt));
    });
    const spk = host.querySelector("#trSpeakAns");
    if (spk && typeof speak === "function") spk.addEventListener("click", () => speak(filledSentence));
    const nxt = host.querySelector("#trNextW");
    const goNext = () => {
      stopTrapAudio();
      ui.idx.words += 1;
      ui.answered = null;
      renderWordsTrapTab(host, sets, ui, saved, ctx, recordAnswer);
    };
    if (nxt) nxt.addEventListener("click", goNext);

    window.onkeydown = (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!ui.answered && ["1", "2", "3"].includes(ev.key)) {
        const w = q.words[Number(ev.key) - 1];
        if (w) { ev.preventDefault(); pickOption(w); }
      } else if (ui.answered && ((ev.key === "Enter" && tag !== "BUTTON" && tag !== "A") || ev.key === "ArrowRight")) {
        ev.preventDefault();
        goNext();
      }
    };
  }

  function renderGrammarTrapTab(host, grammarItems, ui, saved, ctx, recordAnswer) {
    const { esc, speak } = ctx;
    const rerender = () => renderGrammarTrapTab(host, grammarItems, ui, saved, ctx, recordAnswer);
    const qKey = `${ui.grammarBand}|${ui.grammarMode}|${ui.seed}|${ui.reviewDone.grammar}`;
    const fullG = buildGrammarErrQuestions(grammarItems, ui.grammarBand, saved.grammarErrOk, ui.grammarMode, ui.seed);
    const infoG = prepareTabQueue("grammar", fullG, ui, saved);
    if (!Array.isArray(ui.queues.grammar) || ui.qKeys.grammar !== qKey) {
      ui.queues.grammar = infoG.queue;
      ui.qKeys.grammar = qKey;
      ui.idx.grammar = 0;
      ui.answered = null;
    }
    const qList = ui.queues.grammar;
    const q = qList[ui.idx.grammar] || null;
    const spy = (zh, given) => given || (typeof ctx.sentencePinyin === "function" ? ctx.sentencePinyin(zh) : "");
    const ans = ui.answered;

    const totalGramCount = buildGrammarErrQuestions(grammarItems, "all", {}, "pick_correct", 1).length;
    const bands = ["all", "TOCFL A1", "TOCFL A2", "TOCFL B1", "TOCFL B2", "TOCFL C", "Khẩu ngữ Đài Bắc"];
    const chip = (val, label) => {
      const act = ui.grammarBand === val;
      return `<button type="button" data-tr-gb="${esc(val)}" aria-pressed="${act ? "true" : "false"}" class="min-h-[44px] px-3 py-2 rounded-full text-xs font-semibold border transition-colors ${act ? "bg-cinnabar-subtle border-primary text-primary" : "bg-paper-card border-border-subtle text-on-surface-variant hover:border-primary/40 hover:text-on-surface"}">${esc(label)}</button>`;
    };

    host.innerHTML = `
      <div class="flex flex-col gap-space-md">
        <section class="bg-paper-card rounded-2xl p-4 border border-border-subtle flex flex-col gap-3">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="chip-scroll min-w-0 flex items-center gap-1.5 flex-wrap">
              ${bands.map((b) => chip(b, b === "all" ? `Tất cả (${totalGramCount} mẫu)` : b.replace("TOCFL ", ""))).join("")}
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <button type="button" data-tr-gmode="pick_correct" aria-pressed="${ui.grammarMode === "pick_correct" ? "true" : "false"}" class="min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border ${ui.grammarMode === "pick_correct" ? "bg-primary-container text-on-primary border-primary-container" : "bg-paper-base text-on-surface-variant border-border-subtle"}">Chọn câu ĐÚNG</button>
              <button type="button" data-tr-gmode="true_false" aria-pressed="${ui.grammarMode === "true_false" ? "true" : "false"}" class="min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border ${ui.grammarMode === "true_false" ? "bg-primary-container text-on-primary border-primary-container" : "bg-paper-base text-on-surface-variant border-border-subtle"}">Phản xạ Đúng/Sai</button>
              <button type="button" id="trShuffleG" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface hover:bg-surface-container-high inline-flex items-center gap-1">
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">shuffle</span>
                <span>Xáo</span>
              </button>
            </div>
          </div>
          ${doneBarHTML("grammar", ui, infoG, esc)}
        </section>

        ${q ? `
          <section class="bg-paper-card rounded-2xl p-6 border border-border-subtle shadow-sm flex flex-col gap-5">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="px-2.5 py-0.5 rounded-full bg-cinnabar-subtle text-primary font-code text-xs font-bold">${esc(q.band)}</span>
                <span class="text-xs font-semibold text-on-surface-variant">Mẫu: ${esc(q.name)}</span>
                ${ui.reviewDone.grammar ? `<span class="px-2.5 py-0.5 rounded-full bg-amber-subtle text-tertiary text-xs font-semibold">Đã làm · ôn lại</span>` : ""}
              </div>
              <span class="font-code text-xs text-on-surface-variant">Mẫu ${ui.idx.grammar + 1} / ${qList.length}</span>
            </div>

            ${q.mode === "pick_correct" ? `
              <div class="text-sm font-semibold text-on-surface">Trong 2 câu sau, câu nào <span class="text-secondary">ĐÚNG ngữ pháp</span>?</div>
              <div class="flex flex-col gap-3">
                ${q.options.map((opt, i) => {
                  let cls = "trap-opt-btn justify-start text-left";
                  if (ans) {
                    if (opt.ok) cls += " is-correct";
                    else if (ans.choice === i) cls += " is-wrong";
                  }
                  return `<button type="button" data-tr-gpick="${i}" ${ans ? "disabled" : ""} class="${cls}">
                    <span class="trap-key-badge font-code text-xs px-2 py-0.5 rounded shrink-0">${i + 1}</span>
                    <span class="flex flex-col gap-0.5 min-w-0">
                      <span class="font-serif text-xl font-medium" lang="zh-Hant">${esc(opt.zh)}</span>
                      ${ans ? `<span class="font-code text-xs opacity-80">${esc(spy(opt.zh, opt.py))}</span>` : ""}
                    </span>
                  </button>`;
                }).join("")}
              </div>
            ` : `
              <div class="p-5 rounded-2xl bg-paper-base border border-border-subtle flex flex-col gap-1.5">
                <span class="text-xs font-semibold text-on-surface-variant">Câu sau ĐÚNG hay SAI ngữ pháp?</span>
                <div class="font-serif text-2xl font-medium text-on-surface" lang="zh-Hant">${esc(q.shownZh)}</div>
                ${q.shownPy ? `<div class="font-code text-xs text-on-surface-variant">${esc(q.shownPy)}</div>` : ""}
              </div>
              <div class="grid grid-cols-2 gap-3">
                <button type="button" data-tr-gtf="true" ${ans ? "disabled" : ""} class="trap-opt-btn ${ans ? (q.isCorrectSentence ? "is-correct" : (ans.choice === true ? "is-wrong" : "")) : ""}">
                  <span class="trap-key-badge font-code text-xs px-2 py-0.5 rounded">1</span>
                  <span>✓ Câu chuẩn</span>
                </button>
                <button type="button" data-tr-gtf="false" ${ans ? "disabled" : ""} class="trap-opt-btn ${ans ? (!q.isCorrectSentence ? "is-correct" : (ans.choice === false ? "is-wrong" : "")) : ""}">
                  <span class="trap-key-badge font-code text-xs px-2 py-0.5 rounded">2</span>
                  <span>✕ Có lỗi sai</span>
                </button>
              </div>
            `}

            ${ans ? `
              <div class="p-4 rounded-xl border flex flex-col gap-2.5 ${ans.ok ? "bg-jade-subtle border-secondary/30" : "bg-cinnabar-subtle border-primary/30"}">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <strong class="text-sm ${ans.ok ? "text-secondary" : "text-primary"}">${ans.ok ? "✓ Chuẩn xác! Bạn đã tránh được bẫy ngữ pháp." : "✕ Dính bẫy rồi — xem kỹ lỗi sai bên dưới nhé:"}</strong>
                  <div class="flex items-center gap-2 flex-wrap">
                    <button type="button" id="trSpeakG" class="min-h-[44px] px-3.5 py-2 rounded-full bg-paper-card text-secondary border border-secondary/30 text-xs font-semibold inline-flex items-center gap-1">
                      <span class="material-symbols-outlined text-[16px]" aria-hidden="true">volume_up</span>
                      <span>Nghe câu đúng</span>
                    </button>
                    <a href="#ngu-phap" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-card border border-border-subtle text-xs font-semibold text-primary no-underline inline-flex items-center">Mở kho Ngữ pháp →</a>
                  </div>
                </div>
                <div class="text-xs font-code text-tertiary bg-amber-subtle px-3 py-1.5 rounded-lg border border-tertiary/20">Công thức: ${esc(q.formula)}</div>
                <div class="p-3 rounded-xl bg-paper-card border border-primary/20 flex flex-col gap-1 text-sm">
                  <div><strong>✕ Câu sai hay gặp:</strong> <span class="font-serif line-through text-primary" lang="zh-Hant">${esc(q.wrongZh)}</span></div>
                  ${pyLine(esc, spy(q.wrongZh, q.wrongPy), "text-xs")}
                  <div class="text-on-surface"><strong>Vì sao sai:</strong> ${esc(q.reason)}</div>
                </div>
                <div class="p-3 rounded-xl bg-paper-card border border-secondary/30 flex flex-col gap-1 text-sm">
                  <div><strong>✓ Câu chuẩn:</strong> <span class="font-serif text-secondary font-semibold" lang="zh-Hant">${esc(q.correctZh)}</span></div>
                  ${pyLine(esc, spy(q.correctZh, q.correctPy), "text-xs")}
                  ${q.correctVn ? `<div class="text-xs text-on-surface-variant italic">${esc(q.correctVn)}</div>` : ""}
                </div>
                ${q.moreExamples && q.moreExamples.length ? `<div class="flex flex-col gap-1.5">
                  <div class="text-xs font-semibold text-on-surface-variant">Thêm ví dụ đúng với mẫu「${esc(q.name)}」:</div>
                  ${q.moreExamples.map((e) => `<div class="p-2.5 rounded-lg bg-paper-card border border-border-subtle flex flex-col gap-0.5 text-xs">
                    <span class="font-serif text-base text-on-surface" lang="zh-Hant">${esc(e.zh)}</span>
                    ${(e.py || spy(e.zh, "")) ? `<span class="font-code text-on-surface-variant">${esc(spy(e.zh, e.py))}</span>` : ""}
                    ${e.vn ? `<span class="text-on-surface-variant italic">${esc(e.vn)}</span>` : ""}
                  </div>`).join("")}
                </div>` : ""}
                <div class="flex justify-end pt-1">
                  <button type="button" id="trNextG" class="min-h-[44px] px-5 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold hover:bg-primary">Mẫu tiếp theo →</button>
                </div>
              </div>
            ` : ""}
          </section>
        ` : finishedHTML("grammar", ui, infoG, esc)}
      </div>
    `;
    wireReviewButtons(host, "grammar", ui, rerender);

    host.querySelectorAll("[data-tr-gb]").forEach((b) => {
      b.addEventListener("click", () => { ui.grammarBand = b.dataset.trGb; ui.answered = null; renderGrammarTrapTab(host, grammarItems, ui, saved, ctx, recordAnswer); });
    });
    host.querySelectorAll("[data-tr-gmode]").forEach((b) => {
      b.addEventListener("click", () => { ui.grammarMode = b.dataset.trGmode; ui.answered = null; renderGrammarTrapTab(host, grammarItems, ui, saved, ctx, recordAnswer); });
    });
    const shuf = host.querySelector("#trShuffleG");
    if (shuf) shuf.addEventListener("click", () => { ui.seed++; ui.answered = null; renderGrammarTrapTab(host, grammarItems, ui, saved, ctx, recordAnswer); });

    if (!q) { window.onkeydown = null; return; }

    const submitPick = (idx) => {
      if (ui.answered) return;
      const ok = idx === q.correctIdx;
      ui.answered = { choice: idx, ok };
      recordAnswer("grammarErrOk", q.id, ok, doneKeyOf("grammar", q));
      if (typeof speak === "function") speak(q.correctZh);
      renderGrammarTrapTab(host, grammarItems, ui, saved, ctx, recordAnswer);
    };
    const submitTf = (val) => {
      if (ui.answered) return;
      const ok = val === q.isCorrectSentence;
      ui.answered = { choice: val, ok };
      recordAnswer("grammarErrOk", q.id, ok, doneKeyOf("grammar", q));
      if (typeof speak === "function") speak(q.correctZh);
      renderGrammarTrapTab(host, grammarItems, ui, saved, ctx, recordAnswer);
    };

    host.querySelectorAll("[data-tr-gpick]").forEach((b) => b.addEventListener("click", () => submitPick(Number(b.dataset.trGpick))));
    host.querySelectorAll("[data-tr-gtf]").forEach((b) => b.addEventListener("click", () => submitTf(b.dataset.trGtf === "true")));
    const spk = host.querySelector("#trSpeakG");
    if (spk && typeof speak === "function") spk.addEventListener("click", () => speak(q.correctZh));
    const goNext = () => {
      stopTrapAudio();
      ui.idx.grammar += 1;
      ui.answered = null;
      renderGrammarTrapTab(host, grammarItems, ui, saved, ctx, recordAnswer);
    };
    const nxt = host.querySelector("#trNextG");
    if (nxt) nxt.addEventListener("click", goNext);

    window.onkeydown = (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!ui.answered && (ev.key === "1" || ev.key === "2")) {
        ev.preventDefault();
        if (q.mode === "pick_correct") submitPick(Number(ev.key) - 1);
        else submitTf(ev.key === "1");
      } else if (ui.answered && ((ev.key === "Enter" && tag !== "BUTTON" && tag !== "A") || ev.key === "ArrowRight")) {
        ev.preventDefault();
        goNext();
      }
    };
  }

  function renderHanziTrapTab(host, groups, ui, saved, ctx, recordAnswer) {
    const { esc, speak } = ctx;
    const rerender = () => renderHanziTrapTab(host, groups, ui, saved, ctx, recordAnswer);
    const qKey = `${ui.hanziBand}|${ui.preferWeak}|${ui.seed}|${ui.reviewDone.hanzi}`;
    const fullH = buildHanziTrapQueue(groups, ui.hanziBand, saved.hanziOk, ui.preferWeak, ui.seed);
    const infoH = prepareTabQueue("hanzi", fullH, ui, saved);
    if (!Array.isArray(ui.queues.hanzi) || ui.qKeys.hanzi !== qKey) {
      ui.queues.hanzi = infoH.queue;
      ui.qKeys.hanzi = qKey;
      ui.idx.hanzi = 0;
      ui.answered = null;
    }
    const qList = ui.queues.hanzi;
    const q = qList[ui.idx.hanzi] || null;
    const ans = ui.answered;
    const sentPyH = (q && ans && typeof ctx.sentencePinyin === "function") ? ctx.sentencePinyin(q.sentence.replace("______", q.answer)) : "";

    const chip = (val, label) => {
      const act = ui.hanziBand === val;
      return `<button type="button" data-tr-hb="${val}" aria-pressed="${act ? "true" : "false"}" class="min-h-[44px] px-3.5 py-2 rounded-full text-xs font-semibold border transition-colors ${act ? "bg-cinnabar-subtle border-primary text-primary" : "bg-paper-card border-border-subtle text-on-surface-variant hover:border-primary/40 hover:text-on-surface"}">${esc(label)}</button>`;
    };

    const filled = q ? q.sentence.replace("______", q.answer) : "";
    const groupWord = q ? q.chars.map((c) => c.ch).join("") : "";
    const dispSent = q
      ? (ans
        ? esc(q.sentence).replace("______", `<strong class="px-1.5 py-0.5 rounded bg-jade-subtle text-secondary font-bold">${esc(q.answer)}</strong>`)
        : esc(q.sentence).replace("______", `<span class="inline-block px-3 py-0.5 mx-0.5 rounded-lg border-b-2 border-primary bg-cinnabar-subtle text-primary font-code text-base">□</span>`))
      : "";

    host.innerHTML = `
      <div class="flex flex-col gap-space-md">
        <section class="bg-paper-card rounded-2xl p-4 border border-border-subtle flex items-center justify-between gap-2 flex-wrap">
          <div class="chip-scroll min-w-0 flex items-center gap-2 flex-wrap">
            ${chip("all", "Tất cả A1–B2")}
            ${chip("A1", "Band A1")}
            ${chip("A2", "Band A2")}
            ${chip("B1", "Band B1")}
            ${chip("B2", "Band B2")}
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            ${doneBarHTML("hanzi", ui, infoH, esc)}
            <button type="button" id="trToggleVn" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface hover:bg-surface-container-high">
              ${ui.showVnHint ? "Ẩn gợi ý Việt" : "Hiện gợi ý Việt"}
            </button>
            <button type="button" id="trShuffleH" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface hover:bg-surface-container-high inline-flex items-center gap-1">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">shuffle</span>
              <span>Xáo nhóm chữ</span>
            </button>
          </div>
        </section>

        ${q ? `
          <section class="bg-paper-card rounded-2xl p-6 border border-border-subtle shadow-sm flex flex-col gap-5">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="px-2.5 py-0.5 rounded-full bg-cinnabar-subtle text-primary font-code text-xs font-bold">Band ${esc(q.band)} · 形近字</span>
                <span class="font-serif text-sm font-bold text-on-surface-variant" lang="zh-Hant">${esc(q.chars.map((c) => c.ch).join(" / "))}</span>
                ${ui.reviewDone.hanzi ? `<span class="px-2.5 py-0.5 rounded-full bg-amber-subtle text-tertiary text-xs font-semibold">Đã làm · ôn lại</span>` : ""}
              </div>
              <span class="font-code text-xs text-on-surface-variant">Câu ${ui.idx.hanzi + 1} / ${qList.length}</span>
            </div>

            <div class="p-5 rounded-2xl bg-paper-base border border-border-subtle flex flex-col gap-2">
              <div class="font-serif text-2xl md:text-[26px] leading-relaxed text-on-surface" lang="zh-Hant">${dispSent}</div>
              ${ans ? pyLine(esc, sentPyH) : ""}
              ${ui.showVnHint || ans ? `<p class="text-sm text-on-surface-variant m-0">${esc(q.vn)}</p>` : ""}
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
              ${q.chars.map((c, i) => {
                let cls = "trap-opt-btn justify-center";
                if (ans) {
                  if (c.ch === q.answer) cls += " is-correct";
                  else if (ans.choice === c.ch) cls += " is-wrong";
                }
                return `<button type="button" data-tr-hopt="${esc(c.ch)}" ${ans ? "disabled" : ""} class="${cls}">
                  <span class="font-code text-xs text-on-surface-variant">${i + 1}</span>
                  <span class="font-serif text-3xl font-bold" lang="zh-Hant">${esc(c.ch)}</span>
                  ${ans && c.py ? `<span class="font-code text-xs opacity-80">${esc(c.py)}</span>` : ""}
                </button>`;
              }).join("")}
            </div>

            ${ans ? `
              <div class="p-4 rounded-xl border flex flex-col gap-3 ${ans.ok ? "bg-jade-subtle border-secondary/30" : "bg-cinnabar-subtle border-primary/30"}">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <strong class="text-sm ${ans.ok ? "text-secondary" : "text-primary"}">${ans.ok ? `✓ Chuẩn nét! Đáp án là「${esc(q.answer)}」` : `✕ Chưa đúng — chữ đúng là「${esc(q.answer)}」`}</strong>
                  <div class="flex items-center gap-2 flex-wrap">
                    <button type="button" id="trSpeakH" class="min-h-[44px] px-3.5 py-2 rounded-full bg-paper-card text-secondary border border-secondary/30 text-xs font-semibold inline-flex items-center gap-1">
                      <span class="material-symbols-outlined text-[16px]" aria-hidden="true">volume_up</span>
                      <span>Nghe câu</span>
                    </button>
                    <a href="#luyen-viet/tu/${encodeURIComponent(groupWord)}" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-primary-container text-on-primary text-xs font-semibold no-underline inline-flex items-center gap-1">
                      <span class="material-symbols-outlined text-[16px]" aria-hidden="true">draw</span>
                      <span>Luyện viết nhóm ${esc(groupWord)} →</span>
                    </a>
                  </div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  ${q.chars.map((c) => `
                    <div class="p-3 rounded-xl bg-paper-card border border-border-subtle flex items-start gap-3">
                      <span class="font-serif text-3xl font-bold ${c.ch === q.answer ? "text-secondary" : "text-on-surface"} shrink-0" lang="zh-Hant">${esc(c.ch)}</span>
                      <div class="flex flex-col gap-0.5 text-xs min-w-0">
                        <div class="font-semibold text-on-surface"><span class="font-code text-primary">${esc(c.py)}</span> · ${esc(c.hv)} — ${esc(c.vn)}</div>
                        <div class="text-on-surface-variant">Mẹo phân biệt: ${esc(c.tip)}</div>
                      </div>
                    </div>
                  `).join("")}
                </div>
                <div class="flex justify-end">
                  <button type="button" id="trNextH" class="min-h-[44px] px-5 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold hover:bg-primary">Câu tiếp theo →</button>
                </div>
              </div>
            ` : ""}
          </section>
        ` : finishedHTML("hanzi", ui, infoH, esc)}
      </div>
    `;
    wireReviewButtons(host, "hanzi", ui, rerender);

    host.querySelectorAll("[data-tr-hb]").forEach((b) => {
      b.addEventListener("click", () => { ui.hanziBand = b.dataset.trHb; ui.answered = null; renderHanziTrapTab(host, groups, ui, saved, ctx, recordAnswer); });
    });
    const shuf = host.querySelector("#trShuffleH");
    if (shuf) shuf.addEventListener("click", () => { ui.seed++; ui.answered = null; renderHanziTrapTab(host, groups, ui, saved, ctx, recordAnswer); });
    const tvn = host.querySelector("#trToggleVn");
    if (tvn) tvn.addEventListener("click", () => { ui.showVnHint = !ui.showVnHint; renderHanziTrapTab(host, groups, ui, saved, ctx, recordAnswer); });

    if (!q) { window.onkeydown = null; return; }

    const pickChar = (ch) => {
      if (ui.answered) return;
      const ok = ch === q.answer;
      ui.answered = { choice: ch, ok };
      recordAnswer("hanziOk", q.groupId, ok, doneKeyOf("hanzi", q));
      if (typeof speak === "function") speak(filled);
      renderHanziTrapTab(host, groups, ui, saved, ctx, recordAnswer);
    };
    host.querySelectorAll("[data-tr-hopt]").forEach((b) => b.addEventListener("click", () => pickChar(b.dataset.trHopt)));
    const spk = host.querySelector("#trSpeakH");
    if (spk && typeof speak === "function") spk.addEventListener("click", () => speak(filled));
    const goNext = () => {
      stopTrapAudio();
      ui.idx.hanzi += 1;
      ui.answered = null;
      renderHanziTrapTab(host, groups, ui, saved, ctx, recordAnswer);
    };
    const nxt = host.querySelector("#trNextH");
    if (nxt) nxt.addEventListener("click", goNext);

    window.onkeydown = (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!ui.answered && ["1", "2", "3", "4"].includes(ev.key)) {
        const c = q.chars[Number(ev.key) - 1];
        if (c) { ev.preventDefault(); pickChar(c.ch); }
      } else if (ui.answered && ((ev.key === "Enter" && tag !== "BUTTON" && tag !== "A") || ev.key === "ArrowRight")) {
        ev.preventDefault();
        goNext();
      }
    };
  }

  const api = {
    render,
    doneKeyOf,
    splitByDone,
    markDone,
    buildConfusableQueue,
    buildGrammarErrQuestions,
    buildHanziTrapQueue,
    computeTrapsSummary,
  };

  if (typeof root !== "undefined") root.TrapsLab = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
