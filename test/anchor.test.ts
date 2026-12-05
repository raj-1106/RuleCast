import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import { anchorAuditHead, checkAnchor, memoIx, memosFromTx, memoText, MEMO_PROGRAM_ID, readAnchors } from "../lib/anchor";
import { appendAudit } from "../lib/audit";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "anchor-"));
const entry = (n: number) => ({
  kind: "verdict" as const, marketId: n, specHash: "s", sourceUrl: "u", snapshotHash: "h", fetchedAt: "t", model: "m", promptHash: "p",
  rawOutput: "r", verdict: "YES" as const, txSig: null,
});
function setup(n = 2) {
  const dir = tmp();
  const auditFile = path.join(dir, "audit.jsonl");
  const file = path.join(dir, "anchors.jsonl");
  let head = "";
  for (let i = 1; i <= n; i++) head = appendAudit(entry(i), auditFile).entryHash;
  return { auditFile, file, head };
}
const on = { ANCHOR_AUDIT: "1" } as unknown as NodeJS.ProcessEnv;

test("flag off: null and send never called", async () => {
  const { auditFile, file } = setup();
  let called = 0;
  const r = await anchorAuditHead({ marketId: 1, auditFile, file, env: {} as NodeJS.ProcessEnv, send: async () => (called++, "sig") });
  assert.equal(r, null);
  assert.equal(called, 0);
  assert.equal(fs.existsSync(file), false);
});

test("flag on: sends memo of head, writes one sidecar line, audit untouched; same head sends once", async () => {
  const { auditFile, file, head } = setup(3);
  const before = fs.readFileSync(auditFile);
  const memos: string[] = [];
  const send = async (m: string) => (memos.push(m), "SIG1");
  const r = await anchorAuditHead({ marketId: 7, auditFile, file, env: on, send });
  assert.deepEqual(memos, [memoText(head)]);
  assert.equal(r?.headHash, head);
  assert.equal(r?.entryCount, 3);
  assert.equal(r?.marketId, 7);
  assert.equal(r?.signature, "SIG1");
  assert.equal(fs.readFileSync(file, "utf8").split("\n").filter(Boolean).length, 1);
  assert.deepEqual(readAnchors(file), [r]);
  assert.equal(await anchorAuditHead({ marketId: 7, auditFile, file, env: on, send }), null);
  assert.equal(memos.length, 1);
  assert.ok(before.equals(fs.readFileSync(auditFile)));
});

test("empty audit: null", async () => {
  const dir = tmp();
  const r = await anchorAuditHead({ marketId: 1, auditFile: path.join(dir, "a"), file: path.join(dir, "b"), env: on, send: async () => "x" });
  assert.equal(r, null);
});

test("send rejection is swallowed by route pattern and writes nothing", async () => {
  const { auditFile, file } = setup();
  const p = anchorAuditHead({ marketId: 1, auditFile, file, env: on, send: async () => { throw new Error("rpc down"); } });
  await assert.rejects(p, /rpc down/);
  await anchorAuditHead({ marketId: 1, auditFile, file, env: on, send: async () => { throw new Error("rpc down"); } }).catch(() => {});
  assert.deepEqual(readAnchors(file), []);
});

test("readAnchors missing file is empty", () => {
  assert.deepEqual(readAnchors(path.join(tmp(), "none.jsonl")), []);
});

test("memoIx shape", () => {
  const signer = PublicKey.unique();
  const ix = memoIx("hello", signer);
  assert.ok(ix.programId.equals(MEMO_PROGRAM_ID));
  assert.equal(ix.keys.length, 1);
  assert.ok(ix.keys[0].pubkey.equals(signer));
  assert.equal(ix.keys[0].isSigner, true);
  assert.equal(ix.keys[0].isWritable, false);
  assert.equal(ix.data.toString("utf8"), "hello");
});

