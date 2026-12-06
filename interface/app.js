const API_BASE = window.location.origin;
const STORAGE_KEY = "jaden_sessions_v1";
const THEME_KEY = "jaden_theme_v1";

let sessions = [];
const STORE_BASE = `http://127.0.0.1:${(parseInt(window.location.port, 10) || 80) + 1}`;
let diskMode = false;
let serverCtx = 4096;
let activeSessionId = null;
let abortController = null;
let thinkingEnabled = false;
let stagedImageDataUrl = null;
let searchFilter = "";

// DOM Refs
const mainStage = document.getElementById("mainStage");
const serverStatus = document.getElementById("serverStatus");
const statusText = document.getElementById("statusText");
const modelBadge = document.getElementById("modelBadge");
const tpsReadout = document.getElementById("tpsReadout");
const coreEmblem = document.getElementById("coreEmblem");
const historyList = document.getElementById("historyList");
const messagesContainer = document.getElementById("messagesContainer");
const emptyState = document.getElementById("emptyState");
const featureCards = document.getElementById("featureCards");
const chatViewport = document.getElementById("chatViewport");
const promptInput = document.getElementById("promptInput");
const sendBtn = document.getElementById("sendBtn");
const stopBtn = document.getElementById("stopBtn");
const themeToggleBtn = document.getElementById("themeToggleBtn");
const deepThinkBtn = document.getElementById("deepThinkBtn");
const deepThinkLabel = document.getElementById("deepThinkLabel");
const composerDock = document.getElementById("composerDock");
const jumpBtn = document.getElementById("jumpBtn");
const sidebar = document.getElementById("sidebar");
const scrim = document.getElementById("scrim");
const searchWrap = document.getElementById("searchWrap");
const paramsCollapse = document.getElementById("paramsCollapse");

const tempInput = document.getElementById("tempInput");
const topPInput = document.getElementById("topPInput");
const maxTokInput = document.getElementById("maxTokInput");
const sysPromptInput = document.getElementById("sysPromptInput");

const imagePreviewBar = document.getElementById("imagePreviewBar");
const imagePreviewThumb = document.getElementById("imagePreviewThumb");
const imageFileInput = document.getElementById("imageFileInput");

// --- Motion, scroll & UI-state helpers ---
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let chatLayout = false;
let stickToBottom = true;
let liteMode = false;

// Runs a DOM update inside a View Transition when supported, otherwise immediately.
function withTransition(update, cls = "vt-layout") {
  if (!document.startViewTransition || reduceMotion.matches || liteMode) return update();
  const root = document.documentElement;
  root.classList.add(cls);
  const t = document.startViewTransition(update);
  t.ready.catch(() => {});
  t.finished.catch(() => {}).finally(() => root.classList.remove(cls));
}

function scrollToBottom(smooth = false) {
  stickToBottom = true;
  jumpBtn.classList.remove("show");
  chatViewport.scrollTo({ top: chatViewport.scrollHeight, behavior: smooth && !reduceMotion.matches ? "smooth" : "auto" });
}
function followScroll() {
  if (stickToBottom) chatViewport.scrollTop = chatViewport.scrollHeight;
}
function updateSendState() {
  sendBtn.disabled = !promptInput.value.trim() && !stagedImageDataUrl;
}
function setGenerating(on) {
  composerDock.classList.toggle("is-generating", on);
  mainStage.classList.toggle("generating", on);
  coreEmblem.classList.toggle("busy", on);
}
function toggleCollapse(el) {
  const open = !el.classList.contains("open");
  el.classList.toggle("open", open);
  el.inert = !open;
  return open;
}
function openSidebar(open) {
  sidebar.classList.toggle("open", open);
  scrim.classList.toggle("show", open);
}
const closeSidebar = () => openSidebar(false);

// --- Theme (Syntrix Dark Aurora Default + Light Mode Toggle) ---
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(THEME_KEY, theme);
  themeToggleBtn.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
}
applyTheme(localStorage.getItem(THEME_KEY) || "dark");

themeToggleBtn.onclick = () => {
  const root = document.documentElement;
  const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";

  if (!document.startViewTransition || reduceMotion.matches || liteMode) {
    root.classList.add("theme-fade");
    applyTheme(next);
    setTimeout(() => root.classList.remove("theme-fade"), 400);
    return;
  }

  // Circular reveal from the toggle button
  const r = themeToggleBtn.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.classList.add("vt-theme");
  const t = document.startViewTransition(() => applyTheme(next));
  t.ready
    .then(() =>
      root.animate(
        { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 550, easing: "cubic-bezier(0.22, 1, 0.36, 1)", pseudoElement: "::view-transition-new(root)" }
      )
    )
    .catch(() => {});
  t.finished.catch(() => {}).finally(() => root.classList.remove("vt-theme"));
};

// --- Deep Think Toggle ---
function setThinking(state) {
  thinkingEnabled = state;
  deepThinkLabel.textContent = thinkingEnabled ? "Deep Think: On" : "Deep Think: Off";
  deepThinkBtn.classList.toggle("active", thinkingEnabled);
}
deepThinkBtn.onclick = () => setThinking(!thinkingEnabled);

