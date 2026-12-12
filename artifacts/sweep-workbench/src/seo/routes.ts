// Public informational routes only. Account and authentication pages are never indexed.
export { SITE_ORIGIN } from "../../seo/metadata.mjs";

export const PUBLIC_ROUTES: Record<string, { title: string; description: string }> = {
  "/": { title: "Puzzle Sweep Workbench", description: "Explore the 160 Bitcoin puzzles, learn safe sweeping, and use local Bitcoin key and transaction tools. Private keys and signing stay in your browser." },
  "/puzzles": { title: "Bitcoin puzzles 1–160", description: "Browse the Bitcoin puzzle challenge: public addresses, scheduled rewards, embedded solved status and exact key search ranges for all 160 puzzles." },
  "/verify": { title: "Verify a Bitcoin private key", description: "Check key formats, derive Bitcoin addresses and match public puzzles locally. Never enter a valuable key on an internet-connected device." },
  "/build": { title: "Build a Bitcoin sweep", description: "Construct, review and sign a Bitcoin sweep locally, with independent signature checks, fee guards and private-submission guidance." },
  "/decode": { title: "Decode a Bitcoin transaction", description: "Inspect raw Bitcoin transaction hex, inputs, outputs, scripts and transaction identifiers. Decoding does not broadcast a transaction." },
  "/monitor": { title: "Bitcoin puzzle activity monitor", description: "Inspect public puzzle activity and alerts. Live observations require online mode; monitor changes require an authorized owner." },
  "/convert": { title: "Bitcoin address converter", description: "Inspect and convert supported Bitcoin address and public-key formats locally. An address does not grant permission to spend funds." },
  "/keys": { title: "Bitcoin key converter", description: "Convert supported private and public key formats in your browser, including BIP38 export. Keep keys and passphrases private." },
  "/encrypt": { title: "Local encryption and decryption", description: "Encrypt and decrypt data locally in a browser worker. Keep your passphrase safe; losing it can make encrypted data unrecoverable." },
  "/practice": { title: "Learn to sweep, safely", description: "Practice all seven sweep steps with public sample keys and made-up coins. Learn fees, UTXOs, signatures and front-running risks without broadcasting." },
  "/hunting": { title: "Private key hunting & tutorials", description: "Field manual and command builder for KeyHunt (BSGS, Address, XPOINT), Pollard's Kangaroo, cuBitCrack, and Bitcoin puzzle search strategies." },
  "/security": { title: "Security & front-running guide", description: "Learn about puzzle front-running, private mining-pool submission, air-gapped signing, key hygiene and independent transaction verification." },
  "/legal": { title: "Legal and terms of use", description: "Read the Puzzle Sweep Workbench terms, lawful-use requirements, privacy information and Bitcoin transaction risk disclosures." },
};

export function publicMetadata(path: string) {
  const puzzle = /^\/puzzles\/([1-9]\d*)$/.exec(path);
  if (puzzle && Number(puzzle[1]) <= 160) {
    const n = Number(puzzle[1]);
    return {
      title: `Bitcoin puzzle #${n} — ${n}-bit key range`,
      description: `Public address, ${n}-bit search range, scheduled reward and embedded dataset status for Bitcoin puzzle #${n}. Read the security guidance before spending.`,
    };
  }
  return Object.hasOwn(PUBLIC_ROUTES, path) ? PUBLIC_ROUTES[path] : undefined;
}

export function canonicalPuzzlePath(path: string): string | undefined {
  const match = /^\/puzzles\/([^/]+)\/?$/.exec(path);
  if (!match) return;
  let segment: string;
  try { segment = decodeURIComponent(match[1]); } catch { return; }
  const n = Number(segment);
  if (!segment.trim() || !Number.isInteger(n) || n < 1 || n > 160) return;
  return `/puzzles/${n}`;
}
