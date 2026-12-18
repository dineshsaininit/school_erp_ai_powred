import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

/**
 * Full Aadhaar numbers are encrypted (AES-256-GCM) before they reach the database, so a copy of the database or a
 * backup file does not reveal them. The key is AADHAAR_KEY in the server's environment: losing it loses the numbers.
 */
const keys = new Map<string, Buffer>();
const keyOf = (secret: string) => { let k = keys.get(secret); if (!k) { k = scryptSync(secret, "school-os-aadhaar-v1", 32); keys.set(secret, k); } return k; };

export function encryptAadhaar(digits: string, secret: string, ownerId: string): string {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", keyOf(secret), iv);
  c.setAAD(Buffer.from(ownerId)); // a value copied onto another person's row will not decrypt
  const data = Buffer.concat([c.update(digits, "utf8"), c.final()]);
  return ["v1", iv, c.getAuthTag(), data].map((x) => (typeof x === "string" ? x : x.toString("base64url"))).join(".");
}
export function decryptAadhaar(stored: string, secret: string, ownerId: string): string {
  const [v, iv, tag, data] = stored.split(".");
  if (v !== "v1") throw new Error("Unknown Aadhaar format");
  const d = createDecipheriv("aes-256-gcm", keyOf(secret), Buffer.from(iv, "base64url"));
  d.setAAD(Buffer.from(ownerId)); d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

const D = ["0123456789", "1234067895", "2340178956", "3401289567", "4012395678", "5987604321", "6598710432", "7659821043", "8765932104", "9876543210"];
const P = ["0123456789", "1576283094", "5803796142", "8916043527", "9453126870", "4286573901", "2793806415", "7046913258"];
/** 12 digits, not starting with 0 or 1, with a correct check digit (Verhoeff): catches typing mistakes. */
export const validAadhaar = (s: string) => /^[2-9]\d{11}$/.test(s) && [...s].reverse().reduce((c, d, i) => Number(D[c][Number(P[i % 8][Number(d)])]), 0) === 0;
