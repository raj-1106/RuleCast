import { test } from "node:test";
import assert from "node:assert/strict";
import { requireAdmin } from "../lib/admin";

const req = (auth?: string) => new Request("http://x/", { method: "POST", headers: auth === undefined ? {} : { authorization: auth } });
const TOKEN = "s3cret-token";

test("unset or blank token fails closed with 503", async () => {
  delete process.env.ADMIN_TOKEN;
  let r = requireAdmin(req(`Bearer ${TOKEN}`));
  assert.equal(r?.status, 503);
  assert.deepEqual(await r!.json(), { error: "admin token not configured" });
  process.env.ADMIN_TOKEN = "  ";
  r = requireAdmin(req("Bearer "));
  assert.equal(r?.status, 503);
});

test("missing, wrong, different-length and non-Bearer are 401", async () => {
  process.env.ADMIN_TOKEN = TOKEN;
  for (const h of [undefined, "Bearer wrong-token!", "Bearer x", `Basic ${TOKEN}`, TOKEN, `bearer ${TOKEN}`]) {
    const r = requireAdmin(req(h));
    assert.equal(r?.status, 401, String(h));
    assert.deepEqual(await r!.json(), { error: "admin only" });
  }
});

test("correct bearer token passes", () => {
  process.env.ADMIN_TOKEN = TOKEN;
  assert.equal(requireAdmin(req(`Bearer ${TOKEN}`)), null);
});
