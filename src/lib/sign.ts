import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { objectStore } from "./storage";
import { type ObjectStore, PreconditionFailed } from "./storage/types";

const SECRET_KEY = "system/signing-key";

export function safeEqual(a: string, b: string) {
  const left = createHmac("sha256", "cmp").update(a).digest();
  const right = createHmac("sha256", "cmp").update(b).digest();
  return timingSafeEqual(left, right);
}

export class Signer {
  constructor(private secret: Uint8Array) {}

  private mac(purpose: string, payload: string) {
    return createHmac("sha256", this.secret).update(`${purpose}\0${payload}`).digest("base64url");
  }

  digest(purpose: string, value: string) {
    return this.mac(purpose, value).slice(0, 22);
  }

  sign(purpose: string, value: unknown) {
    const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${payload}.${this.mac(purpose, payload)}`;
  }

  verify<T>(purpose: string, token: string | undefined | null): T | null {
    const [payload, mac, extra] = (token ?? "").split(".");
    if (!payload || !mac || extra !== undefined) return null;
    if (!safeEqual(mac, this.mac(purpose, payload))) return null;
    try {
      return JSON.parse(Buffer.from(payload, "base64url").toString()) as T;
    } catch {
      return null;
    }
  }
}

// The first instance to start creates the key; every other instance reads it.
export async function loadSecret(store: ObjectStore) {
  if (process.env.SESSION_SECRET) return new TextEncoder().encode(process.env.SESSION_SECRET);
  const existing = await store.get(SECRET_KEY);
  if (existing) return existing.body;
  const fresh = new Uint8Array(randomBytes(32));
  try {
    await store.put(SECRET_KEY, fresh, { ifAbsent: true });
    return fresh;
  } catch (error) {
    if (!(error instanceof PreconditionFailed)) throw error;
  }
  // Another instance won the race; its write can take a moment to become readable.
  for (let attempt = 0; attempt < 8; attempt++) {
    const winner = await store.get(SECRET_KEY);
    if (winner) return winner.body;
    await new Promise((r) => setTimeout(r, 100 * 2 ** attempt));
  }
  throw new Error("The signing key could not be read");
}

const cache = globalThis as unknown as { __signer?: Promise<Signer> };

export function signer() {
  cache.__signer ??= objectStore()
    .then(loadSecret)
    .then((secret) => new Signer(secret))
    .catch((error) => {
      cache.__signer = undefined;
      throw error;
    });
  return cache.__signer;
}
