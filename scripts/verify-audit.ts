import fs from "node:fs";
import { auditFile, verifyChain } from "../lib/audit";

const file = process.argv[2] ?? auditFile();
const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
const r = verifyChain(lines);
if (r.ok) {
  console.log(`OK ${lines.length} entries`);
} else {
  console.log(`TAMPERED line ${r.line}: ${r.reason}`);
  process.exit(1);
}