test("memosFromTx: legacy (base58 data) and versioned (bytes)", () => {
  const payer = PublicKey.unique();
  const other = PublicKey.unique();
  const legacy: any = {
    transaction: { message: { accountKeys: [payer, other, MEMO_PROGRAM_ID], instructions: [
      { programIdIndex: 1, data: bs58.encode(Buffer.from("nope")) },
      { programIdIndex: 2, data: bs58.encode(Buffer.from("legacy-memo")) },
    ] } },
  };
  assert.deepEqual(memosFromTx(legacy), ["legacy-memo"]);
  const versioned: any = {
    transaction: { message: { staticAccountKeys: [payer, MEMO_PROGRAM_ID], compiledInstructions: [
      { programIdIndex: 1, accountKeyIndexes: [0], data: Uint8Array.from(Buffer.from("v0-memo")) },
    ] } },
  };
  assert.deepEqual(memosFromTx(versioned), ["v0-memo"]);
  assert.deepEqual(memosFromTx(null), []);
});

test("checkAnchor ok, and detects tampering / count mismatch", () => {
  const { auditFile, head } = setup(3);
  const lines = fs.readFileSync(auditFile, "utf8").split("\n").filter(Boolean);
  const a = { headHash: head, entryCount: 3, marketId: 1, signature: "s", at: "t" };
  assert.equal(checkAnchor(lines, a), null);
  // later entries after the anchor do not invalidate it
  assert.equal(checkAnchor(lines, { ...a, headHash: JSON.parse(lines[1]).entryHash, entryCount: 2 }), null);
  const tampered = [...lines];
  tampered[1] = tampered[1].replace('"rawOutput":"r"', '"rawOutput":"EDITED"');
  assert.notEqual(tampered[1], lines[1]);
  assert.ok(checkAnchor(tampered, a));
  assert.ok(checkAnchor(lines, { ...a, headHash: "0".repeat(64) }));
  assert.ok(checkAnchor(lines.slice(0, 2), a));
});

test("verifyAnchors: OK, memo mismatch, missing tx", async () => {
  const { verifyAnchors } = await import("../scripts/verify-audit");
  const { auditFile, head } = setup(2);
  const lines = fs.readFileSync(auditFile, "utf8").split("\n").filter(Boolean);
  const a = { headHash: head, entryCount: 2, marketId: 1, signature: "s", at: "t" };
  const txWith = (m: string): any => ({ transaction: { message: { staticAccountKeys: [PublicKey.unique(), MEMO_PROGRAM_ID], compiledInstructions: [{ programIdIndex: 1, data: Buffer.from(m) }] } } });
  const out: string[] = [];
  assert.equal(await verifyAnchors(lines, [a], async () => txWith(memoText(head)), (s) => out.push(s)), true);
  assert.equal(await verifyAnchors(lines, [a], async () => txWith("other"), (s) => out.push(s)), false);
  assert.equal(await verifyAnchors(lines, [a], async () => null, (s) => out.push(s)), false);
  assert.match(out[0], /ANCHOR OK/);
  assert.match(out[1], /MISMATCH/);
});

test("verifyAnchors: signer check and blockTime in OK line", async () => {
  const { verifyAnchors } = await import("../scripts/verify-audit");
  const { auditFile, head } = setup(2);
  const lines = fs.readFileSync(auditFile, "utf8").split("\n").filter(Boolean);
  const a = { headHash: head, entryCount: 2, marketId: 1, signature: "s", at: "t" };
  const server = PublicKey.unique();
  const tx = (payer: PublicKey): any => ({ blockTime: 1_800_000_000, transaction: { message: { staticAccountKeys: [payer, MEMO_PROGRAM_ID], compiledInstructions: [{ programIdIndex: 1, data: Buffer.from(memoText(head)) }] } } });
  const out: string[] = [];
  assert.equal(await verifyAnchors(lines, [a], async () => tx(server), (s) => out.push(s), server.toBase58()), true);
  assert.match(out[0], /ANCHOR OK/);
  assert.ok(out[0].includes("2027-01-15T08:00:00.000Z"), out[0]);
  out.length = 0;
  assert.equal(await verifyAnchors(lines, [a], async () => tx(PublicKey.unique()), (s) => out.push(s), server.toBase58()), false);
  assert.match(out[0], /ANCHOR MISMATCH.*signer/);
  out.length = 0;
  assert.equal(await verifyAnchors(lines, [a], async () => tx(PublicKey.unique()), (s) => out.push(s)), true);
  assert.match(out[0], /ANCHOR OK/);
});

