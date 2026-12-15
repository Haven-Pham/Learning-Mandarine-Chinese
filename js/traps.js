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
          correctVn: ex.vn || "",
          wrongZh: g.wrong.zh,
          reason: g.wrong.reason || "",
          okCount: Number(okMap[g.id] || 0),
        });
      } else {
        const opts = wrongFirst
          ? [{ zh: g.wrong.zh, ok: false }, { zh: ex.zh, ok: true }]
          : [{ zh: ex.zh, ok: true }, { zh: g.wrong.zh, ok: false }];
        out.push({
          id: g.id,
          band: g.band || "",
          name: g.name || "",
          formula: g.formula || "",
          mode: "pick_correct",
          options: opts,
          correctIdx: wrongFirst ? 1 : 0,
          correctZh: ex.zh,
          correctVn: ex.vn || "",
          wrongZh: g.wrong.zh,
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
        getJSON("data/confusable_words.json").catch(() => []),
        getJSON("data/confusable_hanzi.json").catch(() => []),
        getJSON("data/ngu-phap.json").catch(() => []),
      ]).then(([words, hanzi, grammar]) => {
        cache = {
          words: Array.isArray(words) ? words : [],
          hanzi: Array.isArray(hanzi) ? hanzi : [],
          grammar: Array.isArray(grammar) ? grammar : [],
        };
        if (!cache.words.length && !cache.hanzi.length && !cache.grammar.length) loadP = null;
        return cache;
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
        showVnHint: true,
        seed: 1,
        idx: { words: 0, grammar: 0, hanzi: 0 },
        answered: null, // { choice, ok }
        streak: 0,
        queues: { words: null, grammar: null, hanzi: null },
        qKeys: { words: "", grammar: "", hanzi: "" },
      };
    }
    const ui = S.trapsUI;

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

          <div class="flex items-center gap-2 flex-wrap pt-2 border-t border-border-subtle" role="tablist" aria-label="Nhóm bài luyện bẫy TOCFL">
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
      document.querySelectorAll('#mainNav [data-view="ngu-phap"], #mobileBottomNav [data-view="ngu-phap"]').forEach((a) => {
        if (key === "grammar") a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
      });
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

    const recordAnswer = (bucketName, itemId, isOk) => {
      saved.totalAttempts = (saved.totalAttempts || 0) + 1;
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

  function renderWordsTrapTab(host, sets, ui, saved, ctx, recordAnswer) {
    const { esc, speak } = ctx;
    const qKey = `${ui.wordBand}|${ui.preferWeak}|${ui.seed}`;
    if (!Array.isArray(ui.queues.words) || ui.qKeys.words !== qKey) {
      ui.queues.words = buildConfusableQueue(sets, ui.wordBand, saved.confusableOk, ui.preferWeak, ui.seed);
      ui.qKeys.words = qKey;
      ui.idx.words = 0;
      ui.answered = null;
    }
    const qList = ui.queues.words;
    if (ui.idx.words >= qList.length) ui.idx.words = 0;
    const q = qList[ui.idx.words] || null;
    const ans = ui.answered;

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
          <div class="flex items-center gap-2 flex-wrap">
            ${chip("all", "Tất cả A2–B2")}
            ${chip("A2", "Band A2")}
            ${chip("B1", "Band B1")}
            ${chip("B2", "Band B2")}
          </div>
          <div class="flex items-center gap-2 flex-wrap">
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
              </div>
              <span class="font-code text-xs text-on-surface-variant">Câu ${ui.idx.words + 1} / ${qList.length} · Phím 1–${q.words.length}, Enter câu kế</span>
            </div>

            <div class="p-5 rounded-2xl bg-paper-base border border-border-subtle flex flex-col gap-2">
              <div class="font-serif text-2xl md:text-[26px] leading-relaxed text-on-surface font-medium" lang="zh-Hant">${displaySentence}</div>
              ${ui.showVnHint ? `<p class="text-sm text-on-surface-variant m-0">${esc(q.vn)}</p>` : ""}
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              ${q.words.map((w, i) => {
                let cls = "trap-opt-btn";
                if (ans) {
                  if (w === q.answer) cls += " is-correct";
                  else if (ans.choice === w) cls += " is-wrong";
                }
                return `<button type="button" data-tr-wopt="${esc(w)}" ${ans ? "disabled" : ""} class="${cls}">
                  <span class="trap-key-badge font-code text-xs px-2 py-0.5 rounded">${i + 1}</span>
                  <span class="font-serif text-xl font-bold" lang="zh-Hant">${esc(w)}</span>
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
                <p class="text-sm text-on-surface m-0 leading-relaxed">${esc(q.diff)}</p>
                <div class="flex justify-end">
                  <button type="button" id="trNextW" class="min-h-[44px] px-5 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold hover:bg-primary transition-colors">Câu tiếp theo →</button>
                </div>
              </div>
            ` : ""}
          </section>
        ` : `<div class="bg-paper-card rounded-2xl p-8 border border-border-subtle text-center text-sm text-on-surface-variant">Không có câu hỏi nào trong bộ lọc này.</div>`}
      </div>
    `;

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
      recordAnswer("confusableOk", q.setId, ok);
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
      ui.idx.words = (ui.idx.words + 1) % qList.length;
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
    const qKey = `${ui.grammarBand}|${ui.grammarMode}|${ui.seed}`;
    if (!Array.isArray(ui.queues.grammar) || ui.qKeys.grammar !== qKey) {
      ui.queues.grammar = buildGrammarErrQuestions(grammarItems, ui.grammarBand, saved.grammarErrOk, ui.grammarMode, ui.seed);
      ui.qKeys.grammar = qKey;
      ui.idx.grammar = 0;
      ui.answered = null;
    }
    const qList = ui.queues.grammar;
    if (ui.idx.grammar >= qList.length) ui.idx.grammar = 0;
    const q = qList[ui.idx.grammar] || null;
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
            <div class="flex items-center gap-1.5 flex-wrap">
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
        </section>

        ${q ? `
          <section class="bg-paper-card rounded-2xl p-6 border border-border-subtle shadow-sm flex flex-col gap-5">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="px-2.5 py-0.5 rounded-full bg-cinnabar-subtle text-primary font-code text-xs font-bold">${esc(q.band)}</span>
                <span class="text-xs font-semibold text-on-surface-variant">Mẫu: ${esc(q.name)}</span>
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
                    <span class="font-serif text-xl font-medium" lang="zh-Hant">${esc(opt.zh)}</span>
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
                <div class="text-sm text-on-surface"><strong>Lỗi hay gặp:</strong> <span class="font-serif line-through text-primary" lang="zh-Hant">${esc(q.wrongZh)}</span> — ${esc(q.reason)}</div>
                <div class="text-sm text-on-surface"><strong>Câu chuẩn:</strong> <span class="font-serif text-secondary font-semibold" lang="zh-Hant">${esc(q.correctZh)}</span> <span class="text-xs text-on-surface-variant">(${esc(q.correctVn)})</span></div>
                <div class="flex justify-end pt-1">
                  <button type="button" id="trNextG" class="min-h-[44px] px-5 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold hover:bg-primary">Mẫu tiếp theo →</button>
                </div>
              </div>
            ` : ""}
          </section>
        ` : `<div class="bg-paper-card rounded-2xl p-8 border border-border-subtle text-center text-sm text-on-surface-variant">Không có mẫu ngữ pháp nào trong bộ lọc này.</div>`}
      </div>
    `;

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
      recordAnswer("grammarErrOk", q.id, ok);
      if (typeof speak === "function") speak(q.correctZh);
      renderGrammarTrapTab(host, grammarItems, ui, saved, ctx, recordAnswer);
    };
    const submitTf = (val) => {
      if (ui.answered) return;
      const ok = val === q.isCorrectSentence;
      ui.answered = { choice: val, ok };
      recordAnswer("grammarErrOk", q.id, ok);
      if (typeof speak === "function") speak(q.correctZh);
      renderGrammarTrapTab(host, grammarItems, ui, saved, ctx, recordAnswer);
    };

    host.querySelectorAll("[data-tr-gpick]").forEach((b) => b.addEventListener("click", () => submitPick(Number(b.dataset.trGpick))));
    host.querySelectorAll("[data-tr-gtf]").forEach((b) => b.addEventListener("click", () => submitTf(b.dataset.trGtf === "true")));
    const spk = host.querySelector("#trSpeakG");
    if (spk && typeof speak === "function") spk.addEventListener("click", () => speak(q.correctZh));
    const goNext = () => {
      ui.idx.grammar = (ui.idx.grammar + 1) % qList.length;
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
    const qKey = `${ui.hanziBand}|${ui.preferWeak}|${ui.seed}`;
    if (!Array.isArray(ui.queues.hanzi) || ui.qKeys.hanzi !== qKey) {
      ui.queues.hanzi = buildHanziTrapQueue(groups, ui.hanziBand, saved.hanziOk, ui.preferWeak, ui.seed);
      ui.qKeys.hanzi = qKey;
      ui.idx.hanzi = 0;
      ui.answered = null;
    }
    const qList = ui.queues.hanzi;
    if (ui.idx.hanzi >= qList.length) ui.idx.hanzi = 0;
    const q = qList[ui.idx.hanzi] || null;
    const ans = ui.answered;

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
          <div class="flex items-center gap-2 flex-wrap">
            ${chip("all", "Tất cả A1–B2")}
            ${chip("A1", "Band A1")}
            ${chip("A2", "Band A2")}
            ${chip("B1", "Band B1")}
            ${chip("B2", "Band B2")}
          </div>
          <button type="button" id="trShuffleH" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface hover:bg-surface-container-high inline-flex items-center gap-1">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">shuffle</span>
            <span>Xáo nhóm chữ</span>
          </button>
        </section>

        ${q ? `
          <section class="bg-paper-card rounded-2xl p-6 border border-border-subtle shadow-sm flex flex-col gap-5">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="px-2.5 py-0.5 rounded-full bg-cinnabar-subtle text-primary font-code text-xs font-bold">Band ${esc(q.band)} · 形近字</span>
                <span class="font-serif text-sm font-bold text-on-surface-variant" lang="zh-Hant">${esc(q.chars.map((c) => c.ch).join(" / "))}</span>
              </div>
              <span class="font-code text-xs text-on-surface-variant">Câu ${ui.idx.hanzi + 1} / ${qList.length}</span>
            </div>

            <div class="p-5 rounded-2xl bg-paper-base border border-border-subtle flex flex-col gap-2">
              <div class="font-serif text-2xl md:text-[26px] leading-relaxed text-on-surface" lang="zh-Hant">${dispSent}</div>
              <p class="text-sm text-on-surface-variant m-0">${esc(q.vn)}</p>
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
        ` : `<div class="bg-paper-card rounded-2xl p-8 border border-border-subtle text-center text-sm text-on-surface-variant">Không có nhóm chữ nào trong bộ lọc này.</div>`}
      </div>
    `;

    host.querySelectorAll("[data-tr-hb]").forEach((b) => {
      b.addEventListener("click", () => { ui.hanziBand = b.dataset.trHb; ui.answered = null; renderHanziTrapTab(host, groups, ui, saved, ctx, recordAnswer); });
    });
    const shuf = host.querySelector("#trShuffleH");
    if (shuf) shuf.addEventListener("click", () => { ui.seed++; ui.answered = null; renderHanziTrapTab(host, groups, ui, saved, ctx, recordAnswer); });

    if (!q) { window.onkeydown = null; return; }

    const pickChar = (ch) => {
      if (ui.answered) return;
      const ok = ch === q.answer;
      ui.answered = { choice: ch, ok };
      recordAnswer("hanziOk", q.groupId, ok);
      if (typeof speak === "function") speak(filled);
      renderHanziTrapTab(host, groups, ui, saved, ctx, recordAnswer);
    };
    host.querySelectorAll("[data-tr-hopt]").forEach((b) => b.addEventListener("click", () => pickChar(b.dataset.trHopt)));
    const spk = host.querySelector("#trSpeakH");
    if (spk && typeof speak === "function") spk.addEventListener("click", () => speak(filled));
    const goNext = () => {
      ui.idx.hanzi = (ui.idx.hanzi + 1) % qList.length;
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
    buildConfusableQueue,
    buildGrammarErrQuestions,
    buildHanziTrapQueue,
    computeTrapsSummary,
  };

  if (typeof root !== "undefined") root.TrapsLab = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
