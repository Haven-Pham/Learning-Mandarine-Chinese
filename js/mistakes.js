"use strict";
// Sổ lỗi sai (#on-loi): every wrong answer from Thi thử (full + daily 10) and Luyện bẫy is kept here and
// reviewed on a schedule: wrong → due now; right once → due the next study day; right on 2 different days → cleared.
// Stored in S.settings.mistakes = { "<key>": { w, o, s, n, x } } (merged field-by-record in js/store.js).
//   key: "e:<testId>:<qid>" exam · "w:<setId>_<qi>" confusable words · "g:<grammarId>" grammar · "h:<groupId>_<qi>" similar hanzi
//   w = last wrong ts · o = last right ts · s = right streak (0/1/2) · n = times wrong · x = cleared ts (0 = active)
(function (root) {
  function isPlainObj(o) {
    return Boolean(o && typeof o === "object" && !Array.isArray(o));
  }
  const KEY_RE = /^[ewgh]:[A-Za-z0-9_:\-]{1,120}$/;
  const MAX_ITEMS = 800;
  const CLEARED_KEEP_DAYS = 60;

  function localDayKey(ts = Date.now()) {
    if (typeof root !== "undefined" && typeof root.dayKey === "function") return root.dayKey(ts);
    const d = new Date(ts);
    if (d.getHours() < 4) d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  const num = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
  function cleanRec(r) {
    if (!isPlainObj(r)) return null;
    const out = { w: num(r.w), o: num(r.o), s: Math.max(0, Math.min(2, Math.round(num(r.s)))), n: Math.max(0, Math.min(999, Math.round(num(r.n)))), x: num(r.x) };
    return out.w || out.o || out.x ? out : null;
  }
  const lastTouch = (r) => Math.max(r.w, r.o, r.x);

  function getBook(S) {
    if (!isPlainObj(S.settings)) S.settings = {};
    if (!isPlainObj(S.settings.mistakes)) S.settings.mistakes = {};
    return S.settings.mistakes;
  }

  function prune(book, now = Date.now()) {
    const keep = Object.entries(book).filter(([k, r]) => KEY_RE.test(k) && r && !(r.x && now - r.x > CLEARED_KEEP_DAYS * 86400000));
    if (keep.length > MAX_ITEMS) {
      // drop cleared first, then the oldest activity
      keep.sort((a, b) => ((a[1].x ? 1 : 0) - (b[1].x ? 1 : 0)) || (lastTouch(b[1]) - lastTouch(a[1])));
      keep.length = MAX_ITEMS;
    }
    const keepSet = new Set(keep.map(([k]) => k));
    for (const k of Object.keys(book)) if (!keepSet.has(k)) delete book[k];
    return book;
  }

  function recordWrong(book, key, now = Date.now()) {
    if (!KEY_RE.test(String(key || ""))) return book;
    const prev = cleanRec(book[key]) || { w: 0, o: 0, s: 0, n: 0, x: 0 };
    book[key] = { w: now, o: prev.o, s: 0, n: Math.min(999, prev.n + 1), x: 0 };
    return prune(book, now);
  }

  // Right answer in a review: first one schedules the next study day, a second one on a later day clears it.
  function recordRight(book, key, now = Date.now()) {
    const prev = cleanRec(book[key]);
    if (!prev || prev.x) return book;
    const sameDay = prev.o && localDayKey(prev.o) === localDayKey(now);
    if (prev.s >= 1 && !sameDay) book[key] = Object.assign({}, prev, { s: 2, o: now, x: now });
    else book[key] = Object.assign({}, prev, { s: Math.max(1, prev.s), o: now });
    return book;
  }

  function isDue(rec, now = Date.now()) {
    const r = cleanRec(rec);
    if (!r || r.x) return false;
    if (r.s === 0) return true;
    return localDayKey(r.o) !== localDayKey(now) && r.o < now;
  }

  const srcOf = (key) => (key[0] === "e" ? "exam" : "trap");
  function summarize(book, now = Date.now()) {
    const out = { active: 0, due: 0, cleared: 0, exam: 0, trap: 0, dueExam: 0, dueTrap: 0 };
    for (const [k, rec] of Object.entries(isPlainObj(book) ? book : {})) {
      const r = cleanRec(rec);
      if (!r || !KEY_RE.test(k)) continue;
      if (r.x) { out.cleared++; continue; }
      out.active++;
      out[srcOf(k)]++;
      if (isDue(r, now)) { out.due++; out[srcOf(k) === "exam" ? "dueExam" : "dueTrap"]++; }
    }
    return out;
  }

  function pickSession(book, now = Date.now(), filter = "all", size = 10) {
    return Object.entries(isPlainObj(book) ? book : {})
      .filter(([k, r]) => KEY_RE.test(k) && isDue(r, now) && (filter === "all" || srcOf(k) === filter))
      .sort((a, b) => (cleanRec(a[1]).s - cleanRec(b[1]).s) || (cleanRec(b[1]).n - cleanRec(a[1]).n) || (cleanRec(a[1]).w - cleanRec(b[1]).w))
      .slice(0, size)
      .map(([k]) => k);
  }

  // Same rule as js/store.js mergeSettingsRecord: per key, the record with the latest activity wins.
  function mergeBooks(a, b, now = Date.now()) {
    const A = isPlainObj(a) ? a : {}, B = isPlainObj(b) ? b : {};
    const out = {};
    for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) {
      if (!KEY_RE.test(k)) continue;
      const ra = cleanRec(A[k]), rb = cleanRec(B[k]);
      const win = !ra ? rb : !rb ? ra : (lastTouch(rb) > lastTouch(ra) || (lastTouch(rb) === lastTouch(ra) && rb.n > ra.n) ? rb : ra);
      if (win) out[k] = win;
    }
    return prune(out, now);
  }

  // ===================== BROWSER RUNTIME =====================
  let dataP = null;
  async function loadData(ctx) {
    if (!dataP) {
      dataP = Promise.all([
        ctx.getJSON("data/confusable_words.json").catch(() => []),
        ctx.getJSON("data/confusable_hanzi.json").catch(() => []),
        ctx.getJSON("data/ngu-phap.json").catch(() => []),
        (typeof ctx.getMockTests === "function" ? ctx.getMockTests() : Promise.resolve([])).catch(() => []),
      ]).then(([words, hanzi, grammar, tests]) => ({
        words: new Map((Array.isArray(words) ? words : []).map((s) => [s.id, s])),
        hanzi: new Map((Array.isArray(hanzi) ? hanzi : []).map((g) => [g.id, g])),
        grammar: new Map((Array.isArray(grammar) ? grammar : []).map((g) => [g.id, g])),
        tests: Array.isArray(tests) ? tests : [],
      }));
      dataP.then((d) => { if (!d.tests.length && !d.words.size) dataP = null; });
    }
    return dataP;
  }

  const splitIdx = (rest) => { const i = rest.lastIndexOf("_"); return i > 0 ? [rest.slice(0, i), Number(rest.slice(i + 1))] : [rest, 0]; };
  const hashStr = (s) => [...String(s)].reduce((h, c) => (Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0), 2166136261);

  // Turn a key into a renderable question, or null when its source data is gone.
  function resolveItem(key, data) {
    const kind = key[0];
    const rest = key.slice(2);
    if (kind === "e") {
      const i = rest.indexOf(":");
      const testId = rest.slice(0, i), qid = Number(rest.slice(i + 1));
      const ti = data.tests.findIndex((t) => t && t.id === testId);
      const q = ti >= 0 ? (data.tests[ti].questions || []).find((x) => x && Number(x.id) === qid) : null;
      if (!q || !Array.isArray(q.options)) return null;
      const listen = q.section === "listening";
      return {
        key, kind: listen ? "listen" : "read", src: "exam",
        label: `Đề ${ti + 1} · ${listen ? "Nghe" : "Đọc"} câu ${q.qNum || q.id}`, part: q.part || "",
        q, prompt: q.q || "", options: q.options, ans: q.ans,
      };
    }
    if (kind === "w" || kind === "h") {
      const [id, qi] = splitIdx(rest);
      const grp = (kind === "w" ? data.words : data.hanzi).get(id);
      const qq = grp && Array.isArray(grp.questions) ? grp.questions[qi] : null;
      if (!qq) return null;
      const opts = kind === "w" ? (grp.words || []) : (grp.chars || []).map((c) => c.ch);
      const ans = opts.indexOf(qq.answer);
      if (ans < 0) return null;
      return {
        key, kind: kind === "w" ? "word" : "hanzi", src: "trap",
        label: kind === "w" ? `Bẫy từ dễ nhầm · Band ${grp.band || ""}` : `Bẫy chữ gần giống · Band ${grp.band || ""}`,
        grp, sentence: qq.sentence || "", vn: qq.vn || "", options: opts, ans,
      };
    }
    if (kind === "g") {
      const g = data.grammar.get(rest);
      const ex = g && Array.isArray(g.examples) ? g.examples.find((e) => e && e.zh) : null;
      if (!g || !ex || !g.wrong || !g.wrong.zh) return null;
      const wrongFirst = hashStr(key) % 2 === 0;
      const options = wrongFirst ? [g.wrong.zh, ex.zh] : [ex.zh, g.wrong.zh];
      return { key, kind: "grammar", src: "trap", label: `Bẫy ngữ pháp · ${g.band || ""}`, g, ex, options, ans: wrongFirst ? 1 : 0 };
    }
    return null;
  }

  function stopAudio() {
    const el = window._mistakeAudioEl;
    if (el) { try { el.pause(); el.onended = null; el.removeAttribute("src"); el.load(); } catch (e) {} }
    try { if ("speechSynthesis" in window) window.speechSynthesis.cancel(); } catch (e) {}
  }
  function playFiles(files, onState) {
    stopAudio();
    if (!Array.isArray(files) || !files.length || typeof Audio === "undefined") return;
    const el = window._mistakeAudioEl = window._mistakeAudioEl || new Audio();
    let i = 0;
    const next = () => {
      if (i >= files.length) { if (onState) onState(false); return; }
      el.src = files[i++];
      el.onended = next;
      const p = el.play();
      if (p && typeof p.catch === "function") p.catch(() => { if (onState) onState(false); });
    };
    if (onState) onState(true);
    next();
  }

  async function render(arg, ctx) {
    const { S, esc, fmt, setView, saveSettings } = ctx;
    const seq = (window._mistakeRenderSeq = (window._mistakeRenderSeq || 0) + 1);
    window.onkeydown = null;
    window._stopListenPlayback = stopAudio;
    if (!S.mistakeUI) S.mistakeUI = { filter: "all", queue: null, idx: 0, answered: null, results: [] };
    const ui = S.mistakeUI;
    const data = await loadData(ctx);
    if (window._mistakeRenderSeq !== seq || !String(location.hash || "").startsWith("#on-loi")) return;

    const book = getBook(S);
    const now = Date.now();
    const sum = summarize(book, now);
    const persist = () => {
      Promise.resolve(saveSettings()).catch(() => {});
      if (window.Sync && typeof window.Sync.onCardGraded === "function") window.Sync.onCardGraded();
    };
    const rerender = () => render(arg, ctx);
    const spy = (zh) => (typeof ctx.sentencePinyin === "function" && zh ? ctx.sentencePinyin(zh) : "");
    const lk = (zh) => (typeof ctx.lookupHTML === "function" ? ctx.lookupHTML(zh) : esc(zh)); // tap a word for its meaning

    // ---------- session ----------
    if (Array.isArray(ui.queue)) {
      const items = ui.queue.map((k) => resolveItem(k, data)).filter(Boolean);
      if (ui.idx >= items.length) {
        const ok = ui.results.filter(Boolean).length;
        setView(`
          <div class="max-w-3xl mx-auto px-margin-mobile md:px-margin py-space-lg w-full flex flex-col gap-space-md">
            <section class="bg-paper-card rounded-2xl p-8 border border-secondary/30 text-center flex flex-col items-center gap-3">
              <span class="material-symbols-outlined text-[44px] text-secondary" aria-hidden="true">task_alt</span>
              <h1 class="font-headline-md text-xl font-bold text-on-surface m-0">Xong lượt ôn: đúng ${fmt(ok)}/${fmt(items.length)}</h1>
              <p class="text-sm text-on-surface-variant m-0">Câu đúng sẽ hẹn ôn lại vào ngày học sau; đúng thêm lần nữa ở ngày khác là "đã thuộc". Câu sai vẫn nằm trong danh sách cần ôn.</p>
              <div class="flex gap-2 flex-wrap justify-center">
                ${sum.due ? `<button type="button" id="mkAgain" class="min-h-[44px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold">Ôn tiếp ${fmt(Math.min(10, sum.due))} câu</button>` : ""}
                <button type="button" id="mkBack" class="min-h-[44px] px-4 py-2 rounded-xl bg-paper-base border border-border-subtle text-sm font-semibold">Về Sổ lỗi sai</button>
              </div>
            </section>
          </div>`);
        // The finished screen is shown once: coming back to #on-loi later opens the overview again.
        ui.queue = null;
        const back = document.getElementById("mkBack");
        if (back) back.onclick = () => { ui.queue = null; rerender(); };
        const again = document.getElementById("mkAgain");
        if (again) again.onclick = () => { ui.queue = pickSession(getBook(S), Date.now(), ui.filter); ui.idx = 0; ui.answered = null; ui.results = []; ui._autoPlay = true; rerender(); };
        return;
      }
      const it = items[ui.idx];
      const ans = ui.answered;
      const optLetter = (i) => (it.src === "exam" ? ["A", "B", "C", "D"][i] : String(i + 1));
      const blankSentence = (s) => esc(s).replace("______", `<span class="inline-block px-3 mx-0.5 border-b-2 border-primary text-primary font-code">____</span>`);
      const filledSentence = (s, w) => esc(s).replace("______", `<strong class="px-1.5 rounded bg-jade-subtle text-secondary">${esc(w)}</strong>`);
      const rec = cleanRec(getBook(S)[it.key]) || { n: 1, s: 0 };

      let body = "";
      if (it.kind === "listen") {
        body = `<div class="p-4 rounded-xl bg-paper-base border border-border-subtle flex items-center gap-3">
            <button type="button" id="mkPlay" class="w-12 h-12 rounded-full bg-primary-container text-on-primary flex items-center justify-center shrink-0" aria-label="Nghe đoạn ghi âm"><span class="material-symbols-outlined" aria-hidden="true">volume_up</span></button>
            <span id="mkPlayState" class="text-sm text-on-surface-variant">Bấm loa để nghe lại (tự phát khi chuyển câu)</span>
          </div>
          <div class="font-serif text-xl text-on-surface" lang="zh-Hant">${ans ? lk(it.prompt) : esc(it.prompt)}</div>`;
      } else if (it.kind === "read") {
        const ctxText = String(it.q.context || "").trim();
        body = `${ctxText && ctxText.length > 6 ? `<div class="p-4 rounded-xl bg-paper-base border border-border-subtle font-serif text-lg leading-relaxed whitespace-pre-line" lang="zh-Hant">${ans ? lk(ctxText) : esc(ctxText)}</div>` : ""}
          ${it.q.image ? `<img src="${esc(it.q.image)}" alt="Ngữ liệu câu đọc" class="max-w-full h-auto mx-auto rounded-lg border border-border-subtle" loading="lazy">` : ""}
          <div class="font-serif text-xl text-on-surface" lang="zh-Hant">${ans ? lk(it.prompt) : esc(it.prompt)}</div>`;
      } else if (it.kind === "word" || it.kind === "hanzi") {
        body = `<div class="p-5 rounded-xl bg-paper-base border border-border-subtle font-serif text-2xl leading-relaxed" lang="zh-Hant">${ans ? filledSentence(it.sentence, it.options[it.ans]) : blankSentence(it.sentence)}</div>`;
      } else {
        body = `<div class="text-sm font-semibold text-on-surface">Câu nào <span class="text-secondary">ĐÚNG ngữ pháp</span>? <span class="text-on-surface-variant font-normal">(Mẫu: ${esc(it.g.name || "")})</span></div>`;
      }

      const options = it.options.map((o, i) => {
        let cls = "trap-opt-btn justify-start text-left";
        if (ans) { if (i === it.ans) cls += " is-correct"; else if (ans.choice === i) cls += " is-wrong"; }
        const py = ans && it.src === "trap" ? spy(o) : "";
        return `<button type="button" data-mk-opt="${i}" ${ans ? "disabled" : ""} class="${cls}">
          <span class="trap-key-badge font-code text-xs px-2 py-0.5 rounded shrink-0">${optLetter(i)}</span>
          <span class="flex flex-col gap-0.5 min-w-0"><span class="font-serif text-lg" lang="zh-Hant">${esc(o)}</span>${py ? `<span class="font-code text-xs opacity-80">${esc(py)}</span>` : ""}</span>
        </button>`;
      }).join("");

      let explain = "";
      if (ans) {
        if (it.kind === "listen") {
          const segs = Array.isArray(it.q.dialogueSegments) && it.q.dialogueSegments.length ? it.q.dialogueSegments : String(it.q.dialogue || "").split("\n").filter(Boolean).map((t) => ({ text: t }));
          explain = `<div class="flex flex-col gap-1.5"><div class="text-xs font-semibold text-on-surface-variant">Lời thoại <span class="font-normal">· bấm vào từ để xem nghĩa</span></div>
            ${segs.map((s) => `<div class="text-sm"><span class="font-serif" lang="zh-Hant">${s.speaker ? (s.speaker === "male" ? "男：" : s.speaker === "female" ? "女：" : "") : ""}${lk(s.text)}</span><div class="font-code text-xs text-on-surface-variant">${esc(spy(String(s.text).replace(/^[男女]：/, "")))}</div></div>`).join("")}
          </div>`;
        } else if (it.kind === "word") {
          explain = `<div class="font-code text-sm text-on-surface-variant">${esc(spy(it.sentence.replace("______", it.options[it.ans])))}</div>
            <div class="text-sm text-on-surface-variant italic">${esc(it.vn)}</div>
            <div class="text-sm"><strong>Phân biệt:</strong> ${esc(it.grp.diff || "")}</div>`;
        } else if (it.kind === "hanzi") {
          explain = `<div class="font-code text-sm text-on-surface-variant">${esc(spy(it.sentence.replace("______", it.options[it.ans])))}</div>
            <div class="text-sm text-on-surface-variant italic">${esc(it.vn)}</div>
            ${(it.grp.chars || []).map((c) => `<div class="text-xs"><span class="font-serif text-lg font-bold ${c.ch === it.options[it.ans] ? "text-secondary" : ""}" lang="zh-Hant">${esc(c.ch)}</span> <span class="font-code text-primary">${esc(c.py || "")}</span> · ${esc(c.hv || "")} — ${esc(c.vn || "")}. ${esc(c.tip || "")}</div>`).join("")}`;
        } else if (it.kind === "grammar") {
          explain = `<div class="text-sm"><strong>Vì sao sai:</strong> ${esc(it.g.wrong.reason || "")}</div>
            <div class="text-sm"><strong>Câu chuẩn:</strong> <span class="font-serif text-secondary" lang="zh-Hant">${esc(it.ex.zh)}</span></div>
            <div class="font-code text-xs text-on-surface-variant">${esc(it.ex.py || spy(it.ex.zh))}</div>
            ${it.ex.vn ? `<div class="text-xs italic text-on-surface-variant">${esc(it.ex.vn)}</div>` : ""}
            ${it.g.formula ? `<div class="text-xs font-code text-tertiary">Công thức: ${esc(it.g.formula)}</div>` : ""}`;
        }
        if (it.src === "exam") {
          explain += `<div class="text-sm"><strong>Đáp án đúng (${optLetter(it.ans)}):</strong> <span class="font-serif" lang="zh-Hant">${esc(it.options[it.ans])}</span></div>
            <div class="font-code text-xs text-on-surface-variant">${esc(spy(it.options[it.ans]))}</div>`;
        }
      }

      setView(`
        <div class="max-w-3xl mx-auto px-margin-mobile md:px-margin py-space-lg w-full flex flex-col gap-space-md">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <button type="button" id="mkQuit" class="min-h-[40px] px-3 py-1.5 rounded-lg bg-surface-container text-sm font-semibold inline-flex items-center gap-1"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_back</span>Sổ lỗi sai</button>
            <span class="font-code text-xs text-on-surface-variant">Câu ${ui.idx + 1}/${items.length} · đã sai ${fmt(rec.n)} lần${rec.s ? " · đúng 1/2 lần" : ""}</span>
          </div>
          <section class="bg-paper-card rounded-2xl p-5 border border-border-subtle shadow-sm flex flex-col gap-4">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2.5 py-0.5 rounded-full ${it.src === "exam" ? "bg-cinnabar-subtle text-primary" : "bg-amber-subtle text-tertiary"} font-code text-xs font-bold">${esc(it.label)}</span>
              ${it.part ? `<span class="text-xs text-on-surface-variant">${esc(it.part)}</span>` : ""}
            </div>
            ${body}
            <div class="flex flex-col gap-2" role="radiogroup">${options}</div>
            ${ans ? `<div class="p-4 rounded-xl border flex flex-col gap-2 ${ans.ok ? "bg-jade-subtle border-secondary/30" : "bg-cinnabar-subtle border-primary/30"}">
              <strong class="text-sm ${ans.ok ? "text-secondary" : "text-primary"}">${ans.ok ? (rec.x ? "✓ Đúng — câu này đã thuộc, rời Sổ lỗi sai!" : "✓ Đúng — hẹn ôn lại vào ngày học sau.") : "✕ Vẫn sai — câu này sẽ quay lại ở lượt ôn sau."}</strong>
              ${explain}
              <div class="flex justify-end"><button type="button" id="mkNext" class="min-h-[44px] px-5 py-2 rounded-xl bg-primary-container text-on-primary text-sm font-semibold">${ui.idx + 1 < items.length ? "Câu tiếp →" : "Xem kết quả →"}</button></div>
            </div>` : ""}
          </section>
        </div>`);

      const setPlayState = (on) => { const el = document.getElementById("mkPlayState"); if (el) el.textContent = on ? "Đang phát…" : "Bấm loa để nghe lại"; };
      const play = () => playFiles(it.q && it.q.audioFiles, setPlayState);
      const pb = document.getElementById("mkPlay");
      if (pb) pb.onclick = play;
      if (it.kind === "listen" && ui._autoPlay && !ans) { ui._autoPlay = false; play(); }
      document.querySelectorAll("[data-mk-opt]").forEach((b) => {
        b.onclick = () => {
          if (ui.answered) return;
          const choice = Number(b.dataset.mkOpt);
          const ok = choice === it.ans;
          ui.answered = { choice, ok };
          ui.results[ui.idx] = ok;
          const bk = getBook(S);
          if (ok) recordRight(bk, it.key, Date.now()); else recordWrong(bk, it.key, Date.now());
          persist();
          if (it.src === "trap" && typeof ctx.speak === "function") ctx.speak(it.kind === "grammar" ? it.ex.zh : it.sentence.replace("______", it.options[it.ans]));
          rerender();
        };
      });
      const goNext = () => { stopAudio(); ui.idx++; ui.answered = null; ui._autoPlay = true; rerender(); };
      const nx = document.getElementById("mkNext");
      if (nx) nx.onclick = goNext;
      const quit = document.getElementById("mkQuit");
      if (quit) quit.onclick = () => { stopAudio(); ui.queue = null; ui.answered = null; rerender(); };
      window.onkeydown = (ev) => {
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        const tag = document.activeElement && document.activeElement.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        if (!ui.answered) {
          const map = { a: 0, b: 1, c: 2, d: 3, "1": 0, "2": 1, "3": 2, "4": 3 };
          const i = map[String(ev.key).toLowerCase()];
          if (i !== undefined && i < it.options.length) { ev.preventDefault(); const btn = document.querySelector(`[data-mk-opt="${i}"]`); if (btn) btn.click(); }
        } else if ((ev.key === "Enter" && tag !== "BUTTON") || ev.key === "ArrowRight") { ev.preventDefault(); goNext(); }
      };
      return;
    }

    // ---------- overview ----------
    const entries = Object.entries(book).map(([k, r]) => [k, cleanRec(r)]).filter(([k, r]) => r && !r.x && KEY_RE.test(k) && (ui.filter === "all" || srcOf(k) === ui.filter));
    entries.sort((a, b) => b[1].w - a[1].w);
    const shown = entries.slice(0, 40).map(([k, r]) => ({ it: resolveItem(k, data), r })).filter((x) => x.it);
    const dueNow = pickSession(book, now, ui.filter, 10).length;
    const chip = (val, label, n) => `<button type="button" data-mk-filter="${val}" aria-pressed="${ui.filter === val}" class="min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-semibold border ${ui.filter === val ? "bg-cinnabar-subtle border-primary text-primary" : "bg-paper-card border-border-subtle text-on-surface-variant"}">${esc(label)} (${fmt(n)})</button>`;
    const shortText = (it) => it.kind === "word" || it.kind === "hanzi" ? it.sentence.replace("______", "＿＿") : it.kind === "grammar" ? (it.g.name || "") : it.prompt;

    setView(`
      <div class="max-w-5xl mx-auto px-margin-mobile md:px-margin py-space-lg w-full flex flex-col gap-space-md">
        <section class="bg-paper-card rounded-2xl p-5 border border-border-subtle shadow-sm flex flex-col gap-4">
          <div class="flex items-start justify-between gap-3 flex-wrap">
            <div class="min-w-0">
              <h1 class="font-headline-lg text-headline-lg font-semibold text-on-surface m-0">Sổ lỗi sai <span class="font-serif text-lg text-primary" lang="zh-Hant">錯題本</span></h1>
              <p class="text-sm text-on-surface-variant m-0 mt-1">Câu chọn sai ở Thi thử, bộ 10 câu và Luyện bẫy tự vào đây. Đúng 2 lần ở 2 ngày khác nhau là "đã thuộc".</p>
            </div>
            <button type="button" id="mkStart" ${dueNow ? "" : "disabled"} class="min-h-[48px] px-5 py-2 rounded-xl ${dueNow ? "bg-primary-container text-on-primary hover:bg-primary" : "bg-surface-container text-on-surface-variant"} text-sm font-bold inline-flex items-center gap-1.5 shrink-0">
              <span class="material-symbols-outlined text-[20px]" aria-hidden="true">replay</span>${dueNow ? `Ôn ${fmt(dueNow)} câu đến hạn` : "Không có câu đến hạn"}
            </button>
          </div>
          <div class="grid grid-cols-3 gap-2.5">
            <div class="px-3 py-2.5 rounded-xl bg-cinnabar-subtle border border-primary/20 text-center"><div class="font-code text-lg font-bold text-primary">${fmt(sum.due)}</div><div class="text-xs text-primary">Đến hạn ôn</div></div>
            <div class="px-3 py-2.5 rounded-xl bg-paper-base border border-border-subtle text-center"><div class="font-code text-lg font-bold text-on-surface">${fmt(sum.active)}</div><div class="text-xs text-on-surface-variant">Đang theo dõi</div></div>
            <div class="px-3 py-2.5 rounded-xl bg-jade-subtle border border-secondary/25 text-center"><div class="font-code text-lg font-bold text-secondary">${fmt(sum.cleared)}</div><div class="text-xs text-secondary">Đã thuộc</div></div>
          </div>
          <div class="chip-scroll flex items-center gap-2 flex-wrap">
            ${chip("all", "Tất cả", sum.active)}${chip("exam", "Thi thử", sum.exam)}${chip("trap", "Luyện bẫy", sum.trap)}
          </div>
        </section>

        ${shown.length ? `<section class="bg-paper-card rounded-2xl p-4 border border-border-subtle flex flex-col gap-2">
          <h2 class="font-headline-md text-base font-bold text-on-surface m-0 px-1">Câu đang theo dõi (mới sai gần nhất trước)</h2>
          <ul class="m-0 p-0 list-none flex flex-col gap-1.5">
            ${shown.map(({ it, r }) => `<li class="px-3 py-2.5 rounded-lg bg-paper-base border border-border-subtle flex items-center gap-3">
              <span class="px-2 py-0.5 rounded-full ${it.src === "exam" ? "bg-cinnabar-subtle text-primary" : "bg-amber-subtle text-tertiary"} font-code text-[11px] font-bold shrink-0">${esc(it.label.split(" · ")[0])}</span>
              <span class="font-serif text-sm text-on-surface truncate min-w-0 flex-1" lang="zh-Hant">${esc(shortText(it))}</span>
              <span class="text-[11px] font-code text-on-surface-variant shrink-0">sai ${fmt(r.n)}${r.s ? " · đúng 1/2" : ""}${isDue(r, now) ? ` · <span class="text-primary font-bold">đến hạn</span>` : ""}</span>
            </li>`).join("")}
          </ul>
          ${entries.length > shown.length ? `<p class="text-xs text-on-surface-variant m-0 px-1">… và ${fmt(entries.length - shown.length)} câu khác.</p>` : ""}
        </section>` : `<section class="bg-paper-card rounded-2xl p-8 border border-border-subtle text-center text-sm text-on-surface-variant">
          Chưa có câu sai nào${ui.filter === "all" ? "" : " trong nhóm này"}. Làm <a href="#thi-thu/hom-nay" class="text-primary font-semibold">bộ 10 câu hôm nay</a> hoặc <a href="#luyen-bay" class="text-primary font-semibold">Luyện bẫy</a> — câu chọn sai sẽ tự vào đây.
        </section>`}
      </div>`);

    document.querySelectorAll("[data-mk-filter]").forEach((b) => { b.onclick = () => { ui.filter = b.dataset.mkFilter; rerender(); }; });
    const st = document.getElementById("mkStart");
    if (st) st.onclick = () => { ui.queue = pickSession(getBook(S), Date.now(), ui.filter); ui.idx = 0; ui.answered = null; ui.results = []; ui._autoPlay = true; rerender(); };
  }

  const api = { KEY_RE, getBook, recordWrong, recordRight, isDue, summarize, pickSession, mergeBooks, resolveItem, render };
  if (typeof root !== "undefined") root.MistakeBook = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
