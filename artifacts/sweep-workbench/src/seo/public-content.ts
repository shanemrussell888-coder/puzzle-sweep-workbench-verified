// Build-time only: never import this module into the interactive app.
import { PUZZLES, PUZZLE_DATA_PROVENANCE } from "@workspace/btc-core/puzzles";
import { LEGAL_SECTIONS, SECURITY_GUIDE_SECTIONS, type ContentSection } from "../content/legal";
import { HUNTING_SECTIONS } from "../content/hunting";
import { STEP_LESSONS, GLOSSARY, COMMON_MISTAKES, FAQ } from "../content/practice";
import { PUBLIC_ROUTES, SITE_ORIGIN, publicMetadata } from "./routes";

export const escapeHtml = (text: string | number): string => String(text).replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[c]!);
const p = (text: string) => `<p>${escapeHtml(text)}</p>`;
const sections = (items: ContentSection[]) => items.map((s) =>
  `<section id="${escapeHtml(s.id)}"><h2>${escapeHtml(s.title)}</h2>${s.body.map((line) =>
    line.startsWith("- ") ? `<p>• ${escapeHtml(line.slice(2))}</p>` : p(line)).join("")}</section>`).join("");

export function createPublicSite(base = "/") {
  const prefix = base.replace(/\/$/, "");
  const href = (path: string) => `${prefix}${path}`;
  const link = (path: string, label: string) => `<a href="${escapeHtml(href(path))}">${escapeHtml(label)}</a>`;
  const nav = `<header><a href="${href("/")}">Puzzle Sweep Workbench</a><nav aria-label="Public pages"><ul>${Object.entries(PUBLIC_ROUTES).map(([path, meta]) =>
    `<li>${link(path, meta.title)}</li>`).join("")}</ul></nav></header>`;
  const wrap = (title: string, body: string) => `${nav}<main id="public-content"><h1>${escapeHtml(title)}</h1>${body}<noscript><p>JavaScript is disabled. You can read these pages and follow links; the interactive tools require JavaScript. Signing and private-key processing run only in your browser.</p></noscript></main>`;
  const pages: Record<string, { title: string; description: string; html: string }> = {};
  for (const [path, meta] of Object.entries(PUBLIC_ROUTES)) {
    let body = p(meta.description);
    if (path === "/" || path === "/puzzles") {
      body += p("The Bitcoin puzzle challenge deliberately limits each key to a known bit range. The embedded dataset provides public addresses and search ranges without requiring a live chain connection. Scheduled rewards are not current balances.");
      body += `<h2>Bitcoin puzzle directory</h2><ol>${PUZZLES.map((v) => `<li>${link(`/puzzles/${v.number}`, `Puzzle #${v.number}`)} — ${v.bits}-bit range, ${escapeHtml(v.rewardBtc)} BTC scheduled reward; ${v.solved ? "solved" : "no published solution"} in embedded dataset.</li>`).join("")}</ol>`;
    }
    if (path === "/security") body += sections(SECURITY_GUIDE_SECTIONS);
    if (path === "/hunting") body += sections(HUNTING_SECTIONS);
    if (path === "/legal") body += sections(LEGAL_SECTIONS);
    if (path === "/practice") {
      body += p("Sweeping moves every coin controlled by one private key to a new address that only you control. Practice keys are public: never send real bitcoin to a practice address or paste a valuable key into the practice builder.");
      body += sections(STEP_LESSONS.map((s) => ({ id: s.id, title: `${s.n}. ${s.title}`, body: [s.summary, ...s.detail] })));
      body += sections(COMMON_MISTAKES.map((s, i) => ({ id: `mistake-${i}`, title: s.title, body: [s.body] })));
      body += sections(FAQ.map((s, i) => ({ id: `faq-${i}`, title: s.q, body: [s.a] })));
      body += `<h2>Bitcoin glossary</h2>${GLOSSARY.map((g) => `<section><h3>${escapeHtml(g.title)}</h3><dl>${g.terms.map((t) => `<dt>${escapeHtml(t.term)}</dt><dd>${escapeHtml(t.plain)}</dd>`).join("")}</dl></section>`).join("")}`;
    }
    if (!["/", "/puzzles", "/security", "/hunting", "/legal", "/practice"].includes(path)) {
      body += `<h2>Using this tool safely</h2>${p("The interactive controls load in your browser with JavaScript. Private-key processing and signing are strictly client-side; this page contains only public information. Use only funds you lawfully control and independently review transaction destinations and fees.")}`;
      body += `<p>${link("/practice", "Practice with sample keys")} · ${link("/security", "Read the security guide")}</p>`;
    }
    pages[href(path)] = { ...meta, html: wrap(meta.title, body) };
  }
  for (const v of PUZZLES) {
    const path = `/puzzles/${v.number}`;
    const meta = publicMetadata(path)!;
    const count = 1n << BigInt(v.bits - 1);
    const body = `<p>${link("/puzzles", "All puzzles")}</p><h2>Address &amp; scheduled reward</h2><dl>
      <dt>Public Bitcoin address</dt><dd>${escapeHtml(v.address)}</dd>
      <dt>Scheduled reward</dt><dd>${escapeHtml(v.rewardBtc)} BTC (not a live balance)</dd>
      <dt>Embedded dataset status</dt><dd>${v.solved ? "Solved — a solution has been published" : "No published solution in the embedded dataset"}</dd>
      </dl><h2>Private key search space</h2>
      <p>This puzzle's key has exactly ${v.bits} bits, between 2^${v.bits - 1} and 2^${v.bits} − 1 inclusive.</p>
      <dl><dt>Start (hex)</dt><dd>${v.rangeStartHex}</dd><dt>End (hex)</dt><dd>${v.rangeEndHex}</dd>
      <dt>Start (decimal)</dt><dd>${count}</dd><dt>End (decimal)</dt><dd>${2n * count - 1n}</dd>
      <dt>Keys in range</dt><dd>${count}</dd></dl>
      <h2>Before spending</h2>${p("Public broadcasting exposes your public key and can allow bots to derive a low-bit puzzle key and replace your transaction. A high fee alone is not protection. Private mining-pool submission reduces but does not eliminate risk.")}
      <p>${link("/security", "Security & front-running guide")} · ${link("/practice", "Learn with sample keys")}</p>
      <h2>Data provenance</h2><p>Embedded dataset compiled ${PUZZLE_DATA_PROVENANCE.compiledAt}. This is not a live chain observation; current balances and activity require online checks.</p>
      <p>Original funding transaction: ${PUZZLE_DATA_PROVENANCE.fundingTxid}</p>
      <ul>${PUZZLE_DATA_PROVENANCE.sources.map((s) => `<li><a href="${escapeHtml(s.url)}">${escapeHtml(s.name)}</a>: ${escapeHtml(s.role)}</li>`).join("")}</ul>
      <nav aria-label="Adjacent puzzles">${v.number > 1 ? link(`/puzzles/${v.number - 1}`, "Previous puzzle") : ""} ${v.number < PUZZLES.length ? link(`/puzzles/${v.number + 1}`, "Next puzzle") : ""}</nav>`;
    pages[href(path)] = { ...meta, html: wrap(`Puzzle #${v.number}`, body) };
  }
  return {
    origin: SITE_ORIGIN, base: prefix, pages,
    notFound: { title: "Page not found", description: "This page does not exist. Browse the puzzle directory or return to the workbench.", html: wrap("404 — Page not found", `<p>This page does not exist. Puzzles are numbered 1 to 160.</p><p>${link("/", "Back to command")} · ${link("/puzzles", "Browse all puzzles")}</p>`) },
  };
}
