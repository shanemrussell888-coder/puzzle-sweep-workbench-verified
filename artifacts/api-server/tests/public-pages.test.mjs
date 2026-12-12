import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, copyFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import express from "express";
import { getPageMetadata } from "../../sweep-workbench/seo/metadata.mjs";

const api = fileURLToPath(new URL("..", import.meta.url));
const web = path.resolve(api, "../sweep-workbench");
let dir, server, base, site;
before(async () => {
  dir = await mkdtemp(path.join(api, "node_modules/.public-pages-"));
  for (const [name, entry] of [
    ["router", path.join(api, "src/lib/public-pages.ts")],
    ["content", path.join(web, "src/seo/public-content.ts")],
  ]) {
    await build({ entryPoints: [entry], outfile: path.join(dir, `${name}.mjs`), bundle: true, platform: "node", format: "esm", external: ["express"] });
  }
  const { createPublicSite } = await import(pathToFileURL(path.join(dir, "content.mjs")));
  const { publicPages } = await import(pathToFileURL(path.join(dir, "router.mjs")));
  site = createPublicSite();
  await writeFile(path.join(dir, "public-pages.json"), JSON.stringify(site));
  await writeFile(path.join(dir, "index.html"), await readFile(path.join(web, "index.html"), "utf8"));
  await writeFile(path.join(dir, "asset.js"), "/* real asset */");
  await copyFile(path.join(web, "public/llms.txt"), path.join(dir, "llms.txt"));
  const app = express();
  app.use("/api", (_req, res) => res.status(404).json({ error: "API endpoint not found" }));
  app.use(publicPages(dir, path.join(dir, "public-pages.json")));
  app.use((_req, res) => res.status(404).end());
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (dir) await rm(dir, { recursive: true, force: true });
});
const request = (url, options = {}) => fetch(`${base}${url}`, { redirect: "manual", ...options });

