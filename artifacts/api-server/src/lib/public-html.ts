import { applyMetadata, normalizeBase } from "../../../sweep-workbench/seo/metadata.mjs";
import express from "express";
import path from "node:path";
import { readFileSync } from "node:fs";

// The built HTML records Vite's base, so the production process cannot accidentally
// serve nested builds with root-relative assets or root-relative social URLs.
export function publicHtmlRenderer(html: string) {
  const base = normalizeBase(/name="psw:base-path" content="([^"]+)"/.exec(html)?.[1] ?? "/");
  return { base, render: (pathname: string) => applyMetadata(html, pathname, base) };
}

export function publicSiteRouter(publicDir: string) {
  const { base, render } = publicHtmlRenderer(readFileSync(path.join(publicDir, "index.html"), "utf8"));
  const site = express.Router();
  const web = express.Router();
  web.use(express.static(publicDir, { index: false }));
  web.get("/{*path}", (req, res, next) => {
    // Missing assets must stay 404s, not receive the HTML shell.
    if (path.extname(req.path) || !req.accepts("html")) return next();
    res.set("Cache-Control", "no-cache");
    res.type("html").send(render(req.path));
  });
  site.use(base, web);
  return site;
}
