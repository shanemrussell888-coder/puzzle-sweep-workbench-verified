import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { WorkbenchProvider } from '@/context/workbench';
import { Shell } from '@/components/shell';
import { TermsGate } from '@/components/terms-gate';
import NotFound from '@/pages/not-found';
import Dashboard from '@/pages/dashboard';
import Verify from '@/pages/verify';
import Build from '@/pages/build';
import Decode from '@/pages/decode';
import Puzzles from '@/pages/puzzles';
import PuzzleDetail from '@/pages/puzzle-detail';
import Monitor from '@/pages/monitor';
import Security from '@/pages/security';
import Legal from '@/pages/legal';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15000 } },
});

function Router() {
  return (
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/verify" component={Verify} />
        <Route path="/build" component={Build} />
        <Route path="/decode" component={Decode} />
        <Route path="/puzzles" component={Puzzles} />
        <Route path="/puzzles/:number" component={PuzzleDetail} />
        <Route path="/monitor" component={Monitor} />
        <Route path="/security" component={Security} />
        <Route path="/legal" component={Legal} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WorkbenchProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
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
