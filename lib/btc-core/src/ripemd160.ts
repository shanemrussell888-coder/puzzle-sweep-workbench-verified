import { ripemd160 } from "@noble/hashes/legacy.js";

const encoder = new TextEncoder();

export function ripemd160Hex(input: string): string {
  const bytes = ripemd160(encoder.encode(input));
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export { ripemd160 };
