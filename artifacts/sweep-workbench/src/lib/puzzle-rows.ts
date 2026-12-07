import type { PuzzleStatus } from "@workspace/api-client-react";
import { PUZZLES, assessFrontRunRisk, type PuzzleInfo } from "@workspace/btc-core";

export function fromEmbedded(p: PuzzleInfo): PuzzleStatus {
  return {
    number: p.number, address: p.address, bits: p.bits, rangeStartHex: p.rangeStartHex, rangeEndHex: p.rangeEndHex,
    rewardBtc: p.rewardBtc, solved: p.solved, privateKeyHex: p.privateKeyHex, pubkeyExposed: !!p.publicKeyHex,
    publicKeyHex: p.publicKeyHex, balanceSats: null, txCount: null, mempoolActivity: false, lastActivityAt: null,
    lastCheckedAt: null, sourcesAgree: null,
    // Same rule as the server: an exposed key is only critical when it could realistically be cracked fast
    riskLevel: p.solved ? "solved" : p.publicKeyHex ? (["extreme", "high"].includes(assessFrontRunRisk(p.bits).level) ? "critical" : "high") : "normal",
  };
}

export function embeddedRows(): PuzzleStatus[] {
  return PUZZLES.map(fromEmbedded);
}
