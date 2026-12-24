import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as prompts from "../src/prompts.ts";

// The demo's prompts are hand-copied from the full app, so fail when the two drift apart.
for (const [agent, system, version] of [
  ["job_analysis", prompts.ANALYSIS_SYSTEM, prompts.ANALYSIS_PROMPT_VERSION],
  ["job_matching", prompts.MATCHING_SYSTEM, prompts.MATCHING_PROMPT_VERSION],
  ["cover_letter", prompts.COVER_LETTER_SYSTEM, prompts.COVER_LETTER_PROMPT_VERSION],
]) {
  test(`${agent} prompt matches the full app`, () => {
    const source = readFileSync(new URL(`../../backend/app/agents/${agent}/prompt.py`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
    assert.equal(system, source.match(/SYSTEM_INSTRUCTION = """\\\n([\s\S]*?)"""/)?.[1]);
    assert.equal(version, source.match(/^PROMPT_VERSION = "(.+)"/m)?.[1]);
  });
}
