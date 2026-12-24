// Structured-output call to the Gemini REST API, like backend/app/clients/gemini.py:
// JSON Schema in response_json_schema, then validate the reply ourselves and never trust it blindly.
import { z } from "zod";

export class GeminiError extends Error {}

export interface GeminiConfig {
  apiKey: string;
  model: string; // one model, or a comma-separated fallback list
  apiBase: string; // https://generativelanguage.googleapis.com, or a local fake for tests
}

// Validation keywords that make Gemini's constrained decoding very slow: measured on a real
// job-analysis call, ~110 s with them vs 15-21 s without, same valid output. The reply is still
// validated against the full zod schema below, so nothing is lost by leaving them out.
const SLOW_KEYWORDS = new Set(["$schema", "default", "additionalProperties", "minLength", "minItems", "minimum", "maximum"]);

export function leanSchema(node: unknown, isPropertyMap = false): unknown {
  if (Array.isArray(node)) return node.map((n) => leanSchema(n));
  if (!node || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node)
      // Inside "properties" the keys are field names, not keywords, so keep them all.
      .filter(([key]) => isPropertyMap || !SLOW_KEYWORDS.has(key))
      .map(([key, value]) => [key, leanSchema(value, !isPropertyMap && key === "properties")]),
  );
}

export async function generateStructured<T extends z.ZodType>(
  config: GeminiConfig,
  schema: T,
  system: string,
  prompt: string,
): Promise<z.infer<T>> {
  const jsonSchema = leanSchema(z.toJSONSchema(schema, { io: "input" }));
  let res!: Response;
  const busy = () => res.status === 429 || res.status === 503;
  // Gemini answers 503 ("high demand") in bursts, per model: retry once, then fall back to the next model.
  for (const model of config.model.split(",").map((m) => m.trim())) {
    for (const wait of [2_000, 0]) {
      try {
        res = await fetch(`${config.apiBase}/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": config.apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json", responseJsonSchema: jsonSchema },
          }),
          signal: AbortSignal.timeout(120_000),
        });
      } catch {
        throw new GeminiError("The AI service could not be reached.");
      }
      if (!busy() || !wait) break;
      console.warn("gemini http", res.status, model, "retrying");
      await new Promise((r) => setTimeout(r, wait));
    }
    if (!busy()) break;
  }
  if (!res.ok) {
    // Log the status only: the body can echo request details.
    console.error("gemini http", res.status);
    throw new GeminiError(busy() ? "The AI service is busy right now. Try again in a minute." : "The AI service returned an error.");
  }
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
  if (!text) throw new GeminiError("The AI service returned an empty answer.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new GeminiError("The AI service returned malformed JSON.");
  }
  const result = schema.safeParse(parsed);
  if (!result.success) throw new GeminiError("The AI answer did not match the expected format.");
  return result.data;
}
