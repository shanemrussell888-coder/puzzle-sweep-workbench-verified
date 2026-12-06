/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Front-running risk model. When a puzzle key's transaction is broadcast publicly,
 * its public key appears in the mempool. With the public key known, the key can
 * be found with Pollard's kangaroo in about 2·√(range) group operations — far
 * faster than the brute-force search used to solve the puzzle. Bots watch the
 * mempool for exactly this and broadcast a competing, higher-fee replacement.
 */
import type { FeeSuggestion, FrontRunAssessment, FrontRunLevel } from "./types";

/** Assumed attacker speed: a large GPU cluster running kangaroo (group ops / second). */
export const DEFAULT_ATTACKER_OPS_PER_SEC = 1e11;
/** Average time until the next block, in seconds. */
export const AVG_BLOCK_SECONDS = 600;

export function humanDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return "forever";
  if (seconds < 1) return "under a second";
  const units: [number, string][] = [
    [365.25 * 86400 * 1e9, "billion years"],
    [365.25 * 86400 * 1e6, "million years"],
    [365.25 * 86400 * 1e3, "thousand years"],
    [365.25 * 86400, "years"],
    [86400, "days"],
    [3600, "hours"],
    [60, "minutes"],
    [1, "seconds"],
  ];
  for (const [s, name] of units) {
    if (seconds >= s) {
      const v = seconds / s;
      return `about ${v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString("en-US")} ${name}`;
    }
  }
  return `${seconds.toFixed(0)} seconds`;
}

export function assessFrontRunRisk(bits: number, opsPerSec: number = DEFAULT_ATTACKER_OPS_PER_SEC): FrontRunAssessment {
  const b = Math.max(1, Math.min(256, Math.floor(bits)));
  const ops = Math.max(1, opsPerSec);
  // range = 2^(b-1); kangaroo expected ≈ 2·√range ⇒ log2 = 1 + (b-1)/2
  const expectedOpsLog2 = 1 + (b - 1) / 2;
  const seconds = Math.pow(2, expectedOpsLog2) / ops;
  let level: FrontRunLevel;
  if (seconds < AVG_BLOCK_SECONDS) level = "extreme";
  else if (seconds < 86400) level = "high";
  else if (seconds < 365.25 * 86400) level = "moderate";
  else level = "low";

  const human = humanDuration(seconds);
  const recs: string[] = [];
  let summary: string;
  switch (level) {
    case "extreme":
      summary = `Once your transaction is seen in the public mempool, a bot can recover this ${b}-bit key in ${human} — well before the next block (~10 minutes). A public broadcast will very likely be stolen, whatever fee you pay.`;
      recs.push(
        "Do NOT broadcast publicly. Submit the signed transaction privately to a mining pool (e.g. MARA Slipstream) so the public key never enters the public mempool.",
        "A higher fee does not protect you: full replace-by-fee is now the default on most nodes, so a bot's higher-fee replacement wins regardless of the RBF flag.",
        "If you must broadcast publicly, the only hope is to also be the highest bidder — be prepared to pay most of the reward in fees.",
      );
      break;
    case "high":
      summary = `With the public key exposed, a well-equipped attacker needs ${human} to recover this ${b}-bit key. That may be longer than a block interval but is still dangerous if your transaction is not mined quickly.`;
      recs.push(
        "Prefer private submission to a mining pool.",
        "If broadcasting publicly, use a fee well above the next-block rate so you are mined in the very next block.",
        "Enable RBF so you can bump the fee yourself if the transaction is not picked up.",
      );
      break;
    case "moderate":
      summary = `Recovering this ${b}-bit key from its public key would take ${human} at the assumed attacker speed. Short-term front-running is unlikely, but the exposed public key makes the address unsafe to reuse.`;
      recs.push("A next-block fee is sufficient.", "Never send funds back to this address after sweeping.");
      break;
    default:
      summary = `Recovering this ${b}-bit key from its public key is infeasible (${human}). Standard broadcasting is fine.`;
      recs.push("A normal fee is sufficient.");
  }
  return { bits: b, expectedOpsLog2, attackerOpsPerSec: ops, expectedSecondsToCrack: seconds, humanTime: human, level, summary, recommendations: recs };
}

/** Fee presets for trying to out-bid bots (with honest rationale). */
export function suggestAntiFrontRunFees(fastestSatVb: number): FeeSuggestion[] {
  const f = Math.max(1, Math.ceil(fastestSatVb));
  return [
    { satPerVb: f, label: "Next block", rationale: "The current next-block consensus rate. Fine for keys that are not at risk." },
    { satPerVb: f * 5, label: "Priority ×5", rationale: "Puts you at the very top of the next block template. Helps against slow or casual bots only." },
    { satPerVb: f * 50, label: "Aggressive ×50", rationale: "Outbids most automated replacement bots' opening bids. They can still escalate." },
    { satPerVb: Math.max(f * 500, 1000), label: "Bot war", rationale: "Burns a large share of the funds in fees. Requires 'Allow high fee'. Bots may still outbid; private submission is safer." },
  ];
}
