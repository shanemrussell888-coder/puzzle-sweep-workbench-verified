import { useState } from "react";
import { Search } from "lucide-react";
import type { DerivedKey, PuzzleMatch } from "@workspace/btc-core";
import { DataRow, Pill } from "@/components/kit";
import { AddressLookup } from "@/components/address-report";
import { useWorkbench } from "@/context/workbench";
import { cn } from "@/lib/utils";

export function PuzzleMatchCard({ match }: { match: PuzzleMatch | null }) {
  if (!match) {
    return (
      <div className="rounded-md border border-dashed border-border px-4 py-3 text-[13px] text-muted-foreground" data-testid="card-no-puzzle">
        This key does not derive any of the 160 puzzle addresses in any of the five address types.
      </div>
    );
  }
  const good = match.inRange && match.matchesPublishedKey !== false;
  return (
    <div className={cn("stamp rounded-md border-2 px-4 py-3", good ? "border-pass bg-pass-bg" : "border-warn bg-warn-bg")} data-testid="card-puzzle-match">
      <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Puzzle match</div>
      <div className="flex flex-wrap items-baseline gap-3">
        <div className={cn("font-display text-4xl font-bold tnum", good ? "text-pass" : "text-warn")} data-testid="text-puzzle-number">#{match.puzzle.number}</div>
        <div className="text-[13px]">{match.puzzle.bits}-bit range &middot; {match.puzzle.rewardBtc} BTC &middot; via {match.matchedAddressType}</div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Pill tone={match.inRange ? "pass" : "fail"}>{match.inRange ? "inside bit range" : "outside bit range"}</Pill>
        {match.matchesPublishedKey === null ? <Pill tone="info">unsolved: no published key</Pill> : <Pill tone={match.matchesPublishedKey ? "pass" : "fail"}>{match.matchesPublishedKey ? "matches published key" : "differs from published key"}</Pill>}
        <Pill tone={match.puzzle.solved ? "neutral" : "info"}>{match.puzzle.solved ? "already solved" : "open"}</Pill>
      </div>
      <div className="mt-2 break-all font-mono text-[12px]">{match.puzzle.address}</div>
    </div>
  );
}

export function DerivedKeyView({ k }: { k: DerivedKey }) {
  const { offline } = useWorkbench();
  const [lookups, setLookups] = useState<Record<string, boolean>>({});
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1 font-mono text-[10.5px] uppercase tracking-[0.16em] text-primary">Private key (secret)</div>
        <DataRow label="Hex (64 chars)" value={k.privateKeyHex} secret testId="text-key-hex" />
        <DataRow label="Decimal" value={k.privateKeyDecimal} secret testId="text-key-dec" />
        <DataRow label="Binary" value={k.privateKeyBinary} secret hint={k.bitLength + " bits"} testId="text-key-bin" />
        <DataRow label="Bit length" value={String(k.bitLength)} mono testId="text-bitlength" />
        <DataRow label="WIF compressed" value={k.wifCompressed} secret testId="text-wif-c" />
        <DataRow label="WIF uncompressed" value={k.wifUncompressed} secret testId="text-wif-u" />
      </div>
      <div>
        <div className="mb-1 font-mono text-[10.5px] uppercase tracking-[0.16em] text-info">Public data</div>
        <DataRow label="Public key (compressed)" value={k.publicKeyCompressed} testId="text-pub-c" />
        <DataRow label="Public key (uncompressed)" value={k.publicKeyUncompressed} testId="text-pub-u" />
        <DataRow label="x-only (BIP340)" value={k.xOnlyPublicKey} testId="text-pub-x" />
        <DataRow label="HASH160 compressed" value={k.hash160Compressed} />
        <DataRow label="HASH160 uncompressed" value={k.hash160Uncompressed} />
      </div>
      <div>
        <div className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-info">Derived addresses</div>
        <div className="space-y-2">
          {k.addresses.map((a) => (
            <div key={a.type} className="rounded-md border border-border bg-background/60 p-3" data-testid={"addr-" + a.type}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><span className="text-[13px] font-semibold">{a.label}</span> <Pill tone="neutral" className="ml-1">{a.type}</Pill></div>
                {!offline && (
                  <button type="button" onClick={() => setLookups((l) => ({ ...l, [a.address]: !l[a.address] }))} data-testid={"button-lookup-" + a.type} className={cn("inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[10.5px] uppercase tracking-wide", lookups[a.address] ? "border-info bg-info-bg text-info" : "border-border text-muted-foreground hover:text-foreground")}>
                    <Search className="size-3" />{lookups[a.address] ? "Hide chain data" : "Look up on chain"}
                  </button>
                )}
              </div>
              <div className="text-[12px] text-muted-foreground">{a.description}</div>
              <DataRow label="Address" value={a.address} />
              <DataRow label="scriptPubKey" value={a.scriptPubKeyHex} />
              {lookups[a.address] && !offline && <div className="mt-2 border-t border-dashed border-border pt-2"><AddressLookup address={a.address} /></div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
