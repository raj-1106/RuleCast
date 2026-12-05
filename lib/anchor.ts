import fs from "node:fs";
import path from "node:path";
import bs58 from "bs58";
import { Connection, Keypair, PublicKey, sendAndConfirmTransaction, Transaction, TransactionInstruction } from "@solana/web3.js";
import { DEVNET_RPC } from "./constants";
import { assertDevnet } from "./pmamm";
import { auditFile as defaultAuditFile, verifyChain } from "./audit";
import { dataDir } from "./store";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const memoText = (head: string) => `rulecast:audit:v1:${head}`;

export function memoIx(text: string, signer: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
    data: Buffer.from(text, "utf8"),
  });
}

export type AnchorRecord = { headHash: string; entryCount: number; marketId: number; signature: string; at: string };

export function anchorsFile(): string {
  return path.join(/*turbopackIgnore: true*/ dataDir(), "audit-anchors.jsonl");
}

export function readAnchors(file = anchorsFile()): AnchorRecord[] {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e: any) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  const out: AnchorRecord[] = [];
  for (const l of text.split("\n").filter(Boolean)) {
    try {
      const a = JSON.parse(l);
      if (typeof a?.headHash === "string" && typeof a.signature === "string" && Number.isInteger(a.entryCount)) out.push(a);
    } catch {}
  }
  return out;
}

async function sendMemo(memo: string): Promise<string> {
  const rpc = process.env.RPC_URL || DEVNET_RPC;
  assertDevnet(rpc);
  const key = process.env.DEVNET_SECRET_KEY;
  if (!key) throw new Error("DEVNET_SECRET_KEY not set");
  const kp = Keypair.fromSecretKey(bs58.decode(key));
  return sendAndConfirmTransaction(new Connection(rpc, "confirmed"), new Transaction().add(memoIx(memo, kp.publicKey)), [kp]);
}

// Off unless ANCHOR_AUDIT=1. Costs about 5000 lamports per resolve, paid by the server wallet.
export async function anchorAuditHead(o: {
  marketId: number;
  auditFile?: string;
  file?: string;
  send?: (memo: string) => Promise<string>;
  env?: NodeJS.ProcessEnv;
}): Promise<AnchorRecord | null> {
  if ((o.env ?? process.env).ANCHOR_AUDIT !== "1") return null;
  let lines: string[] = [];
  try {
    lines = fs.readFileSync(o.auditFile ?? defaultAuditFile(), "utf8").split("\n").filter(Boolean);
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }
  if (!lines.length) return null;
  const headHash: string = JSON.parse(lines[lines.length - 1]).entryHash;
  const file = o.file ?? anchorsFile();
  if (readAnchors(file).at(-1)?.headHash === headHash) return null;
  // Single-flight per head: a concurrent call for the same head sends nothing and returns null.
  const g = globalThis as { __anchorInflight?: Map<string, Promise<AnchorRecord>> };
  const inflight = (g.__anchorInflight ??= new Map());
  const key = `${file}|${headHash}`;
  if (inflight.has(key)) return null;
  const run = (async () => {
    const signature = await (o.send ?? sendMemo)(memoText(headHash));
    const rec: AnchorRecord = { headHash, entryCount: lines.length, marketId: o.marketId, signature, at: new Date().toISOString() };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(rec) + "\n");
    return rec;
  })();
  inflight.set(key, run);
  try {
    return await run;
  } finally {
    inflight.delete(key);
  }
}

export function memosFromTx(tx: any): string[] {
  const msg = tx?.transaction?.message;
  if (!msg) return [];
  const keys: PublicKey[] = msg.staticAccountKeys ?? msg.accountKeys;
  const ixs: any[] = msg.compiledInstructions ?? msg.instructions;
  return ixs
    .filter((ix) => keys[ix.programIdIndex].equals(MEMO_PROGRAM_ID))
    .map((ix) => Buffer.from(typeof ix.data === "string" ? bs58.decode(ix.data) : ix.data).toString("utf8"));
}

export function checkAnchor(auditLines: string[], a: AnchorRecord): string | null {
  if (!Number.isInteger(a.entryCount) || a.entryCount < 1 || auditLines.length < a.entryCount) return `audit has fewer than ${a.entryCount} entries`;
  const prefix = auditLines.slice(0, a.entryCount);
  const v = verifyChain(prefix);
  if (!v.ok) return `chain broken at line ${v.line}: ${v.reason}`;
  const head = JSON.parse(prefix[prefix.length - 1]).entryHash;
  return head === a.headHash ? null : `head at entry ${a.entryCount} is ${head}, anchored ${a.headHash}`;
}
