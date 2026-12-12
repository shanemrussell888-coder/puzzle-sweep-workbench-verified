import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Switch, Router as WouterRouter } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { ErrorBoundary } from "@/components/error-boundary";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkbenchProvider } from "@/context/workbench";
import { Shell } from "@/components/shell";
import { TermsGate } from "@/components/terms-gate";
import { PageHeader, Panel } from "@/components/kit";

import Dashboard from "@/pages/dashboard";
import Verify from "@/pages/verify";
import Build from "@/pages/build";
import Decode from "@/pages/decode";
import Puzzles from "@/pages/puzzles";
import PuzzleDetail from "@/pages/puzzle-detail";
import Monitor from "@/pages/monitor";
import Convert from "@/pages/convert";
import Keys from "@/pages/keys";
import Encrypt from "@/pages/encrypt";
import Practice from "@/pages/practice";
import Hunting from "@/pages/hunting";
import Security from "@/pages/security";
import Legal from "@/pages/legal";
import NotFound from "@/pages/not-found";

import "./index.css";

// Default the standalone HTML edition to Offline mode on first launch so opening
// via file:// never attempts /api requests.
try {
  if (localStorage.getItem("psw.offlineMode") === null) {
    localStorage.setItem("psw.offlineMode", "1");
  }
} catch {
  // Ignore if storage is restricted on file:// in private browsing.
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false, staleTime: 60000 },
  },
});

function OfflineAccountNotice() {
  return (
    <div>
      <PageHeader kicker="Offline standalone edition" title="Monitor account">
        Sign-in and owner monitor administration are only available on the hosted web app.
      </PageHeader>
      <Panel kicker="Local tools ready" title="Everything else works 100% offline">
        <p className="text-[13.5px] leading-relaxed text-foreground/90">
          All private-key tools — Verify Key, Build &amp; Sign, Decode, Address Converter, Key Converter (including XPOINT and BIP38), Local Encryption, Key Hunting tutorials &amp; BSGS validator, Practice builder, and the embedded 160-puzzle dataset — run completely locally inside this HTML file with no server or internet connection.
        </p>
      </Panel>
    </div>
  );
}

function StandaloneApp() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WorkbenchProvider>
          <WouterRouter hook={useHashLocation}>
            <Shell>
              <ErrorBoundary>
                <Switch>
                  <Route path="/" component={Dashboard} />
                  <Route path="/verify" component={Verify} />
                  <Route path="/build" component={Build} />
                  <Route path="/decode" component={Decode} />
                  <Route path="/puzzles" component={Puzzles} />
                  <Route path="/puzzles/:number" component={PuzzleDetail} />
                  <Route path="/monitor" component={Monitor} />
                  <Route path="/sign-in/*?" component={OfflineAccountNotice} />
                  <Route path="/sign-up/*?" component={OfflineAccountNotice} />
                  <Route path="/account" component={OfflineAccountNotice} />
                  <Route path="/convert" component={Convert} />
                  <Route path="/keys" component={Keys} />
                  <Route path="/encrypt" component={Encrypt} />
                  <Route path="/practice" component={Practice} />
                  <Route path="/hunting" component={Hunting} />
                  <Route path="/security" component={Security} />
                  <Route path="/legal" component={Legal} />
                  <Route component={NotFound} />
                </Switch>
              </ErrorBoundary>
            </Shell>
            <TermsGate />
          </WouterRouter>
          <Toaster />
        </WorkbenchProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <StandaloneApp />
  </ErrorBoundary>,
);
