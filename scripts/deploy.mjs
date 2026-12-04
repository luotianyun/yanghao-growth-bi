import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const wrangler = resolve("node_modules/wrangler/bin/wrangler.js");
const mode = process.argv[2];
const planOnly = process.argv.includes("--plan");
const autoLogin = process.argv.includes("--login");

function run(args, { capture = false, input, extraEnv = {} } = {}) {
  const result = spawnSync(process.execPath, [wrangler, ...args], {
    encoding: "utf8",
    stdio: [input !== undefined ? "pipe" : "inherit", capture ? "pipe" : "inherit", "inherit"],
    input,
    env: { ...process.env, ...extraEnv },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Wrangler failed: ${args.slice(0, 2).join(" ")}`);
  return result.stdout?.trim();
}

async function jsonFile(file) {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

async function writeConfig(file, value) {
  await writeFile(file, JSON.stringify(value, null, 2) + "\n");
  return resolve(file);
}

async function selectAccount() {
  const configured = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (configured && !/^[a-f0-9]{32}$/i.test(configured)) throw new Error("CLOUDFLARE_ACCOUNT_ID must contain 32 hexadecimal characters.");
  let identity;
  try {
    identity = JSON.parse(run(["whoami", "--json"], { capture: true }));
  } catch (error) {
    if (!autoLogin && !process.stdin.isTTY) throw error;
    run(["login"]);
    identity = JSON.parse(run(["whoami", "--json"], { capture: true }));
  }
  const accounts = identity.accounts ?? [];
  if (configured && (accounts.length === 0 || accounts.some(({ id }) => id === configured))) return configured;
  if (!configured && accounts.length === 1) return accounts[0].id;
  throw new Error("Set CLOUDFLARE_ACCOUNT_ID to the Cloudflare account you want to use.");
}

function sitesOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".chatgpt.site") ||
      url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Provide the new Sites HTTPS origin (https://…chatgpt.site).");
  }
  return url.origin;
}

async function deploySchedule({ name, account, origin, secretName, secret, directory }) {
  const endpoint = `${origin}/api/refresh`;
  const common = {
    account_id: account,
    compatibility_date: "2026-09-24",
    workers_dev: false,
    preview_urls: false,
    vars: { DASHBOARD_REFRESH_URL: endpoint },
    observability: { enabled: true },
  };
  const relayName = `${name}-relay`;
  const relay = await writeConfig(`${directory}/relay.json`, {
    ...common,
    name: relayName,
    main: "../../scheduler/relay/index.ts",
    placement: { region: "aws:us-west-1" },
  });
  const scheduler = await writeConfig(`${directory}/scheduler.json`, {
    ...common,
    name: `${name}-cron`,
    main: "../../scheduler/src/index.ts",
    services: [{ binding: "REGIONAL_RELAY", service: relayName }],
    triggers: { crons: ["0 0,4,8 * * *"] },
  });
  run(["deploy", "--config", relay]);
  run(["secret", "put", secretName, "--config", relay], { input: secret + "\n" });
  run(["deploy", "--config", scheduler]);
}

async function verifyDashboard(origin, headers, expectPassword = false) {
  const endpoint = `${origin}/api/dashboard`;
  if (expectPassword) {
    const anonymous = await fetch(endpoint, { redirect: "error", signal: AbortSignal.timeout(20000) });
    if (anonymous.status !== 401) throw new Error("The standalone dashboard did not require a password.");
  }
  const response = await fetch(endpoint, { headers, redirect: "error", signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Dashboard access verification failed (HTTP ${response.status}).`);
  const body = await response.json();
  if (!Array.isArray(body.rows)) throw new Error("Dashboard data is unavailable. Check the Sites or D1 deployment.");
}

async function accessTokenFromStdin() {
  if (process.stdin.isTTY) return "";
  let value = "";
  for await (const chunk of process.stdin) {
    value += chunk;
    if (value.length > 4096) throw new Error("Unexpected Sites token input.");
  }
  return value.trim();
}

async function deployDashboard(name, account, directory) {
  const password = process.env.DASHBOARD_PASSWORD || randomBytes(24).toString("base64url");
  if (!/^[A-Za-z0-9_-]{24,128}$/.test(password)) {
    throw new Error("DASHBOARD_PASSWORD must be 24–128 characters using letters, digits, underscores or hyphens.");
  }
  const build = spawnSync(process.execPath, ["node_modules/vinext/dist/cli.js", "build"], { stdio: "inherit" });
  if (build.status !== 0) throw new Error("Dashboard build failed.");
  const databaseName = `${name}-db`;
  const cloudEnv = { CLOUDFLARE_ACCOUNT_ID: account };
  let databases = JSON.parse(run(["d1", "list", "--json"], { capture: true, extraEnv: cloudEnv }));
  if (!databases.some(({ name }) => name === databaseName)) {
    run(["d1", "create", databaseName], { extraEnv: cloudEnv });
    databases = JSON.parse(run(["d1", "list", "--json"], { capture: true, extraEnv: cloudEnv }));
  }
  const database = databases.find(({ name }) => name === databaseName);
  if (!database?.uuid) throw new Error("Cloudflare did not return the new D1 database ID. Rerun the same command to resume.");
  const config = resolve("dist/server/wrangler.json");
  const buildConfig = await jsonFile(config);
  await writeConfig(config, {
    ...buildConfig,
    account_id: account,
    name,
    workers_dev: true,
    preview_urls: false,
    vars: { ...buildConfig.vars, DASHBOARD_AUTH_MODE: "password" },
    assets: { ...buildConfig.assets, run_worker_first: true },
    d1_databases: [{
      binding: "DB",
      database_name: databaseName,
      database_id: database.uuid,
      migrations_dir: "../../drizzle",
    }],
  });
  run(["d1", "migrations", "apply", "DB", "--remote", "--config", config]);
  const deployment = run(["deploy", "--config", config], { capture: true });
  console.log(deployment);
  const origin = deployment.match(/https:\/\/[a-z0-9.-]+\.workers\.dev\b/i)?.[0];
  if (!origin) throw new Error("Cloudflare did not return a workers.dev URL. Enable workers.dev for the account and rerun.");
  run(["secret", "put", "DASHBOARD_PASSWORD", "--config", config], { input: password + "\n" });
  const authorization = "Basic " + Buffer.from(`admin:${password}`).toString("base64");
  await verifyDashboard(origin, { Authorization: authorization }, true);
  await writeConfig(`${directory}/site.json`, { origin });
  console.log(`Dashboard: ${origin}/overview\nLogin: admin`);
  if (!process.env.DASHBOARD_PASSWORD) console.log(`Generated dashboard password (save this privately): ${password}`);
  await deploySchedule({ name, account, origin, directory, secretName: "DASHBOARD_PASSWORD", secret: password });
}

async function main() {
  if (!["cloudflare", "scheduler"].includes(mode)) throw new Error("Choose cloudflare or scheduler.");
  const origin = mode === "scheduler" ? sitesOrigin(process.argv[3]) : null;
  if (planOnly) {
    console.log(JSON.stringify({ mode, site: origin, d1: mode === "cloudflare", privateAccess: true, region: "aws:us-west-1", cron: "0 0,4,8 * * *" }, null, 2));
    return;
  }
  const token = mode === "scheduler" ? process.env.SITE_ACCESS_TOKEN || await accessTokenFromStdin() : null;
  if (mode === "scheduler" && !token) throw new Error("Provide the new Sites access token through stdin or SITE_ACCESS_TOKEN.");
  if (origin) await verifyDashboard(origin, { "OAI-Sites-Authorization": `Bearer ${token}` });
  const account = await selectAccount();
  const directory = `.deploy/${mode}`;
  await mkdir(directory, { recursive: true });
  const stateFile = `${directory}/state.json`;
  let state = await jsonFile(stateFile);
  if (state && (state.account !== account || state.origin !== origin)) {
    throw new Error("This checkout is tied to another deployment. Use a fresh checkout for a different Site or Cloudflare account.");
  }
  if (!state) {
    state = { name: `growth-bi-${randomBytes(6).toString("hex")}`, account, origin };
    await writeConfig(stateFile, state);
  }
  if (mode === "cloudflare") await deployDashboard(state.name, account, directory);
  else await deploySchedule({ name: state.name, account, origin, directory, secretName: "SITE_ACCESS_TOKEN", secret: token });
  console.log("Cloud schedule deployed. Daily refresh: 08:00, 12:00 and 16:00 Asia/Shanghai.");
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
