import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";
const suffix = Date.now();

type Link = { url?: string | null };
type Navigation = { id: number; items: (Link & { children?: Link[] })[] };

describe("link rules over REST", () => {
  let payload: Payload;
  let site: number;
  let token: string;
  let counter = 0;

  const send = (path: string, method: string, body: object) =>
    rest(path, {
      token,
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const redirect = (to: string) => {
    counter += 1;
    return send("/api/redirects", "POST", {
      from: `/from-${counter}-${suffix}`,
      to,
      site,
    });
  };

  const external = (url: string) => ({
    label: "Link",
    type: "external",
    url,
  });

  beforeAll(async () => {
    payload = await getTestPayload();
    site = (
      await payload.create({
        collection: "sites",
        data: {
          name: "Links",
          slug: `links-${suffix}`,
          locales: ["fa", "en"],
          defaultLocale: "fa",
        },
        overrideAccess: true,
      })
    ).id;
    const email = `links-${suffix}@example.com`;
    await payload.create({
      collection: "users",
      data: { email, password, role: "super-admin" },
      overrideAccess: true,
    });
    token = await login(payload, email, password);
  }, 120_000);

  it("stores a redirect target without its surrounding spaces", async () => {
    for (const to of [
      "  https://example.com/مسیر  ",
      " http://example.com/a ",
      "  /درباره-ما  ",
    ]) {
      const response = await redirect(to);
      expect(response.status, to).toBe(201);
      const { doc } = (await response.json()) as { doc: { to: string } };
      expect(doc.to).toBe(to.trim());
    }
  });

  it("refuses redirect targets that trimming must not rescue", async () => {
    for (const to of [
      "  //evil.example",
      "\t/about",
      "/about\n",
      "  javascript:alert(1)",
      "http://user:secret@example.com",
      "#contact",
      "?category=design",
      "about",
      "../x",
    ]) {
      expect((await redirect(to)).status, JSON.stringify(to)).toBe(400);
    }
  });

  it("accepts in-page links in navigation, children included", async () => {
    const created = await send("/api/navigation", "POST", {
      site,
      items: [
        {
          ...external(" #contact "),
          children: [
            external("?category=design"),
            external("http://a.example"),
          ],
        },
      ],
    });
    expect(created.status).toBe(201);
    const { doc } = (await created.json()) as { doc: Navigation };
    expect(doc.items[0]!.url).toBe("#contact");
    expect(doc.items[0]!.children?.map((child) => child.url)).toEqual([
      "?category=design",
      "http://a.example",
    ]);

    for (const url of ["about", "./x", "\t#contact", "javascript:alert(1)"]) {
      const response = await send(`/api/navigation/${doc.id}`, "PATCH", {
        items: [{ ...external("/ok"), children: [external(url)] }],
      });
      expect(response.status, JSON.stringify(url)).toBe(400);
    }
  });

  it("accepts in-page links in the footer", async () => {
    const response = await send("/api/footer", "POST", {
      site,
      columns: [
        {
          title: "Column",
          links: [external("#contact"), external("  ?tab=a  ")],
        },
      ],
    });
    expect(response.status).toBe(201);
    const { doc } = (await response.json()) as {
      doc: { columns: { links: Link[] }[] };
    };
    expect(doc.columns[0]!.links.map((link) => link.url)).toEqual([
      "#contact",
      "?tab=a",
    ]);
  });

  it("applies the narrower rule to social links", async () => {
    const save = (url: string) =>
      send("/api/site-settings", "POST", {
        site,
        social: [{ platform: "website", url }],
      });
    for (const url of ["#contact", "?x=1", "about", "ftp://example.com"]) {
      expect((await save(url)).status, url).toBe(400);
    }
    const response = await save("  http://example.com/صفحه  ");
    expect(response.status).toBe(201);
    const { doc } = (await response.json()) as {
      doc: { social: { url: string }[] };
    };
    expect(doc.social[0]!.url).toBe("http://example.com/صفحه");
  });
});
