// Regenerates src/lib/database.types.ts from the local Supabase database.
// The CLI runs from the OS temp folder: some CLI versions fail to parse the
// repo's supabase/config.toml for `gen types` even with --db-url.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const dbUrl = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:55422/postgres";
const out = execFileSync("supabase", ["gen", "types", "typescript", "--db-url", dbUrl, "--schema", "public"], {
  cwd: tmpdir(),
  encoding: "utf8",
  shell: process.platform === "win32",
  stdio: ["ignore", "pipe", "inherit"],
});
if (!out.includes("export type Database")) {
  console.error("Type generation returned no types:\n" + out.slice(0, 500));
  process.exit(1);
}
const target = fileURLToPath(new URL("../src/lib/database.types.ts", import.meta.url));
writeFileSync(target, out);
console.log(`Wrote ${out.split("\n").length} lines to src/lib/database.types.ts`);
