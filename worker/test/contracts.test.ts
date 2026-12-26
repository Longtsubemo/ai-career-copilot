import assert from "node:assert/strict";
import { test } from "node:test";
import { breakLetter } from "../src/contracts.ts";

test("sets off the greeting and sign-off of a one-line letter", () => {
  assert.equal(
    breakLetter("Dear Hiring Manager, I am applying. Thank you. Sincerely, Arjun Mehta"),
    "Dear Hiring Manager,\n\nI am applying. Thank you.\n\nSincerely,\nArjun Mehta",
  );
});

test("leaves a letter that already has breaks alone", () => {
  const letter = "Dear Hiring Manager,\n\nI am applying.\n\nSincerely,\nArjun Mehta";
  assert.equal(breakLetter(letter), letter);
});
