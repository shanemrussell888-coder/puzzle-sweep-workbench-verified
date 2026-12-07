import express from "express";
import { readFileSync } from "node:fs";
import path from "node:path";
import { applyMetadata } from "../../../sweep-workbench/seo/metadata.mjs";

interface Page { title: string; description: string; html: string }
interface PublicSite {
  origin: string;
  base: string;
  pages: Record<string, Page>;
  notFound: Page;
}
const escape = (text: string) => text.replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[c]!);

/** Only consumes build-time public copy. Request data is never rendered. */
export function publicPages(publicDir: string, manifestPath: string) {
  const site: PublicSite = JSON.parse(readFileSync(manifestPath, "utf8"));
  const origin = new URL(site.origin);
  if (origin.protocol !== "https:" || origin.origin !== site.origin) {
    throw new Error("Public site origin must be an HTTPS origin without a path");
  }
  const shell = readFileSync(path.join(publicDir, "index.html"), "utf8");
  if (!shell.includes('<div id="root"></div>')) throw new Error("Public HTML root placeholder is missing");
  const router = express.Router({ caseSensitive: true, strict: true });
  const absolute = (pathname: string) => `${site.origin}${pathname}`;
  const root = `${site.base}/`;
  const publicPath = (pathname: string) => Object.hasOwn(site.pages, pathname);
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${Object.keys(site.pages).map((pathname) => `<url><loc>${escape(absolute(pathname))}</loc></url>`).join("")}</urlset>`;
  const robots = `User-agent: *\nAllow: /\nSitemap: ${absolute(`${site.base}/sitemap.xml`)}\n`;
  const style = `<style>#root>header,#public-content{max-width:72rem;margin:2rem auto;padding:0 1.5rem;font:16px/1.6 system-ui;overflow-wrap:anywhere}#root>header nav ul{display:flex;flex-wrap:wrap;gap:1rem;list-style:none;padding:0}#public-content dt{font-weight:bold}#public-content dd{margin:0 0 1rem}#public-content section{margin:2rem 0}</style>`;
  const render = (page: Page, canonical?: string, privatePage = false) => {
    const route = canonical ? canonical.slice(site.origin.length + site.base.length) : privatePage ? "/account" : "/404";
    // Use the same authored snippets and social assets as client navigation.
    return applyMetadata(shell, route, `${site.base}/`)
      .replace('<div id="root"></div>', () => `<div id="root">${style}${page.html}</div>`);
  };
  router.get(`${site.base}/sitemap.xml`, (_req, res) => {
    res.type("application/xml").send(sitemap);
  });
  router.get(`${site.base}/robots.txt`, (_req, res) => {
    res.type("text/plain").send(robots);
  });
  router.get("/{*path}", (req, res, next) => {
    const pathname = req.path;
    if (pathname === `${site.base}/index.html`) return res.redirect(308, root);
    const relative = site.base && pathname.startsWith(`${site.base}/`) ? pathname.slice(site.base.length) : pathname;
    const match = /^\/puzzles\/([^/]+)\/?$/.exec(relative);
    if (match) {
      let n = NaN;
      try { n = Number(decodeURIComponent(match[1])); } catch { /* Invalid encoding is a 404. */ }
      const target = `${site.base}/puzzles/${n}`;
      if (Number.isInteger(n) && publicPath(target) && pathname !== target) {
        return res.redirect(308, target);
      }
    }
    // Consolidate trailing-slash aliases too, without redirecting unknown pages.
    if (pathname.endsWith("/") && publicPath(pathname.slice(0, -1))) {
      return res.redirect(308, pathname.slice(0, -1));
    }
    if ((!match && path.extname(pathname)) || !req.accepts("html")) return next();
    res.set("Cache-Control", "no-cache");
    if (publicPath(pathname)) return res.type("html").send(render(site.pages[pathname], absolute(pathname)));
    if (/^\/(?:account|sign-in(?:\/.*)?|sign-up(?:\/.*)?)$/.test(relative)) {
      res.set("X-Robots-Tag", "noindex, follow");
      return res.type("html").send(render({ title: "Owner account", description: "Owner sign-in and account management.", html: "<main><h1>Owner account</h1><p>JavaScript and an online connection are required to sign in.</p></main>" }, undefined, true));
    }
    res.set("X-Robots-Tag", "noindex, follow");
    return res.status(404).type("html").send(render(site.notFound));
  });
  router.use(site.base || "/", express.static(publicDir, { index: false }));
  return router;
}
