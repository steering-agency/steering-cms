/**
 * Test harness, copied into a private copy of the application by the
 * operations tests. It is not part of the CMS. Words:
 *
 *   serve                     the REST API and the job runner, on a free port
 *     maintenance=<ms>        also runs job maintenance this often
 *     limit=<ms>              with that recovery limit instead of the real one
 *   user=<email> role=<role>  creates a user of the first site, as a script would
 *   seed=<url> jobs=<count>   a site sending to that address, and queued webhooks
 *   run                       runs waiting jobs directly, past every runner check
 *
 * Every result is printed as one `HARNESS <json>` line.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { getPayload, handleEndpoints } from "payload";
import config from "@payload-config";
import { startJobMaintenance } from "@/jobs/maintenance";

const words = process.argv.slice(2);
const value = (name: string) =>
  words.find((word) => word.startsWith(`${name}=`))?.slice(name.length + 1);
const print = (result: unknown) =>
  console.log(`HARNESS ${JSON.stringify(result)}`);

const target = value("seed");
if (target) {
  const payload = await getPayload({ config, disableOnInit: true });
  const site = await payload.create({
    collection: "sites",
    data: {
      name: "Hooked",
      slug: "hooked",
      locales: ["fa", "en"],
      defaultLocale: "en",
      revalidateUrl: target,
    },
    overrideAccess: true,
  });
  const eventIds: string[] = [];
  for (let index = 0; index < Number(value("jobs") ?? 1); index += 1) {
    const eventId = randomUUID();
    await payload.jobs.queue({
      task: "revalidateSite",
      input: {
        siteId: String(site.id),
        collection: "pages",
        slug: `page-${index}`,
        locale: "fa",
        event: "publish",
        eventId,
      },
    });
    eventIds.push(eventId);
  }
  print({ siteId: site.id, eventIds });
}

if (words.includes("run")) {
  const payload = await getPayload({ config, disableOnInit: true });
  const result = await payload.jobs.run({ limit: 100 });
  print({
    statuses: Object.values(result.jobStatus ?? {}).map((s) => s.status),
  });
}

if (words.includes("serve")) {
  const payload = await getPayload({ config, cron: true });
  const every = value("maintenance");
  if (every) {
    const limit = value("limit");
    startJobMaintenance(payload, {
      intervalMs: Number(every),
      limitMs: limit ? Number(limit) : undefined,
    });
  }
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(chunk as Buffer);
      const headers = new Headers();
      for (const [name, header] of Object.entries(incoming.headers)) {
        if (header !== undefined) headers.set(name, String(header));
      }
      const response = await handleEndpoints({
        config,
        request: new Request(`http://localhost:3000${incoming.url}`, {
          method: incoming.method,
          headers,
          body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
        }),
      });
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      outgoing.writeHead(599);
      outgoing.end(String(error));
    }
  });
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    print({ port: typeof address === "object" ? address?.port : null });
  });
  // `payload run` exits once this module has loaded, so it never finishes.
  await new Promise(() => {});
}

const email = value("user");
if (email) {
  const payload = await getPayload({ config, disableOnInit: true });
  const existing = await payload.find({
    collection: "sites",
    limit: 1,
    overrideAccess: true,
  });
  const site =
    existing.docs[0] ??
    (await payload.create({
      collection: "sites",
      data: {
        name: "Test",
        slug: "test",
        locales: ["fa", "en"],
        defaultLocale: "en",
      },
      overrideAccess: true,
    }));
  const user = await payload.create({
    collection: "users",
    data: {
      email,
      password: value("password") ?? "harness-user-password",
      role: (value("role") ?? "site-editor") as "site-editor",
      sites: [{ site: site.id }],
    },
    overrideAccess: true,
  });
  print({ userId: user.id, siteId: site.id });
}

const tokenSite = value("token-site");
if (tokenSite) {
  const payload = await getPayload({ config, disableOnInit: true });
  const token = await payload.create({
    collection: "api-tokens",
    data: {
      site: Number(tokenSite),
      name: "Website reader",
      enableAPIKey: true,
    },
  });
  print({ apiKey: token.apiKey });
}
