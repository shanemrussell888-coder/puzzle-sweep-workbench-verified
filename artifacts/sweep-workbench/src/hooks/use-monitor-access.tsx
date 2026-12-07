import { useGetMonitorAccess } from "@workspace/api-client-react";
import { Link } from "wouter";
import { useWorkbench } from "@/context/workbench";

export const monitorWriteRequest = { headers: { "X-Monitor-Action": "1" } };

export function useMonitorAccess({ pollingEnabled = true }: { pollingEnabled?: boolean } = {}) {
  const { offline } = useWorkbench();
  const query = useGetMonitorAccess({ query: {
    enabled: !offline,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: pollingEnabled ? 30000 : false,
  } });
  return { ...query, canOperate: !offline && !query.isError && query.data?.canOperate === true };
}

export function MonitorAccessNotice({ access }: { access: ReturnType<typeof useMonitorAccess> }) {
  const { offline } = useWorkbench();
  if (offline) return null;
  return <div className="my-4 flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground" role="status">
    {access.isError ? "Permissions could not be verified. Monitor controls are read-only." :
      access.isPending ? "Checking monitor permissions…" :
      access.canOperate ? "Signed in as monitor owner." :
      "Public read-only view. Only the owner can scan, change the schedule or acknowledge shared alerts."}
    <Link className="text-primary underline" href={access.data?.authenticated ? "/account" : "/sign-in"}>
      {access.data?.authenticated ? "Account / sign out" : "Owner sign in"}
    </Link>
    {access.isError && <button type="button" className="underline" onClick={() => access.refetch()}>Retry permissions</button>}
  </div>;
}