test("all public pages return meaningful initial HTML and one absolute canonical", async () => {
  assert.equal(Object.keys(site.pages).length, 173);
  for (const pathname of Object.keys(site.pages)) {
    const response = await request(`${pathname}?utm_source=regression`, { headers: { host: "untrusted.example" } });
    assert.equal(response.status, 200, pathname);
    assert.match(response.headers.get("content-type"), /text\/html/);
    const html = await response.text();
    assert.match(html, /<main id="public-content"><h1>/);
    assert.match(html, /<nav aria-label="Public pages">/);
    assert.equal((html.match(/rel="canonical"/g) ?? []).length, 1);
    assert.ok(html.includes(`rel="canonical" href="${site.origin}${pathname}"`), pathname);
    assert.equal((html.match(/<title>/g) ?? []).length, 1);
    const meta = getPageMetadata(pathname);
    assert.ok(html.includes(`<title>${meta.title}</title>`), pathname);
    assert.ok(html.includes(`property="og:image" content="${site.origin}/social-card.png"`));
    assert.ok(!html.includes("utm_source"));
    assert.ok(!html.includes("untrusted.example"));
    const scripts = [...html.matchAll(/<script id="public-structured-data" type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 1);
    const data = JSON.parse(scripts[0][1]);
    assert.equal(data["@context"], "https://schema.org");
    const [website, application, page] = data["@graph"];
    assert.equal(website["@id"], `${site.origin}/#website`);
    assert.equal(application["@type"], "WebApplication");
    assert.equal(application["@id"], `${site.origin}/#application`);
    assert.equal(application.url, `${site.origin}/`);
    assert.equal(application.name, "Puzzle Sweep Workbench");
    assert.equal(application.applicationCategory, "UtilitiesApplication");
    assert.match(application.operatingSystem, /web browser/);
    assert.match(application.browserRequirements, /JavaScript/);
    assert.equal(page.url, `${site.origin}${pathname}`);
    assert.equal(page.name, meta.title);
    assert.equal(page.description, meta.description);
    assert.equal(page.about["@id"], application["@id"]);
    assert.equal(page.isPartOf["@id"], website["@id"]);
    if (["/verify", "/decode", "/convert", "/keys", "/build"].includes(pathname)) {
      assert.equal(page.mainEntity["@id"], application["@id"]);
    }
    assert.doesNotMatch(scripts[0][1], /aggregateRating|offers|review|author|heldKey|privateKeyHex|utm_source|untrusted\.example/);
  }
});

test("puzzles expose addresses, exact ranges and dataset caveats, never held-key data", async () => {
  const html = await (await request("/puzzles/1")).text();
  assert.match(html, /1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH/);
  assert.match(html, /Start \(hex\)/);
  assert.match(html, /Keys in range<\/dt><dd>1<\/dd>/);
  assert.match(html, /not a live balance/);
  assert.match(html, /Embedded dataset compiled/);
  assert.doesNotMatch(html, /privateKeyHex|heldKey|Published private key/);
  // Puzzle #1's public range boundary is also its known solution; use an
  // interior solution to prove solution fields aren't serialized as page data.
  const five = await (await request("/puzzles/5")).text();
  assert.doesNotMatch(five, /0000000000000000000000000000000000000000000000000000000000000015/);
  const last = await (await request("/puzzles/160")).text();
  assert.match(last, /2\^159/);
  assert.match(last, /730750818665451459101842416358141509827966271488/);
});

test("guide and practice copy is readable without JavaScript", async () => {
  const security = await (await request("/security")).text();
  assert.match(security, /Air-gapped workflow/);
  assert.match(security, /Private submission relies on the pool/);
  const legal = await (await request("/legal")).text();
  assert.match(legal, /Disclaimer of warranties/);
  const practice = await (await request("/practice")).text();
  assert.match(practice, /Review &amp; sign/);
  assert.match(practice, /Bitcoin glossary/);
  const puzzles = await (await request("/puzzles")).text();
  for (let i = 1; i <= 160; i++) assert.ok(puzzles.includes(`href="/puzzles/${i}"`));
});

test("sitemap contains only canonical public pages and robots advertises it", async () => {
  const response = await request("/sitemap.xml");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /application\/xml/);
  const xml = await response.text();
  const urls = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  assert.equal(urls.length, 173);
  assert.equal(new Set(urls).size, urls.length);
  for (const pathname of Object.keys(site.pages)) assert.ok(urls.includes(`${site.origin}${pathname}`));
  assert.doesNotMatch(xml, /lastmod|sign-in|sign-up|account|puzzles\/01|localhost/);
  const robots = await request("/robots.txt");
  assert.match(robots.headers.get("content-type"), /text\/plain/);
  assert.ok((await robots.text()).includes(`Sitemap: ${site.origin}/sitemap.xml`));
});

test("AI discovery is public plain text with canonical links to real public pages", async () => {
  const response = await request("/llms.txt?input=NEVER_INCLUDE_THIS");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/plain/);
  const text = await response.text();
  assert.match(text, /^# Puzzle Sweep Workbench/);
  assert.match(text, /all 160/);
  assert.match(text, /not current balances or live chain observations/);
  assert.match(text, /only in the browser/);
  assert.match(text, /not an indexing requirement/);
  assert.doesNotMatch(text, /NEVER_INCLUDE_THIS|<html|privateKeyHex|heldKey/);
  const urls = [...text.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 10);
  for (const url of urls) {
    const link = new URL(url);
    assert.equal(link.origin, site.origin);
    assert.ok(Object.hasOwn(site.pages, link.pathname) || link.pathname === "/sitemap.xml", url);
    assert.equal((await request(link.pathname)).status, 200);
  }
});

test("valid aliases permanently redirect to ordinary decimals, dropping tracking queries", async () => {
  for (const pathname of ["/puzzles/01", "/puzzles/1e0", "/puzzles/1.0", "/puzzles/0x1", "/puzzles/%31", "/puzzles/1/"]) {
    const response = await request(`${pathname}?utm_source=test`);
    assert.equal(response.status, 308, pathname);
    assert.equal(response.headers.get("location"), "/puzzles/1", pathname);
  }
  assert.equal((await request("/index.html")).headers.get("location"), "/");
  assert.equal((await request("/security/")).headers.get("location"), "/security");
});

