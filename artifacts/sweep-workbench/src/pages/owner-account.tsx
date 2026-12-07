import { ClerkProvider, SignIn, SignUp, useClerk, useUser } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { dark } from "@clerk/themes";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { useWorkbench } from "@/context/workbench";
import { OfflineNotice } from "@/components/kit";

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
function stripBase(path: string): string {
  return basePath && path.startsWith(basePath) ? path.slice(basePath.length) || "/" : path;
}

function Account() {
  const { signOut } = useClerk();
  const { user, isLoaded } = useUser();
  const qc = useQueryClient();
  useEffect(() => { void qc.invalidateQueries({ queryKey: ["/api/monitor/access"] }); }, [user?.id, qc]);
  if (!isLoaded) return <p role="status">Loading account…</p>;
  return <div className="space-y-3">
    <h1 className="font-display text-2xl">Monitor account</h1>
    <p>Signing in does not grant owner access. Only an operator can assign that role.</p>
    {user ? <button className="text-primary underline" onClick={() => {
      try { sessionStorage.removeItem("monitor-account-requested"); } catch { /* Optional hint only. */ }
      void signOut({ redirectUrl: basePath || "/" });
    }}>Sign out</button> :
      <Link href="/sign-in" className="text-primary underline">Sign in</Link>}
    <p><Link href="/monitor" className="text-primary underline">Return to public monitor</Link></p>
  </div>;
}

function IdentityProvider({ children }: { children: ReactNode }) {
  const [, setLocation] = useLocation();
  return <ClerkProvider
    publishableKey={clerkPubKey}
    proxyUrl={clerkProxyUrl}
    signInUrl={`${basePath}/sign-in`}
    signUpUrl={`${basePath}/sign-up`}
    routerPush={(to) => setLocation(stripBase(to))}
    routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    appearance={{
      theme: dark,
      cssLayerName: "clerk",
      options: { logoImageUrl: `${window.location.origin}${basePath}/logo.svg`, logoLinkUrl: basePath || "/" },
      variables: {
        colorPrimary: "#eab849", colorForeground: "#f1f3f5", colorMutedForeground: "#b0b7c3",
        colorBackground: "#151b24", colorInput: "#0b1018", colorInputForeground: "#f1f3f5",
        colorDanger: "#ff8080", colorNeutral: "#f1f3f5", fontFamily: "'IBM Plex Sans', sans-serif", borderRadius: "0.5rem",
      },
      elements: {
        rootBox: "w-full flex justify-center", cardBox: "bg-[#151b24] rounded-xl w-[440px] max-w-full overflow-hidden",
        card: "!shadow-none !border-0 !bg-transparent", footer: "!shadow-none !bg-transparent",
      },
    }}
    localization={{ signIn: { start: { title: "Owner sign in", subtitle: "Puzzle Sweep Workbench monitor controls" } }, signUp: { start: { title: "Create a viewer account", subtitle: "Owner permissions are assigned separately" } } }}
  >
    {children}
  </ClerkProvider>;
}

function IdentitySync() {
  const { user, isLoaded } = useUser();
  const qc = useQueryClient();
  useEffect(() => {
    if (isLoaded) void qc.invalidateQueries({ queryKey: ["/api/monitor/access"] });
  }, [user?.id, isLoaded, qc]);
  return null;
}

export function SessionKeeper() {
  return <IdentityProvider><IdentitySync /></IdentityProvider>;
}

export default function OwnerAccount() {
  const [location] = useLocation();
  const { offline, setOffline } = useWorkbench();
  useEffect(() => {
    if (!offline) {
      try { sessionStorage.setItem("monitor-account-requested", "1"); } catch { /* Optional loading hint, not a credential. */ }
    }
  }, [offline]);
  if (offline) return <div className="space-y-4">
    <h1 className="font-display text-2xl">Monitor account</h1>
    <OfflineNotice what="Owner sign in" onGoOnline={() => setOffline(false)} />
    <Link href="/monitor" className="text-primary underline">Continue reading without signing in</Link>
  </div>;
  return <IdentityProvider>
    <IdentitySync />
    <div className="mx-auto max-w-xl space-y-4 py-8">
      <p className="text-sm text-muted-foreground">Puzzle and monitor data remain public. An account does not automatically receive owner permissions.</p>
      {location.startsWith("/sign-in") ?
        <SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} forceRedirectUrl={`${basePath}/monitor`} /> :
        location.startsWith("/sign-up") ?
          <SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} forceRedirectUrl={`${basePath}/account`} /> : <Account />}
      <Link href="/monitor" className="text-sm text-primary underline">Continue reading without signing in</Link>
    </div>
  </IdentityProvider>;
}