// --- Server Health & Model Detection ---
async function checkHealth() {
  try {
    const res = await fetch(`${API_BASE}/health`);
    if (res.ok) {
      serverStatus.className = "model-pill online";
      statusText.textContent = "Online";
      fetchModelInfo();
      return;
    }
    serverStatus.className = "model-pill";
    statusText.textContent = "Loading...";
  } catch {
    serverStatus.className = "model-pill offline";
    statusText.textContent = "Offline";
  }
  setTimeout(checkHealth, 2500);
}

async function fetchModelInfo() {
  try {
    const res = await fetch(`${API_BASE}/v1/models`);
    const data = await res.json();
    if (data?.data?.[0]?.id) {
      const raw = data.data[0].id.split(/[\\/]/).pop().replace(".gguf", "");
      modelBadge.textContent = raw.replace(/^Qwen_/, "").replace(/-Q4_K_M$/i, "");
    }
    const props = await (await fetch(`${API_BASE}/props`)).json();
    const nctx = props?.default_generation_settings?.n_ctx;
    if (nctx > 0) serverCtx = nctx;
  } catch {}
}

// --- Offline Markdown & Math Formatter ---
function escapeHtml(str) {
  return str.replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

function formatMathUnicode(tex) {
  return escapeHtml(tex)
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, "($1)/($2)")
    .replace(/\\sqrt\{([^}]+)\}/g, "√($1)")
    .replace(/\\times/g, "×")
    .replace(/\\cdot/g, "·")
    .replace(/\\leq/g, "≤")
    .replace(/\\geq/g, "≥")
    .replace(/\\neq/g, "≠")
    .replace(/\\approx/g, "≈")
    .replace(/\\infty/g, "∞")
    .replace(/\\sum/g, "∑")
    .replace(/\\theta/g, "θ")
    .replace(/\\alpha/g, "α")
    .replace(/\\beta/g, "β")
    .replace(/\\lambda/g, "λ")
    .replace(/\\pi/g, "π")
    .replace(/\^\{([^}]+)\}/g, "<sup>$1</sup>")
    .replace(/\^([0-9a-zA-Z])/g, "<sup>$1</sup>")
    .replace(/_\{([^}]+)\}/g, "<sub>$1</sub>")
    .replace(/_([0-9a-zA-Z])/g, "<sub>$1</sub>");
}

// --- Rich blocks: ```chart (SVG), ```html (sandboxed preview), markdown tables ---
const UI_HINT = '\nWhen useful: for a chart, write a ```chart block with JSON like {"type":"bar|line|pie","title":"...","labels":["A","B"],"values":[1,2]} (or "series":[{"name":"x","values":[1,2]}] for several series). For a visual demo, write one complete self-contained page in a ```html block. Use markdown tables for comparisons.';
const CHART_COLORS = ["#2dd4bf", "#38bdf8", "#D97757", "#a78bfa", "#f59e0b", "#f472b6"];
const CSP_META = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:">`;

