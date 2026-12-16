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
