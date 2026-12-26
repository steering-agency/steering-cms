import { spawn } from "node:child_process";
import { once } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { killGroup } from "./helpers";

describe("stopping a test process", () => {
  afterEach(() => vi.restoreAllMocks());

  it("kills the group, and does not fail once it is gone", async () => {
    // In its own group and running until killed, like the processes of `start`.
    const child = spawn(
      process.execPath,
      ["-e", "setInterval(() => {}, 1e3)"],
      {
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const pid = child.pid!;
    // "exit" comes before "close", which `start` waits for. A second kill in
    // between is what failed the cleanup.
    const exit = once(child, "exit");

    killGroup(pid);
    expect(await exit).toEqual([null, "SIGKILL"]);

    expect(() => process.kill(-pid, 0)).toThrow("ESRCH");
    expect(() => killGroup(pid)).not.toThrow();
  });

  it("throws every other error", () => {
    const denied = Object.assign(new Error("kill EPERM"), { code: "EPERM" });
    const kill = vi.spyOn(process, "kill").mockImplementation(() => {
      throw denied;
    });

    // No process can have this ID, should the mock ever not apply.
    expect(() => killGroup(999_999_999)).toThrow(denied);
    expect(kill).toHaveBeenCalledWith(-999_999_999, "SIGKILL");
  });
});
