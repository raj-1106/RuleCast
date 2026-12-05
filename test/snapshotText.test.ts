import { test } from "node:test";
import assert from "node:assert/strict";
import { snapshotText, norm, findQuote } from "../lib/snapshotText";
import { snapshotText as legacy } from "../lib/resolver";

const fixtures: [string, Buffer][] = [
  ["html", Buffer.from('<html><head><style>p{}</style><script>var a="<b>";</script></head><body><!-- c --><p class="x>y">Hello   <b>world</b></p></body></html>')],
  ["bom", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("  BOM text  ")])],
  ["invalid utf8", Buffer.from([0x61, 0xff, 0xfe, 0x62, 0xc3, 0x28, 0xe2, 0x82, 0x63, 0xf0, 0x9f])],
  ["entities", Buffer.from("a&nbsp;b &lt;i&gt; &quot;q&quot; &#39;s&#39; &amp;amp; &amp;lt;")],
  ["json", Buffer.from('{"bitcoin":{"usd":65000.5},"note":"café"}')],
  ["nfc", Buffer.from("café < 3 <3")],
  ["unterminated", Buffer.from("text <script>never closed")],
  ["empty", Buffer.alloc(0)],
];

for (const [name, buf] of fixtures) {
  test(`snapshotText matches resolver: ${name}`, () => {
    assert.equal(snapshotText(new Uint8Array(buf)), legacy(buf));
  });
}

test("norm collapses whitespace and normalizes NFC", () => {
  assert.equal(norm("  a \n\t b  café "), "a b café");
});

test("findQuote hits and misses", () => {
  const t = norm("The price is  now 65,000 dollars");
  const h = findQuote(t, " now \n 65,000 ");
  assert.ok(h);
  assert.equal(t.slice(h.start, h.end), "now 65,000");
  assert.equal(findQuote(t, "absent"), null);
  assert.equal(findQuote(t, "   "), null);
  assert.equal(findQuote(t, ""), null);
});

test("store.getSnapshot returns saved bytes, null when missing, throws on bad hash", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "perps-snap-"));
  const store = await import("../lib/store");
  assert.equal(store.getSnapshot("c".repeat(64)), null);
  const h = store.saveSnapshot(Buffer.from("hello"));
  assert.equal(store.getSnapshot(h)?.toString(), "hello");
  assert.throws(() => store.getSnapshot("../etc/passwd"), /invalid hash/);
});