test("verifyAnchors: WARNING when there are no anchors", async () => {
  const { verifyAnchors } = await import("../scripts/verify-audit");
  const out: string[] = [];
  assert.equal(await verifyAnchors([], [], async () => null, (s) => out.push(s)), true);
  assert.ok(out.some((l) => /^WARNING.*0 anchors/.test(l)), out.join("|"));
});

test("readAnchors skips corrupt lines", () => {
  const file = path.join(tmp(), "a.jsonl");
  const good = { headHash: "h", entryCount: 1, marketId: 1, signature: "s", at: "t" };
  fs.writeFileSync(file, `${JSON.stringify(good)}\n{broken\n\n${JSON.stringify(good)}\n`);
  assert.deepEqual(readAnchors(file), [good, good]);
});

test("anchors route: empty without sidecar, shows existing anchors even with the flag off", async () => {
  const { GET } = await import("../app/api/audit/anchors/route");
  const prevDir = process.env.DATA_DIR;
  const prevFlag = process.env.ANCHOR_AUDIT;
  process.env.DATA_DIR = tmp();
  delete process.env.ANCHOR_AUDIT;
  try {
    assert.deepEqual(await (await GET()).json(), { anchors: [] });
    const good = { headHash: "h", entryCount: 1, marketId: 1, signature: "s", at: "t" };
    fs.writeFileSync(path.join(process.env.DATA_DIR, "audit-anchors.jsonl"), "garbage\n" + JSON.stringify(good) + "\n");
    assert.deepEqual(await (await GET()).json(), { anchors: [good] });
  } finally {
    if (prevDir === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = prevDir;
    if (prevFlag !== undefined) process.env.ANCHOR_AUDIT = prevFlag;
  }
});

test("verifyAnchors: fetchTx errors are UNVERIFIABLE, not thrown", async () => {
  const { verifyAnchors } = await import("../scripts/verify-audit");
  const { auditFile, head } = setup(2);
  const lines = fs.readFileSync(auditFile, "utf8").split("\n").filter(Boolean);
  const a = { headHash: head, entryCount: 2, marketId: 1, signature: "SIGX", at: "t" };
  const out: string[] = [];
  assert.equal(await verifyAnchors(lines, [a], async () => { throw new Error("rpc down"); }, (s) => out.push(s)), false);
  assert.deepEqual(out, ["ANCHOR UNVERIFIABLE SIGX: rpc down"]);
});

test("sidecarFor: next to the audit file argument, else DATA_DIR", async () => {
  const { sidecarFor } = await import("../scripts/verify-audit");
  assert.equal(sidecarFor(path.join("some", "dir", "audit.jsonl")), path.join("some", "dir", "audit-anchors.jsonl"));
  assert.equal(sidecarFor(undefined), path.join(process.env.DATA_DIR ?? "data", "audit-anchors.jsonl"));
});

test("signerFromKey returns undefined for a garbage or missing key, the pubkey for a valid one", async () => {
  const { signerFromKey } = await import("../scripts/verify-audit");
  const { Keypair } = await import("@solana/web3.js");
  const bs58 = (await import("bs58")).default;
  assert.equal(signerFromKey("not-a-key!!"), undefined);
  assert.equal(signerFromKey(undefined), undefined);
  const kp = Keypair.generate();
  assert.equal(signerFromKey(bs58.encode(kp.secretKey)), kp.publicKey.toBase58());
});

test("concurrent calls with the same head send once", async () => {
  const { auditFile, file } = setup(2);
  let sends = 0;
  const send = async () => (sends++, await new Promise((r) => setTimeout(r, 20)), "SIGC");
  const [a, b] = await Promise.all([
    anchorAuditHead({ marketId: 1, auditFile, file, env: on, send }),
    anchorAuditHead({ marketId: 2, auditFile, file, env: on, send }),
  ]);
  assert.equal(sends, 1);
  assert.equal(readAnchors(file).length, 1);
  assert.equal([a, b].filter(Boolean).length, 1);
});
