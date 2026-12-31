import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { AppError } from "./errors";
import { safeEqual, signer } from "./sign";
import { objectStore } from "./storage";
import { PreconditionFailed } from "./storage/types";
import type { Workspace } from "./types";

const COOKIE = "shardrive_session";
const DAY = 86_400_000;
const MB = 1024 * 1024;
const number = (name: string, fallback: number) => Number(process.env[name] ?? fallback);

interface Session {
  kind: Workspace["kind"];
  id: string;
  exp: number;
}

function toWorkspace(session: Session): Workspace {
  if (session.kind === "owner") {
    return {
      key: "user/owner",
      kind: "owner",
      quota: number("OWNER_QUOTA_MB", 700) * MB,
      maxNodes: 5000,
      maxRefs: 40_000,
    };
  }
  const quota = number("GUEST_QUOTA_MB", 20) * MB;
  return { key: `guest/${session.id}`, kind: "guest", quota, maxNodes: 200, maxRefs: 4000, ttlDays: 2 };
}

async function start(kind: Workspace["kind"]) {
  const session: Session = { kind, id: randomUUID(), exp: Date.now() + (kind === "owner" ? 30 : 1) * DAY };
  (await cookies()).set(COOKIE, (await signer()).sign("session", session), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "1",
    path: "/",
    expires: session.exp,
  });
  return toWorkspace(session);
}

export async function currentWorkspace() {
  const session = (await signer()).verify<Session>("session", (await cookies()).get(COOKIE)?.value);
  return session && session.exp > Date.now() ? toWorkspace(session) : null;
}

export async function requireWorkspace() {
  const ws = await currentWorkspace();
  if (!ws) throw new AppError(401, "signed_out", "Your session has ended. Open a workspace again.");
  return ws;
}

// A shared daily counter keeps public demo traffic inside the free storage tier.
async function countGuest(ip: string) {
  const store = await objectStore();
  const visitor = (await signer()).digest("visitor", ip);
  const key = `system/demo-days/${new Date().toISOString().slice(0, 10)}.json`;
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await store.get(key);
    const day: { total: number; visitors: Record<string, number> } = current
      ? JSON.parse(new TextDecoder().decode(current.body))
      : { total: 0, visitors: {} };
    const mine = day.visitors[visitor] ?? 0;
    if (mine >= number("GUESTS_PER_VISITOR", 6)) {
      throw new AppError(429, "visitor_limit", "You have opened the most demo workspaces allowed today.");
    }
    if (day.total >= number("GUESTS_PER_DAY", 40)) {
      throw new AppError(429, "demo_full", "Today's demo workspaces are all taken. Please come back tomorrow.");
    }
    const next = { total: day.total + 1, visitors: { ...day.visitors, [visitor]: mine + 1 } };
    try {
      const guard = current ? { ifMatch: current.etag } : { ifAbsent: true };
      await store.put(key, new TextEncoder().encode(JSON.stringify(next)), { ...guard, ttlDays: 3 });
      return;
    } catch (error) {
      if (!(error instanceof PreconditionFailed)) throw error;
      await new Promise((r) => setTimeout(r, Math.random() * 100 * (attempt + 1)));
    }
  }
  throw new AppError(503, "contention", "The demo is busy. Please try again.");
}

export async function startGuest(ip: string) {
  await countGuest(ip);
  return start("guest");
}

export const ownerEnabled = () => (process.env.OWNER_KEY?.length ?? 0) >= 12;

export async function startOwner(key: string) {
  if (!ownerEnabled()) {
    throw new AppError(503, "owner_disabled", "Owner sign-in is off. Set OWNER_KEY (12+ characters) on the server.");
  }
  if (!safeEqual(key, process.env.OWNER_KEY!)) throw new AppError(401, "wrong_key", "That key is not right.");
  return start("owner");
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}
