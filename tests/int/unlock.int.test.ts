import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";
const suffix = Date.now();
const json = { "Content-Type": "application/json" };

type Actor = { token?: string; apiKey?: string };

describe("unlocking a locked-out account", () => {
  let payload: Payload;
  const actors: Record<string, Actor> = { anonymous: {} };
  const emails: Record<string, string> = {};
  const ids: Record<string, number> = {};

  const lockedUntil = async (name: string) =>
    (
      await payload.db.findOne<{ id: number; lockUntil?: string | null }>({
        collection: "users",
        where: { id: { equals: ids[name]! } },
      })
    )?.lockUntil;

  /** Five wrong passwords, the same way an attacker would do it. */
  async function lockOut(name: string) {
    for (let i = 0; i < 5; i += 1) {
      await rest("/api/users/login", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ email: emails[name], password: "wrong-wrong" }),
      });
    }
    expect(await lockedUntil(name), `${name} is locked`).toBeTruthy();
  }

  const unlock = (actor: string, target: string) =>
    rest("/api/users/unlock", {
      ...actors[actor],
      method: "POST",
      headers: json,
      body: JSON.stringify({ email: emails[target] }),
    });

  beforeAll(async () => {
    payload = await getTestPayload();
    const sites: Record<string, number> = {};
    for (const key of ["a", "b"]) {
      sites[key] = (
        await payload.create({
          collection: "sites",
          data: {
            name: `Unlock ${key}`,
            slug: `unlock-${key}-${suffix}`,
            locales: ["fa", "en"],
            defaultLocale: "fa",
          },
          overrideAccess: true,
        })
      ).id;
    }

    const people = [
      ["super", "super-admin", []],
      ["adminA", "site-admin", ["a"]],
      ["adminB", "site-admin", ["b"]],
      ["editorA", "site-editor", ["a"]],
      ["editorB", "site-editor", ["b"]],
      ["superTarget", "super-admin", []],
      ["adminTarget", "site-admin", ["a"]],
      ["editorTargetA", "site-editor", ["a"]],
      ["editorTargetB", "site-editor", ["b"]],
    ] as const;
    for (const [name, role, keys] of people) {
      emails[name] = `${name}-unlock-${suffix}@example.com`;
      ids[name] = (
        await payload.create({
          collection: "users",
          data: {
            email: emails[name],
            password,
            role,
            sites: keys.map((key) => ({ site: sites[key]! })),
          },
          overrideAccess: true,
        })
      ).id;
    }
    for (const name of ["super", "adminA", "editorA"]) {
      actors[name] = { token: await login(payload, emails[name]!, password) };
    }
    for (const [name, active] of [
      ["apiToken", true],
      ["inactiveApiToken", false],
    ] as const) {
      const token = await payload.create({
        collection: "api-tokens",
        data: { name, site: sites.a!, enableAPIKey: true, active },
        overrideAccess: true,
      });
      actors[name] = { apiKey: String(token.apiKey ?? "") };
    }
  }, 120_000);

  it.each(["apiToken", "inactiveApiToken", "editorA", "anonymous"])(
    "refuses %s for every account",
    async (actor) => {
      for (const target of [
        "superTarget",
        "adminTarget",
        "editorTargetA",
        "editorTargetB",
      ]) {
        await lockOut(target);
        const response = await unlock(actor, target);
        expect([401, 403], `${actor} -> ${target}`).toContain(response.status);
        expect(
          await lockedUntil(target),
          `${target} stays locked`,
        ).toBeTruthy();
      }
    },
  );

  it("refuses a site-admin outside their site-editors", async () => {
    for (const target of ["superTarget", "adminTarget", "editorTargetB"]) {
      await lockOut(target);
      const response = await unlock("adminA", target);
      expect(response.status, `adminA -> ${target}`).toBe(403);
      expect(await lockedUntil(target), `${target} stays locked`).toBeTruthy();
    }
  });

  it("lets a site-admin unlock a site-editor of their own site", async () => {
    await lockOut("editorTargetA");
    expect((await unlock("adminA", "editorTargetA")).status).toBe(200);
    expect(await lockedUntil("editorTargetA")).toBeFalsy();
    await expect(
      login(payload, emails.editorTargetA!, password),
    ).resolves.toBeTruthy();
  });

  it("lets a super-admin unlock anyone", async () => {
    for (const target of ["superTarget", "adminTarget", "editorTargetB"]) {
      await lockOut(target);
      expect((await unlock("super", target)).status, target).toBe(200);
      expect(await lockedUntil(target), target).toBeFalsy();
    }
  });
});
