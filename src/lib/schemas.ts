import { z } from "zod";
import { CHUNK_SIZE } from "./types";

const chunk = z.object({ h: z.string().regex(/^[0-9a-f]{64}$/), s: z.number().int().min(1).max(CHUNK_SIZE) });

export const uploadFile = z.object({
  path: z.array(z.string().max(255)).min(1).max(21),
  size: z
    .number()
    .int()
    .min(0)
    .max(2 ** 40),
  mime: z
    .string()
    .max(120)
    .regex(/^[\w.+-]+\/[\w.+-]+$/)
    .catch("application/octet-stream"),
  chunks: z.array(chunk).max(5000),
  inline: z.base64().max(4096).optional(),
  target: z.uuid().optional(),
  base: z.uuid().optional(),
});

export const planBody = z.object({ files: z.array(uploadFile).min(1).max(200) });
export const commitBody = planBody.extend({
  parent: z.uuid().nullable(),
  receipts: z.array(z.string().max(600)).max(10_000),
});

const ids = z.array(z.uuid()).min(1).max(500);
export const nodeBody = z.discriminatedUnion("op", [
  z.object({ op: z.literal("folder"), parent: z.uuid().nullable(), name: z.string().max(255) }),
  z.object({ op: z.literal("rename"), id: z.uuid(), name: z.string().max(255) }),
  z.object({ op: z.literal("move"), ids, parent: z.uuid().nullable() }),
  z.object({ op: z.literal("star"), ids, value: z.boolean() }),
  z.object({ op: z.literal("trash"), ids }),
  z.object({ op: z.literal("restore"), ids }),
  z.object({ op: z.literal("purge"), ids }),
  z.object({ op: z.literal("revert"), id: z.uuid(), version: z.uuid() }),
]);

export const agentBody = z.object({
  goal: z.string().trim().min(3).max(1000),
  ids: z.array(z.uuid()).max(50).default([]),
});
