import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { WorkbenchProvider, useWorkbench } from '@/context/workbench';
import { Shell } from '@/components/shell';
import { TermsGate } from '@/components/terms-gate';
import { OwnerSession } from '@/components/owner-session';
import { OfflinePreparation } from '@/components/offline-preparation';
import { renderMetadata } from '../seo/metadata.mjs';
import { CanonicalRoute } from '@/components/canonical-route';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15000 } },
});

export function Router() {
  const [location] = useLocation();
  useEffect(() => {
    // Keep client navigation consistent with the crawler-visible server response.
    const template = document.createElement('template');
    template.innerHTML = renderMetadata(location.split('?')[0], import.meta.env.BASE_URL);
    // Private and unknown routes must remove the previous public canonical.
    document.head.querySelector('link[rel="canonical"]')?.remove();
    document.head.querySelector('#public-structured-data')?.remove();
    for (const element of template.content.children) {
      const name = element.getAttribute('name');
      const property = element.getAttribute('property');
      const selector = element.tagName === 'TITLE' ? 'title'
        : element.id === 'public-structured-data' ? '#public-structured-data'
        : name ? `meta[name="${name}"]`
        : property ? `meta[property="${property}"]` : `link[rel="${element.getAttribute('rel')}"]`;
      document.head.querySelector(selector)?.remove();
      document.head.append(element.cloneNode(true));
    }
  }, [location]);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const { browserOnline } = useWorkbench();
  const loaders = useMemo(() => ({
    // A failed native import can stay rejected in the browser's module map.
    // The retry query gives that deferred page a fresh module identity.
    NotFound: () => retryAttempt ? import('@/pages/not-found?retry') : import('@/pages/not-found'),
    Dashboard: () => retryAttempt ? import('@/pages/dashboard?retry') : import('@/pages/dashboard'),
    Verify: () => retryAttempt ? import('@/pages/verify?retry') : import('@/pages/verify'),
    Build: () => retryAttempt ? import('@/pages/build?retry') : import('@/pages/build'),
    Decode: () => retryAttempt ? import('@/pages/decode?retry') : import('@/pages/decode'),
    Puzzles: () => retryAttempt ? import('@/pages/puzzles?retry') : import('@/pages/puzzles'),
    PuzzleDetail: () => retryAttempt ? import('@/pages/puzzle-detail?retry') : import('@/pages/puzzle-detail'),
    Monitor: () => retryAttempt ? import('@/pages/monitor?retry') : import('@/pages/monitor'),
    Convert: () => retryAttempt ? import('@/pages/convert?retry') : import('@/pages/convert'),
    Keys: () => retryAttempt ? import('@/pages/keys?retry') : import('@/pages/keys'),
    Encrypt: () => retryAttempt ? import('@/pages/encrypt?retry') : import('@/pages/encrypt'),
    Practice: () => retryAttempt ? import('@/pages/practice?retry') : import('@/pages/practice'),
    Hunting: () => retryAttempt ? import('@/pages/hunting?retry') : import('@/pages/hunting'),
    Security: () => retryAttempt ? import('@/pages/security?retry') : import('@/pages/security'),
    Legal: () => retryAttempt ? import('@/pages/legal?retry') : import('@/pages/legal'),
  }), [retryAttempt]);
  const pages = useMemo(() => ({
    NotFound: lazy(loaders.NotFound),
    Dashboard: lazy(loaders.Dashboard),
    Verify: lazy(loaders.Verify),
    Build: lazy(loaders.Build),
    Decode: lazy(loaders.Decode),
    Puzzles: lazy(loaders.Puzzles),
    PuzzleDetail: lazy(loaders.PuzzleDetail),
    Monitor: lazy(loaders.Monitor),
    // Owner sign-in stays online-only and is not part of local tool preparation.
    OwnerAccount: lazy(() => import('@/pages/owner-account')),
    Convert: lazy(loaders.Convert),
    Keys: lazy(loaders.Keys),
    Encrypt: lazy(loaders.Encrypt),
    Practice: lazy(loaders.Practice),
    Hunting: lazy(loaders.Hunting),
    Security: lazy(loaders.Security),
    Legal: lazy(loaders.Legal),
  }), [loaders]);

  return (
    <>
    <OfflinePreparation
      key={retryAttempt}
      prepare={() => Promise.all(Object.values(loaders).map((load) => load()))}
      onReset={() => setRetryAttempt((attempt) => attempt + 1)}
    />
    <ErrorBoundary
      resetKey={location}
      browserOnline={browserOnline}
      onRetry={() => setRetryAttempt((attempt) => attempt + 1)}
    >
      <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status" aria-live="polite">Loading page…</div>}>
        <Switch>
          <Route path="/" component={pages.Dashboard} />
          <Route path="/verify" component={pages.Verify} />
          <Route path="/build" component={pages.Build} />
          <Route path="/decode" component={pages.Decode} />
          <Route path="/puzzles" component={pages.Puzzles} />
          <Route path="/puzzles/:number" component={pages.PuzzleDetail} />
          <Route path="/monitor" component={pages.Monitor} />
          <Route path="/sign-in/*?" component={pages.OwnerAccount} />
          <Route path="/sign-up/*?" component={pages.OwnerAccount} />
          <Route path="/account" component={pages.OwnerAccount} />
          <Route path="/convert" component={pages.Convert} />
          <Route path="/keys" component={pages.Keys} />
          <Route path="/encrypt" component={pages.Encrypt} />
          <Route path="/practice" component={pages.Practice} />
          <Route path="/hunting" component={pages.Hunting} />
          <Route path="/security" component={pages.Security} />
          <Route path="/legal" component={pages.Legal} />
          <Route component={pages.NotFound} />
        </Switch>
      </Suspense>
    </ErrorBoundary>
    </>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WorkbenchProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <CanonicalRoute />
            <OwnerSession />
            <Shell>
              <Router />
            </Shell>
            <TermsGate />
          </WouterRouter>
          <Toaster />
        </WorkbenchProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
