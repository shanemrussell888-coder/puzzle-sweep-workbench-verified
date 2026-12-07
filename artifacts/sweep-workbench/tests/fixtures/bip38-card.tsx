import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Bip38Card } from "../../src/pages/keys";

const pending: { key: string; pass: string; compressed: boolean; resolve: (value: string) => void; reject: (error: Error) => void }[] = [];
const container = document.createElement("div");
container.id = "bip38-test-root";
document.body.append(container);

function Harness() {
  const [key, setKey] = useState("1".padStart(64, "0"));
  Object.assign(window, { bip38Harness: {
    pending, setKey,
    resolve: (index: number) => pending[index].resolve("6P-controlled-test-result-" + index),
    reject: (index: number) => pending[index].reject(new Error("Obsolete encryption error")),
  } });
  return <Bip38Card privateKeyHex={key} defaultCompressed={true} encrypt={(source, pass, compressed) =>
    new Promise<string>((resolve, reject) => pending.push({ key: source, pass, compressed, resolve, reject }))} />;
}
createRoot(container).render(<Harness />);
