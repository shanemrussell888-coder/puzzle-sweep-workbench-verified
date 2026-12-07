import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { Search, SearchX } from "lucide-react";
import { useListPuzzles, getListPuzzlesQueryKey } from "@workspace/api-client-react";
import { PUZZLE_DATA_PROVENANCE } from "@workspace/btc-core";
import { useWorkbench } from "@/context/workbench";
import { embeddedRows } from "@/lib/puzzle-rows";
import { timeAgo } from "@/lib/safe";
import { btcOf } from "@/components/address-report";
import { EmptyState, ErrorState, PageHeader, Panel, Pill, SkeletonRows, errMsg, riskTone } from "@/components/kit";
import { cn } from "@/lib/utils";
import { useAnalytics } from "@/hooks/use-analytics";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "unsolved", label: "Unsolved" },
  { id: "solved", label: "Solved" },
  { id: "exposed", label: "Pubkey exposed" },
  { id: "critical", label: "Critical risk" },
] as const;
type FilterId = (typeof FILTERS)[number]["id"];

export default function Puzzles() {
  const track = useAnalytics();
  const { offline } = useWorkbench();
  const q = useListPuzzles({ query: { enabled: !offline, queryKey: getListPuzzlesQueryKey() } });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterId>("unsolved");
  const [, navigate] = useLocation();
  const rows = useMemo(() => (offline ? embeddedRows() : q.data ?? []), [offline, q.data]);
  const shown = useMemo(() => {
    const s = search.trim().toLowerCase();
    return rows.filter((p) => {
      if (filter === "unsolved" && p.solved) return false;
      if (filter === "solved" && !p.solved) return false;
      if (filter === "exposed" && !p.pubkeyExposed) return false;
      if (filter === "critical" && p.riskLevel !== "critical") return false;
      if (!s) return true;
      return String(p.number) === s.replace("#", "") || p.address.toLowerCase().includes(s) || String(p.bits) === s;
    });
  }, [rows, search, filter]);

  return (
    <div>
      <PageHeader kicker={offline ? "Embedded dataset" : "Live, cross-validated"} title="The 160 puzzles">
        Puzzle #n holds a key of exactly n bits. Exposed public keys turn a brute-force search into a fast kangaroo hunt.
      </PageHeader>
      <label htmlFor="puzzle-search" className="mb-1 block text-[12.5px] font-semibold">Search puzzles</label>
      <div className="mb-3 flex flex-col gap-2 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <input id="puzzle-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Number, bits or address" data-testid="input-search-puzzles" className="w-full rounded-md border border-input bg-card py-2 pl-8 pr-3 text-sm outline-none focus:border-primary" />
        </div>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => {
              if (filter === f.id) return;
              setFilter(f.id);
              track({ name: "puzzle_filter_selected", filter: f.id });
            }} data-testid={"filter-" + f.id} className={cn("rounded-md border px-2.5 py-1.5 text-[12px]", filter === f.id ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground")}>{f.label}</button>
          ))}
        </div>
      </div>

      <Panel bodyClass="p-0">
        {!offline && q.isLoading ? <div className="p-4"><SkeletonRows rows={8} /></div> : !offline && q.isError ? <div className="p-4"><ErrorState message={errMsg(q.error)} onRetry={() => {
          track({ name: "puzzle_list_retry_requested" });
          void q.refetch();
        }} /></div> : shown.length === 0 ? (
          <div className="p-4">{filter === "critical" && !search.trim() ? (
            <EmptyState icon={SearchX} title="No puzzle is at critical risk right now">A puzzle becomes critical when someone is spending from its address in the mempool, or when its public key is exposed and the key is small enough to be cracked quickly. The unsolved puzzles with exposed public keys are rated high instead: their keys are too large to crack quickly. See them under Pubkey exposed.</EmptyState>
          ) : <EmptyState icon={SearchX} title="Nothing matches">Try a different filter or search term.</EmptyState>}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-[12.5px]">
              <thead className="bg-muted/70 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left">#</th><th className="px-3 py-2 text-left">Bits</th><th className="px-3 py-2 text-left">Address</th>
                  <th className="px-3 py-2 text-right">Reward</th><th className="px-3 py-2 text-left">Status</th><th className="px-3 py-2 text-left">Risk</th>
                  <th className="px-3 py-2 text-right">Balance</th><th className="px-3 py-2 text-left">Last activity</th><th className="px-3 py-2 text-left">Sources</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.number} className="cursor-pointer border-t border-border hover:bg-muted/40 focus-visible:bg-muted/60 focus-visible:outline-none" data-testid={"row-puzzle-" + p.number}
                    tabIndex={0} role="link" aria-label={"Open puzzle #" + p.number}
                    onClick={(e) => {
                      track({ name: "puzzle_details_opened" });
                      if (!(e.target as HTMLElement).closest("a")) navigate("/puzzles/" + p.number);
                    }}
                    onKeyDown={(e) => {
                      // Native links handle Enter themselves; let their click bubble
                      // so keyboard and pointer navigation each count exactly once.
                      if ((e.target as HTMLElement).closest("a")) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        track({ name: "puzzle_details_opened" });
                        navigate("/puzzles/" + p.number);
                      }
                    }}>
                    <td className="px-3 py-1.5"><Link href={"/puzzles/" + p.number} className="font-display font-bold text-primary">#{p.number}</Link></td>
                    <td className="px-3 py-1.5 font-mono tnum">{p.bits}</td>
                    <td className="px-3 py-1.5 font-mono">{p.address}</td>
                    <td className="px-3 py-1.5 text-right font-mono tnum">{p.rewardBtc}</td>
                    <td className="px-3 py-1.5"><div className="flex gap-1">{p.solved ? <Pill tone="neutral">solved</Pill> : <Pill tone="info">open</Pill>}{p.pubkeyExposed && <Pill tone="warn">pubkey</Pill>}{p.mempoolActivity && <Pill tone="fail">mempool</Pill>}</div></td>
                    <td className="px-3 py-1.5"><Pill tone={riskTone(p.riskLevel)}>{p.riskLevel}</Pill></td>
                    <td className="px-3 py-1.5 text-right font-mono tnum">{btcOf(p.balanceSats)}</td>
                    <td className="px-3 py-1.5 text-muted-foreground">{p.lastActivityAt ? timeAgo(p.lastActivityAt) : "\u2014"}</td>
                    <td className="px-3 py-1.5">{p.sourcesAgree == null ? <span className="text-muted-foreground">{"\u2014"}</span> : <Pill tone={p.sourcesAgree ? "pass" : "fail"}>{p.sourcesAgree ? "agree" : "conflict"}</Pill>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel className="mt-4" kicker="Provenance" title="Where the embedded dataset comes from">
        <div className="grid gap-2 text-[12.5px] md:grid-cols-[200px_1fr]">
          <div className="text-muted-foreground">Funding transaction</div><div className="break-all font-mono">{PUZZLE_DATA_PROVENANCE.fundingTxid || "\u2014"}</div>
          <div className="text-muted-foreground">Compiled</div><div className="font-mono">{PUZZLE_DATA_PROVENANCE.compiledAt || "\u2014"}</div>
          <div className="text-muted-foreground">Sources</div>
          <ul className="space-y-1">
            {PUZZLE_DATA_PROVENANCE.sources.length === 0 && <li className="text-muted-foreground">No sources listed.</li>}
            {PUZZLE_DATA_PROVENANCE.sources.map((s) => (
              <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer noopener" className="font-medium text-primary underline underline-offset-2">{s.name}</a> <span className="text-muted-foreground">&mdash; {s.role}</span></li>
            ))}
          </ul>
        </div>
      </Panel>
    </div>
  );
}
