import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = await readFile(new URL("../index.html", import.meta.url), "utf8");
process.env.PORT = "5000";
for (const base of ["/", "/tools/workbench/"]) {
  process.env.BASE_PATH = base;
  const server = await createServer({
    configFile: `${root}vite.config.ts`,
    server: { middlewareMode: true },
    logLevel: "error",
  });
  try {
    for (const [route, title] of [
      ["/", "Bitcoin Puzzle Tools"],
      ["/decode", "Bitcoin Transaction Decoder"],
      ["/security", "Bitcoin Key Security Guide"],
      ["/puzzles/71", "Bitcoin Puzzle #71"],
    ]) {
      const url = `${base}${route.slice(1)}?input=NEVER_INCLUDE_THIS`;
      const html = await server.transformIndexHtml(url, source, url);
      const metadata = html.match(/<!-- public-metadata:start -->([\s\S]*?)<!-- public-metadata:end -->/)?.[1];
      assert.ok(metadata, "initial metadata block exists");
      assert.ok(html.includes(`<title>${title}`));
      assert.ok(html.includes(`property="og:url" content="https://bitcoin-access-checker.replit.app${base}${route.slice(1)}"`));
      assert.ok(html.includes(`href="${base}favicon.svg"`));
      assert.ok(html.includes(`name="twitter:image" content="https://bitcoin-access-checker.replit.app${base}social-card.png"`));
      const scripts = [...html.matchAll(/<script id="public-structured-data" type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
      assert.equal(scripts.length, 1);
      const data = JSON.parse(scripts[0][1]);
      const [website, application, page] = data["@graph"];
      assert.equal(data["@context"], "https://schema.org");
      assert.equal(application["@type"], "WebApplication");
      assert.equal(application["@id"], `https://bitcoin-access-checker.replit.app${base}#application`);
      assert.equal(application.isPartOf["@id"], website["@id"]);
      assert.equal(page.url, `https://bitcoin-access-checker.replit.app${base}${route.slice(1)}`);
      assert.equal(page.about["@id"], application["@id"]);
      // Development tools inject their own unrelated scripts/data URLs.
      assert.doesNotMatch(metadata, /NEVER_INCLUDE_THIS|Update this description|data:image/);
    }
  } finally {
    await server.close();
  }
}
console.log("Vite emits route-specific initial metadata at root and nested base paths.");
