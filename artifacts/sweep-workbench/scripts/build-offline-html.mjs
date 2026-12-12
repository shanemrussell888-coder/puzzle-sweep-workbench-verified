import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";

const appDir = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = path.resolve(appDir, "..", "..");
const tempOutDir = path.join(repoRoot, "node_modules", ".cache", "offline-html-build");
const finalDir = path.join(repoRoot, "generated-artifacts");
const finalFile = path.join(finalDir, "puzzle-sweep-workbench-offline.html");

await rm(tempOutDir, { recursive: true, force: true });

await build({
  configFile: false,
  root: appDir,
  base: "./",
  logLevel: "warn",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      {
        find: /^@\/lib\/local-crypto$/,
        replacement: path.resolve(appDir, "src", "lib", "local-crypto-inline.ts"),
      },
      { find: "@", replacement: path.resolve(appDir, "src") },
      { find: "@assets", replacement: path.resolve(repoRoot, "attached_assets") },
    ],
    dedupe: ["react", "react-dom"],
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  build: {
    outDir: tempOutDir,
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100 * 1024 * 1024,
    sourcemap: false,
    minify: "esbuild",
    rollupOptions: {
      input: path.resolve(appDir, "src", "standalone-offline.tsx"),
      output: {
        format: "iife",
        name: "PuzzleSweepWorkbenchOffline",
        inlineDynamicImports: true,
        entryFileNames: "bundle.js",
        assetFileNames: "bundle.[ext]",
      },
    },
  },
});

const rawJs = await readFile(path.join(tempOutDir, "bundle.js"), "utf8");
const rawCss = await readFile(path.join(tempOutDir, "bundle.css"), "utf8");
let faviconDataUri = "";
try {
  const faviconSvg = await readFile(path.join(appDir, "public", "favicon.svg"), "utf8");
  faviconDataUri = `data:image/svg+xml;base64,${Buffer.from(faviconSvg, "utf8").toString("base64")}`;
} catch {
  // Optional favicon
}

// Remove external Google Fonts @import (both url(...) and bare string forms)
// so opening the standalone HTML never makes any external network request.
const offlineCss = rawCss.replace(
  /@import\s*(?:url\([^)]*fonts\.googleapis\.com[^)]*\)|["'][^"']*fonts\.googleapis\.com[^"']*["'])[^;]*;?/gi,
  "",
);
const safeJs = rawJs.replace(/<\/script/gi, "<\\/script");
const safeCss = offlineCss.replace(/<\/style/gi, "<\\/style");

const html = `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Puzzle Sweep Workbench — Offline Standalone Edition</title>
  ${faviconDataUri ? `<link rel="icon" type="image/svg+xml" href="${faviconDataUri}" />` : ""}
  <style>${safeCss}</style>
</head>
<body>
  <div id="root"></div>
  <script>${safeJs}</script>
</body>
</html>
`;

await mkdir(finalDir, { recursive: true });
await writeFile(finalFile, html, "utf8");
await rm(tempOutDir, { recursive: true, force: true });

const sizeKb = (Buffer.byteLength(html, "utf8") / 1024).toFixed(1);
console.log(`Built standalone offline HTML: ${path.relative(repoRoot, finalFile)} (${sizeKb} KB)`);
