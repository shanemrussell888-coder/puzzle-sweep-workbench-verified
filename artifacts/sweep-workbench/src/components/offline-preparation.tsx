import { useState } from "react";
import { useWorkbench } from "@/context/workbench";
import { useAnalytics } from "@/hooks/use-analytics";

/**
 * Native imports retain evaluated modules (and Vite's static dependencies) in
 * this document's module map. No keys, responses, or readiness flags are stored.
 * This intentionally promises same-tab navigation only, not offline restarts.
 */
export function OfflinePreparation({ prepare, onReset }: {
  prepare: () => Promise<unknown>;
  onReset: () => void;
}) {
  const { offline, browserOnline, heldKey } = useWorkbench();
  const track = useAnalytics();
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const blocked = offline || !browserOnline || !!heldKey;

  async function download() {
    if (blocked || status === "loading") return;
    setStatus("loading");
    track({ name: "offline_tools_preparation", status: "started" });
    try {
      await prepare();
      setStatus("ready");
      track({ name: "offline_tools_preparation", status: "ready" });
    } catch {
      // Import failures may include resource URLs. Do not display arbitrary errors.
      setStatus("error");
      track({ name: "offline_tools_preparation", status: "failed" });
    }
  }

  return (
    <section aria-label="Offline tool preparation" className="mb-5 rounded-md border border-border bg-card p-3 text-[12.5px]">
      <div aria-live="polite" aria-atomic="true" data-testid="status-offline-tools">
        {status === "ready"
          ? "Tools loaded for this tab — including Verify, Build and Decode."
          : status === "loading"
            ? "Downloading tools… Do not disconnect yet."
            : status === "error"
              ? "Not ready: some tools could not be downloaded. Reconnect and reset the download before trying again. If it still fails, reload this tab before entering a key and prepare again."
              : "Not ready for disconnected navigation: unvisited tools may still need a download."}
      </div>
      <p className="mt-1 text-muted-foreground">
        Keep this tab open. Reloading, closing it or opening another tab requires preparation again; browser disk caching is not guaranteed.
        {" "}Owner sign-in requires online access and is not included.
        {" "}Tool availability is not proof of an air gap.
        {browserOnline ? " Your browser still reports a network connection." : " Your browser reports offline; independently confirm the network is disconnected."}
      </p>
      {status !== "ready" && (
        <>
          <p className="mt-1 text-muted-foreground">Before entering a key: connect, select Online mode, then download. After loading, select Offline mode to disable API calls and physically disconnect.</p>
          <button type="button" data-testid="button-prepare-offline"
            disabled={status === "loading" || blocked}
            onClick={status === "error" ? () => {
              track({ name: "offline_tools_preparation", status: "reset" });
              onReset();
            } : download}
            className="mt-2 rounded-md border border-border px-3 py-1.5 font-semibold disabled:opacity-40">
            {status === "loading" ? "Downloading tools…" : status === "error" ? "Reset download" : "Download tools for this tab"}
          </button>
          {!!heldKey && <p className="mt-1">Wipe the held key before downloading tools.</p>}
        </>
      )}
    </section>
  );
}
