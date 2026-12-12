import { decryptLocalData, encryptLocalData } from "@workspace/btc-core";

/**
 * In-page WebCrypto implementation used only by the single-file offline HTML
 * build, where browsers block spawning external module Web Workers over file://.
 */
export async function runLocalCrypto(
  mode: "encrypt" | "decrypt",
  input: string,
  passphrase: string,
  signal: AbortSignal,
): Promise<string> {
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  const value =
    mode === "encrypt"
      ? JSON.stringify(await encryptLocalData(input, passphrase), null, 2)
      : await decryptLocalData(input, passphrase);
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  return value;
}
