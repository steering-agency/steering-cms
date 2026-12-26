import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addHarness,
  cleanUp,
  createDatabase,
  createProject,
  harnessResult,
  migrate,
  psql,
  script,
  serve,
  start,
  waitUntil,
} from "./helpers";

const password = () => randomBytes(18).toString("base64url");

const NOT_RATE_LIMITED = { RATE_LIMIT_AUTH_PER_MINUTE: "0" };

describe("first administrator", () => {
  let project: string;
  let template: string;

  beforeAll(async () => {
    project = addHarness(createProject());
    const database = createDatabase();
    const result = await migrate(project, database.url).done;
    expect(result.code, result.output).toBe(0);
    template = database.name;
  });

  afterAll(cleanUp);

  const fresh = () => createDatabase(template).url;

  const admin = (
    url: string,
    mode: string,
    email: string,
    input = "",
    env: Record<string, string> = {},
  ) =>
    script(project, url, "ops/bootstrap-admin", [mode, email], input, env).done;

  const users = (url: string) =>
    psql(
      url,
      "SELECT email || ' ' || role || ' ' || active FROM users ORDER BY id",
    );

  const createUser = (
    url: string,
    email: string,
    role: string,
    env: Record<string, string>,
  ) =>
    start(
      project,
      url,
      [
        "run",
        "src/ops-harness.ts",
        `user=${email}`,
        `role=${role}`,
        `password=${password()}`,
      ],
      env,
    ).done;

  /** A user added the way development and tests add one. */
  const addUser = async (url: string, email: string, role: string) => {
    const run = await createUser(url, email, role, { NODE_ENV: "test" });
    expect(run.code, run.output).toBe(0);
    return harnessResult<{ userId: number }>(run.output).userId;
  };

  const login = async (base: string, email: string, secret: string) => {
    const response = await fetch(`${base}/api/users/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: secret }),
    });
    const body = (await response.json()) as { token?: string };
    return { status: response.status, token: body.token };
  };

  const signedInAs = async (base: string, token: string) => {
    const response = await fetch(`${base}/api/users/me`, {
      headers: { Authorization: `JWT ${token}` },
    });
    const body = (await response.json()) as { user?: { email?: string } };
    return body.user?.email ?? null;
  };

  it("creates one super-admin, and running again changes nothing", async () => {
    const url = fresh();
    const first = await admin(
      url,
      "bootstrap",
      "Owner@Example.com",
      `${password()}\n`,
    );
    expect(first.code, first.output).toBe(0);
    expect(first.output).toContain("Created the super-admin.");
    expect(users(url)).toBe("owner@example.com super-admin true");

    const stored = () => psql(url, "SELECT hash, updated_at FROM users");
    const before = stored();
    const again = await admin(url, "bootstrap", "owner@example.com");
    expect(again.code, again.output).toBe(0);
    expect(again.output).toContain("Nothing to change");
    expect(stored()).toBe(before);
  });

  it("refuses bootstrap once other users exist, and never promotes one", async () => {
    const url = fresh();
    await addUser(url, "editor@example.com", "site-editor");
    // The first user is always super-admin, so demote it: no super-admin is
    // left, and `recover` must still not promote this editor.
    psql(url, "UPDATE users SET role = 'site-editor'");
    const hash = () => psql(url, "SELECT hash FROM users ORDER BY id LIMIT 1");
    const before = hash();

    for (const [mode, email] of [
      ["bootstrap", "owner@example.com"],
      ["bootstrap", "editor@example.com"],
      ["recover", "editor@example.com"],
    ] as const) {
      const result = await admin(url, mode, email, `${password()}\n`);
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain("Refused");
    }
    expect(users(url)).toBe("editor@example.com site-editor true");
    expect(hash()).toBe(before);
  });

  it("makes one administrator when two bootstraps start together", async () => {
    const url = fresh();
    const results = await Promise.all(
      ["first@example.com", "second@example.com"].map((email) =>
        admin(url, "bootstrap", email, `${password()}\n`),
      ),
    );
    const output = results.map((result) => result.output).join("\n");
    expect(results.map((result) => result.code).sort(), output).toEqual([0, 1]);
    expect(psql(url, "SELECT count(*) FROM users")).toBe("1");
    expect(psql(url, "SELECT role FROM users")).toBe("super-admin");
  });

  it("keeps the password out of the output and the process list", async () => {
    const url = fresh();
    const secret = password();
    const run = start(
      project,
      url,
      ["run", "src/ops/bootstrap-admin.ts", "bootstrap", "owner@example.com"],
      {},
      true,
    );
    // It is waiting for the password now, or about to.
    const visible = () =>
      readdirSync("/proc")
        .filter((entry) => /^\d+$/.test(entry))
        .flatMap((pid) => {
          try {
            return [
              readFileSync(`/proc/${pid}/cmdline`, "utf8"),
              readFileSync(`/proc/${pid}/environ`, "utf8"),
            ];
          } catch {
            return [];
          }
        });
    await waitUntil(
      () => visible().some((text) => text.includes("bootstrap-admin")),
      "the process",
    );
    run.input(`${secret}\n`);
    let seen = "";
    let exited = false;
    void run.done.then(() => (exited = true));
    await waitUntil(() => {
      seen += visible().join("\n");
      return exited;
    }, "the script to finish");
    const result = await run.done;

    expect(result.code, result.output).toBe(0);
    expect(result.output).not.toContain(secret);
    expect(seen).toContain("bootstrap-admin");
    expect(seen).not.toContain(secret);
  });

  it("refuses a short password, bad arguments and an unmigrated database", async () => {
    const url = fresh();
    const short = await admin(url, "bootstrap", "owner@example.com", "short\n");
    expect(short.code, short.output).toBe(1);
    expect(short.output).toContain("at least 14 characters");
    expect(short.output).not.toContain("short\n");

    const usage = await script(project, url, "ops/bootstrap-admin", [
      "bootstrap",
    ]).done;
    expect(usage.code, usage.output).toBe(1);
    expect(usage.output).toContain("Usage:");

    const invalid = await admin(
      url,
      "bootstrap",
      "not-an-address",
      `${password()}\n`,
    );
    expect(invalid.code, invalid.output).toBe(1);
    expect(psql(url, "SELECT count(*) FROM users")).toBe("0");

    const empty = createDatabase().url;
    const unmigrated = await admin(
      empty,
      "bootstrap",
      "owner@example.com",
      `${password()}\n`,
    );
    expect(unmigrated.code, unmigrated.output).toBe(1);
    expect(unmigrated.output).toContain("pnpm migrate");
  });

  it("recovers a locked, disabled super-admin and ends the old sessions", async () => {
    const url = fresh();
    const email = "owner@example.com";
    const [oldSecret, newSecret] = [password(), password()];
    const created = await admin(url, "bootstrap", email, `${oldSecret}\n`);
    expect(created.code, created.output).toBe(0);

    const server = await serve(project, url, NOT_RATE_LIMITED);
    const session = await login(server.base, email, oldSecret);
    expect(await signedInAs(server.base, session.token!)).toBe(email);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await login(server.base, email, "not-the-password-1");
    }
    expect((await login(server.base, email, oldSecret)).status).not.toBe(200);
    psql(url, "UPDATE users SET active = false");

    const recovered = await admin(url, "recover", email, `${newSecret}\n`);
    expect(recovered.code, recovered.output).toBe(0);
    expect(recovered.output).not.toContain(newSecret);
    expect(users(url)).toBe(`${email} super-admin true`);
    expect(
      psql(url, "SELECT login_attempts, lock_until IS NULL FROM users"),
    ).toBe("0|t");

    expect(await signedInAs(server.base, session.token!)).toBeNull();
    expect((await login(server.base, email, oldSecret)).status).toBe(401);
    expect((await login(server.base, email, newSecret)).status).toBe(200);
    server.kill();
  });

  it("recovers with a new super-admin only when none is active", async () => {
    const url = fresh();
    await addUser(url, "boss@example.com", "super-admin");
    await addUser(url, "editor@example.com", "site-editor");

    const refused = await admin(
      url,
      "recover",
      "new@example.com",
      `${password()}\n`,
    );
    expect(refused.code, refused.output).toBe(1);
    expect(psql(url, "SELECT count(*) FROM users")).toBe("2");

    psql(url, "UPDATE users SET active = false WHERE role = 'super-admin'");
    const created = await admin(
      url,
      "recover",
      "new@example.com",
      `${password()}\n`,
    );
    expect(created.code, created.output).toBe(0);
    expect(users(url)).toBe(
      [
        "boss@example.com super-admin false",
        "editor@example.com site-editor true",
        "new@example.com super-admin true",
      ].join("\n"),
    );
  });

  const signUp = (base: string, path: string, body: object) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("refuses to create the first administrator over the web in production", async () => {
    const url = fresh();
    const server = await serve(project, url, NOT_RATE_LIMITED);
    const data = {
      email: "visitor@example.com",
      password: password(),
      role: "super-admin",
    };

    // The route behind both the admin form and the REST API.
    const first = await signUp(server.base, "/api/users/first-register", data);
    expect(first.status).toBe(403);
    expect(await first.text()).toContain("created from the server");
    // Nothing a request can carry stands in for the script's marker.
    const forged = await signUp(
      server.base,
      "/api/users/first-register?context[adminScript]=true",
      { ...data, context: { adminScript: true }, adminScript: true },
    );
    expect(forged.status).toBe(403);
    expect((await signUp(server.base, "/api/users", data)).status).toBe(403);
    server.kill();
    // Nor can another script, which reaches the database with no request.
    const other = await createUser(url, data.email, "super-admin", {});
    expect(other.code, other.output).toBe(1);
    expect(psql(url, "SELECT count(*) FROM users")).toBe("0");
  });

  it("keeps the web sign-up outside production", async () => {
    const url = fresh();
    const server = await serve(project, url, {
      ...NOT_RATE_LIMITED,
      NODE_ENV: "test",
    });
    const response = await signUp(server.base, "/api/users/first-register", {
      email: "developer@example.com",
      password: password(),
    });
    expect(response.status, await response.text()).toBe(200);
    expect(users(url)).toBe("developer@example.com super-admin true");
    server.kill();
  });
});
