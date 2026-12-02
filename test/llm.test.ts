import { test } from "node:test";
import assert from "node:assert/strict";
import { mockLlm, draftSpec } from "../lib/llm";

const valid = { question: "Q?", resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://example.com", deadline: 1900000000 };

test("valid draft", async () => {
  const s = await draftSpec("some text", mockLlm(JSON.stringify(valid)));
  assert.deepEqual(s, valid);
});

test("prompt contains pasted text", async () => {
  let seen = "";
  await draftSpec("PASTED-XYZ", mockLlm((p) => ((seen = p), JSON.stringify(valid))));
  assert.ok(seen.includes("PASTED-XYZ"));
});

test("missing sourceUrl throws", async () => {
  const { sourceUrl, ...rest } = valid;
  await assert.rejects(draftSpec("t", mockLlm(JSON.stringify(rest))));
});

test("non-JSON throws", async () => {
  await assert.rejects(draftSpec("t", mockLlm("not json")));
});
