// Deterministic public brand card: no application screenshots or user data.
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const executablePath = process.env.CHROMIUM_PATH ?? (existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined);
const browser = await chromium.launch({ headless: true, executablePath });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><html><head><style>
    *{box-sizing:border-box}body{margin:0;background:#101114;color:#f5f5f6;font-family:Arial,sans-serif}
    main{width:1200px;height:630px;padding:64px 72px;border-top:10px solid #ff3c00;position:relative}
    header{font-size:24px;font-weight:700;display:flex;align-items:center;gap:18px}
    .mark{height:42px;width:42px;border-radius:9px;background:#ff3c00}
    .label{margin-top:64px;color:#ff7951;font-size:20px;letter-spacing:3px;font-weight:700}
    h1{font-size:68px;line-height:1.08;letter-spacing:-2px;margin:20px 0 24px;max-width:950px}
    p{font-size:27px;line-height:1.5;color:#b9bdc6;margin:0}
    footer{position:absolute;bottom:49px;left:72px;right:72px;border-top:1px solid #363940;padding-top:22px;color:#b9bdc6;font-size:19px}
    footer span{float:right;color:#ff7951}
  </style></head><body><main>
    <header><div class="mark"></div>Puzzle Sweep Workbench</header>
    <div class="label">BITCOIN PUZZLE TOOLS</div>
    <h1>Explore puzzles.<br>Verify. Build. Sign locally.</h1>
    <p>Public puzzle explorer · Key verification · Transaction decoder</p>
    <footer>Private keys stay in your browser.<span>160 challenge puzzles</span></footer>
  </main></body></html>`);
  await page.screenshot({ path: fileURLToPath(new URL("../public/social-card.png", import.meta.url)), type: "png" });
} finally {
  await browser.close();
}
