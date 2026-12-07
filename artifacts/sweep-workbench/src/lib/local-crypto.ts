/** Start a short-lived, local worker, without a crypto-library download or server call. */
export function runLocalCrypto(
  mode: "encrypt" | "decrypt",
  input: string,
  passphrase: string,
  signal: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Cancelled", "AbortError")); return; }
    const worker = new Worker(new URL("./encryption-worker.ts", import.meta.url), { type: "module" });
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", cancel);
    };
    const cancel = () => { finish(); reject(new DOMException("Cancelled", "AbortError")); };
    signal.addEventListener("abort", cancel, { once: true });
    worker.onmessage = (event: MessageEvent<{ ok: boolean; value?: string; error?: string }>) => {
      finish();
      if (event.data.ok && typeof event.data.value === "string") resolve(event.data.value);
      else reject(new Error(event.data.error || "Encryption failed."));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish();
      reject(new Error("The local encryption worker couldn't start. Reload this page and try again."));
    };
    worker.onmessageerror = () => {
      finish();
      reject(new Error("Couldn't read the local encryption result. Try again."));
    };
    try { worker.postMessage({ mode, input, passphrase }); }
    catch (error) { finish(); reject(error); }
  });
}
