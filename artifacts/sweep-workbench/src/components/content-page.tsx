import type { ReactNode } from "react";
import { FileText } from "lucide-react";
import type { ContentSection } from "@/content/legal";
import { ACCENTS, EmptyState } from "@/components/kit";
import { cn } from "@/lib/utils";

function Body({ lines }: { lines: string[] }) {
  const out: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = (k: number) => {
    if (bullets.length) {
      out.push(<ul key={"u" + k} className="my-2 space-y-1.5">{bullets.map((b, i) => <li key={i} className="flex gap-2"><span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-primary" /><span>{b}</span></li>)}</ul>);
      bullets = [];
    }
  };
  lines.forEach((l, i) => {
    if (l.startsWith("- ")) bullets.push(l.slice(2));
    else { flush(i); out.push(<p key={i} className="my-2">{l}</p>); }
  });
  flush(lines.length);
  return <>{out}</>;
}

export function ContentSections({ sections, toc }: { sections: ContentSection[]; toc?: boolean }) {
  if (!sections.length) return <EmptyState icon={FileText} title="Content is being finalized">This document has not been published in this build yet. Check back after the next update.</EmptyState>;
  return (
    <div className={toc ? "grid gap-8 lg:grid-cols-[220px_1fr]" : ""}>
      {toc && (
        <nav className="lg:sticky lg:top-24 lg:self-start" data-testid="nav-toc">
          <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">Contents</div>
          <ol className="space-y-1 text-[13px]">
            {sections.map((s, i) => <li key={s.id}><a href={"#" + s.id} className="flex gap-2 text-muted-foreground hover:text-foreground"><span className="font-mono text-[11px] text-primary">{String(i + 1).padStart(2, "0")}</span>{s.title}</a></li>)}
          </ol>
        </nav>
      )}
      <div className="max-w-3xl space-y-5 text-[14px] leading-relaxed">
        {sections.map((s, i) => (
          <section key={s.id} id={s.id} className={cn("panel-frame scroll-mt-24 overflow-hidden rounded-lg bg-card", "accent-" + ACCENTS[i % ACCENTS.length])} data-testid={"section-" + s.id}>
            <h2 className="panel-banner panel-heading px-4 py-3 font-display text-[22px] font-bold leading-snug"><span className="panel-kicker mr-2 font-mono text-[13px]">{String(i + 1).padStart(2, "0")}</span>{s.title}</h2>
            <div className="px-4 py-3"><Body lines={s.body} /></div>
          </section>
        ))}
      </div>
    </div>
  );
}
