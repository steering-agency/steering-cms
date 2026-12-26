/**
 * Questions asked by the operator scripts. Without a terminal the answer is the
 * first line of standard input, so it can be piped in. Prompts go to standard
 * error and nothing typed is echoed back by these functions.
 */
import type { ReadStream } from "node:tty";

export type Input = NodeJS.ReadableStream & {
  isTTY?: boolean;
  setRawMode?: ReadStream["setRawMode"];
};
export type Output = { write: (text: string) => unknown };

/** The first line of a piped input. */
async function firstLine(input: Input): Promise<string> {
  let text = "";
  input.setEncoding("utf8");
  for await (const chunk of input) {
    text += String(chunk);
    if (text.includes("\n")) break;
  }
  return text.split("\n")[0]!.replace(/\r$/, "");
}

/** One line typed on a terminal. `echo` shows the characters as they come. */
function typedLine(
  question: string,
  echo: boolean,
  input: Input,
  output: Output,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let value = "";
    const finish = () => {
      input.removeListener("data", onData);
      input.setRawMode?.(false);
      input.pause();
      output.write("\n");
    };
    const onData = (chunk: string | Buffer) => {
      const text = String(chunk);
      // Arrow and function keys arrive as one escape sequence.
      if (text.startsWith("\u001b")) return;
      for (const char of text) {
        if (char === "\r" || char === "\n" || char === "\u0004") {
          finish();
          resolve(value);
          return;
        }
        if (char === "\u0003") {
          finish();
          reject(new Error("Cancelled."));
          return;
        }
        if (char === "\u007f" || char === "\b") {
          if (value && echo) output.write("\b \b");
          value = value.slice(0, -1);
        } else if (char >= " ") {
          value += char;
          if (echo) output.write(char);
        }
      }
    };
    output.write(question);
    // Before anything is typed, so the terminal does not echo it.
    input.setRawMode?.(true);
    input.setEncoding("utf8");
    input.on("data", onData);
    input.resume();
  });
}

export function askLine(
  question: string,
  input: Input = process.stdin,
  output: Output = process.stderr,
): Promise<string> {
  return input.isTTY
    ? typedLine(question, true, input, output)
    : firstLine(input);
}

/** A new password: typed twice on a terminal, or one piped line. */
export async function askNewPassword(
  input: Input = process.stdin,
  output: Output = process.stderr,
): Promise<string> {
  if (!input.isTTY) return firstLine(input);
  const first = await typedLine("New password: ", false, input, output);
  const second = await typedLine("Repeat it: ", false, input, output);
  if (first !== second) throw new Error("The two passwords differ.");
  return first;
}
