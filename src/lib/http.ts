import type { z } from "zod";
import { AppError, badRequest } from "./errors";

export function assertSameOrigin(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const foreign = site ? site !== "same-origin" && site !== "none" : origin && new URL(origin).host !== host;
  if (foreign) throw new AppError(403, "cross_site", "Cross-site requests are not allowed");
}

export async function readBody(request: Request, limit: number) {
  if (Number(request.headers.get("content-length") ?? 0) > limit)
    throw new AppError(413, "too_large", "Request is too large");
  const parts: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    for await (const part of request.body as unknown as AsyncIterable<Uint8Array>) {
      size += part.length;
      if (size > limit) throw new AppError(413, "too_large", "Request is too large");
      parts.push(part);
    }
  }
  return new Uint8Array(Buffer.concat(parts));
}

export async function readJson<T extends z.ZodType>(
  request: Request,
  schema: T,
  limit = 2_000_000,
): Promise<z.infer<T>> {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(await readBody(request, limit)));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw badRequest("The request is not valid JSON");
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw badRequest(`${issue?.path.join(".") || "body"}: ${issue?.message}`);
  }
  return result.data;
}

export function errorResponse(error: unknown) {
  if (error instanceof AppError) {
    return Response.json(
      { error: { code: error.code, message: error.message, details: error.details } },
      { status: error.status },
    );
  }
  const id = crypto.randomUUID().slice(0, 8);
  console.error(JSON.stringify({ level: "error", id, message: String(error), stack: (error as Error)?.stack }));
  return Response.json(
    { error: { code: "internal", message: `Something failed on the server (ref ${id})` } },
    { status: 500 },
  );
}

type Handler<C> = (request: Request, context: C) => Promise<Response>;

export function route<C = unknown>(handler: Handler<C>): Handler<C> {
  return async (request, context) => {
    try {
      if (request.method !== "GET" && request.method !== "HEAD") assertSameOrigin(request);
      return await handler(request, context);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
