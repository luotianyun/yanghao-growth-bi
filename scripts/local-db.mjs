import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";

// Use the same migration bind name, database name, and local state as Vite.
await mkdir(".wrangler", { recursive: true });
const config = ".wrangler/local-d1.json";
await writeFile(config, JSON.stringify({
  name: "sites-project",
  d1_databases: [{
    binding: "DB",
    database_name: "site-creator-d1",
    database_id: "00000000-0000-4000-8000-000000000000",
    migrations_dir: "../drizzle",
  }],
}));
const result = spawnSync(process.execPath, [
  "node_modules/wrangler/bin/wrangler.js", "d1", "migrations", "apply", "DB",
  "--local", "--persist-to", ".wrangler/state", "--config", config,
], { stdio: "inherit" });
process.exitCode = result.status ?? 1;
