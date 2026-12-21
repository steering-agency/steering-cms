import type { Endpoint } from "payload";

export const healthz: Endpoint = {
  path: "/healthz",
  method: "get",
  handler: () =>
    Response.json(
      { ok: true },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    ),
};
