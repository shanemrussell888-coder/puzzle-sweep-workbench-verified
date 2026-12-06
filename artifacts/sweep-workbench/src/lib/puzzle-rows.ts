import type { PuzzleStatus } from "@workspace/api-client-react";
import { PUZZLES, type PuzzleInfo } from "@workspace/btc-core";

export function fromEmbedded(p: PuzzleInfo): PuzzleStatus {
  return {
    number: p.number, address: p.address, bits: p.bits, rangeStartHex: p.rangeStartHex, rangeEndHex: p.rangeEndHex,
    rewardBtc: p.rewardBtc, solved: p.solved, privateKeyHex: p.privateKeyHex, pubkeyExposed: !!p.publicKeyHex,
    publicKeyHex: p.publicKeyHex, balanceSats: null, txCount: null, mempoolActivity: false, lastActivityAt: null,
    lastCheckedAt: null, sourcesAgree: null,
    riskLevel: p.solved ? "solved" : p.publicKeyHex ? "critical" : "normal",
  };
}

export function embeddedRows(): PuzzleStatus[] {
  return PUZZLES.map(fromEmbedded);
}
