"use strict";
// Sổ học tiếng Hoa — runs fully in the browser. Data: TOCFL 2024 list, CC-CEDICT, Make Me a Hanzi, our own cards.
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[\s'’·\-0-9]/g, "");
const clean = (s) => String(s || "").normalize("NFC").replace(/[\s,，.。;；:：!！?？、「」"“”]+/g, "");
const isHan = (s) => /[㐀-鿿豈-﫿]/.test(s);
const hanOnly = (s) => [...String(s || "")].filter((c) => /[㐀-鿿豈-﫿]/.test(c)).join("");
const fmt = (n) => Number(n).toLocaleString("vi-VN");
const BAND_INFO = { "Novice 1": "Chuẩn bị 1", "Novice 2": "Chuẩn bị 2", "A1": "Band A · cấp 1", "A2": "Band A · cấp 2", "B1": "Band B · cấp 3", "B2": "Band B · cấp 4", "C": "Band C · cấp 5" };
const BAND_ORDER = ["Novice 1", "Novice 2", "A1", "A2", "B1", "B2", "C"];
// Card types per word: Novice–A2 = Nhận diện, Nghe, Nói và viết, Điền từ · B1 = Nhận diện, Nghe, Điền từ · B2/C = Nhận diện, Nghe
const VOCAB_TYPES = [["rec", "Nhận diện"], ["lis", "Nghe"], ["wri", "Nói và viết"], ["clo", "Điền từ"]];
const GRAMMAR_TYPES = [["rec", "Nhận diện mẫu câu"], ["bui", "Đặt câu"], ["clo", "Điền chỗ trống"]];

// ---------------- state ----------------
const S = {
  bands: [], tocfl: [], decks: [], notes: [], noteByWord: new Map(), noteByKey: new Map(),
  ced: null, cedList: null, hanziDict: null, tbcl: null, vi: new Map(), abbrS: new Map(), abbrF: new Map(), packs: [],
  srs: new Map(), stats: new Map(), inbox: new Map(),
  settings: { newPerDay: 8, reviewPerDay: 30, decks: {}, bands: {}, extra: {}, ruby: true },
  session: null, dict: { mode: "han", src: "word" },
};

// ---------------- speech ----------------
let voice = null;
function pickVoice() {
  try { const vs = speechSynthesis.getVoices(); voice = vs.find((v) => /zh[-_]TW/i.test(v.lang)) || vs.find((v) => /^zh/i.test(v.lang)) || null; } catch (e) { voice = null; }
}
if ("speechSynthesis" in window) { pickVoice(); try { speechSynthesis.onvoiceschanged = pickVoice; } catch (e) {} }
function say(text, rate) {
  try {
    if (typeof window._stopReadAudio === "function") window._stopReadAudio();
    if (typeof window._stopSpeakPlayback === "function") window._stopSpeakPlayback();
    if (typeof window._stopListenPlayback === "function") window._stopListenPlayback();
    if (!("speechSynthesis" in window) || !text) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); u.lang = "zh-TW"; if (voice) u.voice = voice; u.rate = rate || 0.9; speechSynthesis.speak(u);
  } catch (e) {}
}
window.speak = say;
document.addEventListener("click", (e) => { const b = e.target.closest("[data-say]"); if (b) { e.preventDefault(); say(b.dataset.say, Number(b.dataset.rate) || 0.9); } });
const sp = (t, label) => t ? `<button type="button" class="speak" data-say="${esc(t)}" aria-label="Nghe">▶ ${esc(label || "nghe")}</button>` : "";

// ---------------- data loading ----------------
async function getJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + " " + r.status); return r.json(); }
function formsOf(w) {
  const out = [];
  for (let f of String(w).split("/")) { f = f.trim(); if (!f) continue;
    if (f.includes("(")) { out.push(f.replace(/[()]/g, "")); out.push(f.replace(/\([^)]*\)/g, "")); } else out.push(f); }
  return [...new Set(out)];
}
function noteOfWord(w) {
  if (!w) return null;
  return S.noteByWord.get(w) || formsOf(w).map((f) => S.noteByWord.get(f)).find(Boolean) || null;
}
function buildNotes() {
  S.notes = []; S.noteByWord = new Map(); S.noteByKey = new Map();
  const add = (n) => { S.notes.push(n); S.noteByKey.set(n.key, n); };
  for (const d of S.decks) (d.items || []).forEach((it, i) => {
    const n = { key: `${d.id}~${i}`, deck: d, i, kind: d.kind, rich: true, w: it.w, band: it.band, it };
    add(n); if (d.kind === "vocab" && !S.noteByWord.has(it.w)) S.noteByWord.set(it.w, n);
  });
  S.tocfl.forEach(([w, py, band, pos, theme], idx) => {
    const forms = formsOf(w);
    const richNote = forms.map((f) => S.noteByWord.get(f)).find((n) => n && n.rich);
    if (richNote) { for (const f of forms) if (!S.noteByWord.has(f)) S.noteByWord.set(f, richNote); richNote.official = richNote.official || { w, py, band, pos }; (richNote.bands = richNote.bands || new Set()).add(band); return; }
    // the same word listed again at another band: one note that belongs to both bands
    const existing = S.noteByKey.get(`t~${forms[0]}`) || forms.map((f) => S.noteByWord.get(f)).find((x) => x && x.basic);
    if (existing) { existing.bands.add(band); return; }
    const n = { key: `t~${forms[0]}`, kind: "vocab", basic: true, w: forms[0], forms, display: w, py, band, bands: new Set([band]), pos, theme, idx };
    add(n); for (const f of forms) if (!S.noteByWord.has(f)) S.noteByWord.set(f, n);
  });
  if (typeof ensureRadicalNotes === "function") ensureRadicalNotes();
}
// CC-CEDICT entries for a word, common readings first (lower-case pinyin before surnames and proper names)
function cedFirst(w) {
  const e = S.ced && S.ced.get(w); if (!e) return null;
  return e.slice().sort((a, b) => (/^[A-ZĀÁǍÀĒÉĚÈŌÓǑÒ]/.test(a[0]) - /^[A-ZĀÁǍÀĒÉĚÈŌÓǑÒ]/.test(b[0])) || (/^surname/.test(a[1]) - /^surname/.test(b[1])));
}
const TW_CED_MAP = { "台": "臺", "汙": "污", "菸": "煙", "帳": "賬", "扣": "釦", "搜": "蒐", "祕": "秘", "溼": "濕", "艶": "豔", "裡": "裏" };
const EN_FALLBACK = { "還要": "still need; also want; even more", "好了": "ready; done; okay; all right", "說起來": "speaking of; come to think of it", "走走": "to take a walk; to stroll" };
function enOf(w, forms) {
  const cands = [w, ...(forms || [])].filter(Boolean);
  for (const raw of cands) {
    for (const c of [raw, raw.replace(/[台汙菸帳扣搜祕溼艶裡]/g, (ch) => TW_CED_MAP[ch] || ch)]) {
      const e = cedFirst(c);
      if (e) {
        const s = e.map(([, defs]) => defs.split("/").filter((d) => !/^(variant of|old variant|see |CL:|surname )/.test(d)).slice(0, 3).join("; ")).filter(Boolean).slice(0, 2).join(" | ");
        if (s) return s;
      }
      if (EN_FALLBACK[c]) return EN_FALLBACK[c];
    }
  }
  return "";
}
// The content shown on a card. Rich notes have full content; basic notes are built from the official list + CEDICT + Vietnamese batches.
const hasRichExpl = (it) => !!(it && (it.us || it.mh || it.mi || (it.ng && it.ng.length)));
const needsRich = (n) => !!(n && n.kind !== "grammar" && (!n.rich || !hasRichExpl(n.it)));
function itemOf(n) {
  const v = S.vi.get(n.w) || (n.display && S.vi.get(n.display)) || (n.official && S.vi.get(n.official.w)) || {};
  if (n.rich) {
    const en = n.it.en || enOf(n.it.w, n.forms);
    const hv = n.it.hv || v.hv || "";
    if (hasRichExpl(n.it)) return (en === n.it.en && hv === n.it.hv) ? n.it : Object.assign({}, n.it, { en, hv });
    return Object.assign({}, v, n.it, {
      w: n.it.w,
      en,
      hv,
      band: n.it.band || v.band,
      ng: n.it.ng || v.ng,
      vd: n.it.vd || v.vd
    });
  }
  return Object.assign({ w: n.w, py: n.py, pos: n.pos, band: n.band, en: enOf(n.w, n.forms), vn: "", hv: "" }, v);
}
function typesOf(n) {
  if (n.kind === "grammar") return GRAMMAR_TYPES;
  let t;
  if (n.rich) t = VOCAB_TYPES.slice();
  else {
    const it = itemOf(n); t = [["rec", "Nhận diện"], ["lis", "Nghe"]];
    const lowest = Math.min(...bandsOf(n).map((b) => BAND_ORDER.indexOf(b)).filter((i) => i >= 0), 99);
    const core = lowest <= BAND_ORDER.indexOf("A2"), upper = lowest >= BAND_ORDER.indexOf("B2");
    if (core && (it.vn || it.en)) t.push(["wri", "Nói và viết"]);
    if (!upper && it.e2 && it.e2.includes(n.w)) t.push(["clo", "Điền từ"]);
  }
  if (S.abbrS.has(n.w)) t.push(["abr", "Từ viết tắt"]);
  return t;
}
const inBand = (n, b) => !!(n.bands && n.bands.has(b));
const bandsOf = (n) => n.bands ? [...n.bands] : [];
const bandLabel = (n) => { const b = bandsOf(n); return b.length ? "TOCFL " + b.join(" · ") : (n.rich ? n.deck.name : "ngoài bảng TOCFL"); };
const cardId = (n, t) => n.rich ? `${n.deck.id}~${n.i}~${t}` : `t~${n.w}~${t}`;
function noteLevel(n) {
  const ls = typesOf(n).map(([t]) => S.srs.get(cardId(n, t))).filter((s) => s && s.state !== "new").map(cardLevel);
  return ls.length ? Math.min(...ls) : 0;
}
function noteLapses(n) { return typesOf(n).reduce((a, [t]) => a + ((S.srs.get(cardId(n, t)) || {}).lapses || 0), 0); }
function levelPill(n) { const l = noteLevel(n); return `<span class="pill lv-${l}">${esc(LEVELS[l])}</span>` + (noteLapses(n) >= 4 ? ` <span class="pill forget">Hay quên</span>` : ""); }
function levelOptions(selected, withHint = false) {
  const hints = ["", "ôn lại ngay", "ôn sau 1 ngày", "ôn sau 7 ngày", "ôn sau 21 ngày", "ôn sau 90 ngày"];
  return LEVELS.slice(1).map((label, i) => {
    const val = i + 1;
    const txt = withHint ? `${label} (${hints[val]})` : label;
    return `<option value="${val}"${selected === val ? " selected" : ""}>${esc(txt)}</option>`;
  }).join("");
}
function levelPicker(n) {
  const current = noteLevel(n);
  const lvlHints = ["Đặt lại", "Ôn lại ngay", "1 ngày", "7 ngày", "21 ngày", "90 ngày"];
  return `<div class="panel">
    <div class="grade-box-head" style="margin-bottom:10px;">
      <b>Đặt mức nhớ cho cả từ</b>
      <span class="grade-box-meta">Mức hiện tại: ${levelPill(n)}</span>
    </div>
    <div class="grades-6">
      ${[0, 1, 2, 3, 4, 5].map((lvl) => {
        const isCur = current === lvl;
        return `<button type="button" class="lvl-btn lvl-btn-${lvl} ${isCur ? "is-current" : ""}" data-word-level="${lvl}" title="Đặt ${esc(n.w)} ở mức ${esc(LEVELS[lvl])}">
          <span class="lvl-title">${isCur ? "✓ " : ""}${esc(LEVELS[lvl])}</span>
          <small class="lvl-sub">${esc(lvlHints[lvl])}</small>
        </button>`;
      }).join("")}
    </div>
    <div class="sub" style="margin-top:8px;">Áp dụng cho mọi dạng thẻ của từ và tính vào mục tiêu học hôm nay.</div>
    <div role="status" id="levelStatus"></div>
  </div>`;
}
function cardGradingBox(r, now) {
  const current = noteLevel(r.n);
  const lvlHints = ["Đặt lại", "Ôn lại ngay", "1 ngày", "7 ngày", "21 ngày", "90 ngày"];
  return `<div class="grade-box">
    <div class="grade-box-head">
      <span class="grade-box-title">Chấm điểm ghi nhớ cho cả từ</span>
      <span class="grade-box-meta">Mức hiện tại: ${levelPill(r.n)}</span>
    </div>
    <div class="grades-6">
      ${[0, 1, 2, 3, 4, 5].map((lvl) => {
        const isCur = current === lvl;
        return `<button type="button" class="lvl-btn lvl-btn-${lvl} ${isCur ? "is-current" : ""}" data-word-level="${lvl}" title="Đặt ${esc(r.n.w)} ở mức ${esc(LEVELS[lvl])}">
          <span class="lvl-title">${isCur ? "✓ " : ""}${esc(LEVELS[lvl])}</span>
          <small class="lvl-sub">${esc(lvlHints[lvl])}</small>
        </button>`;
      }).join("")}
    </div>
    <div class="keys">Bàn phím: 1 Mới học · 2 Nhớ tạm · 3 Nhớ lâu · 4 Thuộc lòng · 5 Thông thạo · 0 Chưa học</div>
    <div class="sub" style="text-align:center;">Áp dụng cho mọi dạng thẻ của từ và tính vào mục tiêu học hôm nay.</div>
    <div role="status" id="levelStatus"></div>
  </div>`;
}
// --- OpenCC (Simplified -> Taiwan Traditional) & pinyin-pro Helpers ---
let _twConverter = null;
function toTraditionalTw(text) {
  const s = String(text || "");
  if (!s) return "";
  if (!_twConverter && typeof OpenCC !== "undefined" && typeof OpenCC.Converter === "function") {
    try { _twConverter = OpenCC.Converter({ from: "cn", to: "twp" }); } catch (e) {}
  }
  return _twConverter ? _twConverter(s) : s;
}
function pinyinProOf(zh) {
  const s = String(zh || "");
  if (!s) return "";
  if (typeof pinyinPro !== "undefined" && typeof pinyinPro.pinyin === "function") {
    try { return pinyinPro.pinyin(s, { toneType: "symbol" }); } catch (e) {}
  }
  return "";
}
const _origPyOf = typeof pyOf === "function" ? pyOf : null;
pyOf = function(w) {
  const base = _origPyOf ? _origPyOf(w) : "";
  if (base) return base;
  return pinyinProOf(w);
};

// --- MakeMeAHanzi, TBCL/TOCFL & Live Moedict Helpers ---
function hanziInfo(ch) {
  return (S.hanziDict && ch) ? S.hanziDict[ch] || null : null;
}
// A TBCL example worth showing: a short, plain sentence that contains the word
// (the TBCL corpus also has long subtitle lines that make poor examples).
function tbclSentence(w, tb) {
  if (!tb || !tb.ex || !w) return "";
  const f = String(w).split("/")[0].replace(/[()]/g, "");
  const ss = String(tb.ex).split(/(?<=[。！？])/).map((x) => x.trim()).filter(Boolean);
  const ok = (x) => x.includes(f) && x.length <= 32 && /[。！？]$/.test(x) && !/[「」“”"()（）《》…—\-]|\.\.\./.test(x);
  return ss.find((x) => S.viEx && S.viEx[x] && x.includes(f)) || ss.find(ok) || "";
}
// Vietnamese meaning for words outside the TOCFL list (words you add, dictionary lookups):
// data/vi-dict/NN.json from CVDICT, NN = first character code point % 64, loaded only when needed.
const VI_SHARDS = new Map();
async function ensureVi(words) {
  const need = [...new Set(words)].filter((w) => w && !((S.vi.get(w) || {}).vn) && /^[㐀-鿿豈-﫿]+$/.test(w));
  if (!need.length) return false;
  const ks = [...new Set(need.map((w) => w.codePointAt(0) % 64))];
  await Promise.all(ks.map(async (k) => {
    if (VI_SHARDS.has(k)) return;
    try { VI_SHARDS.set(k, await getJSON(`data/vi-dict/${String(k).padStart(2, "0")}.json`)); } catch (e) { VI_SHARDS.set(k, {}); }
  }));
  let changed = false;
  for (const w of need) {
    const e = VI_SHARDS.get(w.codePointAt(0) % 64)[w];
    if (!e) continue;
    const v = S.vi.get(w) || {};
    S.vi.set(w, Object.assign({}, v, { vn: e[0], hv: v.hv || e[1] }));
    changed = true;
  }
  return changed;
}
window.ensureVi = ensureVi;
// Full explanations for single words (data/rich-tu/NN.json, built by tools/build_rich_words.py), loaded per shard when needed.
const RICH_SHARDS = new Map(); const RICH_ALIAS = new Set(); let RICH_INDEX = null;
async function ensureRich(words) {
  if (RICH_INDEX === null) { try { RICH_INDEX = new Set((await getJSON("data/rich-tu/index.json")).shards); } catch (e) { RICH_INDEX = new Set(); } }
  const expanded = words.filter(Boolean).flatMap((w) => {
    const n = noteOfWord(w);
    return [w, ...formsOf(w), ...(n ? [n.w, n.display, ...(n.forms || []), n.official && n.official.w] : [])];
  }).filter(Boolean);
  const ks = [...new Set(expanded.map((w) => w.codePointAt(0) % 64))].filter((k) => RICH_INDEX.has(k) && !RICH_SHARDS.has(k));
  if (!ks.length) return false;
  let changed = false;
  const putRich = (k, r, alias) => {
    const v = S.vi.get(k) || {};
    const hasOwn = !RICH_ALIAS.has(k) && (v.us || (v.ng && v.ng.length));
    if (hasOwn || (alias && (v.us || (v.ng && v.ng.length)))) return;
    if (alias) RICH_ALIAS.add(k); else RICH_ALIAS.delete(k);
    S.vi.set(k, Object.assign({}, v, r));
    changed = true;
  };
  await Promise.all(ks.map(async (k) => {
    let d = {};
    try { d = await getJSON(`data/rich-tu/${String(k).padStart(2, "0")}.json`); } catch (e) { /* offline: try again later */ return; }
    RICH_SHARDS.set(k, d);
    for (const [w, r] of Object.entries(d)) putRich(w, r, false);
    for (const [w, r] of Object.entries(d)) for (const f of formsOf(w)) if (f !== w) putRich(f, r, true);
  }));
  return changed;
}
window.ensureRich = ensureRich;
function tbclInfo(w) {
  if (!S.tbcl || !w) return null;
  return S.tbcl[w] || S.tbcl[String(w).replace(/[()]/g, "")] || null;
}
function formatDecompHTML(ch) {
  const info = hanziInfo(ch);
  const code = "U+" + ch.codePointAt(0).toString(16).toUpperCase();
  if (!info) {
    return `<strong class="text-primary font-display text-base">${esc(ch)}</strong>: Chữ Hán Phồn thể chuẩn Đài Loan (Mã <span class="font-code text-xs">${code}</span>).`;
  }
  const typeMap = { ideographic: "Hội ý", pictophonetic: "Hình thanh", pictographic: "Tượng hình" };
  const parts = [];
  if (info.r) parts.push(`Bộ thủ: <strong class="text-on-surface">${esc(info.r)}</strong>`);
  if (info.d && info.d !== "？") parts.push(`Cấu trúc: <span class="font-code text-xs bg-surface-container px-1.5 py-0.5 rounded">${esc(info.d)}</span>`);
  if (info.t) parts.push(`Loại: <strong>${esc(typeMap[info.t] || info.t)}</strong>${info.s ? ` (ý: ${esc(info.s)}` + (info.p ? `, âm: ${esc(info.p)}` : "") + ")" : ""}`);
  if (info.h) parts.push(`<span class="text-outline italic">${esc(info.h)}</span>`);
  return `<strong class="text-primary font-display text-base">${esc(ch)}</strong> (${code}) — ${parts.join(" · ")}`;
}
const _moedictCache = new Map();
async function fetchMoedictLive(w, host) {
  const box = (host && typeof host.querySelector === "function") ? host.querySelector("#moedictLiveBox") : $("#moedictLiveBox");
  if (!box || !w) return;
  try {
    let data = _moedictCache.get(w);
    if (!data) {
      const r = await fetch("https://www.moedict.tw/uni/" + encodeURIComponent(w));
      if (!r.ok) throw new Error("not found");
      data = await r.json();
      _moedictCache.set(w, data);
    }
    const h = (data.heteronyms && data.heteronyms[0]) || null;
    if (!h || !h.definitions || !h.definitions.length) {
      box.innerHTML = `<span class="text-xs text-outline">Không tìm thấy mục từ "${esc(w)}" trên Moedict.</span>`;
      return;
    }
    const defs = h.definitions.slice(0, 4).map((d, i) => `
      <div class="text-xs text-on-surface leading-relaxed">
        <span class="font-bold text-primary mr-1">${i + 1}.</span>${d.type ? `<span class="px-1.5 py-0.5 rounded bg-surface-container text-[10px] mr-1">${esc(d.type)}</span>` : ""}${esc(d.def || "")}
        ${d.example && d.example.length ? `<div class="text-on-surface-variant italic pl-4 mt-0.5">${esc(d.example[0])}</div>` : ""}
      </div>
    `).join("");
    box.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-border-subtle/50">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="font-bold text-xs text-secondary uppercase">🇹🇼 Từ điển Bộ Giáo dục Đài Loan (萌典)</span>
          ${h.bopomofo ? `<span class="px-2 py-0.5 rounded bg-jade-subtle text-secondary font-code text-xs font-bold">${esc(h.bopomofo)}</span>` : ""}
          ${h.pinyin ? `<span class="font-code text-xs text-tertiary">${esc(h.pinyin)}</span>` : ""}
        </div>
        ${h.synonyms ? `<span class="text-[11px] text-outline">Đồng nghĩa: ${esc(h.synonyms)}</span>` : ""}
      </div>
      <div class="flex flex-col gap-1.5 mt-1">${defs}</div>
    `;
  } catch (e) {
    box.innerHTML = `<span class="text-xs text-outline">Tra trực tiếp Bộ GD Đài Loan tạm offline — hãy bấm nút 萌典 phía trên để mở trang gốc.</span>`;
  }
}

// --- Word Segmenter (for ruby() and dictation) ---
function segment(zh) {
  const out = []; const chars = [...String(zh || "")]; let i = 0;
  while (i < chars.length) {
    if (!isHan(chars[i])) { out.push({ t: chars[i] }); i++; continue; }
    let hit = null;
    for (let L = Math.min(8, chars.length - i); L >= 1; L--) {
      const w = chars.slice(i, i + L).join("");
      const n = S.noteByWord.get(w);
      if (n) { hit = { t: w, n }; break; }
      if (L > 1 && S.ced && S.ced.has(w)) { hit = { t: w }; break; }
    }
    if (!hit) hit = { t: chars[i] };
    out.push(hit); i += [...hit.t].length;
  }
  return out;
}

// --- Stroke Data Loader (for HanziWriter in #hoc & #tu) ---
const strokeCache = new Map();
async function strokeData(c) {
  const k = String(c.codePointAt(0) % 64).padStart(2, "0");
  if (!strokeCache.has(k)) strokeCache.set(k, getJSON(`data/strokes/${k}.json`));
  const chunk = await strokeCache.get(k);
  if (!chunk || !chunk[c]) throw new Error("no data");
  return chunk[c];
}

// --- SRS Core Functions (SM-2 Spaced Repetition & Calibrated Levels) ---
const cardKey = (key, t) => `${key}~${t}`;
async function bumpReviewStats(now, grade, wasNew) {
  const key = dayKey(now);
  if (!S.stats) S.stats = new Map();
  const stats = await Store.incrementStats(key, { reviews: 1, newCards: Number(wasNew), again: Number(grade === 1) });
  S.stats.set(key, stats);
  if (S.session) S.session.answered = (S.session.answered || 0) + 1;
  if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
}

// 1. Grade single card via SM-2: grade 1 (Quên), 2 (Khó), 3 (Nhớ tốt), 4 (Dễ)
// ---------------- one word = one progress ----------------
// The same word can live in several places (a class deck, a topic deck, the TOCFL list), each with its own card ids,
// and old progress can sit under an id the word no longer uses (t~word~type after the word joined a deck).
// Progress belongs to the word: what is set on one copy is copied to the others, and the queue shows a word+skill once.
function kinNotes(n) {
  if (!n || n.kind !== "vocab" || (n.deck && n.deck.id === "bo-thu")) return [];
  if (!S._kin || S._kinSize !== S.notes.length) {
    S._kin = new Map(); S._kinSize = S.notes.length;
    for (const x of S.notes) {
      if (x.kind !== "vocab" || (x.deck && x.deck.id === "bo-thu")) continue;
      const a = S._kin.get(x.w); if (a) a.push(x); else S._kin.set(x.w, [x]);
    }
  }
  return (S._kin.get(n.w) || []).filter((x) => x !== n);
}
// Every skill a word may get. Điền từ (and Nói và viết) can appear only after the full explanation is loaded,
// so a level set "for the whole word" must also cover them, or they come back later as new cards.
function allSkillsOf(n) {
  if (!n || n.kind !== "vocab") return [];
  const out = ["rec", "lis", "wri", "clo"];
  if (S.abbrS && S.abbrS.has(n.w)) out.push("abr");
  return out;
}
function shareWithKin(n, entries) {
  const out = [];
  for (const [cid, st] of entries) {
    const t = cid.split("~").pop();
    for (const k of kinNotes(n)) {
      if (!typesOf(k).some(([x]) => x === t)) continue;
      const kid = cardId(k, t); if (kid === cid) continue;
      const c = Object.assign({}, st);
      S.srs.set(kid, c); if (S.cards) S.cards.set(kid, c); out.push([kid, c]);
    }
  }
  return out;
}
async function saveKin(n, entries) {
  const kin = shareWithKin(n, entries);
  if (kin.length) { try { await Store.putMany("srs", kin); } catch (e) {} }
}
// On load: give every copy of a word the newest progress found under any id of that word.
async function reconcileWordProgress() {
  if (!S.notes || !S.srs) return 0;
  const best = new Map();
  for (const [id, st] of S.srs) {
    if (!st || typeof st.state !== "string") continue;
    if (st.state === "new" && !st.reset) continue;
    const t = id.split("~").pop();
    let w = st.w; if (!w) { const n = noteFromCard(id); if (!n) continue; w = n.w; }
    const key = w + "~" + t, b = best.get(key);
    if (!b || (st.last || 0) > (b.last || 0)) best.set(key, st);
  }
  const fix = [];
  for (const n of S.notes) {
    if (n.kind !== "vocab" || (n.deck && n.deck.id === "bo-thu")) continue;
    for (const [t] of typesOf(n)) {
      const id = cardId(n, t), b = best.get(n.w + "~" + t); if (!b) continue;
      const cur = S.srs.get(id);
      if (cur === b) continue;
      if (!cur || (cur.state === "new" && !cur.reset) || (cur.last || 0) < (b.last || 0)) {
        const c = Object.assign({}, b); S.srs.set(id, c); fix.push([id, c]);
      }
    }
  }
  // A skill that appeared after the word was already well known (level 3+ on every started skill) takes the word's newest state.
  for (const n of S.notes) {
    if (n.kind !== "vocab" || (n.deck && n.deck.id === "bo-thu")) continue;
    const st = [...new Set([...typesOf(n).map(([t]) => t), ...allSkillsOf(n)])].map((t) => [t, S.srs.get(cardId(n, t))]);
    const started = st.filter(([, x]) => x && x.state !== "new");
    if (!started.length || started.length === st.length || started.some(([, x]) => cardLevel(x) < 3)) continue;
    const src = started.reduce((a, b) => ((b[1].last || 0) > (a[1].last || 0) ? b : a))[1];
    for (const [t, x] of st) {
      if (x && (x.state !== "new" || x.reset)) continue;
      const c = Object.assign({}, src); const id = cardId(n, t); S.srs.set(id, c); fix.push([id, c]);
    }
  }
  if (fix.length) { try { await Store.putMany("srs", fix); } catch (e) {} }
  return fix.length;
}

async function applyCardGrade(n, type, grade, afterSave) {
  if (!grade || grade < 1 || grade > 4) return;
  const now = Date.now();
  if (!S.srs) S.srs = new Map();
  if (!S.cards) S.cards = new Map();
  const cid = cardId(n, type);
  const prev = S.srs.get(cid);
  const wasNew = !prev || prev.state === "new";
  let s = Object.assign(typeof freshState === "function" ? freshState() : { due: now, ivl: 0, reps: 0, ease: 250, lapses: 0, state: "new" }, prev, { w: n.w });
  if (window.SRS && typeof window.SRS.schedule === "function") {
    s = window.SRS.schedule(s, grade, now);
  } else if (typeof schedule === "function") {
    s = schedule(s, grade, now);
  } else {
    if (grade === 1) {
      s.state = "learn";
      s.step = 0;
      s.due = now + 10 * 60000;
      s.lapses = (s.lapses || 0) + 1;
    } else {
      s.state = "review";
      s.ivl = grade === 2 ? Math.max(1, (s.ivl || 1) * 1.2) : (grade === 3 ? Math.max(1, (s.ivl || 1) * 2.5) : Math.max(2, (s.ivl || 1) * 3));
      s.due = now + s.ivl * 86400000;
    }
  }
  s.w = n.w;
  if (wasNew && S.session) {
    if (!S.session.newKeys) S.session.newKeys = new Set();
    S.session.newKeys.add(n.key);
  }
  if (grade === 1 && S.session && Array.isArray(S.session.queue)) {
    S.session.queue.push({ n, t: type, type });
  }
  S.srs.set(cid, s);
  S.cards.set(cid, s);
  markWordSeen(n.key, cid);
  await Store.put("srs", cid, s);
  await saveKin(n, [[cid, s]]);

  await bumpReviewStats(now, grade, wasNew);
  updateBadge();
  if (typeof afterSave === "function") afterSave();
}

// Text under a level button: when this card would come back if graded at that level.
function levelHint(prev, lvl, now) {
  if (lvl === 0) return "Đặt lại";
  const x = scheduleLevel(prev, lvl, now);
  return x.state === "review" ? fmtGap(x.ivl * DAY) : fmtGap(Math.max(MIN, x.due - now));
}
const _recentWordsMem = [];
function getRecentWords() {
  try {
    const raw = typeof sessionStorage !== "undefined" && sessionStorage.getItem("shth-recent-words");
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr;
    }
  } catch (e) {}
  return _recentWordsMem.slice();
}
function markWordSeen(wordKey, cid) {
  if (S.session) {
    if (!S.session.seenCounts) S.session.seenCounts = new Map();
    if (cid) S.session.seenCounts.set(cid, (S.session.seenCounts.get(cid) || 0) + 1);
    if (!S.session.seenWords) S.session.seenWords = new Set();
    if (wordKey) S.session.seenWords.add(wordKey);
  }
  if (wordKey) {
    const idx = _recentWordsMem.indexOf(wordKey);
    if (idx !== -1) _recentWordsMem.splice(idx, 1);
    _recentWordsMem.push(wordKey);
    while (_recentWordsMem.length > 10) _recentWordsMem.shift();
    try {
      if (typeof sessionStorage !== "undefined") sessionStorage.setItem("shth-recent-words", JSON.stringify(_recentWordsMem));
    } catch (e) {}
  }
}
async function pruneAndSyncSrs() {
  if (!S.srs || !S.notes || !S.notes.length) return;
  const toPut = [];
  const toDel = [];
  const now = Date.now();
  const tomorrow0 = dayStart(now) + DAY;
  for (const [id, s] of [...S.srs.entries()]) {
    if (!s || typeof s !== "object") { S.srs.delete(id); toDel.push(id); continue; }
    if (typeof s.state !== "string") s.state = "learn";
    const n = noteFromCard(id) || (s.w && S.noteByWord.get(s.w));
    if (!n) { S.srs.delete(id); toDel.push(id); continue; }
    const vTypes = typesOf(n).map(([k]) => k);
    const rawT = id.split("~").pop();
    const targetT = vTypes.includes(rawT) ? rawT : vTypes[0];
    const canonicalId = cardId(n, targetT);
    if (id !== canonicalId) {
      if (!S.srs.has(canonicalId) && s.state !== "new") {
        S.srs.set(canonicalId, s);
        toPut.push([canonicalId, s]);
      }
      S.srs.delete(id);
      toDel.push(id);
      continue;
    }
    // Graduate cards that were stuck in learn loop across multiple reviews without lapses
    if ((s.state === "learn" || s.state === "relearn") && (s.reps || 0) >= 2 && (s.lapses || 0) === 0) {
      s.state = "review";
      s.ivl = Math.max(1, s.ivl || 1);
      s.step = 0;
      s.due = Math.max(s.due || 0, tomorrow0);
      toPut.push([id, s]);
    }
  }
  // Sync sibling skills left in learn by older inbox sync when primary skill is already reviewed
  for (const n of S.notes) {
    const vTypes = typesOf(n).map(([k]) => k);
    const states = vTypes.map((t) => [t, cardId(n, t), S.srs.get(cardId(n, t))]);
    const rev = states.find(([, , st]) => st && st.state === "review" && (st.ivl || 0) >= 1);
    if (rev) {
      for (const [, cid, st] of states) {
        if (st && (st.state === "learn" || st.state === "relearn") && (st.lapses || 0) === 0 && (st.reps || 0) <= 1) {
          Object.assign(st, { state: "review", ivl: rev[2].ivl, step: 0, due: rev[2].due, last: rev[2].last || now });
          toPut.push([cid, st]);
        }
      }
    }
  }
  try {
    if (toPut.length) await Store.putMany("srs", toPut);
    for (const id of toDel) await Store.del("srs", id);
  } catch (e) {}
}

async function applyCardLevel(n, type, targetLvl, applyToAllOrCb, maybeCb) {
  const now = Date.now();
  targetLvl = Number(targetLvl);
  if (isNaN(targetLvl) || targetLvl < 0 || targetLvl > 5) return;
  let applyToAll = false;
  let afterSave = maybeCb;
  if (typeof applyToAllOrCb === "function") {
    afterSave = applyToAllOrCb;
  } else {
    applyToAll = !!applyToAllOrCb;
  }
  if (!S.srs) S.srs = new Map();
  if (!S.cards) S.cards = new Map();
  const validTypes = typesOf(n).map(([t]) => t);
  const targets = applyToAll ? [...new Set([...validTypes, ...allSkillsOf(n), type].filter(Boolean))] : [type];
  const wasNewWord = noteLevel(n) === 0;
  let anyWasNew = false;
  const entries = targets.map((t) => {
    const cid = cardId(n, t);
    const prev = S.srs.get(cid);
    if (!prev || prev.state === "new") anyWasNew = true;
    if (targetLvl === 0) {
      const s = typeof freshState === "function" ? freshState() : { state: "new", ivl: 0, due: now };
      s.w = n.w; s.last = now; s.reset = true;
      return [cid, s];
    }
    const s = Object.assign(scheduleLevel(prev, targetLvl, now), {
      firstSeen: (prev && (prev.firstSeen || prev.last)) || now,
      w: n.w
    });
    return [cid, s];
  });
  const entryMap = new Map(entries);
  // Also clean or update any existing S.srs keys belonging to this note so orphaned skills never trap the queue
  if (applyToAll || targetLvl >= 2) {
    for (const [k, st] of [...S.srs.entries()]) {
      if (entryMap.has(k)) continue;
      if (noteFromCard(k) === n) {
        const kt = k.split("~").pop();
        if (validTypes.includes(kt) && k === cardId(n, kt)) {
          if (applyToAll || ((st.state === "learn" || st.state === "relearn") && (st.lapses || 0) === 0 && (st.reps || 0) <= 1)) {
            const s = targetLvl === 0
              ? Object.assign(freshState(), { w: n.w, last: now, reset: true })
              : Object.assign(scheduleLevel(st, targetLvl, now), { firstSeen: st.firstSeen || st.last || now, w: n.w });
            entries.push([k, s]);
            entryMap.set(k, s);
          }
        } else {
          S.srs.delete(k);
          try { await Store.del("srs", k); } catch (e) {}
        }
      }
    }
  }
  for (const [cid, s] of entries) {
    S.srs.set(cid, s);
    S.cards.set(cid, s);
    markWordSeen(n.key, cid);
  }
  markWordSeen(n.key, cardId(n, type));
  if (entries.length === 1) {
    await Store.put("srs", entries[0][0], entries[0][1]);
  } else if (entries.length > 1) {
    await Store.putMany("srs", entries);
  }
  await saveKin(n, entries);
  if (anyWasNew && targetLvl > 0 && S.session) {
    if (!S.session.newKeys) S.session.newKeys = new Set();
    S.session.newKeys.add(n.key);
  }
  if (targetLvl > 0) {
    await bumpReviewStats(now, targetLvl === 1 ? 1 : 3, wasNewWord);
  } else if (S.session) {
    S.session.answered = (S.session.answered || 0) + 1;
  }
  updateBadge();
  if (typeof afterSave === "function") afterSave();
}

// 2. Manual Level Override (Sets word level & updates SRS interval baseline safely)
async function applyWordLevel(n, level, afterSave) {
  if (!Number.isInteger(level) || level < 0 || level > 5) return;
  const now = Date.now();
  const ivl = [0, 0, 1, 7, 21, 90][level];
  const wasNew = noteLevel(n) === 0;

  const entries = [...new Set([...typesOf(n).map(([t]) => t), ...allSkillsOf(n)])].map((type) => {
    const id = cardId(n, type);
    if (level === 0) {
      const state = freshState();
      state.w = n.w; state.last = now; state.reset = true;
      return [id, state];
    }
    const state = Object.assign(freshState(), S.srs ? S.srs.get(id) : null);
    delete state.fsrs;
    Object.assign(state, {
      state: level === 1 ? "learn" : "review",
      ivl,
      step: 0,
      due: level === 1 ? now + (typeof STEPS !== "undefined" ? STEPS[0] : 1 * MIN) : dayStart(now) + ivl * DAY,
      firstSeen: state.firstSeen || state.last || now,
      last: now,
      w: n.w
    });
    return [id, state];
  });

  if (S.srs) for (const [id, s] of entries) S.srs.set(id, s);
  if (S.cards) for (const [id, s] of entries) S.cards.set(id, s);
  await Store.putMany("srs", entries);
  await saveKin(n, entries);
  if (level > 0 && wasNew) {
    const key = dayKey(now);
    const stats = await Store.incrementStats(key, { newCards: 1 });
    if (S.stats) S.stats.set(key, stats);
  }
  if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
  updateBadge();
  if (typeof afterSave === "function") afterSave();
}

function bindLevelPicker(n, afterSave, target = document) {
  if (target && target.tagName === "SELECT") {
    target.onchange = async () => {
      const lvl = Number(target.value);
      target.disabled = true;
      try {
        await applyWordLevel(n, lvl, afterSave);
      } finally {
        target.disabled = false;
      }
    };
    return;
  }
  const root = target || document;
  const btns = root.querySelectorAll ? root.querySelectorAll("[data-word-level]") : [];
  btns.forEach((btn) => {
    btn.onclick = async () => {
      const all = root.querySelectorAll("[data-word-level]");
      all.forEach((b) => (b.disabled = true));
      const lvl = Number(btn.dataset.wordLevel);
      const st = root.querySelector ? root.querySelector("#levelStatus") : null;
      try {
        await applyWordLevel(n, lvl, afterSave);
        // show the new level on the buttons (the page is not re-rendered)
        const now = noteLevel(n);
        all.forEach((b) => {
          const L = Number(b.dataset.wordLevel), t = b.querySelector(".lvl-title");
          b.classList.toggle("is-current", L === now);
          if (t) t.textContent = (L === now ? "✓ " : "") + LEVELS[L];
        });
        const cur = root.querySelector ? root.querySelector("[data-cur-level]") : null;
        if (cur) cur.textContent = LEVELS[now];
        if (st) st.textContent = lvl === 0 ? `Đã đặt lại ${n.w} về Chưa học.` : `Đã lưu: ${n.w} ở mức ${LEVELS[lvl]}.`;
      } catch (e) {
        if (st) st.textContent = "Chưa lưu được, bạn bấm lại nhé.";
        console.warn(e);
      } finally {
        all.forEach((b) => (b.disabled = false));
      }
    };
  });
  const sel = root.querySelector ? root.querySelector("#wordLevel") : null;
  if (sel && sel.tagName === "SELECT") {
    sel.onchange = async () => {
      const lvl = Number(sel.value);
      sel.disabled = true;
      try {
        await applyWordLevel(n, lvl, afterSave);
      } finally {
        sel.disabled = false;
      }
    };
  }
}
function meaningOf(n) { const it = itemOf(n); return it.vn || it.en || ""; }

// ---------------- study queue ----------------
const deckOn = (id) => S.settings.decks[id] !== false;
const bandOn = (n) => bandsOf(n).some((b) => S.settings.bands[b]);
const inLearning = (n) => n.rich ? (deckOn(n.deck.id) || bandOn(n) || !!S.settings.extra[n.w]) : (bandOn(n) || !!S.settings.extra[n.w]);
function activeNotes() { return S.notes.filter(inLearning); }
function todayStats() { return S.stats.get(dayKey(Date.now())) || { reviews: 0, newCards: 0, again: 0 }; }
function countCompletedToday(map, now = Date.now(), validIds = null) {
  if (!map || typeof map !== "object" || Array.isArray(map)) return 0;
  const todayK = dayKey(now);
  let n = 0;
  for (const [id, ts] of Object.entries(map)) {
    if (validIds && !validIds.has(id)) continue;
    const t = Number(ts);
    if (Number.isFinite(t) && t >= 1000000000 && dayKey(t) === todayK) n++;
  }
  return n;
}
function countDailyMapToday(map, now = Date.now()) {
  if (!map || typeof map !== "object" || Array.isArray(map)) return 0;
  const v = Number(map[dayKey(now)]);
  return Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
}
function countWriteCharsToday(charStats, now = Date.now()) {
  if (!charStats || typeof charStats !== "object" || Array.isArray(charStats)) return 0;
  const todayK = dayKey(now);
  let n = 0;
  for (const st of Object.values(charStats)) {
    const t = Number(st && st.last);
    if (Number.isFinite(t) && t >= 1000000000 && dayKey(t) === todayK) n++;
  }
  return n;
}
function dailyGrammarTarget() {
  const v = Number(S.settings && S.settings.grammarPerDay);
  return Number.isFinite(v) && v >= 1 ? Math.min(20, Math.round(v)) : 2;
}
function dailyDictTarget() {
  const v = Number(S.settings && S.settings.dictPerDay);
  return Number.isFinite(v) && v >= 1 ? Math.min(10, Math.round(v)) : 1;
}
function dailyWriteTarget() {
  const v = Number(S.settings && S.settings.writePerDay);
  return Number.isFinite(v) && v >= 1 ? Math.min(50, Math.round(v)) : 5;
}
function dailyTrapsTarget() {
  const v = Number(S.settings && S.settings.trapsPerDay);
  return Number.isFinite(v) && v >= 3 ? Math.min(50, Math.round(v)) : 10;
}
function dailyListenTarget() {
  const v = Number(S.settings && S.settings.listenPerDay);
  return Number.isFinite(v) && v >= 3 ? Math.min(50, Math.round(v)) : 8;
}
function dailyExamTarget() {
  const v = Number(S.settings && S.settings.examPerDay);
  return Number.isFinite(v) && v >= 1 ? Math.min(5, Math.round(v)) : 1;
}
function parseGoalValue(el, min, max, fallback) {
  const s = String(el && el.value != null ? el.value : "").trim();
  if (!s) return fallback;
  const v = Number(s);
  return Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : fallback;
}
async function applyDailyGoals(opts = {}) {
  if (!S.settings || typeof S.settings !== "object") S.settings = {};
  const clamp = (val, min, max, fallback) => {
    const v = Number(val);
    return Number.isFinite(v) && v > 0 ? Math.max(min, Math.min(max, Math.round(v))) : fallback;
  };
  const n = clamp(opts.newPerDay, 1, 200, Math.max(1, Math.round(Number(S.settings.newPerDay) || 8)));
  const r = clamp(opts.reviewPerDay, 5, 500, Math.max(5, Math.round(Number(S.settings.reviewPerDay) || 30)));
  const g = clamp(opts.grammarPerDay, 1, 20, dailyGrammarTarget());
  const d = clamp(opts.dictPerDay, 1, 10, dailyDictTarget());
  const w = clamp(opts.writePerDay, 1, 50, dailyWriteTarget());
  const tr = clamp(opts.trapsPerDay, 3, 50, dailyTrapsTarget());
  const ls = clamp(opts.listenPerDay, 3, 50, dailyListenTarget());
  const ex = clamp(opts.examPerDay, 1, 5, dailyExamTarget());
  S.settings.newPerDay = n;
  S.settings.reviewPerDay = r;
  S.settings.grammarPerDay = g;
  S.settings.dictPerDay = d;
  S.settings.writePerDay = w;
  S.settings.trapsPerDay = tr;
  S.settings.listenPerDay = ls;
  S.settings.examPerDay = ex;
  if (typeof opts.ruby === "boolean") S.settings.ruby = opts.ruby;
  S.settings.goalsUpdatedAt = Math.max(Date.now(), (Number(S.settings.goalsUpdatedAt) || 0) + 1);
  try {
    await saveSettings();
  } catch (e) {
    console.error("Failed to save daily goals:", e);
    if (typeof showToast === "function") showToast("Không lưu được mục tiêu vào bộ nhớ trình duyệt.");
    return { ok: false, n, r, g, d, w, tr, ls, ex };
  }
  if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
  return { ok: true, n, r, g, d, w, tr, ls, ex };
}
// The word's own progress, over every copy of it (all decks) and every skill.
function wordStates(n) {
  const out = [];
  for (const x of [n, ...kinNotes(n)]) for (const t of new Set([...typesOf(x).map(([k]) => k), ...allSkillsOf(x)])) {
    const st = S.srs.get(cardId(x, t)); if (st && st.state !== "new") out.push(st);
  }
  return out;
}
// A skill card that never started, of a word the user already knows well (Thuộc lòng / Thông thạo on every started
// card): it takes the word's newest state instead of being taught again as a new card. Returns true if adopted.
const _adoptWrites = [];
function adoptKnownWord(n, t) {
  if (!n || n.kind !== "vocab" || (n.deck && n.deck.id === "bo-thu")) return false;
  const sts = wordStates(n); if (!sts.length || sts.some((x) => cardLevel(x) < 4)) return false;
  const src = sts.reduce((a, b) => ((b.last || 0) > (a.last || 0) ? b : a));
  const id = cardId(n, t), cur = S.srs.get(id); if (cur && cur.reset) return false;
  const c = Object.assign({}, src, { w: n.w }); S.srs.set(id, c); if (S.cards) S.cards.set(id, c); _adoptWrites.push([id, c]);
  return true;
}
function flushAdopted() {
  if (!_adoptWrites.length) return;
  const w = _adoptWrites.splice(0); Store.putMany("srs", w).catch(() => {});
  if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
}
function buildQueue(now) {
  const learn = [], review = [], fresh = []; const end = dayStart(now) + DAY, today0 = dayStart(now);
  const seen = new Set(), wordSkill = new Set();   // wordSkill: "word~skill" already started (in any deck)
  const wsKey = (n, t) => (n.deck && n.deck.id === "bo-thu" ? "bo-thu:" : "") + n.w + "~" + t;
  // reviews: every card with a state, whatever deck or band is switched on
  for (const [id, s] of S.srs) {
    if (!s || s.state === "new" || typeof s.state !== "string") continue;
    const n = noteFromCard(id); if (!n) continue;
    const t = id.split("~").pop();
    if (!typesOf(n).some(([k]) => k === t) || id !== cardId(n, t)) continue;
    seen.add(id);
    const wk = wsKey(n, t);
    if (wordSkill.has(wk)) continue;   // the same word+skill from another deck: show it once
    wordSkill.add(wk);
    const ref = { id, n, t, s };
    if (s.state === "learn" || s.state === "relearn") learn.push(ref); else if (s.due < end) review.push(ref);
  }
  for (const n of activeNotes()) {
    const types = typesOf(n); const first = S.srs.get(cardId(n, types[0][0]));
    types.forEach(([t], k) => {
      const id = cardId(n, t); if (seen.has(id)) return;
      const wk = wsKey(n, t); if (wordSkill.has(wk)) return;   // already started or queued under another deck
      wordSkill.add(wk);
      if (adoptKnownWord(n, t)) return;   // already known word: never re-taught as new
      if (k === 0 || (first && first.state !== "new" && (first.firstSeen || first.last) > 0 && dayStart(first.firstSeen || first.last) < today0)) fresh.push({ id, n, t, s: null });
    });
  }
  flushAdopted();
  learn.sort((a, b) => ((a.s.last || 0) - (b.s.last || 0)) || (a.s.due - b.s.due));
  review.sort((a, b) => a.s.due - b.s.due);
  // The daily limit counts new WORDS. Other skill cards of a word already started (Nghe, Viết, Điền từ)
  // open from the next day and are not limited, otherwise they would use up the quota for new words.
  const left = Math.max(0, Number(S.settings.newPerDay || 8) - todayStats().newCards);
  const sib = fresh.filter((r) => noteLevel(r.n) > 0);
  const rank = (r) => S.lessonRank.has(r.n.w) ? S.lessonRank.get(r.n.w) : 1e6;
  const first = fresh.filter((r) => noteLevel(r.n) === 0).map((r, i) => [r, i]).sort((a, b) => (rank(a[0]) - rank(b[0])) || (a[1] - b[1])).map((x) => x[0]);
  return { learn, review, fresh: sib.concat(first.slice(0, left)), freshTotal: fresh.length };
}
function noteFromCard(id) {
  const parts = id.split("~"); parts.pop();
  if (parts[0] === "t") {
    const w = parts.slice(1).join("~");
    return S.noteByKey.get(`t~${w}`) || S.noteByWord.get(w);
  }
  return S.noteByKey.get(parts.join("~"));
}
// Single canonical nextCard() is defined below after folderNotes()
function todayCounts() {
  const now = Date.now(); const q = buildQueue(now);
  const due = q.review.length + q.learn.filter((r) => r.s.due < dayStart(now) + DAY).length;
  return { q, due, fresh: q.fresh.length, total: due + q.fresh.length };
}

function computeReviewForecast(now = Date.now(), numDays = 7) {
  const safeDays = Math.max(1, Math.floor(Number(numDays) || 7));
  const wdNames = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
  const today0 = dayStart(now);
  const todayDate = new Date(today0);
  const dayStarts = Array.from({ length: safeDays + 1 }, (_, i) => {
    const d = new Date(todayDate);
    d.setDate(d.getDate() + i);
    return dayStart(d.getTime());
  });
  const days = Array.from({ length: safeDays }, (_, i) => {
    const d = new Date(todayDate);
    d.setDate(d.getDate() + i);
    const wd = wdNames[d.getDay()];
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    return {
      idx: i,
      date: dd,
      month: mm,
      wd,
      shortLabel: i === 0 ? "Nay" : (i === 1 ? "Mai" : wd),
      label: i === 0 ? `Hôm nay (${wd}, ${dd}/${mm})` : (i === 1 ? `Ngày mai (${wd}, ${dd}/${mm})` : `${wd}, ngày ${dd}/${mm}`),
      isToday: i === 0,
      cards: 0,
      overdue: 0,
      wordSet: new Set()
    };
  });

  if (S.srs) {
    const wordSkill = new Set();
    const wsKey = (n, t) => (n.deck && n.deck.id === "bo-thu" ? "bo-thu:" : "") + n.w + "~" + t;
    for (const [id, s] of S.srs) {
      if (!s || s.state === "new" || typeof s.state !== "string") continue;
      if (s.due == null) continue;
      const due = Number(s.due);
      if (!Number.isFinite(due)) continue;
      const n = noteFromCard(id); if (!n) continue;
      const t = id.split("~").pop();
      if (!typesOf(n).some(([k]) => k === t) || id !== cardId(n, t)) continue;
      const wk = wsKey(n, t);
      if (wordSkill.has(wk)) continue;
      wordSkill.add(wk);
      if (due < dayStarts[1]) {
        days[0].cards++;
        if (due < dayStarts[0]) days[0].overdue++;
        if (n.w) days[0].wordSet.add(n.w);
      } else if (due < dayStarts[safeDays]) {
        for (let k = 1; k < safeDays; k++) {
          if (due >= dayStarts[k] && due < dayStarts[k + 1]) {
            days[k].cards++;
            if (n.w) days[k].wordSet.add(n.w);
            break;
          }
        }
      }
    }
  }

  const outDays = days.map((d) => ({
    idx: d.idx,
    date: d.date,
    month: d.month,
    wd: d.wd,
    shortLabel: d.shortLabel,
    label: d.label,
    isToday: d.isToday,
    cards: d.cards,
    overdue: d.overdue,
    words: d.wordSet.size
  }));
  const totalCards = outDays.reduce((acc, d) => acc + d.cards, 0);
  const totalWords = outDays.reduce((acc, d) => acc + d.words, 0);
  const peak = outDays.reduce((best, d) => (d.cards > best.cards ? d : best), outDays[0]);
  const peakTies = peak.cards > 0 ? outDays.filter((d) => d.cards === peak.cards).length : 0;
  return {
    days: outDays,
    totalCards,
    totalWords,
    avgCards: Math.round(totalCards / safeDays),
    peak,
    peakTies
  };
}

// ---------------- card rendering ----------------
function frontHTML(r) {
  const n = r.n, it = itemOf(n);
  if (n.kind === "grammar") {
    if (r.t === "rec") return `<div class="front"><div class="big gram">${esc(it.w)}</div><div class="task">Mẫu này nghĩa là gì? Thử đặt một câu với nó.</div></div>`;
    if (r.t === "bui") return `<div class="front"><div class="prompt">${esc(it.e1v)}</div><div class="task">Nói câu này bằng tiếng Trung, dùng mẫu <span class="han">${esc(it.w)}</span></div></div>`;
    return `<div class="front"><div class="cz">${esc(it.cz)}</div><div class="task">${esc(it.e2v)}<br>Điền phần còn thiếu</div></div>`;
  }
  if (r.t === "rec") {
    const ex = it.e1 || it.e2;
    return `<div class="front">
      <div class="big" lang="zh-Hant">${esc(it.w)}</div>
      ${ex ? `<div class="front-sentence han">${esc(ex)}</div>` : ""}
      <div class="front-audio-btn">${sp(ex || it.w, ex ? "▶ Nghe câu" : "▶ Nghe phát âm")}</div>
      <div class="task">🎧 Nghe audio → 📖 Đọc chữ → 💡 Hiểu nghĩa</div>
    </div>`;
  }
  if (r.t === "lis") return `<div class="front"><div class="emoji" aria-hidden="true">🎧</div><div class="prompt">Nghe và đoán nghĩa</div>
    <div class="actions center">${sp(it.w, "nghe từ")}${it.e1 ? sp(it.e1, "nghe câu") : ""}</div><div class="task">Nói nghĩa của từ${it.e1 ? " và của câu ví dụ" : ""}</div></div>`;
  if (r.t === "wri") return `<div class="front">${it.img ? `<div class="emoji" aria-hidden="true">${esc(it.img)}</div>` : ""}<div class="prompt">${esc(it.vn || it.en)}</div>
    <div class="task">${it.vn && it.en ? esc(it.en) + " · " : ""}${esc(it.pos || "")}<br>Nói to rồi viết từ này ra giấy</div></div>`;
  if (r.t === "abr") return `<div class="front"><div class="big">${esc(it.w)}</div><div class="task">Đây là cách nói tắt. Dạng đầy đủ là gì? Nghĩa là gì?</div></div>`;
  const cz = it.e2.split(it.w).join("＿".repeat([...it.w].length));
  return `<div class="front"><div class="cz">${esc(cz)}</div><div class="task">${esc(it.e2v || "")}<br>Điền từ còn thiếu</div></div>`;
}
// Pinyin over every Chinese word in mixed text (answers, notes, details). Not used on the question side of a card.
const TONE_MARK = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/;
function pyOf(w) {
  const n = S.noteByWord.get(w); if (n) return itemOf(n).py || "";
  const e = cedFirst(w); return e ? e[0][0].replace(/\s+/g, "").toLowerCase() : "";
}
function ruby(text) {
  const s = String(text ?? "");
  if (!S.settings.ruby) return esc(s);
  let out = "", last = 0; const re = /[㐀-鿿豈-﫿]+/g; let m;
  while ((m = re.exec(s))) {
    out += esc(s.slice(last, m.index));
    const run = m[0]; const next = (s.slice(m.index + run.length).match(/^\s*([^\s,，;；:：()（）·]+)/) || ["", ""])[1];
    if (TONE_MARK.test(next)) out += esc(run); // pinyin is already written right after it
    else out += segment(run).map((k) => { const p = pyOf(k.t); return p ? `<ruby>${esc(k.t)}<rt>${esc(p)}</rt></ruby>` : esc(k.t); }).join("");
    last = m.index + run.length;
  }
  return out + esc(s.slice(last));
}
// ---------------- rich word data: full explanation, situation lessons ----------------
// data/rich/<band>.json is built by tools/build_rich.py from the lesson source folder (du-lieu-tu-vung).
S.lessons = new Map(); S.lessonOf = new Map(); S.lessonRank = new Map(); S.richTopics = {};
function addRich(part) {
  Object.assign(S.richTopics, part.topics || {});
  for (const L of part.lessons || []) {
    S.lessons.set(L.id, L);
    for (const w of L.words) if (!S.lessonOf.has(w)) { S.lessonOf.set(w, L.id); S.lessonRank.set(w, S.lessonRank.size); }
  }
  for (const [w, r] of Object.entries(part.words || {})) S.vi.set(w, Object.assign({}, S.vi.get(w) || {}, r));
}
// Sentences from the user's private test packs (only on this device): exam questions and dictation packs.
let EXAM_SENTS = null;
async function buildExamIndex() {
  const out = [];
  const add = (text, src) => String(text || "").replace(/[男女][：:]/g, "\n").split(/(?<=[。！？!?])|\n/).forEach((x) => { x = x.trim(); if (x.length >= 4 && /[㐀-鿿]/.test(x)) out.push({ zh: x, src }); });
  try {
    for (const t of await getMockTests()) for (const q of t.questions || []) {
      const src = `${t.title} · câu ${q.id}`;
      add(q.dialogue || q.audio, src); add(q.zh, src); add(q.passage, src); add(q.q, src);
    }
  } catch (e) {}
  for (const pk of S.packs || []) for (const x of pk.sentences || []) add(x.zh, pk.name || "Bộ câu riêng");
  const seen = new Set(); EXAM_SENTS = out.filter((x) => !seen.has(x.zh) && seen.add(x.zh));
  return EXAM_SENTS;
}
function examHitsHTML(w) {
  if (!EXAM_SENTS) { buildExamIndex(); return ""; }
  const fs = [...new Set(w.split("/").flatMap((f) => [f.replace(/[()]/g, ""), f.replace(/\([^)]*\)/g, "")]))].filter(Boolean);
  const hits = EXAM_SENTS.filter((x) => fs.some((f) => x.zh.includes(f))).slice(0, 4);
  if (!hits.length) return "";
  return `<details class="rich-box rich-exam"><summary>Gặp trong đề thi của bạn (${hits.length}) <small>chỉ hiện trên máy này</small></summary>
    ${hits.map((h) => `<div class="rich-ex"><div class="zh" lang="zh-Hant">${ruby(h.zh)} ${sp(h.zh)}</div><div class="src">${esc(h.src)}</div></div>`).join("")}</details>`;
}
function lessonHTML(w, open) {
  const L = S.lessons.get(S.lessonOf.get(w)); if (!L) return "";
  const t = S.richTopics[L.chu_de] || {};
  const dv = L.doan_van;
  const q = dv && dv.cau_hoi;
  return `<details class="rich-box rich-lesson" ${open ? "open" : ""}><summary>Bài tình huống: ${esc(L.ten)} <small>${esc(L.band)} · ${esc(t.vn || "")} · ${L.words.length} từ</small></summary>
    ${L.tinh_huong ? `<p class="rich-scene">${esc(L.tinh_huong)}</p>` : ""}
    <div class="rich-dlg">${L.hoi_thoai.map((x) => `<div class="rich-line"><b>${esc(x.s)}</b><div><div class="zh" lang="zh-Hant">${esc(x.zh)} ${sp(x.zh)}</div><div class="py">${esc(x.py)}</div><div class="vn">${esc(x.vn)}</div></div></div>`).join("")}</div>
    ${dv ? `<div class="rich-read"><b>Đoạn đọc kiểu đề thi</b><div class="zh" lang="zh-Hant">${ruby(dv.zh)} ${sp(dv.zh)}</div><details><summary>Pinyin và nghĩa</summary><div class="py">${esc(dv.py)}</div><div class="vn">${esc(dv.vn)}</div></details>
      ${q ? `<div class="rich-quiz" data-ans="${q.ans}"><div class="zh" lang="zh-Hant">${ruby(q.q)}</div>${q.opts.map((o, i) => `<button type="button" class="rich-opt" data-i="${i}">${"ABCD"[i]}. ${ruby(o)}</button>`).join("")}<div class="rich-res" role="status"></div></div>` : ""}</div>` : ""}
    <div class="rich-words">Từ trong bài: ${L.words.map((x) => `<a href="#tu/${encodeURIComponent(x)}" class="${x === w ? "cur" : ""}" lang="zh-Hant">${esc(x)}</a>`).join(" ")}</div>
  </details>`;
}
function richDetailHTML(it, opts = {}) {
  // hand-made deck items keep their own text; situation sentences and senses come from data/rich when they have none
  const extra = S.vi.get(it.w) || {};
  it = Object.assign({}, it, { vd: it.vd || extra.vd, ng: it.ng || extra.ng });
  const w = it.w; const parts = [];
  if (it.ng && it.ng.length) parts.push(`<div class="rich-sec rich-senses"><h4>Giải nghĩa đầy đủ</h4><ol>${it.ng.map((x) => `<li>${ruby(x)}</li>`).join("")}</ol></div>`);
  if (it.vd && it.vd.length) parts.push(`<div class="rich-sec rich-vd"><h4>Câu theo tình huống</h4>${it.vd.map((v) => `<div class="rich-ex">${v.t ? `<span class="rich-tag">${esc(v.t)}</span>` : ""}<div class="zh" lang="zh-Hant">${esc(v.zh)} ${sp(v.zh)}</div><div class="py">${esc(v.py || "")}</div><div class="vn">${esc(v.vn)}</div></div>`).join("")}</div>`);
  const rows = [["Cách dùng", it.us, "us"], ["Cụm hay gặp", it.co, "co"], ["Đồng nghĩa, gần nghĩa", it.sy, "sy"], ["Trái nghĩa", it.an, "an"], ["Dễ nhầm với", it.cf, "cf"], ["Lượng từ", it.lt, "lt"]].filter(([, v]) => v);
  if (rows.length) parts.push(`<div class="rich-sec"><dl class="rich-kv">${rows.map(([k, v, c]) => `<div class="kv-${c}"><dt>${k}</dt><dd>${ruby(v)}</dd></div>`).join("")}</dl></div>`);
  if (it.mk) parts.push(`<div class="rich-note rich-warn"><b>Lỗi hay gặp</b> ${ruby(it.mk)}</div>`);
  if (it.tw) parts.push(`<div class="rich-note rich-tw"><b>Người Đài nói thế nào</b> ${ruby(it.tw)}</div>`);
  if (it.mh || it.mi) parts.push(`<div class="rich-note rich-tip"><b>Mẹo nhớ</b> ${ruby(it.mh || it.mi)}</div>`);
  const lesson = lessonHTML(w, opts.lessonOpen);
  const exam = examHitsHTML(w);
  if (!parts.length && !lesson && !exam) return "";
  return `<section class="rich" aria-label="Giải thích đầy đủ">${parts.join("")}${lesson}${exam}</section>`;
}
// answer the mini reading question inside a lesson
document.addEventListener("click", (e) => {
  const b = e.target.closest(".rich-opt"); if (!b) return;
  const box = b.closest(".rich-quiz"); const ok = Number(b.dataset.i) === Number(box.dataset.ans);
  box.querySelectorAll(".rich-opt").forEach((x) => x.classList.toggle("right", Number(x.dataset.i) === Number(box.dataset.ans) && ok));
  b.classList.add(ok ? "right" : "wrong");
  box.querySelector(".rich-res").textContent = ok ? "Đúng rồi!" : "Chưa đúng, đọc lại đoạn văn rồi thử lần nữa.";
});
function kv(rows) {
  return rows.map(([label, value], i) => value ? `<div class="detail-tone-${i}"><span class="k">${esc(label)}</span><span class="mix">${ruby(value)}</span></div>` : "").join("");
}
function abbrHTML(w) {
  const a = S.abbrS.get(w), f = S.abbrF.get(w); let h = "";
  if (a) h += `<div class="abbr"><b>Nói tắt của</b> <a class="han" href="#tu/${encodeURIComponent(a.f)}"><ruby>${esc(a.f)}<rt>${esc(a.pyf)}</rt></ruby></a>
    <div class="sub">Nguồn: <a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.src === "cedict" ? "CC-CEDICT" : "教育部《重編國語辭典修訂本》(萌典)")}</a> — <span class="han">${esc(a.note.replace(/^[^：:]+[：:]\s*/, ""))}</span></div></div>`;
  if (f) h += `<div class="abbr"><b>Thường nói tắt là</b> <a class="han" href="#tu/${encodeURIComponent(f.s)}"><ruby>${esc(f.s)}<rt>${esc(f.pys)}</rt></ruby></a>
    <div class="sub">Nguồn: <a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.src === "cedict" ? "CC-CEDICT" : "教育部《重編國語辭典修訂本》(萌典)")}</a></div></div>`;
  return h;
}
// Split view on wide screens: head (word, reading, meaning) and body (mnemonics, examples, details).
function detailParts(n, opts = {}) {
  const html = detailHTML(n, opts);
  const i = html.indexOf("<!--body-->"); const j = html.lastIndexOf("</div>");
  return { head: html.slice(0, i).replace('<div class="ans">', ""), body: html.slice(i + 11, j) };
}
function detailHTML(n, opts = {}) {
  const it = itemOf(n);
  if (n.kind === "grammar") {
    return `<div class="ans">
      <div class="head"><div class="w gram">${esc(it.w)}</div><div class="py">${esc(it.py)}</div><div class="vn">${esc(it.vn)}</div><div class="sub">${esc(it.en)}</div>
        ${opts.answer ? `<div class="pill lv-3" style="margin-top:6px">${esc(it.ans)}</div>` : ""}</div><!--body-->
      <div class="tip"><b>Cấu trúc</b><span class="mix">${ruby(it.st)}</span></div>
      ${[1, 2, 3].map((k) => it["e" + k] ? `<div class="ex"><div class="zh">${esc(it["e" + k])} ${sp(it["e" + k])}</div><div class="exs">${esc(it["e" + k + "p"])}<br>${esc(it["e" + k + "v"])}</div></div>` : "").join("")}
      ${it.tw ? `<div class="tw"><b>Người Đài nói thế nào</b><span class="mix">${ruby(it.tw)}</span></div>` : ""}
      <div class="miss"><b>Lỗi hay gặp:</b> ${ruby(it.mk)}</div>
      <details class="more" open><summary>Xem thêm</summary><div class="kv">${kv([["Cách dùng", it.us], ["So sánh với mẫu gần giống", it.cmp], ["Nguồn", it.src]])}</div></details></div>`;
  }
  const metadata = [["Từ loại", it.pos], ["Hán Việt", it.hv], ["Cấp TOCFL", bandsOf(n).join(" · ") || "Ngoài bảng TOCFL"]];
  return `<div class="ans">
    <div class="head">${it.img ? `<div class="emoji-s" aria-hidden="true">${esc(it.img)}</div>` : ""}<div class="w" lang="zh-Hant">${esc(it.w)}</div>
      <div class="py">${esc(it.py)} ${sp(it.w)}</div>
      <dl class="word-meta">${metadata.map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(value || "—")}</dd></div>`).join("")}</dl>
      <dl class="word-meanings"><div><dt>Nghĩa tiếng Việt</dt><dd>${esc(it.vn || "Chưa có nghĩa tiếng Việt")}</dd></div>
      <div><dt>Nghĩa tiếng Anh</dt><dd lang="en">${esc(it.en || "—")}</dd></div></dl></div><!--body-->
    ${abbrHTML(it.w)}
    ${it.mi || it.mh || it.ms ? `<div class="tip"><b>Mẹo nhớ</b>${it.mi ? `<div><b>Hình:</b> ${ruby(it.mi)}</div>` : ""}${it.mh ? `<div><b>Hán Việt:</b> ${ruby(it.mh)}</div>` : ""}${it.ms ? `<div><b>Chuyện:</b> ${ruby(it.ms)}</div>` : ""}</div>` : ""}
    ${it.e1 ? `<div class="ex"><div class="zh">${esc(it.e1)} ${sp(it.e1)}</div><div class="exs">${esc(it.e1p || "")}<br>${esc(it.e1v || "")}</div></div>` : ""}
    ${it.e2 ? `<div class="ex"><div class="zh">${esc(it.e2)} ${sp(it.e2)}</div><div class="exs">${esc(it.e2p || "")}<br>${esc(it.e2v || "")}</div></div>` : ""}
    ${it.tw ? `<div class="tw"><b>Người Đài nói thế nào</b><span class="mix">${ruby(it.tw)}</span></div>` : ""}
    ${it.mk ? `<div class="miss"><b>Lỗi hay gặp:</b> ${ruby(it.mk)}</div>` : ""}
    ${(it.us || it.co || it.sy || it.an || it.cf || it.pa || it.fa || it.lt) ? `<details class="more" open><summary>Xem thêm</summary><div class="kv">${kv([["Lượng từ", it.lt], ["Cách dùng", it.us], ["Cụm hay gặp", it.co], ["Đồng nghĩa, gần nghĩa", it.sy], ["Trái nghĩa", it.an], ["Dễ nhầm với", it.cf], ["Cấu tạo chữ", it.pa], ["Họ từ", it.fa], ["Nguồn", it.src]])}</div></details>` : ""}
    ${opts.link !== false && n.kind === "vocab" ? `<a class="link" href="#tu/${encodeURIComponent(it.w)}">Mở trong từ điển: nét viết, chữ cấu thành →</a>` : ""}
  </div>`;
}

// ---------------- views ----------------
const VIEWS = {};
function setView(html) { $("#view").innerHTML = html; }
async function handleSyncSetup(rawHash) {
  const queryStr = rawHash.includes("?") ? rawHash.slice(rawHash.indexOf("?") + 1) : "";
  const params = new URLSearchParams(queryStr);
  const token = params.get("t");
  const gistId = params.get("g");
  if (token && gistId) {
    history.replaceState(null, "", location.pathname + "#cai-dat");
    setView(`<section class="view"><div class="panel center"><h2 class="h2">Đang kết nối đồng bộ...</h2><p class="lead">Đang nối máy này vào cùng tiến độ học với các máy khác...</p><div class="sync-spin" style="font-size: 32px; margin: 16px 0;">🔄</div></div></section>`);
    try {
      await Sync.connectWithToken(token, gistId);
      alert("🎉 Kết nối đồng bộ thành công!\n\nMáy này đã vào chung tiến độ học với các máy khác. Từ bây giờ mỗi khi bạn học, dữ liệu sẽ tự động đồng bộ 2 chiều.");
      route();
    } catch (err) {
      alert("Lỗi khi kết nối đồng bộ: " + err.message);
      route();
    }
  } else {
    location.hash = "#cai-dat";
  }
}
function route(opts) {
  const preserveScroll = Boolean(opts && opts.preserveScroll === true);
  const rawHash = location.hash.slice(1);
  if (rawHash.startsWith("sync-setup")) {
    handleSyncSetup(rawHash);
    return;
  }
  let h = rawHash || "trang-chu";
  try { h = decodeURIComponent(h); } catch (e) {}
  if (h === "tra-tu") h = "tu-dien";
  if (h === "tu-vung") h = "thu-muc";
  else if (h.startsWith("tu-vung/")) h = "thu-muc/" + h.slice("tu-vung/".length);
  if (h === "chep-chinh-ta") h = "chinh-ta";
  else if (h.startsWith("chep-chinh-ta/")) h = "chinh-ta/" + h.slice("chep-chinh-ta/".length);
  const [name, ...rest] = h.split("/"); const arg = rest.join("/");
  // Stop any lingering audio / dialogue queue / exam timer / goal auto-save timers / keydown listener when changing routes
  window.onkeydown = null;
  window._dialoguePlayId = (window._dialoguePlayId || 0) + 1;
  if (window._dialogueTimer) { clearTimeout(window._dialogueTimer); window._dialogueTimer = null; }
  if (window._goalInputTimer) { clearTimeout(window._goalInputTimer); window._goalInputTimer = null; }
  if (window._goalRerenderTimer) { clearTimeout(window._goalRerenderTimer); window._goalRerenderTimer = null; }
  if (window._matchTimer) { clearTimeout(window._matchTimer); window._matchTimer = null; }
  if (window._matchClock) { clearInterval(window._matchClock); window._matchClock = null; }
  window._matchSeq = (window._matchSeq || 0) + 1;
  window._shadowSyncUI = null;
  if (typeof window.stopShadowingSession === "function") window.stopShadowingSession({ keepBlob: false, silentSync: true });
  if (window._readTimer) { clearInterval(window._readTimer); window._readTimer = null; }
  window._readAudioSeq = (window._readAudioSeq || 0) + 1;
  window._stopReadAudio = null;
  if (window._speakReflexTimer) { clearInterval(window._speakReflexTimer); window._speakReflexTimer = null; }
  window._speakSeq = (window._speakSeq || 0) + 1;
  if (typeof window._flushSpeakSwapSave === "function") { try { window._flushSpeakSwapSave(); } catch (e) {} }
  window._flushSpeakSwapSave = null;
  if (typeof window._stopSpeakMic === "function") { try { window._stopSpeakMic({ silent: true, clearUrl: true }); } catch (e) {} }
  window._stopSpeakMic = null;
  window._stopSpeakPlayback = null;
  if (typeof window._flushWriteDraftSave === "function") { try { window._flushWriteDraftSave(); } catch (e) {} }
  window._flushWriteDraftSave = null;
  window._writeRenderSeq = (window._writeRenderSeq || 0) + 1;
  window._writeCharSeq = (window._writeCharSeq || 0) + 1;
  if (typeof window._stopListenPlayback === "function") { try { window._stopListenPlayback(); } catch (e) {} }
  window._stopListenPlayback = null;
  window._trapsRenderSeq = (window._trapsRenderSeq || 0) + 1;
  window._listenRenderSeq = (window._listenRenderSeq || 0) + 1;
  if (name !== "thi-thu") {
    if (typeof stopExamAudio === "function") stopExamAudio();
    if (window._tocflTimerInterval) { clearInterval(window._tocflTimerInterval); window._tocflTimerInterval = null; }
  } else if ("speechSynthesis" in window) {
    try { window.speechSynthesis.cancel(); } catch (e) {}
  }
  document.querySelectorAll("[data-view]").forEach((a) => {
    const inDrawer = Boolean(a.closest && a.closest("#mobileMenu"));
    if (a.dataset.view === name || 
       ((name === "tu" || name === "nhap") && a.dataset.view === "tu-dien") ||
       (name === "muc-nho" && a.dataset.view === "trang-chu") ||
       ((name === "thu-muc" || name === "hoc" || name === "loc-nhanh") && a.dataset.view === "thu-muc") ||
       (name === "ngu-phap" && a.dataset.view === "ngu-phap") ||
       (!inDrawer && name === "luyen-nghe" && a.dataset.view === "chinh-ta") ||
       (!inDrawer && name === "luyen-bay" && arg === "ngu-phap" && a.dataset.view === "ngu-phap")) {
      a.setAttribute("aria-current", "page");
    } else {
      a.removeAttribute("aria-current");
    }
  });
  const fn = VIEWS[name] || VIEWS["trang-chu"];
  if (name !== "hoc") { S.session = null; S.matchSession = null; }
  const savedScrollY = preserveScroll ? window.scrollY : 0;
  const ret = fn(arg);
  if (preserveScroll) {
    Promise.resolve(ret).then(() => window.scrollTo(0, savedScrollY)).catch(() => {});
  } else {
    window.scrollTo(0, 0);
  }
  updateBadge();
}
addEventListener("hashchange", route);
function updateBadge() {
  if (!S.ready) return;
  const c = todayCounts().total;
  const b = $("#tabBadge");
  if (b) { b.hidden = !c; b.classList.toggle("hidden", !c); b.textContent = c; }
  const mb = document.querySelector(".tab-badge-mob");
  if (mb) { mb.classList.toggle("hidden", !c); }
}

function studySummary(stats, now) {
  const today = dayKey(now);
  const active = [...stats].filter(([key, value]) => key <= today && value.reviews > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  let previous = -Infinity, run = 0, longest = 0, answers = 0;
  for (const [key, value] of active) {
    const ordinal = Date.parse(key) / DAY;
    run = ordinal === previous + 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = ordinal;
    answers += value.reviews;
  }
  const current = Date.parse(today) / DAY - previous <= 1 ? run : 0;
  return { current, longest, activeDays: active.length, answers };
}

function dailyDashboard(c, days) {
  const st = todayStats();
  const summary = studySummary(S.stats, Date.now());
  const metrics = [["Chuỗi hiện tại", summary.current, "ngày"], ["Chuỗi dài nhất", summary.longest, "ngày"],
    ["Tổng ngày học", summary.activeDays, "ngày"], ["Tổng lượt trả lời", summary.answers, "lượt"]];

  const targetNew = Math.max(1, Number(S.settings.newPerDay || 8));
  const targetRev = Math.max(1, Number(S.settings.reviewPerDay || 50));

  // Task 1: Giữ chuỗi ngày học
  const task1Done = st.reviews > 0;
  const task1Pct = task1Done ? 100 : 0;

  // Task 2: Ôn thẻ mỗi ngày
  const reviewedToday = Math.max(0, st.reviews - st.newCards);
  const task2Pct = Math.min(100, Math.round((reviewedToday / targetRev) * 100));
  const task2Done = reviewedToday >= targetRev || (c.due === 0 && reviewedToday > 0);
  let task2Sub = "";
  if (task2Done) {
    task2Sub = reviewedToday >= targetRev
      ? `✓ Đã hoàn thành mục tiêu ôn tập hôm nay (${fmt(reviewedToday)}/${fmt(targetRev)} thẻ)!`
      : `✓ Đã ôn hết thẻ đến hạn trong lịch hôm nay (${fmt(reviewedToday)} thẻ)!`;
  } else if (c.due > 0) {
    task2Sub = `Còn ${fmt(c.due)} thẻ trong lịch hôm nay · Mục tiêu: ${fmt(targetRev)} thẻ`;
  } else {
    task2Sub = `Không còn thẻ đến hạn hôm nay · Đã ôn ${fmt(reviewedToday)}/${fmt(targetRev)} thẻ`;
  }
  const task2Remaining = reviewedToday >= targetRev
    ? `✓ Đạt ${fmt(reviewedToday)} thẻ`
    : `Còn thiếu ${fmt(targetRev - reviewedToday)} thẻ ôn`;

  // Task 3: Học thẻ mới
  const task3Pct = Math.min(100, Math.round((st.newCards / targetNew) * 100));
  const task3Done = st.newCards >= targetNew || (c.fresh === 0 && st.newCards > 0);
  let task3Sub = "";
  if (st.newCards >= targetNew) {
    task3Sub = `✓ Đã hoàn thành chỉ tiêu thẻ mới hôm nay (${fmt(st.newCards)}/${fmt(targetNew)} thẻ)!`;
  } else if (c.fresh > 0) {
    task3Sub = `Còn ${fmt(c.fresh)} thẻ mới chờ trong lịch hôm nay · Mục tiêu: ${fmt(targetNew)} thẻ`;
  } else if (st.newCards === 0 && c.fresh === 0) {
    task3Sub = `Hôm nay không có thẻ mới trong lịch (hãy bật thêm band trong Thư mục)`;
  } else {
    task3Sub = `Đã học hết thẻ mới hôm nay · ${fmt(st.newCards)}/${fmt(targetNew)} thẻ`;
  }
  const task3Remaining = st.newCards >= targetNew
    ? `✓ Đạt ${fmt(st.newCards)} thẻ`
    : `Còn thiếu ${fmt(targetNew - st.newCards)} thẻ mới`;

  const completedCount = (task1Done ? 1 : 0) + (task2Done ? 1 : 0) + (task3Done ? 1 : 0);
  const overallPct = Math.round((task1Pct + task2Pct + task3Pct) / 3);

  return `<section class="panel daily-panel">
    <div class="daily-head">
      <div class="daily-title-group">
        <h2 class="h2">Lộ trình hôm nay</h2>
        <span class="daily-badge-pct ${completedCount === 3 ? "done" : ""}">${completedCount}/3 nhiệm vụ (${overallPct}%)</span>
      </div>
      <button type="button" class="btn-goal-settings" id="btnToggleGoalEdit" title="Tự đặt mục tiêu thẻ mới và thẻ ôn mỗi ngày">
        ⚙️ Đặt mục tiêu
      </button>
    </div>

    <!-- Overall Progress Bar -->
    <div class="daily-overall-bar" title="Tiến độ lộ trình tổng thể: ${overallPct}%">
      <div class="daily-overall-fill" style="width:${overallPct}%"></div>
    </div>

    <!-- Goal Setting Box (collapsible) -->
    <div id="goalEditBox" class="goal-edit-box" style="display:none;">
      <div class="goal-edit-title"><b>🎯 Thiết lập mục tiêu hàng ngày của bạn</b></div>
      <div class="goal-inputs-grid">
        <div class="goal-field">
          <label for="goalNewCards">Thẻ mới mỗi ngày:</label>
          <div class="goal-input-stepper">
            <button type="button" class="btn-stepper" data-step="new" data-delta="-5">−</button>
            <input type="number" id="goalNewCards" min="5" max="100" step="5" value="${targetNew}">
            <button type="button" class="btn-stepper" data-step="new" data-delta="5">+</button>
          </div>
          <small class="sub">Số từ mới bắt đầu học mỗi ngày</small>
        </div>

        <div class="goal-field">
          <label for="goalReviewCards">Thẻ ôn tập mỗi ngày:</label>
          <div class="goal-input-stepper">
            <button type="button" class="btn-stepper" data-step="rev" data-delta="-10">−</button>
            <input type="number" id="goalReviewCards" min="10" max="300" step="10" value="${targetRev}">
            <button type="button" class="btn-stepper" data-step="rev" data-delta="10">+</button>
          </div>
          <small class="sub">Số lượt ôn lại các thẻ đã học mỗi ngày</small>
        </div>
      </div>

      <div class="goal-presets">
        <span>Gợi ý nhanh:</span>
        <button type="button" class="btn-preset" data-new="10" data-rev="30">Nhẹ nhàng (10 mới / 30 ôn)</button>
        <button type="button" class="btn-preset" data-new="20" data-rev="50">Tiêu chuẩn (20 mới / 50 ôn)</button>
        <button type="button" class="btn-preset" data-new="30" data-rev="100">Bứt phá (30 mới / 100 ôn)</button>
      </div>

      <div class="goal-edit-actions">
        <button type="button" class="primary btn-sm" id="btnSaveGoal">Lưu mục tiêu</button>
        <button type="button" class="btn-sm link" id="btnCancelGoal">Đóng</button>
        <span id="goalSaveMsg" class="msg-inline"></span>
      </div>
    </div>

    <!-- 3 Task Cards with Progress Bars -->
    <div class="daily-tasks-list">
      <!-- Task 1: Chuỗi ngày học -->
      <div class="task-card ${task1Done ? "is-done" : ""}">
        <div class="task-card-header">
          <div class="task-info">
            <div class="task-name">
              <span class="task-icon">🔥</span>
              <b>Giữ chuỗi ngày học</b>
            </div>
            <div class="task-sub">${task1Done ? "✓ Đã trả lời thẻ hôm nay, chuỗi được giữ vững!" : "Trả lời ít nhất 1 thẻ trong mục Học để không đứt chuỗi"}</div>
          </div>
          <div class="task-stat">
            <span class="task-fraction">${task1Done ? "1 / 1" : "0 / 1"}</span>
            ${task1Done ? '<span class="task-check-badge">✓ Xong</span>' : '<a class="task-action-btn" href="#hoc">Học ngay</a>'}
          </div>
        </div>
        <div class="task-prog-bar">
          <div class="task-prog-fill fill-streak" style="width:${task1Pct}%"></div>
        </div>
      </div>

      <!-- Task 2: Ôn thẻ mỗi ngày -->
      <div class="task-card ${task2Done ? "is-done" : ""}">
        <div class="task-card-header">
          <div class="task-info">
            <div class="task-name">
              <span class="task-icon">🔄</span>
              <b>Ôn thẻ mỗi ngày</b>
            </div>
            <div class="task-sub">${task2Sub}</div>
          </div>
          <div class="task-stat">
            <span class="task-fraction"><b>${fmt(reviewedToday)}</b> / ${fmt(targetRev)} thẻ</span>
            ${task2Done ? '<span class="task-check-badge">✓ Đạt</span>' : (c.due ? '<a class="task-action-btn" href="#hoc">Ôn ngay</a>' : '<span class="task-check-badge">Hết thẻ</span>')}
          </div>
        </div>
        <div class="task-prog-bar">
          <div class="task-prog-fill fill-review" style="width:${task2Pct}%"></div>
        </div>
        <div class="task-bar-meta">
          <span>Tiến độ: <b>${task2Pct}%</b></span>
          <span>${task2Remaining}</span>
        </div>
      </div>

      <!-- Task 3: Học thẻ mới -->
      <div class="task-card ${task3Done ? "is-done" : ""}">
        <div class="task-card-header">
          <div class="task-info">
            <div class="task-name">
              <span class="task-icon">✨</span>
              <b>Học thẻ mới</b>
            </div>
            <div class="task-sub">${task3Sub}</div>
          </div>
          <div class="task-stat">
            <span class="task-fraction"><b>${fmt(st.newCards)}</b> / ${fmt(targetNew)} thẻ mới</span>
            ${task3Done ? '<span class="task-check-badge">✓ Đạt</span>' : (c.fresh ? '<a class="task-action-btn" href="#hoc">Học mới</a>' : '<span class="task-check-badge">Hết mới</span>')}
          </div>
        </div>
        <div class="task-prog-bar">
          <div class="task-prog-fill fill-new" style="width:${task3Pct}%"></div>
        </div>
        <div class="task-bar-meta">
          <span>Tiến độ: <b>${task3Pct}%</b></span>
          <span>${task3Remaining}</span>
        </div>
      </div>
    </div>
  </section><section class="panel"><h2 class="h2">Chuỗi ngày học</h2>
    <div class="study-metrics">${metrics.map(([label, value, unit]) => `<div><span>${label}</span><strong>${fmt(value)} ${unit}</strong></div>`).join("")}</div>
    <p class="sub">Mỗi ngày có ít nhất một lượt trả lời thẻ được tính vào chuỗi. Ngày học mới bắt đầu lúc 04:00.</p>
    <details class="more"><summary>Chi tiết 14 ngày gần nhất</summary>
      <table class="study-history"><thead><tr><th>Ngày</th><th>Lượt trả lời</th><th>Thẻ mới</th><th>Lượt Quên</th></tr></thead><tbody>
      ${days.slice().reverse().map(([key, date]) => { const row = S.stats.get(key) || {};
        return `<tr><th scope="row"><time datetime="${key}">${date.getDate()}/${date.getMonth()+1}</time></th><td>${fmt(row.reviews || 0)}</td><td>${fmt(row.newCards || 0)}</td><td>${fmt(row.again || 0)}</td></tr>`;
      }).join("")}</tbody></table>
    </details></section>`;
}

// --- Trang chủ ---


function folderNotes(id) {
  if (id === "hay-quen") {
    return S.notes.filter((n) => n.kind === "vocab" && (noteLapses(n) > 0 || noteLevel(n) === 1));
  }
  if (id === "bo-thu") {
    if (typeof ensureRadicalNotes === "function") ensureRadicalNotes();
    return S.notes.filter((n) => n.rich && n.deck && n.deck.id === "bo-thu");
  }
  if (S.bands.includes(id)) return S.notes.filter((n) => n.kind === "vocab" && inBand(n, id));
  if (id === "cua-toi") return S.notes.filter((n) => (n.rich && (!n.deck || n.deck.id !== "bo-thu")) || (S.settings && S.settings.extra && S.settings.extra[n.w]) || (S.inbox && [...S.inbox.values()].some(x => x.w === n.w)));
  if (id === "viet-tat") { const set = new Set(); for (const w of (S.abbrS ? S.abbrS.keys() : [])) { const n = S.noteByWord.get(w); if (n) set.add(n); } return [...set]; }
  if (String(id).startsWith("cd-")) {
    const tp = (S.topics || []).find((x) => x.id === id); if (!tp) return [];
    const set = new Set();
    for (const w of tp.words) { const n = S.noteByWord.get(w) || S.noteByWord.get(w.split("/")[0]); if (n && n.kind === "vocab") set.add(n); }
    return [...set];
  }
  return S.notes.filter((n) => n.rich && n.deck && n.deck.id === id);
}
function folderOn(id) {
  if (!S.settings) S.settings = {};
  if (!S.settings.bands) S.settings.bands = {};
  if (!S.settings.decks) S.settings.decks = {};
  if (S.bands.includes(id)) return !!S.settings.bands[id];
  if (id === "cua-toi") return (S.decks || []).every((d) => deckOn(d.id));
  if (id === "viet-tat" || String(id).startsWith("cd-")) { const ns = folderNotes(id); return ns.length > 0 && ns.every(inLearning); }
  return deckOn(id);
}
function setFolderOn(id, v) {
  if (!S.settings) S.settings = {};
  if (!S.settings.bands) S.settings.bands = {};
  if (!S.settings.decks) S.settings.decks = {};
  if (!S.settings.extra) S.settings.extra = {};
  if (S.bands.includes(id)) S.settings.bands[id] = v;
  else if (id === "cua-toi") for (const d of (S.decks || [])) S.settings.decks[d.id] = v;
  else if (String(id).startsWith("cd-")) { for (const n of folderNotes(id)) { if (v) S.settings.extra[n.w] = true; else delete S.settings.extra[n.w]; } }
  else if (id === "viet-tat") { for (const n of folderNotes(id)) { if (n.rich) S.settings.decks[n.deck.id] = v || deckOn(n.deck.id); else if (v) S.settings.extra[n.w] = true; else delete S.settings.extra[n.w]; } }
  else S.settings.decks[id] = v;
}
const hasProgress = (n) => typesOf(n).some(([t]) => (S.cards && S.cards.has(cardId(n, t))) || (S.srs && S.srs.has(cardId(n, t))));

function nextCard(now) {
  const q = buildQueue(now);
  const ss = S.session;
  const last = ss && ss.lastNote;
  const mode = (ss && ss.mode) || "all";
  const seen = ss && ss.seenCounts;
  const seenWords = (ss && ss.seenWords) || new Set();
  const recentSet = new Set(getRecentWords());
  const seenCount = (r) => (seen ? (seen.get(r.id) || 0) : 0);
  const unseen = (arr) => arr.filter((r) => !seenWords.has(r.n.key) && seenCount(r) === 0);
  const pick = (arr) => {
    const nonRecent = arr.filter((r) => r.n.key !== last && !recentSet.has(r.n.key));
    if (nonRecent.length) return nonRecent[0];
    return arr.find((r) => r.n.key !== last) || arr[0];
  };
  const pickAhead = (arr) => {
    const cand = unseen(arr);
    if (!cand.length) return null;
    return pick(cand);
  };
  // Extra review pool: other learned words in S.srs (sorted by earliest due) so user can keep reviewing beyond just 2 learn words
  const extraReviewCards = (filterSet) => {
    const out = [];
    const usedWords = new Set();
    for (const [id, s] of S.srs) {
      if (!s || s.state === "new" || typeof s.state !== "string") continue;
      // only weak cards (Mới học / Nhớ tạm) may be pulled early unless studying "hay-quen"
      if (cardLevel(s) > 2 && s.due > dayStart(now) + DAY && !(ss && ss.folderFilter === "hay-quen")) continue;
      const n = noteFromCard(id);
      if (!n || seenWords.has(n.key) || n.key === last || usedWords.has(n.w)) continue;
      if (filterSet && !filterSet.has(n.key)) continue;
      const t = id.split("~").pop();
      if (!typesOf(n).some(([k]) => k === t) || id !== cardId(n, t)) continue;
      usedWords.add(n.w);
      out.push({ id, n, t, s });
    }
    out.sort((a, b) => (a.s.due - b.s.due) || ((a.s.last || 0) - (b.s.last || 0)));
    return out;
  };
  // Extra fresh pool when daily newPerDay cap blocked q.fresh but user is actively continuing in session
  const extraFreshCards = () => {
    const out = [];
    for (const n of activeNotes()) {
      if (seenWords.has(n.key) || n.key === last) continue;
      const t0 = typesOf(n)[0][0];
      const id = cardId(n, t0);
      if (S.srs.has(id) && S.srs.get(id).state !== "new") continue;
      if (adoptKnownWord(n, t0) || wordStates(n).length) continue;
      out.push({ id, n, t: t0, s: null });
    }
    flushAdopted();
    return out;
  };

  if (ss && ss.folderFilter) {
    const fNotes = folderNotes(ss.folderFilter);
    const fKeys = new Set(fNotes.map((n) => n.key));
    const fDueLearn = q.learn.filter((r) => fKeys.has(r.n.key) && r.s.due <= now);
    const fDueUnseen = unseen(fDueLearn);
    if (fDueUnseen.length) return pick(fDueUnseen);
    const fReview = unseen(q.review.filter((r) => fKeys.has(r.n.key)));
    if (fReview.length) return pick(fReview);
    const fFresh = [];
    for (const n of fNotes) {
      if (seenWords.has(n.key)) continue;
      const types = typesOf(n);
      const firstId = cardId(n, types[0][0]);
      const firstS = S.srs && S.srs.get(firstId);
      if ((!firstS || firstS.state === "new") && !adoptKnownWord(n, types[0][0]) && !wordStates(n).length) {
        fFresh.push({ id: firstId, n, t: types[0][0], s: null });
      }
    }
    flushAdopted();
    if (fFresh.length) return pick(fFresh);
    const fAhead = pickAhead(q.learn.filter((r) => fKeys.has(r.n.key) && r.s.due <= now + 20 * MIN));
    if (fAhead) return fAhead;
    const fExtraRev = extraReviewCards(fKeys);
    if (fExtraRev.length && (!ss.start || ss.answered < ss.start)) return pick(fExtraRev);
    return null;
  }

  const dueLearn = q.learn.filter((r) => r.s.due <= now);
  if (mode === "new") {
    const newKeys = ss && ss.newKeys;
    const newDueLearn = newKeys ? dueLearn.filter((r) => newKeys.has(r.n.key)) : [];
    const newDueUnseen = unseen(newDueLearn);
    if (newDueUnseen.length) return pick(newDueUnseen);
    const freshUnseen = unseen(q.fresh);
    if (freshUnseen.length) return pick(freshUnseen);
    const newAhead = newKeys ? q.learn.filter((r) => newKeys.has(r.n.key) && r.s.due <= now + 20 * MIN) : [];
    return pickAhead(newAhead);
  }
  if (mode === "review") {
    const dueUnseen = unseen(dueLearn);
    if (dueUnseen.length) return pick(dueUnseen);
    const revUnseen = unseen(q.review);
    if (revUnseen.length) return pick(revUnseen);
    const aheadCard = pickAhead(q.learn.filter((r) => r.s.due <= now + 20 * MIN));
    if (aheadCard) return aheadCard;
    const extraRev = extraReviewCards(null);
    const maxRev = Math.max((ss && ss.start) || 0, Number(S.settings.reviewPerDay || 30));
    if (extraRev.length && (!ss || ss.answered < maxRev)) return pick(extraRev);
    return null;
  }

  // mode === "all": finish unseen learn cards, then due reviews & fresh cards, then other learned/active cards so user never gets stuck on 2 words
  const dueUnseen = unseen(dueLearn);
  if (dueUnseen.length) return pick(dueUnseen);
  const revUnseen = unseen(q.review);
  if (revUnseen.length) return pick(revUnseen);
  const freshUnseen = unseen(q.fresh);
  if (freshUnseen.length) return pick(freshUnseen);
  const aheadCard = pickAhead(q.learn.filter((r) => r.s.due <= now + 20 * MIN));
  if (aheadCard) return aheadCard;
  const maxAll = Math.max((ss && ss.start) || 0, Number(S.settings.reviewPerDay || 30));
  if (!ss || ss.answered < maxAll) {
    const extraRev = extraReviewCards(null);
    if (extraRev.length) return pick(extraRev);
    const extraFr = extraFreshCards();
    if (extraFr.length && (!ss || ss.answered < Math.max(ss.start || 0, Number(S.settings.newPerDay || 8)))) return pick(extraFr);
  }
  return null;
}

// ---------------- set a whole folder to one level ----------------
// For words already known before using the app (e.g. "Novice 2 is all Thông thạo"). One write for the whole folder;
// it does not count as new words learned today, so the daily new-word quota is untouched.
function bulkLevelHTML(id, dark) {
  const opts = LEVELS.map((l, i) => `<option value="${i}"${i === 5 ? " selected" : ""}>${esc(l)}</option>`).join("");
  return `<span class="inline-flex items-center gap-1.5 flex-wrap ${dark ? "text-white" : "text-on-surface"}">
    <span class="text-xs font-semibold">Đặt cả thư mục:</span>
    <select id="bulkLevelSel" class="px-2 py-1.5 rounded-lg text-xs border ${dark ? "bg-black/30 border-white/25 text-white" : "bg-paper-card border-border-subtle text-on-surface"}">${opts}</select>
    <button type="button" id="bulkLevelBtn" data-folder="${esc(id)}" class="px-3 py-1.5 rounded-lg text-xs font-semibold border ${dark ? "border-white/25 hover:bg-white/10" : "border-border-subtle bg-paper-card hover:bg-surface-container"}">Áp dụng</button>
    <span id="bulkLevelMsg" class="text-xs"></span>
  </span>`;
}
async function setFolderLevel(id, level) {
  const notes = folderNotes(id).filter((n) => n.kind === "vocab" || n.kind === "grammar");
  const now = Date.now(), ivl = [0, 0, 1, 7, 21, 90][level];
  const entries = [];
  for (const n of notes) {
    const types = [...new Set([...typesOf(n).map(([t]) => t), ...allSkillsOf(n)])];
    const local = [];
    for (const t of types) {
      const cid = cardId(n, t);
      let st;
      if (level === 0) st = Object.assign(freshState(), { w: n.w, last: now, reset: true });
      else st = Object.assign(freshState(), S.srs.get(cid) || {}, {
        state: level === 1 ? "learn" : "review", ivl, step: 0,
        due: level === 1 ? now + STEPS[0] : dayStart(now) + ivl * DAY,
        firstSeen: ((S.srs.get(cid) || {}).firstSeen) || now, last: now, w: n.w
      });
      delete st.fsrs;
      S.srs.set(cid, st); if (S.cards) S.cards.set(cid, st);
      local.push([cid, st]);
    }
    entries.push(...local, ...shareWithKin(n, local));
  }
  await Store.putMany("srs", entries);
  updateBadge();
  return notes.length;
}
function bindBulkLevel(id, redraw) {
  const btn = $("#bulkLevelBtn"), sel = $("#bulkLevelSel"), msg = $("#bulkLevelMsg");
  if (!btn || !sel) return;
  btn.onclick = async () => {
    const lvl = Number(sel.value), cnt = folderNotes(id).length;
    if (!confirm(`Đặt toàn bộ ${fmt(cnt)} từ trong thư mục này về mức "${LEVELS[lvl]}"?\nTiến độ hiện tại của các từ này sẽ được thay bằng mức mới.`)) return;
    btn.disabled = true; if (msg) msg.textContent = "Đang lưu…";
    try {
      const n = await setFolderLevel(id, lvl);
      if (msg) msg.textContent = `Đã đặt ${fmt(n)} từ về ${LEVELS[lvl]}.`;
      if (typeof Sync !== "undefined" && Sync.onCardGraded) { try { Sync.onCardGraded(); } catch (e) {} }
      if (typeof redraw === "function") setTimeout(redraw, 700);
    } catch (e) {
      console.warn(e); if (msg) msg.textContent = "Chưa lưu được, bạn bấm lại nhé.";
    } finally { btn.disabled = false; }
  };
}

function startStudyFolder(folderId) {
  const notes = folderNotes(folderId);
  const now = Date.now();
  S.session = { folderFilter: folderId, answered: 0, shown: false, start: notes.length, lastNote: null, mode: "all", newKeys: new Set() };
  const card = nextCard(now);
  if (card) {
    S.session.current = card;
  } else if (notes.length) {
    const n = notes[0];
    const t0 = typesOf(n)[0][0];
    const s = (S.srs && S.srs.get(cardId(n, t0))) || freshState();
    S.session.current = { n, t: t0, s };
  }
  location.hash = "#hoc";
}
window.startStudyFolder = startStudyFolder;

// --- Inbox & Learning Auto-Sync ---
function syncInboxWordToLearning(entry, scheduleNow = false) {
  if (!entry || !entry.w) return null;
  const w = entry.w;
  if (!S.settings.extra) S.settings.extra = {};
  S.settings.extra[w] = true;

  let note = S.noteByWord.get(w);
  if (!note) {
    const viInfo = (S.vi && S.vi.get(w)) || {};
    const py = entry.py || viInfo.py || (typeof cedFirst === "function" && cedFirst(w) ? cedFirst(w)[0][0] : "");
    const vn = entry.note || viInfo.vn || (typeof cedFirst === "function" && cedFirst(w) ? cedFirst(w)[0][1].split("/").join("; ") : "");
    note = {
      key: `t~${w}`,
      kind: "vocab",
      basic: true,
      inbox: true,
      w: w,
      forms: [w],
      display: w,
      py: py,
      band: "Hộp thư",
      bands: new Set(["Hộp thư"]),
      pos: "N",
      theme: entry.where || "Hộp thư",
      idx: entry.at || Date.now()
    };
    S.notes.push(note);
    S.noteByKey.set(note.key, note);
    S.noteByWord.set(w, note);
    if (S.vi) {
      const prev = S.vi.get(w) || {};
      const cleanNote = (entry.note && entry.note !== "Từ vựng bổ sung") ? entry.note : "";
      S.vi.set(w, Object.assign({}, prev, {
        vn: prev.vn || cleanNote || vn,
        py: prev.py || py,
        hv: prev.hv || entry.hv || "",
        pos: prev.pos || entry.pos || "",
        ng: (prev.ng && prev.ng.length) ? prev.ng : (Array.isArray(entry.ng) && entry.ng.length ? entry.ng : undefined)
      }));
    }
  } else {
    if (entry.where && !note.theme) note.theme = entry.where;
    if (S.vi) {
      const prev = S.vi.get(w) || {};
      const cleanNote = (entry.note && entry.note !== "Từ vựng bổ sung") ? entry.note : "";
      if ((!prev.vn && cleanNote) || (!prev.hv && entry.hv) || (!(prev.ng && prev.ng.length) && Array.isArray(entry.ng) && entry.ng.length)) {
        S.vi.set(w, Object.assign({}, prev, {
          vn: prev.vn || cleanNote,
          hv: prev.hv || entry.hv || "",
          pos: prev.pos || entry.pos || "",
          ng: (prev.ng && prev.ng.length) ? prev.ng : (Array.isArray(entry.ng) && entry.ng.length ? entry.ng : undefined)
        }));
      }
    }
  }

  if (scheduleNow) {
    const now = Date.now();
    const types = typesOf(note);
    const firstType = types[0] ? types[0][0] : "rec";
    const cid = cardId(note, firstType);
    const prev = S.srs ? S.srs.get(cid) : null;
    const wasNew = !prev || prev.state === "new";
    const ops = [saveSettings()];
    if (wasNew) {
      const next = typeof scheduleLevel === "function" ? scheduleLevel(prev, 1, now) : { due: now, ivl: 0, reps: 0, ease: 250, lapses: 0, state: 0 };
      next.w = note.w;
      next.due = now; // Ready to study immediately!
      next.firstSeen = now;
      if (S.srs) S.srs.set(cid, next);
      if (S.cards) S.cards.set(cid, next);
      ops.push(Store.put("srs", cid, next));
      const key = dayKey(now);
      ops.push(Store.incrementStats(key, { reviews: 1, newCards: 1 }).then((stats) => S.stats.set(key, stats)));
    }
    Promise.all(ops).then(() => {
      updateBadge();
      if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
    }).catch(() => {});
  }
  return note;
}

function syncAllInboxNotes() {
  if (!S.inbox) return;
  for (const [id, entry] of S.inbox) {
    if (entry && entry.w) syncInboxWordToLearning(entry, false);
  }
  updateBadge();
}

function startStudyWord(word) {
  const n = S.noteByWord.get(word);
  if (!n) return;
  const t0 = typesOf(n)[0][0];
  const s = (S.srs && S.srs.get(cardId(n, t0))) || freshState();
  S.session = {
    folderFilter: null,
    answered: 0,
    shown: false,
    start: 1,
    lastNote: null,
    mode: "all",
    newKeys: new Set(),
    queue: [],
    seenCounts: new Map(),
    current: { n, t: t0, s }
  };
  location.hash = "#hoc";
}

window.syncInboxWordToLearning = syncInboxWordToLearning;
window.syncAllInboxNotes = syncAllInboxNotes;
window.startStudyWord = startStudyWord;

function allSentences() {
  const out = [];
  for (const n of S.notes.values()) {
    const it = itemOf(n);
    for (const k of n.kind === "grammar" ? [1, 2, 3] : [1, 2]) if (it["e" + k]) out.push({ zh: it["e" + k], py: it["e" + k + "p"], vn: it["e" + k + "v"], src: n.rich ? (n.deck && n.deck.name || "Cá nhân") : bandLabel(n), own: true, note: n });
  }
  for (const p of S.packs || []) for (const s of p.sentences || []) out.push({ zh: s.zh, py: s.py || "", vn: s.vn || "", src: s.src || p.name, pack: p.name });
  return out;
}
function weightOf(tokens) {
  let w = 0;
  for (const k of tokens) if (k.n) { const l = noteLevel(k.n); if (l > 0) w += 1 + (5 - l) + Math.min(4, noteLapses(k.n)); }
  return w;
}


// =========================================================================
// 1. TRANG CHỦ (Modern Oriental Scholarly — Optimized Dashboard)
// =========================================================================
const HOME_DAILY_QUOTES = [
  { zh: "學而時習之，不亦說乎", py: "Xué ér shí xí zhī, bù yì yuè hū", hv: "Học nhi thời tập chi, bất diệc duyệt hồ", vn: "Học rồi thường xuyên ôn luyện lại, chẳng cũng vui thích lắm sao?", src: "Luận Ngữ · Học Nhi", lookup: "學習" },
  { zh: "日積月累", py: "Rì jī yuè lěi", hv: "Nhật tích nguyệt lũy", vn: "Ngày tích tháng lũy — học đều đặn mỗi ngày một ít, lâu dài sẽ tích thành vốn từ vững vàng.", src: "Thành ngữ", lookup: "日積月累" },
  { zh: "溫故知新", py: "Wēn gù zhī xīn", hv: "Ôn cố tri tân", vn: "Ôn lại cái cũ để hiểu sâu thêm cái mới — tinh thần cốt lõi của ôn tập ngắt quãng SRS.", src: "Luận Ngữ · Vi Chính", lookup: "溫故知新" },
  { zh: "千里之行，始於足下", py: "Qiānlǐ zhī xíng, shǐ yú zú xià", hv: "Thiên lý chi hành, thủy ư túc hạ", vn: "Hành trình ngàn dặm bắt đầu từ bước chân đầu tiên.", src: "Đạo Đức Kinh", lookup: "開始" },
  { zh: "熟能生巧", py: "Shú néng shēng qiǎo", hv: "Thục năng sinh xảo", vn: "Trăm hay không bằng tay quen — nghe, đọc và lặp lại đủ nhiều sẽ thành phản xạ tự nhiên.", src: "Thành ngữ", lookup: "熟能生巧" },
  { zh: "持之以恆", py: "Chí zhī yǐ héng", hv: "Trì chi dĩ hằng", vn: "Kiên trì bền bỉ không bỏ dở — giữ chuỗi học mỗi ngày hiệu quả hơn học dồn một hôm.", src: "Thành ngữ", lookup: "持之以恆" },
  { zh: "水滴石穿", py: "Shuǐ dī shí chuān", hv: "Thủy trích thạch xuyên", vn: "Nước chảy đá mòn — chỉ cần mỗi ngày 10–15 phút, mục tiêu TOCFL sẽ dần trong tầm tay.", src: "Thành ngữ", lookup: "水滴石穿" },
  { zh: "循序漸進", py: "Xún xù jiàn jìn", hv: "Tuần tự tiệm tiến", vn: "Đi từng bước theo trình tự, nắm chắc từng cấp độ rồi tiến dần lên Band B và Band C.", src: "Thành ngữ", lookup: "循序漸進" },
  { zh: "學無止境", py: "Xué wú zhǐ jìng", hv: "Học vô chỉ cảnh", vn: "Sự học không có điểm dừng — mỗi từ mới mở ra thêm một góc nhìn về đời sống Đài Loan.", src: "Thành ngữ", lookup: "學無止境" },
  { zh: "實事求是", py: "Shí shì qiú shì", hv: "Thực sự cầu thị", vn: "Học sát thực tế, chú ý cách người Đài Loan nói tự nhiên trong giao tiếp hằng ngày.", src: "Thành ngữ", lookup: "實事求是" },
  { zh: "不恥下問", py: "Bù chǐ xià wèn", hv: "Bất sỉ hạ vấn", vn: "Không ngại tra lại những từ tưởng chừng đơn giản — càng kiểm tra kỹ càng nhớ lâu.", src: "Luận Ngữ · Công Dã Tràng", lookup: "不恥下問" },
  { zh: "精益求精", py: "Jīng yì qiú jīng", hv: "Tinh ích cầu tinh", vn: "Đã tốt rồi càng trau chuốt thêm — rèn chuẩn thanh điệu và nét chữ Phồn thể từng ngày.", src: "Thành ngữ", lookup: "精益求精" }
];

function homeGreeting() {
  const h = new Date().getHours();
  if (h < 11) return { vi: "Chào buổi sáng", zh: "早安" };
  if (h < 14) return { vi: "Chào buổi trưa", zh: "午安" };
  if (h < 18) return { vi: "Chào buổi chiều", zh: "午安" };
  return { vi: "Chào buổi tối", zh: "晚安" };
}

function searchHomeQuick(raw) {
  const qRaw = String(raw || "").trim();
  if (!qRaw) return [];
  const qClean = typeof toTraditionalTw === "function" ? toTraditionalTw(clean(qRaw)) : clean(qRaw);
  const f = fold(qRaw);
  const res = [];
  const seen = new Set();
  let lowCount = 0;
  const push = (n, pri) => {
    if (!n || seen.has(n.w)) return;
    if (pri >= 2 && lowCount >= 40) return;
    seen.add(n.w);
    if (pri >= 2) lowCount++;
    res.push({ n, pri });
  };
  if (isHan(qClean)) {
    const exact = S.noteByWord.get(qClean);
    if (exact && exact.kind === "vocab") push(exact, 0);
    for (const [w, n] of S.noteByWord) {
      if (n.kind !== "vocab") continue;
      if (w === qClean) push(n, 0);
      else if (w.startsWith(qClean)) push(n, 1);
      else if (w.includes(qClean)) push(n, 2);
    }
  } else if (f) {
    for (const n of S.notes) {
      if (n.kind !== "vocab") continue;
      const it = itemOf(n);
      const p = fold(it.py);
      if (p === f) push(n, 0);
      else if (p.startsWith(f)) push(n, 1);
      else if (f.length >= 2 && lowCount < 40 && (fold(it.vn).includes(f) || fold(it.en).includes(f))) push(n, 2);
    }
  }
  res.sort((a, b) => a.pri - b.pri || a.n.w.length - b.n.w.length);
  return res.slice(0, 6).map((x) => x.n);
}

VIEWS["trang-chu"] = () => {
  const homeRenderSeq = (window._homeRenderSeq = (window._homeRenderSeq || 0) + 1);
  if (typeof loadCustomGrammarNotes === "function") loadCustomGrammarNotes();
  const vocab = S.notes.filter((n) => n.kind === "vocab");
  const lv = [0, 0, 0, 0, 0, 0];
  let weakCount = 0;
  for (const n of vocab) {
    const l = noteLevel(n);
    lv[l]++;
    if (noteLapses(n) > 0 || l === 1) weakCount++;
  }
  const learned = vocab.length - lv[0];
  const weakMatchCount = typeof countWeakMatchWords === "function" ? countWeakMatchWords() : 0;
  const c = todayCounts();
  const st = todayStats();
  const summary = studySummary(S.stats, Date.now());
  const greet = homeGreeting();

  // Live module counts (computed before missions so all-mastered edge cases work accurately)
  const dictSettings = (S.settings && S.settings.dictation && typeof S.settings.dictation === "object" && !Array.isArray(S.settings.dictation))
    ? S.settings.dictation : {};
  const dictDoneMap = (dictSettings.doneMap && typeof dictSettings.doneMap === "object" && !Array.isArray(dictSettings.doneMap))
    ? dictSettings.doneMap : {};
  const dictDoneCount = Object.values(dictDoneMap)
    .reduce((sum, m) => sum + (m && typeof m === "object" ? Object.keys(m).length : 0), 0);
  const dictCompletedMap = (dictSettings.completed && typeof dictSettings.completed === "object" && !Array.isArray(dictSettings.completed))
    ? dictSettings.completed : {};
  const dictListLoaded = (window._DICT_TOPICS_FULL && Array.isArray(window._DICT_TOPICS)) ? window._DICT_TOPICS : null;
  const dictValidIds = dictListLoaded ? new Set(dictListLoaded.map((t) => t.id)) : null;
  const dictCompletedTopics = dictListLoaded
    ? dictListLoaded.filter((t) => {
        const tot = (t.sentences && t.sentences.length) || 0;
        const okCnt = Object.values(dictDoneMap[t.id] || {}).filter((v) => v === "ok").length;
        return Boolean(dictCompletedMap[t.id]) || (tot > 0 && okCnt >= tot);
      }).length
    : Object.keys(dictCompletedMap).filter((k) => Boolean(dictCompletedMap[k])).length;
  const dictTopicsNow = (dictListLoaded && dictListLoaded.length) || (typeof BUILTIN_DICTATION_TOPICS !== "undefined" ? BUILTIN_DICTATION_TOPICS.length : 0);
  const grammarCountNow = typeof GRAMMAR_MASTER_LIST !== "undefined" ? GRAMMAR_MASTER_LIST.length : 0;
  const grammarValidIds = (window._grammarDataLoaded && typeof GRAMMAR_MASTER_LIST !== "undefined")
    ? new Set(GRAMMAR_MASTER_LIST.map((g) => g.id)) : null;
  const grammarTotalDone = typeof activeGrammarDoneCount === "function" ? activeGrammarDoneCount() : 0;

  const targetNew = Math.max(1, Math.round(Number(S.settings.newPerDay) || 8));
  const targetRev = Math.max(5, Math.round(Number(S.settings.reviewPerDay) || 30));
  const targetGrammar = dailyGrammarTarget();
  const targetDict = dailyDictTarget();
  const targetWrite = dailyWriteTarget();
  const targetTraps = dailyTrapsTarget();
  const targetListen = dailyListenTarget();
  const targetExam = dailyExamTarget();
  const reviewedToday = Math.max(0, st.reviews - st.newCards);
  const doneToday = st.reviews;
  const grammarToday = countCompletedToday(S.settings && S.settings.grammarDone, Date.now(), grammarValidIds);
  const dictToday = countCompletedToday(dictCompletedMap, Date.now(), dictValidIds);
  const writeCharsToday = countWriteCharsToday(S.settings && S.settings.writing && S.settings.writing.charStats);
  const writePromptsToday = countCompletedToday(S.settings && S.settings.writing && S.settings.writing.completed);
  const trapsToday = countDailyMapToday(S.settings && S.settings.traps && S.settings.traps.dailyDone);
  const listenTonesToday = countDailyMapToday(S.settings && S.settings.listening && S.settings.listening.dailyTone);
  const listenDrillsToday = countCompletedToday(S.settings && S.settings.listening && S.settings.listening.completed);
  const examToday = countDailyMapToday(S.settings && S.settings.examAnalytics && S.settings.examAnalytics.dailyDone);
  const studyMinutes = st.reviews > 0 ? Math.max(1, Math.round(st.reviews * 0.2)) : 0; // ~12s/lượt
  const estMinutes = Math.max(1, Math.round(c.total * 0.25));

  // 9 Daily Missions (5 Core SRS/Grammar/Dictation + 4 Specialized Practice: Writing, Traps, Listening, Exam)
  const task1Done = st.reviews > 0;
  const task1Pct = task1Done ? 100 : 0;

  const task2Done = reviewedToday >= targetRev || (c.due === 0 && st.reviews > 0);
  const task2Pct = task2Done ? 100 : Math.min(99, Math.floor((reviewedToday / targetRev) * 100));

  const task3Done = st.newCards >= targetNew || (c.fresh === 0 && st.reviews > 0);
  const task3Pct = task3Done ? 100 : Math.min(99, Math.floor((st.newCards / targetNew) * 100));

  const allGrammarMastered = Boolean(window._grammarDataLoaded && grammarCountNow > 0 && grammarTotalDone >= grammarCountNow);
  const task4Done = grammarToday >= targetGrammar || allGrammarMastered;
  const task4Pct = task4Done ? 100 : Math.min(99, Math.floor((grammarToday / targetGrammar) * 100));

  const allDictMastered = Boolean(dictListLoaded && dictTopicsNow > 0 && dictCompletedTopics >= dictTopicsNow);
  const task5Done = dictToday >= targetDict || allDictMastered;
  const task5Pct = task5Done ? 100 : Math.min(99, Math.floor((dictToday / targetDict) * 100));

  const task6Done = writeCharsToday >= targetWrite || writePromptsToday >= 1;
  const task6Pct = task6Done ? 100 : Math.min(99, Math.floor((writeCharsToday / targetWrite) * 100));

  const task7Done = trapsToday >= targetTraps;
  const task7Pct = task7Done ? 100 : Math.min(99, Math.floor((trapsToday / targetTraps) * 100));

  const task8Done = listenTonesToday >= targetListen || listenDrillsToday >= 1;
  const task8Pct = task8Done ? 100 : Math.min(99, Math.floor((listenTonesToday / targetListen) * 100));

  const task9Done = examToday >= targetExam;
  const task9Pct = task9Done ? 100 : Math.min(99, Math.floor((examToday / targetExam) * 100));

  const totalMissions = 9;
  const missionsDone = (task1Done ? 1 : 0) + (task2Done ? 1 : 0) + (task3Done ? 1 : 0) + (task4Done ? 1 : 0) + (task5Done ? 1 : 0)
    + (task6Done ? 1 : 0) + (task7Done ? 1 : 0) + (task8Done ? 1 : 0) + (task9Done ? 1 : 0);
  const allMissionsDone = missionsDone === totalMissions;
  const pctOverall = allMissionsDone ? 100 : Math.min(99, Math.round((task1Pct + task2Pct + task3Pct + task4Pct + task5Pct + task6Pct + task7Pct + task8Pct + task9Pct) / totalMissions));
  const completedToday = c.total === 0 && doneToday > 0;

  // Active TOCFL Bands (dynamic from S.settings.bands)
  const bandList = ["Novice 1", "Novice 2", "A1", "A2", "B1", "B2", "C"];
  const bandStats = new Map();
  for (const b of bandList) {
    const ns = vocab.filter((n) => inBand(n, b));
    const l = ns.filter((n) => noteLevel(n) > 0).length;
    const pct = ns.length ? Math.round((l / ns.length) * 100) : 0;
    bandStats.set(b, { total: ns.length, learned: l, pct, remain: Math.max(0, ns.length - l) });
  }
  const activeBands = bandList.filter((b) => S.settings.bands && S.settings.bands[b]);
  const pathwayBands = activeBands.length ? activeBands.slice(0, 3) : ["A1", "B1"];

  // Daily rotating quote/idiom
  const daySeed = Math.floor(dayStart(Date.now()) / DAY);
  const quoteOffset = Number(window._homeQuoteOffset || 0);
  const quoteIdx = ((daySeed + quoteOffset) % HOME_DAILY_QUOTES.length + HOME_DAILY_QUOTES.length) % HOME_DAILY_QUOTES.length;
  const dailyQ = HOME_DAILY_QUOTES[quoteIdx];
  const dailyLookupHref = noteOfWord(dailyQ.lookup)
    ? `#tu/${encodeURIComponent(dailyQ.lookup)}`
    : `#tu-dien/${encodeURIComponent(dailyQ.lookup)}`;

  // 30-day activity heatmap data
  const wdNames = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
  const today = new Date(dayStart(Date.now()));
  const days30 = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - 29 + i);
    const key = dayKey(d);
    const rec = S.stats.get(key) || {};
    const revs = rec.reviews || 0;
    const fresh = rec.newCards || 0;
    const isToday = i === 29;
    return {
      idx: i,
      key,
      date: String(d.getDate()).padStart(2, "0"),
      month: String(d.getMonth() + 1).padStart(2, "0"),
      wd: wdNames[d.getDay()],
      revs,
      fresh,
      isToday
    };
  });
  const monthTotalRevs = days30.reduce((acc, d) => acc + d.revs, 0);
  const weekTotalRevs = days30.slice(-7).reduce((acc, d) => acc + d.revs, 0);
  const activeDays30 = days30.filter((d) => d.revs > 0).length;
  const habitPct = Math.round((activeDays30 / 30) * 100);

  // B4: 7-day SRS Workload Forecast
  const forecast7 = computeReviewForecast(Date.now(), 7);
  const forecastScaleMax = Math.max(1, forecast7.peak.cards, Math.round(targetRev * 1.1));
  const forecastTargetPct = Math.min(100, Math.round((targetRev / forecastScaleMax) * 100));
  const overDaysCount = forecast7.days.filter((d) => d.cards > targetRev).length;
  const forecastHeavy = forecast7.peak.cards > Math.max(targetRev + 10, Math.round(targetRev * 1.4)) || forecast7.avgCards > Math.round(targetRev * 1.25);
  const forecastMild = !forecastHeavy && overDaysCount > 0;
  const dueMatchCountNow = typeof countDueMatchWords === "function" ? countDueMatchWords(c.q) : 0;
  const fmtForecastShort = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(".", ",")}k` : fmt(n));
  const renderForecastDetailHTML = (d) => {
    const estMin = d.cards > 0 ? Math.max(1, Math.round((d.words || d.cards) / 7)) : 0;
    const overdueTag = d.isToday && d.overdue > 0 ? ` <span class="text-primary font-semibold">(${fmt(d.overdue)} quá hạn)</span>` : "";
    const meta = d.cards > 0
      ? `<strong>${fmt(d.cards)}</strong> thẻ · <strong>${fmt(d.words)}</strong> từ${overdueTag} · ~${estMin} phút`
      : `Không có thẻ đến hạn — ngày nhẹ nhàng để học từ mới hoặc nghe Shadowing`;
    const ctaHref = dueMatchCountNow > 0 ? "#hoc/ghep-cap" : "#hoc";
    const cta = d.isToday && d.cards > 0
      ? ` <a href="${ctaHref}" class="inline-flex items-center min-h-[40px] sm:min-h-[32px] px-2 -my-1 rounded-lg text-primary hover:bg-cinnabar-subtle font-semibold no-underline whitespace-nowrap transition-colors">Ôn ngay →</a>`
      : "";
    return `<span><strong>${esc(d.label)}</strong></span><span class="font-code text-on-surface text-xs sm:text-[13px] inline-flex items-center flex-wrap gap-x-1">${meta}${cta}</span>`;
  };

  const mockCountNow = ((window._MOCK_TESTS && window._MOCK_TESTS.length) || 0) + (S.packs || []).filter((p) => p && p.kind === "exam").length;
  const inboxCount = S.inbox ? S.inbox.size : 0;
  const topicCount = Array.isArray(S.topics) ? S.topics.length : 0;

  // Pathway cards HTML
  const pathwayHTML = pathwayBands.map((b) => {
    const bs = bandStats.get(b) || { total: 0, learned: 0, pct: 0, remain: 0 };
    const isOn = activeBands.includes(b);
    return `
      <div class="p-3.5 rounded-xl bg-surface-container-low border border-border-subtle flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="px-2 py-0.5 rounded-md ${isOn ? 'bg-primary-container text-on-primary' : 'bg-surface-container text-on-surface-variant'} font-code text-xs font-bold shrink-0">${esc(b.replace('Novice ', 'N'))}</span>
            <span class="font-label-md text-sm font-semibold text-on-surface truncate">TOCFL ${esc(b)}</span>
          </div>
          <a href="#thu-muc/${encodeURIComponent(b)}" class="text-primary hover:underline text-xs font-semibold shrink-0 whitespace-nowrap no-underline">Mở →</a>
        </div>
        <div class="w-full h-2 rounded-full bg-surface-container overflow-hidden">
          <div class="h-full bg-secondary rounded-full transition-all duration-300" style="width:${bs.pct}%;"></div>
        </div>
        <div class="flex items-center justify-between text-xs text-on-surface-variant">
          <span>Đã học <strong class="text-on-surface font-code">${fmt(bs.learned)}</strong> / ${fmt(bs.total)} từ</span>
          <span class="font-code font-bold text-primary">${bs.pct}%</span>
        </div>
      </div>
    `;
  }).join("");

  // 5-Level Memory Distribution (clickable -> #muc-nho/1..5)
  const lvMeta = [
    { lvl: 1, cls: "lv1", dot: "#dc2626", label: LEVELS[1] },
    { lvl: 2, cls: "lv2", dot: "#d97706", label: LEVELS[2] },
    { lvl: 3, cls: "lv3", dot: "#2563eb", label: LEVELS[3] },
    { lvl: 4, cls: "lv4", dot: "#16a34a", label: LEVELS[4] },
    { lvl: 5, cls: "lv5", dot: "#176b4b", label: LEVELS[5] }
  ];
  const masteryBarHTML = learned > 0
    ? lvMeta.map((m) => {
        const w = (lv[m.lvl] / learned) * 100;
        return w > 0 ? `<span class="home-mastery-seg ${m.cls}" style="width:${w.toFixed(2)}%" title="${esc(m.label)}: ${fmt(lv[m.lvl])} từ"></span>` : "";
      }).join("")
    : `<span class="home-mastery-seg" style="width:100%;background:transparent;"></span>`;

  const masteryChipsHTML = lvMeta.map((m) => `
    <a href="#muc-nho/${m.lvl}" class="home-mastery-chip" title="Xem ${fmt(lv[m.lvl])} từ ở mức ${esc(m.label)}">
      <span class="home-mastery-dot" style="background:${m.dot}"></span>
      <span>${esc(m.label)}</span>
      <strong class="font-code text-on-surface">${fmt(lv[m.lvl])}</strong>
    </a>
  `).join("");

  // 7 TOCFL Band Cards + 8th Personal/Topics Card (balanced 4x2 grid with cute panda emblems & distinct tier themes)
  const BAND_CARD_META = {
    "Novice 1": { tier: "tier-novice", code: "N1", mark: "芽", img: "img/home-band-novice.jpg", alt: "Gấu trúc mầm non TOCFL Novice 1" },
    "Novice 2": { tier: "tier-novice", code: "N2", mark: "初", img: "img/home-band-novice.jpg", alt: "Gấu trúc mầm non TOCFL Novice 2" },
    "A1":       { tier: "tier-a",      code: "A1", mark: "入", img: "img/home-band-a.jpg",      alt: "Gấu trúc đèn lồng TOCFL A1" },
    "A2":       { tier: "tier-a",      code: "A2", mark: "基", img: "img/home-band-a.jpg",      alt: "Gấu trúc đèn lồng TOCFL A2" },
    "B1":       { tier: "tier-b",      code: "B1", mark: "進", img: "img/home-band-b.jpg",      alt: "Gấu trúc thư sinh TOCFL B1" },
    "B2":       { tier: "tier-b",      code: "B2", mark: "高", img: "img/home-band-b.jpg",      alt: "Gấu trúc thư sinh TOCFL B2" },
    "C":        { tier: "tier-c",      code: "C",  mark: "流", img: "img/home-band-c.jpg",      alt: "Gấu trúc học sĩ TOCFL C" }
  };

  const bandProgressHTML = bandList.map((b) => {
    const bs = bandStats.get(b) || { total: 0, learned: 0, pct: 0 };
    const isLearning = !!(S.settings.bands && S.settings.bands[b]);
    const meta = BAND_CARD_META[b] || { tier: "tier-a", code: b, mark: "詞", img: "img/home-band-a.jpg", alt: `TOCFL ${b}` };
    return `
      <div class="home-band-card ${meta.tier}">
        <span class="home-band-watermark" aria-hidden="true" lang="zh-Hant">${esc(meta.mark)}</span>
        <div class="flex items-start gap-3 relative z-10">
          <a href="#thu-muc/${encodeURIComponent(b)}" class="shrink-0 no-underline" tabindex="-1" aria-hidden="true">
            <img src="${meta.img}" alt="" width="56" height="56" loading="lazy" class="home-band-avatar" onerror="this.onerror=null;this.src='img/icon-192.png'">
          </a>
          <div class="min-w-0 flex-1 flex flex-col gap-1">
            <div class="flex items-center justify-between gap-1.5 flex-wrap">
              <span class="home-band-tier-pill">${esc(meta.code)}</span>
              <span class="home-band-status-pill ${isLearning ? 'bg-jade-subtle text-secondary' : 'bg-surface-container text-on-surface-variant'}">
                ${isLearning ? 'Đang học' : 'Chưa bật'}
              </span>
            </div>
            <a href="#thu-muc/${encodeURIComponent(b)}" class="no-underline">
              <span class="font-headline-md font-semibold home-band-title-link text-base leading-snug block">TOCFL ${esc(b)}</span>
            </a>
          </div>
        </div>
        <div class="text-xs text-on-surface-variant line-clamp-1 relative z-10">${esc(BAND_INFO[b] || '')}</div>
        <div class="flex flex-col gap-1.5 mt-0.5 relative z-10">
          <div class="flex justify-between text-xs font-medium">
            <span class="text-outline font-code">${fmt(bs.learned)} / ${fmt(bs.total)} từ</span>
            <span class="home-band-pct font-bold font-code">${bs.pct}%</span>
          </div>
          <div class="w-full h-1.5 rounded-full bg-surface-container overflow-hidden">
            <div class="h-full ${isLearning ? 'home-band-fill' : 'bg-outline'} rounded-full transition-all duration-300" style="width:${bs.pct}%;"></div>
          </div>
        </div>
        <div class="flex items-center justify-between pt-2 border-t border-border-subtle text-xs mt-0.5 gap-2 relative z-10">
          <a href="#thu-muc/${encodeURIComponent(b)}" class="text-primary hover:underline font-semibold no-underline">Xem từ →</a>
          <button type="button" class="text-xs px-2.5 py-1.5 rounded-lg border font-semibold transition-colors ${isLearning ? 'border-border-subtle bg-paper-muted text-on-surface hover:bg-surface-container-high' : 'bg-primary-container text-on-primary border-transparent hover:bg-primary'}" data-toggle-band="${esc(b)}">
            ${isLearning ? 'Tạm dừng' : 'Bật học'}
          </button>
        </div>
      </div>
    `;
  }).join("") + `
      <div class="home-band-card tier-personal">
        <span class="home-band-watermark" aria-hidden="true" lang="zh-Hant">冊</span>
        <div class="flex items-start gap-3 relative z-10">
          <a href="#thu-muc" class="shrink-0 no-underline" tabindex="-1" aria-hidden="true">
            <img src="img/home-personal.jpg" alt="" width="56" height="56" loading="lazy" class="home-band-avatar" onerror="this.onerror=null;this.src='img/icon-192.png'">
          </a>
          <div class="min-w-0 flex-1 flex flex-col gap-1">
            <div class="flex items-center justify-between gap-1.5 flex-wrap">
              <span class="home-band-tier-pill">Sổ riêng</span>
              <span class="home-band-status-pill bg-amber-subtle text-tertiary">Cá nhân</span>
            </div>
            <a href="#thu-muc" class="no-underline">
              <span class="font-headline-md font-semibold home-band-title-link text-base leading-snug block">Sổ từ &amp; Chủ đề</span>
            </a>
          </div>
        </div>
        <div class="text-xs text-on-surface-variant line-clamp-2 relative z-10">
          Từ tự nhập từ bài đọc, hội thoại và ${fmt(topicCount)} bộ từ theo chủ đề đời sống.
        </div>
        <div class="flex flex-wrap items-center gap-1.5 text-xs font-medium relative z-10">
          <span class="px-2 py-0.5 rounded-lg bg-surface-container text-on-surface font-code font-semibold whitespace-nowrap">${fmt(inboxCount)} từ nhập</span>
          <span class="px-2 py-0.5 rounded-lg bg-surface-container text-on-surface font-code font-semibold whitespace-nowrap">${fmt(topicCount)} chủ đề</span>
        </div>
        <div class="flex items-center justify-between pt-2 border-t border-border-subtle text-xs mt-0.5 gap-2 relative z-10">
          <a href="#nhap" class="text-primary hover:underline font-semibold whitespace-nowrap no-underline">Hộp từ nhập →</a>
          <a href="#thu-muc" class="text-secondary hover:underline font-semibold whitespace-nowrap no-underline">Thư mục →</a>
        </div>
      </div>
  `;

  const activeBandFull = activeBands.length ? `Đang bật: ${activeBands.join(", ")}` : "Chưa bật cấp độ TOCFL";
  const activeBandLabel = activeBands.length > 3
    ? `Đang bật: ${activeBands.slice(0, 2).join(", ")} +${activeBands.length - 2}`
    : activeBandFull;

  const todayRec = days30[days30.length - 1];

  setView(`
    <div class="home-dashboard max-w-7xl mx-auto px-margin w-full py-space-lg flex flex-col gap-space-xl">

      <!-- 0. Top Greeting & Instant Quick Search -->
      <section class="home-topbar" aria-label="Chào mừng và tra cứu nhanh">
        <div class="flex flex-col gap-1.5 min-w-0">
          <div class="home-greeting-line">
            <h1 class="home-greeting-title">${greet.vi}, <span class="home-greeting-zh" lang="zh-Hant">${greet.zh}</span></h1>
            <span class="home-pill-badge is-cinnabar">
              <span class="material-symbols-outlined text-[15px]" style="font-variation-settings:'FILL' 1;">local_fire_department</span>
              <span>${summary.current} ngày liên tục</span>
            </span>
            <span class="home-pill-badge ${activeBands.length ? 'is-jade' : ''}" title="${esc(activeBandFull)}">
              <span class="material-symbols-outlined text-[15px]">school</span>
              <span>${esc(activeBandLabel)}</span>
            </span>
          </div>
          <p class="font-body-sm text-body-sm text-on-surface-variant m-0">
            ${allMissionsDone
              ? `Xuất sắc! Bạn đã hoàn thành trọn vẹn <strong class="text-secondary">${totalMissions}/${totalMissions} nhiệm vụ</strong> hôm nay (${fmt(doneToday)} lượt thẻ · ${fmt(grammarToday)} ngữ pháp · ${fmt(dictToday)} chính tả).`
              : c.total
                ? `Hôm nay còn <strong class="text-on-surface">${fmt(c.total)} thẻ</strong> (${fmt(c.due)} ôn · ${fmt(c.fresh)} mới, ~${fmt(estMinutes)} phút)${!task4Done || !task5Done ? ` cùng ${[!task4Done ? 'Ngữ pháp' : '', !task5Done ? 'Chép chính tả' : ''].filter(Boolean).join(' & ')}` : ''}.`
                : completedToday
                  ? `Đã xong hết thẻ hôm nay (${fmt(doneToday)} lượt ôn)${missionsDone < totalMissions ? ` — còn ${totalMissions - missionsDone} nhiệm vụ thực hành để đạt ${totalMissions}/${totalMissions}!` : '!'}`
                  : missionsDone > 0
                    ? `Đã hoàn thành ${missionsDone}/${totalMissions} nhiệm vụ hôm nay — hãy bật thêm cấp độ TOCFL bên dưới hoặc học tiếp Ngữ pháp & Chép chính tả.`
                    : `Chưa có thẻ nào trong lịch hôm nay — hãy bật ít nhất một cấp độ TOCFL bên dưới hoặc bắt đầu với Ngữ pháp & Chép chính tả.`}
          </p>
        </div>

        <div class="home-search-wrap" id="homeQuickSearchWrap">
          <form class="home-search-box" id="homeQuickSearchForm" autocomplete="off">
            <span class="material-symbols-outlined text-outline text-[20px]" aria-hidden="true">search</span>
            <input type="search" id="homeQuickSearch" class="home-search-input" placeholder="Tra nhanh chữ Hán, Pinyin hoặc nghĩa Việt..." aria-label="Tra nhanh từ vựng">
            <button type="submit" class="home-search-btn">Tra từ</button>
          </form>
          <div class="home-search-dropdown" id="homeQuickResults" hidden></div>
        </div>
      </section>

      <!-- 1. Hero Bento Overview: Primary Study Launch + Daily Quote/Idiom -->
      <div class="home-overview">
        <!-- Primary Action: SRS Quick Launch -->
        <section class="home-study-panel p-space-lg rounded-xl bg-paper-card border border-border-subtle shadow-sm flex flex-col justify-between gap-space-md">
          <div class="flex flex-col gap-space-md">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-space-sm">
                <span class="w-1.5 h-5 rounded-full bg-primary-container"></span>
                <h2 class="home-study-title">Học hôm nay</h2>
              </div>
              <span class="font-label-sm text-label-sm ${allMissionsDone || missionsDone > 0 || c.total ? 'text-secondary bg-jade-subtle' : 'text-on-surface-variant bg-paper-muted'} font-semibold px-space-sm py-1 rounded-full flex items-center gap-1.5 whitespace-nowrap" id="homeMissionsBadge">
                <span class="w-1.5 h-1.5 rounded-full ${allMissionsDone || missionsDone > 0 || c.total ? 'bg-secondary' : 'bg-outline'}"></span>
                <span>${allMissionsDone ? `Hoàn thành ${totalMissions}/${totalMissions} ✓` : `${missionsDone}/${totalMissions} nhiệm vụ`}</span>
              </span>
            </div>

            <!-- Card Count Breakdown -->
            <div class="home-study-counts grid grid-cols-3 gap-space-sm">
              <div class="p-3.5 rounded-xl bg-cinnabar-subtle flex flex-col">
                <span class="font-label-sm text-label-sm text-primary font-semibold">TỪ MỚI</span>
                <span class="font-headline-lg text-headline-lg text-primary font-semibold mt-1">${fmt(c.fresh)}</span>
                <span class="font-body-sm text-xs text-on-surface-variant">Mục tiêu ${fmt(targetNew)}/ngày</span>
              </div>
              <div class="p-3.5 rounded-xl bg-amber-subtle flex flex-col">
                <span class="font-label-sm text-label-sm text-tertiary font-semibold">ĐẾN HẠN</span>
                <span class="font-headline-lg text-headline-lg text-tertiary font-semibold mt-1">${fmt(c.due)}</span>
                <span class="font-body-sm text-xs text-on-surface-variant">Thẻ cần ôn</span>
              </div>
              <div class="p-3.5 rounded-xl bg-paper-muted flex flex-col">
                <span class="font-label-sm text-label-sm text-on-surface font-semibold">TỔNG CỘNG</span>
                <span class="font-headline-lg text-headline-lg text-on-surface font-semibold mt-1">${fmt(c.total)}</span>
                <span class="font-body-sm text-xs text-on-surface-variant">${c.total ? `~${fmt(estMinutes)} phút` : '0 phút'}</span>
              </div>
            </div>
          </div>

          <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-space-sm flex-wrap">
            ${(() => {
              const dueMatchCnt = typeof countDueMatchWords === "function" ? countDueMatchWords(c.q) : c.due;
              if (dueMatchCnt > 0) {
                return `
              <button type="button" class="w-full sm:w-auto sm:flex-1 min-h-[48px] px-space-lg py-3 rounded-xl bg-primary-container text-on-primary font-label-md text-label-md font-semibold hover:bg-primary transition-all duration-200 shadow-sm flex items-center justify-center gap-space-xs whitespace-nowrap" id="btn-start-match" title="Ôn nhanh 20 từ/lượt bằng ghép cặp + phát âm Đài Loan">
                <span class="material-symbols-outlined text-[20px]">style</span>
                <span>Ghép cặp ôn nhanh (${fmt(Math.min(20, dueMatchCnt))}/${fmt(dueMatchCnt)})</span>
              </button>
              <button type="button" class="w-full sm:w-auto min-h-[48px] px-space-md py-3 rounded-xl bg-jade-subtle border border-secondary/30 text-secondary font-label-md text-sm font-semibold hover:bg-secondary hover:text-white transition-colors flex items-center justify-center gap-space-xs whitespace-nowrap" id="btn-start-study">
                <span class="material-symbols-outlined text-[19px]">play_circle</span>
                <span>Flashcard (${fmt(c.total)})</span>
              </button>`;
              }
              return `
              <button type="button" class="w-full sm:w-auto sm:flex-1 min-h-[48px] px-space-xl py-3 rounded-xl bg-primary-container text-on-primary font-label-md text-label-md font-semibold hover:bg-primary transition-all duration-200 shadow-sm flex items-center justify-center gap-space-sm" id="btn-start-study">
                <span class="material-symbols-outlined text-[20px]">play_circle</span>
                <span>${c.due ? 'Ôn thẻ đến hạn' : c.fresh ? 'Học thẻ mới' : 'Mở phiên học thêm'}${c.total ? ` (${fmt(c.total)} thẻ)` : ''}</span>
              </button>
              <button type="button" class="w-full sm:w-auto min-h-[48px] px-space-md py-3 rounded-xl bg-jade-subtle border border-secondary/30 text-secondary font-label-md text-sm font-semibold hover:bg-secondary hover:text-white transition-colors flex items-center justify-center gap-space-xs whitespace-nowrap" id="btn-start-match" title="Ôn ghép cặp nhanh 20 từ có âm thanh">
                <span class="material-symbols-outlined text-[19px]">style</span>
                <span>Ghép cặp 20 từ</span>
              </button>`;
            })()}
            <button type="button" class="w-full sm:w-auto min-h-[48px] px-space-md py-3 rounded-xl bg-paper-muted border border-border-subtle text-on-surface font-label-md text-label-md font-medium hover:bg-surface-container-high transition-colors flex items-center justify-center gap-space-xs" id="btnToggleGoalEdit" aria-expanded="false" aria-controls="goalEditBox">
              <span class="material-symbols-outlined text-[18px] text-outline">tune</span>
              <span>Mục tiêu</span>
            </button>
          </div>

          <!-- Collapsible Goal Edit Box -->
          <div class="p-space-md rounded-xl bg-surface-container-low border border-border-subtle flex flex-col gap-space-md" id="goalEditBox" hidden>
            <div class="flex items-center justify-between flex-wrap gap-2">
              <span class="font-label-md text-sm font-semibold text-on-surface">Đặt mục tiêu mỗi ngày</span>
              <span class="text-xs text-on-surface-variant">Tăng giảm linh hoạt theo quỹ thời gian của bạn</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-space-md">
              <div class="bg-paper-card p-3 rounded-xl border border-border-subtle flex flex-col gap-2">
                <label for="goalNewCards" class="text-xs font-semibold text-on-surface-variant">Thẻ mới mỗi ngày (1–200):</label>
                <div class="flex items-center gap-2">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-cinnabar-subtle text-primary font-bold text-base flex items-center justify-center btn-stepper" data-step="new" data-delta="-5" aria-label="Giảm 5 thẻ mới">−</button>
                  <input type="number" id="goalNewCards" min="1" max="200" value="${targetNew}" class="flex-1 min-w-0 w-full py-1.5 px-2 text-center rounded-lg bg-paper-base border border-border-subtle font-code font-bold text-primary text-base">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-cinnabar-subtle text-primary font-bold text-base flex items-center justify-center btn-stepper" data-step="new" data-delta="5" aria-label="Tăng 5 thẻ mới">+</button>
                </div>
              </div>
              <div class="bg-paper-card p-3 rounded-xl border border-border-subtle flex flex-col gap-2">
                <label for="goalReviewCards" class="text-xs font-semibold text-on-surface-variant">Chỉ tiêu ôn mỗi ngày (5–500):</label>
                <div class="flex items-center gap-2">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-jade-subtle text-secondary font-bold text-base flex items-center justify-center btn-stepper" data-step="rev" data-delta="-10" aria-label="Giảm 10 thẻ ôn">−</button>
                  <input type="number" id="goalReviewCards" min="5" max="500" value="${targetRev}" class="flex-1 min-w-0 w-full py-1.5 px-2 text-center rounded-lg bg-paper-base border border-border-subtle font-code font-bold text-secondary text-base">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-jade-subtle text-secondary font-bold text-base flex items-center justify-center btn-stepper" data-step="rev" data-delta="10" aria-label="Tăng 10 thẻ ôn">+</button>
                </div>
              </div>
              <div class="bg-paper-card p-3 rounded-xl border border-border-subtle flex flex-col gap-2">
                <label for="goalGrammarDay" class="text-xs font-semibold text-on-surface-variant">Ngữ pháp mỗi ngày (1–20 mẫu):</label>
                <div class="flex items-center gap-2">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-cinnabar-subtle text-primary font-bold text-base flex items-center justify-center btn-stepper" data-step="gram" data-delta="-1" aria-label="Giảm 1 mẫu ngữ pháp">−</button>
                  <input type="number" id="goalGrammarDay" min="1" max="20" value="${targetGrammar}" class="flex-1 min-w-0 w-full py-1.5 px-2 text-center rounded-lg bg-paper-base border border-border-subtle font-code font-bold text-primary text-base">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-cinnabar-subtle text-primary font-bold text-base flex items-center justify-center btn-stepper" data-step="gram" data-delta="1" aria-label="Tăng 1 mẫu ngữ pháp">+</button>
                </div>
              </div>
              <div class="bg-paper-card p-3 rounded-xl border border-border-subtle flex flex-col gap-2">
                <label for="goalDictDay" class="text-xs font-semibold text-on-surface-variant">Chép chính tả mỗi ngày (1–10 bài):</label>
                <div class="flex items-center gap-2">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-jade-subtle text-secondary font-bold text-base flex items-center justify-center btn-stepper" data-step="dict" data-delta="-1" aria-label="Giảm 1 bài chính tả">−</button>
                  <input type="number" id="goalDictDay" min="1" max="10" value="${targetDict}" class="flex-1 min-w-0 w-full py-1.5 px-2 text-center rounded-lg bg-paper-base border border-border-subtle font-code font-bold text-secondary text-base">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-jade-subtle text-secondary font-bold text-base flex items-center justify-center btn-stepper" data-step="dict" data-delta="1" aria-label="Tăng 1 bài chính tả">+</button>
                </div>
              </div>
              <div class="bg-paper-card p-3 rounded-xl border border-border-subtle flex flex-col gap-2">
                <label for="goalWriteDay" class="text-xs font-semibold text-on-surface-variant">Luyện viết mỗi ngày (1–50 chữ):</label>
                <div class="flex items-center gap-2">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-cinnabar-subtle text-primary font-bold text-base flex items-center justify-center btn-stepper" data-step="write" data-delta="-1" aria-label="Giảm 1 chữ luyện viết">−</button>
                  <input type="number" id="goalWriteDay" min="1" max="50" value="${targetWrite}" class="flex-1 min-w-0 w-full py-1.5 px-2 text-center rounded-lg bg-paper-base border border-border-subtle font-code font-bold text-primary text-base">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-cinnabar-subtle text-primary font-bold text-base flex items-center justify-center btn-stepper" data-step="write" data-delta="1" aria-label="Tăng 1 chữ luyện viết">+</button>
                </div>
              </div>
              <div class="bg-paper-card p-3 rounded-xl border border-border-subtle flex flex-col gap-2">
                <label for="goalTrapsDay" class="text-xs font-semibold text-on-surface-variant">Luyện bẫy TOCFL (3–50 câu):</label>
                <div class="flex items-center gap-2">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-jade-subtle text-secondary font-bold text-base flex items-center justify-center btn-stepper" data-step="traps" data-delta="-2" aria-label="Giảm 2 câu bẫy TOCFL">−</button>
                  <input type="number" id="goalTrapsDay" min="3" max="50" value="${targetTraps}" class="flex-1 min-w-0 w-full py-1.5 px-2 text-center rounded-lg bg-paper-base border border-border-subtle font-code font-bold text-secondary text-base">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-jade-subtle text-secondary font-bold text-base flex items-center justify-center btn-stepper" data-step="traps" data-delta="2" aria-label="Tăng 2 câu bẫy TOCFL">+</button>
                </div>
              </div>
              <div class="bg-paper-card p-3 rounded-xl border border-border-subtle flex flex-col gap-2">
                <label for="goalListenDay" class="text-xs font-semibold text-on-surface-variant">Luyện tai Đài Loan (3–50 lượt):</label>
                <div class="flex items-center gap-2">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-cinnabar-subtle text-primary font-bold text-base flex items-center justify-center btn-stepper" data-step="listen" data-delta="-2" aria-label="Giảm 2 lượt luyện tai">−</button>
                  <input type="number" id="goalListenDay" min="3" max="50" value="${targetListen}" class="flex-1 min-w-0 w-full py-1.5 px-2 text-center rounded-lg bg-paper-base border border-border-subtle font-code font-bold text-primary text-base">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-cinnabar-subtle text-primary font-bold text-base flex items-center justify-center btn-stepper" data-step="listen" data-delta="2" aria-label="Tăng 2 lượt luyện tai">+</button>
                </div>
              </div>
              <div class="bg-paper-card p-3 rounded-xl border border-border-subtle flex flex-col gap-2">
                <label for="goalExamDay" class="text-xs font-semibold text-on-surface-variant">Thi thử / Ôn lỗi (1–5 lượt):</label>
                <div class="flex items-center gap-2">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-jade-subtle text-secondary font-bold text-base flex items-center justify-center btn-stepper" data-step="exam" data-delta="-1" aria-label="Giảm 1 lượt thi thử">−</button>
                  <input type="number" id="goalExamDay" min="1" max="5" value="${targetExam}" class="flex-1 min-w-0 w-full py-1.5 px-2 text-center rounded-lg bg-paper-base border border-border-subtle font-code font-bold text-secondary text-base">
                  <button type="button" class="w-9 h-9 shrink-0 rounded-lg bg-surface-container hover:bg-jade-subtle text-secondary font-bold text-base flex items-center justify-center btn-stepper" data-step="exam" data-delta="1" aria-label="Tăng 1 lượt thi thử">+</button>
                </div>
              </div>
            </div>
            <div class="flex items-center gap-2 flex-wrap text-xs">
              <span class="text-on-surface-variant font-medium">Gợi ý nhanh:</span>
              <button type="button" class="px-2.5 py-1.5 rounded-lg bg-paper-card hover:bg-jade-subtle text-secondary border border-border-subtle btn-preset font-semibold" data-new="8" data-rev="30" data-gram="2" data-dict="1" data-write="5" data-traps="10" data-listen="8" data-exam="1">Tiêu chuẩn Band B</button>
              <button type="button" class="px-2.5 py-1.5 rounded-lg bg-paper-card hover:bg-surface-container text-on-surface border border-border-subtle btn-preset" data-new="5" data-rev="20" data-gram="1" data-dict="1" data-write="3" data-traps="5" data-listen="5" data-exam="1">Nhẹ nhàng</button>
              <button type="button" class="px-2.5 py-1.5 rounded-lg bg-paper-card hover:bg-cinnabar-subtle text-primary border border-border-subtle btn-preset font-semibold" data-new="20" data-rev="50" data-gram="3" data-dict="2" data-write="10" data-traps="15" data-listen="12" data-exam="1">Tăng tốc</button>
            </div>
            <div class="flex items-center justify-between pt-2 border-t border-border-subtle">
              <span class="text-xs text-secondary font-semibold" id="goalSaveMsg" role="status"></span>
              <div class="flex items-center gap-2">
                <button type="button" class="px-3 py-1.5 rounded-lg text-xs font-medium text-on-surface-variant hover:text-on-surface" id="btnCancelGoal">Đóng</button>
                <button type="button" class="px-4 py-1.5 rounded-lg text-xs font-semibold bg-primary-container text-on-primary hover:bg-primary shadow-sm" id="btnSaveGoal">Lưu mục tiêu</button>
              </div>
            </div>
          </div>

          <!-- 5 Daily Missions (3 Flashcards + 2 Skills: Grammar & Dictation) -->
          <div class="grid grid-cols-1 sm:grid-cols-6 gap-space-sm pt-2 border-t border-border-subtle" id="homeMissionsGrid">
            <a href="#hoc" class="home-mission-card sm:col-span-2 ${task1Done ? 'is-done' : ''}" data-mission="streak" title="Trả lời ít nhất 1 thẻ flashcard để giữ chuỗi">
              <div class="flex items-center justify-between text-xs gap-1">
                <span class="font-semibold text-on-surface truncate">${task1Done ? '✓ ' : ''}Giữ chuỗi</span>
                <span class="font-code font-bold shrink-0 ${task1Done ? 'text-secondary' : 'text-primary'}">${task1Pct}%</span>
              </div>
              <div class="home-mission-bar"><span style="width:${task1Pct}%"></span></div>
            </a>
            <a href="#hoc/ghep-cap" class="home-mission-card sm:col-span-2 ${task2Done ? 'is-done' : ''}" data-mission="review" title="Ôn thẻ đến hạn nhanh bằng ghép cặp 20 từ">
              <div class="flex items-center justify-between text-xs gap-1">
                <span class="font-semibold text-on-surface truncate">${task2Done ? '✓ ' : ''}Ôn thẻ (${fmt(reviewedToday)}/${fmt(targetRev)})</span>
                <span class="font-code font-bold shrink-0 ${task2Done ? 'text-secondary' : 'text-primary'}">${task2Pct}%</span>
              </div>
              <div class="home-mission-bar"><span style="width:${task2Pct}%"></span></div>
            </a>
            <a href="#hoc" class="home-mission-card sm:col-span-2 ${task3Done ? 'is-done' : ''}" data-mission="new" title="Học từ mới trong lịch hôm nay">
              <div class="flex items-center justify-between text-xs gap-1">
                <span class="font-semibold text-on-surface truncate">${task3Done ? '✓ ' : ''}Từ mới (${fmt(st.newCards)}/${fmt(targetNew)})</span>
                <span class="font-code font-bold shrink-0 ${task3Done ? 'text-secondary' : 'text-primary'}">${task3Pct}%</span>
              </div>
              <div class="home-mission-bar"><span style="width:${task3Pct}%"></span></div>
            </a>
            <a href="#ngu-phap" class="home-mission-card sm:col-span-3 ${task4Done ? 'is-done' : ''}" data-mission="grammar" title="Học và đánh dấu hoàn thành mẫu ngữ pháp TOCFL">
              <div class="flex items-center justify-between text-xs gap-1.5">
                <span class="font-semibold text-on-surface inline-flex items-center gap-1 min-w-0 truncate">
                  <span class="material-symbols-outlined text-[15px] shrink-0 ${task4Done ? 'text-secondary' : 'text-primary'}" aria-hidden="true">${task4Done ? 'check_circle' : 'menu_book'}</span>
                  <span class="truncate">Ngữ pháp (${fmt(grammarToday)}/${fmt(targetGrammar)} mẫu)</span>
                </span>
                <span class="font-code font-bold shrink-0 ${task4Done ? 'text-secondary' : 'text-primary'}">${task4Pct}%</span>
              </div>
              <div class="home-mission-bar"><span style="width:${task4Pct}%"></span></div>
              <div class="flex items-center justify-between gap-1.5 text-[11px] text-on-surface-variant">
                <span class="truncate">${task4Done ? (grammarToday >= targetGrammar ? 'Đã đạt mục tiêu hôm nay' : 'Đã xong toàn bộ ngữ pháp') : (grammarToday === 0 && grammarTotalDone > 0 ? `Còn ${fmt(targetGrammar)} mẫu hôm nay · tổng xong ${fmt(grammarTotalDone)}` : `Còn ${fmt(Math.max(0, targetGrammar - grammarToday))} mẫu cần học`)}</span>
                <span class="font-semibold shrink-0 whitespace-nowrap ${task4Done ? 'text-secondary' : 'text-primary'}">${task4Done ? '✓ Xong' : 'Học ngay →'}</span>
              </div>
            </a>
            <a href="#chinh-ta" class="home-mission-card sm:col-span-3 ${task5Done ? 'is-done' : ''}" data-mission="dictation" title="Hoàn thành bài nghe chép chính tả Đài Loan">
              <div class="flex items-center justify-between text-xs gap-1.5">
                <span class="font-semibold text-on-surface inline-flex items-center gap-1 min-w-0 truncate">
                  <span class="material-symbols-outlined text-[15px] shrink-0 ${task5Done ? 'text-secondary' : 'text-primary'}" aria-hidden="true">${task5Done ? 'check_circle' : 'edit_note'}</span>
                  <span class="truncate">Chép chính tả (${fmt(dictToday)}/${fmt(targetDict)} bài)</span>
                </span>
                <span class="font-code font-bold shrink-0 ${task5Done ? 'text-secondary' : 'text-primary'}">${task5Pct}%</span>
              </div>
              <div class="home-mission-bar"><span style="width:${task5Pct}%"></span></div>
              <div class="flex items-center justify-between gap-1.5 text-[11px] text-on-surface-variant">
                <span class="truncate">${task5Done ? (dictToday >= targetDict ? 'Đã đạt mục tiêu hôm nay' : 'Đã xong toàn bộ bài nghe') : (dictToday === 0 && dictCompletedTopics > 0 ? `Còn ${fmt(targetDict)} bài hôm nay · tổng xong ${fmt(dictCompletedTopics)}` : `Còn ${fmt(Math.max(0, targetDict - dictToday))} bài cần xong`)}</span>
                <span class="font-semibold shrink-0 whitespace-nowrap ${task5Done ? 'text-secondary' : 'text-primary'}">${task5Done ? '✓ Xong' : 'Luyện nghe →'}</span>
              </div>
            </a>
            <!-- 4 New Practice Missions: Writing, TOCFL Traps, Taiwan Listening & Tone Lab, Mock Exam & Mistake Review -->
            <a href="#luyen-viet" class="home-mission-card sm:col-span-3 ${task6Done ? 'is-done' : ''}" data-mission="writing" title="Luyện viết chữ Phồn thể hoặc hoàn thành 1 bài viết đoạn">
              <div class="flex items-center justify-between text-xs gap-1.5">
                <span class="font-semibold text-on-surface inline-flex items-center gap-1 min-w-0 truncate">
                  <span class="material-symbols-outlined text-[15px] shrink-0 ${task6Done ? 'text-secondary' : 'text-primary'}" aria-hidden="true">${task6Done ? 'check_circle' : 'draw'}</span>
                  <span class="truncate">Luyện viết (${fmt(writeCharsToday)}/${fmt(targetWrite)} chữ)</span>
                </span>
                <span class="font-code font-bold shrink-0 ${task6Done ? 'text-secondary' : 'text-primary'}">${task6Pct}%</span>
              </div>
              <div class="home-mission-bar"><span style="width:${task6Pct}%"></span></div>
              <div class="flex items-center justify-between gap-1.5 text-[11px] text-on-surface-variant">
                <span class="truncate">${task6Done ? (writePromptsToday >= 1 ? `Đã xong ${fmt(writePromptsToday)} bài viết đoạn hôm nay` : 'Đã đạt mục tiêu viết chữ hôm nay') : `Viết thêm ${fmt(Math.max(0, targetWrite - writeCharsToday))} chữ hoặc xong 1 bài`}</span>
                <span class="font-semibold shrink-0 whitespace-nowrap ${task6Done ? 'text-secondary' : 'text-primary'}">${task6Done ? '✓ Xong' : 'Viết ngay →'}</span>
              </div>
            </a>
            <a href="#luyen-bay" class="home-mission-card sm:col-span-3 ${task7Done ? 'is-done' : ''}" data-mission="traps" title="Luyện phản xạ phân biệt từ dễ nhầm, bắt lỗi ngữ pháp & 形近字">
              <div class="flex items-center justify-between text-xs gap-1.5">
                <span class="font-semibold text-on-surface inline-flex items-center gap-1 min-w-0 truncate">
                  <span class="material-symbols-outlined text-[15px] shrink-0 ${task7Done ? 'text-secondary' : 'text-primary'}" aria-hidden="true">${task7Done ? 'check_circle' : 'rule'}</span>
                  <span class="truncate">Luyện bẫy TOCFL (${fmt(trapsToday)}/${fmt(targetTraps)} câu)</span>
                </span>
                <span class="font-code font-bold shrink-0 ${task7Done ? 'text-secondary' : 'text-primary'}">${task7Pct}%</span>
              </div>
              <div class="home-mission-bar"><span style="width:${task7Pct}%"></span></div>
              <div class="flex items-center justify-between gap-1.5 text-[11px] text-on-surface-variant">
                <span class="truncate">${task7Done ? 'Đã đạt mục tiêu né bẫy hôm nay' : `Còn ${fmt(Math.max(0, targetTraps - trapsToday))} câu phân biệt & bắt lỗi`}</span>
                <span class="font-semibold shrink-0 whitespace-nowrap ${task7Done ? 'text-secondary' : 'text-primary'}">${task7Done ? '✓ Xong' : 'Luyện bẫy →'}</span>
              </div>
            </a>
            <a href="#luyen-nghe" class="home-mission-card sm:col-span-3 ${task8Done ? 'is-done' : ''}" data-mission="listening" title="Luyện tai giọng Đài Loan (thanh điệu/cặp âm) hoặc xong 1 bài nghe hiểu TOCFL">
              <div class="flex items-center justify-between text-xs gap-1.5">
                <span class="font-semibold text-on-surface inline-flex items-center gap-1 min-w-0 truncate">
                  <span class="material-symbols-outlined text-[15px] shrink-0 ${task8Done ? 'text-secondary' : 'text-primary'}" aria-hidden="true">${task8Done ? 'check_circle' : 'hearing'}</span>
                  <span class="truncate">Luyện tai &amp; Nghe (${fmt(listenTonesToday)}/${fmt(targetListen)} lượt)</span>
                </span>
                <span class="font-code font-bold shrink-0 ${task8Done ? 'text-secondary' : 'text-primary'}">${task8Pct}%</span>
              </div>
              <div class="home-mission-bar"><span style="width:${task8Pct}%"></span></div>
              <div class="flex items-center justify-between gap-1.5 text-[11px] text-on-surface-variant">
                <span class="truncate">${task8Done ? (listenDrillsToday >= 1 ? `Đã xong ${fmt(listenDrillsToday)} bài nghe hiểu hôm nay` : 'Đã đạt mục tiêu luyện tai hôm nay') : `Còn ${fmt(Math.max(0, targetListen - listenTonesToday))} lượt cặp âm hoặc 1 bài nghe`}</span>
                <span class="font-semibold shrink-0 whitespace-nowrap ${task8Done ? 'text-secondary' : 'text-primary'}">${task8Done ? '✓ Xong' : 'Luyện tai →'}</span>
              </div>
            </a>
            <a href="#thi-thu" class="home-mission-card sm:col-span-3 ${task9Done ? 'is-done' : ''}" data-mission="exam" title="Nộp đề thi thử TOCFL hoặc tạo bộ ôn yếu từ câu sai">
              <div class="flex items-center justify-between text-xs gap-1.5">
                <span class="font-semibold text-on-surface inline-flex items-center gap-1 min-w-0 truncate">
                  <span class="material-symbols-outlined text-[15px] shrink-0 ${task9Done ? 'text-secondary' : 'text-primary'}" aria-hidden="true">${task9Done ? 'check_circle' : 'assignment_turned_in'}</span>
                  <span class="truncate">Thi thử &amp; Ôn lỗi (${fmt(examToday)}/${fmt(targetExam)} lượt)</span>
                </span>
                <span class="font-code font-bold shrink-0 ${task9Done ? 'text-secondary' : 'text-primary'}">${task9Pct}%</span>
              </div>
              <div class="home-mission-bar"><span style="width:${task9Pct}%"></span></div>
              <div class="flex items-center justify-between gap-1.5 text-[11px] text-on-surface-variant">
                <span class="truncate">${task9Done ? 'Đã hoàn thành phiên luyện đề hôm nay' : 'Làm đề Band B hoặc gom câu sai ôn yếu'}</span>
                <span class="font-semibold shrink-0 whitespace-nowrap ${task9Done ? 'text-secondary' : 'text-primary'}">${task9Done ? '✓ Xong' : 'Vào phòng thi →'}</span>
              </div>
            </a>
          </div>
        </section>

        <!-- Unified Daily Quote & Idiom Card -->
        <section class="home-daily-card" aria-label="Câu hay và thành ngữ mỗi ngày">
          <div class="home-daily-banner">
            <img alt="Thư viện cổ Đài Loan" src="img/trang-chu-dai-loan.jpg" onerror="this.style.display='none'">
            <div class="home-daily-banner-overlay">
              <span class="home-daily-source" id="homeQuoteSource">${esc(dailyQ.src)}</span>
              <div>
                <span class="font-headline-md text-base text-white font-semibold" lang="zh-Hant">臺灣華語 · 每日一句</span>
                <p class="text-xs text-white/90 m-0">Phồn thể chuẩn Đài Loan • Pīnyīn</p>
              </div>
            </div>
          </div>

          <div class="home-daily-body">
            <div class="flex flex-col gap-2">
              <div class="flex items-start justify-between gap-2">
                <h2 lang="zh-Hant" class="home-quote-hanzi" id="homeQuoteZh">${esc(dailyQ.zh)}</h2>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button type="button" class="home-icon-btn is-audio" id="homeQuoteAudio" data-say="${esc(dailyQ.zh)}" title="Nghe phát âm giọng Đài Loan" aria-label="Nghe phát âm câu hôm nay">
                    <span class="material-symbols-outlined text-[20px]">volume_up</span>
                  </button>
                  <button type="button" class="home-icon-btn" id="homeQuoteNext" title="Xem câu / thành ngữ khác" aria-label="Đổi câu khác">
                    <span class="material-symbols-outlined text-[19px]">refresh</span>
                  </button>
                </div>
              </div>
              <p class="font-code text-sm text-primary font-semibold m-0" id="homeQuotePy">${esc(dailyQ.py)}</p>
              <p class="text-xs text-outline m-0" id="homeQuoteHv">Hán Việt: <em>${esc(dailyQ.hv)}</em></p>
              <p class="font-body-md text-sm text-on-surface-variant m-0 mt-1" id="homeQuoteVn">"${esc(dailyQ.vn)}"</p>
            </div>

            <div class="flex items-center justify-between pt-3 border-t border-border-subtle gap-2 flex-wrap">
              <span class="text-xs text-outline font-code" id="homeQuoteIndex">Câu ${quoteIdx + 1}/${HOME_DAILY_QUOTES.length}</span>
              <a href="${dailyLookupHref}" id="homeQuoteLookup" class="text-xs font-semibold text-primary hover:underline no-underline inline-flex items-center gap-1">
                <span>Tra chi tiết từ này</span>
                <span class="material-symbols-outlined text-[16px]">arrow_forward</span>
              </a>
            </div>
          </div>
        </section>
      </div>

      <!-- 2. Key Metrics Bento Row (4 Cards) -->
      <section aria-label="Thống kê học tập" class="home-metrics grid grid-cols-2 lg:grid-cols-4 gap-space-md">
        <div class="home-metric-card">
          <div class="flex items-center justify-between gap-2">
            <span class="font-label-md text-label-md text-on-surface-variant">Chuỗi liên tục</span>
            <div class="w-9 h-9 rounded-lg bg-cinnabar-subtle flex items-center justify-center shrink-0">
              <span class="material-symbols-outlined text-[20px] text-primary" style="font-variation-settings:'FILL' 1;">local_fire_department</span>
            </div>
          </div>
          <div class="mt-space-md">
            <div class="flex items-baseline gap-space-xs">
              <span class="font-display text-display text-on-surface">${summary.current}</span>
              <span class="font-label-md text-label-md text-on-surface-variant font-medium">ngày</span>
            </div>
            <p class="font-body-sm text-xs text-secondary mt-1 mb-0 flex items-center gap-1">
              <span class="material-symbols-outlined text-[15px]">trending_up</span>
              <span>Kỷ lục: ${summary.longest} ngày</span>
            </p>
          </div>
        </div>

        <a href="#thu-muc" class="home-metric-card">
          <div class="flex items-center justify-between gap-2">
            <span class="font-label-md text-label-md text-on-surface-variant">Từ đã học</span>
            <div class="w-9 h-9 rounded-lg bg-jade-subtle flex items-center justify-center shrink-0">
              <span class="material-symbols-outlined text-[20px] text-secondary" style="font-variation-settings:'FILL' 1;">auto_stories</span>
            </div>
          </div>
          <div class="mt-space-md">
            <div class="flex items-baseline gap-space-xs">
              <span class="font-display text-display text-on-surface">${fmt(learned)}</span>
              <span class="font-label-md text-label-md text-on-surface-variant font-medium">từ</span>
            </div>
            <p class="font-body-sm text-xs text-on-surface-variant mt-1 mb-0">
              ${fmt(lv[4] + lv[5])} từ thuộc lòng &amp; thông thạo
            </p>
          </div>
        </a>

        <div class="home-metric-card">
          <div class="flex items-center justify-between gap-2">
            <span class="font-label-md text-label-md text-on-surface-variant">Mục tiêu hôm nay</span>
            <div class="w-9 h-9 rounded-lg bg-amber-subtle flex items-center justify-center shrink-0">
              <span class="material-symbols-outlined text-[20px] text-tertiary" style="font-variation-settings:'FILL' 1;">pie_chart</span>
            </div>
          </div>
          <div class="mt-space-md">
            <div class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <div class="flex items-baseline gap-0.5">
                <span class="font-display text-display text-on-surface">${pctOverall}</span>
                <span class="font-label-md text-label-md text-on-surface-variant font-medium">%</span>
              </div>
              <span class="font-code text-xs text-on-surface-variant whitespace-nowrap">${missionsDone}/${totalMissions} nhiệm vụ</span>
            </div>
            <div class="w-full h-1.5 rounded-full bg-surface-container mt-2 overflow-hidden">
              <div class="h-full ${pctOverall >= 100 ? 'bg-secondary' : 'bg-primary-container'} rounded-full transition-all duration-500" style="width:${pctOverall}%;"></div>
            </div>
          </div>
        </div>

        <div class="home-metric-card">
          <div class="flex items-center justify-between gap-2">
            <span class="font-label-md text-label-md text-on-surface-variant">Thời gian hôm nay</span>
            <div class="w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center shrink-0">
              <span class="material-symbols-outlined text-[20px] text-on-surface-variant">timer</span>
            </div>
          </div>
          <div class="mt-space-md">
            <div class="flex items-baseline gap-space-xs">
              <span class="font-display text-display text-on-surface">${fmt(studyMinutes)}</span>
              <span class="font-label-md text-label-md text-on-surface-variant font-medium">phút</span>
            </div>
            <p class="font-body-sm text-xs text-secondary mt-1 mb-0 flex items-center gap-1">
              <span class="material-symbols-outlined text-[15px]">check_circle</span>
              <span>Tổng ${fmt(summary.answers)} lượt ôn</span>
            </p>
          </div>
        </div>
      </section>

      <!-- 3. Progress & Activity Bento: Active Pathway + Memory Levels (Left) | 30-Day Interactive Heatmap (Right) -->
      <div class="home-progress-bento">
        <section class="p-space-lg rounded-xl bg-paper-card border border-border-subtle shadow-sm flex flex-col justify-between gap-space-md">
          <div class="flex flex-col gap-space-md">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-space-sm min-w-0">
                <span class="w-1.5 h-5 rounded-full bg-secondary shrink-0"></span>
                <h2 class="font-headline-md text-headline-md text-on-surface m-0">Lộ trình &amp; Mức nhớ</h2>
              </div>
              <a href="#thu-muc" class="text-primary hover:underline text-xs font-semibold shrink-0 whitespace-nowrap no-underline">Tất cả →</a>
            </div>

            <div class="flex flex-col gap-2.5">
              ${pathwayHTML}
            </div>
          </div>

          <div class="flex flex-col gap-2.5 pt-3 border-t border-border-subtle">
            <div class="flex items-center justify-between gap-2 flex-wrap text-xs">
              <span class="font-semibold text-on-surface">Phân bổ mức nhớ (bấm để lọc từ)</span>
              <span class="font-code text-on-surface-variant whitespace-nowrap">${fmt(learned)} từ đã học</span>
            </div>
            <div class="home-mastery-bar" aria-label="Thanh phân bổ 5 mức nhớ">${masteryBarHTML}</div>
            <div class="home-mastery-chips">${masteryChipsHTML}</div>
          </div>
        </section>

        <section class="p-space-lg rounded-xl bg-paper-card border border-border-subtle shadow-sm flex flex-col justify-between gap-space-md">
          <div class="flex flex-col gap-space-md">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div class="flex items-center gap-space-sm">
                <span class="w-1.5 h-5 rounded-full bg-primary-container shrink-0"></span>
                <h2 class="font-headline-md text-headline-md text-on-surface m-0">Nhịp điệu 30 ngày qua</h2>
              </div>
              <div class="flex items-center gap-1.5 text-xs text-on-surface-variant whitespace-nowrap">
                <span>Ít</span>
                <span class="heat-legend-dot heat-0" aria-hidden="true"></span>
                <span class="heat-legend-dot heat-1" aria-hidden="true"></span>
                <span class="heat-legend-dot heat-2" aria-hidden="true"></span>
                <span class="heat-legend-dot heat-3" aria-hidden="true"></span>
                <span>≥ 60</span>
              </div>
            </div>

            <div class="home-activity-grid" id="homeHeatGrid" role="group" aria-label="Số lượt ôn trong 30 ngày qua">
              ${days30.map((d) => {
                const lvlCls = d.revs >= 60 ? "heat-3" : d.revs >= 30 ? "heat-2" : d.revs > 0 ? "heat-1" : "heat-0";
                return `<button type="button" class="heat-cell ${lvlCls}${d.isToday ? ' heat-today heat-selected' : ''}" data-day-idx="${d.idx}" title="${d.isToday ? 'Hôm nay' : `Ngày ${d.date}/${d.month}`}: ${d.revs} lượt ôn (${d.fresh} thẻ mới)" aria-label="${d.isToday ? 'Hôm nay' : `Ngày ${d.date} tháng ${d.month}`}: ${d.revs} lượt ôn">${d.date}</button>`;
              }).join("")}
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <div class="home-heat-detail" id="homeHeatDetail" role="status">
              <span><strong>Hôm nay (${todayRec.wd}, ${todayRec.date}/${todayRec.month})</strong></span>
              <span class="font-code text-on-surface"><strong>${fmt(todayRec.revs)}</strong> lượt ôn · <strong>${fmt(todayRec.fresh)}</strong> thẻ mới</span>
            </div>
            <div class="home-heat-stats">
              <div class="home-heat-stat">
                <span class="text-xs text-on-surface-variant">7 ngày qua</span>
                <strong class="font-code text-sm text-on-surface">${fmt(weekTotalRevs)} lượt</strong>
              </div>
              <div class="home-heat-stat">
                <span class="text-xs text-on-surface-variant">30 ngày qua</span>
                <strong class="font-code text-sm text-on-surface">${fmt(monthTotalRevs)} lượt</strong>
              </div>
              <div class="home-heat-stat">
                <span class="text-xs text-on-surface-variant">Chuyên cần</span>
                <strong class="font-code text-sm text-secondary">${activeDays30}/30 (${habitPct}%)</strong>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- 3b. B4: 7-Day SRS Workload Forecast -->
      <section class="p-3.5 sm:p-space-lg rounded-xl bg-paper-card border border-border-subtle shadow-sm flex flex-col gap-space-md" id="homeForecastCard" aria-label="Dự báo khối lượng ôn 7 ngày tới">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div class="flex items-center gap-space-sm min-w-0">
            <span class="w-1.5 h-5 rounded-full bg-tertiary shrink-0"></span>
            <h2 class="font-headline-md text-headline-md text-on-surface m-0">Dự báo khối lượng ôn 7 ngày tới</h2>
          </div>
          <div class="flex items-center gap-2 flex-wrap text-xs">
            <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-paper-base border border-border-subtle text-on-surface-variant font-code">
              <span class="home-forecast-legend-dash" aria-hidden="true"></span>
              <span>Mục tiêu: <strong class="text-on-surface">${fmt(targetRev)}</strong> thẻ/ngày</span>
            </span>
            <a href="#cai-dat" class="min-h-[40px] inline-flex items-center px-2.5 py-1 rounded-lg text-primary hover:bg-cinnabar-subtle font-semibold no-underline transition-colors">Đổi mục tiêu →</a>
          </div>
        </div>

        <div class="home-forecast-chart-wrap">
          <div class="home-forecast-bars" id="homeForecastGrid" role="group" aria-label="Biểu đồ số thẻ đến hạn ôn trong 7 ngày tới">
            <div class="home-forecast-target-line" style="bottom: calc(var(--fc-bottom) + (${forecastTargetPct} * var(--fc-inner-h) / 100));" aria-hidden="true"></div>
            ${forecast7.days.map((d) => {
              const isOver = d.cards > targetRev;
              const minBarPct = isOver ? 8 : Math.min(8, Math.max(3, forecastTargetPct));
              const barPct = d.cards > 0 ? Math.max(minBarPct, Math.round((d.cards / forecastScaleMax) * 100)) : 0;
              const barCls = d.cards === 0 ? "is-empty" : (isOver ? "is-overload" : (d.isToday ? "is-today" : "is-normal"));
              return `
                <button type="button" class="home-forecast-col${d.isToday ? " is-selected" : ""}" data-forecast-idx="${d.idx}" aria-pressed="${d.isToday}" title="${esc(d.label)}: ${fmt(d.cards)} thẻ (${fmt(d.words)} từ)" aria-label="${esc(d.label)}: ${fmt(d.cards)} thẻ, ${fmt(d.words)} từ">
                  <span class="home-forecast-val font-code${isOver ? " text-primary" : (d.cards > 0 ? " text-on-surface" : " text-outline")}">${fmtForecastShort(d.cards)}</span>
                  <span class="home-forecast-track">
                    <span class="home-forecast-fill ${barCls}" style="height:${d.cards > 0 ? `${barPct}%` : "4px"}"></span>
                  </span>
                  <span class="home-forecast-day${d.isToday ? " is-today" : ""}">${esc(d.shortLabel)}</span>
                  <span class="home-forecast-date font-code">${d.date}/${d.month}</span>
                </button>
              `;
            }).join("")}
          </div>
        </div>

        <div class="home-heat-detail" id="homeForecastDetail" role="status">
          ${renderForecastDetailHTML(forecast7.days[0])}
        </div>

        <div class="grid grid-cols-1 md:grid-cols-12 gap-3 items-stretch">
          <div class="md:col-span-7 home-heat-stats">
            <div class="home-heat-stat">
              <span class="text-xs text-on-surface-variant">Tổng 7 ngày</span>
              <strong class="font-code text-sm text-on-surface">${fmt(forecast7.totalCards)} thẻ</strong>
            </div>
            <div class="home-heat-stat">
              <span class="text-xs text-on-surface-variant">Trung bình/ngày</span>
              <strong class="font-code text-sm text-on-surface">${fmt(forecast7.avgCards)} thẻ</strong>
            </div>
            <div class="home-heat-stat">
              <span class="text-xs text-on-surface-variant">Đỉnh tải</span>
              <strong class="font-code text-sm ${(forecastHeavy || forecastMild) ? "text-primary" : "text-secondary"}">${forecast7.peak.cards > 0 ? `${fmt(forecast7.peak.cards)} (${esc(forecast7.peak.shortLabel)}${forecast7.peakTies > 1 ? ` +${forecast7.peakTies - 1}` : ""})` : "0 thẻ"}</strong>
            </div>
          </div>
          <div id="homeForecastTip" class="md:col-span-5 p-3 rounded-xl border text-xs flex items-center gap-2 ${(forecastHeavy || forecastMild) ? "bg-amber-subtle border-tertiary/30 text-tertiary font-medium" : "bg-jade-subtle border-secondary/20 text-secondary font-medium"}">
            <span class="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">${forecastHeavy ? "warning" : (forecastMild ? "info" : "check_circle")}</span>
            <span>${forecast7.totalCards === 0
              ? "Chưa có thẻ ôn trong 7 ngày tới — hãy học vài từ mới để bắt đầu lịch SRS!"
              : (forecastHeavy
                ? `Đỉnh tải ${esc(forecast7.peak.label)} (${fmt(forecast7.peak.cards)} thẻ) — nên dùng Ghép cặp nhanh 20 từ hoặc tạm giảm số thẻ mới.`
                : (forecastMild
                  ? `Có ${fmt(overDaysCount)} ngày vượt nhẹ mục tiêu (đỉnh ${fmt(forecast7.peak.cards)} thẻ vào ${esc(forecast7.peak.shortLabel)}) — chỉ cần 1–2 lượt Ghép cặp nhanh là xong.`
                  : `Khối lượng ôn 7 ngày tới cân bằng (~${fmt(forecast7.avgCards)} thẻ/ngày), duy trì nhịp học hiện tại rất tốt!`))}</span>
          </div>
        </div>
      </section>

      <!-- 4. Quick Practice Shortcuts (4 Distinct Modules) -->
      <section class="flex flex-col gap-space-md" aria-label="Lối tắt luyện tập">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div class="flex items-center gap-space-sm">
            <span class="w-1.5 h-5 rounded-full bg-primary-container"></span>
            <h2 class="font-headline-md text-headline-md text-on-surface m-0">Lối tắt luyện tập</h2>
          </div>
          <div class="flex items-center gap-2.5 flex-wrap">
            <a href="#doc-hieu" id="homeQuickReading" class="min-h-[40px] px-2.5 py-1.5 rounded-lg bg-jade-subtle border border-secondary/30 text-xs font-semibold text-secondary hover:bg-secondary hover:text-white transition-colors no-underline inline-flex items-center gap-1"><span class="material-symbols-outlined text-[15px]" aria-hidden="true">auto_stories</span><span>Đọc hiểu bài dài →</span></a>
            <a href="#giao-tiep" id="homeQuickSpeaking" class="min-h-[40px] px-2.5 py-1.5 rounded-lg bg-cinnabar-subtle border border-primary/30 text-xs font-semibold text-primary hover:bg-primary-container hover:text-on-primary transition-colors no-underline inline-flex items-center gap-1"><span class="material-symbols-outlined text-[15px]" aria-hidden="true">record_voice_over</span><span>Phản xạ giao tiếp →</span></a>
            <a href="#luyen-viet" id="homeQuickWriting" class="min-h-[44px] px-2.5 py-1.5 rounded-lg bg-surface-container border border-border-subtle text-xs font-semibold text-on-surface hover:bg-primary-container hover:text-on-primary hover:border-primary-container transition-colors no-underline inline-flex items-center gap-1"><span class="material-symbols-outlined text-[15px]" aria-hidden="true">draw</span><span>Luyện viết chữ &amp; đoạn →</span></a>
            <a href="#luyen-bay" id="homeQuickTraps" class="min-h-[44px] px-2.5 py-1.5 rounded-lg bg-amber-subtle border border-tertiary/30 text-xs font-semibold text-tertiary hover:bg-tertiary hover:text-white transition-colors no-underline inline-flex items-center gap-1"><span class="material-symbols-outlined text-[15px]" aria-hidden="true">rule</span><span>Luyện bẫy TOCFL →</span></a>
            <a href="#luyen-nghe" id="homeQuickListening" class="min-h-[44px] px-2.5 py-1.5 rounded-lg bg-jade-subtle border border-secondary/30 text-xs font-semibold text-secondary hover:bg-secondary hover:text-white transition-colors no-underline inline-flex items-center gap-1"><span class="material-symbols-outlined text-[15px]" aria-hidden="true">hearing</span><span>Luyện tai &amp; Nghe hiểu →</span></a>
            ${weakMatchCount > 0 ? `<a href="#hoc/tu-yeu" id="homeQuickWeakMatch" class="min-h-[40px] px-2.5 py-1.5 rounded-lg bg-amber-subtle border border-tertiary/30 text-xs font-semibold text-tertiary hover:bg-tertiary hover:text-white transition-colors no-underline inline-flex items-center gap-1"><span class="material-symbols-outlined text-[15px]" aria-hidden="true">target</span><span>Ghép từ hay quên (${fmt(Math.min(MATCH_ROUND_SIZE, weakMatchCount))}) →</span></a>` : ""}
            ${inboxCount > 0 ? `<a href="#nhap" class="text-xs font-semibold text-primary hover:underline no-underline">Hộp từ tự nhập (${fmt(inboxCount)} từ) →</a>` : ""}
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-space-md">
          <a href="#thu-muc/hay-quen" class="home-shortcut-card is-amber group">
            <div class="home-shortcut-art">
              <img src="img/home-weak.jpg" alt="Gấu trúc ôn từ hay quên" width="68" height="68" loading="lazy" class="home-shortcut-avatar" onerror="this.onerror=null;this.src='img/icon-192.png'">
              <div class="flex flex-col items-end gap-1 min-w-0">
                <span class="home-shortcut-badge">Ôn điểm yếu</span>
                <span class="home-shortcut-hanzi" aria-hidden="true" lang="zh-Hant">忘</span>
              </div>
            </div>
            <div class="home-shortcut-body">
              <div class="flex flex-col gap-1">
                <h3 class="font-headline-md text-lg font-semibold text-on-surface m-0 transition-colors">Từ hay quên</h3>
                <p class="font-body-sm text-xs text-on-surface-variant m-0">Rèn lại ngay những từ từng trả lời sai hoặc ở mức Mới học.</p>
              </div>
              <div class="home-shortcut-foot">
                <span>${fmt(weakCount)} từ cần củng cố</span>
                <span class="material-symbols-outlined text-[18px] shrink-0 group-hover:translate-x-1 transition-transform" aria-hidden="true">arrow_forward</span>
              </div>
            </div>
          </a>

          <a href="#chinh-ta" class="home-shortcut-card is-jade group">
            <div class="home-shortcut-art">
              <img src="img/home-dictation.jpg" alt="Gấu trúc đeo tai nghe chép chính tả" width="68" height="68" loading="lazy" class="home-shortcut-avatar" onerror="this.onerror=null;this.src='img/icon-192.png'">
              <div class="flex flex-col items-end gap-1 min-w-0">
                <span class="home-shortcut-badge">Luyện nghe</span>
                <span class="home-shortcut-hanzi" aria-hidden="true" lang="zh-Hant">聽</span>
              </div>
            </div>
            <div class="home-shortcut-body">
              <div class="flex flex-col gap-1">
                <h3 class="font-headline-md text-lg font-semibold text-on-surface m-0 transition-colors">Chép chính tả</h3>
                <p class="font-body-sm text-xs text-on-surface-variant m-0">Nghe giọng Đài Loan, gõ hoặc viết tay từng câu theo Band A–C.</p>
              </div>
              <div class="home-shortcut-foot">
                <span id="home-dict-count">${dictTopicsNow ? `${fmt(dictTopicsNow)} chủ đề` : 'Nghe & gõ câu'}${dictCompletedTopics ? ` · xong ${fmt(dictCompletedTopics)} bài` : (dictDoneCount ? ` · xong ${fmt(dictDoneCount)} câu` : '')}</span>
                <span class="material-symbols-outlined text-[18px] shrink-0 group-hover:translate-x-1 transition-transform" aria-hidden="true">arrow_forward</span>
              </div>
            </div>
          </a>

          <a href="#ngu-phap" class="home-shortcut-card is-cinnabar group">
            <div class="home-shortcut-art">
              <img src="img/home-grammar.jpg" alt="Gấu trúc đọc sách ngữ pháp TOCFL" width="68" height="68" loading="lazy" class="home-shortcut-avatar" onerror="this.onerror=null;this.src='img/icon-192.png'">
              <div class="flex flex-col items-end gap-1 min-w-0">
                <span class="home-shortcut-badge">Mẫu câu</span>
                <span class="home-shortcut-hanzi" aria-hidden="true" lang="zh-Hant">法</span>
              </div>
            </div>
            <div class="home-shortcut-body">
              <div class="flex flex-col gap-1">
                <h3 class="font-headline-md text-lg font-semibold text-on-surface m-0 transition-colors">Ngữ pháp TOCFL</h3>
                <p class="font-body-sm text-xs text-on-surface-variant m-0">Mẫu câu chuẩn Đài Loan phân theo cấp độ, kèm ví dụ &amp; ghi chú riêng.</p>
              </div>
              <div class="home-shortcut-foot">
                <span id="home-grammar-count">${fmt(grammarCountNow)} mẫu câu${grammarTotalDone ? ` · đã học ${fmt(grammarTotalDone)}` : ''}</span>
                <span class="material-symbols-outlined text-[18px] shrink-0 group-hover:translate-x-1 transition-transform" aria-hidden="true">arrow_forward</span>
              </div>
            </div>
          </a>

          <a href="#thi-thu" class="home-shortcut-card is-indigo group">
            <div class="home-shortcut-art">
              <img src="img/home-exam.jpg" alt="Gấu trúc làm đề thi thử TOCFL" width="68" height="68" loading="lazy" class="home-shortcut-avatar" onerror="this.onerror=null;this.src='img/icon-192.png'">
              <div class="flex flex-col items-end gap-1 min-w-0">
                <span class="home-shortcut-badge">Đề chuẩn</span>
                <span class="home-shortcut-hanzi" aria-hidden="true" lang="zh-Hant">試</span>
              </div>
            </div>
            <div class="home-shortcut-body">
              <div class="flex flex-col gap-1">
                <h3 class="font-headline-md text-lg font-semibold text-on-surface m-0 transition-colors">Thi thử TOCFL</h3>
                <p class="font-body-sm text-xs text-on-surface-variant m-0">Làm đề Nghe &amp; Đọc bấm giờ thực chiến theo cấu trúc TOCFL.</p>
              </div>
              <div class="home-shortcut-foot">
                <span id="home-exam-count">${mockCountNow ? `${fmt(mockCountNow)} đề thi thử` : 'Phòng thi mô phỏng'}</span>
                <span class="material-symbols-outlined text-[18px] shrink-0 group-hover:translate-x-1 transition-transform" aria-hidden="true">arrow_forward</span>
              </div>
            </div>
          </a>
        </div>
      </section>

      <!-- 5. Khung năng lực TOCFL 2024 (Balanced 8-Card Grid: 7 Bands + Personal/Topics) -->
      <section class="flex flex-col gap-space-md" aria-label="Khung năng lực TOCFL 2024">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div class="flex items-center gap-space-sm">
            <span class="w-1.5 h-5 rounded-full bg-secondary"></span>
            <h2 class="font-headline-md text-headline-md text-on-surface m-0">Khung năng lực TOCFL 2024</h2>
          </div>
          <a href="#thu-muc" class="text-xs text-primary hover:underline font-semibold no-underline">Mở Trung tâm Từ vựng →</a>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-space-md">
          ${bandProgressHTML}
        </div>
      </section>
    </div>
  `);

  // Async hydrate live counts for shortcuts without re-rendering whole view
  if ((!window._DICT_TOPICS_FULL || !window._DICT_TOPICS) && typeof getDictationTopics === "function") {
    getDictationTopics().then((arr) => {
      if (window._homeRenderSeq !== homeRenderSeq) return;
      const el = $("#home-dict-count");
      if (window._DICT_TOPICS_FULL && el && Array.isArray(arr) && arr.length) {
        const ds = (S.settings && S.settings.dictation) || {};
        const dm = (ds.doneMap && typeof ds.doneMap === "object" && !Array.isArray(ds.doneMap)) ? ds.doneMap : {};
        const cm = (ds.completed && typeof ds.completed === "object" && !Array.isArray(ds.completed)) ? ds.completed : {};
        const doneTopicsNow = arr.filter((t) => {
          const tot = (t.sentences && t.sentences.length) || 0;
          const okCnt = Object.values(dm[t.id] || {}).filter((v) => v === "ok").length;
          return Boolean(cm[t.id]) || (tot > 0 && okCnt >= tot);
        }).length;
        const doneSentsNow = Object.values(dm).reduce((sum, m) => sum + (m && typeof m === "object" ? Object.keys(m).length : 0), 0);
        el.textContent = `${fmt(arr.length)} chủ đề${doneTopicsNow ? ` · xong ${fmt(doneTopicsNow)} bài` : (doneSentsNow ? ` · xong ${fmt(doneSentsNow)} câu` : "")}`;
        const validNow = window._DICT_TOPICS_FULL ? new Set(arr.map((t) => t.id)) : null;
        const dictTodayNow = countCompletedToday(cm, Date.now(), validNow);
        const shouldRefreshHome = Boolean(window._DICT_TOPICS_FULL) && (
          (doneTopicsNow >= arr.length && !allDictMastered) ||
          dictTodayNow !== dictToday ||
          (doneTopicsNow !== dictCompletedTopics && dictToday === 0)
        );
        if (shouldRefreshHome && !isUserEditingForm()) {
          const h = location.hash;
          if (!h || h === "#" || h === "#trang-chu") VIEWS["trang-chu"]();
        }
      }
    }).catch(() => {});
  }
  if (!window._grammarDataLoaded && typeof ensureGrammarData === "function") {
    ensureGrammarData().then(() => {
      if (window._homeRenderSeq !== homeRenderSeq) return;
      if (typeof loadCustomGrammarNotes === "function") loadCustomGrammarNotes();
      const el = $("#home-grammar-count");
      if (el && typeof GRAMMAR_MASTER_LIST !== "undefined") {
        const doneNow = typeof activeGrammarDoneCount === "function" ? activeGrammarDoneCount() : 0;
        el.textContent = `${fmt(GRAMMAR_MASTER_LIST.length)} mẫu câu${doneNow ? ` · đã học ${fmt(doneNow)}` : ""}`;
        const validGramNow = window._grammarDataLoaded ? new Set(GRAMMAR_MASTER_LIST.map((g) => g.id)) : null;
        const gramTodayNow = countCompletedToday(S.settings && S.settings.grammarDone, Date.now(), validGramNow);
        const allGramNow = GRAMMAR_MASTER_LIST.length > 0 && doneNow >= GRAMMAR_MASTER_LIST.length;
        const shouldRefreshGram = Boolean(window._grammarDataLoaded) && (
          (allGramNow && !allGrammarMastered) ||
          gramTodayNow !== grammarToday ||
          (doneNow !== grammarTotalDone && grammarToday === 0)
        );
        if (shouldRefreshGram && !isUserEditingForm()) {
          const h = location.hash;
          if (!h || h === "#" || h === "#trang-chu") VIEWS["trang-chu"]();
        }
      }
    }).catch(() => {});
  }
  if (!window._MOCK_TESTS && typeof getMockTests === "function") {
    getMockTests().then((arr) => {
      if (window._homeRenderSeq !== homeRenderSeq) return;
      const el = $("#home-exam-count");
      const total = (Array.isArray(arr) ? arr.length : 0) + (S.packs || []).filter((p) => p && p.kind === "exam").length;
      if (el && total > 0) el.textContent = `${fmt(total)} đề thi thử`;
    }).catch(() => {});
  }

  // Quick search instant dropdown & submit
  const qInput = $("#homeQuickSearch");
  const qForm = $("#homeQuickSearchForm");
  const qDrop = $("#homeQuickResults");
  let qTimer = null;
  const renderQuickDrop = (val) => {
    if (!qDrop) return;
    const raw = String(val || "").trim();
    if (!raw) { qDrop.hidden = true; qDrop.innerHTML = ""; return; }
    const hits = searchHomeQuick(raw);
    const itemsHTML = hits.map((n) => {
      const it = itemOf(n);
      const lvl = noteLevel(n);
      return `
        <a class="home-search-item" href="#tu/${encodeURIComponent(n.w)}">
          <div class="min-w-0 flex-1">
            <div>
              <span class="home-search-item-han" lang="zh-Hant">${esc(n.w)}</span>
              <span class="home-search-item-py">${esc(it.py || "")}</span>
            </div>
            <div class="home-search-item-vn">${esc(meaningOf(n) || it.vn || it.en || "")}</div>
          </div>
          <span class="pill lv-${lvl} shrink-0">${esc(LEVELS[lvl])}</span>
        </a>
      `;
    }).join("");
    const labelRaw = raw.length > 24 ? raw.slice(0, 24) + "…" : raw;
    qDrop.innerHTML = (itemsHTML || `<div class="p-3 text-xs text-on-surface-variant text-center">Chưa có trong sổ TOCFL — bấm Enter để tra toàn bộ từ điển CC-CEDICT.</div>`)
      + `<a class="home-search-footer" href="#tu-dien/${encodeURIComponent(raw)}"><span>Tra đầy đủ "${esc(labelRaw)}" trong Từ điển</span><span>→</span></a>`;
    qDrop.hidden = false;
  };
  if (qInput) {
    qInput.oninput = () => {
      clearTimeout(qTimer);
      qTimer = setTimeout(() => renderQuickDrop(qInput.value), 80);
    };
    qInput.onkeydown = (e) => {
      if (e.key === "Escape" && qDrop) { qDrop.hidden = true; qInput.blur(); }
    };
    qInput.onfocus = () => { if (qInput.value.trim()) renderQuickDrop(qInput.value); };
  }
  if (qForm && qInput) {
    qForm.onsubmit = (e) => {
      e.preventDefault();
      clearTimeout(qTimer);
      const raw = qInput.value.trim();
      if (!raw) { location.hash = "#tu-dien"; return; }
      const qClean = typeof toTraditionalTw === "function" ? toTraditionalTw(clean(raw)) : clean(raw);
      const exact = isHan(qClean) ? noteOfWord(qClean) : null;
      if (qDrop) qDrop.hidden = true;
      location.hash = exact ? `#tu/${encodeURIComponent(exact.w)}` : `#tu-dien/${encodeURIComponent(raw)}`;
    };
  }
  if (!window._homeSearchDocBound) {
    window._homeSearchDocBound = true;
    document.addEventListener("click", (e) => {
      const wrap = document.getElementById("homeQuickSearchWrap");
      const drop = document.getElementById("homeQuickResults");
      if (wrap && drop && !wrap.contains(e.target)) drop.hidden = true;
    });
  }

  // Daily quote cycler
  const btnQuoteNext = $("#homeQuoteNext");
  if (btnQuoteNext) {
    btnQuoteNext.onclick = () => {
      if ("speechSynthesis" in window) { try { window.speechSynthesis.cancel(); } catch (e) {} }
      window._homeQuoteOffset = Number(window._homeQuoteOffset || 0) + 1;
      const idx = ((daySeed + window._homeQuoteOffset) % HOME_DAILY_QUOTES.length + HOME_DAILY_QUOTES.length) % HOME_DAILY_QUOTES.length;
      const q = HOME_DAILY_QUOTES[idx];
      if ($("#homeQuoteZh")) $("#homeQuoteZh").textContent = q.zh;
      if ($("#homeQuotePy")) $("#homeQuotePy").textContent = q.py;
      if ($("#homeQuoteHv")) $("#homeQuoteHv").innerHTML = `Hán Việt: <em>${esc(q.hv)}</em>`;
      if ($("#homeQuoteVn")) $("#homeQuoteVn").textContent = `"${q.vn}"`;
      if ($("#homeQuoteSource")) $("#homeQuoteSource").textContent = q.src;
      if ($("#homeQuoteIndex")) $("#homeQuoteIndex").textContent = `Câu ${idx + 1}/${HOME_DAILY_QUOTES.length}`;
      const audioBtn = $("#homeQuoteAudio");
      if (audioBtn) audioBtn.dataset.say = q.zh;
      const lookupBtn = $("#homeQuoteLookup");
      if (lookupBtn) {
        lookupBtn.href = noteOfWord(q.lookup)
          ? `#tu/${encodeURIComponent(q.lookup)}`
          : `#tu-dien/${encodeURIComponent(q.lookup)}`;
      }
    };
  }

  // Interactive 7-day forecast selection
  const fcGrid = $("#homeForecastGrid");
  const fcDetail = $("#homeForecastDetail");
  if (fcGrid && fcDetail) {
    fcGrid.onclick = (e) => {
      const col = e.target.closest("[data-forecast-idx]");
      if (!col) return;
      const d = forecast7.days[Number(col.dataset.forecastIdx)];
      if (!d) return;
      fcGrid.querySelectorAll("[data-forecast-idx]").forEach((el) => {
        const active = el === col;
        el.classList.toggle("is-selected", active);
        el.setAttribute("aria-pressed", String(active));
      });
      fcDetail.innerHTML = renderForecastDetailHTML(d);
    };
  }

  // Interactive 30-day heatmap selection
  const heatGrid = $("#homeHeatGrid");
  const heatDetail = $("#homeHeatDetail");
  if (heatGrid && heatDetail) {
    heatGrid.onclick = (e) => {
      const cell = e.target.closest("[data-day-idx]");
      if (!cell) return;
      const d = days30[Number(cell.dataset.dayIdx)];
      if (!d) return;
      heatGrid.querySelectorAll(".heat-selected").forEach((el) => el.classList.remove("heat-selected"));
      cell.classList.add("heat-selected");
      const title = d.isToday ? `Hôm nay (${d.wd}, ${d.date}/${d.month})` : `${d.wd}, ngày ${d.date}/${d.month}`;
      heatDetail.innerHTML = `<span><strong>${esc(title)}</strong></span><span class="font-code text-on-surface"><strong>${fmt(d.revs)}</strong> lượt ôn · <strong>${fmt(d.fresh)}</strong> thẻ mới</span>`;
    };
  }

  // Start study & fast match button handlers + clickable flashcard mission cards
  const startMatchBtn = $("#btn-start-match");
  if (startMatchBtn) {
    startMatchBtn.onclick = () => {
      S.session = null;
      S.matchSession = null;
      location.hash = "#hoc/ghep-cap";
    };
  }
  const startBtn = $("#btn-start-study");
  if (startBtn) {
    startBtn.onclick = () => {
      S.matchSession = null;
      const liveC = todayCounts();
      if (liveC.total) prepareStudySession("all", liveC.total);
      location.hash = "#hoc";
    };
  }
  document.querySelectorAll('#homeMissionsGrid a[data-mission]').forEach((card) => {
    const kind = card.dataset.mission;
    if (kind !== "streak" && kind !== "review" && kind !== "new") return;
    card.onclick = (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const liveC = todayCounts();
      if (kind === "review") {
        S.session = null;
        S.matchSession = null;
        return; // navigates to #hoc/ghep-cap
      }
      S.matchSession = null;
      if (kind === "streak" && liveC.total > 0) prepareStudySession("all", liveC.total);
      else if (kind === "new" && liveC.fresh > 0) prepareStudySession("new", liveC.fresh);
    };
  });

  // Goal Edit Box handlers (auto-saves on stepper, preset, change/Enter, and explicit Save!)
  const goalNewEl = $("#goalNewCards");
  const goalRevEl = $("#goalReviewCards");
  const goalGramEl = $("#goalGrammarDay");
  const goalDictEl = $("#goalDictDay");
  const goalWriteEl = $("#goalWriteDay");
  const goalTrapsEl = $("#goalTrapsDay");
  const goalListenEl = $("#goalListenDay");
  const goalExamEl = $("#goalExamDay");
  let inFlightHomeSave = Promise.resolve();
  const clearGoalTimers = () => {
    if (window._goalInputTimer) { clearTimeout(window._goalInputTimer); window._goalInputTimer = null; }
    if (window._goalRerenderTimer) { clearTimeout(window._goalRerenderTimer); window._goalRerenderTimer = null; }
  };
  const areHomeInputsMounted = () => Boolean(
    goalNewEl && goalNewEl.isConnected &&
    goalRevEl && goalRevEl.isConnected &&
    goalGramEl && goalGramEl.isConnected &&
    goalDictEl && goalDictEl.isConnected
  );
  const readHomeGoals = () => ({
    newPerDay: parseGoalValue(goalNewEl, 1, 200, Math.max(1, Math.round(Number(S.settings.newPerDay) || 8))),
    reviewPerDay: parseGoalValue(goalRevEl, 5, 500, Math.max(5, Math.round(Number(S.settings.reviewPerDay) || 30))),
    grammarPerDay: parseGoalValue(goalGramEl, 1, 20, dailyGrammarTarget()),
    dictPerDay: parseGoalValue(goalDictEl, 1, 10, dailyDictTarget()),
    writePerDay: parseGoalValue(goalWriteEl, 1, 50, dailyWriteTarget()),
    trapsPerDay: parseGoalValue(goalTrapsEl, 3, 50, dailyTrapsTarget()),
    listenPerDay: parseGoalValue(goalListenEl, 3, 50, dailyListenTarget()),
    examPerDay: parseGoalValue(goalExamEl, 1, 5, dailyExamTarget())
  });
  const saveHomeGoalsNow = async ({ rerender = false, toast = false, label = "✓ Đã tự động lưu", syncInputs = true } = {}) => {
    if (!areHomeInputsMounted()) return false;
    const vals = readHomeGoals();
    if (syncInputs) {
      if (document.activeElement !== goalNewEl) goalNewEl.value = vals.newPerDay;
      if (document.activeElement !== goalRevEl) goalRevEl.value = vals.reviewPerDay;
      if (document.activeElement !== goalGramEl) goalGramEl.value = vals.grammarPerDay;
      if (document.activeElement !== goalDictEl) goalDictEl.value = vals.dictPerDay;
      if (goalWriteEl && document.activeElement !== goalWriteEl) goalWriteEl.value = vals.writePerDay;
      if (goalTrapsEl && document.activeElement !== goalTrapsEl) goalTrapsEl.value = vals.trapsPerDay;
      if (goalListenEl && document.activeElement !== goalListenEl) goalListenEl.value = vals.listenPerDay;
      if (goalExamEl && document.activeElement !== goalExamEl) goalExamEl.value = vals.examPerDay;
    }
    const p = applyDailyGoals(vals);
    inFlightHomeSave = p;
    const res = await p;
    const msg = $("#goalSaveMsg");
    if (!res.ok) {
      if (msg) msg.textContent = "⚠ Không lưu được mục tiêu";
      return false;
    }
    if (msg) msg.textContent = label;
    if (toast && typeof showToast === "function") showToast("Đã lưu mục tiêu học tập hằng ngày!");
    if (rerender) {
      if (window._goalRerenderTimer) clearTimeout(window._goalRerenderTimer);
      window._goalRerenderTimer = setTimeout(() => {
        window._goalRerenderTimer = null;
        if (!location.hash || location.hash === "#" || location.hash === "#trang-chu") VIEWS["trang-chu"]();
      }, 180);
    }
    return true;
  };
  const closeGoalBox = async () => {
    clearGoalTimers();
    if (areHomeInputsMounted()) {
      const vals = readHomeGoals();
      const curNew = Math.max(1, Math.round(Number(S.settings.newPerDay) || 8));
      const curRev = Math.max(5, Math.round(Number(S.settings.reviewPerDay) || 30));
      const curGram = dailyGrammarTarget();
      const curDict = dailyDictTarget();
      const curWrite = dailyWriteTarget();
      const curTraps = dailyTrapsTarget();
      const curListen = dailyListenTarget();
      const curExam = dailyExamTarget();
      if (vals.newPerDay !== curNew || vals.reviewPerDay !== curRev || vals.grammarPerDay !== curGram || vals.dictPerDay !== curDict
        || vals.writePerDay !== curWrite || vals.trapsPerDay !== curTraps || vals.listenPerDay !== curListen || vals.examPerDay !== curExam) {
        await saveHomeGoalsNow({ rerender: false, toast: false, syncInputs: true });
      } else {
        await inFlightHomeSave;
      }
    }
    const box = $("#goalEditBox");
    if (box) box.hidden = true;
    if (btnToggle) btnToggle.setAttribute("aria-expanded", "false");
    const changedVsRender =
      Math.max(1, Math.round(Number(S.settings.newPerDay) || 8)) !== targetNew ||
      Math.max(5, Math.round(Number(S.settings.reviewPerDay) || 30)) !== targetRev ||
      dailyGrammarTarget() !== targetGrammar ||
      dailyDictTarget() !== targetDict ||
      dailyWriteTarget() !== targetWrite ||
      dailyTrapsTarget() !== targetTraps ||
      dailyListenTarget() !== targetListen ||
      dailyExamTarget() !== targetExam;
    if (changedVsRender && (!location.hash || location.hash === "#" || location.hash === "#trang-chu")) {
      VIEWS["trang-chu"]();
    }
  };
  const btnToggle = $("#btnToggleGoalEdit");
  if (btnToggle) {
    btnToggle.onclick = () => {
      const box = $("#goalEditBox");
      if (box) {
        if (!box.hidden) {
          closeGoalBox();
        } else {
          box.hidden = false;
          btnToggle.setAttribute("aria-expanded", "true");
          goalNewEl?.focus();
        }
      }
    };
  }
  const btnCancel = $("#btnCancelGoal");
  if (btnCancel) {
    btnCancel.onclick = () => closeGoalBox();
  }
  document.querySelectorAll(".btn-stepper").forEach((btn) => {
    btn.onclick = () => {
      clearGoalTimers();
      const stepType = btn.dataset.step;
      const delta = Number(btn.dataset.delta);
      const stepMap = { new: goalNewEl, rev: goalRevEl, gram: goalGramEl, dict: goalDictEl, write: goalWriteEl, traps: goalTrapsEl, listen: goalListenEl, exam: goalExamEl };
      const input = stepMap[stepType] || null;
      if (input) {
        const min = Number(input.min) || 1;
        const max = Number(input.max) || 500;
        const cur = Number(input.value) || 0;
        input.value = Math.max(min, Math.min(max, cur + delta));
        saveHomeGoalsNow({ rerender: false, toast: false, label: "✓ Đã tự động lưu", syncInputs: true });
      }
    };
  });
  [goalNewEl, goalRevEl, goalGramEl, goalDictEl, goalWriteEl, goalTrapsEl, goalListenEl, goalExamEl].forEach((inp) => {
    if (!inp) return;
    inp.oninput = () => {
      if (window._goalInputTimer) clearTimeout(window._goalInputTimer);
      const raw = String(inp.value || "").trim();
      const num = Number(raw);
      const min = Number(inp.min) || 1;
      const max = Number(inp.max) || 500;
      if (!raw || !Number.isFinite(num) || num < min || num > max) return;
      window._goalInputTimer = setTimeout(() => {
        window._goalInputTimer = null;
        saveHomeGoalsNow({ rerender: false, toast: false, label: "✓ Đã tự động lưu", syncInputs: false });
      }, 250);
    };
    inp.onchange = () => {
      if (window._goalInputTimer) { clearTimeout(window._goalInputTimer); window._goalInputTimer = null; }
      saveHomeGoalsNow({ rerender: false, toast: false, label: "✓ Đã tự động lưu", syncInputs: true });
    };
    inp.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        clearGoalTimers();
        saveHomeGoalsNow({ rerender: true, toast: true, label: "✓ Đã lưu mục tiêu thành công!", syncInputs: true });
      }
    };
  });
  document.querySelectorAll(".btn-preset").forEach((btn) => {
    btn.onclick = () => {
      clearGoalTimers();
      if (goalNewEl) goalNewEl.value = btn.dataset.new;
      if (goalRevEl) goalRevEl.value = btn.dataset.rev;
      if (goalGramEl && btn.dataset.gram) goalGramEl.value = btn.dataset.gram;
      if (goalDictEl && btn.dataset.dict) goalDictEl.value = btn.dataset.dict;
      if (goalWriteEl && btn.dataset.write) goalWriteEl.value = btn.dataset.write;
      if (goalTrapsEl && btn.dataset.traps) goalTrapsEl.value = btn.dataset.traps;
      if (goalListenEl && btn.dataset.listen) goalListenEl.value = btn.dataset.listen;
      if (goalExamEl && btn.dataset.exam) goalExamEl.value = btn.dataset.exam;
      saveHomeGoalsNow({ rerender: false, toast: true, label: "✓ Đã áp dụng & lưu mục tiêu!", syncInputs: true });
    };
  });
  const btnSave = $("#btnSaveGoal");
  if (btnSave) {
    btnSave.onclick = () => {
      clearGoalTimers();
      saveHomeGoalsNow({ rerender: true, toast: true, label: "✓ Đã lưu mục tiêu thành công!", syncInputs: true });
    };
  }

  // Band learning toggle button handlers (null-safe, preserve scroll + update badge)
  document.querySelectorAll("[data-toggle-band]").forEach((btn) => {
    btn.onclick = async (e) => {
      e.preventDefault();
      const b = btn.dataset.toggleBand;
      const sy = window.scrollY;
      if (!S.settings.bands || typeof S.settings.bands !== "object") S.settings.bands = {};
      S.settings.bands[b] = !S.settings.bands[b];
      try { await saveSettings(); } catch (err) {}
      if (!location.hash || location.hash === "#" || location.hash === "#trang-chu") {
        VIEWS["trang-chu"]();
        window.scrollTo(0, sy);
      }
    };
  });
};

// ---------------- MỨC NHỚ (LEVEL FILTER) ----------------
VIEWS["muc-nho"] = (arg) => {
  if (!/^[1-5]$/.test(arg)) { location.replace("#trang-chu"); return; }
  const level = Number(arg);
  const notes = S.notes.filter((n) => n.kind === "vocab" && noteLevel(n) === level);
  setView(`
    <div class="max-w-6xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-lg">
      <div class="flex items-center gap-2">
        <a href="#trang-chu" class="text-primary hover:underline text-sm font-semibold flex items-center gap-1">
          <span class="material-symbols-outlined text-[18px]">arrow_back</span>
          <span>Trang chủ</span>
        </a>
      </div>
      <div class="bg-paper-card rounded-2xl p-space-lg border border-border-subtle shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-space-md">
        <div>
          <h1 class="font-headline-lg text-2xl font-bold text-on-surface">${esc(LEVELS[level])} · <span id="levelCount">${fmt(notes.length)}</span> từ</h1>
          <p class="text-xs text-on-surface-variant mt-0.5">Danh sách các từ vựng đang được xếp ở mức nhớ ${LEVELS[level]}.</p>
        </div>
        <div class="w-full md:w-72">
          <input type="search" id="levelSearch" placeholder="Lọc chữ Hán, pinyin hoặc nghĩa..." class="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-border-subtle text-sm">
        </div>
      </div>
      <div id="levelMatches" class="text-xs text-outline font-medium" role="status"></div>
      <div id="levelStatus" role="status"></div>
      <p id="levelEmpty"${notes.length ? " hidden" : ""} class="p-6 text-center text-sm text-outline bg-paper-card rounded-2xl border border-border-subtle">Chưa có từ ở mức này.</p>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-space-md" id="levelList">
        ${notes.map((n) => {
          const it = itemOf(n);
          const searchText = [n.w, ...(n.forms || []), it.py, it.vn].map(fold).join("|");
          return `
            <div class="p-space-md rounded-2xl bg-paper-card border border-border-subtle shadow-sm flex flex-col justify-between gap-2 level-row hover:border-primary/40 transition-all" data-search="${esc(searchText)}">
              <div class="flex items-start justify-between">
                <div>
                  <a class="font-headline-md text-2xl text-on-surface font-serif font-bold hover:text-primary" href="#tu/${encodeURIComponent(n.w)}">${esc(n.w)}</a>
                  <span class="font-code text-xs text-tertiary ml-2">${esc(it.py)}</span>
                </div>
                <span class="pill lv-${level}">${esc(LEVELS[level])}</span>
              </div>
              <div class="text-xs text-on-surface-variant line-clamp-2">${esc(it.vn || it.en || "")}</div>
              <div class="pt-2 border-t border-border-subtle/50 flex items-center justify-between text-xs">
                <span class="text-outline">Đổi mức nhớ:</span>
                <select class="px-2 py-1 rounded-lg border border-border-subtle bg-surface-container-low text-xs font-medium" aria-label="Đổi mức nhớ của ${esc(n.w)}">${levelOptions(level)}</select>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    </div>
  `);
  const list = $("#levelList");
  const search = $("#levelSearch");
  function filterRows() {
    const query = fold(search.value);
    let matches = 0;
    for (const row of list.children) {
      row.hidden = !row.dataset.search.includes(query);
      if (!row.hidden) matches++;
    }
    $("#levelMatches").textContent = query && list.childElementCount
      ? (matches ? `Tìm thấy ${fmt(matches)} / ${fmt(list.childElementCount)} từ` : "Không có từ khớp với tìm kiếm.") : "";
  }
  search.oninput = filterRows;
  list.querySelectorAll("select").forEach((select, i) => bindLevelPicker(notes[i], () => {
    const row = select.closest(".level-row");
    row.remove();
    $("#levelCount").textContent = fmt(list.querySelectorAll(".level-row").length);
    $("#levelEmpty").hidden = list.querySelectorAll(".level-row").length > 0;
    filterRows();
  }, select));
};

// =========================================================================
// 2. HỌC FLASHCARDS (Modern Oriental Scholarly - Stitch Design)
// =========================================================================

function playChime(success = true) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!window._chimeCtx || window._chimeCtx.state === "closed") {
      window._chimeCtx = new AudioCtx();
    }
    const ctx = window._chimeCtx;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    
    if (success) {
      // 2-tone chime: C5 (523.25Hz) -> G5 (783.99Hz)
      osc.type = "sine";
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(783.99, now + 0.1);
      gain.gain.setValueAtTime(0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.start(now);
      osc.stop(now + 0.38);
    } else {
      // Gentle buzz for wrong choice: 220Hz -> 160Hz
      osc.type = "triangle";
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.linearRampToValueAtTime(160, now + 0.18);
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.18);
    }
  } catch (e) {
    // AudioContext blocked or not supported
  }
}

function getClozeChoices(targetWord, targetBand) {
  const targetLen = [...targetWord].length;
  const poolSameLen = [];
  const poolOther = [];

  for (const n of S.notes) {
    if (n.kind !== "vocab" || !n.w || n.w === targetWord) continue;
    if ([...n.w].length === targetLen) {
      if (targetBand && inBand(n, targetBand)) {
        poolSameLen.unshift(n.w);
      } else {
        poolSameLen.push(n.w);
      }
    } else {
      poolOther.push(n.w);
    }
  }

  const shuffledSame = poolSameLen.sort(() => Math.random() - 0.5);
  const picked = new Set();
  for (const w of shuffledSame) {
    if (picked.size >= 3) break;
    picked.add(w);
  }

  if (picked.size < 3) {
    const shuffledOther = poolOther.sort(() => Math.random() - 0.5);
    for (const w of shuffledOther) {
      if (picked.size >= 3) break;
      picked.add(w);
    }
  }

  const choices = [targetWord, ...picked];
  return choices.sort(() => Math.random() - 0.5);
}

function prepareStudySession(mode, totalCount) {
  S.matchSession = null;
  if (window._matchTimer) { clearTimeout(window._matchTimer); window._matchTimer = null; }
  if (window._matchClock) { clearInterval(window._matchClock); window._matchClock = null; }
  window._matchSeq = (window._matchSeq || 0) + 1;
  window._shadowSyncUI = null;
  if (typeof window.stopShadowingSession === "function") window.stopShadowingSession({ keepBlob: false, silentSync: true });
  if (window._readTimer) { clearInterval(window._readTimer); window._readTimer = null; }
  window._readAudioSeq = (window._readAudioSeq || 0) + 1;
  window._stopReadAudio = null;
  if (window._speakReflexTimer) { clearInterval(window._speakReflexTimer); window._speakReflexTimer = null; }
  window._speakSeq = (window._speakSeq || 0) + 1;
  if (typeof window._flushSpeakSwapSave === "function") { try { window._flushSpeakSwapSave(); } catch (e) {} }
  window._flushSpeakSwapSave = null;
  if (typeof window._stopSpeakMic === "function") { try { window._stopSpeakMic({ silent: true, clearUrl: true }); } catch (e) {} }
  window._stopSpeakMic = null;
  window._stopSpeakPlayback = null;
  if (typeof window._flushWriteDraftSave === "function") { try { window._flushWriteDraftSave(); } catch (e) {} }
  window._flushWriteDraftSave = null;
  window._writeRenderSeq = (window._writeRenderSeq || 0) + 1;
  window._writeCharSeq = (window._writeCharSeq || 0) + 1;
  S.session = { answered: 0, shown: false, start: totalCount, lastNote: null, mode, newKeys: new Set(), queue: [] };
  S.session.current = nextCard(Date.now());
}

// =========================================================================
// FAST 20-WORD AUDIO MATCH REVIEW MODE (4 boards × 5 pairs, SRS-integrated)
// =========================================================================
const MATCH_ROUND_SIZE = 20;
const MATCH_BOARD_SIZE = 5;

function getMatchPref(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    if (v === "1") return true;
    if (v === "0") return false;
  } catch (e) {}
  return fallback;
}
function setMatchPref(key, val) {
  try { localStorage.setItem(key, val ? "1" : "0"); } catch (e) {}
}
function getMatchRatePref() {
  try {
    const v = Number(localStorage.getItem("shth-match-rate"));
    if (v === 0.75 || v === 1) return v;
  } catch (e) {}
  return 1;
}
function setMatchRatePref(rate) {
  try { localStorage.setItem("shth-match-rate", String(rate)); } catch (e) {}
}
function shuffleMatchArr(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
function fmtMatchElapsed(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}p ${String(s).padStart(2, "0")}s` : `${s}s`;
}
function shortMatchMeaning(n) {
  const raw = String(meaningOf(n) || "").replace(/\s+/g, " ").trim();
  if (!raw) return { short: "", full: "" };
  const short = raw.length > 72 ? raw.slice(0, 69).replace(/[\s,;·\-]+$/, "") + "…" : raw;
  return { short, full: raw };
}
function countDueMatchWords(q) {
  const queue = q || buildQueue(Date.now());
  const seen = new Set();
  for (const r of [...queue.learn, ...queue.review]) {
    const n = r && r.n;
    if (!n || n.kind !== "vocab" || !n.w || seen.has(n.w)) continue;
    if (n.deck && n.deck.id === "bo-thu") continue;
    if (!shortMatchMeaning(n).short) continue;
    seen.add(n.w);
  }
  return seen.size;
}
function getWeakMatchCandidates(now = Date.now(), preferUnseenIds = null) {
  const tomorrow0 = dayStart(now) + DAY;
  const byWord = new Map();
  for (const n of S.notes) {
    if (!n || n.kind !== "vocab" || !n.w) continue;
    if (n.deck && n.deck.id === "bo-thu") continue;
    const lapses = noteLapses(n);
    const lvl = noteLevel(n);
    if (!(lapses > 0 || lvl === 1)) continue;
    if (!shortMatchMeaning(n).short) continue;
    const types = typesOf(n);
    let isDueToday = false;
    let dueCardType = "";
    let topLapseType = "";
    let topLapseVal = -1;
    let lastReviewed = 0;
    for (const [t] of types) {
      const st = S.srs.get(cardId(n, t));
      if (!st || st.state === "new") continue;
      if ((st.last || 0) > lastReviewed) lastReviewed = st.last || 0;
      if ((st.lapses || 0) > topLapseVal) { topLapseVal = st.lapses || 0; topLapseType = t; }
      if (st.state === "learn" || st.state === "relearn" || (st.due || 0) < tomorrow0) {
        isDueToday = true;
        if (!dueCardType) dueCardType = t;
      }
    }
    const cand = {
      n,
      lapses,
      lvl,
      isDueToday,
      lastReviewed,
      seenRecently: (preferUnseenIds && preferUnseenIds.has(n.key)) ? 1 : 0,
      cardType: dueCardType || topLapseType || (types[0] && types[0][0]) || "rec"
    };
    const prev = byWord.get(n.w);
    if (
      !prev ||
      (cand.isDueToday && !prev.isDueToday) ||
      (cand.isDueToday === prev.isDueToday && cand.lapses > prev.lapses) ||
      (cand.isDueToday === prev.isDueToday && cand.lapses === prev.lapses && cand.lvl < prev.lvl)
    ) {
      byWord.set(n.w, cand);
    }
  }
  const allCands = [...byWord.values()];
  // If every weak candidate was already seen in this cumulative cycle, wrap cleanly instead of freezing order
  if (preferUnseenIds && preferUnseenIds.size > 0 && allCands.every((c) => c.seenRecently === 1)) {
    for (const c of allCands) c.seenRecently = 0;
  }
  return allCands.sort((a, b) =>
    (a.seenRecently - b.seenRecently) ||
    (Number(b.isDueToday) - Number(a.isDueToday)) ||
    (b.lapses - a.lapses) ||
    (Number(b.lvl === 1) - Number(a.lvl === 1)) ||
    (a.lastReviewed - b.lastReviewed)
  );
}
function countWeakMatchWords() {
  return getWeakMatchCandidates().length;
}
function collectMatchPool(scope = "review", limit = MATCH_ROUND_SIZE, opts = {}) {
  const now = Date.now();
  const q = buildQueue(now);
  const picked = [];
  const seenW = new Set();
  const pushNote = (n, source, cardType, extra = null) => {
    if (!n || n.kind !== "vocab" || !n.w || seenW.has(n.w)) return false;
    if (n.deck && n.deck.id === "bo-thu") return false;
    const m = shortMatchMeaning(n);
    if (!m.short) return false;
    const it = itemOf(n);
    seenW.add(n.w);
    picked.push(Object.assign({
      id: n.key,
      n,
      w: n.w,
      py: it.py || pyOf(n.w) || "",
      pos: it.pos || "",
      meaning: m.short,
      fullMeaning: m.full,
      source,
      lapses: noteLapses(n),
      cardType: cardType || (typesOf(n)[0] && typesOf(n)[0][0]) || "rec"
    }, extra || {}));
    return picked.length >= limit;
  };

  if (scope === "weak") {
    const weakCands = getWeakMatchCandidates(now, opts.preferUnseenIds || null);
    for (const c of weakCands) {
      if (pushNote(c.n, c.isDueToday ? "due" : "practice", c.cardType, { lapses: c.lapses })) return picked;
    }
    return picked;
  }

  if (scope === "review" || scope === "all") {
    for (const r of q.learn) if (pushNote(r.n, "due", r.t)) return picked;
    for (const r of q.review) if (pushNote(r.n, "due", r.t)) return picked;
  }
  if ((scope === "all" || (scope === "review" && picked.length === 0)) && picked.length < limit) {
    for (const r of q.fresh) if (pushNote(r.n, "new", r.t)) return picked;
  }
  if ((scope === "practice" || picked.length === 0) && picked.length < limit) {
    const learned = shuffleMatchArr(S.notes.filter((n) => n.kind === "vocab" && noteLevel(n) > 0 && !(n.deck && n.deck.id === "bo-thu")));
    for (const n of learned) if (pushNote(n, "practice")) return picked;
  }
  if (picked.length === 0) {
    const fallback = shuffleMatchArr(activeNotes().filter((n) => n.kind === "vocab" && !(n.deck && n.deck.id === "bo-thu")));
    for (const n of fallback) if (pushNote(n, "practice")) return picked;
  }
  return picked;
}
function buildMatchBoards(items, boardSize = MATCH_BOARD_SIZE) {
  const numBoards = Math.max(1, Math.ceil(items.length / boardSize));
  const buckets = Array.from({ length: numBoards }, () => []);
  const bucketMeanings = Array.from({ length: numBoards }, () => new Set());
  // Spread items with identical normalized meanings into separate boards whenever possible
  for (const raw of items) {
    const item = Object.assign({}, raw);
    const mk = fold(item.meaning);
    let targetIdx = -1;
    for (let b = 0; b < numBoards; b++) {
      if (buckets[b].length < boardSize && !bucketMeanings[b].has(mk)) {
        targetIdx = b;
        break;
      }
    }
    if (targetIdx === -1) {
      targetIdx = buckets.findIndex((arr) => arr.length < boardSize);
      if (targetIdx === -1) targetIdx = numBoards - 1;
    }
    buckets[targetIdx].push(item);
    bucketMeanings[targetIdx].add(mk);
  }

  return buckets.filter((slice) => slice.length > 0).map((slice) => {
    // Disambiguate any remaining colliding meanings within the same board using a hint that actually differs
    const groups = new Map();
    for (const it of slice) {
      const k = fold(it.meaning);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    }
    for (const dupes of groups.values()) {
      if (dupes.length <= 1) continue;
      const posSet = new Set(dupes.map((d) => d.pos || ""));
      const usePos = posSet.size === dupes.length && !posSet.has("");
      for (const it of dupes) {
        const hint = usePos ? it.pos : (it.py || it.pos || (it.n && it.n.band) || "");
        if (hint) it.meaning = `${it.meaning} (${hint})`;
      }
    }
    return {
      items: slice,
      left: shuffleMatchArr(slice.map((it) => ({ id: it.id, w: it.w, py: it.py, matched: false }))),
      right: shuffleMatchArr(slice.map((it) => ({ id: it.id, meaning: it.meaning, fullMeaning: it.fullMeaning, matched: false })))
    };
  });
}

async function gradeMatchWord(entry, hadMistake, isRetry = false) {
  const n = entry && entry.n;
  const beforeLvl = n ? noteLevel(n) : 0;
  // Reinforcement retry rounds and free-practice mode never alter SRS schedules or inflate stats
  if (isRetry || !entry || entry.source === "practice" || !n) {
    return { beforeLvl, afterLvl: beforeLvl, nextIvl: 0, hadMistake: !!hadMistake, skipped: true };
  }
  const now = Date.now();
  if (!S.srs) S.srs = new Map();
  if (!S.cards) S.cards = new Map();
  const validTypes = typesOf(n).map(([t]) => t);
  const wasNewWord = beforeLvl === 0;
  const grade = hadMistake ? 1 : 3;
  const tomorrow0 = dayStart(now) + DAY;
  const gradeAll = S.settings.gradeAll !== false;

  // Only grade the primary/queued skill card plus sibling skills that are actually due today (never touch unstarted wri/clo or future cards)
  const targetSet = new Set();
  if (entry.cardType && validTypes.includes(entry.cardType)) targetSet.add(entry.cardType);
  else if (validTypes[0]) targetSet.add(validTypes[0]);

  if (gradeAll) {
    for (const t of validTypes) {
      const st = S.srs.get(cardId(n, t));
      if (st && st.state !== "new" && (st.state === "learn" || st.state === "relearn" || (st.due || 0) < tomorrow0)) {
        targetSet.add(t);
      }
    }
  }

  const entries = [];
  for (const t of targetSet) {
    const cid = cardId(n, t);
    const prev = S.srs.get(cid);
    const base = Object.assign(typeof freshState === "function" ? freshState() : { due: now, ivl: 0, reps: 0, ease: 2.5, lapses: 0, state: "new" }, prev, { w: n.w });
    let next = (typeof schedule === "function") ? schedule(base, grade, now) : base;
    next.w = n.w;
    next.firstSeen = (prev && (prev.firstSeen || prev.last)) || now;
    // When matched cleanly with 0 mistakes, graduate past today's due window & clear stale learning FSRS payload so next review reads review state cleanly
    if (!hadMistake && (next.state === "learn" || next.state === "relearn" || (next.due || 0) < tomorrow0)) {
      next.state = "review";
      next.ivl = Math.max(1, next.ivl || 1);
      next.step = 0;
      next.due = Math.max(next.due || 0, tomorrow0);
      delete next.fsrs;
    }
    S.srs.set(cid, next);
    S.cards.set(cid, next);
    markWordSeen(n.key, cid);
    entries.push([cid, next]);
  }
  if (entries.length === 1) {
    await Store.put("srs", entries[0][0], entries[0][1]);
  } else if (entries.length > 1) {
    await Store.putMany("srs", entries);
  }
  await saveKin(n, entries);
  await bumpReviewStats(now, grade, wasNewWord);
  updateBadge();
  const afterLvl = noteLevel(n);
  const ivls = entries.map(([, st]) => Math.round(st.ivl || 0)).filter((v) => v > 0);
  const nextIvl = ivls.length ? Math.min(...ivls) : 0;
  return { beforeLvl, afterLvl, nextIvl, hadMistake: !!hadMistake, skipped: false };
}

async function startMatchSession(opts = {}) {
  const scope = opts.scope || "review";
  const seq = (window._matchSeq = (window._matchSeq || 0) + 1);
  if (window._matchTimer) { clearTimeout(window._matchTimer); window._matchTimer = null; }
  if (window._matchClock) { clearInterval(window._matchClock); window._matchClock = null; }
  S.session = null;

  let items = Array.isArray(opts.customItems) && opts.customItems.length
    ? opts.customItems.map((it) => Object.assign({}, it))
    : collectMatchPool(scope, MATCH_ROUND_SIZE, { preferUnseenIds: opts.preferUnseenIds || null });

  // If pool is empty because meanings aren't loaded yet, fetch Vietnamese meanings for due/active/weak notes once
  if (!items.length && typeof ensureVi === "function") {
    let missing = [];
    if (scope === "weak") {
      const weakRaw = S.notes
        .filter((n) => n.kind === "vocab" && n.w && !(n.deck && n.deck.id === "bo-thu") && (noteLapses(n) > 0 || noteLevel(n) === 1))
        .sort((a, b) => (noteLapses(b) - noteLapses(a)) || (noteLevel(a) - noteLevel(b)));
      const seenM = new Set();
      for (const n of weakRaw) {
        if (seenM.has(n.w)) continue;
        seenM.add(n.w);
        missing.push(n.w);
        if (missing.length >= 40) break;
      }
    } else {
      const q = buildQueue(Date.now());
      missing = [...q.learn, ...q.review, ...q.fresh].slice(0, 40).map((r) => r.n.w).filter(Boolean);
    }
    if (missing.length) {
      try { await ensureVi(missing); } catch (e) {}
      if (window._matchSeq !== seq) return;
      items = collectMatchPool(scope, MATCH_ROUND_SIZE, { preferUnseenIds: opts.preferUnseenIds || null });
    }
  }

  if (!items.length) {
    S.matchSession = null;
    if (scope === "weak") {
      const hasAnyWeakNotes = S.notes.some((n) => n.kind === "vocab" && n.w && !(n.deck && n.deck.id === "bo-thu") && (noteLapses(n) > 0 || noteLevel(n) === 1));
      showToast(hasAnyWeakNotes
        ? "Các từ hay quên hiện chưa có nghĩa tiếng Việt để ghép cặp — hãy ôn bằng Flashcard."
        : "Tuyệt vời! Hiện chưa có từ hay quên nào cần củng cố.");
      const target = location.hash === "#thu-muc/hay-quen" ? "#hoc" : "#thu-muc/hay-quen";
      try { history.replaceState(null, "", target); } catch (e) { location.hash = target; return; }
      route();
      return;
    }
    showToast("Chưa có từ vựng nào có nghĩa để ghép cặp. Hãy bật ít nhất 1 cấp độ TOCFL trong Thư mục.");
    location.hash = "#hoc";
    return;
  }

  const byId = new Map(items.map((it) => [it.id, it]));
  const isWeak = scope === "weak";
  const fromWeak = Boolean(opts.fromWeak || isWeak);
  const isPractice = scope === "practice" || (!isWeak && scope !== "retry" && items.every((it) => it.source === "practice"));
  const dueCount = items.filter((it) => it.source !== "practice").length;
  const seenBase = (isWeak && opts.preferUnseenIds && opts.preferUnseenIds.size > 0 && items.every((it) => opts.preferUnseenIds.has(it.id)))
    ? []
    : [...(opts.seenWeakIds || [])];
  const seenWeakIds = fromWeak ? new Set([...seenBase, ...items.map((it) => it.id)]) : new Set();
  const listenMode = typeof opts.listenMode === "boolean" ? opts.listenMode : getMatchPref("shth-match-listen", false);
  const audioOn = listenMode ? true : getMatchPref("shth-match-audio", true);
  S.matchSession = {
    seq,
    scope: isPractice ? "practice" : scope,
    isRetry: scope === "retry",
    isWeak,
    fromWeak,
    seenWeakIds,
    isPractice,
    dueCount,
    items,
    byId,
    boards: buildMatchBoards(items, MATCH_BOARD_SIZE),
    boardIdx: 0,
    matchedTotal: 0,
    mistakes: {},
    wrongTaps: 0,
    gradedIds: new Set(),
    levelChanges: {},
    _gradeChain: Promise.resolve(),
    startedAt: Date.now(),
    finishedAt: 0,
    finished: false,
    listenMode,
    speechRate: getMatchRatePref(),
    audioOn,
    showPinyin: getMatchPref("shth-match-py", false)
  };
  renderMatchView();
}

function renderMatchView() {
  const ms = S.matchSession;
  if (!ms) { VIEWS["hoc"](); return; }
  if (window._matchTimer) { clearTimeout(window._matchTimer); window._matchTimer = null; }
  if (window._matchClock) { clearInterval(window._matchClock); window._matchClock = null; }
  window.onkeydown = null;

  // --- SUMMARY SCREEN ---
  if (ms.finished) {
    const renderSummary = () => {
      if (S.matchSession !== ms) return;
      const total = ms.items.length;
      const missedItems = ms.items.filter((it) => (ms.mistakes[it.id] || 0) > 0);
      const cleanCount = total - missedItems.length;
      const accPct = total ? Math.round((cleanCount / total) * 100) : 100;
      const elapsed = fmtMatchElapsed((ms.finishedAt || Date.now()) - ms.startedAt);
      const cAfter = todayCounts();
      const dueMatchAfter = countDueMatchWords(cAfter.q);
      const inWeakFlow = Boolean(ms.isWeak || ms.fromWeak);
      const weakAfter = inWeakFlow ? countWeakMatchWords() : 0;
      const stAfter = todayStats();
      const reviewedToday = Math.max(0, stAfter.reviews - stAfter.newCards);
      const targetRev = Math.max(5, Math.round(Number(S.settings.reviewPerDay) || 30));
      const revDone = reviewedToday >= targetRev || (cAfter.due === 0 && stAfter.reviews > 0);
      const revPct = revDone ? 100 : Math.min(99, Math.floor((reviewedToday / targetRev) * 100));
      const lcMap = ms.levelChanges || {};
      let upgradedCnt = 0, maintainedCnt = 0, lapsedCnt = 0;
      if (!ms.isRetry && !ms.isPractice) {
        for (const it of ms.items) {
          const lc = lcMap[it.id];
          if (!lc || lc.skipped) continue;
          if (lc.hadMistake) lapsedCnt++;
          else if (lc.afterLvl > lc.beforeLvl) upgradedCnt++;
          else maintainedCnt++;
        }
      }
      const missedSuffix = (ms.isPractice || ms.isRetry)
        ? ""
        : (ms.isWeak
          ? (lapsedCnt === 0 ? " · giữ nguyên lịch SRS" : (lapsedCnt < missedItems.length ? ` · ${fmt(lapsedCnt)} từ đến hạn về Mới học` : " · đã đưa về Mới học"))
          : " · đã đưa về Mới học");
      const nextRoundIcon = (liveWeak) => ms.listenMode ? "headphones" : (inWeakFlow && liveWeak > 0 ? "target" : "style");
      const nextRoundText = (liveDue, liveFresh, liveWeak) => {
        if (inWeakFlow) {
          if (liveWeak > 0) {
            return `${ms.listenMode ? "Nghe rèn tiếp" : "Rèn tiếp"} ${fmt(Math.min(MATCH_ROUND_SIZE, liveWeak))} từ hay quên (còn ${fmt(liveWeak)}) →`;
          }
          return liveDue > 0
            ? `Hết từ hay quên! Ôn tiếp ${fmt(Math.min(MATCH_ROUND_SIZE, liveDue))} từ đến hạn →`
            : (liveFresh > 0
              ? `Hết từ hay quên! Ghép tiếp ${fmt(Math.min(MATCH_ROUND_SIZE, liveFresh))} từ mới hôm nay →`
              : "Hết từ hay quên! Ôn luyện thêm 20 từ đã học →");
        }
        return liveDue > 0
          ? `${ms.listenMode ? "Nghe ghép tiếp" : "Ôn tiếp"} ${fmt(Math.min(MATCH_ROUND_SIZE, liveDue))} từ đến hạn (còn ${fmt(liveDue)}) →`
          : (liveFresh > 0
            ? `${ms.listenMode ? "Nghe ghép tiếp" : "Ghép tiếp"} ${fmt(Math.min(MATCH_ROUND_SIZE, liveFresh))} từ mới hôm nay →`
            : (ms.listenMode ? "Nghe ghép thêm 20 từ đã học →" : "Ôn luyện thêm 20 từ đã học →"));
      };

      setView(`
        <div class="w-full max-w-3xl mx-auto px-margin-mobile md:px-margin py-space-lg md:py-space-xl flex flex-col gap-space-lg">
          <section class="bg-paper-card rounded-2xl p-space-lg md:p-space-xl border border-border-subtle shadow-sm flex flex-col gap-space-md">
            <div class="flex items-start justify-between gap-3 flex-wrap">
              <div class="flex items-center gap-3">
                <div class="w-14 h-14 rounded-2xl bg-jade-subtle text-secondary flex items-center justify-center shrink-0 border border-secondary/20">
                  <span class="material-symbols-outlined text-[32px]" aria-hidden="true">${missedItems.length === 0 ? "emoji_events" : "verified"}</span>
                </div>
                <div>
                  <span class="text-xs font-semibold uppercase tracking-wider text-secondary">${ms.isRetry ? "Hoàn thành củng cố từ nhầm" : (ms.isWeak ? (ms.listenMode ? "Hoàn thành Nghe rèn Từ hay quên" : "Hoàn thành lượt rèn Từ hay quên") : (ms.isPractice ? (ms.listenMode ? "Hoàn thành Nghe ghép tự do" : "Hoàn thành ôn luyện tự do") : (ms.listenMode ? "Hoàn thành lượt Nghe ghép nghĩa" : "Hoàn thành lượt ghép cặp")))}</span>
                  <h1 class="font-headline-lg text-2xl font-bold text-on-surface m-0 mt-0.5">${fmt(total)}/${fmt(total)} từ đã ghép xong!</h1>
                </div>
              </div>
              <span class="home-band-status-pill bg-jade-subtle text-secondary border border-secondary/20 font-code">${accPct}% đúng ngay</span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div class="p-3.5 rounded-xl bg-jade-subtle border border-secondary/20 flex flex-col">
                <span class="text-xs font-semibold text-secondary uppercase">Chuẩn ngay lần đầu</span>
                <span class="font-headline-lg text-2xl font-bold text-secondary mt-1">${fmt(cleanCount)}/${fmt(total)}</span>
                <span class="text-xs text-on-surface-variant">${missedItems.length ? `${fmt(missedItems.length)} từ có nhầm` : "Không sai từ nào!"}</span>
              </div>
              <div class="p-3.5 rounded-xl bg-amber-subtle border border-tertiary/30 flex flex-col">
                <span class="text-xs font-semibold text-tertiary uppercase">Thời gian</span>
                <span class="font-headline-lg text-2xl font-bold text-tertiary mt-1 font-code">${esc(elapsed)}</span>
                <span class="text-xs text-on-surface-variant">${ms.boards.length} bàn × ghép nhanh</span>
              </div>
              <div class="p-3.5 rounded-xl bg-paper-muted border border-border-subtle flex flex-col">
                <span class="text-xs font-semibold text-on-surface-variant uppercase">Nhiệm vụ ôn hôm nay</span>
                <span class="font-headline-lg text-2xl font-bold ${revDone ? "text-secondary" : "text-primary"} mt-1 font-code">${fmt(reviewedToday)}/${fmt(targetRev)}</span>
                <div class="w-full h-1.5 rounded-full bg-surface-container mt-1.5 overflow-hidden">
                  <div class="h-full rounded-full ${revDone ? "bg-secondary" : "bg-primary-container"}" style="width:${revPct}%"></div>
                </div>
              </div>
            </div>

            ${(!ms.isRetry && !ms.isPractice && (upgradedCnt + maintainedCnt + lapsedCnt > 0)) ? `
              <div class="flex flex-wrap items-center gap-2 text-xs pt-1" id="matchLevelStrip">
                <span class="font-semibold text-on-surface-variant">Biến động mức nhớ:</span>
                ${upgradedCnt > 0 ? `<span class="home-band-status-pill bg-jade-subtle text-secondary border border-secondary/20 font-code">↑ ${fmt(upgradedCnt)} từ lên bậc nhớ</span>` : ""}
                ${maintainedCnt > 0 ? `<span class="home-band-status-pill bg-paper-base text-on-surface-variant border border-border-subtle font-code">✓ ${fmt(maintainedCnt)} từ giãn lịch ôn</span>` : ""}
                ${lapsedCnt > 0 ? `<span class="home-band-status-pill bg-cinnabar-subtle text-primary border border-primary/20 font-code">↓ ${fmt(lapsedCnt)} từ về Mới học</span>` : ""}
              </div>
            ` : ""}

            ${missedItems.length ? `
              <div class="flex flex-col gap-2.5 pt-3 border-t border-border-subtle">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <h2 class="text-sm font-bold text-primary m-0 flex items-center gap-1.5">
                    <span class="material-symbols-outlined text-[18px]" aria-hidden="true">error_outline</span>
                    <span>Từ nhầm trong lượt vừa rồi (${fmt(missedItems.length)} từ${missedSuffix})</span>
                  </h2>
                  <button type="button" id="btnRetryMissedMatch" class="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-cinnabar-subtle hover:bg-primary-container text-primary hover:text-on-primary text-xs font-semibold border border-primary/20 transition-colors inline-flex items-center gap-1">
                    <span class="material-symbols-outlined text-[16px]" aria-hidden="true">replay</span>
                    <span>Ghép lại ${fmt(missedItems.length)} từ nhầm</span>
                  </button>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  ${missedItems.map((it) => `
                    <div class="p-2.5 rounded-xl bg-paper-base border border-border-subtle flex items-center justify-between gap-2 min-w-0">
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          <a href="#tu/${encodeURIComponent(it.w)}" class="font-serif text-base font-bold text-on-surface hover:text-primary no-underline" lang="zh-Hant">${esc(it.w)}</a>
                          <span class="font-code text-xs text-primary">${esc(it.py)}</span>
                        </div>
                        <div class="text-xs text-on-surface-variant truncate" title="${esc(it.fullMeaning)}">${esc(it.fullMeaning)}</div>
                      </div>
                      <button type="button" class="w-10 h-10 rounded-full bg-paper-card hover:bg-jade-subtle text-secondary border border-border-subtle flex items-center justify-center shrink-0 transition-colors" data-say="${esc(it.w)}" data-rate="${ms.speechRate || 1}" title="Nghe phát âm" aria-label="Nghe ${esc(it.w)}">
                        <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
                      </button>
                    </div>
                  `).join("")}
                </div>
              </div>
            ` : `
              <div class="p-3 rounded-xl bg-jade-subtle text-secondary text-xs font-semibold flex items-center gap-2 border border-secondary/20">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">check_circle</span>
                <span>${ms.isRetry ? "Tuyệt vời! Bạn đã nhớ trọn vẹn toàn bộ các từ vừa nhầm." : (ms.isWeak ? (ms.dueCount === 0 ? "Tuyệt vời! Bạn đã củng cố trọn vẹn lượt từ hay quên này (các từ chưa đến hạn giữ nguyên lịch SRS)." : (ms.dueCount < total ? "Xuất sắc! Các từ hay quên đến hạn đã cập nhật SRS, các từ còn lại được củng cố an toàn." : "Xuất sắc! Toàn bộ từ hay quên đã vượt qua lượt rèn và tự động cập nhật lịch SRS.")) : (ms.isPractice ? "Chế độ ôn luyện tự do · không ảnh hưởng lịch SRS hiện tại." : "Xuất sắc! Toàn bộ từ đã tự động tăng khoảng cách ngày ôn theo thuật toán SRS."))}</span>
              </div>
            `}

            <!-- Collapsible per-word memory level breakdown & 1-click level override -->
            <details id="matchLevelDetails" class="rounded-xl bg-paper-base border border-border-subtle p-3">
              <summary class="list-none cursor-pointer select-none text-xs font-semibold text-on-surface flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-1.5 min-w-0">
                  <span class="material-symbols-outlined text-[17px] text-secondary shrink-0" aria-hidden="true">psychology</span>
                  <span>Chi tiết mức nhớ ${fmt(total)} từ vừa ôn (chỉnh nhanh nếu muốn)</span>
                </span>
                <span id="matchLevelDetailsToggle" class="text-on-surface-variant font-medium shrink-0 whitespace-nowrap">Bấm để mở ▾</span>
              </summary>
              <div class="flex flex-col gap-2 mt-3 pt-2.5 border-t border-border-subtle max-h-[360px] overflow-y-auto pr-1 custom-scrollbar">
                ${ms.items.map((it) => {
                  const lc = lcMap[it.id];
                  const curLvl = it.n ? noteLevel(it.n) : 0;
                  const liveLapses = it.n ? noteLapses(it.n) : (it.lapses || 0);
                  let badgeCls = "bg-paper-muted text-on-surface-variant border-border-subtle";
                  let badgeTxt = `Mức: ${LEVELS[curLvl] || LEVELS[0]}`;
                  if (lc && !lc.skipped) {
                    if (lc.hadMistake) {
                      badgeCls = "bg-cinnabar-subtle text-primary border-primary/20";
                      badgeTxt = lc.beforeLvl !== lc.afterLvl
                        ? `${LEVELS[lc.beforeLvl]} → ${LEVELS[lc.afterLvl]}`
                        : `${LEVELS[lc.afterLvl]} · ôn lại ngay`;
                    } else if (lc.afterLvl > lc.beforeLvl) {
                      badgeCls = "bg-jade-subtle text-secondary border-secondary/20";
                      badgeTxt = `↑ ${LEVELS[lc.beforeLvl]} → ${LEVELS[lc.afterLvl]}${lc.nextIvl ? ` · ${lc.nextIvl}n` : ""}`;
                    } else {
                      badgeCls = "bg-jade-subtle text-secondary border-secondary/20";
                      badgeTxt = `${LEVELS[lc.afterLvl]}${lc.nextIvl ? ` · ôn sau ${lc.nextIvl} ngày` : ""}`;
                    }
                  }
                  return `
                    <div data-match-lvl-row class="p-2.5 rounded-xl bg-paper-card border border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          <a href="#tu/${encodeURIComponent(it.w)}" class="font-serif text-base font-bold text-on-surface hover:text-primary no-underline" lang="zh-Hant">${esc(it.w)}</a>
                          <span class="font-code text-xs text-primary">${esc(it.py)}</span>
                          <span data-match-lvl-badge="${esc(it.id)}" class="px-2 py-0.5 rounded-full text-[11px] font-semibold border ${badgeCls}">${esc(badgeTxt)}</span>
                          ${(inWeakFlow && liveLapses > 0) ? `<span class="px-1.5 py-0.5 rounded-full text-[11px] font-code font-semibold bg-amber-subtle text-tertiary border border-tertiary/30">Quên ${fmt(liveLapses)}×</span>` : ""}
                        </div>
                        <div class="text-xs text-on-surface-variant truncate" title="${esc(it.fullMeaning)}">${esc(it.fullMeaning)}</div>
                      </div>
                      <div class="flex items-center gap-1.5 shrink-0">
                        <button type="button" class="w-10 h-10 rounded-full bg-paper-base hover:bg-jade-subtle text-secondary border border-border-subtle flex items-center justify-center shrink-0 transition-colors" data-say="${esc(it.w)}" data-rate="${ms.speechRate || 1}" title="Nghe phát âm" aria-label="Nghe ${esc(it.w)}">
                          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
                        </button>
                        ${it.n ? `
                        <select class="min-h-[40px] flex-1 sm:flex-none px-2.5 py-1 rounded-lg bg-paper-base border border-border-subtle text-xs font-semibold text-on-surface" data-match-set-lvl="${esc(it.id)}" aria-label="Chỉnh mức nhớ cho ${esc(it.w)}">
                          ${curLvl === 0 ? `<option value="" selected disabled>Chưa học</option>` : ""}
                          ${levelOptions(curLvl, false)}
                        </select>
                        ` : `<span class="px-2.5 py-1.5 rounded-lg bg-paper-muted text-on-surface-variant text-xs font-medium border border-border-subtle whitespace-nowrap">${String(it.id || "").startsWith("speak_") ? "Từ giao tiếp" : "Từ bài đọc"}</span>`}
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            </details>

            <div class="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 pt-2 border-t border-border-subtle">
              <button type="button" id="btnNextMatchRound" class="w-full sm:w-auto sm:flex-1 min-h-[46px] px-5 py-2.5 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-sm font-semibold shadow-sm inline-flex items-center justify-center gap-1.5 transition-colors">
                <span id="btnNextMatchRoundIcon" class="material-symbols-outlined text-[20px]" aria-hidden="true">${nextRoundIcon(weakAfter)}</span>
                <span id="btnNextMatchRoundLabel">${nextRoundText(dueMatchAfter, cAfter.fresh, weakAfter)}</span>
              </button>
              <button type="button" id="btnMatchToFlashcard" class="w-full sm:w-auto min-h-[46px] px-4 py-2.5 rounded-xl bg-paper-muted hover:bg-surface-container text-on-surface border border-border-subtle text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">view_carousel</span>
                <span>Flashcard chi tiết</span>
              </button>
              <a href="${inWeakFlow ? "#thu-muc/hay-quen" : "#trang-chu"}" class="w-full sm:w-auto min-h-[46px] px-4 py-2.5 rounded-xl bg-paper-card hover:bg-surface-container text-on-surface border border-border-subtle text-sm font-semibold inline-flex items-center justify-center gap-1.5 no-underline transition-colors">
                <span>${inWeakFlow ? "Sổ tay từ hay quên" : "Trang chủ"}</span>
              </a>
            </div>
          </section>
        </div>
      `);

      const syncNextMatchBtn = () => {
        const lbl = $("#btnNextMatchRoundLabel");
        if (!lbl) return;
        const liveC = todayCounts();
        const liveDue = countDueMatchWords(liveC.q);
        const liveWeak = inWeakFlow ? countWeakMatchWords() : 0;
        lbl.textContent = nextRoundText(liveDue, liveC.fresh, liveWeak);
        const ic = $("#btnNextMatchRoundIcon");
        if (ic) ic.textContent = nextRoundIcon(liveWeak);
      };
      const detEl = $("#matchLevelDetails");
      const detToggleEl = $("#matchLevelDetailsToggle");
      if (detEl && detToggleEl) {
        detEl.ontoggle = () => {
          detToggleEl.textContent = detEl.open ? "Thu gọn ▴" : "Bấm để mở ▾";
        };
      }
      const btnRetry = $("#btnRetryMissedMatch");
      if (btnRetry) btnRetry.onclick = () => startMatchSession({
        scope: "retry",
        customItems: missedItems,
        listenMode: ms.listenMode,
        fromWeak: inWeakFlow,
        seenWeakIds: ms.seenWeakIds
      });
      const btnNext = $("#btnNextMatchRound");
      if (btnNext) btnNext.onclick = () => {
        if (inWeakFlow) {
          const liveWeak = countWeakMatchWords();
          if (liveWeak > 0) {
            const cumSeen = new Set([...(ms.seenWeakIds || []), ...ms.items.map((it) => it.id)]);
            startMatchSession({
              scope: "weak",
              listenMode: ms.listenMode,
              preferUnseenIds: cumSeen,
              seenWeakIds: cumSeen
            });
            return;
          }
          try {
            history.replaceState(null, "", ms.listenMode ? "#hoc/nghe-ghep" : "#hoc/ghep-cap");
          } catch (e) {}
        }
        const liveC = todayCounts();
        const liveDue = countDueMatchWords(liveC.q);
        startMatchSession({ scope: liveDue > 0 ? "review" : (liveC.fresh > 0 ? "all" : "practice"), listenMode: ms.listenMode });
      };
      const btnFc = $("#btnMatchToFlashcard");
      if (btnFc) btnFc.onclick = () => {
        S.matchSession = null;
        const liveC = todayCounts();
        if (liveC.total > 0) prepareStudySession("all", liveC.total);
        if (location.hash !== "#hoc") location.hash = "#hoc";
        else VIEWS["hoc"]();
      };
      document.querySelectorAll("[data-match-set-lvl]").forEach((sel) => {
        sel.onchange = async () => {
          const item = ms.byId.get(sel.dataset.matchSetLvl);
          if (!item || !item.n) return;
          const newLvl = Number(sel.value);
          if (!Number.isInteger(newLvl) || newLvl < 1 || newLvl > 5) return;
          sel.disabled = true;
          try {
            await applyWordLevel(item.n, newLvl);
            if (S.matchSession !== ms) return;
            const row = sel.closest("[data-match-lvl-row]");
            const badge = row && row.querySelector("[data-match-lvl-badge]");
            if (badge) {
              const ivlDays = [0, 0, 1, 7, 21, 90][newLvl] || 0;
              badge.className = `px-2 py-0.5 rounded-full text-[11px] font-semibold border ${newLvl === 1 ? "bg-cinnabar-subtle text-primary border-primary/20" : "bg-jade-subtle text-secondary border-secondary/20"}`;
              badge.textContent = ivlDays ? `Đã chỉnh: ${LEVELS[newLvl]} · ${ivlDays}n` : `Đã chỉnh: ${LEVELS[newLvl]}`;
            }
            syncNextMatchBtn();
            showToast(`Đã đặt "${item.w}" sang mức ${LEVELS[newLvl]}!`);
          } catch (err) {
            console.error("Failed to override match word level:", err);
            const cur = noteLevel(item.n);
            sel.value = cur > 0 ? String(cur) : "";
            showToast("Không lưu được mức nhớ mới.");
          } finally {
            sel.disabled = false;
          }
        };
      });
    };

    ms._gradeChain.then(renderSummary, renderSummary);
    return;
  }

  // --- ACTIVE MATCH BOARD ---
  while (ms.boardIdx < ms.boards.length && ms.boards[ms.boardIdx].left.every((t) => t.matched)) {
    ms.boardIdx++;
  }
  const board = ms.boards[ms.boardIdx];
  if (!board) {
    ms.finished = true;
    ms.finishedAt = Date.now();
    renderMatchView();
    return;
  }

  const totalWords = ms.items.length;
  const pct = totalWords ? Math.round((ms.matchedTotal / totalWords) * 100) : 0;
  const rightLabels = ["A", "B", "C", "D", "E"];
  const scopeLabel = ms.isRetry ? "Củng cố từ nhầm" : (ms.isWeak ? "Từ hay quên · ưu tiên sai nhiều" : (ms.isPractice ? "Ôn luyện tự do" : (ms.listenMode ? "Nghe ghép nghĩa" : "Ôn nhanh")));

  setView(`
    <div class="w-full max-w-4xl mx-auto px-margin-mobile md:px-margin py-space-md md:py-space-lg flex flex-col gap-space-md">
      <!-- Top Mode Switcher & Controls -->
      <section class="bg-paper-card rounded-2xl p-3.5 sm:p-space-md border border-border-subtle shadow-sm flex flex-col gap-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="w-full sm:w-auto grid grid-cols-2 sm:inline-flex items-center gap-1 bg-surface-container p-1 rounded-xl">
            <button type="button" class="min-h-[40px] px-2.5 sm:px-3 py-1 rounded-lg bg-paper-card ${ms.isWeak ? "text-tertiary" : "text-primary"} shadow-sm text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap" aria-pressed="true">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">${ms.listenMode ? "headphones" : (ms.isWeak ? "target" : "style")}</span>
              <span class="sm:hidden">${ms.listenMode ? (ms.isWeak ? "Nghe từ yếu" : "Nghe ghép") : (ms.isWeak ? "Từ hay quên" : "Ghép cặp")}</span>
              <span class="hidden sm:inline">${ms.listenMode ? (ms.isWeak ? "Nghe rèn Từ hay quên" : "Nghe ghép nghĩa") : (ms.isWeak ? "Rèn Từ hay quên" : "Ghép cặp nhanh")}</span>
            </button>
            <button type="button" id="btnSwitchToFlashcard" class="min-h-[40px] px-2.5 sm:px-3 py-1 rounded-lg text-on-surface-variant hover:text-on-surface text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors" aria-pressed="false">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">view_carousel</span>
              <span class="sm:hidden">Flashcard</span>
              <span class="hidden sm:inline">Flashcard chi tiết</span>
            </button>
          </div>

          <div class="flex items-center justify-between sm:justify-end gap-1 sm:gap-1.5 flex-wrap">
            <div class="flex items-center gap-1 sm:gap-1.5 flex-wrap">
              <button type="button" id="btnMatchListen" aria-pressed="${ms.listenMode}" title="Ẩn chữ Hán, chỉ nghe phát âm Đài Loan để ghép nghĩa (luyện phản xạ nghe TOCFL)" class="min-h-[40px] px-2 sm:px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border whitespace-nowrap transition-colors ${ms.listenMode ? "bg-secondary text-white border-secondary shadow-sm" : "bg-paper-base text-on-surface-variant hover:text-secondary hover:bg-jade-subtle border-border-subtle"}">
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">headphones</span>
                <span>Ẩn chữ</span>
              </button>
              <button type="button" id="btnMatchRate" aria-pressed="${ms.speechRate < 1}" aria-label="Tốc độ phát âm ${ms.speechRate < 1 ? "0.75x chậm" : "1x chuẩn"}" title="Đổi tốc độ đọc tiếng Trung (1x chuẩn ↔ 0.75x chậm)" class="min-h-[40px] min-w-[40px] px-2 py-1 rounded-lg text-xs font-code font-bold inline-flex items-center justify-center border whitespace-nowrap transition-colors ${ms.speechRate < 1 ? "bg-amber-subtle text-tertiary border-tertiary/30" : "bg-paper-base text-on-surface-variant border-border-subtle hover:bg-surface-container"}">
                ${ms.speechRate < 1 ? "0.75x" : "1x"}
              </button>
              <button type="button" id="btnMatchAudio" aria-pressed="${ms.audioOn}" aria-label="${ms.listenMode ? "Âm thanh luôn bật khi ẩn chữ" : (ms.audioOn ? "Tắt tự động phát âm" : "Bật tự động phát âm")}" ${ms.listenMode ? 'disabled' : ''} title="${ms.listenMode ? "Âm thanh luôn bật trong chế độ Nghe ghép nghĩa" : "Tự phát âm giọng Đài Loan khi bấm chữ Hán"}" class="min-h-[40px] min-w-[40px] px-2 sm:px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 border whitespace-nowrap transition-colors ${ms.audioOn ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-paper-base text-on-surface-variant border-border-subtle"} ${ms.listenMode ? "opacity-75 cursor-not-allowed" : ""}">
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">${ms.audioOn ? "volume_up" : "volume_off"}</span>
                <span class="hidden sm:inline">Âm thanh</span>
              </button>
              <button type="button" id="btnMatchPinyin" aria-pressed="${ms.showPinyin}" title="Ẩn hoặc hiện phiên âm Pinyin dưới chữ Hán" class="min-h-[40px] px-2 sm:px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border whitespace-nowrap transition-colors ${ms.showPinyin ? "bg-cinnabar-subtle text-primary border-primary/30" : "bg-paper-base text-on-surface-variant border-border-subtle"}">
                <span class="font-code text-[11px]">Pīnyīn</span>
              </button>
            </div>
            <button type="button" id="btnMatchStop" class="min-h-[40px] px-2 sm:px-2.5 py-1 rounded-lg text-xs font-medium text-on-surface-variant hover:text-primary hover:bg-cinnabar-subtle whitespace-nowrap transition-colors">
              Dừng
            </button>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="px-2.5 py-0.5 rounded-full bg-cinnabar-subtle text-primary font-code font-bold" id="matchBoardPill">Bàn ${ms.boardIdx + 1}/${ms.boards.length}</span>
            <span class="text-on-surface-variant font-medium"><span id="matchScopeLabel">${esc(scopeLabel)}</span> · <strong class="text-on-surface font-code" id="matchMatchedCount">${ms.matchedTotal}/${totalWords}</strong> từ</span>
          </div>
          <div class="flex items-center gap-2.5">
            <span id="matchStatusHint" class="text-xs font-semibold text-secondary" role="status">${ms.listenMode ? "Bấm loa để nghe rồi chọn nghĩa tương ứng" : "Chọn 1 chữ Hán và nghĩa tương ứng"}</span>
            <span class="font-code text-xs px-2 py-0.5 rounded-md bg-surface-container text-on-surface font-semibold" id="matchTimerDisplay">${fmtMatchElapsed(Date.now() - ms.startedAt)}</span>
          </div>
        </div>

        <div class="w-full h-2 rounded-full bg-surface-container overflow-hidden">
          <div class="h-full rounded-full bg-secondary transition-all duration-300" id="matchProgressBar" style="width:${pct}%"></div>
        </div>
      </section>

      <!-- 2-Column 5-Pair Match Board -->
      <section class="bg-paper-card rounded-2xl p-3.5 sm:p-space-lg border border-border-subtle shadow-sm flex flex-col gap-3">
        <div class="grid grid-cols-2 gap-3 text-[11px] font-bold uppercase tracking-wider text-on-surface-variant px-1">
          <span class="flex items-center gap-1 min-w-0" id="matchLeftColHeader">
            <span class="material-symbols-outlined text-[15px] text-secondary shrink-0" aria-hidden="true">${ms.listenMode ? "headphones" : "translate"}</span>
            <span class="truncate">${ms.listenMode ? "Nghe phát âm · chọn loa" : "Chữ Hán · nghe"}</span>
          </span>
          <span class="flex items-center gap-1 min-w-0"><span class="material-symbols-outlined text-[15px] text-primary shrink-0" aria-hidden="true">menu_book</span> <span class="truncate">Nghĩa tiếng Việt</span></span>
        </div>

        <div class="match-board-grid" id="matchBoardGrid">
          <div class="match-col" id="matchLeftCol">
            ${board.left.map((tile, idx) => {
              const masked = ms.listenMode && !tile.matched;
              return `
              <button type="button" class="match-tile${tile.matched ? " is-matched" : ""}${masked ? " is-listen-masked" : ""}" data-match-side="left" data-match-id="${esc(tile.id)}" data-match-idx="${idx}" aria-label="${masked ? `Nghe từ số ${idx + 1}` : esc(tile.w)}" ${tile.matched ? "disabled" : ""}>
                <span class="match-tile-badge hidden sm:inline">${idx + 1}</span>
                <span class="material-symbols-outlined match-tile-audio-dot" aria-hidden="true">${tile.matched ? "check_circle" : "volume_up"}</span>
                <span class="match-tile-listen-face${masked ? "" : " hidden"}">
                  <span class="match-tile-listen-ring"><span class="material-symbols-outlined text-[22px]" aria-hidden="true">volume_up</span></span>
                  <span class="text-xs font-semibold text-on-surface-variant">Nghe từ #${idx + 1}</span>
                </span>
                <span class="match-tile-han${masked ? " hidden" : ""}" lang="zh-Hant">${esc(tile.w)}</span>
                <span class="match-tile-py${(ms.showPinyin && !masked) ? "" : " hidden"}">${esc(tile.py)}</span>
              </button>
            `;
            }).join("")}
          </div>
          <div class="match-col" id="matchRightCol">
            ${board.right.map((tile, idx) => `
              <button type="button" class="match-tile${tile.matched ? " is-matched" : ""}" data-match-side="right" data-match-id="${esc(tile.id)}" data-match-idx="${idx}" title="${esc(tile.fullMeaning)}" ${tile.matched ? "disabled" : ""}>
                <span class="match-tile-badge hidden sm:inline">${rightLabels[idx] || idx + 1}</span>
                <span class="match-tile-meaning">${esc(tile.meaning)}</span>
              </button>
            `).join("")}
          </div>
        </div>
      </section>

      <div class="flex flex-col items-center justify-center gap-1.5 text-center text-xs text-on-surface-variant">
        <div>${ms.isWeak ? "Ưu tiên từ có số lần quên cao nhất · Từ đến hạn cập nhật SRS, từ chưa đến hạn chỉ củng cố" : (ms.isPractice ? "Chế độ ôn luyện tự do · không ảnh hưởng lịch SRS" : (ms.isRetry ? "Củng cố lại các từ vừa nhầm" : "Đúng ngay → tự tăng bậc nhớ & giãn lịch SRS · Nhầm → về Mới học để ôn lại"))}</div>
        <div class="hidden sm:flex items-center justify-center gap-3">
          <span><kbd class="font-code px-1.5 py-0.5 rounded bg-surface-container text-on-surface">1–5</kbd> ${ms.listenMode ? "Nghe & chọn loa" : "Chọn chữ Hán"}</span>
          <span>•</span>
          <span><kbd class="font-code px-1.5 py-0.5 rounded bg-surface-container text-on-surface">A–E</kbd> Chọn nghĩa</span>
          <span>•</span>
          <span><kbd class="font-code px-1.5 py-0.5 rounded bg-surface-container text-on-surface">Esc</kbd> Bỏ chọn</span>
        </div>
      </div>
    </div>
  `);

  // Live stopwatch
  window._matchClock = setInterval(() => {
    if (S.matchSession !== ms || ms.finished) { clearInterval(window._matchClock); window._matchClock = null; return; }
    const el = $("#matchTimerDisplay");
    if (el) el.textContent = fmtMatchElapsed(Date.now() - ms.startedAt);
  }, 1000);

  // Interactive board state (declared before controls so btnListen can guard on locked)
  let selLeft = null;
  let selRight = null;
  let firstSide = null;
  let locked = false;
  const statusEl = $("#matchStatusHint");

  // Controls
  const btnListen = $("#btnMatchListen");
  const btnRate = $("#btnMatchRate");
  const btnAudio = $("#btnMatchAudio");
  const syncAudioBtnUI = () => {
    if (!btnAudio) return;
    btnAudio.disabled = !!ms.listenMode;
    btnAudio.setAttribute("aria-pressed", String(ms.audioOn));
    btnAudio.setAttribute("aria-label", ms.listenMode ? "Âm thanh luôn bật khi ẩn chữ" : (ms.audioOn ? "Tắt tự động phát âm" : "Bật tự động phát âm"));
    btnAudio.title = ms.listenMode ? "Âm thanh luôn bật trong chế độ Nghe ghép nghĩa" : "Tự phát âm giọng Đài Loan khi bấm chữ Hán";
    btnAudio.className = `min-h-[40px] min-w-[40px] px-2 sm:px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 border whitespace-nowrap transition-colors ${ms.audioOn ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-paper-base text-on-surface-variant border-border-subtle"} ${ms.listenMode ? "opacity-75 cursor-not-allowed" : ""}`;
    const ic = btnAudio.querySelector(".material-symbols-outlined");
    if (ic) ic.textContent = ms.audioOn ? "volume_up" : "volume_off";
  };
  if (btnListen) {
    btnListen.onclick = () => {
      if (locked) return;
      ms.listenMode = !ms.listenMode;
      setMatchPref("shth-match-listen", ms.listenMode);
      ms.audioOn = ms.listenMode ? true : getMatchPref("shth-match-audio", true);
      if (!ms.audioOn && "speechSynthesis" in window) {
        try { window.speechSynthesis.cancel(); } catch (e) {}
      }
      if (ms.listenMode && !("speechSynthesis" in window)) {
        showToast("Trình duyệt không hỗ trợ đọc tự động — hãy tắt \"Ẩn chữ\" nếu không nghe thấy.");
      }
      try {
        history.replaceState(null, "", (ms.isWeak || ms.fromWeak) ? "#hoc/tu-yeu" : (ms.listenMode ? "#hoc/nghe-ghep" : "#hoc/ghep-cap"));
      } catch (e) {}
      renderMatchView();
      const nextListen = $("#btnMatchListen");
      if (nextListen) nextListen.focus();
    };
  }
  if (btnRate) {
    btnRate.onclick = () => {
      ms.speechRate = ms.speechRate < 1 ? 1 : 0.75;
      setMatchRatePref(ms.speechRate);
      btnRate.textContent = ms.speechRate < 1 ? "0.75x" : "1x";
      btnRate.setAttribute("aria-pressed", String(ms.speechRate < 1));
      btnRate.setAttribute("aria-label", `Tốc độ phát âm ${ms.speechRate < 1 ? "0.75x chậm" : "1x chuẩn"}`);
      btnRate.className = `min-h-[40px] min-w-[40px] px-2 py-1 rounded-lg text-xs font-code font-bold inline-flex items-center justify-center border whitespace-nowrap transition-colors ${ms.speechRate < 1 ? "bg-amber-subtle text-tertiary border-tertiary/30" : "bg-paper-base text-on-surface-variant border-border-subtle hover:bg-surface-container"}`;
      showToast(ms.speechRate < 1 ? "Tốc độ phát âm: 0.75x (chậm, rõ thanh điệu)" : "Tốc độ phát âm: 1x (chuẩn Đài Loan)");
    };
  }
  if (btnAudio) {
    btnAudio.onclick = () => {
      if (ms.listenMode) return;
      ms.audioOn = !ms.audioOn;
      setMatchPref("shth-match-audio", ms.audioOn);
      if (!ms.audioOn && "speechSynthesis" in window) {
        try { window.speechSynthesis.cancel(); } catch (e) {}
      }
      syncAudioBtnUI();
    };
  }
  const btnPy = $("#btnMatchPinyin");
  if (btnPy) {
    btnPy.onclick = () => {
      ms.showPinyin = !ms.showPinyin;
      setMatchPref("shth-match-py", ms.showPinyin);
      btnPy.setAttribute("aria-pressed", String(ms.showPinyin));
      btnPy.className = `min-h-[40px] px-2 sm:px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border whitespace-nowrap transition-colors ${ms.showPinyin ? "bg-cinnabar-subtle text-primary border-primary/30" : "bg-paper-base text-on-surface-variant border-border-subtle"}`;
      document.querySelectorAll('[data-match-side="left"]').forEach((btn) => {
        const isMasked = btn.classList.contains("is-listen-masked");
        const pyEl = btn.querySelector(".match-tile-py");
        if (pyEl) pyEl.classList.toggle("hidden", !ms.showPinyin || isMasked);
      });
    };
  }
  const btnStop = $("#btnMatchStop");
  if (btnStop) {
    btnStop.onclick = async () => {
      btnStop.disabled = true;
      await ms._gradeChain.catch(() => {});
      if (S.matchSession !== ms) return;
      S.matchSession = null;
      if (window._matchClock) { clearInterval(window._matchClock); window._matchClock = null; }
      location.hash = "#trang-chu";
    };
  }
  const btnToFc = $("#btnSwitchToFlashcard");
  if (btnToFc) {
    btnToFc.onclick = async () => {
      btnToFc.disabled = true;
      await ms._gradeChain.catch(() => {});
      if (S.matchSession !== ms) return;
      S.matchSession = null;
      if (window._matchClock) { clearInterval(window._matchClock); window._matchClock = null; }
      const liveC = todayCounts();
      if (liveC.total > 0) prepareStudySession("all", liveC.total);
      if (location.hash !== "#hoc") location.hash = "#hoc";
      else VIEWS["hoc"]();
    };
  }

  // Interactive tile selection & pairing (in-place DOM state, zero flicker)

  const clearSelection = () => {
    if (selLeft) selLeft.btn.classList.remove("is-selected");
    if (selRight) selRight.btn.classList.remove("is-selected");
    selLeft = null;
    selRight = null;
    firstSide = null;
  };

  const evaluatePair = () => {
    if (!selLeft || !selRight) return;
    const L = selLeft;
    const R = selRight;
    const startedSide = firstSide || "left";
    selLeft = null;
    selRight = null;
    firstSide = null;
    L.btn.classList.remove("is-selected");
    R.btn.classList.remove("is-selected");

    // Defense-in-depth for exact synonym meanings on the same board: swap right tile ids if meaning text is identical
    let isMatch = L.tile.id === R.tile.id;
    if (!isMatch) {
      const trueRight = board.right.find((t) => !t.matched && t.id === L.tile.id);
      if (trueRight && fold(trueRight.meaning) === fold(R.tile.meaning)) {
        const otherId = R.tile.id;
        R.tile.id = L.tile.id;
        trueRight.id = otherId;
        R.btn.dataset.matchId = R.tile.id;
        const trueBtn = document.querySelector(`[data-match-side="right"][data-match-idx="${board.right.indexOf(trueRight)}"]`);
        if (trueBtn) trueBtn.dataset.matchId = trueRight.id;
        isMatch = true;
      }
    }

    if (isMatch) {
      L.tile.matched = true;
      R.tile.matched = true;
      // Reveal hidden Hanzi & Pinyin immediately upon matching in Listening Match mode!
      L.btn.classList.remove("is-listen-masked");
      L.btn.setAttribute("aria-label", L.tile.w);
      const lf = L.btn.querySelector(".match-tile-listen-face");
      if (lf) lf.classList.add("hidden");
      const hf = L.btn.querySelector(".match-tile-han");
      if (hf) hf.classList.remove("hidden");
      const pf = L.btn.querySelector(".match-tile-py");
      if (pf) pf.classList.toggle("hidden", !ms.showPinyin);

      L.btn.classList.add("is-correct");
      R.btn.classList.add("is-correct");
      L.btn.disabled = true;
      R.btn.disabled = true;
      const dot = L.btn.querySelector(".match-tile-audio-dot");
      if (dot) dot.textContent = "check_circle";
      if (ms.audioOn) playChime(true);

      ms.matchedTotal++;
      const cntEl = $("#matchMatchedCount");
      if (cntEl) cntEl.textContent = `${ms.matchedTotal}/${totalWords}`;
      const barEl = $("#matchProgressBar");
      if (barEl) barEl.style.width = `${Math.round((ms.matchedTotal / totalWords) * 100)}%`;
      if (statusEl) {
        statusEl.className = "text-xs font-semibold text-secondary";
        statusEl.textContent = `✓ Chuẩn xác! (${L.tile.w})`;
      }

      const entry = ms.byId.get(L.tile.id);
      if (entry && !ms.gradedIds.has(entry.id)) {
        ms.gradedIds.add(entry.id);
        const hadMistake = (ms.mistakes[entry.id] || 0) > 0;
        ms._gradeChain = ms._gradeChain
          .then(() => gradeMatchWord(entry, hadMistake, ms.isRetry))
          .then((res) => { if (res) ms.levelChanges[entry.id] = res; })
          .catch((err) => console.warn("Match grade failed:", err));
      }

      const boardCleared = board.left.every((t) => t.matched);
      setTimeout(() => {
        if (S.matchSession !== ms) return;
        L.btn.classList.remove("is-correct");
        R.btn.classList.remove("is-correct");
        L.btn.classList.add("is-matched");
        R.btn.classList.add("is-matched");
      }, 220);

      if (boardCleared) {
        locked = true;
        window._matchTimer = setTimeout(() => {
          if (S.matchSession !== ms) return;
          if (ms.boardIdx + 1 < ms.boards.length) {
            ms.boardIdx++;
            renderMatchView();
          } else {
            ms.finished = true;
            ms.finishedAt = Date.now();
            renderMatchView();
          }
        }, 380);
      }
    } else {
      locked = true;
      ms.wrongTaps++;
      const promptId = startedSide === "right" ? R.tile.id : L.tile.id;
      ms.mistakes[promptId] = (ms.mistakes[promptId] || 0) + 1;
      L.btn.classList.add("is-wrong");
      R.btn.classList.add("is-wrong");
      if (ms.audioOn) playChime(false);
      if (statusEl) {
        statusEl.className = "text-xs font-semibold text-primary";
        statusEl.textContent = "Chưa khớp — thử ghép lại nhé!";
      }
      window._matchTimer = setTimeout(() => {
        if (S.matchSession !== ms) return;
        L.btn.classList.remove("is-wrong");
        R.btn.classList.remove("is-wrong");
        locked = false;
      }, 420);
    }
  };

  const activateTile = (side, idx) => {
    if (locked || S.matchSession !== ms) return;
    const list = side === "left" ? board.left : board.right;
    const tile = list[idx];
    if (!tile || tile.matched) return;
    const btn = document.querySelector(`[data-match-side="${side}"][data-match-idx="${idx}"]`);
    if (!btn || btn.disabled) return;

    if (side === "left") {
      if (ms.audioOn || ms.listenMode) {
        say(tile.w, ms.speechRate || 1);
        if (btn._speakTimer) clearTimeout(btn._speakTimer);
        btn.classList.remove("is-speaking");
        void btn.offsetWidth;
        btn.classList.add("is-speaking");
        btn._speakTimer = setTimeout(() => {
          btn.classList.remove("is-speaking");
          btn._speakTimer = null;
        }, 460);
      }
      if (selLeft && selLeft.idx === idx) {
        // In Listening Match mode, re-tapping the selected audio tile replays pronunciation cleanly instead of deselecting!
        if (ms.listenMode) return;
        selLeft.btn.classList.remove("is-selected");
        selLeft = null;
        if (!selRight) firstSide = null;
        return;
      }
      if (selLeft) selLeft.btn.classList.remove("is-selected");
      selLeft = { idx, tile, btn };
      if (!firstSide) firstSide = "left";
      btn.classList.add("is-selected");
    } else {
      if (selRight && selRight.idx === idx) {
        selRight.btn.classList.remove("is-selected");
        selRight = null;
        if (!selLeft) firstSide = null;
        return;
      }
      if (selRight) selRight.btn.classList.remove("is-selected");
      selRight = { idx, tile, btn };
      if (!firstSide) firstSide = "right";
      btn.classList.add("is-selected");
    }

    if (selLeft && selRight) evaluatePair();
  };

  document.querySelectorAll("[data-match-side]").forEach((btn) => {
    btn.onclick = () => activateTile(btn.dataset.matchSide, Number(btn.dataset.matchIdx));
  });

  window.onkeydown = (e) => {
    if (S.matchSession !== ms || ms.finished) return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable)) return;
    if (e.key === "Escape") { clearSelection(); return; }
    if (e.key >= "1" && e.key <= "5") {
      const i = Number(e.key) - 1;
      if (i < board.left.length) { e.preventDefault(); activateTile("left", i); }
      return;
    }
    const lower = String(e.key || "").toLowerCase();
    const rIdx = ["a", "b", "c", "d", "e"].indexOf(lower);
    if (rIdx >= 0 && rIdx < board.right.length) {
      e.preventDefault();
      activateTile("right", rIdx);
    }
  };
}

VIEWS["hoc"] = (arg) => {
  if (arg === "tu-yeu") {
    if (S.matchSession && !S.matchSession.finished && (S.matchSession.isWeak || S.matchSession.fromWeak)) {
      renderMatchView();
      return;
    }
    startMatchSession({ scope: "weak", listenMode: false });
    return;
  }
  if (arg === "ghep-cap" || arg === "nghe-ghep") {
    const wantListen = arg === "nghe-ghep";
    setMatchPref("shth-match-listen", wantListen);
    if (S.matchSession && !S.matchSession.finished && !S.matchSession.isWeak && !S.matchSession.fromWeak) {
      if (S.matchSession.listenMode !== wantListen) {
        S.matchSession.listenMode = wantListen;
        S.matchSession.audioOn = wantListen ? true : getMatchPref("shth-match-audio", true);
        if (!S.matchSession.audioOn && "speechSynthesis" in window) {
          try { window.speechSynthesis.cancel(); } catch (e) {}
        }
        if (wantListen && !("speechSynthesis" in window)) {
          showToast("Trình duyệt không hỗ trợ đọc tự động — hãy tắt \"Ẩn chữ\" nếu không nghe thấy.");
        }
      }
      renderMatchView();
      return;
    }
    if (wantListen && !("speechSynthesis" in window)) {
      showToast("Trình duyệt không hỗ trợ đọc tự động — hãy tắt \"Ẩn chữ\" nếu không nghe thấy.");
    }
    const cNow = todayCounts();
    const dueMatchNow = countDueMatchWords(cNow.q);
    startMatchSession({
      scope: dueMatchNow > 0 ? "review" : (cNow.fresh > 0 ? "all" : "practice"),
      listenMode: wantListen
    });
    return;
  }
  if (S.matchSession) {
    S.matchSession = null;
    if (window._matchTimer) { clearTimeout(window._matchTimer); window._matchTimer = null; }
    if (window._matchClock) { clearInterval(window._matchClock); window._matchClock = null; }
  }
  if (!S.session) {
    const c = todayCounts();
    const dueMatch = countDueMatchWords(c.q);
    const weakMatch = countWeakMatchWords();
    const st = todayStats();
    const targetNew = Math.max(1, Number(S.settings.newPerDay || 8));
    const targetRev = Math.max(5, Math.round(Number(S.settings.reviewPerDay) || 30));

    setView(`
      <div class="max-w-4xl mx-auto px-margin-mobile md:px-margin py-space-xl flex flex-col gap-space-lg">
        <section class="bg-paper-card rounded-2xl p-space-lg md:p-space-xl border border-border-subtle shadow-sm flex flex-col gap-space-md">
          <div class="flex items-center gap-2">
            <span class="w-1.5 h-5 rounded-full bg-primary-container"></span>
            <h1 class="font-headline-lg text-2xl md:text-3xl font-bold text-on-surface">Phiên học &amp; Ôn tập hôm nay</h1>
          </div>
          <p class="font-body-md text-sm text-on-surface-variant">
            Chọn <strong>Ghép cặp nhanh 20 từ</strong> (4 bàn × 5 cặp có phát âm Đài Loan) để ôn tốc độ cao và tự động cập nhật lịch SRS, hoặc dùng <strong>Flashcard chi tiết</strong> khi học từ mới &amp; tập viết nét.
          </p>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-space-md my-space-sm">
            <div class="p-space-md rounded-2xl bg-amber-subtle border border-tertiary/30 flex flex-col">
              <span class="text-xs font-semibold text-tertiary uppercase">Đến hạn ôn</span>
              <span class="font-headline-lg text-2xl font-bold text-tertiary mt-1">${fmt(c.due)} <small class="text-xs font-normal">thẻ</small></span>
              <span class="text-xs text-on-surface-variant mt-0.5">Mục tiêu: ${fmt(targetRev)} thẻ</span>
            </div>
            <div class="p-space-md rounded-2xl bg-cinnabar-subtle border border-primary/20 flex flex-col">
              <span class="text-xs font-semibold text-primary uppercase">Thẻ mới hôm nay</span>
              <span class="font-headline-lg text-2xl font-bold text-primary mt-1">${fmt(c.fresh)} <small class="text-xs font-normal">thẻ</small></span>
              <span class="text-xs text-on-surface-variant mt-0.5">Mục tiêu: ${fmt(targetNew)} thẻ</span>
            </div>
            <div class="p-space-md rounded-2xl bg-jade-subtle border border-secondary/20 flex flex-col">
              <span class="text-xs font-semibold text-secondary uppercase">Đã trả lời hôm nay</span>
              <span class="font-headline-lg text-2xl font-bold text-secondary mt-1">${fmt(st.reviews)} <small class="text-xs font-normal">lượt</small></span>
              <span class="text-xs text-on-surface-variant mt-0.5">Tính vào mục tiêu</span>
            </div>
          </div>

          <div class="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 pt-space-sm">
            <button type="button" class="w-full sm:w-auto sm:flex-1 min-h-[48px] py-3 px-5 rounded-xl bg-primary-container text-on-primary font-semibold hover:bg-primary transition-all shadow-sm flex items-center justify-center gap-2 text-sm" id="startMatch">
              <span class="material-symbols-outlined text-[20px]">style</span>
              <span>${dueMatch > 0 ? `Ghép cặp ôn nhanh (${fmt(Math.min(MATCH_ROUND_SIZE, dueMatch))}/${fmt(dueMatch)} từ)` : (c.fresh > 0 ? `Ghép cặp nhanh (${fmt(Math.min(MATCH_ROUND_SIZE, c.fresh))} từ)` : "Ghép cặp ôn luyện 20 từ")}</span>
            </button>
            <button type="button" class="w-full sm:w-auto min-h-[48px] py-3 px-5 rounded-xl bg-jade-subtle text-secondary border border-secondary/30 font-semibold hover:bg-secondary hover:text-white transition-all shadow-sm flex items-center justify-center gap-2 text-sm" id="startListenMatch" title="Ẩn chữ Hán — chỉ nghe phát âm Đài Loan để ghép nghĩa (luyện nghe TOCFL)">
              <span class="material-symbols-outlined text-[20px]">headphones</span>
              <span>Nghe ghép nghĩa (ẩn chữ)</span>
            </button>
            ${weakMatch > 0 ? `
              <button type="button" class="w-full sm:w-auto min-h-[48px] py-3 px-5 rounded-xl bg-amber-subtle text-tertiary border border-tertiary/30 font-semibold hover:bg-tertiary hover:text-white transition-all shadow-sm flex items-center justify-center gap-2 text-sm" id="startWeakMatch" title="Ghép cặp tập trung vào các từ từng trả lời sai hoặc ở mức Mới học">
                <span class="material-symbols-outlined text-[20px]" aria-hidden="true">target</span>
                <span>Rèn từ hay quên (${fmt(Math.min(MATCH_ROUND_SIZE, weakMatch))}/${fmt(weakMatch)} từ)</span>
              </button>
            ` : ""}
            ${c.fresh > 0 ? `
              <button type="button" class="w-full sm:w-auto sm:flex-1 min-h-[48px] py-3 px-5 rounded-xl bg-secondary text-white font-semibold hover:opacity-95 transition-all shadow-sm flex items-center justify-center gap-2 text-sm" id="startNew">
                <span class="material-symbols-outlined text-[20px]">auto_awesome</span>
                <span>Học từ mới Flashcard (${fmt(c.fresh)} thẻ)</span>
              </button>
            ` : (c.q.freshTotal > 0 ? `
              <button type="button" class="w-full sm:w-auto min-h-[48px] py-3 px-5 rounded-xl bg-jade-subtle text-secondary border border-secondary/30 font-semibold hover:bg-secondary hover:text-white transition-all flex items-center justify-center gap-2 text-sm" id="btnAddMoreNew">
                <span class="material-symbols-outlined text-[20px]">add_circle</span>
                <span>+10 thẻ mới hôm nay (còn ${fmt(c.q.freshTotal)})</span>
              </button>
            ` : '')}
            ${c.due > 0 ? `
              <button type="button" class="w-full sm:w-auto min-h-[48px] py-3 px-5 rounded-xl bg-amber-subtle text-tertiary border border-tertiary/30 font-semibold hover:bg-tertiary hover:text-white transition-all shadow-sm flex items-center justify-center gap-2 text-sm" id="startReview">
                <span class="material-symbols-outlined text-[20px]">history_edu</span>
                <span>Flashcard đến hạn (${fmt(c.due)})</span>
              </button>
            ` : ''}
            ${c.total > 0 ? `
              <button type="button" class="w-full sm:w-auto min-h-[48px] py-3 px-5 rounded-xl bg-paper-muted text-on-surface border border-border-subtle font-semibold hover:bg-surface-container transition-all flex items-center justify-center gap-2 text-sm" id="start">
                <span class="material-symbols-outlined text-[20px]">play_circle</span>
                <span>Flashcard toàn bộ (${fmt(c.total)})</span>
              </button>
            ` : `
              <div class="w-full p-4 rounded-xl bg-jade-subtle text-secondary font-medium flex items-center gap-2 text-sm">
                <span class="material-symbols-outlined text-[20px]">task_alt</span>
                <span>${c.q.freshTotal ? `Đã đạt chỉ tiêu ${fmt(targetNew)} thẻ mới hôm nay (còn ${fmt(c.q.freshTotal)} thẻ chờ). Bấm "+10 thẻ mới" hoặc dùng Ghép cặp ôn luyện thêm.` : `Đã hoàn thành toàn bộ thẻ hôm nay! Bạn vẫn có thể bấm Ghép cặp để ôn luyện tự do.`}</span>
              </div>
            `}
            <a href="#cai-dat" class="w-full sm:w-auto min-h-[48px] py-3 px-5 rounded-xl bg-paper-muted text-on-surface font-semibold hover:bg-surface-container transition-colors flex items-center justify-center gap-2 text-sm no-underline">
              <span class="material-symbols-outlined text-[18px]">tune</span>
              <span>Đổi mục tiêu</span>
            </a>
          </div>
        </section>
      </div>
    `);

    const launchSession = (mode, totalCount) => {
      prepareStudySession(mode, totalCount);
      renderCard();
    };
    const bMatch = $("#startMatch");
    if (bMatch) bMatch.onclick = () => { setMatchPref("shth-match-listen", false); location.hash = "#hoc/ghep-cap"; };
    const bListenMatch = $("#startListenMatch");
    if (bListenMatch) bListenMatch.onclick = () => { location.hash = "#hoc/nghe-ghep"; };
    const bWeakMatch = $("#startWeakMatch");
    if (bWeakMatch) bWeakMatch.onclick = () => { location.hash = "#hoc/tu-yeu"; };
    const b = $("#start");
    if (b) b.onclick = () => launchSession("all", c.total);
    const bNew = $("#startNew");
    if (bNew) bNew.onclick = () => launchSession("new", c.fresh);
    const bRev = $("#startReview");
    if (bRev) bRev.onclick = () => launchSession("review", c.due);
    const bAddMore = $("#btnAddMoreNew");
    if (bAddMore) {
      bAddMore.onclick = async () => {
        await applyDailyGoals({ newPerDay: Number(S.settings.newPerDay || 8) + 10 });
        VIEWS["hoc"]();
      };
    }
    return;
  }
  renderCard();
};

function renderCard() {
  const ss = S.session;
  if (!ss || !ss.current) {
    const cAfter = todayCounts();
    const stAfter = todayStats();
    setView(`
      <div class="max-w-xl mx-auto px-margin py-space-2xl text-center flex flex-col items-center gap-4">
        <div class="w-16 h-16 rounded-2xl bg-jade-subtle text-secondary flex items-center justify-center shadow-sm">
          <span class="material-symbols-outlined text-[36px]">verified</span>
        </div>
        <h2 class="font-headline-lg text-2xl font-bold text-on-surface">Hoàn thành phiên học!</h2>
        <p class="font-body-md text-sm text-on-surface-variant">
          Bạn đã hoàn thành xuất sắc <strong>${fmt(ss ? ss.answered : 0)} lượt thẻ</strong> trong phiên này (hôm nay: <strong>${fmt(stAfter.newCards)} từ mới</strong>, <strong>${fmt(stAfter.reviews)} lượt ôn</strong>). Thẻ chấm "Quên / Mới học" sẽ quay lại sau ít phút để bạn ôn củng cố.
        </p>
        <div class="flex flex-wrap items-center justify-center gap-3 mt-4">
          ${cAfter.fresh > 0 ? `
            <button type="button" id="btnContinueNew" class="px-5 py-2.5 rounded-xl bg-secondary text-white font-semibold hover:opacity-95 transition-colors shadow-sm text-sm">
              Học tiếp từ mới (${fmt(cAfter.fresh)})
            </button>
          ` : (cAfter.q.freshTotal > 0 ? `
            <button type="button" id="btnMoreNewAfter" class="px-5 py-2.5 rounded-xl bg-jade-subtle text-secondary border border-secondary/30 font-semibold hover:bg-secondary hover:text-white transition-colors text-sm">
              +10 từ mới nữa (còn ${fmt(cAfter.q.freshTotal)})
            </button>
          ` : '')}
          ${(() => {
            const dmAfter = countDueMatchWords(cAfter.q);
            return `
            ${dmAfter > 0 ? `
              <button type="button" id="btnContinueMatch" class="px-5 py-2.5 rounded-xl bg-jade-subtle text-secondary border border-secondary/30 font-semibold hover:bg-secondary hover:text-white transition-colors text-sm inline-flex items-center gap-1.5">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">style</span>
                <span>Ghép cặp nhanh (${fmt(Math.min(MATCH_ROUND_SIZE, dmAfter))}/${fmt(dmAfter)})</span>
              </button>
            ` : ''}
            ${cAfter.due > 0 ? `
              <button type="button" id="btnContinueReview" class="px-5 py-2.5 rounded-xl bg-amber-subtle text-tertiary border border-tertiary/30 font-semibold hover:bg-tertiary hover:text-white transition-colors text-sm">
                Ôn Flashcard (${fmt(cAfter.due)})
              </button>
            ` : ''}`;
          })()}
          <a href="#trang-chu" class="px-6 py-2.5 rounded-xl bg-primary-container text-on-primary font-semibold hover:bg-primary transition-colors shadow-sm text-sm">
            Về Trang chủ
          </a>
          <a href="#thu-muc" class="px-5 py-2.5 rounded-xl bg-paper-muted text-on-surface font-semibold hover:bg-surface-container transition-colors text-sm">
            Khám phá từ vựng
          </a>
        </div>
      </div>
    `);
    const bContNew = $("#btnContinueNew");
    if (bContNew) bContNew.onclick = () => {
      S.session = { answered: 0, shown: false, start: cAfter.fresh, lastNote: null, mode: "new", newKeys: new Set(), queue: [] };
      S.session.current = nextCard(Date.now());
      renderCard();
    };
    const bMoreNew = $("#btnMoreNewAfter");
    if (bMoreNew) bMoreNew.onclick = async () => {
      await applyDailyGoals({ newPerDay: Number(S.settings.newPerDay || 8) + 10 });
      const c2 = todayCounts();
      S.session = { answered: 0, shown: false, start: c2.fresh, lastNote: null, mode: "new", newKeys: new Set(), queue: [] };
      S.session.current = nextCard(Date.now());
      renderCard();
    };
    const bContMatch = $("#btnContinueMatch");
    if (bContMatch) bContMatch.onclick = () => {
      S.session = null;
      location.hash = "#hoc/ghep-cap";
    };
    const bContRev = $("#btnContinueReview");
    if (bContRev) bContRev.onclick = () => {
      S.session = { answered: 0, shown: false, start: cAfter.due, lastNote: null, mode: "review", newKeys: new Set(), queue: [] };
      S.session.current = nextCard(Date.now());
      renderCard();
    };
    S.session = null;
    updateBadge();
    return;
  }

  const r = ss.current;
  const it = itemOf(r.n);
  const band = bandsOf(r.n).join(" · ") || (r.n.rich ? r.n.deck.name : "TOCFL");
  const types = typesOf(r.n);
  const typeLabel = (types.find(([t]) => t === r.t) || [r.t, r.t])[1];
  const curLvl = noteLevel(r.n);

  const curCid = cardId(r.n, r.t);
  const curCardState = S.srs.get(curCid) || freshState();
  const curSkillLvl = cardLevel(curCardState);
  const clozeMissed = r.t === "clo" && (r._wrongChoices || []).length > 0;
  const curSkillIvl = curCardState.ivl || 0;

  const now = Date.now();
  const srsNext1 = schedule(curCardState, 1, now);
  const srsNext2 = schedule(curCardState, 2, now);
  const srsNext3 = schedule(curCardState, 3, now);
  const srsNext4 = schedule(curCardState, 4, now);

  const fmtNextIvl = (s) => {
    if (s.state === "learn" || s.state === "relearn") {
      const diff = Math.max(0, s.due - now);
      return fmtGap(diff);
    }
    return `${s.ivl} ngày`;
  };

  const skillBadgesHTML = types.map(([t, label]) => {
    const cState = S.srs.get(cardId(r.n, t));
    const lvl = cardLevel(cState);
    const isCur = t === r.t;
    return `
      <div class="px-2.5 py-1 rounded-xl border text-xs flex items-center gap-1.5 transition-all ${isCur ? 'border-secondary bg-jade-subtle text-secondary font-bold shadow-sm ring-1 ring-secondary/30' : 'border-border-subtle bg-surface-container-low text-outline'}">
        <span>${label}:</span>
        <span class="${isCur ? 'text-secondary' : 'text-on-surface'}">${LEVELS[lvl]}</span>
      </div>
    `;
  }).join('');

  const totalCards = Math.max(ss.start, ss.answered + 1);
  const cardIndex = ss.answered + 1;
  const pct = Math.min(100, Math.round((ss.answered / totalCards) * 100));

  // Hanzi characters decomposition
  const chars = [...new Set([...hanOnly(it.w)])];
  const charDecompHTML = chars.map(c => {
    const ce = cedFirst(c);
    const py = pyOf(c);
    const hi = hanziInfo(c);
    const def = ce ? ce[0][1].split("/").slice(0, 2).join("; ") : "";
    const meta = hi ? [hi.r ? `Bộ ${hi.r}` : "", hi.d && hi.d !== "？" ? hi.d : ""].filter(Boolean).join(" · ") : "";
    return `
      <div class="bg-surface-container-low rounded-xl p-space-md flex items-start gap-space-md border border-border-subtle/50">
        <div class="w-12 h-12 rounded-lg bg-cinnabar-subtle text-primary flex items-center justify-center font-display text-2xl shrink-0 font-serif font-bold">
          ${c}
        </div>
        <div class="flex flex-col min-w-0">
          <div class="flex items-center gap-space-xs flex-wrap">
            <span class="font-label-md font-bold text-on-surface">${c} (${py})</span>
            ${meta ? `<span class="text-[11px] font-code px-1.5 py-0.5 rounded bg-paper-card border border-border-subtle text-tertiary">${esc(meta)}</span>` : ""}
          </div>
          <p class="font-body-sm text-xs text-on-surface-variant mt-0.5 line-clamp-2">
            ${(hi && hi.h) ? `${esc(hi.h)}${def ? " — " + esc(def) : ""}` : (def || 'Chữ Hán Phồn thể chuẩn')}
          </p>
        </div>
      </div>
    `;
  }).join('');

  // Front Question Content based on Card Type
  let frontContentHTML = "";
  if (r.n.kind === "grammar") {
    if (r.t === "rec") {
      frontContentHTML = `
        <div class="font-headline-lg text-2xl md:text-3xl text-on-surface font-serif font-bold mb-2">${esc(it.w)}</div>
        <div class="text-sm text-outline">Mẫu ngữ pháp này nghĩa là gì? Thử đặt một câu với nó trong đầu.</div>
      `;
    } else if (r.t === "bui") {
      frontContentHTML = `
        <div class="text-lg font-bold text-on-surface mb-2">${esc(it.e1v)}</div>
        <div class="text-sm text-outline">Nói câu này bằng tiếng Trung, sử dụng mẫu câu <span class="font-serif font-bold text-primary">${esc(it.w)}</span></div>
      `;
    } else {
      frontContentHTML = `
        <div class="font-headline-lg text-xl md:text-2xl text-on-surface font-serif mb-2">${esc(it.cz)}</div>
        <div class="text-sm text-on-surface-variant">${esc(it.e2v)}<br><span class="text-outline">Điền phần còn thiếu vào chỗ trống.</span></div>
      `;
    }
  } else if (r.t === "lis") {
    // LISTENING CARD: CHARACTER IS HIDDEN!
    frontContentHTML = `
      <div class="w-20 h-20 rounded-full bg-jade-subtle text-secondary flex items-center justify-center text-4xl mb-3 shadow-sm">
        🎧
      </div>
      <div class="font-headline-md text-xl md:text-2xl font-bold text-on-surface mb-2">Nghe và đoán nghĩa</div>
      <div class="text-sm text-on-surface-variant max-w-md mb-4">Nói to nghĩa của từ và của câu ví dụ trong đầu trước khi lật thẻ.</div>
      <div class="flex flex-wrap items-center justify-center gap-3">
        <button type="button" class="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-jade-subtle hover:bg-secondary-fixed text-secondary font-semibold transition-all shadow-sm border border-border-subtle" data-say="${esc(it.w)}">
          <span class="material-symbols-outlined text-[20px]">volume_up</span>
          <span>Nghe lại phát âm từ</span>
        </button>
        ${it.e1 ? `
          <button type="button" class="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-surface-container hover:bg-surface-container-high text-on-surface font-semibold transition-all shadow-sm border border-border-subtle" data-say="${esc(it.e1)}">
            <span class="material-symbols-outlined text-[20px]">record_voice_over</span>
            <span>Nghe câu ví dụ</span>
          </button>
        ` : ''}
      </div>
    `;
  } else if (r.t === "wri") {
    // WRITING / SPEAKING PROMPT
    frontContentHTML = `
      <div class="text-xs uppercase tracking-wider font-semibold text-secondary mb-1">Gợi ý nghĩa tiếng Việt</div>
      <div class="font-headline-lg text-2xl md:text-3xl font-bold text-on-surface mb-2">${esc(it.vn || it.en)}</div>
      <div class="text-xs text-outline mb-4">${it.pos ? esc(it.pos) + ' · ' : ''}Nói to phát âm rồi dùng bút viết chữ này ra giấy hoặc vẽ nét.</div>
    `;
  } else if (r.t === "clo") {
    // CLOZE FILL-IN-THE-BLANK (4 Multiple Choice Options)
    if (!r._choices) {
      r._choices = getClozeChoices(it.w, r.n.band);
      r._isCorrect = false;
      r._selected = null;
      r._wrongChoices = [];
    }

    const rawSentence = (it.e2 && it.e2.includes(it.w)) ? it.e2 : ((it.e1 && it.e1.includes(it.w)) ? it.e1 : (it.e2 || it.e1 || ""));
    const vietSentence = (rawSentence === it.e2) ? (it.e2v || it.e1v || "") : (it.e1v || it.e2v || "");
    const blankLength = Math.max(2, [...it.w].length);
    const blankStr = "＿＿".repeat(Math.ceil(blankLength / 2));

    let sentenceDisplay = "";
    if (rawSentence.includes(it.w)) {
      const parts = rawSentence.split(it.w);
      if (r._isCorrect) {
        sentenceDisplay = `${esc(parts[0])}<span class="inline-block px-3 py-1 rounded-xl bg-jade-subtle text-secondary font-bold border-2 border-secondary/40 text-2xl md:text-3xl shadow-sm transition-all">${esc(it.w)}</span>${esc(parts.slice(1).join(it.w))}`;
      } else {
        sentenceDisplay = `${esc(parts[0])}<span id="clozeBlank" class="inline-block px-4 py-1 rounded-xl bg-paper-card border-2 border-dashed border-primary text-primary font-bold min-w-[4rem] text-center tracking-widest text-xl shadow-sm">${blankStr}</span>${esc(parts.slice(1).join(it.w))}`;
      }
    } else {
      sentenceDisplay = r._isCorrect ? esc(it.w) : blankStr;
    }

    frontContentHTML = `
      <div class="font-headline-lg text-2xl md:text-3xl text-on-surface font-serif font-medium leading-relaxed max-w-2xl px-5 py-4 bg-surface-container-low rounded-2xl border border-border-subtle mb-2 text-center" id="clozeSentenceBox">
        ${sentenceDisplay}
      </div>
      ${vietSentence ? `<div class="text-sm md:text-base text-on-surface-variant font-medium text-center max-w-xl mb-1">${esc(vietSentence)}</div>` : ''}
      <div class="text-xs text-outline mb-4 text-center">
        ${r._isCorrect ? '✓ Đã chọn đúng từ!' : 'Chọn từ chữ Hán đúng trong 4 đáp án bên dưới:'}
      </div>

      <!-- 4 Choices Grid -->
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-xl mx-auto my-2" id="clozeChoicesArea">
        ${r._choices.map((choice, idx) => {
          const keyLabel = ["A", "B", "C", "D"][idx];
          const isWrong = (r._wrongChoices || []).includes(choice);
          const isRight = r._isCorrect && (choice === it.w);

          let btnCls = "cloze-opt";
          let badgeCls = "w-7 h-7 rounded-lg flex items-center justify-center font-code text-xs font-bold transition-colors";
          if (isRight) {
            btnCls += " is-correct";
            badgeCls += " bg-secondary text-white font-bold";
          } else if (isWrong) {
            btnCls += " is-wrong";
            badgeCls += " bg-surface-container-high text-outline line-through";
          } else {
            badgeCls += " bg-surface-container text-outline group-hover:bg-primary-container group-hover:text-white";
          }

          return `
            <button type="button"
                    class="${btnCls}"
                    data-cloze-val="${esc(choice)}"
                    data-cloze-idx="${idx}"
                    ${(isWrong || r._isCorrect) ? 'disabled' : ''}>
              <div class="flex items-center gap-3">
                <span class="${badgeCls}">
                  ${isRight ? '✓' : (isWrong ? '✕' : keyLabel)}
                </span>
                <span class="font-serif font-bold text-2xl md:text-3xl tracking-wide">${esc(choice)}</span>
              </div>
              <span class="font-code text-xs text-outline opacity-40 group-hover:opacity-100">${idx + 1}</span>
            </button>
          `;
        }).join('')}
      </div>

      <!-- Feedback Area -->
      <div id="clozeFeedback" class="min-h-[28px] text-xs font-semibold text-center mt-1">
        ${r._isCorrect ? `
          <span class="text-secondary font-bold inline-flex items-center gap-1.5 text-sm">
            <span class="material-symbols-outlined text-[20px]">check_circle</span>
            Chính xác! Nhấn phím Space hoặc bấm nút đỏ bên dưới để lật thẻ xem giải nghĩa.
          </span>
        ` : (r._wrongChoices && r._wrongChoices.length ? `
          <span class="text-primary font-medium inline-flex items-center gap-1">
            <span class="material-symbols-outlined text-[16px]">cancel</span>
            Chưa đúng rồi, hãy thử chọn lại một từ khác nhé!
          </span>
        ` : '')}
      </div>
    `;
  } else if (r.t === "abr") {
    // ABBREVIATION CARD
    frontContentHTML = `
      <div class="font-headline-lg text-5xl md:text-6xl text-on-surface font-serif font-bold mb-3">${esc(it.w)}</div>
      <div class="text-sm text-outline">Đây là cách nói tắt trong khẩu ngữ Đài Loan. Dạng đầy đủ là gì? Nghĩa là gì?</div>
    `;
  } else {
    // REC: STANDARD RECOGNITION (Character + Context Sentence if available)
    const ex = it.e1 || it.e2;
    frontContentHTML = `
      ${ex ? `
        <div class="text-xs text-secondary font-semibold uppercase tracking-wider mb-2">
          Câu ngữ cảnh đời sống Đài Loan
        </div>
        <div class="font-headline-lg text-2xl md:text-3xl text-on-surface font-serif font-medium leading-relaxed max-w-2xl px-4 py-2.5 bg-surface-container-low rounded-xl border border-border-subtle mb-3">
          ${esc(ex)}
        </div>
      ` : ''}
      <div class="flex items-center justify-center gap-space-md my-space-xs max-w-full">
        <h1 class="font-headline-lg text-5xl sm:text-7xl md:text-8xl leading-tight text-on-surface tracking-wide select-all font-serif font-bold break-words" lang="zh-Hant">
          ${esc(it.w)}
        </h1>
      </div>
      <div class="mt-2 flex flex-wrap items-center justify-center gap-3">
        <button type="button" class="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 rounded-full bg-jade-subtle hover:bg-secondary-fixed text-secondary font-semibold transition-all shadow-sm border border-border-subtle" data-say="${esc(ex || it.w)}">
          <span class="material-symbols-outlined text-[18px]">volume_up</span>
          <span>${ex ? 'Nghe câu ngữ cảnh' : 'Giọng Đài Loan (臺灣華語)'}</span>
        </button>
      </div>
      <div class="text-xs text-on-surface-variant mt-3">🎧 Nghe audio → 📖 Đọc chữ → 💡 Hiểu nghĩa</div>
    `;
  }

  const html = `
    <div class="${ss.shown ? "study-wide" : "max-w-4xl"} mx-auto px-margin-mobile md:px-margin py-space-md md:py-space-lg flex flex-col gap-space-lg relative z-10">
      <!-- Top Session Dashboard -->
      <section class="bg-paper-card rounded-2xl p-space-md md:p-space-lg border border-border-subtle shadow-sm flex flex-col gap-space-md">
        <div class="flex flex-wrap items-center justify-between gap-space-sm">
          <div class="flex items-center gap-space-sm">
            <span class="inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-cinnabar-subtle text-primary font-code text-xs font-bold">${cardIndex}</span>
            <span class="font-body-sm text-sm text-outline">/ ${totalCards} thẻ (${ss.mode === 'new' ? 'Học từ mới' : (ss.mode === 'review' ? 'Ôn tập' : (ss.folderFilter ? 'Theo chủ đề' : 'Phiên hôm nay'))})</span>
            ${curCardState.state === 'new' ? `<span class="px-2 py-0.5 rounded-full bg-jade-subtle text-secondary text-xs font-bold">Từ mới ✨</span>` : `<span class="px-2 py-0.5 rounded-full bg-amber-subtle text-tertiary text-xs font-bold">Đang ôn</span>`}
          </div>
          <div class="flex items-center gap-2 sm:gap-4 text-xs font-medium flex-wrap">
            <div class="flex items-center gap-1 bg-amber-subtle px-2.5 py-1 rounded-full text-tertiary">
              <span class="w-1.5 h-1.5 rounded-full bg-tertiary"></span>
              <span>Dạng: <strong>${typeLabel}</strong></span>
            </div>
            <div class="flex items-center gap-1 bg-jade-subtle px-2.5 py-1 rounded-full text-secondary">
              <span class="w-1.5 h-1.5 rounded-full bg-secondary"></span>
              <span>Mức nhớ: <strong>${LEVELS[curLvl]}</strong></span>
            </div>
            <button type="button" class="min-h-[40px] px-3 py-1 rounded-lg bg-jade-subtle text-secondary hover:bg-secondary hover:text-white border border-secondary/20 text-xs font-semibold inline-flex items-center gap-1 transition-colors" id="btnSwitchToMatch" title="Chuyển sang chế độ Ghép cặp nhanh 20 từ có âm thanh">
              <span class="material-symbols-outlined text-[15px]" aria-hidden="true">style</span>
              <span>Ghép cặp 20 từ</span>
            </button>
            <button type="button" class="text-xs text-secondary hover:text-primary transition-colors font-semibold underline ml-1" id="btnNextWord" title="Chuyển sang từ tiếp theo">
              Từ tiếp →
            </button>
            <button type="button" class="text-xs text-outline hover:text-primary transition-colors underline ml-1" id="btnStopSession">
              Tạm dừng
            </button>
          </div>
        </div>
        <!-- Segmented Progress Rail -->
        <div class="w-full h-2 rounded-full bg-surface-container overflow-hidden flex">
          <div class="h-full bg-secondary transition-all duration-300" style="width: ${pct}%;"></div>
        </div>
      </section>

      <!-- Main Study Flashcard Shell -->
      <div class="relative w-full">
        <!-- Ambient Seal Watermark (front side only: on the answer side it would sit under the text) -->
        <div class="${ss.shown ? "hidden " : ""}absolute top-6 right-8 select-none pointer-events-none opacity-5 font-serif text-[120px] text-primary leading-none">
          ${chars[0] || '學'}
        </div>

        <div class="bg-paper-card rounded-2xl p-space-lg md:p-space-xl border border-border-subtle shadow-sm flex flex-col gap-space-lg transition-all duration-200">
          <!-- Card Utilities Bar -->
          <div class="flex items-center justify-between gap-space-sm flex-wrap">
            <div class="flex items-center gap-space-xs flex-wrap">
              <span class="px-space-sm py-0.5 rounded-full bg-cinnabar-subtle text-primary font-label-sm text-xs font-semibold tracking-wider">TOCFL ${band}</span>
              ${ss.shown && it.pos ? `<span class="study-meta">Từ loại: <strong>${esc(it.pos)}</strong></span>` : ''}
              ${ss.shown && it.hv ? `<span class="study-meta">Hán Việt: <strong>${esc(it.hv)}</strong></span>` : ''}
            </div>
            <div class="flex items-center gap-1.5">
              <button aria-label="Xem nét viết" class="w-10 h-10 rounded-lg bg-surface-container flex items-center justify-center text-on-surface-variant hover:text-secondary hover:bg-jade-subtle transition-colors" id="btnToggleStrokes" title="Xem thứ tự nét viết">
                <span class="material-symbols-outlined text-[20px]">draw</span>
              </button>
            </div>
          </div>

          <!-- Drawer nét viết (Hanzi Writer) -->
          <div class="hidden bg-paper-muted rounded-xl p-space-md flex-col gap-space-sm border border-border-subtle" id="strokesDrawer">
            <div class="flex items-center justify-between">
              <span class="font-label-md text-sm text-on-surface font-semibold">Tập viết chữ Hán theo thứ tự nét</span>
              <span class="font-body-sm text-xs text-outline">${it.w}</span>
            </div>
            <div class="flex flex-wrap items-center justify-center gap-4 py-2" id="studyWriterBox">
              ${chars.map((c, k) => `
                <div class="flex flex-col items-center gap-1 bg-paper-card p-2 rounded-xl border border-border-subtle shadow-sm">
                  <div id="studyHw${k}"></div>
                  <div class="flex gap-1 mt-1">
                    <button type="button" class="text-xs px-2 py-0.5 rounded bg-surface-container hover:bg-cinnabar-subtle text-primary font-medium" data-anim-k="${k}">Xem nét</button>
                    <button type="button" class="text-xs px-2 py-0.5 rounded bg-surface-container hover:bg-jade-subtle text-secondary font-medium" data-quiz-k="${k}">Viết thử</button>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>

          <!-- Front Question Side -->
          ${!ss.shown ? `
            <div class="flex flex-col items-center justify-center text-center py-space-md">
              ${frontContentHTML}

              <!-- Reveal Button -->
              <div class="flex justify-center mt-space-lg">
                <button type="button" class="inline-flex items-center gap-2 px-8 py-3 rounded-xl bg-primary-container hover:bg-primary text-on-primary font-semibold transition-all active:scale-98 shadow-sm text-sm" id="btnReveal">
                  <span class="material-symbols-outlined text-[20px]">visibility</span>
                  <span>Xem đáp án & giải nghĩa</span>
                  <span class="ml-2 font-code text-xs px-1.5 py-0.5 rounded bg-white/20">Space</span>
                </button>
              </div>
            </div>
          ` : `
            <!-- Back Details (Expanded Answer Side): wide screens show two columns,
                 left = word, meaning, example and grading (always in view), right = full explanation -->
            <div class="study-back">
             <div class="sb-main flex flex-col gap-space-lg">
              <!-- Word & Phonetics Header in Back -->
              <div class="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-space-sm border-b border-border-subtle">
                <div class="flex items-baseline gap-3 flex-wrap">
                  <span lang="zh-Hant" class="study-answer-hanzi">${esc(it.w)}</span>
                  <span class="study-answer-pinyin">${esc(it.py || '')}</span>
                  <button type="button" class="text-secondary hover:text-primary transition-colors p-1" data-say="${esc(it.w)}" title="Nghe lại phát âm">
                    <span class="material-symbols-outlined text-[20px]">volume_up</span>
                  </button>
                </div>
              </div>

              <!-- Meaning Definition Row -->
              <div class="flex flex-col gap-1.5">
                <div class="flex items-center gap-2">
                  <span class="w-1.5 h-4 rounded-full bg-primary-container"></span>
                  <span class="study-definition-label">Tiếng Việt</span>
                </div>
                <div class="text-xl font-headline-md text-on-surface font-semibold">
                  ${esc(it.vn || 'Chưa có nghĩa tiếng Việt')}
                </div>
                ${it.en ? `<div class="study-definition-en" lang="en"><div class="study-definition-label" lang="vi">Tiếng Anh</div>${esc(it.en)}</div>` : ''}
              </div>

              <!-- Contextual Example Box (local or TBCL/TOCFL) -->
              ${(() => {
                const tb = tbclInfo(it.w);
                const own = it.e1 || it.e2 || "";
                const exZh = own || tbclSentence(it.w, tb);
                const exPy = (own ? (it.e1 ? it.e1p : it.e2p) : "") || (exZh ? pinyinProOf(exZh) : "");
                const exVn = (own ? (it.e1 ? it.e1v : it.e2v) : "") || (S.viEx && S.viEx[exZh]) || "";
                if (!exZh && !(tb && tb.cmp)) return "";
                return `
                <div class="bg-paper-muted rounded-xl p-space-md md:p-space-lg flex flex-col gap-space-sm relative border border-border-subtle">
                  <div class="flex items-center justify-between">
                    <span class="font-label-sm text-xs text-secondary font-semibold uppercase tracking-wider flex items-center gap-1">
                      <span class="material-symbols-outlined text-[16px]">format_quote</span>
                      Ví dụ ngữ cảnh Đài Loan ${!own && exZh ? '(TBCL)' : ''}
                    </span>
                    ${exZh ? `<button type="button" class="text-secondary hover:text-primary p-1 transition-colors" data-say="${esc(exZh)}" title="Nghe câu ví dụ"><span class="material-symbols-outlined text-[20px]">volume_up</span></button>` : ''}
                  </div>
                  ${exZh ? `<p class="font-headline-md text-lg md:text-xl text-on-surface font-serif font-medium leading-relaxed" lang="zh-Hant">${esc(exZh)}</p>` : ''}
                  ${exPy ? `<p class="font-code study-example-pinyin text-on-surface-variant">${esc(exPy)}</p>` : ''}
                  ${exZh ? (exVn ? `<p class="font-body-md text-sm text-on-surface font-medium">${esc(exVn)}</p>` : `<p class="text-xs text-outline">Câu này chưa có bản dịch tiếng Việt.</p>`) : ''}
                  ${tb && tb.cmp ? `<div class="text-xs text-outline pt-1 border-t border-border-subtle/50">Từ ghép thường dùng: <strong class="text-on-surface">${esc(tb.cmp)}</strong></div>` : ''}
                </div>
                `;
              })()}

             </div>
              <!-- SECTION: SRS EVALUATION & SKILL MASTERY -->
              <div class="sb-grade pt-space-md flex flex-col gap-space-md border-t border-border-subtle mt-2">
                <!-- 6-level grading for this skill: the interval grows from this card's history -->
                <div class="flex flex-col gap-2">
                  <div class="flex items-center justify-between text-outline px-1">
                    <span class="font-label-sm text-xs uppercase tracking-wider font-semibold text-on-surface">${S.settings.gradeAll !== false ? "Chấm mức nhớ cho cả từ" : "Chấm mức nhớ cho kỹ năng " + esc(typeLabel)}</span>
                    <span class="font-code text-xs hidden sm:inline">Phím tắt: 1 - 5, 0</span>
                  </div>
                  <div class="grades-6">
                    ${[0, 1, 2, 3, 4, 5].map((lvl) => {
                      const isCur = curSkillLvl === lvl;
                      const hint = levelHint(curCardState, lvl, now);
                      const locked = false;
                      return `
                        <button type="button" class="lvl-btn lvl-btn-${lvl} ${isCur ? "is-current" : ""}" data-word-level="${lvl}" ${locked ? "disabled" : ""} title="${locked ? "Đã chọn sai đáp án: tối đa Nhớ tạm" : "Lần ôn tới: " + hint}">
                          <span class="lvl-title">${isCur ? "✓ " : ""}${esc(LEVELS[lvl])}</span>
                          <small class="lvl-sub">${hint}</small>
                        </button>
                      `;
                    }).join('')}
                  </div>
                  <label class="flex items-center justify-center gap-2 text-xs text-on-surface-variant cursor-pointer select-none">
                    <input type="checkbox" id="chkAllSkills" class="w-4 h-4 rounded text-primary" ${S.settings.gradeAll !== false ? "checked" : ""}>
                    <span>Áp dụng cho cả từ (mọi kỹ năng: đọc, nghe, viết, điền từ) · mặc định bật</span>
                  </label>
                  <div class="text-[11px] text-outline text-center">
                    ${clozeMissed ? `<b class="text-primary">Bạn vừa chọn sai đáp án: nên chấm Mới học hoặc Nhớ tạm.</b> ` : ""}Số dưới mỗi ô là lần ôn tới. Bấm mức nào thì từ nằm trong khoảng ngày của mức đó.
                  </div>
                </div>

                <div role="status" id="levelStatus" class="text-xs text-secondary text-center font-semibold"></div>
              </div>
             <div class="sb-more flex flex-col gap-space-lg">
              <h2 class="study-more-heading">Xem thêm</h2>
              ${richDetailHTML(it) || `<p class="sb-empty">Từ này chưa có phần giải thích đầy đủ (cách dùng, cụm từ, lỗi hay gặp, câu tình huống). Phần này đang được soạn dần theo bài.</p>`}

              <!-- Character Decomposition Bento Cards -->
              ${chars.length ? `
                <div class="flex flex-col gap-2">
                  <span class="text-xs text-outline font-semibold uppercase">Chiết tự & Cấu trúc chữ</span>
                  <div class="grid grid-cols-1 md:grid-cols-${Math.min(chars.length, 3)} gap-space-md">
                    ${charDecompHTML}
                  </div>
                </div>
              ` : ''}

             </div>
            </div>
          `}
        </div>
      </div>

      <!-- Quick Helpful Shortcuts Pill Bar -->
      <footer class="flex flex-wrap items-center justify-center gap-space-md py-space-xs text-outline font-label-sm text-xs">
        ${(!ss.shown && r.t === "clo") ? `
          <div class="flex items-center gap-1">
            <kbd class="font-code px-1.5 py-0.5 rounded bg-surface-container text-on-surface">1 - 4</kbd>
            <span>Chọn đáp án</span>
          </div>
          <span>•</span>
        ` : ''}
        <div class="flex items-center gap-1">
          <kbd class="font-code px-1.5 py-0.5 rounded bg-surface-container text-on-surface">Space</kbd>
          <span>Lật thẻ</span>
        </div>
        <span>•</span>
        <div class="flex items-center gap-1">
          <kbd class="font-code px-1.5 py-0.5 rounded bg-surface-container text-on-surface">R</kbd>
          <span>Phát âm lại</span>
        </div>
        ${ss.shown ? `
          <span>•</span>
          <div class="flex items-center gap-1">
            <kbd class="font-code px-1.5 py-0.5 rounded bg-surface-container text-on-surface">0 - 5</kbd>
            <span>Đặt mức nhớ (0: đặt lại · 5: thông thạo)</span>
          </div>
        ` : ''}
      </footer>
    </div>
  `;

  setView(html);

  // Bind cloze multiple choice buttons
  if (!ss.shown && r.t === "clo") {
    document.querySelectorAll(".cloze-opt").forEach((btn) => {
      btn.onclick = () => {
        const val = btn.dataset.clozeVal;
        if (!val || r._isCorrect) return;
        if (val === it.w) {
          r._isCorrect = true;
          r._selected = val;
          playChime(true);
          say(it.w);
          renderCard();
          const rv = $("#btnReveal");
          if (rv) {
            rv.classList.add("ring-4", "ring-primary/40");
            rv.focus();
          }
        } else {
          r._wrongChoices = r._wrongChoices || [];
          if (!r._wrongChoices.includes(val)) {
            r._wrongChoices.push(val);
          }
          playChime(false);
          renderCard();
        }
      };
    });
  }

  // Bind stroke drawer button
  const strokeBtn = $("#btnToggleStrokes");
  const strokeDrawer = $("#strokesDrawer");
  if (strokeBtn && strokeDrawer) {
    strokeBtn.onclick = () => {
      strokeDrawer.classList.toggle("hidden");
      strokeDrawer.classList.toggle("flex");
      if (!strokeDrawer.classList.contains("hidden")) {
        const hwColors = getHanziWriterColors();
        chars.forEach((c, k) => {
          const el = $("#studyHw" + k);
          if (el && el.children.length === 0 && window.HanziWriter) {
            const writer = HanziWriter.create(el, c, {
              width: 100, height: 100, padding: 4, showOutline: true,
              strokeColor: hwColors.strokeColor, outlineColor: hwColors.outlineColor,
              highlightColor: hwColors.highlightColor, drawingColor: hwColors.drawingColor,
              charDataLoader: (ch, onLoad, onErr) => strokeData(ch).then(onLoad).catch(onErr)
            });
            const btnAnim = $(`[data-anim-k="${k}"]`);
            if (btnAnim) btnAnim.onclick = () => writer.animateCharacter();
            const btnQuiz = $(`[data-quiz-k="${k}"]`);
            if (btnQuiz) btnQuiz.onclick = () => writer.quiz();
          }
        });
      }
    };
  }

  // Bind skip/next word button so user can always move past any card immediately
  const btnNextWord = $("#btnNextWord");
  if (btnNextWord) {
    btnNextWord.onclick = async () => {
      markWordSeen(r.n.key, curCid);
      // If card was stuck in learn, schedule it to tomorrow so it won't block the queue
      const st = S.srs.get(curCid);
      if (st && (st.state === "learn" || st.state === "relearn")) {
        await applyCardLevel(r.n, r.t, 2, true);
      }
      ss.lastNote = r.n.key;
      ss.shown = false;
      ss.current = nextCard(Date.now());
      renderCard();
      window.scrollTo(0, 0);
    };
  }

  // Bind switch-to-match button
  const btnSwitchMatch = $("#btnSwitchToMatch");
  if (btnSwitchMatch) {
    btnSwitchMatch.onclick = () => {
      S.session = null;
      location.hash = "#hoc/ghep-cap";
    };
  }

  // Bind stop button
  const btnStop = $("#btnStopSession");
  if (btnStop) {
    btnStop.onclick = () => {
      S.session = null;
      location.hash = "#trang-chu";
    };
  }

  // Bind reveal button
  const rv = $("#btnReveal");
  if (rv) rv.onclick = reveal;

  // Bind SRS grading and manual level buttons
  if (ss.shown) {
    document.querySelectorAll("[data-srs-grade]").forEach((btn) => {
      btn.onclick = async () => {
        const grade = Number(btn.dataset.srsGrade);
        document.querySelectorAll("[data-srs-grade], [data-word-level]").forEach((b) => (b.disabled = true));
        try {
          await applyCardGrade(r.n, r.t, grade, () => {
            ss.lastNote = r.n.key;
            ss.shown = false;
            ss.current = nextCard(Date.now());
            renderCard();
            window.scrollTo(0, 0);
          });
        } finally {
          document.querySelectorAll("[data-srs-grade], [data-word-level]").forEach((b) => (b.disabled = false));
        }
      };
    });

    document.querySelectorAll("[data-word-level]").forEach((btn) => {
      btn.onclick = async () => {
        const lvl = Number(btn.dataset.wordLevel);
        const chkAll = $("#chkAllSkills");
        if (chkAll && (S.settings.gradeAll !== false) !== chkAll.checked) { S.settings.gradeAll = chkAll.checked; saveSettings(); }
        const applyToAll = !!(chkAll && chkAll.checked);
        document.querySelectorAll("[data-srs-grade], [data-word-level]").forEach((b) => (b.disabled = true));
        try {
          await applyCardLevel(r.n, r.t, lvl, applyToAll, () => {
            ss.lastNote = r.n.key;
            ss.shown = false;
            ss.current = nextCard(Date.now());
            renderCard();
            window.scrollTo(0, 0);
          });
        } finally {
          document.querySelectorAll("[data-srs-grade], [data-word-level]").forEach((b) => (b.disabled = false));
        }
      };
    });
  }

  // load the full explanation of this word if it lives in a shard not loaded yet, then redraw the answer side
  if (ss.shown && needsRich(r.n)) {
    const cur = ss.current;
    ensureRich([r.n.w]).then((ch) => { if (ch && S.session === ss && ss.current === cur && ss.shown) renderCard(); }).catch(() => {});
  }
  // Auto-play audio on question side (do not speak word before user answers cloze!)
  if (!ss.shown && r.n.kind !== "grammar" && r.t !== "wri" && r.t !== "clo") {
    say((r.t === "rec" && (it.e1 || it.e2)) ? (it.e1 || it.e2) : it.w);
  }
}

function reveal() {
  const ss = S.session;
  if (!ss || !ss.current || ss.shown) return;
  ss.shown = true;
  renderCard();
  window.scrollTo(0, 0);
  const r = ss.current;
  if (r.n.kind !== "grammar" && r.t !== "lis") say(itemOf(r.n).w);
}

window.addEventListener("keydown", (e) => {
  const ss = S.session;
  if (!ss || !ss.current) return;
  if (!location.hash.startsWith("#hoc") && !$("#btnReveal") && !$("[data-srs-grade]")) return;
  const tag = e.target && e.target.tagName;
  if (["INPUT", "SELECT", "TEXTAREA"].includes(tag) || (e.target && e.target.isContentEditable)) return;
  const keyLower = (e.key || "").toLowerCase();
  const isSpace = e.code === "Space" || e.key === " " || e.key === "Spacebar" || e.keyCode === 32;
  if (keyLower === "r" || (e.key === "Shift" && !e.ctrlKey && !e.altKey && !e.metaKey)) {
    e.preventDefault();
    const r = ss.current;
    if (r && r.n && r.n.kind !== "grammar") {
      const it = itemOf(r.n);
      say((r.t === "rec" && (it.e1 || it.e2)) ? (it.e1 || it.e2) : it.w);
    }
    return;
  }
  if (!ss.shown && (isSpace || e.key === "Enter")) {
    e.preventDefault();
    e.stopPropagation();
    if (document.activeElement && document.activeElement.tagName === "BUTTON") {
      document.activeElement.blur();
    }
    reveal();
  } else if (!ss.shown && ss.current.t === "clo") {
    const k = keyLower;
    let idx = -1;
    if (["1", "a"].includes(k)) idx = 0;
    else if (["2", "b"].includes(k)) idx = 1;
    else if (["3", "c"].includes(k)) idx = 2;
    else if (["4", "d"].includes(k)) idx = 3;
    if (idx !== -1) {
      e.preventDefault();
      const targetBtn = document.querySelector(`[data-cloze-idx="${idx}"]`);
      if (targetBtn && !targetBtn.disabled) {
        targetBtn.click();
      }
    }
  } else if (ss.shown && ["0", "1", "2", "3", "4", "5", "6"].includes(e.key)) {
    e.preventDefault();
    const lvl = e.key === "6" ? 0 : Number(e.key);
    const targetBtn = document.querySelector(`[data-word-level="${lvl}"]`);
    if (targetBtn && !targetBtn.disabled) {
      targetBtn.click();
    }
  }
}, true);



// =========================================================================
// BỘ THỦ CHỮ HÁN TRỌNG TÂM (60 KANGXI RADICALS • 部首寶典)
// =========================================================================
const KANGXI_RADICALS = [
  { no: 9, r: "人", v: "亻", strokes: 2, cat: "con-nguoi", hv: "Bộ Nhân", py: "rén", vn: "Con người, hành vi của người", posHint: "Biến thể 亻 (nhân đứng) luôn đứng bên trái chữ.", ex: ["休 (nghỉ ngơi)", "你 (bạn)", "他 (anh ấy)", "作 (làm)"] },
  { no: 18, r: "刀", v: "刂", strokes: 2, cat: "do-vat-nha-cua", hv: "Bộ Đao", py: "dāo", vn: "Con dao, vật sắc bén, cắt gọt", posHint: "Biến thể 刂 (đao đứng) thường nằm bên phải chữ.", ex: ["切 (cắt)", "分 (chia)", "到 (đến)", "利 (sắc bén)"] },
  { no: 19, r: "力", v: "", strokes: 2, cat: "hanh-dong", hv: "Bộ Lực", py: "lì", vn: "Sức mạnh, gắng sức, lao động", posHint: "Thường đứng bên phải hoặc dưới để chỉ việc dùng sức.", ex: ["動 (chuyển động)", "助 (giúp đỡ)", "努 (nỗ lực)", "勞 (lao động)"] },
  { no: 29, r: "又", v: "", strokes: 2, cat: "hanh-dong", hv: "Bộ Hựu", py: "yòu", vn: "Bàn tay phải, lặp lại một lần nữa", posHint: "Gốc tượng hình bàn tay; xuất hiện trong các chữ chỉ cầm nắm, giao tiếp.", ex: ["友 (bạn bè)", "受 (nhận)", "取 (lấy)", "反 (ngược lại)"] },
  { no: 15, r: "冫", v: "", strokes: 2, cat: "thien-nhien", hv: "Bộ Băng", py: "bīng", vn: "Nước đá, giá lạnh, đóng băng", posHint: "Gồm 2 nét chấm bên trái; phân biệt với 氵 (3 chấm thủy).", ex: ["冷 (lạnh)", "冰 (băng đá)", "凍 (đông lạnh)", "涼 (mát)"] },
  { no: 30, r: "口", v: "", strokes: 3, cat: "con-nguoi", hv: "Bộ Khẩu", py: "kǒu", vn: "Cái miệng, lời nói, ăn uống, lối ra vào", posHint: "Đứng bên trái khi chỉ hoạt động của miệng (ăn, uống, gọi, hỏi).", ex: ["吃 (ăn)", "喝 (uống)", "叫 (gọi)", "問 (hỏi)"] },
  { no: 31, r: "囗", v: "", strokes: 3, cat: "do-vat-nha-cua", hv: "Bộ Vi", py: "wéi", vn: "Bao vây, khuôn viên khép kín", posHint: "Khung lớn bao quanh toàn bộ chữ bên trong (khác với 口 nhỏ).", ex: ["國 (đất nước)", "園 (vườn)", "圖 (bản đồ)", "團 (đoàn thể)"] },
  { no: 32, r: "土", v: "", strokes: 3, cat: "thien-nhien", hv: "Bộ Thổ", py: "tǔ", vn: "Đất đai, địa hình, nơi chốn, xây dựng", posHint: "Đứng bên trái (提土旁) hoặc dưới đáy chữ.", ex: ["地 (đất)", "坐 (ngồi)", "城 (thành phố)", "場 (sân bãi)"] },
  { no: 38, r: "女", v: "", strokes: 3, cat: "con-nguoi", hv: "Bộ Nữ", py: "nǚ", vn: "Phụ nữ, phái nữ, quan hệ gia đình", posHint: "Thường đứng bên trái hoặc dưới chữ.", ex: ["好 (tốt)", "媽 (mẹ)", "姐 (chị)", "婚 (hôn nhân)"] },
  { no: 39, r: "子", v: "孑", strokes: 3, cat: "con-nguoi", hv: "Bộ Tử", py: "zǐ", vn: "Con cái, đứa trẻ, hạt giống, học tập", posHint: "Đứng trái, dưới hoặc bao quanh liên quan đến trẻ nhỏ, sinh sôi.", ex: ["字 (chữ)", "學 (học)", "孩 (trẻ em)", "孫 (cháu)"] },
  { no: 40, r: "宀", v: "", strokes: 3, cat: "do-vat-nha-cua", hv: "Bộ Miên", py: "mián", vn: "Mái nhà, phòng ốc, sự che chở", posHint: "Luôn chụp ở phía trên chữ như mái nhà có ống khói.", ex: ["家 (nhà)", "安 (yên ổn)", "室 (phòng)", "宿 (ký túc)"] },
  { no: 41, r: "寸", v: "", strokes: 3, cat: "hanh-dong", hv: "Bộ Thốn", py: "cùn", vn: "Đơn vị đo (tấc), bàn tay, khuôn phép", posHint: "Chỉ mạch cổ tay cách bàn tay 1 tấc; biểu thị chừng mực.", ex: ["對 (đúng)", "導 (hướng dẫn)", "專 (chuyên tâm)", "尊 (tôn kính)"] },
  { no: 46, r: "山", v: "", strokes: 3, cat: "thien-nhien", hv: "Bộ Sơn", py: "shān", vn: "Núi non, địa thế cao, đảo đá", posHint: "Tượng hình 3 đỉnh núi; đứng trái, trên hoặc dưới.", ex: ["島 (hòn đảo)", "岸 (bờ biển)", "峰 (đỉnh núi)", "峽 (hẻm núi)"] },
  { no: 50, r: "巾", v: "", strokes: 3, cat: "do-vat-nha-cua", hv: "Bộ Cân", py: "jīn", vn: "Khăn vải, màn trướng, đồ may mặc", posHint: "Thường đứng trái hoặc dưới chữ chỉ vật làm bằng vải.", ex: ["布 (vải)", "帽 (mũ nón)", "帶 (đai, mang)", "帳 (màn, sổ)"] },
  { no: 53, r: "广", v: "", strokes: 3, cat: "do-vat-nha-cua", hv: "Bộ Nghiễm", py: "guǎng", vn: "Mái nhà tựa vách núi, công trình rộng", posHint: "Bao phía trên và bên trái chữ (khác với 疒 có thêm 2 nét bên trái).", ex: ["店 (cửa hàng)", "府 (phủ)", "座 (chỗ ngồi)", "庭 (sân vườn)"] },
  { no: 57, r: "弓", v: "", strokes: 3, cat: "do-vat-nha-cua", hv: "Bộ Cung", py: "gōng", vn: "Cây cung, lực căng, uốn cong", posHint: "Thường đứng bên trái chữ.", ex: ["張 (mở rộng)", "強 (mạnh mẽ)", "引 (dẫn dắt)", "彎 (uốn cong)"] },
  { no: 60, r: "彳", v: "", strokes: 3, cat: "hanh-dong", hv: "Bộ Xích", py: "chì", vn: "Bước chân trái, đi lại, đường phố", posHint: "Luôn đứng bên trái (雙人旁 - hai nhân đứng).", ex: ["行 (đi)", "往 (hướng tới)", "待 (đợi)", "得 (đạt được)"] },
  { no: 61, r: "心", v: "忄/⺗", strokes: 4, cat: "con-nguoi", hv: "Bộ Tâm", py: "xīn", vn: "Trái tim, tâm trạng, cảm xúc, suy nghĩ", posHint: "Biến thể 忄 (tâm đứng) nằm bên trái;的心 nằm dưới đáy chữ.", ex: ["想 (nghĩ)", "忙 (bận)", "快 (nhanh/vui)", "情 (tình cảm)"] },
  { no: 62, r: "戈", v: "", strokes: 4, cat: "hanh-dong", hv: "Bộ Qua", py: "gē", vn: "Kích giáo, vũ khí cổ, chiến đấu, bảo vệ", posHint: "Thường nằm bên phải hoặc bao góc phải.", ex: ["我 (tôi)", "戰 (chiến đấu)", "成 (thành công)", "戒 (răn đe)"] },
  { no: 63, r: "戶", v: "", strokes: 4, cat: "do-vat-nha-cua", hv: "Bộ Hộ", py: "hù", vn: "Cửa một cánh, hộ gia đình, căn phòng", posHint: "Bao phía trên bên trái.", ex: ["房 (căn phòng)", "所 (nơi chốn)", "扇 (cánh quạt/cửa)"] },
  { no: 64, r: "手", v: "扌", strokes: 4, cat: "con-nguoi", hv: "Bộ Thủ", py: "shǒu", vn: "Bàn tay, động tác cầm nắm, đánh, đẩy", posHint: "Biến thể 扌 (thủ gẩy) luôn đứng bên trái các động từ tay.", ex: ["打 (đánh)", "找 (tìm)", "拿 (cầm)", "推 (đẩy)"] },
  { no: 66, r: "攴", v: "攵", strokes: 4, cat: "hanh-dong", hv: "Bộ Phộc", py: "pū", vn: "Gõ nhẹ, thúc đẩy, chỉnh đốn hành động", posHint: "Biến thể 攵 (4 nét) luôn đứng bên phải chữ.", ex: ["教 (dạy)", "收 (thu nhận)", "改 (sửa đổi)", "放 (đặt, thả)"] },
  { no: 72, r: "日", v: "", strokes: 4, cat: "thien-nhien", hv: "Bộ Nhật", py: "rì", vn: "Mặt trời, ánh sáng, ngày tháng, thời gian", posHint: "Đứng trái, trên hoặc dưới các chữ chỉ thời gian và độ sáng.", ex: ["明 (sáng)", "時 (thời gian)", "早 (sáng sớm)", "晚 (buổi tối)"] },
  { no: 74, r: "月", v: "", strokes: 4, cat: "thien-nhien", hv: "Bộ Nguyệt", py: "yuè", vn: "Mặt trăng, tháng năm, kỳ hạn", posHint: "Chú ý: Khi đứng bên trái nhiều chữ chỉ cơ thể, 月 thực chất là biến thể của Bộ Nhục (肉).", ex: ["期 (kỳ hạn)", "明 (sáng)", "朝 (buổi sớm)", "望 (ngóng trông)"] },
  { no: 75, r: "木", v: "", strokes: 4, cat: "thien-nhien", hv: "Bộ Mộc", py: "mù", vn: "Cây cối, gỗ, đồ mộc, thực vật thân gỗ", posHint: "Đứng trái hoặc dưới chữ.", ex: ["林 (rừng)", "樹 (cây)", "桌 (cái bàn)", "椅 (cái ghế)"] },
  { no: 76, r: "欠", v: "", strokes: 4, cat: "hanh-dong", hv: "Bộ Khiếm", py: "qiàn", vn: "Há miệng thở, thiếu thốn, ca hát, cảm thán", posHint: "Thường đứng bên phải chữ.", ex: ["歌 (bài hát)", "歡 (vui mừng)", "次 (lần)", "欲 (mong muốn)"] },
  { no: 77, r: "止", v: "", strokes: 4, cat: "hanh-dong", hv: "Bộ Chỉ", py: "zhǐ", vn: "Bàn chân, dừng lại, bước đi", posHint: "Tượng hình bàn chân có ngón cái.", ex: ["正 (chính xác)", "步 (bước chân)", "歷 (trải qua)", "歸 (trở về)"] },
  { no: 85, r: "水", v: "氵", strokes: 4, cat: "thien-nhien", hv: "Bộ Thủy", py: "shuǐ", vn: "Nước, chất lỏng, sông hồ, biển cả", posHint: "Biến thể 氵 (3 chấm thủy) là một trong những bộ xuất hiện nhiều nhất bên trái chữ Hán.", ex: ["海 (biển)", "灣 (vịnh)", "河 (sông)", "洗 (rửa)"] },
  { no: 86, r: "火", v: "灬", strokes: 4, cat: "thien-nhien", hv: "Bộ Hỏa", py: "huǒ", vn: "Ngọn lửa, sức nóng, đun nấu, đốt cháy", posHint: "Đứng trái là 火; đứng dưới đáy biến thành 灬 (4 chấm hỏa).", ex: ["熱 (nóng)", "燒 (đốt/nướng)", "烤 (nướng)", "燈 (đèn)"] },
  { no: 93, r: "牛", v: "牜", strokes: 4, cat: "dong-thuc-vat", hv: "Bộ Ngưu", py: "niú", vn: "Con trâu, bò, gia súc, vật nuôi", posHint: "Biến thể 牜 đứng bên trái chữ.", ex: ["物 (sự vật)", "特 (đặc biệt)", "牧 (chăn nuôi)"] },
  { no: 94, r: "犬", v: "犭", strokes: 4, cat: "dong-thuc-vat", hv: "Bộ Khuyển", py: "quǎn", vn: "Con chó, loài thú bốn chân, tính chất hoang dã", posHint: "Biến thể 犭 (khuyển gẩy) luôn đứng bên trái chữ chỉ loài thú.", ex: ["狗 (chó)", "貓 (mèo)", "豬 (heo)", "獨 (độc lập)"] },
  { no: 96, r: "玉", v: "王", strokes: 5, cat: "do-vat-nha-cua", hv: "Bộ Ngọc", py: "yù", vn: "Đá quý, ngọc bích, vật trân quý", posHint: "Khi ghép bên trái mất dấu chấm thành 王 (tên gọi 王字旁).", ex: ["現 (hiện tại)", "球 (quả cầu)", "理 (lý lẽ)", "環 (vòng ngọc)"] },
  { no: 102, r: "田", v: "", strokes: 5, cat: "thien-nhien", hv: "Bộ Điền", py: "tián", vn: "Ruộng đất, canh tác, vùng đất", posHint: "Hình ô ruộng vuông vức.", ex: ["男 (đàn ông)", "界 (ranh giới)", "留 (lưu lại)", "畫 (vẽ/tranh)"] },
  { no: 104, r: "疒", v: "", strokes: 5, cat: "hanh-dong", hv: "Bộ Nạch", py: "nè", vn: "Bệnh tật, đau ốm, triệu chứng cơ thể", posHint: "Bao phía trên và bên trái (có 2 nét bên trái giường bệnh).", ex: ["病 (bệnh)", "痛 (đau)", "瘦 (gầy)", "療 (điều trị)"] },
  { no: 108, r: "皿", v: "", strokes: 5, cat: "do-vat-nha-cua", hv: "Bộ Mãnh", py: "mǐn", vn: "Bát đĩa, đồ đựng thức ăn, chậu hộp", posHint: "Thường làm đế ở dưới đáy chữ.", ex: ["盤 (cái đĩa)", "盒 (cái hộp)", "盆 (cái chậu)", "盡 (hết)"] },
  { no: 109, r: "目", v: "", strokes: 5, cat: "con-nguoi", hv: "Bộ Mục", py: "mù", vn: "Con mắt, nhìn ngắm, quan sát", posHint: "Hình con mắt dựng đứng; thường đứng bên trái chữ.", ex: ["看 (nhìn)", "眼 (con mắt)", "睡 (ngủ)", "睛 (con ngươi)"] },
  { no: 112, r: "石", v: "", strokes: 5, cat: "thien-nhien", hv: "Bộ Thạch", py: "shí", vn: "Đá, khoáng vật, cứng rắn", posHint: "Thường đứng bên trái chữ.", ex: ["破 (vỡ)", "硬 (cứng)", "碗 (cái bát)", "確 (chính xác)"] },
  { no: 113, r: "示", v: "礻", strokes: 5, cat: "hanh-dong", hv: "Bộ Thị", py: "shì", vn: "Thần linh, lễ nghi, cầu phúc, chỉ bảo", posHint: "Biến thể 礻 (1 chấm, khác với 衤 2 chấm của Bộ Y).", ex: ["神 (thần)", "福 (hạnh phúc)", "禮 (lễ phép)", "祝 (chúc mừng)"] },
  { no: 115, r: "禾", v: "", strokes: 5, cat: "dong-thuc-vat", hv: "Bộ Hòa", py: "hé", vn: "Cây lúa, mùa màng, ngũ cốc", posHint: "Có nét phẩy trên đỉnh tượng trưng bông lúa trĩu hạt.", ex: ["秋 (mùa thu)", "種 (trồng/loại)", "科 (khoa/môn)", "租 (thuê)"] },
  { no: 116, r: "穴", v: "", strokes: 5, cat: "hanh-dong", hv: "Bộ Huyệt", py: "xué", vn: "Hang động, khoảng trống, cửa sổ", posHint: "Luôn nằm trên đỉnh chữ.", ex: ["空 (trống/trời)", "窗 (cửa sổ)", "穿 (mặc/xuyên)", "究 (nghiên cứu)"] },
  { no: 117, r: "立", v: "", strokes: 5, cat: "hanh-dong", hv: "Bộ Lập", py: "lì", vn: "Đứng thẳng, thiết lập, chờ đợi", posHint: "Hình người đứng thẳng trên mặt đất.", ex: ["站 (đứng/trạm)", "端 (đầu mối)", "章 (chương)", "競 (cạnh tranh)"] },
  { no: 118, r: "竹", v: "⺮", strokes: 6, cat: "dong-thuc-vat", hv: "Bộ Trúc", py: "zhú", vn: "Tre trúc, đồ đan lát, thẻ sách", posHint: "Luôn nằm trên đỉnh chữ thành ⺮.", ex: ["笑 (cười)", "筆 (cây bút)", "算 (tính toán)", "籃 (cái rổ)"] },
  { no: 119, r: "米", v: "", strokes: 6, cat: "dong-thuc-vat", hv: "Bộ Mễ", py: "mǐ", vn: "Hạt gạo, lương thực, bánh kẹo", posHint: "Đứng bên trái hoặc dưới chữ chỉ thực phẩm từ bột/gạo.", ex: ["粉 (bột/bún)", "糖 (đường/kẹo)", "粒 (hạt)", "精 (tinh túy)"] },
  { no: 120, r: "糸", v: "糹", strokes: 6, cat: "do-vat-nha-cua", hv: "Bộ Mịch", py: "mì", vn: "Sợi tơ, dây buộc, dệt may, màu sắc, liên kết", posHint: "Chữ Phồn thể giữ nguyên 糹 (3 chấm dưới) rất đặc trưng.", ex: ["紅 (màu đỏ)", "紙 (giấy)", "練 (luyện tập)", "給 (cho/đưa)"] },
  { no: 123, r: "羊", v: "⺶", strokes: 6, cat: "dong-thuc-vat", hv: "Bộ Dương", py: "yáng", vn: "Con dê/cừu, tốt đẹp, hiền lành", posHint: "Xuất hiện trong chữ Mỹ (美), Nghĩa (義).", ex: ["美 (đẹp)", "群 (đàn/nhóm)", "義 (ý nghĩa)", "羞 (xấu hổ)"] },
  { no: 128, r: "耳", v: "", strokes: 6, cat: "con-nguoi", hv: "Bộ Nhĩ", py: "ěr", vn: "Cái tai, lắng nghe, âm thanh", posHint: "Đứng bên trái hoặc dưới chữ.", ex: ["聽 (nghe)", "聲 (âm thanh)", "聞 (nghe thấy)", "職 (chức vụ)"] },
  { no: 130, r: "肉", v: "⺼(月)", strokes: 6, cat: "con-nguoi", hv: "Bộ Nhục", py: "ròu", vn: "Thịt, các bộ phận cơ thể người", posHint: "Khi ghép chữ biến thành ⺼ (giống chữ 月).", ex: ["臉 (khuôn mặt)", "腳 (bàn chân)", "背 (lưng)", "胖 (béo)"] },
  { no: 137, r: "舟", v: "", strokes: 6, cat: "do-vat-nha-cua", hv: "Bộ Chu", py: "zhōu", vn: "Thuyền bè, tàu thủy, hàng hải", posHint: "Luôn đứng bên trái chữ chỉ phương tiện đường thủy.", ex: ["船 (con thuyền)", "航 (hàng không/hải)", "般 (loại/cách)"] },
  { no: 140, r: "艸", v: "艹", strokes: 6, cat: "dong-thuc-vat", hv: "Bộ Thảo", py: "cǎo", vn: "Cỏ cây, hoa lá, thảo mộc, trà thuốc", posHint: "Biến thể 艹 (thảo đầu) luôn nằm trên đỉnh chữ.", ex: ["花 (hoa)", "茶 (trà)", "菜 (rau/món ăn)", "藥 (thuốc)"] },
  { no: 142, r: "虫", v: "", strokes: 6, cat: "dong-thuc-vat", hv: "Bộ Trùng", py: "chóng", vn: "Côn trùng, loài bò sát, hải sản vỏ cứng", posHint: "Đứng bên trái hoặc dưới chữ.", ex: ["蝦 (tôm)", "蜂 (con ong)", "蝶 (con bướm)", "蚊 (con muỗi)"] },
  { no: 145, r: "衣", v: "衤", strokes: 6, cat: "do-vat-nha-cua", hv: "Bộ Y", py: "yī", vn: "Quần áo, trang phục, vải vóc", posHint: "Biến thể 衤 có 2 nét chấm bên phải (khác với 礻 Bộ Thị chỉ 1 nét).", ex: ["褲 (quần)", "襯 (áo sơ mi)", "被 (chăn/bị)", "袋 (túi)"] },
  { no: 147, r: "見", v: "", strokes: 7, cat: "con-nguoi", hv: "Bộ Kiến", py: "jiàn", vn: "Nhìn thấy, quan sát, gặp gỡ, nhận thức", posHint: "Mắt (目) gắn trên đôi chân người (儿) — Phồn thể giữ nguyên 見.", ex: ["視 (nhìn/tivi)", "覺 (cảm thấy)", "親 (thân thiết)", "觀 (quan sát)"] },
  { no: 149, r: "言", v: "讠", strokes: 7, cat: "con-nguoi", hv: "Bộ Ngôn", py: "yán", vn: "Lời nói, ngôn ngữ, thảo luận, giao tiếp", posHint: "Chữ Phồn thể Đài Loan giữ nguyên 7 nét 言 bên trái.", ex: ["話 (lời nói)", "說 (nói)", "請 (mời)", "謝 (cảm ơn)"] },
  { no: 154, r: "貝", v: "", strokes: 7, cat: "dong-thuc-vat", hv: "Bộ Bối", py: "bèi", vn: "Vỏ sò (tiền cổ), tiền bạc, mua bán, tài sản", posHint: "Chữ Phồn thể giữ nguyên 貝 trong mọi từ kinh tế, tài chính.", ex: ["買 (mua)", "賣 (bán)", "貴 (đắt/quý)", "費 (chi phí)"] },
  { no: 156, r: "走", v: "", strokes: 7, cat: "hanh-dong", hv: "Bộ Tẩu", py: "zǒu", vn: "Đi bộ, chạy, vượt qua", posHint: "Bao phía dưới bên trái chữ.", ex: ["起 (dậy/bắt đầu)", "超 (vượt qua)", "趕 (vội đuổi)", "越 (càng/vượt)"] },
  { no: 157, r: "足", v: "⻊", strokes: 7, cat: "con-nguoi", hv: "Bộ Túc", py: "zú", vn: "Bàn chân, chạy nhảy, đạp, đường đi", posHint: "Biến thể ⻊ nằm bên trái các động từ dùng chân.", ex: ["跑 (chạy)", "跳 (nhảy)", "路 (con đường)", "跟 (đi theo/cùng)"] },
  { no: 159, r: "車", v: "", strokes: 7, cat: "do-vat-nha-cua", hv: "Bộ Xa", py: "chē", vn: "Xe cộ, bánh xe, vận chuyển", posHint: "Phồn thể giữ nguyên 7 nét 車.", ex: ["較 (so sánh)", "輕 (nhẹ)", "轉 (chuyển/rẽ)", "輛 (chiếc xe)"] },
  { no: 162, r: "辵", v: "辶", strokes: 7, cat: "hanh-dong", hv: "Bộ Sước", py: "chuò", vn: "Bước đi chợt dừng, di chuyển, quãng đường", posHint: "Biến thể 辶 (quay xước) bao phía dưới bên trái.", ex: ["近 (gần)", "遠 (xa)", "送 (tiễn/tặng)", "選 (chọn)"] },
  { no: 163, r: "邑", v: "阝(phải)", strokes: 7, cat: "thien-nhien", hv: "Bộ Ấp", py: "yì", vn: "Vùng đất, thành thị, khu dân cư", posHint: "Biến thể 阝 nằm BÊN PHẢI chữ (nhớ: phải = Ấp thành phố).", ex: ["都 (đô thị/đều)", "部 (bộ phận)", "郵 (bưu điện)", "鄰 (hàng xóm)"] },
  { no: 164, r: "酉", v: "", strokes: 7, cat: "do-vat-nha-cua", hv: "Bộ Dậu", py: "yǒu", vn: "Bình rượu, lên men, đồ uống, y dược", posHint: "Thường đứng bên trái chữ.", ex: ["酒 (rượu)", "酸 (chua)", "醫 (y tế)", "醒 (tỉnh táo)"] },
  { no: 167, r: "金", v: "釒", strokes: 8, cat: "thien-nhien", hv: "Bộ Kim", py: "jīn", vn: "Kim loại, vàng bạc, tiền tệ, vật sắc nhọn", posHint: "Biến thể Phồn thể 釒 đứng bên trái chữ.", ex: ["錢 (tiền)", "銀 (bạc/ngân hàng)", "錯 (sai)", "鐘 (đồng hồ)"] },
  { no: 169, r: "門", v: "", strokes: 8, cat: "do-vat-nha-cua", hv: "Bộ Môn", py: "mén", vn: "Cổng lớn hai cánh, cửa ra vào", posHint: "Khung cổng bao bên ngoài chữ.", ex: ["開 (mở)", "關 (đóng)", "間 (gian/giữa)", "聞 (nghe)"] },
  { no: 170, r: "阜", v: "阝(trái)", strokes: 8, cat: "thien-nhien", hv: "Bộ Phụ", py: "fù", vn: "Gò đất, đồi núi, bậc thang lên xuống", posHint: "Biến thể 阝 nằm BÊN TRÁI chữ (nhớ: trái = Phụ đồi núi).", ex: ["院 (viện/sân)", "除 (trừ bỏ)", "陽 (mặt trời)", "階 (bậc thang)"] },
  { no: 173, r: "雨", v: "⻗", strokes: 8, cat: "thien-nhien", hv: "Bộ Vũ", py: "yǔ", vn: "Mưa, mây mù, sấm điện, hiện tượng khí quyển", posHint: "Luôn nằm trên đỉnh các chữ chỉ thời tiết và điện.", ex: ["電 (điện)", "雪 (tuyết)", "雲 (mây)", "需 (cần)"] },
  { no: 181, r: "頁", v: "", strokes: 9, cat: "con-nguoi", hv: "Bộ Hiệt", py: "yè", vn: "Đầu người, khuôn mặt, trang giấy", posHint: "Thường đứng bên phải các chữ chỉ đầu, mặt, suy nghĩ.", ex: ["頭 (cái đầu)", "題 (đề mục)", "顏 (nhan sắc)", "願 (mong ước)"] },
  { no: 184, r: "食", v: "飠", strokes: 9, cat: "do-vat-nha-cua", hv: "Bộ Thực", py: "shí", vn: "Thức ăn, cơm bánh, bữa ăn, nuôi dưỡng", posHint: "Biến thể Phồn thể 飠 đứng bên trái các từ ẩm thực.", ex: ["飯 (cơm)", "館 (quán/nhà hàng)", "餓 (đói)", "飽 (no)"] },
  { no: 187, r: "馬", v: "", strokes: 10, cat: "dong-thuc-vat", hv: "Bộ Mã", py: "mǎ", vn: "Con ngựa, chạy nhanh, vận chuyển", posHint: "Phồn thể giữ 4 chấm chân ngựa và bờm.", ex: ["騎 (cưỡi/lái)", "驗 (kiểm nghiệm)", "驚 (kinh ngạc)", "駐 (đóng trú)"] },
  { no: 195, r: "魚", v: "", strokes: 11, cat: "dong-thuc-vat", hv: "Bộ Ngư", py: "yú", vn: "Con cá, thủy hải sản", posHint: "Phồn thể có 4 chấm đuôi cá bên dưới.", ex: ["鮮 (tươi ngon)", "魯 (lỗ mãng)", "鯨 (cá voi)"] },
  { no: 196, r: "鳥", v: "", strokes: 11, cat: "dong-thuc-vat", hv: "Bộ Điểu", py: "niǎo", vn: "Chim chóc, gia cầm có cánh", posHint: "Tượng hình đầu, mắt, lông vũ và chân chim.", ex: ["雞 (con gà)", "鴨 (con vịt)", "鵝 (con ngỗng)"] }
];

const RADICAL_CATEGORIES = [
  { id: "all", label: "Tất cả bộ thủ", icon: "grid_view" },
  { id: "con-nguoi", label: "👤 Con người & Cơ thể", icon: "accessibility_new" },
  { id: "thien-nhien", label: "🌊 Thiên nhiên & Nguyên tố", icon: "landscape" },
  { id: "dong-thuc-vat", label: "🌿 Động & Thực vật", icon: "forest" },
  { id: "do-vat-nha-cua", label: "🏠 Đồ vật & Đời sống", icon: "home_work" },
  { id: "hanh-dong", label: "🏃 Hành động & Di chuyển", icon: "directions_walk" }
];

function ensureRadicalNotes() {
  if (!S.notes || !S.noteByKey) return;
  if (S.noteByKey.has("bo-thu~0")) return;
  if (!S.settings) S.settings = { newPerDay: 8, reviewPerDay: 30, decks: {}, bands: {}, extra: {} };
  if (!S.settings.decks) S.settings.decks = {};
  if (S.settings.decks["bo-thu"] === undefined) S.settings.decks["bo-thu"] = false;
  const radDeck = {
    id: "bo-thu",
    name: "Bộ thủ chữ Hán • 部首寶典",
    kind: "vocab",
    badge: "Khang Hy • 部首",
    emoji: "🧩",
    sub: `${KANGXI_RADICALS.length} bộ thủ chữ Hán Phồn thể cốt lõi giúp nhớ nhanh cấu trúc và đoán nghĩa từ vựng TOCFL.`,
    items: KANGXI_RADICALS.map((rad) => ({
      w: rad.r,
      py: rad.py,
      pos: `Bộ thủ #${rad.no} (${rad.strokes} nét)${rad.v ? " · Biến thể: " + rad.v : ""}`,
      band: "Bộ thủ",
      hv: rad.hv,
      vn: `${rad.hv}${rad.v ? " (" + rad.v + ")" : ""} — ${rad.vn}`,
      en: `Kangxi Radical #${rad.no}`,
      us: rad.posHint,
      co: rad.ex.join(" · "),
      mh: `${rad.hv} (${rad.py}): ${rad.vn}. ${rad.posHint}`,
      e1: `「${rad.r}」${rad.v ? `（${rad.v}）` : ""}常見於：${rad.ex.map(x => x.split(" ")[0]).join("、")}。`,
      e1p: rad.py,
      e1v: `${rad.hv}: ${rad.vn} (Gặp trong: ${rad.ex.join(", ")}).`
    }))
  };
  radDeck.items.forEach((it, i) => {
    const n = { key: `bo-thu~${i}`, deck: radDeck, i, kind: "vocab", rich: true, w: it.w, band: "Bộ thủ", it, isRadical: true, rad: KANGXI_RADICALS[i] };
    S.notes.push(n);
    S.noteByKey.set(n.key, n);
    if (!S.noteByWord.has(it.w)) S.noteByWord.set(it.w, n);
  });
}

let _radQuizState = { active: false, curIdx: 0, choices: [], answered: null, streak: 0, score: 0, total: 0 };
let _radFilterCat = "all";
let _radFilterStrokes = "all";
let _radSearch = "";
let _radWriterChar = null;

function renderRadicalsSectionHTML(isStandalone = false) {
  ensureRadicalNotes();
  const radNotes = folderNotes("bo-thu");
  const learnedCount = radNotes.filter((n) => noteLevel(n) > 0).length;
  const pct = radNotes.length ? Math.round((learnedCount / radNotes.length) * 100) : 0;
  const isOn = folderOn("bo-thu");

  return `
    <div class="flex flex-col gap-space-lg">
      ${isStandalone ? `
        <div class="flex items-center justify-between">
          <a href="#thu-muc" class="text-primary hover:underline text-sm font-semibold flex items-center gap-1.5 no-underline">
            <span class="material-symbols-outlined text-[18px]">arrow_back</span>
            <span>Quay lại Trung tâm Từ vựng</span>
          </a>
          <span class="text-xs font-code text-outline">Bộ thủ Khang Hy chuẩn Phồn thể Đài Loan</span>
        </div>
      ` : ""}

      <!-- HERO BANNER BỘ THỦ -->
      <div class="bg-gradient-to-r from-[#7c1d18] via-[#8f241e] to-[#5e1612] text-white p-5 md:p-6 rounded-3xl shadow-md border border-white/15 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div class="flex items-start sm:items-center gap-4">
          <div class="w-14 h-14 md:w-16 md:h-16 rounded-2xl border-2 border-white/80 bg-black/25 flex items-center justify-center text-3xl font-serif font-bold shrink-0 shadow-inner">
            部
          </div>
          <div class="flex flex-col gap-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2.5 py-0.5 rounded-full bg-white/20 text-xs font-semibold tracking-wider uppercase">Chiết tự &amp; Gốc chữ Hán • 部首寶典</span>
              <span class="px-2.5 py-0.5 rounded-full bg-black/25 text-xs font-code">${learnedCount} / ${KANGXI_RADICALS.length} bộ đã học (${pct}%)</span>
            </div>
            <h2 class="text-2xl md:text-3xl font-bold font-serif tracking-wide text-white mt-0.5">
              Học Bộ Thủ Chữ Hán Trọng Tâm (${KANGXI_RADICALS.length} Bộ Khang Hy)
            </h2>
            <p class="text-xs md:text-sm text-white/85 max-w-2xl">
              Nắm vững các bộ thủ cốt lõi và biến thể (氵, 忄, 扌, 艹, 辶, 衤, 飠...) giúp bạn nhìn chữ đoán nghĩa, nhớ mặt chữ Phồn thể nhanh gấp 3 lần.
            </p>
          </div>
        </div>
        <div class="flex items-center gap-2.5 flex-wrap shrink-0">
          <button type="button" class="hero-white-btn min-h-[42px] px-4 py-2 rounded-xl font-bold text-xs transition-all shadow-sm flex items-center gap-1.5 cursor-pointer" onclick="startStudyFolder('bo-thu')">
            <span class="material-symbols-outlined text-[18px]">play_circle</span>
            <span>Học Flashcard SRS Bộ Thủ</span>
          </button>
          <button type="button" class="min-h-[42px] px-4 py-2 rounded-xl font-semibold text-xs bg-black/30 hover:bg-black/45 text-white border border-white/25 transition-all flex items-center gap-1.5 cursor-pointer" id="btn-toggle-rad-quiz">
            <span class="material-symbols-outlined text-[18px]">quiz</span>
            <span>🎯 Trắc nghiệm nhớ nhanh</span>
          </button>
          <button type="button" class="min-h-[42px] px-3.5 py-2 rounded-xl font-semibold text-xs ${isOn ? "bg-emerald-600/80 text-white" : "bg-white/15 hover:bg-white/25 text-white"} border border-white/20 transition-all cursor-pointer" id="btn-toggle-rad-deck">
            ${isOn ? "✓ Đang bật trong lịch học" : "+ Đưa vào lịch học ngày"}
          </button>
        </div>
      </div>

      <!-- MINI-GAME TRẮC NGHIỆM PHẢN XẠ BỘ THỦ (Ẩn/Hiện) -->
      <div id="rad-quiz-panel" class="${_radQuizState.active ? "flex" : "hidden"} flex-col gap-space-md bg-paper-card p-space-lg rounded-2xl border-2 border-primary/30 shadow-sm"></div>

      <!-- HỘP TẬP VIẾT NÉT BỘ THỦ (HANZI WRITER DRAWER) -->
      <div id="rad-writer-panel" class="${_radWriterChar ? "flex" : "hidden"} flex-col sm:flex-row items-center justify-between gap-4 bg-paper-card p-space-md rounded-2xl border border-secondary/40 shadow-sm"></div>

      <!-- BỘ LỌC NHÓM Ý NGHĨA, SỐ NÉT & TÌM KIẾM -->
      <div class="bg-paper-card p-space-md rounded-2xl border border-border-subtle shadow-sm flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 flex-wrap" id="rad-cat-tabs">
            ${RADICAL_CATEGORIES.map((c) => `
              <button type="button" data-rad-cat="${c.id}" class="px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${_radFilterCat === c.id ? "bg-primary-container text-white shadow-sm" : "bg-surface-container-low text-on-surface-variant hover:bg-surface-container"}">
                ${c.label}
              </button>
            `).join("")}
          </div>
          <div class="flex items-center gap-1 flex-wrap" id="rad-stroke-tabs">
            ${[
              ["all", "Mọi số nét"],
              ["1-2", "1–2 nét"],
              ["3", "3 nét"],
              ["4", "4 nét"],
              ["5-6", "5–6 nét"],
              ["7+", "7+ nét"]
            ].map(([val, lbl]) => `
              <button type="button" data-rad-stk="${val}" class="px-2.5 py-1 rounded-lg text-xs font-code font-semibold transition-all cursor-pointer ${_radFilterStrokes === val ? "bg-secondary text-white" : "bg-paper-muted text-on-surface-variant hover:text-on-surface"}">
                ${lbl}
              </button>
            `).join("")}
          </div>
        </div>
        <div class="relative w-full">
          <span class="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-outline text-[18px]">search</span>
          <input id="rad-search-input" value="${esc(_radSearch)}" class="w-full pl-10 pr-4 py-2.5 rounded-xl bg-surface-container-low text-on-surface text-sm placeholder:text-outline border border-border-subtle focus:outline-none" placeholder="Tìm bộ thủ theo chữ Hán (水), biến thể (氵, 忄, 扌...), tên Hán Việt hoặc ý nghĩa...">
        </div>
      </div>

      <!-- LƯỚI THẺ BỘ THỦ (3 CỘT) -->
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-space-md" id="rad-cards-grid"></div>
    </div>
  `;
}

function bindRadicalsSectionEvents(rootEl = document) {
  ensureRadicalNotes();
  const radNotes = folderNotes("bo-thu");
  const noteByRad = new Map(radNotes.map((n) => [n.w, n]));

  const drawWriterPanel = () => {
    const panel = $("#rad-writer-panel", rootEl);
    if (!panel) return;
    if (!_radWriterChar) {
      panel.classList.add("hidden");
      panel.classList.remove("flex");
      return;
    }
    const rad = KANGXI_RADICALS.find((x) => x.r === _radWriterChar) || KANGXI_RADICALS[0];
    const matchingWords = S.notes.filter((n) => !n.isRadical && n.kind === "vocab" && n.w.includes(rad.r)).slice(0, 8);
    panel.classList.remove("hidden");
    panel.classList.add("flex");
    panel.innerHTML = `
      <div class="flex flex-col sm:flex-row items-center sm:items-start gap-4 w-full">
        <div class="flex flex-col items-center gap-1.5 bg-paper-base p-3 rounded-2xl border border-border-subtle shadow-sm shrink-0">
          <div id="rad-hw-box" class="w-[110px] h-[110px] flex items-center justify-center"></div>
          <div class="flex gap-1.5">
            <button type="button" id="btn-rad-hw-anim" class="px-2.5 py-1 rounded-lg bg-cinnabar-subtle text-primary text-xs font-semibold cursor-pointer">▶ Xem nét</button>
            <button type="button" id="btn-rad-hw-quiz" class="px-2.5 py-1 rounded-lg bg-jade-subtle text-secondary text-xs font-semibold cursor-pointer">✍️ Viết thử</button>
          </div>
        </div>
        <div class="flex flex-col gap-1 min-w-0 flex-1">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-2xl font-serif font-bold text-primary">${esc(rad.r)}${rad.v ? ` (${esc(rad.v)})` : ""}</span>
            <span class="font-bold text-base text-on-surface">${esc(rad.hv)}</span>
            <span class="font-code text-xs text-tertiary">${esc(rad.py)} • ${rad.strokes} nét</span>
          </div>
          <p class="text-sm text-on-surface font-medium m-0">${esc(rad.vn)}</p>
          <p class="text-xs text-on-surface-variant m-0">${esc(rad.posHint)}</p>
          ${matchingWords.length ? `
            <div class="flex items-center gap-1.5 flex-wrap mt-1">
              <span class="text-xs text-outline font-semibold">Từ vựng trong kho:</span>
              ${matchingWords.map((mw) => `<a href="#tu/${encodeURIComponent(mw.w)}" class="px-2 py-0.5 rounded bg-surface-container hover:bg-cinnabar-subtle text-xs font-serif font-semibold text-on-surface hover:text-primary no-underline">${esc(mw.w)} (${esc(meaningOf(mw).slice(0, 18))})</a>`).join("")}
            </div>
          ` : ""}
        </div>
      </div>
      <button type="button" id="btn-close-rad-writer" class="min-h-[38px] px-3 py-1.5 rounded-lg bg-surface-container text-xs font-semibold text-on-surface-variant hover:text-on-surface self-end sm:self-center cursor-pointer shrink-0">Đóng ✕</button>
    `;
    const hwBox = $("#rad-hw-box", panel);
    if (hwBox && window.HanziWriter) {
      const hwColors = getHanziWriterColors();
      hwBox.innerHTML = "";
      const writer = HanziWriter.create(hwBox, rad.r, {
        width: 108, height: 108, padding: 6, showOutline: true,
        strokeColor: hwColors.strokeColor, outlineColor: hwColors.outlineColor,
        highlightColor: hwColors.highlightColor, drawingColor: hwColors.drawingColor,
        charDataLoader: (ch, onLoad, onErr) => strokeData(ch).then(onLoad).catch(onErr)
      });
      const bAnim = $("#btn-rad-hw-anim", panel);
      if (bAnim) bAnim.onclick = () => writer.animateCharacter();
      const bQuiz = $("#btn-rad-hw-quiz", panel);
      if (bQuiz) bQuiz.onclick = () => writer.quiz();
    }
    const bClose = $("#btn-close-rad-writer", panel);
    if (bClose) bClose.onclick = () => { _radWriterChar = null; drawWriterPanel(); };
  };

  const nextQuizQuestion = () => {
    const idx = Math.floor(Math.random() * KANGXI_RADICALS.length);
    const target = KANGXI_RADICALS[idx];
    const distractors = KANGXI_RADICALS.filter((_, i) => i !== idx).sort(() => Math.random() - 0.5).slice(0, 3);
    const choices = [target, ...distractors].sort(() => Math.random() - 0.5);
    _radQuizState.curIdx = idx;
    _radQuizState.choices = choices;
    _radQuizState.answered = null;
    drawQuizPanel();
  };

  const drawQuizPanel = () => {
    const panel = $("#rad-quiz-panel", rootEl);
    if (!panel) return;
    if (!_radQuizState.active) {
      panel.classList.add("hidden");
      panel.classList.remove("flex");
      return;
    }
    panel.classList.remove("hidden");
    panel.classList.add("flex");
    if (!_radQuizState.choices.length) {
      nextQuizQuestion();
      return;
    }
    const target = KANGXI_RADICALS[_radQuizState.curIdx];
    const answered = _radQuizState.answered;
    panel.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border-subtle">
        <div class="flex items-center gap-2">
          <span class="px-2.5 py-0.5 rounded-full bg-cinnabar-subtle text-primary text-xs font-bold">🎯 Luyện phản xạ Bộ Thủ</span>
          <span class="text-xs font-code text-outline">Đúng: <strong>${_radQuizState.score}/${_radQuizState.total}</strong> • Chuỗi: 🔥 <strong>${_radQuizState.streak}</strong></span>
        </div>
        <button type="button" id="btn-close-rad-quiz" class="text-xs text-outline hover:text-on-surface font-semibold cursor-pointer">Đóng ✕</button>
      </div>
      <div class="flex flex-col md:flex-row items-center justify-between gap-6 py-2">
        <div class="flex flex-col items-center text-center min-w-[200px] p-4 rounded-2xl bg-paper-base border border-border-subtle">
          <span class="text-xs text-outline uppercase font-semibold">Bộ thủ #${target.no} (${target.strokes} nét)</span>
          <div class="text-6xl font-serif font-bold text-primary my-2">${esc(target.r)}${target.v ? ` <span class="text-3xl text-secondary">(${esc(target.v)})</span>` : ""}</div>
          <button type="button" class="text-xs text-secondary hover:underline font-semibold flex items-center gap-1 cursor-pointer" onclick="say('${esc(target.r)}')">
            <span class="material-symbols-outlined text-[16px]">volume_up</span> Nghe âm (${esc(target.py)})
          </button>
        </div>
        <div class="flex-1 w-full flex flex-col gap-2.5">
          <div class="text-sm font-semibold text-on-surface">Bộ thủ trên mang tên Hán Việt và ý nghĩa nào?</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            ${_radQuizState.choices.map((ch, i) => {
              const isTarget = ch.r === target.r;
              const isPicked = answered === ch.r;
              let cls = "p-3 rounded-xl border text-left transition-all flex flex-col gap-0.5 cursor-pointer ";
              if (answered) {
                if (isTarget) cls += "bg-jade-subtle border-secondary text-secondary font-bold";
                else if (isPicked) cls += "bg-cinnabar-subtle border-primary text-primary line-through";
                else cls += "bg-surface-container-low border-border-subtle opacity-60";
              } else {
                cls += "bg-surface-container-low hover:bg-surface-container border-border-subtle text-on-surface";
              }
              return `
                <button type="button" data-rad-ans="${esc(ch.r)}" class="${cls}" ${answered ? "disabled" : ""}>
                  <span class="text-xs font-bold">${"ABCD"[i]}. ${esc(ch.hv)} (${esc(ch.py)})</span>
                  <span class="text-xs">${esc(ch.vn)}</span>
                </button>
              `;
            }).join("")}
          </div>
          ${answered ? `
            <div class="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div class="text-xs ${answered === target.r ? "text-secondary" : "text-primary"} font-semibold">
                ${answered === target.r ? "✓ Chính xác! Đã cộng tiến độ nhớ cho " + esc(target.hv) : "✕ Chưa đúng! Đáp án là " + esc(target.hv) + ": " + esc(target.vn)}
                • Ví dụ: ${esc(target.ex.join(", "))}
              </div>
              <button type="button" id="btn-next-rad-quiz" class="px-4 py-1.5 rounded-xl bg-primary-container text-white text-xs font-semibold hover:bg-primary cursor-pointer">Câu tiếp theo →</button>
            </div>
          ` : ""}
        </div>
      </div>
    `;
    const bClose = $("#btn-close-rad-quiz", panel);
    if (bClose) bClose.onclick = () => { _radQuizState.active = false; drawQuizPanel(); };
    const bNext = $("#btn-next-rad-quiz", panel);
    if (bNext) bNext.onclick = nextQuizQuestion;
    panel.querySelectorAll("[data-rad-ans]").forEach((btn) => {
      btn.onclick = async () => {
        const picked = btn.dataset.radAns;
        _radQuizState.answered = picked;
        _radQuizState.total++;
        const ok = picked === target.r;
        if (ok) {
          _radQuizState.score++;
          _radQuizState.streak++;
          if (typeof playChime === "function") playChime(true);
          say(target.r);
          const n = noteByRad.get(target.r);
          if (n) await applyWordLevel(n, Math.min(5, Math.max(2, noteLevel(n) + 1)));
        } else {
          _radQuizState.streak = 0;
          if (typeof playChime === "function") playChime(false);
        }
        drawQuizPanel();
        drawCards();
      };
    });
  };

  const drawCards = () => {
    const grid = $("#rad-cards-grid", rootEl);
    if (!grid) return;
    const q = fold(_radSearch);
    const filtered = KANGXI_RADICALS.filter((rad) => {
      if (_radFilterCat !== "all" && rad.cat !== _radFilterCat) return false;
      if (_radFilterStrokes === "1-2" && rad.strokes > 2) return false;
      if (_radFilterStrokes === "3" && rad.strokes !== 3) return false;
      if (_radFilterStrokes === "4" && rad.strokes !== 4) return false;
      if (_radFilterStrokes === "5-6" && (rad.strokes < 5 || rad.strokes > 6)) return false;
      if (_radFilterStrokes === "7+" && rad.strokes < 7) return false;
      if (!q) return true;
      return (
        rad.r.includes(_radSearch.trim()) ||
        (rad.v && rad.v.includes(_radSearch.trim())) ||
        fold(rad.hv).includes(q) ||
        fold(rad.py).includes(q) ||
        fold(rad.vn).includes(q) ||
        fold(rad.ex.join(" ")).includes(q)
      );
    });

    grid.innerHTML = filtered.map((rad) => {
      const n = noteByRad.get(rad.r);
      const lvl = n ? noteLevel(n) : 0;
      return `
        <div class="bg-paper-card rounded-2xl p-space-md border border-border-subtle hover:border-primary/40 shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-3">
          <div class="flex flex-col gap-2">
            <!-- Top Row: Radical Box + Title + Level Pill -->
            <div class="flex items-start justify-between gap-3">
              <div class="flex items-center gap-3">
                <div class="w-14 h-14 rounded-2xl bg-cinnabar-subtle text-primary border border-primary/20 flex flex-col items-center justify-center shrink-0 shadow-sm">
                  <span class="font-serif text-3xl font-bold leading-none">${esc(rad.r)}</span>
                  ${rad.v ? `<span class="text-[11px] font-serif font-semibold text-secondary mt-0.5">${esc(rad.v)}</span>` : ""}
                </div>
                <div class="flex flex-col">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="font-headline-md text-base font-bold text-on-surface">${esc(rad.hv)}</span>
                    <span class="font-code text-xs text-tertiary font-semibold">${esc(rad.py)}</span>
                    <button type="button" class="text-secondary hover:text-primary p-0.5 cursor-pointer" onclick="say('${esc(rad.r)}')" title="Nghe phát âm bộ thủ">
                      <span class="material-symbols-outlined text-[16px]">volume_up</span>
                    </button>
                  </div>
                  <div class="text-[11px] font-code text-outline">
                    Khang Hy #${rad.no} • ${rad.strokes} nét${rad.v ? ` • Biến thể: <strong class="text-secondary">${esc(rad.v)}</strong>` : ""}
                  </div>
                </div>
              </div>
              <span class="pill lv-${lvl} shrink-0">${esc(LEVELS[lvl])}</span>
            </div>

            <!-- Meaning & Position Hint -->
            <div class="text-sm font-semibold text-on-surface">${esc(rad.vn)}</div>
            <div class="text-xs text-on-surface-variant bg-surface-container-low p-2.5 rounded-xl border border-border-subtle/50 leading-relaxed">
              💡 ${esc(rad.posHint)}
            </div>

            <!-- Example Characters -->
            <div class="flex items-center gap-1.5 flex-wrap pt-0.5">
              <span class="text-[11px] text-outline font-semibold">Chữ tiêu biểu:</span>
              ${rad.ex.map((exItem) => {
                const ch = exItem.split(" ")[0];
                return `<a href="#tu/${encodeURIComponent(ch)}" class="px-2 py-0.5 rounded-lg bg-paper-muted hover:bg-cinnabar-subtle text-on-surface hover:text-primary text-xs font-medium no-underline transition-colors">${esc(exItem)}</a>`;
              }).join("")}
            </div>
          </div>

          <!-- Bottom Actions: Write Strokes, Level Select, Study Card -->
          <div class="pt-2.5 border-t border-border-subtle/60 flex items-center justify-between gap-2 flex-wrap">
            <button type="button" data-rad-write="${esc(rad.r)}" class="px-2.5 py-1 rounded-lg bg-surface-container hover:bg-jade-subtle text-on-surface hover:text-secondary text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer">
              <span class="material-symbols-outlined text-[15px]">draw</span>
              <span>Tập viết nét</span>
            </button>
            <div class="flex items-center gap-1.5">
              <select data-rad-lvl="${esc(rad.r)}" class="text-[11px] font-medium bg-paper-base border border-border-subtle rounded-lg px-2 py-1 text-on-surface cursor-pointer" title="Đặt mức nhớ SRS">
                ${LEVELS.map((lName, idx) => `<option value="${idx}"${lvl === idx ? " selected" : ""}>${esc(lName)}</option>`).join("")}
              </select>
              <button type="button" onclick="startStudyWord('${esc(rad.r)}')" class="px-2.5 py-1 rounded-lg bg-primary-container text-white hover:bg-primary text-xs font-semibold cursor-pointer">
                Học →
              </button>
            </div>
          </div>
        </div>
      `;
    }).join("") || `<div class="col-span-full p-8 text-center text-sm text-outline bg-paper-card rounded-2xl border border-border-subtle">Không tìm thấy bộ thủ nào khớp với bộ lọc hiện tại.</div>`;

    grid.querySelectorAll("[data-rad-write]").forEach((btn) => {
      btn.onclick = () => {
        _radWriterChar = btn.dataset.radWrite;
        drawWriterPanel();
        $("#rad-writer-panel", rootEl)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      };
    });

    grid.querySelectorAll("[data-rad-lvl]").forEach((sel) => {
      sel.onchange = async () => {
        const n = noteByRad.get(sel.dataset.radLvl);
        if (n) {
          await applyWordLevel(n, Number(sel.value));
          drawCards();
        }
      };
    });
  };

  const bQuiz = $("#btn-toggle-rad-quiz", rootEl);
  if (bQuiz) {
    bQuiz.onclick = () => {
      _radQuizState.active = !_radQuizState.active;
      if (_radQuizState.active && !_radQuizState.choices.length) nextQuizQuestion();
      else drawQuizPanel();
    };
  }

  const bDeck = $("#btn-toggle-rad-deck", rootEl);
  if (bDeck) {
    bDeck.onclick = async () => {
      setFolderOn("bo-thu", !folderOn("bo-thu"));
      await saveSettings();
      if (location.hash === "#thu-muc/bo-thu") VIEWS["thu-muc"]("bo-thu");
      else {
        bDeck.textContent = folderOn("bo-thu") ? "✓ Đang bật trong lịch học" : "+ Đưa vào lịch học ngày";
      }
    };
  }

  rootEl.querySelectorAll("[data-rad-cat]").forEach((btn) => {
    btn.onclick = () => {
      _radFilterCat = btn.dataset.radCat;
      rootEl.querySelectorAll("[data-rad-cat]").forEach((b) => {
        b.className = b.dataset.radCat === _radFilterCat
          ? "px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer bg-primary-container text-white shadow-sm"
          : "px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer bg-surface-container-low text-on-surface-variant hover:bg-surface-container";
      });
      drawCards();
    };
  });

  rootEl.querySelectorAll("[data-rad-stk]").forEach((btn) => {
    btn.onclick = () => {
      _radFilterStrokes = btn.dataset.radStk;
      rootEl.querySelectorAll("[data-rad-stk]").forEach((b) => {
        b.className = b.dataset.radStk === _radFilterStrokes
          ? "px-2.5 py-1 rounded-lg text-xs font-code font-semibold transition-all cursor-pointer bg-secondary text-white"
          : "px-2.5 py-1 rounded-lg text-xs font-code font-semibold transition-all cursor-pointer bg-paper-muted text-on-surface-variant hover:text-on-surface";
      });
      drawCards();
    };
  });

  const sInp = $("#rad-search-input", rootEl);
  if (sInp) {
    sInp.oninput = () => {
      _radSearch = sInp.value;
      drawCards();
    };
  }

  drawWriterPanel();
  drawQuizPanel();
  drawCards();
}

// =========================================================================
// 3. THƯ MỤC TỪ VỰNG & FLASHCARD SRS (Exact Stitch Design + Luxury Emerald Topics)
// =========================================================================
VIEWS["thu-muc"] = (id) => {
  ensureRadicalNotes();
  const vocab = S.notes.filter((n) => n.kind === "vocab");
  const c = todayCounts();

  const isGroupRoute = Boolean(id && String(id).startsWith("nhom/"));
  const activeGroup = isGroupRoute ? String(id).slice(5) : null;

  const parentGroupOfFolder = (fid) => {
    if (!fid) return null;
    if (fid === "bo-thu") return { id: "radicals", label: "Bộ thủ chữ Hán" };
    if (S.bands.includes(fid)) return { id: "bands", label: "Cấp độ TOCFL" };
    if (String(fid).startsWith("lop-")) return { id: "lop", label: "Lớp học" };
    const dk = (S.decks || []).find((d) => d.id === fid);
    if (String(fid).startsWith("cd-") || (dk && (dk.category === "topic" || dk.id.startsWith("band-")))) {
      return { id: "topics", label: "Từ vựng theo Chủ đề" };
    }
    return { id: "personal", label: "Của tôi" };
  };

  // -------------------------------------------------------------
  // TRƯỜNG HỢP 1: XEM CHI TIẾT MỘT THƯ MỤC CỤ THỂ (id)
  // -------------------------------------------------------------
  if (id && !isGroupRoute) {
    if (id === "bo-thu") {
      setView(`<div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg">${renderRadicalsSectionHTML(true)}</div>`);
      bindRadicalsSectionEvents(document);
      return;
    }
    if (id === "hay-quen") {
      const weakNotes = vocab
        .filter((n) => noteLapses(n) > 0 || noteLevel(n) === 1)
        .sort((a, b) => (noteLapses(b) - noteLapses(a)) || (noteLevel(a) - noteLevel(b)));
      const weakMatchCount = countWeakMatchWords();
      setView(`
        <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-lg">
          <div class="flex items-center gap-1.5 flex-wrap text-sm">
            <a href="#thu-muc" class="text-primary hover:underline font-semibold inline-flex items-center gap-1 no-underline">
              <span class="material-symbols-outlined text-[18px]">arrow_back</span>
              <span>Thư mục mẹ</span>
            </a>
            <span class="text-outline">/</span>
            <a href="#thu-muc/nhom/personal" class="text-on-surface-variant hover:text-primary hover:underline font-medium no-underline">Của tôi</a>
          </div>
          <div class="bg-paper-card rounded-2xl p-4 sm:p-space-lg border border-border-subtle shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-space-md">
            <div>
              <h1 class="font-headline-lg text-2xl font-bold text-on-surface m-0">Sổ tay từ hay quên (${fmt(weakNotes.length)} từ)</h1>
              <p class="text-sm text-on-surface-variant mt-1 mb-0">Các từ vựng bạn từng trả lời sai hoặc đang ở mức Mới học (Cấp 1), xếp theo số lần quên từ cao xuống thấp.</p>
            </div>
            ${weakNotes.length ? `
              <div class="flex flex-wrap items-center gap-2 self-start md:self-auto">
                ${weakMatchCount > 0 ? `
                  <button type="button" id="btnMatchWeakAll" class="min-h-[42px] px-4 py-2 rounded-xl bg-primary-container text-white font-semibold text-xs hover:bg-primary transition-colors shadow-sm inline-flex items-center gap-1.5">
                    <span class="material-symbols-outlined text-[17px]" aria-hidden="true">target</span>
                    <span>Ghép cặp nhanh (${fmt(Math.min(MATCH_ROUND_SIZE, weakMatchCount))}/${fmt(weakMatchCount)} từ)</span>
                  </button>
                ` : ""}
                <button type="button" id="btnStudyWeakAll" class="min-h-[42px] px-4 py-2 rounded-xl bg-paper-muted text-on-surface border border-border-subtle font-semibold text-xs hover:bg-surface-container transition-colors inline-flex items-center gap-1.5">
                  <span class="material-symbols-outlined text-[17px]" aria-hidden="true">view_carousel</span>
                  <span>Flashcard (${fmt(weakNotes.length)} từ)</span>
                </button>
              </div>
            ` : `<a href="#hoc" class="min-h-[42px] inline-flex items-center px-4 py-2 rounded-xl bg-primary-container text-white font-semibold text-xs hover:bg-primary transition-colors no-underline self-start md:self-auto">Học phiên hôm nay</a>`}
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-space-md">
            ${weakNotes.map((n) => {
              const it = itemOf(n);
              const lvl = noteLevel(n);
              return `
                <div class="p-space-md rounded-2xl bg-paper-card border border-border-subtle shadow-sm flex flex-col justify-between gap-2">
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                      <a href="#tu/${encodeURIComponent(it.w)}" class="font-headline-md text-2xl text-on-surface font-serif font-bold hover:text-primary no-underline">${esc(it.w)}</a>
                      <span class="font-code text-xs text-tertiary ml-2">${esc(it.py || "")}</span>
                    </div>
                    <span class="pill lv-${lvl} shrink-0">${esc(LEVELS[lvl])}</span>
                  </div>
                  <div class="text-xs text-on-surface-variant">${esc(meaningOf(n))}</div>
                  <div class="pt-1 border-t border-border-subtle flex items-center justify-between text-xs">
                    <span class="text-outline">Quên: ${noteLapses(n)} lần</span>
                    <button type="button" class="min-h-[40px] px-2 -mr-2 inline-flex items-center text-secondary hover:underline font-semibold" data-study-word="${esc(it.w)}">Học từ này →</button>
                  </div>
                </div>
              `;
            }).join("") || `<div class="col-span-full p-8 text-center text-sm text-on-surface-variant bg-paper-card rounded-2xl border border-border-subtle">Tuyệt vời! Hiện chưa có từ nào trong danh sách hay quên.</div>`}
          </div>
        </div>
      `);
      const btnMatchWeak = $("#btnMatchWeakAll");
      if (btnMatchWeak && weakMatchCount > 0) {
        btnMatchWeak.onclick = () => { location.hash = "#hoc/tu-yeu"; };
      }
      const btnWeak = $("#btnStudyWeakAll");
      if (btnWeak && weakNotes.length) {
        btnWeak.onclick = () => {
          startStudyFolder("hay-quen");
        };
      }
      document.querySelectorAll("[data-study-word]").forEach((btn) => {
        btn.onclick = () => startStudyWord(btn.dataset.studyWord);
      });
      return;
    }

    const isBand = S.bands.includes(id);
    const deck = S.decks.find((d) => d.id === id);
    const isTopic = deck && (deck.category === "topic" || deck.id.startsWith("band-"));
    const ns = folderNotes(id);
    const topicDef = String(id).startsWith("cd-") ? (S.topics || []).find((x) => x.id === id) : null;
    const title = isBand ? `TOCFL ${id} (${BAND_INFO[id] || ""})` : (id === "cua-toi" ? "Thư mục của tôi" : (id === "viet-tat" ? "Từ viết tắt" : (deck ? deck.name : (topicDef ? `Chủ đề · ${topicDef.vn} ${topicDef.zh}` : id))));
    const on = folderOn(id);
    const lv = [0, 0, 0, 0, 0, 0];
    ns.forEach((n) => lv[noteLevel(n)]++);
    const learnedCount = ns.filter((n) => noteLevel(n) > 0).length;
    const unseen = ns.filter((n) => n.kind === "vocab" && !hasProgress(n)).length;

    const now = Date.now();
    const needReviewCount = ns.filter((n) => {
      const types = typesOf(n);
      return types.some(([t]) => {
        const cid = cardId(n, t);
        const s = S.srs.get(cid);
        return s && s.state !== "new" && s.due <= now;
      });
    }).length;

    let filterLvl = -1;

    // GIAO DIỆN CHỦ ĐỀ THEO BAND (Modern Oriental Scholarly — Jade Accent Banner + Warm Paper Cards)
    if (isTopic) {
      const badgeCode = deck.badge || `${deck.band || "Band A"} - ${deck.theme || "主題"}`;
      const emojiIcon = deck.emoji || "🌻";
      const topicPillCls = (active) => active
        ? "px-3 py-1.5 rounded-lg text-xs font-semibold transition-all border whitespace-nowrap bg-secondary text-white border-transparent shadow-sm"
        : "px-3 py-1.5 rounded-lg text-xs font-semibold transition-all border whitespace-nowrap bg-paper-base text-on-surface-variant border-border-subtle hover:bg-surface-container hover:text-on-surface";

      setView(`
        <div class="w-full max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-md md:py-space-lg flex flex-col gap-space-md min-w-0">
          <!-- Back navigation -->
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1.5 flex-wrap text-sm">
              <a href="#thu-muc" class="text-secondary hover:underline font-semibold inline-flex items-center gap-1 transition-colors no-underline">
                <span class="material-symbols-outlined text-[20px]">arrow_back</span>
                <span>Thư mục mẹ</span>
              </a>
              <span class="text-outline">/</span>
              <a href="#thu-muc/nhom/topics" class="text-on-surface-variant hover:text-secondary hover:underline font-medium no-underline">Từ vựng theo Chủ đề</a>
            </div>
            <span class="text-xs text-outline font-code">Chủ đề chuẩn TOCFL 2024</span>
          </div>

          <!-- JADE HEADER BANNER -->
          <div class="bg-gradient-to-r from-[#00594d] via-[#00685a] to-[#0f5b4f] text-white p-5 md:p-6 rounded-3xl shadow-md border border-secondary/30 flex flex-col md:flex-row md:items-center justify-between gap-4 min-w-0">
            <div class="flex items-center gap-4 min-w-0">
              <div class="w-14 h-14 md:w-16 md:h-16 rounded-2xl border border-white/30 bg-black/15 flex items-center justify-center text-3xl md:text-4xl shrink-0 shadow-inner">
                <span>${emojiIcon}</span>
              </div>
              <div class="flex flex-col gap-1.5 min-w-0">
                <h1 class="text-xl sm:text-2xl md:text-3xl font-bold font-headline-lg tracking-wide text-white m-0 break-words">
                  ${esc(badgeCode)}
                </h1>
                <div class="flex items-center gap-2 flex-wrap text-xs md:text-sm font-medium">
                  <span class="inline-flex items-center gap-1.5 bg-black/20 px-3 py-1 rounded-full border border-white/15 text-white/95">
                    <span class="material-symbols-outlined text-[16px] text-emerald-300">check_circle</span>
                    <span><strong>${fmt(learnedCount)}/${fmt(ns.length)}</strong> từ đã học (${ns.length ? Math.round((learnedCount / ns.length) * 100) : 0}%)</span>
                  </span>
                  <span class="inline-flex items-center gap-1.5 bg-black/20 px-3 py-1 rounded-full border border-white/15 text-amber-100">
                    <span class="material-symbols-outlined text-[16px] text-amber-300">schedule</span>
                    <span><strong>${fmt(needReviewCount)}</strong> cần ôn</span>
                  </span>
                  <span class="text-xs text-white/80 hidden lg:inline">
                    · ${esc(deck.sub || deck.name)}
                  </span>
                </div>
              </div>
            </div>

            <div class="flex items-center gap-2 flex-wrap md:justify-end min-w-0">
              <button type="button" class="hero-white-btn hero-jade-btn min-h-[40px] px-4 py-2 rounded-xl font-bold text-xs bg-white text-[#00594d] hover:bg-emerald-50 transition-all shadow-sm flex items-center gap-1.5 shrink-0 active:scale-95" id="btnStartStudyTopic">
                <span class="material-symbols-outlined text-[18px]">play_circle</span>
                <span>Bắt đầu học chủ đề này</span>
              </button>
              ${unseen ? `
                <a class="min-h-[40px] px-3.5 py-2 rounded-xl font-semibold text-xs bg-black/25 hover:bg-black/40 text-white border border-white/20 transition-all flex items-center gap-1.5 no-underline" href="#loc-nhanh/${encodeURIComponent(id)}">
                  <span class="material-symbols-outlined text-[17px]">filter_alt</span>
                  <span>Lọc ${fmt(unseen)} từ mới</span>
                </a>
              ` : ""}
              <button type="button" class="min-h-[40px] px-3.5 py-2 rounded-xl font-semibold text-xs border border-white/30 text-white hover:bg-white/10 transition-all flex items-center gap-1.5" id="toggleLearnTopic">
                <span class="material-symbols-outlined text-[17px]">${on ? "pause" : "add"}</span>
                <span>${on ? "Đang bật SRS" : "+ Thêm vào SRS"}</span>
              </button>
              ${bulkLevelHTML(id, true)}
            </div>
          </div>

          <!-- CONTROLS & FILTER BAR (Warm Scholarly Surface — Light & Dark Ready) -->
          <div class="bg-paper-card p-4 md:p-5 rounded-3xl border border-border-subtle shadow-sm flex flex-col gap-4 min-w-0">
            <div class="flex flex-col md:flex-row md:items-center justify-between gap-3 min-w-0">
              <div class="relative flex-1 min-w-0">
                <span class="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-outline text-[20px]">search</span>
                <input id="topicSearch" class="w-full pl-11 pr-4 py-2.5 rounded-xl bg-paper-base text-on-surface placeholder:text-outline border border-border-subtle focus:border-secondary focus:bg-paper-card focus:outline-none text-sm transition-colors" placeholder="Tìm theo chữ Hán Phồn thể, pinyin hoặc nghĩa tiếng Việt, tiếng Anh...">
              </div>

              <div class="flex items-center gap-1.5 flex-wrap min-w-0" id="topicLevelFilter">
                <button type="button" class="${topicPillCls(filterLvl === -1)}" data-lvl="-1">
                  Tất cả (${ns.length})
                </button>
                ${LEVELS.map((label, lvlIdx) => (lvlIdx === 0 || lvlIdx === 2 || lvlIdx === 4 || lv[lvlIdx] > 0) ? `
                  <button type="button" class="${topicPillCls(filterLvl === lvlIdx)}" data-lvl="${lvlIdx}">
                    ${esc(label)} (${lv[lvlIdx]})
                  </button>
                ` : '').join('')}
              </div>
            </div>

            <!-- 3-COLUMN SCHOLARLY CARDS GRID -->
            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4" id="topicCardsGrid"></div>
          </div>
        </div>
      `);

      const drawTopicCards = () => {
        const q = fold($("#topicSearch")?.value || "");
        const filtered = ns.filter((n) => {
          const it = itemOf(n);
          const lvl = noteLevel(n);
          if (filterLvl !== -1 && lvl !== filterLvl) return false;
          if (!q) return true;
          return fold(it.w).includes(q) || fold(it.py || "").includes(q) || fold(meaningOf(n)).includes(q) || fold(it.hv || "").includes(q) || fold(it.en || "").includes(q);
        });

        const grid = $("#topicCardsGrid");
        if (!grid) return;
        grid.innerHTML = filtered.map((n) => {
          const it = itemOf(n);
          const lvl = noteLevel(n);
          return `
            <div class="group relative bg-paper-base hover:bg-surface-container-low rounded-2xl p-4 border border-border-subtle hover:border-secondary/50 transition-all shadow-sm flex items-center justify-between gap-3">
              <div class="w-11 h-11 rounded-xl border border-secondary/25 flex items-center justify-center shrink-0 bg-jade-subtle">
                <span class="text-xl">${emojiIcon}</span>
              </div>

              <div class="flex-1 min-w-0 flex flex-col justify-center">
                <div class="flex items-baseline gap-2 flex-wrap">
                  <a href="#tu/${encodeURIComponent(it.w)}" class="text-on-surface group-hover:text-secondary font-bold text-xl md:text-2xl hover:underline font-serif tracking-wide truncate no-underline">
                    ${esc(it.w)}
                  </a>
                  <span class="text-xs text-tertiary font-code">${esc(it.py || "")}</span>
                  <span class="pill lv-${lvl}">${esc(LEVELS[lvl])}</span>
                </div>
                <div class="text-xs text-on-surface-variant mt-1 line-clamp-1">
                  <span class="text-secondary font-medium">${it.pos ? `(${esc(it.pos)}) ` : ""}</span>
                  <span>${esc(meaningOf(n))}</span>
                  ${it.en ? `<span class="text-outline text-[11px] ml-1">· ${esc(it.en)}</span>` : ""}
                </div>
                ${it.hv ? `<div class="text-[11px] text-outline mt-0.5">Hán Việt: <span class="text-on-surface font-medium">${esc(it.hv)}</span></div>` : ""}
              </div>

              <div class="flex flex-col items-center gap-1.5 shrink-0">
                <button type="button" class="w-9 h-9 rounded-full bg-paper-card border border-border-subtle hover:bg-jade-subtle text-on-surface-variant hover:text-secondary flex items-center justify-center transition-colors" title="Phát âm tiếng Đài Loan" data-say="${esc(it.w)}">
                  <span class="material-symbols-outlined text-[18px]">volume_up</span>
                </button>
                <button type="button" class="w-9 h-9 rounded-full bg-paper-card border border-border-subtle hover:bg-cinnabar-subtle text-on-surface-variant hover:text-primary flex items-center justify-center transition-colors" title="Học từ này ngay (Flashcard)" data-study="${esc(it.w)}">
                  <span class="material-symbols-outlined text-[18px] ${lvl > 0 ? "text-secondary" : "text-outline"}">bookmark</span>
                </button>
              </div>
            </div>
          `;
        }).join("") || `<div class="col-span-full p-8 text-center text-sm text-outline bg-paper-base rounded-2xl border border-border-subtle">Không tìm thấy từ nào khớp với từ khóa tìm kiếm.</div>`;

        grid.querySelectorAll("[data-say]").forEach((b) => { b.onclick = (e) => { e.stopPropagation(); say(b.dataset.say); }; });
        grid.querySelectorAll("[data-study]").forEach((b) => { b.onclick = (e) => { e.stopPropagation(); startStudyWord(b.dataset.study); }; });
      };

      let topicSearchTimer = 0;
      $("#topicSearch").oninput = () => { clearTimeout(topicSearchTimer); topicSearchTimer = setTimeout(drawTopicCards, 100); };
      document.querySelectorAll("#topicLevelFilter button").forEach((btn) => {
        btn.onclick = () => {
          filterLvl = Number(btn.dataset.lvl);
          document.querySelectorAll("#topicLevelFilter button").forEach((b) => {
            b.className = topicPillCls(Number(b.dataset.lvl) === filterLvl);
          });
          drawTopicCards();
        };
      });

      $("#btnStartStudyTopic").onclick = () => {
        if (typeof window.startStudyFolder === "function") window.startStudyFolder(id);
        else location.hash = "#hoc";
      };

      bindBulkLevel(id, () => VIEWS["thu-muc"](id));
      $("#toggleLearnTopic").onclick = async () => {
        setFolderOn(id, !on);
        await saveSettings();
        VIEWS["thu-muc"](id);
      };

      drawTopicCards();
      return;
    }

    // GIAO DIỆN CHUẨN CHO BANDS TOCFL VÀ SỔ CÁ NHÂN
    const groups = id === "cua-toi" ? [["all", "Tất cả"], ...S.decks.filter((d) => !d.id.startsWith("band-")).map((d) => [d.id, d.name])] : null;
    let grp = "all";
    const PAGE_SIZE = 90;
    let shownLimit = PAGE_SIZE;

    const parentGrp = parentGroupOfFolder(id);
    setView(`
      <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-lg">
        <div class="flex items-center gap-1.5 flex-wrap text-sm">
          <a href="#thu-muc" class="text-primary hover:underline font-semibold inline-flex items-center gap-1 no-underline">
            <span class="material-symbols-outlined text-[18px]">arrow_back</span>
            <span>Thư mục mẹ</span>
          </a>
          ${parentGrp ? `<span class="text-outline">/</span><a href="#thu-muc/nhom/${encodeURIComponent(parentGrp.id)}" class="text-on-surface-variant hover:text-primary hover:underline font-medium no-underline">${esc(parentGrp.label)}</a>` : ""}
        </div>
        <div class="bg-paper-card rounded-2xl p-space-md sm:p-space-lg border border-border-subtle shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-space-md">
          <div class="flex flex-col gap-1 min-w-0">
            <h1 class="font-headline-lg text-2xl font-bold text-on-surface m-0 break-words">${esc(title)}</h1>
            <p class="text-sm text-on-surface-variant m-0">
              ${isBand ? esc(BAND_INFO[id]) + " · " : ""}Đã học <strong>${fmt(learnedCount)}</strong> / ${fmt(ns.length)} mục (${ns.length ? Math.round((learnedCount / ns.length) * 100) : 0}%)
              ${LEVELS.map((l, i) => (lv[i] ? ` · ${l}: ${lv[i]}` : "")).filter(Boolean).join("")}
            </p>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <button type="button" class="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold shadow-sm transition-colors ${on ? "bg-surface-container text-on-surface hover:bg-surface-container-high" : "bg-primary-container text-white hover:bg-primary"}" id="toggleLearn">
              ${on ? "Tạm dừng học thư mục này" : isBand ? "+ Đưa band này vào lịch học" : "+ Học thư mục này"}
            </button>
            <button type="button" class="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold bg-secondary text-white hover:bg-secondary/90 transition-colors flex items-center gap-1 shadow-sm" id="btnStudyFolderNow">
              <span class="material-symbols-outlined text-[16px]">play_circle</span>
              <span>Học ngay thư mục này</span>
            </button>
            ${unseen ? `
              <a class="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold bg-jade-subtle text-secondary border border-secondary/30 hover:bg-secondary/15 transition-colors flex items-center gap-1 shadow-sm no-underline" href="#loc-nhanh/${encodeURIComponent(id)}">
                <span class="material-symbols-outlined text-[16px]">filter_alt</span>
                <span>Lọc nhanh: ${fmt(unseen)} từ chưa học</span>
              </a>
            ` : ""}
            ${bulkLevelHTML(id, false)}
          </div>
        </div>

        <div class="bg-paper-card p-space-md rounded-2xl border border-border-subtle shadow-sm flex flex-col gap-3">
          ${groups ? `
            <div class="flex items-center gap-2 flex-wrap" id="grp">
              ${groups.map(([v, t]) => `
                <button type="button" class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border ${v === "all" ? "bg-primary-container text-white border-transparent" : "bg-paper-muted text-on-surface border-border-subtle hover:bg-surface-container"}" data-v="${esc(v)}">
                  ${esc(t)}
                </button>
              `).join("")}
            </div>
          ` : ""}
          <div class="flex flex-col sm:flex-row sm:items-center gap-2">
            <div class="relative flex-1">
              <span class="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-outline text-[18px]">search</span>
              <input id="fq" class="w-full pl-10 pr-4 py-2.5 rounded-xl bg-paper-base text-on-surface text-sm placeholder:text-outline border border-border-subtle focus:outline-none focus:bg-paper-card focus:border-primary" placeholder="Lọc theo chữ Hán, pinyin hoặc nghĩa tiếng Việt...">
            </div>
            <span id="flistCount" class="text-xs font-code text-outline shrink-0 px-1"></span>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-space-md" id="flist"></div>
        <div id="flistMoreWrap" class="flex justify-center hidden">
          <button type="button" id="btnFlistMore" class="min-h-[44px] px-6 py-2.5 rounded-xl bg-paper-card border border-border-subtle hover:bg-surface-container text-on-surface text-sm font-semibold shadow-sm transition-colors">Xem thêm từ…</button>
        </div>
      </div>
    `);

    const btnStudyNow = $("#btnStudyFolderNow");
    if (btnStudyNow) btnStudyNow.onclick = () => startStudyFolder(id);

    const draw = () => {
      const f = fold($("#fq")?.value || "");
      const filtered = ns.filter((n) => (grp === "all" || (n.rich && n.deck.id === grp)) && (!f || fold(itemOf(n).w).includes(f) || fold(itemOf(n).py || "").includes(f) || fold(meaningOf(n)).includes(f)));
      const slice = filtered.slice(0, shownLimit);
      const countEl = $("#flistCount");
      if (countEl) {
        countEl.textContent = filtered.length > slice.length
          ? `Hiển thị ${fmt(slice.length)} / ${fmt(filtered.length)} mục`
          : `${fmt(filtered.length)} mục`;
      }
      const listEl = $("#flist");
      if (!listEl) return;
      listEl.innerHTML = slice.map((n) => {
        const it = itemOf(n);
        const lvl = noteLevel(n);
        const ab = S.abbrS.get(n.w);
        return `
          <div class="p-space-md rounded-2xl bg-paper-card border border-border-subtle shadow-sm hover:border-primary/40 hover:shadow-md transition-all flex flex-col justify-between gap-2">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <a href="#tu/${encodeURIComponent(it.w)}" class="font-headline-md text-2xl text-on-surface font-serif font-bold hover:text-primary no-underline">${esc(n.basic ? n.display : it.w)}</a>
                <span class="font-code text-xs text-tertiary ml-2">${esc(it.py || "")}</span>
              </div>
              <span class="pill lv-${lvl} shrink-0">${esc(LEVELS[lvl])}</span>
            </div>
            <div class="text-xs text-on-surface-variant line-clamp-2">
              ${esc(meaningOf(n) || "…")}
            </div>
            ${ab ? `<div class="text-[11px] text-tertiary">Nói tắt của: <span class="font-serif font-semibold">${esc(ab.f)}</span></div>` : ""}
            <div class="pt-2 border-t border-border-subtle/50 flex items-center justify-between text-xs gap-2">
              <span class="text-outline truncate">${n.kind === "grammar" ? "Ngữ pháp" : (it.pos || "Từ vựng")}</span>
              <div class="flex items-center gap-3 shrink-0">
                <button type="button" class="text-secondary hover:underline font-semibold" data-study="${esc(it.w)}">Học từ này →</button>
                <a href="#tu/${encodeURIComponent(it.w)}" class="text-primary hover:underline font-semibold no-underline">Chi tiết</a>
              </div>
            </div>
          </div>
        `;
      }).join("") || `<div class="col-span-full p-8 text-center text-sm text-outline bg-paper-card rounded-2xl border border-border-subtle">Không tìm thấy mục nào khớp.</div>`;

      listEl.querySelectorAll("[data-study]").forEach((b) => { b.onclick = () => startStudyWord(b.dataset.study); });

      const moreWrap = $("#flistMoreWrap");
      const moreBtn = $("#btnFlistMore");
      if (moreWrap && moreBtn) {
        const remaining = filtered.length - slice.length;
        moreWrap.classList.toggle("hidden", remaining <= 0);
        if (remaining > 0) {
          moreBtn.textContent = `Xem thêm ${fmt(Math.min(PAGE_SIZE, remaining))} từ (còn ${fmt(remaining)} từ)`;
          moreBtn.onclick = () => { shownLimit += PAGE_SIZE; draw(); };
        }
      }
    };

    let fqTimer = 0;
    $("#fq").oninput = () => {
      clearTimeout(fqTimer);
      fqTimer = setTimeout(() => { shownLimit = PAGE_SIZE; draw(); }, 100);
    };
    bindBulkLevel(id, () => VIEWS["thu-muc"](id));
    $("#toggleLearn").onclick = async () => {
      setFolderOn(id, !on);
      await saveSettings();
      VIEWS["thu-muc"](id);
    };
    if (groups) {
      document.querySelectorAll("#grp button").forEach((b) => {
        b.onclick = () => {
          grp = b.dataset.v;
          shownLimit = PAGE_SIZE;
          document.querySelectorAll("#grp button").forEach((btn) => {
            btn.className = btn.dataset.v === grp
              ? "px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border bg-primary-container text-white border-transparent"
              : "px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border bg-paper-muted text-on-surface border-border-subtle hover:bg-surface-container";
          });
          draw();
        };
      });
    }
    draw();
    return;
  }

  // -------------------------------------------------------------
  // TRƯỜNG HỢP 2: TRANG TỔNG QUAN TỪ VỰNG (Nhóm theo Thư mục mẹ | Tra nhanh + Tiến độ)
  // -------------------------------------------------------------
  const lvAll = [0, 0, 0, 0, 0, 0];
  vocab.forEach((n) => lvAll[noteLevel(n)]++);
  const totalVocab = Math.max(1, vocab.length);

  const folderStat = (ns) => {
    const l = ns.filter((n) => noteLevel(n) > 0).length;
    return { learned: l, total: ns.length, pct: ns.length ? Math.round((l / ns.length) * 100) : 0 };
  };
  const mkFolder = (fid, cat, iconText, title, sub, ns) => ({
    id: fid, cat, iconText, title, sub, ...folderStat(ns), _notes: ns, isBand: S.bands.includes(fid), isLearning: folderOn(fid)
  });
  const decks = S.decks || [];
  const lopDecks = decks.filter((d) => d.id.startsWith("lop-"));
  const ownDecks = decks.filter((d) => !d.id.startsWith("lop-") && d.category !== "topic" && !d.id.startsWith("band-") && d.id !== "tu-viet-tat");
  const topicDecks = decks.filter((d) => d.category === "topic" || d.id.startsWith("band-"));
  const allFolderItems = [
    mkFolder("cua-toi", "personal", "我", "Thư mục của tôi", "Tất cả từ có giải thích đầy đủ, từ tự thêm và từ trong hộp nhận.", folderNotes("cua-toi")),
    mkFolder("hay-quen", "personal", "忘", "Sổ tay từ hay quên", "Các từ từng trả lời sai hoặc đang ở mức Mới học (Cấp 1).", folderNotes("hay-quen")),
    ...ownDecks.map((d) => mkFolder(d.id, "personal", "冊", d.name, d.sub || "Bộ từ đã nhập.", folderNotes(d.id))),
    mkFolder("viet-tat", "personal", "臺", "Khẩu ngữ & từ viết tắt Đài Loan", "北車, 健保, 高鐵… (nguồn 萌典)", folderNotes("viet-tat")),
    ...lopDecks.map((d) => mkFolder(d.id, "lop", d.kind === "grammar" ? "法" : "課", d.name, d.kind === "grammar" ? "Ngữ pháp chép trong vở lớp học." : "Từ chép trong vở lớp học.", folderNotes(d.id))),
    ...(S.topics || []).map((tp) => mkFolder(tp.id, "topics", tp.icon || "題", tp.vn, `${tp.zh} · ${fmt(tp.words.length)} từ, từ Novice đến C`, folderNotes(tp.id))),
    ...topicDecks.map((d) => mkFolder(d.id, "topics", d.emoji || "題", d.name, d.sub || "Từ theo chủ đề.", folderNotes(d.id))),
    ...S.bands.map((b) => mkFolder(b, "bands", b.replace("Novice ", "N"), `TOCFL ${b}`, BAND_INFO[b] || "", vocab.filter((n) => inBand(n, b)))),
    mkFolder("bo-thu", "radicals", "部", "Bộ thủ chữ Hán", "Bộ thủ cốt lõi và biến thể (氵, 忄, 扌, 艹, 辶…), tập viết và trắc nghiệm.", folderNotes("bo-thu"))
  ];

  const PARENT_GROUP_DEFS = [
    { id: "personal", shortLabel: "Của tôi", unitLabel: "từ", iconText: "我", mark: "我", tier: "tier-personal", img: "img/home-personal.jpg", title: "Của tôi", sub: "Thư mục cá nhân, từ hay quên, bộ từ đã nhập và khẩu ngữ Đài Loan." },
    { id: "lop", shortLabel: "Lớp học", unitLabel: "mục", iconText: "課", mark: "課", tier: "tier-indigo", img: "img/vocab-class.jpg", title: "Lớp học", sub: "Từ vựng và ngữ pháp ghi chép từ vở lớp học." },
    { id: "topics", shortLabel: "Chủ đề", unitLabel: "từ", iconText: "題", mark: "題", tier: "tier-a", img: "img/vocab-topics.jpg", title: "Từ vựng theo Chủ đề", sub: "Từ vựng thực tế phân nhóm theo chủ đề đời sống, công việc và thi cử." },
    { id: "bands", shortLabel: "TOCFL", unitLabel: "từ", iconText: "級", mark: "級", tier: "tier-b", img: "img/home-band-b.jpg", title: "Cấp độ TOCFL", sub: "Lộ trình chuẩn 7 cấp TOCFL từ Novice 1 đến Band C." },
    { id: "radicals", shortLabel: "Bộ thủ", unitLabel: "bộ thủ", iconText: "部", mark: "部", tier: "tier-c", img: "img/home-band-c.jpg", title: "Bộ thủ chữ Hán", sub: `${KANGXI_RADICALS.length} bộ thủ Khang Hy cốt lõi và biến thể (氵, 忄, 扌…), tập viết & trắc nghiệm.`, directId: "bo-thu" }
  ];

  const parentGroups = PARENT_GROUP_DEFS.map((g) => {
    const children = allFolderItems.filter((f) => f.cat === g.id);
    const uniqueMap = new Map();
    for (const ch of children) {
      if (ch.id === "hay-quen") continue; // virtual smart filter spans all bands; exclude from personal aggregate
      for (const n of (ch._notes || [])) uniqueMap.set(n.key, n);
    }
    const st = folderStat([...uniqueMap.values()]);
    return { ...g, children, childCount: children.length, ...st };
  }).filter((g) => g.childCount > 0);

  const parentById = new Map(parentGroups.map((g) => [g.id, g]));
  const currentGroupKey = activeGroup === "all"
    ? "all"
    : (activeGroup && parentById.has(activeGroup) ? activeGroup : null);
  const currentParent = (currentGroupKey && currentGroupKey !== "all") ? parentById.get(currentGroupKey) : null;
  if (currentParent && currentParent.directId) {
    VIEWS["thu-muc"](currentParent.directId);
    return;
  }

  const pillCls = (on) => on
    ? "px-3 py-1 rounded-full bg-primary-container text-on-primary text-label-sm font-label-sm font-semibold shadow-sm no-underline whitespace-nowrap"
    : "px-3 py-1 rounded-full bg-paper-card text-on-surface-variant hover:bg-paper-muted text-label-sm font-label-sm border border-border-subtle/70 transition-colors no-underline whitespace-nowrap";

  const bandRows = S.bands.map((b) => {
    const s = folderStat(vocab.filter((n) => inBand(n, b)));
    return `
      <a href="#thu-muc/${encodeURIComponent(b)}" class="flex flex-col gap-1 no-underline group">
        <div class="flex justify-between text-xs">
          <span class="font-semibold text-on-surface group-hover:text-primary">${esc(b)}</span>
          <span class="font-code text-outline">${fmt(s.learned)} / ${fmt(s.total)} · ${s.pct}%</span>
        </div>
        <div class="w-full h-1.5 rounded-full bg-surface-container overflow-hidden"><div class="h-full bg-secondary rounded-full" style="width:${s.pct}%"></div></div>
      </a>`;
  }).join("");
  const lvColors = ["bg-outline/35", "bg-primary/75", "bg-tertiary", "bg-tertiary-fixed-dim", "bg-secondary/75", "bg-secondary"];

  setView(`
    <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-lg">
      <section class="flex flex-col sm:flex-row sm:items-end justify-between gap-space-md pb-space-md border-b border-border-subtle/70">
        <div>
          <h1 class="font-display text-display text-on-surface tracking-tight font-semibold m-0">Từ vựng <span class="text-outline font-normal text-2xl">詞彙</span></h1>
          <p class="font-body-md text-body-md text-on-surface-variant m-0 mt-1">Tra từ, mở thư mục mẹ để học theo nhóm, xem tiến độ.</p>
        </div>
        <div class="flex flex-wrap items-center gap-space-sm">
          <a href="#nhap" class="min-h-[42px] px-space-md py-2 rounded-lg bg-paper-card border border-border-subtle text-on-surface hover:bg-paper-muted text-label-md font-label-md shadow-sm flex items-center gap-1.5 no-underline">
            <span class="material-symbols-outlined text-[18px] text-outline">file_upload</span><span>Nhập bộ từ</span>
          </a>
          <a href="#hoc" class="min-h-[42px] px-4 sm:px-space-lg py-2 rounded-lg bg-primary-container text-on-primary hover:bg-primary text-label-md font-label-md shadow-[0_2px_8px_rgba(168,38,31,0.25)] flex flex-wrap items-center justify-center gap-2 no-underline">
            <span class="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span class="material-symbols-outlined text-[18px]">play_circle</span>
              <span class="font-semibold">Học hôm nay</span>
            </span>
            <span id="tv-today-counts" class="px-2 py-0.5 rounded-full bg-on-primary/20 font-code text-xs whitespace-nowrap num">${fmt(c.total)} thẻ · ${fmt(c.due)} ôn · ${fmt(c.fresh)} mới</span>
          </a>
        </div>
      </section>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
        <!-- Cột trái (desktop) / Dưới thư mục (mobile): Tra từ nhanh -->
        <aside class="order-2 lg:order-1 lg:col-span-4 xl:col-span-3 lg:sticky lg:top-24">
          <div class="bg-paper-card rounded-2xl p-space-md border border-border-subtle/70 shadow-[0_2px_12px_rgba(44,42,41,0.04)] flex flex-col gap-space-sm">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-1.5">
                <span class="material-symbols-outlined text-[18px] text-tertiary">search</span>
                <span class="font-headline-md text-on-surface font-semibold">Tra từ nhanh</span>
              </div>
              <kbd class="hidden lg:inline-block px-1.5 py-0.5 rounded bg-surface-container text-outline font-code text-[10px]">Alt + D</kbd>
            </div>
            <div class="relative">
              <input class="w-full pl-3 pr-9 py-2 rounded-xl bg-paper-base border border-border-subtle focus:border-primary-container focus:ring-2 focus:ring-primary-container/20 text-body-md text-on-surface outline-none" id="quick-search-input" placeholder="Chữ Hán, pinyin hoặc nghĩa…" type="search" autocomplete="off"/>
              <button type="button" class="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-outline hover:text-on-surface hidden" id="btn-clear-quick-search" title="Xóa" aria-label="Xóa ô tra từ nhanh">
                <span class="material-symbols-outlined text-[16px]">cancel</span>
              </button>
            </div>
            <div class="flex flex-col gap-1 max-h-[65vh] overflow-y-auto" id="quick-search-preview"></div>
          </div>
        </aside>

        <!-- Cột phải (desktop) / Trên cùng (mobile): Thư mục mẹ / Thư mục con + Tiến độ -->
        <div class="order-1 lg:order-2 lg:col-span-8 xl:col-span-9 flex flex-col gap-space-lg">
          <section class="flex flex-col gap-space-md">
            <div class="flex flex-col md:flex-row md:items-center justify-between gap-space-sm">
              <div class="flex items-center gap-1.5 flex-wrap" id="folderTabs">
                <a href="#thu-muc" class="${pillCls(!currentGroupKey)}" data-group-tab="root">Thư mục mẹ (${parentGroups.length})</a>
                ${parentGroups.map((g) => `<a href="${g.directId ? `#thu-muc/${encodeURIComponent(g.directId)}` : `#thu-muc/nhom/${encodeURIComponent(g.id)}`}" class="${pillCls(currentGroupKey === g.id)}" data-group-tab="${esc(g.id)}">${esc(g.shortLabel)} (${g.childCount})</a>`).join("")}
                <a href="#thu-muc/nhom/all" class="${pillCls(currentGroupKey === "all")}" data-group-tab="all">Tất cả (${allFolderItems.length})</a>
              </div>
              <input id="folderSearchInput" class="w-full md:w-64 px-3 py-1.5 rounded-xl bg-paper-card border border-border-subtle focus:border-primary-container text-body-sm text-on-surface outline-none" placeholder="${currentParent ? `Tìm trong ${esc(currentParent.title)}…` : `Tìm nhanh ${allFolderItems.length} thư mục…`}" type="search"/>
            </div>

            ${currentParent ? `
              <div class="home-band-card vocab-parent-banner ${currentParent.tier} !flex-col sm:!flex-row sm:items-center !justify-between !gap-3">
                <span class="home-band-watermark" aria-hidden="true" lang="zh-Hant">${esc(currentParent.mark || currentParent.iconText)}</span>
                <div class="flex items-start gap-3 min-w-0 relative z-10">
                  <img src="${currentParent.img}" alt="" width="56" height="56" loading="lazy" class="home-band-avatar" onerror="this.onerror=null;this.src='img/icon-192.png'">
                  <div class="min-w-0">
                    <div class="flex items-center gap-2 flex-wrap">
                      <h2 class="font-headline-md text-lg font-bold text-on-surface m-0">${esc(currentParent.title)}</h2>
                      <span class="home-band-tier-pill">${currentParent.childCount} thư mục</span>
                    </div>
                    <p class="text-xs text-on-surface-variant m-0 mt-0.5">${esc(currentParent.sub)}</p>
                  </div>
                </div>
                <div class="flex items-center justify-between sm:justify-end gap-3 flex-wrap sm:flex-nowrap shrink-0 relative z-10">
                  <div class="text-left sm:text-right">
                    <div class="font-code text-xs font-semibold text-on-surface">${fmt(currentParent.learned)} / ${fmt(currentParent.total)} ${esc(currentParent.unitLabel || "từ")} <span class="home-band-pct">(${currentParent.pct}%)</span></div>
                    <div class="w-full max-w-[160px] sm:w-32 sm:ml-auto h-1.5 rounded-full bg-surface-container overflow-hidden mt-1"><div class="h-full rounded-full home-band-fill" style="width:${currentParent.pct}%"></div></div>
                  </div>
                  <a href="#thu-muc" class="min-h-[40px] px-3 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-semibold inline-flex items-center gap-1 no-underline whitespace-nowrap">
                    <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_back</span><span>Quay lại</span>
                  </a>
                </div>
              </div>
            ` : (currentGroupKey === "all" ? `
              <div class="flex items-center justify-between gap-2 flex-wrap text-xs text-on-surface-variant">
                <span>Đang hiển thị toàn bộ <strong class="text-on-surface">${allFolderItems.length} thư mục con</strong>.</span>
                <a href="#thu-muc" class="text-primary hover:underline font-semibold inline-flex items-center gap-1 no-underline">
                  <span class="material-symbols-outlined text-[15px]">arrow_back</span>Thu gọn về ${parentGroups.length} thư mục mẹ
                </a>
              </div>
            ` : "")}

            <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-space-md" id="stitch-folders-grid"></div>
          </section>

          <details class="bg-paper-card rounded-2xl border border-border-subtle/70 shadow-[0_2px_12px_rgba(44,42,41,0.04)]" id="tv-progress">
            <summary class="cursor-pointer select-none p-space-md flex items-center justify-between font-headline-md text-on-surface font-semibold">
              <span class="flex items-center gap-2"><span class="material-symbols-outlined text-[20px] text-primary">insights</span>Tiến độ</span>
              <span class="font-code text-xs text-outline font-normal">${fmt(Math.max(0, vocab.length - lvAll[0]))} / ${fmt(vocab.length)} từ đã học</span>
            </summary>
            <div class="px-space-md pb-space-md grid grid-cols-1 md:grid-cols-2 gap-space-lg">
              <div class="flex flex-col gap-space-sm">
                <span class="text-label-sm font-label-sm text-outline">Theo cấp TOCFL</span>
                ${bandRows}
              </div>
              <div class="flex flex-col gap-space-sm">
                <span class="text-label-sm font-label-sm text-outline">Phân bổ 6 cấp nhớ</span>
                <div class="w-full h-3 rounded-full bg-surface-container flex overflow-hidden">
                  ${lvAll.map((v, i) => `<div class="h-full ${lvColors[i]}" style="width:${(v / totalVocab) * 100}%" title="${esc(LEVELS[i])}: ${fmt(v)}"></div>`).join("")}
                </div>
                <div class="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  ${lvAll.map((v, i) => `<span class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-sm ${lvColors[i]}"></span><span class="text-on-surface-variant">${esc(LEVELS[i])}</span><span class="font-code text-outline ml-auto">${fmt(v)}</span></span>`).join("")}
                </div>
              </div>
            </div>
          </details>
        </div>
      </div>
    </div>
  `);

  // Tra từ nhanh: danh sách tối đa 10 kết quả
  const renderQuickLookup = () => {
    const inp = $("#quick-search-input");
    const box = $("#quick-search-preview");
    if (!inp || !box) return;
    const raw = inp.value.trim();
    const clr = $("#btn-clear-quick-search");
    if (clr) clr.classList.toggle("hidden", !raw);
    if (!raw) {
      box.innerHTML = `<p class="text-xs text-outline p-2 leading-relaxed m-0">Gõ chữ Hán (考試), pinyin không dấu (kaoshi) hoặc nghĩa tiếng Việt (thi). Bấm vào từ để xem giải thích đầy đủ.</p>`;
      return;
    }
    const q = fold(raw);
    const scored = [];
    for (const n of vocab) {
      const w = fold(n.w);
      let s = -1;
      if (w === q) s = 0;
      else if (w.startsWith(q)) s = 1;
      else if (w.includes(q)) s = 2;
      else {
        const py = fold(itemOf(n).py || "");
        if (py === q) s = 1;
        else if (py.startsWith(q)) s = 3;
        else if (q.length >= 2 && fold(meaningOf(n)).includes(q)) s = 4;
      }
      if (s >= 0) { scored.push([s, n.w.length, n]); if (scored.length > 400) break; }
    }
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const top = scored.slice(0, 10).map((x) => x[2]);
    if (!top.length) {
      box.innerHTML = `<div class="text-xs text-outline p-3 text-center">Không tìm thấy. <a href="#tu-dien" class="text-primary font-semibold">Tra từ điển đầy đủ →</a></div>`;
      return;
    }
    box.innerHTML = top.map((n) => {
      const it = itemOf(n);
      const lvl = noteLevel(n);
      return `
        <div class="p-2 rounded-xl hover:bg-surface-container-low flex items-start gap-2 border-b border-border-subtle/40 last:border-0">
          <a href="#tu/${encodeURIComponent(n.w)}" class="flex-1 min-w-0 no-underline">
            <div class="flex items-baseline gap-1.5 flex-wrap">
              <span class="text-lg font-bold text-on-surface">${esc(n.w)}</span>
              <span class="font-code text-xs text-tertiary-container">${esc(it.py || "")}</span>
            </div>
            <div class="text-xs text-on-surface-variant line-clamp-2">${esc(meaningOf(n))}</div>
            <div class="text-[10px] text-outline mt-0.5">${esc(it.band && S.bands.includes(it.band) ? `TOCFL ${it.band}` : (n.deck ? n.deck.name : (it.band || "Từ vựng")))} · ${esc(LEVELS[lvl])}</div>
          </a>
          <div class="flex flex-col gap-1 shrink-0">
            <button type="button" class="w-8 h-8 rounded-lg flex items-center justify-center text-primary hover:bg-surface-container transition-colors" data-say="${esc(n.w)}" title="Phát âm"><span class="material-symbols-outlined text-[18px]">volume_up</span></button>
            <button type="button" class="w-8 h-8 rounded-lg flex items-center justify-center text-secondary hover:bg-surface-container transition-colors" data-study="${esc(n.w)}" title="Học từ này"><span class="material-symbols-outlined text-[18px]">play_arrow</span></button>
          </div>
        </div>`;
    }).join("");
    box.querySelectorAll("[data-say]").forEach((b) => { b.onclick = (e) => { e.stopPropagation(); say(b.dataset.say); }; });
    box.querySelectorAll("[data-study]").forEach((b) => { b.onclick = () => startStudyWord(b.dataset.study); });
  };

  // Ánh xạ ảnh đại diện gấu trúc & màu chủ đạo cho từng thư mục con (đồng bộ với Trang chủ)
  const childVisualMeta = (f) => {
    const bandMap = {
      "Novice 1": { tier: "tier-novice", img: "img/home-band-novice.jpg", mark: "芽" },
      "Novice 2": { tier: "tier-novice", img: "img/home-band-novice.jpg", mark: "初" },
      "A1":       { tier: "tier-a",      img: "img/home-band-a.jpg",      mark: "入" },
      "A2":       { tier: "tier-a",      img: "img/home-band-a.jpg",      mark: "基" },
      "B1":       { tier: "tier-b",      img: "img/home-band-b.jpg",      mark: "進" },
      "B2":       { tier: "tier-b",      img: "img/home-band-b.jpg",      mark: "高" },
      "C":        { tier: "tier-c",      img: "img/home-band-c.jpg",      mark: "流" }
    };
    if (bandMap[f.id]) return bandMap[f.id];
    if (f.id === "hay-quen") return { tier: "tier-b", img: "img/home-weak.jpg", mark: "忘" };
    if (f.id === "cua-toi") return { tier: "tier-personal", img: "img/home-personal.jpg", mark: "我" };
    if (f.id === "viet-tat") return { tier: "tier-a", img: "img/home-band-a.jpg", mark: "臺" };
    if (f.id === "bo-thu") return { tier: "tier-c", img: "img/home-band-c.jpg", mark: "部" };
    if (f.cat === "lop") {
      return f.iconText === "法"
        ? { tier: "tier-c", img: "img/home-grammar.jpg", mark: "法" }
        : { tier: "tier-indigo", img: "img/vocab-class.jpg", mark: "課" };
    }
    if (f.cat === "topics") {
      const tier = f.id.startsWith("band-b-") ? "tier-b" : (f.id.startsWith("band-c-") ? "tier-c" : "tier-a");
      return { tier, img: null, mark: "題" };
    }
    return { tier: "tier-personal", img: "img/home-personal.jpg", mark: "冊" };
  };

  // Thẻ thư mục con (dùng khi mở thư mục mẹ, xem tất cả, hoặc gõ tìm kiếm)
  const renderChildCardHTML = (f, showParentTag) => {
    const pGrp = showParentTag ? parentById.get(f.cat) : null;
    const isWeakFolder = f.id === "hay-quen";
    const vis = childVisualMeta(f);
    const thumbHTML = vis.img
      ? `<img src="${vis.img}" alt="" width="56" height="56" loading="lazy" class="home-band-avatar" onerror="this.onerror=null;this.src='img/icon-192.png'">`
      : `<div class="vocab-topic-icon">${esc(f.iconText)}</div>`;
    return `
      <div class="home-band-card ${vis.tier}">
        <span class="home-band-watermark" aria-hidden="true" lang="zh-Hant">${esc(vis.mark)}</span>
        <div class="flex items-start gap-3 relative z-10">
          <a href="#thu-muc/${encodeURIComponent(f.id)}" class="shrink-0 no-underline" tabindex="-1" aria-hidden="true">${thumbHTML}</a>
          <div class="min-w-0 flex-1 flex flex-col gap-1">
            ${f.isBand || pGrp ? `
              <div class="flex items-center justify-between gap-1.5 flex-wrap">
                ${f.isBand ? `<span class="home-band-tier-pill">${esc(f.id.replace("Novice ", "N"))}</span>` : `<span class="home-band-tier-pill">${esc(pGrp.shortLabel)}</span>`}
                ${f.isBand ? `<button type="button" class="shrink-0 min-h-[28px] home-band-status-pill border transition-colors ${f.isLearning ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-paper-muted text-on-surface-variant border-border-subtle hover:text-on-surface"}" data-toggle-band="${esc(f.id)}" aria-pressed="${f.isLearning ? "true" : "false"}" aria-label="${f.isLearning ? `Tạm dừng học ${esc(f.title)}` : `Bật học ${esc(f.title)}`}">${f.isLearning ? "Đang học" : "+ Bật"}</button>` : ""}
              </div>
            ` : ""}
            <a href="#thu-muc/${encodeURIComponent(f.id)}" class="no-underline"><h3 class="font-semibold home-band-title-link leading-snug m-0 text-base">${esc(f.title)}</h3></a>
            <p class="text-xs text-on-surface-variant line-clamp-2 m-0">${esc(f.sub)}</p>
          </div>
        </div>
        <div class="mt-auto relative z-10">
          ${isWeakFolder ? `
            <div class="flex justify-between text-xs mb-1"><span class="text-outline">Cần ôn lại</span><span class="font-code home-band-pct font-semibold">${fmt(f.total)} từ</span></div>
            <div class="w-full h-1.5 rounded-full bg-surface-container overflow-hidden"><div class="h-full rounded-full ${f.total ? "home-band-fill" : "bg-secondary"}" style="width:${f.total ? 100 : 0}%"></div></div>
          ` : `
            <div class="flex justify-between text-xs mb-1"><span class="text-outline">Đã học</span><span class="font-code text-on-surface font-semibold">${fmt(f.learned)} / ${fmt(f.total)} <span class="home-band-pct">(${f.pct}%)</span></span></div>
            <div class="w-full h-1.5 rounded-full bg-surface-container overflow-hidden"><div class="h-full rounded-full home-band-fill" style="width:${f.pct}%"></div></div>
          `}
        </div>
        <div class="flex items-center justify-between pt-2 border-t border-border-subtle/50 relative z-10">
          <a href="#thu-muc/${encodeURIComponent(f.id)}" class="text-xs text-primary hover:underline font-semibold no-underline">${f.id === "bo-thu" ? "Xem bộ thủ →" : "Xem từ →"}</a>
          ${isWeakFolder && f.total === 0
            ? `<span class="text-xs text-outline font-medium">Chưa có từ yếu</span>`
            : `<button type="button" class="min-h-[34px] px-3 py-1.5 rounded-lg bg-cinnabar-subtle text-primary border border-primary/20 text-label-sm font-semibold hover:bg-primary-container hover:text-on-primary transition-colors flex items-center gap-1" data-study-folder="${esc(f.id)}"><span class="material-symbols-outlined text-[16px]" aria-hidden="true">play_arrow</span><span>${isWeakFolder ? "Ôn ngay" : "Học"}</span></button>`}
        </div>
      </div>
    `;
  };

  // Thẻ thư mục mẹ (ảnh đại diện gấu trúc dễ thương + màu nhấn riêng đồng bộ Trang chủ)
  const renderParentCardHTML = (g) => {
    const targetHref = g.directId ? `#thu-muc/${encodeURIComponent(g.directId)}` : `#thu-muc/nhom/${encodeURIComponent(g.id)}`;
    const badgeLabel = g.directId ? `${fmt(g.total)} bộ thủ` : `${g.childCount} thư mục`;
    return `
      <div class="home-band-card ${g.tier}" data-parent-folder="${esc(g.id)}">
        <span class="home-band-watermark" aria-hidden="true" lang="zh-Hant">${esc(g.mark || g.iconText)}</span>
        <div class="flex items-start gap-3 relative z-10">
          <a href="${targetHref}" class="shrink-0 no-underline" tabindex="-1" aria-hidden="true">
            <img src="${g.img}" alt="" width="56" height="56" loading="lazy" class="home-band-avatar" onerror="this.onerror=null;this.src='img/icon-192.png'">
          </a>
          <div class="min-w-0 flex-1 flex flex-col gap-1">
            <div class="flex items-center justify-between gap-1.5 flex-wrap">
              <span class="home-band-tier-pill">${esc(badgeLabel)}</span>
            </div>
            <a href="${targetHref}" class="no-underline"><h3 class="font-semibold home-band-title-link leading-snug m-0 text-base">${esc(g.title)}</h3></a>
            <p class="text-xs text-on-surface-variant line-clamp-2 m-0">${esc(g.sub)}</p>
          </div>
        </div>
        <div class="mt-auto relative z-10">
          <div class="flex justify-between text-xs mb-1"><span class="text-outline">Đã học</span><span class="font-code text-on-surface font-semibold">${fmt(g.learned)} / ${fmt(g.total)} <span class="home-band-pct">(${g.pct}%)</span></span></div>
          <div class="w-full h-1.5 rounded-full bg-surface-container overflow-hidden"><div class="h-full rounded-full home-band-fill" style="width:${g.pct}%"></div></div>
        </div>
        <div class="flex items-center justify-between pt-2 border-t border-border-subtle/50 relative z-10">
          <a href="${targetHref}" class="text-xs text-primary hover:underline font-semibold no-underline">${g.directId ? "Xem bộ thủ →" : "Mở thư mục →"}</a>
          ${g.directId
            ? `<button type="button" class="min-h-[34px] px-3 py-1.5 rounded-lg bg-cinnabar-subtle text-primary border border-primary/20 text-label-sm font-semibold hover:bg-primary-container hover:text-on-primary transition-colors flex items-center gap-1" data-study-folder="${esc(g.directId)}"><span class="material-symbols-outlined text-[16px]" aria-hidden="true">play_arrow</span><span>Học</span></button>`
            : `<a href="${targetHref}" class="min-h-[34px] px-3 py-1.5 rounded-lg bg-cinnabar-subtle text-primary border border-primary/20 text-label-sm font-semibold hover:bg-primary-container hover:text-on-primary transition-colors flex items-center gap-1 no-underline"><span class="material-symbols-outlined text-[16px]" aria-hidden="true">folder_open</span><span>Mở (${g.childCount})</span></a>`}
        </div>
      </div>
    `;
  };

  // Chuẩn hóa tìm kiếm thư mục giữ nguyên chữ số (A1, B2, Novice 1, đợt 2, 15 từ...)
  const foldFolderQ = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[\s'’·\-]+/g, "");

  // Lưới thư mục (mặc định hiển thị 5 thư mục mẹ; mở nhóm hoặc gõ tìm kiếm hiển thị thư mục con)
  const renderFolderCards = () => {
    const rawQ = ($("#folderSearchInput")?.value || "").trim();
    const q = foldFolderQ(rawQ);
    const grid = $("#stitch-folders-grid");
    if (!grid) return;

    if (!currentGroupKey && !rawQ) {
      grid.innerHTML = parentGroups.map(renderParentCardHTML).join("");
    } else {
      const pool = currentParent ? currentParent.children : allFolderItems;
      const filtered = pool.filter((f) => {
        if (!rawQ) return true;
        if (!q) return false;
        const pg = parentById.get(f.cat);
        return foldFolderQ(f.title).includes(q)
          || foldFolderQ(f.sub).includes(q)
          || foldFolderQ(f.id).includes(q)
          || (pg && (foldFolderQ(pg.title).includes(q) || foldFolderQ(pg.shortLabel).includes(q)));
      });
      const showParentTag = !currentParent;
      grid.innerHTML = filtered.map((f) => renderChildCardHTML(f, showParentTag)).join("") || `
        <div class="col-span-full p-8 text-center text-sm text-outline bg-paper-card rounded-2xl border border-border-subtle flex flex-col items-center gap-3">
          <span>Không tìm thấy thư mục nào khớp${rawQ ? ` với "${esc(rawQ)}"` : ""}.</span>
          ${currentParent && rawQ ? `<a href="#thu-muc/nhom/all" class="px-3.5 py-1.5 rounded-lg bg-cinnabar-subtle text-primary border border-primary/20 text-xs font-semibold no-underline hover:bg-primary-container hover:text-on-primary transition-colors">Xem toàn bộ ${allFolderItems.length} thư mục →</a>` : ""}
        </div>`;
    }

    grid.querySelectorAll("[data-study-folder]").forEach((b) => { b.onclick = () => startStudyFolder(b.dataset.studyFolder); });
    grid.querySelectorAll("[data-toggle-band]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.preventDefault();
        const b = btn.dataset.toggleBand;
        if (!S.settings) S.settings = {};
        if (!S.settings.bands) S.settings.bands = {};
        S.settings.bands[b] = !S.settings.bands[b];
        const target = allFolderItems.find((x) => x.id === b);
        if (target) target.isLearning = !!S.settings.bands[b];
        await saveSettings();
        updateBadge();
        const tcEl = $("#tv-today-counts");
        if (tcEl) {
          const nc = todayCounts();
          tcEl.textContent = `${fmt(nc.total)} thẻ · ${fmt(nc.due)} ôn · ${fmt(nc.fresh)} mới`;
        }
        renderFolderCards();
      };
    });
  };

  renderQuickLookup();
  renderFolderCards();

  const qInput = $("#quick-search-input");
  let qTimer = 0;
  if (qInput) qInput.oninput = () => { clearTimeout(qTimer); qTimer = setTimeout(renderQuickLookup, 120); };
  const qClear = $("#btn-clear-quick-search");
  if (qClear) qClear.onclick = () => { if (qInput) { qInput.value = ""; qInput.focus(); renderQuickLookup(); } };
  const fSearch = $("#folderSearchInput");
  if (fSearch) {
    fSearch.oninput = renderFolderCards;
    fSearch.onsearch = renderFolderCards;
  }

  // Alt + D: đưa con trỏ vào ô Tra từ nhanh
  window.onkeydown = (e) => {
    if (!location.hash.startsWith("#thu-muc") && !location.hash.startsWith("#tu-vung")) return;
    if (e.altKey && (e.key === "d" || e.key === "D")) {
      e.preventDefault();
      const inp = $("#quick-search-input");
      if (inp) { inp.focus(); inp.select(); }
    }
  };
};

// =========================================================================
// 4. LỌC NHANH (QUICK TRIAGE ENGINE)
// =========================================================================
VIEWS["loc-nhanh"] = (id) => {
  const list = folderNotes(id).filter((n) => n.kind === "vocab" && !hasProgress(n));
  S.tri = { id, list, i: 0, hist: [], shown: false, counts: { known: 0, some: 0, unknown: 0 } };
  renderTri();
};

function renderTri() {
  const T = S.tri;
  if (!T) return;
  const n = T.list[T.i];
  const name = S.bands.includes(T.id) ? `TOCFL ${T.id}` : (T.id === "cua-toi" ? "Thư mục của tôi" : (T.id === "viet-tat" ? "Từ viết tắt" : (((S.topics || []).find((x) => x.id === T.id) || {}).vn || ((S.decks || []).find((d) => d.id === T.id) || {}).name || T.id)));
  const tally = `Đã thuộc ${T.counts.known} · Hơi nhớ ${T.counts.some} · Chưa biết ${T.counts.unknown}`;

  if (!n) {
    setView(`
      <div class="max-w-xl mx-auto px-margin-mobile md:px-margin py-space-2xl text-center flex flex-col items-center gap-4">
        <div class="w-16 h-16 rounded-2xl bg-jade-subtle text-secondary flex items-center justify-center shadow-sm">
          <span class="material-symbols-outlined text-[36px]">verified</span>
        </div>
        <h2 class="font-headline-lg text-2xl font-bold text-on-surface m-0">Hoàn tất lọc nhanh ${esc(name)}!</h2>
        <p class="font-body-md text-sm text-on-surface-variant m-0">${esc(tally)}.</p>
        <p class="text-xs text-outline max-w-md m-0">Từ "Đã thuộc" được xếp lịch ôn sau 21 ngày. Từ "Hơi nhớ" ôn sau 1 ngày. Từ "Chưa biết" sẽ đưa vào hàng đợi thẻ mới hôm nay.</p>
        <div class="flex flex-wrap items-center justify-center gap-3 mt-4">
          <button type="button" class="min-h-[42px] px-6 py-2.5 rounded-xl bg-secondary text-white font-semibold hover:bg-secondary/90 transition-colors shadow-sm text-sm" id="btnTriStartFolder">Học ngay thư mục</button>
          <a href="#thu-muc/${encodeURIComponent(T.id)}" class="min-h-[42px] inline-flex items-center px-5 py-2.5 rounded-xl bg-paper-muted text-on-surface font-semibold hover:bg-surface-container transition-colors text-sm no-underline">Về thư mục</a>
        </div>
      </div>
    `);
    const stBtn = $("#btnTriStartFolder");
    if (stBtn) stBtn.onclick = () => startStudyFolder(T.id);
    updateBadge();
    return;
  }

  const it = itemOf(n);
  const pct = Math.round((T.i / T.list.length) * 100);

  setView(`
    <div class="max-w-3xl mx-auto px-margin-mobile md:px-margin py-space-md md:py-space-lg flex flex-col gap-space-lg">
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-outline font-medium">
        <span>Lọc nhanh · ${esc(name)} · ${T.i + 1} / ${T.list.length}</span>
        <span>${esc(tally)}</span>
      </div>
      <div class="w-full h-2 rounded-full bg-surface-container overflow-hidden">
        <div class="h-full bg-primary rounded-full transition-all duration-300" style="width:${pct}%;"></div>
      </div>

      <div class="bg-paper-card rounded-2xl p-space-md sm:p-space-lg md:p-space-xl border border-border-subtle shadow-sm flex flex-col items-center text-center gap-space-md">
        <div class="font-headline-lg text-5xl sm:text-6xl md:text-7xl font-serif font-bold text-on-surface my-space-sm select-all break-words max-w-full">
          ${esc(n.basic ? n.display : it.w)}
        </div>

        ${T.shown ? `
          <div class="flex flex-col items-center gap-2 pt-space-sm border-t border-border-subtle w-full max-w-md">
            <div class="font-code text-xl text-tertiary font-bold">${esc(it.py)}</div>
            ${it.hv ? `<div class="text-xs text-outline">Hán Việt: <strong class="text-on-surface">${esc(it.hv)}</strong></div>` : ""}
            <div class="text-base font-semibold text-on-surface">${esc(it.vn || it.en || "")}</div>
          </div>
        ` : `
          <button type="button" class="min-h-[44px] px-6 py-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface font-semibold text-sm transition-colors" id="btnTriReveal">
            Xem đáp án (Phím cách)
          </button>
        `}

        <div class="grid grid-cols-3 gap-space-sm w-full max-w-md mt-space-md">
          <button type="button" class="min-h-[56px] py-3 px-2 rounded-xl bg-jade-subtle text-secondary font-bold text-xs hover:bg-secondary/15 transition-all border border-secondary/25 shadow-sm" id="btnTri1">
            <div>1. Đã thuộc</div>
            <div class="text-[10px] font-normal opacity-80 mt-0.5">Ôn sau 21 ngày</div>
          </button>
          <button type="button" class="min-h-[56px] py-3 px-2 rounded-xl bg-amber-subtle text-tertiary font-bold text-xs hover:bg-tertiary/15 transition-all border border-tertiary/25 shadow-sm" id="btnTri2">
            <div>2. Hơi nhớ</div>
            <div class="text-[10px] font-normal opacity-80 mt-0.5">Ôn sau 1 ngày</div>
          </button>
          <button type="button" class="min-h-[56px] py-3 px-2 rounded-xl bg-cinnabar-subtle text-primary font-bold text-xs hover:bg-primary/15 transition-all border border-primary/25 shadow-sm" id="btnTri3">
            <div>3. Chưa biết</div>
            <div class="text-[10px] font-normal opacity-80 mt-0.5">Học như thẻ mới</div>
          </button>
        </div>

        <div class="flex items-center justify-between w-full max-w-md pt-2 text-xs text-outline">
          <button type="button" class="hover:underline disabled:opacity-40" id="btnTriUndo" ${T.hist.length ? "" : "disabled"}>↺ Hoàn tác (Z)</button>
          <a href="#thu-muc/${encodeURIComponent(T.id)}" class="hover:underline">Dừng lọc</a>
        </div>
      </div>
    </div>
  `);

  const rv = $("#btnTriReveal");
  if (rv) rv.onclick = () => { T.shown = true; renderTri(); };
  $("#btnTri1").onclick = () => triage("known");
  $("#btnTri2").onclick = () => triage("some");
  $("#btnTri3").onclick = () => triage("unknown");
  const un = $("#btnTriUndo");
  if (un) un.onclick = triUndo;
}

let _triBusy = false;
async function triage(action) {
  if (_triBusy) return;
  const T = S.tri;
  if (!T || !T.list[T.i]) return;
  _triBusy = true;
  try {
    const n = T.list[T.i];
    const lvl = action === "known" ? 4 : (action === "some" ? 2 : 0);
    await applyWordLevel(n, lvl);
    T.counts[action]++;
    T.hist.push({ n, action, lvl });
    T.i++;
    T.shown = false;
    renderTri();
  } finally {
    _triBusy = false;
  }
}

async function triUndo() {
  const T = S.tri;
  if (!T || !T.hist.length) return;
  const last = T.hist.pop();
  T.i--;
  T.counts[last.action]--;
  await applyWordLevel(last.n, 0);
  T.shown = false;
  renderTri();
}

document.addEventListener("keydown", (e) => {
  if (!location.hash.startsWith("#loc-nhanh") || !S.tri || ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) return;
  const k = (e.key || "").toLowerCase();
  if (e.code === "Space" || k === " " || e.key === "Spacebar" || e.keyCode === 32) {
    e.preventDefault();
    S.tri.shown = true;
    renderTri();
  } else if (k === "1") {
    triage("known");
  } else if (k === "2") {
    triage("some");
  } else if (k === "3") {
    triage("unknown");
  } else if (k === "z") {
    triUndo();
  }
});

// =========================================================================
// 10. HỌC NGỮ PHÁP PHỒN THỂ (Stitch Master Design: Modern Oriental Scholarly)
// =========================================================================

const GRAMMAR_MASTER_LIST = [
  {
    id: "ba",
    name: "Cấu trúc chữ BẢ (把字句)",
    zh: "把",
    formula: "S + 把 + Tân ngữ + Động từ + Thành phần khác",
    band: "TOCFL B1",
    levelGroup: "B1",
    freq: "Rất cao (★★★★★)",
    summary: "Biểu thị sự xử lý hoặc làm thay đổi trạng thái, vị trí của một đối tượng xác định.",
    cond1: { title: "Điều kiện 1: Tân ngữ xác định", desc: "Tân ngữ sau chữ 把 phải là người hoặc vật cụ thể đã được cả người nói và người nghe biết rõ (sử dụng 這, 那, 我的,...)." },
    cond2: { title: "Điều kiện 2: Làm thay đổi trạng thái", desc: "Động từ chính bắt buộc mang ý nghĩa xử lý, tác động và kéo theo bổ ngữ kết quả, bổ ngữ xu hướng, hoặc trợ từ 了." },
    wrong: {
      zh: "我把一本書看了。",
      py: "Wǒ bǎ yī běn shū kàn le.",
      reason: 'Lỗi sai điển hình: "一本書" là tân ngữ phiếm chỉ, không xác định, vi phạm quy tắc dùng câu chữ BẢ.'
    },
    correct: {
      zh: "我把那本書看完了。",
      py: "Wǒ bǎ nà běn shū kàn wán le.",
      reason: 'Cách nói chuẩn xác Đài Loan: "那本書" đã xác định rõ ràng, và động từ có bổ ngữ kết quả "完" chỉ trạng thái hoàn tất.'
    },
    examples: [
      {
        zh: "請把這份企劃案交給經理。",
        py: "Qǐng bǎ zhè fèn qǐhuà'àn jiāo gěi jīnglǐ.",
        vn: "Xin hãy giao bản kế hoạch này cho giám đốc.",
        en: "Please hand over this proposal to the manager.",
        tag: "Văn phòng / Công sở",
        tagColor: "cinnabar-subtle",
        tagText: "text-primary"
      },
      {
        zh: "他把昨天買的悠遊卡弄丟了。",
        py: "Tā bǎ zuótiān mǎi de yōuyóukǎ nòngdiū le.",
        vn: "Anh ấy đã làm mất chiếc thẻ EasyCard mua hôm qua.",
        en: "He lost the EasyCard he bought yesterday.",
        tag: "Giao thông Đài Loan",
        tagColor: "jade-subtle",
        tagText: "text-secondary"
      },
      {
        zh: "我已經把機票訂好了。",
        py: "Wǒ yǐjīng bǎ jīpiào dìng hǎo le.",
        vn: "Tôi đã đặt xong vé máy bay rồi.",
        en: "I have already booked the flight tickets.",
        tag: "Du lịch & Đi lại",
        tagColor: "amber-subtle",
        tagText: "text-tertiary"
      }
    ],
    quiz: {
      q: "請你______那杯珍珠奶茶喝完，我們要出門了。",
      opts: [
        { key: "ba", label: "把 (bǎ)", correct: true, explain: '<strong>Chính xác! (正確)</strong> Câu dùng cấu trúc chữ BẢ để yêu cầu người nghe xử lý và uống hết ly trà sữa xác định ("那杯珍珠奶茶喝完").' },
        { key: "bei", label: "被 (bèi)", correct: false, explain: '<strong>Chưa chính xác! (再試試)</strong> Ly trà sữa là đối tượng được người nghe chủ động uống hết, phải dùng chữ <strong>把</strong> thay vì thể bị động <strong>被</strong>.' },
        { key: "rang", label: "讓 (ràng)", correct: false, explain: '<strong>Chưa chính xác! (再試試)</strong> "讓" biểu thị nhượng bộ hoặc sai khiến/cho phép, không dùng để xử lý tân ngữ cụ thể trong ngữ cảnh này.' }
      ]
    }
  },
  {
    id: "bei",
    name: "Cấu trúc BỊ ĐỘNG: 被 / 叫 / 讓 (被字句)",
    zh: "被",
    formula: "S + 被/叫/讓 + Tác nhân + Động từ + Thành phần khác",
    band: "TOCFL B1",
    levelGroup: "B1",
    freq: "Rất cao (★★★★☆)",
    summary: "Biểu thị chủ ngữ tiếp nhận tác động từ người khác, thường mang sắc thái tiêu cực hoặc bất như ý trong giao tiếp thường nhật.",
    cond1: { title: "Điều kiện 1: Tác nhân gây ra", desc: "Có thể có hoặc lược bỏ tác nhân sau 被 (nhưng 叫 và 讓 bắt buộc phải có tác nhân đi kèm)." },
    cond2: { title: "Điều kiện 2: Trọng tâm kết quả", desc: "Động từ thường đi kèm bổ ngữ kết quả, chỉ sự việc đã xảy ra ngoài ý muốn của chủ ngữ." },
    wrong: {
      zh: "他的手機被偷。",
      py: "Tā de shǒujī bèi tōu.",
      reason: "Lỗi: Động từ đơn độc đứng cuối câu không có bổ ngữ hay trợ từ 了 biểu thị kết quả."
    },
    correct: {
      zh: "他的手機被小偷偷走了。",
      py: "Tā de shǒujī bèi xiǎotōu tōu zǒu le.",
      reason: 'Đúng: Có tác nhân "小偷" và bổ ngữ xu hướng "走" kèm trợ từ "了".'
    },
    examples: [
      {
        zh: "我的錢包被偷走了。",
        py: "Wǒ de qiánbāo bèi tōu zǒu le.",
        vn: "Ví tiền của tôi bị trộm mất rồi.",
        en: "My wallet was stolen.",
        tag: "Đời sống",
        tagColor: "cinnabar-subtle",
        tagText: "text-primary"
      },
      {
        zh: "那本書讓弟弟弄髒了。",
        py: "Nà běn shū ràng dìdi nòng zāng le.",
        vn: "Quyển sách đó bị em trai làm bẩn rồi.",
        en: "That book was soiled by my younger brother.",
        tag: "Gia đình",
        tagColor: "amber-subtle",
        tagText: "text-tertiary"
      }
    ],
    quiz: {
      q: "他的自行車昨晚______人偷走了。",
      opts: [
        { key: "bei", label: "被 (bèi)", correct: true, explain: '<strong>Chính xác!</strong> Câu bị động biểu thị sự việc bất như ý, có tác nhân "人" và kết quả "偷走了".' },
        { key: "ba", label: "把 (bǎ)", correct: false, explain: "<strong>Chưa chính xác!</strong> Xe đạp là vật chịu tác động bị trộm chứ không phải chủ thể chủ động trộm." }
      ]
    }
  },
  {
    id: "yuelaiyue",
    name: "Phó từ tăng tiến: 越來越 & 越...越...",
    zh: "越",
    formula: "越來越 + Tính từ / Động từ tâm lý",
    band: "TOCFL A2",
    levelGroup: "A1/A2",
    freq: "Xuất hiện liên tục (★★★★★)",
    summary: "Mô tả mức độ của sự vật, cảm xúc biến chuyển ngày càng sâu sắc theo thời gian.",
    cond1: { title: "Quy tắc 1: Không dùng kèm 很 / 非常", desc: "Sau 越來越 tuyệt đối không thêm phó từ chỉ mức độ như 很, 非常, 太." },
    cond2: { title: "Quy tắc 2: Biến thể 越 A 越 B", desc: "Càng A thì càng B (ví dụ: 越吃越胖, 越學越有趣)." },
    wrong: {
      zh: "台北的天氣越來越很熱。",
      py: "Táiběi de tiānqì yuèláiyuè hěn rè.",
      reason: 'Sai vì sau 越來越 lại dùng thêm phó từ chỉ mức độ "很".'
    },
    correct: {
      zh: "台北的天氣越來越熱了。",
      py: "Táiběi de tiānqì yuèláiyuè rè le.",
      reason: 'Đúng: Bỏ "很", có thể thêm "了" ở cuối để biểu thị sự thay đổi theo thời gian.'
    },
    examples: [
      {
        zh: "嬰兒奶粉越來越貴了。",
        py: "Yīng'ér nǎifěn yuèláiyuè guì le.",
        vn: "Sữa bột trẻ em ngày càng đắt.",
        en: "Baby formula is getting more and more expensive.",
        tag: "Đời sống",
        tagColor: "jade-subtle",
        tagText: "text-secondary"
      },
      {
        zh: "我的中文越來越好了。",
        py: "Wǒ de Zhōngwén yuèláiyuè hǎo le.",
        vn: "Tiếng Trung của tôi ngày càng tốt.",
        en: "My Chinese is getting better and better.",
        tag: "Học tập",
        tagColor: "cinnabar-subtle",
        tagText: "text-primary"
      }
    ],
    quiz: {
      q: "自從搬到台灣以後，他的中文______流利了。",
      opts: [
        { key: "yuelaiyue", label: "越來越 (yuèláiyuè)", correct: true, explain: '<strong>Chính xác!</strong> Biểu thị tiếng Trung ngày càng lưu loát theo thời gian sinh sống tại Đài Loan.' },
        { key: "hen", label: "很 (hěn)", correct: false, explain: '<strong>Chưa chính xác!</strong> "很" không biểu thị quá trình biến chuyển tăng tiến kèm "了".' }
      ]
    }
  },
  {
    id: "bushima",
    name: "Cấu trúc phản vấn: 不是...嗎？",
    zh: "嗎",
    formula: "S + 不是 + Vị ngữ + 嗎？",
    band: "Khẩu ngữ Đài Bắc",
    levelGroup: "Khẩu ngữ",
    freq: "Khẩu ngữ hàng ngày (★★★★☆)",
    summary: 'Dùng để nhắc nhở đối phương hoặc khẳng định lại điều hiển nhiên: "Chẳng phải là... hay sao?".',
    cond1: { title: "Sắc thái khẩu ngữ", desc: "Thường dùng khi ngạc nhiên, nhắc nhở hoặc nhấn mạnh một thực tế mà đối phương lẽ ra phải biết." },
    cond2: { title: "Ngữ điệu", desc: "Lên giọng ở cuối câu, có thể dùng 不 cũng mang nghĩa tương tự trong khẩu ngữ." },
    wrong: {
      zh: "你沒有明天要考試嗎？為什麼不看書？",
      py: "Nǐ méiyǒu míngtiān yào kǎoshì ma? Wèishénme bù kànshū?",
      reason: 'Sai vì dùng "沒有...嗎" để hỏi phản vấn khẳng định. Phải dùng "不是...嗎" (chẳng phải... sao).'
    },
    correct: {
      zh: "你不是明天要考試嗎？",
      py: "Nǐ bú shì míngtiān yào kǎoshì ma?",
      reason: "Đúng chuẩn khẩu ngữ: Chẳng phải ngày mai bạn có bài thi sao?"
    },
    examples: [
      {
        zh: "你不是說今天不加班嗎？",
        py: "Nǐ bú shì shuō jīntiān bù jiābān ma?",
        vn: "Chẳng phải bạn bảo hôm nay không tăng ca sao?",
        en: "Didn't you say you wouldn't work overtime today?",
        tag: "Văn phòng",
        tagColor: "cinnabar-subtle",
        tagText: "text-primary"
      }
    ],
    quiz: {
      q: "你______跟我說過那家餐廳很好吃嗎？",
      opts: [
        { key: "bushi", label: "不是 (bú shì)", correct: true, explain: "<strong>Chính xác!</strong> Cấu trúc phản vấn 不是...嗎 dùng để khẳng định lại điều người kia đã nói." },
        { key: "meiyou", label: "沒有 (méiyǒu)", correct: false, explain: '<strong>Chưa chính xác!</strong> Không dùng "沒有...嗎" cho câu hỏi phản vấn khẳng định.' }
      ]
    }
  },
  {
    id: "yaoshi",
    name: "Liên từ giả định: 要是...就...",
    zh: "要是",
    formula: "要是 + Mệnh đề điều kiện + 就 + Kết quả",
    band: "TOCFL B1",
    levelGroup: "B1",
    freq: "Tần suất cao (★★★★☆)",
    summary: 'Tương đương "Nếu như... thì...", mang tính khẩu ngữ thân mật hơn "如果" trong giao tiếp của người Đài Loan.',
    cond1: { title: "Tính khẩu ngữ", desc: "Người Đài Loan rất chuộng dùng 要是 trong hội thoại thân mật hơn là 如果." },
    cond2: { title: "Cặp liên từ", desc: "Vế sau thường có 就 hoặc 那(麼) kết nối." },
    wrong: {
      zh: "要是明天放颱風假，但是在家看電影。",
      py: "Yàoshi míngtiān fàng táifēng jià, dànshì zài jiā kàn diànyǐng.",
      reason: 'Sai vì vế sau dùng "但是" (nhưng) thay vì liên từ chỉ kết quả "就".'
    },
    correct: {
      zh: "要是明天放颱風假，我們就在家看電影。",
      py: "Yàoshi míngtiān fàng táifēng jià, wǒmen jiù zài jiā kàn diànyǐng.",
      reason: "Đúng chuẩn: Vế giả định 要是 đi kèm vế hệ quả 就."
    },
    examples: [
      {
        zh: "要是你有空，就來我家玩吧。",
        py: "Yàoshi nǐ yǒu kòng, jiù lái wǒ jiā wán ba.",
        vn: "Nếu bạn rảnh thì đến nhà tôi chơi nhé.",
        en: "If you have time, come over to my place.",
        tag: "Hẹn hò / Đời sống",
        tagColor: "jade-subtle",
        tagText: "text-secondary"
      }
    ],
    quiz: {
      q: "要是下大雨，我們______不去了。",
      opts: [
        { key: "jiu", label: "就 (jiù)", correct: true, explain: "<strong>Chính xác!</strong> Cặp liên từ 要是...就... biểu thị giả định và kết quả." },
        { key: "ye", label: "也 (yě)", correct: false, explain: '<strong>Chưa chính xác!</strong> 也 mang nghĩa "cũng", không phải cặp chuẩn với 要是.' }
      ]
    }
  },
  {
    id: "zhan_de",
    name: "Tỷ lệ: A 占 B 的 ___",
    zh: "占",
    formula: "A + 占(了) + B + 的 + 幾分之幾 / 幾成 / 百分之幾 / 幾趴",
    band: "TOCFL B1",
    levelGroup: "B1",
    freq: "TOCFL đọc hiểu (★★★★☆)",
    summary: "Biểu thị tỷ lệ phần trăm hoặc phân số chiếm trong một tổng thể.",
    cond1: { title: "Cách đọc phân số & phần trăm", desc: "Đọc mẫu trước tử sau: 1/4 = 四分之一; 20% = 兩成 (一成 = 10%); 25趴 (khẩu ngữ Đài Loan từ percent)." },
    cond2: { title: "Phân biệt với 比", desc: "比 dùng để so sánh hơn kém; 占 dùng để nói phần trong tổng thể." },
    wrong: {
      zh: "去日本玩的人比台灣出國玩的人的三分之二。",
      py: "Qù Rìběn wán de rén bǐ Táiwān chūguó wán de rén de sān fēn zhī èr.",
      reason: 'Sai vì dùng "比" để nói tỷ lệ phần trăm thay vì dùng "占".'
    },
    correct: {
      zh: "去日本玩的人占台灣出國玩的人的三分之二。",
      py: "Qù Rìběn wán de rén zhàn Táiwān chūguó wán de rén de sān fēn zhī èr.",
      reason: "Đúng: Dùng 占 ... 的 để nói tỷ lệ cấu thành trong một tổng thể."
    },
    examples: [
      {
        zh: "女性員工占全公司的四成。",
        py: "Nǚxìng yuángōng zhàn quán gōngsī de sì chéng.",
        vn: "Nhân viên nữ chiếm 40% toàn công ty.",
        en: "Female employees account for 40% of the entire company.",
        tag: "Công sở",
        tagColor: "cinnabar-subtle",
        tagText: "text-primary"
      },
      {
        zh: "房租占了我薪水的三十趴。",
        py: "Fángzū zhàn le wǒ xīnshuǐ de sānshí pā.",
        vn: "Tiền nhà chiếm 30% lương của tôi.",
        en: "Rent accounts for 30% of my salary.",
        tag: "Khẩu ngữ Đài Loan",
        tagColor: "jade-subtle",
        tagText: "text-secondary"
      }
    ],
    quiz: {
      q: "女性員工______全公司______四成。",
      opts: [
        { key: "zhan_de", label: "占 … 的", correct: true, explain: "<strong>Chính xác!</strong> A 占 B 的 [tỷ lệ] là cấu trúc chuẩn để nói tỷ lệ trong toàn thể." },
        { key: "bi_de", label: "比 … 的", correct: false, explain: "<strong>Chưa chính xác!</strong> 比 chỉ dùng để so sánh tính chất giữa hai đối tượng, không nói tỷ lệ phần trăm." }
      ]
    }
  },
  {
    id: "yuqi_buru",
    name: "Lựa chọn: 與其 A，不如 B",
    zh: "與其",
    formula: "與其 + A，(還)不如 + B",
    band: "TOCFL B2",
    levelGroup: "B2",
    freq: "TOCFL Đọc & Viết (★★★★★)",
    summary: "Thay vì A, chi bằng B (Người nói chọn B và gạt bỏ A, đánh giá B tốt hơn hoặc hợp lý hơn).",
    cond1: { title: "So sánh với 寧可 A 也不 B", desc: "寧可 A 也不 B: chọn A, gạt B. 與其 A 不如 B: gạt A, chọn B. Thứ tự lựa chọn ngược nhau!" },
    cond2: { title: "Vế sau", desc: "Vế sau luôn là 不如 (bùrú) hoặc 還不如 (không dùng 還是 hay 但是)." },
    wrong: {
      zh: "與其花錢坐計程車，還是坐捷運。",
      py: "Yǔqí huā qián zuò jìchéngchē, háishì zuò jiéyùn.",
      reason: 'Sai vì sau 與其 phải đi kèm cặp với "不如", không dùng "還是".'
    },
    correct: {
      zh: "與其花錢坐計程車，不如坐捷運。",
      py: "Yǔqí huā qián zuò jìchéngchē, bùrú zuò jiéyùn.",
      reason: "Đúng chuẩn: Thay vì tốn tiền đi taxi, chi bằng đi MRT (捷運)."
    },
    examples: [
      {
        zh: "與其在家睡覺，不如出去走走。",
        py: "Yǔqí zài jiā shuìjiào, bùrú chūqù zǒuzou.",
        vn: "Thay vì ở nhà ngủ, chi bằng ra ngoài đi dạo.",
        en: "Rather than sleeping at home, better to go out for a walk.",
        tag: "Đời sống",
        tagColor: "jade-subtle",
        tagText: "text-secondary"
      },
      {
        zh: "與其等公司加薪，不如自己學新技能。",
        py: "Yǔqí děng gōngsī jiāxīn, bùrú zìjǐ xué xīn jìnéng.",
        vn: "Thay vì chờ công ty tăng lương, chi bằng tự học kỹ năng mới.",
        en: "Rather than waiting for a raise, better to learn new skills yourself.",
        tag: "Sự nghiệp",
        tagColor: "amber-subtle",
        tagText: "text-tertiary"
      }
    ],
    quiz: {
      q: "______花錢坐計程車，______坐捷運。",
      opts: [
        { key: "yuqi", label: "與其 … 不如", correct: true, explain: '<strong>Chính xác!</strong> "與其 A，不如 B" nghĩa là thay vì A, chi bằng B.' },
        { key: "ningke", label: "寧可 … 也不", correct: false, explain: "<strong>Chưa chính xác!</strong> Nếu dùng 寧可 thì phải là điều mình chọn trước, ở đây MRT mới là điều được chọn." }
      ]
    }
  },
  {
    id: "raner",
    name: "Liên từ chuyển ngoặt: 然而 (tuy nhiên)",
    zh: "然而",
    formula: "Mệnh đề 1，然而 + Mệnh đề 2",
    band: "TOCFL B2",
    levelGroup: "B2",
    freq: "TOCFL Đọc hiểu (★★★★★)",
    summary: "Tuy nhiên, nhưng mà. Văn viết trang trọng, dùng để chuyển ngoặt ý ngược lại với vế trước.",
    cond1: { title: "Văn phong viết trang trọng", desc: "Nhưng (但是/可是) dùng cả nói lẫn viết; 然而 hầu như chỉ xuất hiện trong văn viết, báo chí, đề thi." },
    cond2: { title: "Vị trí", desc: "Luôn đứng đầu vế câu thứ hai để biểu thị sự chuyển ngoặt." },
    wrong: {
      zh: "這個計畫很好，然而。",
      py: "Zhège jìhuà hěn hǎo, rán'ér.",
      reason: "然而 không thể đứng một mình cuối câu."
    },
    correct: {
      zh: "這個計畫很好，然而成本太高。",
      py: "Zhège jìhuà hěn hǎo, rán'ér chéngběn tài gāo.",
      reason: "Kế hoạch này rất tốt, tuy nhiên chi phí quá cao."
    },
    examples: [
      {
        zh: "大家都以為他會成功，然而他失敗了。",
        py: "Dàjiā dōu yǐwéi tā huì chénggōng, rán'ér tā shībài le.",
        vn: "Ai cũng tưởng anh ấy sẽ thành công, nhưng anh ấy đã thất bại.",
        en: "Everyone thought he would succeed, yet he failed.",
        tag: "Đời sống",
        tagColor: "cinnabar-subtle",
        tagText: "text-primary"
      },
      {
        zh: "電動車越來越多，然而充電站還不夠。",
        py: "Diàndòngchē yuèláiyuè duō, rán'ér chōngdiànzhàn hái bú gòu.",
        vn: "Xe điện ngày càng nhiều, tuy nhiên trạm sạc vẫn chưa đủ.",
        en: "Electric cars are increasing, however charging stations are still insufficient.",
        tag: "Xã hội",
        tagColor: "jade-subtle",
        tagText: "text-secondary"
      }
    ],
    quiz: {
      q: "這個計畫很好，______成本太高。",
      opts: [
        { key: "raner", label: "然而 (rán'ér)", correct: true, explain: '<strong>Chính xác!</strong> "然而" là liên từ chỉ sự tương phản trang trọng trong đề thi TOCFL.' },
        { key: "suoyi", label: "所以 (suǒyǐ)", correct: false, explain: '<strong>Chưa chính xác!</strong> "所以" biểu thị quan hệ nguyên nhân - kết quả, không biểu thị sự chuyển ngoặt tương phản.' }
      ]
    }
  }
];

// Global Active State for Grammar View
window.ACTIVE_GRAMMAR_ID = window.ACTIVE_GRAMMAR_ID || "ba";
window.ACTIVE_GRAMMAR_FILTER = window.ACTIVE_GRAMMAR_FILTER || "all";
window.GRAMMAR_BOOKMARKS = window.GRAMMAR_BOOKMARKS || new Set();

function loadCustomGrammarNotes() {
  try {
    const raw = localStorage.getItem("custom_grammar_notes");
    if (!raw) return;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return;
    const existing = new Set(GRAMMAR_MASTER_LIST.map(g => g.id));
    for (const item of arr) {
      if (item && item.id && !existing.has(item.id)) {
        GRAMMAR_MASTER_LIST.push(item);
        existing.add(item.id);
      }
    }
  } catch (e) {}
}

function saveCustomGrammarNotes() {
  try {
    const customs = GRAMMAR_MASTER_LIST.filter(g => String(g.id || "").startsWith("custom_"));
    localStorage.setItem("custom_grammar_notes", JSON.stringify(customs));
  } catch (e) {}
}

// Grammar Band Groups (synchronized with Trang chủ & Từ vựng tier themes + cute panda avatars)
const GRAMMAR_GROUPS = [
  { slug: "a",        key: "A1/A2",    shortLabel: "Band A",   title: "Band A · Sơ cấp (A1–A2)",        sub: "Thời thái (了, 過, 著), so sánh và cấu trúc nền tảng giao tiếp hàng ngày.", tier: "tier-a",        img: "img/home-band-a.jpg",  mark: "基" },
  { slug: "b1",       key: "B1",       shortLabel: "Band B1",  title: "Band B · Trung cấp (B1)",        sub: "Câu chữ 把/被, bổ ngữ xu hướng, điều kiện và cấu trúc câu phức.",           tier: "tier-b",        img: "img/home-band-b.jpg",  mark: "進" },
  { slug: "b2",       key: "B2",       shortLabel: "Band B2",  title: "Band B · Cao cấp (B2)",          sub: "Liên từ chuyển ngoặt (然而, 與其…不如), văn viết học thuật và đề thi B2.",  tier: "tier-indigo",   img: "img/vocab-class.jpg",  mark: "高" },
  { slug: "c",        key: "C",        shortLabel: "Band C",   title: "Band C · Lưu loát (C1–C2)",      sub: "Cấu trúc trang trọng, thành ngữ ngữ pháp và sắc thái biểu đạt nâng cao.",   tier: "tier-c",        img: "img/home-band-c.jpg",  mark: "流" },
  { slug: "khau-ngu", key: "Khẩu ngữ", shortLabel: "Khẩu ngữ", title: "Khẩu ngữ Đài Loan & Ghi chú",    sub: "Cách nói tự nhiên của người Đài Loan và các mẫu câu ghi chú riêng của bạn.", tier: "tier-personal", img: "img/home-personal.jpg", mark: "臺" }
];
const GRAMMAR_GROUP_BY_KEY = new Map(GRAMMAR_GROUPS.map((g) => [g.key, g]));
const GRAMMAR_GROUP_BY_SLUG = new Map(GRAMMAR_GROUPS.map((g) => [g.slug, g]));
function grammarGroupMeta(levelGroup) {
  return GRAMMAR_GROUP_BY_KEY.get(levelGroup) || GRAMMAR_GROUPS[0];
}
function foldGramQ(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[\s'’·\-…./／+~]+/g, "");
}
function gramZhChip(g) {
  const raw = String((g && g.zh) || "").trim();
  if (raw) {
    const seg = raw
      .split(/\s*(?:\/|／|\.{2,}|…|\+|~|\s)\s*/)
      .map((s) => s.replace(/^[()（）\[\]「」『』,，、:：\-–—]+|[()（）\[\]「」『』,，、:：\-–—]+$/g, ""))
      .find(Boolean);
    if (seg) {
      const chars = Array.from(seg);
      return chars.length > 3 ? chars.slice(0, 2).join("") : seg;
    }
  }
  const fallback = Array.from(String((g && g.name) || "").trim()).slice(0, 2).join("");
  return fallback || "語";
}
function formatShortDate(ts) {
  const n = Number(ts);
  if (!n || !isFinite(n) || n < 1000000000) return "";
  try {
    const dt = new Date(n);
    if (Number.isNaN(dt.getTime())) return "";
    const dd = String(dt.getDate()).padStart(2, "0");
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    return `${dd}/${mm}`;
  } catch (e) { return ""; }
}
function isPlainObj(x) {
  return Boolean(x && typeof x === "object" && !Array.isArray(x));
}
function getGrammarDoneMap() {
  if (!isPlainObj(S.settings)) S.settings = {};
  if (!isPlainObj(S.settings.grammarDone)) S.settings.grammarDone = {};
  return S.settings.grammarDone;
}
function getGrammarDoneRemovedMap() {
  if (!isPlainObj(S.settings)) S.settings = {};
  if (!isPlainObj(S.settings.grammarDoneRemoved)) S.settings.grammarDoneRemoved = {};
  return S.settings.grammarDoneRemoved;
}
function isGrammarDone(id) {
  return Boolean(getGrammarDoneMap()[id]);
}
function activeGrammarDoneCount(list = null) {
  const map = getGrammarDoneMap();
  if (list) return list.filter((g) => Boolean(map[g.id])).length;
  if (window._grammarDataLoaded) {
    return GRAMMAR_MASTER_LIST.filter((g) => Boolean(map[g.id])).length;
  }
  return Object.keys(map).filter((k) => Boolean(map[k])).length;
}
function activeGrammarBookmarkCount() {
  if (window._grammarDataLoaded) {
    return GRAMMAR_MASTER_LIST.filter((g) => window.GRAMMAR_BOOKMARKS.has(g.id)).length;
  }
  return (window.GRAMMAR_BOOKMARKS || new Set()).size;
}

// Helpers
window.checkPractice = function(choice, btnEl) {
  const resultDiv = document.getElementById("practice-result");
  if (!resultDiv) return;
  const current = GRAMMAR_MASTER_LIST.find(g => g.id === window.ACTIVE_GRAMMAR_ID) || GRAMMAR_MASTER_LIST[0];
  if (!current || !current.quiz || !Array.isArray(current.quiz.opts)) return;
  const opt = current.quiz.opts.find(o => o.key === choice) || current.quiz.opts[0];

  document.querySelectorAll(".gram-quiz-opt").forEach((b) => {
    b.classList.remove("is-correct", "is-wrong");
    b.setAttribute("aria-pressed", "false");
  });
  if (btnEl) {
    btnEl.classList.add(opt.correct ? "is-correct" : "is-wrong");
    btnEl.setAttribute("aria-pressed", "true");
  }

  if (opt.correct) {
    resultDiv.className = "mt-3 p-3 rounded-xl font-body-sm text-sm bg-jade-subtle text-secondary block border border-secondary/30 shadow-sm";
    const quickDoneHtml = !isGrammarDone(current.id)
      ? `<div class="mt-2.5 pt-2 border-t border-secondary/20 flex items-center justify-between gap-2 flex-wrap"><span class="text-xs text-on-surface-variant">Bạn đã nắm vững mẫu câu này chưa?</span><button type="button" class="min-h-[36px] px-3 py-1 rounded-lg bg-secondary hover:bg-secondary/90 text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors" data-gram-done-quick="${esc(current.id)}"><span class="material-symbols-outlined text-[15px]" aria-hidden="true">task_alt</span><span>Đánh dấu đã hoàn thành</span></button></div>`
      : "";
    resultDiv.innerHTML = `<div>${opt.explain}</div>${quickDoneHtml}`;
    const qBtn = resultDiv.querySelector("[data-gram-done-quick]");
    if (qBtn) {
      qBtn.onclick = () => {
        if (!isGrammarDone(current.id)) toggleGrammarDone(current.id);
        qBtn.parentElement?.remove();
      };
    }
    if (typeof playChime === "function") playChime(true);
  } else {
    resultDiv.className = "mt-3 p-3 rounded-xl font-body-sm text-sm bg-cinnabar-subtle text-primary block border border-primary/30 shadow-sm";
    resultDiv.innerHTML = opt.explain;
    if (typeof playChime === "function") playChime(false);
  }
};

window.selectGrammarSpotlight = function(id) {
  window.ACTIVE_GRAMMAR_ID = id;
  const h = "#ngu-phap/" + encodeURIComponent(id);
  if (location.hash !== h) { location.hash = h; return; }
  const el = document.getElementById("grammar-spotlight-container");
  if (el) {
    const item = GRAMMAR_MASTER_LIST.find(g => g.id === id) || GRAMMAR_MASTER_LIST[0];
    el.innerHTML = renderSpotlightContent(item);
    bindSpotlightEvents(el, item);
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  updateGrammarGrid();
};

window.filterGrammarTab = function(slugOrKey) {
  const grp = GRAMMAR_GROUP_BY_SLUG.get(slugOrKey) || GRAMMAR_GROUP_BY_KEY.get(slugOrKey);
  if (slugOrKey === "root" || !slugOrKey) { location.hash = "#ngu-phap"; return; }
  if (slugOrKey === "all") { location.hash = "#ngu-phap/nhom/all"; return; }
  if (grp) { location.hash = "#ngu-phap/nhom/" + encodeURIComponent(grp.slug); return; }
  location.hash = "#ngu-phap";
};

window.filterGrammarSearch = function(query) {
  window.GRAMMAR_SEARCH_QUERY = (query || "").trim();
  updateGrammarGrid();
};

window.clearGrammarSearch = function() {
  window.GRAMMAR_SEARCH_QUERY = "";
  const inp = document.getElementById("grammarSearchInput");
  if (inp) inp.value = "";
  updateGrammarGrid();
};

function syncGrammarStatusBarUI() {
  const st = window.GRAMMAR_STATUS_FILTER || "all";
  const scopeList = (window.ACTIVE_GRAMMAR_GROUP_KEY && window.ACTIVE_GRAMMAR_GROUP_KEY !== "all")
    ? GRAMMAR_MASTER_LIST.filter((g) => g.levelGroup === window.ACTIVE_GRAMMAR_GROUP_KEY)
    : GRAMMAR_MASTER_LIST;
  const doneCnt = activeGrammarDoneCount(scopeList);
  const todoCnt = Math.max(0, scopeList.length - doneCnt);
  const allCntEl = document.getElementById("gramStatusAllCount");
  if (allCntEl) allCntEl.textContent = fmt(scopeList.length);
  const doneCntEl = document.getElementById("gramStatusDoneCount");
  if (doneCntEl) doneCntEl.textContent = fmt(doneCnt);
  const todoCntEl = document.getElementById("gramStatusTodoCount");
  if (todoCntEl) todoCntEl.textContent = fmt(todoCnt);
  document.querySelectorAll("[data-gram-status]").forEach((btn) => {
    const on = btn.dataset.gramStatus === st;
    btn.setAttribute("aria-pressed", String(on));
    btn.className = on
      ? "min-h-[36px] inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-secondary text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
      : "min-h-[36px] inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-paper-card text-on-surface-variant hover:bg-paper-muted text-xs font-medium border border-border-subtle transition-colors whitespace-nowrap";
  });
}

window.setGrammarStatusFilter = function(status) {
  window.GRAMMAR_STATUS_FILTER = ["all", "done", "todo"].includes(status) ? status : "all";
  syncGrammarStatusBarUI();
  updateGrammarGrid();
};

window.toggleGrammarDone = function(id) {
  const map = getGrammarDoneMap();
  const remMap = getGrammarDoneRemovedMap();
  const isNowDone = !map[id];
  if (isNowDone) {
    map[id] = Math.max(Date.now(), (Number(remMap[id]) || 0) + 1);
    delete remMap[id];
  } else {
    remMap[id] = Math.max(Date.now(), (Number(map[id]) || 0) + 1);
    delete map[id];
  }
  saveSettings().catch((err) => {
    console.error("Failed to save grammar completion:", err);
    if (typeof showToast === "function") showToast("Không lưu được tiến độ vào bộ nhớ trình duyệt.");
  });
  if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();

  const item = GRAMMAR_MASTER_LIST.find((g) => g.id === id);
  const itemName = item ? item.name : "";
  const dateLabel = isNowDone ? formatShortDate(map[id]) : "";

  // Patch buttons & cards in-place so detail quiz state & keyboard focus are preserved
  document.querySelectorAll("[data-gram-done]").forEach((btn) => {
    if (btn.dataset.gramDone !== id) return;
    btn.setAttribute("aria-pressed", isNowDone ? "true" : "false");
    const icon = btn.querySelector(".material-symbols-outlined");
    if (btn.dataset.gramDoneStyle === "detail") {
      btn.className = `min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg ${isNowDone ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-paper-base text-on-surface-variant hover:text-secondary border-border-subtle"} font-label-sm text-xs font-semibold transition-colors border`;
      if (icon) icon.textContent = isNowDone ? "check_circle" : "radio_button_unchecked";
      const lbl = btn.querySelector("[data-gram-done-label]");
      if (lbl) lbl.textContent = isNowDone ? "Đã hoàn thành" : "Đánh dấu hoàn thành";
    } else {
      btn.className = `w-9 h-9 rounded-lg shrink-0 ${isNowDone ? "text-secondary bg-jade-subtle" : "text-on-surface-variant hover:text-secondary hover:bg-jade-subtle"} flex items-center justify-center transition-colors`;
      btn.title = isNowDone ? "Bỏ đánh dấu hoàn thành" : "Đánh dấu đã học xong";
      btn.setAttribute("aria-label", isNowDone ? `Bỏ hoàn thành ${itemName}` : `Đánh dấu hoàn thành ${itemName}`);
      if (icon) icon.textContent = isNowDone ? "check_circle" : "radio_button_unchecked";
      const card = btn.closest(".gram-card");
      if (card) {
        card.classList.toggle("is-done", isNowDone);
        const badge = card.querySelector("[data-gram-done-badge]");
        if (badge) {
          badge.hidden = !isNowDone;
          badge.textContent = dateLabel ? `✓ Đã học · ${dateLabel}` : "✓ Đã học";
        }
      }
    }
  });
  if (isNowDone) {
    document.querySelectorAll("[data-gram-done-quick]").forEach((qBtn) => {
      if (qBtn.dataset.gramDoneQuick === id) qBtn.parentElement?.remove();
    });
  }

  const statDone = document.getElementById("grammar-done-stat");
  if (statDone) statDone.textContent = `${fmt(activeGrammarDoneCount())}/${fmt(GRAMMAR_MASTER_LIST.length)}`;
  const todayPill = document.getElementById("grammarTodayGoalPill");
  if (todayPill) {
    const validIds = window._grammarDataLoaded ? new Set(GRAMMAR_MASTER_LIST.map((g) => g.id)) : null;
    const gramTodayNow = countCompletedToday(map, Date.now(), validIds);
    const gramTargetNow = dailyGrammarTarget();
    const gramTodayDone = gramTodayNow >= gramTargetNow;
    todayPill.className = `min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs ${gramTodayDone ? "bg-jade-subtle border-secondary/30 text-secondary font-semibold" : "bg-paper-card border-border-subtle text-on-surface-variant"}`;
    todayPill.innerHTML = `<span class="material-symbols-outlined text-[15px]" aria-hidden="true">${gramTodayDone ? "check_circle" : "today"}</span><span>${gramTodayDone ? "✓ Xong mục tiêu ngày" : "Hôm nay"}: <strong class="font-code ${gramTodayDone ? "" : "text-on-surface"}">${fmt(gramTodayNow)}/${fmt(gramTargetNow)}</strong></span>`;
  }
  const bannerDone = document.getElementById("gramBannerDone");
  if (bannerDone && window.ACTIVE_GRAMMAR_GROUP_KEY) {
    const grpItems = GRAMMAR_MASTER_LIST.filter((g) => g.levelGroup === window.ACTIVE_GRAMMAR_GROUP_KEY);
    const cnt = activeGrammarDoneCount(grpItems);
    bannerDone.textContent = `✓ ${fmt(cnt)}/${fmt(grpItems.length)} hoàn thành`;
  }
  syncGrammarStatusBarUI();
  renderSidebarGrammarProgress();

  // Re-render grid if viewing parent cards or an active done/todo filter
  if (document.querySelector("#grammar-cards-grid [data-gram-parent]") || (window.GRAMMAR_STATUS_FILTER && window.GRAMMAR_STATUS_FILTER !== "all")) {
    updateGrammarGrid();
  }
  if (typeof showToast === "function") {
    showToast(isNowDone ? `✓ Đã đánh dấu hoàn thành "${itemName}"!` : `Đã bỏ đánh dấu hoàn thành "${itemName}".`);
  }
};

window.toggleGrammarBookmark = function(id) {
  const isNowSaved = !window.GRAMMAR_BOOKMARKS.has(id);
  if (isNowSaved) {
    window.GRAMMAR_BOOKMARKS.add(id);
  } else {
    window.GRAMMAR_BOOKMARKS.delete(id);
  }
  try {
    localStorage.setItem("bookmarked_grammar", JSON.stringify(Array.from(window.GRAMMAR_BOOKMARKS)));
  } catch (e) {}

  // Patch bookmark buttons in-place so detail quiz state & keyboard focus are preserved
  const item = GRAMMAR_MASTER_LIST.find((g) => g.id === id);
  const itemName = item ? item.name : "";
  document.querySelectorAll("[data-gram-bookmark]").forEach((btn) => {
    if (btn.dataset.gramBookmark !== id) return;
    btn.setAttribute("aria-pressed", isNowSaved ? "true" : "false");
    const icon = btn.querySelector(".material-symbols-outlined");
    if (btn.dataset.gramBookmarkStyle === "detail") {
      btn.className = `min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg ${isNowSaved ? "bg-amber-subtle text-tertiary border-tertiary/30" : "bg-paper-base text-on-surface-variant hover:text-primary border-border-subtle"} font-label-sm text-xs font-semibold transition-colors border`;
      if (icon) icon.textContent = isNowSaved ? "bookmark" : "bookmark_add";
      const lbl = btn.querySelector("[data-gram-bookmark-label]");
      if (lbl) lbl.textContent = isNowSaved ? "Đã lưu sổ tay" : "Lưu sổ tay";
    } else {
      btn.className = `w-9 h-9 rounded-lg shrink-0 ${isNowSaved ? "text-tertiary bg-amber-subtle" : "text-on-surface-variant hover:text-primary hover:bg-cinnabar-subtle"} flex items-center justify-center transition-colors`;
      btn.title = isNowSaved ? "Bỏ lưu sổ tay" : "Lưu vào sổ tay";
      btn.setAttribute("aria-label", isNowSaved ? `Bỏ lưu ${itemName}` : `Lưu ${itemName} vào sổ tay`);
      if (icon) icon.textContent = isNowSaved ? "bookmark" : "bookmark_border";
    }
  });

  const statSaved = document.getElementById("grammar-saved-stat");
  if (statSaved) statSaved.textContent = fmt(activeGrammarBookmarkCount());
  const bannerSaved = document.getElementById("gramBannerBookmarked");
  if (bannerSaved && window.ACTIVE_GRAMMAR_GROUP_KEY) {
    const cnt = GRAMMAR_MASTER_LIST.filter(g => g.levelGroup === window.ACTIVE_GRAMMAR_GROUP_KEY && window.GRAMMAR_BOOKMARKS.has(g.id)).length;
    bannerSaved.textContent = `${fmt(cnt)} đã lưu`;
  }
  if (document.querySelector("#grammar-cards-grid [data-gram-parent]")) {
    updateGrammarGrid();
  }
  renderSidebarNotebook();
};

window.deleteCustomGrammarNote = function(id) {
  const idx = GRAMMAR_MASTER_LIST.findIndex(g => g.id === id && String(g.id).startsWith("custom_"));
  if (idx < 0) return;
  if (!confirm("Bạn có chắc muốn xóa ghi chú ngữ pháp này?")) return;
  GRAMMAR_MASTER_LIST.splice(idx, 1);
  saveCustomGrammarNotes();
  window.GRAMMAR_BOOKMARKS.delete(id);
  const doneMap = getGrammarDoneMap();
  if (doneMap[id]) {
    const remMap = getGrammarDoneRemovedMap();
    remMap[id] = Math.max(Date.now(), (Number(doneMap[id]) || 0) + 1);
    delete doneMap[id];
    saveSettings().catch(() => {});
    if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
  }
  try {
    localStorage.setItem("bookmarked_grammar", JSON.stringify(Array.from(window.GRAMMAR_BOOKMARKS)));
  } catch (e) {}
  if (location.hash === "#ngu-phap/" + encodeURIComponent(id)) {
    location.hash = "#ngu-phap/nhom/khau-ngu";
  } else {
    let curArg = "";
    if (location.hash.startsWith("#ngu-phap/")) {
      try { curArg = decodeURIComponent(location.hash.slice("#ngu-phap/".length)); }
      catch (e) { curArg = location.hash.slice("#ngu-phap/".length); }
    }
    VIEWS["ngu-phap"](curArg);
  }
  showToast("Đã xóa ghi chú ngữ pháp.");
};

window.promptAddGrammarNote = function() {
  const box = document.getElementById("grammarInlineAddBox");
  if (box) {
    box.hidden = !box.hidden;
    if (!box.hidden) document.getElementById("gramAddName")?.focus();
  }
};

function getGrammarSentencesMap() {
  if (!isPlainObj(S.settings)) S.settings = {};
  if (!isPlainObj(S.settings.grammarSentences)) S.settings.grammarSentences = {};
  return S.settings.grammarSentences;
}
function getGrammarSentencesRemovedMap() {
  if (!isPlainObj(S.settings)) S.settings = {};
  if (!isPlainObj(S.settings.grammarSentencesRemoved)) S.settings.grammarSentencesRemoved = {};
  return S.settings.grammarSentencesRemoved;
}
function getGrammarSentencesFor(gramId) {
  const m = getGrammarSentencesMap();
  const list = m[gramId];
  return Array.isArray(list) ? list : [];
}
function renderGrammarSentencesListHTML(item) {
  const list = getGrammarSentencesFor(item.id);
  if (!list.length) {
    return `<div class="p-3 rounded-xl bg-paper-base border border-dashed border-border-subtle text-xs text-on-surface-variant">Chưa có câu tự đặt nào cho mẫu này. Hãy viết thử 1 câu ngắn áp dụng công thức ở trên, nghe lại giọng Đài Loan rồi lưu vào sổ!</div>`;
  }
  return list.map((s) => {
    const inBox = Boolean(S.noteByWord && S.noteByWord.has(s.zh) && S.settings && S.settings.extra && S.settings.extra[s.zh]);
    return `
    <div class="p-3 rounded-xl bg-paper-card border border-border-subtle flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 min-w-0" data-gram-sent-row="${esc(s.id)}">
      <div class="min-w-0 flex-1">
        <div class="font-serif text-base font-semibold text-on-surface break-words" lang="zh-Hant">${esc(s.zh)}</div>
        ${s.py ? `<div class="font-code text-xs text-primary mt-0.5 break-words">${esc(s.py)}</div>` : ""}
        ${s.vn ? `<div class="text-xs text-on-surface-variant mt-1 break-words">${esc(s.vn)}</div>` : ""}
        ${s.at ? `<div class="text-[11px] text-outline mt-1">${esc(formatShortDate(s.at))}</div>` : ""}
      </div>
      <div class="flex items-center gap-1 shrink-0 self-end sm:self-start">
        <button type="button" class="w-10 h-10 rounded-full bg-paper-base hover:bg-jade-subtle text-secondary border border-border-subtle flex items-center justify-center transition-colors" data-say="${esc(s.zh)}" data-rate="0.95" title="Nghe giọng chuẩn Đài Loan" aria-label="Nghe câu ${esc(s.zh)}">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
        </button>
        <button type="button" class="w-10 h-10 rounded-full bg-paper-base hover:bg-amber-subtle text-tertiary border border-border-subtle flex items-center justify-center transition-colors" data-say="${esc(s.zh)}" data-rate="0.72" title="Nghe chậm 0.72x để đọc nhại Shadowing" aria-label="Nghe chậm câu ${esc(s.zh)}">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">record_voice_over</span>
        </button>
        <button type="button" class="w-10 h-10 rounded-full ${inBox ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-paper-base hover:bg-cinnabar-subtle text-on-surface-variant hover:text-primary border-border-subtle"} border flex items-center justify-center transition-colors" data-gram-sent-inbox="${esc(s.id)}" title="${inBox ? "Đã có trong Sổ từ Flashcard" : "Lưu câu này vào Sổ từ Flashcard"}" aria-label="${inBox ? "Đã có trong sổ từ" : "Lưu vào sổ từ"}">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">${inBox ? "bookmark_added" : "bookmark_add"}</span>
        </button>
        <button type="button" class="w-10 h-10 rounded-full bg-paper-base hover:bg-cinnabar-subtle text-on-surface-variant hover:text-primary border border-border-subtle flex items-center justify-center transition-colors" data-gram-sent-del="${esc(s.id)}" title="Xóa câu này" aria-label="Xóa câu tự đặt">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">delete</span>
        </button>
      </div>
    </div>
  `;
  }).join("");
}

function bindSpotlightEvents(root, item) {
  if (!root) return;
  root.querySelectorAll("[data-gram-done]").forEach((btn) => {
    btn.onclick = () => toggleGrammarDone(btn.dataset.gramDone);
  });
  root.querySelectorAll("[data-gram-bookmark]").forEach((btn) => {
    btn.onclick = () => toggleGrammarBookmark(btn.dataset.gramBookmark);
  });
  root.querySelectorAll("[data-gram-delete]").forEach((btn) => {
    btn.onclick = () => deleteCustomGrammarNote(btn.dataset.gramDelete);
  });
  root.querySelectorAll("[data-quiz-opt]").forEach((btn) => {
    btn.onclick = () => checkPractice(btn.dataset.quizOpt, btn);
  });

  if (!item) return;
  const zhInput = root.querySelector("#gramSentZh");
  const vnInput = root.querySelector("#gramSentVn");
  const pyPreview = root.querySelector("#gramSentPyPreview");
  const btnSpeak = root.querySelector("#btnGramSentSpeak");
  const btnSlow = root.querySelector("#btnGramSentSlow");
  const form = root.querySelector("#gramSentForm");
  const listHost = root.querySelector("#gramSavedSentencesList");
  const countBadge = root.querySelector("#gramSentCountBadge");

  const updatePyPreview = () => {
    if (!zhInput || !pyPreview) return;
    const raw = (zhInput.value || "").trim();
    if (!raw) {
      pyPreview.textContent = "";
      pyPreview.classList.add("hidden");
      return;
    }
    const trad = typeof toTraditionalTw === "function" ? toTraditionalTw(raw) : raw;
    const py = typeof pinyinProOf === "function" ? pinyinProOf(trad) : "";
    const convertedHint = trad !== raw ? `Phồn thể: ${trad}` : "";
    const parts = [convertedHint, py ? `Pinyin: ${py}` : ""].filter(Boolean);
    pyPreview.textContent = parts.join(" · ");
    pyPreview.classList.toggle("hidden", !parts.length);
  };

  if (zhInput) zhInput.oninput = updatePyPreview;
  const speakDraft = (rate) => {
    const raw = (zhInput?.value || "").trim();
    if (!raw) { showToast("Hãy gõ câu tiếng Trung trước khi nghe thử nhé!"); zhInput?.focus(); return; }
    const trad = typeof toTraditionalTw === "function" ? toTraditionalTw(raw) : raw;
    say(trad, rate);
  };
  if (btnSpeak) btnSpeak.onclick = () => speakDraft(0.95);
  if (btnSlow) btnSlow.onclick = () => speakDraft(0.72);

  const bindSavedRows = () => {
    if (!listHost) return;
    listHost.querySelectorAll("[data-gram-sent-del]").forEach((btn) => {
      btn.onclick = () => {
        const sid = btn.dataset.gramSentDel;
        const m = getGrammarSentencesMap();
        const cur = Array.isArray(m[item.id]) ? m[item.id] : [];
        const target = cur.find((x) => x.id === sid);
        const next = cur.filter((x) => x.id !== sid);
        if (next.length) m[item.id] = next;
        else delete m[item.id];
        getGrammarSentencesRemovedMap()[sid] = Math.max(Date.now(), (Number(target && target.at) || 0) + 1);
        saveSettings().catch((err) => console.error("Failed to delete grammar sentence:", err));
        if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
        listHost.innerHTML = renderGrammarSentencesListHTML(item);
        if (countBadge) countBadge.textContent = `${next.length} câu`;
        bindSavedRows();
        showToast("Đã xóa câu tự đặt.");
      };
    });
    listHost.querySelectorAll("[data-gram-sent-inbox]").forEach((btn) => {
      btn.onclick = async () => {
        const sid = btn.dataset.gramSentInbox;
        const found = getGrammarSentencesFor(item.id).find((x) => x.id === sid);
        if (!found) return;
        const alreadyIn = Boolean(S.noteByWord && S.noteByWord.has(found.zh) && S.settings && S.settings.extra && S.settings.extra[found.zh]);
        if (alreadyIn) {
          showToast("Câu này đã có trong Sổ từ Flashcard của bạn!");
          return;
        }
        await saveWordToNotebook(found.zh, found.py, found.vn || `Mẫu ngữ pháp: ${item.name}`, item.band || "Ngữ pháp", { where: "Ngữ pháp" });
        listHost.innerHTML = renderGrammarSentencesListHTML(item);
        bindSavedRows();
      };
    });
  };
  bindSavedRows();

  if (form) {
    form.onsubmit = (e) => {
      e.preventDefault();
      const raw = (zhInput?.value || "").trim().slice(0, 240);
      if (!raw) { showToast("Hãy nhập câu tiếng Trung bạn tự đặt nhé!"); zhInput?.focus(); return; }
      const trad = (typeof toTraditionalTw === "function" ? toTraditionalTw(raw) : raw).slice(0, 240);
      const py = (typeof pinyinProOf === "function" ? pinyinProOf(trad) : "").slice(0, 500);
      const vn = (vnInput?.value || "").trim().slice(0, 240);
      const m = getGrammarSentencesMap();
      const cur = Array.isArray(m[item.id]) ? m[item.id] : [];
      const existing = cur.find((x) => x.zh === trad);
      let next;
      if (existing) {
        const updated = Object.assign({}, existing, { py: py || existing.py, vn: vn || existing.vn, at: Math.max(Date.now(), (Number(existing.at) || 0) + 1) });
        next = [updated, ...cur.filter((x) => x.id !== existing.id)].slice(0, 20);
      } else {
        const entry = {
          id: `gs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          zh: trad,
          py,
          vn,
          at: Date.now()
        };
        next = [entry, ...cur].slice(0, 20);
      }
      m[item.id] = next;
      saveSettings().catch((err) => console.error("Failed to save grammar sentence:", err));
      if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
      if (zhInput) zhInput.value = "";
      if (vnInput) vnInput.value = "";
      updatePyPreview();
      if (listHost) listHost.innerHTML = renderGrammarSentencesListHTML(item);
      if (countBadge) countBadge.textContent = `${next.length} câu`;
      bindSavedRows();
      showToast(existing ? "Đã cập nhật câu tự đặt này trong sổ!" : "Đã lưu câu tự đặt của bạn vào sổ!");
    };
  }
}

function renderSpotlightContent(item) {
  const isBookmarked = window.GRAMMAR_BOOKMARKS.has(item.id);
  const isDone = isGrammarDone(item.id);
  const isCustom = String(item.id || "").startsWith("custom_");
  const grp = grammarGroupMeta(item.levelGroup);
  const exHtml = (item.examples || []).map(ex => `
    <div class="p-3.5 rounded-xl bg-paper-base hover:bg-surface-container-low transition-colors flex items-start justify-between gap-3 border border-border-subtle">
      <div class="flex-1 min-w-0">
        <div class="flex items-baseline gap-2 flex-wrap">
          <span class="font-headline-md text-base md:text-lg text-on-surface font-semibold font-serif" lang="zh-Hant">${esc(ex.zh)}</span>
          ${ex.tag ? `<span class="home-band-status-pill bg-${ex.tagColor || 'cinnabar-subtle'} ${ex.tagText || 'text-primary'}">${esc(ex.tag)}</span>` : ''}
        </div>
        <div class="font-code text-xs text-on-surface-variant mt-0.5">${esc(ex.py)}</div>
        <div class="font-body-md text-sm text-on-surface mt-1">${esc(ex.vn)}</div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" class="w-10 h-10 rounded-full bg-paper-card text-on-surface-variant hover:text-primary hover:bg-cinnabar-subtle shadow-sm flex items-center justify-center transition-colors border border-border-subtle" data-say="${esc(ex.zh)}" data-rate="0.95" title="Nghe phát âm chuẩn Đài Loan" aria-label="Nghe ví dụ">
          <span class="material-symbols-outlined text-[19px]" aria-hidden="true">volume_up</span>
        </button>
        <button type="button" class="w-10 h-10 rounded-full bg-paper-card text-tertiary hover:bg-amber-subtle shadow-sm flex items-center justify-center transition-colors border border-border-subtle" data-say="${esc(ex.zh)}" data-rate="0.72" title="Nghe chậm 0.72x để đọc nhại theo (Shadowing)" aria-label="Nghe chậm ví dụ để đọc nhại">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">record_voice_over</span>
        </button>
      </div>
    </div>
  `).join("");

  const quizOptsHtml = (item.quiz && item.quiz.opts || []).map(opt => `
    <button type="button" class="gram-quiz-opt" data-quiz-opt="${esc(opt.key)}" aria-pressed="false">
      ${esc(opt.label)}
    </button>
  `).join("");

  return `
    <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-border-subtle">
      <div class="flex items-start gap-3 min-w-0 flex-1">
        <img src="${grp.img}" alt="" width="56" height="56" loading="lazy" class="home-band-avatar shrink-0" onerror="this.onerror=null;this.src='img/icon-192.png'">
        <div class="min-w-0 flex-1 flex flex-col gap-1">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="home-band-tier-pill">${esc(item.band)}</span>
            ${item.freq ? `<span class="home-band-status-pill bg-paper-base text-on-surface-variant border border-border-subtle">${esc(item.freq)}</span>` : ""}
          </div>
          <h1 class="font-headline-md text-xl md:text-2xl text-on-surface font-bold font-serif m-0 leading-snug break-words">${esc(item.name)}</h1>
        </div>
      </div>
      <div class="flex items-center gap-1.5 flex-wrap shrink-0 self-start">
        <button type="button" class="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg ${isDone ? 'bg-jade-subtle text-secondary border-secondary/30' : 'bg-paper-base text-on-surface-variant hover:text-secondary border-border-subtle'} font-label-sm text-xs font-semibold transition-colors border" data-gram-done="${esc(item.id)}" data-gram-done-style="detail" aria-pressed="${isDone ? 'true' : 'false'}">
          <span class="material-symbols-outlined text-[17px]" aria-hidden="true">${isDone ? 'check_circle' : 'radio_button_unchecked'}</span>
          <span data-gram-done-label>${isDone ? 'Đã hoàn thành' : 'Đánh dấu hoàn thành'}</span>
        </button>
        ${isCustom ? `<button type="button" class="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cinnabar-subtle text-primary hover:bg-primary-container hover:text-on-primary text-xs font-semibold border border-primary/20 transition-colors" data-gram-delete="${esc(item.id)}" title="Xóa ghi chú này"><span class="material-symbols-outlined text-[16px]" aria-hidden="true">delete</span><span>Xóa</span></button>` : ""}
        <button type="button" class="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg ${isBookmarked ? 'bg-amber-subtle text-tertiary border-tertiary/30' : 'bg-paper-base text-on-surface-variant hover:text-primary border-border-subtle'} font-label-sm text-xs font-semibold transition-colors border" data-gram-bookmark="${esc(item.id)}" data-gram-bookmark-style="detail" aria-pressed="${isBookmarked ? 'true' : 'false'}">
          <span class="material-symbols-outlined text-[17px]" aria-hidden="true">${isBookmarked ? 'bookmark' : 'bookmark_add'}</span>
          <span data-gram-bookmark-label>${isBookmarked ? 'Đã lưu sổ tay' : 'Lưu sổ tay'}</span>
        </button>
      </div>
    </div>

    <div class="gram-detail-formula">
      ${esc(item.formula)}
    </div>
    <p class="font-body-md text-sm md:text-base text-on-surface-variant mt-3 mb-0 leading-relaxed">${esc(item.summary)}</p>

    ${(item.cond1 || item.cond2) ? `
    <div class="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
      ${item.cond1 ? `
      <div class="p-3.5 rounded-xl bg-surface-container-low border border-border-subtle">
        <div class="flex items-center gap-1.5 text-on-surface font-label-md text-xs font-semibold mb-1.5">
          <span class="material-symbols-outlined text-secondary text-[17px]" aria-hidden="true">check_circle</span>
          ${esc(item.cond1.title || "")}
        </div>
        <p class="font-body-sm text-xs text-on-surface-variant leading-relaxed m-0">${esc(item.cond1.desc || "")}</p>
      </div>` : ""}
      ${item.cond2 ? `
      <div class="p-3.5 rounded-xl bg-surface-container-low border border-border-subtle">
        <div class="flex items-center gap-1.5 text-on-surface font-label-md text-xs font-semibold mb-1.5">
          <span class="material-symbols-outlined text-secondary text-[17px]" aria-hidden="true">transform</span>
          ${esc(item.cond2.title || "")}
        </div>
        <p class="font-body-sm text-xs text-on-surface-variant leading-relaxed m-0">${esc(item.cond2.desc || "")}</p>
      </div>` : ""}
    </div>` : ""}

    ${(item.wrong && item.wrong.zh) || (item.correct && item.correct.zh) ? `
    <div class="mt-5">
      <h2 class="font-headline-md text-sm font-semibold text-on-surface mb-2.5 flex items-center gap-1.5">
        <span class="material-symbols-outlined text-primary text-[18px]" aria-hidden="true">troubleshoot</span>
        Tránh bẫy đề thi TOCFL (Sai vs Đúng)
      </h2>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        ${item.wrong && item.wrong.zh ? `
        <div class="p-3.5 rounded-xl bg-cinnabar-subtle border border-border-subtle flex flex-col justify-between gap-2 min-w-0 break-words">
          <div>
            <div class="text-primary font-label-sm text-xs font-bold uppercase mb-1">✕ Sai ngữ pháp</div>
            <div class="font-serif text-base text-on-surface line-through decoration-primary/60" lang="zh-Hant">${esc(item.wrong.zh)}</div>
            <div class="font-code text-xs text-on-surface-variant mt-0.5">${esc(item.wrong.py || "")}</div>
          </div>
          <p class="text-xs text-on-surface-variant bg-paper-card p-2.5 rounded-lg border border-border-subtle m-0">${esc(item.wrong.reason || "")}</p>
        </div>` : ''}
        ${item.correct && item.correct.zh ? `
        <div class="p-3.5 rounded-xl bg-jade-subtle border border-border-subtle flex flex-col justify-between gap-2 min-w-0 break-words">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="text-secondary font-label-sm text-xs font-bold uppercase mb-1">✓ Chuẩn Đài Loan</div>
              <div class="font-serif text-base text-secondary font-semibold" lang="zh-Hant">${esc(item.correct.zh)}</div>
              <div class="font-code text-xs text-secondary mt-0.5">${esc(item.correct.py || "")}</div>
            </div>
            <button type="button" class="w-9 h-9 rounded-full bg-paper-card text-secondary hover:bg-secondary hover:text-white shadow-sm flex items-center justify-center transition-colors shrink-0 border border-border-subtle" data-say="${esc(item.correct.zh)}" title="Nghe câu đúng chuẩn Đài Loan" aria-label="Nghe câu chuẩn Đài Loan">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
            </button>
          </div>
          <p class="text-xs text-on-surface-variant bg-paper-card p-2.5 rounded-lg border border-border-subtle m-0">${esc(item.correct.reason || "")}</p>
        </div>` : ''}
      </div>
    </div>` : ''}

    ${exHtml ? `
    <div class="mt-5">
      <h2 class="font-headline-md text-sm font-semibold text-on-surface mb-2.5 flex items-center gap-1.5">
        <span class="material-symbols-outlined text-secondary text-[18px]" aria-hidden="true">record_voice_over</span>
        Ví dụ thực tế Đài Loan
      </h2>
      <div class="space-y-2.5">${exHtml}</div>
    </div>` : ''}

    ${item.quiz ? `
    <div class="mt-5 p-4 rounded-xl bg-surface-container-low border border-border-subtle">
      <div class="font-label-md text-xs text-primary font-bold flex items-center gap-1.5 mb-2.5">
        <span class="material-symbols-outlined text-[17px]" aria-hidden="true">quiz</span>
        Luyện tập nhanh
      </div>
      <div class="bg-paper-card p-3.5 rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-3 border border-border-subtle">
        <div class="font-serif text-base md:text-lg text-on-surface font-medium" lang="zh-Hant">${esc(item.quiz.q)}</div>
        <div class="flex items-center gap-2 flex-wrap">${quizOptsHtml}</div>
      </div>
      <div class="hidden mt-3 p-3 rounded-xl font-body-sm text-sm" id="practice-result" role="status"></div>
    </div>` : ''}

    <!-- B3: Tự đặt câu nhanh + Nghe thử + Lưu vào sổ (đồng bộ đa thiết bị) -->
    <section class="mt-5 p-4 rounded-xl bg-surface-container-low border border-border-subtle flex flex-col gap-3" id="gramSentenceStudio">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <h2 class="font-label-md text-xs text-secondary font-bold flex items-center gap-1.5 m-0">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">edit_note</span>
          <span>Tự đặt câu nhanh với mẫu này</span>
        </h2>
        <span id="gramSentCountBadge" class="px-2 py-0.5 rounded-full bg-paper-card border border-border-subtle font-code text-[11px] font-semibold text-on-surface-variant">${getGrammarSentencesFor(item.id).length} câu</span>
      </div>
      <form id="gramSentForm" class="flex flex-col gap-2.5">
        <div class="flex flex-col gap-1.5">
          <label for="gramSentZh" class="sr-only">Câu tiếng Trung tự đặt</label>
          <textarea id="gramSentZh" rows="2" maxlength="240" lang="zh-Hant" placeholder="Thử đặt 1 câu áp dụng: ${esc(item.formula || item.name)} (hỗ trợ Giản thể → tự đổi Phồn thể)..." class="w-full p-3 rounded-xl bg-paper-card border border-border-subtle text-base font-serif text-on-surface placeholder:text-outline focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 resize-none leading-relaxed"></textarea>
          <div id="gramSentPyPreview" class="hidden text-xs font-code text-primary px-1 break-words"></div>
        </div>
        <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <label for="gramSentVn" class="sr-only">Nghĩa tiếng Việt (không bắt buộc)</label>
          <input id="gramSentVn" type="text" maxlength="240" placeholder="Nghĩa tiếng Việt / ghi chú (không bắt buộc)..." class="flex-1 min-w-0 min-h-[40px] px-3 py-2 rounded-xl bg-paper-card border border-border-subtle text-xs sm:text-sm text-on-surface placeholder:text-outline focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20">
          <div class="flex items-center gap-1.5 flex-wrap shrink-0">
            <button type="button" id="btnGramSentSpeak" class="min-h-[40px] px-3 py-1.5 rounded-xl bg-jade-subtle hover:bg-secondary text-secondary hover:text-white border border-secondary/30 text-xs font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap" title="Nghe thử câu vừa gõ bằng giọng Đài Loan">
              <span class="material-symbols-outlined text-[17px]" aria-hidden="true">volume_up</span>
              <span>Nghe thử</span>
            </button>
            <button type="button" id="btnGramSentSlow" class="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-amber-subtle hover:bg-tertiary text-tertiary hover:text-white border border-tertiary/30 text-xs font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap" title="Nghe chậm 0.72x để đọc nhại theo">
              <span class="material-symbols-outlined text-[17px]" aria-hidden="true">record_voice_over</span>
              <span>0.72x</span>
            </button>
            <button type="submit" id="btnGramSentSave" class="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1 transition-colors whitespace-nowrap">
              <span class="material-symbols-outlined text-[17px]" aria-hidden="true">check</span>
              <span>Lưu câu</span>
            </button>
          </div>
        </div>
      </form>
      <div id="gramSavedSentencesList" class="flex flex-col gap-2">
        ${renderGrammarSentencesListHTML(item)}
      </div>
    </section>
  `;
}

function updateGrammarGrid() {
  const container = document.getElementById("grammar-cards-grid");
  if (!container) return;
  const qRaw = (window.GRAMMAR_SEARCH_QUERY || "").trim();
  const qTrad = typeof toTraditionalTw === "function" ? toTraditionalTw(qRaw) : qRaw;
  const qFold = foldGramQ(qRaw);
  const qTradFold = foldGramQ(qTrad);
  const groupKey = window.ACTIVE_GRAMMAR_GROUP_KEY || null; // null = root parent cards, "all" = all flat, or group.key
  const statusFilter = window.GRAMMAR_STATUS_FILTER || "all";
  const doneMap = getGrammarDoneMap();

  // Root view with empty search & statusFilter === "all" -> render 5 Parent Grammar Group cards
  if (!groupKey && !qRaw && statusFilter === "all") {
    const cardsHTML = GRAMMAR_GROUPS.map((g) => {
      const items = GRAMMAR_MASTER_LIST.filter((x) => x.levelGroup === g.key);
      if (!items.length) return "";
      const doneCount = items.filter((x) => Boolean(doneMap[x.id])).length;
      const donePct = Math.round((doneCount / items.length) * 100);
      const savedCount = items.filter((x) => window.GRAMMAR_BOOKMARKS.has(x.id)).length;
      const previews = items.slice(0, 4).map((x) => x.zh || gramZhChip(x)).filter(Boolean);
      const href = `#ngu-phap/nhom/${encodeURIComponent(g.slug)}`;
      return `
        <div class="home-band-card ${g.tier}" data-gram-parent="${esc(g.slug)}">
          <span class="home-band-watermark" aria-hidden="true" lang="zh-Hant">${esc(g.mark)}</span>
          <div class="flex items-start gap-3 relative z-10">
            <a href="${href}" class="shrink-0 no-underline" tabindex="-1" aria-hidden="true">
              <img src="${g.img}" alt="" width="56" height="56" loading="lazy" class="home-band-avatar" onerror="this.onerror=null;this.src='img/icon-192.png'">
            </a>
            <div class="min-w-0 flex-1 flex flex-col gap-1">
              <div class="flex items-center justify-between gap-1.5 flex-wrap">
                <span class="home-band-tier-pill">${fmt(items.length)} mẫu câu</span>
                <div class="flex items-center gap-1 flex-wrap">
                  ${doneCount >= items.length ? `<span class="home-band-status-pill bg-jade-subtle text-secondary">✓ Xong hết</span>` : ""}
                  ${savedCount > 0 ? `<span class="home-band-status-pill bg-amber-subtle text-tertiary">${fmt(savedCount)} đã ghim</span>` : ""}
                </div>
              </div>
              <a href="${href}" class="no-underline">
                <h3 class="font-semibold home-band-title-link leading-snug m-0 text-base">${esc(g.title)}</h3>
              </a>
              <p class="text-xs text-on-surface-variant line-clamp-2 m-0">${esc(g.sub)}</p>
            </div>
          </div>
          ${previews.length ? `
            <div class="flex flex-wrap items-center gap-1.5 relative z-10">
              ${previews.map((p) => `<span class="gram-preview-chip" lang="zh-Hant">${esc(p)}</span>`).join("")}
            </div>
          ` : ""}
          <div class="mt-auto relative z-10">
            <div class="flex justify-between text-xs mb-1">
              <span class="text-outline">Đã hoàn thành</span>
              <span class="font-code text-on-surface font-semibold">${fmt(doneCount)} / ${fmt(items.length)} <span class="home-band-pct">(${donePct}%)</span></span>
            </div>
            <div class="w-full h-1.5 rounded-full bg-surface-container overflow-hidden">
              <div class="h-full rounded-full home-band-fill" style="width:${donePct}%"></div>
            </div>
          </div>
          <div class="flex items-center justify-between pt-2 border-t border-border-subtle/50 relative z-10">
            <a href="${href}" class="text-xs text-primary hover:underline font-semibold no-underline">Xem mẫu câu →</a>
            <a href="${href}" class="min-h-[36px] px-3 py-1.5 rounded-lg bg-cinnabar-subtle text-primary border border-primary/20 text-label-sm font-semibold hover:bg-primary-container hover:text-on-primary transition-colors flex items-center gap-1 no-underline">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">folder_open</span>
              <span>Mở (${items.length})</span>
            </a>
          </div>
        </div>
      `;
    }).join("");
    container.innerHTML = `<div class="grid grid-cols-1 md:grid-cols-2 gap-space-md">${cardsHTML}</div>`;
    return;
  }

  const filtered = GRAMMAR_MASTER_LIST.filter((g) => {
    if (groupKey && groupKey !== "all" && g.levelGroup !== groupKey) return false;
    if (statusFilter === "done" && !doneMap[g.id]) return false;
    if (statusFilter === "todo" && doneMap[g.id]) return false;
    if (qRaw) {
      if (!qFold && !qTradFold) return false;
      const hay = [g.name, g.zh, g.band, g.levelGroup, g.formula, g.summary, g.wrong && g.wrong.zh, g.correct && g.correct.zh].filter(Boolean).join(" ");
      const hayFold = foldGramQ(hay);
      const match = hay.includes(qRaw) || hay.includes(qTrad) || (qFold && hayFold.includes(qFold)) || (qTradFold && hayFold.includes(qTradFold));
      if (!match) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    const emptyMsg = statusFilter === "done" && !qRaw
      ? "Bạn chưa đánh dấu hoàn thành mẫu câu nào trong mục này. Bấm nút dấu tích ✓ trên thẻ mẫu câu hoặc trong bài học để lưu lại tiến độ nhé!"
      : (statusFilter === "todo" && !qRaw
        ? "Tuyệt vời! Bạn đã học hoàn thành toàn bộ mẫu câu trong mục này."
        : `Không tìm thấy mẫu câu phù hợp${qRaw ? ` với "${esc(qRaw)}"` : ""}.`);
    container.innerHTML = `
      <div class="text-center py-8 px-4 text-on-surface-variant bg-paper-card rounded-2xl border border-border-subtle flex flex-col items-center gap-2">
        <span class="material-symbols-outlined text-[32px] ${statusFilter === "todo" && !qRaw ? "text-secondary" : "text-outline"}" aria-hidden="true">${statusFilter === "todo" && !qRaw ? "celebration" : "search_off"}</span>
        <p class="text-sm m-0 max-w-md">${emptyMsg}</p>
        <div class="flex flex-wrap items-center justify-center gap-2 mt-1">
          ${qRaw ? `<button type="button" id="gramClearSearchBtn" class="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface border border-border-subtle text-xs font-semibold transition-colors">Xóa tìm kiếm</button>` : ""}
          ${statusFilter !== "all" ? `<button type="button" id="gramResetStatusBtn" class="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-cinnabar-subtle text-primary border border-primary/20 text-xs font-semibold hover:bg-primary-container hover:text-on-primary transition-colors">Xem tất cả mẫu câu</button>` : ""}
          ${groupKey && groupKey !== "all" && qRaw ? `<a href="#ngu-phap/nhom/all" class="min-h-[36px] inline-flex items-center px-3.5 py-1.5 rounded-lg bg-cinnabar-subtle text-primary border border-primary/20 text-xs font-semibold no-underline hover:bg-primary-container hover:text-on-primary transition-colors">Tìm trong tất cả ${GRAMMAR_MASTER_LIST.length} mẫu câu →</a>` : ""}
        </div>
      </div>
    `;
    const clearBtn = document.getElementById("gramClearSearchBtn");
    if (clearBtn) clearBtn.onclick = () => clearGrammarSearch();
    const resetStatusBtn = document.getElementById("gramResetStatusBtn");
    if (resetStatusBtn) resetStatusBtn.onclick = () => setGrammarStatusFilter("all");
    return;
  }

  const renderCard = (g, grp) => {
    const isBookmarked = window.GRAMMAR_BOOKMARKS.has(g.id);
    const doneTs = doneMap[g.id];
    const isDone = Boolean(doneTs);
    const doneDate = isDone ? formatShortDate(doneTs) : "";
    const isCurrent = g.id === window.ACTIVE_GRAMMAR_ID;
    const chipText = gramZhChip(g);
    const isCompactChip = Array.from(chipText).length >= 3;
    return `
      <div class="gram-card ${grp.tier} ${isCurrent ? 'is-current' : ''} ${isDone ? 'is-done' : ''}">
        <a href="#ngu-phap/${encodeURIComponent(g.id)}" class="min-w-0 flex-1 no-underline text-inherit flex items-start gap-2.5">
          <span class="gram-zh-chip${isCompactChip ? ' is-compact' : ''}" lang="zh-Hant" aria-hidden="true">${esc(chipText)}</span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 flex-wrap mb-0.5">
              <span class="home-band-tier-pill">${esc(g.band)}</span>
              <span data-gram-done-badge class="home-band-status-pill bg-jade-subtle text-secondary"${isDone ? '' : ' hidden'}>${doneDate ? `✓ Đã học · ${doneDate}` : '✓ Đã học'}</span>
            </div>
            <h3 class="font-headline-md text-sm font-semibold gram-card-title font-serif line-clamp-2 leading-snug m-0">${esc(g.name)}</h3>
            <div class="gram-formula-pill">${esc(g.formula)}</div>
            <p class="font-body-sm text-xs text-on-surface-variant mt-1.5 mb-0 line-clamp-2">${esc(g.summary)}</p>
          </div>
        </a>
        <div class="flex flex-col items-center gap-1 shrink-0">
          <button type="button" class="w-9 h-9 rounded-lg shrink-0 ${isDone ? 'text-secondary bg-jade-subtle' : 'text-on-surface-variant hover:text-secondary hover:bg-jade-subtle'} flex items-center justify-center transition-colors" data-gram-done="${esc(g.id)}" data-gram-done-style="card" aria-pressed="${isDone ? 'true' : 'false'}" title="${isDone ? 'Bỏ đánh dấu hoàn thành' : 'Đánh dấu đã học xong'}" aria-label="${isDone ? 'Bỏ hoàn thành ' + esc(g.name) : 'Đánh dấu hoàn thành ' + esc(g.name)}">
            <span class="material-symbols-outlined text-[19px]" aria-hidden="true">${isDone ? 'check_circle' : 'radio_button_unchecked'}</span>
          </button>
          <button type="button" class="w-9 h-9 rounded-lg shrink-0 ${isBookmarked ? 'text-tertiary bg-amber-subtle' : 'text-on-surface-variant hover:text-primary hover:bg-cinnabar-subtle'} flex items-center justify-center transition-colors" data-gram-bookmark="${esc(g.id)}" data-gram-bookmark-style="card" aria-pressed="${isBookmarked ? 'true' : 'false'}" title="${isBookmarked ? 'Bỏ lưu sổ tay' : 'Lưu vào sổ tay'}" aria-label="${isBookmarked ? 'Bỏ lưu ' + esc(g.name) : 'Lưu ' + esc(g.name) + ' vào sổ tay'}">
            <span class="material-symbols-outlined text-[19px]" aria-hidden="true">${isBookmarked ? 'bookmark' : 'bookmark_border'}</span>
          </button>
        </div>
      </div>
    `;
  };

  const groupsToRender = GRAMMAR_GROUPS
    .map((grp) => ({ ...grp, items: filtered.filter((g) => g.levelGroup === grp.key) }))
    .filter((grp) => grp.items.length > 0);

  const showGroupHeadings = !groupKey || groupKey === "all";
  container.innerHTML = groupsToRender.map((grp) => `
    <div class="flex flex-col gap-2.5">
      ${showGroupHeadings ? `
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-bold text-on-surface-variant uppercase tracking-wide flex items-center gap-1.5">
            <span class="w-1.5 h-3.5 rounded-full bg-primary-container inline-block"></span>
            ${esc(grp.title)}
          </span>
          <span class="font-code text-xs text-on-surface-variant">${grp.items.length} mẫu</span>
        </div>
      ` : ""}
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        ${grp.items.map((g) => renderCard(g, grp)).join("")}
      </div>
    </div>
  `).join("");

  container.querySelectorAll("[data-gram-done]").forEach((btn) => {
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleGrammarDone(btn.dataset.gramDone);
    };
  });
  container.querySelectorAll("[data-gram-bookmark]").forEach((btn) => {
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleGrammarBookmark(btn.dataset.gramBookmark);
    };
  });
}

function renderSidebarGrammarProgress() {
  const host = document.getElementById("sidebar-grammar-progress");
  if (!host) return;
  const doneMap = getGrammarDoneMap();
  const total = GRAMMAR_MASTER_LIST.length;
  const doneItems = GRAMMAR_MASTER_LIST
    .filter((g) => Boolean(doneMap[g.id]))
    .sort((a, b) => (Number(doneMap[b.id]) || 0) - (Number(doneMap[a.id]) || 0));
  const doneCount = doneItems.length;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;

  host.innerHTML = `
    <div class="flex items-center justify-between pb-2 border-b border-border-subtle">
      <h3 class="font-headline-md text-sm text-on-surface font-semibold font-serif flex items-center gap-1.5 m-0">
        <span class="material-symbols-outlined text-secondary text-[18px]" aria-hidden="true">task_alt</span>
        Đã học hoàn thành
      </h3>
      <span class="px-2 py-0.5 rounded-full bg-jade-subtle text-secondary font-code text-xs font-bold">${fmt(doneCount)}/${fmt(total)}</span>
    </div>
    <div class="mt-2.5">
      <div class="flex justify-between text-xs mb-1">
        <span class="text-on-surface-variant">Tiến độ ngữ pháp</span>
        <span class="font-code font-bold text-secondary">${pct}%</span>
      </div>
      <div class="w-full h-2 rounded-full bg-surface-container overflow-hidden">
        <div class="h-full rounded-full bg-secondary transition-all duration-300" style="width:${pct}%"></div>
      </div>
    </div>
    ${doneItems.length ? `
      <div class="mt-2.5 space-y-1.5">
        ${doneItems.slice(0, 4).map((g) => {
          const dt = formatShortDate(doneMap[g.id]);
          return `
            <a href="#ngu-phap/${encodeURIComponent(g.id)}" class="p-2 rounded-lg bg-paper-base hover:bg-surface-container transition-colors border border-border-subtle flex items-center justify-between gap-2 no-underline">
              <div class="min-w-0 flex items-center gap-1.5">
                <span class="material-symbols-outlined text-secondary text-[15px] shrink-0" aria-hidden="true">check_circle</span>
                <span class="text-xs text-on-surface font-semibold font-serif truncate">${esc(g.name)}</span>
              </div>
              <span class="font-code text-[11px] text-outline shrink-0">${dt || esc(g.band)}</span>
            </a>
          `;
        }).join("")}
      </div>
      <button type="button" id="sidebarViewAllDoneGram" class="w-full min-h-[36px] mt-2.5 py-1.5 rounded-xl bg-jade-subtle hover:bg-secondary-container text-secondary border border-secondary/20 text-xs font-semibold transition-colors">
        Xem tất cả ${fmt(doneCount)} mẫu đã học →
      </button>
    ` : `
      <p class="mt-2.5 mb-0 text-xs text-on-surface-variant bg-paper-base p-2.5 rounded-lg border border-border-subtle">
        Chưa đánh dấu mẫu nào. Bấm dấu <strong>✓</strong> trên thẻ mẫu câu hoặc trong bài chi tiết sau khi học xong.
      </p>
    `}
  `;

  const viewAllBtn = document.getElementById("sidebarViewAllDoneGram");
  if (viewAllBtn) {
    viewAllBtn.onclick = () => {
      window.GRAMMAR_SEARCH_QUERY = "";
      if (window.ACTIVE_GRAMMAR_GROUP_KEY && window.ACTIVE_GRAMMAR_GROUP_KEY !== "all") {
        window.GRAMMAR_STATUS_FILTER = "done";
        location.hash = "#ngu-phap/nhom/all";
      } else {
        setGrammarStatusFilter("done");
        document.getElementById("grammar-cards-grid")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
  }
}

function renderSidebarNotebook() {
  const container = document.getElementById("sidebar-notebook-items");
  const countEl = document.getElementById("sidebar-notebook-count");
  const bookmarkedList = GRAMMAR_MASTER_LIST.filter(g => window.GRAMMAR_BOOKMARKS.has(g.id));
  if (countEl) countEl.textContent = `${activeGrammarBookmarkCount()} mục`;
  if (!container) return;

  if (bookmarkedList.length === 0) {
    container.innerHTML = `
      <div class="p-3 text-center text-xs text-on-surface-variant bg-paper-base rounded-lg border border-border-subtle">
        Chưa có mẫu câu nào được ghim. Nhấn biểu tượng bookmark để lưu mẫu cần nhớ.
      </div>
    `;
    return;
  }

  container.innerHTML = bookmarkedList.map(g => `
    <a href="#ngu-phap/${encodeURIComponent(g.id)}" class="p-2.5 rounded-lg bg-paper-base hover:bg-surface-container transition-colors group border border-border-subtle flex items-center justify-between gap-2 no-underline">
      <div class="flex flex-col min-w-0">
        <span class="font-headline-md text-xs text-on-surface font-semibold group-hover:text-primary font-serif truncate">${esc(g.name)}</span>
        <span class="font-code text-xs text-on-surface-variant truncate">${esc(g.formula)}</span>
      </div>
      <span class="material-symbols-outlined text-tertiary text-[16px] shrink-0" aria-hidden="true">bookmark</span>
    </a>
  `).join("");
}

function grammarStatsHTML() {
  const notes = S.notes.filter((n) => n.kind === "grammar");
  const gramDeck = (S.decks || []).find((d) => d.kind === "grammar");
  const lv = notes.map(noteLevel);
  const learning = lv.filter((l) => l > 0).length;
  const end = dayStart(Date.now()) + DAY; let due = 0;
  for (const n of notes) for (const [t] of typesOf(n)) { const st = S.srs.get(cardId(n, t)); if (st && st.state !== "new" && st.due < end) due++; }
  const saved = activeGrammarBookmarkCount();
  const doneCnt = activeGrammarDoneCount();
  const validGramIds = window._grammarDataLoaded ? new Set(GRAMMAR_MASTER_LIST.map((g) => g.id)) : null;
  const gramTodayNow = countCompletedToday(getGrammarDoneMap(), Date.now(), validGramIds);
  const gramTargetNow = dailyGrammarTarget();
  const gramTodayDone = gramTodayNow >= gramTargetNow;
  return `
    <div class="flex flex-wrap items-center gap-2 text-xs">
      <button type="button" id="grammarDoneStatBtn" class="min-h-[36px] px-3 py-1.5 rounded-lg bg-jade-subtle border border-secondary/30 text-secondary font-semibold hover:bg-secondary-container transition-colors inline-flex items-center gap-1">
        <span class="material-symbols-outlined text-[15px]" aria-hidden="true">task_alt</span>
        <span>Đã học: <strong id="grammar-done-stat" class="font-code">${fmt(doneCnt)}/${fmt(GRAMMAR_MASTER_LIST.length)}</strong></span>
      </button>
      <span id="grammarTodayGoalPill" class="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border ${gramTodayDone ? 'bg-jade-subtle border-secondary/30 text-secondary font-semibold' : 'bg-paper-card border-border-subtle text-on-surface-variant'}" title="Nhiệm vụ ngữ pháp hàng ngày (có thể đổi ở Trang chủ hoặc Cài đặt)">
        <span class="material-symbols-outlined text-[15px]" aria-hidden="true">${gramTodayDone ? 'check_circle' : 'today'}</span>
        <span>${gramTodayDone ? '✓ Xong mục tiêu ngày' : 'Hôm nay'}: <strong class="font-code ${gramTodayDone ? '' : 'text-on-surface'}">${fmt(gramTodayNow)}/${fmt(gramTargetNow)}</strong></span>
      </span>
      ${notes.length && gramDeck ? `<a href="#thu-muc/${encodeURIComponent(gramDeck.id)}" class="min-h-[36px] inline-flex items-center px-3 py-1.5 rounded-lg bg-paper-card border border-border-subtle text-on-surface-variant hover:border-primary no-underline">
        Thẻ ôn SRS: <strong class="text-on-surface font-code ml-1">${fmt(learning)}/${fmt(notes.length)}</strong>
      </a>` : ''}
      ${due ? `<a href="#hoc" class="min-h-[36px] inline-flex items-center px-3 py-1.5 rounded-lg bg-cinnabar-subtle border border-border-subtle text-primary font-semibold no-underline">
        Đến hạn: <strong class="font-code ml-1">${fmt(due)}</strong> thẻ →
      </a>` : ''}
      <span class="min-h-[36px] inline-flex items-center px-3 py-1.5 rounded-lg bg-paper-card border border-border-subtle text-on-surface-variant">
        Sổ tay: <strong id="grammar-saved-stat" class="text-on-surface font-code ml-1">${fmt(saved)}</strong>
      </span>
    </div>
  `;
}

// Mẫu ngữ pháp soạn thêm (nguồn: du-lieu-tu-vung/ngu-phap/*.json → tools/build_ngu_phap.py → data/ngu-phap.json)
function ensureGrammarData() {
  if (window._grammarDataLoaded) return Promise.resolve(false);
  if (window._grammarDataPromise) return window._grammarDataPromise;
  window._grammarDataPromise = (async () => {
    try {
      const res = await fetch("data/ngu-phap.json", { cache: "no-cache" });
      if (!res.ok) { window._grammarDataPromise = null; return false; }
      const arr = await res.json();
      const ids = new Set(GRAMMAR_MASTER_LIST.map(g => g.id));
      let added = 0;
      for (const it of arr) if (it && it.id && !ids.has(it.id)) { GRAMMAR_MASTER_LIST.push(it); ids.add(it.id); added++; }
      window._grammarDataLoaded = true;
      return added > 0;
    } catch (e) {
      window._grammarDataPromise = null;
      return false;
    }
  })();
  return window._grammarDataPromise;
}

VIEWS["ngu-phap"] = (arg) => {
  if (!window._grammarDataLoaded) {
    ensureGrammarData().then((changed) => {
      if (changed && (location.hash === "#ngu-phap" || location.hash.startsWith("#ngu-phap/"))) {
        let curArg = "";
        if (location.hash.startsWith("#ngu-phap/")) {
          try { curArg = decodeURIComponent(location.hash.slice("#ngu-phap/".length)); }
          catch (e) { curArg = location.hash.slice("#ngu-phap/".length); }
        }
        // Preserve in-progress grammar sentence draft if user is already viewing and typing on this detail card
        const draftZh = document.getElementById("gramSentZh")?.value || "";
        const draftVn = document.getElementById("gramSentVn")?.value || "";
        const onRenderedDetail = Boolean(curArg && !curArg.startsWith("nhom/") && document.getElementById("grammar-spotlight-container") && window.ACTIVE_GRAMMAR_ID === curArg);
        if (onRenderedDetail && (draftZh || draftVn || isUserEditingForm())) return;
        VIEWS["ngu-phap"](curArg);
      }
    });
  }
  loadCustomGrammarNotes();
  try {
    const saved = localStorage.getItem("bookmarked_grammar");
    if (saved) {
      const arr = JSON.parse(saved);
      if (Array.isArray(arr)) window.GRAMMAR_BOOKMARKS = new Set(arr);
    }
  } catch (e) {}

  const isGroupRoute = Boolean(arg && String(arg).startsWith("nhom/"));
  const groupSlug = isGroupRoute ? String(arg).slice(5) : null;

  // TRƯỜNG HỢP 1: TRANG CHI TIẾT MỘT MẪU NGỮ PHÁP (#ngu-phap/:id)
  if (arg && !isGroupRoute) {
    const item = GRAMMAR_MASTER_LIST.find(g => g.id === arg);
    if (item) {
      window.ACTIVE_GRAMMAR_ID = item.id;
      const grp = grammarGroupMeta(item.levelGroup);
      const siblings = GRAMMAR_MASTER_LIST.filter(g => g.levelGroup === item.levelGroup);
      const idx = siblings.indexOf(item);
      const prev = siblings[idx - 1], next = siblings[idx + 1];
      const validGramIds = window._grammarDataLoaded ? new Set(GRAMMAR_MASTER_LIST.map((g) => g.id)) : null;
      const gramTodayNow = countCompletedToday(getGrammarDoneMap(), Date.now(), validGramIds);
      const gramTargetNow = dailyGrammarTarget();
      const gramTodayDone = gramTodayNow >= gramTargetNow;
      setView(`
        <div class="max-w-4xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-md w-full">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1.5 flex-wrap text-sm">
              <a href="#ngu-phap" data-gram-reset-root class="min-h-[38px] px-3 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface font-semibold inline-flex items-center gap-1 no-underline whitespace-nowrap">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_back</span>
                <span>Nhóm ngữ pháp</span>
              </a>
              <span class="text-outline">/</span>
              <a href="#ngu-phap/nhom/${encodeURIComponent(grp.slug)}" class="min-h-[36px] inline-flex items-center px-1.5 text-primary hover:underline font-semibold no-underline">${esc(grp.shortLabel)}</a>
              <span class="text-xs font-code text-outline">(${idx + 1}/${siblings.length})</span>
              <span id="grammarTodayGoalPill" class="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs ${gramTodayDone ? 'bg-jade-subtle border-secondary/30 text-secondary font-semibold' : 'bg-paper-card border-border-subtle text-on-surface-variant'}" title="Nhiệm vụ ngữ pháp hàng ngày">
                <span class="material-symbols-outlined text-[15px]" aria-hidden="true">${gramTodayDone ? 'check_circle' : 'today'}</span>
                <span>${gramTodayDone ? '✓ Xong mục tiêu ngày' : 'Hôm nay'}: <strong class="font-code ${gramTodayDone ? '' : 'text-on-surface'}">${fmt(gramTodayNow)}/${fmt(gramTargetNow)}</strong></span>
              </span>
            </div>
            <div class="flex items-center gap-2 text-xs sm:text-sm max-w-full flex-wrap">
              ${prev ? `<a href="#ngu-phap/${encodeURIComponent(prev.id)}" class="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-border-subtle bg-paper-card hover:bg-surface-container no-underline text-on-surface max-w-[44vw] sm:max-w-[210px] min-w-0" title="${esc(prev.name)}"><span class="shrink-0" aria-hidden="true">←</span><span class="truncate">${esc(prev.name)}</span></a>` : ""}
              ${next ? `<a href="#ngu-phap/${encodeURIComponent(next.id)}" class="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-border-subtle bg-paper-card hover:bg-surface-container no-underline text-on-surface max-w-[44vw] sm:max-w-[210px] min-w-0" title="${esc(next.name)}"><span class="truncate">${esc(next.name)}</span><span class="shrink-0" aria-hidden="true">→</span></a>` : ""}
            </div>
          </div>
          <article class="gram-detail-card ${grp.tier} p-4 sm:p-space-lg" id="grammar-spotlight-container">
            ${renderSpotlightContent(item)}
          </article>
        </div>
      `);
      bindSpotlightEvents(document.getElementById("grammar-spotlight-container"), item);
      document.querySelectorAll("[data-gram-reset-root]").forEach((el) => {
        el.onclick = () => {
          window.GRAMMAR_STATUS_FILTER = "all";
          window.GRAMMAR_SEARCH_QUERY = "";
        };
      });
      return;
    }
  }

  // TRƯỜNG HỢP 2: TỔNG QUAN 5 NHÓM NGỮ PHÁP (#ngu-phap) HOẶC MỞ NHÓM (#ngu-phap/nhom/:slug)
  const currentParent = (groupSlug && groupSlug !== "all") ? (GRAMMAR_GROUP_BY_SLUG.get(groupSlug) || null) : null;
  const currentGroupKey = groupSlug === "all" ? "all" : (currentParent ? currentParent.key : null);
  window.ACTIVE_GRAMMAR_GROUP_KEY = currentGroupKey;
  window.ACTIVE_GRAMMAR_FILTER = currentGroupKey || "all";

  const countByKey = (k) => k === "all" ? GRAMMAR_MASTER_LIST.length : GRAMMAR_MASTER_LIST.filter(g => g.levelGroup === k).length;
  const pillCls = (on) => on
    ? "grammar-tab-btn min-h-[36px] inline-flex items-center px-3 py-1.5 rounded-full bg-primary-container text-on-primary font-label-sm text-xs font-semibold whitespace-nowrap shadow-sm transition-colors no-underline"
    : "grammar-tab-btn min-h-[36px] inline-flex items-center px-3 py-1.5 rounded-full bg-paper-card text-on-surface-variant hover:bg-paper-muted font-label-sm text-xs font-medium whitespace-nowrap border border-border-subtle transition-colors no-underline";

  const parentItems = currentParent ? GRAMMAR_MASTER_LIST.filter(g => g.levelGroup === currentParent.key) : [];
  const parentSaved = currentParent ? parentItems.filter(g => window.GRAMMAR_BOOKMARKS.has(g.id)).length : 0;
  const parentDone = currentParent ? activeGrammarDoneCount(parentItems) : 0;
  const curStatus = window.GRAMMAR_STATUS_FILTER || "all";

  setView(`
    <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-lg w-full">
      <!-- Compact Header -->
      <section class="flex flex-col md:flex-row md:items-end justify-between gap-space-md pb-space-md border-b border-border-subtle">
        <div>
          <h1 class="font-display text-2xl md:text-3xl text-on-surface font-semibold tracking-tight font-serif m-0">
            Học Ngữ pháp tiếng Hoa Phồn thể <span class="text-outline font-normal text-xl" lang="zh-Hant">文法</span>
          </h1>
          <p class="font-body-sm text-sm text-on-surface-variant mt-1 mb-0">
            Chia gọn thành 5 nhóm theo Band TOCFL (A1/A2, B1, B2, C) và khẩu ngữ Đài Loan.
          </p>
        </div>
        <div class="flex items-center gap-2 flex-wrap w-full md:w-auto">
          <a href="#luyen-bay/ngu-phap" id="grammarTrapShortcut" class="min-h-[44px] px-3.5 py-2 rounded-xl bg-cinnabar-subtle border border-primary/25 text-xs font-semibold text-primary hover:bg-primary-container hover:text-on-primary transition-colors no-underline inline-flex items-center gap-1.5 whitespace-nowrap">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">rule</span>
            <span>Luyện bắt lỗi ngữ pháp →</span>
          </a>
          <div class="relative flex-1 md:flex-none md:w-72 min-w-[200px]">
            <span class="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-outline pointer-events-none" aria-hidden="true">search</span>
            <input class="w-full h-11 pl-9 pr-3 rounded-xl bg-paper-card text-on-surface text-sm placeholder:text-outline border border-border-subtle focus:outline-none focus:border-primary" placeholder="${currentParent ? `Tìm trong ${esc(currentParent.shortLabel)}…` : `Tìm ${GRAMMAR_MASTER_LIST.length} mẫu câu (把, B2…)`}" type="search" id="grammarSearchInput" value="${esc(window.GRAMMAR_SEARCH_QUERY || "")}" oninput="filterGrammarSearch(this.value)" onsearch="filterGrammarSearch(this.value)"/>
          </div>
        </div>
      </section>

      <!-- Band Level Filter Bar + Completion Status Filter + Compact Stats -->
      <div class="flex flex-col gap-2.5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="flex items-center gap-1.5 flex-wrap">
            <a href="#ngu-phap" class="${pillCls(!currentGroupKey)}" data-gband="root">Nhóm ngữ pháp (${GRAMMAR_GROUPS.length})</a>
            ${GRAMMAR_GROUPS.map((g) => `<a href="#ngu-phap/nhom/${encodeURIComponent(g.slug)}" class="${pillCls(currentGroupKey === g.key)}" data-gband="${esc(g.slug)}">${esc(g.shortLabel)} (${countByKey(g.key)})</a>`).join("")}
            <a href="#ngu-phap/nhom/all" class="${pillCls(currentGroupKey === "all")}" data-gband="all">Tất cả (${GRAMMAR_MASTER_LIST.length})</a>
          </div>
          ${grammarStatsHTML()}
        </div>
        <div class="flex items-center gap-1.5 flex-wrap">
          <span class="text-xs font-bold text-outline uppercase mr-0.5">Trạng thái:</span>
          <button type="button" data-gram-status="all" aria-pressed="${curStatus === 'all'}">Tất cả (<span id="gramStatusAllCount" class="font-code">0</span>)</button>
          <button type="button" data-gram-status="done" aria-pressed="${curStatus === 'done'}"><span class="material-symbols-outlined text-[15px]" aria-hidden="true">check_circle</span>Đã hoàn thành (<span id="gramStatusDoneCount" class="font-code">0</span>)</button>
          <button type="button" data-gram-status="todo" aria-pressed="${curStatus === 'todo'}">Chưa học (<span id="gramStatusTodoCount" class="font-code">0</span>)</button>
        </div>
      </div>

      <!-- Main 2-Column Layout -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
        <div class="lg:col-span-8 flex flex-col gap-space-md">
          ${currentParent ? `
            <div class="home-band-card vocab-parent-banner ${currentParent.tier} !flex-col sm:!flex-row sm:items-center !justify-between !gap-3">
              <span class="home-band-watermark" aria-hidden="true" lang="zh-Hant">${esc(currentParent.mark)}</span>
              <div class="flex items-start gap-3 min-w-0 relative z-10">
                <img src="${currentParent.img}" alt="" width="56" height="56" loading="lazy" class="home-band-avatar" onerror="this.onerror=null;this.src='img/icon-192.png'">
                <div class="min-w-0">
                  <div class="flex items-center gap-2 flex-wrap">
                    <h2 class="font-headline-md text-lg font-bold text-on-surface m-0">${esc(currentParent.title)}</h2>
                    <span class="home-band-tier-pill">${fmt(parentItems.length)} mẫu câu</span>
                  </div>
                  <p class="text-xs text-on-surface-variant m-0 mt-0.5">${esc(currentParent.sub)}</p>
                </div>
              </div>
              <div class="flex items-center justify-between sm:justify-end gap-2 flex-wrap shrink-0 relative z-10">
                <span id="gramBannerDone" class="home-band-status-pill bg-jade-subtle text-secondary font-code">✓ ${fmt(parentDone)}/${fmt(parentItems.length)} hoàn thành</span>
                <span id="gramBannerBookmarked" class="home-band-status-pill bg-amber-subtle text-tertiary">${fmt(parentSaved)} đã lưu</span>
                <a href="#ngu-phap" data-gram-reset-root class="min-h-[40px] px-3 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-semibold inline-flex items-center gap-1 no-underline whitespace-nowrap">
                  <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_back</span><span>Quay lại</span>
                </a>
              </div>
            </div>
          ` : (currentGroupKey === "all" ? `
            <div class="flex items-center justify-between gap-2 flex-wrap text-xs text-on-surface-variant">
              <span>Đang hiển thị toàn bộ <strong class="text-on-surface">${fmt(GRAMMAR_MASTER_LIST.length)} mẫu câu ngữ pháp</strong>.</span>
              <a href="#ngu-phap" data-gram-reset-root class="min-h-[36px] text-primary hover:underline font-semibold inline-flex items-center gap-1 no-underline">
                <span class="material-symbols-outlined text-[15px]" aria-hidden="true">arrow_back</span>Thu gọn về ${GRAMMAR_GROUPS.length} nhóm
              </a>
            </div>
          ` : "")}

          <section class="flex flex-col gap-4" id="grammar-cards-grid"></section>
        </div>

        <!-- Compact Sticky Sidebar -->
        <aside class="lg:col-span-4 lg:sticky lg:top-24 flex flex-col gap-space-md w-full">
          <div class="bg-paper-card rounded-2xl p-space-md shadow-sm border border-border-subtle" id="sidebar-grammar-progress"></div>

          <div class="bg-paper-card rounded-2xl p-space-md shadow-sm border border-border-subtle">
            <div class="flex items-center justify-between pb-2 border-b border-border-subtle">
              <h3 class="font-headline-md text-sm text-on-surface font-semibold font-serif flex items-center gap-1.5 m-0">
                <span class="material-symbols-outlined text-primary text-[18px]" aria-hidden="true">stylus_note</span>
                Sổ tay ngữ pháp của bạn
              </h3>
              <span class="px-2 py-0.5 rounded-full bg-paper-base text-on-surface-variant font-code text-xs font-semibold" id="sidebar-notebook-count">0 mục</span>
            </div>
            <div class="mt-2.5 space-y-1.5 max-h-[340px] overflow-y-auto custom-scrollbar pr-0.5" id="sidebar-notebook-items"></div>
            <button type="button" class="w-full min-h-[40px] mt-3 py-2 rounded-xl border border-dashed border-outline/50 hover:border-primary text-on-surface-variant hover:text-primary font-label-md text-xs font-semibold transition-colors flex items-center justify-center gap-1" onclick="promptAddGrammarNote()">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">edit_note</span>
              <span>Thêm ghi chú mới</span>
            </button>
            <form id="grammarInlineAddBox" class="mt-3 p-3 rounded-xl bg-surface-container-low border border-border-subtle flex flex-col gap-2" hidden>
              <input type="text" id="gramAddName" required placeholder="Tên mẫu câu (vd: 連…也/都…)" class="w-full px-3 py-2 rounded-lg bg-paper-card border border-border-subtle text-xs text-on-surface">
              <input type="text" id="gramAddFormula" placeholder="Công thức (vd: 連 + N + 也/都 + V)" class="w-full px-3 py-2 rounded-lg bg-paper-card border border-border-subtle text-xs font-code text-on-surface">
              <textarea id="gramAddNote" rows="2" placeholder="Ghi chú cách dùng hoặc lưu ý thi cử..." class="w-full px-3 py-2 rounded-lg bg-paper-card border border-border-subtle text-xs text-on-surface resize-y"></textarea>
              <div class="flex items-center justify-end gap-2">
                <button type="button" id="gramAddCancel" class="min-h-[36px] px-3 py-1.5 rounded-lg bg-surface-container text-xs text-on-surface-variant">Hủy</button>
                <button type="submit" class="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-primary-container hover:bg-primary text-white text-xs font-semibold">Lưu ghi chú</button>
              </div>
            </form>
          </div>

          <details open class="bg-paper-card rounded-2xl p-space-md shadow-sm border border-border-subtle">
            <summary class="cursor-pointer select-none flex items-center gap-2 font-headline-md text-sm font-semibold text-on-surface font-serif">
              <span class="material-symbols-outlined text-primary text-[18px]" aria-hidden="true">lightbulb</span>
              Mẹo thi TOCFL Band B
            </summary>
            <div class="mt-3 space-y-2 text-xs text-on-surface-variant leading-relaxed">
              <div class="p-2.5 rounded-lg bg-paper-base border border-border-subtle">
                <strong class="text-primary block">1. Bẫy liên từ tương phản</strong>
                Chú ý cặp <strong class="text-on-surface">儘管…卻/還是</strong> và <strong class="text-on-surface">固然…但是</strong>.
              </div>
              <div class="p-2.5 rounded-lg bg-paper-base border border-border-subtle">
                <strong class="text-secondary block">2. Thời gian &amp; Địa điểm trước hành động</strong>
                Cụm <strong class="text-on-surface">在 + Địa điểm</strong> luôn đứng trước động từ chính.
              </div>
              <div class="p-2.5 rounded-lg bg-paper-base border border-border-subtle">
                <strong class="text-tertiary block">3. Bổ ngữ kết quả vs khả năng</strong>
                Phân biệt <strong class="text-on-surface">看懂</strong> (đã hiểu) với <strong class="text-on-surface">看得懂 / 看不懂</strong> (có thể / không thể hiểu).
              </div>
            </div>
          </details>
        </aside>
      </div>
    </div>
  `);

  const addForm = $("#grammarInlineAddBox");
  const addCancel = $("#gramAddCancel");
  if (addCancel && addForm) addCancel.onclick = () => { addForm.hidden = true; };
  if (addForm) {
    addForm.onsubmit = (e) => {
      e.preventDefault();
      const name = ($("#gramAddName")?.value || "").trim();
      if (!name) return;
      const formula = ($("#gramAddFormula")?.value || "").trim();
      const note = ($("#gramAddNote")?.value || "").trim();
      const customId = "custom_" + Date.now();
      GRAMMAR_MASTER_LIST.push({
        id: customId,
        name,
        zh: Array.from(name)[0] || "語",
        formula: formula || name,
        band: "Cá nhân",
        levelGroup: "Khẩu ngữ",
        freq: "Tự tạo",
        summary: note || "Mẫu ngữ pháp tự ghi chú vào sổ tay cá nhân.",
        cond1: { title: "Ghi chú cá nhân", desc: note || "Cần ôn tập thường xuyên." },
        cond2: { title: "Cấu trúc áp dụng", desc: formula || "Áp dụng trong bài đọc và hội thoại." },
        wrong: { zh: "", py: "", reason: "Chưa ghi nhận lỗi sai." },
        correct: { zh: name, py: "", reason: "Mẫu câu do bạn tự bổ sung." },
        examples: [],
        quiz: { q: name, opts: [{ key: "ok", label: "Đã thuộc", correct: true, explain: "Tuyệt vời!" }] }
      });
      saveCustomGrammarNotes();
      window.GRAMMAR_BOOKMARKS.add(customId);
      try { localStorage.setItem("bookmarked_grammar", JSON.stringify(Array.from(window.GRAMMAR_BOOKMARKS))); } catch (err) {}
      addForm.reset();
      addForm.hidden = true;
      VIEWS["ngu-phap"](arg);
      showToast(`Đã thêm ghi chú "${name}" vào sổ tay!`);
    };
  }

  document.querySelectorAll("[data-gram-status]").forEach((btn) => {
    btn.onclick = () => setGrammarStatusFilter(btn.dataset.gramStatus);
  });
  const doneStatBtn = document.getElementById("grammarDoneStatBtn");
  if (doneStatBtn) {
    doneStatBtn.onclick = () => {
      const inSpecificGroup = Boolean(window.ACTIVE_GRAMMAR_GROUP_KEY && window.ACTIVE_GRAMMAR_GROUP_KEY !== "all");
      if (inSpecificGroup) {
        window.GRAMMAR_SEARCH_QUERY = "";
        window.GRAMMAR_STATUS_FILTER = "done";
        location.hash = "#ngu-phap/nhom/all";
        return;
      }
      setGrammarStatusFilter(window.GRAMMAR_STATUS_FILTER === "done" ? "all" : "done");
      document.getElementById("grammar-cards-grid")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
  }
  document.querySelectorAll('[data-gband="root"], [data-gram-reset-root]').forEach((el) => {
    el.onclick = () => {
      let changed = false;
      if (window.GRAMMAR_SEARCH_QUERY) {
        window.GRAMMAR_SEARCH_QUERY = "";
        const inp = document.getElementById("grammarSearchInput");
        if (inp) inp.value = "";
        changed = true;
      }
      if (window.GRAMMAR_STATUS_FILTER && window.GRAMMAR_STATUS_FILTER !== "all") {
        window.GRAMMAR_STATUS_FILTER = "all";
        changed = true;
      }
      if (changed && (location.hash === "#ngu-phap" || !location.hash)) {
        syncGrammarStatusBarUI();
        updateGrammarGrid();
      }
    };
  });

  syncGrammarStatusBarUI();
  updateGrammarGrid();
  renderSidebarGrammarProgress();
  renderSidebarNotebook();
};

// =========================================================================
// 4b. PHÒNG ĐỌC HIỂU ĐÀI LOAN (C1: Graded Reader + Tap-to-Lookup + CPM Timer)
// =========================================================================
window._READING_PASSAGES = window._READING_PASSAGES || null;
window._readingLoadPromise = null;
async function getReadingPassages() {
  if (Array.isArray(window._READING_PASSAGES) && window._READING_PASSAGES.length) {
    return window._READING_PASSAGES;
  }
  if (!window._readingLoadPromise) {
    window._readingLoadPromise = getJSON("data/reading_passages.json")
      .then((arr) => {
        if (Array.isArray(arr) && arr.length) window._READING_PASSAGES = arr;
        return window._READING_PASSAGES || [];
      })
      .catch((err) => {
        console.error("Failed to load reading passages:", err);
        window._readingLoadPromise = null;
        return [];
      });
  }
  return window._readingLoadPromise;
}

function getReadingSaved() {
  if (!isPlainObj(S.settings)) S.settings = {};
  if (!isPlainObj(S.settings.reading)) S.settings.reading = {};
  const r = S.settings.reading;
  if (!isPlainObj(r.completed)) r.completed = {};
  if (!isPlainObj(r.completedRemoved)) r.completedRemoved = {};
  if (!isPlainObj(r.bestCpm)) r.bestCpm = {};
  if (!isPlainObj(r.quizBest)) r.quizBest = {};
  return r;
}

function readingHanCount(passage) {
  const full = (passage && Array.isArray(passage.paragraphs))
    ? passage.paragraphs.map((p) => p.zh || "").join("")
    : "";
  return hanOnly(full).length;
}

function segmentReadingParagraph(zh, passage) {
  const gramMap = new Map();
  for (const gp of (passage && passage.grammarPoints) || []) {
    for (const tk of (gp.tokens || [])) {
      if (tk && !gramMap.has(tk)) gramMap.set(tk, gp);
    }
  }
  const vocabMap = new Map();
  for (const v of (passage && passage.vocab) || []) {
    if (v && v.w && !vocabMap.has(v.w)) vocabMap.set(v.w, v);
  }
  const chars = [...String(zh || "")];
  // Pre-pin multi-char curated vocab & grammar tokens so greedy left-hand dictionary matches never swallow them
  const pinnedAt = new Map();
  const pinnedCover = new Set();
  for (let k = 0; k < chars.length; ) {
    if (!isHan(chars[k])) { k++; continue; }
    let pin = null;
    const maxL = Math.min(8, chars.length - k);
    for (let L = maxL; L >= 2; L--) {
      const w = chars.slice(k, k + L).join("");
      if (gramMap.has(w)) {
        pin = { t: w, kind: "gram", gram: gramMap.get(w), vocab: vocabMap.get(w) || null, n: S.noteByWord.get(w) || null, len: L };
        break;
      }
      if (vocabMap.has(w)) {
        pin = { t: w, kind: "vocab", gram: null, vocab: vocabMap.get(w), n: S.noteByWord.get(w) || null, len: L };
        break;
      }
    }
    if (pin) {
      pinnedAt.set(k, pin);
      for (let p = k; p < k + pin.len; p++) pinnedCover.add(p);
      k += pin.len;
    } else {
      k++;
    }
  }

  const out = [];
  let i = 0;
  while (i < chars.length) {
    if (!isHan(chars[i])) {
      let j = i + 1;
      while (j < chars.length && !isHan(chars[j])) j++;
      out.push({ t: chars.slice(i, j).join(""), kind: "punct" });
      i = j;
      continue;
    }
    if (pinnedAt.has(i)) {
      const p = pinnedAt.get(i);
      out.push({ t: p.t, kind: p.kind, gram: p.gram, vocab: p.vocab, n: p.n });
      i += p.len;
      continue;
    }
    // Compute max safe Han length before hitting non-Han or a pinned curated span
    let maxSafeL = 0;
    while (maxSafeL < 8 && i + maxSafeL < chars.length && isHan(chars[i + maxSafeL]) && !pinnedCover.has(i + maxSafeL)) {
      maxSafeL++;
    }
    let hit = null;
    // 1. Multi-char TOCFL vocab notes (longest first) — prevents 1-char grammar tokens from splitting compounds like 一直/就是/才能
    for (let L = maxSafeL; L >= 2; L--) {
      const w = chars.slice(i, i + L).join("");
      const n = S.noteByWord.get(w);
      if (n) { hit = { t: w, kind: "word", gram: null, vocab: null, n }; break; }
    }
    // 2. Multi-char CC-CEDICT words (with 1-char lookahead so weak 2-char CEDICT matches like 在台/還清 don't split TOCFL words like 台灣/清楚)
    if (!hit && S.ced) {
      for (let L = maxSafeL; L >= 2; L--) {
        const w = chars.slice(i, i + L).join("");
        if (!S.ced.has(w)) continue;
        if (L === 2 && i + 2 < chars.length && isHan(chars[i + 2]) && !pinnedCover.has(i + 1) && !pinnedCover.has(i + 2)) {
          const next2 = chars.slice(i + 1, i + 3).join("");
          if (S.noteByWord.has(next2)) continue;
        }
        hit = { t: w, kind: "word", gram: null, vocab: null, n: null };
        break;
      }
    }
    // 3. Single-char fallback (1-char grammar marker, 1-char curated vocab, or single Hanzi)
    if (!hit) {
      const ch = chars[i];
      if (gramMap.has(ch)) {
        hit = { t: ch, kind: "gram", gram: gramMap.get(ch), vocab: vocabMap.get(ch) || null, n: S.noteByWord.get(ch) || null };
      } else if (vocabMap.has(ch)) {
        hit = { t: ch, kind: "vocab", gram: null, vocab: vocabMap.get(ch), n: S.noteByWord.get(ch) || null };
      } else {
        hit = { t: ch, kind: "word", gram: null, vocab: null, n: S.noteByWord.get(ch) || null };
      }
    }
    out.push(hit);
    i += [...hit.t].length;
  }
  return out;
}

VIEWS["doc-hieu"] = async (arg) => {
  const renderSeq = (window._readRenderSeq = (window._readRenderSeq || 0) + 1);
  if (window._readTimer) { clearInterval(window._readTimer); window._readTimer = null; }
  window._readAudioSeq = (window._readAudioSeq || 0) + 1;
  window._stopReadAudio = null;
  if (window._speakReflexTimer) { clearInterval(window._speakReflexTimer); window._speakReflexTimer = null; }
  window._speakSeq = (window._speakSeq || 0) + 1;
  if (typeof window._flushSpeakSwapSave === "function") { try { window._flushSpeakSwapSave(); } catch (e) {} }
  window._flushSpeakSwapSave = null;
  if (typeof window._stopSpeakMic === "function") { try { window._stopSpeakMic({ silent: true, clearUrl: true }); } catch (e) {} }
  window._stopSpeakMic = null;
  window._stopSpeakPlayback = null;
  if (typeof window._flushWriteDraftSave === "function") { try { window._flushWriteDraftSave(); } catch (e) {} }
  window._flushWriteDraftSave = null;
  window._writeRenderSeq = (window._writeRenderSeq || 0) + 1;
  window._writeCharSeq = (window._writeCharSeq || 0) + 1;

  if (!S.readUI) {
    S.readUI = {
      bandFilter: "all",
      statusFilter: "all",
      searchQuery: "",
      showHighlight: true,
      showPinyin: false,
      showTrans: false,
      fontSize: "md",
      speed: 1.0,
      quizState: {}
    };
  }
  const ui = S.readUI;
  const passages = await getReadingPassages();
  if (window._readRenderSeq !== renderSeq) return;
  const curH = location.hash || "";
  if (curH !== "#doc-hieu" && !curH.startsWith("#doc-hieu/")) return;

  if (!passages.length) {
    setView(`
      <div class="max-w-4xl mx-auto px-margin-mobile md:px-margin py-space-xl">
        <div class="bg-paper-card rounded-2xl p-space-xl border border-border-subtle text-center flex flex-col items-center gap-3">
          <span class="material-symbols-outlined text-[36px] text-primary" aria-hidden="true">auto_stories</span>
          <h1 class="font-headline-md text-xl font-bold text-on-surface m-0">Chưa tải được kho bài đọc hiểu</h1>
          <p class="text-sm text-on-surface-variant m-0">Vui lòng kiểm tra kết nối mạng và thử tải lại trang.</p>
          <a href="#trang-chu" class="min-h-[40px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-xs font-semibold no-underline inline-flex items-center">Về Trang chủ</a>
        </div>
      </div>
    `);
    return;
  }

  const saved = getReadingSaved();
  const saveReading = () => {
    saveSettings().catch((err) => console.error("Failed to save reading progress:", err));
    if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
  };
  const BAND_META = {
    A2: { label: "Band A · A2", tier: "tier-a" },
    B1: { label: "Band B · B1", tier: "tier-b" },
    B2: { label: "Band B · B2", tier: "tier-indigo" },
    C:  { label: "Band C · C1–C2", tier: "tier-c" }
  };

  const selectedId = arg ? String(arg).trim() : "";
  const passage = selectedId ? passages.find((p) => p.id === selectedId) : null;
  if (selectedId && !passage) {
    showToast("Không tìm thấy bài đọc yêu cầu.");
    try { history.replaceState(null, "", "#doc-hieu"); } catch (e) {}
  }

  // ===================== MODE 1: PASSAGE READER (#doc-hieu/:id) =====================
  if (passage) {
    const meta = BAND_META[passage.band] || BAND_META.B1;
    const hanTotal = readingHanCount(passage);
    const isDone = Boolean(saved.completed[passage.id]);
    const bestCpm = Number(saved.bestCpm[passage.id]) || 0;
    const quizBest = Number(saved.quizBest[passage.id]) || 0;
    const pIdx = passages.indexOf(passage);
    const nextPassage = passages[pIdx + 1] || passages.find((p) => !saved.completed[p.id] && p.id !== passage.id) || null;
    const prevPassage = pIdx > 0 ? passages[pIdx - 1] : null;
    const vocabByWord = new Map((passage.vocab || []).map((v) => [v.w, v]));
    const gramByToken = new Map();
    for (const gp of (passage.grammarPoints || [])) {
      for (const tk of (gp.tokens || [])) if (tk && !gramByToken.has(tk)) gramByToken.set(tk, gp);
    }

    const renderParagraphsHTML = () => (passage.paragraphs || []).map((para, pIndex) => {
      const toks = segmentReadingParagraph(para.zh, passage);
      const tokensHTML = toks.map((tk) => {
        if (tk.kind === "punct") return `<span>${esc(tk.t)}</span>`;
        const cls = tk.kind === "gram" ? "read-tok is-gram" : (tk.kind === "vocab" ? "read-tok is-vocab" : "read-tok");
        const py = ui.showPinyin
          ? ((tk.vocab && tk.vocab.py) || (tk.n && itemOf(tk.n).py) || (typeof pinyinProOf === "function" ? pinyinProOf(tk.t) : ""))
          : "";
        const inner = (ui.showPinyin && py) ? `<ruby>${esc(tk.t)}<rt>${esc(py)}</rt></ruby>` : esc(tk.t);
        return `<button type="button" class="${cls}" data-read-tok="${esc(tk.t)}" aria-pressed="false">${inner}</button>`;
      }).join("");
      return `
        <div class="read-para flex flex-col gap-2" data-read-para="${pIndex}">
          <div class="leading-loose" lang="zh-Hant">${tokensHTML}</div>
          <div class="read-trans-box text-sm text-on-surface-variant font-sans leading-relaxed pt-2 border-t border-border-subtle/70 ${ui.showTrans ? "" : "hidden"}">${esc(para.vn || "")}</div>
        </div>
      `;
    }).join("");

    const questions = Array.isArray(passage.questions) ? passage.questions : [];
    const optLetters = ["A", "B", "C", "D"];

    const renderQuizHTML = () => {
      const qPicked = ui.quizState[passage.id] || {};
      return questions.map((q, qi) => {
        const chosen = qPicked[qi];
        const answered = typeof chosen === "number";
        return `
        <div class="p-3.5 rounded-xl bg-paper-base border border-border-subtle flex flex-col gap-2.5" data-read-q="${qi}">
          <div class="flex items-start gap-2">
            <span class="w-6 h-6 rounded-full bg-primary-container text-on-primary font-code text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">${qi + 1}</span>
            <p class="font-serif text-base font-semibold text-on-surface m-0 leading-snug" lang="zh-Hant">${esc(q.q)}</p>
          </div>
          <div class="flex flex-col gap-1.5">
            ${(q.opts || []).map((opt, oi) => {
              let cls = "read-quiz-opt";
              if (answered) {
                if (oi === q.ans) cls += " is-correct";
                else if (oi === chosen) cls += " is-wrong";
              }
              return `
                <button type="button" class="${cls}" data-read-qidx="${qi}" data-read-oidx="${oi}" ${answered ? "disabled" : ""}>
                  <span class="w-6 h-6 rounded-md bg-surface-container text-on-surface-variant font-code text-xs font-bold inline-flex items-center justify-center shrink-0">${optLetters[oi] || oi + 1}</span>
                  <span class="font-serif text-sm sm:text-base flex-1" lang="zh-Hant">${esc(opt)}</span>
                </button>
              `;
            }).join("")}
          </div>
          ${answered ? `
            <div class="p-2.5 rounded-lg text-xs leading-relaxed ${chosen === q.ans ? "bg-jade-subtle text-secondary border border-secondary/20" : "bg-cinnabar-subtle text-primary border border-primary/20"}" role="status">
              <strong>${chosen === q.ans ? "✓ Chính xác!" : "✕ Chưa đúng."}</strong> ${esc(q.explain || "")}
            </div>
          ` : ""}
        </div>
      `;
      }).join("");
    };

    const renderVocabListHTML = () => (passage.vocab || []).map((v) => {
      const inBox = Boolean(S.noteByWord && S.noteByWord.has(v.w) && S.settings && S.settings.extra && S.settings.extra[v.w]);
      return `
        <div class="p-2.5 rounded-xl bg-paper-base border border-border-subtle flex items-center justify-between gap-2 min-w-0">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 flex-wrap">
              <button type="button" class="font-serif text-sm font-bold text-on-surface hover:text-primary bg-transparent border-0 p-0 cursor-pointer text-left" data-read-tok="${esc(v.w)}" lang="zh-Hant">${esc(v.w)}</button>
              <span class="font-code text-xs text-primary">${esc(v.py || "")}</span>
            </div>
            <span class="text-xs text-on-surface-variant block truncate" title="${esc(v.vn || "")}">${esc(v.vn || "")}</span>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" class="w-10 h-10 rounded-full bg-paper-card text-on-surface-variant hover:text-primary hover:bg-cinnabar-subtle flex items-center justify-center border border-border-subtle transition-colors" data-say="${esc(v.w)}" data-rate="0.92" title="Phát âm" aria-label="Phát âm ${esc(v.w)}">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
            </button>
            <button type="button" class="w-10 h-10 rounded-full ${inBox ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-paper-card text-on-surface-variant hover:text-secondary hover:bg-jade-subtle border-border-subtle"} flex items-center justify-center border transition-colors" data-read-save-vocab="${esc(v.w)}" title="${inBox ? "Đã có trong Sổ từ" : "Lưu vào Sổ từ SRS"}" aria-label="${inBox ? "Đã lưu " + esc(v.w) : "Lưu " + esc(v.w) + " vào sổ từ"}">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">${inBox ? "bookmark_added" : "bookmark_add"}</span>
            </button>
          </div>
        </div>
      `;
    }).join("");

    setView(`
      <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-md w-full">
        <!-- Compact Reader Top Bar -->
        <section class="dicta-tier-scope ${meta.tier} flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-border-subtle">
          <div class="flex items-center gap-2 flex-wrap min-w-0">
            <a href="#doc-hieu" class="min-h-[40px] px-3 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs sm:text-sm font-semibold inline-flex items-center gap-1 no-underline whitespace-nowrap transition-colors">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_back</span>
              <span>Danh sách bài đọc</span>
            </a>
            <span class="home-band-tier-pill">${esc(passage.bandLabel || passage.band)}</span>
            <span class="home-band-status-pill bg-paper-card text-on-surface-variant border border-border-subtle font-code">${fmt(hanTotal)} chữ Hán</span>
            ${bestCpm > 0 ? `<span id="readBestCpmBadge" class="home-band-status-pill bg-amber-subtle text-tertiary border border-tertiary/30 font-code">Kỷ lục: ${fmt(bestCpm)} chữ/phút</span>` : `<span id="readBestCpmBadge" class="hidden home-band-status-pill bg-amber-subtle text-tertiary border border-tertiary/30 font-code"></span>`}
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <button type="button" id="btnReadMarkDone" aria-pressed="${isDone}" class="min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${isDone ? "bg-secondary text-white border-secondary shadow-sm" : "bg-paper-card hover:bg-jade-subtle text-on-surface hover:text-secondary border-border-subtle"}">
              <span class="material-symbols-outlined text-[17px]" aria-hidden="true">${isDone ? "check_circle" : "task_alt"}</span>
              <span id="btnReadMarkDoneLabel">${isDone ? "Đã hoàn thành" : "Đánh dấu đã đọc"}</span>
            </button>
          </div>
        </section>

        <!-- Main 8 + 4 Grid -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
          <div class="lg:col-span-8 flex flex-col gap-space-md min-w-0">
            <article class="dicta-lesson-card read-article-card ${meta.tier} p-4 sm:p-space-lg flex flex-col gap-space-md">
              <!-- Passage Title -->
              <div class="flex flex-col gap-1 pb-3 border-b border-border-subtle">
                <span class="text-xs font-semibold text-on-surface-variant">${esc(passage.categoryName || "Đọc hiểu Đài Loan")}</span>
                <h1 class="font-headline-lg text-2xl sm:text-3xl font-bold text-on-surface font-serif m-0 leading-snug" lang="zh-Hant">${esc(passage.title)}</h1>
                <p class="text-sm text-on-surface-variant m-0">${esc(passage.titleVn || "")}</p>
              </div>

              <!-- Reading Speed Timer & Audio Follow-Along Deck -->
              <div class="p-3 rounded-xl bg-surface-container-low border border-border-subtle flex flex-col gap-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2 flex-wrap">
                    <button type="button" id="btnReadTimer" aria-pressed="false" class="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition-colors">
                      <span class="material-symbols-outlined text-[18px]" id="iconReadTimer" aria-hidden="true">timer</span>
                      <span id="labelReadTimer">Bắt đầu bấm giờ đọc</span>
                    </button>
                    <span id="readTimerClock" class="hidden px-2.5 py-1 rounded-lg bg-paper-card border border-border-subtle font-code text-xs font-bold text-primary">0:00</span>
                    <span id="readCpmResult" class="text-xs font-semibold text-secondary" role="status"></span>
                  </div>
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <button type="button" id="btnReadAudioAll" aria-pressed="false" class="min-h-[40px] px-3 py-1.5 rounded-xl bg-jade-subtle hover:bg-secondary text-secondary hover:text-white border border-secondary/30 text-xs font-semibold inline-flex items-center gap-1 transition-colors">
                      <span class="material-symbols-outlined text-[17px]" aria-hidden="true">volume_up</span>
                      <span id="labelReadAudioAll">Nghe cả bài</span>
                    </button>
                    <button type="button" id="btnReadAudioStop" class="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-paper-card hover:bg-cinnabar-subtle text-on-surface-variant hover:text-primary border border-border-subtle text-xs font-semibold inline-flex items-center gap-1 transition-colors" title="Dừng đọc" aria-label="Dừng đọc cả bài">
                      <span class="material-symbols-outlined text-[17px]" aria-hidden="true">stop_circle</span>
                    </button>
                    <div class="inline-flex items-center gap-1">
                      ${[0.85, 1.0, 1.15].map((sp) => `<button type="button" class="read-speed-btn min-h-[40px] px-2 py-1 rounded-lg font-code text-xs border transition-colors ${ui.speed === sp ? "bg-secondary text-white border-secondary font-bold" : "bg-paper-card text-on-surface-variant border-border-subtle hover:bg-surface-container"}" data-read-speed="${sp}" aria-pressed="${ui.speed === sp}">${sp}x</button>`).join("")}
                    </div>
                  </div>
                </div>

                <!-- Display Aid Toggles -->
                <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle/70">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <button type="button" id="btnReadHighlight" aria-pressed="${ui.showHighlight}" class="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 transition-colors ${ui.showHighlight ? "bg-amber-subtle text-tertiary border-tertiary/30" : "bg-paper-card text-on-surface-variant border-border-subtle"}">
                      <span class="material-symbols-outlined text-[16px]" aria-hidden="true">auto_awesome</span>
                      <span>Tô ngữ pháp</span>
                    </button>
                    <button type="button" id="btnReadPinyin" aria-pressed="${ui.showPinyin}" class="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-code font-semibold border transition-colors ${ui.showPinyin ? "bg-cinnabar-subtle text-primary border-primary/30" : "bg-paper-card text-on-surface-variant border-border-subtle"}">
                      Pīnyīn
                    </button>
                    <button type="button" id="btnReadTrans" aria-pressed="${ui.showTrans}" class="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 transition-colors ${ui.showTrans ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-paper-card text-on-surface-variant border-border-subtle"}">
                      <span class="material-symbols-outlined text-[16px]" aria-hidden="true">translate</span>
                      <span>Dịch Việt</span>
                    </button>
                  </div>
                  <div class="inline-flex items-center gap-1" aria-label="Cỡ chữ bài đọc">
                    <button type="button" id="btnReadFontDown" class="w-10 h-10 rounded-lg bg-paper-card hover:bg-surface-container text-on-surface border border-border-subtle text-xs font-bold transition-colors" title="Giảm cỡ chữ" aria-label="Giảm cỡ chữ">A-</button>
                    <button type="button" id="btnReadFontUp" class="w-10 h-10 rounded-lg bg-paper-card hover:bg-surface-container text-on-surface border border-border-subtle text-xs font-bold transition-colors" title="Tăng cỡ chữ" aria-label="Tăng cỡ chữ">A+</button>
                  </div>
                </div>
              </div>

              <!-- Sticky Inline Smart Lookup Card (Visible on BOTH Desktop & Mobile while scrolling!) -->
              <div id="readingLookupCard" class="sticky top-[84px] z-20 p-3 rounded-xl bg-paper-card/95 backdrop-blur-md border border-border-subtle shadow-sm max-sm:max-h-[34vh] max-sm:overflow-y-auto" role="region" aria-live="polite" aria-label="Tra nhanh từ trong bài đọc">
                <div class="flex items-center gap-2 text-xs text-on-surface-variant">
                  <span class="material-symbols-outlined text-[18px] text-secondary shrink-0" aria-hidden="true">touch_app</span>
                  <span>Chạm vào bất kỳ từ chữ Hán nào bên dưới để xem Pinyin, nghĩa Việt, nghe giọng Đài Loan &amp; lưu 1 chạm vào Sổ từ SRS.</span>
                </div>
              </div>

              <!-- Interactive Segmented Passage Body -->
              <div id="readingPassageBody" class="read-body is-fs-${esc(ui.fontSize)} ${ui.showHighlight ? "is-hl-on" : ""} flex flex-col gap-3.5">
                ${renderParagraphsHTML()}
              </div>
            </article>

            <!-- TOCFL Reading Comprehension Quiz -->
            <section class="bg-paper-card rounded-2xl p-4 sm:p-space-lg border border-border-subtle shadow-sm flex flex-col gap-3.5" id="readingQuizCard">
              <div class="flex items-center justify-between gap-2 flex-wrap pb-2.5 border-b border-border-subtle">
                <h2 class="font-headline-md text-base sm:text-lg font-bold text-on-surface m-0 flex items-center gap-2">
                  <span class="material-symbols-outlined text-primary text-[20px]" aria-hidden="true">quiz</span>
                  <span>Câu hỏi đọc hiểu chuẩn TOCFL (${questions.length} câu)</span>
                </h2>
                <div class="flex items-center gap-2">
                  <span id="readQuizScorePill" class="px-2.5 py-1 rounded-lg bg-jade-subtle text-secondary font-code text-xs font-bold border border-secondary/20">
                    ${quizBest > 0 ? `Tốt nhất: ${quizBest}/${questions.length}` : `0/${questions.length} câu`}
                  </span>
                  <button type="button" id="btnReadQuizReset" class="min-h-[40px] px-3 py-1.5 rounded-lg bg-paper-base hover:bg-surface-container text-on-surface-variant border border-border-subtle text-xs font-semibold transition-colors">Làm lại</button>
                </div>
              </div>
              <div id="readQuizList" class="flex flex-col gap-3">
                ${renderQuizHTML()}
              </div>
            </section>

            <!-- Prev / Next Passage Footer -->
            <div class="flex items-center justify-between gap-2 flex-wrap">
              ${prevPassage ? `<a href="#doc-hieu/${encodeURIComponent(prevPassage.id)}" class="min-h-[42px] px-3.5 py-2 rounded-xl bg-paper-card hover:bg-surface-container text-on-surface border border-border-subtle text-xs font-semibold inline-flex items-center gap-1.5 no-underline max-w-[48%]"><span aria-hidden="true">←</span><span class="truncate">${esc(prevPassage.title)}</span></a>` : `<span></span>`}
              ${nextPassage ? `<a href="#doc-hieu/${encodeURIComponent(nextPassage.id)}" class="min-h-[42px] px-3.5 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 no-underline max-w-[48%]"><span class="truncate">Bài tiếp: ${esc(nextPassage.title)}</span><span aria-hidden="true">→</span></a>` : ""}
            </div>
          </div>

          <!-- Sticky Sidebar: Grammar Skeletons + Core Vocab -->
          <aside class="lg:col-span-4 lg:sticky lg:top-24 flex flex-col gap-space-md min-w-0">
            <section class="bg-paper-card p-4 rounded-2xl border border-border-subtle shadow-sm flex flex-col gap-2.5">
              <div class="flex items-center justify-between gap-2 pb-2 border-b border-border-subtle">
                <h3 class="font-label-md text-xs font-bold text-on-surface uppercase m-0 flex items-center gap-1.5">
                  <span class="w-1.5 h-3.5 rounded-full bg-tertiary inline-block"></span>
                  <span>Khung ngữ pháp trong bài (${(passage.grammarPoints || []).length})</span>
                </h3>
                <span class="text-[11px] text-outline">Bấm để tô nổi</span>
              </div>
              <div class="flex flex-col gap-2">
                ${(passage.grammarPoints || []).map((gp, gi) => `
                  <button type="button" class="text-left p-2.5 rounded-xl bg-paper-base hover:bg-amber-subtle border border-border-subtle transition-colors flex flex-col gap-0.5 cursor-pointer" data-read-gram-idx="${gi}">
                    <span class="font-serif text-sm font-bold text-tertiary" lang="zh-Hant">${esc(gp.pattern)}</span>
                    <span class="text-xs text-on-surface-variant">${esc(gp.meaning)}</span>
                  </button>
                `).join("")}
              </div>
            </section>

            <section class="bg-paper-card p-4 rounded-2xl border border-border-subtle shadow-sm flex flex-col gap-2.5">
              <div class="flex items-center justify-between gap-2 pb-2 border-b border-border-subtle">
                <h3 class="font-label-md text-xs font-bold text-on-surface uppercase m-0 flex items-center gap-1.5">
                  <span class="w-1.5 h-3.5 rounded-full bg-secondary inline-block"></span>
                  <span>Từ vựng cốt lõi (${(passage.vocab || []).length})</span>
                </h3>
                <button type="button" id="btnReadSaveAllVocab" class="min-h-[40px] px-3 py-1.5 rounded-lg bg-cinnabar-subtle text-primary hover:bg-primary-container hover:text-on-primary text-xs font-semibold transition-colors">Lưu tất cả</button>
              </div>
              <div id="readVocabList" class="flex flex-col gap-2">
                ${renderVocabListHTML()}
              </div>
              ${(passage.vocab || []).length >= 3 ? `
                <button type="button" id="btnReadMatchVocab" class="min-h-[42px] w-full mt-1 px-3.5 py-2 rounded-xl bg-jade-subtle hover:bg-secondary text-secondary hover:text-white border border-secondary/30 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">style</span>
                  <span>Ghép cặp ${(passage.vocab || []).length} từ bài này →</span>
                </button>
              ` : ""}
            </section>
          </aside>
        </div>
      </div>
    `);

    // ---- Interactive Lookup Card Renderer ----
    const lookupCard = $("#readingLookupCard");
    const bodyEl = $("#readingPassageBody");
    let activeLookupWord = "";
    const syncMarkDoneUI = () => {
      const doneNow = Boolean(getReadingSaved().completed[passage.id]);
      const btn = $("#btnReadMarkDone");
      const lbl = $("#btnReadMarkDoneLabel");
      if (btn) {
        btn.setAttribute("aria-pressed", String(doneNow));
        btn.className = `min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${doneNow ? "bg-secondary text-white border-secondary shadow-sm" : "bg-paper-card hover:bg-jade-subtle text-on-surface hover:text-secondary border-border-subtle"}`;
        const ic = btn.querySelector(".material-symbols-outlined");
        if (ic) ic.textContent = doneNow ? "check_circle" : "task_alt";
      }
      if (lbl) lbl.textContent = doneNow ? "Đã hoàn thành" : "Đánh dấu đã đọc";
    };

    const showLookupForWord = (w) => {
      if (!w || !lookupCard) return;
      activeLookupWord = w;
      const pv = vocabByWord.get(w) || null;
      const gp = gramByToken.get(w) || null;
      const n = S.noteByWord.get(w) || null;
      const it = n ? itemOf(n) : null;
      const ced = typeof cedFirst === "function" ? cedFirst(w) : null;
      const customVi = S.vi ? S.vi.get(w) : null;
      const py = (pv && pv.py) || (customVi && customVi.py) || (it && it.py) || (ced && ced[0] && ced[0][0]) || (typeof pinyinProOf === "function" ? pinyinProOf(w) : "");
      let liveVn = (pv && pv.vn) || (customVi && customVi.vn) || (n ? meaningOf(n) : "") || (ced && ced[0] ? ced[0][1].split("/").slice(0, 3).join("; ") : "");
      const needsAutoVi = !((pv && pv.vn) || (customVi && customVi.vn) || (n && meaningOf(n)));
      const lvl = n ? noteLevel(n) : 0;
      const inBox = Boolean(S.noteByWord && S.noteByWord.has(w) && S.settings && S.settings.extra && S.settings.extra[w]);

      lookupCard.innerHTML = `
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
          <div class="min-w-0 flex-1 flex flex-col gap-1">
            <div class="flex items-center gap-2 flex-wrap">
              <strong class="font-serif text-xl font-bold text-on-surface" lang="zh-Hant">${esc(w)}</strong>
              ${py ? `<span class="font-code text-xs font-semibold text-primary">${esc(py)}</span>` : ""}
              ${lvl > 0 ? `<span class="pill lv-${lvl}">${esc(LEVELS[lvl])}</span>` : ""}
              ${gp ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-subtle text-tertiary border border-tertiary/30">Ngữ pháp: ${esc(gp.pattern)}</span>` : ""}
            </div>
            <div id="readLookupMeaning" class="text-xs sm:text-sm text-on-surface-variant leading-snug break-words">
              ${liveVn ? esc(liveVn) : '<span class="text-outline italic">Chưa có nghĩa sẵn — bấm "Dịch Việt" hoặc "Chi tiết".</span>'}
              ${needsAutoVi ? ' <button type="button" id="btnReadLookupTranslate" class="text-secondary hover:underline font-semibold bg-transparent border-0 p-0 cursor-pointer ml-1">Dịch Việt</button>' : ""}
            </div>
            ${gp ? `<div class="text-xs text-tertiary font-medium">Khung câu: <strong>${esc(gp.pattern)}</strong> → ${esc(gp.meaning)}</div>` : ""}
          </div>
          <div class="flex items-center gap-1.5 flex-wrap shrink-0">
            <button type="button" class="w-10 h-10 rounded-full bg-paper-base hover:bg-jade-subtle text-secondary border border-border-subtle flex items-center justify-center transition-colors" data-say="${esc(w)}" data-rate="0.92" title="Nghe phát âm Đài Loan" aria-label="Nghe ${esc(w)}">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
            </button>
            <button type="button" class="w-10 h-10 rounded-full bg-paper-base hover:bg-amber-subtle text-tertiary border border-border-subtle flex items-center justify-center transition-colors" data-say="${esc(w)}" data-rate="0.72" title="Nghe chậm 0.72x" aria-label="Nghe chậm ${esc(w)}">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">record_voice_over</span>
            </button>
            <button type="button" id="btnReadLookupSave" class="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold border inline-flex items-center gap-1 transition-colors ${inBox ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-primary-container hover:bg-primary text-on-primary border-transparent"}">
              <span class="material-symbols-outlined text-[17px]" aria-hidden="true">${inBox ? "bookmark_added" : "bookmark_add"}</span>
              <span>${inBox ? "Đã trong sổ" : "+ Sổ từ"}</span>
            </button>
            <a href="#tu/${encodeURIComponent(w)}" class="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-paper-base hover:bg-surface-container text-on-surface border border-border-subtle text-xs font-semibold inline-flex items-center no-underline transition-colors">Chi tiết →</a>
            <button type="button" id="btnReadLookupClose" class="w-10 h-10 rounded-full bg-paper-base hover:bg-surface-container text-on-surface-variant border border-border-subtle flex items-center justify-center transition-colors" title="Đóng tra nhanh" aria-label="Đóng tra nhanh">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
            </button>
          </div>
        </div>
      `;

      const btnSave = $("#btnReadLookupSave");
      if (btnSave) {
        btnSave.onclick = async () => {
          const already = Boolean(S.noteByWord && S.noteByWord.has(w) && S.settings && S.settings.extra && S.settings.extra[w]);
          if (already) { showToast(`"${w}" đã có trong Sổ từ SRS của bạn!`); return; }
          await saveWordToNotebook(w, py, liveVn || (gp ? gp.meaning : ""), passage.band || "Đọc hiểu", { where: "Đọc hiểu" });
          showLookupForWord(w);
          const vHost = $("#readVocabList");
          if (vHost) { vHost.innerHTML = renderVocabListHTML(); bindVocabButtons(); bindTokenClicks(); }
        };
      }
      const btnTr = $("#btnReadLookupTranslate");
      if (btnTr) {
        btnTr.onclick = async () => {
          btnTr.disabled = true;
          btnTr.textContent = "Đang dịch…";
          const res = await autoTranslateZhToVi(w);
          const mEl = $("#readLookupMeaning");
          if (res && mEl) {
            liveVn = res;
            mEl.textContent = res;
            if (S.vi) S.vi.set(w, Object.assign({}, S.vi.get(w) || {}, { vn: res, py }));
          } else if (btnTr) {
            btnTr.disabled = false;
            btnTr.textContent = "Dịch Việt";
            showToast("Không dịch tự động được lúc này.");
          }
        };
      }
      const btnClose = $("#btnReadLookupClose");
      if (btnClose) {
        btnClose.onclick = () => {
          activeLookupWord = "";
          document.querySelectorAll(".read-tok.is-active").forEach((el) => { el.classList.remove("is-active"); el.setAttribute("aria-pressed", "false"); });
          document.querySelectorAll(".read-tok.is-gram-focus").forEach((el) => el.classList.remove("is-gram-focus"));
          lookupCard.innerHTML = `<div class="flex items-center gap-2 text-xs text-on-surface-variant"><span class="material-symbols-outlined text-[18px] text-secondary shrink-0" aria-hidden="true">touch_app</span><span>Chạm vào bất kỳ từ chữ Hán nào bên dưới để xem Pinyin, nghĩa Việt, nghe giọng Đài Loan &amp; lưu 1 chạm vào Sổ từ SRS.</span></div>`;
        };
      }
    };

    const bindTokenClicks = () => {
      document.querySelectorAll("[data-read-tok]").forEach((btn) => {
        btn.onclick = () => {
          const w = btn.dataset.readTok;
          if (!w) return;
          document.querySelectorAll(".read-tok.is-active").forEach((el) => { el.classList.remove("is-active"); el.setAttribute("aria-pressed", "false"); });
          document.querySelectorAll(".read-tok.is-gram-focus").forEach((el) => el.classList.remove("is-gram-focus"));
          if (btn.classList.contains("read-tok")) {
            btn.classList.add("is-active");
            btn.setAttribute("aria-pressed", "true");
          }
          showLookupForWord(w);
        };
      });
    };
    bindTokenClicks();

    // Grammar sidebar highlight focus
    document.querySelectorAll("[data-read-gram-idx]").forEach((btn) => {
      btn.onclick = () => {
        const gp = (passage.grammarPoints || [])[Number(btn.dataset.readGramIdx)];
        if (!gp) return;
        if (!ui.showHighlight && bodyEl) {
          ui.showHighlight = true;
          bodyEl.classList.add("is-hl-on");
          const hb = $("#btnReadHighlight");
          if (hb) {
            hb.setAttribute("aria-pressed", "true");
            hb.className = "min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 transition-colors bg-amber-subtle text-tertiary border-tertiary/30";
          }
        }
        document.querySelectorAll(".read-tok.is-active").forEach((el) => { el.classList.remove("is-active"); el.setAttribute("aria-pressed", "false"); });
        document.querySelectorAll(".read-tok.is-gram-focus").forEach((el) => el.classList.remove("is-gram-focus"));
        const tokSet = new Set(gp.tokens || []);
        let firstMatch = null;
        document.querySelectorAll("#readingPassageBody .read-tok").forEach((el) => {
          if (tokSet.has(el.dataset.readTok)) {
            el.classList.add("is-gram-focus");
            if (!firstMatch) firstMatch = el;
          }
        });
        if (firstMatch) firstMatch.scrollIntoView({ behavior: "smooth", block: "center" });
        if (gp.tokens && gp.tokens[0]) showLookupForWord(gp.tokens[0]);
      };
    });

    // Core vocab save & Fast Match integration
    const bindVocabButtons = () => {
      document.querySelectorAll("[data-read-save-vocab]").forEach((btn) => {
        btn.onclick = async () => {
          const w = btn.dataset.readSaveVocab;
          const v = vocabByWord.get(w);
          if (!v) return;
          const already = Boolean(S.noteByWord && S.noteByWord.has(w) && S.settings && S.settings.extra && S.settings.extra[w]);
          if (already) { showToast(`"${w}" đã có trong Sổ từ SRS!`); return; }
          await saveWordToNotebook(v.w, v.py, v.vn, passage.band || "Đọc hiểu", { where: "Đọc hiểu" });
          const vHost = $("#readVocabList");
          if (vHost) { vHost.innerHTML = renderVocabListHTML(); bindVocabButtons(); bindTokenClicks(); }
          if (activeLookupWord === v.w) showLookupForWord(activeLookupWord);
        };
      });
    };
    bindVocabButtons();

    const btnSaveAllV = $("#btnReadSaveAllVocab");
    if (btnSaveAllV) {
      btnSaveAllV.onclick = async () => {
        let added = 0;
        for (const v of (passage.vocab || [])) {
          const already = Boolean(S.noteByWord && S.noteByWord.has(v.w) && S.settings && S.settings.extra && S.settings.extra[v.w]);
          if (already) continue;
          await saveWordToNotebook(v.w, v.py, v.vn, passage.band || "Đọc hiểu", { where: "Đọc hiểu", silent: true, skipSave: true });
          added++;
        }
        if (added > 0) {
          try { await saveSettings(); } catch (e) {}
        }
        const vHost = $("#readVocabList");
        if (vHost) { vHost.innerHTML = renderVocabListHTML(); bindVocabButtons(); bindTokenClicks(); }
        if (activeLookupWord && vocabByWord.has(activeLookupWord)) showLookupForWord(activeLookupWord);
        showToast(added > 0 ? `Đã lưu ${added} từ cốt lõi vào Sổ từ SRS!` : "Toàn bộ từ cốt lõi bài này đã có trong Sổ từ!");
      };
    }

    const btnMatchV = $("#btnReadMatchVocab");
    if (btnMatchV) {
      btnMatchV.onclick = () => {
        const items = (passage.vocab || []).map((v, i) => ({
          id: `read_${passage.id}_${i}`,
          n: S.noteByWord.get(v.w) || null,
          w: v.w,
          py: v.py || "",
          pos: "",
          meaning: v.vn || "",
          fullMeaning: v.vn || "",
          source: "practice",
          lapses: 0,
          cardType: "rec"
        })).filter((it) => it.w && it.meaning);
        if (!items.length) return;
        if (window._readTimer) { clearInterval(window._readTimer); window._readTimer = null; }
        stopReadAudio();
        window._stopReadAudio = null;
        try { history.pushState(null, "", "#hoc/ghep-cap"); } catch (e) {}
        document.querySelectorAll("[data-view]").forEach((a) => {
          if (a.dataset.view === "thu-muc") a.setAttribute("aria-current", "page");
          else a.removeAttribute("aria-current");
        });
        startMatchSession({ scope: "practice", customItems: items, listenMode: false });
      };
    }

    // ---- Reading Speed (CPM) Timer ----
    let timerRunning = false;
    let timerStart = 0;
    const btnTimer = $("#btnReadTimer");
    const iconTimer = $("#iconReadTimer");
    const labelTimer = $("#labelReadTimer");
    const clockEl = $("#readTimerClock");
    const cpmResEl = $("#readCpmResult");
    const fmtClock = (ms) => {
      const s = Math.max(0, Math.floor(ms / 1000));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    };
    if (btnTimer) {
      btnTimer.onclick = () => {
        if (!timerRunning) {
          timerRunning = true;
          timerStart = Date.now();
          btnTimer.setAttribute("aria-pressed", "true");
          btnTimer.className = "min-h-[40px] px-3.5 py-1.5 rounded-xl bg-secondary hover:bg-secondary/90 text-white text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition-colors";
          if (iconTimer) iconTimer.textContent = "check_circle";
          if (labelTimer) labelTimer.textContent = "Đọc xong · tính tốc độ";
          if (clockEl) { clockEl.textContent = "0:00"; clockEl.classList.remove("hidden"); }
          if (cpmResEl) cpmResEl.textContent = "";
          window._readTimer = setInterval(() => {
            if (clockEl) clockEl.textContent = fmtClock(Date.now() - timerStart);
          }, 500);
        } else {
          timerRunning = false;
          if (window._readTimer) { clearInterval(window._readTimer); window._readTimer = null; }
          const elapsedSec = Math.max(0.5, (Date.now() - timerStart) / 1000);
          btnTimer.setAttribute("aria-pressed", "false");
          btnTimer.className = "min-h-[40px] px-3.5 py-1.5 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition-colors";
          if (iconTimer) iconTimer.textContent = "timer";
          if (labelTimer) labelTimer.textContent = "Đo lại tốc độ đọc";
          if (elapsedSec < 3) {
            if (cpmResEl) cpmResEl.textContent = "Hãy đọc tối thiểu 3 giây để đo chính xác!";
            return;
          }
          const cpm = Math.min(1200, Math.max(10, Math.round((hanTotal / elapsedSec) * 60)));
          const tierTxt = cpm >= 180 ? "🔥 Tốc độ TOCFL rất tốt!" : (cpm >= 110 ? "✨ Nhịp đọc ổn định!" : "🌱 Đang làm quen — đọc lại sẽ nhanh hơn!");
          if (cpmResEl) cpmResEl.textContent = `${fmt(cpm)} chữ/phút · ${tierTxt}`;
          const curSaved = getReadingSaved();
          if (cpm > (Number(curSaved.bestCpm[passage.id]) || 0)) {
            curSaved.bestCpm[passage.id] = cpm;
            const badge = $("#readBestCpmBadge");
            if (badge) { badge.textContent = `Kỷ lục: ${fmt(cpm)} chữ/phút`; badge.classList.remove("hidden"); }
          }
          curSaved.completed[passage.id] = Math.max(Date.now(), (Number(curSaved.completedRemoved[passage.id]) || 0) + 1);
          delete curSaved.completedRemoved[passage.id];
          syncMarkDoneUI();
          saveReading();
        }
      };
    }

    // ---- Audio Follow-Along ----
    let activeAudioParaIdx = -1;
    const stopReadAudio = () => {
      activeAudioParaIdx = -1;
      window._readAudioSeq = (window._readAudioSeq || 0) + 1;
      window._dialoguePlayId = (window._dialoguePlayId || 0) + 1;
      if (window._dialogueTimer) { clearTimeout(window._dialogueTimer); window._dialogueTimer = null; }
      if ("speechSynthesis" in window) { try { window.speechSynthesis.cancel(); } catch (e) {} }
      document.querySelectorAll(".read-para.is-speaking-para").forEach((el) => el.classList.remove("is-speaking-para"));
      const b = $("#btnReadAudioAll");
      const l = $("#labelReadAudioAll");
      if (b) b.setAttribute("aria-pressed", "false");
      if (l) l.textContent = "Nghe cả bài";
    };
    window._stopReadAudio = stopReadAudio;

    const startReadAudioFrom = (startIdx) => {
      if (!("speechSynthesis" in window)) {
        showToast("Trình duyệt này chưa hỗ trợ đọc tự động (TTS).");
        return;
      }
      stopReadAudio();
      const mySeq = window._readAudioSeq;
      const b = $("#btnReadAudioAll");
      const l = $("#labelReadAudioAll");
      if (b) b.setAttribute("aria-pressed", "true");
      if (l) l.textContent = "Đang đọc…";
      const paras = passage.paragraphs || [];
      let pIdxAudio = Math.max(0, startIdx || 0);
      const playNextPara = () => {
        if (window._readAudioSeq !== mySeq) return;
        document.querySelectorAll(".read-para.is-speaking-para").forEach((el) => el.classList.remove("is-speaking-para"));
        if (pIdxAudio >= paras.length) { stopReadAudio(); return; }
        activeAudioParaIdx = pIdxAudio;
        const curEl = document.querySelector(`[data-read-para="${pIdxAudio}"]`);
        if (curEl) curEl.classList.add("is-speaking-para");
        const text = paras[pIdxAudio].zh || "";
        pIdxAudio++;
        playDialogueAudio([{ speaker: "female", text }], ui.speed || 1.0, () => {
          if (window._readAudioSeq !== mySeq) return;
          playNextPara();
        });
      };
      playNextPara();
    };

    const btnAudioAll = $("#btnReadAudioAll");
    const btnAudioStop = $("#btnReadAudioStop");
    if (btnAudioStop) btnAudioStop.onclick = stopReadAudio;
    if (btnAudioAll) {
      btnAudioAll.onclick = () => {
        if (btnAudioAll.getAttribute("aria-pressed") === "true") { stopReadAudio(); return; }
        startReadAudioFrom(0);
      };
    }

    document.querySelectorAll(".read-speed-btn").forEach((btn) => {
      btn.onclick = () => {
        ui.speed = Number(btn.dataset.readSpeed || 1.0);
        document.querySelectorAll(".read-speed-btn").forEach((b) => {
          const on = Number(b.dataset.readSpeed || 1.0) === ui.speed;
          b.setAttribute("aria-pressed", String(on));
          b.className = `read-speed-btn min-h-[40px] px-2 py-1 rounded-lg font-code text-xs border transition-colors ${on ? "bg-secondary text-white border-secondary font-bold" : "bg-paper-card text-on-surface-variant border-border-subtle hover:bg-surface-container"}`;
        });
        if (activeAudioParaIdx >= 0) {
          startReadAudioFrom(activeAudioParaIdx);
        }
      };
    });

    // ---- Display Aid Toggles ----
    const btnHl = $("#btnReadHighlight");
    if (btnHl && bodyEl) {
      btnHl.onclick = () => {
        ui.showHighlight = !ui.showHighlight;
        btnHl.setAttribute("aria-pressed", String(ui.showHighlight));
        btnHl.className = `min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 transition-colors ${ui.showHighlight ? "bg-amber-subtle text-tertiary border-tertiary/30" : "bg-paper-card text-on-surface-variant border-border-subtle"}`;
        bodyEl.classList.toggle("is-hl-on", ui.showHighlight);
      };
    }
    const btnPy = $("#btnReadPinyin");
    if (btnPy && bodyEl) {
      btnPy.onclick = () => {
        const activeWord = (bodyEl.querySelector(".read-tok.is-active") || {}).dataset?.readTok || "";
        const gramFocusWords = new Set([...bodyEl.querySelectorAll(".read-tok.is-gram-focus")].map((el) => el.dataset.readTok));
        const speakingParaIdx = activeAudioParaIdx;
        ui.showPinyin = !ui.showPinyin;
        btnPy.setAttribute("aria-pressed", String(ui.showPinyin));
        btnPy.className = `min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-code font-semibold border transition-colors ${ui.showPinyin ? "bg-cinnabar-subtle text-primary border-primary/30" : "bg-paper-card text-on-surface-variant border-border-subtle"}`;
        bodyEl.innerHTML = renderParagraphsHTML();
        bindTokenClicks();
        if (activeWord) {
          const matchEl = [...bodyEl.querySelectorAll(".read-tok")].find((el) => el.dataset.readTok === activeWord);
          if (matchEl) { matchEl.classList.add("is-active"); matchEl.setAttribute("aria-pressed", "true"); }
        }
        if (gramFocusWords.size) {
          bodyEl.querySelectorAll(".read-tok").forEach((el) => {
            if (gramFocusWords.has(el.dataset.readTok)) el.classList.add("is-gram-focus");
          });
        }
        if (speakingParaIdx >= 0) {
          const spEl = bodyEl.querySelector(`[data-read-para="${speakingParaIdx}"]`);
          if (spEl) spEl.classList.add("is-speaking-para");
        }
      };
    }
    const btnTr = $("#btnReadTrans");
    if (btnTr) {
      btnTr.onclick = () => {
        ui.showTrans = !ui.showTrans;
        btnTr.setAttribute("aria-pressed", String(ui.showTrans));
        btnTr.className = `min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 transition-colors ${ui.showTrans ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-paper-card text-on-surface-variant border-border-subtle"}`;
        document.querySelectorAll(".read-trans-box").forEach((el) => el.classList.toggle("hidden", !ui.showTrans));
      };
    }
    const fsOrder = ["sm", "md", "lg"];
    const btnFsDown = $("#btnReadFontDown");
    const btnFsUp = $("#btnReadFontUp");
    const syncFsButtons = () => {
      const idx = fsOrder.indexOf(ui.fontSize);
      if (btnFsDown) { btnFsDown.disabled = idx <= 0; btnFsDown.classList.toggle("opacity-40", idx <= 0); }
      if (btnFsUp) { btnFsUp.disabled = idx >= fsOrder.length - 1; btnFsUp.classList.toggle("opacity-40", idx >= fsOrder.length - 1); }
    };
    const applyFontSize = (nextFs) => {
      ui.fontSize = nextFs;
      if (bodyEl) {
        bodyEl.classList.remove("is-fs-sm", "is-fs-md", "is-fs-lg");
        bodyEl.classList.add(`is-fs-${nextFs}`);
      }
      syncFsButtons();
    };
    syncFsButtons();
    if (btnFsDown) btnFsDown.onclick = () => applyFontSize(fsOrder[Math.max(0, fsOrder.indexOf(ui.fontSize) - 1)]);
    if (btnFsUp) btnFsUp.onclick = () => applyFontSize(fsOrder[Math.min(fsOrder.length - 1, fsOrder.indexOf(ui.fontSize) + 1)]);

    // ---- Mark Done Toggle ----
    const btnDone = $("#btnReadMarkDone");
    if (btnDone) {
      btnDone.onclick = () => {
        const curSaved = getReadingSaved();
        if (curSaved.completed[passage.id]) {
          curSaved.completedRemoved[passage.id] = Math.max(Date.now(), (Number(curSaved.completed[passage.id]) || 0) + 1);
          delete curSaved.completed[passage.id];
          showToast("Đã bỏ đánh dấu hoàn thành bài đọc.");
        } else {
          curSaved.completed[passage.id] = Math.max(Date.now(), (Number(curSaved.completedRemoved[passage.id]) || 0) + 1);
          delete curSaved.completedRemoved[passage.id];
          showToast(`✓ Đã đánh dấu hoàn thành "${passage.title}"!`);
        }
        syncMarkDoneUI();
        saveReading();
      };
    }

    // ---- Quiz Interactions ----
    const quizListHost = $("#readQuizList");
    const quizScorePill = $("#readQuizScorePill");
    const bindQuizClicks = () => {
      if (!quizListHost) return;
      quizListHost.querySelectorAll("[data-read-qidx]").forEach((btn) => {
        btn.onclick = () => {
          const qi = Number(btn.dataset.readQidx);
          const oi = Number(btn.dataset.readOidx);
          if (!ui.quizState[passage.id]) ui.quizState[passage.id] = {};
          ui.quizState[passage.id][qi] = oi;
          const curState = ui.quizState[passage.id];
          const okCnt = questions.filter((q, idx) => curState[idx] === q.ans).length;
          const ansCnt = Object.keys(curState).length;
          if (quizScorePill) quizScorePill.textContent = `${okCnt}/${questions.length} câu đúng`;
          if (ansCnt >= questions.length) {
            const curSaved = getReadingSaved();
            if (okCnt > (Number(curSaved.quizBest[passage.id]) || 0)) curSaved.quizBest[passage.id] = okCnt;
            if (!curSaved.completed[passage.id]) {
              curSaved.completed[passage.id] = Math.max(Date.now(), (Number(curSaved.completedRemoved[passage.id]) || 0) + 1);
              delete curSaved.completedRemoved[passage.id];
              syncMarkDoneUI();
            }
            saveReading();
            showToast(`Hoàn thành câu hỏi đọc hiểu: ${okCnt}/${questions.length} câu đúng!`);
          }
          quizListHost.innerHTML = renderQuizHTML();
          bindQuizClicks();
        };
      });
    };
    bindQuizClicks();
    const btnQuizReset = $("#btnReadQuizReset");
    if (btnQuizReset) {
      btnQuizReset.onclick = () => {
        ui.quizState[passage.id] = {};
        if (quizScorePill) quizScorePill.textContent = `0/${questions.length} câu`;
        if (quizListHost) { quizListHost.innerHTML = renderQuizHTML(); bindQuizClicks(); }
      };
    }
    return;
  }

  // ===================== MODE 2: READING LIBRARY LANDING (#doc-hieu) =====================
  const completedCount = passages.filter((p) => Boolean(saved.completed[p.id])).length;
  const cpmVals = passages.map((p) => Number(saved.bestCpm[p.id]) || 0).filter((v) => v > 0);
  const avgCpm = cpmVals.length ? Math.round(cpmVals.reduce((a, b) => a + b, 0) / cpmVals.length) : 0;
  const suggested = passages.find((p) => !saved.completed[p.id]) || passages[0];

  const pillCls = (on) => on
    ? "min-h-[40px] inline-flex items-center px-3 py-1.5 rounded-lg bg-primary-container text-on-primary text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
    : "min-h-[40px] inline-flex items-center px-3 py-1.5 rounded-lg bg-paper-card text-on-surface-variant hover:bg-paper-muted text-xs font-medium border border-border-subtle transition-colors whitespace-nowrap";
  const statusPillCls = (on) => on
    ? "min-h-[40px] inline-flex items-center px-3 py-1.5 rounded-lg bg-secondary text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
    : "min-h-[40px] inline-flex items-center px-3 py-1.5 rounded-lg bg-paper-card text-on-surface-variant hover:bg-paper-muted text-xs font-medium border border-border-subtle transition-colors whitespace-nowrap";

  const renderLibraryGridHTML = () => {
    const q = String(ui.searchQuery || "").trim().toLowerCase();
    const list = passages.filter((p) => {
      if (ui.bandFilter !== "all" && p.band !== ui.bandFilter) return false;
      const done = Boolean(saved.completed[p.id]);
      if (ui.statusFilter === "done" && !done) return false;
      if (ui.statusFilter === "todo" && done) return false;
      if (q) {
        const hay = `${p.title} ${p.titleVn} ${p.summary} ${p.categoryName} ${(p.grammarPoints || []).map((g) => g.pattern).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (!list.length) {
      return `<div class="p-8 text-center text-sm text-on-surface-variant bg-paper-card rounded-2xl border border-border-subtle">Không tìm thấy bài đọc phù hợp với bộ lọc hiện tại.</div>`;
    }
    return `
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-space-md">
        ${list.map((p) => {
          const meta = BAND_META[p.band] || BAND_META.B1;
          const chars = readingHanCount(p);
          const done = Boolean(saved.completed[p.id]);
          const cpm = Number(saved.bestCpm[p.id]) || 0;
          const qBest = Number(saved.quizBest[p.id]) || 0;
          const qTot = (p.questions || []).length;
          return `
            <a href="#doc-hieu/${encodeURIComponent(p.id)}" class="dicta-topic-card ${meta.tier}${done ? " is-completed" : ""} no-underline text-left">
              <div class="flex flex-col gap-1.5 w-full min-w-0">
                <div class="flex items-center justify-between gap-1.5 flex-wrap">
                  <span class="home-band-tier-pill">${esc(p.bandLabel || p.band)}</span>
                  ${done
                    ? `<span class="home-band-status-pill bg-jade-subtle text-secondary">✓ Đã đọc${cpm > 0 ? ` · ${fmt(cpm)} chữ/ph` : ""}</span>`
                    : `<span class="text-[11px] font-code text-outline">${fmt(chars)} chữ · ~${Math.max(1, Math.round(chars / 120))} phút</span>`}
                </div>
                <h3 class="font-serif text-base font-bold dicta-topic-title leading-snug m-0 break-words" lang="zh-Hant">${esc(p.title)}</h3>
                <div class="text-xs font-semibold text-on-surface-variant">${esc(p.titleVn || "")}</div>
                <p class="text-xs text-on-surface-variant line-clamp-2 m-0 leading-relaxed">${esc(p.summary || "")}</p>
              </div>
              <div class="flex flex-wrap items-center gap-1 mt-1">
                ${(p.grammarPoints || []).slice(0, 3).map((g) => `<span class="px-1.5 py-0.5 rounded bg-paper-base border border-border-subtle font-serif text-[11px] text-tertiary" lang="zh-Hant">${esc(g.pattern)}</span>`).join("")}
              </div>
              <div class="flex items-center justify-between text-xs pt-2 mt-auto border-t border-border-subtle/60 w-full">
                <span class="font-code text-outline">${qBest > 0 ? `Quiz: ${qBest}/${qTot}` : `${fmt(chars)} chữ Hán`}</span>
                <span class="font-semibold ${done ? "text-secondary" : "text-primary"}">${done ? "Đọc lại →" : "Đọc ngay →"}</span>
              </div>
            </a>
          `;
        }).join("")}
      </div>
    `;
  };

  setView(`
    <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-lg w-full">
      <!-- Cohesive Panda Banner -->
      <section class="home-band-card vocab-parent-banner tier-a !flex-col md:!flex-row md:items-center !justify-between !gap-4">
        <span class="home-band-watermark" aria-hidden="true" lang="zh-Hant">讀</span>
        <div class="flex items-start gap-3.5 min-w-0 relative z-10">
          <img src="img/home-grammar.jpg" alt="" width="56" height="56" loading="lazy" class="home-band-avatar shrink-0" onerror="this.onerror=null;this.src='img/icon-192.png'">
          <div class="min-w-0 flex flex-col gap-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="home-band-tier-pill">${fmt(passages.length)} bài đọc Đài Loan · Band A2–C</span>
              <span class="home-band-status-pill bg-jade-subtle text-secondary border border-secondary/20 font-code">✓ Đã đọc ${fmt(completedCount)}/${fmt(passages.length)} bài</span>
              ${avgCpm > 0 ? `<span class="home-band-status-pill bg-amber-subtle text-tertiary border border-tertiary/30 font-code">TB: ${fmt(avgCpm)} chữ/phút</span>` : ""}
            </div>
            <h1 class="font-display text-2xl md:text-3xl text-on-surface font-semibold tracking-tight font-serif m-0 leading-tight">
              Phòng Đọc Hiểu <span class="text-outline font-normal text-xl" lang="zh-Hant">閱讀</span>
            </h1>
            <p class="font-body-sm text-xs sm:text-sm text-on-surface-variant m-0 leading-relaxed max-w-2xl">
              Luyện tốc độ đọc bài dài chuẩn Phồn thể Đài Loan: chạm trực tiếp vào từ để tra nghĩa &amp; lưu SRS 1 chạm, tô nổi khung ngữ pháp và bấm giờ đo tốc độ chữ/phút.
            </p>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0 relative z-10">
          <a href="#doc-hieu/${encodeURIComponent(suggested.id)}" id="btnReadSuggested" class="min-h-[42px] px-4 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 no-underline transition-colors max-w-full">
            <span class="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">auto_stories</span>
            <span class="truncate max-w-[210px]">${completedCount > 0 ? "Đọc tiếp" : "Bắt đầu"}: ${esc(suggested.title)}</span>
          </a>
        </div>
      </section>

      <!-- Filters & Search -->
      <section class="bg-paper-card rounded-2xl p-4 border border-border-subtle shadow-sm flex flex-col gap-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-xs font-bold text-outline uppercase mr-0.5">Band:</span>
            ${[["all", `Tất cả (${passages.length})`], ["A2", `A2 (${passages.filter((p) => p.band === "A2").length})`], ["B1", `B1 (${passages.filter((p) => p.band === "B1").length})`], ["B2", `B2 (${passages.filter((p) => p.band === "B2").length})`], ["C", `C (${passages.filter((p) => p.band === "C").length})`]].map(([k, lbl]) => `<button type="button" class="${pillCls(ui.bandFilter === k)}" data-read-band="${k}" aria-pressed="${ui.bandFilter === k}">${lbl}</button>`).join("")}
          </div>
          <div class="dict-search-box relative flex items-center w-full sm:w-64 px-3">
            <span class="material-symbols-outlined text-[18px] text-outline mr-1.5 shrink-0" aria-hidden="true">search</span>
            <input id="readSearchInput" type="search" value="${esc(ui.searchQuery || "")}" placeholder="Tìm bài đọc, ngữ pháp..." class="w-full min-w-0 h-10 bg-transparent text-xs sm:text-sm text-on-surface placeholder:text-outline focus:outline-none" autocomplete="off">
          </div>
        </div>
        <div class="flex items-center gap-1.5 flex-wrap pt-2 border-t border-border-subtle/60">
          <span class="text-xs font-bold text-outline uppercase mr-0.5">Trạng thái:</span>
          ${[["all", "Tất cả"], ["todo", "Chưa đọc"], ["done", `✓ Đã đọc (${completedCount})`]].map(([k, lbl]) => `<button type="button" class="${statusPillCls(ui.statusFilter === k)}" data-read-status="${k}" aria-pressed="${ui.statusFilter === k}">${lbl}</button>`).join("")}
        </div>
      </section>

      <div id="readLibraryGridHost">
        ${renderLibraryGridHTML()}
      </div>
    </div>
  `);

  const refreshLibraryGrid = () => {
    const host = $("#readLibraryGridHost");
    if (host) host.innerHTML = renderLibraryGridHTML();
  };
  document.querySelectorAll("[data-read-band]").forEach((b) => {
    b.onclick = () => {
      ui.bandFilter = b.dataset.readBand;
      document.querySelectorAll("[data-read-band]").forEach((el) => {
        const on = el.dataset.readBand === ui.bandFilter;
        el.setAttribute("aria-pressed", String(on));
        el.className = pillCls(on);
      });
      refreshLibraryGrid();
    };
  });
  document.querySelectorAll("[data-read-status]").forEach((b) => {
    b.onclick = () => {
      ui.statusFilter = b.dataset.readStatus;
      document.querySelectorAll("[data-read-status]").forEach((el) => {
        const on = el.dataset.readStatus === ui.statusFilter;
        el.setAttribute("aria-pressed", String(on));
        el.className = statusPillCls(on);
      });
      refreshLibraryGrid();
    };
  });
  const sInp = $("#readSearchInput");
  if (sInp) {
    const refresh = () => {
      ui.searchQuery = sInp.value || "";
      refreshLibraryGrid();
    };
    sInp.oninput = refresh;
    sInp.onsearch = refresh;
  }
};

// =========================================================================
// 4c. PHẢN XẠ GIAO TIẾP CỐT LÕI (C2: Pattern Swap + Timed Reflex + Collocations)
// =========================================================================
window._SPEAKING_SCENARIOS = window._SPEAKING_SCENARIOS || null;
window._speakingLoadPromise = null;
async function getSpeakingScenarios() {
  if (Array.isArray(window._SPEAKING_SCENARIOS) && window._SPEAKING_SCENARIOS.length) {
    return window._SPEAKING_SCENARIOS;
  }
  if (!window._speakingLoadPromise) {
    window._speakingLoadPromise = getJSON("data/speaking_scenarios.json")
      .then((arr) => {
        if (Array.isArray(arr) && arr.length) window._SPEAKING_SCENARIOS = arr;
        return window._SPEAKING_SCENARIOS || [];
      })
      .catch((err) => {
        console.error("Failed to load speaking scenarios:", err);
        window._speakingLoadPromise = null;
        return [];
      });
  }
  return window._speakingLoadPromise;
}

function getSpeakingSaved() {
  if (!isPlainObj(S.settings)) S.settings = {};
  if (!isPlainObj(S.settings.speaking)) S.settings.speaking = {};
  const sp = S.settings.speaking;
  if (!isPlainObj(sp.completed)) sp.completed = {};
  if (!isPlainObj(sp.completedRemoved)) sp.completedRemoved = {};
  if (!isPlainObj(sp.drillBest)) sp.drillBest = {};
  if (typeof sp.swapsCount !== "number" || !Number.isFinite(sp.swapsCount) || sp.swapsCount < 0) sp.swapsCount = 0;
  return sp;
}

VIEWS["giao-tiep"] = async (arg) => {
  const renderSeq = (window._speakRenderSeq = (window._speakRenderSeq || 0) + 1);
  if (window._speakReflexTimer) { clearInterval(window._speakReflexTimer); window._speakReflexTimer = null; }
  window._speakSeq = (window._speakSeq || 0) + 1;
  if (typeof window._flushSpeakSwapSave === "function") { try { window._flushSpeakSwapSave(); } catch (e) {} }
  window._flushSpeakSwapSave = null;
  if (typeof window._stopSpeakMic === "function") { try { window._stopSpeakMic({ silent: true, clearUrl: true }); } catch (e) {} }
  window._stopSpeakMic = null;
  window._stopSpeakPlayback = null;
  if (typeof window._flushWriteDraftSave === "function") { try { window._flushWriteDraftSave(); } catch (e) {} }
  window._flushWriteDraftSave = null;
  window._writeRenderSeq = (window._writeRenderSeq || 0) + 1;
  window._writeCharSeq = (window._writeCharSeq || 0) + 1;

  if (!S.speakUI) {
    S.speakUI = {
      bandFilter: "all",
      statusFilter: "all",
      searchQuery: "",
      autoPlaySwap: true,
      showPartnerAux: true,
      swapSelection: {},
      drillIndex: {},
      drillResults: {},
      drillHintOpen: {},
      drillRevealed: {}
    };
  }
  const ui = S.speakUI;
  const scenarios = await getSpeakingScenarios();
  if (window._speakRenderSeq !== renderSeq) return;
  const curH = location.hash || "";
  if (curH !== "#giao-tiep" && !curH.startsWith("#giao-tiep/")) return;

  if (!scenarios.length) {
    setView(`
      <div class="max-w-4xl mx-auto px-margin-mobile md:px-margin py-space-xl">
        <div class="bg-paper-card rounded-2xl p-space-xl border border-border-subtle text-center flex flex-col items-center gap-3">
          <span class="material-symbols-outlined text-[36px] text-primary" aria-hidden="true">record_voice_over</span>
          <h1 class="font-headline-md text-xl font-bold text-on-surface m-0">Chưa tải được kho tình huống giao tiếp</h1>
          <p class="text-sm text-on-surface-variant m-0">Vui lòng kiểm tra kết nối mạng và thử tải lại trang.</p>
          <a href="#trang-chu" class="min-h-[40px] px-4 py-2 rounded-xl bg-primary-container text-on-primary text-xs font-semibold no-underline inline-flex items-center">Về Trang chủ</a>
        </div>
      </div>
    `);
    return;
  }

  const saveSpeaking = () => {
    saveSettings().catch((err) => console.error("Failed to save speaking progress:", err));
    if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
  };
  const BAND_META = {
    A2: { label: "Band A · A2", tier: "tier-a" },
    B1: { label: "Band B · B1", tier: "tier-b" },
    B2: { label: "Band B · B2", tier: "tier-indigo" }
  };

  const selectedId = arg ? String(arg).trim() : "";
  const scenario = selectedId ? scenarios.find((s) => s.id === selectedId) : null;
  if (selectedId && !scenario) {
    showToast("Không tìm thấy tình huống giao tiếp yêu cầu.");
    try { history.replaceState(null, "", "#giao-tiep"); } catch (e) {}
  }

  // ===================== MODE 1: SCENARIO STUDIO (#giao-tiep/:id) =====================
  if (scenario) {
    const savedInit = getSpeakingSaved();
    const meta = BAND_META[scenario.band] || BAND_META.B1;
    const isDoneInit = Boolean(savedInit.completed[scenario.id]);
    const patterns = Array.isArray(scenario.patterns) ? scenario.patterns : [];
    const drills = Array.isArray(scenario.reflexDrills) ? scenario.reflexDrills : [];
    const vocabs = Array.isArray(scenario.vocab) ? scenario.vocab : [];
    const vocabByWord = new Map(vocabs.map((v) => [v.w, v]));
    const sIdx = scenarios.indexOf(scenario);
    const prevScenario = sIdx > 0 ? scenarios[sIdx - 1] : null;
    const nextScenario = scenarios[sIdx + 1] || scenarios.find((s) => !savedInit.completed[s.id] && s.id !== scenario.id) || null;

    if (!ui.swapSelection[scenario.id]) ui.swapSelection[scenario.id] = {};
    if (!ui.drillResults[scenario.id]) ui.drillResults[scenario.id] = {};
    if (!ui.drillHintOpen[scenario.id]) ui.drillHintOpen[scenario.id] = {};
    if (!ui.drillRevealed[scenario.id]) ui.drillRevealed[scenario.id] = {};
    if (typeof ui.drillIndex[scenario.id] !== "number" || ui.drillIndex[scenario.id] < 0 || ui.drillIndex[scenario.id] >= drills.length) {
      ui.drillIndex[scenario.id] = 0;
    }

    const assemblePattern = (pat, optIdx) => {
      const opts = pat.options || [];
      const opt = opts[optIdx] || opts[0] || { zh: "", py: "", vn: "" };
      return {
        opt,
        fullZh: `${pat.prefix || ""}${opt.zh || ""}${pat.suffix || ""}`,
        fullPy: `${pat.prefixPy || ""}${opt.py || ""}${pat.suffixPy || ""}`.replace(/\s+/g, " ").trim(),
        fullVn: `${pat.prefixVn || ""}${opt.vn || ""}${pat.suffixVn || ""}`.replace(/\s+/g, " ").trim()
      };
    };

    const renderPatternCardInner = (pat, pi) => {
      const selIdx = Number(ui.swapSelection[scenario.id][pi] || 0);
      const { fullZh, fullPy, fullVn, opt } = assemblePattern(pat, selIdx);
      return `
        <div class="flex items-start justify-between gap-2 flex-wrap">
          <div class="flex flex-col gap-0.5 min-w-0">
            <span class="font-code text-[11px] font-bold uppercase text-tertiary">Khung ${pi + 1}/${patterns.length}</span>
            <div class="font-serif text-base font-bold text-on-surface" lang="zh-Hant">${esc(pat.frame)}</div>
            <div class="text-xs text-on-surface-variant">${esc(pat.meaning)}</div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" id="speakPatPlay-${pi}" class="min-h-[40px] px-3 py-1.5 rounded-xl bg-jade-subtle hover:bg-secondary text-secondary hover:text-white border border-secondary/30 text-xs font-semibold inline-flex items-center gap-1 transition-colors" data-say="${esc(fullZh)}" data-rate="0.95" aria-label="Nghe câu mẫu khung ${pi + 1}">
              <span class="material-symbols-outlined text-[17px]" aria-hidden="true">volume_up</span>
              <span>Nghe</span>
            </button>
            <button type="button" id="speakPatSlow-${pi}" class="w-10 h-10 rounded-xl bg-paper-card hover:bg-amber-subtle text-tertiary border border-border-subtle flex items-center justify-center transition-colors" data-say="${esc(fullZh)}" data-rate="0.72" title="Nghe chậm 0.72x" aria-label="Nghe chậm khung ${pi + 1}">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">record_voice_over</span>
            </button>
          </div>
        </div>

        <div class="p-3.5 rounded-xl bg-paper-card border border-border-subtle flex flex-col gap-1.5">
          <div id="speakPatSent-${pi}" class="font-serif text-lg sm:text-xl font-semibold text-on-surface leading-relaxed" lang="zh-Hant">
            ${esc(pat.prefix || "")}<span class="speak-slot-hl">${esc(opt.zh || "")}</span>${esc(pat.suffix || "")}
          </div>
          <div id="speakPatPy-${pi}" class="font-code text-xs text-primary leading-snug">${esc(fullPy)}</div>
          <div id="speakPatVn-${pi}" class="text-xs sm:text-sm text-on-surface-variant leading-snug">${esc(fullVn)}</div>
        </div>

        <div class="flex flex-col gap-1.5">
          <span class="text-xs font-semibold text-outline">${esc(pat.slotLabel || "Chạm để hoán đổi cụm từ:")}</span>
          <div class="flex flex-wrap gap-2">
            ${(pat.options || []).map((o, oi) => `
              <button type="button" class="speak-swap-chip ${oi === selIdx ? "is-selected" : ""}" data-speak-pat="${pi}" data-speak-opt="${oi}" aria-pressed="${oi === selIdx}">
                <span class="font-serif text-sm font-bold text-on-surface" lang="zh-Hant">${esc(o.zh)}</span>
                <span class="text-xs text-on-surface-variant">${esc(o.vn)}</span>
              </button>
            `).join("")}
          </div>
        </div>

        ${pat.tip ? `
          <div class="p-2.5 rounded-lg bg-amber-subtle/50 border border-tertiary/20 text-xs text-on-surface-variant flex items-start gap-1.5">
            <span class="material-symbols-outlined text-[16px] text-tertiary shrink-0 mt-0.5" aria-hidden="true">lightbulb</span>
            <span>${esc(pat.tip)}</span>
          </div>
        ` : ""}
      `;
    };

    const renderVocabListHTML = () => vocabs.map((v) => {
      const inBox = Boolean(S.noteByWord && S.noteByWord.has(v.w) && S.settings && S.settings.extra && S.settings.extra[v.w]);
      return `
        <div class="p-2.5 rounded-xl bg-paper-base border border-border-subtle flex items-center justify-between gap-2 min-w-0">
          <div class="min-w-0 flex-1 flex flex-col gap-0.5">
            <div class="flex items-center gap-1.5 flex-wrap">
              <strong class="font-serif text-sm font-bold text-on-surface" lang="zh-Hant">${esc(v.w)}</strong>
              <span class="font-code text-xs text-primary">${esc(v.py || "")}</span>
            </div>
            <span class="text-xs text-on-surface-variant break-words">${esc(v.vn || "")}</span>
            ${v.colloc ? `<span class="text-[11px] font-serif text-secondary font-semibold" lang="zh-Hant">Cụm nói: ${esc(v.colloc)}</span>` : ""}
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" class="w-10 h-10 rounded-full bg-paper-card text-on-surface-variant hover:text-primary hover:bg-cinnabar-subtle flex items-center justify-center border border-border-subtle transition-colors" data-say="${esc(v.colloc || v.w)}" data-rate="0.92" title="Nghe phát âm" aria-label="Nghe ${esc(v.w)}">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
            </button>
            <button type="button" class="w-10 h-10 rounded-full ${inBox ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-paper-card text-on-surface-variant hover:text-secondary hover:bg-jade-subtle border-border-subtle"} flex items-center justify-center border transition-colors" data-speak-save-vocab="${esc(v.w)}" title="${inBox ? "Đã có trong Sổ từ" : "Lưu vào Sổ từ SRS"}" aria-label="${inBox ? "Đã lưu " + esc(v.w) : "Lưu " + esc(v.w) + " vào sổ từ"}">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">${inBox ? "bookmark_added" : "bookmark_add"}</span>
            </button>
          </div>
        </div>
      `;
    }).join("");

    // Local mic recorder state for speaking reflex comparison
    let micRec = null;
    let micStream = null;
    let micChunks = [];
    let micAudioUrl = "";
    let micAudioEl = null;
    let micCapTimer = null;
    let micRecording = false;
    let micPending = false;
    let micSessionId = 0;

    const stopSpeakPlayback = () => {
      if (micAudioEl) { try { micAudioEl.pause(); } catch (e) {} micAudioEl = null; }
    };
    window._stopSpeakPlayback = stopSpeakPlayback;

    const cleanupMicAudio = (clearUrl = false) => {
      if (micCapTimer) { clearTimeout(micCapTimer); micCapTimer = null; }
      stopSpeakPlayback();
      if (clearUrl) {
        micSessionId++;
        micPending = false;
      }
      if (micRec) {
        const oldRec = micRec;
        micRec = null;
        if (clearUrl) {
          oldRec.ondataavailable = null;
          oldRec.onstop = null;
        }
        try { if (oldRec.state !== "inactive") oldRec.stop(); } catch (e) {}
      }
      if (micStream && clearUrl) {
        try { micStream.getTracks().forEach((t) => t.stop()); } catch (e) {}
        micStream = null;
      }
      micRecording = false;
      if (clearUrl && micAudioUrl) {
        try { URL.revokeObjectURL(micAudioUrl); } catch (e) {}
        micAudioUrl = "";
      }
    };
    window._stopSpeakMic = (opts = {}) => cleanupMicAudio(opts.clearUrl !== false);

    const stopReflexCountdown = () => {
      if (window._speakReflexTimer) { clearInterval(window._speakReflexTimer); window._speakReflexTimer = null; }
    };

    const fluentCountOf = () => {
      const resMap = ui.drillResults[scenario.id] || {};
      return drills.filter((d) => resMap[d.id] === "ok").length;
    };

    const renderDrillCardHTML = () => {
      const idx = ui.drillIndex[scenario.id] || 0;
      const dr = drills[idx] || drills[0];
      if (!dr) return "";
      const resMap = ui.drillResults[scenario.id] || {};
      const hintOpen = Boolean(ui.drillHintOpen[scenario.id][dr.id]);
      const revealed = Boolean(ui.drillRevealed[scenario.id][dr.id]);
      const curRes = resMap[dr.id] || "";
      const fluentNow = fluentCountOf();

      return `
        <!-- Step Pills -->
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1.5 flex-wrap">
            ${drills.map((d, di) => {
              const st = resMap[d.id];
              const cls = `speak-step-pill ${di === idx ? "is-current" : ""} ${st === "ok" ? "is-ok" : (st === "again" ? "is-again" : "")}`;
              return `<button type="button" class="${cls}" data-speak-step="${di}" aria-pressed="${di === idx}">Câu ${di + 1}${st === "ok" ? " ✓" : ""}</button>`;
            }).join("")}
          </div>
          <span id="speakDrillProgressPill" class="px-2.5 py-1 rounded-lg bg-jade-subtle text-secondary font-code text-xs font-bold border border-secondary/20">
            Trôi chảy: ${fluentNow}/${drills.length}
          </span>
        </div>

        <!-- Partner Prompt Bubble -->
        <div class="speak-partner-bubble flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="text-xs font-bold uppercase tracking-wide text-secondary inline-flex items-center gap-1">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">record_voice_over</span>
              <span>Đối phương nói (Đài Loan):</span>
            </span>
            <div class="flex items-center gap-1.5">
              <button type="button" id="btnSpeakPartnerAux" aria-pressed="${ui.showPartnerAux}" class="min-h-[40px] px-2.5 py-1 rounded-lg bg-paper-card hover:bg-surface-container text-on-surface-variant border border-border-subtle text-xs font-semibold transition-colors">
                ${ui.showPartnerAux ? "Ẩn Pinyin/Dịch" : "Hiện Pinyin/Dịch"}
              </button>
              <button type="button" class="w-10 h-10 rounded-full bg-jade-subtle hover:bg-secondary text-secondary hover:text-white border border-secondary/30 flex items-center justify-center transition-colors" data-say="${esc(dr.partnerZh)}" data-rate="0.95" title="Nghe đối phương nói" aria-label="Nghe câu hỏi của đối phương">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
              </button>
              <button type="button" class="w-10 h-10 rounded-full bg-paper-card hover:bg-amber-subtle text-tertiary border border-border-subtle flex items-center justify-center transition-colors" data-say="${esc(dr.partnerZh)}" data-rate="0.72" title="Nghe chậm 0.72x" aria-label="Nghe chậm câu hỏi">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">replay</span>
              </button>
            </div>
          </div>
          <p class="font-serif text-lg sm:text-xl font-semibold text-on-surface m-0 leading-relaxed" lang="zh-Hant">${esc(dr.partnerZh)}</p>
          <div class="flex flex-col gap-0.5 ${ui.showPartnerAux ? "" : "hidden"}" id="speakPartnerAuxBox">
            <span class="font-code text-xs text-primary">${esc(dr.partnerPy || "")}</span>
            <span class="text-xs sm:text-sm text-on-surface-variant">${esc(dr.partnerVn || "")}</span>
          </div>
        </div>

        <!-- Learner Mission Box -->
        <div class="p-3.5 rounded-xl bg-cinnabar-subtle/50 border border-primary/20 flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="text-xs font-bold uppercase tracking-wide text-primary inline-flex items-center gap-1">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">bolt</span>
              <span>Nhiệm vụ phản xạ của bạn (nói to bằng tiếng Hoa):</span>
            </span>
            <button type="button" id="btnSpeakHint" aria-pressed="${hintOpen}" class="min-h-[40px] px-3 py-1 rounded-lg bg-paper-card hover:bg-amber-subtle text-tertiary border border-tertiary/30 text-xs font-semibold inline-flex items-center gap-1 transition-colors">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">lightbulb</span>
              <span>${hintOpen ? "Ẩn gợi ý" : "Gợi ý khung & từ"}</span>
            </button>
          </div>
          <p class="text-sm sm:text-base font-semibold text-on-surface m-0 leading-snug">${esc(dr.promptVn)}</p>
          <div id="speakHintBox" class="p-2.5 rounded-lg bg-paper-card border border-border-subtle flex flex-col gap-1.5 ${hintOpen ? "" : "hidden"}">
            <div class="text-xs text-on-surface-variant"><strong class="text-tertiary">Khung gợi ý:</strong> <span class="font-serif font-semibold text-on-surface" lang="zh-Hant">${esc(dr.patternHint || "")}</span></div>
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-xs font-semibold text-outline">Từ cốt lõi:</span>
              ${(dr.keywords || []).map((kw) => `<button type="button" class="min-h-[40px] px-2.5 py-1 rounded-lg bg-paper-base hover:bg-jade-subtle border border-border-subtle font-serif text-xs font-semibold text-on-surface transition-colors" data-say="${esc(kw)}" data-rate="0.9" aria-label="Nghe từ ${esc(kw)}" lang="zh-Hant">${esc(kw)}</button>`).join("")}
            </div>
          </div>
        </div>

        <!-- Reflex Countdown + Optional Mic + Reveal Bar -->
        <div class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" id="btnSpeakTimer" aria-pressed="false" class="min-h-[42px] px-3.5 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition-colors">
              <span class="material-symbols-outlined text-[18px]" id="iconSpeakTimer" aria-hidden="true">timer</span>
              <span id="labelSpeakTimer">Bấm giờ phản xạ (5 giây)</span>
            </button>
            <button type="button" id="btnSpeakRec" aria-pressed="${micRecording}" class="min-h-[42px] px-3 py-2 rounded-xl bg-paper-card hover:bg-cinnabar-subtle text-on-surface hover:text-primary border border-border-subtle text-xs font-semibold inline-flex items-center gap-1.5 transition-colors">
              <span class="material-symbols-outlined text-[18px]" id="iconSpeakRec" aria-hidden="true">${micRecording ? "stop_circle" : "mic"}</span>
              <span id="labelSpeakRec">${micRecording ? "Dừng thu âm" : "Thu âm giọng mình"}</span>
            </button>
            <button type="button" id="btnSpeakPlayRec" class="${micAudioUrl ? "" : "hidden "}min-h-[42px] px-3 py-2 rounded-xl bg-amber-subtle hover:bg-tertiary text-tertiary hover:text-white border border-tertiary/30 text-xs font-semibold inline-flex items-center gap-1 transition-colors">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
              <span>Nghe lại mình nói</span>
            </button>
            <button type="button" id="btnSpeakReveal" aria-pressed="${revealed}" class="min-h-[42px] px-3.5 py-2 rounded-xl bg-jade-subtle hover:bg-secondary text-secondary hover:text-white border border-secondary/30 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors sm:ml-auto">
              <span class="material-symbols-outlined text-[18px]" id="iconSpeakReveal" aria-hidden="true">${revealed ? "visibility_off" : "visibility"}</span>
              <span id="labelSpeakReveal">${revealed ? "Ẩn đáp án mẫu" : "Xem đáp án mẫu"}</span>
            </button>
          </div>
          <div id="speakTimerBarWrap" class="hidden flex flex-col gap-1">
            <div class="flex items-center justify-between text-xs font-semibold">
              <span id="speakTimerStatus" class="text-primary" role="status">Nói to câu trả lời của bạn ngay bây giờ…</span>
              <span id="speakTimerCount" class="font-code text-primary">5.0s</span>
            </div>
            <div class="speak-timer-track"><div id="speakTimerFill" class="speak-timer-fill" style="width:100%"></div></div>
          </div>
        </div>

        <!-- Model Answer & Self-Check -->
        <div id="speakModelBox" class="speak-model-box flex flex-col gap-2.5 ${revealed ? "" : "hidden"}">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="text-xs font-bold uppercase tracking-wide text-secondary">Đáp án chuẩn giọng Đài Loan:</span>
            <div class="flex items-center gap-1.5">
              <button type="button" class="min-h-[40px] px-3 py-1 rounded-xl bg-secondary hover:bg-secondary/90 text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors" data-say="${esc(dr.modelZh)}" data-rate="0.95">
                <span class="material-symbols-outlined text-[17px]" aria-hidden="true">volume_up</span>
                <span>Nghe mẫu</span>
              </button>
              <button type="button" class="w-10 h-10 rounded-xl bg-paper-card hover:bg-amber-subtle text-tertiary border border-border-subtle flex items-center justify-center transition-colors" data-say="${esc(dr.modelZh)}" data-rate="0.72" title="Nghe chậm 0.72x" aria-label="Nghe chậm đáp án mẫu">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">record_voice_over</span>
              </button>
            </div>
          </div>
          <div class="font-serif text-lg sm:text-xl font-bold text-on-surface leading-relaxed" lang="zh-Hant">${esc(dr.modelZh)}</div>
          <div class="font-code text-xs text-primary">${esc(dr.modelPy || "")}</div>
          <div class="text-xs sm:text-sm text-on-surface-variant">${esc(dr.modelVn || "")}</div>
          ${dr.altZh ? `
            <div class="pt-2 border-t border-secondary/20 flex items-center justify-between gap-2 flex-wrap text-xs">
              <span class="text-on-surface-variant"><strong>Cách nói tự nhiên khác:</strong> <span class="font-serif text-sm text-on-surface" lang="zh-Hant">${esc(dr.altZh)}</span></span>
              <button type="button" class="w-10 h-10 rounded-full bg-paper-card hover:bg-secondary text-secondary hover:text-white border border-border-subtle flex items-center justify-center shrink-0 transition-colors" data-say="${esc(dr.altZh)}" data-rate="0.95" title="Nghe cách nói khác" aria-label="Nghe cách nói khác">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
              </button>
            </div>
          ` : ""}
          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-secondary/20">
            <span class="text-xs font-semibold text-on-surface-variant">Bạn tự đánh giá phản xạ câu này:</span>
            <div class="flex items-center gap-2 flex-wrap">
              <button type="button" id="btnSpeakRateAgain" aria-pressed="${curRes === "again"}" class="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${curRes === "again" ? "bg-amber-subtle text-tertiary border-tertiary shadow-sm" : "bg-paper-card text-on-surface-variant border-border-subtle hover:bg-amber-subtle hover:text-tertiary"}">
                ↻ Cần luyện lại
              </button>
              <button type="button" id="btnSpeakRateOk" aria-pressed="${curRes === "ok"}" class="min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${curRes === "ok" ? "bg-secondary text-white border-secondary shadow-sm" : "bg-paper-card text-secondary border-secondary/40 hover:bg-secondary hover:text-white"}">
                ✓ Nói trôi chảy
              </button>
            </div>
          </div>
        </div>

        <!-- Drill Prev / Next -->
        <div class="flex items-center justify-between gap-2 pt-1">
          <button type="button" id="btnSpeakPrevDrill" class="min-h-[40px] px-3 py-1.5 rounded-xl bg-paper-base hover:bg-surface-container text-on-surface border border-border-subtle text-xs font-semibold transition-colors ${idx === 0 ? "opacity-40" : ""}" ${idx === 0 ? "disabled" : ""}>← Câu trước</button>
          <button type="button" id="btnSpeakNextDrill" class="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-paper-base hover:bg-surface-container text-on-surface border border-border-subtle text-xs font-semibold transition-colors ${idx >= drills.length - 1 ? "opacity-40" : ""}" ${idx >= drills.length - 1 ? "disabled" : ""}>Câu tiếp →</button>
        </div>
      `;
    };

    setView(`
      <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-md w-full">
        <!-- Top Bar -->
        <section class="dicta-tier-scope ${meta.tier} flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-border-subtle">
          <div class="flex items-center gap-2 flex-wrap min-w-0">
            <a href="#giao-tiep" class="min-h-[40px] px-3 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs sm:text-sm font-semibold inline-flex items-center gap-1 no-underline whitespace-nowrap transition-colors">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_back</span>
              <span>Danh sách tình huống</span>
            </a>
            <span class="home-band-tier-pill">${esc(scenario.bandLabel || scenario.band)}</span>
            <span class="home-band-status-pill bg-paper-card text-on-surface-variant border border-border-subtle font-code">${patterns.length} khung · ${drills.length} phản xạ</span>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <button type="button" id="btnSpeakMarkDone" aria-pressed="${isDoneInit}" class="min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${isDoneInit ? "bg-secondary text-white border-secondary shadow-sm" : "bg-paper-card hover:bg-jade-subtle text-on-surface hover:text-secondary border-border-subtle"}">
              <span class="material-symbols-outlined text-[17px]" aria-hidden="true">${isDoneInit ? "check_circle" : "task_alt"}</span>
              <span id="btnSpeakMarkDoneLabel">${isDoneInit ? "Đã hoàn thành" : "Đánh dấu đã luyện"}</span>
            </button>
          </div>
        </section>

        <!-- Main 8 + 4 Grid -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
          <div class="lg:col-span-8 flex flex-col gap-space-md min-w-0">
            <!-- Header Card -->
            <section class="dicta-lesson-card ${meta.tier} p-4 sm:p-space-lg flex flex-col gap-2">
              <span class="text-xs font-semibold text-on-surface-variant">${esc(scenario.categoryName || "Giao tiếp Đài Loan")}</span>
              <h1 class="font-headline-lg text-2xl sm:text-3xl font-bold text-on-surface font-serif m-0 leading-snug" lang="zh-Hant">${esc(scenario.title)}</h1>
              <p class="text-sm font-semibold text-on-surface-variant m-0">${esc(scenario.titleVn || "")}</p>
              <p class="text-xs sm:text-sm text-on-surface-variant m-0 leading-relaxed">${esc(scenario.summary || "")}</p>
            </section>

            <!-- Part 1: Swappable Grammar Pattern Studio -->
            <section class="bg-paper-card rounded-2xl p-4 sm:p-space-lg border border-border-subtle shadow-sm flex flex-col gap-3.5" id="speakPatternsSection">
              <div class="flex items-center justify-between gap-2 flex-wrap pb-2.5 border-b border-border-subtle">
                <div class="flex flex-col gap-0.5">
                  <h2 class="font-headline-md text-base sm:text-lg font-bold text-on-surface m-0 flex items-center gap-2">
                    <span class="material-symbols-outlined text-tertiary text-[20px]" aria-hidden="true">auto_awesome</span>
                    <span>Bước 1 · Khung ngữ pháp hoán đổi (${patterns.length} khung)</span>
                  </h2>
                  <span class="text-xs text-on-surface-variant">Chạm vào từng cụm bên dưới để ghép câu mới ngay lập tức và đọc to theo giọng Đài Loan.</span>
                </div>
                <button type="button" id="btnSpeakAutoPlay" aria-pressed="${ui.autoPlaySwap}" class="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 transition-colors ${ui.autoPlaySwap ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-paper-base text-on-surface-variant border-border-subtle"}">
                  <span class="material-symbols-outlined text-[16px]" aria-hidden="true">volume_up</span>
                  <span>Tự đọc khi đổi cụm</span>
                </button>
              </div>
              <div class="flex flex-col gap-3">
                ${patterns.map((pat, pi) => `
                  <div class="p-3.5 sm:p-4 rounded-xl bg-paper-base border border-border-subtle flex flex-col gap-3" id="speakPatCard-${pi}">
                    ${renderPatternCardInner(pat, pi)}
                  </div>
                `).join("")}
              </div>
            </section>

            <!-- Part 2: Timed Speaking Reflex Drills -->
            <section class="bg-paper-card rounded-2xl p-4 sm:p-space-lg border border-border-subtle shadow-sm flex flex-col gap-3.5" id="speakDrillsSection">
              <div class="flex items-center justify-between gap-2 flex-wrap pb-2.5 border-b border-border-subtle">
                <div class="flex flex-col gap-0.5">
                  <h2 class="font-headline-md text-base sm:text-lg font-bold text-on-surface m-0 flex items-center gap-2">
                    <span class="material-symbols-outlined text-primary text-[20px]" aria-hidden="true">bolt</span>
                    <span>Bước 2 · Phản xạ tình huống thực chiến (${drills.length} câu)</span>
                  </h2>
                  <span class="text-xs text-on-surface-variant">Nghe đối phương nói → Bấm giờ 5 giây &amp; tự nói to → So sánh đáp án chuẩn Đài Loan.</span>
                </div>
              </div>
              <div id="speakDrillHost" class="flex flex-col gap-3.5">
                ${renderDrillCardHTML()}
              </div>
            </section>

            <!-- Prev / Next Scenario Footer -->
            <div class="flex items-center justify-between gap-2 flex-wrap">
              ${prevScenario ? `<a href="#giao-tiep/${encodeURIComponent(prevScenario.id)}" class="min-h-[42px] px-3.5 py-2 rounded-xl bg-paper-card hover:bg-surface-container text-on-surface border border-border-subtle text-xs font-semibold inline-flex items-center gap-1.5 no-underline max-w-[48%]"><span aria-hidden="true">←</span><span class="truncate">${esc(prevScenario.title)}</span></a>` : `<span></span>`}
              ${nextScenario ? `<a href="#giao-tiep/${encodeURIComponent(nextScenario.id)}" class="min-h-[42px] px-3.5 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 no-underline max-w-[48%]"><span class="truncate">Tình huống tiếp: ${esc(nextScenario.title)}</span><span aria-hidden="true">→</span></a>` : ""}
            </div>
          </div>

          <!-- Sticky Sidebar: Core Speaking Vocab & Fast Match Bridge -->
          <aside class="lg:col-span-4 lg:sticky lg:top-24 flex flex-col gap-space-md min-w-0">
            <section class="bg-paper-card p-4 rounded-2xl border border-border-subtle shadow-sm flex flex-col gap-2.5">
              <div class="flex items-center justify-between gap-2 pb-2 border-b border-border-subtle">
                <h3 class="font-label-md text-xs font-bold text-on-surface uppercase m-0 flex items-center gap-1.5">
                  <span class="w-1.5 h-3.5 rounded-full bg-secondary inline-block"></span>
                  <span>Từ vựng &amp; cụm nói cốt lõi (${vocabs.length})</span>
                </h3>
                <button type="button" id="btnSpeakSaveAllVocab" class="min-h-[40px] px-3 py-1.5 rounded-lg bg-cinnabar-subtle text-primary hover:bg-primary-container hover:text-on-primary text-xs font-semibold transition-colors">Lưu tất cả</button>
              </div>
              <div id="speakVocabList" class="flex flex-col gap-2">
                ${renderVocabListHTML()}
              </div>
              ${vocabs.length >= 3 ? `
                <button type="button" id="btnSpeakMatchVocab" class="min-h-[42px] w-full mt-1 px-3.5 py-2 rounded-xl bg-jade-subtle hover:bg-secondary text-secondary hover:text-white border border-secondary/30 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">style</span>
                  <span>Ghép cặp ${vocabs.length} từ tình huống này →</span>
                </button>
              ` : ""}
            </section>
          </aside>
        </div>
      </div>
    `);

    const syncMarkDoneUI = () => {
      const doneNow = Boolean(getSpeakingSaved().completed[scenario.id]);
      const btn = $("#btnSpeakMarkDone");
      const lbl = $("#btnSpeakMarkDoneLabel");
      if (btn) {
        btn.setAttribute("aria-pressed", String(doneNow));
        btn.className = `min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${doneNow ? "bg-secondary text-white border-secondary shadow-sm" : "bg-paper-card hover:bg-jade-subtle text-on-surface hover:text-secondary border-border-subtle"}`;
        const ic = btn.querySelector(".material-symbols-outlined");
        if (ic) ic.textContent = doneNow ? "check_circle" : "task_alt";
      }
      if (lbl) lbl.textContent = doneNow ? "Đã hoàn thành" : "Đánh dấu đã luyện";
    };

    const btnDone = $("#btnSpeakMarkDone");
    if (btnDone) {
      btnDone.onclick = () => {
        const curSaved = getSpeakingSaved();
        if (curSaved.completed[scenario.id]) {
          curSaved.completedRemoved[scenario.id] = Math.max(Date.now(), (Number(curSaved.completed[scenario.id]) || 0) + 1);
          delete curSaved.completed[scenario.id];
          showToast("Đã bỏ đánh dấu hoàn thành tình huống.");
        } else {
          curSaved.completed[scenario.id] = Math.max(Date.now(), (Number(curSaved.completedRemoved[scenario.id]) || 0) + 1);
          delete curSaved.completedRemoved[scenario.id];
          showToast(`✓ Đã đánh dấu hoàn thành "${scenario.title}"!`);
        }
        syncMarkDoneUI();
        saveSpeaking();
      };
    }

    // ---- Pattern Swapper Bindings (In-Place Update!) ----
    const btnAutoPlay = $("#btnSpeakAutoPlay");
    if (btnAutoPlay) {
      btnAutoPlay.onclick = () => {
        ui.autoPlaySwap = !ui.autoPlaySwap;
        btnAutoPlay.setAttribute("aria-pressed", String(ui.autoPlaySwap));
        btnAutoPlay.className = `min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 transition-colors ${ui.autoPlaySwap ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-paper-base text-on-surface-variant border-border-subtle"}`;
      };
    }

    const flushSpeakSwapSave = () => {
      if (window._speakSwapSaveTimer) {
        clearTimeout(window._speakSwapSaveTimer);
        window._speakSwapSaveTimer = null;
        saveSpeaking();
      }
    };
    window._flushSpeakSwapSave = flushSpeakSwapSave;
    const bindPatternSwaps = () => {
      document.querySelectorAll("[data-speak-pat][data-speak-opt]").forEach((btn) => {
        btn.onclick = () => {
          const pi = Number(btn.dataset.speakPat);
          const oi = Number(btn.dataset.speakOpt);
          const pat = patterns[pi];
          if (!pat) return;
          ui.swapSelection[scenario.id][pi] = oi;
          const { fullZh, fullPy, fullVn, opt } = assemblePattern(pat, oi);
          const sentEl = $(`#speakPatSent-${pi}`);
          const pyEl = $(`#speakPatPy-${pi}`);
          const vnEl = $(`#speakPatVn-${pi}`);
          const playBtn = $(`#speakPatPlay-${pi}`);
          const slowBtn = $(`#speakPatSlow-${pi}`);
          if (sentEl) sentEl.innerHTML = `${esc(pat.prefix || "")}<span class="speak-slot-hl">${esc(opt.zh || "")}</span>${esc(pat.suffix || "")}`;
          if (pyEl) pyEl.textContent = fullPy;
          if (vnEl) vnEl.textContent = fullVn;
          if (playBtn) playBtn.dataset.say = fullZh;
          if (slowBtn) slowBtn.dataset.say = fullZh;
          document.querySelectorAll(`[data-speak-pat="${pi}"]`).forEach((chip) => {
            const on = Number(chip.dataset.speakOpt) === oi;
            chip.classList.toggle("is-selected", on);
            chip.setAttribute("aria-pressed", String(on));
          });
          const curSaved = getSpeakingSaved();
          curSaved.swapsCount = Math.min(100000, (Number(curSaved.swapsCount) || 0) + 1);
          if (window._speakSwapSaveTimer) clearTimeout(window._speakSwapSaveTimer);
          window._speakSwapSaveTimer = setTimeout(() => {
            window._speakSwapSaveTimer = null;
            saveSpeaking();
          }, 600);
          if (ui.autoPlaySwap) say(fullZh, 0.95);
        };
      });
    };
    bindPatternSwaps();

    // ---- Timed Reflex Drill Bindings ----
    const drillHost = $("#speakDrillHost");
    const refreshDrillView = () => {
      stopReflexCountdown();
      cleanupMicAudio(false);
      if (!drillHost) return;
      drillHost.innerHTML = renderDrillCardHTML();
      bindDrillEvents();
    };

    const bindDrillEvents = () => {
      if (!drillHost) return;
      const idx = ui.drillIndex[scenario.id] || 0;
      const dr = drills[idx] || drills[0];
      if (!dr) return;

      drillHost.querySelectorAll("[data-speak-step]").forEach((b) => {
        b.onclick = () => {
          cleanupMicAudio(true);
          ui.drillIndex[scenario.id] = Number(b.dataset.speakStep) || 0;
          refreshDrillView();
        };
      });

      const btnAux = $("#btnSpeakPartnerAux");
      if (btnAux) {
        btnAux.onclick = () => {
          ui.showPartnerAux = !ui.showPartnerAux;
          btnAux.setAttribute("aria-pressed", String(ui.showPartnerAux));
          btnAux.textContent = ui.showPartnerAux ? "Ẩn Pinyin/Dịch" : "Hiện Pinyin/Dịch";
          const auxBox = $("#speakPartnerAuxBox");
          if (auxBox) auxBox.classList.toggle("hidden", !ui.showPartnerAux);
        };
      }

      const btnHint = $("#btnSpeakHint");
      if (btnHint) {
        btnHint.onclick = () => {
          const next = !ui.drillHintOpen[scenario.id][dr.id];
          ui.drillHintOpen[scenario.id][dr.id] = next;
          btnHint.setAttribute("aria-pressed", String(next));
          const lbl = btnHint.querySelector("span:last-child");
          if (lbl) lbl.textContent = next ? "Ẩn gợi ý" : "Gợi ý khung & từ";
          const hBox = $("#speakHintBox");
          if (hBox) hBox.classList.toggle("hidden", !next);
        };
      }

      const btnReveal = $("#btnSpeakReveal");
      if (btnReveal) {
        btnReveal.onclick = () => {
          const next = !ui.drillRevealed[scenario.id][dr.id];
          ui.drillRevealed[scenario.id][dr.id] = next;
          if (next) {
            stopReflexCountdown();
            const tBtn = $("#btnSpeakTimer");
            const tIc = $("#iconSpeakTimer");
            const tLbl = $("#labelSpeakTimer");
            if (tBtn && tBtn.getAttribute("aria-pressed") === "true") {
              tBtn.setAttribute("aria-pressed", "false");
              if (tIc) tIc.textContent = "timer";
              if (tLbl) tLbl.textContent = "Bấm giờ lại (5 giây)";
            }
          }
          btnReveal.setAttribute("aria-pressed", String(next));
          const rIc = $("#iconSpeakReveal"), rLbl = $("#labelSpeakReveal");
          if (rIc) rIc.textContent = next ? "visibility_off" : "visibility";
          if (rLbl) rLbl.textContent = next ? "Ẩn đáp án mẫu" : "Xem đáp án mẫu";
          const mBox = $("#speakModelBox");
          if (mBox) mBox.classList.toggle("hidden", !next);
        };
      }

      const btnTimer = $("#btnSpeakTimer");
      if (btnTimer) {
        btnTimer.onclick = () => {
          const wrap = $("#speakTimerBarWrap");
          const statusEl = $("#speakTimerStatus");
          const countEl = $("#speakTimerCount");
          const fillEl = $("#speakTimerFill");
          const lblEl = $("#labelSpeakTimer");
          const icEl = $("#iconSpeakTimer");
          if (window._speakReflexTimer) {
            stopReflexCountdown();
            btnTimer.setAttribute("aria-pressed", "false");
            if (icEl) icEl.textContent = "timer";
            if (lblEl) lblEl.textContent = "Bấm giờ lại (5 giây)";
            if (statusEl) statusEl.textContent = "Đã dừng — bấm \"Xem đáp án mẫu\" để so sánh câu của bạn!";
            return;
          }
          const durationMs = 5000;
          const startedAt = Date.now();
          btnTimer.setAttribute("aria-pressed", "true");
          if (icEl) icEl.textContent = "stop_circle";
          if (lblEl) lblEl.textContent = "Nói xong · Dừng";
          if (wrap) wrap.classList.remove("hidden");
          if (statusEl) statusEl.textContent = "Nói to câu trả lời của bạn ngay bây giờ…";
          if (countEl) countEl.textContent = "5.0s";
          if (fillEl) fillEl.style.width = "100%";
          window._speakReflexTimer = setInterval(() => {
            const left = Math.max(0, durationMs - (Date.now() - startedAt));
            if (countEl) countEl.textContent = `${(left / 1000).toFixed(1)}s`;
            if (fillEl) fillEl.style.width = `${Math.round((left / durationMs) * 100)}%`;
            if (left <= 0) {
              stopReflexCountdown();
              btnTimer.setAttribute("aria-pressed", "false");
              if (icEl) icEl.textContent = "timer";
              if (lblEl) lblEl.textContent = "Bấm giờ lại (5 giây)";
              if (statusEl) statusEl.textContent = "Hết 5 giây! Hãy mở đáp án mẫu & nghe giọng chuẩn Đài Loan.";
            }
          }, 100);
        };
      }

      const btnRec = $("#btnSpeakRec");
      const btnPlayRec = $("#btnSpeakPlayRec");
      if (btnRec) {
        btnRec.onclick = async () => {
          if (micRecording) {
            cleanupMicAudio(false);
            btnRec.setAttribute("aria-pressed", "false");
            const ic = $("#iconSpeakRec"), lb = $("#labelSpeakRec");
            if (ic) ic.textContent = "mic";
            if (lb) lb.textContent = "Thu âm lại";
            return;
          }
          if (micPending) return;
          if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
            showToast("Trình duyệt này chưa hỗ trợ ghi âm micro — bạn cứ nói to và so sánh với giọng mẫu nhé!");
            return;
          }
          const mySeq = window._speakSeq;
          const reqDrillIdx = idx;
          cleanupMicAudio(true);
          const thisSession = ++micSessionId;
          micPending = true;
          try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            micPending = false;
            if (window._speakSeq !== mySeq || micSessionId !== thisSession || ui.drillIndex[scenario.id] !== reqDrillIdx) {
              try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
              return;
            }
            if ("speechSynthesis" in window) { try { window.speechSynthesis.cancel(); } catch (e) {} }
            micStream = stream;
            const localChunks = [];
            micChunks = localChunks;
            const rec = new MediaRecorder(stream);
            micRec = rec;
            rec.ondataavailable = (ev) => {
              if (thisSession !== micSessionId || window._speakSeq !== mySeq) return;
              if (ev.data && ev.data.size > 0) localChunks.push(ev.data);
            };
            rec.onstop = () => {
              try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
              if (micStream === stream) micStream = null;
              if (micRec === rec) micRec = null;
              if (thisSession !== micSessionId || window._speakSeq !== mySeq || ui.drillIndex[scenario.id] !== reqDrillIdx) {
                return;
              }
              micRecording = false;
              if (localChunks.length) {
                if (micAudioUrl) { try { URL.revokeObjectURL(micAudioUrl); } catch (e) {} }
                micAudioUrl = URL.createObjectURL(new Blob(localChunks, { type: rec.mimeType || "audio/webm" }));
                const pr = $("#btnSpeakPlayRec");
                if (pr) pr.classList.remove("hidden");
              }
              const rBtn = $("#btnSpeakRec"), ic = $("#iconSpeakRec"), lb = $("#labelSpeakRec");
              if (rBtn) rBtn.setAttribute("aria-pressed", "false");
              if (ic) ic.textContent = "mic";
              if (lb) lb.textContent = "Thu âm lại";
            };
            micRecording = true;
            rec.start();
            btnRec.setAttribute("aria-pressed", "true");
            const ic = $("#iconSpeakRec"), lb = $("#labelSpeakRec");
            if (ic) ic.textContent = "stop_circle";
            if (lb) lb.textContent = "Dừng thu âm";
            micCapTimer = setTimeout(() => { if (micRecording && thisSession === micSessionId) cleanupMicAudio(false); }, 20000);
          } catch (err) {
            micPending = false;
            showToast("Không mở được micro — bạn vẫn có thể nói to và nghe đáp án mẫu.");
          }
        };
      }
      if (btnPlayRec) {
        btnPlayRec.onclick = () => {
          if (!micAudioUrl) return;
          if ("speechSynthesis" in window) { try { window.speechSynthesis.cancel(); } catch (e) {} }
          stopSpeakPlayback();
          micAudioEl = new Audio(micAudioUrl);
          micAudioEl.play().catch(() => {});
        };
      }

      const recordDrillRating = (val) => {
        ui.drillResults[scenario.id][dr.id] = val;
        const okNow = fluentCountOf();
        const curSaved = getSpeakingSaved();
        if (okNow > (Number(curSaved.drillBest[scenario.id]) || 0)) {
          curSaved.drillBest[scenario.id] = okNow;
        }
        if (okNow >= drills.length && !curSaved.completed[scenario.id]) {
          curSaved.completed[scenario.id] = Math.max(Date.now(), (Number(curSaved.completedRemoved[scenario.id]) || 0) + 1);
          delete curSaved.completedRemoved[scenario.id];
          syncMarkDoneUI();
          showToast(`🎉 Tuyệt vời! Bạn đã phản xạ trôi chảy trọn bộ "${scenario.title}"!`);
        } else if (val === "ok") {
          showToast(`✓ Đã đạt phản xạ câu ${idx + 1}/${drills.length}!`);
        }
        saveSpeaking();
        refreshDrillView();
      };

      const btnOk = $("#btnSpeakRateOk");
      const btnAgain = $("#btnSpeakRateAgain");
      if (btnOk) btnOk.onclick = () => recordDrillRating("ok");
      if (btnAgain) btnAgain.onclick = () => recordDrillRating("again");

      const btnPrev = $("#btnSpeakPrevDrill");
      const btnNext = $("#btnSpeakNextDrill");
      if (btnPrev) btnPrev.onclick = () => { if (idx > 0) { cleanupMicAudio(true); ui.drillIndex[scenario.id] = idx - 1; refreshDrillView(); } };
      if (btnNext) btnNext.onclick = () => { if (idx < drills.length - 1) { cleanupMicAudio(true); ui.drillIndex[scenario.id] = idx + 1; refreshDrillView(); } };
    };
    bindDrillEvents();

    // ---- Sidebar Core Vocab Save & Fast Match Bridge ----
    const bindVocabButtons = () => {
      document.querySelectorAll("[data-speak-save-vocab]").forEach((btn) => {
        btn.onclick = async () => {
          const w = btn.dataset.speakSaveVocab;
          const v = vocabByWord.get(w);
          if (!v) return;
          const already = Boolean(S.noteByWord && S.noteByWord.has(w) && S.settings && S.settings.extra && S.settings.extra[w]);
          if (already) { showToast(`"${w}" đã có trong Sổ từ SRS!`); return; }
          await saveWordToNotebook(v.w, v.py, v.vn, scenario.band || "Giao tiếp", { where: "Giao tiếp" });
          const vHost = $("#speakVocabList");
          if (vHost) { vHost.innerHTML = renderVocabListHTML(); bindVocabButtons(); }
        };
      });
    };
    bindVocabButtons();

    const btnSaveAll = $("#btnSpeakSaveAllVocab");
    if (btnSaveAll) {
      btnSaveAll.onclick = async () => {
        if (btnSaveAll.disabled) return;
        btnSaveAll.disabled = true;
        try {
          let added = 0;
          for (const v of vocabs) {
            const already = Boolean(S.noteByWord && S.noteByWord.has(v.w) && S.settings && S.settings.extra && S.settings.extra[v.w]);
            if (already) continue;
            await saveWordToNotebook(v.w, v.py, v.vn, scenario.band || "Giao tiếp", { where: "Giao tiếp", silent: true, skipSave: true });
            added++;
          }
          if (added > 0) { try { await saveSettings(); } catch (e) {} }
          const vHost = $("#speakVocabList");
          if (vHost) { vHost.innerHTML = renderVocabListHTML(); bindVocabButtons(); }
          showToast(added > 0 ? `Đã lưu ${added} từ giao tiếp vào Sổ từ SRS!` : "Toàn bộ từ tình huống này đã có trong Sổ từ!");
        } finally {
          btnSaveAll.disabled = false;
        }
      };
    }

    const btnMatch = $("#btnSpeakMatchVocab");
    if (btnMatch) {
      btnMatch.onclick = () => {
        const items = vocabs.map((v, i) => ({
          id: `speak_${scenario.id}_${i}`,
          n: S.noteByWord.get(v.w) || null,
          w: v.w,
          py: v.py || "",
          pos: "",
          meaning: v.vn || "",
          fullMeaning: v.colloc ? `${v.vn} (${v.colloc})` : (v.vn || ""),
          source: "practice",
          lapses: 0,
          cardType: "rec"
        })).filter((it) => it.w && it.meaning);
        if (!items.length) return;
        stopReflexCountdown();
        flushSpeakSwapSave();
        window._flushSpeakSwapSave = null;
        window._speakSeq = (window._speakSeq || 0) + 1;
        cleanupMicAudio(true);
        window._stopSpeakMic = null;
        window._stopSpeakPlayback = null;
        try { history.pushState(null, "", "#hoc/ghep-cap"); } catch (e) {}
        document.querySelectorAll("[data-view]").forEach((a) => {
          if (a.dataset.view === "thu-muc") a.setAttribute("aria-current", "page");
          else a.removeAttribute("aria-current");
        });
        startMatchSession({ scope: "practice", customItems: items, listenMode: false });
      };
    }
    return;
  }

  // ===================== MODE 2: SPEAKING SCENARIO LIBRARY (#giao-tiep) =====================
  const saved = getSpeakingSaved();
  const completedCount = scenarios.filter((s) => Boolean(saved.completed[s.id])).length;
  const swapsTotal = Number(saved.swapsCount) || 0;
  const suggested = scenarios.find((s) => !saved.completed[s.id]) || scenarios[0];

  const pillCls = (on) => on
    ? "min-h-[40px] inline-flex items-center px-3 py-1.5 rounded-lg bg-primary-container text-on-primary text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
    : "min-h-[40px] inline-flex items-center px-3 py-1.5 rounded-lg bg-paper-card text-on-surface-variant hover:bg-paper-muted text-xs font-medium border border-border-subtle transition-colors whitespace-nowrap";
  const statusPillCls = (on) => on
    ? "min-h-[40px] inline-flex items-center px-3 py-1.5 rounded-lg bg-secondary text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
    : "min-h-[40px] inline-flex items-center px-3 py-1.5 rounded-lg bg-paper-card text-on-surface-variant hover:bg-paper-muted text-xs font-medium border border-border-subtle transition-colors whitespace-nowrap";

  const renderLibraryGridHTML = () => {
    const curSaved = getSpeakingSaved();
    const q = String(ui.searchQuery || "").trim().toLowerCase();
    const list = scenarios.filter((s) => {
      if (ui.bandFilter !== "all" && s.band !== ui.bandFilter) return false;
      const done = Boolean(curSaved.completed[s.id]);
      if (ui.statusFilter === "done" && !done) return false;
      if (ui.statusFilter === "todo" && done) return false;
      if (q) {
        const hay = `${s.title} ${s.titleVn} ${s.summary} ${s.categoryName} ${(s.patterns || []).map((p) => p.frame).join(" ")} ${(s.vocab || []).map((v) => v.w).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (!list.length) {
      return `<div class="p-8 text-center text-sm text-on-surface-variant bg-paper-card rounded-2xl border border-border-subtle">Không tìm thấy tình huống giao tiếp phù hợp với bộ lọc hiện tại.</div>`;
    }
    return `
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-space-md">
        ${list.map((s) => {
          const meta = BAND_META[s.band] || BAND_META.B1;
          const done = Boolean(curSaved.completed[s.id]);
          const tot = (s.reflexDrills || []).length;
          const best = Math.min(tot, Number(curSaved.drillBest[s.id]) || 0);
          return `
            <a href="#giao-tiep/${encodeURIComponent(s.id)}" class="dicta-topic-card ${meta.tier}${done ? " is-completed" : ""} no-underline text-left">
              <div class="flex flex-col gap-1.5 w-full min-w-0">
                <div class="flex items-center justify-between gap-1.5 flex-wrap">
                  <span class="home-band-tier-pill">${esc(s.bandLabel || s.band)}</span>
                  ${done
                    ? `<span class="home-band-status-pill bg-jade-subtle text-secondary">✓ Đã luyện${best > 0 ? ` · ${best}/${tot}` : ""}</span>`
                    : `<span class="text-[11px] font-code text-outline">${(s.patterns || []).length} khung · ${tot} phản xạ</span>`}
                </div>
                <h3 class="font-serif text-base font-bold dicta-topic-title leading-snug m-0 break-words" lang="zh-Hant">${esc(s.title)}</h3>
                <div class="text-xs font-semibold text-on-surface-variant">${esc(s.titleVn || "")}</div>
                <p class="text-xs text-on-surface-variant line-clamp-2 m-0 leading-relaxed">${esc(s.summary || "")}</p>
              </div>
              <div class="flex flex-wrap items-center gap-1 mt-1">
                ${(s.vocab || []).slice(0, 4).map((v) => `<span class="px-1.5 py-0.5 rounded bg-paper-base border border-border-subtle font-serif text-[11px] text-secondary" lang="zh-Hant">${esc(v.w)}</span>`).join("")}
              </div>
              <div class="flex items-center justify-between text-xs pt-2 mt-auto border-t border-border-subtle/60 w-full">
                <span class="font-code text-outline">${best > 0 ? `Phản xạ: ${best}/${tot}` : `${(s.vocab || []).length} từ cốt lõi`}</span>
                <span class="font-semibold ${done ? "text-secondary" : "text-primary"}">${done ? "Luyện lại →" : "Luyện ngay →"}</span>
              </div>
            </a>
          `;
        }).join("")}
      </div>
    `;
  };

  setView(`
    <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-lg w-full">
      <!-- Cohesive Panda Banner -->
      <section class="home-band-card vocab-parent-banner tier-c !flex-col md:!flex-row md:items-center !justify-between !gap-4">
        <span class="home-band-watermark" aria-hidden="true" lang="zh-Hant">說</span>
        <div class="flex items-start gap-3.5 min-w-0 relative z-10">
          <img src="img/home-dictation.jpg" alt="" width="56" height="56" loading="lazy" class="home-band-avatar shrink-0" onerror="this.onerror=null;this.src='img/icon-192.png'">
          <div class="min-w-0 flex flex-col gap-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="home-band-tier-pill">${fmt(scenarios.length)} tình huống Đài Loan · Band A2–B2</span>
              <span class="home-band-status-pill bg-jade-subtle text-secondary border border-secondary/20 font-code">✓ Đã luyện ${fmt(completedCount)}/${fmt(scenarios.length)}</span>
              ${swapsTotal > 0 ? `<span class="home-band-status-pill bg-amber-subtle text-tertiary border border-tertiary/30 font-code">${fmt(swapsTotal)} lượt ghép khung</span>` : ""}
            </div>
            <h1 class="font-display text-2xl md:text-3xl text-on-surface font-semibold tracking-tight font-serif m-0 leading-tight">
              Phản Xạ Giao Tiếp <span class="text-outline font-normal text-xl" lang="zh-Hant">口說</span>
            </h1>
            <p class="font-body-sm text-xs sm:text-sm text-on-surface-variant m-0 leading-relaxed max-w-2xl">
              Nói bật câu nhanh theo tình huống thực tế Đài Loan: hoán đổi từ vào khung ngữ pháp cốt lõi, bấm giờ phản xạ 5 giây và ghép cặp từ vựng nói ngay lập tức.
            </p>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0 relative z-10">
          <a href="#giao-tiep/${encodeURIComponent(suggested.id)}" id="btnSpeakSuggested" class="min-h-[42px] px-4 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 no-underline transition-colors max-w-full">
            <span class="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">record_voice_over</span>
            <span class="truncate max-w-[220px]">${completedCount > 0 ? "Luyện tiếp" : "Bắt đầu"}: ${esc(suggested.title)}</span>
          </a>
        </div>
      </section>

      <!-- Filters & Search -->
      <section class="bg-paper-card rounded-2xl p-4 border border-border-subtle shadow-sm flex flex-col gap-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-xs font-bold text-outline uppercase mr-0.5">Band:</span>
            ${[["all", `Tất cả (${scenarios.length})`], ["A2", `A2 (${scenarios.filter((s) => s.band === "A2").length})`], ["B1", `B1 (${scenarios.filter((s) => s.band === "B1").length})`], ["B2", `B2 (${scenarios.filter((s) => s.band === "B2").length})`]].map(([k, lbl]) => `<button type="button" class="${pillCls(ui.bandFilter === k)}" data-speak-band="${k}" aria-pressed="${ui.bandFilter === k}">${lbl}</button>`).join("")}
          </div>
          <div class="dict-search-box relative flex items-center w-full sm:w-64 px-3">
            <span class="material-symbols-outlined text-[18px] text-outline mr-1.5 shrink-0" aria-hidden="true">search</span>
            <input id="speakSearchInput" type="search" value="${esc(ui.searchQuery || "")}" placeholder="Tìm tình huống, khung câu..." aria-label="Tìm tình huống, khung câu" class="w-full min-w-0 h-10 bg-transparent text-xs sm:text-sm text-on-surface placeholder:text-outline focus:outline-none" autocomplete="off">
          </div>
        </div>
        <div class="flex items-center gap-1.5 flex-wrap pt-2 border-t border-border-subtle/60">
          <span class="text-xs font-bold text-outline uppercase mr-0.5">Trạng thái:</span>
          ${[["all", "Tất cả"], ["todo", "Chưa luyện"], ["done", `✓ Đã luyện (${completedCount})`]].map(([k, lbl]) => `<button type="button" class="${statusPillCls(ui.statusFilter === k)}" data-speak-status="${k}" aria-pressed="${ui.statusFilter === k}">${lbl}</button>`).join("")}
        </div>
      </section>

      <div id="speakLibraryGridHost">
        ${renderLibraryGridHTML()}
      </div>
    </div>
  `);

  const refreshLibraryGrid = () => {
    const host = $("#speakLibraryGridHost");
    if (host) host.innerHTML = renderLibraryGridHTML();
  };
  document.querySelectorAll("[data-speak-band]").forEach((b) => {
    b.onclick = () => {
      ui.bandFilter = b.dataset.speakBand;
      document.querySelectorAll("[data-speak-band]").forEach((el) => {
        const on = el.dataset.speakBand === ui.bandFilter;
        el.setAttribute("aria-pressed", String(on));
        el.className = pillCls(on);
      });
      refreshLibraryGrid();
    };
  });
  document.querySelectorAll("[data-speak-status]").forEach((b) => {
    b.onclick = () => {
      ui.statusFilter = b.dataset.speakStatus;
      document.querySelectorAll("[data-speak-status]").forEach((el) => {
        const on = el.dataset.speakStatus === ui.statusFilter;
        el.setAttribute("aria-pressed", String(on));
        el.className = statusPillCls(on);
      });
      refreshLibraryGrid();
    };
  });
  const sInp = $("#speakSearchInput");
  if (sInp) {
    const refresh = () => {
      ui.searchQuery = sInp.value || "";
      refreshLibraryGrid();
    };
    sInp.oninput = refresh;
    sInp.onsearch = refresh;
  }
};

// =========================================================================
// 4d. LUYỆN VIẾT TIẾNG HOA (C3: Hanzi Stroke Lab & Taiwan Composition Studio)
// =========================================================================
VIEWS["luyen-viet"] = async (arg) => {
  if (!window.WritingStudio || typeof window.WritingStudio.render !== "function") {
    setView(`<div class="max-w-4xl mx-auto px-margin py-space-xl"><div class="note">Không tải được module Luyện viết (js/writing.js). Vui lòng tải lại trang.</div></div>`);
    return;
  }
  await window.WritingStudio.render(arg, {
    S,
    esc,
    fmt,
    getJSON,
    strokeData,
    getHanziWriterColors,
    speak: typeof say === "function" ? say : () => {},
    saveSettings,
    itemOf,
    pyOf,
    noteLevel,
    inLearning,
    cardId,
    toTraditionalTw: typeof toTraditionalTw === "function" ? toTraditionalTw : (s) => s,
    dailyWriteTarget,
    showToast: typeof showToast === "function" ? showToast : () => {},
    setView,
  });
};

// =========================================================================
// 4e. LUYỆN BẪY TOCFL (D1: Từ dễ nhầm · Bắt lỗi ngữ pháp · 形近字)
// =========================================================================
VIEWS["luyen-bay"] = async (arg) => {
  if (!window.TrapsLab || typeof window.TrapsLab.render !== "function") {
    setView(`<div class="max-w-4xl mx-auto px-margin py-space-xl"><div class="note">Không tải được module Luyện bẫy TOCFL (js/traps.js). Vui lòng tải lại trang.</div></div>`);
    return;
  }
  await window.TrapsLab.render(arg, {
    S,
    esc,
    fmt,
    getJSON,
    speak: typeof say === "function" ? say : () => {},
    dailyTrapsTarget,
    saveSettings,
    setView,
  });
};

// =========================================================================
// 4f. LUYỆN TAI GIỌNG ĐÀI LOAN & NGHE HIỂU TOCFL (D2)
// =========================================================================
VIEWS["luyen-nghe"] = async (arg) => {
  if (!window.ListeningLab || typeof window.ListeningLab.render !== "function") {
    setView(`<div class="max-w-4xl mx-auto px-margin py-space-xl"><div class="note">Không tải được module Luyện tai &amp; Nghe hiểu (js/listening.js). Vui lòng tải lại trang.</div></div>`);
    return;
  }
  await window.ListeningLab.render(arg, {
    S,
    esc,
    fmt,
    getJSON,
    speak: typeof say === "function" ? say : () => {},
    dailyListenTarget,
    saveSettings,
    showToast: typeof showToast === "function" ? showToast : () => {},
    setView,
  });
};

// =========================================================================
// 5. TRA CỨU & NHẬP TỪ VỰNG (Exact Stitch Design + Hanzii VIP & Auto-Translate)
// =========================================================================

// ---------------- HỖ TRỢ DỊCH TỰ ĐỘNG CHỮ HÁN / TIẾNG ANH SANG TIẾNG VIỆT ----------------
async function autoTranslateZhToVi(text) {
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-TW&tl=vi&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    if (data && data[0]) {
      return data[0].map((item) => item[0]).join("").trim();
    }
    return "";
  } catch (e) {
    console.error("Auto-translate Zh->Vi error:", e);
    return "";
  }
}

async function autoTranslateEnToVi(text) {
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=vi&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    if (data && data[0]) {
      return data[0].map((item) => item[0]).join("").trim();
    }
    return "";
  } catch (e) {
    console.error("Auto-translate En->Vi error:", e);
    return "";
  }
}

function showcaseItemOf(w) {
  const n = noteOfWord(w);
  const e = cedFirst(w) || (n ? cedFirst(n.w) : null);
  const customVi = S.vi ? (S.vi.get(w) || formsOf(w).map((f) => S.vi.get(f)).find(Boolean)) : null;
  const it = n
    ? itemOf(n)
    : Object.assign({}, customVi || {}, {
        w,
        py: (customVi && customVi.py) || (e ? e[0][0] : (w === "璀璨" ? "cuǐ càn" : "")),
        vn: (customVi && customVi.vn) || (w === "璀璨" ? "Mô tả sắc ngọc quý toả ánh sáng lấp lánh rạng ngời, hoa lệ rực rỡ tuyệt mỹ." : ""),
        hv: (customVi && customVi.hv) || (w === "璀璨" ? "Tuy Xán" : ""),
        en: e ? e[0][1].split("/").join("; ") : (w === "璀璨" ? "bright and resplendent; glittering" : ""),
        pos: (customVi && customVi.pos) || (w === "璀璨" ? "Tính từ (形容詞)" : "Từ vựng"),
        band: (customVi && customVi.band) || (w === "璀璨" ? "C1 • Lưu loát" : "")
      });
  return { n, e, inLearn: !!(n && inLearning(n)), it };
}

// Shared helper to render the Stitch 7+5 Master Dictionary Showcase for any word `w`
function dictTierForBand(bandStr) {
  const b = String(bandStr || "").toUpperCase();
  if (/(?:^|[\s·•\-/|(])(A1|A2|NOVICE)(?=$|[\s·•\-/|)])/.test(b)) return "tier-a";
  if (/(?:^|[\s·•\-/|(])B1(?=$|[\s·•\-/|)])/.test(b)) return "tier-b";
  if (/(?:^|[\s·•\-/|(])B2(?=$|[\s·•\-/|)])/.test(b)) return "tier-indigo";
  if (/(?:^|[\s·•\-/|(])(C1|C2|C)(?=$|[\s·•\-/|)])/.test(b)) return "tier-c";
  return "tier-personal";
}

function renderDictWorkspaceHeader(activeTab) {
  const vocabCount = S.notes.filter((n) => n.kind === "vocab").length;
  const inboxCount = S.inbox ? S.inbox.size : 0;
  const isLookup = activeTab !== "import";
  const bannerTier = isLookup ? "tier-c" : "tier-personal";
  const bannerImg = isLookup ? "img/vocab-topics.jpg" : "img/home-personal.jpg";
  const bannerMark = isLookup ? "詞" : "納";
  const bannerTitle = isLookup ? "Tra cứu & Nhập từ vựng" : "Nhập từ hàng loạt & Hộp thư";
  const bannerSub = isLookup
    ? "Tra từ điển Phồn thể Đài Loan, viết tay nhận dạng chữ offline, xem bút thuận & chiết tự Khang Hy."
    : "Thêm nhanh 1 từ hoặc dán danh sách nhiều từ — tự động chuẩn hóa Phồn thể, Pinyin và nạp vào Flashcard SRS.";

  return `
    <section class="flex flex-col gap-space-md">
      <!-- Cohesive Panda Workspace Banner -->
      <div class="home-band-card vocab-parent-banner ${bannerTier} !flex-col md:!flex-row md:items-center !justify-between !gap-4">
        <span class="home-band-watermark" aria-hidden="true" lang="zh-Hant">${bannerMark}</span>
        <div class="flex items-start gap-3.5 min-w-0 relative z-10">
          <img src="${bannerImg}" alt="" width="56" height="56" loading="lazy" class="home-band-avatar shrink-0" onerror="this.onerror=null;this.src='img/icon-192.png'">
          <div class="min-w-0 flex flex-col gap-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="home-band-tier-pill">${isLookup ? "Từ điển Đài Loan · Offline" : "Sổ tay cá nhân · SRS"}</span>
              <span class="home-band-status-pill bg-paper-base text-on-surface-variant border border-border-subtle font-code">${fmt(vocabCount)} từ TOCFL</span>
            </div>
            <h1 class="font-display text-2xl md:text-3xl text-on-surface font-semibold tracking-tight font-serif m-0 leading-tight">
              ${bannerTitle} <span class="text-outline font-normal text-xl" lang="zh-Hant">${isLookup ? "詞典" : "收錄"}</span>
            </h1>
            <p class="font-body-sm text-xs sm:text-sm text-on-surface-variant m-0 leading-relaxed max-w-2xl">
              ${bannerSub}
            </p>
          </div>
        </div>
        <!-- Compact Live Metrics -->
        <div class="flex items-center gap-2 flex-wrap shrink-0 relative z-10">
          <div class="px-3 py-2 rounded-xl bg-paper-base border border-border-subtle flex items-center gap-2">
            <span class="material-symbols-outlined text-primary text-[19px]" aria-hidden="true">${isLookup ? "draw" : "inbox"}</span>
            <div class="flex flex-col leading-tight">
              <span class="text-[11px] text-on-surface-variant">${isLookup ? "Viết tay & Nét chữ" : "Hộp thư đã lưu"}</span>
              <strong class="text-xs font-semibold text-on-surface font-code">${isLookup ? "Offline 100%" : `<span id="header-inbox-metric">${fmt(inboxCount)}</span> từ`}</strong>
            </div>
          </div>
          <div class="px-3 py-2 rounded-xl bg-paper-base border border-border-subtle flex items-center gap-2">
            <span class="material-symbols-outlined text-secondary text-[19px]" aria-hidden="true">bolt</span>
            <div class="flex flex-col leading-tight">
              <span class="text-[11px] text-on-surface-variant">Đồng bộ SRS</span>
              <strong class="text-xs font-semibold text-secondary">Tự động khi lưu</strong>
            </div>
          </div>
        </div>
      </div>

      <!-- Mode Navigation Tabs -->
      <div class="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2.5 p-1.5 bg-surface-container-low rounded-xl border border-border-subtle">
        <div class="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-surface-container rounded-lg">
          <a href="#tu-dien" class="min-h-[40px] min-w-0 flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-4 py-2 rounded-lg font-label-md text-xs sm:text-sm transition-all duration-150 no-underline whitespace-nowrap ${isLookup ? "bg-paper-card text-primary shadow-sm font-semibold" : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high font-medium"}" id="tab-btn-lookup" ${isLookup ? 'aria-current="page"' : ""}>
            <span class="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">menu_book</span>
            <span class="sm:hidden">Tra từ</span>
            <span class="hidden sm:inline">Tra cứu từ điển</span>
          </a>
          <a href="#nhap" class="min-h-[40px] min-w-0 flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-4 py-2 rounded-lg font-label-md text-xs sm:text-sm transition-all duration-150 no-underline whitespace-nowrap ${!isLookup ? "bg-paper-card text-primary shadow-sm font-semibold" : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high font-medium"}" id="tab-btn-import" ${!isLookup ? 'aria-current="page"' : ""}>
            <span class="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">post_add</span>
            <span class="sm:hidden">Nhập từ</span>
            <span class="hidden sm:inline">Nhập hàng loạt</span>
            <span id="header-inbox-count" class="px-1.5 py-0.5 rounded-full text-[11px] font-code shrink-0 ${!isLookup ? "bg-cinnabar-subtle text-primary" : "bg-paper-card text-on-surface-variant border border-border-subtle"}">${fmt(inboxCount)}</span>
          </a>
        </div>
        <div class="flex items-center gap-1.5 px-3 py-1 text-on-surface-variant text-xs">
          <span class="material-symbols-outlined text-[16px] shrink-0 text-primary" aria-hidden="true">${isLookup ? "tips_and_updates" : "sync_alt"}</span>
          <span>${isLookup ? 'Hỗ trợ gõ Phồn thể, Giản thể, Pinyin, nghĩa Việt hoặc <strong>vẽ chữ viết tay</strong>' : 'Vừa nhập vừa học: <strong>tự động tạo thẻ Flashcard SRS</strong>'}</span>
        </div>
      </div>
    </section>
  `;
}

function buildStitchWordShowcaseHTML(w, opts = {}) {
  const { n, e, inLearn, it } = showcaseItemOf(w);
  const chars = [...new Set([...hanOnly(w)])];
  if (!chars.length && w) chars.push(w[0]);
  const containing = (c) => S.notes.filter((x) => x.kind === "vocab" && x.w.includes(c) && x.w !== w).slice(0, 8);
  const curLvl = n ? noteLevel(n) : 0;
  const unicodeHex = chars.map((ch) => "U+" + ch.codePointAt(0).toString(16).toUpperCase()).join(" ");
  const rawBand = n ? (bandsOf(n).join(" · ") || "Chuẩn") : (it.band || "");
  const bandLabel = n ? `TOCFL ${rawBand}` : (it.band ? `TOCFL ${it.band}` : "Mở rộng CC-CEDICT");
  const tier = dictTierForBand(rawBand);
  const collocations = [];
  const seenColloc = new Set();
  for (const c of chars) {
    for (const x of containing(c)) {
      if (!seenColloc.has(x.w)) { seenColloc.add(x.w); collocations.push(x); }
      if (collocations.length >= 6) break;
    }
    if (collocations.length >= 6) break;
  }

  return `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
      <!-- Left: Word Card Showcase & Hanzi Stroke Breakdown (7 cols) -->
      <div class="lg:col-span-7 flex flex-col gap-space-lg min-w-0">
        <!-- Master Dictionary Showcase Card -->
        <div class="dict-showcase-card ${tier} p-4 sm:p-space-lg flex flex-col gap-space-md">
          <span class="home-band-watermark !bottom-auto !top-3 !right-4 !text-[4.5rem]" aria-hidden="true" lang="zh-Hant">${esc(chars[0] || "學")}</span>

          <!-- Header of Entry Card -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between relative z-10 gap-2.5 pb-3 border-b border-border-subtle">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="home-band-tier-pill">
                ${esc(bandLabel)}
              </span>
              <span class="home-band-status-pill bg-amber-subtle text-tertiary">
                ${esc(it.pos || "Từ vựng")}
              </span>
            </div>
            <!-- Quick Direct Save Actions -->
            <div class="flex items-center gap-1.5 flex-wrap self-start sm:self-auto">
              ${opts.showStandaloneLink ? `
                <a href="#tu/${encodeURIComponent(w)}" class="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-paper-base hover:bg-surface-container text-on-surface-variant hover:text-primary border border-border-subtle text-xs font-medium inline-flex items-center gap-1 no-underline transition-colors" title="Mở trang chi tiết riêng cho từ này">
                  <span class="material-symbols-outlined text-[15px]" aria-hidden="true">open_in_new</span>
                  <span>Trang riêng</span>
                </a>
              ` : ""}
              <button type="button" class="min-h-[38px] px-3.5 py-1.5 rounded-xl ${inLearn ? "bg-jade-subtle text-secondary border-secondary/30" : "bg-cinnabar-subtle hover:bg-primary-container hover:text-on-primary text-primary border-primary/20"} border font-label-md text-xs font-semibold transition-all duration-150 inline-flex items-center gap-1.5 shadow-sm" id="addLearn">
                <span class="material-symbols-outlined text-[17px]" aria-hidden="true">${inLearn ? "bookmark_added" : "bookmark_add"}</span>
                <span>${inLearn ? "✓ Đang trong lịch học" : "+ Lưu vào sổ"}</span>
              </button>
            </div>
          </div>

          <!-- Word Hero: Pronunciation, Han-Viet, Meaning (Full Width) + Mi-zi-ge Stroke Grid Below -->
          <div class="flex flex-col gap-4 py-1 relative z-10">
            <!-- Pronunciation, Han-Viet, and Meaning -->
            <div class="flex flex-col gap-2 min-w-0 w-full">
              <div class="flex items-center gap-2.5 flex-wrap">
                <h2 class="font-headline-lg text-3xl sm:text-4xl font-bold text-on-surface font-serif select-all m-0 leading-tight" lang="zh-Hant">${esc(w)}</h2>
                <span class="font-code text-xl sm:text-2xl font-bold text-primary">${esc(it.py || "")}</span>
                <button type="button" class="w-10 h-10 rounded-full bg-cinnabar-subtle hover:bg-primary-container hover:text-on-primary text-primary flex items-center justify-center transition-all active:scale-95 shadow-sm border border-primary/20 shrink-0" data-say="${esc(w)}" title="Phát âm chuẩn Đài Bắc (Quốc ngữ)" aria-label="Phát âm ${esc(w)}">
                  <span class="material-symbols-outlined text-[20px]" aria-hidden="true">volume_up</span>
                </button>
              </div>

              <div class="flex items-center gap-2 text-on-surface-variant flex-wrap text-sm">
                <span><span class="text-outline text-xs">Hán Việt:</span> <strong class="text-on-surface">${esc(it.hv || "Đang cập nhật")}</strong></span>
                <span class="text-border-subtle">·</span>
                <span class="text-outline text-xs font-code">Đài Loan [Chuẩn]</span>
              </div>

              <!-- Meaning Section & Actions -->
              <div class="flex flex-col gap-1.5 pt-2.5 border-t border-border-subtle/70 mt-1 text-left">
                <div class="flex items-center justify-between flex-wrap gap-2">
                  <span class="text-xs uppercase font-semibold text-outline">Nghĩa tiếng Việt</span>
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <button type="button" class="min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold bg-jade-subtle text-secondary hover:bg-secondary-container border border-secondary/30 inline-flex items-center gap-1 transition-colors whitespace-nowrap" id="btnAutoTranslate" title="Tự động dịch sang tiếng Việt">
                      <span class="material-symbols-outlined text-[15px]" aria-hidden="true">translate</span>
                      <span>Dịch tự động</span>
                    </button>
                    <button type="button" class="min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold bg-paper-muted text-on-surface hover:bg-surface-container border border-border-subtle inline-flex items-center gap-1 transition-colors whitespace-nowrap" id="btnEditMeaning">
                      <span class="material-symbols-outlined text-[15px]" aria-hidden="true">edit</span>
                      <span>${it.vn ? "Sửa nghĩa" : "+ Thêm nghĩa TV"}</span>
                    </button>
                  </div>
                </div>
                <div class="font-body-md text-base sm:text-lg text-on-surface font-semibold leading-relaxed break-words" id="meaningDisplay">
                  ${it.vn
                    ? esc(it.vn)
                    : it.en
                      ? `<span class="text-on-surface-variant font-normal text-sm italic">${esc(it.en)} <small class="text-tertiary not-italic block text-xs mt-1 font-sans">⚠️ Từ này hiện có nghĩa tiếng Anh. Bấm "Dịch tự động" hoặc "Tra trên Hanzii VIP ↗" để cập nhật tiếng Việt!</small></span>`
                      : '<span class="text-outline text-sm">Chưa có định nghĩa tiếng Việt. Bấm "Dịch tự động" hoặc "+ Thêm nghĩa TV".</span>'}
                </div>
                ${it.vn && it.en ? `<div class="text-xs text-outline break-words">${esc(it.en)}</div>` : ""}
              </div>
            </div>

            <!-- Calligraphic Mi-zi-ge (米字格) Stroke Order & Writing Grid -->
            <div class="p-3.5 rounded-xl bg-paper-base border border-border-subtle flex flex-col gap-2.5">
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <span class="font-label-md text-xs font-semibold text-on-surface flex items-center gap-1.5">
                  <span class="material-symbols-outlined text-primary text-[17px]" aria-hidden="true">gesture</span>
                  Bút thuận &amp; Tập viết (米字格)
                </span>
                <span class="text-[11px] text-outline">Bấm vào ô chữ để xem thứ tự nét</span>
              </div>
              <div class="${chars.length >= 2 ? "grid grid-cols-2 sm:flex sm:flex-wrap" : "flex flex-wrap"} items-center justify-items-center sm:justify-start gap-3">
                ${chars.map((c, k) => `
                  <div class="flex flex-col items-center gap-1.5">
                    <div class="mi-zi-ge relative w-28 h-28 sm:w-32 sm:h-32 rounded-xl border border-border-subtle flex items-center justify-center shadow-inner overflow-hidden group cursor-pointer" data-anim-w="${k}" title="Nhấn để xem diễn họa bút thuận chữ ${esc(c)}">
                      <svg class="absolute inset-0 w-full h-full text-outline/30 stroke-current pointer-events-none" stroke-dasharray="2,3" stroke-width="0.8" viewBox="0 0 100 100">
                        <line x1="0" x2="100" y1="0" y2="100"></line>
                        <line x1="100" x2="0" y1="0" y2="100"></line>
                        <line x1="50" x2="50" y1="0" y2="100"></line>
                        <line x1="0" x2="100" y1="50" y2="50"></line>
                      </svg>
                      <div id="wordHw${k}" class="relative z-10 flex items-center justify-center">
                        <span class="font-display text-[64px] sm:text-[74px] text-on-surface select-none leading-none" lang="zh-Hant">${esc(c)}</span>
                      </div>
                    </div>
                    <div class="flex gap-1.5">
                      <button type="button" class="min-h-[36px] text-xs px-2.5 py-1 rounded-lg bg-paper-card hover:bg-cinnabar-subtle text-primary border border-border-subtle font-semibold transition-colors whitespace-nowrap" data-anim-w="${k}">Xem nét</button>
                      <button type="button" class="min-h-[36px] text-xs px-2.5 py-1 rounded-lg bg-paper-card hover:bg-jade-subtle text-secondary border border-border-subtle font-semibold transition-colors whitespace-nowrap" data-quiz-w="${k}">Tập viết</button>
                    </div>
                  </div>
                `).join("")}
              </div>
            </div>
          </div>

          <!-- Inline Meaning Editor (Hidden by default) -->
          <div id="editMeaningBox" class="hidden p-4 rounded-xl bg-surface-container-low border border-border-subtle flex flex-col gap-3 transition-all relative z-10">
            <div class="flex items-center justify-between border-b border-border-subtle pb-2">
              <span class="text-xs font-bold text-on-surface flex items-center gap-1.5">
                <span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">edit_note</span>
                <span>Chỉnh sửa nghĩa Tiếng Việt &amp; Hán Việt cho "${esc(w)}"</span>
              </span>
              <button type="button" class="min-h-[36px] px-2.5 text-xs text-outline hover:text-on-surface" id="btnCancelEdit">Đóng ✕</button>
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-[11px] font-semibold text-on-surface-variant" for="editVn">Nghĩa tiếng Việt:</label>
              <input id="editVn" class="w-full px-3 py-2 rounded-lg bg-paper-card border border-border-subtle text-sm text-on-surface focus:outline-none focus:border-primary" value="${esc(it.vn || "")}" placeholder="VD: con nhện; rực rỡ lấp lánh">
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div class="flex flex-col gap-1">
                <label class="text-[11px] font-semibold text-on-surface-variant" for="editHv">Âm Hán Việt:</label>
                <input id="editHv" class="w-full px-3 py-2 rounded-lg bg-paper-card border border-border-subtle text-sm text-on-surface focus:outline-none focus:border-primary" value="${esc(it.hv || "")}" placeholder="VD: Tri chu">
              </div>
              <div class="flex flex-col gap-1">
                <label class="text-[11px] font-semibold text-on-surface-variant" for="editPos">Từ loại:</label>
                <input id="editPos" class="w-full px-3 py-2 rounded-lg bg-paper-card border border-border-subtle text-sm text-on-surface focus:outline-none focus:border-primary" value="${esc(it.pos || "")}" placeholder="VD: Danh từ">
              </div>
            </div>
            <div class="flex items-center justify-between gap-2 pt-2 border-t border-border-subtle/50 flex-wrap">
              <button type="button" class="min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface-container text-on-surface hover:bg-surface-container-high transition-colors" id="btnAutoFillTranslate">
                Lấy bản dịch gợi ý
              </button>
              <button type="button" class="min-h-[38px] px-4 py-2 rounded-xl text-xs font-bold bg-primary-container text-white hover:bg-primary transition-all shadow-sm" id="btnSaveMeaning">
                Lưu vào từ điển
              </button>
            </div>
          </div>

          <!-- Prominent External Dictionaries Box (Hanzii VIP, Moedict, Trichdan) -->
          <div class="p-3.5 rounded-xl bg-paper-base border border-border-subtle flex flex-col gap-2 relative z-10">
            <div class="flex items-center justify-between gap-2 flex-wrap text-xs text-outline font-semibold uppercase">
              <span class="flex items-center gap-1.5">
                <span class="material-symbols-outlined text-[16px] text-tertiary" aria-hidden="true">open_in_new</span>
                <span>Tra cứu mở rộng</span>
              </span>
              <span class="text-[11px] text-outline normal-case font-normal">Hanzii VIP · Bộ GD Đài Loan · Hán Việt</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <a href="#luyen-viet/tu/${encodeURIComponent(w)}" class="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-jade-subtle hover:bg-secondary hover:text-white text-secondary border border-secondary/25 text-xs font-bold transition-all inline-flex items-center gap-1.5 no-underline">
                <span class="material-symbols-outlined text-[15px]" aria-hidden="true">draw</span>
                <span>Luyện viết từ này →</span>
              </a>
              <a href="https://hanzii.net/search/word/${encodeURIComponent(w)}?hl=vi" target="_blank" rel="noopener noreferrer" class="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-cinnabar-subtle hover:bg-primary-container hover:text-on-primary text-primary border border-primary/20 text-xs font-bold transition-all inline-flex items-center gap-1.5 no-underline">
                <span>Tra trên Hanzii VIP ↗</span>
              </a>
              <a href="https://www.moedict.tw/${encodeURIComponent(w)}" target="_blank" rel="noopener noreferrer" class="min-h-[36px] px-3 py-1.5 rounded-xl bg-paper-card hover:bg-surface-container text-on-surface border border-border-subtle text-xs font-medium transition-all inline-flex items-center gap-1.5 no-underline">
                <span>🇹🇼 Từ điển Đài Loan (萌典) ↗</span>
              </a>
              <a href="https://trichdan.net/tu-dien/han-viet/${encodeURIComponent(w)}" target="_blank" rel="noopener noreferrer" class="min-h-[36px] px-3 py-1.5 rounded-xl bg-paper-card hover:bg-surface-container text-on-surface border border-border-subtle text-xs font-medium transition-all inline-flex items-center gap-1.5 no-underline">
                <span>📖 Tra Hán Việt (Trích Dẫn) ↗</span>
              </a>
            </div>
          </div>

          <!-- Radical Deconstruction (Chiết tự bộ thủ) -->
          <div class="p-3.5 sm:p-space-md bg-paper-base rounded-xl border border-border-subtle flex flex-col gap-space-sm relative z-10">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="font-label-md text-sm font-semibold text-on-surface flex items-center gap-1.5">
                <span class="material-symbols-outlined text-tertiary text-[18px]" aria-hidden="true">account_tree</span>
                Chiết tự &amp; Nguồn gốc chữ Hán
              </span>
              <span class="font-code text-[11px] text-outline">214 Bộ thủ · ${esc(unicodeHex)}</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 font-body-sm text-xs sm:text-sm text-on-surface-variant">
              ${chars.map((ch) => `
                <div class="p-2.5 rounded-lg bg-paper-card border border-border-subtle/70 min-w-0 break-words">
                  ${formatDecompHTML(ch)}
                </div>
              `).join("")}
            </div>
          </div>

          <!-- Live Moedict (Bộ Giáo dục Đài Loan - 萌典) -->
          <div id="moedictLiveBox" class="p-3.5 sm:p-space-md bg-paper-base rounded-xl border border-border-subtle flex flex-col gap-1.5 relative z-10 text-xs text-outline">
            Đang tải dữ liệu chuẩn Bộ Giáo dục Đài Loan (萌典)…
          </div>

          <!-- Real-World Taiwanese Context Examples with Audio -->
          <div class="flex flex-col gap-2 relative z-10">
            <div class="flex items-center justify-between">
              <span class="font-label-md text-sm font-semibold text-on-surface flex items-center gap-1.5">
                <span class="material-symbols-outlined text-primary text-[18px]" aria-hidden="true">format_quote</span>
                Ví dụ câu chuẩn ngữ cảnh Đài Loan
              </span>
            </div>
            <div class="p-3.5 sm:p-space-md rounded-xl bg-paper-base border border-border-subtle flex flex-col gap-1">
              ${(() => {
                const tb = tbclInfo(w);
                const own = it.e1 || "";
                const exZh = own || tbclSentence(w, tb);
                const exPy = (own ? it.e1p : "") || (exZh ? pinyinProOf(exZh) : "");
                const exVn = (own ? it.e1v : "") || (S.viEx && S.viEx[exZh]) || "";
                const extra = tb && (tb.lv || tb.cmp) ? `<p class="text-xs text-secondary font-medium m-0 mt-1">${tb.lv ? `TBCL Cấp ${esc(tb.lv)}` : ""}${tb.lv && tb.cmp ? " · " : ""}${tb.cmp ? `Từ ghép: ${esc(tb.cmp)}` : ""}</p>` : "";
                if (!exZh) return `<p class="text-sm text-outline m-0">Từ này chưa có câu ví dụ.</p>${extra}`;
                return `
                <div class="flex items-start justify-between gap-3">
                  <p class="font-serif text-base sm:text-lg text-on-surface font-medium m-0 leading-snug" lang="zh-Hant">${esc(exZh)}</p>
                  <button type="button" class="w-9 h-9 rounded-full bg-paper-card text-on-surface-variant hover:text-primary hover:bg-cinnabar-subtle border border-border-subtle flex items-center justify-center transition-colors shrink-0" data-say="${esc(exZh)}" title="Nghe câu ví dụ" aria-label="Nghe câu ví dụ">
                    <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
                  </button>
                </div>
                <p class="font-code text-xs text-outline m-0">${esc(exPy)}</p>
                <p class="font-body-md text-sm text-on-surface-variant m-0 mt-0.5">${exVn ? esc(exVn) : '<span class="text-xs text-outline">Câu này chưa có bản dịch tiếng Việt.</span>'}</p>
                ${extra}`;
              })()}
            </div>
          </div>

          ${richDetailHTML(it, { lessonOpen: true })}

          <!-- 6 Memory Rating Buttons for this word -->
          ${n ? `
            <div class="pt-space-md border-t border-border-subtle flex flex-col gap-2 relative z-10">
              <div class="flex items-center justify-between text-xs text-outline font-semibold uppercase">
                <span>Mức độ ghi nhớ hiện tại</span>
                <span class="text-primary font-bold" data-cur-level>${LEVELS[curLvl]}</span>
              </div>
              <div class="grades-6">
                ${[0, 1, 2, 3, 4, 5].map((lvl) => {
                  const isCur = curLvl === lvl;
                  const hints = ["Đặt lại", "Ôn lại ngay", "1–6 ngày", "7–20 ngày", "21–89 ngày", "90+ ngày"];
                  return `
                    <button type="button" class="lvl-btn lvl-btn-${lvl} ${isCur ? "is-current" : ""}" data-word-level="${lvl}" title="Đặt ${esc(w)} ở mức ${esc(LEVELS[lvl])}">
                      <span class="lvl-title">${isCur ? "✓ " : ""}${esc(LEVELS[lvl])}</span>
                      <small class="lvl-sub">${hints[lvl]}</small>
                    </button>
                  `;
                }).join("")}
              </div>
              <div id="levelStatus" class="text-xs text-secondary text-center font-semibold mt-1"></div>
            </div>
          ` : ""}
        </div>
      </div>

      <!-- Right: Sticky Context, Collocations, Quick Assign & CC-CEDICT (5 cols) -->
      <aside class="lg:col-span-5 lg:sticky lg:top-24 flex flex-col gap-space-md min-w-0">
        <!-- Compact Visual Context + Collocations Card -->
        <div class="bg-paper-card p-4 rounded-2xl border border-border-subtle shadow-sm flex flex-col gap-3">
          <div class="relative w-full h-32 rounded-xl overflow-hidden shadow-inner bg-gradient-to-br from-[#1d1b1a] via-[#86090a] to-[#a8261f]">
            <img class="w-full h-full object-cover transition-transform duration-500 hover:scale-105" alt="Ngữ cảnh Đài Loan" src="img/tra-tu.jpg" loading="lazy" onerror="this.style.display='none'">
            <div class="absolute inset-0 dict-ctx-overlay flex items-end p-3.5">
              <span class="text-white font-headline-md text-sm sm:text-base font-semibold tracking-wide drop-shadow-sm" lang="zh-Hant">
                ${esc(w)} · 臺灣語境 · Ngữ cảnh Đài Loan
              </span>
            </div>
          </div>
          <!-- Collocation Combos -->
          <div class="flex flex-col gap-2">
            <span class="font-label-md text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <span class="w-1.5 h-3.5 rounded-full bg-primary-container inline-block"></span>
              Từ vựng liên quan cùng chữ Hán (相關詞彙)
            </span>
            <div class="flex flex-wrap gap-1.5">
              ${collocations.map((x) => `
                <a href="#tu/${encodeURIComponent(x.w)}" class="dict-quick-chip no-underline" data-colloc-word="${esc(x.w)}">
                  <strong class="font-serif" lang="zh-Hant">${esc(x.w)}</strong>
                  <span class="text-outline text-[11px] font-normal">${esc(itemOf(x).py || "")}</span>
                </a>
              `).join("") || `
                <a href="#tu/${encodeURIComponent("璀璨")}" class="dict-quick-chip no-underline" data-colloc-word="璀璨"><strong class="font-serif" lang="zh-Hant">璀璨</strong> <span class="text-outline text-[11px] font-normal">cuǐcàn</span></a>
                <a href="#tu/${encodeURIComponent("謙虛")}" class="dict-quick-chip no-underline" data-colloc-word="謙虛"><strong class="font-serif" lang="zh-Hant">謙虛</strong> <span class="text-outline text-[11px] font-normal">qiānxū</span></a>
                <a href="#tu/${encodeURIComponent("客氣")}" class="dict-quick-chip no-underline" data-colloc-word="客氣"><strong class="font-serif" lang="zh-Hant">客氣</strong> <span class="text-outline text-[11px] font-normal">kèqi</span></a>
              `}
            </div>
          </div>
        </div>

        <!-- Quick Append to Custom Notebook Module -->
        <div class="bg-paper-card p-4 sm:p-space-md rounded-2xl border border-border-subtle shadow-sm flex flex-col gap-3">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1.5">
              <span class="w-1.5 h-3.5 rounded-full bg-secondary"></span>
              <h3 class="font-headline-md text-sm font-semibold text-on-surface m-0">Gán vào mục tiêu học tập</h3>
            </div>
            <span class="px-2 py-0.5 rounded-full bg-jade-subtle text-secondary text-[11px] font-semibold">Đồng bộ SRS</span>
          </div>
          <div class="flex flex-col gap-2">
            <label class="text-xs font-medium text-on-surface-variant" for="quickAssignDeck">Chọn thư mục đích:</label>
            <select id="quickAssignDeck" class="w-full min-h-[40px] px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-on-surface text-sm focus:outline-none focus:border-primary">
              <option value="Sổ từ của tôi">📖 Thư mục của tôi (個人詞庫)</option>
              <option value="TOCFL Band B">🎯 Mục tiêu TOCFL Band B1/B2</option>
              <option value="Báo chí & Đời sống Đài Loan">📰 Báo chí &amp; Đời sống Đài Bắc</option>
            </select>
            <label class="text-xs font-medium text-on-surface-variant pt-0.5" for="quickAssignNote">Ghi chú cá nhân / Nghĩa bổ sung:</label>
            <textarea id="quickAssignNote" class="w-full px-3 py-2 rounded-xl bg-paper-base border border-border-subtle text-on-surface text-xs sm:text-sm focus:outline-none focus:border-primary placeholder:text-outline/60 resize-none" placeholder="Ghi chú mẹo nhớ bộ thủ hoặc ngữ cảnh gặp từ này..." rows="2">${esc(it.vn || it.en || "")}</textarea>
            <div class="flex items-center justify-between gap-2 pt-1 flex-wrap">
              <span id="quickAssignMsg" class="text-xs font-semibold text-secondary" role="status"></span>
              <button type="button" id="btnQuickAssignSave" class="min-h-[40px] px-4 py-2 rounded-xl bg-secondary hover:bg-secondary/90 text-on-secondary text-xs font-semibold shadow-sm transition-all inline-flex items-center gap-1.5">
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">bookmark_add</span>
                <span>Lưu từ ngay</span>
              </button>
            </div>
          </div>
        </div>

        <!-- CC-CEDICT English Definitions if available -->
        ${e ? `
          <div class="bg-paper-card p-4 sm:p-space-md rounded-2xl border border-border-subtle shadow-sm flex flex-col gap-2.5">
            <div class="flex items-center justify-between">
              <span class="font-label-md text-xs font-semibold text-on-surface">Từ điển Anh-Hoa (CC-CEDICT)</span>
              <span class="font-code text-[11px] text-outline">${e.length} mục</span>
            </div>
            <div class="flex flex-col gap-1.5 text-xs">
              ${e.map(([py, defs]) => `
                <div class="p-2.5 rounded-lg bg-paper-base border border-border-subtle/60 flex flex-col sm:flex-row sm:items-baseline gap-1.5 min-w-0 break-words">
                  <span class="font-code font-bold text-tertiary shrink-0">${esc(py)}</span>
                  <span class="text-on-surface">${esc(defs.replace(/\[[^\]]*\d\]/g, "").split("/").join("; "))}</span>
                </div>
              `).join("")}
            </div>
          </div>
        ` : ""}
      </aside>
    </div>
  `;
}

function getHanziWriterColors() {
  const dark =
    document.documentElement.dataset.theme === "dark" ||
    document.documentElement.classList.contains("dark") ||
    (typeof getTheme === "function" && getTheme() === "dark");
  return dark
    ? { strokeColor: "#F5EFEB", outlineColor: "#4a403d", highlightColor: "#4ade80", drawingColor: "#e27d78" }
    : { strokeColor: "#86090a", outlineColor: "#DCD2C7", highlightColor: "#176b4b", drawingColor: "#a8261f" };
}

function recordDictHistory(word) {
  const w = clean(word);
  if (!w || !isHan(w) || w.length > 12) return;
  try {
    const raw = JSON.parse(localStorage.getItem("shth-dict-hist") || "[]");
    const list = [w, ...(Array.isArray(raw) ? raw.filter((x) => x !== w) : [])].slice(0, 6);
    localStorage.setItem("shth-dict-hist", JSON.stringify(list));
  } catch (e) {}
}

function getDictHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem("shth-dict-hist") || "[]");
    if (Array.isArray(raw) && raw.length) return raw.slice(0, 6);
  } catch (e) {}
  return ["璀璨", "蜘蛛", "謙虛", "學生"];
}

function syncHeaderInboxCounts() {
  const cnt = S.inbox ? S.inbox.size : 0;
  const h1 = document.getElementById("header-inbox-count");
  if (h1) h1.textContent = fmt(cnt);
  const h2 = document.getElementById("header-inbox-metric");
  if (h2) h2.textContent = fmt(cnt);
  const j = document.getElementById("jump-inbox-count");
  if (j) j.textContent = fmt(cnt);
}

function findOrCreateInboxKey(word) {
  if (S.inbox) {
    for (const [k, v] of S.inbox) {
      if (v && v.w === word) return k;
    }
  }
  return "inbox~" + word;
}

function renderStitchWordShowcase(w, containerSelector, onRefresh, opts = {}) {
  const host = $(containerSelector);
  if (!host) return;
  recordDictHistory(w);
  const { n, it } = showcaseItemOf(w);
  const chars = [...new Set([...hanOnly(w)])];
  if (!chars.length && w) chars.push(w[0]);
  host.innerHTML = buildStitchWordShowcaseHTML(w, opts);
  host._showcaseWord = w;
  fetchMoedictLive(w, host);
  if (S.ready && (!n || needsRich(n))) {
    Promise.all([ensureVi([w]), ensureRich([w])]).then(([a, b]) => {
      if ((a || b) && host._showcaseWord === w && (!document.contains || document.contains(host))) {
        renderStitchWordShowcase(w, containerSelector, onRefresh, opts);
      }
    }).catch(() => {});
  }

  // Bind inline collocation preview when inside #tu-dien workspace
  if (typeof opts.onSelectWord === "function") {
    host.querySelectorAll("[data-colloc-word]").forEach((a) => {
      a.onclick = (ev) => {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
        ev.preventDefault();
        opts.onSelectWord(a.dataset.collocWord);
      };
    });
  }

  // Initialize Hanzi Writer inside the Mi-zi-ge boxes (preserve fallback Hanzi if stroke data fails)
  const hwColors = getHanziWriterColors();
  chars.forEach((c, k) => {
    const el = host.querySelector("#wordHw" + k);
    if (el && window.HanziWriter) {
      const fallbackHTML = el.innerHTML;
      strokeData(c).then((data) => {
        if (!document.contains(el) || host._showcaseWord !== w) return;
        el.innerHTML = "";
        const boxW = el.parentElement ? el.parentElement.clientWidth : 112;
        const hwSize = Math.min(120, Math.max(96, boxW - 6));
        const writer = HanziWriter.create(el, c, {
          width: hwSize, height: hwSize, padding: 4, showOutline: true,
          strokeColor: hwColors.strokeColor, outlineColor: hwColors.outlineColor,
          highlightColor: hwColors.highlightColor, drawingColor: hwColors.drawingColor,
          charDataLoader: (_ch, onLoad) => onLoad(data)
        });
        host.querySelectorAll(`[data-anim-w="${k}"]`).forEach((btn) => {
          btn.onclick = () => writer.animateCharacter();
        });
        host.querySelectorAll(`[data-quiz-w="${k}"]`).forEach((btn) => {
          btn.onclick = () => writer.quiz();
        });
      }).catch(() => {
        if (document.contains(el)) el.innerHTML = fallbackHTML;
      });
    }
  });

  // Action: Add to Learning
  const add = $("#addLearn");
  if (add) {
    add.onclick = async () => {
      if (n) {
        if (!S.settings.extra) S.settings.extra = {};
        S.settings.extra[n.w] = true;
        await saveSettings();
      } else {
        const key = findOrCreateInboxKey(w);
        const prev = S.inbox ? S.inbox.get(key) : null;
        const entry = Object.assign({}, prev, {
          id: key,
          w,
          py: it.py,
          note: (prev && prev.note) || it.vn || it.en || "",
          hv: it.hv || (prev && prev.hv) || "",
          pos: it.pos || (prev && prev.pos) || "Từ vựng",
          where: (prev && prev.where) || "Từ điển tra cứu",
          at: Date.now()
        });
        if (!S.inbox) S.inbox = new Map();
        S.inbox.set(key, entry);
        try { await Store.put("inbox", key, entry); } catch (err) {}
        if (typeof syncInboxWordToLearning === "function") syncInboxWordToLearning(entry, true);
        syncHeaderInboxCounts();
      }
      if (typeof updateBadge === "function") updateBadge();
      if (onRefresh) onRefresh(w);
    };
  }

  // Action: Quick Assign to Notebook & SRS
  const btnQuickSave = $("#btnQuickAssignSave");
  if (btnQuickSave) {
    btnQuickSave.onclick = async () => {
      const where = $("#quickAssignDeck")?.value || "Sổ từ của tôi";
      const note = $("#quickAssignNote")?.value.trim() || it.vn || it.en || "";
      const key = findOrCreateInboxKey(w);
      const prev = S.inbox ? S.inbox.get(key) : null;
      const entry = Object.assign({}, prev, { id: key, w, py: it.py, note, hv: it.hv || (prev && prev.hv) || "", pos: it.pos || (prev && prev.pos) || "Từ vựng", where, at: Date.now() });
      if (!S.inbox) S.inbox = new Map();
      S.inbox.set(key, entry);
      try { await Store.put("inbox", key, entry); } catch (err) {}
      if (typeof syncInboxWordToLearning === "function") syncInboxWordToLearning(entry, true);
      if (typeof updateBadge === "function") updateBadge();
      syncHeaderInboxCounts();
      const addBtn = $("#addLearn");
      if (addBtn) {
        addBtn.className = "min-h-[38px] px-3.5 py-1.5 rounded-xl bg-jade-subtle text-secondary border-secondary/30 border font-label-md text-xs font-semibold transition-all duration-150 inline-flex items-center gap-1.5 shadow-sm";
        addBtn.innerHTML = `<span class="material-symbols-outlined text-[17px]" aria-hidden="true">bookmark_added</span><span>✓ Đang trong lịch học</span>`;
      }
      const msg = $("#quickAssignMsg");
      if (msg) msg.textContent = `✓ Đã lưu "${w}" vào sổ & lịch học!`;
    };
  }

  // Action: Meaning Edit & Auto-Translate
  const btnEdit = $("#btnEditMeaning");
  const editBox = $("#editMeaningBox");
  const btnCancel = $("#btnCancelEdit");
  const btnSave = $("#btnSaveMeaning");
  const btnAuto = $("#btnAutoTranslate");
  const btnAutoFill = $("#btnAutoFillTranslate");

  if (btnEdit && editBox) {
    btnEdit.onclick = () => {
      editBox.classList.toggle("hidden");
      if (!editBox.classList.contains("hidden")) $("#editVn")?.focus();
    };
  }
  if (btnCancel && editBox) {
    btnCancel.onclick = () => editBox.classList.add("hidden");
  }

  async function saveCustomMeaning(word, vn, hv, pos) {
    if (!S.vi) S.vi = new Map();
    const prevVi = S.vi.get(word) || {};
    const newVi = Object.assign({}, prevVi, { vn, hv, py: it.py, pos });
    S.vi.set(word, newVi);

    if (!S.inbox) S.inbox = new Map();
    const key = findOrCreateInboxKey(word);
    const prevEntry = S.inbox.get(key) || {};
    const entry = Object.assign({}, prevEntry, {
      id: key,
      w: word,
      py: it.py || prevEntry.py || "",
      note: vn,
      hv: hv || prevVi.hv || prevEntry.hv || "",
      pos: pos || prevVi.pos || prevEntry.pos || "Từ vựng",
      where: prevEntry.where || "Từ điển cá nhân",
      at: Date.now()
    });
    S.inbox.set(key, entry);
    try {
      await Store.put("inbox", key, entry);
      await Store.put("kv", "vi_" + word, newVi);
    } catch (err) {}

    if (typeof syncInboxWordToLearning === "function") syncInboxWordToLearning(entry, false);
    syncHeaderInboxCounts();
    if (onRefresh && host._showcaseWord === word && document.contains(host)) onRefresh(word);
  }

  async function doAutoTranslate() {
    const statusEl = $("#meaningDisplay");
    if (statusEl) statusEl.innerHTML = '<span class="text-secondary text-sm font-normal animate-pulse flex items-center gap-1.5"><span class="material-symbols-outlined text-[18px]">sync</span> Đang tự động dịch nghĩa sang tiếng Việt...</span>';

    let trans = await autoTranslateZhToVi(w);
    if ((!trans || trans.toLowerCase() === w.toLowerCase()) && it.en) {
      const transEn = await autoTranslateEnToVi(it.en);
      if (transEn) trans = transEn;
    }
    if (host._showcaseWord !== w || !document.contains(host)) return;

    if (trans) {
      const editVn = $("#editVn");
      if (editVn) editVn.value = trans;
      await saveCustomMeaning(w, trans, $("#editHv") ? $("#editHv").value : "", $("#editPos") ? $("#editPos").value : "");
    } else {
      alert("Không thể dịch tự động lúc này. Bạn có thể bấm nút 'Tra trên Hanzii VIP' để xem nghĩa chuẩn!");
      if (onRefresh && host._showcaseWord === w && document.contains(host)) onRefresh(w);
    }
  }

  if (btnAuto) btnAuto.onclick = doAutoTranslate;
  if (btnAutoFill) {
    btnAutoFill.onclick = async () => {
      btnAutoFill.textContent = "Đang dịch...";
      let trans = await autoTranslateZhToVi(w);
      if ((!trans || trans.toLowerCase() === w.toLowerCase()) && it.en) {
        const transEn = await autoTranslateEnToVi(it.en);
        if (transEn) trans = transEn;
      }
      if (host._showcaseWord !== w || !document.contains(host)) return;
      if (trans && $("#editVn")) $("#editVn").value = trans;
      btnAutoFill.textContent = "Lấy bản dịch gợi ý";
    };
  }

  if (btnSave) {
    btnSave.onclick = async () => {
      const vn = $("#editVn") ? $("#editVn").value.trim() : "";
      const hv = $("#editHv") ? $("#editHv").value.trim() : "";
      const pos = $("#editPos") ? $("#editPos").value.trim() : "";
      if (!vn) {
        alert("Vui lòng nhập nghĩa tiếng Việt!");
        return;
      }
      await saveCustomMeaning(w, vn, hv, pos);
    };
  }

  if (n) {
    bindLevelPicker(n, () => {
      if (onRefresh) onRefresh(w);
    });
  }
}

// ---------------- VIEW: TRA & NHẬP TỪ (#tu-dien) ----------------
VIEWS["tu-dien"] = (arg) => {
  const histWords = getDictHistory();
  const initialWord = arg && isHan(arg) ? arg : (histWords[0] || "璀璨");
  const radicalsQuick = [
    ["玉", "Ngọc"], ["言", "Ngôn"], ["心", "Tâm"],
    ["水", "Thủy"], ["木", "Mộc"], ["手", "Thủ"]
  ];

  setView(`
    <div class="relative w-full max-w-6xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-lg">
      ${renderDictWorkspaceHeader("lookup")}

      <!-- ================= MODE 1: TRA CỨU TỪ ĐIỂN ================= -->
      <div class="flex flex-col gap-space-lg" id="section-lookup">
        <!-- Unified Universal Search Bar + Offline Handwriting Toggle -->
        <div class="bg-paper-card p-4 sm:p-space-md rounded-2xl border border-border-subtle shadow-sm flex flex-col gap-3.5">
          <div class="flex flex-col lg:flex-row items-stretch gap-2.5">
            <div class="dict-search-box relative flex-1 flex items-center px-3 sm:px-4">
              <span class="material-symbols-outlined text-outline text-[21px] mr-2 shrink-0" aria-hidden="true">search</span>
              <input class="w-full min-w-0 bg-transparent py-3 text-on-surface text-base focus:outline-none placeholder:text-outline" id="dq" placeholder="Nhập Hán tự, Pinyin (vd: cuican), hoặc nghĩa tiếng Việt..." type="text" value="${esc(arg || "")}" autocomplete="off">
              <button type="button" class="text-outline hover:text-on-surface w-9 h-9 rounded-full hover:bg-surface-container shrink-0 flex items-center justify-center transition-colors${arg ? "" : " hidden"}" id="btn-clear-dq" aria-label="Xóa ô tìm kiếm" title="Xóa ô tìm kiếm">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">cancel</span>
              </button>
            </div>
            <div class="flex items-center gap-2">
              <button type="button" class="flex-1 lg:flex-none min-h-[46px] px-4 py-2.5 rounded-xl bg-paper-muted hover:bg-surface-container-high text-on-surface border border-border-subtle font-label-md text-sm font-semibold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap" id="btn-toggle-dict-hw" aria-expanded="false" aria-controls="dict-hw-drawer">
                <span class="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">draw</span>
                <span>Viết tay 手寫</span>
              </button>
              <button type="button" class="flex-1 lg:flex-none min-h-[46px] px-5 py-2.5 rounded-xl bg-primary-container hover:bg-primary text-on-primary font-label-md text-sm font-semibold transition-all duration-150 shadow-sm flex items-center justify-center gap-1.5 whitespace-nowrap" id="btn-run-dq">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">search</span>
                <span>Tìm kiếm</span>
              </button>
            </div>
          </div>

          <!-- Collapsible Offline Handwriting Pad (gugray/HanziLookupJS) -->
          <div id="dict-hw-drawer" hidden></div>

          <!-- Real Lookup History & Radical Shortcuts -->
          <div class="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-2 border-t border-border-subtle/60 text-xs text-on-surface-variant">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-outline inline-flex items-center gap-1 font-semibold mr-0.5">
                <span class="material-symbols-outlined text-[15px]" aria-hidden="true">history</span>
                Gần đây:
              </span>
              <span class="flex flex-wrap items-center gap-1.5" id="dictHistoryBar">
                ${histWords.map((hw) => `<button type="button" class="dict-quick-chip font-serif" data-quick-q="${esc(hw)}" lang="zh-Hant">${esc(hw)}</button>`).join("")}
              </span>
            </div>
            <span class="text-border-subtle hidden sm:inline">|</span>
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-outline font-semibold mr-0.5">Bộ thủ:</span>
              ${radicalsQuick.map(([rad, name]) => `<button type="button" class="dict-quick-chip font-serif" data-quick-q="${rad}" lang="zh-Hant">${rad} <span class="font-sans text-[11px] font-normal text-on-surface-variant">(${name})</span></button>`).join("")}
            </div>
          </div>
        </div>

        <!-- Live Search Results Grid (Hidden when query is empty) -->
        <div class="flex flex-col gap-2.5" id="search-results-wrap" hidden>
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="text-xs font-semibold text-on-surface-variant" id="dcount" role="status"></div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3" id="dres"></div>
        </div>

        <!-- Master Dictionary Showcase Card -->
        <div id="stitch-dict-showcase"></div>
      </div>
    </div>
  `);

  const inp = $("#dq");
  const clearBtn = $("#btn-clear-dq");
  const runBtn = $("#btn-run-dq");
  const hwBtn = $("#btn-toggle-dict-hw");
  const hwDrawer = $("#dict-hw-drawer");
  let hwPad = null;
  let lastShownWord = "";

  const syncClearBtn = () => {
    if (clearBtn) clearBtn.classList.toggle("hidden", !inp.value.trim());
  };

  const markSelectedResult = (word) => {
    document.querySelectorAll("#dres [data-dict-preview]").forEach((card) => {
      card.classList.toggle("is-selected", card.dataset.dictPreview === word);
    });
  };

  const refreshHistoryBar = () => {
    const bar = $("#dictHistoryBar");
    if (!bar) return;
    const list = getDictHistory();
    const items = list.length ? list.slice(0, 6) : ["璀璨", "謙虛", "客氣"];
    bar.innerHTML = items.map((hw) => `<button type="button" class="dict-quick-chip font-serif" data-quick-q="${esc(hw)}" lang="zh-Hant">${esc(hw)}</button>`).join("");
    bar.querySelectorAll("[data-quick-q]").forEach((btn) => {
      btn.onclick = () => {
        inp.value = btn.dataset.quickQ;
        syncClearBtn();
        runSearchAndShowcase(inp.value, true);
      };
    });
  };

  let listTmr = null;
  let showTmr = null;
  const refreshShowcase = (newW, scrollIntoView = false) => {
    if (!newW) return;
    clearTimeout(listTmr);
    clearTimeout(showTmr);
    lastShownWord = newW;
    renderStitchWordShowcase(newW, "#stitch-dict-showcase", (w2) => refreshShowcase(w2, false), {
      showStandaloneLink: true,
      onSelectWord: (pickedW) => refreshShowcase(pickedW, true)
    });
    refreshHistoryBar();
    markSelectedResult(newW);
    if (scrollIntoView) {
      document.getElementById("stitch-dict-showcase")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const runSearchAndShowcase = (qVal, immediateShowcase = false) => {
    syncClearBtn();
    const topMatch = searchDict(qVal, (pickedW) => {
      refreshShowcase(pickedW, true);
    }, lastShownWord);
    const qClean = clean(qVal);
    const showcaseWord = topMatch || (isHan(qClean) ? (typeof toTraditionalTw === "function" ? toTraditionalTw(qClean) : qClean) : initialWord);
    clearTimeout(showTmr);
    if (immediateShowcase) {
      if (showcaseWord !== lastShownWord) refreshShowcase(showcaseWord, false);
      else markSelectedResult(lastShownWord);
    } else {
      showTmr = setTimeout(() => {
        if (!document.contains(inp)) return;
        if (showcaseWord !== lastShownWord) refreshShowcase(showcaseWord, false);
        else markSelectedResult(lastShownWord);
      }, 240);
    }
  };

  inp.oninput = () => {
    syncClearBtn();
    clearTimeout(listTmr);
    listTmr = setTimeout(() => {
      if (!document.contains(inp)) return;
      runSearchAndShowcase(inp.value, false);
    }, 90);
  };
  inp.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      clearTimeout(listTmr);
      runSearchAndShowcase(inp.value, true);
    }
  };
  if (clearBtn) {
    clearBtn.onclick = () => {
      inp.value = "";
      syncClearBtn();
      inp.focus();
      runSearchAndShowcase("", true);
    };
  }
  if (runBtn) {
    runBtn.onclick = () => runSearchAndShowcase(inp.value, true);
  }
  if (hwBtn && hwDrawer) {
    hwBtn.onclick = () => {
      const opening = hwDrawer.hidden;
      hwDrawer.hidden = !opening;
      hwBtn.setAttribute("aria-expanded", String(opening));
      hwBtn.classList.toggle("bg-paper-muted", !opening);
      hwBtn.classList.toggle("bg-cinnabar-subtle", opening);
      hwBtn.classList.toggle("border-border-subtle", !opening);
      hwBtn.classList.toggle("border-primary", opening);
      if (opening && !hwPad && window.HanziPad) {
        hwPad = window.HanziPad.mount(hwDrawer, {
          hint: "Vẽ từng chữ vào khung lưới, bấm vào chữ gợi ý để ghép vào ô tìm kiếm.",
          onPick: (ch) => {
            inp.value = (inp.value || "") + ch;
            syncClearBtn();
            runSearchAndShowcase(inp.value, true);
          }
        });
      } else if (opening && hwPad) {
        hwPad.redraw();
      }
    };
  }
  document.querySelectorAll("[data-quick-q]").forEach((btn) => {
    btn.onclick = () => {
      inp.value = btn.dataset.quickQ;
      syncClearBtn();
      runSearchAndShowcase(inp.value, true);
    };
  });

  runSearchAndShowcase(inp.value, true);
};

function searchDict(raw, onSelectWord, selectedWord = "") {
  const out = $("#dres"), cnt = $("#dcount"), wrap = $("#search-results-wrap");
  if (!out) return null;
  const q = typeof toTraditionalTw === "function" ? toTraditionalTw(clean(raw)) : clean(raw);
  if (!q) {
    if (cnt) cnt.textContent = "";
    out.innerHTML = "";
    if (wrap) wrap.hidden = true;
    return null;
  }
  if (wrap) wrap.hidden = false;
  const res = [];
  const seen = new Set();
  const push = (w, n, pri) => { if (seen.has(w)) return; seen.add(w); res.push({ w, n, pri }); };

  if (isHan(q)) {
    for (const [w, n] of S.noteByWord) {
      if (w.includes(q)) push(w, n, w === q ? 0 : w.startsWith(q) ? 1 : 2);
    }
    if (S.ced) {
      for (const w of S.ced.keys()) {
        if (res.length > 400) break;
        if (w.includes(q)) push(w, null, w === q ? 0 : w.startsWith(q) ? 3 : 4);
      }
    }
  } else {
    const f = fold(q);
    for (const n of S.notes) {
      const it = itemOf(n);
      const p = fold(it.py);
      if (p === f) push(it.w, n, 0);
      else if (p.startsWith(f)) push(it.w, n, 1);
      else if (f.length >= 2 && (fold(it.vn).includes(f) || fold(it.en).includes(f))) push(it.w, n, 2);
    }
    if (S.ced && f.length >= 2) {
      for (const [w, es] of S.ced) {
        if (res.length > 400) break;
        for (const [py, defs] of es) {
          const p = fold(py);
          if (p === f) { push(w, null, 3); break; }
          if (f.length >= 3 && fold(defs).includes(f)) { push(w, null, 5); break; }
        }
      }
    }
  }

  res.sort((a, b) => a.pri - b.pri || a.w.length - b.w.length);
  if (cnt) {
    cnt.textContent = res.length
      ? `${fmt(Math.min(res.length, 80))}${res.length > 80 ? "+" : ""} kết quả phù hợp · Bấm vào thẻ từ để xem chi tiết ngay bên dưới`
      : `0 kết quả cho "${clean(raw)}"`;
  }

  out.innerHTML = res.slice(0, 80).map(({ w, n }) => {
    const e = cedFirst(w);
    const py = n ? itemOf(n).py : (e ? e[0][0] : "");
    const m = n ? meaningOf(n) : enOf(w);
    const lvl = n ? noteLevel(n) : 0;
    const bandText = n ? (bandsOf(n).join(" · ") || "Cá nhân") : "CC-CEDICT";
    const tier = dictTierForBand(bandText);
    const isSel = selectedWord && selectedWord === w;
    return `
      <div class="dict-res-card ${tier}${isSel ? " is-selected" : ""}" data-dict-preview="${esc(w)}">
        <div class="flex items-start justify-between gap-2">
          <a class="min-w-0 flex-1 no-underline text-inherit" href="#tu/${encodeURIComponent(w)}" data-dict-pick="${esc(w)}">
            <div class="flex items-baseline gap-1.5 flex-wrap">
              <span class="font-headline-md text-xl dict-res-title font-serif font-bold leading-tight" lang="zh-Hant">${esc(w)}</span>
              <span class="font-code text-xs text-tertiary">${esc(py)}</span>
            </div>
            <div class="text-xs text-on-surface-variant line-clamp-2 mt-1">${esc(m || "Chưa có nghĩa tiếng Việt")}</div>
          </a>
          <button type="button" class="w-9 h-9 rounded-full bg-paper-base hover:bg-cinnabar-subtle text-on-surface-variant hover:text-primary border border-border-subtle flex items-center justify-center shrink-0 transition-colors" data-say="${esc(w)}" title="Nghe phát âm ${esc(w)}" aria-label="Nghe ${esc(w)}">
            <span class="material-symbols-outlined text-[17px]" aria-hidden="true">volume_up</span>
          </button>
        </div>
        <div class="pt-1.5 border-t border-border-subtle/60 flex items-center justify-between gap-1.5 text-[11px] text-outline">
          <div class="flex items-center gap-1 min-w-0 truncate">
            ${n ? `<span class="pill lv-${lvl}">${esc(LEVELS[lvl])}</span>` : `<span class="pill">ngoài TOCFL</span>`}
            <span class="truncate">${esc(bandText)}</span>
          </div>
          <a href="#tu/${encodeURIComponent(w)}" data-dict-pick="${esc(w)}" class="text-primary font-semibold no-underline hover:underline shrink-0">Xem →</a>
        </div>
      </div>
    `;
  }).join("") || `
    <div class="col-span-full p-6 text-center text-sm text-on-surface-variant bg-paper-card rounded-2xl border border-border-subtle flex flex-col items-center gap-2">
      <span class="material-symbols-outlined text-[28px] text-outline" aria-hidden="true">search_off</span>
      <p class="m-0">Không tìm thấy từ khớp với "<strong>${esc(clean(raw))}</strong>". Thử gõ chữ Phồn thể, Pinyin không dấu hoặc mở khung <strong>Viết tay 手寫</strong>.</p>
    </div>
  `;

  if (typeof onSelectWord === "function") {
    out.querySelectorAll(".dict-res-card[data-dict-preview]").forEach((card) => {
      card.onclick = (ev) => {
        if (ev.target.closest("[data-say]")) return;
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
        ev.preventDefault();
        onSelectWord(card.dataset.dictPreview);
      };
    });
  }

  return res.length ? res[0].w : null;
}

// ---------------- CHI TIẾT TỪ VỰNG (#tu/:word) ----------------
VIEWS["tu"] = (w) => {
  setView(`
    <div class="max-w-6xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-md">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <a href="#tu-dien" class="min-h-[38px] px-3 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-sm font-semibold inline-flex items-center gap-1.5 no-underline transition-colors">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_back</span>
          <span>Quay lại Tra cứu &amp; Nhập từ</span>
        </a>
        <a href="#nhap" class="min-h-[38px] px-3 py-1.5 rounded-lg bg-jade-subtle hover:bg-secondary-container text-secondary border border-secondary/20 text-xs font-semibold inline-flex items-center gap-1 no-underline transition-colors">
          <span class="material-symbols-outlined text-[16px]" aria-hidden="true">post_add</span>
          <span>Nhập hàng loạt →</span>
        </a>
      </div>
      <div id="tu-detail-host"></div>
    </div>
  `);
  renderStitchWordShowcase(w, "#tu-detail-host", (newW) => VIEWS["tu"](newW));
};

// =========================================================================
// 6. CHÉP CHÍNH TẢ & LUYỆN THÍNH LỰC (DICTATION APP - STITCH DESIGN)
// 7. THI THỬ TOCFL CAT-B (OFFICIAL MOCK EXAM & REVIEW - STITCH DESIGN)
// =========================================================================

// Embedded official datasets (fast offline-ready fallback)
const BUILTIN_DICTATION_TOPICS = [
  {
    "id": "dia_copier_repair",
    "category": "dialogue",
    "categoryName": "Đoạn hội thoại thực tế",
    "title": "辦公室影印機故障 Office Copier Breakdown",
    "band": "TOCFL B1 · Đời sống công sở",
    "duration": "Thời lượng ~3 phút",
    "desc": "Tình huống máy in và máy photo văn phòng gặp trục trặc trước giờ họp ban giám đốc, nhân viên phối hợp xử lý khẩn cấp.",
    "sentences": [
      {
        "speaker": "林經理",
        "zh": "早安，傑克。今天早上的業務報告準備得怎麼樣了？",
        "py": "Zǎo'ān, Jiékè. Jīntiān zǎoshang de yèwù bàogào zhǔnbèi de zěnmeyàng le?",
        "vn": "Chào buổi sáng Jack. Báo cáo kinh doanh sáng nay chuẩn bị thế nào rồi?"
      },
      {
        "speaker": "傑克",
        "zh": "資料都已經整理好了，但我剛才正打算影印的時候，影印機突然卡紙了。",
        "py": "Zīliào dōu yǐjīng zhěnglǐ hǎo le, dàn wǒ gāngcái zhèng dǎsuàn yǐngyìn de shíhou, yǐngyìnjī tūrán kǎzhǐ le.",
        "vn": "Tài liệu đều đã soạn xong rồi, nhưng lúc nãy khi em vừa định in thì máy photo đột nhiên kẹt giấy."
      },
      {
        "speaker": "林經理",
        "zh": "你打開側蓋檢查過了嗎？通常把卡住的紙輕輕拉出來就行了。",
        "py": "Nǐ dǎkāi cègài jiǎnchá guò le ma? Tōngcháng bǎ kǎzhù de zhǐ qīngqīng lā chūlái jiù xíng le.",
        "vn": "Cậu đã mở nắp hông ra kiểm tra chưa? Thường thì kéo nhẹ tờ giấy bị kẹt ra là được."
      },
      {
        "speaker": "傑克",
        "zh": "我已經試過了，但螢幕上還是一直顯示錯誤代碼『E-04』。",
        "py": "Wǒ yǐjīng shì guò le, dàn yíngmù shàng háishì yīzhí xiǎnshì cuòwù dàimǎ 『E-04』.",
        "vn": "Em đã thử rồi, nhưng trên màn hình vẫn liên tục báo mã lỗi 'E-04'."
      },
      {
        "speaker": "林經理",
        "zh": "那是碳粉匣感應器異常，可能是剛才換碳粉時沒有裝好。",
        "py": "Nà shì tànfěnxiá gǎnyìngqì yìcháng, kěnéng shì gāngcái huàn tànfěn shí méiyǒu zhuāng hǎo.",
        "vn": "Đó là cảm biến hộp mực gặp bất thường, có thể lúc nãy thay mực chưa khớp vào đúng vị trí."
      },
      {
        "speaker": "傑克",
        "zh": "難怪！剛才是小陳幫忙換的新碳粉，我馬上請他過來看看。",
        "py": "Nánguài! Gāngcái shì Xiǎochén bāngmáng huàn de xīn tànfěn, wǒ mǎshàng qǐng tā guòlái kànkàn.",
        "vn": "Thảo nào! Vừa nãy là Tiểu Trần thay hộp mực mới, em sang nhờ cậu ấy kiểm tra lại ngay."
      },
      {
        "speaker": "林經理",
        "zh": "十點半的會議有八位主管參加，每份報告需要十二頁，雙面彩色列印。",
        "py": "Shí diǎn bàn de huìyì yǒu bā wèi zhǔguǎn cānjiā, měi fèn bàogào xūyào shí'èr yè, shuāngmiàn cǎisè lièyìn.",
        "vn": "Cuộc họp mười rưỡi có tám vị trưởng phòng tham gia, mỗi bản cần 12 trang, in màu hai mặt."
      },
      {
        "speaker": "傑克",
        "zh": "如果修不好，我先借用三樓行銷部的彩色雷射印表機，絕對不會耽誤開會。",
        "py": "Rúguǒ xiū bù hǎo, wǒ xiān jièyòng sān lóu xíngxiāobù de cǎisè léishè yìnbiǎojī, juéduì bù huì dānwù kāihuì.",
        "vn": "Nếu không sửa kịp, em sẽ mượn máy in laser màu phòng marketing tầng 3, đảm bảo không trễ giờ họp."
      },
      {
        "speaker": "林經理",
        "zh": "很好，做事有備案非常重要。另外，記得幫每份報告裝訂整齊。",
        "py": "Hěn hǎo, zuòshì yǒu bèi'àn fēicháng zhòngyào. Lìngwài, jìde bāng měi fèn bàogào zhuāngdìng zhěngqí.",
        "vn": "Rất tốt, làm việc có phương án dự phòng là vô cùng quan trọng. Nhớ bấm ghim đóng tập gọn gàng từng bản nhé."
      },
      {
        "speaker": "傑克",
        "zh": "好的，經理！我等一下還會順便打電話給設備維護廠商來保養機器。",
        "py": "Hǎo de, jīnglǐ! Wǒ děng yíxià hái huì shùnbiàn dǎ diànhuà gěi shèbèi wéihù chǎngshāng lái bǎoyǎng jīqì.",
        "vn": "Vâng thưa giám đốc! Lát nữa em sẽ tiện gọi điện luôn cho hãng bảo trì thiết bị đến bảo dưỡng máy."
      }
    ],
    "vocab": [
      {
        "w": "影印機",
        "py": "yǐngyìnjī",
        "vn": "máy photocopy",
        "pos": "N",
        "band": "B1"
      },
      {
        "w": "故障",
        "py": "gùzhàng",
        "vn": "trục trặc, hỏng hóc",
        "pos": "V/N",
        "band": "B1"
      },
      {
        "w": "碳粉匣",
        "py": "tànfěnxiá",
        "vn": "hộp mực in",
        "pos": "N",
        "band": "B2"
      },
      {
        "w": "備案",
        "py": "bèi'àn",
        "vn": "phương án dự phòng",
        "pos": "N",
        "band": "B2"
      },
      {
        "w": "耽誤",
        "py": "dānwù",
        "vn": "làm lỡ, làm trễ nải",
        "pos": "V",
        "band": "B1"
      }
    ]
  },
  {
    "id": "dia_rent_taipei",
    "category": "dialogue",
    "categoryName": "Đoạn hội thoại thực tế",
    "title": "在台北租獨立套房 Renting Studio in Taipei",
    "band": "TOCFL B1 · Thuê nhà & Đời sống",
    "duration": "Thời lượng ~2.5 phút",
    "desc": "Cuộc gọi giữa bạn sinh viên quốc tế và chủ nhà tại Đài Bắc hỏi về tiền cọc, máy giặt riêng và tiền điện nước theo công tơ riêng.",
    "sentences": [
      {
        "speaker": "房客",
        "zh": "您好，我在租屋網看到大安區那間採光良好的獨立套房，請問目前還能看房嗎？",
        "py": "Nín hǎo, wǒ zài zūwūwǎng kàndào Dà'ān qū nà jiān cǎiguāng liánghǎo de dúlì tàofáng, qǐngwèn mùqián hái néng kànfáng ma?",
        "vn": "Chào bác ạ, cháu thấy trên mạng căn phòng trọ khép kín đón nắng tốt ở quận Đại An, không biết hiện tại còn xem phòng được không ạ?"
      },
      {
        "speaker": "房東",
        "zh": "可以啊，這間套房剛剛粉刷完畢，有獨立陽台和自己的洗衣機。",
        "py": "Kěyǐ a, zhè jiān tàofáng gānggāng fěnshuā wánbì, yǒu dúlì yángtái hé zìjǐ de xǐyījī.",
        "vn": "Được chứ, phòng này vừa mới sơn sửa xong, có ban công riêng và máy giặt riêng nữa."
      },
      {
        "speaker": "房客",
        "zh": "請問每個月的房租多少？水電費和網路管理費是怎麼計算的呢？",
        "py": "Qǐngwèn měi gè yuè de fángzū duōshǎo? Shuǐdiànfèi hé wǎnglù guǎnlǐfèi shì zěnme jìsuàn de ne?",
        "vn": "Dạ cho cháu hỏi tiền thuê mỗi tháng bao nhiêu ạ? Tiền điện nước và phí quản lý internet tính thế nào ạ?"
      },
      {
        "speaker": "房東",
        "zh": "房租一個月一萬四千元，水費與光纖網路免費，電費獨立電表一度五點五元。",
        "py": "Fángzū yí gè yuè yí wàn sì qiān yuán, shuǐfèi yǔ guāngxiān wǎnglù miǎnfèi, diànfèi dúlì diànbiǎo yí dù wǔ diǎn wǔ yuán.",
        "vn": "Tiền nhà mỗi tháng 14,000 đài tệ, miễn phí tiền nước và internet cáp quang, tiền điện công tơ riêng 5.5 tệ một số."
      },
      {
        "speaker": "房客",
        "zh": "押金是兩個月對嗎？如果雙方滿意，租約最短需要簽多久？",
        "py": "Yājīn shì liǎng gè yuè duì ma? Rúguǒ shuāngfāng mǎnyì, zūyuē zuì duǎn xūyào qiān duōjiǔ?",
        "vn": "Tiền cọc là 2 tháng đúng không ạ? Nếu hai bên ưng ý thì hợp đồng thuê tối thiểu là bao lâu ạ?"
      },
      {
        "speaker": "房東",
        "zh": "對，押金兩個月，租約一年起跳。如果你明天下午有空，兩點可以過來現場看屋。",
        "py": "Duì, yājīn liǎng gè yuè, zūyuē yì nián qǐtiào. Rúguǒ nǐ míngtiān xiàwǔ yǒukòng, liǎng diǎn kěyǐ guòlái xiànchǎng kànwū.",
        "vn": "Đúng rồi, cọc 2 tháng, hợp đồng từ 1 năm trở lên. Nếu chiều mai cháu rảnh thì 2 giờ qua xem phòng thực tế nhé."
      }
    ],
    "vocab": [
      {
        "w": "套房",
        "py": "tàofáng",
        "vn": "phòng khép kín có toilet riêng",
        "pos": "N",
        "band": "A2"
      },
      {
        "w": "押金",
        "py": "yājīn",
        "vn": "tiền đặt cọc",
        "pos": "N",
        "band": "B1"
      },
      {
        "w": "採光",
        "py": "cǎiguāng",
        "vn": "đón ánh sáng tự nhiên",
        "pos": "N",
        "band": "B2"
      },
      {
        "w": "粉刷",
        "py": "fěnshuā",
        "vn": "sơn sửa tường nhà",
        "pos": "V",
        "band": "B1"
      }
    ]
  },
  {
    "id": "story_garbage_truck",
    "category": "story",
    "categoryName": "Câu chuyện ngắn",
    "title": "追垃圾車與台灣資源回收 Chasing Garbage Truck in Taiwan",
    "band": "TOCFL B1 · Văn hóa sinh hoạt",
    "duration": "Thời lượng ~2.5 phút",
    "desc": "Trải nghiệm đặc trưng và thú vị của mọi người dân sống tại Đài Loan: lắng nghe tiếng nhạc Beethoven đón xe rác và phân loại tài nguyên.",
    "sentences": [
      {
        "speaker": "旁白",
        "zh": "在台灣生活，只要每到傍晚聽到熟悉的《給愛麗絲》音樂，大家就知道垃圾車來了。",
        "py": "Zài Táiwān shēnghuó, zhǐyào měi dào bàngwǎn tīngdào shúxī de 《Gěi Àilìsī》 yīnyuè, dàjiā jiù zhīdào lèsèchē lái le.",
        "vn": "Sống ở Đài Loan, cứ mỗi buổi chiều tà khi nghe thấy giai điệu quen thuộc 'Gửi Elise', mọi người đều biết xe rác đã tới."
      },
      {
        "speaker": "旁白",
        "zh": "男女老少提著藍色專用垃圾袋走出家門，在巷口排隊等候黃色垃圾車停妥。",
        "py": "Nánnǚ lǎoshào tízhe lánsè zhuānyòng lèsèdài zǒuchū jiāmén, zài xiàngkǒu páiduì děnghòu huángsè lèsèchē tíngtuǒ.",
        "vn": "Già trẻ gái trai xách theo túi rác màu xanh chuyên dụng bước ra khỏi nhà, xếp hàng ở đầu ngõ đợi xe rác màu vàng dừng hẳn."
      },
      {
        "speaker": "旁白",
        "zh": "緊跟在垃圾車後面的，是專門負責資源回收與廚餘回收的卡車。",
        "py": "Jǐngēn zài lèsèchē hòumiàn de, shì zhuānmén fùzé zīyuán huíshōu yǔ chúyú huíshōu de kǎchē.",
        "vn": "Bám sát ngay sau xe rác là chiếc xe tải chuyên thu gom đồ tái chế và thức ăn thừa."
      },
      {
        "speaker": "旁白",
        "zh": "民眾必須把紙箱壓平、寶特瓶清洗壓扁，並且將生熟廚餘分開倒入桶中。",
        "py": "Mínzhòng bìxū bǎ zhǐxiāng yāpíng, bǎotèpíng qīngxǐ yābiǎn, bìngqiě jiāng shēngshú chúyú fēnkāi dàorù tǒng zhōng.",
        "vn": "Người dân phải đè phẳng thùng carton, súc rửa và bóp dẹp chai nhựa, đồng thời phân chia rác thực phẩm sống chín đổ vào thùng tương ứng."
      },
      {
        "speaker": "旁白",
        "zh": "這套行之有年的垃圾不落地政策，讓台灣街頭維持了高度整潔，也凝聚了社區鄰里情感。",
        "py": "Zhè tào xíngzhīyǒunián de lèsè bù luòdì zhèngcè, ràng Táiwān jiētóu wéichí le gāodù zhěngjié, yě níngjù le shèqū línlǐ qínggǎn.",
        "vn": "Chính sách 'rác không chạm đất' áp dụng nhiều năm nay đã giúp đường phố Đài Loan duy trì độ sạch sẽ đáng nể, đồng thời gắn kết tình làng nghĩa xóm."
      }
    ],
    "vocab": [
      {
        "w": "廚餘",
        "py": "chúyú",
        "vn": "thức ăn thừa, rác nhà bếp",
        "pos": "N",
        "band": "B1"
      },
      {
        "w": "寶特瓶",
        "py": "bǎotèpíng",
        "vn": "chai nhựa PET",
        "pos": "N",
        "band": "A2"
      },
      {
        "w": "專用垃圾袋",
        "py": "zhuānyòng lèsèdài",
        "vn": "túi rác chuyên dụng có tính phí",
        "pos": "N",
        "band": "B1"
      },
      {
        "w": "整潔",
        "py": "zhěngjié",
        "vn": "ngăn nắp, sạch sẽ",
        "pos": "Vs",
        "band": "B1"
      }
    ]
  },
  {
    "id": "tocfl_interview_prep",
    "category": "tocfl",
    "categoryName": "TOCFL Listening",
    "title": "面試與薪資福利討論 Job Interview Dialogue",
    "band": "TOCFL B2 · Luyện thính lực chính thức",
    "duration": "Thời lượng ~3 phút",
    "desc": "Bài đối thoại chính thức kiểm tra khả năng nắm bắt ý ngầm của ứng viên và nhà tuyển dụng về chế độ bảo hiểm lao động và thời gian thử việc.",
    "sentences": [
      {
        "speaker": "主考官",
        "zh": "王先生，我看過你的履歷，你在上一家科技公司的專案管理經驗非常豐富。",
        "py": "Wáng xiānsheng, wǒ kànguò nǐ de lǚlì, nǐ zài shàng yì jiā kējì gōngsī de zhuān'àn guǎnlǐ jīngyàn fēicháng fēngfù.",
        "vn": "Anh Vương, tôi đã xem qua sơ yếu lý lịch của anh, kinh nghiệm quản lý dự án ở công ty công nghệ trước đây của anh rất phong phú."
      },
      {
        "speaker": "王先生",
        "zh": "謝謝總監。我過去三年帶領團隊完成了五個大型軟體開發案，都如期上線。",
        "py": "Xièxie zǒngjiān. Wǒ guòqù sān nián dàilǐng tuánduì wánchéng le wǔ gè dàxíng ruǎntǐ kāifā'àn, dōu rúqī shàngxiàn.",
        "vn": "Cảm ơn giám đốc. Ba năm qua tôi đã dẫn dắt đội ngũ hoàn thành 5 dự án phần mềm lớn, tất cả đều ra mắt đúng hạn."
      },
      {
        "speaker": "主考官",
        "zh": "我們公司非常重視團隊協作與跨部門溝通，想請問你期望的待遇是多少？",
        "py": "Wǒmen gōngsī fēicháng zhòngshì tuánduì xiézuò yǔ kuà bùmén gōutōng, xiǎng qǐngwèn nǐ qīwàng de dàiyù shì duōshǎo?",
        "vn": "Công ty chúng tôi rất chú trọng tinh thần làm việc nhóm và giao tiếp liên phòng ban, xin hỏi mức đãi ngộ kỳ vọng của anh là bao nhiêu?"
      },
      {
        "speaker": "王先生",
        "zh": "依據我目前的專業技能與市場行情，我希望能爭取月薪六萬五千元以上的待遇。",
        "py": "Yījù wǒ mùqián de zhuānyè jìnéng yǔ shìchǎng hángqíng, wǒ xīwàng néng zhēngqǔ yuèxīn liù wàn wǔ qiān yuán yǐshàng de dàiyù.",
        "vn": "Căn cứ vào kỹ năng chuyên môn hiện tại và mặt bằng thị trường, tôi mong muốn mức lương từ 65.000 đài tệ mỗi tháng trở lên."
      },
      {
        "speaker": "主考官",
        "zh": "我們提供完整的勞健保、年終獎金與員工培訓補助，試用期三個月考核通過後還會再調薪。",
        "py": "Wǒmen tígōng wánzhěng de láojiànbǎo, niánzhōng jiǎngjīn yǔ yuángōng péixùn bǔzhù, shìyòngqī sān gè yuè kǎohé tōngguò hòu hái huì zài tiáoxīn.",
        "vn": "Chúng tôi cung cấp đầy đủ bảo hiểm lao động, bảo hiểm y tế, thưởng cuối năm và trợ cấp đào tạo nhân viên, sau khi thử việc 3 tháng đánh giá đạt sẽ được tăng lương tiếp."
      }
    ],
    "vocab": [
      {
        "w": "履歷",
        "py": "lǚlì",
        "vn": "sơ yếu lý lịch, CV",
        "pos": "N",
        "band": "B1"
      },
      {
        "w": "待遇",
        "py": "dàiyù",
        "vn": "mức lương và chế độ đãi ngộ",
        "pos": "N",
        "band": "B1"
      },
      {
        "w": "考核",
        "py": "kǎohé",
        "vn": "kiểm tra, đánh giá định kỳ",
        "pos": "V",
        "band": "B2"
      },
      {
        "w": "調薪",
        "py": "tiáoxīn",
        "vn": "điều chỉnh tăng lương",
        "pos": "V-sep",
        "band": "B2"
      }
    ]
  },
  {
    "id": "news_pts_smart_transport",
    "category": "news",
    "categoryName": "Tin tức PTS Đài Loan",
    "title": "公視新聞：都會區智慧綠能交通新政策 PTS News: Green Smart Transit",
    "band": "TOCFL B2 · Thời sự truyền hình",
    "duration": "Thời lượng ~3 phút",
    "desc": "Bản tin thời sự truyền hình PTS Đài Loan về dự án mở rộng mạng lưới xe bus điện và trợ giá vé tháng giao thông liên vùng TPASS.",
    "sentences": [
      {
        "speaker": "主播",
        "zh": "各位觀眾晚安，歡迎收看公視晚間新聞。交通部今天宣布將擴大推動都會區公共運輸定期票。",
        "py": "Gèwèi guānzhòng wǎn'ān, huānyíng shōukàn Gōngshì Wǎnjiān Xīnwén. Jiāotōngbù jīntiān xuānbù jiāng kuòdà tuīdòng dūhuìqū gōnggòng yùnshū dìngqípiào.",
        "vn": "Kính chào quý vị khán giả, hoan nghênh đón xem bản tin thời sự tối của PTS. Bộ Giao thông hôm nay tuyên bố sẽ mở rộng xúc tiến vé định kỳ vận tải công cộng đô thị."
      },
      {
        "speaker": "記者",
        "zh": "為了降低碳排放並紓解交通壅塞，政府整合了捷運、台鐵、市區公車與公共自行車。",
        "py": "Wèile jiàngdī tànpáifàng bìng shūjiě jiāotōng yōngsè, zhèngfǔ zhěnghé le jiéyùn, Táitiě, shìqū gōngchē yǔ gōnggòng zìxíngchē.",
        "vn": "Nhằm giảm lượng phát thải carbon và giải tỏa ùn tắc giao thông, chính phủ đã tích hợp tàu điện MRT, tàu hỏa Đài Thiết, xe buýt đô thị và xe đạp công cộng YouBike."
      },
      {
        "speaker": "記者",
        "zh": "通勤族只要花費固定月費，即可在三十天內不限次數搭乘跨縣市交通工具。",
        "py": "Tōngqínzú zhǐyào huāfèi gùdìng yuèfèi, jíkě zài sānshí tiān nèi bú xiàn cìshù dāchéng kuà xiànshì jiāotōng gōngjù.",
        "vn": "Người đi làm chỉ cần chi trả khoản phí cố định hàng tháng là có thể đi lại không giới hạn số chuyến liên quận huyện trong vòng 30 ngày."
      },
      {
        "speaker": "民眾",
        "zh": "有了這張定期票以後，我每個月省下將近一千五百元的油錢，上班路上也比較輕鬆省時。",
        "py": "Yǒu le zhè zhāng dìngqípiào yǐhòu, wǒ měi gè yuè shěngxià jiāngjìn yì qiān wǔ bǎi yuán de yóuqián, shàngbān lùshàng yě bǐjiào qīngsōng shěngshí.",
        "vn": "Có chiếc vé tháng này, mỗi tháng tôi tiết kiệm được gần 1.500 đài tệ tiền xăng, trên đường đi làm cũng thoải mái và tiết kiệm thời gian hơn."
      },
      {
        "speaker": "主播",
        "zh": "專家指出，綠能公共運輸的使用率若持續上升，預計在五年內可減少兩成以上的空氣污染。",
        "py": "Zhuānjiā zhǐchū, lǜnéng gōnggòng yùnshū de shǐyònglǜ ruò chíxù shàngshēng, yùjì zài wǔ nián nèi kě jiǎnshǎo liǎng chéng yǐshàng de kōngqì wūrǎn.",
        "vn": "Các chuyên gia chỉ ra rằng, nếu tỷ lệ sử dụng giao thông xanh công cộng tiếp tục tăng trưởng, dự kiến trong 5 năm tới có thể cắt giảm hơn 20% ô nhiễm không khí."
      }
    ],
    "vocab": [
      {
        "w": "碳排放",
        "py": "tànpáifàng",
        "vn": "lượng khí thải carbon",
        "pos": "N",
        "band": "B2"
      },
      {
        "w": "紓解",
        "py": "shūjiě",
        "vn": "giải tỏa, xoa dịu áp lực",
        "pos": "V",
        "band": "B2"
      },
      {
        "w": "通勤族",
        "py": "tōngqínzú",
        "vn": "người đi làm / đi học hàng ngày bằng phương tiện",
        "pos": "N",
        "band": "B1"
      },
      {
        "w": "定期票",
        "py": "dìngqípiào",
        "vn": "vé định kỳ / vé tháng",
        "pos": "N",
        "band": "B1"
      }
    ]
  }
];
// Official TOCFL practice tests are copyrighted, so they are not shipped with the site.
// The user loads them once per device from a private file (kept in Google Drive); they stay in this browser only.
const BUILTIN_MOCK_TESTS = [];

async function getDictationTopics() {
  if (window._DICT_TOPICS_FULL && window._DICT_TOPICS && window._DICT_TOPICS.length) return window._DICT_TOPICS;
  try {
    const res = await fetch("data/dictation_topics.json");
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length) {
        window._DICT_TOPICS = data;
        window._DICT_TOPICS_FULL = true;
        return window._DICT_TOPICS;
      }
    }
  } catch (e) {}
  return (window._DICT_TOPICS && window._DICT_TOPICS.length) ? window._DICT_TOPICS : BUILTIN_DICTATION_TOPICS;
}

async function getMockTests() {
  if (window._MOCK_TESTS && window._MOCK_TESTS.length) return window._MOCK_TESTS;
  try {
    const res = await fetch("data/tocfl_band_b_5_de.json");
    if (res.ok) {
      const data = await res.json();
      const tests = Array.isArray(data) ? data : (data && data.tests);
      if (Array.isArray(tests) && tests.length) {
        window._MOCK_TESTS = tests;
        try { await Store.put("kv", "mockTests", tests); } catch (e) {}
        return tests;
      }
    }
  } catch (e) {}
  try {
    const saved = await Store.get("kv", "mockTests");
    if (Array.isArray(saved) && saved.length) { window._MOCK_TESTS = saved; return saved; }
  } catch (e) {}
  return [];
}
// Accepts the private pack {app:"so-hoc-tieng-hoa-mocktests", tests:[...]} or a bare array of tests.
async function loadMockTestFile(file) {
  const data = JSON.parse(await file.text());
  const tests = Array.isArray(data) ? data : (data && data.tests);
  if (!Array.isArray(tests) || !tests.length || !tests.every((t) => t && t.id && Array.isArray(t.questions)))
    throw new Error("File này không phải gói đề thi của Sổ học tiếng Hoa.");
  await Store.put("kv", "mockTests", tests);
  window._MOCK_TESTS = tests;
  return tests.length;
}
function mockTestLoaderHTML() {
  return `<div class="max-w-2xl mx-auto px-margin-mobile md:px-margin py-space-xl">
    <div class="bg-paper-card rounded-2xl p-space-lg border border-border-subtle shadow-sm flex flex-col gap-space-md">
      <h1 class="font-headline-lg text-2xl font-bold text-on-surface">Thi thử TOCFL Band B</h1>
      <p class="text-on-surface-variant">Đang tải 5 bộ đề TOCFL Band B Phồn thể chính thức (Đề 1 – Đề 5)...</p>
      <label class="inline-flex items-center gap-2 self-start px-5 py-2.5 rounded-xl bg-primary-container hover:bg-primary text-on-primary font-semibold cursor-pointer">
        <span class="material-symbols-outlined text-[20px]">upload_file</span><span>Nạp gói đề thi JSON</span>
        <input type="file" id="mockFile" accept=".json,application/json" class="hidden">
      </label>
      <div role="status" id="mockMsg" class="text-sm"></div>
    </div>
  </div>`;
}

// Parse dialogue lines and strip speaker labels (男： / 女：)
function parseDialogueSegments(rawText) {
  if (!rawText) return [];
  if (Array.isArray(rawText)) return rawText;
  const lines = rawText.split('\n').map(l => l.trim()).filter(Boolean);
  const segments = [];

  for (const line of lines) {
    let speaker = "narrator";
    let text = line;

    const m = line.match(/^([（(]?(?:男|女|先生|小姐|林經理|小陳|傑克|房東|房客|主播|記者|旁白)[）)]?\s*[:：])\s*(.*)$/);
    if (m) {
      const spk = m[1];
      text = m[2];
      if (/男|先生|傑克|小陳|記者/.test(spk)) speaker = "male";
      else if (/女|小姐|林經理|房東/.test(spk)) speaker = "female";
      else speaker = "narrator";
    } else {
      const m2 = line.match(/^([男女])\s*[:：]?\s*(.*)$/);
      if (m2) {
        speaker = m2[1] === "男" ? "male" : "female";
        text = m2[2];
      }
    }

    text = text.replace(/^[（(]?(?:男|女|先生|小姐)[）)]?\s*[:：]\s*/g, '').trim();
    if (text) segments.push({ speaker, text });
  }

  if (segments.length <= 1 && (rawText.includes("男：") || rawText.includes("女：") || rawText.includes("男:") || rawText.includes("女:"))) {
    const regex = /([（(]?(?:男|女|先生|小姐)[）)]?\s*[:：])\s*([^（(男女:]*)/g;
    const multiSegs = [];
    let match;
    while ((match = regex.exec(rawText)) !== null) {
      const spk = match[1];
      const txt = match[2].trim();
      const sType = /男|先生/.test(spk) ? "male" : "female";
      if (txt) multiSegs.push({ speaker: sType, text: txt });
    }
    if (multiSegs.length > 0) return multiSegs;
  }

  return segments;
}

// Alternating Male / Female Speech Synthesizer with ZERO speaker labels spoken
function playDialogueAudio(input, speed = 0.9, onDone) {
  window._dialoguePlayId = (window._dialoguePlayId || 0) + 1;
  const playId = window._dialoguePlayId;
  if (window._dialogueTimer) { clearTimeout(window._dialogueTimer); window._dialogueTimer = null; }
  if (!("speechSynthesis" in window)) {
    if (onDone) onDone();
    return;
  }
  speechSynthesis.cancel();
  
  const segments = Array.isArray(input) ? input : parseDialogueSegments(input);
  if (!segments || !segments.length) {
    if (onDone) onDone();
    return;
  }

  const vList = (speechSynthesis.getVoices ? speechSynthesis.getVoices() : []) || [];
  const zhVoices = vList.filter(v => v.lang && v.lang.startsWith("zh"));
  const femaleVoice = zhVoices.find(v => /female|hanhan|yating|xiaoxiao|meijia|tingting/i.test(v.name)) || zhVoices.find(v => /tw|taiwan/i.test(v.lang)) || zhVoices[0];
  const maleVoice = zhVoices.find(v => /male|zhiwei|yunxi|yunyang|kangkang|yushu/i.test(v.name)) || zhVoices.find(v => v !== femaleVoice) || femaleVoice;

  let idx = 0;
  function speakNext() {
    if (window._dialoguePlayId !== playId) return;
    if (idx >= segments.length) {
      if (onDone) onDone();
      return;
    }
    const seg = segments[idx++];
    let text = (seg.text || "").replace(/^[（(]?(?:男|女|先生|小姐)[）)]?\s*[:：]\s*/g, '').trim();
    if (!text) {
      speakNext();
      return;
    }

    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-TW";
    u.rate = speed || 0.9;

    let spk = seg.speaker;
    if (!spk) {
      if (/林經理|小姐|女|房東/.test(seg.speakerName || "")) spk = "female";
      else if (/傑克|小陳|男|先生|記者/.test(seg.speakerName || "")) spk = "male";
    }

    if (spk === "male") {
      if (maleVoice) u.voice = maleVoice;
      u.pitch = 0.82; // masculine tone
    } else if (spk === "female") {
      if (femaleVoice) u.voice = femaleVoice;
      u.pitch = 1.18; // feminine tone
    } else {
      if (femaleVoice) u.voice = femaleVoice;
      u.pitch = 1.0;
    }

    u.onend = () => {
      if (window._dialoguePlayId !== playId) return;
      window._dialogueTimer = setTimeout(speakNext, 220);
    };
    u.onerror = (e) => {
      if (window._dialoguePlayId !== playId) return;
      if (e && (e.error === "canceled" || e.error === "interrupted")) return;
      window._dialogueTimer = setTimeout(speakNext, 100);
    };

    speechSynthesis.speak(u);
  }

  speakNext();
}

// Save word directly to user's notebook / flashcards
window.saveWordToNotebook = async function saveWordToNotebook(word, py, vn, band, opts = {}) {
  if (!word) return;
  if (!S.settings.extra) S.settings.extra = {};
  S.settings.extra[word] = true;

  let note = S.noteByWord.get(word);
  if (!note) {
    note = {
      kind: "vocab",
      basic: true,
      inbox: true,
      w: word,
      forms: [word],
      display: word,
      py: py || "",
      pos: "N",
      band: band || "Hộp thư",
      bands: new Set([band || "Hộp thư"]),
      theme: "Sổ từ của tôi",
      key: "t~" + word,
      idx: Date.now()
    };
    S.notes.push(note);
    S.noteByWord.set(word, note);
    S.noteByKey.set(note.key, note);
    if (S.vi && !S.vi.has(word)) {
      S.vi.set(word, { vn: vn || "", py: py || "", hv: "" });
    }
    if (!S.inbox) S.inbox = new Map();
    const key = findOrCreateInboxKey(word);
    const entry = { id: key, w: word, py: py || "", note: vn || "", hv: "", pos: "Từ vựng", where: (opts && opts.where) || "Chép chính tả", at: Date.now() };
    S.inbox.set(key, entry);
    try { await Store.put("inbox", key, entry); } catch (e) {}
  }

  if (typeof applyCardLevel === "function" && (typeof noteLevel !== "function" || noteLevel(note) === 0)) {
    await applyCardLevel(note, typesOf(note)[0][0], 1, false);
  }
  if (!opts.skipSave) {
    try { await saveSettings(); } catch (e) {}
  }
  if (!opts.silent) {
    showToast(`Đã lưu "${word}" vào Sổ từ & Hàng đợi Flashcards!`);
  }
};

function showToast(msg) {
  let t = $("#app-toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "app-toast";
    t.className = "fixed bottom-20 xl:bottom-6 right-4 sm:right-6 z-[9999] max-w-[calc(100vw-2rem)] px-4 py-2.5 rounded-xl bg-on-surface text-surface border border-border-subtle text-xs font-semibold shadow-2xl flex items-center gap-2 transition-all transform duration-200 pointer-events-none opacity-0 translate-y-2";
    if (document.body && document.body.appendChild) document.body.appendChild(t);
  }
  t.innerHTML = `<span class="material-symbols-outlined text-secondary text-[18px]">check_circle</span><span>${esc(msg)}</span>`;
  t.classList.remove("opacity-0", "translate-y-2");
  t.classList.add("opacity-100", "translate-y-0");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => {
    t.classList.remove("opacity-100", "translate-y-0");
    t.classList.add("opacity-0", "translate-y-2");
  }, 2500);
}

// =========================================================================
// 6. VIEW CHÉP CHÍNH TẢ (DICTATION)
// =========================================================================
window._shadowState = window._shadowState || {
  loopId: 0,
  looping: false,
  timer: null,
  tick: null,
  recCapTimer: null,
  rec: null,
  stream: null,
  audioEl: null,
  blobUrl: "",
  blobKey: "",
  recording: false,
  requestingMic: false,
  comparing: false
};
window.stopShadowingSession = function stopShadowingSession(opts = {}) {
  const st = window._shadowState;
  if (!st) return;
  const wasActive = Boolean(st.looping || st.recording || st.comparing || st.audioEl || st.requestingMic);
  st.loopId = (st.loopId || 0) + 1;
  st.looping = false;
  st.comparing = false;
  st.requestingMic = false;
  if (st.timer) { clearTimeout(st.timer); st.timer = null; }
  if (st.tick) { clearInterval(st.tick); st.tick = null; }
  if (st.recCapTimer) { clearTimeout(st.recCapTimer); st.recCapTimer = null; }
  if (st.audioEl) {
    try { st.audioEl.onended = null; st.audioEl.onerror = null; st.audioEl.pause(); st.audioEl.currentTime = 0; } catch (e) {}
    st.audioEl = null;
  }
  if (st.rec && st.rec.state !== "inactive") {
    try { st.rec.onstop = null; st.rec.onerror = null; st.rec.stop(); } catch (e) {}
  }
  st.rec = null;
  st.recording = false;
  if (st.stream) {
    try { st.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
    st.stream = null;
  }
  if (!opts.keepBlob && st.blobUrl) {
    try { URL.revokeObjectURL(st.blobUrl); } catch (e) {}
    st.blobUrl = "";
    st.blobKey = "";
  }
  if (!opts.keepTts) {
    window._dialoguePlayId = (window._dialoguePlayId || 0) + 1;
    if (window._dialogueTimer) { clearTimeout(window._dialogueTimer); window._dialogueTimer = null; }
    if ("speechSynthesis" in window) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
  }
  if (!opts.silentSync && typeof window._shadowSyncUI === "function") {
    window._shadowSyncUI(wasActive);
  }
};

VIEWS["chinh-ta"] = async () => {
  const renderSeq = (window._dictRenderSeq = (window._dictRenderSeq || 0) + 1);
  const d = S.dict = Object.assign({
    mode: "han",
    speed: 1.0,
    bandFilter: "all",
    topicCategory: "all",
    statusFilter: "all",
    searchQuery: "",
    passageId: "dia_copier_repair",
    sentenceIdx: 0,
    score: { ok: 0, total: 0 },
    doneMap: {},
    showDetails: true,
    checked: false,
    viewMode: "dictation",
    _lastPlayedKey: ""
  }, S.dict || {});
  if (!d.doneMap) d.doneMap = {};
  // Live accessors (never cache stale S.settings.dictation / topicDone refs across async syncs!)
  const getDictSaved = () => {
    if (!isPlainObj(S.settings)) S.settings = {};
    if (!isPlainObj(S.settings.dictation)) S.settings.dictation = { doneMap: {}, pos: {}, completed: {}, completedRemoved: {} };
    const s = S.settings.dictation;
    if (!isPlainObj(s.doneMap)) s.doneMap = {};
    if (!isPlainObj(s.pos)) s.pos = {};
    if (!isPlainObj(s.completed)) s.completed = {};
    if (!isPlainObj(s.completedRemoved)) s.completedRemoved = {};
    d.doneMap = s.doneMap;
    return s;
  };
  const getTopicDone = (topicId) => {
    const dm = getDictSaved().doneMap;
    if (!isPlainObj(dm[topicId])) dm[topicId] = {};
    return dm[topicId];
  };
  const initSaved = getDictSaved();
  if (!d._loaded) { if (initSaved.last) d.passageId = initSaved.last; d._loaded = true; }
  const resumeIdx = (t) => {   // the saved position, or start from 0 when reviewing a finished lesson
    const s = getDictSaved();
    const done = s.doneMap[t.id] || {}, n = (t.sentences || []).length;
    if (s.completed[t.id] && (!Number.isInteger(s.pos[t.id]) || s.pos[t.id] >= n - 1)) return 0;
    if (Number.isInteger(s.pos[t.id]) && s.pos[t.id] >= 0 && s.pos[t.id] < n) return s.pos[t.id];
    for (let i = 0; i < n; i++) if (!done[i]) return i;
    return 0;
  };
  const saveDict = () => {
    const s = getDictSaved();
    s.last = d.passageId; s.pos[d.passageId] = d.sentenceIdx;
    saveSettings().catch((err) => {
      console.error("Failed to save dictation progress:", err);
      if (typeof showToast === "function") showToast("Không lưu được tiến độ vào bộ nhớ trình duyệt.");
    });
    if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
  };

  const allTopics = await getDictationTopics();
  const curH = location.hash || "";
  if (window._dictRenderSeq !== renderSeq) return;
  if (curH !== "#chinh-ta" && !curH.startsWith("#chinh-ta/") && curH !== "#chep-chinh-ta" && !curH.startsWith("#chep-chinh-ta/")) return;

  let decodedHash = curH;
  try { decodedHash = decodeURIComponent(decodedHash); } catch (e) {}
  const selId = decodedHash.startsWith("#chinh-ta/")
    ? decodedHash.slice("#chinh-ta/".length)
    : decodedHash.startsWith("#chep-chinh-ta/")
      ? decodedHash.slice("#chep-chinh-ta/".length)
      : "";
  const matchedTopic = selId ? allTopics.find(t => t.id === selId) : null;
  if (matchedTopic && (selId !== d.passageId || !d._resumed)) {
    if (selId !== d.passageId) d.viewMode = "dictation";
    d.passageId = selId;
    d.sentenceIdx = resumeIdx(matchedTopic);
    d.checked = false;
    d._lastPlayedKey = "";
    d._resumed = true;
  }
  const inLesson = Boolean(matchedTopic);
  if (!inLesson) { d._lastPlayedKey = ""; d._resumed = false; }

  const topicBandOf = (t) => {
    const b = String(t.band || "");
    if (b.includes("A1") || b.includes("A2") || b.includes("Band A")) return "A";
    if (b.includes("B2")) return "B2";
    if (b.includes("B1")) return "B1";
    if (b.includes("C")) return "C";
    return "B1";
  };
  const BAND_META = {
    A:  { label: "Band A · Cơ bản (A1–A2)",  tier: "tier-a",      img: "img/home-band-a.jpg" },
    B1: { label: "Band B · Trung cấp (B1)",  tier: "tier-b",      img: "img/home-band-b.jpg" },
    B2: { label: "Band B · Cao cấp (B2)",    tier: "tier-indigo", img: "img/vocab-class.jpg" },
    C:  { label: "Band C · Lưu loát (C1–C2)", tier: "tier-c",     img: "img/home-band-c.jpg" }
  };

  const curTopic = allTopics.find(t => t.id === d.passageId) || allTopics[0];
  d.passageId = curTopic.id;
  d.curTopic = curTopic;
  const curBandKey = topicBandOf(curTopic);
  const curMeta = BAND_META[curBandKey] || BAND_META.B1;
  const topicDone = getTopicDone(curTopic.id);
  const topicOkCount = () => Object.values(getTopicDone(curTopic.id)).filter((v) => v === "ok").length;
  const topicTotalCount = () => Object.keys(getTopicDone(curTopic.id)).length;

  if (d.sentenceIdx >= curTopic.sentences.length) d.sentenceIdx = 0;
  const curSent = curTopic.sentences[d.sentenceIdx] || { zh: "", py: "", vn: "", speaker: "" };
  d.cur = curSent;
  if (typeof d.shadowShowPy !== "boolean") d.shadowShowPy = true;
  if (typeof d.shadowShowVn !== "boolean") d.shadowShowVn = true;
  if (!d.shadowDoneMap || typeof d.shadowDoneMap !== "object") d.shadowDoneMap = {};
  if (!d.shadowDoneMap[curTopic.id]) d.shadowDoneMap[curTopic.id] = {};
  const shadowDoneObj = d.shadowDoneMap[curTopic.id];
  const shadowDoneCount = Object.keys(shadowDoneObj).length;
  const shadowCurKey = `${curTopic.id}:${d.sentenceIdx}`;
  if (window._shadowState && window._shadowState.blobKey && window._shadowState.blobKey !== shadowCurKey) {
    window.stopShadowingSession({ keepBlob: false, keepTts: true });
  }
  const hasShadowRec = Boolean(window._shadowState && window._shadowState.blobUrl && window._shadowState.blobKey === shadowCurKey);

  const topicOkCountFor = (t) => {
    const m = getDictSaved().doneMap[t.id] || {};
    return Object.values(m).filter((v) => v === "ok").length;
  };
  const isTopicCompleted = (t) => {
    const tot = (t.sentences && t.sentences.length) || 0;
    return Boolean(getDictSaved().completed[t.id]) || (tot > 0 && topicOkCountFor(t) >= tot);
  };
  const isTopicDoneToday = (t) => {
    const ts = Number(getDictSaved().completed[t.id]);
    return Number.isFinite(ts) && ts >= 1000000000 && dayKey(ts) === dayKey(Date.now());
  };

  // Overall progress across all topics
  const totalSentencesAll = allTopics.reduce((sum, t) => sum + ((t.sentences && t.sentences.length) || 0), 0);
  const totalDoneAll = allTopics.reduce((sum, t) => sum + topicOkCountFor(t), 0);
  const totalDonePct = totalSentencesAll ? Math.round((totalDoneAll / totalSentencesAll) * 100) : 0;
  const completedTopicsCount = allTopics.filter((t) => isTopicCompleted(t)).length;
  const completedTopicsPct = allTopics.length ? Math.round((completedTopicsCount / allTopics.length) * 100) : 0;
  const validDictIds = window._DICT_TOPICS_FULL ? new Set(allTopics.map((t) => t.id)) : null;
  const dictTodayNow = countCompletedToday(getDictSaved().completed, Date.now(), validDictIds);
  const dictTargetNow = dailyDictTarget();
  const dictTodayDone = dictTodayNow >= dictTargetNow;
  const scopedDictTopics = allTopics.filter((t) => (d.bandFilter === "all" || topicBandOf(t) === d.bandFilter) && (d.topicCategory === "all" || (t.category || "dialogue") === d.topicCategory));
  const scopedCompletedCount = scopedDictTopics.filter((t) => isTopicCompleted(t)).length;
  const curTopicCompleted = isTopicCompleted(curTopic);
  const curTopicDoneToday = isTopicDoneToday(curTopic);
  const curTopicAllOk = curTopic.sentences.length > 0 && topicOkCount() >= curTopic.sentences.length;
  const curTopicDoneDate = formatShortDate(getDictSaved().completed[curTopic.id]);
  const curTopicIdx = allTopics.findIndex((t) => t.id === curTopic.id);
  const nextUnfinishedTopic = allTopics
    .slice(curTopicIdx + 1)
    .concat(allTopics.slice(0, Math.max(0, curTopicIdx)))
    .find((t) => t.id !== curTopic.id && !isTopicCompleted(t)) || null;

  const availBands = ["A", "B1", "B2", "C"].filter(k => allTopics.some(t => topicBandOf(t) === k));
  const pillCls = (on) => on
    ? "min-h-[36px] inline-flex items-center px-3 py-1.5 rounded-full bg-primary-container text-on-primary text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
    : "min-h-[36px] inline-flex items-center px-3 py-1.5 rounded-full bg-paper-card text-on-surface-variant hover:bg-paper-muted text-xs font-medium border border-border-subtle transition-colors whitespace-nowrap";

  // Normalize dictation text: ignore punctuation/spaces/ASCII case and treat Taiwan standard variant 台≡臺
  const normDictText = (s) => clean(s).replace(/[『』（）()—…・~'’·\-]/g, "").replace(/台/g, "臺").toLowerCase();

  function diffMarks(target, typed) {
    const cleanTarget = normDictText(target);
    const cleanTyped = normDictText(typed);
    if (!cleanTyped) {
      return `<span class="text-on-surface font-semibold">${esc(target)}</span>`;
    }
    const a = [...cleanTarget], b = [...cleanTyped];
    const m = a.length, n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = (a[i] === b[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const ok = new Array(m).fill(false);
    let i = 0, j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) { ok[i] = true; i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
      else j++;
    }
    const normTarget = String(target || "").normalize("NFC");
    let cleanIdx = 0;
    return [...normTarget].map((c) => {
      const nc = normDictText(c);
      if (!nc) return `<span class="text-outline font-normal">${esc(c)}</span>`;
      const len = [...nc].length;
      let isOk = true;
      for (let k = 0; k < len; k++) if (!ok[cleanIdx + k]) isOk = false;
      cleanIdx += len;
      return isOk ? `<span class="text-secondary font-bold">${esc(c)}</span>` : `<span class="wrongc font-bold">${esc(c)}</span>`;
    }).join("");
  }

  const okCountInTopic = topicOkCount();
  const topicPct = curTopic.sentences.length ? Math.round((okCountInTopic / curTopic.sentences.length) * 100) : 0;
  const hasVocab = Array.isArray(curTopic.vocab) && curTopic.vocab.length > 0;
  const isFirstSent = d.sentenceIdx <= 0;
  const isLastSent = d.sentenceIdx >= curTopic.sentences.length - 1;
  const resumeTarget = (curTopicCompleted && nextUnfinishedTopic) ? nextUnfinishedTopic : curTopic;
  const resumeSentNum = resumeIdx(resumeTarget) + 1;

  function renderTopicGroupsHTML() {
    const qRaw = String(d.searchQuery || "").trim();
    const qTrad = typeof toTraditionalTw === "function" ? toTraditionalTw(qRaw) : qRaw;
    const qFold = typeof foldGramQ === "function" ? foldGramQ(qRaw) : qRaw.toLowerCase();
    const qTradFold = typeof foldGramQ === "function" ? foldGramQ(qTrad) : qTrad.toLowerCase();

    const filtered = allTopics.filter(t => {
      if (d.bandFilter !== "all" && topicBandOf(t) !== d.bandFilter) return false;
      if (d.topicCategory !== "all" && (t.category || "dialogue") !== d.topicCategory) return false;
      if (d.statusFilter === "done" && !isTopicCompleted(t)) return false;
      if (d.statusFilter === "todo" && isTopicCompleted(t)) return false;
      if (qRaw) {
        const vocabStr = Array.isArray(t.vocab) ? t.vocab.map(v => `${v.w} ${v.vn}`).join(" ") : "";
        const hay = `${t.title || ""} ${t.band || ""} ${t.categoryName || ""} ${vocabStr}`;
        const hayFold = typeof foldGramQ === "function" ? foldGramQ(hay) : hay.toLowerCase();
        const hit = hay.includes(qRaw) || hay.includes(qTrad) || (qFold && hayFold.includes(qFold)) || (qTradFold && hayFold.includes(qTradFold));
        if (!hit) return false;
      }
      return true;
    });

    const groups = ["A", "B1", "B2", "C"]
      .map((key) => ({ key, ...BAND_META[key], items: filtered.filter((t) => topicBandOf(t) === key) }))
      .filter((g) => g.items.length > 0);

    if (!groups.length) {
      const emptyMsg = d.statusFilter === "done" && !qRaw
        ? "Bạn chưa đánh dấu hoàn thành bài nghe nào. Hãy luyện xong hoặc bấm \"Đánh dấu hoàn thành\" trong bài học để lưu lại tiến độ nhé!"
        : (d.statusFilter === "todo" && !qRaw
          ? "Tuyệt vời! Bạn đã hoàn thành toàn bộ các bài nghe trong mục này."
          : "Không có bài nghe nào khớp với bộ lọc hiện tại.");
      return `
        <div class="text-center py-8 px-4 text-on-surface-variant bg-paper-base rounded-2xl border border-border-subtle flex flex-col items-center gap-2">
          <span class="material-symbols-outlined text-[30px] ${d.statusFilter === "todo" && !qRaw ? "text-secondary" : "text-outline"}" aria-hidden="true">${d.statusFilter === "todo" && !qRaw ? "celebration" : "search_off"}</span>
          <p class="text-sm m-0 max-w-md">${emptyMsg}</p>
          <button type="button" id="btn-reset-dict-filters" class="min-h-[36px] mt-1 px-3.5 py-1.5 rounded-lg bg-cinnabar-subtle text-primary border border-primary/20 text-xs font-semibold hover:bg-primary-container hover:text-on-primary transition-colors">
            Đặt lại bộ lọc
          </button>
        </div>
      `;
    }

    return groups.map((grp) => `
      <div class="flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-2">
            <img src="${grp.img}" alt="" width="28" height="28" loading="lazy" class="w-7 h-7 rounded-lg object-cover border border-border-subtle shrink-0" onerror="this.onerror=null;this.src='img/icon-192.png'">
            <span class="text-xs font-bold text-on-surface uppercase tracking-wide">${esc(grp.label)}</span>
          </div>
          <span class="font-code text-xs text-outline">${fmt(grp.items.length)} bài</span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          ${grp.items.map((top) => {
            const active = top.id === curTopic.id;
            const okN = topicOkCountFor(top);
            const totN = (top.sentences && top.sentences.length) || 0;
            const isComplete = isTopicCompleted(top);
            const isDoneToday = isTopicDoneToday(top);
            const compTs = getDictSaved().completed[top.id];
            const doneDate = compTs ? formatShortDate(compTs) : "";
            const pct = isComplete ? 100 : (totN ? Math.round((okN / totN) * 100) : 0);
            return `
              <button type="button" class="dicta-topic-card ${grp.tier}${active ? " is-active" : ""}${isComplete ? " is-completed" : ""}" data-select-topic="${esc(top.id)}">
                <div class="flex flex-col gap-1.5 min-w-0 w-full">
                  <div class="flex items-center justify-between gap-1.5 flex-wrap">
                    <span class="home-band-tier-pill">${esc(top.categoryName || "Hội thoại")}</span>
                    ${isDoneToday
                      ? `<span class="home-band-status-pill bg-jade-subtle text-secondary">✓ Hoàn thành hôm nay</span>`
                      : (isComplete
                        ? `<span class="home-band-status-pill bg-jade-subtle text-secondary">${doneDate ? `✓ Đã học · ${doneDate}` : "✓ Đã học"}</span>`
                        : (okN > 0
                          ? `<span class="home-band-status-pill bg-amber-subtle text-tertiary font-code">${okN}/${totN} câu</span>`
                          : `<span class="text-[11px] font-code text-outline">${totN} câu</span>`))}
                  </div>
                  <div class="text-sm font-semibold dicta-topic-title font-serif leading-snug line-clamp-2 break-words">${esc(top.title)}</div>
                </div>
                <div class="flex flex-col gap-2 w-full mt-auto pt-1">
                  <div class="w-full h-1.5 rounded-full bg-surface-container overflow-hidden">
                    <div class="h-full rounded-full ${isComplete ? "bg-secondary" : "dicta-prog-fill"}" style="width:${pct}%"></div>
                  </div>
                  <div class="flex items-center justify-between text-xs">
                    <span class="text-outline font-code">${isComplete ? (okN > 0 ? `Đúng ${okN}/${totN} câu` : "Đã đánh dấu xong") : `${pct}% hoàn thành`}</span>
                    <span class="font-semibold ${isComplete ? "text-secondary" : "text-primary"}">${isComplete ? "Ôn lại →" : (active ? "Đang học →" : (okN > 0 ? "Tiếp tục →" : "Luyện ngay →"))}</span>
                  </div>
                </div>
              </button>
            `;
          }).join("")}
        </div>
      </div>
    `).join("");
  }

  setView(`
    <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-lg w-full">
      ${!inLesson ? `
        <!-- Unified Listening Hub Strip (3 listening modes without adding desktop nav tabs) -->
        <div class="flex items-center gap-2 flex-wrap" aria-label="Các chế độ luyện nghe">
          <span class="min-h-[44px] px-3.5 py-2 rounded-full bg-cinnabar-subtle border border-primary text-xs font-semibold text-primary inline-flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">edit_note</span>
            <span>Chép chính tả (${fmt(allTopics.length)} bài)</span>
          </span>
          <a href="#luyen-nghe/thanh-dieu" id="dictToToneLab" class="min-h-[44px] px-3.5 py-2 rounded-full bg-paper-card border border-border-subtle text-xs font-semibold text-on-surface-variant hover:border-primary/40 hover:text-on-surface no-underline inline-flex items-center gap-1.5 transition-colors">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">graphic_eq</span>
            <span>Thanh điệu &amp; Biện âm Đài Loan</span>
          </a>
          <a href="#luyen-nghe/nghe-hieu" id="dictToListeningComp" class="min-h-[44px] px-3.5 py-2 rounded-full bg-paper-card border border-border-subtle text-xs font-semibold text-on-surface-variant hover:border-primary/40 hover:text-on-surface no-underline inline-flex items-center gap-1.5 transition-colors">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">headphones</span>
            <span>Nghe hiểu TOCFL (15 bài)</span>
          </a>
        </div>

        <!-- Cohesive Panda Landing Banner -->
        <section class="home-band-card vocab-parent-banner tier-b !flex-col md:!flex-row md:items-center !justify-between !gap-4">
          <span class="home-band-watermark" aria-hidden="true" lang="zh-Hant">聽</span>
          <div class="flex items-start gap-3.5 min-w-0 relative z-10">
            <img src="img/home-dictation.jpg" alt="" width="56" height="56" loading="lazy" class="home-band-avatar shrink-0" onerror="this.onerror=null;this.src='img/icon-192.png'">
            <div class="min-w-0 flex flex-col gap-1">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="home-band-tier-pill">${fmt(allTopics.length)} bài nghe · ${fmt(totalSentencesAll)} câu</span>
                <button type="button" id="btnDictDoneBanner" class="home-band-status-pill min-h-[32px] py-1 px-2.5 ${d.statusFilter === 'done' ? 'bg-secondary text-white' : 'bg-jade-subtle text-secondary hover:bg-secondary hover:text-white'} transition-colors font-code cursor-pointer border border-secondary/20" aria-pressed="${d.statusFilter === 'done'}" title="Xem danh sách các bài đã hoàn thành">✓ Hoàn thành ${fmt(completedTopicsCount)}/${fmt(allTopics.length)} bài (${completedTopicsPct}%)</button>
                <span id="dictTodayGoalPill" class="home-band-status-pill border font-code ${dictTodayDone ? 'bg-jade-subtle text-secondary border-secondary/20' : 'bg-paper-base text-on-surface-variant border-border-subtle'}" title="Nhiệm vụ chép chính tả hàng ngày (có thể đổi ở Trang chủ hoặc Cài đặt)">${dictTodayDone ? `✓ Đạt mục tiêu ngày (${fmt(dictTodayNow)}/${fmt(dictTargetNow)})` : `Hôm nay: ${fmt(dictTodayNow)}/${fmt(dictTargetNow)} bài`}</span>
                <span class="home-band-status-pill bg-paper-base text-on-surface-variant border border-border-subtle font-code">Đúng ${fmt(totalDoneAll)}/${fmt(totalSentencesAll)} câu</span>
              </div>
              <h1 class="font-display text-2xl md:text-3xl text-on-surface font-semibold tracking-tight font-serif m-0 leading-tight">
                Chép chính tả <span class="text-outline font-normal text-xl" lang="zh-Hant">聽寫</span>
              </h1>
              <p class="font-body-sm text-xs sm:text-sm text-on-surface-variant m-0 leading-relaxed max-w-2xl">
                Luyện nghe giọng Nam/Nữ Đài Loan xen kẽ theo từng Band TOCFL, gõ bàn phím hoặc viết tay chữ Hán offline 100%.
              </p>
            </div>
          </div>
          <div class="flex items-center gap-2 flex-wrap shrink-0 relative z-10">
            <a href="#chinh-ta/${encodeURIComponent(resumeTarget.id)}" id="btn-resume-dictation" class="min-h-[42px] px-4 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 no-underline transition-colors max-w-full">
              <span class="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">play_arrow</span>
              <span class="truncate max-w-[200px] sm:max-w-[220px]">${curTopicCompleted && nextUnfinishedTopic ? 'Bài tiếp theo' : 'Tiếp tục'}: ${esc(resumeTarget.title)}</span>
              <span class="px-1.5 py-0.5 rounded bg-white/20 font-code text-[11px] shrink-0">${resumeSentNum}/${resumeTarget.sentences.length}</span>
            </a>
          </div>
        </section>
      ` : `
        <!-- Compact Lesson Top Bar -->
        <section class="dicta-tier-scope ${curMeta.tier} flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border-subtle">
          <div class="flex items-center gap-2 flex-wrap min-w-0">
            <a href="#chinh-ta" class="min-h-[40px] px-3 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs sm:text-sm font-semibold inline-flex items-center gap-1 no-underline whitespace-nowrap transition-colors">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_back</span>
              <span>Danh sách bài</span>
            </a>
            <span class="hidden sm:inline text-outline">/</span>
            <span class="hidden sm:inline-flex home-band-tier-pill">${esc(curTopic.band)}</span>
            <span id="dictTodayGoalPill" class="home-band-status-pill border font-code ${dictTodayDone ? 'bg-jade-subtle text-secondary border-secondary/20' : 'bg-paper-base text-on-surface-variant border-border-subtle'}" title="Nhiệm vụ chép chính tả hàng ngày">${dictTodayDone ? `✓ Đạt mục tiêu ngày (${fmt(dictTodayNow)}/${fmt(dictTargetNow)})` : `Hôm nay: ${fmt(dictTodayNow)}/${fmt(dictTargetNow)} bài`}</span>
            ${d.viewMode === 'dictation' ? `<span class="hidden md:inline text-xs text-on-surface-variant">Nhấn <kbd class="px-1.5 py-0.5 rounded bg-surface-container font-code text-xs font-bold text-primary">Shift</kbd> để nghe lại</span>` : ""}
          </div>
          <div class="grid grid-cols-3 sm:inline-flex items-center gap-1 bg-surface-container p-1 rounded-xl shrink-0">
            <button type="button" class="min-h-[40px] min-w-0 px-1.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all inline-flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap ${d.viewMode === 'dictation' ? 'bg-paper-card text-primary shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}" id="tab-mode-dictation" aria-pressed="${d.viewMode === 'dictation'}">
              <span class="material-symbols-outlined text-[15px] sm:text-[16px] shrink-0" aria-hidden="true">draw</span>
              <span>Luyện chép</span>
            </button>
            <button type="button" class="min-h-[40px] min-w-0 px-1.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all inline-flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap ${d.viewMode === 'shadowing' ? 'bg-paper-card text-secondary shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}" id="tab-mode-shadowing" aria-pressed="${d.viewMode === 'shadowing'}">
              <span class="material-symbols-outlined text-[15px] sm:text-[16px] shrink-0" aria-hidden="true">record_voice_over</span>
              <span>Shadowing</span>
            </button>
            <button type="button" class="min-h-[40px] min-w-0 px-1.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all inline-flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap ${d.viewMode === 'transcript' ? 'bg-paper-card text-primary shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}" id="tab-mode-transcript" aria-pressed="${d.viewMode === 'transcript'}">
              <span class="material-symbols-outlined text-[15px] sm:text-[16px] shrink-0" aria-hidden="true">segment</span>
              <span>Transcript</span>
            </button>
          </div>
        </section>
      `}

      <!-- Band & Topic Explorer (Always open on landing screen) -->
      <section id="section-topic-explorer" class="${inLesson ? 'hidden' : ''} bg-paper-card rounded-2xl border border-border-subtle shadow-sm">
        <div class="p-4 flex flex-col gap-3.5 border-b border-border-subtle">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span class="font-headline-md text-sm font-semibold text-on-surface flex items-center gap-2">
              <span class="material-symbols-outlined text-primary text-[18px]" aria-hidden="true">folder_open</span>
              <span>Chọn bài luyện nghe</span>
            </span>
            <div class="dict-search-box relative flex items-center w-full sm:w-72 px-3">
              <span class="material-symbols-outlined text-[18px] text-outline mr-1.5 shrink-0" aria-hidden="true">search</span>
              <input id="dictTopicSearch" type="search" value="${esc(d.searchQuery || "")}" placeholder="Tìm bài nghe, chủ đề, từ khóa..." class="w-full min-w-0 h-10 bg-transparent text-xs sm:text-sm text-on-surface placeholder:text-outline focus:outline-none" autocomplete="off">
            </div>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2.5">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-xs font-bold text-outline uppercase mr-0.5">Band:</span>
              <button type="button" class="${pillCls(d.bandFilter === 'all')}" data-dict-band="all">Tất cả (${allTopics.length})</button>
              ${availBands.map(b => `<button type="button" class="${pillCls(d.bandFilter === b)}" data-dict-band="${b}">Band ${b} (${allTopics.filter(t => topicBandOf(t) === b).length})</button>`).join("")}
            </div>
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-xs font-bold text-outline uppercase mr-0.5">Chủ đề:</span>
              ${[["all","Tất cả"],["dialogue","Hội thoại"],["story","Câu chuyện"],["tocfl","TOCFL"],["news","Tin tức"]].map(([k, lbl]) => `<button type="button" class="${pillCls(d.topicCategory === k)}" data-topic-cat="${k}">${lbl}</button>`).join("")}
            </div>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap pt-2 border-t border-border-subtle/60">
            <span class="text-xs font-bold text-outline uppercase mr-0.5">Trạng thái:</span>
            ${[
              ["all", `Tất cả (${scopedDictTopics.length})`],
              ["done", `✓ Đã hoàn thành (${scopedCompletedCount})`],
              ["todo", `Chưa xong (${Math.max(0, scopedDictTopics.length - scopedCompletedCount)})`]
            ].map(([st, lbl]) => `<button type="button" class="${d.statusFilter === st ? "min-h-[36px] inline-flex items-center px-3 py-1 rounded-lg bg-secondary text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap" : "min-h-[36px] inline-flex items-center px-3 py-1 rounded-lg bg-paper-card text-on-surface-variant hover:bg-paper-muted text-xs font-medium border border-border-subtle transition-colors whitespace-nowrap"}" data-dict-status="${st}" aria-pressed="${d.statusFilter === st}">${lbl}</button>`).join("")}
          </div>
        </div>
        <div class="p-4 flex flex-col gap-5" id="dictTopicGroupsHost">
          ${renderTopicGroupsHTML()}
        </div>
      </section>

      <!-- Workspace (8 + 4) -->
      <div class="${inLesson ? 'grid' : 'hidden'} grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
        <div class="lg:col-span-8 flex flex-col gap-space-md min-w-0">
          <!-- Main Dictation Card -->
          <div class="${d.viewMode === 'dictation' ? 'flex' : 'hidden'} dicta-lesson-card ${curMeta.tier} p-4 sm:p-space-lg flex-col gap-space-md" id="dictationCard">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border-subtle">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap text-xs">
                  <span class="home-band-tier-pill">${esc(curTopic.band)}</span>
                  <span class="home-band-status-pill bg-jade-subtle text-secondary">${esc(curTopic.categoryName || "Hội thoại")}</span>
                  <span id="dictLessonDonePill" class="${curTopicCompleted ? 'inline-flex' : 'hidden'} items-center gap-1 px-2 py-0.5 rounded-full ${curTopicDoneToday ? 'bg-jade-subtle text-secondary border-secondary/20' : 'bg-amber-subtle text-tertiary border-tertiary/30'} text-xs font-semibold border">${curTopicDoneToday ? '✓ Đã tính hôm nay' : (curTopicDoneDate ? `✓ Đã học · ${curTopicDoneDate}` : '✓ Đã học trước đó')}</span>
                </div>
                <h1 class="font-headline-md text-lg sm:text-xl font-bold text-on-surface font-serif mt-1.5 mb-0 leading-snug break-words">${esc(curTopic.title)}</h1>
              </div>
              <div class="flex items-center gap-2 shrink-0 flex-wrap">
                <button type="button" class="w-10 h-10 rounded-lg bg-surface-container hover:bg-surface-container-high flex items-center justify-center text-on-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors" id="btn-prev-sentence" title="Câu trước" aria-label="Câu trước"${isFirstSent ? " disabled" : ""}>
                  <span class="material-symbols-outlined text-[20px]" aria-hidden="true">chevron_left</span>
                </button>
                <span class="font-code text-sm font-bold text-primary min-w-[42px] text-center" id="current-sentence-idx">${d.sentenceIdx + 1}/${curTopic.sentences.length}</span>
                <button type="button" class="w-10 h-10 rounded-lg bg-surface-container hover:bg-surface-container-high flex items-center justify-center text-on-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors" id="btn-next-sentence" title="Câu kế tiếp" aria-label="Câu kế tiếp"${isLastSent ? " disabled" : ""}>
                  <span class="material-symbols-outlined text-[20px]" aria-hidden="true">chevron_right</span>
                </button>
                <span class="px-2.5 py-1.5 rounded-lg bg-jade-subtle text-secondary font-code text-xs font-bold border border-secondary/20" id="dictScoreBadge">
                  Đúng: <span id="dictOkCount">${okCountInTopic}</span>/<span id="dictTotalCount">${topicTotalCount()}</span>
                </span>
              </div>
            </div>

            <!-- Upgraded Audio Control Deck -->
            <div class="dicta-audio-bar p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div class="flex items-center gap-2 flex-wrap">
                <button type="button" class="w-12 h-12 rounded-full bg-primary-container hover:bg-primary text-on-primary flex items-center justify-center shadow-sm active:scale-95 transition-all shrink-0" id="btn-play-pause" title="Nghe lại câu hiện tại (Shift)" aria-label="Nghe câu hiện tại">
                  <span class="material-symbols-outlined text-[24px]" id="icon-play" aria-hidden="true" style="font-variation-settings: 'FILL' 1;">volume_up</span>
                </button>
                <button type="button" class="min-h-[40px] px-3 py-1.5 rounded-xl bg-paper-card hover:bg-surface-container text-on-surface text-xs font-semibold border border-border-subtle inline-flex items-center gap-1 whitespace-nowrap transition-colors" id="btn-play-full-topic" title="Nghe toàn bộ bài hội thoại">
                  <span class="material-symbols-outlined text-[17px] text-secondary" aria-hidden="true">playlist_play</span>
                  <span>Nghe toàn bài</span>
                </button>
                <button type="button" class="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-paper-card hover:bg-cinnabar-subtle text-on-surface-variant hover:text-primary text-xs font-semibold border border-border-subtle inline-flex items-center gap-1 whitespace-nowrap transition-colors" id="btn-stop-audio" title="Dừng âm thanh đang phát" aria-label="Dừng phát âm">
                  <span class="material-symbols-outlined text-[17px]" aria-hidden="true">stop_circle</span>
                  <span>Dừng</span>
                </button>
              </div>
              <div class="inline-flex items-center gap-1.5 text-xs text-on-surface-variant px-2.5 py-1 rounded-lg bg-paper-card border border-border-subtle">
                <span class="material-symbols-outlined text-[15px] text-secondary" aria-hidden="true">record_voice_over</span>
                <span>Người nói: <strong class="text-on-surface">${esc(curSent.speaker || "Bản xứ Đài Loan")}</strong></span>
              </div>
              <div class="flex items-center gap-1">
                ${[0.75, 1.0, 1.25].map(sp => `<button type="button" class="speed-toggle min-h-[36px] px-2.5 py-1 rounded-lg font-code text-xs transition-colors ${d.speed === sp ? 'bg-primary-container text-on-primary font-bold shadow-sm' : 'bg-paper-card text-on-surface-variant border border-border-subtle hover:bg-surface-container'}" data-speed="${sp}" aria-pressed="${d.speed === sp}">${sp}x</button>`).join("")}
              </div>
            </div>

            <!-- Input -->
            <div class="flex flex-col gap-1.5">
              <textarea class="dicta-textarea w-full p-3.5 text-xl md:text-2xl font-serif text-on-surface placeholder:text-outline focus:outline-none resize-none leading-relaxed" id="dictation-input" placeholder="Gõ hoặc viết tay chữ Hán Phồn thể bạn nghe được..." rows="3"></textarea>
              <div class="flex items-center justify-between flex-wrap gap-2 text-xs text-on-surface-variant">
                <span>${curTopic.vocab && curTopic.vocab[0] ? `Gợi ý từ khóa: <strong class="text-tertiary font-serif">${esc(curTopic.vocab[0].w)}</strong> (${esc(curTopic.vocab[0].vn)})` : ''}</span>
                <span class="font-code" id="char-counter">0 ký tự</span>
              </div>
            </div>

            <!-- Action Row + Handwriting Pad Toggle -->
            <div class="flex flex-wrap items-center justify-between gap-2.5">
              <div class="flex items-center gap-2 flex-wrap">
                <button type="button" class="min-h-[42px] px-4 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition-colors" id="btn-check-answer">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">check_circle</span>
                  <span>Kiểm tra</span>
                </button>
                <button type="button" class="min-h-[42px] px-3.5 py-2 rounded-xl bg-paper-muted hover:bg-surface-container-high text-on-surface border border-border-subtle text-xs font-semibold inline-flex items-center gap-1.5 transition-colors" id="btn-toggle-dict-hw" aria-expanded="false" aria-controls="dictation-hw-drawer">
                  <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">draw</span>
                  <span>Viết tay 手寫</span>
                </button>
                <button type="button" class="min-h-[42px] px-3 py-2 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface-variant text-xs font-medium border border-border-subtle transition-colors" id="btn-skip-sentence">
                  Xem đáp án
                </button>
                <button type="button" class="w-10 h-10 rounded-xl text-outline hover:text-on-surface hover:bg-surface-container-low flex items-center justify-center border border-border-subtle transition-colors" id="btn-clear-input" title="Xóa ô nhập" aria-label="Xóa ô nhập">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">refresh</span>
                </button>
              </div>
              <label class="min-h-[36px] inline-flex items-center gap-1.5 cursor-pointer text-xs text-on-surface-variant">
                <input ${d.showDetails ? 'checked' : ''} class="w-4 h-4 rounded accent-primary" id="chk-auto-show" type="checkbox"/>
                <span>Hiện Pinyin &amp; dịch</span>
              </label>
            </div>

            <!-- Collapsible Offline Handwriting Pad (gugray/HanziLookupJS) -->
            <div id="dictation-hw-drawer" hidden></div>

            <!-- Feedback Panel -->
            <div class="hidden flex-col gap-3 bg-paper-base rounded-xl p-3.5 border border-border-subtle" id="feedback-panel" role="status">
              <div class="hidden flex-col gap-2.5" id="state-correct">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <span class="text-sm font-bold text-secondary flex items-center gap-1.5">
                    <span class="material-symbols-outlined text-[20px]" aria-hidden="true">check_circle</span> Chính xác! (正確)
                  </span>
                  <div class="flex items-center gap-1.5">
                    <button type="button" class="min-h-[36px] px-3 py-1 rounded-lg bg-paper-card hover:bg-surface-container text-on-surface text-xs font-semibold border border-border-subtle transition-colors" id="btn-save-current-sentence">+ Sổ từ</button>
                    <button type="button" class="min-h-[36px] px-3.5 py-1 rounded-lg bg-secondary hover:bg-secondary/90 text-white text-xs font-semibold transition-colors" id="btn-next-action">${isLastSent ? "✓ Hoàn thành bài" : "Câu tiếp →"}</button>
                  </div>
                </div>
                <div class="dict-detail-box grid grid-cols-1 md:grid-cols-2 gap-2 text-xs ${d.showDetails ? '' : 'hidden'}">
                  <div class="bg-paper-card p-2.5 rounded-lg border border-border-subtle min-w-0 break-words"><span class="text-outline block mb-0.5">Pinyin</span><span class="font-code text-primary">${esc(curSent.py)}</span></div>
                  <div class="bg-paper-card p-2.5 rounded-lg border border-border-subtle min-w-0 break-words"><span class="text-outline block mb-0.5">Dịch nghĩa</span><span class="text-on-surface font-medium">${esc(curSent.vn)}</span></div>
                </div>
              </div>

              <div class="hidden flex-col gap-2.5" id="state-incorrect">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <span class="text-sm font-bold text-primary flex items-center gap-1.5">
                    <span class="material-symbols-outlined text-[20px]" aria-hidden="true">info</span> Đáp án &amp; đối chiếu (chữ đỏ chưa khớp)
                  </span>
                  <button type="button" class="min-h-[36px] px-3.5 py-1 rounded-lg bg-primary-container hover:bg-primary text-white text-xs font-semibold transition-colors" id="btn-next-action-inc">${isLastSent ? "✓ Hoàn thành bài" : "Câu tiếp →"}</button>
                </div>
                <div class="hidden p-2.5 rounded-lg bg-amber-subtle border border-tertiary/30 text-xs text-tertiary font-medium" id="dictSimplifiedTip"></div>
                <div class="p-3 bg-paper-card rounded-lg border border-border-subtle font-serif text-xl md:text-2xl leading-relaxed break-words" id="diffComparison" lang="zh-Hant"></div>
                <div class="dict-detail-box grid grid-cols-1 md:grid-cols-2 gap-2 text-xs ${d.showDetails ? '' : 'hidden'}">
                  <div class="bg-paper-card p-2.5 rounded-lg border border-border-subtle min-w-0 break-words"><span class="text-outline block mb-0.5">Pinyin chuẩn</span><span class="font-code text-primary">${esc(curSent.py)}</span></div>
                  <div class="bg-paper-card p-2.5 rounded-lg border border-border-subtle min-w-0 break-words"><span class="text-outline block mb-0.5">Dịch nghĩa</span><span class="text-on-surface font-medium">${esc(curSent.vn)}</span></div>
                </div>
              </div>
            </div>
          </div>

          <!-- B3: Shadowing Studio Container (Listen -> Repeat -> Self-Record & Compare) -->
          <div class="${d.viewMode === 'shadowing' ? 'flex' : 'hidden'} dicta-lesson-card ${curMeta.tier} p-4 sm:p-space-lg flex-col gap-space-md" id="shadowing-container">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border-subtle">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap text-xs">
                  <span class="home-band-tier-pill">${esc(curTopic.band)}</span>
                  <span class="home-band-status-pill bg-jade-subtle text-secondary border border-secondary/20">Luyện nói Shadowing</span>
                </div>
                <h2 class="font-headline-md text-lg sm:text-xl font-bold text-on-surface font-serif mt-1.5 mb-0 leading-snug break-words">${esc(curTopic.title)}</h2>
              </div>
              <div class="flex items-center gap-2 shrink-0 flex-wrap">
                <button type="button" class="w-10 h-10 rounded-lg bg-surface-container hover:bg-surface-container-high flex items-center justify-center text-on-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors" id="btn-shadow-prev" title="Câu trước" aria-label="Câu trước"${isFirstSent ? " disabled" : ""}>
                  <span class="material-symbols-outlined text-[20px]" aria-hidden="true">chevron_left</span>
                </button>
                <span class="font-code text-sm font-bold text-secondary min-w-[42px] text-center">${d.sentenceIdx + 1}/${curTopic.sentences.length}</span>
                <button type="button" class="w-10 h-10 rounded-lg bg-surface-container hover:bg-surface-container-high flex items-center justify-center text-on-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors" id="btn-shadow-next" title="Câu kế tiếp" aria-label="Câu kế tiếp"${isLastSent ? " disabled" : ""}>
                  <span class="material-symbols-outlined text-[20px]" aria-hidden="true">chevron_right</span>
                </button>
                <span id="shadowDoneBadge" class="px-2.5 py-1.5 rounded-lg bg-jade-subtle text-secondary font-code text-xs font-bold border border-secondary/20">Đã nhại: ${shadowDoneCount}/${curTopic.sentences.length}</span>
              </div>
            </div>

            <!-- Sentence Prompt Card -->
            <div class="p-4 sm:p-5 rounded-2xl bg-paper-base border border-border-subtle flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <div class="inline-flex items-center gap-1.5 text-xs text-on-surface-variant px-2.5 py-1 rounded-lg bg-paper-card border border-border-subtle">
                  <span class="material-symbols-outlined text-[15px] text-secondary" aria-hidden="true">record_voice_over</span>
                  <span>Người nói: <strong class="text-on-surface">${esc(curSent.speaker || "Bản xứ Đài Loan")}</strong></span>
                </div>
                <div class="flex items-center gap-1">
                  ${[0.75, 1.0, 1.25].map(sp => `<button type="button" class="shadow-speed-toggle min-h-[40px] px-2.5 py-1 rounded-lg font-code text-xs transition-colors ${d.speed === sp ? 'bg-secondary text-white font-bold shadow-sm' : 'bg-paper-card text-on-surface-variant border border-border-subtle hover:bg-surface-container'}" data-shadow-speed="${sp}" aria-pressed="${d.speed === sp}">${sp}x</button>`).join("")}
                </div>
              </div>
              <div class="font-serif text-2xl sm:text-3xl font-bold text-on-surface leading-relaxed break-words" lang="zh-Hant">${esc(curSent.zh)}</div>
              <div id="shadowPyText" class="font-code text-sm text-primary break-words ${d.shadowShowPy ? '' : 'hidden'}">${esc(curSent.py)}</div>
              <div id="shadowVnText" class="text-sm text-on-surface-variant break-words ${d.shadowShowVn ? '' : 'hidden'}">${esc(curSent.vn)}</div>

              <!-- Live Phase Status + Countdown Bar -->
              <div class="pt-2 border-t border-border-subtle/70 flex flex-col gap-1.5">
                <div class="flex items-center justify-between gap-2 text-xs">
                  <span id="shadowStatusText" class="font-semibold text-secondary" role="status">Sẵn sàng — bấm "Nghe &amp; Nhại lặp" để nghe mẫu rồi đọc nhại theo ngay sau đó</span>
                  <span id="shadowCountdownLabel" class="font-code text-on-surface-variant shrink-0"></span>
                </div>
                <div class="w-full h-1.5 rounded-full bg-surface-container overflow-hidden">
                  <div id="shadowCountdownBar" class="h-full rounded-full bg-secondary transition-all duration-150" style="width:0%"></div>
                </div>
              </div>
            </div>

            <!-- Primary Listen & Shadow Controls -->
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" id="btn-shadow-loop" aria-pressed="false" class="min-h-[42px] px-4 py-2 rounded-xl bg-secondary hover:bg-secondary/90 text-white text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition-colors">
                <span class="material-symbols-outlined text-[18px]" id="icon-shadow-loop" aria-hidden="true">repeat</span>
                <span id="label-shadow-loop">Nghe &amp; Nhại lặp</span>
              </button>
              <button type="button" id="btn-shadow-play" class="min-h-[42px] px-3.5 py-2 rounded-xl bg-paper-card hover:bg-surface-container text-on-surface border border-border-subtle text-xs font-semibold inline-flex items-center gap-1.5 transition-colors">
                <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">volume_up</span>
                <span>Nghe mẫu 1 lần</span>
              </button>
              <button type="button" id="btn-shadow-stop" class="min-h-[42px] px-3 py-2 rounded-xl bg-paper-card hover:bg-cinnabar-subtle text-on-surface-variant hover:text-primary border border-border-subtle text-xs font-semibold inline-flex items-center gap-1 transition-colors">
                <span class="material-symbols-outlined text-[17px]" aria-hidden="true">stop_circle</span>
                <span>Dừng</span>
              </button>
            </div>

            <!-- Self-Recording & Native Comparison Bar -->
            <div class="p-3.5 rounded-xl bg-surface-container-low border border-border-subtle flex flex-col gap-2.5">
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <span class="text-xs font-bold text-on-surface flex items-center gap-1.5">
                  <span class="material-symbols-outlined text-[17px] text-primary" aria-hidden="true">mic</span>
                  <span>Tự ghi âm &amp; so sánh phát âm (100% riêng tư trên máy)</span>
                </span>
                <span id="shadowRecHint" class="text-[11px] text-outline">${hasShadowRec ? "Đã có bản ghi âm câu này" : "Chưa ghi âm câu này"}</span>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" id="btn-shadow-record" aria-pressed="false" class="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-cinnabar-subtle hover:bg-primary-container text-primary hover:text-on-primary border border-primary/20 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors">
                  <span class="material-symbols-outlined text-[18px]" id="icon-shadow-record" aria-hidden="true">mic</span>
                  <span id="label-shadow-record">Ghi âm giọng bạn</span>
                </button>
                <button type="button" id="btn-shadow-playback" ${hasShadowRec ? "" : "disabled"} class="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-paper-card enabled:hover:bg-jade-subtle text-on-surface enabled:hover:text-secondary border border-border-subtle text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-45 disabled:cursor-not-allowed">
                  <span class="material-symbols-outlined text-[18px] text-secondary" aria-hidden="true">play_arrow</span>
                  <span>Nghe lại giọng mình</span>
                </button>
                <button type="button" id="btn-shadow-compare" ${hasShadowRec ? "" : "disabled"} class="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-amber-subtle enabled:hover:bg-tertiary text-tertiary enabled:hover:text-white border border-tertiary/30 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-45 disabled:cursor-not-allowed">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">compare_arrows</span>
                  <span>So sánh (Mẫu → Bạn)</span>
                </button>
              </div>
            </div>

            <!-- Footer Display Toggles + Mark Shadowed -->
            <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border-subtle">
              <div class="flex items-center gap-4 flex-wrap">
                <label class="min-h-[40px] inline-flex items-center gap-1.5 cursor-pointer text-xs text-on-surface-variant">
                  <input ${d.shadowShowPy ? 'checked' : ''} class="w-4 h-4 rounded accent-secondary" id="chk-shadow-py" type="checkbox"/>
                  <span>Hiện Pinyin</span>
                </label>
                <label class="min-h-[40px] inline-flex items-center gap-1.5 cursor-pointer text-xs text-on-surface-variant">
                  <input ${d.shadowShowVn ? 'checked' : ''} class="w-4 h-4 rounded accent-secondary" id="chk-shadow-vn" type="checkbox"/>
                  <span>Hiện dịch</span>
                </label>
              </div>
              <button type="button" id="btn-shadow-next-done" class="min-h-[42px] px-4 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition-colors">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">check_circle</span>
                <span>${isLastSent ? "✓ Hoàn thành bài Shadowing" : "Đã nhại xong → Câu tiếp"}</span>
              </button>
            </div>
          </div>

          <!-- Transcript Container -->
          <div class="${d.viewMode === 'transcript' ? 'flex' : 'hidden'} dicta-lesson-card ${curMeta.tier} flex-col gap-3 p-4 sm:p-space-lg" id="transcript-container">
            <div class="flex items-center justify-between gap-2 border-b border-border-subtle pb-2.5 flex-wrap">
              <h2 class="font-headline-md text-base sm:text-lg text-on-surface font-bold font-serif m-0">Toàn bộ Transcript · ${esc(curTopic.title)}</h2>
              <div class="flex items-center gap-2 flex-wrap">
                <span class="home-band-tier-pill font-code">${curTopic.sentences.length} câu</span>
                <button type="button" id="btn-transcript-complete" aria-pressed="${curTopicDoneToday}" class="min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${curTopicDoneToday ? 'bg-secondary text-white hover:bg-secondary/90' : 'bg-jade-subtle text-secondary hover:bg-secondary hover:text-white border border-secondary/30'}">
                  <span class="material-symbols-outlined text-[15px]" aria-hidden="true">${curTopicDoneToday ? 'check_circle' : 'task_alt'}</span>
                  <span id="btn-transcript-complete-label">${curTopicDoneToday ? 'Đã tính hôm nay' : (curTopicCompleted ? 'Ghi nhận hôm nay' : 'Hoàn thành bài')}</span>
                </button>
              </div>
            </div>
            <div class="flex flex-col gap-2 max-h-[560px] overflow-y-auto pr-1 custom-scrollbar">
              ${curTopic.sentences.map((s, idx) => {
                const st = topicDone[idx];
                const isCur = idx === d.sentenceIdx;
                return `
                  <div class="p-3 rounded-xl border transition-all text-xs flex items-start justify-between gap-3 cursor-pointer ${isCur ? 'border-primary bg-cinnabar-subtle' : 'border-border-subtle bg-paper-base hover:bg-surface-container-low'}" data-jump-sentence="${idx}" role="button" tabindex="0">
                    <div class="flex items-start gap-2.5 min-w-0 flex-1">
                      <span class="w-7 h-7 rounded-full flex items-center justify-center font-code text-xs font-bold shrink-0 ${isCur ? 'bg-primary-container text-white' : (st === 'ok' ? 'bg-jade-subtle text-secondary' : (st ? 'bg-amber-subtle text-tertiary' : 'bg-surface-container text-on-surface-variant'))}">${st === 'ok' && !isCur ? '✓' : idx + 1}</span>
                      <div class="flex flex-col gap-0.5 min-w-0">
                        <span class="font-serif text-sm font-semibold text-on-surface break-words" lang="zh-Hant">${s.speaker ? `<strong class="text-secondary font-sans text-xs">[${esc(s.speaker)}]</strong> ` : ''}${esc(s.zh)}</span>
                        <span class="font-code text-outline text-xs break-words">${esc(s.py)}</span>
                        <span class="text-on-surface-variant text-xs break-words">${esc(s.vn)}</span>
                      </div>
                    </div>
                    <button type="button" class="w-9 h-9 rounded-full bg-paper-card hover:bg-primary-container hover:text-white flex items-center justify-center text-on-surface-variant border border-border-subtle shrink-0 transition-colors" data-play-sent-idx="${idx}" title="Nghe câu này" aria-label="Nghe câu ${idx + 1}">
                      <span class="material-symbols-outlined text-[18px]" aria-hidden="true">play_arrow</span>
                    </button>
                  </div>
                `;
              }).join("")}
            </div>
          </div>

          <!-- Lesson Completion Banner (sibling of both Dictation & Transcript cards so visible in either mode) -->
          <div class="hidden flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-jade-subtle border border-secondary/30 text-xs shadow-sm" id="dictCompletionBanner" role="status">
            <div class="flex items-start gap-2 min-w-0">
              <span class="material-symbols-outlined text-secondary text-[20px] shrink-0 mt-0.5" aria-hidden="true">verified</span>
              <div class="min-w-0">
                <div class="font-bold text-secondary" id="dictCompletionBannerTitle">✓ Đã tính vào nhiệm vụ chép chính tả hôm nay!</div>
                <div class="text-on-surface-variant mt-0.5" id="dictCompletionBannerSub">Hôm nay: ${fmt(dictTodayNow)}/${fmt(dictTargetNow)} bài</div>
              </div>
            </div>
            <div class="flex items-center gap-2 flex-wrap shrink-0">
              ${nextUnfinishedTopic ? `<a href="#chinh-ta/${encodeURIComponent(nextUnfinishedTopic.id)}" class="min-h-[36px] px-3 py-1.5 rounded-lg bg-secondary hover:bg-secondary/90 text-white font-semibold no-underline inline-flex items-center gap-1 transition-colors"><span>Bài tiếp theo →</span></a>` : ''}
              <a href="#trang-chu" class="min-h-[36px] px-3 py-1.5 rounded-lg bg-paper-card hover:bg-surface-container text-on-surface border border-border-subtle font-semibold no-underline inline-flex items-center gap-1 transition-colors"><span>Trang chủ</span></a>
            </div>
          </div>
        </div>

        <!-- Sticky Sidebar -->
        <aside class="lg:col-span-4 lg:sticky lg:top-24 flex flex-col gap-space-md min-w-0">
          <div class="bg-paper-card p-4 sm:p-space-md rounded-2xl shadow-sm border border-border-subtle flex flex-col gap-3">
            <div class="flex items-center justify-between pb-2 border-b border-border-subtle">
              <h3 class="font-label-md text-xs font-bold text-on-surface uppercase m-0" id="dictSidebarProg">Tiến độ bài (${okCountInTopic}/${curTopic.sentences.length})</h3>
              <span class="text-xs font-code text-primary font-bold" id="dictSidebarPct">${topicPct}%</span>
            </div>
            <div class="w-full h-2 rounded-full bg-surface-container overflow-hidden">
              <div class="h-full rounded-full bg-secondary transition-all duration-300" id="dictSidebarBar" style="width:${topicPct}%"></div>
            </div>
            <div class="grid grid-cols-5 gap-1.5" id="dictSidebarGrid">
              ${curTopic.sentences.map((_, idx) => {
                const status = topicDone[idx];
                const isCurrent = idx === d.sentenceIdx;
                let cls = "bg-surface-container-low hover:bg-surface-container text-on-surface-variant border border-transparent";
                if (isCurrent) cls = "bg-primary-container text-white font-bold shadow-sm border border-primary";
                else if (status === "ok") cls = "bg-jade-subtle text-secondary font-bold border border-secondary/30";
                else if (status === "skip" || status === "miss") cls = "bg-amber-subtle text-tertiary font-bold border border-tertiary/30";
                return `<button type="button" class="h-9 rounded-lg ${cls} font-code text-xs flex items-center justify-center transition-all" data-jump-sentence="${idx}" data-grid-idx="${idx}" title="Câu ${idx + 1}">${status === "ok" && !isCurrent ? '✓' : idx + 1}</button>`;
              }).join("")}
            </div>
            <div class="flex items-center justify-between gap-2 pt-2 border-t border-border-subtle/60 text-[11px] text-outline flex-wrap">
              <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-jade-subtle border border-secondary/40 inline-block"></span>Đúng</span>
              <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-amber-subtle border border-tertiary/40 inline-block"></span>Xem/Sai</span>
              <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-primary-container inline-block"></span>Đang làm</span>
            </div>
            <div class="pt-2.5 border-t border-border-subtle flex flex-col gap-2">
              <button type="button" id="btn-toggle-dict-complete" aria-pressed="${curTopicDoneToday}" title="${curTopicDoneToday ? (curTopicAllOk ? 'Bài này đã được tính vào nhiệm vụ hôm nay' : 'Bấm để bỏ đánh dấu hoàn thành') : (curTopicCompleted ? 'Bài đã học trước đó — bấm để ghi nhận ôn lại hôm nay' : 'Đánh dấu đã hoàn thành bài nghe này cho hôm nay')}" class="min-h-[40px] w-full px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${curTopicDoneToday ? 'bg-secondary text-white hover:bg-secondary/90 shadow-sm' : (curTopicCompleted ? 'bg-jade-subtle hover:bg-secondary text-secondary hover:text-white border border-secondary/30' : 'bg-paper-base hover:bg-jade-subtle text-on-surface hover:text-secondary border border-border-subtle')}">
                <span class="material-symbols-outlined text-[17px]" aria-hidden="true">${curTopicDoneToday ? 'check_circle' : 'task_alt'}</span>
                <span id="btn-toggle-dict-complete-label">${curTopicDoneToday ? (curTopicAllOk ? `Đã tính hôm nay (${curTopic.sentences.length}/${curTopic.sentences.length} câu)` : 'Đã tính nhiệm vụ hôm nay') : (curTopicCompleted ? 'Ghi nhận hoàn thành hôm nay' : 'Đánh dấu hoàn thành bài')}</span>
              </button>
              <button type="button" id="btn-unmark-dict-complete" class="${curTopicCompleted && !curTopicDoneToday && !curTopicAllOk ? 'inline-flex' : 'hidden'} min-h-[36px] w-full px-3 py-1 rounded-lg text-[11px] font-medium text-on-surface-variant hover:text-primary hover:bg-cinnabar-subtle items-center justify-center gap-1 transition-colors">
                <span>Bỏ đánh dấu đã học${curTopicDoneDate ? ` (${curTopicDoneDate})` : ''}</span>
              </button>
              ${nextUnfinishedTopic ? `
                <a href="#chinh-ta/${encodeURIComponent(nextUnfinishedTopic.id)}" id="btn-next-unfinished-topic" class="${curTopicCompleted ? 'inline-flex' : 'hidden'} min-h-[38px] w-full px-3 py-1.5 rounded-xl bg-jade-subtle hover:bg-secondary hover:text-white text-secondary text-xs font-semibold items-center justify-between gap-2 no-underline border border-secondary/20 transition-colors">
                  <span class="truncate">Bài chưa học: ${esc(nextUnfinishedTopic.title)}</span>
                  <span class="shrink-0">→</span>
                </a>
              ` : ''}
            </div>
          </div>

          ${hasVocab ? `
          <div class="bg-paper-card p-4 sm:p-space-md rounded-2xl shadow-sm border border-border-subtle flex flex-col gap-2.5">
            <div class="flex items-center justify-between pb-2 border-b border-border-subtle">
              <h3 class="font-label-md text-xs font-bold text-on-surface uppercase m-0 flex items-center gap-1.5">
                <span class="w-1.5 h-3.5 rounded-full bg-primary-container inline-block"></span>
                Từ vựng trọng tâm (${curTopic.vocab.length})
              </h3>
              <button type="button" class="min-h-[36px] px-2.5 py-1 rounded-lg bg-cinnabar-subtle text-primary hover:bg-primary-container hover:text-on-primary text-xs font-semibold transition-colors" id="btn-save-all-vocab">Lưu tất cả</button>
            </div>
            <div class="flex flex-col gap-2">
              ${curTopic.vocab.map((v) => `
                <div class="p-2.5 rounded-xl bg-paper-base border border-border-subtle flex items-center justify-between gap-2 min-w-0">
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <a href="#tu/${encodeURIComponent(v.w)}" class="font-serif text-sm font-bold text-on-surface hover:text-primary no-underline" lang="zh-Hant">${esc(v.w)}</a>
                      <span class="font-code text-xs text-primary">${esc(v.py)}</span>
                    </div>
                    <span class="text-xs text-on-surface-variant block truncate">${esc(v.vn)}</span>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" class="w-9 h-9 rounded-full bg-paper-card text-on-surface-variant hover:text-primary hover:bg-cinnabar-subtle flex items-center justify-center border border-border-subtle transition-colors" data-say-vocab="${esc(v.w)}" title="Phát âm" aria-label="Phát âm ${esc(v.w)}">
                      <span class="material-symbols-outlined text-[17px]" aria-hidden="true">volume_up</span>
                    </button>
                    <button type="button" class="w-9 h-9 rounded-full bg-paper-card text-on-surface-variant hover:text-secondary hover:bg-jade-subtle flex items-center justify-center border border-border-subtle transition-colors" data-save-vocab="${esc(v.w)}" data-vocab-py="${esc(v.py)}" data-vocab-vn="${esc(v.vn)}" data-vocab-band="${esc(v.band || curTopic.band || curBandKey || 'B1')}" title="Lưu vào sổ từ" aria-label="Lưu ${esc(v.w)} vào sổ từ">
                      <span class="material-symbols-outlined text-[17px]" aria-hidden="true">bookmark_add</span>
                    </button>
                  </div>
                </div>
              `).join("")}
            </div>
          </div>` : ""}
        </aside>
      </div>
    </div>
  `);

  const txtInput = $("#dictation-input");
  const charCounter = $("#char-counter");
  const btnPlayPause = $("#btn-play-pause");
  const btnPlayFull = $("#btn-play-full-topic");
  const btnStopAudio = $("#btn-stop-audio");

  function speakerRole(s) {
    if (/林經理|小姐|女|房東|顧客|同學/.test(s.speaker || "")) return "female";
    if (/傑克|小陳|男|先生|記者|經理/.test(s.speaker || "")) return "male";
    return "narrator";
  }

  function stopDictationAudio() {
    window.stopShadowingSession({ keepBlob: true });
  }

  function playSentenceAudio(sent) {
    if (!sent || !sent.zh) return;
    playDialogueAudio([{ speaker: speakerRole(sent), text: sent.zh }], d.speed || 1.0);
    if (btnPlayPause && btnPlayPause.classList) {
      btnPlayPause.classList.add("ring-4", "ring-primary/40");
      setTimeout(() => btnPlayPause.classList.remove("ring-4", "ring-primary/40"), 250);
    }
  }

  function playCurrentAudio() {
    playSentenceAudio(curSent);
  }

  function playFullDialogueAudio() {
    if (!curTopic || !curTopic.sentences || !curTopic.sentences.length) return;
    const allSegs = curTopic.sentences.map(s => ({ speaker: speakerRole(s), text: s.zh }));
    playDialogueAudio(allSegs, d.speed || 1.0);
  }

  // Only auto-play when entering a new sentence/topic (not on filter/explorer toggle)
  const curPlayKey = `${curTopic.id}:${d.sentenceIdx}`;
  if (inLesson && d.viewMode === "dictation" && d._lastPlayedKey !== curPlayKey) {
    d._lastPlayedKey = curPlayKey;
    playCurrentAudio();
  }

  if (btnPlayFull) btnPlayFull.onclick = playFullDialogueAudio;
  if (btnPlayPause) btnPlayPause.onclick = playCurrentAudio;
  if (btnStopAudio) btnStopAudio.onclick = stopDictationAudio;

  if (txtInput && charCounter) {
    txtInput.oninput = () => { charCounter.textContent = `${txtInput.value.length} ký tự`; };
  }

  const chkShow = $("#chk-auto-show");
  if (chkShow) {
    chkShow.onchange = () => {
      d.showDetails = !!chkShow.checked;
      document.querySelectorAll(".dict-detail-box").forEach(el => el.classList.toggle("hidden", !d.showDetails));
    };
  }

  const speedBtnCls = (isActive) => isActive
    ? "speed-toggle min-h-[36px] px-2.5 py-1 rounded-lg font-code text-xs transition-colors bg-primary-container text-on-primary font-bold shadow-sm"
    : "speed-toggle min-h-[36px] px-2.5 py-1 rounded-lg font-code text-xs transition-colors bg-paper-card text-on-surface-variant border border-border-subtle hover:bg-surface-container";

  document.querySelectorAll(".speed-toggle").forEach((btn) => {
    btn.onclick = () => {
      d.speed = Number(btn.dataset.speed || 1.0);
      document.querySelectorAll(".speed-toggle").forEach(b => {
        const on = Number(b.dataset.speed || 1.0) === d.speed;
        b.className = speedBtnCls(on);
        b.setAttribute("aria-pressed", String(on));
      });
      playCurrentAudio();
    };
  });

  const markTopicCompleted = (topicId) => {
    const s = getDictSaved();
    s.completed[topicId] = Math.max(Date.now(), (Number(s.completedRemoved[topicId]) || 0) + 1);
    delete s.completedRemoved[topicId];
  };
  const unmarkTopicCompleted = (topicId) => {
    const s = getDictSaved();
    s.completedRemoved[topicId] = Math.max(Date.now(), (Number(s.completed[topicId]) || 0) + 1);
    delete s.completed[topicId];
  };

  const syncDictCompletionUI = (showBanner = false) => {
    const s = getDictSaved();
    const doneNow = isTopicCompleted(curTopic);
    const doneTodayNow = isTopicDoneToday(curTopic);
    const allOkNow = curTopic.sentences.length > 0 && topicOkCount() >= curTopic.sentences.length;
    const doneDate = formatShortDate(s.completed[curTopic.id]);
    const todayCnt = countCompletedToday(s.completed, Date.now(), validDictIds);
    const tgt = dailyDictTarget();
    const todayOk = todayCnt >= tgt;

    const btnDone = $("#btn-toggle-dict-complete");
    if (btnDone) {
      btnDone.setAttribute("aria-pressed", String(doneTodayNow));
      btnDone.title = doneTodayNow
        ? (allOkNow ? "Bài này đã được tính vào nhiệm vụ hôm nay" : "Bấm để bỏ đánh dấu hoàn thành")
        : (doneNow ? "Bài đã học trước đó — bấm để ghi nhận ôn lại hôm nay" : "Đánh dấu đã hoàn thành bài nghe này cho hôm nay");
      btnDone.className = `min-h-[40px] w-full px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${doneTodayNow ? "bg-secondary text-white hover:bg-secondary/90 shadow-sm" : (doneNow ? "bg-jade-subtle hover:bg-secondary text-secondary hover:text-white border border-secondary/30" : "bg-paper-base hover:bg-jade-subtle text-on-surface hover:text-secondary border border-border-subtle")}`;
      const iconEl = btnDone.querySelector(".material-symbols-outlined");
      if (iconEl) iconEl.textContent = doneTodayNow ? "check_circle" : "task_alt";
      const lblEl = $("#btn-toggle-dict-complete-label");
      if (lblEl) {
        lblEl.textContent = doneTodayNow
          ? (allOkNow ? `Đã tính hôm nay (${curTopic.sentences.length}/${curTopic.sentences.length} câu)` : "Đã tính nhiệm vụ hôm nay")
          : (doneNow ? "Ghi nhận hoàn thành hôm nay" : "Đánh dấu hoàn thành bài");
      }
    }
    const btnUnmark = $("#btn-unmark-dict-complete");
    if (btnUnmark) {
      const showUnmark = doneNow && !doneTodayNow && !allOkNow;
      btnUnmark.classList.toggle("hidden", !showUnmark);
      btnUnmark.classList.toggle("inline-flex", showUnmark);
    }
    const btnTr = $("#btn-transcript-complete");
    if (btnTr) {
      btnTr.setAttribute("aria-pressed", String(doneTodayNow));
      btnTr.className = `min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${doneTodayNow ? "bg-secondary text-white hover:bg-secondary/90" : "bg-jade-subtle text-secondary hover:bg-secondary hover:text-white border border-secondary/30"}`;
      const trIcon = btnTr.querySelector(".material-symbols-outlined");
      if (trIcon) trIcon.textContent = doneTodayNow ? "check_circle" : "task_alt";
      const trLbl = $("#btn-transcript-complete-label");
      if (trLbl) trLbl.textContent = doneTodayNow ? "Đã tính hôm nay" : (doneNow ? "Ghi nhận hôm nay" : "Hoàn thành bài");
    }
    const pill = $("#dictLessonDonePill");
    if (pill) {
      pill.classList.toggle("hidden", !doneNow);
      pill.classList.toggle("inline-flex", doneNow);
      pill.className = `${doneNow ? "inline-flex" : "hidden"} items-center gap-1 px-2 py-0.5 rounded-full ${doneTodayNow ? "bg-jade-subtle text-secondary border-secondary/20" : "bg-amber-subtle text-tertiary border-tertiary/30"} text-xs font-semibold border`;
      pill.textContent = doneTodayNow ? "✓ Đã tính hôm nay" : (doneDate ? `✓ Đã học · ${doneDate}` : "✓ Đã học trước đó");
    }
    const nextLink = $("#btn-next-unfinished-topic");
    if (nextLink) {
      nextLink.classList.toggle("hidden", !doneNow);
      nextLink.classList.toggle("inline-flex", doneNow);
    }
    const todayPill = $("#dictTodayGoalPill");
    if (todayPill) {
      todayPill.className = `home-band-status-pill border font-code ${todayOk ? "bg-jade-subtle text-secondary border-secondary/20" : "bg-paper-base text-on-surface-variant border-border-subtle"}`;
      todayPill.textContent = todayOk
        ? `✓ Đạt mục tiêu ngày (${fmt(todayCnt)}/${fmt(tgt)})`
        : `Hôm nay: ${fmt(todayCnt)}/${fmt(tgt)} bài`;
    }
    const banner = $("#dictCompletionBanner");
    if (banner) {
      if (showBanner && doneTodayNow) {
        banner.classList.remove("hidden");
        banner.classList.add("flex");
      } else if (!doneTodayNow) {
        banner.classList.add("hidden");
        banner.classList.remove("flex");
      }
      const sub = $("#dictCompletionBannerSub");
      if (sub) {
        sub.textContent = todayOk
          ? `Tuyệt vời! Bạn đã đạt mục tiêu hôm nay (${fmt(todayCnt)}/${fmt(tgt)} bài).`
          : `Hôm nay: ${fmt(todayCnt)}/${fmt(tgt)} bài · Còn ${fmt(Math.max(0, tgt - todayCnt))} bài nữa để đạt mục tiêu.`;
      }
    }
  };

  const handleToggleDictComplete = () => {
    const doneTodayNow = isTopicDoneToday(curTopic);
    const allOkNow = curTopic.sentences.length > 0 && topicOkCount() >= curTopic.sentences.length;
    if (!doneTodayNow) {
      markTopicCompleted(curTopic.id);
      saveDict();
      syncDictCompletionUI(true);
      const cnt = countCompletedToday(getDictSaved().completed, Date.now(), validDictIds);
      showToast(`✓ Đã tính bài "${curTopic.title}" vào nhiệm vụ hôm nay (${fmt(cnt)}/${fmt(dailyDictTarget())} bài)!`);
      return;
    }
    if (allOkNow) {
      syncDictCompletionUI(true);
      const cnt = countCompletedToday(getDictSaved().completed, Date.now(), validDictIds);
      showToast(`Bài này đã được tính vào nhiệm vụ hôm nay (${fmt(cnt)}/${fmt(dailyDictTarget())} bài)!`);
      return;
    }
    unmarkTopicCompleted(curTopic.id);
    saveDict();
    syncDictCompletionUI(false);
    showToast(`Đã bỏ đánh dấu hoàn thành bài "${curTopic.title}".`);
  };

  const btnToggleDictComplete = $("#btn-toggle-dict-complete");
  if (btnToggleDictComplete) btnToggleDictComplete.onclick = handleToggleDictComplete;
  const btnTranscriptComplete = $("#btn-transcript-complete");
  if (btnTranscriptComplete) btnTranscriptComplete.onclick = handleToggleDictComplete;
  const btnUnmarkDictComplete = $("#btn-unmark-dict-complete");
  if (btnUnmarkDictComplete) {
    btnUnmarkDictComplete.onclick = () => {
      unmarkTopicCompleted(curTopic.id);
      saveDict();
      syncDictCompletionUI(false);
      showToast(`Đã bỏ đánh dấu hoàn thành bài "${curTopic.title}".`);
    };
  }

  const goNextSentence = () => {
    if (d.sentenceIdx < curTopic.sentences.length - 1) {
      d.sentenceIdx++;
      d.checked = false;
      saveDict();
      VIEWS["chinh-ta"]();
    } else {
      if (!isTopicDoneToday(curTopic)) markTopicCompleted(curTopic.id);
      saveDict();
      syncDictCompletionUI(true);
      const bannerEl = $("#dictCompletionBanner");
      if (bannerEl && typeof bannerEl.scrollIntoView === "function") bannerEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
      const cnt = countCompletedToday(getDictSaved().completed, Date.now(), validDictIds);
      showToast(`✓ Đã lưu hoàn thành bài "${curTopic.title}" (Hôm nay: ${fmt(cnt)}/${fmt(dailyDictTarget())} bài)!`);
    }
  };

  if ($("#btn-prev-sentence")) {
    $("#btn-prev-sentence").onclick = () => {
      if (d.sentenceIdx > 0) { d.sentenceIdx--; d.checked = false; saveDict(); VIEWS["chinh-ta"](); }
    };
  }
  if ($("#btn-next-sentence")) $("#btn-next-sentence").onclick = goNextSentence;

  document.querySelectorAll("[data-play-sent-idx]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const s = curTopic.sentences[Number(btn.dataset.playSentIdx)];
      if (s) playSentenceAudio(s);
    };
  });

  document.querySelectorAll("[data-jump-sentence]").forEach((el) => {
    const activateJump = () => {
      window.stopShadowingSession({ keepBlob: false });
      d.sentenceIdx = Number(el.dataset.jumpSentence);
      d.checked = false;
      saveDict();
      if (d.viewMode === "transcript") d.viewMode = "dictation";
      VIEWS["chinh-ta"]();
    };
    el.onclick = activateJump;
    if (el.tagName !== "BUTTON") {
      el.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activateJump();
        }
      };
    }
  });

  function updateScoreDOM() {
    const ok = topicOkCount();
    const tot = topicTotalCount();
    const pct = curTopic.sentences.length ? Math.round((ok / curTopic.sentences.length) * 100) : 0;
    const okEl = $("#dictOkCount");
    const totEl = $("#dictTotalCount");
    if (okEl) okEl.textContent = ok;
    if (totEl) totEl.textContent = tot;
    const progEl = $("#dictSidebarProg");
    if (progEl) progEl.textContent = `Tiến độ bài (${ok}/${curTopic.sentences.length})`;
    const pctEl = $("#dictSidebarPct");
    if (pctEl) pctEl.textContent = `${pct}%`;
    const barEl = $("#dictSidebarBar");
    if (barEl) barEl.style.width = `${pct}%`;

    const curCell = document.querySelector(`#dictSidebarGrid [data-grid-idx="${d.sentenceIdx}"]`);
    if (curCell) {
      const st = getTopicDone(curTopic.id)[d.sentenceIdx];
      if (st === "ok") {
        curCell.textContent = "✓";
        curCell.title = `Câu ${d.sentenceIdx + 1} · Đã đúng`;
        curCell.setAttribute("aria-label", `Câu ${d.sentenceIdx + 1}, đã đúng`);
        curCell.className = "h-9 rounded-lg bg-secondary text-white font-bold shadow-sm border border-secondary font-code text-xs flex items-center justify-center transition-all";
      } else if (st === "skip" || st === "miss") {
        curCell.textContent = String(d.sentenceIdx + 1);
        curCell.title = `Câu ${d.sentenceIdx + 1} · Đã xem/chưa khớp`;
        curCell.setAttribute("aria-label", `Câu ${d.sentenceIdx + 1}, chưa khớp`);
      }
    }
  }

  function handleCheck(isRevealOnly = false) {
    if (!txtInput) return;
    const typed = isRevealOnly ? "" : txtInput.value.trim();
    const cleanTyped = normDictText(typed);
    if (!isRevealOnly && !cleanTyped) {
      txtInput.focus();
      showToast("Hãy nhập hoặc viết tay câu bạn nghe được, hoặc bấm Xem đáp án.");
      return;
    }
    const cleanTarget = normDictText(curSent.zh);
    const isExact = !isRevealOnly && cleanTyped === cleanTarget && cleanTarget.length > 0;
    const tradTyped = typeof toTraditionalTw === "function" ? normDictText(toTraditionalTw(typed)) : cleanTyped;
    const isSimplifiedMatch = !isRevealOnly && !isExact && cleanTyped.length > 0 && tradTyped === cleanTarget;

    d.checked = true;
    const liveTopicDone = getTopicDone(curTopic.id);
    const wasPracticed = Boolean(liveTopicDone[d.sentenceIdx]);
    const wasAllOkBefore = curTopic.sentences.length > 0 && topicOkCount() >= curTopic.sentences.length;
    const wasAllPracticedBefore = curTopic.sentences.length > 0 && topicTotalCount() >= curTopic.sentences.length;
    if (isExact) {
      liveTopicDone[d.sentenceIdx] = "ok";
    } else if (!liveTopicDone[d.sentenceIdx]) {
      liveTopicDone[d.sentenceIdx] = isRevealOnly ? "skip" : "miss";
    }
    let justCompletedTopic = false;
    // Auto-complete lesson for today when user finishes the final sentence, newly finishes all sentences (first finish), or newly reaches 100% ok
    if (curTopic.sentences.length > 0) {
      const sNow = getDictSaved();
      const prevTs = Number(sNow.completed[curTopic.id]);
      const doneTodayAlready = Number.isFinite(prevTs) && prevTs >= 1000000000 && dayKey(prevTs) === dayKey(Date.now());
      const wasExplicitlyUnmarked = Boolean(sNow.completedRemoved[curTopic.id]);
      const onLastSentence = d.sentenceIdx >= curTopic.sentences.length - 1;
      const allPracticed = topicTotalCount() >= curTopic.sentences.length;
      const allOk = topicOkCount() >= curTopic.sentences.length;
      const newlyAllPracticed = !wasAllPracticedBefore && allPracticed;
      const newlyAllOk = !wasAllOkBefore && allOk;
      const allowAfterUnmark = !wasExplicitlyUnmarked || onLastSentence || !wasPracticed || newlyAllOk;
      if (!doneTodayAlready && (onLastSentence || (!prevTs && newlyAllPracticed) || newlyAllOk) && allowAfterUnmark) {
        markTopicCompleted(curTopic.id);
        justCompletedTopic = true;
      }
    }
    updateScoreDOM();
    syncDictCompletionUI(justCompletedTopic || (d.sentenceIdx >= curTopic.sentences.length - 1 && isTopicDoneToday(curTopic)));
    saveDict();
    if (justCompletedTopic) {
      const cnt = countCompletedToday(getDictSaved().completed, Date.now(), validDictIds);
      showToast(`Chúc mừng! Hoàn thành "${curTopic.title}" (${topicOkCount()}/${curTopic.sentences.length} đúng · Hôm nay ${fmt(cnt)}/${fmt(dailyDictTarget())} bài)!`);
    }

    const feedbackPanel = $("#feedback-panel");
    const stateCorrect = $("#state-correct");
    const stateIncorrect = $("#state-incorrect");
    feedbackPanel.classList.remove("hidden");
    feedbackPanel.classList.add("flex");

    if (isExact) {
      stateCorrect.classList.remove("hidden");
      stateCorrect.classList.add("flex");
      stateIncorrect.classList.add("hidden");
      stateIncorrect.classList.remove("flex");
      playChime(true);
    } else {
      stateCorrect.classList.add("hidden");
      stateCorrect.classList.remove("flex");
      stateIncorrect.classList.remove("hidden");
      stateIncorrect.classList.add("flex");
      const simpTip = $("#dictSimplifiedTip");
      if (simpTip) {
        if (isSimplifiedMatch) {
          simpTip.textContent = "Gần chính xác! Bạn đang gõ chữ Giản thể — hãy đối chiếu các chữ Phồn thể Đài Loan đánh dấu đỏ bên dưới.";
          simpTip.classList.remove("hidden");
        } else {
          simpTip.textContent = "";
          simpTip.classList.add("hidden");
        }
      }
      const diffEl = $("#diffComparison");
      if (diffEl) diffEl.innerHTML = diffMarks(curSent.zh, typed);
    }
  }

  if ($("#btn-check-answer")) $("#btn-check-answer").onclick = () => handleCheck(false);
  if ($("#btn-skip-sentence")) $("#btn-skip-sentence").onclick = () => handleCheck(true);
  if ($("#btn-clear-input")) {
    $("#btn-clear-input").onclick = () => {
      if (txtInput) { txtInput.value = ""; if (charCounter) charCounter.textContent = "0 ký tự"; txtInput.focus(); }
      const fp = $("#feedback-panel");
      if (fp) { fp.classList.add("hidden"); fp.classList.remove("flex"); }
    };
  }

  // Offline Handwriting Pad toggle for Dictation (inserts at textarea cursor, persisted across sentences)
  const dictHwBtn = $("#btn-toggle-dict-hw");
  const dictHwDrawer = $("#dictation-hw-drawer");
  let dictHwPad = null;
  const setDictHwOpen = (opening) => {
    if (!dictHwBtn || !dictHwDrawer) return;
    d.hwOpen = !!opening;
    dictHwDrawer.hidden = !opening;
    dictHwBtn.setAttribute("aria-expanded", String(opening));
    dictHwBtn.classList.toggle("bg-paper-muted", !opening);
    dictHwBtn.classList.toggle("bg-cinnabar-subtle", opening);
    dictHwBtn.classList.toggle("border-border-subtle", !opening);
    dictHwBtn.classList.toggle("border-primary", opening);
    if (opening && !dictHwPad && window.HanziPad) {
      dictHwPad = window.HanziPad.mount(dictHwDrawer, {
        hint: "Vẽ từng chữ bạn nghe được — bấm chữ gợi ý để chèn thẳng vào bài chép.",
        onPick: (ch) => {
          if (!txtInput) return;
          const start = txtInput.selectionStart ?? txtInput.value.length;
          const end = txtInput.selectionEnd ?? txtInput.value.length;
          txtInput.value = txtInput.value.slice(0, start) + ch + txtInput.value.slice(end);
          const pos = start + ch.length;
          try { txtInput.setSelectionRange(pos, pos); } catch (e) {}
          if (charCounter) charCounter.textContent = `${txtInput.value.length} ký tự`;
        }
      });
    } else if (opening && dictHwPad) {
      dictHwPad.redraw();
    }
  };
  if (dictHwBtn && dictHwDrawer) {
    dictHwBtn.onclick = () => setDictHwOpen(dictHwDrawer.hidden);
    if (inLesson && d.viewMode === "dictation" && d.hwOpen) setDictHwOpen(true);
  }
  if ($("#btn-next-action")) $("#btn-next-action").onclick = goNextSentence;
  if ($("#btn-next-action-inc")) $("#btn-next-action-inc").onclick = goNextSentence;

  if ($("#btn-save-current-sentence")) {
    $("#btn-save-current-sentence").onclick = () => saveWordToNotebook(curSent.zh, curSent.py, curSent.vn, curTopic.band || curBandKey || "B1");
  }
  document.querySelectorAll("[data-say-vocab]").forEach((btn) => {
    btn.onclick = () => {
      stopDictationAudio();
      say(btn.dataset.sayVocab, 0.9);
    };
  });
  document.querySelectorAll("[data-save-vocab]").forEach((btn) => {
    btn.onclick = () => saveWordToNotebook(btn.dataset.saveVocab, btn.dataset.vocabPy, btn.dataset.vocabVn, btn.dataset.vocabBand);
  });
  const btnSaveAllVocab = $("#btn-save-all-vocab");
  if (btnSaveAllVocab) {
    btnSaveAllVocab.onclick = async () => {
      if (btnSaveAllVocab.disabled) return;
      btnSaveAllVocab.disabled = true;
      try {
        const list = curTopic.vocab || [];
        const fallbackBand = curTopic.band || curBandKey || "B1";
        for (const v of list) {
          await saveWordToNotebook(v.w, v.py, v.vn, v.band || fallbackBand, { silent: true, skipSave: true });
        }
        try { await saveSettings(); } catch (e) {}
        if (typeof updateBadge === "function") updateBadge();
        showToast(`Đã lưu toàn bộ ${list.length} từ vựng bài "${curTopic.title}" vào Sổ từ!`);
      } finally {
        btnSaveAllVocab.disabled = false;
      }
    };
  }

  // Bind landing topic card clicks & live topic search (preserves input focus!)
  const bindTopicCardClicks = () => {
    document.querySelectorAll("[data-select-topic]").forEach((card) => {
      card.onclick = () => {
        if (card.dataset.selectTopic !== d.passageId) {
          d._resumed = false;
          d.checked = false;
          d._lastPlayedKey = "";
          d.viewMode = "dictation";
        }
        location.hash = "#chinh-ta/" + encodeURIComponent(card.dataset.selectTopic);
      };
    });
    const resetBtn = $("#btn-reset-dict-filters");
    if (resetBtn) {
      resetBtn.onclick = () => {
        d.bandFilter = "all";
        d.topicCategory = "all";
        d.statusFilter = "all";
        d.searchQuery = "";
        VIEWS["chinh-ta"]();
      };
    }
  };
  bindTopicCardClicks();

  const topicSearch = $("#dictTopicSearch");
  if (topicSearch) {
    const refreshTopicList = () => {
      d.searchQuery = topicSearch.value || "";
      const host = $("#dictTopicGroupsHost");
      if (host) {
        host.innerHTML = renderTopicGroupsHTML();
        bindTopicCardClicks();
      }
    };
    topicSearch.oninput = refreshTopicList;
    topicSearch.onsearch = refreshTopicList;
  }

  if ($("#tab-mode-dictation")) $("#tab-mode-dictation").onclick = () => { window.stopShadowingSession({ keepBlob: true }); d.viewMode = "dictation"; VIEWS["chinh-ta"](); };
  if ($("#tab-mode-shadowing")) $("#tab-mode-shadowing").onclick = () => { window.stopShadowingSession({ keepBlob: true }); d.viewMode = "shadowing"; VIEWS["chinh-ta"](); };
  if ($("#tab-mode-transcript")) $("#tab-mode-transcript").onclick = () => { window.stopShadowingSession({ keepBlob: true }); d.viewMode = "transcript"; VIEWS["chinh-ta"](); };

  // --- B3: Shadowing Studio Event Handlers ---
  const shadowStatusText = $("#shadowStatusText");
  const shadowCountdownLabel = $("#shadowCountdownLabel");
  const shadowCountdownBar = $("#shadowCountdownBar");
  const btnShadowLoop = $("#btn-shadow-loop");
  const iconShadowLoop = $("#icon-shadow-loop");
  const labelShadowLoop = $("#label-shadow-loop");
  const btnShadowPlay = $("#btn-shadow-play");
  const btnShadowStop = $("#btn-shadow-stop");
  const btnShadowRecord = $("#btn-shadow-record");
  const iconShadowRecord = $("#icon-shadow-record");
  const labelShadowRecord = $("#label-shadow-record");
  const btnShadowPlayback = $("#btn-shadow-playback");
  const btnShadowCompare = $("#btn-shadow-compare");
  const shadowRecHint = $("#shadowRecHint");

  const setShadowStatus = (msg, cls = "font-semibold text-secondary", pct = 0, cdTxt = "") => {
    if (shadowStatusText) {
      if (shadowStatusText.className !== cls) shadowStatusText.className = cls;
      if (shadowStatusText.textContent !== msg) shadowStatusText.textContent = msg;
    }
    if (shadowCountdownBar) shadowCountdownBar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (shadowCountdownLabel && shadowCountdownLabel.textContent !== cdTxt) shadowCountdownLabel.textContent = cdTxt;
  };
  const syncShadowButtonsUI = () => {
    const st = window._shadowState;
    const isLoop = Boolean(st && st.looping);
    const isRec = Boolean(st && st.recording);
    const isReq = Boolean(st && st.requestingMic);
    const hasBlob = Boolean(st && st.blobUrl && st.blobKey === shadowCurKey);
    if (btnShadowLoop) {
      btnShadowLoop.setAttribute("aria-pressed", String(isLoop));
      btnShadowLoop.className = isLoop
        ? "min-h-[42px] px-4 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition-colors"
        : "min-h-[42px] px-4 py-2 rounded-xl bg-secondary hover:bg-secondary/90 text-white text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition-colors";
    }
    if (iconShadowLoop) iconShadowLoop.textContent = isLoop ? "stop_circle" : "repeat";
    if (labelShadowLoop) labelShadowLoop.textContent = isLoop ? "Dừng lặp Shadowing" : "Nghe & Nhại lặp";
    if (btnShadowRecord) {
      btnShadowRecord.disabled = isReq;
      btnShadowRecord.setAttribute("aria-pressed", String(isRec));
      btnShadowRecord.className = isRec
        ? "min-h-[40px] px-3.5 py-1.5 rounded-xl bg-primary-container hover:bg-primary text-on-primary border border-primary text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shadow-sm"
        : "min-h-[40px] px-3.5 py-1.5 rounded-xl bg-cinnabar-subtle hover:bg-primary-container text-primary hover:text-on-primary border border-primary/20 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-wait";
    }
    if (iconShadowRecord) iconShadowRecord.textContent = isRec ? "stop_circle" : "mic";
    if (labelShadowRecord) labelShadowRecord.textContent = isRec ? "Dừng ghi âm" : (isReq ? "Đang mở micro…" : "Ghi âm giọng bạn");
    if (btnShadowPlayback) btnShadowPlayback.disabled = !hasBlob || isRec || isReq;
    if (btnShadowCompare) btnShadowCompare.disabled = !hasBlob || isRec || isReq;
    if (shadowRecHint) shadowRecHint.textContent = isRec ? "Đang thu âm…" : (hasBlob ? "Đã có bản ghi âm câu này — bấm Nghe lại hoặc So sánh" : "Chưa ghi âm câu này");
  };
  window._shadowSyncUI = (wasActive) => {
    syncShadowButtonsUI();
    if (wasActive) setShadowStatus("Đã dừng phát âm.", "font-semibold text-on-surface-variant", 0, "");
  };

  const runShadowLoopCycle = () => {
    const st = window._shadowState;
    if (!st || !st.looping || !curSent || !curSent.zh) return;
    const myId = st.loopId;
    setShadowStatus("🔊 Đang đọc mẫu giọng Đài Loan — lắng nghe ngữ điệu…", "font-semibold text-primary", 100, "Nghe mẫu");
    playDialogueAudio([{ speaker: speakerRole(curSent), text: curSent.zh }], d.speed || 1.0, () => {
      if (!st.looping || st.loopId !== myId) return;
      const pauseMs = Math.max(2200, Math.min(8000, Math.round((curSent.zh.length * 320) / (d.speed || 1.0))));
      const startAt = Date.now();
      const updateTick = () => {
        if (!st.looping || st.loopId !== myId) return;
        const left = Math.max(0, pauseMs - (Date.now() - startAt));
        const pct = Math.round((left / pauseMs) * 100);
        setShadowStatus("🗣️ Đến lượt bạn đọc nhại theo ngay bây giờ!", "font-semibold text-secondary", pct, `${(left / 1000).toFixed(1)}s`);
      };
      updateTick();
      st.tick = setInterval(updateTick, 120);
      st.timer = setTimeout(() => {
        if (st.tick) { clearInterval(st.tick); st.tick = null; }
        if (!st.looping || st.loopId !== myId) return;
        runShadowLoopCycle();
      }, pauseMs);
    });
  };

  if (btnShadowLoop) {
    btnShadowLoop.onclick = () => {
      const st = window._shadowState;
      if (st.looping) {
        window.stopShadowingSession({ keepBlob: true, silentSync: true });
        syncShadowButtonsUI();
        setShadowStatus("Đã dừng lặp Shadowing.", "font-semibold text-on-surface-variant", 0, "");
        return;
      }
      if (!("speechSynthesis" in window)) {
        showToast("Trình duyệt này chưa hỗ trợ đọc mẫu giọng Đài Loan (TTS).");
        return;
      }
      window.stopShadowingSession({ keepBlob: true, silentSync: true });
      st.looping = true;
      syncShadowButtonsUI();
      runShadowLoopCycle();
    };
  }
  if (btnShadowPlay) {
    btnShadowPlay.onclick = () => {
      if (!("speechSynthesis" in window)) {
        showToast("Trình duyệt này chưa hỗ trợ đọc mẫu giọng Đài Loan (TTS).");
        return;
      }
      window.stopShadowingSession({ keepBlob: true, silentSync: true });
      syncShadowButtonsUI();
      const myId = window._shadowState.loopId;
      setShadowStatus("🔊 Đang đọc mẫu 1 lần…", "font-semibold text-primary", 100, "");
      playDialogueAudio([{ speaker: speakerRole(curSent), text: curSent.zh }], d.speed || 1.0, () => {
        if (window._shadowState.loopId !== myId) return;
        setShadowStatus("🗣️ Hãy thử đọc nhại theo hoặc bấm Ghi âm để tự đối chiếu!", "font-semibold text-secondary", 0, "");
      });
    };
  }
  if (btnShadowStop) {
    btnShadowStop.onclick = () => {
      window.stopShadowingSession({ keepBlob: true, silentSync: true });
      syncShadowButtonsUI();
      setShadowStatus("Đã dừng phát âm.", "font-semibold text-on-surface-variant", 0, "");
    };
  }
  if (btnShadowRecord) {
    btnShadowRecord.onclick = async () => {
      const st = window._shadowState;
      if (st.requestingMic) return;
      if (st.recording) {
        if (st.rec && st.rec.state !== "inactive") {
          try { st.rec.stop(); } catch (e) {}
        }
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
        showToast("Trình duyệt hoặc môi trường hiện tại chưa hỗ trợ ghi âm micro. Bạn vẫn có thể dùng Nghe & Nhại lặp!");
        return;
      }
      window.stopShadowingSession({ keepBlob: true, silentSync: true });
      const reqId = st.loopId;
      st.requestingMic = true;
      syncShadowButtonsUI();
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (st.loopId !== reqId) {
          try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
          return;
        }
        st.requestingMic = false;
        const chunks = [];
        const rec = new MediaRecorder(stream);
        st.stream = stream;
        st.rec = rec;
        st.recording = true;
        rec.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };
        rec.onerror = () => {
          if (st.recCapTimer) { clearTimeout(st.recCapTimer); st.recCapTimer = null; }
          try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
          if (st.stream === stream) st.stream = null;
          if (st.rec === rec) st.rec = null;
          st.recording = false;
          syncShadowButtonsUI();
          setShadowStatus("Không ghi âm được — hãy thử lại nhé.", "font-semibold text-primary", 0, "");
          showToast("Có lỗi xảy ra trong lúc ghi âm.");
        };
        rec.onstop = () => {
          if (st.recCapTimer) { clearTimeout(st.recCapTimer); st.recCapTimer = null; }
          try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
          if (st.stream === stream) st.stream = null;
          if (st.rec === rec) st.rec = null;
          st.recording = false;
          if (st.loopId === reqId && chunks.length) {
            if (st.blobUrl) { try { URL.revokeObjectURL(st.blobUrl); } catch (e) {} }
            const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
            st.blobUrl = URL.createObjectURL(blob);
            st.blobKey = shadowCurKey;
            setShadowStatus("✓ Đã lưu bản ghi âm câu này — bấm \"So sánh (Mẫu → Bạn)\" để nghe đối chiếu!", "font-semibold text-secondary", 100, "");
          } else {
            setShadowStatus("Đã dừng ghi âm.", "font-semibold text-on-surface-variant", 0, "");
          }
          syncShadowButtonsUI();
        };
        rec.start();
        st.recCapTimer = setTimeout(() => {
          if (st.loopId === reqId && st.rec === rec && rec.state !== "inactive") {
            try { rec.stop(); } catch (e) {}
            showToast("Đã đạt giới hạn ghi âm 60 giây — tự động lưu bản ghi.");
          }
        }, 60000);
        syncShadowButtonsUI();
        setShadowStatus("🎙️ Đang ghi âm — đọc to câu tiếng Trung rồi bấm \"Dừng ghi âm\"!", "font-semibold text-primary", 100, "REC");
      } catch (err) {
        console.warn("Shadowing mic access denied/failed:", err);
        if (stream) { try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {} }
        if (st.stream === stream) st.stream = null;
        st.rec = null;
        st.recording = false;
        st.requestingMic = false;
        syncShadowButtonsUI();
        setShadowStatus("Không mở được micro — bạn vẫn có thể dùng Nghe & Nhại lặp.", "font-semibold text-on-surface-variant", 0, "");
        showToast("Không truy cập được micro (hãy kiểm tra quyền micro của trình duyệt).");
      }
    };
  }
  if (btnShadowPlayback) {
    btnShadowPlayback.onclick = () => {
      const st = window._shadowState;
      if (!st.blobUrl || st.blobKey !== shadowCurKey) return;
      window.stopShadowingSession({ keepBlob: true, silentSync: true });
      syncShadowButtonsUI();
      const myId = st.loopId;
      const audio = new Audio(st.blobUrl);
      st.audioEl = audio;
      setShadowStatus("▶ Đang phát lại giọng ghi âm của bạn…", "font-semibold text-secondary", 100, "Giọng bạn");
      const failPlayback = (msg) => {
        if (st.loopId !== myId) return;
        if (st.audioEl === audio) st.audioEl = null;
        setShadowStatus(msg, "font-semibold text-primary", 0, "");
        showToast(msg);
      };
      audio.onended = () => {
        if (st.loopId !== myId) return;
        if (st.audioEl === audio) st.audioEl = null;
        setShadowStatus("Phát xong bản ghi âm của bạn.", "font-semibold text-secondary", 0, "");
      };
      audio.onerror = () => failPlayback("Không phát lại được bản ghi âm trên trình duyệt này.");
      audio.play().catch(() => failPlayback("Không phát lại được bản ghi âm."));
    };
  }
  if (btnShadowCompare) {
    btnShadowCompare.onclick = () => {
      const st = window._shadowState;
      if (!st.blobUrl || st.blobKey !== shadowCurKey) return;
      if (!("speechSynthesis" in window)) {
        showToast("Trình duyệt này chưa hỗ trợ đọc mẫu giọng Đài Loan (TTS).");
        return;
      }
      window.stopShadowingSession({ keepBlob: true, silentSync: true });
      st.comparing = true;
      syncShadowButtonsUI();
      const myId = st.loopId;
      setShadowStatus("🔊 Bước 1/2: Nghe giọng chuẩn Đài Loan…", "font-semibold text-primary", 50, "Mẫu");
      playDialogueAudio([{ speaker: speakerRole(curSent), text: curSent.zh }], d.speed || 1.0, () => {
        if (st.loopId !== myId || !st.comparing || !st.blobUrl) return;
        setShadowStatus("🎙️ Bước 2/2: Nghe giọng ghi âm của bạn để so sánh…", "font-semibold text-secondary", 100, "Giọng bạn");
        const audio = new Audio(st.blobUrl);
        st.audioEl = audio;
        const failStep2 = () => {
          if (st.loopId !== myId) return;
          st.comparing = false;
          if (st.audioEl === audio) st.audioEl = null;
          setShadowStatus("Đã xong giọng mẫu — bấm \"Nghe lại giọng mình\" để nghe tiếp bản ghi của bạn.", "font-semibold text-secondary", 0, "");
          showToast("Không tự phát được bước 2 — bấm \"Nghe lại giọng mình\" để nghe tiếp.");
        };
        audio.onended = () => {
          if (st.loopId !== myId) return;
          st.comparing = false;
          if (st.audioEl === audio) st.audioEl = null;
          setShadowStatus("✓ Xong lượt so sánh! Ghi âm lại nếu muốn chỉnh thanh điệu cho giống hơn.", "font-semibold text-secondary", 0, "");
        };
        audio.onerror = failStep2;
        audio.play().catch(failStep2);
      });
    };
  }

  const shadowSpeedCls = (on) => on
    ? "shadow-speed-toggle min-h-[40px] px-2.5 py-1 rounded-lg font-code text-xs transition-colors bg-secondary text-white font-bold shadow-sm"
    : "shadow-speed-toggle min-h-[40px] px-2.5 py-1 rounded-lg font-code text-xs transition-colors bg-paper-card text-on-surface-variant border border-border-subtle hover:bg-surface-container";
  document.querySelectorAll(".shadow-speed-toggle").forEach((btn) => {
    btn.onclick = () => {
      d.speed = Number(btn.dataset.shadowSpeed || 1.0);
      document.querySelectorAll(".shadow-speed-toggle").forEach((b) => {
        const on = Number(b.dataset.shadowSpeed || 1.0) === d.speed;
        b.className = shadowSpeedCls(on);
        b.setAttribute("aria-pressed", String(on));
      });
      document.querySelectorAll(".speed-toggle").forEach((b) => {
        const on = Number(b.dataset.speed || 1.0) === d.speed;
        b.className = speedBtnCls(on);
        b.setAttribute("aria-pressed", String(on));
      });
      if (window._shadowState.looping) {
        window.stopShadowingSession({ keepBlob: true, silentSync: true });
        window._shadowState.looping = true;
        syncShadowButtonsUI();
        runShadowLoopCycle();
      }
    };
  });

  const chkShadowPy = $("#chk-shadow-py");
  if (chkShadowPy) {
    chkShadowPy.onchange = () => {
      d.shadowShowPy = !!chkShadowPy.checked;
      const el = $("#shadowPyText");
      if (el) el.classList.toggle("hidden", !d.shadowShowPy);
    };
  }
  const chkShadowVn = $("#chk-shadow-vn");
  if (chkShadowVn) {
    chkShadowVn.onchange = () => {
      d.shadowShowVn = !!chkShadowVn.checked;
      const el = $("#shadowVnText");
      if (el) el.classList.toggle("hidden", !d.shadowShowVn);
    };
  }
  if ($("#btn-shadow-prev")) {
    $("#btn-shadow-prev").onclick = () => {
      if (d.sentenceIdx > 0) {
        window.stopShadowingSession({ keepBlob: false, silentSync: true });
        d.sentenceIdx--; d.checked = false; saveDict(); VIEWS["chinh-ta"]();
      }
    };
  }
  if ($("#btn-shadow-next")) {
    $("#btn-shadow-next").onclick = () => {
      window.stopShadowingSession({ keepBlob: isLastSent, silentSync: true });
      if (isLastSent) { syncShadowButtonsUI(); setShadowStatus("✓ Đã hoàn thành bài Shadowing!", "font-semibold text-secondary", 100, ""); }
      goNextSentence();
    };
  }
  if ($("#btn-shadow-next-done")) {
    $("#btn-shadow-next-done").onclick = () => {
      window.stopShadowingSession({ keepBlob: isLastSent, silentSync: true });
      shadowDoneObj[d.sentenceIdx] = true;
      const badge = $("#shadowDoneBadge");
      if (badge) badge.textContent = `Đã nhại: ${Object.keys(shadowDoneObj).length}/${curTopic.sentences.length}`;
      if (isLastSent) { syncShadowButtonsUI(); setShadowStatus("✓ Đã hoàn thành toàn bộ bài Shadowing!", "font-semibold text-secondary", 100, ""); }
      goNextSentence();
    };
  }

  document.querySelectorAll("[data-dict-band]").forEach((chip) => {
    chip.onclick = () => { d.bandFilter = chip.dataset.dictBand; VIEWS["chinh-ta"](); };
  });
  document.querySelectorAll("[data-topic-cat]").forEach((chip) => {
    chip.onclick = () => { d.topicCategory = chip.dataset.topicCat; VIEWS["chinh-ta"](); };
  });
  document.querySelectorAll("[data-dict-status]").forEach((chip) => {
    chip.onclick = () => { d.statusFilter = chip.dataset.dictStatus; VIEWS["chinh-ta"](); };
  });
  const btnDictDoneBanner = $("#btnDictDoneBanner");
  if (btnDictDoneBanner) {
    btnDictDoneBanner.onclick = async () => {
      const nextStatus = d.statusFilter === "done" ? "all" : "done";
      d.statusFilter = nextStatus;
      if (nextStatus === "done") {
        d.bandFilter = "all";
        d.topicCategory = "all";
        d.searchQuery = "";
      }
      await VIEWS["chinh-ta"]();
      const exp = $("#section-topic-explorer");
      if (exp && typeof exp.scrollIntoView === "function") exp.scrollIntoView({ behavior: "smooth", block: "start" });
    };
  }

  // KEYBOARD SHORTCUT: Standalone Shift tap replays audio; Enter checks answer (IME-safe!)
  let shiftSolo = false;
  if (txtInput) {
    txtInput.onkeydown = (e) => {
      if (e.isComposing || e.keyCode === 229) { shiftSolo = false; return; }
      if (e.key === "Shift" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        shiftSolo = true;
        return;
      }
      shiftSolo = false;
      if (e.key === "Enter" && !e.shiftKey) {
        if (e.preventDefault) e.preventDefault();
        handleCheck(false);
        return;
      }
    };
    txtInput.onkeyup = (e) => {
      if (e.key === "Shift" && shiftSolo && !e.isComposing) {
        shiftSolo = false;
        playCurrentAudio();
      }
    };
  }

  if (window._dictKeyDownHandler) window.removeEventListener("keydown", window._dictKeyDownHandler);
  if (window._dictKeyUpHandler) window.removeEventListener("keyup", window._dictKeyUpHandler);
  if (window._dictPtrHandler) window.removeEventListener("pointerdown", window._dictPtrHandler);
  if (inLesson && d.viewMode === "dictation") {
    let globalShiftSolo = false;
    window._dictKeyDownHandler = (e) => {
      if (e.isComposing || e.keyCode === 229) { globalShiftSolo = false; return; }
      const tag = e.target && e.target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable)) {
        globalShiftSolo = false;
        return;
      }
      if (e.key === "Shift" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        globalShiftSolo = true;
      } else {
        globalShiftSolo = false;
      }
    };
    window._dictKeyUpHandler = (e) => {
      if (e.key === "Shift" && globalShiftSolo && !e.isComposing) {
        globalShiftSolo = false;
        if (location.hash.startsWith("#chinh-ta/") || location.hash.startsWith("#chep-chinh-ta/")) {
          playCurrentAudio();
        }
      }
    };
    window._dictPtrHandler = () => { globalShiftSolo = false; };
    window.addEventListener("keydown", window._dictKeyDownHandler);
    window.addEventListener("keyup", window._dictKeyUpHandler);
    window.addEventListener("pointerdown", window._dictPtrHandler);
  } else {
    window._dictKeyDownHandler = null;
    window._dictKeyUpHandler = null;
    window._dictPtrHandler = null;
  }
};

// =========================================================================
// 7. VIEW THI THỬ TOCFL (5 ĐỀ CHÍNH THỨC BAND B PHỒN THỂ: NGHE & ĐỌC)
// =========================================================================
function stopExamAudio() {
  if (window._examAudioEl) {
    try {
      window._examAudioEl.pause();
      window._examAudioEl.onended = null;
      window._examAudioEl.ontimeupdate = null;
      window._examAudioEl.src = "";
    } catch (e) {}
  }
  if ("speechSynthesis" in window) {
    try { window.speechSynthesis.cancel(); } catch (e) {}
  }
  if (window._examAudioState) {
    window._examAudioState.playing = false;
  }
}

function fmtAudioSec(sec) {
  if (!sec || !isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
}

VIEWS["thi-thu"] = async () => {
  const exam = S.exam = Object.assign({
    subview: "review",
    testId: "mock_b1",
    bandFilter: "Band B",
    curQuestionIdx: 0,
    lastListenIdx: 0,
    lastReadIdx: 50,
    answers: {},
    flagged: {},
    revealedQs: {},
    byTest: {},
    history: [],
    timerLeft: 7200,
    isExamMode: true,
    lastResult: null,
    historyModalOpen: false,
    submitModalOpen: false,
    fontSizeClass: "text-headline-md",
    sheetSection: "auto"
  }, S.exam || {});
  exam.subview = location.hash.startsWith("#thi-thu/") ? "review" : "overview";
  if (exam.subview === "overview" && typeof stopExamAudio === "function") stopExamAudio();

  const allTests = await getMockTests();
  if (!allTests.length) {
    setView(mockTestLoaderHTML());
    const inp = $("#mockFile");
    if (inp) inp.onchange = async () => {
      const msg = $("#mockMsg");
      try { const n = await loadMockTestFile(inp.files[0]); msg.textContent = `Đã nạp ${n} đề.`; VIEWS["thi-thu"](); }
      catch (e) { msg.textContent = e.message; }
    };
    return;
  }

  const bandBTests = allTests.filter(t => String(t.band || "").includes("Band B") || String(t.id || "").startsWith("mock_b"));
  const displayTests = bandBTests.length ? bandBTests : allTests;
  const curTest = displayTests.find(t => t.id === exam.testId) || displayTests[0];
  exam.testId = curTest.id;
  exam.curTest = curTest;

  if (!exam.byTest) exam.byTest = {};
  if (!exam.byTest[curTest.id]) {
    const isFirstInit = Object.keys(exam.byTest).length === 0;
    const firstR = curTest.questions.findIndex(q => q.section !== "listening");
    exam.byTest[curTest.id] = {
      answers: isFirstInit && exam.answers ? Object.assign({}, exam.answers) : {},
      flagged: isFirstInit && exam.flagged ? Object.assign({}, exam.flagged) : {},
      revealedQs: isFirstInit && exam.revealedQs ? Object.assign({}, exam.revealedQs) : {},
      lastListenIdx: 0,
      lastReadIdx: firstR >= 0 ? firstR : 50,
      timerLeft: 7200,
      isExamMode: true
    };
  }
  const tState = exam.byTest[curTest.id];
  exam.answers = tState.answers;
  exam.flagged = tState.flagged;
  exam.revealedQs = tState.revealedQs;
  if (typeof tState.timerLeft === "number") exam.timerLeft = tState.timerLeft;
  exam.isExamMode = tState.isExamMode !== false;

  try {
    const savedHist = await Store.get("kv", "tocfl_history");
    if (Array.isArray(savedHist)) exam.history = savedHist;
  } catch (e) {}

  if (exam.pendingSection) {
    const pSec = exam.pendingSection;
    exam.pendingSection = null;
    const firstR = curTest.questions.findIndex(q => q.section !== "listening");
    exam.curQuestionIdx = (pSec === "reading" && firstR >= 0) ? firstR : 0;
  }
  if (exam.curQuestionIdx < 0 || exam.curQuestionIdx >= curTest.questions.length) {
    exam.curQuestionIdx = 0;
  }
  const curQ = curTest.questions[exam.curQuestionIdx] || curTest.questions[0];
  const qNum = curQ.qNum || (curQ.section === "listening" ? curQ.id : (curQ.id > 50 ? curQ.id - 50 : curQ.id));
  if (curQ.section === "listening") tState.lastListenIdx = exam.curQuestionIdx;
  else tState.lastReadIdx = exam.curQuestionIdx;

  const curAudioKey = `${curTest.id}_${curQ.id}`;
  if (window._examAudioState && window._examAudioState.key !== curAudioKey) {
    stopExamAudio();
  }

  const totalQ = curTest.questions.length || 100;
  const listeningQs = curTest.questions.filter(q => q.section === "listening");
  const readingQs = curTest.questions.filter(q => q.section !== "listening");
  const firstReadIdx = readingQs.length ? curTest.questions.indexOf(readingQs[0]) : 50;
  const doneListening = listeningQs.filter(q => exam.answers[q.id] !== undefined).length;
  const doneReading = readingQs.filter(q => exam.answers[q.id] !== undefined).length;
  const totalDone = doneListening + doneReading;
  const totalUnanswered = Math.max(0, totalQ - totalDone);
  const totalFlagged = Object.keys(exam.flagged || {}).filter(k => exam.flagged[k]).length;

  const mins = Math.floor((exam.timerLeft || 0) / 60);
  const secs = (exam.timerLeft || 0) % 60;
  const timerStr = `${mins < 10 ? "0" : ""}${mins}:${secs < 10 ? "0" : ""}${secs}`;

  const audioFiles = Array.isArray(curQ.audioFiles) ? curQ.audioFiles : [];
  const hasTwoTracks = audioFiles.length >= 2;
  const showAnswerBox = exam.isExamMode
    ? !!(exam.revealedQs && exam.revealedQs[curQ.id])
    : !(exam.revealedQs && exam.revealedQs[curQ.id] === false);
  const activeSheetSec = exam.sheetSection === "auto" ? (curQ.section === "listening" ? "listening" : "reading") : exam.sheetSection;

  function updateAudioPlayerDOM() {
    const st = window._examAudioState || {};
    const iconEl = $("#exam-audio-icon");
    const statusEl = $("#exam-audio-status");
    const timeEl = $("#exam-audio-time");
    const barEl = $("#exam-audio-bar");
    if (iconEl) iconEl.textContent = st.playing ? "pause" : "volume_up";
    if (statusEl) {
      if (st.playing) {
        statusEl.textContent = hasTwoTracks
          ? (st.trackIdx === 0 ? `Đang phát: Đoạn hội thoại/bài nói (1/${audioFiles.length})...` : `Đang phát: Câu hỏi ${qNum} (2/${audioFiles.length})...`)
          : `Đang phát câu ${qNum}...`;
      } else if (st.pausedAt > 0) {
        statusEl.textContent = `Tạm dừng · Bấm loa để nghe tiếp`;
      } else {
        statusEl.textContent = `Bấm vào cái loa để nghe câu ${qNum}`;
      }
    }
    if (timeEl && st.el) {
      timeEl.textContent = `${fmtAudioSec(st.el.currentTime)} / ${fmtAudioSec(st.el.duration)}`;
    }
    if (barEl && st.el && st.el.duration > 0) {
      barEl.style.width = `${Math.min(100, Math.round((st.el.currentTime / st.el.duration) * 100))}%`;
    }
  }

  function playExamAudio(mode) {
    if (!curQ || curQ.section !== "listening") return;
    const btn = $("#btn-play-exam-audio");
    if (btn && btn.classList) {
      btn.classList.add("ring-4", "ring-primary/40");
      setTimeout(() => btn.classList.remove("ring-4", "ring-primary/40"), 300);
    }

    if (typeof Audio === "undefined" || !audioFiles.length) {
      const segs = curQ.dialogueSegments && curQ.dialogueSegments.length ? curQ.dialogueSegments : (curQ.dialogue || curQ.audio);
      if (segs) playDialogueAudio(segs, 0.9);
      return;
    }

    if (!window._examAudioEl) window._examAudioEl = new Audio();
    const el = window._examAudioEl;
    const st = window._examAudioState = window._examAudioState || {};

    if (mode === undefined && st.key === curAudioKey && st.el === el && el.src) {
      if (st.playing && !el.paused) {
        el.pause(); st.playing = false; st.pausedAt = el.currentTime || 0.1; updateAudioPlayerDOM(); return;
      } else if (!st.playing && st.pausedAt > 0 && !el.ended) {
        st.playing = true; el.play().catch(() => {}); updateAudioPlayerDOM(); return;
      }
    }

    stopExamAudio();
    let queue = audioFiles.slice();
    let startTrackIdx = 0;
    if (mode === 0 && audioFiles[0]) { queue = [audioFiles[0]]; startTrackIdx = 0; }
    else if (mode === 1 && audioFiles[1]) { queue = [audioFiles[1]]; startTrackIdx = 1; }

    let qIdx = 0;
    st.key = curAudioKey; st.el = el; st.playing = true; st.pausedAt = 0; st.trackIdx = startTrackIdx;

    const playCurrentInQueue = () => {
      if (qIdx >= queue.length) { st.playing = false; st.pausedAt = 0; updateAudioPlayerDOM(); return; }
      st.trackIdx = (mode === undefined) ? qIdx : startTrackIdx;
      el.src = queue[qIdx];
      el.currentTime = 0;
      el.ontimeupdate = () => updateAudioPlayerDOM();
      el.onloadedmetadata = () => updateAudioPlayerDOM();
      el.onended = () => {
        qIdx++;
        if (qIdx < queue.length) playCurrentInQueue();
        else { st.playing = false; st.pausedAt = 0; updateAudioPlayerDOM(); }
      };
      el.onerror = () => {
        st.playing = false;
        const segs = curQ.dialogueSegments && curQ.dialogueSegments.length ? curQ.dialogueSegments : (curQ.dialogue || curQ.audio);
        if (segs) playDialogueAudio(segs, 0.9);
      };
      updateAudioPlayerDOM();
      const playP = el.play();
      if (playP && typeof playP.catch === "function") {
        playP.catch(() => { st.playing = false; updateAudioPlayerDOM(); });
      }
    };
    playCurrentInQueue();
  }

  function formatReadingContextHTML(q) {
    if (!q.context) return "";
    let html = esc(q.context);
    if (q.section === "reading") {
      html = html.replace(/【\s*(\d{1,2})\s*】/g, (_, numStr) => {
        const n = Number(numStr);
        if (n === qNum) {
          return `<span class="inline-flex items-center px-2 py-0.5 mx-0.5 rounded-md bg-primary text-white font-code font-bold text-sm">【 ${n} 】</span>`;
        }
        const refQ = readingQs.find((rq, idx) => (rq.qNum || (idx + 1)) === n);
        const ansIdx = refQ ? exam.answers[refQ.id] : exam.answers[listeningQs.length + n];
        const filled = ansIdx !== undefined ? ` (${["A","B","C","D"][ansIdx]})` : "";
        return `<span class="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded bg-surface-container-high text-primary font-code font-semibold text-xs border border-primary/20">【${n}${filled}】</span>`;
      });
    }
    return html;
  }

  const renderQGrid = (qs, isListen) => qs.map((q) => {
    const idx = curTest.questions.indexOf(q);
    const isCurrent = idx === exam.curQuestionIdx;
    const hasAns = exam.answers[q.id] !== undefined;
    const isFlagged = exam.flagged && exam.flagged[q.id];
    const isCorrect = exam.answers[q.id] === q.ans;
    let cls = "bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest";
    if (isCurrent) cls = isListen ? "bg-primary-container text-on-primary font-bold shadow-sm" : "bg-secondary text-white font-bold shadow-sm";
    else if (isFlagged) cls = "bg-amber-subtle text-tertiary-container font-bold";
    else if (hasAns) {
      cls = exam.isExamMode
        ? "bg-cinnabar-subtle text-primary font-semibold"
        : (isCorrect ? "bg-jade-subtle text-secondary font-bold border border-secondary/30" : "bg-cinnabar-subtle text-primary font-bold border border-primary/30");
    }
    const nLabel = q.qNum || (isListen ? q.id : (q.id > 50 ? q.id - 50 : q.id));
    return `<button type="button" class="h-9 rounded-lg ${cls} font-code text-xs flex items-center justify-center relative transition-all cursor-pointer" data-jump-q="${idx}" title="${isListen ? 'Nghe' : 'Đọc'} câu ${nLabel}">${nLabel < 10 ? "0" + nLabel : nLabel}${isFlagged ? '<span class="w-1.5 h-1.5 rounded-full bg-tertiary absolute top-0.5 right-0.5"></span>' : ''}</button>`;
  }).join("");

  const totalPct = Math.round((totalDone / Math.max(1, totalQ)) * 100);
  const secTotal = curQ.section === "listening" ? listeningQs.length : readingQs.length;
  const fontSizeCur = exam.fontSizeClass || "text-headline-md";

  setView(`
    <div class="max-w-7xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-md w-full">
      <!-- Single Compact Exam Header (Band Level -> Đề 1..5 + Controls) -->
      <header class="bg-paper-card rounded-2xl p-space-md border border-border-subtle shadow-sm flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 flex-wrap">
            <h1 class="font-display text-xl md:text-2xl font-bold text-on-surface font-serif m-0">Thi thử TOCFL</h1>
            <span class="px-2.5 py-0.5 rounded-full bg-primary-container text-on-primary font-code text-xs font-bold">Band B · B1–B2</span>
            ${exam.subview === 'review' ? `<span class="px-2.5 py-0.5 rounded-full bg-amber-subtle text-tertiary-container font-code text-xs font-semibold flex items-center gap-1">
              <span class="material-symbols-outlined text-[14px]">timer</span>
              <span id="examTimerDisplay">${timerStr}</span>
            </span>` : ""}
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            ${exam.subview === 'review' ? `<button type="button" class="min-h-[38px] px-3 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-sm font-semibold flex items-center gap-1 cursor-pointer" id="tabOverviewBtn"><span class="material-symbols-outlined text-[18px]">arrow_back</span>Danh sách đề</button>` : ""}
            <button type="button" class="min-h-[38px] px-3 py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface text-xs font-semibold border border-border-subtle flex items-center gap-1.5 cursor-pointer" id="btnOpenHistory">
              <span class="material-symbols-outlined text-primary text-[18px]">history</span>
              <span>Lịch sử (${exam.history.length})</span>
            </button>
            ${exam.subview !== 'review' ? "" : exam.isExamMode ? `
              <button type="button" class="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-primary-container text-on-primary hover:bg-primary text-xs font-bold shadow-sm cursor-pointer" id="btnSubmitExam">Nộp bài</button>
            ` : `
              <button type="button" class="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-secondary text-white text-xs font-bold shadow-sm cursor-pointer" id="btnRetakeExam">Làm lại</button>
            `}
          </div>
        </div>

        <!-- Inline Band B -> Đề 1..5 Pills -->
        <div class="${exam.subview === 'review' ? 'flex' : 'hidden'} flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-xs font-semibold text-on-surface-variant mr-1">Band B:</span>
            ${displayTests.map((t, i) => `
              <button type="button" class="min-h-[34px] px-3 py-1 rounded-full text-xs font-code font-semibold transition-all cursor-pointer ${t.id === curTest.id ? 'bg-primary-container text-on-primary shadow-sm' : 'bg-paper-base text-on-surface-variant hover:bg-surface-container border border-border-subtle'}" data-quick-test="${esc(t.id)}">
                Đề ${i + 1}
              </button>
            `).join("")}
          </div>
          <span class="text-xs font-code text-on-surface-variant">Đã chọn ${totalDone}/${totalQ} (${totalPct}%)</span>
        </div>
      </header>

      <!-- SUBVIEW 1: OVERVIEW (BAND B -> ĐỀ 1..5) -->
      <div class="${exam.subview === 'overview' ? 'flex' : 'hidden'} flex-col gap-4" id="viewOverview">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold text-on-surface-variant uppercase tracking-wide flex items-center gap-1.5">
            <span class="w-1.5 h-4 rounded-full bg-primary-container inline-block"></span>
            Band B · 進階級 (B1) &amp; 高階級 (B2) — ${displayTests.length} đề chính thức Phồn thể
          </span>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-space-md">
          ${displayTests.map((t, idx) => {
            const ts = (exam.byTest && exam.byTest[t.id]) ? exam.byTest[t.id] : { answers: {} };
            const tAns = ts.answers || {};
            const lQs = t.questions.filter(q => q.section === "listening");
            const rQs = t.questions.filter(q => q.section !== "listening");
            const lDone = lQs.filter(q => tAns[q.id] !== undefined).length;
            const rDone = rQs.filter(q => tAns[q.id] !== undefined).length;
            return `
              <div class="bg-paper-card p-space-md rounded-2xl border ${t.id === curTest.id ? 'border-primary' : 'border-border-subtle'} shadow-sm flex flex-col justify-between gap-3">
                <div>
                  <div class="flex items-center justify-between mb-1">
                    <span class="px-2 py-0.5 rounded bg-cinnabar-subtle text-primary font-code text-xs font-bold">Band B · Đề ${idx + 1}</span>
                    <span class="font-code text-xs text-on-surface-variant">${lDone + rDone}/${t.questions.length} câu</span>
                  </div>
                  <h3 class="font-headline-md text-base font-bold text-on-surface m-0 mt-1">${esc(t.title)}</h3>
                  <div class="grid grid-cols-2 gap-2 mt-2.5 text-xs">
                    <div class="p-2.5 rounded-lg bg-paper-base border border-border-subtle">
                      <span class="text-primary font-semibold block">Nghe hiểu</span>
                      <span class="font-code text-on-surface">${lDone}/${lQs.length} câu</span>
                    </div>
                    <div class="p-2.5 rounded-lg bg-paper-base border border-border-subtle">
                      <span class="text-secondary font-semibold block">Đọc hiểu</span>
                      <span class="font-code text-on-surface">${rDone}/${rQs.length} câu</span>
                    </div>
                  </div>
                </div>
                <div class="flex flex-col gap-2">
                  <div class="grid grid-cols-2 gap-2">
                    <button type="button" class="min-h-[42px] py-2 px-3 rounded-lg bg-cinnabar-subtle hover:bg-primary-container hover:text-white text-primary border border-border-subtle text-xs font-semibold cursor-pointer transition-colors" data-start-exam="${esc(t.id)}" data-start-sec="listening">Làm phần Nghe</button>
                    <button type="button" class="min-h-[42px] py-2 px-3 rounded-lg bg-jade-subtle hover:bg-secondary hover:text-white text-secondary border border-border-subtle text-xs font-semibold cursor-pointer transition-colors" data-start-exam="${esc(t.id)}" data-start-sec="reading">Làm phần Đọc</button>
                  </div>
                  <button type="button" class="w-full min-h-[40px] py-2 px-3 rounded-lg bg-paper-base hover:bg-surface-container text-on-surface-variant text-xs font-medium border border-border-subtle cursor-pointer transition-colors" data-review-exam="${esc(t.id)}">Xem đáp án &amp; lời thoại</button>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>

      <!-- SUBVIEW 2: EXAM WORKSTATION -->
      <div class="${exam.subview === 'review' ? 'flex' : 'hidden'} flex-col gap-space-md" id="viewReview">
        ${exam.lastResult && exam.lastResult.testId === curTest.id && !exam.isExamMode ? `
          <div class="bg-paper-card p-space-md rounded-2xl border-2 border-secondary shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
            <div>
              <span class="px-2 py-0.5 rounded-full bg-secondary text-white text-xs font-bold">KẾT QUẢ SC-TOP</span>
              <span class="font-headline-md text-sm font-bold text-on-surface ml-2">${esc(exam.lastResult.level)}</span>
              <p class="text-xs text-on-surface-variant mt-1 mb-0">
                Đúng <strong>${exam.lastResult.score}/${exam.lastResult.total}</strong> (${exam.lastResult.pct}%) ·
                Nghe: <strong>${exam.lastResult.listenScaled}/80</strong> (${exam.lastResult.listenCorrect}/${listeningQs.length}) ·
                Đọc: <strong>${exam.lastResult.readScaled}/80</strong> (${exam.lastResult.readCorrect}/${readingQs.length})
              </p>
            </div>
            <button type="button" class="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-primary-container hover:bg-primary text-white text-xs font-bold cursor-pointer shrink-0" id="btnRetakeFromBanner">Làm lại đề này</button>
          </div>
        ` : ''}

        <!-- Compact 2-Section Switcher (Nghe | Đọc) -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button type="button" id="btnSwitchListening" class="min-h-[44px] flex items-center justify-between px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-all cursor-pointer ${curQ.section === 'listening' ? 'bg-cinnabar-subtle border-primary text-primary' : 'bg-paper-card border-border-subtle text-on-surface-variant hover:bg-surface-container-low'}">
            <span class="flex items-center gap-1.5 whitespace-nowrap"><span class="material-symbols-outlined text-[18px]">headphones</span> Phần 1: Nghe hiểu</span>
            <span class="font-code text-xs shrink-0">${doneListening}/${listeningQs.length}</span>
          </button>
          <button type="button" id="btnSwitchReading" class="min-h-[44px] flex items-center justify-between px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-all cursor-pointer ${curQ.section !== 'listening' ? 'bg-jade-subtle border-secondary text-secondary' : 'bg-paper-card border-border-subtle text-on-surface-variant hover:bg-surface-container-low'}">
            <span class="flex items-center gap-1.5 whitespace-nowrap"><span class="material-symbols-outlined text-[18px]">menu_book</span> Phần 2: Đọc hiểu</span>
            <span class="font-code text-xs shrink-0">${doneReading}/${readingQs.length}</span>
          </button>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-space-md items-start">
          <!-- LEFT COLUMN: Question & Audio/Reading -->
          <section class="lg:col-span-8 flex flex-col gap-space-md">
            <div class="bg-paper-card rounded-2xl p-4 sm:p-space-lg shadow-sm border border-border-subtle flex flex-col gap-space-md">
              <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border-subtle">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="px-2.5 py-0.5 rounded-full ${curQ.section === 'listening' ? 'bg-cinnabar-subtle text-primary' : 'bg-jade-subtle text-secondary'} font-code text-xs font-bold">
                    ${curQ.section === 'listening' ? 'NGHE' : 'ĐỌC'} CÂU ${qNum} / ${secTotal}
                  </span>
                  <span class="text-xs text-on-surface-variant">${esc(curQ.part)}</span>
                </div>
                <button type="button" id="btnToggleRevealQ" class="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1 ${showAnswerBox ? 'bg-jade-subtle border-secondary text-secondary' : 'bg-paper-base border-border-subtle text-on-surface-variant hover:text-on-surface'}">
                  <span class="material-symbols-outlined text-[15px]">${showAnswerBox ? 'visibility_off' : 'visibility'}</span>
                  <span>${showAnswerBox ? 'Ẩn đáp án' : (curQ.section === 'listening' ? 'Đáp án &amp; Lời thoại' : 'Xem đáp án')}</span>
                </button>
              </div>

              <!-- Listening MP3 Audio Box (click-speaker-only, zero auto-play) -->
              ${curQ.section === 'listening' ? `
                <div class="bg-surface-container-low rounded-xl p-3.5 flex flex-col gap-2.5 border border-border-subtle">
                  <div class="flex items-center gap-3">
                    <button type="button" class="w-11 h-11 rounded-full bg-primary-container text-on-primary flex items-center justify-center shadow-sm hover:bg-primary active:scale-95 shrink-0 cursor-pointer" id="btn-play-exam-audio" title="Ấn vào loa để phát / tạm dừng câu ${qNum}" aria-label="Phát audio câu ${qNum}">
                      <span class="material-symbols-outlined text-[24px]" id="exam-audio-icon">volume_up</span>
                    </button>
                    <div class="flex-1 flex flex-col gap-1 min-w-0">
                      <div class="h-9 w-full flex items-center px-3 bg-paper-card rounded-lg overflow-hidden relative cursor-pointer border border-border-subtle" id="exam-audio-wave">
                        <div class="absolute left-0 top-0 bottom-0 bg-cinnabar-subtle transition-all duration-150" id="exam-audio-bar" style="width: 0%;"></div>
                        <span class="relative z-10 text-xs font-medium text-on-surface truncate" id="exam-audio-status">Bấm vào loa để nghe câu ${qNum}</span>
                      </div>
                      <div class="flex justify-between text-xs font-code text-on-surface-variant px-0.5">
                        <span class="truncate">Âm thanh chuẩn SC-TOP · Câu ${qNum}</span>
                        <span id="exam-audio-time" class="shrink-0">00:00 / --:--</span>
                      </div>
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5">
                    ${hasTwoTracks ? `
                      <button type="button" class="min-h-[36px] px-2.5 py-1 rounded-lg bg-paper-card hover:bg-surface-container text-on-surface text-xs font-medium border border-border-subtle cursor-pointer" data-play-track="0">1. Đoạn nói</button>
                      <button type="button" class="min-h-[36px] px-2.5 py-1 rounded-lg bg-paper-card hover:bg-surface-container text-on-surface text-xs font-medium border border-border-subtle cursor-pointer" data-play-track="1">2. Câu hỏi ${qNum}</button>
                    ` : ''}
                    <button type="button" class="min-h-[36px] px-2.5 py-1 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface-variant text-xs font-medium cursor-pointer" data-play-track="restart">Phát lại</button>
                  </div>
                </div>
              ` : ''}

              <!-- Reading Passage / Graphic (preserves white paper backing for scanned diagrams in dark mode) -->
              ${curQ.section !== 'listening' && (curQ.image || curQ.context) ? `
                <div class="bg-paper-base p-3.5 rounded-xl border border-border-subtle flex flex-col gap-3">
                  ${curQ.image ? `
                    <div class="w-full overflow-x-auto exam-img-paper rounded-lg p-2 border border-border-subtle">
                      <img src="${esc(curQ.image)}" alt="Ngữ liệu câu ${qNum}" class="max-w-full h-auto mx-auto rounded" loading="eager">
                    </div>
                  ` : ''}
                  ${curQ.context && (!curQ.image || curQ.id === 86 || curQ.id === 87) ? `
                    <div class="font-serif ${fontSizeCur === 'text-headline-lg' ? 'text-xl leading-loose' : (fontSizeCur === 'text-body-lg' ? 'text-sm leading-relaxed' : 'text-base leading-relaxed')} text-on-surface whitespace-pre-wrap">${formatReadingContextHTML(curQ)}</div>
                  ` : (curQ.context ? `
                    <details class="text-xs text-on-surface-variant">
                      <summary class="cursor-pointer font-semibold text-secondary hover:underline">Xem văn bản trích xuất (文字版)</summary>
                      <div class="mt-2 p-3 rounded-lg bg-paper-card font-serif text-sm text-on-surface whitespace-pre-wrap leading-relaxed">${formatReadingContextHTML(curQ)}</div>
                    </details>
                  ` : '')}
                </div>
              ` : ''}

              <!-- Question Stem -->
              <div class="flex items-start gap-2">
                <span class="font-code text-lg text-primary font-bold">${qNum}.</span>
                <h2 class="font-serif ${fontSizeCur === 'text-headline-lg' ? 'text-2xl' : (fontSizeCur === 'text-body-lg' ? 'text-base' : 'text-xl')} text-on-surface font-bold leading-snug m-0" id="target-question-text" lang="zh-Hant">${esc(curQ.q)}</h2>
              </div>

              <!-- 4 Keyboard-Accessible Options -->
              <div class="flex flex-col gap-2" id="mcq-options-container" role="radiogroup" aria-label="Đáp án câu ${qNum}">
                ${curQ.options.map((opt, optIdx) => {
                  const letter = ["A", "B", "C", "D"][optIdx];
                  const isSelected = exam.answers[curQ.id] === optIdx;
                  const isCorrect = curQ.ans === optIdx;
                  let optClass = "bg-paper-base hover:bg-surface-container-low border-border-subtle text-on-surface";
                  if (!showAnswerBox) {
                    if (isSelected) optClass = "bg-cinnabar-subtle border-primary text-on-surface font-semibold";
                  } else {
                    if (isCorrect) optClass = "bg-jade-subtle border-secondary text-secondary font-bold";
                    else if (isSelected && !isCorrect) optClass = "bg-cinnabar-subtle border-primary text-primary font-bold";
                  }
                  return `
                    <button type="button" role="radio" aria-checked="${isSelected ? 'true' : 'false'}" class="w-full text-left flex items-start gap-3 p-3 rounded-xl border transition-all ${exam.isExamMode ? 'cursor-pointer' : 'cursor-default'} ${optClass}" data-select-opt="${optIdx}" ${!exam.isExamMode ? 'aria-disabled="true"' : ''}>
                      <span class="mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${isSelected ? 'border-primary bg-primary-container text-white' : 'border-outline'}">
                        ${isSelected ? '<span class="w-2 h-2 rounded-full bg-white radio-dot-white"></span>' : ''}
                      </span>
                      <span class="font-code font-bold ${isSelected ? 'text-primary' : 'text-on-surface-variant'}">${letter}.</span>
                      <span class="font-serif text-base text-on-surface flex-1" lang="zh-Hant">${esc(opt)}</span>
                      ${showAnswerBox && isCorrect ? '<span class="material-symbols-outlined text-secondary text-[18px] shrink-0">check_circle</span>' : ''}
                      ${showAnswerBox && isSelected && !isCorrect ? '<span class="material-symbols-outlined text-primary text-[18px] shrink-0">cancel</span>' : ''}
                    </button>
                  `;
                }).join("")}
              </div>

              <!-- Answer & Transcript -->
              ${showAnswerBox ? `
                <div class="p-3.5 rounded-xl bg-jade-subtle border border-border-subtle flex flex-col gap-1.5 text-xs">
                  <div class="text-secondary font-bold">Đáp án đúng: (${curQ.ansChar || ["A","B","C","D"][curQ.ans]}) ${esc(curQ.options[curQ.ans] || "")}</div>
                  ${curQ.explain ? `<p class="text-on-surface leading-relaxed m-0">${esc(curQ.explain)}</p>` : ''}
                  ${curQ.dialogue ? `
                    <div class="mt-1.5 pt-1.5 border-t border-border-subtle">
                      <span class="font-bold text-secondary block mb-1">Lời thoại (聽力文本):</span>
                      <p class="font-serif text-sm text-on-surface whitespace-pre-wrap leading-relaxed m-0" lang="zh-Hant">${esc(curQ.dialogue)}</p>
                    </div>
                  ` : ''}
                </div>
              ` : ''}

              <!-- Prev / Flag / Next -->
              <div class="flex items-center justify-between gap-2 pt-3 border-t border-border-subtle flex-wrap">
                <button type="button" class="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-semibold flex items-center gap-1 cursor-pointer ${exam.curQuestionIdx === 0 ? 'opacity-40 cursor-not-allowed' : ''}" id="btnPrevQ" ${exam.curQuestionIdx === 0 ? 'disabled' : ''}>
                  <span class="material-symbols-outlined text-[16px]">arrow_back</span> Câu trước
                </button>
                <button type="button" class="min-h-[40px] px-3 py-2 rounded-lg ${exam.flagged && exam.flagged[curQ.id] ? 'bg-amber-subtle text-tertiary-container font-semibold' : 'bg-surface-container text-on-surface'} text-xs flex items-center gap-1 cursor-pointer" id="flag-btn">
                  <span class="material-symbols-outlined text-[16px]" style="font-variation-settings: 'FILL' ${exam.flagged && exam.flagged[curQ.id] ? 1 : 0};">flag</span>
                  <span>${exam.flagged && exam.flagged[curQ.id] ? 'Đã đánh dấu' : 'Đánh dấu'}</span>
                </button>
                <button type="button" class="min-h-[40px] px-4 py-2 rounded-lg bg-primary-container hover:bg-primary text-on-primary text-xs font-semibold flex items-center gap-1 cursor-pointer ${exam.curQuestionIdx >= totalQ - 1 ? 'opacity-40 cursor-not-allowed' : ''}" id="btnNextQ" ${exam.curQuestionIdx >= totalQ - 1 ? 'disabled' : ''}>
                  Câu tiếp <span class="material-symbols-outlined text-[16px]">arrow_forward</span>
                </button>
              </div>
            </div>
          </section>

          <!-- RIGHT COLUMN: Compact Answer Sheet + Utilities -->
          <aside class="lg:col-span-4 flex flex-col gap-space-md">
            <div class="bg-paper-card p-space-md rounded-2xl shadow-sm border border-border-subtle flex flex-col gap-3">
              <div class="flex items-center justify-between flex-wrap gap-2">
                <h3 class="font-headline-md text-sm font-bold text-on-surface m-0">Phiếu trả lời (${totalDone}/${totalQ})</h3>
                <div class="flex items-center gap-1 bg-surface-container p-0.5 rounded-lg text-xs">
                  <button type="button" class="px-2 py-1 rounded font-semibold cursor-pointer ${activeSheetSec === 'listening' ? 'bg-paper-card text-primary shadow-sm' : 'text-on-surface-variant'}" data-sheet-sec="listening">Nghe (${doneListening}/${listeningQs.length})</button>
                  <button type="button" class="px-2 py-1 rounded font-semibold cursor-pointer ${activeSheetSec === 'reading' ? 'bg-paper-card text-secondary shadow-sm' : 'text-on-surface-variant'}" data-sheet-sec="reading">Đọc (${doneReading}/${readingQs.length})</button>
                </div>
              </div>
              <div class="grid grid-cols-5 sm:grid-cols-10 lg:grid-cols-5 gap-1.5">
                ${activeSheetSec === 'listening' ? renderQGrid(listeningQs, true) : renderQGrid(readingQs, false)}
              </div>
              <div class="flex items-center justify-between gap-2 pt-2 border-t border-border-subtle">
                <button type="button" class="min-h-[40px] flex-1 py-1.5 px-2.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-medium cursor-pointer" id="btn-unanswered-filter">Câu chưa làm (${totalUnanswered})</button>
                ${exam.isExamMode ? `<button type="button" class="min-h-[40px] flex-1 py-1.5 px-2.5 rounded-lg bg-primary-container hover:bg-primary text-on-primary text-xs font-bold cursor-pointer" id="btn-final-submit">Nộp bài</button>` : ""}
              </div>
            </div>

            <div class="bg-paper-card p-space-md rounded-2xl shadow-sm border border-border-subtle flex flex-col gap-2.5 text-xs">
              <div class="flex items-center justify-between gap-2">
                <span class="text-on-surface-variant font-medium">Cỡ chữ đề thi</span>
                <div class="flex items-center gap-1">
                  <button type="button" class="w-9 h-9 rounded-lg font-code font-bold cursor-pointer ${fontSizeCur === 'text-body-lg' ? 'bg-primary-container text-on-primary' : 'bg-surface-container hover:bg-surface-container-high text-on-surface'}" id="font-decrease" aria-label="Thu nhỏ chữ">A-</button>
                  <button type="button" class="px-2.5 h-9 rounded-lg font-code font-semibold cursor-pointer ${fontSizeCur === 'text-headline-md' ? 'bg-primary-container text-on-primary' : 'bg-surface-container hover:bg-surface-container-high text-on-surface'}" id="font-reset">Chuẩn</button>
                  <button type="button" class="w-9 h-9 rounded-lg font-code font-bold cursor-pointer ${fontSizeCur === 'text-headline-lg' ? 'bg-primary-container text-on-primary' : 'bg-surface-container hover:bg-surface-container-high text-on-surface'}" id="font-increase" aria-label="Phóng to chữ">A+</button>
                </div>
              </div>
              <div class="pt-2 border-t border-border-subtle text-on-surface-variant space-y-0.5">
                <div><strong>Chuẩn đạt Band B:</strong></div>
                <div>• B1 (進階級): Nghe ≥ 46/80 · Đọc ≥ 48/80</div>
                <div>• B2 (高階級): Nghe ≥ 61/80 · Đọc ≥ 64/80</div>
              </div>
            </div>
          </aside>
        </div>
      </div>

      <!-- SUBMIT CONFIRMATION MODAL -->
      <div class="fixed inset-0 z-[100] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4 hidden" id="submit-modal" role="dialog" aria-modal="true">
        <div class="bg-paper-card rounded-2xl max-w-md w-full p-space-lg shadow-2xl flex flex-col gap-4 border border-border-subtle">
          <div class="text-center">
            <h3 class="font-headline-md text-lg text-on-surface font-bold m-0">Xác nhận nộp bài ${esc(curTest.shortTitle || 'Band B')}?</h3>
            <p class="text-xs text-on-surface-variant mt-1 mb-0">Chấm điểm ${listeningQs.length} câu Nghe &amp; ${readingQs.length} câu Đọc theo thang 80 điểm chuẩn SC-TOP.</p>
          </div>
          <div class="bg-surface-container-low p-3 rounded-xl flex justify-around text-center border border-border-subtle">
            <div><span class="text-on-surface-variant text-xs block">Đã làm</span><span class="font-code text-lg font-bold text-secondary" id="modalStatAns">${totalDone}</span></div>
            <div><span class="text-on-surface-variant text-xs block">Chưa làm</span><span class="font-code text-lg font-bold text-primary" id="modalStatUnans">${totalUnanswered}</span></div>
            <div><span class="text-on-surface-variant text-xs block">Đánh dấu</span><span class="font-code text-lg font-bold text-tertiary" id="modalStatFlag">${totalFlagged}</span></div>
          </div>
          <div class="flex items-center justify-end gap-2">
            <button type="button" class="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container text-on-surface text-xs font-medium cursor-pointer" id="modal-cancel-btn">Làm tiếp</button>
            <button type="button" class="min-h-[40px] px-4 py-2 rounded-lg bg-primary-container hover:bg-primary text-on-primary text-xs font-bold cursor-pointer" id="modal-confirm-btn">Nộp bài ngay</button>
          </div>
        </div>
      </div>

      <!-- HISTORY MODAL -->
      <div class="${exam.historyModalOpen ? 'flex' : 'hidden'} fixed inset-0 z-[100] bg-black/40 backdrop-blur-sm items-center justify-center p-4" id="historyModal" role="dialog" aria-modal="true">
        <div class="bg-paper-card w-full max-w-lg rounded-2xl p-space-lg shadow-2xl flex flex-col gap-3 border border-border-subtle">
          <div class="flex items-center justify-between border-b pb-2 border-border-subtle">
            <h3 class="font-headline-md text-base text-on-surface font-bold m-0">Lịch sử giải đề TOCFL Band B</h3>
            <button type="button" class="w-9 h-9 rounded-lg hover:bg-surface-container flex items-center justify-center text-on-surface-variant cursor-pointer" id="btnCloseHistory" aria-label="Đóng lịch sử">
              <span class="material-symbols-outlined text-[20px]">close</span>
            </button>
          </div>
          <div class="max-h-[300px] overflow-y-auto flex flex-col gap-2 custom-scrollbar">
            ${exam.history.length === 0 ? `<div class="p-6 text-center text-xs text-on-surface-variant">Chưa có lượt nộp bài nào.</div>` : exam.history.map((h) => `
              <div class="p-3 rounded-xl bg-surface-container-low border border-border-subtle flex items-center justify-between gap-3 text-xs">
                <div>
                  <span class="font-bold text-on-surface">${esc(h.testTitle || "TOCFL Band B")}</span>
                  <div class="text-xs text-on-surface-variant mt-0.5">${esc(h.date)} · Đúng ${h.score}/${h.total}${h.detail ? ' · ' + esc(h.detail) : ''}</div>
                </div>
                <span class="px-2 py-0.5 rounded font-code font-bold shrink-0 ${h.pct >= 55 ? 'bg-jade-subtle text-secondary' : 'bg-cinnabar-subtle text-primary'}">${esc(h.level || '')}</span>
              </div>
            `).join("")}
          </div>
        </div>
      </div>
    </div>
  `);

  // Strictly click-speaker-only: sync DOM bar state without auto-playing
  updateAudioPlayerDOM();

  const btnPlayEx = $("#btn-play-exam-audio");
  if (btnPlayEx) btnPlayEx.onclick = () => playExamAudio();
  const waveBox = $("#exam-audio-wave");
  if (waveBox) waveBox.onclick = () => playExamAudio();
  document.querySelectorAll("[data-play-track]").forEach((btn) => {
    btn.onclick = () => {
      const tr = btn.dataset.playTrack;
      if (tr === "restart") playExamAudio("restart");
      else playExamAudio(Number(tr));
    };
  });

  if ($("#btnToggleRevealQ")) {
    $("#btnToggleRevealQ").onclick = () => {
      if (!exam.revealedQs) exam.revealedQs = {};
      exam.revealedQs[curQ.id] = !showAnswerBox;
      return VIEWS["thi-thu"]();
    };
  }

  if ($("#btnSwitchListening")) {
    $("#btnSwitchListening").onclick = () => {
      stopExamAudio();
      examGo(true);
      exam.sheetSection = "auto";
      exam.curQuestionIdx = (tState.lastListenIdx >= 0 && tState.lastListenIdx < firstReadIdx) ? tState.lastListenIdx : 0;
      return VIEWS["thi-thu"]();
    };
  }
  if ($("#btnSwitchReading")) {
    $("#btnSwitchReading").onclick = () => {
      stopExamAudio();
      examGo(true);
      exam.sheetSection = "auto";
      exam.curQuestionIdx = (tState.lastReadIdx >= firstReadIdx && tState.lastReadIdx < totalQ) ? tState.lastReadIdx : firstReadIdx;
      return VIEWS["thi-thu"]();
    };
  }

  document.querySelectorAll("[data-sheet-sec]").forEach((btn) => {
    btn.onclick = () => { exam.sheetSection = btn.dataset.sheetSec; VIEWS["thi-thu"](); };
  });

  document.querySelectorAll("[data-quick-test]").forEach((btn) => {
    btn.onclick = () => {
      stopExamAudio();
      exam.testId = btn.dataset.quickTest;
      examGo(true);
      exam.sheetSection = "auto";
      exam.curQuestionIdx = 0;
      return VIEWS["thi-thu"]();
    };
  });

  document.querySelectorAll("[data-select-opt]").forEach((card) => {
    card.onclick = () => {
      if (!exam.isExamMode) return;
      exam.answers[curQ.id] = Number(card.dataset.selectOpt);
      return VIEWS["thi-thu"]();
    };
  });

  if ($("#btnPrevQ")) {
    $("#btnPrevQ").onclick = () => {
      if (exam.curQuestionIdx > 0) { stopExamAudio(); exam.curQuestionIdx--; exam.sheetSection = "auto"; return VIEWS["thi-thu"](); }
    };
  }
  if ($("#btnNextQ")) {
    $("#btnNextQ").onclick = () => {
      if (exam.curQuestionIdx < curTest.questions.length - 1) { stopExamAudio(); exam.curQuestionIdx++; exam.sheetSection = "auto"; return VIEWS["thi-thu"](); }
    };
  }
  if ($("#flag-btn")) {
    $("#flag-btn").onclick = () => {
      if (!exam.flagged) exam.flagged = {};
      exam.flagged[curQ.id] = !exam.flagged[curQ.id];
      return VIEWS["thi-thu"]();
    };
  }
  if ($("#btn-unanswered-filter")) {
    $("#btn-unanswered-filter").onclick = () => {
      const qs = curTest.questions;
      const start = (exam.curQuestionIdx + 1) % qs.length;
      let nextUnidx = -1;
      for (let off = 0; off < qs.length; off++) {
        const i = (start + off) % qs.length;
        if (exam.answers[qs[i].id] === undefined) { nextUnidx = i; break; }
      }
      if (nextUnidx !== -1) { stopExamAudio(); exam.curQuestionIdx = nextUnidx; exam.sheetSection = "auto"; return VIEWS["thi-thu"](); }
      showToast("Bạn đã chọn đáp án cho tất cả các câu!");
    };
  }

  if ($("#font-decrease")) $("#font-decrease").onclick = () => { exam.fontSizeClass = "text-body-lg"; VIEWS["thi-thu"](); };
  if ($("#font-reset")) $("#font-reset").onclick = () => { exam.fontSizeClass = "text-headline-md"; VIEWS["thi-thu"](); };
  if ($("#font-increase")) $("#font-increase").onclick = () => { exam.fontSizeClass = "text-headline-lg"; VIEWS["thi-thu"](); };

  document.querySelectorAll("[data-jump-q]").forEach((btn) => {
    btn.onclick = () => { stopExamAudio(); exam.curQuestionIdx = Number(btn.dataset.jumpQ); exam.sheetSection = "auto"; VIEWS["thi-thu"](); };
  });

  if ($("#tabOverviewBtn")) $("#tabOverviewBtn").onclick = () => { stopExamAudio(); location.hash = "#thi-thu"; };

  document.querySelectorAll("[data-start-exam]").forEach((btn) => {
    btn.onclick = () => {
      stopExamAudio();
      const tid = btn.dataset.startExam;
      const sec = btn.dataset.startSec || "listening";
      exam.testId = tid;
      examGo(true);
      exam.sheetSection = "auto";
      exam.isExamMode = true;
      if (exam.byTest[tid]) exam.byTest[tid].isExamMode = true;
      const targetTest = displayTests.find(t => t.id === tid) || curTest;
      const rStart = targetTest.questions.findIndex(q => q.section !== "listening");
      exam.curQuestionIdx = (sec === "reading" && rStart >= 0) ? rStart : 0;
      VIEWS["thi-thu"]();
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
  });
  document.querySelectorAll("[data-review-exam]").forEach((btn) => {
    btn.onclick = () => {
      stopExamAudio();
      const tid = btn.dataset.reviewExam;
      exam.testId = tid;
      examGo(true);
      exam.sheetSection = "auto";
      exam.isExamMode = false;
      if (!exam.byTest[tid]) {
        const targetTest = displayTests.find(t => t.id === tid) || curTest;
        const firstR = targetTest.questions.findIndex(q => q.section !== "listening");
        exam.byTest[tid] = { answers: {}, flagged: {}, revealedQs: {}, lastListenIdx: 0, lastReadIdx: firstR >= 0 ? firstR : 50, timerLeft: 7200, isExamMode: false };
      } else {
        exam.byTest[tid].isExamMode = false;
      }
      exam.curQuestionIdx = 0;
      VIEWS["thi-thu"]();
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
  });

  async function doSubmitExam() {
    stopExamAudio();
    let listenCorrect = 0, readCorrect = 0;
    for (const q of listeningQs) if (exam.answers[q.id] === q.ans) listenCorrect++;
    for (const q of readingQs) if (exam.answers[q.id] === q.ans) readCorrect++;
    const correct = listenCorrect + readCorrect;
    const total = curTest.questions.length;
    const pct = Math.round((correct / Math.max(1, total)) * 100);
    const listenScaled = (curTest.scoreTableListen && curTest.scoreTableListen[String(listenCorrect)] !== undefined)
      ? curTest.scoreTableListen[String(listenCorrect)]
      : Math.round((listenCorrect / Math.max(1, listeningQs.length)) * 80);
    const readScaled = (curTest.scoreTableRead && curTest.scoreTableRead[String(readCorrect)] !== undefined)
      ? curTest.scoreTableRead[String(readCorrect)]
      : Math.round((readCorrect / Math.max(1, readingQs.length)) * 80);

    const listenBand = listenScaled >= 61 ? "B2 (高階級)" : (listenScaled >= 46 ? "B1 (進階級)" : "Chưa đạt B1");
    const readBand = readScaled >= 64 ? "B2 (高階級)" : (readScaled >= 48 ? "B1 (進階級)" : "Chưa đạt B1");
    let level = "Chưa đạt Band B";
    if (listenScaled >= 61 && readScaled >= 64) level = "Đạt TOCFL B2 (高階級 • Cấp 4)";
    else if (listenScaled >= 46 && readScaled >= 48) level = "Đạt TOCFL B1 (進階級 • Cấp 3)";
    else if (listenScaled >= 46 || readScaled >= 48) level = `Đạt 1 kỹ năng (Nghe: ${listenBand} • Đọc: ${readBand})`;

    const attempt = {
      testId: curTest.id,
      testTitle: curTest.title,
      date: new Date().toLocaleDateString("vi-VN") + " " + new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }),
      score: correct,
      total,
      pct,
      listenCorrect,
      readCorrect,
      listenScaled,
      readScaled,
      listenBand,
      readBand,
      detail: `Nghe ${listenScaled}/80 (${listenCorrect}/${listeningQs.length}) • Đọc ${readScaled}/80 (${readCorrect}/${readingQs.length})`,
      level
    };

    exam.lastResult = attempt;
    exam.history = exam.history || [];
    exam.history.unshift(attempt);
    exam.isExamMode = false;
    tState.isExamMode = false;
    try { await Store.put("kv", "tocfl_history", exam.history); } catch (e) {}

    VIEWS["thi-thu"]();
  }

  const resetCurrentExam = () => {
    stopExamAudio();
    exam.isExamMode = true;
    tState.isExamMode = true;
    exam.curQuestionIdx = 0;
    exam.sheetSection = "auto";
    tState.answers = exam.answers = {};
    tState.flagged = exam.flagged = {};
    tState.revealedQs = exam.revealedQs = {};
    tState.timerLeft = exam.timerLeft = 7200;
    exam.lastResult = null;
    VIEWS["thi-thu"]();
  };

  if ($("#btnRetakeExam")) $("#btnRetakeExam").onclick = resetCurrentExam;
  if ($("#btnRetakeFromBanner")) $("#btnRetakeFromBanner").onclick = resetCurrentExam;
  if ($("#btnOpenHistory")) $("#btnOpenHistory").onclick = () => { exam.historyModalOpen = true; VIEWS["thi-thu"](); };
  if ($("#btnCloseHistory")) $("#btnCloseHistory").onclick = () => { exam.historyModalOpen = false; VIEWS["thi-thu"](); };

  if (window._tocflTimerInterval) {
    clearInterval(window._tocflTimerInterval);
    window._tocflTimerInterval = null;
  }
  if (exam.subview === "review" && exam.isExamMode && exam.timerLeft > 0) {
    window._tocflTimerInterval = setInterval(() => {
      if (!location.hash.startsWith("#thi-thu/") || !exam.isExamMode) {
        clearInterval(window._tocflTimerInterval);
        return;
      }
      exam.timerLeft--;
      tState.timerLeft = exam.timerLeft;
      if (exam.timerLeft <= 0) {
        clearInterval(window._tocflTimerInterval);
        doSubmitExam();
        return;
      }
      const m = Math.floor(exam.timerLeft / 60);
      const s = exam.timerLeft % 60;
      const display = document.getElementById("examTimerDisplay");
      if (display) display.textContent = `${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
    }, 1000);
  }

  const submitModal = $("#submit-modal");
  const historyModal = $("#historyModal");
  if (submitModal) submitModal.onclick = (e) => { if (e.target === submitModal) submitModal.classList.add("hidden"); };
  if (historyModal) historyModal.onclick = (e) => { if (e.target === historyModal) { exam.historyModalOpen = false; VIEWS["thi-thu"](); } };
  if ($("#modal-cancel-btn")) $("#modal-cancel-btn").onclick = () => { if (submitModal) submitModal.classList.add("hidden"); };
  if ($("#modal-confirm-btn")) $("#modal-confirm-btn").onclick = () => { if (submitModal) submitModal.classList.add("hidden"); return doSubmitExam(); };

  async function promptSubmitModal() {
    if ($("#modalStatAns")) $("#modalStatAns").textContent = totalDone;
    if ($("#modalStatUnans")) $("#modalStatUnans").textContent = totalUnanswered;
    if ($("#modalStatFlag")) $("#modalStatFlag").textContent = totalFlagged;
    if (submitModal && submitModal.classList) submitModal.classList.remove("hidden");
    if (typeof document !== "undefined" && !document.body) await doSubmitExam();
  }

  if ($("#btn-final-submit")) $("#btn-final-submit").onclick = promptSubmitModal;
  if ($("#btnSubmitExam")) $("#btnSubmitExam").onclick = promptSubmitModal;

  window.onkeydown = (e) => {
    if (e.key === "Escape") {
      if (submitModal && !submitModal.classList.contains("hidden")) { submitModal.classList.add("hidden"); return; }
      if (exam.historyModalOpen) { exam.historyModalOpen = false; VIEWS["thi-thu"](); return; }
    }
    if (!location.hash.startsWith("#thi-thu/")) return;
    if (e.key === "Shift" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      playExamAudio();
    }
  };
};

function examGo(inExam) {
  const h = inExam ? "#thi-thu/lam" : "#thi-thu";
  if (location.hash !== h) history.pushState(null, "", h);
  if (S.exam) S.exam.subview = inExam ? "review" : "overview";
}
window.examQuickStart = (testId, section) => {
  stopExamAudio();
  if (!S.exam) S.exam = { byTest: {} };
  if (!S.exam.byTest) S.exam.byTest = {};
  S.exam.testId = testId;
  examGo(true);
  S.exam.isExamMode = true;
  if (S.exam.byTest[testId]) S.exam.byTest[testId].isExamMode = true;
  S.exam.sheetSection = "auto";
  S.exam.pendingSection = section || "listening";
  VIEWS["thi-thu"]();
};

// =========================================================================
// 8. NHẬP TỪ HÀNG LOẠT & HỘP THƯ + 9. CÀI ĐẶT HỆ THỐNG (Exact Stitch Design)
// =========================================================================
VIEWS["nhap"] = () => {
  const inboxCount = S.inbox ? S.inbox.size : 0;

  setView(`
    <div class="relative w-full max-w-6xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-lg">
      ${renderDictWorkspaceHeader("import")}

      <!-- ================= BATCH & SINGLE IMPORT WORKSPACE ================= -->
      <div class="flex flex-col gap-space-lg" id="section-import">
        <!-- Compact Section Jump Pills -->
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <button type="button" class="dict-quick-chip min-h-[38px] px-3.5" data-jump-nhap="single">
            <span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">add_task</span>
            <span>Nhập nhanh 1 từ</span>
          </button>
          <button type="button" class="dict-quick-chip min-h-[38px] px-3.5" data-jump-nhap="batch">
            <span class="material-symbols-outlined text-[16px] text-secondary" aria-hidden="true">content_paste</span>
            <span>Dán danh sách nhiều từ</span>
          </button>
          <button type="button" class="dict-quick-chip min-h-[38px] px-3.5" data-jump-nhap="inbox">
            <span class="material-symbols-outlined text-[16px] text-tertiary" aria-hidden="true">inbox</span>
            <span>Hộp thư đã lưu (<span id="jump-inbox-count">${fmt(inboxCount)}</span>)</span>
          </button>
        </div>

        <!-- Quick Single-Word Input Card (Preserves #f, #w, #check, #where, #note, #save, #msg) -->
        <div class="dict-panel-card tier-personal p-4 sm:p-space-lg flex flex-col gap-space-md" id="card-single-import">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <div class="flex items-center gap-2">
              <span class="dict-step-badge">＋</span>
              <h2 class="font-headline-md text-lg font-bold text-on-surface m-0 font-serif">Nhập nhanh 1 từ mới</h2>
            </div>
            <span class="home-band-status-pill bg-jade-subtle text-secondary">Tự động tạo thẻ SRS</span>
          </div>

          <form class="flex flex-col gap-space-md" id="f" autocomplete="off">
            <div class="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <label class="flex flex-col gap-1.5">
                <span class="text-xs font-semibold text-on-surface-variant">Từ mới (chữ Hán Phồn/Giản thể):</span>
                <input id="w" class="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-paper-base border border-border-subtle text-xl font-serif text-on-surface focus:outline-none focus:border-primary" placeholder="Ví dụ：機會, 買單, 捷運..." maxlength="16">
              </label>
              <label class="flex flex-col gap-1.5">
                <span class="text-xs font-semibold text-on-surface-variant">Gặp ở đâu (ngữ cảnh):</span>
                <input id="where" placeholder="Podcast, lớp học, phim Đài Loan..." maxlength="60" class="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-paper-base border border-border-subtle text-sm text-on-surface focus:outline-none focus:border-primary">
              </label>
              <label class="flex flex-col gap-1.5">
                <span class="text-xs font-semibold text-on-surface-variant">Ghi chú thêm / Nghĩa tiếng Việt:</span>
                <input id="note" placeholder="Ý nghĩa trong tình huống này..." maxlength="200" class="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-paper-base border border-border-subtle text-sm text-on-surface focus:outline-none focus:border-primary">
              </label>
            </div>

            <div class="p-3 rounded-xl bg-surface-container-low border border-border-subtle text-xs text-on-surface-variant font-medium" id="check" role="status">
              Gõ một từ chữ Hán (hỗ trợ tự chuyển Giản → Phồn thể) để kiểm tra với kho TOCFL &amp; Từ điển.
            </div>

            <div class="flex items-center justify-between pt-1 flex-wrap gap-2">
              <div class="text-xs font-semibold" id="msg" role="status"></div>
              <button class="min-h-[42px] px-5 py-2.5 rounded-xl bg-primary-container text-white font-semibold text-xs hover:bg-primary transition-colors shadow-sm disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5" id="save" type="submit" disabled>
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">add_task</span>
                <span>Lưu &amp; Đồng bộ vào Lịch học</span>
              </button>
            </div>
          </form>
        </div>

        <!-- Main Batch Ingestion Workspace (6+6 Cols) -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-space-lg" id="card-batch-import">
          <!-- Left Editor Box (6 cols) -->
          <div class="lg:col-span-6 dict-panel-card tier-b p-4 sm:p-space-lg flex flex-col gap-3.5">
            <div class="flex items-center justify-between flex-wrap gap-2">
              <div class="flex items-center gap-2">
                <span class="dict-step-badge">1</span>
                <span class="font-headline-md text-base font-bold text-on-surface font-serif">Dán danh sách hàng loạt</span>
              </div>
              <div class="flex items-center gap-1.5">
                <button type="button" class="min-h-[36px] px-3 py-1 rounded-lg bg-amber-subtle text-tertiary hover:bg-surface-container-high font-label-sm text-xs font-semibold transition-colors" id="btn-batch-sample">
                  Điền mẫu ví dụ
                </button>
                <button type="button" class="min-h-[36px] px-3 py-1 rounded-lg bg-paper-base text-on-surface-variant hover:text-on-surface border border-border-subtle font-label-sm text-xs transition-colors" id="btn-batch-clear">
                  Xóa trắng
                </button>
              </div>
            </div>
            <div class="relative flex-1">
              <textarea class="w-full h-full min-h-[190px] p-3.5 rounded-xl bg-paper-base border border-border-subtle text-on-surface text-sm focus:outline-none focus:border-primary placeholder:text-outline resize-y leading-relaxed" id="batch-textarea" rows="7" placeholder="Dán danh sách từ của bạn vào đây (mỗi dòng 1 từ, vd: 1. 璀璨 - rực rỡ lấp lánh)..."></textarea>
            </div>
            <div class="flex items-center justify-between flex-wrap gap-2 pt-1">
              <span class="font-body-sm text-xs text-on-surface-variant" id="batch-detect-count">Đã phát hiện: <strong>0 mục từ</strong></span>
              <button type="button" class="min-h-[42px] px-4 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary font-label-md text-xs font-semibold transition-all shadow-sm inline-flex items-center gap-1.5" id="btn-batch-parse">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">auto_fix_high</span>
                <span>Chuẩn hóa &amp; Xem trước</span>
              </button>
            </div>
          </div>

          <!-- Right Preview & Validation Table (6 cols) -->
          <div class="lg:col-span-6 dict-panel-card tier-a p-4 sm:p-space-lg flex flex-col gap-3.5">
            <div class="flex items-center justify-between flex-wrap gap-2">
              <div class="flex items-center gap-2">
                <span class="dict-step-badge">2</span>
                <span class="font-headline-md text-base font-bold text-on-surface font-serif" id="batch-preview-title">Kết quả chuẩn hóa</span>
              </div>
              <span class="home-band-status-pill bg-jade-subtle text-secondary">Sẵn sàng nhập sổ</span>
            </div>
            <div class="overflow-x-auto rounded-xl bg-paper-base border border-border-subtle flex-1">
              <table class="w-full min-w-[440px] text-left font-body-sm text-xs sm:text-sm">
                <thead class="bg-surface-container font-label-sm text-xs text-on-surface-variant">
                  <tr>
                    <th class="p-2.5 pl-3.5 whitespace-nowrap">Chữ Phồn thể</th>
                    <th class="p-2.5 whitespace-nowrap">Phiên âm</th>
                    <th class="p-2.5">Nghĩa tiếng Việt</th>
                    <th class="p-2.5 pr-3.5 text-right whitespace-nowrap">TOCFL</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-border-subtle text-on-surface" id="batch-preview-tbody"></tbody>
              </table>
            </div>
            <div class="flex flex-col gap-2 pt-1">
              <div class="flex items-center justify-between text-xs flex-wrap gap-1">
                <span class="text-on-surface-variant">Thư mục nhận dữ liệu:</span>
                <span class="font-semibold text-primary">Hộp thư &amp; Thư mục của tôi (SRS)</span>
              </div>
              <button type="button" class="w-full min-h-[44px] py-2.5 rounded-xl bg-secondary hover:bg-secondary/90 text-on-secondary font-label-md text-sm font-semibold transition-all shadow-sm disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2" id="btn-batch-commit" disabled>
                <span class="material-symbols-outlined text-[20px]" aria-hidden="true">archive</span>
                <span id="btn-batch-commit-label">Xác nhận nạp tất cả vào sổ tay</span>
              </button>
            </div>
          </div>
        </div>

        <!-- Imported Words List in Inbox (#ilist) -->
        <div class="dict-panel-card tier-a p-4 sm:p-space-lg flex flex-col gap-space-md" id="card-inbox-list">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-border-subtle">
            <div class="flex items-center gap-2 flex-wrap">
              <h2 class="font-headline-lg text-lg font-bold text-on-surface font-serif m-0">Từ đã nhập trong Hộp thư (<span id="inbox-count">${fmt(inboxCount)}</span>)</h2>
              <span class="home-band-status-pill bg-jade-subtle text-secondary">Đầy đủ nghĩa &amp; đồng bộ SRS</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <span id="inboxEnrichStatus" class="text-xs text-secondary font-medium" role="status"></span>
              <button type="button" id="btn-enrich-all-inbox" class="min-h-[38px] px-3 py-1.5 rounded-lg bg-jade-subtle hover:bg-secondary-container text-secondary border border-secondary/20 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer">
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">auto_fix_high</span>
                <span>Cập nhật đầy đủ nghĩa tất cả</span>
              </button>
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5" id="ilist"></div>
        </div>
      </div>
    </div>
  `);

  document.querySelectorAll("[data-jump-nhap]").forEach((btn) => {
    btn.onclick = () => {
      const target = btn.dataset.jumpNhap;
      if (target === "single") $("#w")?.focus();
      else if (target === "batch") $("#batch-textarea")?.focus();
      else if (target === "inbox") $("#card-inbox-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
  });

  const check = () => {
    const rawW = clean($("#w").value);
    const w = typeof toTraditionalTw === "function" ? toTraditionalTw(rawW) : rawW;
    const box = $("#check"), btn = $("#save");
    btn.disabled = true;
    box.className = "p-3 rounded-xl bg-surface-container-low border border-border-subtle text-xs font-medium text-on-surface-variant";
    if (!rawW) { box.textContent = "Gõ một từ chữ Hán (hỗ trợ tự chuyển Giản → Phồn thể) để kiểm tra với kho TOCFL & Từ điển."; return null; }
    if (!/^[㐀-鿿豈-﫿]+$/.test(rawW)) {
      box.className = "p-3 rounded-xl bg-cinnabar-subtle border border-primary/30 text-xs font-medium text-primary";
      box.textContent = "Chỉ nhập chữ Hán (không gồm số, khoảng trắng hay ký tự Latin).";
      return null;
    }
    const convBadge = w !== rawW ? `<span class="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-paper-card border border-border-subtle text-on-surface font-serif">Phồn thể: <strong>${esc(w)}</strong></span>` : "";
    const n = S.noteByWord.get(w);
    const e = cedFirst(w);
    btn.disabled = false;
    if (S.inbox && [...S.inbox.values()].some((x) => x.w === w)) {
      box.className = "p-3 rounded-xl bg-amber-subtle border border-tertiary/30 text-xs font-medium text-tertiary";
      box.innerHTML = `${convBadge}Bạn đã nhập từ <strong class="font-serif">${esc(w)}</strong> vào Hộp thư rồi. Từ đã được đưa vào hàng đợi học.`;
      btn.disabled = true;
      return null;
    }
    if (n) {
      box.className = "p-3 rounded-xl bg-jade-subtle border border-secondary/30 text-xs font-medium text-secondary";
      box.innerHTML = `${convBadge}✓ Đã có trong bảng chuẩn <strong>TOCFL ${esc(bandsOf(n).join(" · ") || "")}</strong>: <span class="font-serif font-bold">${esc(n.w)}</span> (${esc(itemOf(n).py)}) — ${esc(meaningOf(n))}. Bấm lưu để kích hoạt vào lịch ôn ngay.`;
      return { n, w };
    }
    if (e) {
      box.className = "p-3 rounded-xl bg-surface-container border border-border-subtle text-xs font-medium text-on-surface";
      box.innerHTML = `${convBadge}Chưa có trong TOCFL, nhưng có trong CC-CEDICT: <span class="font-serif font-bold">${esc(w)}</span> (${esc(e[0][0])}) — ${esc(e[0][1].split("/").join("; "))}. Sẽ tạo thẻ học và đồng bộ ngay.`;
      return { w, py: e[0][0], en: e[0][1].split("/").join("; ") };
    }
    box.className = "p-3 rounded-xl bg-surface-container-low border border-border-subtle text-xs font-medium text-on-surface-variant";
    box.innerHTML = `${convBadge}Từ mới hoàn toàn (chưa có trong TOCFL &amp; CC-CEDICT). Bạn có thể ghi chú thêm nghĩa bên dưới, hệ thống sẽ tạo thẻ Flashcard chuẩn để học.`;
    return { w };
  };

  $("#w").oninput = check;

  function isPlaceholderNote(txt) {
    const t = String(txt || "").trim();
    return !t || t === "Từ vựng bổ sung" || t === "…";
  }

  function resolveFullInfoForWord(w, entry) {
    const n = S.noteByWord.get(w) || noteOfWord(w);
    const itN = n ? itemOf(n) : {};
    const viRec = (S.vi && (S.vi.get(w) || formsOf(w).map((f) => S.vi.get(f)).find(Boolean))) || {};
    const e = cedFirst(w);
    const py = itN.py || viRec.py || (entry && entry.py) || (e ? e[0][0] : "") || (typeof pinyinProOf === "function" ? pinyinProOf(w) : "");
    const hv = itN.hv || viRec.hv || (entry && entry.hv) || "";
    const pos = itN.pos || viRec.pos || (entry && entry.pos) || "";
    const ng = (Array.isArray(itN.ng) && itN.ng.length) ? itN.ng
      : ((Array.isArray(viRec.ng) && viRec.ng.length) ? viRec.ng
      : ((entry && Array.isArray(entry.ng) && entry.ng.length) ? entry.ng : []));
    const dictVn = itN.vn || viRec.vn || "";
    const userNote = entry && !isPlaceholderNote(entry.note) ? String(entry.note).trim() : "";
    const en = itN.en || (e ? e[0][1].split("/").slice(0, 4).join("; ") : "");
    const band = n ? (bandsOf(n).join(" · ") || (n.deck ? n.deck.name : "")) : "";
    return { n, py, hv, pos, ng, dictVn, userNote, en, band };
  }

  async function enrichInboxKeys(keys, allowRemote = false) {
    if (!S.inbox || !keys.length) return 0;
    const words = keys.map((k) => (S.inbox.get(k) || {}).w).filter(Boolean);
    try {
      await Promise.all([ensureVi(words), ensureRich(words)]);
    } catch (e) {}

    let updatedCount = 0;
    const statusEl = $("#inboxEnrichStatus");
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const entry = S.inbox.get(k);
      if (!entry || !entry.w) continue;
      const w = entry.w;
      if (allowRemote && statusEl && keys.length > 1) {
        statusEl.textContent = `Đang cập nhật ${i + 1}/${keys.length}: ${w}...`;
      }
      let info = resolveFullInfoForWord(w, entry);
      let finalVn = info.dictVn || info.userNote;
      let finalNg = info.ng.slice();

      // If no Vietnamese meaning found locally (or only English), translate automatically when requested
      const looksEnglishOnly = finalVn && !/[àáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]/i.test(finalVn) && /^[a-zA-Z0-9\s;,.()/'-]+$/.test(finalVn);
      if (allowRemote && (!finalVn || looksEnglishOnly)) {
        try {
          let trans = await autoTranslateZhToVi(w);
          if ((!trans || trans.toLowerCase() === w.toLowerCase()) && info.en) {
            const tEn = await autoTranslateEnToVi(info.en);
            if (tEn) trans = tEn;
          }
          if (trans && trans.toLowerCase() !== w.toLowerCase()) {
            finalVn = trans;
          }
        } catch (e) {}
      }

      if (!finalNg.length && finalVn && finalVn.includes(";")) {
        finalNg = finalVn.split(/;+/).map((x) => x.trim()).filter(Boolean);
      }

      const nextEntry = Object.assign({}, entry, {
        id: entry.id || k,
        py: info.py || entry.py || "",
        hv: info.hv || entry.hv || "",
        pos: info.pos || entry.pos || "",
        note: finalVn || entry.note || "",
        ng: finalNg.length ? finalNg : (entry.ng || [])
      });

      const changed =
        nextEntry.note !== (entry.note || "") ||
        nextEntry.py !== (entry.py || "") ||
        nextEntry.hv !== (entry.hv || "") ||
        JSON.stringify(nextEntry.ng || []) !== JSON.stringify(entry.ng || []);

      if (changed) {
        updatedCount++;
        S.inbox.set(k, nextEntry);
        try { await Store.put("inbox", k, nextEntry); } catch (e) {}
        if (S.vi) {
          const prevVi = S.vi.get(w) || {};
          const mergedVi = Object.assign({}, prevVi, {
            vn: nextEntry.note || prevVi.vn || "",
            py: nextEntry.py || prevVi.py || "",
            hv: nextEntry.hv || prevVi.hv || "",
            pos: nextEntry.pos || prevVi.pos || "",
            ng: (prevVi.ng && prevVi.ng.length) ? prevVi.ng : (nextEntry.ng && nextEntry.ng.length ? nextEntry.ng : undefined)
          });
          S.vi.set(w, mergedVi);
          try { await Store.put("kv", "vi_" + w, mergedVi); } catch (e) {}
        }
        if (typeof syncInboxWordToLearning === "function") syncInboxWordToLearning(nextEntry, false);
      }
    }
    if (updatedCount > 0 && window.Sync && typeof Sync.onCardGraded === "function") {
      Sync.onCardGraded();
    }
    return updatedCount;
  }

  let editingInboxKey = null;

  const drawInbox = () => {
    const list = $("#ilist");
    const countEl = $("#inbox-count");
    if (countEl) countEl.textContent = fmt(S.inbox ? S.inbox.size : 0);
    syncHeaderInboxCounts();
    if (!list) return;
    const entries = S.inbox ? [...S.inbox.entries()].sort((a, b) => (b[1].at || 0) - (a[1].at || 0)) : [];
    if (!entries.length) {
      list.innerHTML = `<div class="col-span-full p-8 text-center text-xs text-on-surface-variant bg-surface-container-low rounded-2xl border border-dashed border-border-subtle">Chưa có từ nào trong Hộp thư. Nhập từ mới ở trên để vừa lưu, vừa học và đồng bộ ngay vào lịch ôn nhé.</div>`;
      return;
    }

    list.innerHTML = entries.map(([key, it]) => {
      let n = S.noteByWord.get(it.w);
      if (!n && typeof syncInboxWordToLearning === "function") {
        n = syncInboxWordToLearning(it, false);
      }
      const lvl = n ? noteLevel(n) : 0;
      const isDue = n && typesOf(n).some(([t]) => {
        const s = S.srs.get(cardId(n, t));
        return s && s.due <= Date.now();
      });

      const info = resolveFullInfoForWord(it.w, it);
      const summaryMeaning = info.dictVn || info.userNote || info.en || "";
      const hasMultiSenses = info.ng && info.ng.length > 0;
      const showUserNoteSeparately = info.userNote && info.dictVn && info.userNote.toLowerCase() !== info.dictVn.toLowerCase();
      const isEditing = editingInboxKey === key;
      const inboxTier = dictTierForBand(info.band);

      return `
        <div class="dict-inbox-card ${inboxTier}">
          <div class="flex items-start justify-between gap-2">
            <div class="flex flex-col min-w-0 flex-1">
              <div class="flex items-center gap-2 flex-wrap">
                <a href="#tu/${encodeURIComponent(it.w)}" class="font-serif font-bold text-xl text-on-surface hover:text-primary transition-colors no-underline" lang="zh-Hant">${esc(it.w)}</a>
                ${info.py ? `<span class="font-code text-xs text-tertiary font-medium bg-amber-subtle px-2 py-0.5 rounded-md border border-border-subtle">${esc(info.py)}</span>` : ""}
                ${info.band ? `<span class="home-band-tier-pill">${esc(info.band)}</span>` : ""}
                <button type="button" class="w-9 h-9 text-secondary hover:text-primary transition-colors rounded-lg hover:bg-paper-base flex items-center justify-center" data-say="${esc(it.w)}" title="Nghe phát âm" aria-label="Nghe ${esc(it.w)}">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">volume_up</span>
                </button>
              </div>
              ${info.hv || info.pos ? `
                <div class="text-xs text-outline mt-1 flex items-center gap-2 flex-wrap">
                  ${info.hv ? `<span>Hán Việt: <strong class="text-on-surface-variant">${esc(info.hv)}</strong></span>` : ""}
                  ${info.pos ? `<span>· ${esc(info.pos)}</span>` : ""}
                </div>
              ` : ""}
              ${hasMultiSenses ? `
                <ul class="mt-1.5 space-y-1 text-xs text-on-surface leading-relaxed list-disc pl-4">
                  ${info.ng.map((sense) => `<li>${esc(sense)}</li>`).join("")}
                </ul>
              ` : (summaryMeaning ? `<div class="text-xs text-on-surface font-medium mt-1.5 leading-relaxed break-words">${esc(summaryMeaning)}</div>` : `<div class="text-xs text-outline italic mt-1.5">Chưa có nghĩa tiếng Việt — bấm biểu tượng đồng bộ để cập nhật tự động.</div>`)}
              ${showUserNoteSeparately ? `<div class="text-xs text-tertiary mt-1 bg-amber-subtle px-2 py-1 rounded-lg break-words">Ghi chú của bạn: ${esc(info.userNote)}</div>` : ""}
              ${it.where ? `<div class="text-xs text-outline mt-1 flex items-center gap-1"><span class="material-symbols-outlined text-[14px]" aria-hidden="true">location_on</span><span>${esc(it.where)}</span></div>` : ""}
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button type="button" class="w-9 h-9 text-secondary hover:text-primary transition-colors rounded-lg hover:bg-paper-base flex items-center justify-center" data-enrich-inbox="${esc(key)}" title="Cập nhật nghĩa đầy đủ tự động" aria-label="Cập nhật nghĩa">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">sync</span>
              </button>
              <button type="button" class="w-9 h-9 text-outline hover:text-primary transition-colors rounded-lg hover:bg-paper-base flex items-center justify-center" data-edit-inbox="${esc(key)}" title="Sửa / thêm nghĩa cho từ này" aria-label="Sửa nghĩa">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">edit</span>
              </button>
              <button type="button" class="w-9 h-9 text-outline hover:text-primary transition-colors rounded-lg hover:bg-paper-base flex items-center justify-center" data-del-inbox="${esc(key)}" title="Xóa khỏi Hộp thư" aria-label="Xóa từ">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">delete</span>
              </button>
            </div>
          </div>

          ${isEditing ? `
            <div class="p-3 rounded-xl bg-paper-card border border-primary/30 flex flex-col gap-2">
              <label class="text-[11px] font-semibold text-on-surface-variant">Các nghĩa tiếng Việt (mỗi dòng 1 nghĩa hoặc ngăn bằng dấu ;):</label>
              <textarea class="w-full p-2 rounded-lg bg-paper-base border border-border-subtle text-xs text-on-surface resize-y" rows="3" data-edit-senses="${esc(key)}" placeholder="VD: (động từ) nghĩa 1&#10;(danh từ) nghĩa 2">${esc(hasMultiSenses ? info.ng.join("\n") : (info.userNote || info.dictVn || ""))}</textarea>
              <div class="grid grid-cols-2 gap-2">
                <input class="p-1.5 rounded-lg bg-paper-base border border-border-subtle text-xs text-on-surface" data-edit-py="${esc(key)}" value="${esc(info.py)}" placeholder="Pinyin">
                <input class="p-1.5 rounded-lg bg-paper-base border border-border-subtle text-xs text-on-surface" data-edit-hv="${esc(key)}" value="${esc(info.hv)}" placeholder="Âm Hán Việt">
              </div>
              <div class="flex items-center justify-end gap-2">
                <button type="button" class="min-h-[36px] px-3 py-1 rounded-lg bg-surface-container text-xs text-on-surface-variant" data-cancel-edit-inbox="${esc(key)}">Hủy</button>
                <button type="button" class="min-h-[36px] px-3.5 py-1 rounded-lg bg-primary text-white text-xs font-semibold" data-save-edit-inbox="${esc(key)}">Lưu nghĩa</button>
              </div>
            </div>
          ` : ""}

          <div class="pt-2.5 border-t border-border-subtle flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="pill lv-${lvl}">
                ${esc(LEVELS[lvl])}
              </span>
              ${isDue ? `<span class="text-xs font-bold px-2 py-0.5 rounded-md bg-cinnabar-subtle text-primary">Đến hạn ôn</span>` : ""}
            </div>

            <div class="flex items-center gap-2">
              <select class="text-xs font-medium bg-paper-card border border-border-subtle rounded-lg px-2 py-1.5 text-on-surface focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer" data-change-lvl="${esc(it.w)}" title="Đổi mức nhớ cho từ này">
                ${LEVELS.map((label, idx) => `<option value="${idx}"${lvl === idx ? " selected" : ""}>${esc(label)}</option>`).join("")}
              </select>
              <button type="button" class="min-h-[36px] px-3 py-1 rounded-lg bg-primary-container text-white font-semibold text-xs hover:bg-primary transition-colors shadow-sm flex items-center gap-1" data-study-word="${esc(it.w)}" title="Bắt đầu học ngay với Flashcard của từ này">
                <span class="material-symbols-outlined text-[15px]">play_circle</span>
                <span>Học ngay</span>
              </button>
            </div>
          </div>
        </div>
      `;
    }).join("");

    list.querySelectorAll("[data-del-inbox]").forEach((btn) => {
      btn.onclick = async () => {
        const key = btn.dataset.delInbox;
        const it = S.inbox.get(key);
        const w = it ? it.w : "";
        if (!confirm(`Bạn có chắc muốn xóa từ "${w}" khỏi Hộp thư không?`)) return;
        S.inbox.delete(key);
        await Store.del("inbox", key);
        if (editingInboxKey === key) editingInboxKey = null;
        drawInbox();
        updateBadge();
      };
    });

    list.querySelectorAll("[data-enrich-inbox]").forEach((btn) => {
      btn.onclick = async () => {
        const key = btn.dataset.enrichInbox;
        btn.disabled = true;
        try {
          const cnt = await enrichInboxKeys([key], true);
          drawInbox();
          const it = S.inbox.get(key);
          showToast(cnt ? `Đã cập nhật nghĩa đầy đủ cho "${it ? it.w : ""}"!` : `"${it ? it.w : ""}" đã có nghĩa đầy đủ mới nhất.`);
        } finally {
          btn.disabled = false;
        }
      };
    });

    list.querySelectorAll("[data-edit-inbox]").forEach((btn) => {
      btn.onclick = () => {
        const key = btn.dataset.editInbox;
        editingInboxKey = (editingInboxKey === key) ? null : key;
        drawInbox();
      };
    });

    list.querySelectorAll("[data-cancel-edit-inbox]").forEach((btn) => {
      btn.onclick = () => { editingInboxKey = null; drawInbox(); };
    });

    list.querySelectorAll("[data-save-edit-inbox]").forEach((btn) => {
      btn.onclick = async () => {
        const key = btn.dataset.saveEditInbox;
        const entry = S.inbox.get(key);
        if (!entry) return;
        const rawSenses = (list.querySelector(`[data-edit-senses="${CSS.escape ? CSS.escape(key) : key}"]`)?.value || "").trim();
        const pyVal = (list.querySelector(`[data-edit-py="${CSS.escape ? CSS.escape(key) : key}"]`)?.value || "").trim();
        const hvVal = (list.querySelector(`[data-edit-hv="${CSS.escape ? CSS.escape(key) : key}"]`)?.value || "").trim();
        const senseList = rawSenses.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const summary = senseList.join("; ");
        const updated = Object.assign({}, entry, {
          id: entry.id || key,
          note: summary,
          ng: senseList,
          py: pyVal || entry.py || "",
          hv: hvVal || entry.hv || ""
        });
        S.inbox.set(key, updated);
        try { await Store.put("inbox", key, updated); } catch (e) {}
        if (S.vi) {
          const mergedVi = Object.assign({}, S.vi.get(entry.w) || {}, {
            vn: summary,
            ng: senseList,
            py: updated.py,
            hv: updated.hv
          });
          S.vi.set(entry.w, mergedVi);
          try { await Store.put("kv", "vi_" + entry.w, mergedVi); } catch (e) {}
        }
        if (typeof syncInboxWordToLearning === "function") syncInboxWordToLearning(updated, false);
        if (window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
        editingInboxKey = null;
        drawInbox();
        showToast(`Đã lưu các nghĩa mới cho "${entry.w}"!`);
      };
    });

    list.querySelectorAll("[data-study-word]").forEach((btn) => {
      btn.onclick = () => {
        const w = btn.dataset.studyWord;
        if (typeof window.startStudyWord === "function") window.startStudyWord(w);
        else location.hash = "#hoc";
      };
    });

    list.querySelectorAll("[data-change-lvl]").forEach((sel) => {
      sel.onchange = async () => {
        const w = sel.dataset.changeLvl;
        const newLvl = Number(sel.value);
        const n = S.noteByWord.get(w);
        if (n && typeof applyWordLevel === "function") {
          sel.disabled = true;
          try {
            await applyWordLevel(n, newLvl);
            drawInbox();
          } finally {
            sel.disabled = false;
          }
        }
      };
    });
  };

  const btnEnrichAll = $("#btn-enrich-all-inbox");
  if (btnEnrichAll) {
    btnEnrichAll.onclick = async () => {
      const keys = S.inbox ? [...S.inbox.keys()] : [];
      if (!keys.length) { showToast("Hộp thư hiện chưa có từ nào."); return; }
      btnEnrichAll.disabled = true;
      const statusEl = $("#inboxEnrichStatus");
      if (statusEl) statusEl.textContent = "Đang tra cứu & cập nhật nghĩa...";
      try {
        const cnt = await enrichInboxKeys(keys, true);
        if (statusEl) statusEl.textContent = cnt ? `✓ Đã cập nhật ${cnt} từ` : "✓ Tất cả từ đã có nghĩa đầy đủ";
        drawInbox();
        showToast(cnt ? `Đã cập nhật nghĩa đầy đủ cho ${cnt} từ trong Hộp thư!` : "Tất cả từ trong Hộp thư đã có nghĩa đầy đủ!");
      } finally {
        btnEnrichAll.disabled = false;
      }
    };
  }

  let msgTimer = null;
  let isSingleSaving = false;
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    if (isSingleSaving) return;
    const c = check();
    if (!c) return;
    isSingleSaving = true;
    const saveBtn = $("#save");
    if (saveBtn) saveBtn.disabled = true;
    try {
      const twWord = typeof toTraditionalTw === "function" ? toTraditionalTw(c.w) : c.w;
      if (!S.inbox) S.inbox = new Map();
      const id = findOrCreateInboxKey(twWord);
      try { await Promise.all([ensureVi([twWord]), ensureRich([twWord])]); } catch (err) {}
      const info = resolveFullInfoForWord(twWord, null);
      const typedNote = ($("#note").value || "").trim();
      const entry = {
        id,
        w: twWord,
        py: info.py || c.py || (c.n ? itemOf(c.n).py : "") || (typeof pyOf === "function" ? pyOf(twWord) : ""),
        hv: info.hv || "",
        pos: info.pos || "",
        ng: info.ng.length ? info.ng : (typedNote ? typedNote.split(/;+/).map((x) => x.trim()).filter(Boolean) : []),
        where: ($("#where").value || "").trim(),
        note: typedNote || info.dictVn || info.en || "",
        at: Date.now()
      };
      await Store.put("inbox", id, entry);
      S.inbox.set(id, entry);

      if (typeof syncInboxWordToLearning === "function") {
        syncInboxWordToLearning(entry, true);
      }

      if ($("#w")) $("#w").value = "";
      if ($("#where")) $("#where").value = "";
      if ($("#note")) $("#note").value = "";
      if ($("#msg")) {
        $("#msg").innerHTML = `<span class="inline-flex items-center gap-1.5 text-secondary font-semibold"><span class="material-symbols-outlined text-[16px]" aria-hidden="true">check_circle</span> Đã lưu từ "${esc(twWord)}" vào Hộp thư &amp; đồng bộ ngay vào hàng đợi Học/Ôn tập!</span>`;
      }
      clearTimeout(msgTimer);
      msgTimer = setTimeout(() => {
        const m = $("#msg");
        if (m) m.innerHTML = "";
      }, 5000);
      if (typeof updateBadge === "function") updateBadge();
      check();
      drawInbox();
    } finally {
      isSingleSaving = false;
    }
  };

  // Batch Parser & Commit Logic (Mode 2)
  let parsedBatch = [];
  let isCommitting = false;
  const parseBatchLines = () => {
    const raw = $("#batch-textarea")?.value || "";
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    parsedBatch = [];
    const seenBatch = new Set();
    for (const line of lines) {
      const mHan = line.match(/[㐀-鿿豈-﫿]+/);
      if (!mHan) continue;
      const rawW = mHan[0];
      const w = typeof toTraditionalTw === "function" ? toTraditionalTw(rawW) : rawW;
      if (seenBatch.has(w)) continue;
      seenBatch.add(w);
      const info = resolveFullInfoForWord(w, null);
      let rest = line.replace(/^\d+[\.\)\s-]*/, "").replace(rawW, "");
      if (w !== rawW) rest = rest.replace(w, "");
      rest = rest.trim();
      let py = info.py || (typeof pyOf === "function" ? pyOf(w) : "");
      const mPy = rest.match(/\(([^)]+)\)/);
      if (mPy) {
        if (!py) py = mPy[1].trim();
        rest = rest.replace(mPy[0], "").trim();
      }
      rest = rest.replace(/^[-–—:]+/, "").trim();
      const vn = rest || info.dictVn || info.en || "";
      const band = info.band || "Cá nhân";
      parsedBatch.push({ w, py, vn, ng: info.ng, hv: info.hv, pos: info.pos, band });
    }
    const cntEl = $("#batch-detect-count");
    if (cntEl) cntEl.innerHTML = `Đã phát hiện: <strong>${fmt(parsedBatch.length)} mục từ hợp lệ</strong>`;
    const titleEl = $("#batch-preview-title");
    if (titleEl) titleEl.textContent = `Kết quả chuẩn hóa (${fmt(parsedBatch.length)} mục)`;
    const btnLbl = $("#btn-batch-commit-label");
    if (btnLbl && !isCommitting) btnLbl.textContent = parsedBatch.length ? `Xác nhận nạp ${fmt(parsedBatch.length)} từ vào sổ tay` : `Nhập từ ở khung bên trái để nạp`;
    const commitBtn = $("#btn-batch-commit");
    if (commitBtn) commitBtn.disabled = isCommitting || parsedBatch.length === 0;
    const tbody = $("#batch-preview-tbody");
    if (tbody) {
      tbody.innerHTML = parsedBatch.map((it) => `
        <tr class="hover:bg-paper-card transition-colors">
          <td class="p-2.5 pl-3.5 font-serif text-base font-semibold text-primary whitespace-nowrap" lang="zh-Hant">${esc(it.w)}</td>
          <td class="p-2.5 font-code text-xs text-tertiary whitespace-nowrap">${esc(it.py || "—")}</td>
          <td class="p-2.5 text-xs text-on-surface">${esc(it.vn || "Tự động cập nhật khi nạp")}</td>
          <td class="p-2.5 pr-3.5 text-right whitespace-nowrap">
            <span class="px-1.5 py-0.5 rounded bg-amber-subtle text-tertiary font-label-sm text-[11px]">${esc(it.band)}</span>
          </td>
        </tr>
      `).join("") || `<tr><td colspan="4" class="p-4 text-center text-xs text-outline">Chưa có dòng chữ Hán nào hợp lệ.</td></tr>`;
    }
  };

  parseBatchLines();
  const batchTa = $("#batch-textarea");
  if (batchTa) batchTa.oninput = parseBatchLines;
  const btnParse = $("#btn-batch-parse");
  if (btnParse) {
    btnParse.onclick = async () => {
      parseBatchLines();
      const ws = parsedBatch.map((x) => x.w);
      if (ws.length) {
        try { await Promise.all([ensureVi(ws), ensureRich(ws)]); } catch (e) {}
        parseBatchLines();
      }
    };
  }
  const btnSample = $("#btn-batch-sample");
  if (btnSample) {
    btnSample.onclick = async () => {
      if (batchTa) {
        batchTa.value = "1. 璀璨 (cuǐcàn) - rực rỡ lấp lánh\n2. 靦腆 (miǎntiǎn) - bẽn lẽn, e ấp\n3. 奮鬥 (fèndòu) - phấn đấu kiên trì\n4. 絡繹不絕 (luòyìbùjué) - nườm nượp không ngớt";
        parseBatchLines();
        try { await Promise.all([ensureVi(parsedBatch.map((x) => x.w)), ensureRich(parsedBatch.map((x) => x.w))]); } catch (e) {}
        parseBatchLines();
      }
    };
  }
  const btnClear = $("#btn-batch-clear");
  if (btnClear) {
    btnClear.onclick = () => {
      if (batchTa) {
        batchTa.value = "";
        batchTa.focus();
        parseBatchLines();
      }
    };
  }
  const btnCommit = $("#btn-batch-commit");
  if (btnCommit) {
    btnCommit.onclick = async () => {
      if (!parsedBatch.length || btnCommit.disabled || isCommitting) return;
      isCommitting = true;
      btnCommit.disabled = true;
      const items = parsedBatch.slice();
      const lbl = $("#btn-batch-commit-label");
      if (lbl) lbl.textContent = "Đang nạp & cập nhật nghĩa…";
      try {
        if (!S.inbox) S.inbox = new Map();
        const addedKeys = [];
        for (const item of items) {
          const id = findOrCreateInboxKey(item.w);
          const prev = S.inbox.get(id) || {};
          const entry = Object.assign({}, prev, {
            id,
            w: item.w,
            py: item.py || prev.py || "",
            hv: item.hv || prev.hv || "",
            pos: item.pos || prev.pos || "",
            ng: (item.ng && item.ng.length) ? item.ng : (prev.ng || []),
            where: prev.where || "Nhập hàng loạt",
            note: item.vn || prev.note || "",
            at: Date.now()
          });
          S.inbox.set(id, entry);
          addedKeys.push(id);
          try { await Store.put("inbox", id, entry); } catch (err) {}
          if (typeof syncInboxWordToLearning === "function") {
            syncInboxWordToLearning(entry, true);
          }
        }
        await enrichInboxKeys(addedKeys, true);
        drawInbox();
        if (typeof updateBadge === "function") updateBadge();
        if (lbl) lbl.textContent = `✓ Đã nạp & cập nhật nghĩa cho ${fmt(items.length)} từ vào Hộp thư & SRS!`;
      } finally {
        isCommitting = false;
        btnCommit.disabled = !parsedBatch.length;
      }
    };
  }

  drawInbox();

  // Auto-hydrate all saved inbox words with full senses from rich-tu & vi-dict on view open
  if (S.inbox && S.inbox.size) {
    const allKeys = [...S.inbox.keys()];
    enrichInboxKeys(allKeys, false).then((updated) => {
      if (location.hash === "#nhap") {
        drawInbox();
        if (updated > 0 && $("#inboxEnrichStatus")) {
          $("#inboxEnrichStatus").textContent = `✓ Tự động nạp nghĩa cho ${updated} từ`;
        }
      }
    }).catch(() => {});
  }
};

// =========================================================================
// 9. CÀI ĐẶT HỆ THỐNG & HỌC TẬP (Exact Stitch Design)
// =========================================================================
VIEWS["cai-dat"] = () => {
  const syncCfg = window.Sync ? Sync.getConfig() : {};
  const isConnected = window.Sync && Sync.isConfigured();
  const vocab = S.notes.filter((n) => n.kind === "vocab");
  const curTheme = (document.documentElement && document.documentElement.getAttribute ? document.documentElement.getAttribute("data-theme") : "light") || "light";

  // Build folder checkboxes list for Section 2 ("THƯ MỤC ĐANG HỌC")
  const deckCheckboxes = [
    ...S.decks.map((d) => ({
      id: d.id,
      isBand: false,
      label: d.name,
      count: folderNotes(d.id).length,
      on: folderOn(d.id)
    })),
    ...S.bands.map((b) => ({
      id: b,
      isBand: true,
      label: `TOCFL ${b} (cả band)`,
      count: vocab.filter((n) => inBand(n, b)).length,
      on: !!S.settings.bands[b]
    }))
  ];

  setView(`
    <div class="w-full max-w-4xl mx-auto px-margin-mobile md:px-margin py-space-lg flex flex-col gap-space-lg">
      <!-- Page Header & Overview Banner -->
      <div class="flex flex-col md:flex-row md:items-end justify-between gap-space-md pb-space-xs">
        <div class="flex flex-col gap-space-xs">
          <h1 class="font-display text-display text-on-surface font-semibold tracking-tight m-0">
            Cài đặt hệ thống &amp; Học tập
          </h1>
          <p class="font-body-md text-body-md text-on-surface-variant max-w-2xl m-0">
            Quản lý đồng bộ dữ liệu đa thiết bị, mục tiêu thẻ nhớ hàng ngày và cá nhân hóa giọng đọc chuẩn Đài Loan (TOCFL).
          </p>
        </div>
        <!-- Quick Metrics Pill -->
        <div class="flex items-center gap-space-sm bg-surface-container-low border border-border-subtle p-space-sm rounded-xl self-start md:self-auto">
          <div class="w-9 h-9 rounded-lg bg-cinnabar-subtle flex items-center justify-center text-primary shrink-0">
            <span class="material-symbols-outlined text-[20px]">style</span>
          </div>
          <div class="flex flex-col pr-space-sm">
            <span class="font-label-sm text-xs text-on-surface-variant">Tổng thẻ lưu trữ</span>
            <span class="font-headline-md text-headline-md text-on-surface font-bold font-code">${fmt(vocab.length)} <span class="font-body-sm text-body-sm font-normal text-outline">từ</span></span>
          </div>
        </div>
      </div>

      <!-- SECTION 1: Đồng bộ giữa các máy -->
      <section id="sync-panel" class="bg-paper-card rounded-xl p-4 sm:p-space-lg border border-border-subtle shadow-sm flex flex-col gap-space-lg">
        <div class="flex items-start justify-between gap-space-md">
          <div class="flex items-center gap-space-sm flex-wrap">
            <span class="w-1 h-5 rounded-full bg-primary-container inline-block"></span>
            <h2 class="font-headline-md text-headline-md text-on-surface font-semibold tracking-tight m-0">
              Đồng bộ giữa các máy
            </h2>
            <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full ${isConnected ? "bg-jade-subtle text-secondary" : "bg-surface-container text-on-surface-variant"} font-label-sm text-xs font-semibold" id="syncStatusBadge">
              <span class="w-1.5 h-1.5 rounded-full ${isConnected ? "bg-secondary" : "bg-outline"}"></span>
              ${isConnected ? "Đã kết nối Đám mây" : "Chưa kết nối"}
            </span>
          </div>
        </div>
        <p class="font-body-md text-body-md text-on-surface-variant m-0">
          Mặc định tiến độ chỉ lưu trong trình duyệt của từng máy. Để <strong class="text-on-surface font-medium">học trên điện thoại và máy tính luôn đồng bộ cùng tiến độ với nhau</strong>, bạn có thể chọn một trong hai cách dưới đây:
        </p>

        <!-- Sync Method 1: Cloud Sync (GitHub Gist) -->
        <div class="bg-surface-container-low rounded-xl p-4 sm:p-space-lg border border-border-subtle flex flex-col gap-space-md relative overflow-hidden">
          <div class="flex flex-wrap items-center justify-between gap-space-xs">
            <div class="flex items-center gap-space-sm">
              <span class="material-symbols-outlined text-secondary text-[22px]">cloud_sync</span>
              <span class="font-headline-md text-lg text-on-surface font-semibold">Cách 1: Tự động qua Đám mây (Khuyên dùng)</span>
            </div>
            <span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-jade-subtle text-secondary font-label-sm text-xs font-semibold">
              Tự động 2 chiều
            </span>
          </div>
          <p class="font-body-sm text-body-sm text-on-surface-variant m-0">
            Tiến độ tự động đồng bộ ngầm lên GitHub Gist cá nhân của bạn mỗi khi học xong thẻ hoặc mở trang. Không bao giờ lo mất dữ liệu.
          </p>
          <!-- GitHub Token Input -->
          <div class="flex flex-col gap-space-xs">
            <div class="flex items-center justify-between flex-wrap gap-1">
              <label class="font-label-md text-label-md text-on-surface font-semibold" for="ghToken">GitHub Personal Access Token:</label>
              <span class="font-label-sm text-xs text-secondary font-medium flex items-center gap-1">
                <span class="material-symbols-outlined text-[14px]">shield</span> Chỉ lưu trên máy này
              </span>
            </div>
            <div class="relative flex items-center">
              <input class="w-full bg-paper-card border border-border-subtle text-on-surface pl-space-md pr-12 py-2.5 rounded-lg font-code text-code placeholder:text-outline focus:outline-none transition-all" id="ghToken" placeholder="ghp_xxxxxxxxxxxx hoặc github_pat_xxxxxxxxxxxx" type="password" value="${esc(syncCfg.token || "")}">
              <button class="absolute right-1.5 w-9 h-9 rounded-lg flex items-center justify-center text-outline hover:text-on-surface hover:bg-surface-container transition-colors" id="btnToggleTokenVis" title="Hiển thị token" aria-label="Hiển thị token" type="button">
                <span class="material-symbols-outlined text-[18px]" id="tokenVisIcon">visibility_off</span>
              </button>
            </div>
            <div class="flex items-center gap-space-xs text-on-surface-variant font-body-sm text-xs pt-0.5 flex-wrap">
              <span class="material-symbols-outlined text-[16px] text-tertiary">key</span>
              <span>Chưa có token?</span>
              <a class="text-primary font-medium hover:underline inline-flex items-center gap-0.5" href="https://github.com/settings/tokens/new?scopes=gist&description=Hoc%20tieng%20Hoa%20dong%20bo" rel="noopener noreferrer" target="_blank">
                Tạo Token nhanh trên GitHub
                <span class="material-symbols-outlined text-[13px]">open_in_new</span>
              </a>
              <span class="text-outline">(chọn quyền <code class="font-code px-1 py-0.5 bg-surface-container rounded text-primary">gist</code>, bấm Generate rồi dán vào đây).</span>
            </div>
          </div>
          <!-- Gist ID Input -->
          <div class="flex flex-col gap-space-xs">
            <label class="font-label-md text-label-md text-on-surface font-semibold" for="ghGistId">Gist ID đang dùng trên máy khác (nếu có):</label>
            <input class="w-full bg-paper-card border border-border-subtle text-on-surface px-space-md py-2.5 rounded-lg font-code text-code placeholder:text-outline focus:outline-none transition-all" id="ghGistId" placeholder="Để trống nếu đây là máy đầu tiên cài đặt, hệ thống sẽ tự khởi tạo..." type="text" value="${esc(syncCfg.gistId || "")}">
          </div>
          <div class="pt-space-xs flex items-center justify-between flex-wrap gap-2">
            <span class="text-xs text-secondary font-semibold" id="gistMsg" role="status"></span>
            <div class="flex items-center gap-2 flex-wrap">
              ${isConnected ? `
                <button class="min-h-[42px] px-space-md py-2 rounded-lg bg-paper-card border border-border-subtle text-outline hover:text-primary font-label-md text-sm font-semibold transition-all" id="btnDisconnectSync" type="button">
                  Ngắt kết nối
                </button>
              ` : ""}
              <button class="min-h-[42px] px-space-md py-2 rounded-lg bg-paper-card border border-border-subtle text-on-surface font-label-md text-sm font-semibold hover:bg-surface-container transition-all" id="btnTestSync" type="button">
                Kiểm tra
              </button>
              <button class="min-h-[42px] inline-flex items-center gap-space-xs px-space-lg py-2 rounded-lg bg-primary-container text-on-primary font-label-md text-sm font-semibold hover:bg-primary transition-all shadow-sm" id="btnSaveSync" type="button">
                <span class="material-symbols-outlined text-[18px]">cloud_upload</span>
                <span>Kết nối đám mây</span>
              </button>
            </div>
          </div>
        </div>

        ${isConnected ? `
        <div class="bg-jade-subtle rounded-xl p-4 sm:p-space-lg border border-border-subtle flex flex-col gap-space-sm" id="linkDevicePanel">
          <div class="flex items-center gap-space-sm">
            <span class="material-symbols-outlined text-secondary text-[22px]">devices</span>
            <span class="font-headline-md text-lg text-on-surface font-semibold">Kết nối điện thoại / tablet</span>
          </div>
          <p class="font-body-sm text-body-sm text-on-surface-variant m-0">Bấm nút dưới, rồi dùng <b>camera</b> của điện thoại hoặc tablet quét mã QR. Máy đó mở trang web và tự kết nối vào cùng tiến độ, không cần gõ token.</p>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="btnShowLinkQR" class="min-h-[42px] inline-flex items-center gap-space-xs px-4 py-2 rounded-lg bg-secondary text-white font-label-md text-sm font-semibold shadow-sm"><span class="material-symbols-outlined text-[18px]">qr_code_2</span><span>Hiện mã QR</span></button>
            <button type="button" id="btnCopyLink" class="min-h-[42px] px-4 py-2 rounded-lg bg-paper-card border border-border-subtle text-on-surface font-label-md text-sm font-semibold hover:bg-surface-container">Sao chép link kết nối</button>
          </div>
          <div id="linkQRBox" class="hidden flex flex-col items-center gap-2 pt-2">
            <div id="linkQR" class="qr-frame rounded-xl shadow-sm"></div>
            <span class="text-xs text-tertiary font-semibold text-center">⚠️ Mã này chứa chìa khóa đồng bộ của bạn: đừng gửi cho người khác. Tự ẩn sau 2 phút.</span>
          </div>
          <span class="text-xs text-secondary font-semibold" id="linkMsg" role="status"></span>
        </div>` : ""}

        <!-- Sync Method 2: Quick Code Sync -->
        <div class="bg-surface-container-low rounded-xl p-4 sm:p-space-lg border border-border-subtle flex flex-col gap-space-md">
          <div class="flex flex-wrap items-center justify-between gap-space-xs">
            <div class="flex items-center gap-space-sm">
              <span class="material-symbols-outlined text-tertiary text-[22px]">swap_horiz</span>
              <span class="font-headline-md text-lg text-on-surface font-semibold">Cách 2: Đồng bộ nhanh bằng Mã</span>
            </div>
            <span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-xs font-medium">
              Thủ công 1 lần
            </span>
          </div>
          <p class="font-body-sm text-body-sm text-on-surface-variant m-0">
            Sao chép mã tiến độ từ máy tính rồi gửi qua Zalo/Tin nhắn, dán vào điện thoại để cập nhật ngay tức thì.
          </p>
          <div class="flex flex-wrap items-center gap-space-sm">
            <button class="min-h-[42px] inline-flex items-center gap-space-xs px-space-md py-2 rounded-lg bg-paper-card border border-border-subtle text-on-surface font-label-md text-sm font-medium hover:bg-surface-container-high transition-colors shadow-sm" id="btnCopyFastCode" type="button">
              <span class="material-symbols-outlined text-[18px] text-primary">content_copy</span>
              <span>Sao chép mã tiến độ từ máy này</span>
            </button>
          </div>
          <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-space-sm">
            <div class="relative flex-1">
              <input class="w-full bg-paper-card border border-border-subtle text-on-surface px-space-md py-2.5 rounded-lg font-code text-code placeholder:text-outline focus:outline-none transition-all" id="pasteFastCode" placeholder="Dán chuỗi mã tiến độ vào đây..." type="text">
            </div>
            <button class="min-h-[42px] px-space-lg py-2 rounded-lg bg-paper-card border border-border-subtle hover:border-primary text-primary font-label-md text-sm font-semibold transition-colors shadow-sm whitespace-nowrap" id="btnApplyFastCode" type="button">
              Áp dụng mã
            </button>
          </div>
          <span class="text-xs text-secondary font-semibold" id="fastCodeMsg" role="status"></span>
        </div>
      </section>

      <!-- SECTION 2: Học mỗi ngày -->
      <section class="bg-paper-card rounded-xl p-4 sm:p-space-lg border border-border-subtle shadow-sm flex flex-col gap-space-lg">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div class="flex items-center gap-space-sm">
            <span class="w-1 h-5 rounded-full bg-primary-container inline-block"></span>
            <h2 class="font-headline-md text-headline-md text-on-surface font-semibold tracking-tight m-0">
              Học mỗi ngày
            </h2>
          </div>
          <div class="flex items-center gap-2">
            <span class="text-xs text-secondary font-semibold" id="settingsGoalMsg" role="status"></span>
            <button type="button" class="min-h-[40px] px-4 py-2 rounded-lg bg-primary-container text-white text-xs font-semibold hover:bg-primary shadow-sm" id="btnSaveGoals">
              Lưu mục tiêu ngày
            </button>
          </div>
        </div>

        <!-- Goal Presets Recommendation -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button type="button" class="btn-setting-preset p-3 rounded-xl border border-border-subtle bg-jade-subtle text-secondary text-left text-xs font-medium hover:bg-secondary-fixed transition-all" data-preset-new="8" data-preset-rev="30" data-preset-gram="2" data-preset-dict="1">
            <div class="font-bold">🎯 Band B Khuyến nghị</div>
            <div class="text-xs opacity-85 mt-0.5">8 từ mới • 30 ôn • 2 ngữ pháp • 1 chính tả</div>
          </button>
          <button type="button" class="btn-setting-preset p-3 rounded-xl border border-border-subtle bg-surface-container-low text-on-surface text-left text-xs font-medium hover:bg-surface-container transition-all" data-preset-new="5" data-preset-rev="20" data-preset-gram="1" data-preset-dict="1">
            <div class="font-bold">🌱 Nhẹ nhàng duy trì</div>
            <div class="text-xs text-on-surface-variant mt-0.5">5 từ mới • 20 ôn • 1 ngữ pháp • 1 chính tả</div>
          </button>
          <button type="button" class="btn-setting-preset p-3 rounded-xl border border-border-subtle bg-cinnabar-subtle text-primary text-left text-xs font-medium hover:bg-primary-fixed transition-all" data-preset-new="20" data-preset-rev="50" data-preset-gram="3" data-preset-dict="2">
            <div class="font-bold">🚀 Tăng tốc chuẩn</div>
            <div class="text-xs opacity-85 mt-0.5">20 từ mới • 50 ôn • 3 ngữ pháp • 2 chính tả</div>
          </button>
        </div>

        <!-- Daily Quota Grid -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-space-md">
          <div class="flex flex-col gap-space-xs bg-surface-container-low p-space-md rounded-xl border border-border-subtle">
            <label class="font-label-md text-label-md text-on-surface font-semibold" for="setNewPerDay">Số thẻ mới mỗi ngày</label>
            <input type="number" id="setNewPerDay" min="1" max="200" value="${S.settings.newPerDay || 8}" class="w-full bg-paper-card border border-border-subtle text-on-surface font-code font-bold text-base py-2 px-space-md rounded-lg focus:outline-none">
            <p class="font-body-sm text-xs text-on-surface-variant pt-1 m-0">
              Mỗi từ có tối đa 4 kỹ năng (Nhận diện, Nghe, Viết, Điền từ), mở dần theo thuật toán FSRS.
            </p>
          </div>
          <div class="flex flex-col gap-space-xs bg-surface-container-low p-space-md rounded-xl border border-border-subtle">
            <label class="font-label-md text-label-md text-on-surface font-semibold" for="setRevPerDay">Số thẻ ôn mỗi ngày</label>
            <input type="number" id="setRevPerDay" min="5" max="500" value="${S.settings.reviewPerDay || 30}" class="w-full bg-paper-card border border-border-subtle text-on-surface font-code font-bold text-base py-2 px-space-md rounded-lg focus:outline-none">
            <p class="font-body-sm text-xs text-on-surface-variant pt-1 m-0">
              Mục tiêu số lượt ôn lại thẻ đã học trong ngày để tính tiến độ lộ trình chuẩn TOCFL.
            </p>
          </div>
          <div class="flex flex-col gap-space-xs bg-surface-container-low p-space-md rounded-xl border border-border-subtle">
            <label class="font-label-md text-label-md text-on-surface font-semibold" for="setGrammarPerDay">Mẫu ngữ pháp mỗi ngày (1–20)</label>
            <input type="number" id="setGrammarPerDay" min="1" max="20" value="${dailyGrammarTarget()}" class="w-full bg-paper-card border border-border-subtle text-on-surface font-code font-bold text-base py-2 px-space-md rounded-lg focus:outline-none">
            <p class="font-body-sm text-xs text-on-surface-variant pt-1 m-0">
              Số mẫu ngữ pháp cần đánh dấu hoàn thành mỗi ngày trong nhiệm vụ hàng ngày.
            </p>
          </div>
          <div class="flex flex-col gap-space-xs bg-surface-container-low p-space-md rounded-xl border border-border-subtle">
            <label class="font-label-md text-label-md text-on-surface font-semibold" for="setDictPerDay">Bài chép chính tả mỗi ngày (1–10)</label>
            <input type="number" id="setDictPerDay" min="1" max="10" value="${dailyDictTarget()}" class="w-full bg-paper-card border border-border-subtle text-on-surface font-code font-bold text-base py-2 px-space-md rounded-lg focus:outline-none">
            <p class="font-body-sm text-xs text-on-surface-variant pt-1 m-0">
              Số bài luyện nghe chép chính tả cần hoàn thành mỗi ngày trong nhiệm vụ hàng ngày.
            </p>
          </div>
        </div>

        <!-- Categories & Folders List (Updates in-place without losing edits or scroll!) -->
        <div class="flex flex-col gap-space-md pt-space-xs">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <span class="font-label-sm text-xs text-on-surface-variant font-bold tracking-wider uppercase">
              THƯ MỤC ĐANG HỌC
            </span>
            <button class="font-label-sm text-xs text-primary font-semibold hover:underline" id="btnSelectAllBands" type="button">
              Bật tất cả TOCFL
            </button>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-space-sm" id="settingsFolderGrid">
            ${deckCheckboxes.map((f) => `
              <label class="flex items-center justify-between p-2.5 rounded-lg border border-border-subtle ${f.on ? "bg-cinnabar-subtle" : "bg-surface-container-low"} cursor-pointer hover:bg-surface-container transition-colors" data-folder-row>
                <div class="flex items-center gap-space-sm min-w-0">
                  <input ${f.on ? "checked" : ""} class="w-4 h-4 rounded text-primary focus:ring-0 accent-primary shrink-0" type="checkbox" data-folder-chk="${esc(f.id)}" data-is-band="${f.isBand ? "1" : "0"}">
                  <span class="font-body-md text-sm ${f.on ? "text-on-surface font-semibold" : "text-on-surface-variant"} truncate" data-folder-lbl>${esc(f.label)}</span>
                </div>
                <span class="font-code text-xs ${f.on ? "text-primary font-semibold" : "text-outline"} ml-2 shrink-0" data-folder-cnt>${fmt(f.count)}</span>
              </label>
            `).join("")}
          </div>
        </div>
      </section>

      <!-- SECTION 3: Giao diện & Hiển thị -->
      <section class="bg-paper-card rounded-xl p-4 sm:p-space-lg border border-border-subtle shadow-sm flex flex-col gap-space-lg">
        <div class="flex items-center gap-space-sm">
          <span class="w-1 h-5 rounded-full bg-primary-container inline-block"></span>
          <h2 class="font-headline-md text-headline-md text-on-surface font-semibold tracking-tight m-0">
            Giao diện
          </h2>
        </div>
        <div class="flex flex-col gap-space-md">
          <div class="flex flex-col gap-space-xs max-w-md">
            <label class="font-label-md text-label-md text-on-surface font-semibold" for="theme-preset">Màu nền</label>
            <div class="relative">
              <select class="w-full bg-surface-container-low border border-border-subtle text-on-surface font-body-md text-body-md py-2.5 px-space-md rounded-lg appearance-none cursor-pointer focus:outline-none" id="theme-preset">
                <option value="light" ${curTheme !== "dark" ? "selected" : ""}>Sáng (giấy tuyên, son đỏ, ngọc bích)</option>
                <option value="dark" ${curTheme === "dark" ? "selected" : ""}>Tối (mực đen, ngọc bích dịu mắt)</option>
              </select>
              <span class="material-symbols-outlined text-[18px] text-outline absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none">expand_more</span>
            </div>
          </div>
          <!-- Pinyin Display Toggle with Live Preview -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-space-md p-space-md bg-surface-container-low rounded-xl border border-border-subtle">
            <label class="flex items-start sm:items-center gap-space-sm cursor-pointer select-none">
              <input type="checkbox" id="setRuby" ${S.settings.ruby !== false ? "checked" : ""} class="w-4 h-4 rounded text-primary focus:ring-0 accent-primary mt-1 sm:mt-0">
              <div class="flex flex-col">
                <span class="font-body-md text-body-md text-on-surface font-medium">Hiện pinyin phía trên chữ Hán trong phần giải thích</span>
                <span class="font-body-sm text-xs text-on-surface-variant">Hiển thị ngữ âm bính âm kèm thanh điệu cho các cụm ví dụ và phân tích</span>
              </div>
            </label>
            <div class="flex items-center gap-2 px-space-md py-2 rounded-lg bg-paper-card border border-border-subtle shadow-sm self-start sm:self-center shrink-0">
              <span class="font-label-sm text-xs text-outline">Ví dụ:</span>
              <ruby class="font-headline-md text-headline-md text-primary font-semibold">
                學<rt class="font-code text-xs text-on-surface-variant font-normal">xué</rt>
                習<rt class="font-code text-xs text-on-surface-variant font-normal">xí</rt>
                本<rt class="font-code text-xs text-on-surface-variant font-normal">běn</rt>
              </ruby>
            </div>
          </div>
        </div>
      </section>

      <!-- SECTION 4: Giọng đọc phát âm -->
      <section class="bg-paper-card rounded-xl p-4 sm:p-space-lg border border-border-subtle shadow-sm flex flex-col gap-space-md">
        <div class="flex items-center gap-space-sm">
          <span class="w-1 h-5 rounded-full bg-primary-container inline-block"></span>
          <h2 class="font-headline-md text-headline-md text-on-surface font-semibold tracking-tight m-0">
            Giọng đọc
          </h2>
        </div>
        <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-space-md">
          <div class="flex items-start gap-space-sm max-w-2xl">
            <span class="material-symbols-outlined text-secondary text-[20px] mt-0.5 shrink-0">info</span>
            <p class="font-body-md text-body-md text-on-surface-variant m-0">
              Hệ thống ưu tiên giọng <strong class="text-primary font-semibold">中文 (台灣) — Quốc ngữ Đài Loan</strong> (xen kẽ giọng Nam &amp; Nữ cho hội thoại). Trên điện thoại, vào <span class="font-semibold text-on-surface">Cài đặt &gt; Chuyển văn bản thành giọng nói</span> để tải gói giọng Đài Loan chất lượng cao.
            </p>
          </div>
          <button class="min-h-[42px] inline-flex items-center gap-space-xs px-space-md py-2 rounded-lg bg-jade-subtle text-secondary font-label-md text-sm font-semibold hover:bg-secondary-container transition-colors whitespace-nowrap shrink-0" type="button" data-say="歡迎來到臺灣學習華語">
            <span class="material-symbols-outlined text-[18px]">volume_up</span>
            <span>Nghe thử</span>
          </button>
        </div>
      </section>

      <!-- SECTION 5: Sao lưu & Khôi phục -->
      <section class="bg-paper-card rounded-xl p-4 sm:p-space-lg border border-border-subtle shadow-sm flex flex-col gap-space-md">
        <div class="flex items-center gap-space-sm">
          <span class="w-1 h-5 rounded-full bg-primary-container inline-block"></span>
          <h2 class="font-headline-md text-headline-md text-on-surface font-semibold tracking-tight m-0">
            Sao lưu và khôi phục
          </h2>
        </div>
        <p class="font-body-md text-body-md text-on-surface-variant m-0">
          Tiến độ lưu trong trình duyệt của máy này. Sao lưu thường xuyên và cất file vào Google Drive (thư mục “10 Website học tiếng Hoa”). Đổi máy thì bấm Khôi phục và chọn file đó.
        </p>
        <div class="flex flex-wrap items-center gap-space-sm">
          <button class="min-h-[42px] inline-flex items-center gap-space-xs px-space-lg py-2 rounded-lg bg-primary-container text-on-primary font-label-md text-sm font-semibold hover:bg-primary transition-colors shadow-sm" id="btnExportJSON" type="button">
            <span class="material-symbols-outlined text-[18px]">file_download</span>
            <span>Sao lưu ra file</span>
          </button>
          <label class="min-h-[42px] inline-flex items-center gap-space-xs px-space-lg py-2 rounded-lg bg-surface-container text-on-surface font-label-md text-sm font-medium hover:bg-surface-container-high transition-colors cursor-pointer">
            <span class="material-symbols-outlined text-[18px]">file_upload</span>
            <span>Khôi phục từ file</span>
            <input type="file" id="importFile" accept=".json,application/json" class="hidden">
          </label>
        </div>
        <div class="flex flex-wrap items-center gap-space-lg pt-space-xs">
          <label class="inline-flex items-center gap-space-xs cursor-pointer select-none">
            <input checked class="w-4 h-4 text-primary focus:ring-0 accent-primary" name="sync-strategy" type="radio" value="merge">
            <span class="font-body-md text-sm text-on-surface font-medium">Gộp: giữ kết quả mới hơn của từng thẻ</span>
          </label>
          <label class="inline-flex items-center gap-space-xs cursor-pointer select-none">
            <input class="w-4 h-4 text-primary focus:ring-0 accent-primary" name="sync-strategy" type="radio" value="replace">
            <span class="font-body-md text-sm text-on-surface-variant">Thay toàn bộ bằng file</span>
          </label>
        </div>
        <div class="bg-surface-container-low p-space-md rounded-xl border border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-space-sm">
          <button class="min-h-[40px] inline-flex items-center gap-1.5 px-space-md py-1.5 rounded-lg bg-paper-card border border-border-subtle text-on-surface hover:text-primary font-label-sm text-xs font-semibold shadow-sm transition-colors self-start sm:self-auto" id="btnClearCache" type="button">
            <span class="material-symbols-outlined text-[16px] text-tertiary">cached</span>
            <span>Tải lại bản mới nhất (Xóa cache)</span>
          </button>
          <span class="font-body-sm text-xs text-on-surface-variant">
            Bấm nút này nếu trình duyệt trên điện thoại chưa hiện giao diện mới nhất.
          </span>
        </div>
      </section>

      <!-- SECTION 6: Nguồn dữ liệu & Học thuật -->
      <section class="bg-paper-card rounded-xl p-4 sm:p-space-lg border border-border-subtle shadow-sm flex flex-col gap-space-md">
        <div class="flex items-center gap-space-sm">
          <span class="w-1 h-5 rounded-full bg-primary-container inline-block"></span>
          <h2 class="font-headline-md text-headline-md text-on-surface font-semibold tracking-tight m-0">
            Nguồn dữ liệu
          </h2>
        </div>
        <ul class="flex flex-col gap-space-xs font-body-sm text-body-sm text-on-surface-variant list-none p-0 m-0">
          <li class="flex items-start gap-space-sm">
            <span class="w-1.5 h-1.5 rounded-full bg-outline mt-2 shrink-0"></span>
            <span>Bảng từ TOCFL 2024 (華語八千詞表), Trung tâm SC-TOP · <a class="text-primary hover:underline" href="https://tocfl.edu.tw" rel="noopener" target="_blank">tocfl.edu.tw</a></span>
          </li>
          <li class="flex items-start gap-space-sm">
            <span class="w-1.5 h-1.5 rounded-full bg-outline mt-2 shrink-0"></span>
            <span>CC-CEDICT, giấy phép CC BY-SA 4.0 · <a class="text-primary hover:underline" href="https://mdbg.net" rel="noopener" target="_blank">mdbg.net</a></span>
          </li>
          <li class="flex items-start gap-space-sm">
            <span class="w-1.5 h-1.5 rounded-full bg-outline mt-2 shrink-0"></span>
            <span>Nghĩa tiếng Việt và lượng từ: CVDICT (Phong Phan), giấy phép CC BY-SA 4.0 · <a class="text-primary hover:underline" href="https://github.com/ph0ngp/CVDICT" rel="noopener" target="_blank">github.com/ph0ngp/CVDICT</a></span>
          </li>
          <li class="flex items-start gap-space-sm">
            <span class="w-1.5 h-1.5 rounded-full bg-outline mt-2 shrink-0"></span>
            <span>Make Me a Hanzi, Hanzi Writer (bút thuận) &amp; HanziLookupJS (nhận dạng chữ viết tay offline, GPLv3 / Arphic Public License)</span>
          </li>
          <li class="flex items-start gap-space-sm">
            <span class="w-1.5 h-1.5 rounded-full bg-outline mt-2 shrink-0"></span>
            <span class="text-on-surface font-medium">Nghĩa tiếng Việt, chủ đề theo Band, đề thi thử CAT &amp; bài nghe chính tả: biên soạn riêng cho trang này</span>
          </li>
        </ul>
      </section>
    </div>
  `);

  // Toggle Token Visibility (updates both type & icon!)
  const btnVis = $("#btnToggleTokenVis");
  if (btnVis) {
    btnVis.onclick = () => {
      const inp = $("#ghToken");
      const ic = $("#tokenVisIcon");
      if (!inp) return;
      const showing = inp.type === "password";
      inp.type = showing ? "text" : "password";
      if (ic) ic.textContent = showing ? "visibility" : "visibility_off";
      btnVis.title = showing ? "Ẩn token" : "Hiển thị token";
      btnVis.setAttribute("aria-label", btnVis.title);
    };
  }

  const setNewEl = $("#setNewPerDay");
  const setRevEl = $("#setRevPerDay");
  const setGramEl = $("#setGrammarPerDay");
  const setDictEl = $("#setDictPerDay");
  let settingsSaveSeq = 0;
  const areSettingsInputsMounted = () => Boolean(
    setNewEl && setNewEl.isConnected &&
    setRevEl && setRevEl.isConnected &&
    setGramEl && setGramEl.isConnected &&
    setDictEl && setDictEl.isConnected
  );
  const saveSettingsGoalsNow = async ({ toast = true, label = "✓ Đã lưu!", syncInputs = true, fallbackToDefaults = false } = {}) => {
    if (!areSettingsInputsMounted()) return;
    const seq = ++settingsSaveSeq;
    const vals = {
      newPerDay: parseGoalValue(setNewEl, 1, 200, fallbackToDefaults ? 8 : Math.max(1, Math.round(Number(S.settings.newPerDay) || 8))),
      reviewPerDay: parseGoalValue(setRevEl, 5, 500, fallbackToDefaults ? 30 : Math.max(5, Math.round(Number(S.settings.reviewPerDay) || 30))),
      grammarPerDay: parseGoalValue(setGramEl, 1, 20, fallbackToDefaults ? 2 : dailyGrammarTarget()),
      dictPerDay: parseGoalValue(setDictEl, 1, 10, fallbackToDefaults ? 1 : dailyDictTarget()),
      ruby: $("#setRuby") ? $("#setRuby").checked : undefined
    };
    if (syncInputs) {
      if (document.activeElement !== setNewEl) setNewEl.value = vals.newPerDay;
      if (document.activeElement !== setRevEl) setRevEl.value = vals.reviewPerDay;
      if (document.activeElement !== setGramEl) setGramEl.value = vals.grammarPerDay;
      if (document.activeElement !== setDictEl) setDictEl.value = vals.dictPerDay;
    }
    const res = await applyDailyGoals(vals);
    if (seq !== settingsSaveSeq) return;
    const msg = $("#settingsGoalMsg");
    if (!res.ok) {
      if (msg) msg.textContent = "⚠ Không lưu được mục tiêu";
      return;
    }
    if (msg) msg.textContent = label;
    if (toast) showToast("Đã lưu mục tiêu học tập hằng ngày!");
  };

  // Bind Setting Presets (populates inputs AND saves immediately!)
  document.querySelectorAll(".btn-setting-preset").forEach((btn) => {
    btn.onclick = () => {
      if (window._goalInputTimer) { clearTimeout(window._goalInputTimer); window._goalInputTimer = null; }
      const n = btn.dataset.presetNew;
      const r = btn.dataset.presetRev;
      const g = btn.dataset.presetGram;
      const d = btn.dataset.presetDict;
      if (setNewEl) setNewEl.value = n;
      if (setRevEl) setRevEl.value = r;
      if (setGramEl && g) setGramEl.value = g;
      if (setDictEl && d) setDictEl.value = d;
      saveSettingsGoalsNow({ toast: true, label: "✓ Đã lưu!", syncInputs: true });
    };
  });

  // Auto-save whenever any of the 4 goal inputs is typed (valid range), changed, or Enter is pressed
  [setNewEl, setRevEl, setGramEl, setDictEl].forEach((inp) => {
    if (!inp) return;
    inp.oninput = () => {
      if (window._goalInputTimer) clearTimeout(window._goalInputTimer);
      const raw = String(inp.value || "").trim();
      const num = Number(raw);
      const min = Number(inp.min) || 1;
      const max = Number(inp.max) || 500;
      if (!raw || !Number.isFinite(num) || num < min || num > max) return;
      window._goalInputTimer = setTimeout(() => {
        window._goalInputTimer = null;
        saveSettingsGoalsNow({ toast: false, label: "✓ Đã tự động lưu!", syncInputs: false });
      }, 250);
    };
    inp.onchange = () => {
      if (window._goalInputTimer) { clearTimeout(window._goalInputTimer); window._goalInputTimer = null; }
      saveSettingsGoalsNow({ toast: false, label: "✓ Đã tự động lưu!", syncInputs: true });
    };
    inp.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (window._goalInputTimer) { clearTimeout(window._goalInputTimer); window._goalInputTimer = null; }
        saveSettingsGoalsNow({ toast: true, label: "✓ Đã lưu!", syncInputs: true });
      }
    };
  });

  // Save Goals & Preferences (explicit button)
  $("#btnSaveGoals").onclick = () => {
    if (window._goalInputTimer) { clearTimeout(window._goalInputTimer); window._goalInputTimer = null; }
    saveSettingsGoalsNow({ toast: true, label: "✓ Đã lưu!", syncInputs: true });
  };

  // Ruby checkbox instant save
  const rubyChk = $("#setRuby");
  if (rubyChk) {
    rubyChk.onchange = async () => {
      S.settings.ruby = rubyChk.checked;
      try { await saveSettings(); } catch (e) {}
    };
  }

  // Theme selector
  const themeSel = $("#theme-preset");
  if (themeSel) {
    themeSel.onchange = () => {
      setTheme(themeSel.value === "dark" ? "dark" : "light");
    };
  }

  // Folder checkboxes in Section 2 (in-place visual update — preserves scroll & unsaved inputs!)
  const updateFolderRowStyle = (chk) => {
    const row = chk.closest("[data-folder-row]");
    if (!row) return;
    const on = !!chk.checked;
    row.classList.toggle("bg-cinnabar-subtle", on);
    row.classList.toggle("bg-surface-container-low", !on);
    const lbl = row.querySelector("[data-folder-lbl]");
    if (lbl) {
      lbl.classList.toggle("text-on-surface", on);
      lbl.classList.toggle("font-semibold", on);
      lbl.classList.toggle("text-on-surface-variant", !on);
    }
    const cnt = row.querySelector("[data-folder-cnt]");
    if (cnt) {
      cnt.classList.toggle("text-primary", on);
      cnt.classList.toggle("font-semibold", on);
      cnt.classList.toggle("text-outline", !on);
    }
  };
  document.querySelectorAll("[data-folder-chk]").forEach((chk) => {
    chk.onchange = async () => {
      const id = chk.dataset.folderChk;
      setFolderOn(id, chk.checked);
      updateFolderRowStyle(chk);
      try { await saveSettings(); } catch (e) {}
    };
  });
  const btnAllBands = $("#btnSelectAllBands");
  if (btnAllBands) {
    btnAllBands.onclick = async () => {
      if (!S.settings.bands || typeof S.settings.bands !== "object") S.settings.bands = {};
      S.bands.forEach((b) => { S.settings.bands[b] = true; });
      document.querySelectorAll('[data-folder-chk][data-is-band="1"]').forEach((chk) => {
        chk.checked = true;
        updateFolderRowStyle(chk);
      });
      try { await saveSettings(); } catch (e) {}
      showToast("Đã bật tất cả 7 cấp độ TOCFL!");
    };
  }

  // Cloud Sync
  $("#btnSaveSync").onclick = async () => {
    const token = $("#ghToken").value.trim();
    const gistId = $("#ghGistId").value.trim();
    const msg = $("#gistMsg");
    if (!token) {
      if (msg) msg.textContent = "Vui lòng nhập GitHub Token trước khi kết nối.";
      showToast("Vui lòng nhập GitHub Token.");
      return;
    }
    if (msg) msg.textContent = "Đang kết nối GitHub và đồng bộ...";
    try {
      const gid = await Sync.connectWithToken(token, gistId);
      if (msg) msg.textContent = "✓ Đồng bộ thành công!";
      const cfg = Sync.getConfig();
      $("#ghGistId").value = cfg.gistId || gid;
      showToast("Kết nối đồng bộ GitHub Gist thành công!");
      VIEWS["cai-dat"]();
    } catch (err) {
      if (msg) msg.textContent = "Lỗi: " + err.message;
      showToast("Không kết nối được: " + err.message);
    }
  };

  $("#btnTestSync").onclick = async () => {
    const token = $("#ghToken").value.trim();
    const gistId = $("#ghGistId").value.trim();
    const msg = $("#gistMsg");
    if (!token) {
      if (msg) msg.textContent = "Vui lòng nhập Token để kiểm tra.";
      showToast("Vui lòng nhập Token để kiểm tra.");
      return;
    }
    if (msg) msg.textContent = "Đang kiểm tra kết nối GitHub...";
    try {
      await Sync.connectWithToken(token, gistId);
      if (msg) msg.textContent = "✓ Kết nối tốt và đã đồng bộ tiến độ!";
      showToast("Kết nối GitHub Gist tốt!");
    } catch (e) {
      if (msg) msg.textContent = "Lỗi: " + e.message;
      showToast("Lỗi kiểm tra: " + e.message);
    }
  };

  const btnDisc = $("#btnDisconnectSync");
  if (btnDisc) {
    btnDisc.onclick = async () => {
      if (confirm("Bạn có chắc muốn ngắt kết nối đồng bộ trên máy này?")) {
        await Sync.disconnect();
        showToast("Đã ngắt kết nối đồng bộ trên máy này.");
        VIEWS["cai-dat"]();
      }
    };
  }

  // Link another device: QR / link with the sync key (read only on this device, shown on demand)
  const linkUrl = () => { const c = Sync.getConfig(); return `${location.origin}${location.pathname}#sync-setup?t=${encodeURIComponent(c.token)}&g=${encodeURIComponent(c.gistId)}`; };
  const loadQR = () => window.qrcode ? Promise.resolve() : new Promise((ok, no) => { const sc = document.createElement("script"); sc.src = "vendor/qrcode.js"; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc); });
  const btnQR = $("#btnShowLinkQR");
  if (btnQR) btnQR.onclick = async () => {
    const box = $("#linkQRBox"), el = $("#linkQR");
    if (!box.classList.contains("hidden")) { box.classList.add("hidden"); el.innerHTML = ""; return; }
    try {
      await loadQR();
      const qr = qrcode(0, "M"); qr.addData(linkUrl()); qr.make();
      el.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
      const svg = el.querySelector("svg"); if (svg) { svg.style.width = "240px"; svg.style.height = "240px"; }
      box.classList.remove("hidden");
      clearTimeout(S._qrHide); S._qrHide = setTimeout(() => { box.classList.add("hidden"); el.innerHTML = ""; }, 120000);
    } catch (e) { $("#linkMsg").textContent = "Không tạo được mã QR, bạn dùng nút Sao chép link nhé."; }
  };
  const btnLink = $("#btnCopyLink");
  if (btnLink) btnLink.onclick = async () => {
    try { await navigator.clipboard.writeText(linkUrl()); $("#linkMsg").textContent = "✓ Đã sao chép. Gửi cho chính bạn (Zalo Cloud, tin nhắn tự gửi), rồi mở link trên điện thoại/tablet."; }
    catch (e) { $("#linkMsg").textContent = "Trình duyệt không cho sao chép, bạn dùng mã QR nhé."; }
  };

  // Fast Code Sync
  $("#btnCopyFastCode").onclick = async () => {
    const msg = $("#fastCodeMsg");
    try {
      const code = await Sync.generateFastCode();
      await navigator.clipboard.writeText(code);
      if (msg) msg.textContent = `✓ Đã sao chép mã tiến độ (${code.length} ký tự) vào clipboard!`;
      showToast("Đã sao chép mã đồng bộ nhanh vào clipboard!");
    } catch (err) {
      if (msg) msg.textContent = "Lỗi tạo mã: " + err.message;
    }
  };

  $("#btnApplyFastCode").onclick = async () => {
    const code = $("#pasteFastCode").value.trim();
    const msg = $("#fastCodeMsg");
    if (!code) {
      if (msg) msg.textContent = "Vui lòng dán mã đồng bộ vào ô trước khi bấm áp dụng.";
      showToast("Vui lòng dán mã đồng bộ vào ô.");
      return;
    }
    try {
      const count = await Sync.applyFastCode(code);
      if (msg) msg.textContent = `✓ Đã nạp thành công ${count} thẻ tiến độ!`;
      $("#pasteFastCode").value = "";
      showToast(`Đã gộp thành công ${count} thẻ tiến độ!`);
      VIEWS["cai-dat"]();
    } catch (e) {
      if (msg) msg.textContent = "Lỗi áp dụng mã: " + e.message;
      showToast("Lỗi áp dụng mã: " + e.message);
    }
  };

  // Export JSON
  $("#btnExportJSON").onclick = async () => {
    const dump = await Store.exportAll();
    const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `so-hoc-tieng-hoa-backup-${dayKey(Date.now())}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Đã xuất file sao lưu tiến độ!");
  };

  // Import JSON (resets file input on cancel/error so same file can be re-selected)
  $("#importFile").onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (!confirm("Bạn có muốn nạp dữ liệu từ file này không?")) {
      e.target.value = "";
      return;
    }
    const strat = document.querySelector('input[name="sync-strategy"]:checked')?.value || "merge";
    try {
      const txt = await file.text();
      const obj = JSON.parse(txt);
      await Store.importAll(obj, strat);
      showToast("Đã nạp dữ liệu thành công! Đang tải lại...");
      setTimeout(() => location.reload(), 400);
    } catch (err) {
      e.target.value = "";
      showToast("Lỗi đọc file backup: " + err.message);
    }
  };

  // Clear Cache (unregisters stale Service Workers cleanly)
  $("#btnClearCache").onclick = async () => {
    if (!confirm("Thao tác này sẽ xóa cache Service Worker và tải lại bản mới nhất. Tiếp tục?")) return;
    try {
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch (e) {}
    location.reload();
  };
};

async function saveSettings() {
  S._settingsWriteSeq = (S._settingsWriteSeq || 0) + 1;
  const snapshot = JSON.parse(JSON.stringify(S.settings || {}));
  const run = async () => {
    await Store.update("kv", "settings", (cur) => {
      if (!cur || typeof cur !== "object") return snapshot;
      const out = Object.assign({}, snapshot);
      // Merge CRDT/LWW sub-fields (daily goals, grammarDone, dictation) against concurrent sync writes
      // while keeping local explicit changes to bands/decks/extra/ruby/secrets and active dictation sentence pos intact.
      if (typeof Store.mergeSettings === "function") {
        const mergedCrdt = Store.mergeSettings(cur, snapshot);
        for (const gk of ["newPerDay", "reviewPerDay", "grammarPerDay", "dictPerDay", "goalsUpdatedAt"]) {
          if (mergedCrdt[gk] !== undefined) out[gk] = mergedCrdt[gk];
          else delete out[gk];
        }
        if (mergedCrdt.grammarDone !== undefined) out.grammarDone = mergedCrdt.grammarDone;
        if (mergedCrdt.grammarDoneRemoved !== undefined) out.grammarDoneRemoved = mergedCrdt.grammarDoneRemoved;
        if (mergedCrdt.grammarSentences !== undefined) out.grammarSentences = mergedCrdt.grammarSentences;
        if (mergedCrdt.grammarSentencesRemoved !== undefined) out.grammarSentencesRemoved = mergedCrdt.grammarSentencesRemoved;
        if (mergedCrdt.reading !== undefined) out.reading = mergedCrdt.reading;
        if (mergedCrdt.speaking !== undefined) out.speaking = mergedCrdt.speaking;
        if (mergedCrdt.dictation !== undefined) {
          out.dictation = mergedCrdt.dictation;
          // Preserve explicit local backward/forward navigation pos for the active dictation topic
          if (snapshot.dictation && snapshot.dictation.last && isPlainObj(snapshot.dictation.pos) && Number.isInteger(snapshot.dictation.pos[snapshot.dictation.last])) {
            if (!isPlainObj(out.dictation.pos)) out.dictation.pos = {};
            out.dictation.pos[snapshot.dictation.last] = snapshot.dictation.pos[snapshot.dictation.last];
            out.dictation.last = snapshot.dictation.last;
          }
        }
      }
      if (cur.lastSyncTime && (!out.lastSyncTime || String(cur.lastSyncTime) > String(out.lastSyncTime))) {
        out.lastSyncTime = cur.lastSyncTime;
      }
      return out;
    });
    updateBadge();
  };
  const p = (window._settingsSaveChain || Promise.resolve()).then(run, run);
  window._settingsSaveChain = p.catch(() => {});
  return p;
}
async function loadProgress(opts = {}) {
  // Drain any in-flight local saveSettings() before reading from storage so disk reflects committed local writes.
  if (window._settingsSaveChain) {
    try { await window._settingsSaveChain; } catch (e) {}
  }
  const seqBefore = S._settingsWriteSeq || 0;
  S.srs = await Store.all("srs"); S.stats = await Store.all("stats"); S.inbox = await Store.all("inbox");
  if (S.notes && S.notes.length) { try { await reconcileWordProgress(); } catch (e) { console.warn(e); } }
  const kv = await Store.all("kv"); S.packs = kv.get("packs") || [];
  if (kv.get("settings")) {
    const loaded = Object.assign({ newPerDay: 8, reviewPerDay: 30, decks: {}, bands: {}, extra: {}, ruby: true, syncToken: "", syncGistId: "", autoSync: true, lastSyncTime: "" }, kv.get("settings"));
    // Only merge liveMem if a brand-new local write occurred WHILE loadProgress() was awaiting storage!
    // Never re-merge pre-sync in-memory settings (avoids overwriting remote dictation.last or looping auto-sync).
    const localWroteDuringLoad = S.ready && (S._settingsWriteSeq || 0) > seqBefore;
    if (localWroteDuringLoad && S.settings && typeof Store.mergeSettings === "function") {
      const liveMem = JSON.parse(JSON.stringify(S.settings));
      const merged = Store.mergeSettings(loaded, liveMem);
      for (const gk of ["newPerDay", "reviewPerDay", "grammarPerDay", "dictPerDay", "goalsUpdatedAt"]) {
        if (merged[gk] !== undefined) loaded[gk] = merged[gk];
      }
      if (merged.grammarDone !== undefined) loaded.grammarDone = merged.grammarDone;
      if (merged.grammarDoneRemoved !== undefined) loaded.grammarDoneRemoved = merged.grammarDoneRemoved;
      if (merged.grammarSentences !== undefined) loaded.grammarSentences = merged.grammarSentences;
      if (merged.grammarSentencesRemoved !== undefined) loaded.grammarSentencesRemoved = merged.grammarSentencesRemoved;
      if (merged.reading !== undefined) loaded.reading = merged.reading;
      if (merged.speaking !== undefined) loaded.speaking = merged.speaking;
      if (merged.dictation !== undefined) loaded.dictation = merged.dictation;
      S.settings = loaded;
      await saveSettings().catch(() => {});
      if (!opts.fromSync && window.Sync && typeof Sync.onCardGraded === "function") Sync.onCardGraded();
    } else {
      S.settings = loaded;
    }
  }
  if (S.vi && kv && typeof kv.entries === "function") {
    for (const [k, v] of kv.entries()) {
      if (k.startsWith("vi_") && v && typeof v === "object") {
        const w = k.slice(3);
        S.vi.set(w, Object.assign({}, S.vi.get(w) || {}, v));
      }
    }
  }
}
function isUserEditingForm() {
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  const box = $("#goalEditBox");
  if (box && !box.hidden) return true;
  const gramBox = $("#grammarInlineAddBox");
  return Boolean(gramBox && !gramBox.hidden);
}
function refreshViewAfterSync() {
  if (!S.ready || isUserEditingForm()) return;
  const h = location.hash;
  const isWriteLib = h === "#luyen-viet/viet-doan" || (h === "#luyen-viet" && S.writeUI && S.writeUI.tab === "compose");
  const isListenLib = h === "#luyen-nghe/nghe-hieu" || (h === "#luyen-nghe" && S.listenUI && S.listenUI.tab === "comp");
  const isRefreshable = h === "#trang-chu" || h === "#" || h === "" || h.startsWith("#cai-dat") || h === "#chinh-ta" || h === "#chep-chinh-ta" || h === "#ngu-phap" || h === "#doc-hieu" || h === "#giao-tiep" || isWriteLib || isListenLib;
  if (isRefreshable) route({ preserveScroll: true });
}
// theme lives in localStorage so it applies before the page paints (see index.html)
function getTheme() { try { return localStorage.getItem("shth-theme") || "light"; } catch (e) { return "light"; } }
function setTheme(v) {
  const mode = v === "dark" ? "dark" : "light";
  try { localStorage.setItem("shth-theme", mode); } catch (e) {}
  if (document.documentElement) {
    document.documentElement.dataset.theme = mode;
    if (document.documentElement.classList) document.documentElement.classList.toggle("dark", mode === "dark");
  }
}

function initSyncUI() {
  const btn = $("#headerSyncBtn");
  const icon = $("#headerSyncIcon");
  const label = $("#headerSyncLabel");
  if (!btn) return;

  btn.onclick = async () => {
    if (!Sync.isConfigured()) {
      location.hash = "#cai-dat";
      setTimeout(() => {
        const el = $("#sync-panel");
        if (el) el.scrollIntoView({ behavior: "smooth" });
      }, 100);
      return;
    }
    try {
      await Sync.syncNow();
      updateBadge();
    } catch (e) {
      alert("Lỗi đồng bộ: " + e.message);
    }
  };

  Sync.onStatusChange((status, detail) => {
    if (status === "syncing") {
      btn.classList.add("syncing");
      btn.classList.remove("synced");
      if (label) label.textContent = "Đang đồng bộ...";
    } else if (status === "success") {
      btn.classList.remove("syncing");
      btn.classList.add("synced");
      if (label) label.textContent = "Đã đồng bộ";
      setTimeout(() => {
        if (label) label.textContent = "Đồng bộ";
      }, 4000);
      refreshViewAfterSync();
    } else if (status === "error") {
      btn.classList.remove("syncing");
      btn.classList.remove("synced");
      if (label) label.textContent = "Lỗi đồng bộ";
      const badge = $("#syncStatusBadge");
      const last = $("#displayLastSync");
      if (badge) { badge.textContent = "Đồng bộ lỗi"; badge.className = "sync-badge inactive"; }
      if (last) last.textContent = "Đồng bộ lỗi: " + detail;
    } else {
      btn.classList.remove("syncing");
      if (label) label.textContent = "Đồng bộ";
    }
  });


}

// ---------------- boot ----------------
(async function boot() {
  try { setTheme(getTheme()); } catch (e) {}
  const setBootStatus = (title, sub) => {
    const t = $("#bootStatusTitle"), s = $("#bootStatusSub");
    if (t) { t.textContent = title; if (s && sub) s.textContent = sub; }
    else $("#view").innerHTML = `<div class="note">${esc(title)}</div>`;
  };
  try {
    setBootStatus("Đang tải bảng từ TOCFL…", "Khởi tạo từ vựng Phồn thể Đài Loan và dữ liệu giải thích chi tiết.");
    const [t, decks] = await Promise.all([getJSON("data/tocfl.json"), getJSON("data/decks.json")]);
    S.bands = t.bands; S.tocfl = t.words; S.decks = decks;
    try { S.topics = await getJSON("data/chu-de.json"); } catch (e) { S.topics = []; }
    try {
      const vi = await getJSON("data/vi/index.json");
      const parts = await Promise.all((vi.files || []).map((f) => getJSON("data/vi/" + f)));
      for (const part of parts) {
        for (const [w, v] of Object.entries(part)) S.vi.set(w, v);
      }
    } catch (e) { console.warn("Vietnamese batches not loaded:", e); }
    try {
      const ri = await getJSON("data/rich/index.json");
      for (const part of await Promise.all((ri.files || []).map((f) => getJSON("data/rich/" + f)))) addRich(part);
    } catch (e) { console.warn("Rich word data not loaded:", e); }
    try { for (const a of await getJSON("data/abbr.json")) { S.abbrS.set(a.s, a); if (!S.abbrF.has(a.f)) S.abbrF.set(a.f, a); } } catch (e) { /* no abbreviation list */ }
    buildNotes();
    setBootStatus("Đang mở tiến độ học…", "Khôi phục thẻ SRS, chuỗi ngày học và cài đặt cá nhân của bạn.");
    try { await loadProgress(); } catch (e) { S.storageError = true; }
    if (typeof syncAllInboxNotes === "function") syncAllInboxNotes();
    if (typeof pruneAndSyncSrs === "function") await pruneAndSyncSrs();
    const fillMissingVi = (atBoot) => ensureVi(S.notes.filter((n) => !n.rich && (n.inbox || (S.settings.extra && S.settings.extra[n.w]) || noteLevel(n) > 0)).map((n) => n.w)).then((ch) => { if (ch && !isUserEditingForm() && (atBoot || !location.hash.startsWith("#hoc"))) route(); }).catch(() => {});
    S.ready = true;
    initSyncUI();
    route();
    fillMissingVi(true);
    // background: explanations for the words in today's folders, so card types and the answer side are complete
    setTimeout(() => ensureRich(S.notes.filter((n) => needsRich(n) && (n.inbox || inLearning(n) || noteLevel(n) > 0)).map((n) => n.w)).catch(() => {}), 1200);
    if (window.Sync && Sync.isConfigured() && Sync.getConfig().autoSync) {
      Sync.syncNow().then(() => {
        if (typeof syncAllInboxNotes === "function") syncAllInboxNotes();
        fillMissingVi();
        updateBadge();
      }).catch((e) => console.warn("Initial sync background failed:", e));
    }
    if (S.storageError) $("#view").insertAdjacentHTML("afterbegin", `<div class="note">Trình duyệt chưa cho lưu tiến độ (có thể đang ở chế độ ẩn danh). Bạn vẫn học được, nhưng kết quả có thể không được giữ lại.</div>`);
    fetch("data/cedict.tsv").then((r) => r.text()).then((txt) => {
      const m = new Map(); for (const line of txt.split("\n")) { const [w, py, defs] = line.split("\t"); if (!w) continue; if (!m.has(w)) m.set(w, []); m.get(w).push([py, defs]); }
      S.ced = m; const h = location.hash; if (h.startsWith("#tu") || h.startsWith("#thu-muc") || h.startsWith("#nhap")) route();
    }).catch(() => {});
    getJSON("data/hanzi_dict.json").then((d) => {
      S.hanziDict = d;
      const h = location.hash || "";
      if (h.startsWith("#tu") || (h === "#luyen-viet" || h.startsWith("#luyen-viet/hanzi") || h.startsWith("#luyen-viet/tu/")) && !isUserEditingForm()) route({ preserveScroll: true });
    }).catch(() => {});
    getJSON("data/vi-ex.json").then((d) => { S.viEx = d; }).catch(() => {});
    getJSON("data/tbcl_examples.json").then((d) => {
      S.tbcl = d;
      if (location.hash.startsWith("#tu")) route();
    }).catch(() => {});
  } catch (e) { $("#view").innerHTML = `<div class="note">Không tải được dữ liệu: ${esc(e.message)}. Nếu mở bằng file trực tiếp trên máy, hãy dùng đường link GitHub Pages.</div>`; }
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
      reg.update();
    }).catch(() => {});
    let swReloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (swReloading) return;
      swReloading = true;
      location.reload();
    });
  }
})();