test("invalid pages return real crawlable 404s without canonicals or reflected input", async () => {
  for (const pathname of ["/puzzles/0", "/puzzles/161", "/puzzles/not-a-number", "/puzzles/NaN", "/puzzles/1.5", "/puzzles/1/extra", "/unknown", "/%3Cscript%3E", "/PUZZLES/1"]) {
    const response = await request(pathname);
    assert.equal(response.status, 404, pathname);
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("x-robots-tag"), "noindex, follow");
    const html = await response.text();
    assert.match(html, /404 — Page not found/);
    assert.match(html, /href="\/puzzles"/);
    assert.doesNotMatch(html, /rel="canonical"|content="index, follow"|application\/ld\+json/);
    assert.ok(!html.includes(pathname), pathname);
  }
});

test("authentication paths stay usable but unindexed; assets and API misses stay 404s", async () => {
  for (const pathname of ["/account", "/sign-in", "/sign-up", "/sign-in/factor-one"]) {
    const response = await request(pathname);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-robots-tag"), "noindex, follow");
    assert.doesNotMatch(await response.text(), /rel="canonical"|application\/ld\+json/);
  }
  for (const pathname of ["/missing.js", "/missing.xml", "/api/missing"]) {
    const response = await request(pathname);
    assert.equal(response.status, 404);
    assert.doesNotMatch(await response.text(), /id="root"/);
  }
  assert.equal((await request("/asset.js")).status, 200);
  const head = await request("/puzzles/160", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("nested builds retain public content, canonical URLs, metadata and static assets", async () => {
  const { createPublicSite } = await import(pathToFileURL(path.join(dir, "content.mjs")));
  const { publicPages } = await import(pathToFileURL(path.join(dir, "router.mjs")));
  const nested = createPublicSite("/tools/workbench/");
  const manifest = path.join(dir, "nested-pages.json");
  await writeFile(manifest, JSON.stringify(nested));
  const app = express();
  app.use(publicPages(dir, manifest));
  const nestedServer = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => nestedServer.once("listening", resolve));
  const origin = `http://127.0.0.1:${nestedServer.address().port}`;
  try {
    const html = await (await fetch(`${origin}/tools/workbench/puzzles/160`)).text();
    assert.match(html, /<h1>Puzzle #160<\/h1>/);
    assert.ok(html.includes(`rel="canonical" href="${site.origin}/tools/workbench/puzzles/160"`));
    assert.ok(html.includes(`property="og:image" content="${site.origin}/tools/workbench/social-card.png"`));
    assert.ok(html.includes('href="/tools/workbench/favicon.svg"'));
    const data = JSON.parse(html.match(/type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    const [website, application, page] = data["@graph"];
    assert.equal(website["@id"], `${site.origin}/tools/workbench/#website`);
    assert.equal(application["@id"], `${site.origin}/tools/workbench/#application`);
    assert.equal(page.url, `${site.origin}/tools/workbench/puzzles/160`);
    assert.equal(page.about["@id"], application["@id"]);
    assert.equal((await fetch(`${origin}/tools/workbench/asset.js`)).status, 200);
    const discovery = await fetch(`${origin}/tools/workbench/llms.txt`);
    assert.equal(discovery.status, 200);
    assert.match(discovery.headers.get("content-type"), /text\/plain/);
    const alias = await fetch(`${origin}/tools/workbench/puzzles/0160`, { redirect: "manual" });
    assert.equal(alias.status, 308);
    assert.equal(alias.headers.get("location"), "/tools/workbench/puzzles/160");
    const robots = await (await fetch(`${origin}/tools/workbench/robots.txt`)).text();
    assert.ok(robots.includes(`${site.origin}/tools/workbench/sitemap.xml`));
  } finally {
    await new Promise((resolve) => nestedServer.close(resolve));
  }
});
