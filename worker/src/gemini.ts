// Structured-output call to the Gemini REST API, like backend/app/clients/gemini.py:
// JSON Schema in response_json_schema, then validate the reply ourselves and never trust it blindly.
import { z } from "zod";

export class GeminiError extends Error {}

export interface GeminiConfig {
  apiKey: string;
  model: string;
  apiBase: string; // https://generativelanguage.googleapis.com, or a local fake for tests
}

export async function generateStructured<T extends z.ZodType>(
  config: GeminiConfig,
  schema: T,
  system: string,
  prompt: string,
): Promise<z.infer<T>> {
  const { $schema: _, ...jsonSchema } = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  let res: Response;
  try {
    res = await fetch(`${config.apiBase}/v1beta/models/${config.model}:generateContent`, {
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
  if (!res.ok) {
    // Log the status only: the body can echo request details.
    console.error("gemini http", res.status);
    throw new GeminiError(res.status === 429 ? "The AI service is busy right now. Try again in a minute." : "The AI service returned an error.");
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
