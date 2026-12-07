import type { Plugin } from "vite";
import { writeFile } from "node:fs/promises";
import { createPublicSite } from "../src/seo/public-content";

// Public copy is generated once at build time, without rendering any key tools.
export function publicHtmlPlugin(base: string): Plugin {
  let outDir: string;
  return {
    name: "public-informational-html",
    apply: "build",
    configResolved(config) { outDir = config.build.outDir; },
    async closeBundle() {
      await writeFile(`${outDir}/../public-pages.json`, JSON.stringify(createPublicSite(base)));
    },
  };
}
