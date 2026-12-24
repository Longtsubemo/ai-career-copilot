import assert from "node:assert/strict";
import { test } from "node:test";
import { htmlToText } from "../src/jobs.ts";

test("decodes Greenhouse's entity-escaped HTML into plain text", () => {
  const escaped = "&lt;p&gt;About &amp;amp; us&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Go &amp;lt;3&lt;/li&gt;&lt;li&gt;SQL&lt;/li&gt;&lt;/ul&gt;";
  assert.equal(htmlToText(escaped), "About & us\n- Go <3\n- SQL");
});

test("strips tags and collapses blank lines", () => {
  assert.equal(htmlToText("<div><b>Hi</b></div>\n\n\n\n<p>there</p>"), "Hi\n\nthere");
});

// Escaped markup in a posting ends up as literal text; the page renders it with textContent, never innerHTML.
test("double-escaped markup becomes literal characters", () => {
  assert.equal(htmlToText("&amp;lt;script&amp;gt;"), "<script>");
});