function hashStr(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
function fmtNum(v) {
  return Math.abs(v) >= 1000 ? (v / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(+v.toFixed(2));
}

// Returns chart HTML, or null if the JSON is invalid (caller falls back to a normal code block)
function chartSVG(src) {
  let spec;
  try { spec = JSON.parse(src); } catch { return null; }
  if (!spec || typeof spec !== "object") return null;
  const type = String(spec.type || "bar").toLowerCase();
  const labels = (Array.isArray(spec.labels) ? spec.labels : []).map(String);
  const raw = Array.isArray(spec.series) ? spec.series : [{ name: spec.title, values: spec.values }];
  const series = raw.filter(s => s && Array.isArray(s.values)).map(s => ({ name: String(s.name ?? ""), values: s.values.map(Number) }));
  if (!series.length || !labels.length || series.some(s => s.values.some(Number.isNaN))) return null;
  const n = labels.length;
  const title = spec.title ? `<div class="chart-title">${escapeHtml(String(spec.title))}</div>` : "";
  let svg = "";

  if (type === "pie") {
    const vals = series[0].values.slice(0, n);
    const total = vals.reduce((a, b) => a + Math.max(b, 0), 0);
    if (!total) return null;
    const cx = 115, cy = 115, r = 100;
    const pt = a => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
    let a0 = -Math.PI / 2, legend = "";
    vals.forEach((v, i) => {
      const share = Math.max(v, 0) / total, a1 = a0 + share * 2 * Math.PI, c = CHART_COLORS[i % 6];
      const tip = `<title>${escapeHtml(labels[i] ?? "")}: ${fmtNum(v)}</title>`;
      if (share > 0.9999) svg += `<circle class="chart-slice" cx="${cx}" cy="${cy}" r="${r}" fill="${c}">${tip}</circle>`;
      else if (share > 0) svg += `<path class="chart-slice" d="M${cx} ${cy} L${pt(a0)} A${r} ${r} 0 ${share > 0.5 ? 1 : 0} 1 ${pt(a1)} Z" fill="${c}" style="animation-delay:${(i * 0.07).toFixed(2)}s">${tip}</path>`;
      legend += `<span><i style="background:${c}"></i>${escapeHtml(labels[i] ?? "")} · ${Math.round(share * 100)}%</span>`;
      a0 = a1;
    });
    return `${title}<svg class="pie" viewBox="0 0 230 230" role="img">${svg}</svg><div class="chart-legend">${legend}</div>`;
  }

  const W = 520, H = 270, L = 40, R = 12, T = 12, B = 30, iw = W - L - R, ih = H - T - B;
  const all = series.flatMap(s => s.values.slice(0, n));
  const lo = Math.min(0, ...all), mx = Math.max(0, ...all) || 1;
  const p = 10 ** Math.floor(Math.log10(mx)), m = mx / p;
  const hi = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  const y = v => T + ((hi - v) / (hi - lo)) * ih;
  const lab = l => escapeHtml(n > 6 && l.length > 7 ? l.slice(0, 6) + "…" : l);

  for (let i = 0; i <= 4; i++) {
    const v = lo + ((hi - lo) * i) / 4, yy = y(v).toFixed(1);
    svg += `<line class="chart-grid" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text class="chart-text" x="${L - 6}" y="${+yy + 3}" text-anchor="end">${fmtNum(v)}</text>`;
  }

  if (type === "line") {
    const xs = i => (n === 1 ? L + iw / 2 : L + (i * iw) / (n - 1));
    series.forEach((s, si) => {
      const c = CHART_COLORS[si % 6], vs = s.values.slice(0, n);
      svg += `<polyline class="chart-line" pathLength="1" stroke="${c}" style="animation-delay:${(si * 0.15).toFixed(2)}s" points="${vs.map((v, i) => `${xs(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}"/>`;
      vs.forEach((v, i) => { svg += `<circle class="chart-dot" cx="${xs(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.5" fill="${c}"><title>${escapeHtml(labels[i])}: ${fmtNum(v)}</title></circle>`; });
    });
    labels.forEach((l, i) => { svg += `<text class="chart-text" x="${xs(i).toFixed(1)}" y="${H - 10}" text-anchor="middle">${lab(l)}</text>`; });
  } else {
    const gw = iw / n, bw = (gw * 0.72) / series.length, y0 = y(0);
    series.forEach((s, si) => s.values.slice(0, n).forEach((v, i) => {
      const x = L + i * gw + gw * 0.14 + si * bw, y1 = y(v);
      svg += `<rect class="chart-bar" x="${x.toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${Math.max(bw - 2, 1).toFixed(1)}" height="${Math.max(Math.abs(y0 - y1), 1).toFixed(1)}" rx="3" fill="${CHART_COLORS[si % 6]}" style="animation-delay:${(i * 0.04 + si * 0.08).toFixed(2)}s"><title>${escapeHtml(labels[i])}: ${fmtNum(v)}</title></rect>`;
    }));
    labels.forEach((l, i) => { svg += `<text class="chart-text" x="${(L + i * gw + gw / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle">${lab(l)}</text>`; });
  }

  const legend = series.length > 1
    ? `<div class="chart-legend">${series.map((s, i) => `<span><i style="background:${CHART_COLORS[i % 6]}"></i>${escapeHtml(s.name)}</span>`).join("")}</div>`
    : "";
  return `${title}<svg viewBox="0 0 ${W} ${H}" role="img">${svg}</svg>${legend}`;
}

function renderCodeBlock(b) {
  const lang = b.lang.toLowerCase();
  if (lang === "chart") {
    if (b.open) return `<div class="rich-block rb-pending">Drawing chart…</div>`;
    const inner = chartSVG(b.code);
    if (inner) return `<div class="rich-block chart-block" data-rb="${hashStr(b.code)}">${inner}</div>`;
  }
  if (lang === "html" && !b.open) { // preview only once the fence is closed; sandboxed + CSP blocks all network
    const looksPage = /<(html|body|style|script|canvas|svg)\b/i.test(b.code);
    return `<div class="rich-block html-block${looksPage ? "" : " show-code"}" data-rb="${hashStr(b.code)}">` +
      `<div class="rb-bar"><span class="rb-title">HTML</span><div class="rb-tabs"><button type="button" class="rb-tab" data-tab="preview">Preview</button><button type="button" class="rb-tab" data-tab="code">Code</button></div></div>` +
      `<iframe class="rb-frame" sandbox="allow-scripts" srcdoc="${escapeHtml(CSP_META + b.code)}"></iframe>` +
      `<pre><code class="language-html">${escapeHtml(b.code)}</code></pre></div>`;
  }
  return `<pre><code class="language-${escapeHtml(b.lang)}">${escapeHtml(b.code)}</code></pre>`;
}

function renderRichText(raw) {
  // Think blocks are stashed as placeholders so escapeHtml() below doesn't turn the <details> tags into text
  const thinkBlocks = [];
  let text = raw.replace(/<think>([\s\S]*?)<\/think>/gi, (_, thought) => {
    if (!thought.trim()) return "";
    thinkBlocks.push(`<details class="think-block"><summary>Reasoning Trace</summary><div>${escapeHtml(thought.trim()).replace(/\n/g, "<br>")}</div></details>`);
    return `%%THINK_BLOCK_${thinkBlocks.length - 1}%%`;
  });

  text = text.replace(/<think>([\s\S]*)$/i, (_, thought) => {
    thinkBlocks.push(`<details class="think-block" data-live="1" open><summary>Thinking...</summary><div>${escapeHtml(thought.trim()).replace(/\n/g, "<br>")}</div></details>`);
    return `%%THINK_BLOCK_${thinkBlocks.length - 1}%%`;
  });

  const codeBlocks = [];
  text = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    codeBlocks.push({ lang, code });
    return `%%CODE_BLOCK_${codeBlocks.length - 1}%%`;
  });
  // Still-streaming (unterminated) code fence: render it as a code block right away
  text = text.replace(/```(\w*)\n?([\s\S]*)$/, (_, lang, code) => {
    codeBlocks.push({ lang, code, open: true });
    return `%%CODE_BLOCK_${codeBlocks.length - 1}%%`;
  });

  const mathBlocks = [];
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => {
    mathBlocks.push({ tex: tex.trim(), display: true });
    return `%%MATH_BLOCK_${mathBlocks.length - 1}%%`;
  });
  text = text.replace(/\$([^\n$]+?)\$/g, (_, tex) => {
    mathBlocks.push({ tex: tex.trim(), display: false });
    return `%%MATH_BLOCK_${mathBlocks.length - 1}%%`;
  });

  // Markdown tables
  const tables = [];
  text = text.replace(/(^|\n)((?:[ \t]*\|[^\n]*\|[ \t]*(?:\n|$)){2,})/g, (m, lead, block) => {
    const rows = block.trim().split("\n").map(r => r.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim()));
    if (rows.length < 2 || !rows[1].every(c => /^:?-{2,}:?$/.test(c))) return m;
    const cell = c => escapeHtml(c).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>");
    const head = `<tr>${rows[0].map(c => `<th>${cell(c)}</th>`).join("")}</tr>`;
    const body = rows.slice(2).map(r => `<tr>${r.map(c => `<td>${cell(c)}</td>`).join("")}</tr>`).join("");
    tables.push(`<div class="table-wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`);
    return `${lead}%%TABLE_${tables.length - 1}%%\n`;
  });

  let html = escapeHtml(text);

  html = html.replace(/^### (.+)$/gm, "<h3>$1</h3>");
  html = html.replace(/^## (.+)$/gm, "<h2>$1</h2>");
  html = html.replace(/^# (.+)$/gm, "<h1>$1</h1>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/^\s*[-*] (.+)$/gm, "<li>$1</li>");
  html = html.replace(/(<li>[\s\S]*?<\/li>)/g, "<ul>$1</ul>").replace(/<\/ul>\s*<ul>/g, "");
  html = html.replace(/\n{2,}/g, "</p><p>").replace(/\n/g, "<br>");
  html = html.replace(/%%THINK_BLOCK_(\d+)%%(?:<br>)*/g, (_, i) => `</p>${thinkBlocks[Number(i)]}<p>`);
  html = html.replace(/%%TABLE_(\d+)%%(?:<br>)*/g, (_, i) => `</p>${tables[Number(i)]}<p>`);
  html = `<p>${html}</p>`.replace(/<p>(?:<br>)*<\/p>/g, "");

  html = html.replace(/%%MATH_BLOCK_(\d+)%%/g, (_, idx) => {
    const m = mathBlocks[Number(idx)];
    const rendered = formatMathUnicode(m.tex);
    return m.display ? `<div class="math-display">${rendered}</div>` : `<span class="math-inline">${rendered}</span>`;
  });

  html = html.replace(/%%CODE_BLOCK_(\d+)%%/g, (_, idx) => {
    return renderCodeBlock(codeBlocks[Number(idx)]);
  });

  return html;
}

// Updates only what changed, block by block, so finished paragraphs/code aren't rebuilt on every token
function patchHTML(container, html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const next = [...tpl.content.childNodes];

  next.forEach((n, i) => {
    const o = container.childNodes[i];
    if (!o) return container.appendChild(n);
    if (o.nodeType !== 1 || n.nodeType !== 1 || o.tagName !== n.tagName) return container.replaceChild(n, o);
    if (o.dataset.rb || n.dataset.rb) { // chart/preview blocks: keep as-is (iframe, tab state, animation) unless content changed
      if (o.dataset.rb !== n.dataset.rb) container.replaceChild(n, o);
      return;
    }

    if (o.tagName === "PRE") {
      const oc = o.querySelector("code"), nc = n.querySelector("code");
      if (oc.textContent !== nc.textContent) oc.textContent = nc.textContent;
      oc.className = nc.className;
    } else if (o.tagName === "DETAILS") {
      o.querySelector("summary").textContent = n.querySelector("summary").textContent;
      const od = o.querySelector(":scope > div"), nd = n.querySelector(":scope > div");
      if (od.innerHTML !== nd.innerHTML) od.innerHTML = nd.innerHTML;
      const wasLive = "live" in o.dataset, isLive = "live" in n.dataset;
      if (isLive) o.dataset.live = "1"; else delete o.dataset.live;
      if (wasLive && !isLive) o.open = false; // auto-collapse once thinking is done; user toggles are respected otherwise
    } else if (o.innerHTML !== n.innerHTML || o.className !== n.className) {
      o.innerHTML = n.innerHTML;
      o.className = n.className;
    }
  });

  while (container.childNodes.length > next.length) container.lastChild.remove();
}

function attachCopyButtons(container) {
  container.querySelectorAll("pre").forEach(pre => {
    if (pre.querySelector(".code-copy-btn")) return;
    const btn = document.createElement("button");
    btn.className = "code-copy-btn";
    btn.textContent = "Copy";
    btn.onclick = () => {
      const code = pre.querySelector("code")?.innerText || "";
      navigator.clipboard.writeText(code);
      btn.textContent = "Copied";
      setTimeout(() => (btn.textContent = "Copy"), 1500);
    };
    pre.appendChild(btn);
  });
}

// --- Sessions & Layout Switching ---
// --- Storage: USB folder via the helper (data/conversations), browser storage only as a fallback ---
const savedSnap = new Map(); // chat id -> JSON last written to the USB
let saveChain = Promise.resolve(true);
let saveTimer = 0;

function setStoreState(kind, text) {
  const el = document.getElementById("storeState");
  el.className = "store-state " + kind;
  el.querySelector("span").textContent = text;
  el.title = text;
}

async function initStorage() {
  let local = [];
  try { local = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"); } catch {}
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 1500);
    const res = await fetch(`${STORE_BASE}/api/chats`, { signal: ctl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error("store");
    sessions = await res.json();
    diskMode = true;
  } catch {
    sessions = local;
    setStoreState("browser", "Browser storage (USB helper offline)");
    return;
  }
  sessions.forEach(s => savedSnap.set(s.id, JSON.stringify(s)));

  // One-time move of old browser-stored chats onto the USB, then wipe the host copy
  if (local.length) {
    const have = new Set(sessions.map(s => s.id));
    local.forEach(s => { if (!have.has(s.id)) sessions.push(s); });
    if (await persistNow()) { try { localStorage.removeItem(STORAGE_KEY); } catch {} }
  }
  const stamp = s => parseInt(String(s.id).replace(/\D/g, ""), 10) || 0;
  sessions.sort((a, b) => stamp(b) - stamp(a));
  if (!document.getElementById("storeState").classList.contains("error")) setStoreState("usb", "Saved to USB · data/conversations");
}

function persistNow() {
  clearTimeout(saveTimer);
  saveChain = saveChain.then(async () => {
    const ops = [], live = new Set();
    const put = (id, body) => fetch(`${STORE_BASE}/api/chats/${encodeURIComponent(id)}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body
    }).then(r => { if (!r.ok) throw new Error("put"); savedSnap.set(id, body); });

    for (const s of sessions) {
      live.add(s.id);
      const snap = JSON.stringify(s);
      if (savedSnap.get(s.id) !== snap) ops.push(put(s.id, snap));
    }
    for (const id of [...savedSnap.keys()]) {
      if (!live.has(id)) ops.push(fetch(`${STORE_BASE}/api/chats/${encodeURIComponent(id)}`, { method: "DELETE" })
        .then(r => { if (!r.ok) throw new Error("del"); savedSnap.delete(id); }));
    }
    if (!ops.length) return true;
    setStoreState("saving", "Saving to USB...");
    const ok = (await Promise.allSettled(ops)).every(r => r.status === "fulfilled");
    setStoreState(ok ? "usb" : "error", ok ? "Saved to USB · data/conversations" : "USB write failed, retrying");
    return ok;
  });
  return saveChain;
}

function saveSessions() {
  if (diskMode) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistNow, 400);
  } else {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions)); } catch {}
  }
  renderSidebar();
}
document.addEventListener("visibilitychange", () => { if (diskMode && document.hidden) persistNow(); });

function createSession(animate = true) {
  const current = getActiveSession();
  if (current && current.messages.length === 0) { // already on an empty chat, don't pile up "New Chat" entries
    promptInput.focus();
    return;
  }
  const id = "sess_" + Date.now();
  sessions.unshift({ id, title: "New Chat", messages: [] });
  activeSessionId = id;
  saveSessions();
  renderMessages(animate);
}

function getActiveSession() {
  return sessions.find(s => s.id === activeSessionId);
}

function deleteSession(id, el) {
  const finish = () => {
    sessions = sessions.filter(s => s.id !== id);
    const wasActive = id === activeSessionId;
    if (wasActive) activeSessionId = sessions[0]?.id ?? null;
    saveSessions();
    if (wasActive) renderMessages();
  };
  if (reduceMotion.matches) return finish();
  el.style.maxHeight = el.offsetHeight + "px";
  void el.offsetHeight; // commit start height so max-height can animate
  el.classList.add("removing");
  el.style.maxHeight = "0px";
  setTimeout(finish, 260);
}

let renderedIds = new Set();
function renderSidebar() {
  historyList.innerHTML = "";
  const filtered = sessions.filter(s => s.title.toLowerCase().includes(searchFilter.toLowerCase()));
  filtered.forEach((s, i) => {
    const isNew = !renderedIds.has(s.id);
    const div = document.createElement("div");
    div.className = "history-item" + (s.id === activeSessionId ? " active" : "") + (isNew ? " enter" : "");
    if (isNew) div.style.animationDelay = Math.min(i, 8) * 30 + "ms";

    const title = document.createElement("span");
    title.className = "history-title";
    title.textContent = s.title;

    const del = document.createElement("button");
    del.type = "button";
    del.className = "history-del";
    del.textContent = "×";
    del.setAttribute("aria-label", "Delete chat");
    del.onclick = e => { e.stopPropagation(); deleteSession(s.id, div); };

    div.append(title, del);
    div.onclick = () => {
      closeSidebar();
      if (s.id === activeSessionId) return;
      activeSessionId = s.id;
      renderSidebar();
      renderMessages();
    };
    historyList.appendChild(div);
  });
  renderedIds = new Set(sessions.map(s => s.id));
}

function applyLayout(hasMessages) {
  mainStage.classList.toggle("chat-active", hasMessages);
  emptyState.classList.toggle("hidden", hasMessages);
  featureCards.classList.toggle("hidden", hasMessages);
  messagesContainer.classList.toggle("hidden", !hasMessages);
  if (!hasMessages) jumpBtn.classList.remove("show");
}
function forceLayout(hasMessages) {
  chatLayout = hasMessages;
  applyLayout(hasMessages);
}
// Welcome <-> chat flip: the composer glides between its two positions
function setLayoutMode(hasMessages) {
  if (chatLayout === hasMessages) return;
  chatLayout = hasMessages;
  withTransition(() => applyLayout(hasMessages));
}

// animate=false must be used when new DOM is added right after the call (e.g. regenerate)
function renderMessages(animate = true) {
  const draw = () => {
    const session = getActiveSession();
    messagesContainer.innerHTML = "";
    const has = !!session && session.messages.length > 0;
    forceLayout(has);
    if (!has) return;
    session.messages.forEach((m, idx) => appendMessageDOM(m.role, m.content, m.image, idx));
    scrollToBottom();
  };
  animate ? withTransition(draw) : draw();
}

function appendMessageDOM(role, content, imageUrl = null, msgIndex = null, animate = false) {
  setLayoutMode(true);
  const wrapper = document.createElement("div");
  wrapper.className = `msg ${role}` + (animate ? " enter" : "");
  wrapper.dataset.raw = content;

  const header = document.createElement("div");
  header.className = "msg-header";
  header.innerHTML = `<span>${role === "user" ? "YOU" : "JADEN"}</span>`;

  if (role === "assistant") {
    const actions = document.createElement("div");
    actions.className = "msg-actions";

    const regenBtn = document.createElement("button");
    regenBtn.className = "mini-btn";
    regenBtn.textContent = "Regenerate";
    regenBtn.onclick = () => regenerateFrom(msgIndex);

    const copyBtn = document.createElement("button");
    copyBtn.className = "mini-btn";
    copyBtn.textContent = "Copy";
    copyBtn.onclick = () => {
      navigator.clipboard.writeText(wrapper.dataset.raw || content);
      copyBtn.textContent = "Copied";
      setTimeout(() => (copyBtn.textContent = "Copy"), 1500);
    };

    actions.appendChild(regenBtn);
    actions.appendChild(copyBtn);
    header.appendChild(actions);
  }

  wrapper.appendChild(header);

  if (imageUrl) {
    const img = document.createElement("img");
    img.src = imageUrl;
    img.className = "msg-thumb";
    wrapper.appendChild(img);
  }

  const body = document.createElement("div");
  body.className = "msg-body";
  body.innerHTML = role === "user" ? escapeHtml(content).replace(/\n/g, "<br>") : renderRichText(content);

  wrapper.appendChild(body);
  messagesContainer.appendChild(wrapper);
  if (role === "assistant") attachCopyButtons(body);
  return wrapper;
}

function regenerateFrom(assistantIndex) {
  if (abortController) return;
  const session = getActiveSession();
  if (!session || assistantIndex == null || assistantIndex < 1) return;
  const userMsg = session.messages[assistantIndex - 1];
  if (!userMsg || userMsg.role !== "user") return;
  session.messages = session.messages.slice(0, assistantIndex - 1);
  saveSessions();
  renderMessages(false);
  sendMessage(userMsg.content, userMsg.image);
}

// --- Image Staging ---
document.getElementById("attachImgBtn").onclick = () => imageFileInput.click();
document.getElementById("sidebarAttachBtn").onclick = () => imageFileInput.click();

imageFileInput.onchange = e => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    stagedImageDataUrl = reader.result;
    imagePreviewThumb.src = stagedImageDataUrl;
    imagePreviewBar.classList.remove("hidden");
    updateSendState();
  };
  reader.readAsDataURL(file);
};

document.getElementById("removeImageBtn").onclick = () => {
  stagedImageDataUrl = null;
  imageFileInput.value = "";
  imagePreviewBar.classList.add("hidden");
  updateSendState();
};

// --- Prompt building: keep the request small, because prompt eval is slow on CPU ---
const approxTokens = t => Math.ceil((t || "").length / 3.2);

function buildApiMessages(history, maxNew) {
  const sys = sysPromptInput.value + UI_HINT;
  const lastImg = history.map(m => !!m.image).lastIndexOf(true);
  let msgs = history.map((m, i) => ({
    role: m.role,
    // past reasoning is dead weight: drop <think> blocks, and keep only the latest image
    content: (m.role === "assistant" ? (m.content || "").replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "") : (m.content || "")).trim()
      + (m.image && i !== lastImg ? " [earlier image omitted]" : ""),
    image: i === lastImg ? m.image : null
  })).filter(m => m.content || m.image);

  const cost = m => approxTokens(m.content) + (m.image ? 700 : 0) + 8;
  const budget = serverCtx - maxNew - approxTokens(sys) - 64;
  let total = msgs.reduce((a, m) => a + cost(m), 0);
  if (total > budget) { // drop the oldest down to 70% so the cached prefix stays stable for several turns
    while (msgs.length > 1 && total > budget * 0.7) total -= cost(msgs.shift());
  }
  while (msgs.length > 1 && msgs[0].role !== "user") msgs.shift();

  return [{ role: "system", content: sys }, ...msgs.map(m => m.image
    ? { role: m.role, content: [{ type: "text", text: m.content || "Describe this image." }, { type: "image_url", image_url: { url: m.image } }] }
    : { role: m.role, content: m.content })];
}

// --- Streaming Completion ---
async function sendMessage(overrideText, overrideImage = null) {
  const text = (overrideText ?? promptInput.value).trim();
  const imgToSend = overrideImage ?? stagedImageDataUrl;
  if ((!text && !imgToSend) || abortController) return;

  let session = getActiveSession();
  if (!session) {
    createSession(false);
    session = getActiveSession();
  }

  if (session.messages.length === 0) {
    const label = text || "Vision Prompt";
    session.title = label.slice(0, 30) + (label.length > 30 ? "..." : "");
  }

  session.messages.push({ role: "user", content: text, image: imgToSend });
  appendMessageDOM("user", text, imgToSend, session.messages.length - 1, true);

  promptInput.value = "";
  promptInput.style.height = "auto";
  stagedImageDataUrl = null;
  imageFileInput.value = "";
  imagePreviewBar.classList.add("hidden");
  updateSendState();
  saveSessions();
  scrollToBottom();

  const assistantMsg = { role: "assistant", content: "" };
  session.messages.push(assistantMsg);
  const msgEl = appendMessageDOM("assistant", "", null, session.messages.length - 1, true);
  const bodyEl = msgEl.querySelector(".msg-body");
  bodyEl.innerHTML = '<span class="typing" aria-label="Thinking"><i></i><i></i><i></i></span>';
  msgEl.classList.add("streaming");
  scrollToBottom();

  abortController = new AbortController();
  setGenerating(true);

  const maxNew = parseInt(maxTokInput.value, 10);
  const apiMessages = buildApiMessages(session.messages.slice(0, -1), maxNew);

  const payload = {
    messages: apiMessages,
    temperature: parseFloat(tempInput.value),
    top_p: parseFloat(topPInput.value),
    max_tokens: maxNew,
    chat_template_kwargs: { enable_thinking: thinkingEnabled },
    cache_prompt: true,
    stream: true
  };

  let tokenCount = 0;
  let inReasoningStream = false;
  const startTime = performance.now();

  // Coalesce token bursts into one DOM update per frame
  let frame = 0, lastTps = 0;
  const paint = () => {
    frame = 0;
    msgEl.dataset.raw = assistantMsg.content;
    patchHTML(bodyEl, renderRichText(assistantMsg.content));
    attachCopyButtons(bodyEl);
    if (session.id === activeSessionId) followScroll();
    const now = performance.now();
    if (now - lastTps > 250) {
      lastTps = now;
      tpsReadout.textContent = `${(tokenCount / ((now - startTime) / 1000)).toFixed(1)} tok/s`;
    }
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
  const flush = () => { if (frame) cancelAnimationFrame(frame); paint(); };

  try {
    const res = await fetch(`${API_BASE}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: abortController.signal
    });

    if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop();

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const dataStr = trimmed.slice(5).trim();
        if (dataStr === "[DONE]") continue;

        try {
          const json = JSON.parse(dataStr);
          const deltaObj = json.choices?.[0]?.delta || {};
          const reasoningDelta = deltaObj.reasoning_content;
          const contentDelta = deltaObj.content;

          if (reasoningDelta) {
            if (!inReasoningStream) {
              assistantMsg.content += "<think>";
              inReasoningStream = true;
            }
            assistantMsg.content += reasoningDelta;
            tokenCount++;
          }

          if (contentDelta) {
            if (inReasoningStream) {
              assistantMsg.content += "</think>\n";
              inReasoningStream = false;
            }
            assistantMsg.content += contentDelta;
            tokenCount++;
          }

          if (reasoningDelta || contentDelta) schedule();
        } catch {}
      }
    }
  } catch (err) {
    if (err.name !== "AbortError") {
      assistantMsg.content += `\n\n**[Server Notice]** ${err.message}`;
    }
  } finally {
    abortController = null;
    if (inReasoningStream) assistantMsg.content += "</think>\n"; // stream ended mid-thought: close it so it stops shimmering
    flush();
    msgEl.classList.remove("streaming");
    setGenerating(false);
    saveSessions();
  }
}

// --- Event Bindings ---
sendBtn.onclick = () => sendMessage();
stopBtn.onclick = () => abortController?.abort();

promptInput.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

promptInput.addEventListener("input", () => {
  promptInput.style.height = "auto";
  promptInput.style.height = promptInput.scrollHeight + "px";
  updateSendState();
});

document.getElementById("newChatBtn").onclick = () => { createSession(); closeSidebar(); };
document.getElementById("clearCurrentBtn").onclick = () => {
  const s = getActiveSession();
  if (s) { s.messages = []; saveSessions(); renderMessages(); }
};
document.getElementById("clearAllBtn").onclick = () => {
  sessions = [];
  activeSessionId = null;
  saveSessions();
  renderMessages();
};

document.getElementById("exportChatBtn").onclick = () => {
  const s = getActiveSession();
  if (!s) return;
  const blob = new Blob([JSON.stringify(s, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${s.title.replace(/[^a-z0-9]/gi, "_")}.json`;
  a.click();
};

document.getElementById("importChatBtn").onclick = () => document.getElementById("importFileInput").click();
document.getElementById("importFileInput").onchange = e => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = JSON.parse(reader.result);
      if (imported && Array.isArray(imported.messages)) {
        imported.id = "sess_" + Date.now();
        sessions.unshift(imported);
        activeSessionId = imported.id;
        saveSessions();
        renderMessages();
      }
    } catch {}
  };
  reader.readAsText(file);
};

function toggleParams() {
  const open = toggleCollapse(paramsCollapse);
  document.getElementById("toggleParamsBtn").classList.toggle("active", open);
  document.getElementById("toolsPillBtn").classList.toggle("active", open);
}
document.getElementById("toggleParamsBtn").onclick = toggleParams;
document.getElementById("toolsPillBtn").onclick = toggleParams;
const shell = document.querySelector(".app-shell");
const mobileMQ = window.matchMedia("(max-width: 820px)");
const isMobile = () => mobileMQ.matches;
function setCollapsed(c) {
  shell.classList.toggle("sidebar-collapsed", c);
  sidebar.inert = c;
  try { localStorage.setItem("jaden_sidebar_v1", c ? "1" : "0"); } catch {}
}
function toggleSidebar() {
  if (isMobile()) openSidebar(!sidebar.classList.contains("open"));
  else setCollapsed(!shell.classList.contains("sidebar-collapsed"));
}
document.getElementById("toggleSidebarBtn").onclick = toggleSidebar;
document.getElementById("collapseSidebarBtn").onclick = toggleSidebar;
mobileMQ.addEventListener("change", () => { sidebar.inert = !isMobile() && shell.classList.contains("sidebar-collapsed"); });
document.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); toggleSidebar(); }
});

// Lite mode: drops ambient effects for weak CPUs (auto-on for <=4 cores until the user chooses)
const liteInput = document.getElementById("liteInput");
function setLite(on, save = true) {
  liteMode = on;
  document.documentElement.classList.toggle("lite", on);
  liteInput.checked = on;
  if (save) { try { localStorage.setItem("jaden_lite_v1", on ? "1" : "0"); } catch {} }
}
liteInput.onchange = () => setLite(liteInput.checked);
scrim.onclick = closeSidebar;

document.getElementById("searchToggleBtn").onclick = () => {
  if (toggleCollapse(searchWrap)) document.getElementById("chatSearchInput").focus({ preventScroll: true });
};

// Follow the stream only while the user is near the bottom; otherwise offer a jump button
chatViewport.addEventListener("scroll", () => {
  const gap = chatViewport.scrollHeight - chatViewport.scrollTop - chatViewport.clientHeight;
  stickToBottom = gap < 80;
  jumpBtn.classList.toggle("show", !stickToBottom && chatLayout);
}, { passive: true });
jumpBtn.onclick = () => scrollToBottom(true);

// Preview / Code tabs on ```html blocks
messagesContainer.addEventListener("click", e => {
  const tab = e.target.closest(".rb-tab");
  if (tab) tab.closest(".html-block").classList.toggle("show-code", tab.dataset.tab === "code");
});

document.addEventListener("keydown", e => {
  if (e.key === "Escape") abortController?.abort();
});
document.getElementById("chatSearchInput").oninput = e => {
  searchFilter = e.target.value;
  renderSidebar();
};

tempInput.oninput = () => (document.getElementById("tempVal").textContent = tempInput.value);
topPInput.oninput = () => (document.getElementById("topPVal").textContent = topPInput.value);
maxTokInput.oninput = () => (document.getElementById("maxTokVal").textContent = maxTokInput.value);

document.querySelectorAll(".feature-card").forEach(card => {
  card.onclick = () => {
    if (card.dataset.think === "true") setThinking(true);
    sendMessage(card.dataset.prompt);
  };
});

document.querySelectorAll(".feature-trigger").forEach(btn => {
  btn.onclick = () => {
    const preset = btn.dataset.preset;
    if (preset === "code") {
      sysPromptInput.value = "You are JADEN Code Lab. Provide clean, optimal, well-commented code with time and space complexity.";
      setThinking(false);
    } else if (preset === "math") {
      sysPromptInput.value = "You are JADEN Math & Reasoning Core. Derive solutions clearly step-by-step using LaTeX.";
      setThinking(true);
    } else if (preset === "study") {
      sysPromptInput.value = "You are JADEN Study Architect. Break topics into concise bullet points, definitions, and exam-ready summaries.";
      setThinking(false);
    }
    promptInput.focus();
  };
});

// Boot
(async function boot() {
  try {
    const savedLite = localStorage.getItem("jaden_lite_v1");
    setLite(savedLite === null ? (navigator.hardwareConcurrency || 8) <= 4 : savedLite === "1", false);
    if (!isMobile() && localStorage.getItem("jaden_sidebar_v1") === "1") setCollapsed(true);
  } catch {}
  await initStorage();
  if (sessions.length > 0) activeSessionId = sessions[0].id;
  renderSidebar();
  renderMessages(false);
  updateSendState();
  checkHealth();
})();