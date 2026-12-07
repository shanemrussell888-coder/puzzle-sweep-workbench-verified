import { decryptLocalData, encryptLocalData } from "@workspace/btc-core";

// Loaded only on demand. All key derivation, encoding, and JSON processing run
// off the UI thread; the worker is terminated by its caller after each operation.
self.onmessage = async (event: MessageEvent<{ mode: "encrypt" | "decrypt"; input: string; passphrase: string }>) => {
  const { mode, input, passphrase } = event.data;
  try {
    const value = mode === "encrypt"
      ? JSON.stringify(await encryptLocalData(input, passphrase), null, 2)
      : await decryptLocalData(input, passphrase);
    self.postMessage({ ok: true, value });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : "Encryption failed." });
  }
};
