import { Link } from "wouter";

export default function NotFound() {
  return (
    <div className="grid-paper grid min-h-[60dvh] place-items-center rounded-lg border border-dashed border-border">
      <div className="text-center">
        <div className="font-mono text-[11px] uppercase tracking-[0.24em] text-primary">Error 0x194</div>
        <div className="font-display text-[88px] font-bold leading-none tnum">404</div>
        <p className="mt-2 text-[14px] text-muted-foreground">This route does not exist. No keys were touched.</p>
        <Link href="/" className="mt-5 inline-block rounded-md bg-accent px-4 py-2 text-[13px] font-semibold text-accent-foreground" data-testid="link-404-home">Back to command</Link>
      </div>
    </div>
  );
}
