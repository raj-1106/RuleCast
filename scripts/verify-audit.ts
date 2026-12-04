import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { auditFile, verifyChain } from "../lib/audit";
import { anchorsFile, checkAnchor, memosFromTx, memoText, readAnchors, type AnchorRecord } from "../lib/anchor";
import { DEVNET_RPC } from "../lib/constants";

type Fetch = (sig: string) => Promise<any>;

// The sidecar sits next to the audit file argument; with no argument, in DATA_DIR.
export const sidecarFor = (file?: string) => (file ? path.join(path.dirname(file), "audit-anchors.jsonl") : anchorsFile());

export const signerFromKey = (key?: string): string | undefined => {
  try {
    return key ? Keypair.fromSecretKey(bs58.decode(key)).publicKey.toBase58() : undefined;
  } catch {
    return undefined;
  }
};

const feePayer = (tx: any): string | undefined => {
  const msg = tx?.transaction?.message;
  return (msg?.staticAccountKeys ?? msg?.accountKeys)?.[0]?.toBase58();
};

export async function verifyAnchors(lines: string[], anchors: AnchorRecord[], fetchTx: Fetch, log = console.log, signer?: string): Promise<boolean> {
  let ok = true;
  if (anchors.length === 0) log("WARNING: --anchor found 0 anchors, nothing was checked against the chain");
  let when = "";
  for (const a of anchors) {
    let err = checkAnchor(lines, a);
    if (!err) {
      try {
        const tx = await fetchTx(a.signature);
        if (!tx) err = "transaction not found";
        else if (signer && feePayer(tx) !== signer) err = `memo tx signer is ${feePayer(tx)}, expected ${signer}`;
        else if (!memosFromTx(tx).includes(memoText(a.headHash))) err = "memo does not match head";
        else when = typeof tx.blockTime === "number" ? new Date(tx.blockTime * 1000).toISOString() : "blockTime unknown";
      } catch (e: any) {
        log(`ANCHOR UNVERIFIABLE ${a.signature}: ${String(e?.message ?? e).split("\n")[0]}`);
        ok = false;
        continue;
      }
    }
    log(err ? `ANCHOR MISMATCH ${a.signature}: ${err}` : `ANCHOR OK ${a.signature} (${a.entryCount} entries) ${when}`);
    if (err) ok = false;
  }
  return ok;
}

async function main() {
  const args = process.argv.slice(2);
  const anchor = args.includes("--anchor");
  const si = args.indexOf("--signer");
  const fileArg = args.find((a, i) => !a.startsWith("--") && (si < 0 || i !== si + 1));
  const file = fileArg ?? auditFile();
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  const r = verifyChain(lines);
  if (r.ok) {
    console.log(`OK ${lines.length} entries`);
  } else {
    console.log(`TAMPERED line ${r.line}: ${r.reason}`);
    process.exit(1);
  }
  if (anchor) {
    const conn = new Connection(process.env.RPC_URL || DEVNET_RPC, "confirmed");
    const fetchTx: Fetch = (sig) => conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    let anchors: AnchorRecord[];
    try {
      anchors = readAnchors(sidecarFor(fileArg));
    } catch (e: any) {
      console.log(`ANCHOR UNVERIFIABLE audit-anchors.jsonl: ${String(e?.message ?? e).split("\n")[0]}`);
      process.exit(1);
    }
    const key = process.env.DEVNET_SECRET_KEY;
    const signer = si >= 0 ? args[si + 1] : signerFromKey(key);
    if (!signer) console.log(si < 0 && key ? "signer not checked (DEVNET_SECRET_KEY invalid)" : "signer not checked");
    if (!(await verifyAnchors(lines, anchors, fetchTx, console.log, signer))) process.exit(1);
  }
}

if (require.main === module) main().catch((e) => { console.error(String(e?.message ?? e).split("\n")[0]); process.exit(1); });
