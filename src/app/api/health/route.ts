import { objectStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const store = await objectStore();
    await store.get("system/health");
    return Response.json({ ok: true, storage: store.name });
  } catch (error) {
    console.error("Health check failed", error);
    return Response.json({ ok: false }, { status: 503 });
  }
}
