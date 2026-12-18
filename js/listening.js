"use strict";
// D2: Taiwan Listening & Tone Lab (#luyen-nghe)
// Tab 1: Thanh điệu & Cặp âm giọng Đài Loan (48 Minimal Pairs + Dynamic 4x4 Tone-Pair Matrix)
// Tab 2: Nghe hiểu hội thoại & thông báo kiểu TOCFL A2-B2 (12 scripts with hidden transcript & evidence highlight)
(function (root) {
  const HAN_RE = /\p{Script=Han}/gu;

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

  // Extract 2-syllable tone pair like "2-1" from numbered pinyin ("tai2 wan1") or tone marks ("tái wān")
  function toneNumberFromSyllable(syl) {
    const s = String(syl || "").trim();
    if (!s) return 0;
    const mNum = s.match(/([0-5])$/);
    if (mNum) {
      const n = Number(mNum[1]);
      return n === 0 ? 5 : n;
    }
    if (/[āēīōūǖ]/.test(s)) return 1;
    if (/[áéíóúǘ]/.test(s)) return 2;
    if (/[ǎěǐǒǔǚ]/.test(s)) return 3;
    if (/[àèìòùǜ]/.test(s)) return 4;
    return 5;
  }

  function extractTonePair(pyText) {
    const raw = String(pyText || "").trim();
    if (!raw || /[/,()]/.test(raw)) return "";
    const parts = raw.split(/\s+/).filter(Boolean);
    if (parts.length === 2) {
      const t1 = toneNumberFromSyllable(parts[0]);
      const t2 = toneNumberFromSyllable(parts[1]);
      if (t1 < 1 || t1 > 4 || t2 < 1 || t2 > 4) return "";
      return `${t1}-${t2}`;
    }
    if (parts.length === 1) {
      const s = parts[0].toLowerCase();
      const tones = [];
      for (const ch of s) {
        if (/[āēīōūǖ]/.test(ch)) tones.push(1);
        else if (/[áéíóúǘ]/.test(ch)) tones.push(2);
        else if (/[ǎěǐǒǔǚ]/.test(ch)) tones.push(3);
        else if (/[àèìòùǜ]/.test(ch)) tones.push(4);
      }
      if (tones.length === 2) return `${tones[0]}-${tones[1]}`;
    }
    return "";
  }

  function computeListeningSummary(saved, totalDrills = 0) {
    const s = isPlainObj(saved) ? saved : {};
    const comp = isPlainObj(s.completed) ? s.completed : {};
    const ts = isPlainObj(s.toneStats) ? s.toneStats : {};
    const completedDrills = Object.keys(comp).filter((k) => comp[k]).length;
    const toneOk = (ts.tone23Ok || 0) + (ts.aspOk || 0) + (ts.retroOk || 0) + (ts.pairOk || 0);
    const toneMiss = (ts.tone23Miss || 0) + (ts.aspMiss || 0) + (ts.retroMiss || 0) + (ts.pairMiss || 0);
    const toneAcc = toneOk + toneMiss > 0 ? Math.round((toneOk / (toneOk + toneMiss)) * 100) : 0;
    return {
      completedDrills,
      totalDrills: Number(totalDrills) || 0,
      toneOk,
      toneTotal: toneOk + toneMiss,
      toneAcc,
    };
  }

  function buildToneQueue(pairs, cat = "tone23", seed = 1) {
    const list = (Array.isArray(pairs) ? pairs : []).filter((p) => p && (cat === "all" || p.cat === cat));
    const expanded = list.map((p, i) => {
      const h = [...String(p.id || i)].reduce((acc, ch) => acc + ch.charCodeAt(0), seed * 19 + i);
      const targetSide = h % 2 === 0 ? "a" : "b";
      return Object.assign({}, p, { targetSide, target: p[targetSide] });
    });
    return shuffleDet(expanded, seed);
  }

  // ===================== BROWSER RUNTIME =====================
  let cache = { tones: null, drills: null };
  let loadP = null;

  async function loadAllData(getJSON) {
    if (cache.tones && cache.drills) return cache;
    if (!loadP) {
      loadP = Promise.all([
        getJSON("data/tone_drills.json").catch(() => null),
        getJSON("data/listening_drills.json").catch(() => null),
      ]).then(([tones, drills]) => {
        const tOk = Array.isArray(tones) && tones.length > 0;
        const dOk = Array.isArray(drills) && drills.length > 0;
        if (tOk) cache.tones = tones;
        if (dOk) cache.drills = drills;
        if (!tOk || !dOk) loadP = null;
        return {
          tones: cache.tones || [],
          drills: cache.drills || [],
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

  function getListeningSaved(S) {
    if (!isPlainObj(S.settings)) S.settings = {};
    if (!isPlainObj(S.settings.listening)) S.settings.listening = {};
    const l = S.settings.listening;
    if (!isPlainObj(l.completed)) l.completed = {};
    if (!isPlainObj(l.completedRemoved)) l.completedRemoved = {};
    if (!isPlainObj(l.quizBest)) l.quizBest = {};
    if (!isPlainObj(l.toneStats)) l.toneStats = {};
    if (!isPlainObj(l.dailyTone)) l.dailyTone = {};
    return l;
  }

  function stopPlayback() {
    window._listenPlaySeq = (window._listenPlaySeq || 0) + 1;
    if (window._listenPlayTimer) {
      clearTimeout(window._listenPlayTimer);
      window._listenPlayTimer = null;
    }
    if ("speechSynthesis" in window) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
  }

  function speakText(text, rate, fallbackSay, opts) {
    if (!opts || !opts.keepSeq) stopPlayback();
    if ("speechSynthesis" in window && typeof SpeechSynthesisUtterance === "function") {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = "zh-TW";
        u.rate = rate || 1.0;
        const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
        const tw = voices.find((v) => /zh[-_]TW/i.test(v.lang)) || voices.find((v) => /zh/i.test(v.lang));
        if (tw) u.voice = tw;
        window.speechSynthesis.speak(u);
        return u;
      } catch (e) {}
    }
    if (typeof fallbackSay === "function") fallbackSay(text, rate);
    return null;
  }

  function playTurnsSequentially(turns, rate, onTurn, onDone, fallbackSay) {
    stopPlayback();
    const seq = window._listenPlaySeq;
    let i = 0;

    const next = () => {
      if (window._listenPlaySeq !== seq) return;
      if (i >= turns.length) {
        if (typeof onDone === "function") onDone();
        return;
      }
      if (typeof onTurn === "function") onTurn(i);
      const text = turns[i].zh || "";
      const u = speakText(text, rate, fallbackSay, { keepSeq: true });
      if (u) {
        let finished = false;
        const advance = () => {
          if (finished || window._listenPlaySeq !== seq) return;
          finished = true;
          if (window._listenPlayTimer) {
            clearTimeout(window._listenPlayTimer);
            window._listenPlayTimer = null;
          }
          i++;
          window._listenPlayTimer = setTimeout(next, 350);
        };
        u.onend = advance;
        u.onerror = advance;
        // Fallback safety timer in case browser SpeechSynthesis fails to fire onend (supports long B2 turns at 0.85x)
        const estMs = Math.max(1800, Math.min(45000, Math.round((text.length * 320) / Math.max(0.6, rate || 1)) + 2000));
        window._listenPlayTimer = setTimeout(advance, estMs);
      } else {
        i++;
        window._listenPlayTimer = setTimeout(next, 2200);
      }
    };
    next();
  }

  function buildTonePairMatrixPool(ctx, band = "A2", seed = 1) {
    const { S } = ctx || {};
    const tocfl = S && Array.isArray(S.tocfl) ? S.tocfl : [];
    const fallbackWords = [
      { w: "台灣", py: "táiwān", vn: "Đài Loan", pair: "2-1" },
      { w: "練習", py: "liànxí", vn: "luyện tập", pair: "4-2" },
      { w: "會議", py: "huìyì", vn: "cuộc họp", pair: "4-4" },
      { w: "咖啡", py: "kāfēi", vn: "cà phê", pair: "1-1" },
      { w: "捷運", py: "jiéyùn", vn: "tàu điện MRT", pair: "2-4" },
      { w: "準備", py: "zhǔnbèi", vn: "chuẩn bị", pair: "3-4" },
      { w: "老師", py: "lǎoshī", vn: "giáo viên", pair: "3-1" },
      { w: "時間", py: "shíjiān", vn: "thời gian", pair: "2-1" },
      { w: "問題", py: "wèntí", vn: "vấn đề", pair: "4-2" },
      { w: "天氣", py: "tiānqì", vn: "thời tiết", pair: "1-4" },
      { w: "電影", py: "diànyǐng", vn: "phim ảnh", pair: "4-3" },
      { w: "旅遊", py: "lǚyóu", vn: "du lịch", pair: "3-2" },
    ];
    if (!tocfl.length) return shuffleDet(fallbackWords, seed);
    const items = [];
    for (const row of tocfl) {
      const w = Array.isArray(row) ? row[0] : (row && row.w);
      const pyTw = Array.isArray(row) ? row[1] : (row && row.py);
      const b = Array.isArray(row) ? row[2] : (row && row.b);
      if (!w || !pyTw || b !== band) continue;
      // Skip initial 不 / 一 tone-sandhi words where zh-TW TTS differs from citation tone
      if (w.startsWith("不") || w.startsWith("一")) continue;
      const h = String(w).match(HAN_RE) || [];
      if (h.length !== 2 || h.join("") !== w) continue;
      const pair = extractTonePair(pyTw);
      // Skip 3-3 sandhi pairs where zh-TW TTS pronounces them as 2-3 (contradicts citation tone answer)
      if (!pair || pair === "3-3") continue;
      const viRec = S.vi && typeof S.vi.get === "function" ? S.vi.get(w) : null;
      const vn = typeof viRec === "string" ? viRec : (isPlainObj(viRec) && typeof viRec.vn === "string" ? viRec.vn : "");
      items.push({ w, py: String(pyTw).trim(), vn, pair });
    }
    return items.length >= 8 ? shuffleDet(items, seed).slice(0, 80) : shuffleDet(fallbackWords, seed);
  }

  async function render(arg, ctx) {
    const { S, esc, fmt, getJSON, saveSettings, showToast, setView } = ctx;
    const renderSeq = (window._listenRenderSeq = (window._listenRenderSeq || 0) + 1);
    window.onkeydown = null;
    stopPlayback();
    window._stopListenPlayback = stopPlayback;

    if (!S.listenUI) {
      S.listenUI = {
        tab: "tones", // tones | comp
        toneCat: "tone23", // tone23 | aspirated | taiwan_retro | matrix
        matrixBand: "A2",
        rate: 1.0,
        seed: 1,
        toneIdx: 0,
        matrixIdx: 0,
        answered: null,
        bandFilter: "all",
        statusFilter: "all",
        pickedAns: {},
        submitted: {},
        transcriptOpen: {},
        listenCount: {},
        queues: { tones: null, matrix: null },
        qKeys: { tones: "", matrix: "" },
      };
    }
    const ui = S.listenUI;

    const data = await loadAllData(getJSON);
    if (window._listenRenderSeq !== renderSeq) return;
    const curH = location.hash || "";
    if (curH !== "#luyen-nghe" && !curH.startsWith("#luyen-nghe/")) return;

    const saved = liveSaved(() => getListeningSaved(S));
    const persist = () => {
      saveSettings().catch((e) => console.error("Failed to save listening progress:", e));
      if (window.Sync && typeof window.Sync.onCardGraded === "function") window.Sync.onCardGraded();
    };

    const rawArg = String(arg || "").trim();
    let activeDrill = null;
    if (rawArg.startsWith("bai/")) {
      const id = rawArg.slice(4).trim();
      activeDrill = data.drills.find((d) => d.id === id) || null;
      ui.tab = "comp";
      if (!activeDrill) {
        if (typeof showToast === "function") showToast("Không tìm thấy bài nghe hiểu yêu cầu.");
        try { history.replaceState(null, "", "#luyen-nghe/nghe-hieu"); } catch (e) {}
      }
    } else if (rawArg === "nghe-hieu") {
      ui.tab = "comp";
    } else if (rawArg === "thanh-dieu") {
      ui.tab = "tones";
    }

    if (activeDrill) {
      renderDrillRoom(activeDrill, data.drills, ui, saved, ctx, persist);
      return;
    }

    const summary = computeListeningSummary(saved, data.drills.length);
    const todayKey = localDayKey();
    const tonesTodayNow = Number(saved.dailyTone && saved.dailyTone[todayKey]) || 0;
    const drillsTodayNow = Object.values(saved.completed || {}).filter((ts) => Number(ts) >= 1e9 && localDayKey(ts) === todayKey).length;
    const listenTargetNow = typeof ctx.dailyListenTarget === "function" ? ctx.dailyListenTarget() : 8;
    const listenTodayDone = tonesTodayNow >= listenTargetNow || drillsTodayNow >= 1;
    const activeTabId = ui.tab === "comp" ? "lsTabComp" : "lsTabTones";
    const tabCls = (act) =>
      act
        ? "min-h-[44px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold shadow-sm inline-flex items-center gap-2 transition-colors"
        : "min-h-[44px] px-4 py-2 rounded-xl bg-paper-card text-on-surface-variant border border-border-subtle text-sm font-semibold hover:bg-surface-container-high hover:text-on-surface inline-flex items-center gap-2 transition-colors";

    setView(`
      <div class="max-w-6xl mx-auto px-margin-mobile md:px-margin py-space-lg w-full flex flex-col gap-space-lg">
        <!-- Unified Listening Hub Strip (links back cleanly to Dictation) -->
        <div class="flex items-center gap-2 flex-wrap">
          <a href="#chinh-ta" class="min-h-[44px] px-3.5 py-2 rounded-full bg-paper-card border border-border-subtle text-xs font-semibold text-on-surface-variant hover:border-primary/40 hover:text-on-surface no-underline inline-flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">edit_note</span>
            <span>Chép chính tả</span>
          </a>
          <span class="min-h-[44px] px-3.5 py-2 rounded-full bg-cinnabar-subtle border border-primary text-xs font-semibold text-primary inline-flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">hearing</span>
            <span>Luyện tai &amp; Nghe hiểu TOCFL</span>
          </span>
        </div>

        <!-- Header & KPIs -->
        <section class="bg-paper-card rounded-2xl p-5 md:p-6 border border-border-subtle shadow-sm flex flex-col gap-4">
          <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div class="flex flex-col gap-1.5 min-w-0">
              <div class="flex items-start gap-2.5 min-w-0">
                <span class="w-1.5 h-6 mt-1 rounded-full bg-primary-container shrink-0"></span>
                <div class="flex items-baseline gap-2 flex-wrap min-w-0">
                  <h1 class="font-headline-lg text-headline-lg text-on-surface font-semibold m-0">Luyện tai &amp; Nghe hiểu</h1>
                  <span class="font-serif text-lg font-semibold text-primary whitespace-nowrap" lang="zh-Hant">辨音 · 聽力</span>
                  <span id="listenTodayGoalPill" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-code font-semibold ${listenTodayDone ? "bg-jade-subtle border-secondary/30 text-secondary" : "bg-paper-base border-border-subtle text-on-surface-variant"}" title="Nhiệm vụ luyện tai & nghe hiểu hôm nay">
                    ${listenTodayDone ? `✓ Xong mục tiêu ngày (${fmt(tonesTodayNow)}/${fmt(listenTargetNow)} lượt${drillsTodayNow ? ` · ${fmt(drillsTodayNow)} bài` : ""})` : `Hôm nay: ${fmt(tonesTodayNow)}/${fmt(listenTargetNow)} lượt`}
                  </span>
                </div>
              </div>
              <p class="font-body-sm text-on-surface-variant m-0 max-w-2xl">
                Rèn tai phân biệt cặp thanh điệu, âm bật hơi, đặc sản giọng Đài Loan (<code>zh/z</code>, <code>n/ng</code>) và luyện nghe hội thoại/thông báo tốc độ thật kiểu TOCFL Band A2–B2.
              </p>
            </div>
            <div class="grid grid-cols-3 gap-2.5 shrink-0">
              <div class="px-3 py-2.5 rounded-xl bg-paper-base border border-border-subtle text-center">
                <div class="font-code text-lg font-bold text-on-surface tabular-nums" id="lsKpiToneOk">${fmt(summary.toneOk)}</div>
                <div class="text-xs font-medium text-on-surface-variant">Lượt nghe đúng</div>
              </div>
              <div class="px-3 py-2.5 rounded-xl bg-jade-subtle border border-secondary/25 text-center">
                <div class="font-code text-lg font-bold text-secondary tabular-nums" id="lsKpiToneAcc">${summary.toneTotal ? `${summary.toneAcc}%` : "—"}</div>
                <div class="text-xs font-medium text-secondary">Độ nhạy tai</div>
              </div>
              <div class="px-3 py-2.5 rounded-xl bg-cinnabar-subtle border border-primary/20 text-center">
                <div class="font-code text-lg font-bold text-primary tabular-nums">${fmt(summary.completedDrills)}/${fmt(summary.totalDrills)}</div>
                <div class="text-xs font-medium text-primary">Bài nghe xong</div>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between gap-3 flex-wrap pt-2 border-t border-border-subtle">
            <div class="tab-split flex items-center gap-2 flex-wrap" role="tablist" aria-label="Chế độ luyện nghe">
              <button type="button" role="tab" id="lsTabTones" aria-selected="${ui.tab === "tones" ? "true" : "false"}" aria-controls="listenBody" class="${tabCls(ui.tab === "tones")}">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">graphic_eq</span>
                <span>Thanh điệu &amp; Cặp âm (${data.tones.length} cặp + 4×4)</span>
              </button>
              <button type="button" role="tab" id="lsTabComp" aria-selected="${ui.tab === "comp" ? "true" : "false"}" aria-controls="listenBody" class="${tabCls(ui.tab === "comp")}">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">headphones</span>
                <span>Nghe hiểu hội thoại TOCFL (${data.drills.length} bài)</span>
              </button>
            </div>
            <div class="flex items-center gap-1.5" aria-label="Tốc độ giọng đọc">
              <span class="text-xs font-semibold text-on-surface-variant">Tốc độ:</span>
              ${[0.85, 1.0, 1.15].map((rt) => `
                <button type="button" data-ls-rate="${rt}" aria-pressed="${ui.rate === rt ? "true" : "false"}" class="min-h-[44px] px-3 py-1.5 rounded-lg font-code text-xs font-semibold border ${ui.rate === rt ? "bg-cinnabar-subtle border-primary text-primary" : "bg-paper-base border-border-subtle text-on-surface-variant"}">${rt}×</button>
              `).join("")}
            </div>
          </div>
        </section>

        <div id="listenBody" role="tabpanel" aria-labelledby="${activeTabId}"></div>
      </div>
    `);

    const t1 = document.getElementById("lsTabTones");
    const t2 = document.getElementById("lsTabComp");
    if (t1) t1.addEventListener("click", () => { if (ui.tab !== "tones") { ui.tab = "tones"; ui.answered = null; try { history.replaceState(null, "", "#luyen-nghe/thanh-dieu"); } catch (e) {} render("thanh-dieu", ctx); } });
    if (t2) t2.addEventListener("click", () => { if (ui.tab !== "comp") { ui.tab = "comp"; ui.answered = null; try { history.replaceState(null, "", "#luyen-nghe/nghe-hieu"); } catch (e) {} render("nghe-hieu", ctx); } });
    document.querySelectorAll("[data-ls-rate]").forEach((b) => {
      b.addEventListener("click", () => {
        ui.rate = Number(b.dataset.lsRate) || 1.0;
        render(ui.tab === "comp" ? "nghe-hieu" : "thanh-dieu", ctx);
      });
    });

    const body = document.getElementById("listenBody");
    if (!body) return;

    if (ui.tab === "comp") {
      renderCompLibrary(body, data.drills, ui, saved, ctx);
    } else {
      renderToneLab(body, data.tones, ui, saved, ctx, persist);
    }
  }

  function renderToneLab(host, pairs, ui, saved, ctx, persist) {
    const { esc, fmt, speak } = ctx;
    const isMatrix = ui.toneCat === "matrix";

    const catChip = (val, label) => {
      const act = ui.toneCat === val;
      return `<button type="button" data-ls-cat="${val}" aria-pressed="${act ? "true" : "false"}" class="min-h-[44px] px-3.5 py-2 rounded-full text-xs font-semibold border transition-colors ${act ? "bg-cinnabar-subtle border-primary text-primary" : "bg-paper-card border-border-subtle text-on-surface-variant hover:border-primary/40 hover:text-on-surface"}">${esc(label)}</button>`;
    };

    const bumpToneStat = (cat, ok) => {
      const map = {
        tone23: ok ? "tone23Ok" : "tone23Miss",
        aspirated: ok ? "aspOk" : "aspMiss",
        taiwan_retro: ok ? "retroOk" : "retroMiss",
        matrix: ok ? "pairOk" : "pairMiss",
      };
      const k = map[cat] || (ok ? "tone23Ok" : "tone23Miss");
      saved.toneStats[k] = (saved.toneStats[k] || 0) + 1;
      const dk = localDayKey();
      saved.dailyTone[dk] = (Number(saved.dailyTone[dk]) || 0) + 1;
      saved.dailyTone = pruneDailyMap(saved.dailyTone, 60);
      persist();
      const s2 = computeListeningSummary(saved, (cache.drills || []).length);
      const ko = document.getElementById("lsKpiToneOk");
      const ka = document.getElementById("lsKpiToneAcc");
      const kp = document.getElementById("listenTodayGoalPill");
      if (ko) ko.textContent = fmt(s2.toneOk);
      if (ka) ka.textContent = `${s2.toneAcc}%`;
      if (kp) {
        const curT = Number(saved.dailyTone[dk]) || 0;
        const drillsT = Object.values(saved.completed || {}).filter((ts) => Number(ts) >= 1e9 && localDayKey(ts) === dk).length;
        const tgt = typeof ctx.dailyListenTarget === "function" ? ctx.dailyListenTarget() : 8;
        const done = curT >= tgt || drillsT >= 1;
        kp.className = `inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-code font-semibold ${done ? "bg-jade-subtle border-secondary/30 text-secondary" : "bg-paper-base border-border-subtle text-on-surface-variant"}`;
        kp.textContent = done ? `✓ Xong mục tiêu ngày (${fmt(curT)}/${fmt(tgt)} lượt${drillsT ? ` · ${fmt(drillsT)} bài` : ""})` : `Hôm nay: ${fmt(curT)}/${fmt(tgt)} lượt`;
      }
    };

    const cntTone23 = pairs.filter((p) => p && p.cat === "tone23").length;
    const cntAsp = pairs.filter((p) => p && p.cat === "aspirated").length;
    const cntRetro = pairs.filter((p) => p && p.cat === "taiwan_retro").length;
    const catBarHTML = `
      <div class="chip-scroll min-w-0 flex items-center gap-2 flex-wrap">
        ${catChip("tone23", `Cặp thanh điệu (${cntTone23} cặp)`)}
        ${catChip("aspirated", `Bật hơi b/p · d/t · zh/ch (${cntAsp} cặp)`)}
        ${catChip("taiwan_retro", `Giọng Đài zh/z · n/ng (${cntRetro} cặp)`)}
        ${catChip("matrix", "Ma trận 2 thanh điệu (4×4)")}
      </div>
    `;

    if (isMatrix) {
      const mKey = `${ui.matrixBand}|${ui.seed}`;
      if (!Array.isArray(ui.queues.matrix) || ui.qKeys.matrix !== mKey) {
        ui.queues.matrix = buildTonePairMatrixPool(ctx, ui.matrixBand, ui.seed);
        ui.qKeys.matrix = mKey;
        ui.matrixIdx = 0;
        ui.answered = null;
      }
      const list = ui.queues.matrix;
      if (ui.matrixIdx >= list.length) ui.matrixIdx = 0;
      const item = list[ui.matrixIdx];
      const ans = ui.answered;

      host.innerHTML = `
        <div class="flex flex-col gap-space-md">
          <section class="bg-paper-card rounded-2xl p-4 border border-border-subtle flex items-center justify-between gap-2 flex-wrap">
            ${catBarHTML}
            <div class="flex items-center gap-2">
              <label for="lsMatBand" class="text-xs font-semibold text-on-surface-variant">Band:</label>
              <select id="lsMatBand" class="min-h-[44px] px-3 py-1.5 rounded-xl bg-paper-base border border-border-subtle text-sm text-on-surface">
                ${["A1", "A2", "B1", "B2"].map((b) => `<option value="${b}" ${ui.matrixBand === b ? "selected" : ""}>Band ${b}</option>`).join("")}
              </select>
            </div>
          </section>

          <section class="bg-paper-card rounded-2xl p-6 border border-border-subtle shadow-sm flex flex-col items-center gap-5">
            <div class="w-full flex items-center justify-between text-xs text-on-surface-variant">
              <span class="font-semibold">Nghe từ 2 âm tiết rồi chọn cặp thanh điệu (Âm 1 – Âm 2)</span>
              <span class="font-code">Từ ${ui.matrixIdx + 1} / ${list.length} · Space nghe lại</span>
            </div>

            <button type="button" id="lsPlayMatrix" class="min-h-[56px] px-6 py-3 rounded-2xl bg-jade-subtle text-secondary border border-secondary/30 text-base font-bold hover:bg-secondary hover:text-white transition-colors inline-flex items-center gap-2">
              <span class="material-symbols-outlined text-[24px]" aria-hidden="true">volume_up</span>
              <span>Phát âm từ (${ui.rate}×)</span>
            </button>

            ${ans ? `
              <div class="p-4 rounded-xl border w-full max-w-lg text-center flex flex-col gap-1.5 ${ans.ok ? "bg-jade-subtle border-secondary/30" : "bg-cinnabar-subtle border-primary/30"}">
                <div class="font-serif text-3xl font-bold text-on-surface" lang="zh-Hant">${esc(item.w)}</div>
                <div class="font-code text-base font-bold text-primary">${esc(item.py)} · Thanh ${esc(item.pair)}</div>
                ${item.vn ? `<div class="text-sm text-on-surface-variant">${esc(item.vn)}</div>` : ""}
                <div class="text-xs font-semibold ${ans.ok ? "text-secondary" : "text-primary"}">${ans.ok ? "✓ Đôi tai cực chuẩn!" : `✕ Bạn chọn ${esc(ans.choice)} — đáp án đúng là ${esc(item.pair)}`}</div>
              </div>
            ` : ""}

            <div class="grid grid-cols-4 gap-2 w-full max-w-lg">
              ${[1, 2, 3, 4].flatMap((t1) => [1, 2, 3, 4].map((t2) => {
                const pairStr = `${t1}-${t2}`;
                let cls = "ls-matrix-btn";
                if (ans) {
                  if (pairStr === item.pair) cls += " is-correct";
                  else if (ans.choice === pairStr) cls += " is-wrong";
                }
                return `<button type="button" data-ls-mpair="${pairStr}" ${ans ? "disabled" : ""} class="${cls}">T${t1} + T${t2}</button>`;
              })).join("")}
            </div>

            ${ans ? `<button type="button" id="lsNextMatrix" class="min-h-[44px] px-5 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold hover:bg-primary">Từ tiếp theo →</button>` : ""}
          </section>
        </div>
      `;

      host.querySelectorAll("[data-ls-cat]").forEach((b) => b.addEventListener("click", () => { stopPlayback(); ui.toneCat = b.dataset.lsCat; ui.answered = null; renderToneLab(host, pairs, ui, saved, ctx, persist); }));
      const mb = host.querySelector("#lsMatBand");
      if (mb) mb.addEventListener("change", () => { stopPlayback(); ui.matrixBand = mb.value; ui.answered = null; renderToneLab(host, pairs, ui, saved, ctx, persist); });
      const playBtn = host.querySelector("#lsPlayMatrix");
      const doPlay = () => speakText(item.w, ui.rate, speak);
      if (playBtn) playBtn.addEventListener("click", doPlay);
      if (ui._autoPlay && !ui.answered) { ui._autoPlay = false; doPlay(); }
      host.querySelectorAll("[data-ls-mpair]").forEach((b) => {
        b.addEventListener("click", () => {
          if (ui.answered) return;
          const choice = b.dataset.lsMpair;
          const ok = choice === item.pair;
          ui.answered = { choice, ok };
          bumpToneStat("matrix", ok);
          renderToneLab(host, pairs, ui, saved, ctx, persist);
        });
      });
      const nxt = host.querySelector("#lsNextMatrix");
      const goNext = () => { stopPlayback(); ui.matrixIdx = (ui.matrixIdx + 1) % list.length; ui.answered = null; ui._autoPlay = true; renderToneLab(host, pairs, ui, saved, ctx, persist); };
      if (nxt) nxt.addEventListener("click", goNext);

      window.onkeydown = (ev) => {
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        const tag = document.activeElement && document.activeElement.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        if (ev.key === " " && tag !== "BUTTON" && tag !== "A") { ev.preventDefault(); doPlay(); }
        else if (ui.answered && ((ev.key === "Enter" && tag !== "BUTTON" && tag !== "A") || ev.key === "ArrowRight")) { ev.preventDefault(); goNext(); }
      };
      return;
    }

    // Minimal Pair Mode
    const tKey = `${ui.toneCat}|${ui.seed}`;
    if (!Array.isArray(ui.queues.tones) || ui.qKeys.tones !== tKey) {
      ui.queues.tones = buildToneQueue(pairs, ui.toneCat, ui.seed);
      ui.qKeys.tones = tKey;
      ui.toneIdx = 0;
      ui.answered = null;
    }
    const list = ui.queues.tones;
    if (ui.toneIdx >= list.length) ui.toneIdx = 0;
    const cur = list[ui.toneIdx];
    const ans = ui.answered;

    host.innerHTML = `
      <div class="flex flex-col gap-space-md">
        <section class="bg-paper-card rounded-2xl p-4 border border-border-subtle flex items-center justify-between gap-2 flex-wrap">
          ${catBarHTML}
          <button type="button" id="lsShuffleT" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface hover:bg-surface-container-high inline-flex items-center gap-1">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">shuffle</span>
            <span>Xáo cặp</span>
          </button>
        </section>

        ${cur ? `
          <section class="bg-paper-card rounded-2xl p-6 border border-border-subtle shadow-sm flex flex-col items-center gap-5">
            <div class="w-full flex items-center justify-between gap-2 flex-wrap">
              <span class="px-2.5 py-0.5 rounded-full bg-cinnabar-subtle text-primary font-code text-xs font-bold">${ans ? esc(cur.focus) : "Nghe rồi chọn từ đúng"}</span>
              <span class="font-code text-xs text-on-surface-variant">Cặp ${ui.toneIdx + 1} / ${list.length} · Phím 1 / 2 chọn · Space nghe</span>
            </div>

            <button type="button" id="lsPlayTarget" class="min-h-[56px] px-6 py-3 rounded-2xl bg-jade-subtle text-secondary border border-secondary/30 text-base font-bold hover:bg-secondary hover:text-white transition-colors inline-flex items-center gap-2">
              <span class="material-symbols-outlined text-[24px]" aria-hidden="true">volume_up</span>
              <span>Nghe từ cần đoán (${ui.rate}×)</span>
            </button>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-2xl">
              ${["a", "b"].map((side, i) => {
                const opt = cur[side];
                let cls = "trap-opt-btn flex-col items-center text-center py-4";
                if (ans) {
                  if (side === cur.targetSide) cls += " is-correct";
                  else if (ans.choice === side) cls += " is-wrong";
                }
                return `<button type="button" data-ls-side="${side}" ${ans ? "disabled" : ""} class="${cls}">
                  <span class="font-code text-xs text-on-surface-variant">Phím ${i + 1}</span>
                  <span class="font-serif text-3xl font-bold" lang="zh-Hant">${esc(opt.zh)}</span>
                  ${ans
                    ? `<span class="font-code text-sm font-semibold text-primary">${esc(opt.py)}</span>
                  <span class="text-xs text-on-surface-variant">${esc(opt.vn)}</span>`
                    : `<span class="font-code text-xs text-on-surface-variant opacity-70">Pinyin hiện sau khi chọn</span>`}
                </button>`;
              }).join("")}
            </div>

            ${ans ? `
              <div class="p-4 rounded-xl border w-full max-w-2xl flex flex-col gap-3 ${ans.ok ? "bg-jade-subtle border-secondary/30" : "bg-cinnabar-subtle border-primary/30"}">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <strong class="text-sm ${ans.ok ? "text-secondary" : "text-primary"}">${ans.ok ? `✓ Chính xác! Bạn vừa nghe「${esc(cur.target.zh)}」(${esc(cur.target.py)})` : `✕ Chưa đúng — từ vừa phát là「${esc(cur.target.zh)}」(${esc(cur.target.py)})`}</strong>
                  <button type="button" id="lsPlayContrast" class="min-h-[44px] px-3.5 py-2 rounded-full bg-paper-card text-secondary border border-secondary/30 text-xs font-semibold inline-flex items-center gap-1">
                    <span class="material-symbols-outlined text-[16px]" aria-hidden="true">compare_arrows</span>
                    <span>Nghe đối chiếu A ↔ B</span>
                  </button>
                </div>
                <p class="text-sm text-on-surface m-0">Mẹo phân biệt: ${esc(cur.tip)}</p>
                <div class="flex justify-end">
                  <button type="button" id="lsNextTone" class="min-h-[44px] px-5 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold hover:bg-primary">Cặp tiếp theo →</button>
                </div>
              </div>
            ` : ""}
          </section>
        ` : ""}
      </div>
    `;

    host.querySelectorAll("[data-ls-cat]").forEach((b) => b.addEventListener("click", () => { stopPlayback(); ui.toneCat = b.dataset.lsCat; ui.answered = null; renderToneLab(host, pairs, ui, saved, ctx, persist); }));
    const shuf = host.querySelector("#lsShuffleT");
    if (shuf) shuf.addEventListener("click", () => { stopPlayback(); ui.seed++; ui.answered = null; renderToneLab(host, pairs, ui, saved, ctx, persist); });
    if (!cur) { window.onkeydown = null; return; }

    const playTarget = () => speakText(cur.target.zh, ui.rate, speak);
    const pt = host.querySelector("#lsPlayTarget");
    if (pt) pt.addEventListener("click", playTarget);
    if (ui._autoPlay && !ui.answered) { ui._autoPlay = false; playTarget(); }

    const pickSide = (side) => {
      if (ui.answered) return;
      const ok = side === cur.targetSide;
      ui.answered = { choice: side, ok };
      bumpToneStat(cur.cat, ok);
      renderToneLab(host, pairs, ui, saved, ctx, persist);
    };
    host.querySelectorAll("[data-ls-side]").forEach((b) => b.addEventListener("click", () => pickSide(b.dataset.lsSide)));

    const pc = host.querySelector("#lsPlayContrast");
    if (pc) {
      pc.addEventListener("click", () => {
        playTurnsSequentially([{ zh: cur.a.zh }, { zh: cur.b.zh }], ui.rate, null, null, speak);
      });
    }
    const goNext = () => { stopPlayback(); ui.toneIdx = (ui.toneIdx + 1) % list.length; ui.answered = null; ui._autoPlay = true; renderToneLab(host, pairs, ui, saved, ctx, persist); };
    const nxt = host.querySelector("#lsNextTone");
    if (nxt) nxt.addEventListener("click", goNext);

    window.onkeydown = (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (ev.key === " " && tag !== "BUTTON" && tag !== "A") { ev.preventDefault(); playTarget(); }
      else if (!ui.answered && (ev.key === "1" || ev.key === "2")) { ev.preventDefault(); pickSide(ev.key === "1" ? "a" : "b"); }
      else if (ui.answered && ((ev.key === "Enter" && tag !== "BUTTON" && tag !== "A") || ev.key === "ArrowRight")) { ev.preventDefault(); goNext(); }
    };
  }

  function renderCompLibrary(host, drills, ui, saved, ctx) {
    const { esc } = ctx;
    const BAND_META = {
      A2: { label: "Band A · A2", tier: "tier-a" },
      B1: { label: "Band B · B1", tier: "tier-b" },
      B2: { label: "Band B · B2", tier: "tier-indigo" },
    };

    const filtered = drills.filter((d) => {
      if (ui.bandFilter !== "all" && d.band !== ui.bandFilter) return false;
      const done = Boolean(saved.completed[d.id]);
      if (ui.statusFilter === "done" && !done) return false;
      if (ui.statusFilter === "todo" && done) return false;
      return true;
    });
    const suggested = drills.find((d) => !saved.completed[d.id]) || drills[0];
    const chip = (attr, val, label, act) =>
      `<button type="button" ${attr}="${val}" aria-pressed="${act ? "true" : "false"}" class="min-h-[44px] px-3.5 py-2 rounded-full text-xs font-semibold border transition-colors ${act ? "bg-cinnabar-subtle border-primary text-primary" : "bg-paper-card border-border-subtle text-on-surface-variant hover:border-primary/40 hover:text-on-surface"}">${esc(label)}</button>`;

    host.innerHTML = `
      <div class="flex flex-col gap-space-md">
        <section class="bg-paper-card rounded-2xl p-4 border border-border-subtle flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div class="chip-scroll min-w-0 flex items-center gap-2 flex-wrap">
            ${chip("data-ls-bf", "all", `Tất cả (${drills.length})`, ui.bandFilter === "all")}
            ${chip("data-ls-bf", "A2", "A2 · Đời sống", ui.bandFilter === "A2")}
            ${chip("data-ls-bf", "B1", "B1 · Công sở", ui.bandFilter === "B1")}
            ${chip("data-ls-bf", "B2", "B2 · Họp & Bản tin", ui.bandFilter === "B2")}
            <span class="mx-1 text-border-subtle" aria-hidden="true">|</span>
            ${chip("data-ls-sf", "all", "Mọi trạng thái", ui.statusFilter === "all")}
            ${chip("data-ls-sf", "todo", "Chưa xong", ui.statusFilter === "todo")}
            ${chip("data-ls-sf", "done", "Đã xong", ui.statusFilter === "done")}
          </div>
          ${suggested ? `
            <a href="#luyen-nghe/bai/${encodeURIComponent(suggested.id)}" id="btnListenSuggested" class="min-h-[44px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-xs font-semibold hover:bg-primary no-underline inline-flex items-center justify-center gap-1.5 shrink-0">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">headphones</span>
              <span>Nghe bài gợi ý (${esc(suggested.band)}) →</span>
            </a>
          ` : ""}
        </section>

        <section class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-space-md">
          ${filtered.length ? filtered.map((d) => {
            const meta = BAND_META[d.band] || BAND_META.B1;
            const done = Boolean(saved.completed[d.id]);
            const best = saved.quizBest[d.id] || 0;
            return `
              <a href="#luyen-nghe/bai/${encodeURIComponent(d.id)}" class="dicta-topic-card ${meta.tier}${done ? " is-completed" : ""} no-underline flex flex-col justify-between gap-3">
                <div class="flex flex-col gap-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="px-2.5 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-code text-xs font-bold">${esc(meta.label)} · ${esc(d.genre)}</span>
                    ${done ? `<span class="px-2.5 py-0.5 rounded-full bg-jade-subtle text-secondary text-xs font-bold">✓ Xong</span>` : ""}
                  </div>
                  <div class="font-serif text-lg font-bold text-on-surface" lang="zh-Hant">${esc(d.titleZh)}</div>
                  <div class="text-sm font-semibold text-on-surface-variant">${esc(d.titleVi)}</div>
                </div>
                <div class="flex items-center justify-between gap-2 pt-2 border-t border-border-subtle text-xs text-on-surface-variant">
                  <span class="font-code">${d.turns.length} lượt · ${d.questions.length} câu hỏi${best > 0 ? ` · Cao nhất ${best}%` : ""}</span>
                  <span class="text-primary font-semibold">Vào nghe →</span>
                </div>
              </a>
            `;
          }).join("") : `<div class="md:col-span-2 lg:col-span-3 bg-paper-card rounded-2xl p-8 border border-border-subtle text-center text-sm text-on-surface-variant">Không có bài nghe nào khớp bộ lọc hiện tại.</div>`}
        </section>
      </div>
    `;

    host.querySelectorAll("[data-ls-bf]").forEach((b) => b.addEventListener("click", () => { ui.bandFilter = b.dataset.lsBf; renderCompLibrary(host, drills, ui, saved, ctx); }));
    host.querySelectorAll("[data-ls-sf]").forEach((b) => b.addEventListener("click", () => { ui.statusFilter = b.dataset.lsSf; renderCompLibrary(host, drills, ui, saved, ctx); }));
  }

  function renderDrillRoom(drill, drills, ui, saved, ctx, persist) {
    const { esc, speak, setView } = ctx;
    const id = drill.id;
    if (!ui.pickedAns[id]) ui.pickedAns[id] = {};
    const isSub = Boolean(ui.submitted[id]);
    const showTr = Boolean(ui.transcriptOpen[id]);
    const isDone = Boolean(saved.completed[id]);
    const idx = drills.indexOf(drill);
    const prevD = idx > 0 ? drills[idx - 1] : null;
    const nextD = drills[idx + 1] || drills.find((d) => !saved.completed[d.id] && d.id !== id) || null;
    const evidenceSet = new Set(isSub ? drill.questions.map((q) => q.evidenceTurnIdx) : []);

    let scoreText = "";
    if (isSub) {
      const okCnt = drill.questions.filter((q, qi) => ui.pickedAns[id][qi] === q.answerIdx).length;
      const pct = Math.round((okCnt / drill.questions.length) * 100);
      scoreText = `Kết quả: ${okCnt}/${drill.questions.length} đúng (${pct}%)`;
    }

    setView(`
      <div class="max-w-5xl mx-auto px-margin-mobile md:px-margin py-space-lg w-full flex flex-col gap-space-lg">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <a href="#luyen-nghe/nghe-hieu" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-card border border-border-subtle text-sm font-semibold text-on-surface hover:bg-surface-container-high no-underline inline-flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_back</span>
            <span>Kho bài nghe hiểu</span>
          </a>
          <div class="flex items-center gap-2">
            ${prevD ? `<a href="#luyen-nghe/bai/${encodeURIComponent(prevD.id)}" data-ls-navdrill="${esc(prevD.id)}" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-card border border-border-subtle text-xs font-semibold text-on-surface-variant no-underline inline-flex items-center">← Bài trước</a>` : ""}
            ${nextD ? `<a href="#luyen-nghe/bai/${encodeURIComponent(nextD.id)}" data-ls-navdrill="${esc(nextD.id)}" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-card border border-border-subtle text-xs font-semibold text-primary no-underline inline-flex items-center">Bài tiếp →</a>` : ""}
          </div>
        </div>

        <!-- Audio Control Card -->
        <section class="bg-paper-card rounded-2xl p-5 md:p-6 border border-border-subtle shadow-sm flex flex-col gap-4">
          <div class="flex items-start justify-between gap-3 flex-wrap">
            <div class="flex flex-col gap-1">
              <span class="px-2.5 py-0.5 rounded-full bg-cinnabar-subtle text-primary font-code text-xs font-bold self-start">Band ${esc(drill.band)} · ${esc(drill.genre)}</span>
              <h1 class="font-serif text-2xl font-bold text-on-surface m-0 mt-1" lang="zh-Hant">${esc(drill.titleZh)}</h1>
              <div class="text-sm font-semibold text-on-surface-variant">${esc(drill.titleVi)}</div>
            </div>
            <button type="button" id="lsToggleDone" aria-pressed="${isDone ? "true" : "false"}" class="min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 ${isDone ? "bg-jade-subtle border-secondary text-secondary" : "bg-paper-base border-border-subtle text-on-surface"}">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">${isDone ? "check_circle" : "radio_button_unchecked"}</span>
              <span>${isDone ? "Đã hoàn thành" : "Đánh dấu hoàn thành"}</span>
            </button>
          </div>

          <div class="p-4 rounded-xl bg-paper-base border border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex items-center gap-2 flex-wrap">
              <button type="button" id="lsPlayAll" class="min-h-[44px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold hover:bg-primary inline-flex items-center gap-1.5">
                <span class="material-symbols-outlined text-[20px]" aria-hidden="true">play_arrow</span>
                <span>Phát đoạn hội thoại</span>
              </button>
              <button type="button" id="lsStopAll" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-card border border-border-subtle text-xs font-semibold text-on-surface hover:bg-surface-container-high inline-flex items-center gap-1">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">stop</span>
                <span>Dừng</span>
              </button>
              <span id="lsPlayStatus" role="status" class="font-code text-xs text-on-surface-variant">Đã nghe: ${ui.listenCount[id] || 0} lần</span>
            </div>
            <div class="flex items-center gap-1.5">
              ${[0.85, 1.0, 1.15].map((rt) => `
                <button type="button" data-ls-drate="${rt}" aria-pressed="${ui.rate === rt ? "true" : "false"}" class="min-h-[44px] px-3 py-1.5 rounded-lg font-code text-xs font-semibold border ${ui.rate === rt ? "bg-cinnabar-subtle border-primary text-primary" : "bg-paper-card border-border-subtle text-on-surface-variant"}">${rt}×</button>
              `).join("")}
            </div>
          </div>
        </section>

        <!-- Questions -->
        <section class="bg-paper-card rounded-2xl p-5 md:p-6 border border-border-subtle shadow-sm flex flex-col gap-5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <h2 class="font-headline-md text-lg font-semibold text-on-surface m-0">Câu hỏi nghe hiểu (${drill.questions.length} câu)</h2>
            ${scoreText ? `<span id="lsScoreBanner" class="px-3 py-1 rounded-full bg-jade-subtle text-secondary font-code text-xs font-bold">${esc(scoreText)}</span>` : ""}
          </div>

          ${drill.questions.map((q, qi) => {
            const picked = ui.pickedAns[id][qi];
            return `
              <div class="p-4 rounded-xl bg-paper-base border border-border-subtle flex flex-col gap-3">
                <div class="flex flex-col gap-0.5">
                  <div class="font-serif text-base font-bold text-on-surface" lang="zh-Hant">${qi + 1}. ${esc(q.qZh)}</div>
                  <div class="text-xs text-on-surface-variant">${esc(q.qVi)}</div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  ${q.options.map((opt, oi) => {
                    let cls = "trap-opt-btn justify-start text-left text-sm";
                    if (isSub) {
                      if (oi === q.answerIdx) cls += " is-correct";
                      else if (picked === oi) cls += " is-wrong";
                    } else if (picked === oi) {
                      cls += " is-selected";
                    }
                    const letter = ["A", "B", "C", "D"][oi] || String(oi + 1);
                    return `<button type="button" data-ls-q="${qi}" data-ls-o="${oi}" aria-pressed="${picked === oi ? "true" : "false"}" ${isSub ? "disabled" : ""} class="${cls}">
                      <span class="trap-key-badge font-code text-xs px-2 py-0.5 rounded shrink-0">${letter}</span>
                      <span class="font-serif" lang="zh-Hant">${esc(opt)}</span>
                    </button>`;
                  }).join("")}
                </div>
                ${isSub ? `<div class="text-xs text-secondary font-semibold">Giải thích: ${esc(q.explainVi)}</div>` : ""}
              </div>
            `;
          }).join("")}

          <div class="flex items-center justify-between gap-2 flex-wrap">
            <button type="button" id="lsToggleTranscript" aria-expanded="${showTr ? "true" : "false"}" aria-controls="lsTranscriptBox" class="min-h-[44px] px-4 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface hover:bg-surface-container-high">
              ${showTr ? "Ẩn kịch bản (Transcript)" : "Hiện kịch bản (Transcript)"}
            </button>
            <div class="flex items-center gap-2">
              ${isSub ? `<button type="button" id="lsRetryQuiz" class="min-h-[44px] px-4 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface">Làm lại</button>` : `<button type="button" id="lsSubmitQuiz" class="min-h-[44px] px-5 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold hover:bg-primary">Nộp bài &amp; Chấm điểm</button>`}
            </div>
          </div>
        </section>

        <!-- Collapsible Transcript with Evidence Highlight -->
        <section id="lsTranscriptBox" ${showTr ? "" : "hidden"} class="bg-paper-card rounded-2xl p-5 border border-border-subtle shadow-sm flex flex-col gap-3">
          <h3 class="font-headline-md text-base font-semibold text-on-surface m-0">Kịch bản chi tiết (Transcript)</h3>
          <div class="flex flex-col gap-2.5">
            ${drill.turns.map((t, ti) => `
              <div class="p-3.5 rounded-xl border flex flex-col gap-1 ${evidenceSet.has(ti) ? "bg-jade-subtle border-secondary/40" : "bg-paper-base border-border-subtle"}">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="font-code text-xs font-bold text-primary">${esc(t.speaker)}</span>
                    ${evidenceSet.has(ti) ? `<span class="px-2 py-0.5 rounded-full bg-paper-card text-secondary text-xs font-bold">Chứa đáp án</span>` : ""}
                  </div>
                  <button type="button" data-ls-turn="${ti}" class="min-h-[44px] px-3 py-1.5 rounded-full bg-paper-card border border-border-subtle text-secondary text-xs font-semibold inline-flex items-center gap-1" aria-label="Nghe câu ${ti + 1}">
                    <span class="material-symbols-outlined text-[15px]" aria-hidden="true">volume_up</span>
                    <span>Nghe</span>
                  </button>
                </div>
                <div class="font-serif text-base text-on-surface" lang="zh-Hant">${esc(t.zh)}</div>
                <div class="font-code text-xs text-on-surface-variant">${esc(t.py)}</div>
                <div class="text-xs text-on-surface-variant">${esc(t.vi)}</div>
              </div>
            `).join("")}
          </div>
        </section>
      </div>
    `);

    const setPlayStatus = (msg) => {
      const el = document.getElementById("lsPlayStatus");
      if (el) el.textContent = msg;
    };
    const playAll = document.getElementById("lsPlayAll");
    if (playAll) {
      playAll.addEventListener("click", () => {
        ui.listenCount[id] = (ui.listenCount[id] || 0) + 1;
        playTurnsSequentially(
          drill.turns,
          ui.rate,
          (ti) => setPlayStatus(`Đang phát lượt ${ti + 1}/${drill.turns.length} (Lần ${ui.listenCount[id]})`),
          () => setPlayStatus(`Đã nghe xong · Tổng ${ui.listenCount[id]} lần`),
          speak
        );
      });
    }
    // Arrived from "Bài trước / Bài tiếp": play the new passage right away (route already stopped the old one).
    document.querySelectorAll("[data-ls-navdrill]").forEach((a) => a.addEventListener("click", () => { ui._autoPlayDrill = a.dataset.lsNavdrill; }));
    if (ui._autoPlayDrill && ui._autoPlayDrill !== id) ui._autoPlayDrill = null;
    if (playAll && ui._autoPlayDrill === id && !isSub) {
      ui._autoPlayDrill = null;
      setTimeout(() => { if (document.getElementById("lsPlayAll") === playAll) playAll.click(); }, 200);
    }
    const stopBtn = document.getElementById("lsStopAll");
    if (stopBtn) stopBtn.addEventListener("click", () => { stopPlayback(); setPlayStatus(`Đã dừng · Đã nghe ${ui.listenCount[id] || 0} lần`); });

    document.querySelectorAll("[data-ls-drate]").forEach((b) => {
      b.addEventListener("click", () => {
        stopPlayback();
        ui.rate = Number(b.dataset.lsDrate) || 1.0;
        renderDrillRoom(drill, drills, ui, saved, ctx, persist);
      });
    });
    document.querySelectorAll("[data-ls-q]").forEach((b) => {
      b.addEventListener("click", () => {
        if (isSub) return;
        const qi = Number(b.dataset.lsQ);
        const oi = Number(b.dataset.lsO);
        ui.pickedAns[id][qi] = oi;
        document.querySelectorAll(`[data-ls-q="${qi}"]`).forEach((btn) => {
          const sel = Number(btn.dataset.lsO) === oi;
          btn.classList.toggle("is-selected", sel);
          btn.setAttribute("aria-pressed", sel ? "true" : "false");
        });
      });
    });
    document.querySelectorAll("[data-ls-turn]").forEach((b) => {
      b.addEventListener("click", () => {
        const t = drill.turns[Number(b.dataset.lsTurn)];
        if (t && t.zh) speakText(t.zh, ui.rate, speak);
      });
    });

    const trBtn = document.getElementById("lsToggleTranscript");
    if (trBtn) {
      trBtn.addEventListener("click", () => {
        const nextOpen = !Boolean(ui.transcriptOpen[id]);
        ui.transcriptOpen[id] = nextOpen;
        const box = document.getElementById("lsTranscriptBox");
        if (box) box.hidden = !nextOpen;
        trBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
        trBtn.textContent = nextOpen ? "Ẩn kịch bản (Transcript)" : "Hiện kịch bản (Transcript)";
      });
    }

    const subBtn = document.getElementById("lsSubmitQuiz");
    if (subBtn) {
      subBtn.addEventListener("click", () => {
        stopPlayback();
        ui.submitted[id] = true;
        ui.transcriptOpen[id] = true;
        const okCnt = drill.questions.filter((q, qi) => ui.pickedAns[id][qi] === q.answerIdx).length;
        const pct = Math.round((okCnt / drill.questions.length) * 100);
        if (pct > (saved.quizBest[id] || 0)) saved.quizBest[id] = pct;
        if (pct >= 50) {
          saved.completed[id] = Date.now();
          delete saved.completedRemoved[id];
        }
        persist();
        renderDrillRoom(drill, drills, ui, saved, ctx, persist);
      });
    }

    const retryBtn = document.getElementById("lsRetryQuiz");
    if (retryBtn) {
      retryBtn.addEventListener("click", () => {
        stopPlayback();
        ui.pickedAns[id] = {};
        ui.submitted[id] = false;
        ui.transcriptOpen[id] = false;
        renderDrillRoom(drill, drills, ui, saved, ctx, persist);
      });
    }

    const doneBtn = document.getElementById("lsToggleDone");
    if (doneBtn) {
      doneBtn.addEventListener("click", () => {
        const nowDone = !Boolean(saved.completed[id]);
        const ts = Date.now();
        if (nowDone) { saved.completed[id] = ts; delete saved.completedRemoved[id]; }
        else { delete saved.completed[id]; saved.completedRemoved[id] = ts; }
        persist();
        renderDrillRoom(drill, drills, ui, saved, ctx, persist);
      });
    }
  }

  const api = {
    render,
    stopPlayback,
    toneNumberFromSyllable,
    extractTonePair,
    buildTonePairMatrixPool,
    computeListeningSummary,
    buildToneQueue,
  };

  if (typeof root !== "undefined") root.ListeningLab = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
