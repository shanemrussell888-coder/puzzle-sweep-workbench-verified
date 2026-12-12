// Public, authored content only. Never derive metadata from query strings or key input.
export const SITE_NAME = "Puzzle Sweep Workbench";
export const SITE_ORIGIN = "https://btcbuild2sweep.com";
export const IMAGE_ALT = "Puzzle Sweep Workbench — Bitcoin puzzle tools, local key verification and transaction signing";

const pages = {
  "/": ["Bitcoin Puzzle Tools", "Explore the Bitcoin puzzle challenge, verify keys, derive addresses, and build and sign sweep transactions locally in your browser."],
  "/verify": ["Bitcoin Private Key Verifier", "Check Bitcoin key formats, derive five address types, and match keys against the public puzzle dataset. Private keys stay in your browser."],
  "/build": ["Bitcoin Sweep Transaction Builder", "Build and sign a Bitcoin sweep locally with fee controls, independent transaction verification, and private submission guidance."],
  "/decode": ["Bitcoin Transaction Decoder", "Decode raw Bitcoin transaction hex in your browser. Inspect inputs, outputs, scripts, witness data, and a field-by-field byte breakdown."],
  "/puzzles": ["Bitcoin Puzzle Explorer", "Browse all 160 Bitcoin challenge puzzles, inspect public addresses and key ranges, and explore puzzle details with an embedded offline dataset."],
  "/monitor": ["Bitcoin Puzzle Activity Monitor", "Follow public Bitcoin puzzle address activity and scan results. Explore alerts and monitoring status without sharing private keys."],
  "/convert": ["Bitcoin Address Converter", "Inspect and convert Bitcoin address formats locally. Explore address encodings and script types without sending your input to a server."],
  "/keys": ["Bitcoin Key Converter", "Convert Bitcoin private and public key formats locally, including WIF, hex, decimal, binary, Base64, and BIP38 encrypted key export."],
  "/encrypt": ["Local Data Encryption Tool", "Encrypt and decrypt data in your browser with the workbench's local encryption tool. Your plaintext and passphrase stay on your device."],
  "/practice": ["Bitcoin Sweep Practice Guide", "Learn Bitcoin sweep construction with sample keys, guided lessons, and a safe practice builder before working with real funds."],
  "/hunting": ["Bitcoin Private Key Hunting and Tutorials", "Step-by-step tutorials for KeyHunt (BSGS, Address, XPOINT), Pollard's Kangaroo, cuBitCrack, and an interactive Bitcoin puzzle command builder."],
  "/security": ["Bitcoin Key Security Guide", "Understand local key handling, offline preparation, transaction verification, and front-running risks before building a Bitcoin puzzle sweep."],
  "/legal": ["Terms and Legal Information", "Read the terms, risk notices, and legal information for using Puzzle Sweep Workbench and its Bitcoin puzzle tools."],
};

export function normalizeBase(base = "/") {
  return `/${base.split("/").filter(Boolean).join("/")}${base.split("/").filter(Boolean).length ? "/" : ""}`;
}

export function getPageMetadata(pathname) {
  const route = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  let page = pages[route];
  const puzzle = /^\/puzzles\/([1-9]\d*)$/.exec(route);
  const number = puzzle ? Number(puzzle[1]) : 0;
  if (number >= 1 && number <= 160) {
    page = [`Bitcoin Puzzle #${number} — ${number}-bit Key Range`, `Explore Bitcoin puzzle #${number}: its public address, ${number}-bit private-key range, and transaction activity. Review puzzle details and local verification tools.`];
  }
  const account = /^\/(?:account|sign-in|sign-up)(?:\/|$)/.test(route);
  return {
    title: page ? `${page[0]} | ${SITE_NAME}` : `${account ? "Owner Account" : "Page Not Found"} | ${SITE_NAME}`,
    description: page ? page[1] : account ? "Sign in to manage owner-only puzzle monitoring settings." : "This workbench page could not be found. Explore the Bitcoin puzzle tools from the dashboard.",
    path: page ? route : account ? "/account" : "/404",
    robots: page ? "index, follow" : "noindex, follow",
  };
}

function escape(value) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function renderStructuredData(metadata, prefix, url) {
  if (metadata.robots !== "index, follow") return "";
  const home = new URL(prefix, SITE_ORIGIN).href;
  const siteId = `${home}#website`;
  const appId = `${home}#application`;
  const toolRoutes = ["/verify", "/build", "/decode", "/convert", "/keys", "/encrypt", "/monitor"];
  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite", "@id": siteId, name: SITE_NAME, url: home,
        description: pages["/"][1],
      },
      {
        "@type": "WebApplication", "@id": appId, name: SITE_NAME, url: home,
        description: pages["/"][1],
        applicationCategory: "UtilitiesApplication",
        operatingSystem: "Any operating system with a modern web browser",
        browserRequirements: "JavaScript is required for interactive tools. Online chain checks require an internet connection.",
        featureList: toolRoutes.map((route) => pages[route][0]),
        isPartOf: { "@id": siteId },
      },
      {
        "@type": "WebPage", "@id": `${url}#webpage`, url,
        name: metadata.title, description: metadata.description,
        isPartOf: { "@id": siteId },
        about: { "@id": appId },
        ...(toolRoutes.includes(metadata.path) ? { mainEntity: { "@id": appId } } : {}),
      },
    ],
  };
  // Script-safe JSON, not HTML-escaped JSON. Only authored public metadata enters here.
  const json = JSON.stringify(graph).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  return `<script id="public-structured-data" type="application/ld+json">${json}</script>`;
}

export function renderMetadata(pathname, base = "/") {
  const metadata = getPageMetadata(pathname);
  const prefix = normalizeBase(base);
  const url = new URL(`${prefix}${metadata.path.slice(1)}`, SITE_ORIGIN).href;
  const image = new URL(`${prefix}social-card.png`, SITE_ORIGIN).href;
  const meta = (attr, name, value) => `<meta ${attr}="${name}" content="${escape(value)}" />`;
  return [
    `<title>${escape(metadata.title)}</title>`,
    meta("name", "description", metadata.description),
    meta("name", "robots", metadata.robots),
    meta("name", "psw:base-path", prefix),
    meta("property", "og:title", metadata.title),
    meta("property", "og:description", metadata.description),
    meta("property", "og:type", "website"),
    meta("property", "og:site_name", SITE_NAME),
    meta("property", "og:url", url),
    meta("property", "og:image", image),
    meta("property", "og:image:type", "image/png"),
    meta("property", "og:image:width", "1200"),
    meta("property", "og:image:height", "630"),
    meta("property", "og:image:alt", IMAGE_ALT),
    meta("name", "twitter:card", "summary_large_image"),
    meta("name", "twitter:title", metadata.title),
    meta("name", "twitter:description", metadata.description),
    meta("name", "twitter:image", image),
    meta("name", "twitter:image:alt", IMAGE_ALT),
    `<link rel="icon" type="image/svg+xml" href="${escape(prefix)}favicon.svg" />`,
    ...(metadata.robots === "index, follow" ? [`<link rel="canonical" href="${escape(url)}" />`] : []),
    renderStructuredData(metadata, prefix, url),
  ].join("\n    ");
}

export function applyMetadata(html, pathname, base = "/") {
  return html.replace(/<!-- public-metadata:start -->[\s\S]*?<!-- public-metadata:end -->/, () =>
    `<!-- public-metadata:start -->\n    ${renderMetadata(pathname, base)}\n    <!-- public-metadata:end -->`);
}
