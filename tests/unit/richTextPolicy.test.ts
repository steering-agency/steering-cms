import { describe, expect, it } from "vitest";
import { RichTextRefusal, checkRichText } from "@/lib/richTextPolicy";

const root = (...children: object[]) => ({
  root: { type: "root", children },
});

const link = (url: string) => ({
  type: "link",
  fields: { linkType: "custom", url },
  children: [],
});

describe("rich-text policy", () => {
  it("leaves an empty value alone", () => {
    for (const value of [null, undefined]) {
      expect(checkRichText(value, { article: true })).toBe(value);
    }
  });

  it("does not change what it was given", () => {
    const value = root({
      type: "paragraph",
      format: "center",
      children: [link("  /a  ")],
    });
    const copy = structuredClone(value);
    checkRichText(value, { article: true });
    expect(value).toEqual(copy);
  });

  it("finds a link at any depth, in either editor", () => {
    for (const article of [true, false]) {
      const value = root({
        type: "quote",
        children: [{ type: "paragraph", children: [link("javascript:x")] }],
      });
      expect(() => checkRichText(value, { article })).toThrow(RichTextRefusal);
    }
  });

  it("refuses an unknown block only where the editor is restricted", () => {
    const value = root({ type: "made-up" });
    expect(() => checkRichText(value, { article: true })).toThrow(
      "Not allowed here: made-up.",
    );
    expect(checkRichText(value, { article: false })).toEqual(value);
  });

  it("refuses a value without a root", () => {
    for (const value of ["text", 1, [], {}, { root: null }]) {
      expect(() => checkRichText(value, { article: false })).toThrow(
        RichTextRefusal,
      );
    }
  });
});

describe("formatting the restricted editor does not offer", () => {
  const value = root({
    type: "paragraph",
    format: "center",
    indent: 1,
    textFormat: 8,
    children: [{ type: "text", format: 9, style: "color: red" }],
  });
  const clean = root({
    type: "paragraph",
    format: "",
    indent: 0,
    textFormat: 0,
    children: [{ type: "text", format: 1, style: "" }],
  });

  it("is removed where nothing is stored", () => {
    for (const stored of [undefined, null, clean]) {
      expect(checkRichText(value, { article: true, stored })).toEqual(clean);
    }
  });

  it("is kept where the stored value holds it", () => {
    expect(checkRichText(value, { article: true, stored: value })).toEqual(
      value,
    );
  });
});

describe("headings of other levels", () => {
  const heading = (tag: string) => ({ type: "heading", tag, children: [] });
  const check = (value: object, stored?: object) =>
    checkRichText(value, { article: true, stored });

  it("are refused where nothing is stored, saying what to change", () => {
    for (const level of ["1", "4", "5", "6"]) {
      expect(() => check(root(heading(`h${level}`)))).toThrow(
        `Change the level ${level} heading to Heading 2 or 3.`,
      );
    }
    for (const tag of ["h7", "script", ""]) {
      expect(() => check(root(heading(tag)), root(heading(tag)))).toThrow(
        "Not allowed here: headings other than level 2 and 3.",
      );
    }
  });

  it("are kept as stored, at any depth and in any order", () => {
    const stored = root(heading("h1"), {
      type: "quote",
      children: [heading("h4")],
    });
    const value = root(heading("h4"), heading("h2"), heading("h1"));
    expect(check(value, stored)).toEqual(value);
  });

  it("can be changed or removed", () => {
    const stored = root(heading("h1"), heading("h5"));
    const value = root(heading("h2"));
    expect(check(value, stored)).toEqual(value);
  });

  it("do not grow in number, or change to another such level", () => {
    const stored = root(heading("h4"));
    for (const value of [
      root(heading("h4"), heading("h4")),
      root(heading("h1")),
      root(heading("h5")),
    ]) {
      expect(() => check(value, stored)).toThrow(RichTextRefusal);
    }
  });
});
