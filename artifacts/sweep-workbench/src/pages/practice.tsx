import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, ArrowRight, BookOpen, CheckCircle2, GraduationCap, Hammer, HelpCircle, Search, ShieldCheck } from "lucide-react";
import { useWorkbench } from "@/context/workbench";
import { SweepBuilder } from "@/pages/build";
import { ACCENTS, PageHeader, Panel } from "@/components/kit";
import { COMMON_MISTAKES, FAQ, GLOSSARY, STEP_LESSONS } from "@/content/practice";
import { cn } from "@/lib/utils";
import { navigateTabs } from "@/lib/tab-navigation";
import { useAnalytics } from "@/hooks/use-analytics";

type Tab = "start" | "builder" | "glossary" | "faq";
const TAB_KEY = "pswb.practice.tab";
const TABS: { id: Tab; label: string; icon: typeof BookOpen }[] = [
  { id: "start", label: "Start here", icon: BookOpen },
  { id: "builder", label: "Practice builder", icon: Hammer },
  { id: "glossary", label: "Glossary", icon: Search },
  { id: "faq", label: "Mistakes & FAQ", icon: HelpCircle },
];

export default function Practice() {
  const tabId = useId();
  const track = useAnalytics();
  const { heldKey } = useWorkbench();
  const [tab, setTabState] = useState<Tab>(() => {
    // Returning with a practice key loaded (e.g. from the Decoder) goes straight back to the builder
    if (heldKey?.sourceLabel.startsWith("Practice key")) return "builder";
    try { const v = sessionStorage.getItem(TAB_KEY); return TABS.some((t) => t.id === v) ? (v as Tab) : "start"; } catch { return "start"; }
  });
  const setTab = (t: Tab) => {
    if (t !== tab) track({ name: "practice_section_selected", section: t });
    setTabState(t);
    try { sessionStorage.setItem(TAB_KEY, t); } catch { /* storage blocked */ }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const goToStep = (id: string) => {
    if (tab !== "builder") track({ name: "practice_section_selected", section: "builder" });
    setTabState("builder");
    try { sessionStorage.setItem(TAB_KEY, "builder"); } catch { /* storage blocked */ }
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  return (
    <div>
      <PageHeader kicker="Practice" title="Learn to sweep, safely">
        Rehearse the whole process with 10 sample keys and made-up coins. Every step is explained in plain language, and nothing you build here can ever be broadcast.
      </PageHeader>

      <div className="mb-5 flex flex-wrap gap-1.5 rounded-lg border-2 border-border bg-background/95 p-1.5 backdrop-blur" role="tablist" aria-label="Practice sections" onKeyDown={navigateTabs} data-testid="practice-tabs">
        {TABS.map((t) => (
          <button key={t.id} id={`${tabId}-tab-${t.id}`} aria-controls={`${tabId}-panel-${t.id}`} tabIndex={tab === t.id ? 0 : -1} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} data-testid={"tab-" + t.id}
            className={cn("inline-flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-2 text-[13px] font-semibold transition-colors sm:flex-none", tab === t.id ? "bg-pass text-on-status" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
            <t.icon className="size-4" />{t.label}
          </button>
        ))}
      </div>

      <div id={`${tabId}-panel-start`} role="tabpanel" aria-labelledby={`${tabId}-tab-start`} hidden={tab !== "start"} tabIndex={0}>
        {tab === "start" && <StartHere onStart={() => setTab("builder")} onStep={goToStep} onGlossary={() => setTab("glossary")} />}
      </div>
      {/* Kept mounted so switching tabs doesn't lose the transaction being built */}
      <div id={`${tabId}-panel-builder`} role="tabpanel" aria-labelledby={`${tabId}-tab-builder`} hidden={tab !== "builder"} tabIndex={0} data-testid="panel-practice-builder">
        <SweepBuilder practice />
      </div>
      <div id={`${tabId}-panel-glossary`} role="tabpanel" aria-labelledby={`${tabId}-tab-glossary`} hidden={tab !== "glossary"} tabIndex={0}>
        {tab === "glossary" && <Glossary />}
      </div>
      <div id={`${tabId}-panel-faq`} role="tabpanel" aria-labelledby={`${tabId}-tab-faq`} hidden={tab !== "faq"} tabIndex={0}>
        {tab === "faq" && <MistakesFaq onStart={() => setTab("builder")} />}
      </div>
    </div>
  );
}

function StartHere({ onStart, onStep, onGlossary }: { onStart: () => void; onStep: (id: string) => void; onGlossary: () => void }) {
  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel accent="green" kicker="The idea" title="What is a sweep?">
          <div className="space-y-2.5 text-[14px] leading-relaxed">
            <p><strong>Sweeping</strong> means moving every coin controlled by one private key to a new address that only you control. You do it when a key may no longer be secret. For a Bitcoin puzzle, that is the moment you find the key, because anyone else who finds it could take the reward.</p>
            <p>A sweep is a <strong>transaction</strong>: a message that says "spend these coins and send them here", signed with the private key as proof that you are allowed to. Once the network accepts it, it can't be undone.</p>
            <p>This section lets you do the whole process for real (real keys, real signatures, a real-format transaction) with <strong>sample keys and made-up coins</strong>. You get the experience without any risk.</p>
          </div>
          <button type="button" onClick={onStart} data-testid="button-start-practice" className="mt-4 inline-flex items-center gap-2 rounded-md bg-pass px-5 py-2.5 font-display text-[14px] font-semibold text-on-status">
            <GraduationCap className="size-4" />Start practising<ArrowRight className="size-4" />
          </button>
        </Panel>
        <Panel accent="amber" kicker="Before you begin" title="Safety rules">
          <ul className="space-y-2.5 text-[13.5px] leading-relaxed">
            <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-pass" /><span><strong>Practice keys are public.</strong> They're written in this app's code. Never send real bitcoin to a practice address; anyone could take it.</span></li>
            <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-pass" /><span><strong>Never paste a real key here.</strong> The Practice section only accepts the sample keys. Real keys belong in Verify key and Build sweep.</span></li>
            <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-pass" /><span><strong>Nothing can be broadcast.</strong> The send button is replaced with a Decoder check, and the coins don't exist, so the network would reject the transaction anyway.</span></li>
            <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-pass" /><span><strong>Keys stay in your browser.</strong> Signing happens in this tab. The key is wiped after inactivity, or when you click Wipe.</span></li>
          </ul>
        </Panel>
      </div>

      <Panel accent="blue" kicker="The process" title="The 7 steps, in plain language">
        <p className="mb-3 text-[13.5px] text-foreground/85">Every sweep follows these steps. Click one to jump to it in the builder. Each step there opens with a longer "What's happening here" explanation.</p>
        <ol className="grid gap-2.5 md:grid-cols-2">
          {STEP_LESSONS.map((l) => (
            <li key={l.id}>
              <button type="button" onClick={() => onStep(l.id)} data-testid={"overview-step-" + l.id}
                className={cn("panel-frame flex h-full w-full items-start gap-3 rounded-md bg-card p-3 text-left transition-transform hover:-translate-y-0.5", "accent-" + ACCENTS[(l.n - 1) % ACCENTS.length])}>
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-pass font-display text-[14px] font-bold text-on-status">{l.n}</span>
                <span className="min-w-0">
                  <span className="block font-display text-[15px] font-bold">{l.title}</span>
                  <span className="block text-[13px] text-foreground/80">{l.summary}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel accent="violet" kicker="Suggested path" title="A first practice session">
          <ol className="space-y-2 text-[13.5px] leading-relaxed">
            {[
              <>Read the safety rules and the 7-step overview above.</>,
              <>Load key <strong>#1</strong> (WIF), the most common format. Pick a fee, then <strong>Build & sign</strong>.</>,
              <>In step 6, look at the labelled raw transaction. Hover over each coloured part and look up unfamiliar words in the <button type="button" onClick={onGlossary} className="font-semibold text-primary underline">Glossary</button>.</>,
              <>In step 7, click <strong>Open in Decoder</strong> and check it shows the same amounts and address.</>,
              <>Come back, try key <strong>#9</strong> (password-protected BIP38) and key <strong>#10</strong> (two coins, puzzle-style). Read the front-running warning in step 5.</>,
              <>Switch step 3 to <strong>Send amount + change</strong> and see how a second output appears.</>,
              <>Try the remaining formats until each one feels familiar.</>,
            ].map((t, i) => (
              <li key={i} className="flex gap-2.5"><span className="grid size-6 shrink-0 place-items-center rounded-full border-2 border-pass font-mono text-[11px] font-bold text-pass">{i + 1}</span><span>{t}</span></li>
            ))}
          </ol>
        </Panel>
        <Panel accent="rose" kicker="Know the difference" title="Practice vs. a real sweep">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b-2 border-border text-left"><th className="py-1.5 pr-3"></th><th className="py-1.5 pr-3 text-pass">Practice</th><th className="py-1.5">Real sweep</th></tr></thead>
              <tbody className="divide-y divide-border">
                {[
                  ["Key", "Public sample key", "Your secret key, found by you"],
                  ["Coins (UTXOs)", "Made up, filled in for you", "Read from the blockchain and cross-checked by several sources"],
                  ["Signing", "Real signatures", "Real signatures"],
                  ["Checks", "All the same checks", "All the same checks"],
                  ["Last step", "Open in Decoder", "Private pool submission or public broadcast"],
                  ["Risk", "None", "Irreversible. Front-running risk for low-bit puzzle keys"],
                ].map(([a, b, c]) => <tr key={a}><th scope="row" className="py-1.5 pr-3 text-left font-semibold">{a}</th><td className="py-1.5 pr-3">{b}</td><td className="py-1.5">{c}</td></tr>)}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[13px] text-foreground/80">When you're ready for the real thing, read the <Link href="/security" className="font-semibold text-primary underline">Security guide</Link> first.</p>
        </Panel>
      </div>
    </div>
  );
}

function Glossary() {
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const groups = useMemo(() => GLOSSARY.map((g) => ({
    ...g,
    terms: query ? g.terms.filter((t) => [t.term, t.aka, t.plain, t.technical].some((x) => x?.toLowerCase().includes(query))) : g.terms,
  })).filter((g) => g.terms.length), [query]);
  const total = groups.reduce((s, g) => s + g.terms.length, 0);
  useEffect(() => { window.scrollTo({ top: 0 }); }, []);
  return (
    <div className="space-y-4">
      <label htmlFor="glossary-search" className="block text-[12.5px] font-semibold">Search glossary</label>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-md">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input id="glossary-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search terms, e.g. UTXO, witness, fee" data-testid="input-glossary-search"
            className="h-10 w-full rounded-md border-2 border-input bg-background pl-9 pr-3 text-[13.5px] outline-none focus:border-primary" />
        </div>
        <span className="text-[12.5px] text-muted-foreground">{total} term{total === 1 ? "" : "s"}. Each has a plain explanation, and where useful the technical detail.</span>
      </div>
      {!groups.length && <div className="rounded-md border border-dashed border-border p-6 text-center text-[13.5px] text-muted-foreground">No terms match "{q}".</div>}
      {groups.map((g, gi) => (
        <Panel key={g.title} accent={ACCENTS[gi % ACCENTS.length]} kicker="Glossary" title={g.title}>
          <dl className="grid gap-3 md:grid-cols-2">
            {g.terms.map((t) => (
              <div key={t.term} className="rounded-md border border-border bg-background/60 p-3" data-testid={"term-" + t.term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}>
                <dt className="font-display text-[15px] font-bold">{t.term}{t.aka && <span className="ml-2 font-sans text-[12px] font-normal text-muted-foreground">({t.aka})</span>}</dt>
                <dd className="mt-1 text-[13.5px] leading-relaxed">{t.plain}</dd>
                {t.technical && <dd className="mt-1.5 rounded bg-muted px-2 py-1 font-mono text-[11.5px] leading-relaxed text-foreground/85"><span className="font-semibold uppercase tracking-wider text-muted-foreground">Technical: </span>{t.technical}</dd>}
              </div>
            ))}
          </dl>
        </Panel>
      ))}
    </div>
  );
}

function MistakesFaq({ onStart }: { onStart: () => void }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel accent="rose" kicker="Avoid these" title="Common mistakes">
        <ul className="space-y-3">
          {COMMON_MISTAKES.map((m) => (
            <li key={m.title} className="flex gap-2.5 text-[13.5px] leading-relaxed">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" />
              <span><strong>{m.title}.</strong> {m.body}</span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel accent="blue" kicker="Questions" title="FAQ">
        <div className="space-y-2">
          {FAQ.map((f) => (
            <details key={f.q} className="rounded-md border border-border bg-background/60 px-3 py-2" data-testid="faq-item">
              <summary className="cursor-pointer text-[13.5px] font-semibold">{f.q}</summary>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-foreground/90">{f.a}</p>
            </details>
          ))}
        </div>
        <button type="button" onClick={onStart} className="mt-4 inline-flex items-center gap-2 rounded-md bg-pass px-4 py-2 text-[13px] font-semibold text-on-status"><CheckCircle2 className="size-4" />Go to the practice builder</button>
      </Panel>
    </div>
  );
}
