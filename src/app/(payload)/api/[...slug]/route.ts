/* THIS FILE WAS GENERATED AUTOMATICALLY BY PAYLOAD. */
/* DO NOT MODIFY IT BECAUSE IT COULD BE REWRITTEN AT ANY TIME. */
import config from "@payload-config";
import "@payloadcms/next/css";
import {
  REST_DELETE,
  REST_GET,
  REST_OPTIONS,
  REST_PATCH,
  REST_POST,
  REST_PUT,
} from "@payloadcms/next/routes";
import { env } from "@/env";
import { createRateLimiter } from "@/lib/rateLimit";

// Local change to the generated file: keep the rate limit if it is regenerated.
const checkRateLimit = createRateLimiter({
  auth: env.RATE_LIMIT_AUTH_PER_MINUTE,
  preview: env.RATE_LIMIT_PREVIEW_PER_MINUTE,
  token: env.RATE_LIMIT_TOKEN_PER_MINUTE,
});

const limited =
  <Args>(handler: (request: Request, args: Args) => Promise<Response>) =>
  async (request: Request, args: Args): Promise<Response> =>
    checkRateLimit(request) ?? handler(request, args);

export const GET = limited(REST_GET(config));
export const POST = limited(REST_POST(config));
export const DELETE = limited(REST_DELETE(config));
export const PATCH = limited(REST_PATCH(config));
export const PUT = limited(REST_PUT(config));
export const OPTIONS = REST_OPTIONS(config);
