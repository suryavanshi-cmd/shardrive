import { generateText, Output } from "ai";
import type { z } from "zod";

export interface Model {
  readonly name: string;
  json<T extends z.ZodType>(system: string, prompt: string, schema: T, signal: AbortSignal): Promise<z.infer<T>>;
  text(system: string, prompt: string, signal: AbortSignal): Promise<string>;
}

// On Vercel the AI Gateway signs in with the deployment identity, so no key is stored.
export function gatewayModel(): Model | null {
  if (process.env.AI_DISABLED === "1") return null;
  if (!process.env.AI_GATEWAY_API_KEY && !process.env.VERCEL) return null;
  const model = process.env.AI_MODEL ?? "google/gemini-2.5-flash-lite";
  const shared = { model, maxRetries: 1, temperature: 0.2 };
  return {
    name: model,
    async json(system, prompt, schema, abortSignal) {
      const result = await generateText({
        ...shared,
        system,
        prompt,
        abortSignal,
        maxOutputTokens: 1200,
        output: Output.object({ schema }),
      });
      return schema.parse(result.output);
    },
    async text(system, prompt, abortSignal) {
      return (await generateText({ ...shared, system, prompt, abortSignal, maxOutputTokens: 1500 })).text;
    },
  };
}
