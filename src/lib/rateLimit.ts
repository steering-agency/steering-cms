/**
 * Fixed-window rate limiting held in process memory. It fits the one-process
 * persistent runtime; counters reset on restart and are not shared between
 * replicas.
 */
const WINDOW_MS = 60_000;
const MAX_KEYS = 10_000;

export type Bucket = "auth" | "preview" | "token";
export type Limits = Record<Bucket, number>;

const AUTH_PATHS = new Set(
  [
    "login",
    "forgot-password",
    "reset-password",
    "unlock",
    "first-register",
  ].map((action) => `/api/users/${action}`),
);

/** Payload routes percent-encoded paths, so classify the decoded form. */
function routePath(request: Request): string {
  let path = new URL(request.url).pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Malformed escapes match no route.
  }
  return path.toLowerCase().replace(/\/+$/, "");
}

export function bucketFor(request: Request): Bucket | null {
  const path = routePath(request);
  if (request.method === "POST" && AUTH_PATHS.has(path)) return "auth";
  if (path.startsWith("/api/preview-content/")) return "preview";
  const authorization = request.headers.get("authorization") ?? "";
  if (/^api-tokens api-key /i.test(authorization)) return "token";
  return null;
}

/**
 * The LAST `X-Forwarded-For` entry is the one appended by the reverse proxy.
 * Without a proxy the header is client-controlled and the limit is advisory.
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",").at(-1)?.trim() || "unknown";
}

export function createRateLimiter(limits: Limits, now = () => Date.now()) {
  const windows = new Map<string, { count: number; resetAt: number }>();

  /** Returns a 429 response, or null when the request may proceed. */
  return function check(request: Request): Response | null {
    const bucket = bucketFor(request);
    if (!bucket || limits[bucket] === 0) return null;

    const time = now();
    const key = `${bucket}:${clientIp(request)}`;
    let window = windows.get(key);
    if (!window || window.resetAt <= time) {
      windows.delete(key);
      if (windows.size >= MAX_KEYS) {
        // Insertion order is expiry order, so the first key is the oldest.
        windows.delete(windows.keys().next().value as string);
      }
      window = { count: 0, resetAt: time + WINDOW_MS };
      windows.set(key, window);
    }
    window.count += 1;
    if (window.count <= limits[bucket]) return null;

    return Response.json(
      { errors: [{ message: "Too many requests" }] },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(Math.ceil((window.resetAt - time) / 1000)),
        },
      },
    );
  };
}
