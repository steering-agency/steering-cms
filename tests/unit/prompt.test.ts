import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { askLine, askNewPassword, type Input } from "@/ops/lib/prompt";

/** A terminal: typed keys arrive as data, and raw mode can be switched. */
function terminal() {
  const stream = new PassThrough();
  const modes: boolean[] = [];
  const input = Object.assign(stream, {
    isTTY: true,
    setRawMode: (mode: boolean) => {
      modes.push(mode);
      return stream;
    },
  }) as unknown as Input & PassThrough;
  let shown = "";
  const output = { write: (text: string) => (shown += text) };
  return { input, output, modes, shown: () => shown };
}

const piped = (text: string) => {
  const input = new PassThrough();
  input.end(text);
  return input as Input;
};

const silent = { write: () => true };

describe("operator prompts", () => {
  it("never shows a typed password", async () => {
    const tty = terminal();
    const answer = askNewPassword(tty.input, tty.output);
    tty.input.write("correct horse batterx\u007fy\r");
    await new Promise((resolve) => setImmediate(resolve));
    tty.input.write("correct horse ");
    tty.input.write("\u001b[D");
    tty.input.write("battery\r");

    await expect(answer).resolves.toBe("correct horse battery");
    expect(tty.shown()).toBe("New password: \nRepeat it: \n");
    // Raw mode, which stops the terminal echo, is on only while typing.
    expect(tty.modes).toEqual([true, false, true, false]);
  });

  it("refuses two different passwords, and Ctrl-C", async () => {
    const different = terminal();
    const answer = askNewPassword(different.input, different.output);
    different.input.write("one-password-here\r");
    await new Promise((resolve) => setImmediate(resolve));
    different.input.write("another-password\r");
    await expect(answer).rejects.toThrow("differ");

    const cancelled = terminal();
    const second = askNewPassword(cancelled.input, cancelled.output);
    cancelled.input.write("half\u0003");
    await expect(second).rejects.toThrow("Cancelled");
    expect(cancelled.modes.at(-1)).toBe(false);
  });

  it("reads the first line of a pipe without prompting", async () => {
    await expect(askNewPassword(piped("secret line\r\nmore\n"))).resolves.toBe(
      "secret line",
    );
    await expect(askLine("Name: ", piped("local"), silent)).resolves.toBe(
      "local",
    );
    await expect(askNewPassword(piped(""))).resolves.toBe("");
  });

  it("shows an ordinary answer as it is typed", async () => {
    const tty = terminal();
    const answer = askLine("Name: ", tty.input, tty.output);
    tty.input.write("locaX\u007fl\r");
    await expect(answer).resolves.toBe("local");
    expect(tty.shown()).toBe("Name: locaX\b \bl\n");
  });
});
