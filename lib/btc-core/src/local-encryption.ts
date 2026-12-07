/*
 * Puzzle Sweep Workbench — local encryption helpers.
 * Browser Web Crypto only; encrypted packages never need a server or storage.
 */

export const LOCAL_ENCRYPTION_ITERATIONS = 600_000;
export const LOCAL_ENCRYPTION_FORMAT = "puzzle-sweep-encrypted-data";
const AAD = new TextEncoder().encode(`${LOCAL_ENCRYPTION_FORMAT}:v1`);
const MAX_PLAINTEXT_BYTES = 2 * 1024 * 1024;

export interface EncryptedDataPackage {
  format: typeof LOCAL_ENCRYPTION_FORMAT;
  version: 1;
  algorithm: "AES-256-GCM";
  kdf: "PBKDF2-SHA256";
  iterations: typeof LOCAL_ENCRYPTION_ITERATIONS;
  salt: string;
  iv: string;
  ciphertext: string;
}

function cryptoSubtle(): SubtleCrypto {
  if (!globalThis.crypto?.subtle || !globalThis.crypto.getRandomValues) {
    throw new Error("Secure browser encryption is unavailable. Open this tool over HTTPS or on localhost.");
  }
  return globalThis.crypto.subtle;
}

function toBase64(data: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < data.length; i += 0x8000) {
    binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(value: string, label: string, maxBytes: number): Uint8Array {
  // Bound work before decoding and avoid a repeated-group regular expression:
  // a valid near-limit package must not exhaust a JavaScript regexp stack.
  if (value.length > Math.ceil(maxBytes / 3) * 4) {
    throw new Error(`Encrypted package ${label} is too large.`);
  }
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  if (value.length % 4 !== 0 || /[^A-Za-z0-9+/]/.test(value.slice(0, value.length - padding))) {
    throw new Error(`Encrypted package has an invalid ${label}.`);
  }
  const binary = atob(value);
  if (binary.length > maxBytes) throw new Error(`Encrypted package ${label} is too large.`);
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

async function deriveAesKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, usages: KeyUsage[]): Promise<CryptoKey> {
  const subtle = cryptoSubtle();
  const material = await subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase.normalize("NFC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: LOCAL_ENCRYPTION_ITERATIONS },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    usages,
  );
}

/** Encrypt UTF-8 text with a user passphrase; the returned JSON package has no plaintext metadata. */
export async function encryptLocalData(plaintext: string, passphrase: string): Promise<EncryptedDataPackage> {
  if (!passphrase) throw new Error("Enter a passphrase.");
  const plainBytes = new TextEncoder().encode(plaintext);
  if (plainBytes.length === 0) throw new Error("Enter data to encrypt.");
  if (plainBytes.length > MAX_PLAINTEXT_BYTES) throw new Error("Data is too large (maximum 2 MiB).");

  cryptoSubtle();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, ["encrypt"]);
  const ciphertext = await cryptoSubtle().encrypt({ name: "AES-GCM", iv, additionalData: AAD, tagLength: 128 }, key, plainBytes);
  return {
    format: LOCAL_ENCRYPTION_FORMAT,
    version: 1,
    algorithm: "AES-256-GCM",
    kdf: "PBKDF2-SHA256",
    iterations: LOCAL_ENCRYPTION_ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
}

/** Strictly validate and decrypt a JSON package. Wrong passwords and tampering share one message. */
export async function decryptLocalData(input: string | unknown, passphrase: string): Promise<string> {
  if (!passphrase) throw new Error("Enter the passphrase used to encrypt this package.");
  let data: unknown = input;
  if (typeof input === "string") {
    if (input.length > 3 * 1024 * 1024) throw new Error("Encrypted package is too large (maximum 2 MiB of data).");
    try { data = JSON.parse(input); } catch { throw new Error("Paste a valid encrypted data package in JSON format."); }
  }
  if (!data || typeof data !== "object") throw new Error("This is not a supported encrypted data package.");
  const p = data as Partial<EncryptedDataPackage>;
  if (
    p.format !== LOCAL_ENCRYPTION_FORMAT ||
    p.version !== 1 ||
    p.algorithm !== "AES-256-GCM" ||
    p.kdf !== "PBKDF2-SHA256" ||
    p.iterations !== LOCAL_ENCRYPTION_ITERATIONS ||
    typeof p.salt !== "string" ||
    typeof p.iv !== "string" ||
    typeof p.ciphertext !== "string"
  ) {
    throw new Error("Unsupported or incomplete encrypted data package.");
  }
  // Copy decoder outputs into fresh ArrayBuffer-backed views accepted by Web Crypto typings.
  const salt = new Uint8Array(fromBase64(p.salt, "salt", 16));
  const iv = new Uint8Array(fromBase64(p.iv, "initialization vector", 12));
  const ciphertext = new Uint8Array(fromBase64(p.ciphertext, "ciphertext", MAX_PLAINTEXT_BYTES + 16));
  if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 17) {
    throw new Error("Encrypted package is damaged or incomplete.");
  }
  try {
    const key = await deriveAesKey(passphrase, salt, ["decrypt"]);
    const plaintext = await cryptoSubtle().decrypt(
      { name: "AES-GCM", iv, additionalData: AAD, tagLength: 128 },
      key,
      ciphertext,
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
  } catch {
    throw new Error("Could not decrypt this package. Check the passphrase and make sure the package was not changed.");
  }
}
