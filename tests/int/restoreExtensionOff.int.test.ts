/** A switched-off module's versions cannot be restored either. */
import { handleEndpoints, type Payload, type SanitizedConfig } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  contentData,
  createSite,
  createUser,
  liveRows,
  publishedFields,
  send,
  versionsOf,
} from "./fixtures";
import { API } from "./helpers";

// Before any import: the configuration reads it once, when it is first loaded.
vi.hoisted(() => {
  process.env.CMS_EXTENSIONS = "";
  process.env.CMS_JOBS_AUTORUN = "false";
});

describe("restore with the module switched off", () => {
  let payload: Payload;
  let config: SanitizedConfig;

  beforeAll(async () => {
    const { getPayload } = await import("payload");
    config = await (await import("@payload-config")).default;
    payload = await getPayload({ config });
  });

  // Other test files may share this process.
  afterAll(() => {
    process.env.CMS_EXTENSIONS = "projects";
    delete process.env.CMS_JOBS_AUTORUN;
  });

  it("is refused, while the running server with it restores a draft", async () => {
    const site = await createSite(payload, "switched-off", "en");
    const { token } = await createUser(payload, "off", "super-admin");
    // The server has the module on.
    const created = await send(
      "POST",
      "/api/projects?locale=en",
      { token },
      contentData(`off-${Date.now()}`, site, {
        ...(await publishedFields(payload, "projects", site)),
        _status: "published",
      }),
    );
    expect(created.status, created.message).toBe(201);
    const id = created.doc!.id;
    const [version] = await versionsOf(payload, "projects", id);
    const before = await liveRows(payload, "projects", id);

    const response = await handleEndpoints({
      config,
      request: new Request(
        `${API}/api/projects/versions/${version!.id}?draft=false`,
        { method: "POST", headers: { Authorization: `JWT ${token}` } },
      ),
    });
    expect(response.status).toBe(403);
    expect(await versionsOf(payload, "projects", id)).toHaveLength(1);
    expect(await liveRows(payload, "projects", id)).toBe(before);
  });
});
