/**
 * Shared setup for the operations tests. They create and drop databases named
 * `ops_*` on OPS_DATABASE_URI, which must be a disposable server, and need
 * `psql` and `pg_dump` of the same major version as that server.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO = path.resolve(import.meta.dirname, "../..");
const PAYLOAD_BIN = path.join(REPO, "node_modules/payload/bin.js");

const databases: string[] = [];
const projects: string[] = [];
const processes: Run[] = [];

function server(): URL {
  const value = process.env.OPS_DATABASE_URI;
  if (!value) {
    throw new Error("Set OPS_DATABASE_URI to a disposable Postgres server.");
  }
  return new URL(value);
}

export function databaseUrl(name: string): string {
  const url = server();
  url.pathname = `/${name}`;
  return url.toString();
}

export function psql(url: string, sql: string): string {
  return execFileSync(
    "psql",
    ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", url, "-c", sql],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

export function admin(sql: string): string {
  return psql(server().toString(), sql);
}

export function createDatabase(template?: string): {
  name: string;
  url: string;
} {
  const name = `ops_${randomBytes(6).toString("hex")}`;
  admin(`CREATE DATABASE ${name}${template ? ` TEMPLATE ${template}` : ""}`);
  databases.push(name);
  return { name, url: databaseUrl(name) };
}

/** `pg_dump` output without the per-run token newer releases add. */
export function dump(url: string, ...args: string[]): string {
  return execFileSync("pg_dump", [...args, "-d", url], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .filter((line) => !/^\\(un)?restrict /.test(line))
    .join("\n");
}

/** A private copy of the application, so tests can add or remove migrations. */
export function createProject(
  options: {
    add?: Record<string, string>;
    remove?: (file: string) => boolean;
  } = {},
): string {
  const root = mkdtempSync(path.join(tmpdir(), "cms-ops-"));
  projects.push(root);
  for (const entry of ["src", "package.json", "tsconfig.json"]) {
    cpSync(path.join(REPO, entry), path.join(root, entry), {
      recursive: true,
      filter: (source) => !options.remove?.(path.basename(source)),
    });
  }
  symlinkSync(
    path.join(REPO, "node_modules"),
    path.join(root, "node_modules"),
    "dir",
  );
  for (const [name, source] of Object.entries(options.add ?? {})) {
    writeFileSync(path.join(root, "src/migrations", `${name}.ts`), source);
  }
  return root;
}

export type Run = {
  done: Promise<{ code: number | null; output: string }>;
  output: () => string;
  waitFor: (text: string) => Promise<void>;
  kill: () => void;
};

/** Starts a Payload command in its own process group. */
export function start(
  project: string,
  url: string,
  command: string[],
  env: Record<string, string> = {},
): Run {
  const child = spawn(process.execPath, [PAYLOAD_BIN, ...command], {
    cwd: project,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: "production",
      NODE_OPTIONS: "--no-deprecation",
      DATABASE_URI: url,
      PAYLOAD_SECRET: "operations-test-secret-not-used-anywhere",
      CMS_PUBLIC_URL: "http://localhost:3000",
      CMS_INSTANCE_ID: "local",
      ...env,
    },
  });
  let output = "";
  let exited = false;
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  child.stderr.on("data", (chunk) => (output += String(chunk)));
  const done = new Promise<{ code: number | null; output: string }>(
    (resolve) => {
      child.on("close", (code) => {
        exited = true;
        resolve({ code, output });
      });
    },
  );
  const run: Run = {
    done,
    output: () => output,
    waitFor: async (text) => {
      const deadline = Date.now() + 120_000;
      while (!output.includes(text)) {
        if (exited || Date.now() > deadline) {
          throw new Error(`never printed ${text}:\n${output}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
    kill: () => {
      if (!exited && child.pid) process.kill(-child.pid, "SIGKILL");
    },
  };
  processes.push(run);
  return run;
}

export const migrate = (project: string, url: string, ...words: string[]) =>
  start(project, url, ["run", "src/ops/migrate.ts", ...words]);

export async function cleanUp(): Promise<void> {
  for (const run of processes.splice(0)) {
    run.kill();
    await run.done;
  }
  for (const name of databases.splice(0)) {
    admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  }
  for (const project of projects.splice(0)) {
    rmSync(project, { recursive: true, force: true });
  }
}
