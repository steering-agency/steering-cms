import { describe, expect, it } from "vitest";
import { readinessCheck } from "@/endpoints/readyz";

const carried = async () => ["1_initial", "2_slugs"];
const answering = (names: string[]) => async () => names;
const never = () => new Promise<string[]>(() => {});

describe("readiness", () => {
  it("needs every migration this version carries", async () => {
    const state = (names: string[]) =>
      readinessCheck(answering(names), carried)();
    await expect(state(["1_initial", "2_slugs"])).resolves.toBe("ready");
    await expect(state(["1_initial"])).resolves.toBe("schema");
    await expect(state([])).resolves.toBe("schema");
    // Newer ones are a rollback, not a fault.
    await expect(state(["1_initial", "2_slugs", "3_newer"])).resolves.toBe(
      "ready",
    );
  });

  it("tells an unmigrated database from an unreachable one", async () => {
    const failing = (code: string) => async () => {
      throw Object.assign(new Error("failed"), { code });
    };
    await expect(readinessCheck(failing("42P01"), carried)()).resolves.toBe(
      "schema",
    );
    await expect(
      readinessCheck(failing("ECONNREFUSED"), carried)(),
    ).resolves.toBe("database");
  });

  it("gives up on a database that does not answer", async () => {
    const started = Date.now();
    await expect(
      readinessCheck(never, carried, { timeoutMs: 50 })(),
    ).resolves.toBe("database");
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("asks once per cache period, and recovers", async () => {
    let clock = 0;
    let calls = 0;
    let up = false;
    const check = readinessCheck(
      async () => {
        calls += 1;
        if (!up) throw new Error("down");
        return ["1_initial", "2_slugs"];
      },
      carried,
      { now: () => clock, cacheMs: 3000 },
    );
    await expect(check()).resolves.toBe("database");
    up = true;
    clock = 2999;
    await expect(check()).resolves.toBe("database");
    expect(calls).toBe(1);
    clock = 3000;
    await expect(check()).resolves.toBe("ready");
    expect(calls).toBe(2);
  });

  it("does not pile up queries, and drops one that hangs for good", async () => {
    let clock = 0;
    let calls = 0;
    const check = readinessCheck(
      () => {
        calls += 1;
        return calls === 1
          ? never()
          : Promise.resolve(["1_initial", "2_slugs"]);
      },
      carried,
      { now: () => clock, cacheMs: 1000, timeoutMs: 20 },
    );
    for (clock = 0; clock < 30_000; clock += 5000) {
      await expect(check()).resolves.toBe("database");
    }
    expect(calls).toBe(1);
    clock = 30_000;
    await expect(check()).resolves.toBe("ready");
    expect(calls).toBe(2);
  });
});
