"use strict";
// C3: Taiwan Writing Studio (#luyen-viet)
// Tab 1: 寫字 Hanzi Stroke & Recall Lab (HanziWriter offline + HanziPad freehand)
// Tab 2: 寫作 Sentence Builder & Guided TOCFL Composition (12 Taiwan prompts A2-B2)
(function (root) {
  const HAN_RE = /\p{Script=Han}/gu;
  const SINGLE_HAN_RE = /\p{Script=Han}/u;
  const TOCFL_BANDS = [
    { value: "Novice 1", label: "Novice 1 (N1)" },
    { value: "Novice 2", label: "Novice 2 (N2)" },
    { value: "A1", label: "Band A1" },
    { value: "A2", label: "Band A2" },
    { value: "B1", label: "Band B1" },
    { value: "B2", label: "Band B2" },
    { value: "C", label: "Band C" },
  ];

  function isPlainObj(o) {
    return Boolean(o && typeof o === "object" && !Array.isArray(o));
  }

  function countHanChars(text) {
    const m = String(text || "").match(HAN_RE);
    return m ? m.length : 0;
  }

  function extractUniqueHanChars(items, limit = 20, toTradFn = null) {
    const out = [];
    const seen = new Set();
    const list = Array.isArray(items) ? items : [items];
    for (const item of list) {
      const raw = typeof item === "string" ? item : (item && item.w ? item.w : "");
      const converted = typeof toTradFn === "function" ? toTradFn(raw) : raw;
      const chars = String(converted || "").match(HAN_RE) || [];
      for (const ch of chars) {
        if (seen.has(ch)) continue;
        seen.add(ch);
        out.push(ch);
        if (limit > 0 && out.length >= limit) return out;
      }
    }
    return out;
  }

  function normalizeSentenceForCompare(text, toTradFn = null) {
    const raw = String(text || "").trim();
    const trad = typeof toTradFn === "function" ? toTradFn(raw) : raw;
    return trad
      .replace(/[\s，,。\.！？!\?、；;：:「」『』""''（）()【】\[\]…—\-·]/g, "")
      .toLowerCase();
  }

  function evaluateChecklist(text, checklist, toTradFn = null) {
    const raw = String(text || "");
    const trad = typeof toTradFn === "function" ? toTradFn(raw) : raw;
    const hay = `${raw}\n${trad}`.toLowerCase();
    const items = Array.isArray(checklist) ? checklist : [];
    const results = items.map((item) => {
      const patterns = Array.isArray(item.patterns) ? item.patterns : [];
      let hit = "";
      for (const p of patterns) {
        const needle = String(p || "").trim();
        if (!needle) continue;
        if (hay.includes(needle.toLowerCase())) {
          hit = needle;
          break;
        }
      }
      return {
        id: item.id || "",
        label: item.label || "",
        matched: Boolean(hit),
        hitPattern: hit,
      };
    });
    const passedCount = results.filter((r) => r.matched).length;
    return { results, passedCount, totalCount: results.length };
  }

  function computeWritingSummary(saved, totalPrompts = 0) {
    const s = isPlainObj(saved) ? saved : {};
    const cs = isPlainObj(s.charStats) ? s.charStats : {};
    const comp = isPlainObj(s.completed) ? s.completed : {};
    const drafts = isPlainObj(s.drafts) ? s.drafts : {};
    let practicedChars = 0;
    let blindMasteredChars = 0;
    for (const [ch, row] of Object.entries(cs)) {
      if ([...ch].length !== 1 || !SINGLE_HAN_RE.test(ch) || !isPlainObj(row)) continue;
      if ((row.ok || 0) > 0) practicedChars++;
      if ((row.blindOk || 0) > 0) blindMasteredChars++;
    }
    const completedPrompts = Object.keys(comp).filter((k) => comp[k]).length;
    const savedDrafts = Object.keys(drafts).filter((k) => drafts[k] && String(drafts[k].text || "").trim()).length;
    return {
      practicedChars,
      blindMasteredChars,
      completedPrompts,
      totalPrompts: Number(totalPrompts) || 0,
      savedDrafts,
    };
  }

  function shuffleDeterministic(arr, seed = 1) {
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

  function shuffleNonIdentity(length, seed = 1) {
    const indices = Array.from({ length }, (_, i) => i);
    if (length <= 1) return indices;
    let out = shuffleDeterministic(indices, seed);
    if (out.every((v, i) => v === i)) {
      out.push(out.shift());
    }
    return out;
  }

  // ===================== BROWSER RUNTIME =====================
  let promptsCache = null;
  let promptsPromise = null;

  async function loadPrompts(getJSON) {
    if (Array.isArray(promptsCache) && promptsCache.length) return promptsCache;
    if (!promptsPromise) {
      promptsPromise = getJSON("data/writing_prompts.json")
        .then((arr) => {
          if (Array.isArray(arr) && arr.length) promptsCache = arr;
          return promptsCache || [];
        })
        .catch((err) => {
          console.error("Failed to load writing prompts:", err);
          promptsPromise = null;
          return [];
        });
    }
    return promptsPromise;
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

  function getWritingSaved(S) {
    if (!isPlainObj(S.settings)) S.settings = {};
    if (!isPlainObj(S.settings.writing)) S.settings.writing = {};
    const w = S.settings.writing;
    if (!isPlainObj(w.charStats)) w.charStats = {};
    if (!isPlainObj(w.completed)) w.completed = {};
    if (!isPlainObj(w.completedRemoved)) w.completedRemoved = {};
    if (!isPlainObj(w.drillBest)) w.drillBest = {};
    if (!isPlainObj(w.drafts)) w.drafts = {};
    if (!isPlainObj(w.draftsRemoved)) w.draftsRemoved = {};
    return w;
  }

  function trimCharStats(cs) {
    const entries = Object.entries(cs).filter(([ch, v]) => [...ch].length === 1 && SINGLE_HAN_RE.test(ch) && isPlainObj(v));
    if (entries.length <= 600) return;
    entries.sort((a, b) => (b[1].last || 0) - (a[1].last || 0));
    const keep = new Set(entries.slice(0, 600).map(([k]) => k));
    for (const k of Object.keys(cs)) if (!keep.has(k)) delete cs[k];
  }

  function noteMatchesBand(n, targetBand) {
    if (!n || n.kind !== "vocab" || (n.deck && n.deck.id === "bo-thu")) return false;
    if (n.band === targetBand) return true;
    if (n.bands && typeof n.bands.has === "function" && n.bands.has(targetBand)) return true;
    if (Array.isArray(n.bands) && n.bands.includes(targetBand)) return true;
    return false;
  }

  function buildCharQueue(ctx, ui, saved) {
    const { S, noteLevel, inLearning, toTraditionalTw } = ctx;
    const notes = Array.isArray(S.notes) ? S.notes : [];
    const cs = saved.charStats || {};
    const limit = ui.sessionSize || 12;

    if (ui.source === "custom") {
      const tradCustom = typeof toTraditionalTw === "function" ? toTraditionalTw(ui.customText || "學習台灣中文寫作") : (ui.customText || "學習台灣中文寫作");
      const chars = extractUniqueHanChars(tradCustom, 40);
      return chars.map((ch) => ({ ch, word: findWordForChar(ch, notes, tradCustom) }));
    }

    let pool = [];
    if (ui.source === "weak") {
      pool = notes.filter((n) => {
        if (!n || n.kind !== "vocab" || (n.deck && n.deck.id === "bo-thu")) return false;
        const lvl = typeof noteLevel === "function" ? noteLevel(n) : 0;
        if (lvl === 1) return true;
        if (S.srs && typeof ctx.cardId === "function") {
          for (const t of ["rec", "lis", "wri", "clo"]) {
            const st = S.srs.get(ctx.cardId(n, t));
            if (st && (st.lapses || 0) > 0) return true;
          }
        }
        return false;
      });
    } else if (ui.source === "learning") {
      pool = notes.filter((n) => {
        if (!n || n.kind !== "vocab" || (n.deck && n.deck.id === "bo-thu")) return false;
        const lvl = typeof noteLevel === "function" ? noteLevel(n) : 0;
        return (typeof inLearning === "function" && inLearning(n)) || (lvl >= 1 && lvl <= 3);
      });
    } else {
      const targetBand = ui.band || "A1";
      pool = notes.filter((n) => noteMatchesBand(n, targetBand));
    }

    const charToNote = new Map();
    for (const n of pool) {
      const chars = String(n.w || "").match(HAN_RE) || [];
      for (const ch of chars) {
        if (!charToNote.has(ch)) charToNote.set(ch, n);
      }
    }
    const allChars = [...charToNote.keys()];
    allChars.sort((a, b) => {
      const sa = cs[a] || { ok: 0, miss: 0, blindOk: 0, last: 0 };
      const sb = cs[b] || { ok: 0, miss: 0, blindOk: 0, last: 0 };
      const scoreA = (sa.blindOk || 0) * 3 + (sa.ok || 0) - (sa.miss || 0);
      const scoreB = (sb.blindOk || 0) * 3 + (sb.ok || 0) - (sb.miss || 0);
      if (scoreA !== scoreB) return scoreA - scoreB;
      return (sa.last || 0) - (sb.last || 0);
    });
    const slice = allChars.slice(0, Math.min(allChars.length, limit * 3));
    const ordered = ui.batchSeed > 0 ? shuffleDeterministic(slice, ui.batchSeed).slice(0, limit) : slice.slice(0, limit);
    return ordered.map((ch) => ({ ch, word: charToNote.get(ch) ? charToNote.get(ch).w : ch, note: charToNote.get(ch) || null }));
  }

  function findWordForChar(ch, notes, customText) {
    const cleanCustom = String(customText || "").trim();
    if (cleanCustom && cleanCustom.includes(ch) && countHanChars(cleanCustom) <= 6) return cleanCustom;
    if (Array.isArray(notes)) {
      const exact = notes.find((n) => n && n.kind === "vocab" && n.w === ch);
      if (exact) return exact.w;
      const contains = notes.find((n) => n && n.kind === "vocab" && String(n.w || "").includes(ch));
      if (contains) return contains.w;
    }
    return ch;
  }

  function extractViString(rec, field) {
    if (!rec) return "";
    if (typeof rec === "string") return field === "vn" ? rec : "";
    if (isPlainObj(rec) && typeof rec[field] === "string") return rec[field];
    return "";
  }

  function getCharContextInfo(ch, item, ctx) {
    const { S, itemOf, pyOf } = ctx;
    const notes = Array.isArray(S.notes) ? S.notes : [];
    const note =
      item.note ||
      notes.find((n) => n && n.kind === "vocab" && n.w === item.word) ||
      notes.find((n) => n && n.kind === "vocab" && n.w === ch) ||
      notes.find((n) => n && n.kind === "vocab" && String(n.w || "").includes(ch)) ||
      null;
    const it = note && typeof itemOf === "function" ? itemOf(note) : null;
    const wordKey = (note && note.w) || item.word || ch;
    const viWordRec = S.vi ? S.vi.get(wordKey) : null;
    const viCharRec = S.vi ? S.vi.get(ch) : null;
    const hd = S.hanziDict && S.hanziDict[ch] ? S.hanziDict[ch] : null;

    const charPy = (typeof pyOf === "function" ? pyOf(ch) : "") || "";
    const wordPy = (it && typeof it.py === "string" && it.py) || (typeof pyOf === "function" ? pyOf(wordKey) : "") || charPy;
    // Prefer single-character Sino-Vietnamese from S.vi(ch); avoid displaying a 2-char word's HV as the single-char HV
    const charHv = extractViString(viCharRec, "hv") || (wordKey === ch ? ((it && typeof it.hv === "string" && it.hv) || extractViString(viWordRec, "hv")) : "");
    const wordHv = (it && typeof it.hv === "string" && it.hv) || extractViString(viWordRec, "hv") || "";
    const vn =
      (it && typeof it.vn === "string" && it.vn) ||
      extractViString(viWordRec, "vn") ||
      extractViString(viCharRec, "vn") ||
      "";
    const radical = hd && typeof hd.r === "string" ? hd.r : "";
    return {
      ch,
      word: wordKey,
      band: (note && note.band) || "",
      charPy,
      wordPy,
      charHv,
      wordHv,
      vn,
      radical,
    };
  }

  // Character anatomy (hanzi_dict) + TOCFL words that contain the character — synchronous part of the explanation.
  const HANZI_TYPE_VI = { pictophonetic: "Hình thanh (một phần chỉ nghĩa, một phần gợi âm)", ideographic: "Hội ý (ghép các phần mang nghĩa)", pictographic: "Tượng hình (vẽ lại hình sự vật)" };
  function charAnatomy(ch, ctx) {
    const { S } = ctx;
    const hd = typeof ctx.hanziInfo === "function" ? ctx.hanziInfo(ch) : (S.hanziDict && S.hanziDict[ch]) || null;
    const hvOf = (c) => {
      const r = c && S.vi ? S.vi.get(c) : null;
      return r ? extractViString(r, "hv") : "";
    };
    const out = { type: "", decomp: "", semantic: "", semanticHv: "", phonetic: "", phoneticHv: "", hint: "" };
    if (hd) {
      out.type = HANZI_TYPE_VI[hd.t] || "";
      // Drop ideographic description characters (⿰–⿻ render as tofu) and the "？" placeholder: 雨 + 令
      out.decomp = hd.d ? [...String(hd.d)].filter((c) => !/[\u2FF0-\u2FFF？?]/.test(c)).join(" + ") : "";
      out.semantic = hd.s || "";
      out.semanticHv = hvOf(hd.s);
      out.phonetic = hd.p || "";
      out.phoneticHv = hvOf(hd.p);
      out.hint = hd.h || "";
    }
    return out;
  }
  function tocflWordsWithChar(ch, exclude, ctx, limit = 6) {
    const { S } = ctx;
    const rows = Array.isArray(S.tocfl) ? S.tocfl : [];
    const out = [];
    const seen = new Set();
    for (const r of rows) {
      const rawW = Array.isArray(r) ? r[0] : (r && r.w);
      if (!rawW) continue;
      const w = String(rawW).split("/")[0].replace(/[（(][^）)]*[）)]/g, "").trim();
      if (!w || w === exclude || w === ch || seen.has(w) || !w.includes(ch) || [...w].length > 4) continue;
      seen.add(w);
      const v = S.vi ? (S.vi.get(w) || S.vi.get(rawW)) : null;
      out.push({ w, py: (Array.isArray(r) ? r[1] : r.py) || "", band: (Array.isArray(r) ? r[2] : r.band) || "", vn: v ? extractViString(v, "vn") : "" });
      if (out.length >= limit) break;
    }
    return out;
  }
  function wordExplainHTML(info, ctx, rich) {
    const { esc } = ctx;
    const an = charAnatomy(info.ch, ctx);
    const related = tocflWordsWithChar(info.ch, info.word, ctx);
    const r = rich || null;
    const parts = [];
    if (r && (r.ng.length || r.us || r.ex)) {
      parts.push(`<div class="flex flex-col gap-1">
        <div class="text-xs font-semibold text-on-surface-variant">Giải thích từ「<span lang="zh-Hant">${esc(info.word)}</span>」</div>
        ${r.ng.map((g) => `<div class="text-sm text-on-surface">• ${esc(g)}</div>`).join("")}
        ${r.us ? `<div class="text-xs text-on-surface"><strong>Cách dùng:</strong> ${esc(r.us)}</div>` : ""}
        ${r.ex ? `<div class="mt-1 pl-2 border-l-2 border-primary/30 flex flex-col gap-0.5 text-xs">
          <span class="font-serif text-base text-on-surface" lang="zh-Hant">${esc(r.ex.zh)}</span>
          ${r.ex.py ? `<span class="font-code text-on-surface-variant">${esc(r.ex.py)}</span>` : ""}
          ${r.ex.vn ? `<span class="text-on-surface-variant italic">${esc(r.ex.vn)}</span>` : ""}
        </div>` : ""}
      </div>`);
    } else if (!r) {
      parts.push(`<div class="text-xs text-on-surface-variant">Đang tải giải thích từ…</div>`);
    }
    if (an.type || an.decomp || an.semantic || an.phonetic) {
      const semPh = [
        an.semantic ? `Phần chỉ nghĩa: <span class="font-serif text-sm font-bold" lang="zh-Hant">${esc(an.semantic)}</span>${an.semanticHv ? ` (${esc(an.semanticHv)})` : ""}` : "",
        an.phonetic ? `Phần gợi âm: <span class="font-serif text-sm font-bold" lang="zh-Hant">${esc(an.phonetic)}</span>${an.phoneticHv ? ` (${esc(an.phoneticHv)})` : ""}` : "",
      ].filter(Boolean).join(" · ");
      parts.push(`<div class="flex flex-col gap-1 text-xs">
        <div class="font-semibold text-on-surface-variant">Cấu tạo chữ <span class="font-serif text-sm text-on-surface" lang="zh-Hant">${esc(info.ch)}</span></div>
        ${an.type ? `<div class="text-on-surface">${esc(an.type)}</div>` : ""}
        ${an.decomp ? `<div class="text-on-surface-variant">Ghép từ: <span class="font-serif text-sm" lang="zh-Hant">${esc(an.decomp)}</span></div>` : ""}
        ${semPh ? `<div class="text-on-surface">${semPh}</div>` : ""}
        ${an.hint ? `<div class="text-on-surface-variant italic">${esc(an.hint)}</div>` : ""}
      </div>`);
    }
    if (related.length) {
      parts.push(`<div class="flex flex-col gap-1 text-xs">
        <div class="font-semibold text-on-surface-variant">Từ TOCFL khác có chữ <span class="font-serif text-sm text-on-surface" lang="zh-Hant">${esc(info.ch)}</span></div>
        <div class="flex flex-wrap gap-1.5">
          ${related.map((x) => `<a href="#tu/${encodeURIComponent(x.w)}" class="px-2.5 py-1 rounded-lg bg-paper-card border border-border-subtle no-underline text-on-surface hover:border-primary/40 inline-flex items-baseline gap-1.5" title="${esc(x.vn)}">
            <span class="font-serif text-sm font-semibold" lang="zh-Hant">${esc(x.w)}</span>
            <span class="font-code text-[11px] text-on-surface-variant">${esc(x.py)}</span>
            ${x.vn ? `<span class="text-[11px] text-on-surface-variant truncate max-w-[9rem]">${esc(x.vn.split(/[;；]/)[0])}</span>` : ""}
          </a>`).join("")}
        </div>
      </div>`);
    }
    return parts.join("");
  }

  function cleanupPageHideFlush() {
    if (window._writePageHideHandler) {
      window.removeEventListener("pagehide", window._writePageHideHandler);
      window._writePageHideHandler = null;
    }
  }

  async function render(arg, ctx) {
    const { S, esc, fmt, getJSON, saveSettings, showToast, setView } = ctx;
    const renderSeq = (window._writeRenderSeq = (window._writeRenderSeq || 0) + 1);
    window.onkeydown = null;
    if (typeof window._flushWriteDraftSave === "function") {
      try { window._flushWriteDraftSave(); } catch (e) {}
    }
    window._flushWriteDraftSave = null;
    cleanupPageHideFlush();
    window._writeCharSeq = (window._writeCharSeq || 0) + 1;

    if (!S.writeUI) {
      S.writeUI = {
        tab: "hanzi",
        source: "band",
        band: "A1",
        mode: "trace",
        sessionSize: 12,
        batchSeed: 0,
        customText: "學習台灣中文",
        queue: null,
        queueKey: "",
        idx: 0,
        sessionStatus: {},
        bandFilter: "all",
        statusFilter: "all",
        drillMode: "tokens",
        drillIdx: {},
        drillPicked: {},
        drillTyped: {},
        drillSolved: {},
        drillHintOpen: {},
        outlineOpen: {},
        modelOpen: {},
        padOpen: {},
        rubricChecks: {},
        rubricSyncAt: {},
      };
    }
    const ui = S.writeUI;

    const prompts = await loadPrompts(getJSON);
    if (window._writeRenderSeq !== renderSeq) return;
    const curH = location.hash || "";
    if (curH !== "#luyen-viet" && !curH.startsWith("#luyen-viet/")) return;

    const persistWriting = () => {
      saveSettings().catch((err) => console.error("Failed to save writing progress:", err));
      if (window.Sync && typeof window.Sync.onCardGraded === "function") window.Sync.onCardGraded();
    };

    const rawArg = String(arg || "").trim();
    let activePrompt = null;
    if (rawArg.startsWith("bai/")) {
      const pid = rawArg.slice(4).trim();
      activePrompt = prompts.find((p) => p.id === pid) || null;
      ui.tab = "compose";
      if (!activePrompt) {
        if (typeof showToast === "function") showToast("Không tìm thấy bài luyện viết yêu cầu.");
        try { history.replaceState(null, "", "#luyen-viet/viet-doan"); } catch (e) {}
      }
    } else if (rawArg === "viet-doan") {
      ui.tab = "compose";
    } else if (rawArg.startsWith("tu/")) {
      const wordArg = rawArg.slice(3).trim();
      if (wordArg) {
        ui.tab = "hanzi";
        ui.source = "custom";
        ui.mode = "trace";
        ui.customText = wordArg;
        ui.queue = null;
        ui.idx = 0;
        ui.sessionStatus = {};
      }
    } else if (rawArg === "hanzi") {
      ui.tab = "hanzi";
    }

    const saved = liveSaved(() => getWritingSaved(S));
    const summary = computeWritingSummary(saved, prompts.length);
    const localDayKey = (ts = Date.now()) => {
      if (typeof root !== "undefined" && typeof root.dayKey === "function") return root.dayKey(ts);
      const d = new Date(ts);
      if (d.getHours() < 4) d.setDate(d.getDate() - 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    const computeWriteToday = () => {
      const tk = localDayKey();
      let chars = 0;
      for (const st of Object.values(saved.charStats || {})) {
        const okTs = st ? (Number(st.lastOk) || (Number(st.ok) > 0 && st.lastOk === undefined ? Number(st.last) : 0)) : 0;
        if (okTs >= 1e9 && localDayKey(okTs) === tk) chars++;
      }
      let comp = 0;
      for (const ts of Object.values(saved.completed || {})) {
        if (Number(ts) >= 1e9 && localDayKey(ts) === tk) comp++;
      }
      const target = typeof ctx.dailyWriteTarget === "function" ? ctx.dailyWriteTarget() : 5;
      return { chars, comp, target, done: chars >= target || comp >= 1 };
    };
    const formatWritePill = (w) =>
      w.done
        ? `✓ Xong mục tiêu ngày (${fmt(w.chars)}/${fmt(w.target)} chữ${w.comp ? ` · ${fmt(w.comp)} bài` : ""})`
        : `Hôm nay: ${fmt(w.chars)}/${fmt(w.target)} chữ`;
    const wToday = computeWriteToday();

    if (activePrompt) {
      renderPromptStudio(activePrompt, prompts, ui, saved, ctx, persistWriting);
      return;
    }

    const tabBtnCls = (active) =>
      active
        ? "min-h-[44px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold shadow-sm inline-flex items-center gap-2 transition-colors"
        : "min-h-[44px] px-4 py-2 rounded-xl bg-paper-card text-on-surface-variant border border-border-subtle text-sm font-semibold hover:bg-surface-container-high hover:text-on-surface inline-flex items-center gap-2 transition-colors";

    const activeTabId = ui.tab === "compose" ? "wrTabCompose" : "wrTabHanzi";

    setView(`
      <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg w-full flex flex-col gap-space-lg">
        <!-- Header & KPI Strip -->
        <section class="bg-paper-card rounded-2xl p-5 md:p-6 border border-border-subtle shadow-sm flex flex-col gap-4">
          <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div class="flex flex-col gap-1.5 min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="w-1.5 h-6 rounded-full bg-primary-container shrink-0"></span>
                <h1 class="font-headline-lg text-headline-lg text-on-surface font-semibold m-0">Luyện viết tiếng Hoa</h1>
                <span class="font-serif text-lg font-semibold text-primary" lang="zh-Hant">寫字 · 寫作</span>
                <span id="writeTodayGoalPill" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-code font-semibold ${wToday.done ? "bg-jade-subtle border-secondary/30 text-secondary" : "bg-paper-base border-border-subtle text-on-surface-variant"}" title="Nhiệm vụ luyện viết hôm nay">
                  ${formatWritePill(wToday)}
                </span>
              </div>
              <p class="font-body-sm text-on-surface-variant m-0 max-w-2xl">
                Rèn nhớ nét chữ Phồn thể chuẩn Đài Loan gắn trực tiếp với từ vựng SRS của bạn, và luyện viết câu – đoạn văn theo tình huống đời sống &amp; công sở TOCFL.
              </p>
            </div>
            <div class="grid grid-cols-3 gap-2.5 shrink-0">
              <div class="px-3.5 py-2.5 rounded-xl bg-paper-base border border-border-subtle text-center">
                <div class="font-code text-lg font-bold text-on-surface tabular-nums" id="wrKpiChars">${fmt(summary.practicedChars)}</div>
                <div class="text-xs font-medium text-on-surface-variant">Chữ đã viết</div>
              </div>
              <div class="px-3.5 py-2.5 rounded-xl bg-jade-subtle border border-secondary/25 text-center">
                <div class="font-code text-lg font-bold text-secondary tabular-nums" id="wrKpiBlind">${fmt(summary.blindMasteredChars)}</div>
                <div class="text-xs font-medium text-secondary">Nhớ không mẫu</div>
              </div>
              <div class="px-3.5 py-2.5 rounded-xl bg-cinnabar-subtle border border-primary/20 text-center">
                <div class="font-code text-lg font-bold text-primary tabular-nums" id="wrKpiPrompts">${fmt(summary.completedPrompts)}/${fmt(summary.totalPrompts)}</div>
                <div class="text-xs font-medium text-primary">Bài viết xong</div>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between gap-2.5 flex-wrap pt-2 border-t border-border-subtle">
            <div class="tab-split flex items-center gap-2.5 flex-wrap" role="tablist" aria-label="Chế độ luyện viết">
              <button type="button" role="tab" aria-selected="${ui.tab === "hanzi" ? "true" : "false"}" aria-controls="wrTabBody" id="wrTabHanzi" class="${tabBtnCls(ui.tab === "hanzi")}">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">draw</span>
                <span>Luyện viết chữ Hán (寫字)</span>
              </button>
              <button type="button" role="tab" aria-selected="${ui.tab === "compose" ? "true" : "false"}" aria-controls="wrTabBody" id="wrTabCompose" class="${tabBtnCls(ui.tab === "compose")}">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">edit_document</span>
                <span>Viết câu &amp; đoạn văn (寫作 · ${fmt(prompts.length)} đề)</span>
              </button>
            </div>
            <a href="#luyen-bay/hinh-gan-giong" id="wrToHanziTraps" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-surface-container border border-border-subtle text-xs font-semibold text-on-surface hover:border-primary/40 hover:text-primary no-underline inline-flex items-center gap-1.5 transition-colors">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">compare</span>
              <span>Phân biệt chữ gần giống 形近字 →</span>
            </a>
          </div>
        </section>

        <div id="wrTabBody" role="tabpanel" aria-labelledby="${activeTabId}"></div>
      </div>
    `);

    const btnTabHanzi = document.getElementById("wrTabHanzi");
    const btnTabCompose = document.getElementById("wrTabCompose");
    if (btnTabHanzi) {
      btnTabHanzi.addEventListener("click", () => {
        if (ui.tab === "hanzi") return;
        ui.tab = "hanzi";
        try { history.replaceState(null, "", "#luyen-viet/hanzi"); } catch (e) {}
        render("hanzi", ctx);
      });
    }
    if (btnTabCompose) {
      btnTabCompose.addEventListener("click", () => {
        if (ui.tab === "compose") return;
        ui.tab = "compose";
        try { history.replaceState(null, "", "#luyen-viet/viet-doan"); } catch (e) {}
        render("viet-doan", ctx);
      });
    }

    const body = document.getElementById("wrTabBody");
    if (!body) return;

    if (ui.tab === "compose") {
      renderComposeLibrary(body, prompts, ui, saved, ctx);
    } else {
      renderHanziLab(body, ui, saved, ctx, persistWriting);
    }
  }

  // ===================== TAB 1: HANZI STROKE & RECALL LAB =====================
  function renderHanziLab(host, ui, saved, ctx, persistWriting) {
    const { esc, fmt, strokeData, getHanziWriterColors, speak, toTraditionalTw, showToast } = ctx;
    window.onkeydown = null;
    if (window._writeHintTimer) { clearTimeout(window._writeHintTimer); window._writeHintTimer = null; }

    const queueKey = `${ui.source}|${ui.band}|${ui.sessionSize}|${ui.batchSeed}|${ui.source === "custom" ? ui.customText : ""}`;
    if (!Array.isArray(ui.queue) || ui.queueKey !== queueKey) {
      ui.queue = buildCharQueue(ctx, ui, saved);
      ui.queueKey = queueKey;
      ui.idx = 0;
      ui.sessionStatus = {};
    }
    const queue = ui.queue;
    if (ui.idx >= queue.length) ui.idx = 0;
    const curItem = queue[ui.idx] || null;

    const srcChip = (val, label, icon) => {
      const act = ui.source === val;
      return `<button type="button" data-wr-src="${val}" aria-pressed="${act ? "true" : "false"}" class="min-h-[44px] px-3.5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${act ? "bg-cinnabar-subtle border-primary text-primary" : "bg-paper-card border-border-subtle text-on-surface-variant hover:border-primary/40 hover:text-on-surface"}">
        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">${icon}</span>
        <span>${label}</span>
      </button>`;
    };

    const modeChip = (val, label, desc) => {
      const act = ui.mode === val;
      return `<button type="button" data-wr-mode="${val}" aria-pressed="${act ? "true" : "false"}" title="${esc(desc)}" class="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${act ? "bg-primary-container text-on-primary border-primary-container" : "bg-paper-base text-on-surface-variant border-border-subtle hover:bg-surface-container-high hover:text-on-surface"}">
        ${esc(label)}
      </button>`;
    };

    const emptyLabel =
      ui.source === "weak" ? "Từ hay quên SRS"
        : (ui.source === "learning" ? "Đang học SRS"
          : (ui.source === "band" ? `Band ${ui.band}` : "Tự nhập"));

    host.innerHTML = `
      <div class="flex flex-col gap-space-md">
        <!-- Source & Mode Control Bar -->
        <section class="bg-paper-card rounded-2xl p-4 md:p-5 border border-border-subtle flex flex-col gap-3.5">
          <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-xs font-semibold text-on-surface-variant mr-1">Nguồn chữ:</span>
              ${srcChip("weak", "Từ hay quên SRS", "target")}
              ${srcChip("learning", "Đang học SRS", "school")}
              ${srcChip("band", "Theo Band TOCFL", "layers")}
              ${srcChip("custom", "Tự nhập chữ", "keyboard")}
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-xs font-semibold text-on-surface-variant mr-1">Chế độ:</span>
              ${modeChip("trace", "1. Tập tô nét", "Hiện khung nét mờ, học thứ tự nét chuẩn Đài Loan")}
              ${modeChip("blind", "2. Viết trí nhớ", "Ẩn khung mờ, chấm số lỗi nét để kiểm tra nhớ thật")}
              ${modeChip("freehand", "3. Viết tự do", "Nhìn nghĩa & Pinyin rồi tự vẽ tay nhận dạng offline")}
            </div>
          </div>

          ${ui.source !== "custom" ? `
            <div class="flex items-center gap-2.5 flex-wrap pt-2 border-t border-border-subtle">
              ${ui.source === "band" ? `
                <label for="wrBandSel" class="text-xs font-semibold text-on-surface-variant">Band:</label>
                <select id="wrBandSel" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-sm text-on-surface">
                  ${TOCFL_BANDS.map((b) => `<option value="${esc(b.value)}" ${ui.band === b.value ? "selected" : ""}>${esc(b.label)}</option>`).join("")}
                </select>
              ` : ""}
              <label for="wrSizeSel" class="text-xs font-semibold text-on-surface-variant">Số chữ/phiên:</label>
              <select id="wrSizeSel" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-sm text-on-surface">
                ${[10, 12, 20].map((sz) => `<option value="${sz}" ${ui.sessionSize === sz ? "selected" : ""}>${sz} chữ</option>`).join("")}
              </select>
              <button type="button" id="wrBtnShuffle" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface hover:bg-surface-container-high inline-flex items-center gap-1.5">
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">shuffle</span>
                <span>Đổi bộ chữ khác</span>
              </button>
            </div>
          ` : `
            <form id="wrCustomForm" class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-border-subtle">
              <input type="text" id="wrCustomInput" aria-label="Nhập từ hoặc câu tiếng Hoa để luyện viết" value="${esc(ui.customText)}" placeholder="Nhập từ hoặc câu tiếng Hoa bất kỳ (vd: 學習台灣中文)..." class="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-base border border-border-subtle font-serif text-base text-on-surface" lang="zh-Hant">
              <button type="submit" class="min-h-[44px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold hover:bg-primary transition-colors shrink-0">Luyện các chữ này</button>
            </form>
          `}
        </section>

        ${!curItem ? `
          <section class="bg-paper-card rounded-2xl p-8 border border-border-subtle text-center flex flex-col items-center gap-3">
            <span class="material-symbols-outlined text-[40px] text-on-surface-variant" aria-hidden="true">ink_pen</span>
            <h2 class="font-headline-md text-lg font-semibold text-on-surface m-0">Chưa có chữ nào trong nguồn "${esc(emptyLabel)}"</h2>
            <p class="text-sm text-on-surface-variant m-0 max-w-md">
              ${ui.source === "weak" || ui.source === "learning"
                ? "Bạn chưa có từ nào ở nhóm SRS này. Hãy chuyển sang luyện theo Band TOCFL hoặc nhập trực tiếp chữ muốn rèn!"
                : (ui.source === "band"
                  ? "Band này hiện chưa nạp dữ liệu từ vựng trong phiên. Hãy chọn Band khác hoặc nhập chữ trực tiếp."
                  : "Hãy nhập ít nhất một chữ Hán (Phồn thể hoặc Giản thể đều tự chuyển chuẩn Đài Loan).")}
            </p>
            <button type="button" id="wrFallbackBand" class="min-h-[44px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold hover:bg-primary transition-colors">
              Luyện ngay theo Band A1
            </button>
          </section>
        ` : buildHanziWorkspaceHTML(curItem, queue, ui, saved, ctx)}
      </div>
    `;

    host.querySelectorAll("[data-wr-src]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.source = btn.dataset.wrSrc;
        ui.queue = null;
        ui.idx = 0;
        ui.sessionStatus = {};
        renderHanziLab(host, ui, saved, ctx, persistWriting);
      });
    });
    host.querySelectorAll("[data-wr-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.dataset.wrMode;
        if (nextMode === "freehand" && ui.mode !== "freehand") {
          ui.sessionStatus = {};
        }
        ui.mode = nextMode;
        renderHanziLab(host, ui, saved, ctx, persistWriting);
      });
    });
    const bandSel = host.querySelector("#wrBandSel");
    if (bandSel) {
      bandSel.addEventListener("change", () => {
        ui.band = bandSel.value;
        ui.batchSeed = 0;
        ui.queue = null;
        renderHanziLab(host, ui, saved, ctx, persistWriting);
      });
    }
    const sizeSel = host.querySelector("#wrSizeSel");
    if (sizeSel) {
      sizeSel.addEventListener("change", () => {
        ui.sessionSize = Number(sizeSel.value) || 12;
        ui.queue = null;
        renderHanziLab(host, ui, saved, ctx, persistWriting);
      });
    }
    const shuffleBtn = host.querySelector("#wrBtnShuffle");
    if (shuffleBtn) {
      shuffleBtn.addEventListener("click", () => {
        ui.batchSeed = (ui.batchSeed || 0) + 1;
        ui.queue = null;
        renderHanziLab(host, ui, saved, ctx, persistWriting);
      });
    }
    const customForm = host.querySelector("#wrCustomForm");
    if (customForm) {
      customForm.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const inp = host.querySelector("#wrCustomInput");
        const val = String(inp ? inp.value : "").trim();
        const chars = extractUniqueHanChars(val, 40, toTraditionalTw);
        if (!chars.length) {
          if (typeof showToast === "function") showToast("Vui lòng nhập ít nhất 1 chữ Hán.");
          return;
        }
        ui.customText = val;
        ui.queue = null;
        renderHanziLab(host, ui, saved, ctx, persistWriting);
      });
    }
    const fallbackBtn = host.querySelector("#wrFallbackBand");
    if (fallbackBtn) {
      fallbackBtn.addEventListener("click", () => {
        ui.source = "band";
        ui.band = "A1";
        ui.queue = null;
        renderHanziLab(host, ui, saved, ctx, persistWriting);
      });
    }

    if (!curItem) return;

    host.querySelectorAll("[data-wr-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextIdx = Number(btn.dataset.wrIdx) || 0;
        if (nextIdx !== ui.idx) ui._autoSpeak = true;
        ui.idx = nextIdx;
        renderHanziLab(host, ui, saved, ctx, persistWriting);
      });
    });

    const info = getCharContextInfo(curItem.ch, curItem, ctx);
    const speakBtn = host.querySelector("#wrSpeakWord");
    if (speakBtn && typeof speak === "function") {
      speakBtn.addEventListener("click", () => speak(info.word || info.ch));
    }
    // Moving to a new character: stop the old audio and read the new word right away.
    if (ui._autoSpeak) {
      ui._autoSpeak = false;
      if (typeof speak === "function") speak(info.word || info.ch);
    }
    const explainBox = host.querySelector("#wrWordExplain");
    if (explainBox && typeof ctx.practiceWordInfo === "function") {
      const renderExplain = (r) => {
        const box = host.querySelector("#wrWordExplain");
        if (!box || box.dataset.ch !== info.ch || box.dataset.word !== info.word) return;
        const html = wordExplainHTML(info, ctx, r);
        box.innerHTML = html;
        box.hidden = !html;
      };
      ctx.practiceWordInfo([info.word])
        .then((map) => renderExplain((map && map[info.word]) || { ng: [], us: "", ex: null }))
        .catch(() => renderExplain({ ng: [], us: "", ex: null }));
    }

    const goNext = () => {
      ui.idx = (ui.idx + 1) % queue.length;
      ui._autoSpeak = true;
      renderHanziLab(host, ui, saved, ctx, persistWriting);
    };
    const goPrev = () => {
      ui.idx = (ui.idx - 1 + queue.length) % queue.length;
      ui._autoSpeak = true;
      renderHanziLab(host, ui, saved, ctx, persistWriting);
    };
    const btnPrev = host.querySelector("#wrBtnPrev");
    const btnNext = host.querySelector("#wrBtnNext");
    if (btnPrev) btnPrev.addEventListener("click", goPrev);
    if (btnNext) btnNext.addEventListener("click", goNext);

    const recordCharResult = (isOk, isBlindOk) => {
      const nowTs = Date.now();
      const prev = saved.charStats[curItem.ch] || { ok: 0, miss: 0, blindOk: 0, last: 0, lastOk: 0 };
      const prevLastOk = Number(prev.lastOk) || (Number(prev.ok) > 0 && prev.lastOk === undefined ? Number(prev.last) : 0);
      saved.charStats[curItem.ch] = {
        ok: (prev.ok || 0) + (isOk ? 1 : 0),
        miss: (prev.miss || 0) + (isOk ? 0 : 1),
        blindOk: (prev.blindOk || 0) + (isBlindOk ? 1 : 0),
        last: nowTs,
        lastOk: isOk ? nowTs : prevLastOk,
      };
      trimCharStats(saved.charStats);
      ui.sessionStatus[ui.idx] = isOk ? "ok" : "miss";
      persistWriting();
      const s2 = computeWritingSummary(saved, (promptsCache || []).length);
      const k1 = document.getElementById("wrKpiChars");
      const k2 = document.getElementById("wrKpiBlind");
      if (k1) k1.textContent = fmt(s2.practicedChars);
      if (k2) k2.textContent = fmt(s2.blindMasteredChars);
      const pill = document.getElementById("writeTodayGoalPill");
      if (pill) {
        const dk = (ts = Date.now()) => {
          if (typeof root !== "undefined" && typeof root.dayKey === "function") return root.dayKey(ts);
          const d = new Date(ts);
          if (d.getHours() < 4) d.setDate(d.getDate() - 1);
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        };
        const tk = dk();
        let cToday = 0;
        for (const st of Object.values(saved.charStats || {})) {
          const okTs = st ? (Number(st.lastOk) || (Number(st.ok) > 0 && st.lastOk === undefined ? Number(st.last) : 0)) : 0;
          if (okTs >= 1e9 && dk(okTs) === tk) cToday++;
        }
        let pToday = 0;
        for (const ts of Object.values(saved.completed || {})) {
          if (Number(ts) >= 1e9 && dk(ts) === tk) pToday++;
        }
        const tgt = typeof ctx.dailyWriteTarget === "function" ? ctx.dailyWriteTarget() : 5;
        const done = cToday >= tgt || pToday >= 1;
        pill.className = `inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-code font-semibold ${done ? "bg-jade-subtle border-secondary/30 text-secondary" : "bg-paper-base border-border-subtle text-on-surface-variant"}`;
        pill.textContent = done
          ? `✓ Xong mục tiêu ngày (${fmt(cToday)}/${fmt(tgt)} chữ${pToday ? ` · ${fmt(pToday)} bài` : ""})`
          : `Hôm nay: ${fmt(cToday)}/${fmt(tgt)} chữ`;
      }
      const chip = host.querySelector(`[data-wr-idx="${ui.idx}"]`);
      if (chip) {
        chip.classList.toggle("is-ok", isOk);
        chip.classList.toggle("is-miss", !isOk);
        if (ui.mode === "freehand") {
          chip.textContent = curItem.ch;
          chip.setAttribute("lang", "zh-Hant");
        }
      }
      const statLine = host.querySelector("#wrCharStatLine");
      const st = saved.charStats[curItem.ch];
      if (statLine && st) {
        statLine.textContent = `Đúng: ${st.ok} · Nhớ không mẫu: ${st.blindOk} · Sai: ${st.miss}`;
      }
    };

    const charSeq = (window._writeCharSeq = (window._writeCharSeq || 0) + 1);
    const stageEl = host.querySelector("#wrStageMount");
    const statusEl = host.querySelector("#wrStageStatus");
    const strokeBadgeEl = host.querySelector("#wrStrokeBadge");
    const btnAnim = host.querySelector("#wrBtnAnim");
    const btnHint = host.querySelector("#wrBtnHint");
    const btnRetry = host.querySelector("#wrBtnRetry");

    const mountFreehandMode = (fallbackReason = "") => {
      if (!stageEl) return;
      stageEl.className = "w-full";
      stageEl.innerHTML = `<div id="wrFreehandHost"></div>`;
      if (btnAnim) btnAnim.hidden = true;
      if (btnHint) btnHint.hidden = true;
      if (btnRetry) btnRetry.hidden = true;
      if (statusEl) {
        statusEl.textContent = fallbackReason
          ? `${fallbackReason} Hãy tự vẽ chữ "${info.ch}" bên dưới để nhận dạng offline.`
          : `Nhìn nghĩa "${info.vn || info.word}" (${info.charPy || info.wordPy}) rồi vẽ chữ Hán vào ô lưới.`;
      }
      const revealBtn = host.querySelector("#wrBtnRevealFree");
      if (revealBtn) {
        revealBtn.hidden = false;
        revealBtn.onclick = () => {
          const box = host.querySelector("#wrRevealBox");
          if (box) box.hidden = !box.hidden;
        };
      }
      const fhHost = stageEl.querySelector("#wrFreehandHost");
      if (fhHost && window.HanziPad && typeof window.HanziPad.mount === "function") {
        window.HanziPad.mount(fhHost, {
          hint: "Vẽ chữ Hán theo trí nhớ, sau đó bấm chữ gợi ý trùng với chữ cần luyện để chấm điểm.",
          autoClearOnPick: false,
          onPick(picked) {
            const normPick = typeof toTraditionalTw === "function" ? toTraditionalTw(picked) : picked;
            const matched = picked === curItem.ch || normPick === curItem.ch;
            if (matched) {
              recordCharResult(true, true);
              if (statusEl) {
                statusEl.innerHTML = `<span class="text-secondary font-semibold">✓ Chính xác! Bạn đã tự viết đúng chữ <strong class="font-serif text-base" lang="zh-Hant">${esc(curItem.ch)}</strong> không cần khung gợi ý.</span>`;
              }
            } else {
              recordCharResult(false, false);
              if (statusEl) {
                statusEl.innerHTML = `<span class="text-primary font-semibold">Chưa khớp — bạn vừa chọn "${esc(picked)}" thay vì "${esc(curItem.ch)}". Thử xóa vẽ lại hoặc bấm "Hiện / Ẩn chữ mẫu".</span>`;
              }
            }
          },
        });
      } else if (fhHost) {
        fhHost.innerHTML = `<div class="p-4 rounded-xl bg-amber-subtle border border-tertiary/25 text-sm text-on-surface text-center">Không tải được bảng nhận dạng viết tay (HanziPad). Vui lòng tải lại trang.</div>`;
      }
    };

    if (ui.mode === "freehand") {
      mountFreehandMode();
    } else if (stageEl && window.HanziWriter) {
      const hwColors = getHanziWriterColors();
      const showOutline = ui.mode === "trace";
      if (btnHint) btnHint.hidden = showOutline;
      if (statusEl) {
        statusEl.textContent = showOutline
          ? "Tô theo khung nét mờ theo đúng thứ tự nét chuẩn Đài Loan."
          : "Viết trí nhớ: khung nét đã ẩn. Viết ≤ 1 lỗi để đạt Nhớ không mẫu!";
      }
      strokeData(curItem.ch)
        .then((data) => {
          if (window._writeCharSeq !== charSeq || !document.contains(stageEl)) return;
          stageEl.innerHTML = "";
          const totalStrokes = Array.isArray(data && data.strokes) ? data.strokes.length : 0;
          if (strokeBadgeEl && totalStrokes > 0) {
            strokeBadgeEl.textContent = `${totalStrokes} nét`;
            strokeBadgeEl.hidden = false;
          }
          const size = window.innerWidth < 640 ? 224 : 256;
          const writer = window.HanziWriter.create(stageEl, curItem.ch, {
            width: size,
            height: size,
            padding: 12,
            showOutline,
            showCharacter: false,
            strokeColor: hwColors.strokeColor,
            outlineColor: hwColors.outlineColor,
            highlightColor: hwColors.highlightColor,
            drawingColor: hwColors.drawingColor,
            drawingWidth: 16,
            showHintAfterMisses: showOutline ? 2 : 3,
            highlightOnComplete: true,
            charDataLoader: (_ch, onLoad) => onLoad(data),
          });

          const clearHintTimer = () => {
            if (window._writeHintTimer) {
              clearTimeout(window._writeHintTimer);
              window._writeHintTimer = null;
            }
          };

          const startQuiz = () => {
            if (window._writeCharSeq !== charSeq || !document.contains(stageEl)) return;
            if (statusEl) {
              statusEl.textContent = totalStrokes
                ? `Nét 1 / ${totalStrokes} · Lỗi: 0`
                : "Bắt đầu vẽ nét đầu tiên…";
            }
            writer.quiz({
              onMistake(strokeDataEvt) {
                if (window._writeCharSeq !== charSeq || !document.contains(stageEl)) return;
                if (statusEl) {
                  const curS = (strokeDataEvt.strokeNum || 0) + 1;
                  const errs = strokeDataEvt.totalMistakes || 0;
                  statusEl.innerHTML = `<span class="text-tertiary font-semibold">Sai hướng nét ở nét ${curS}/${totalStrokes || "?"} · Tổng lỗi: ${errs}</span>`;
                }
              },
              onCorrectStroke(strokeDataEvt) {
                if (window._writeCharSeq !== charSeq || !document.contains(stageEl)) return;
                if (statusEl) {
                  const doneS = (strokeDataEvt.strokeNum || 0) + 1;
                  const errs = strokeDataEvt.totalMistakes || 0;
                  statusEl.textContent = `Tốt lắm! Đã xong nét ${doneS} / ${totalStrokes || "?"} · Lỗi: ${errs}`;
                }
              },
              onComplete(summaryData) {
                if (window._writeCharSeq !== charSeq || !document.contains(stageEl)) return;
                clearHintTimer();
                const errs = summaryData ? summaryData.totalMistakes || 0 : 0;
                const isBlindSuccess = ui.mode === "blind" && errs <= 1;
                recordCharResult(true, isBlindSuccess);
                if (statusEl) {
                  statusEl.innerHTML = `<span class="text-secondary font-semibold">✓ Hoàn thành chữ <strong class="font-serif text-base" lang="zh-Hant">${esc(curItem.ch)}</strong> (${errs} lỗi)${isBlindSuccess ? " · Đạt nhớ không mẫu!" : ""}.</span>`;
                }
                if (typeof speak === "function") speak(curItem.ch);
              },
            });
          };

          if (btnAnim) {
            btnAnim.onclick = () => {
              clearHintTimer();
              writer.cancelQuiz();
              writer.animateCharacter({
                onComplete: () => {
                  if (window._writeCharSeq === charSeq && document.contains(stageEl)) startQuiz();
                },
              });
            };
          }
          if (btnHint) {
            btnHint.onclick = () => {
              clearHintTimer();
              writer.showOutline();
              window._writeHintTimer = setTimeout(() => {
                window._writeHintTimer = null;
                if (!showOutline && window._writeCharSeq === charSeq && document.contains(stageEl)) {
                  writer.hideOutline();
                }
              }, 1200);
            };
          }
          if (btnRetry) {
            btnRetry.onclick = () => {
              clearHintTimer();
              if (!showOutline) writer.hideOutline();
              startQuiz();
            };
          }

          startQuiz();
        })
        .catch(() => {
          if (window._writeCharSeq !== charSeq || !document.contains(stageEl)) return;
          mountFreehandMode("Chữ này chưa có dữ liệu nét từng bước.");
        });
    } else if (stageEl) {
      mountFreehandMode("Thư viện mô phỏng nét chữ (HanziWriter) chưa sẵn sàng.");
    }

    window.onkeydown = (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const activeEl = document.activeElement;
      const tag = activeEl && activeEl.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (activeEl && activeEl.isContentEditable)) return;
      if (ev.key === "ArrowRight") { ev.preventDefault(); goNext(); }
      else if (ev.key === "ArrowLeft") { ev.preventDefault(); goPrev(); }
      else if ((ev.key === "r" || ev.key === "R") && btnAnim && !btnAnim.hidden) { ev.preventDefault(); btnAnim.click(); }
      else if (ev.key === " " && tag !== "BUTTON" && tag !== "A" && speakBtn) { ev.preventDefault(); speakBtn.click(); }
    };
  }

  function buildHanziWorkspaceHTML(curItem, queue, ui, saved, ctx) {
    const { esc, fmt } = ctx;
    const info = getCharContextInfo(curItem.ch, curItem, ctx);
    const st = saved.charStats[curItem.ch] || { ok: 0, miss: 0, blindOk: 0, last: 0 };
    const hideTargetChar = ui.mode === "freehand";

    return `
      <!-- Session Character Strip -->
      <section class="bg-paper-card rounded-2xl p-3.5 border border-border-subtle flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2 flex-wrap text-xs text-on-surface-variant">
          <span class="font-semibold">Phiên luyện hiện tại (${ui.idx + 1} / ${queue.length} chữ)</span>
          <span class="font-code text-xs">Phím tắt: ← / → đổi chữ · R xem nét · Space nghe</span>
        </div>
        <div class="flex items-center gap-1.5 flex-wrap">
          ${queue.map((item, i) => {
            const isCur = i === ui.idx;
            const ses = ui.sessionStatus[i];
            const cls = isCur ? "is-current" : (ses === "ok" ? "is-ok" : (ses === "miss" ? "is-miss" : ""));
            const label = hideTargetChar && !ses ? `${i + 1}` : item.ch;
            return `<button type="button" data-wr-idx="${i}" ${isCur ? 'aria-current="true"' : ""} class="wr-char-chip ${cls}" lang="${hideTargetChar && !ses ? "vi" : "zh-Hant"}" title="Chữ ${i + 1}">${esc(label)}</button>`;
          }).join("")}
        </div>
      </section>

      <!-- Main 2-Column Writing Stage -->
      <section class="grid grid-cols-1 lg:grid-cols-12 gap-space-md items-start">
        <div class="lg:col-span-7 bg-paper-card rounded-2xl p-5 border border-border-subtle shadow-sm flex flex-col items-center gap-4">
          <div class="w-full flex items-center justify-between gap-2 flex-wrap">
            <span class="font-code text-xs font-semibold text-on-surface-variant">
              ${ui.mode === "trace" ? "Chế độ Tập tô (Có nét mờ)" : (ui.mode === "blind" ? "Chế độ Viết trí nhớ (Ẩn nét mờ)" : "Chế độ Viết tự do (HanziPad offline)")}
            </span>
            <div class="flex items-center gap-1.5">
              <button type="button" id="wrBtnPrev" class="min-h-[44px] px-3 py-2 rounded-lg bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface hover:bg-surface-container-high inline-flex items-center gap-1" aria-label="Chữ trước">
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">chevron_left</span>
                <span>Trước</span>
              </button>
              <button type="button" id="wrBtnNext" class="min-h-[44px] px-3.5 py-2 rounded-lg bg-primary-container text-on-primary text-xs font-semibold hover:bg-primary inline-flex items-center gap-1" aria-label="Chữ tiếp theo">
                <span>Tiếp</span>
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">chevron_right</span>
              </button>
            </div>
          </div>

          <div class="${ui.mode === "freehand" ? "w-full" : "wr-stage-box"}" id="wrStageMount" aria-label="Ô luyện viết chữ Hán"></div>

          <div id="wrStageStatus" role="status" class="text-sm text-on-surface-variant text-center min-h-[24px]">Đang chuẩn bị nét chữ…</div>

          <div class="flex items-center justify-center gap-2 flex-wrap">
            <button type="button" id="wrBtnAnim" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-jade-subtle text-secondary border border-secondary/25 text-xs font-semibold hover:bg-secondary hover:text-white transition-colors inline-flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">play_arrow</span>
              <span>Xem nét động (R)</span>
            </button>
            <button type="button" id="wrBtnHint" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-subtle text-tertiary border border-tertiary/25 text-xs font-semibold hover:bg-tertiary hover:text-white transition-colors inline-flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">visibility</span>
              <span>Hé nét 1 giây</span>
            </button>
            <button type="button" id="wrBtnRetry" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-base text-on-surface border border-border-subtle text-xs font-semibold hover:bg-surface-container-high transition-colors inline-flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">replay</span>
              <span>Viết lại</span>
            </button>
            <button type="button" id="wrBtnRevealFree" hidden class="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-subtle text-tertiary border border-tertiary/25 text-xs font-semibold inline-flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">visibility</span>
              <span>Hiện / Ẩn chữ mẫu</span>
            </button>
          </div>

          <div id="wrRevealBox" hidden class="px-5 py-3 rounded-xl bg-paper-base border border-border-subtle text-center">
            <span class="font-serif text-5xl font-bold text-primary" lang="zh-Hant">${esc(info.ch)}</span>
          </div>
        </div>

        <aside class="lg:col-span-5 bg-paper-card rounded-2xl p-5 border border-border-subtle shadow-sm flex flex-col gap-4">
          <div class="flex items-start justify-between gap-3">
            <div class="flex flex-col gap-1 min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                ${info.band ? `<span class="px-2.5 py-0.5 rounded-full bg-cinnabar-subtle text-primary font-code text-xs font-bold">${esc(info.band)}</span>` : ""}
                ${info.radical ? `<span class="px-2.5 py-0.5 rounded-full bg-paper-muted text-on-surface-variant text-xs font-semibold">Bộ ${esc(info.radical)}</span>` : ""}
                <span id="wrStrokeBadge" hidden class="px-2.5 py-0.5 rounded-full bg-paper-muted text-on-surface-variant font-code text-xs font-semibold"></span>
              </div>
              <div class="flex items-baseline gap-2.5 flex-wrap mt-1">
                ${hideTargetChar
                  ? `<span class="font-headline-md text-xl font-semibold text-on-surface">Tự nhớ mặt chữ</span>`
                  : `<span class="font-serif text-4xl font-bold text-on-surface" lang="zh-Hant">${esc(info.ch)}</span>`}
                <span class="font-code text-base font-semibold text-primary">${esc(info.charPy || info.wordPy)}</span>
              </div>
              ${info.charHv ? `<div class="text-xs font-semibold text-tertiary uppercase tracking-wide">Hán Việt: ${esc(info.charHv)}</div>` : ""}
            </div>
            <button type="button" id="wrSpeakWord" class="min-h-[44px] px-3.5 py-2 rounded-full bg-jade-subtle text-secondary border border-secondary/25 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 hover:bg-secondary hover:text-white transition-colors" aria-label="Nghe phát âm">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
              <span>Nghe</span>
            </button>
          </div>

          <div class="p-3.5 rounded-xl bg-paper-base border border-border-subtle flex flex-col gap-1.5">
            <div class="text-xs font-semibold text-on-surface-variant">Từ gốc &amp; Nghĩa tiếng Việt</div>
            ${!hideTargetChar && info.word !== info.ch ? `
              <div class="flex items-baseline gap-2 flex-wrap">
                <span class="font-serif text-xl font-bold text-on-surface" lang="zh-Hant">${esc(info.word)}</span>
                <span class="font-code text-xs text-on-surface-variant">${esc(info.wordPy)}</span>
                ${info.wordHv ? `<span class="text-xs font-semibold text-tertiary">(${esc(info.wordHv)})</span>` : ""}
              </div>
            ` : ""}
            <p class="font-body-md text-sm text-on-surface m-0">${info.vn ? esc(info.vn) : "Từ chưa có nghĩa tiếng Việt ngắn — bấm Tra chi tiết để xem từ điển."}</p>
          </div>

          ${hideTargetChar ? "" : `<div id="wrWordExplain" data-ch="${esc(info.ch)}" data-word="${esc(info.word)}" class="p-3.5 rounded-xl bg-paper-base border border-border-subtle flex flex-col gap-3">${wordExplainHTML(info, ctx, null)}</div>`}

          <div class="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-border-subtle text-xs text-on-surface-variant">
            <span id="wrCharStatLine" class="font-code">Đúng: ${fmt(st.ok || 0)} · Nhớ không mẫu: ${fmt(st.blindOk || 0)} · Sai: ${fmt(st.miss || 0)}</span>
            <a href="#tu/${encodeURIComponent(info.word)}" class="min-h-[44px] px-3 py-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-primary font-semibold no-underline inline-flex items-center gap-1">
              <span>Tra chi tiết</span>
              <span class="material-symbols-outlined text-[15px]" aria-hidden="true">open_in_new</span>
            </a>
          </div>
        </aside>
      </section>
    `;
  }

  // ===================== TAB 2: COMPOSITION LIBRARY =====================
  function renderComposeLibrary(host, prompts, ui, saved, ctx) {
    const { esc, fmt } = ctx;
    const BAND_META = {
      A2: { label: "Band A · A2", tier: "tier-a" },
      B1: { label: "Band B · B1", tier: "tier-b" },
      B2: { label: "Band B · B2", tier: "tier-indigo" },
    };

    const filtered = prompts.filter((p) => {
      if (ui.bandFilter !== "all" && p.band !== ui.bandFilter) return false;
      const done = Boolean(saved.completed[p.id]);
      if (ui.statusFilter === "done" && !done) return false;
      if (ui.statusFilter === "todo" && done) return false;
      return true;
    });

    const suggested = prompts.find((p) => !saved.completed[p.id]) || prompts[0];

    const filterChip = (attr, val, label, active) =>
      `<button type="button" ${attr}="${val}" aria-pressed="${active ? "true" : "false"}" class="min-h-[44px] px-3.5 py-2 rounded-full text-xs font-semibold border transition-colors ${active ? "bg-cinnabar-subtle border-primary text-primary" : "bg-paper-card border-border-subtle text-on-surface-variant hover:border-primary/40 hover:text-on-surface"}">${esc(label)}</button>`;

    host.innerHTML = `
      <div class="flex flex-col gap-space-md">
        <section class="bg-paper-card rounded-2xl p-4 md:p-5 border border-border-subtle flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div class="chip-scroll min-w-0 flex items-center gap-2 flex-wrap">
            ${filterChip("data-wr-bf", "all", `Tất cả (${prompts.length})`, ui.bandFilter === "all")}
            ${filterChip("data-wr-bf", "A2", "A2 · Đời sống", ui.bandFilter === "A2")}
            ${filterChip("data-wr-bf", "B1", "B1 · Công sở & Đánh giá", ui.bandFilter === "B1")}
            ${filterChip("data-wr-bf", "B2", "B2 · Nghị luận & Báo cáo", ui.bandFilter === "B2")}
            <span class="mx-1 text-border-subtle" aria-hidden="true">|</span>
            ${filterChip("data-wr-sf", "all", "Mọi trạng thái", ui.statusFilter === "all")}
            ${filterChip("data-wr-sf", "todo", "Chưa xong", ui.statusFilter === "todo")}
            ${filterChip("data-wr-sf", "done", "Đã hoàn thành", ui.statusFilter === "done")}
          </div>
          ${suggested ? `
            <a href="#luyen-viet/bai/${encodeURIComponent(suggested.id)}" id="btnWriteSuggested" class="min-h-[44px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-xs font-semibold hover:bg-primary transition-colors no-underline inline-flex items-center justify-center gap-1.5 shrink-0">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">edit_note</span>
              <span>Viết bài gợi ý (${esc(suggested.band)}) →</span>
            </a>
          ` : ""}
        </section>

        <section class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-space-md">
          ${filtered.length ? filtered.map((p) => {
            const meta = BAND_META[p.band] || BAND_META.B1;
            const done = Boolean(saved.completed[p.id]);
            const draft = saved.drafts[p.id];
            const best = saved.drillBest[p.id] || 0;
            const hanNow = draft && draft.text ? countHanChars(draft.text) : 0;
            return `
              <a href="#luyen-viet/bai/${encodeURIComponent(p.id)}" class="dicta-topic-card ${meta.tier}${done ? " is-completed" : ""} no-underline flex flex-col justify-between gap-3">
                <div class="flex flex-col gap-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="px-2.5 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-code text-xs font-bold">${esc(meta.label)} · ${esc(p.genre)}</span>
                    ${done
                      ? `<span class="px-2.5 py-0.5 rounded-full bg-jade-subtle text-secondary text-xs font-bold inline-flex items-center gap-0.5"><span class="material-symbols-outlined text-[14px]" aria-hidden="true">check_circle</span>Xong</span>`
                      : (hanNow > 0 ? `<span class="px-2.5 py-0.5 rounded-full bg-amber-subtle text-tertiary font-code text-xs font-bold">Nháp ${fmt(hanNow)} chữ</span>` : "")}
                  </div>
                  <div class="font-serif text-lg font-bold text-on-surface" lang="zh-Hant">${esc(p.titleZh)}</div>
                  <div class="text-sm font-semibold text-on-surface-variant">${esc(p.titleVi)}</div>
                  <p class="text-xs text-on-surface-variant m-0 line-clamp-2">${esc(p.promptVi)}</p>
                </div>
                <div class="flex items-center justify-between gap-2 pt-2 border-t border-border-subtle text-xs text-on-surface-variant">
                  <span class="font-code">${p.minChars}–${p.maxChars} chữ · ${best > 0 ? `Câu nền ${best}%` : "3 câu nền"}</span>
                  <span class="text-primary font-semibold inline-flex items-center gap-0.5">Mở bài <span class="material-symbols-outlined text-[15px]" aria-hidden="true">arrow_forward</span></span>
                </div>
              </a>
            `;
          }).join("") : `
            <div class="md:col-span-2 lg:col-span-3 bg-paper-card rounded-2xl p-8 border border-border-subtle text-center text-sm text-on-surface-variant">
              Không có bài viết nào khớp bộ lọc hiện tại.
            </div>
          `}
        </section>
      </div>
    `;

    host.querySelectorAll("[data-wr-bf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.bandFilter = btn.dataset.wrBf;
        renderComposeLibrary(host, prompts, ui, saved, ctx);
      });
    });
    host.querySelectorAll("[data-wr-sf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.statusFilter = btn.dataset.wrSf;
        renderComposeLibrary(host, prompts, ui, saved, ctx);
      });
    });
  }

  // ===================== TAB 2 DETAIL: PROMPT STUDIO (#luyen-viet/bai/:id) =====================
  function renderPromptStudio(prompt, prompts, ui, saved, ctx, persistWriting) {
    const { esc, fmt, speak, toTraditionalTw, showToast, setView } = ctx;
    const pid = prompt.id;
    const drills = Array.isArray(prompt.sentenceDrills) ? prompt.sentenceDrills : [];
    if (typeof ui.drillIdx[pid] !== "number" || ui.drillIdx[pid] < 0 || ui.drillIdx[pid] >= drills.length) ui.drillIdx[pid] = 0;
    if (!ui.drillPicked[pid]) ui.drillPicked[pid] = {};
    if (!ui.drillTyped[pid]) ui.drillTyped[pid] = {};
    if (!ui.drillSolved[pid]) ui.drillSolved[pid] = {};
    if (!ui.drillHintOpen[pid]) ui.drillHintOpen[pid] = {};
    if (!ui.rubricSyncAt) ui.rubricSyncAt = {};

    const savedDraftAt = (saved.drafts[pid] && saved.drafts[pid].at) || 0;
    if (!Array.isArray(ui.rubricChecks[pid]) || ui.rubricSyncAt[pid] !== savedDraftAt) {
      const initScore = (saved.drafts[pid] && saved.drafts[pid].selfScore) || 0;
      ui.rubricChecks[pid] = (prompt.rubric || []).map((_, i) => i < initScore);
      ui.rubricSyncAt[pid] = savedDraftAt;
    }

    const pIdx = prompts.indexOf(prompt);
    const prevPrompt = pIdx > 0 ? prompts[pIdx - 1] : null;
    const nextPrompt = prompts[pIdx + 1] || prompts.find((p) => !saved.completed[p.id] && p.id !== pid) || null;
    const curDraft = saved.drafts[pid] ? String(saved.drafts[pid].text || "") : "";
    const isDone = Boolean(saved.completed[pid]);
    const padInitOpen = Boolean(ui.padOpen[pid]);

    setView(`
      <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg w-full flex flex-col gap-space-lg">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <a href="#luyen-viet/viet-doan" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-card border border-border-subtle text-sm font-semibold text-on-surface hover:bg-surface-container-high no-underline inline-flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_back</span>
            <span>Kho đề luyện viết</span>
          </a>
          <div class="flex items-center gap-2 flex-wrap">
            ${prevPrompt ? `<a href="#luyen-viet/bai/${encodeURIComponent(prevPrompt.id)}" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-card border border-border-subtle text-xs font-semibold text-on-surface-variant hover:text-on-surface no-underline inline-flex items-center gap-1">← Bài trước</a>` : ""}
            ${nextPrompt ? `<a href="#luyen-viet/bai/${encodeURIComponent(nextPrompt.id)}" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-card border border-border-subtle text-xs font-semibold text-primary hover:bg-cinnabar-subtle no-underline inline-flex items-center gap-1">Bài tiếp →</a>` : ""}
          </div>
        </div>

        <!-- Prompt Briefing Card -->
        <section class="bg-paper-card rounded-2xl p-5 md:p-6 border border-border-subtle shadow-sm flex flex-col gap-3">
          <div class="flex items-start justify-between gap-3 flex-wrap">
            <div class="flex flex-col gap-1 min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="px-2.5 py-0.5 rounded-full bg-cinnabar-subtle text-primary font-code text-xs font-bold">Band ${esc(prompt.band)} · ${esc(prompt.genre)}</span>
                <span class="px-2.5 py-0.5 rounded-full bg-paper-muted text-on-surface-variant font-code text-xs font-semibold">Mục tiêu ${prompt.minChars}–${prompt.maxChars} chữ Hán</span>
              </div>
              <h1 class="font-serif text-2xl font-bold text-on-surface m-0 mt-1" lang="zh-Hant">${esc(prompt.titleZh)}</h1>
              <div class="text-base font-semibold text-on-surface-variant">${esc(prompt.titleVi)}</div>
            </div>
            <button type="button" id="wrToggleDone" aria-pressed="${isDone ? "true" : "false"}" class="min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 shrink-0 ${isDone ? "bg-jade-subtle border-secondary text-secondary" : "bg-paper-base border-border-subtle text-on-surface hover:border-secondary hover:text-secondary"}">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">${isDone ? "check_circle" : "radio_button_unchecked"}</span>
              <span>${isDone ? "Đã hoàn thành" : "Đánh dấu hoàn thành"}</span>
            </button>
          </div>
          <div class="p-4 rounded-xl bg-paper-base border border-border-subtle flex flex-col gap-1.5">
            <p class="font-body-md text-sm text-on-surface m-0">${esc(prompt.promptVi)}</p>
            <p class="font-serif text-sm text-on-surface-variant m-0" lang="zh-Hant">${esc(prompt.promptZh)}</p>
          </div>
        </section>

        <!-- STEP 1: SENTENCE BUILDER DRILLS -->
        <section class="bg-paper-card rounded-2xl p-5 border border-border-subtle shadow-sm flex flex-col gap-4" id="wrDrillSection"></section>

        <!-- STEP 2: GUIDED COMPOSITION + LIVE CHECKLIST -->
        <section class="grid grid-cols-1 lg:grid-cols-12 gap-space-md items-start">
          <div class="lg:col-span-7 bg-paper-card rounded-2xl p-5 border border-border-subtle shadow-sm flex flex-col gap-4">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <h2 class="font-headline-md text-lg font-semibold text-on-surface m-0">Bước 2 · Viết đoạn văn hoàn chỉnh</h2>
              <div class="flex items-center gap-2">
                <span id="wrDraftStatus" class="text-xs text-on-surface-variant">${curDraft.trim() ? "Đã lưu bản nháp" : "Tự lưu cục bộ"}</span>
                <span id="wrHanBadge" class="px-2.5 py-1 rounded-full font-code text-xs font-bold bg-paper-muted text-on-surface tabular-nums">0 / ${prompt.minChars}–${prompt.maxChars} chữ</span>
              </div>
            </div>

            <div class="flex flex-col gap-1.5">
              <span class="text-xs font-semibold text-on-surface-variant">Bấm để chèn nhanh cụm từ nối Đài Loan vào con trỏ:</span>
              <div class="flex items-center gap-1.5 flex-wrap">
                ${(prompt.connectors || []).map((c, idx) => `
                  <button type="button" data-wr-conn="${idx}" class="min-h-[44px] px-3 py-1.5 rounded-lg bg-paper-base border border-border-subtle hover:border-primary/50 hover:bg-cinnabar-subtle text-xs text-on-surface inline-flex items-center gap-1.5 transition-colors">
                    <strong class="font-serif text-primary" lang="zh-Hant">${esc(c.zh)}</strong>
                    <span class="text-on-surface-variant">${esc(c.vi)}</span>
                  </button>
                `).join("")}
              </div>
            </div>

            <textarea id="wrEssayInput" aria-label="Ô viết đoạn văn tiếng Hoa Phồn thể" rows="7" maxlength="1500" class="wr-editor w-full p-4 rounded-xl bg-paper-base border border-border-subtle text-on-surface focus:outline-none" lang="zh-Hant" placeholder="Bắt đầu viết đoạn văn tiếng Hoa Phồn thể tại đây...">${esc(curDraft)}</textarea>

            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-2 flex-wrap">
                <button type="button" id="wrTogglePad" aria-expanded="${padInitOpen ? "true" : "false"}" aria-controls="wrPadDrawer" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface hover:bg-surface-container-high inline-flex items-center gap-1.5">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">draw</span>
                  <span>Viết tay chèn chữ (HanziPad)</span>
                </button>
                <button type="button" id="wrSpeakDraft" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-jade-subtle text-secondary border border-secondary/25 text-xs font-semibold hover:bg-secondary hover:text-white inline-flex items-center gap-1.5 transition-colors">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
                  <span>Đọc bài của tôi</span>
                </button>
              </div>
              <button type="button" id="wrClearDraft" class="min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold text-on-surface-variant hover:text-primary hover:bg-cinnabar-subtle transition-colors">
                Xóa bản nháp
              </button>
            </div>

            <div id="wrPadDrawer" ${padInitOpen ? "" : "hidden"} class="pt-3 border-t border-border-subtle">
              <div id="wrEssayPadHost"></div>
            </div>
          </div>

          <aside class="lg:col-span-5 flex flex-col gap-space-md">
            <div class="bg-paper-card rounded-2xl p-5 border border-border-subtle shadow-sm flex flex-col gap-3">
              <div class="flex items-center justify-between">
                <h3 class="font-headline-md text-base font-semibold text-on-surface m-0">Checklist từ khóa &amp; cấu trúc</h3>
                <span id="wrCheckCount" class="font-code text-xs font-bold text-primary">0/${(prompt.checklist || []).length}</span>
              </div>
              <ul id="wrChecklistHost" class="list-none p-0 m-0 flex flex-col gap-2"></ul>
            </div>

            <div class="bg-paper-card rounded-2xl p-4 border border-border-subtle flex flex-col gap-2.5">
              <button type="button" id="wrToggleOutline" aria-expanded="${ui.outlineOpen[pid] ? "true" : "false"}" aria-controls="wrOutlineBody" class="w-full min-h-[44px] flex items-center justify-between text-left bg-transparent border-0 p-0 cursor-pointer">
                <span class="font-headline-md text-sm font-semibold text-on-surface inline-flex items-center gap-1.5">
                  <span class="material-symbols-outlined text-[18px] text-tertiary" aria-hidden="true">format_list_numbered</span>
                  <span>Dàn ý gợi ý (3 phần)</span>
                </span>
                <span class="material-symbols-outlined text-[18px] text-on-surface-variant" id="wrOutlineChev" aria-hidden="true">${ui.outlineOpen[pid] ? "expand_less" : "expand_more"}</span>
              </button>
              <ol id="wrOutlineBody" ${ui.outlineOpen[pid] ? "" : "hidden"} class="m-0 pl-5 flex flex-col gap-1.5 text-sm text-on-surface-variant">
                ${(prompt.outline || []).map((o) => `<li>${esc(o)}</li>`).join("")}
              </ol>
            </div>

            <div class="bg-paper-card rounded-2xl p-5 border border-border-subtle shadow-sm flex flex-col gap-3">
              <div class="flex items-center justify-between">
                <h3 class="font-headline-md text-base font-semibold text-on-surface m-0">Tự chấm theo tiêu chí TOCFL</h3>
                <span id="wrRubricScore" class="font-code text-xs font-bold text-secondary">0/${(prompt.rubric || []).length}</span>
              </div>
              <div class="flex flex-col gap-2" id="wrRubricHost">
                ${(prompt.rubric || []).map((r, ri) => `
                  <label class="flex items-start gap-2.5 text-xs text-on-surface-variant cursor-pointer min-h-[36px] py-1">
                    <input type="checkbox" data-wr-rubric="${ri}" ${ui.rubricChecks[pid][ri] ? "checked" : ""} class="mt-0.5 w-4 h-4 accent-[#176b4b] shrink-0">
                    <span>${esc(r)}</span>
                  </label>
                `).join("")}
              </div>
            </div>

            <div class="bg-paper-card rounded-2xl p-4 border border-border-subtle flex flex-col gap-3">
              <button type="button" id="wrToggleModel" aria-expanded="${ui.modelOpen[pid] ? "true" : "false"}" aria-controls="wrModelBody" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-jade-subtle text-secondary border border-secondary/25 text-xs font-semibold flex items-center justify-between cursor-pointer">
                <span class="inline-flex items-center gap-1.5">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">auto_awesome</span>
                  <span>Xem bài mẫu &amp; phân tích Đài Loan</span>
                </span>
                <span class="material-symbols-outlined text-[18px]" id="wrModelChev" aria-hidden="true">${ui.modelOpen[pid] ? "expand_less" : "expand_more"}</span>
              </button>
              <div id="wrModelBody" ${ui.modelOpen[pid] ? "" : "hidden"} class="flex flex-col gap-3 pt-1">
                <div class="speak-model-box flex flex-col gap-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-bold text-secondary uppercase">Bài mẫu chuẩn Đài Loan</span>
                    <button type="button" id="wrSpeakModel" class="min-h-[40px] px-3 py-1.5 rounded-full bg-paper-card text-secondary border border-secondary/30 text-xs font-semibold inline-flex items-center gap-1">
                      <span class="material-symbols-outlined text-[15px]" aria-hidden="true">volume_up</span>
                      <span>Nghe mẫu</span>
                    </button>
                  </div>
                  <p class="font-serif text-base text-on-surface m-0 whitespace-pre-line leading-relaxed" lang="zh-Hant">${esc(prompt.model && prompt.model.zh)}</p>
                  ${prompt.model && prompt.model.py ? `<p class="font-code text-xs text-on-surface-variant m-0">${esc(prompt.model.py)}</p>` : ""}
                  <p class="text-xs text-on-surface-variant m-0">${esc(prompt.model && prompt.model.vi)}</p>
                </div>
                ${Array.isArray(prompt.model && prompt.model.notes) && prompt.model.notes.length ? `
                  <div class="p-3 rounded-xl bg-amber-subtle border border-tertiary/20 text-xs text-on-surface flex flex-col gap-1">
                    <strong class="text-tertiary">Điểm nhấn cách dùng Đài Loan:</strong>
                    ${prompt.model.notes.map((n) => `<span>• ${esc(n)}</span>`).join("")}
                  </div>
                ` : ""}
              </div>
            </div>
          </aside>
        </section>
      </div>
    `);

    // ---- Step 1: Sentence Builder Drills ----
    const drillSection = document.getElementById("wrDrillSection");
    const renderDrills = () => {
      if (!drillSection || !drills.length) return;
      const dIdx = ui.drillIdx[pid] || 0;
      const drill = drills[dIdx];
      const tokens = Array.isArray(drill.tokens) ? drill.tokens : [];
      const shuffledIdx = shuffleNonIdentity(tokens.length, dIdx * 31 + pid.length * 7 + 13);
      const picked = Array.isArray(ui.drillPicked[pid][dIdx]) ? ui.drillPicked[pid][dIdx] : [];
      const solvedMap = ui.drillSolved[pid];
      const solvedCount = Object.values(solvedMap).filter(Boolean).length;
      const typedVal = ui.drillTyped[pid][dIdx] || "";
      const isSolved = Boolean(solvedMap[dIdx]);
      const bestPct = saved.drillBest[pid] || 0;

      drillSection.innerHTML = `
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex flex-col gap-0.5">
            <h2 class="font-headline-md text-lg font-semibold text-on-surface m-0">Bước 1 · Rèn ${drills.length} câu nền (${solvedCount}/${drills.length} đúng${bestPct > 0 ? ` · Cao nhất ${bestPct}%` : ""})</h2>
            <span class="text-xs text-on-surface-variant">Làm nóng mẫu câu và từ vựng cốt lõi trước khi viết đoạn văn.</span>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap">
            ${drills.map((_, i) => `
              <button type="button" data-wr-dstep="${i}" aria-pressed="${i === dIdx ? "true" : "false"}" class="speak-step-pill min-h-[44px] ${i === dIdx ? "is-current" : (solvedMap[i] ? "is-ok" : "")}">Câu ${i + 1}${solvedMap[i] ? " ✓" : ""}</button>
            `).join("")}
            <button type="button" id="wrToggleDrillMode" class="min-h-[44px] px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface-variant hover:text-on-surface">
              ${ui.drillMode === "tokens" ? "Đổi sang tự gõ" : "Đổi sang ghép cụm"}
            </button>
          </div>
        </div>

        <div class="p-4 rounded-xl bg-paper-base border border-border-subtle flex flex-col gap-3">
          <div class="text-sm font-semibold text-on-surface">Dịch sang tiếng Hoa Phồn thể: <span class="text-primary">${esc(drill.vi)}</span></div>

          ${ui.drillMode === "tokens" ? `
            <div class="min-h-[54px] p-2.5 rounded-xl bg-paper-card border border-dashed border-outline-variant flex items-center gap-1.5 flex-wrap" id="wrTokenTray" aria-label="Khay câu đang ghép">
              ${picked.length
                ? picked.map((tokIdx, pos) => `<button type="button" data-wr-unpick="${pos}" class="wr-token-chip is-picked" lang="zh-Hant">${esc(tokens[tokIdx])}</button>`).join("")
                : `<span class="text-xs text-on-surface-variant">Bấm các cụm từ bên dưới theo đúng thứ tự câu…</span>`}
            </div>
            <div class="flex items-center gap-1.5 flex-wrap" id="wrTokenBank">
              ${shuffledIdx.map((tokIdx) => {
                const used = picked.includes(tokIdx);
                return `<button type="button" data-wr-pick-tok="${tokIdx}" ${used ? "disabled" : ""} class="wr-token-chip ${used ? "is-used" : ""}" lang="zh-Hant">${esc(tokens[tokIdx])}</button>`;
              }).join("")}
            </div>
          ` : `
            <input type="text" id="wrDrillTypeInput" aria-label="Gõ câu tiếng Hoa tương ứng" value="${esc(typedVal)}" class="min-h-[44px] w-full px-3.5 py-2 rounded-xl bg-paper-card border border-border-subtle font-serif text-base text-on-surface" lang="zh-Hant" placeholder="Gõ câu tiếng Hoa tương ứng rồi nhấn Enter...">
          `}

          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-2 flex-wrap">
              <button type="button" id="wrCheckDrill" class="min-h-[44px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-xs font-semibold hover:bg-primary transition-colors">Kiểm tra câu</button>
              <button type="button" id="wrHintDrill" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-subtle text-tertiary border border-tertiary/25 text-xs font-semibold">Gợi ý</button>
              <button type="button" id="wrSpeakDrill" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-jade-subtle text-secondary border border-secondary/25 text-xs font-semibold inline-flex items-center gap-1">
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">volume_up</span>
                <span>Nghe đáp án</span>
              </button>
            </div>
            ${dIdx < drills.length - 1 ? `<button type="button" id="wrNextDrill" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-paper-card border border-border-subtle text-xs font-semibold text-primary">Câu kế →</button>` : ""}
          </div>

          <div id="wrDrillFeedback" role="status" class="text-xs font-semibold ${isSolved ? "text-secondary" : "text-on-surface-variant"}">
            ${isSolved ? `✓ Đáp án chuẩn: ${esc(drill.zh)}` : (ui.drillHintOpen[pid][dIdx] ? `Gợi ý: ${esc(drill.hint)}` : "")}
          </div>
        </div>
      `;

      drillSection.querySelectorAll("[data-wr-dstep]").forEach((b) => {
        b.addEventListener("click", () => { ui.drillIdx[pid] = Number(b.dataset.wrDstep) || 0; renderDrills(); });
      });
      const toggleMode = drillSection.querySelector("#wrToggleDrillMode");
      if (toggleMode) {
        toggleMode.addEventListener("click", () => {
          ui.drillMode = ui.drillMode === "tokens" ? "type" : "tokens";
          renderDrills();
        });
      }
      drillSection.querySelectorAll("[data-wr-pick-tok]").forEach((b) => {
        b.addEventListener("click", () => {
          const ti = Number(b.dataset.wrPickTok);
          if (!Array.isArray(ui.drillPicked[pid][dIdx])) ui.drillPicked[pid][dIdx] = [];
          if (!ui.drillPicked[pid][dIdx].includes(ti)) ui.drillPicked[pid][dIdx].push(ti);
          renderDrills();
        });
      });
      drillSection.querySelectorAll("[data-wr-unpick]").forEach((b) => {
        b.addEventListener("click", () => {
          const pos = Number(b.dataset.wrUnpick);
          if (Array.isArray(ui.drillPicked[pid][dIdx])) ui.drillPicked[pid][dIdx].splice(pos, 1);
          renderDrills();
        });
      });
      const runCheckDrill = () => {
        const userAns = ui.drillMode === "tokens"
          ? (ui.drillPicked[pid][dIdx] || []).map((i) => tokens[i]).join("")
          : String(ui.drillTyped[pid][dIdx] || "");
        const ok = normalizeSentenceForCompare(userAns, toTraditionalTw) === normalizeSentenceForCompare(drill.zh, toTraditionalTw);
        const fb = drillSection.querySelector("#wrDrillFeedback");
        if (ok) {
          ui.drillSolved[pid][dIdx] = true;
          const pct = Math.round((Object.values(ui.drillSolved[pid]).filter(Boolean).length / drills.length) * 100);
          if (pct > (saved.drillBest[pid] || 0)) {
            saved.drillBest[pid] = pct;
            persistWriting();
          }
          if (typeof speak === "function") speak(drill.zh);
          renderDrills();
        } else if (fb) {
          fb.className = "text-xs font-semibold text-primary";
          fb.textContent = userAns.trim()
            ? `Chưa khớp hoàn toàn. Gợi ý: ${drill.hint}`
            : "Hãy ghép cụm từ hoặc nhập câu trước khi kiểm tra.";
        }
      };
      const typeInp = drillSection.querySelector("#wrDrillTypeInput");
      if (typeInp) {
        typeInp.addEventListener("input", () => { ui.drillTyped[pid][dIdx] = typeInp.value; });
        typeInp.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter") { ev.preventDefault(); runCheckDrill(); }
        });
      }
      const hintBtn = drillSection.querySelector("#wrHintDrill");
      if (hintBtn) hintBtn.addEventListener("click", () => { ui.drillHintOpen[pid][dIdx] = true; renderDrills(); });
      const speakDrillBtn = drillSection.querySelector("#wrSpeakDrill");
      if (speakDrillBtn && typeof speak === "function") speakDrillBtn.addEventListener("click", () => speak(drill.zh));
      const nextDrillBtn = drillSection.querySelector("#wrNextDrill");
      if (nextDrillBtn) nextDrillBtn.addEventListener("click", () => { ui.drillIdx[pid] = Math.min(drills.length - 1, dIdx + 1); renderDrills(); });
      const checkBtn = drillSection.querySelector("#wrCheckDrill");
      if (checkBtn) checkBtn.addEventListener("click", runCheckDrill);
    };
    renderDrills();

    // ---- Step 2: Live Editor, Checklist, Dirty-Tracked Draft Save, HanziPad & Rubric ----
    const essayInput = document.getElementById("wrEssayInput");
    const hanBadge = document.getElementById("wrHanBadge");
    const draftStatus = document.getElementById("wrDraftStatus");
    const checkHost = document.getElementById("wrChecklistHost");
    const checkCount = document.getElementById("wrCheckCount");
    const rubricScoreEl = document.getElementById("wrRubricScore");

    const getRubricScore = () => (ui.rubricChecks[pid] || []).filter(Boolean).length;

    const updateLiveAnalysis = () => {
      const text = essayInput ? essayInput.value : "";
      const nHan = countHanChars(text);
      if (hanBadge) {
        hanBadge.textContent = `${fmt(nHan)} / ${prompt.minChars}–${prompt.maxChars} chữ`;
        hanBadge.className = nHan >= prompt.minChars && nHan <= Math.round(prompt.maxChars * 1.25)
          ? "px-2.5 py-1 rounded-full font-code text-xs font-bold bg-jade-subtle text-secondary tabular-nums"
          : (nHan > Math.round(prompt.maxChars * 1.25)
            ? "px-2.5 py-1 rounded-full font-code text-xs font-bold bg-amber-subtle text-tertiary tabular-nums"
            : "px-2.5 py-1 rounded-full font-code text-xs font-bold bg-paper-muted text-on-surface tabular-nums");
      }
      const evalRes = evaluateChecklist(text, prompt.checklist, toTraditionalTw);
      if (checkCount) checkCount.textContent = `${evalRes.passedCount}/${evalRes.totalCount}`;
      if (checkHost) {
        checkHost.innerHTML = evalRes.results.map((r) => `
          <li class="wr-checklist-item ${r.matched ? "is-matched" : ""}">
            <span class="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">${r.matched ? "check_circle" : "radio_button_unchecked"}</span>
            <span class="text-xs leading-snug">${esc(r.label)}${r.matched ? ` <strong class="font-serif" lang="zh-Hant">(${esc(r.hitPattern)})</strong>` : ""}</span>
          </li>
        `).join("");
      }
      if (rubricScoreEl) rubricScoreEl.textContent = `${getRubricScore()}/${(prompt.rubric || []).length}`;
    };

    let draftTimer = null;
    let draftDirty = false;
    const flushDraftNow = () => {
      if (draftTimer) { clearTimeout(draftTimer); draftTimer = null; }
      if (!draftDirty || !essayInput) return;
      draftDirty = false;
      const text = essayInput.value.slice(0, 1500);
      const score = getRubricScore();
      const ts = Date.now();
      if (!text.trim() && score === 0) {
        if (saved.drafts[pid]) {
          delete saved.drafts[pid];
          saved.draftsRemoved[pid] = ts;
          ui.rubricSyncAt[pid] = 0;
          persistWriting();
        }
        if (draftStatus) draftStatus.textContent = "Đã xóa bản nháp";
        return;
      }
      saved.drafts[pid] = {
        text,
        selfScore: score,
        hanCount: countHanChars(text),
        at: ts,
      };
      delete saved.draftsRemoved[pid];
      ui.rubricSyncAt[pid] = ts;
      persistWriting();
      if (draftStatus) draftStatus.textContent = "Đã lưu";
    };
    window._flushWriteDraftSave = flushDraftNow;
    window._writePageHideHandler = () => { try { flushDraftNow(); } catch (e) {} };
    window.addEventListener("pagehide", window._writePageHideHandler);

    const scheduleDraftSave = () => {
      draftDirty = true;
      if (draftStatus) draftStatus.textContent = "Đang lưu…";
      if (draftTimer) clearTimeout(draftTimer);
      draftTimer = setTimeout(flushDraftNow, 800);
    };

    if (essayInput) {
      essayInput.addEventListener("input", () => {
        updateLiveAnalysis();
        scheduleDraftSave();
      });
    }

    const insertAtCursor = (snippet) => {
      if (!essayInput) return;
      const start = typeof essayInput.selectionStart === "number" ? essayInput.selectionStart : essayInput.value.length;
      const end = typeof essayInput.selectionEnd === "number" ? essayInput.selectionEnd : essayInput.value.length;
      const before = essayInput.value.slice(0, start);
      const after = essayInput.value.slice(end);
      essayInput.value = (before + snippet + after).slice(0, 1500);
      const nextPos = Math.min(essayInput.value.length, start + snippet.length);
      essayInput.focus();
      try { essayInput.setSelectionRange(nextPos, nextPos); } catch (e) {}
      updateLiveAnalysis();
      scheduleDraftSave();
    };

    document.querySelectorAll("[data-wr-conn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const c = (prompt.connectors || [])[Number(btn.dataset.wrConn)];
        if (c && c.zh) insertAtCursor(c.zh);
      });
    });

    const togglePadBtn = document.getElementById("wrTogglePad");
    const padDrawer = document.getElementById("wrPadDrawer");
    const padHost = document.getElementById("wrEssayPadHost");
    let padMounted = false;
    const ensureEssayPadMounted = () => {
      if (padMounted || !padHost) return;
      if (window.HanziPad && typeof window.HanziPad.mount === "function") {
        window.HanziPad.mount(padHost, {
          hint: "Vẽ chữ Hán quên cách gõ, rồi bấm chữ gợi ý để chèn thẳng vào bài viết.",
          autoClearOnPick: true,
          onPick: (ch) => insertAtCursor(ch),
        });
        padMounted = true;
      } else {
        padHost.innerHTML = `<div class="p-3 rounded-xl bg-amber-subtle text-xs text-on-surface">Không tải được HanziPad. Vui lòng tải lại trang.</div>`;
      }
    };
    if (padInitOpen) ensureEssayPadMounted();
    if (togglePadBtn && padDrawer && padHost) {
      togglePadBtn.addEventListener("click", () => {
        const opening = padDrawer.hidden;
        padDrawer.hidden = !opening;
        ui.padOpen[pid] = opening;
        togglePadBtn.setAttribute("aria-expanded", opening ? "true" : "false");
        if (opening) ensureEssayPadMounted();
      });
    }

    const speakDraftBtn = document.getElementById("wrSpeakDraft");
    if (speakDraftBtn && typeof speak === "function") {
      speakDraftBtn.addEventListener("click", () => {
        const txt = essayInput ? essayInput.value.trim() : "";
        if (!txt) {
          if (typeof showToast === "function") showToast("Bạn chưa viết nội dung để đọc.");
          return;
        }
        speak(txt);
      });
    }

    const clearDraftBtn = document.getElementById("wrClearDraft");
    if (clearDraftBtn && essayInput) {
      clearDraftBtn.addEventListener("click", () => {
        if (!essayInput.value.trim() && getRubricScore() === 0 && !saved.drafts[pid]) return;
        if (draftTimer) { clearTimeout(draftTimer); draftTimer = null; }
        draftDirty = false;
        essayInput.value = "";
        delete saved.drafts[pid];
        saved.draftsRemoved[pid] = Date.now();
        ui.rubricSyncAt[pid] = 0;
        ui.rubricChecks[pid] = (prompt.rubric || []).map(() => false);
        document.querySelectorAll("[data-wr-rubric]").forEach((cb) => { cb.checked = false; });
        persistWriting();
        updateLiveAnalysis();
        if (draftStatus) draftStatus.textContent = "Đã xóa bản nháp";
      });
    }

    document.querySelectorAll("[data-wr-rubric]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const ri = Number(cb.dataset.wrRubric);
        ui.rubricChecks[pid][ri] = cb.checked;
        updateLiveAnalysis();
        scheduleDraftSave();
      });
    });

    const toggleOutline = document.getElementById("wrToggleOutline");
    const outlineBody = document.getElementById("wrOutlineBody");
    const outlineChev = document.getElementById("wrOutlineChev");
    if (toggleOutline && outlineBody) {
      toggleOutline.addEventListener("click", () => {
        const open = outlineBody.hidden;
        outlineBody.hidden = !open;
        ui.outlineOpen[pid] = open;
        toggleOutline.setAttribute("aria-expanded", open ? "true" : "false");
        if (outlineChev) outlineChev.textContent = open ? "expand_less" : "expand_more";
      });
    }
    const toggleModel = document.getElementById("wrToggleModel");
    const modelBody = document.getElementById("wrModelBody");
    const modelChev = document.getElementById("wrModelChev");
    if (toggleModel && modelBody) {
      toggleModel.addEventListener("click", () => {
        const open = modelBody.hidden;
        modelBody.hidden = !open;
        ui.modelOpen[pid] = open;
        toggleModel.setAttribute("aria-expanded", open ? "true" : "false");
        if (modelChev) modelChev.textContent = open ? "expand_less" : "expand_more";
      });
    }
    const speakModelBtn = document.getElementById("wrSpeakModel");
    if (speakModelBtn && prompt.model && prompt.model.zh && typeof speak === "function") {
      speakModelBtn.addEventListener("click", () => speak(prompt.model.zh));
    }

    const toggleDoneBtn = document.getElementById("wrToggleDone");
    if (toggleDoneBtn) {
      toggleDoneBtn.addEventListener("click", () => {
        flushDraftNow();
        const nowDone = !Boolean(saved.completed[pid]);
        const ts = Date.now();
        if (nowDone) {
          saved.completed[pid] = ts;
          delete saved.completedRemoved[pid];
        } else {
          delete saved.completed[pid];
          saved.completedRemoved[pid] = ts;
        }
        persistWriting();
        toggleDoneBtn.setAttribute("aria-pressed", nowDone ? "true" : "false");
        toggleDoneBtn.className = `min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 shrink-0 ${nowDone ? "bg-jade-subtle border-secondary text-secondary" : "bg-paper-base border-border-subtle text-on-surface hover:border-secondary hover:text-secondary"}`;
        toggleDoneBtn.innerHTML = `<span class="material-symbols-outlined text-[18px]" aria-hidden="true">${nowDone ? "check_circle" : "radio_button_unchecked"}</span><span>${nowDone ? "Đã hoàn thành" : "Đánh dấu hoàn thành"}</span>`;
      });
    }

    updateLiveAnalysis();
  }

  const api = {
    render,
    TOCFL_BANDS,
    countHanChars,
    extractUniqueHanChars,
    normalizeSentenceForCompare,
    evaluateChecklist,
    computeWritingSummary,
    shuffleDeterministic,
    shuffleNonIdentity,
  };

  if (typeof root !== "undefined") root.WritingStudio = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
