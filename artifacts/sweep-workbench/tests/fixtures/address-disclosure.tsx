import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { deriveKey } from "@workspace/btc-core";
import { WorkbenchProvider } from "../../src/context/workbench";
import { SourceAddressPanel } from "../../src/components/build/utxo-online";

// Public, throwaway key; offline context ensures this fixture makes no requests.
const addresses = deriveKey("1".padStart(64, "0")).addresses;
const container = document.createElement("div");
container.id = "address-disclosure-test-root";
document.body.append(container);
createRoot(container).render(
  <QueryClientProvider client={new QueryClient()}>
    <WorkbenchProvider>
      {addresses.slice(0, 2).map((addr) => (
        <SourceAddressPanel key={addr.type} addr={addr} defaultOpen={false} isPuzzle={false} selected={{}} onToggle={() => {}} />
      ))}
    </WorkbenchProvider>
  </QueryClientProvider>,
);
