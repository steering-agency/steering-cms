import { describe, expect, it } from "vitest";
import type { Field } from "payload";
import { Redirects } from "@/collections/core/Redirects";
import { linkFields } from "@/fields/link";
import { SiteSettings } from "@/globals/SiteSettings";

/** Refused in every link field. */
const unsafe = [
  "//evil.example",
  "  //evil.example",
  "/\\evil.example",
  "\\\\evil.example",
  "#a\\b",
  "?next=\\\\evil.example",
  "/\t/evil.example",
  "/path\nnext",
  "\t/about",
  "/about\r\n",
  "https://example.com\n",
  "\u0000https://example.com",
  "#contact\n",
  "?q=\u007f",
  // Only the ordinary space is trimmed. Other edge whitespace is refused.
  "\u00a0/about",
  "/about\u3000",
  "\u2028https://example.com",
  "javascript:alert(1)",
  "JavaScript:alert(1)",
  "  javascript:alert(1)  ",
  "java\tscript:alert(1)",
  "data:text/html,x",
  "vbscript:x",
  "file:///etc/passwd",
  "ftp://example.com",
  "sms:+15550100",
  "https:evil.example",
  "http:evil.example",
  "https://user:secret@example.com",
  "https://user@example.com",
  "http://user:secret@example.com",
  "  http://user@example.com",
  "https://",
  "http://",
  "example.com/path",
  "about",
  "./x",
  "../x",
];

/** Accepted in every link field. */
const safe = [
  "/",
  "/about",
  "/fa/blog?page=2#top",
  "/درباره-ما",
  "/خدمات/طراحی\u200cها?دسته=وب#تماس",
  "/café",
  "https://example.com/a?b=1#c",
  "http://example.com/a?b=1#c",
  "https://example.com/مسیر",
  "HTTPS://example.com",
  "HTTP://example.com",
  "mailto:team@example.com",
  "tel:+982112345678",
  "  /about  ",
  " https://example.com ",
];

/** Points within the current page: navigation and footer only. */
const inPage = [
  "#contact",
  "#",
  "#تماس",
  "?category=design",
  "?page=2#top",
  "  #contact  ",
];

type Validate = (value: string, options: never) => unknown;
type Hook = (args: never) => unknown;
type LinkField = { validate: Validate; hooks?: { beforeValidate?: Hook[] } };

function fieldNamed(fields: Field[], name: string): Field {
  const found = fields.find((field) => "name" in field && field.name === name);
  if (!found) throw new Error(`no field ${name}`);
  return found;
}

const social = fieldNamed(SiteSettings.fields, "social") as { fields: Field[] };
const redirectTo = fieldNamed(Redirects.fields, "to") as unknown as LinkField;
const navUrl = fieldNamed(linkFields, "url") as unknown as LinkField;
const socialUrl = fieldNamed(social.fields, "url") as unknown as LinkField;

/** The three validators Payload runs for links a frontend renders. */
const everyField: [string, LinkField][] = [
  ["redirect target", redirectTo],
  ["navigation and footer url", navUrl],
  ["social url", socialUrl],
];

/** What Payload does to a submitted value: run the hook, then validate. */
function submit(field: LinkField, value: unknown, type = "external") {
  const hook = field.hooks?.beforeValidate?.[0];
  expect(hook).toBeTypeOf("function");
  const hooked = hook!({ value, siblingData: { type } } as never);
  return {
    stored: hooked === undefined ? value : hooked,
    result: field.validate(
      (hooked === undefined ? value : hooked) as string,
      {} as never,
    ),
  };
}

describe("link policy", () => {
  it.each(everyField)("%s rejects unsafe values", (_label, field) => {
    for (const value of unsafe) {
      expect(submit(field, value).result, JSON.stringify(value)).not.toBe(true);
    }
  });

  it.each(everyField)("%s accepts normal links", (_label, field) => {
    for (const value of safe) {
      expect(submit(field, value).result, JSON.stringify(value)).toBe(true);
    }
  });

  it("accepts in-page links in navigation and footer", () => {
    for (const value of inPage) {
      expect(submit(navUrl, value).result, JSON.stringify(value)).toBe(true);
    }
  });

  it.each([
    ["redirect target", redirectTo],
    ["social url", socialUrl],
  ])("%s rejects in-page links", (_label, field) => {
    for (const value of inPage) {
      expect(submit(field, value).result, JSON.stringify(value)).not.toBe(true);
    }
  });

  it.each([
    ["redirect target", redirectTo],
    ["social url", socialUrl],
  ])("%s requires a value", (_label, field) => {
    for (const value of ["", "   ", null, undefined]) {
      expect(submit(field, value).result, String(value)).not.toBe(true);
    }
  });

  it("treats a blank optional navigation url as empty", () => {
    expect(submit(navUrl, "   ")).toEqual({ stored: "", result: true });
  });

  it.each(everyField)("%s stores what it validated", (_label, field) => {
    expect(submit(field, "  /درباره ما  ").stored).toBe("/درباره ما");
    // Anything but the ordinary space survives, so validation sees it.
    for (const value of ["\t/about", "/about\n", "\u00a0/about"]) {
      expect(submit(field, value).stored, JSON.stringify(value)).toBe(value);
    }
  });

  it("drops an unsafe url hidden on an internal link", () => {
    const run = (value: string, type: string) =>
      submit(navUrl, value, type).stored;
    expect(run("javascript:alert(1)", "internal")).toBeNull();
    expect(run(" //evil.example ", "internal")).toBeNull();
    expect(run(" /kept ", "internal")).toBe("/kept");
    expect(run("#kept", "internal")).toBe("#kept");
    // External links keep the value, so validation can report it.
    expect(run("javascript:alert(1)", "external")).toBe("javascript:alert(1)");
  });
});
