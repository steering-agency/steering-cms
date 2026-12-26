import { beforeEach, describe, expect, it, vi } from "vitest";

const environment = vi.hoisted(() => ({ NODE_ENV: "production" }));
vi.mock("@/env", () => ({ env: environment }));

const { ADMIN_SCRIPT_CONTEXT, FROM_ADMIN_SCRIPT, firstUserIsSuperAdmin } =
  await import("@/hooks/firstUserIsSuperAdmin");

type Args = Parameters<typeof firstUserIsSuperAdmin>[0];

const run = (
  context: Record<string, unknown>,
  { users = 0, operation = "create" } = {},
) =>
  firstUserIsSuperAdmin({
    data: { email: "a@example.com", role: "site-editor" },
    operation,
    req: {
      context,
      payload: { count: async () => ({ totalDocs: users }) },
    },
  } as unknown as Args);

describe("first user", () => {
  beforeEach(() => {
    environment.NODE_ENV = "production";
  });

  it("is refused in production unless the administrator script creates it", async () => {
    await expect(run({})).rejects.toMatchObject({ status: 403 });
    for (const forged of [
      true,
      "true",
      "Symbol(admin-script)",
      Symbol("admin-script"),
    ]) {
      await expect(
        run({ [ADMIN_SCRIPT_CONTEXT]: forged }),
      ).rejects.toMatchObject({ status: 403 });
    }
    await expect(
      run({ [ADMIN_SCRIPT_CONTEXT]: FROM_ADMIN_SCRIPT }),
    ).resolves.toMatchObject({ role: "super-admin" });
  });

  it("becomes super-admin outside production", async () => {
    for (const mode of ["development", "test"]) {
      environment.NODE_ENV = mode;
      await expect(run({})).resolves.toMatchObject({ role: "super-admin" });
    }
  });

  it("leaves later users and updates alone", async () => {
    await expect(run({}, { users: 1 })).resolves.toMatchObject({
      role: "site-editor",
    });
    await expect(run({}, { operation: "update" })).resolves.toMatchObject({
      role: "site-editor",
    });
  });
});
