import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, copyFile, rm } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { build } from "esbuild";
import express from "express";
import { applyMetadata, getPageMetadata, SITE_ORIGIN } from "../../sweep-workbench/seo/metadata.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const webRoot = fileURLToPath(new URL("../../sweep-workbench/", import.meta.url));
const routes = ["/", "/verify", "/build", "/decode", "/puzzles", "/monitor", "/convert", "/keys", "/encrypt", "/practice", "/security", "/legal",
  ...Array.from({ length: 160 }, (_, n) => `/puzzles/${n + 1}`)];

test("all public tools and 160 puzzles have distinct authored snippets", () => {
  const metadata = routes.map(getPageMetadata);
  assert.equal(new Set(metadata.map((page) => page.title)).size, routes.length);
  assert.equal(new Set(metadata.map((page) => page.description)).size, routes.length);
  for (const page of metadata) {
    assert.equal(page.robots, "index, follow");
    assert.doesNotMatch(page.description, /built on Replit|Update this description/);
  }
  for (const route of ["/puzzles/0", "/puzzles/161", "/puzzles/71junk", "/unknown", "/account", "/sign-in/callback"]) {
    assert.equal(getPageMetadata(route).robots, "noindex, follow");
  }
});

test("production HTML and brand assets are public at root and nested bases", async () => {
  const directory = await mkdtemp(path.join(root, "node_modules/.public-metadata-"));
  let server;
  try {
    await build({
      entryPoints: [path.join(root, "src/lib/public-html.ts")],
      outfile: path.join(directory, "public-html.mjs"),
      bundle: true, platform: "node", format: "esm", external: ["express"],
    });
    const { publicSiteRouter } = await import(pathToFileURL(path.join(directory, "public-html.mjs")));
    const source = await readFile(path.join(webRoot, "index.html"), "utf8");
    for (const asset of ["favicon.svg", "social-card.png", "robots.txt"]) {
      await copyFile(path.join(webRoot, "public", asset), path.join(directory, asset));
    }
    for (const base of ["/", "/tools/workbench/"]) {
      await writeFile(path.join(directory, "index.html"), applyMetadata(source, "/", base));
      const app = express();
      app.use(publicSiteRouter(directory));
      server = app.listen(0, "127.0.0.1");
      await new Promise((resolve) => server.once("listening", resolve));
      const origin = `http://127.0.0.1:${server.address().port}`;
      for (const route of routes) {
        const response = await fetch(`${origin}${base}${route.slice(1)}?input=NEVER_INCLUDE_THIS`);
        assert.equal(response.status, 200);
        const html = await response.text();
        const metadata = getPageMetadata(route);
        assert.ok(html.includes(`<title>${metadata.title}</title>`));
        assert.ok(html.includes(`property="og:title" content="${metadata.title}"`));
        const escapedDescription = metadata.description.replaceAll("'", "&#39;");
        assert.ok(html.includes(`name="description" content="${escapedDescription}"`));
        assert.ok(html.includes(`property="og:description" content="${escapedDescription}"`));
        assert.ok(html.includes(`name="twitter:description" content="${escapedDescription}"`));
        assert.ok(html.includes(`property="og:url" content="${SITE_ORIGIN}${base}${route.slice(1)}"`));
        assert.ok(html.includes(`property="og:image" content="${SITE_ORIGIN}${base}social-card.png"`));
        assert.ok(html.includes(`name="twitter:image" content="${SITE_ORIGIN}${base}social-card.png"`));
        assert.ok(html.includes('property="og:image:width" content="1200"'));
        assert.ok(html.includes('property="og:image:height" content="630"'));
        assert.ok(html.includes('property="og:image:alt"'));
        assert.ok(html.includes('name="twitter:image:alt"'));
        assert.ok(html.includes(`href="${base}favicon.svg"`));
        assert.equal((html.match(/<title>/g) ?? []).length, 1);
        assert.doesNotMatch(html, /NEVER_INCLUDE_THIS|data:image/);
      }
      for (const asset of ["favicon.svg", "social-card.png", "robots.txt"]) {
        const response = await fetch(`${origin}${base}${asset}`);
        assert.equal(response.status, 200);
        assert.doesNotMatch(response.headers.get("content-type"), /text\/html/);
        if (asset.endsWith(".png")) {
          const buffer = Buffer.from(await response.arrayBuffer());
          assert.equal(buffer.subarray(1, 4).toString(), "PNG");
          assert.equal(buffer.readUInt32BE(16), 1200);
          assert.equal(buffer.readUInt32BE(20), 630);
        } else if (asset === "robots.txt") {
          assert.match(await response.text(), /Allow: \//);
        }
      }
      const missing = await fetch(`${origin}${base}missing-image.png`);
      assert.equal(missing.status, 404);
      const privatePage = await (await fetch(`${origin}${base}sign-in/callback?secret=NEVER_INCLUDE_THIS`)).text();
      assert.match(privatePage, /content="noindex, follow"/);
      assert.doesNotMatch(privatePage, /NEVER_INCLUDE_THIS/);
      await new Promise((resolve) => server.close(resolve));
      server = undefined;
    }
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
