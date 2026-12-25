import { describe, expect, it } from "vitest";
import type { Field } from "payload";
import { Redirects } from "@/collections/core/Redirects";
import { linkFields } from "@/fields/link";
import { SiteSettings } from "@/globals/SiteSettings";

const unsafe = [
  "//evil.example",
  "/\\evil.example",
  "\\\\evil.example",
  "/\t/evil.example",
  "/path\nnext",
  " /path",
  "javascript:alert(1)",
  "JavaScript:alert(1)",
  " javascript:alert(1)",
  "java\tscript:alert(1)",
  "data:text/html,x",
  "vbscript:x",
  "file:///etc/passwd",
  "ftp://example.com",
  "http://example.com",
  "https:evil.example",
  "https://user:secret@example.com",
  "https://user@example.com",
  "https://",
  "example.com/path",
];

const safe = [
  "/",
  "/about",
  "/fa/blog?page=2#top",
  "https://example.com/a?b=1#c",
  "HTTPS://example.com",
  "mailto:team@example.com",
  "tel:+982112345678",
];

type Validate = (value: string, options: never) => unknown;

function fieldNamed(fields: Field[], name: string): Field {
  const found = fields.find((field) => "name" in field && field.name === name);
  if (!found) throw new Error(`no field ${name}`);
  return found;
}

/** The validator Payload runs for each link a frontend renders. */
function validators(): [string, Validate | undefined][] {
  const social = fieldNamed(SiteSettings.fields, "social") as {
    fields: Field[];
  };
  return [
    ["redirect target", fieldNamed(Redirects.fields, "to")],
    ["navigation and footer url", fieldNamed(linkFields, "url")],
    ["social url", fieldNamed(social.fields, "url")],
  ].map(([label, field]) => [
    label as string,
    (field as { validate?: Validate }).validate,
  ]);
}

describe("link policy", () => {
  it.each(validators())("%s rejects unsafe values", (_label, validate) => {
    expect(validate).toBeTypeOf("function");
    for (const value of unsafe) {
      expect(validate!(value, {} as never), value).not.toBe(true);
    }
  });

  it.each(validators())("%s accepts normal links", (_label, validate) => {
    for (const value of safe) {
      expect(validate!(value, {} as never), value).toBe(true);
    }
  });

  it("drops an unsafe url hidden on an internal link", async () => {
    const field = fieldNamed(linkFields, "url") as {
      hooks: { beforeValidate: ((args: never) => unknown)[] };
    };
    const run = (value: string, type: string) =>
      field.hooks.beforeValidate[0]!({
        value,
        siblingData: { type },
      } as never);
    expect(run("javascript:alert(1)", "internal")).toBeNull();
    expect(run("/kept", "internal")).toBe("/kept");
    // External links keep the value, so validation can report it.
    expect(run("javascript:alert(1)", "external")).toBe("javascript:alert(1)");
  });
});
