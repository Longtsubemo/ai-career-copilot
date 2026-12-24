import assert from "node:assert/strict";
import { test } from "node:test";
import { leanSchema } from "../src/gemini.ts";

test("leanSchema drops slow keywords but keeps fields with keyword-like names", () => {
  const schema = {
    $schema: "x", type: "object", additionalProperties: false, required: ["default"],
    properties: { default: { type: "string", minLength: 1, description: "kept" }, tags: { type: "array", minItems: 1, items: { type: "string", default: "" } } },
  };
  assert.deepEqual(leanSchema(schema), {
    type: "object", required: ["default"],
    properties: { default: { type: "string", description: "kept" }, tags: { type: "array", items: { type: "string" } } },
  });
});

test("falls back to the next model when one stays busy", async () => {
  const { generateStructured } = await import("../src/gemini.ts");
  const { z } = await import("zod");
  const calls: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    calls.push(url.match(/models\/(.*):/)![1]);
    if (url.includes("busy-model")) return new Response("", { status: 503 });
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] });
  }) as typeof fetch;
  try {
    const result = await generateStructured({ apiKey: "k", apiBase: "http://x", model: "busy-model, good-model" }, z.object({ ok: z.boolean() }), "s", "p");
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(calls, ["busy-model", "busy-model", "good-model"]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
