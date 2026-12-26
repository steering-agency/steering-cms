import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { withTimeout } from "./withTimeout";

export type UrlPolicyResult =
  { ok: true; url: URL } | { ok: false; reason: string };

type Family = "ipv4" | "ipv6";

function blockList(subnets: [string, number, Family][]): BlockList {
  const list = new BlockList();
  for (const [network, prefix, family] of subnets) {
    list.addSubnet(network, prefix, family);
  }
  return list;
}

/** Never a legitimate target, in any environment. */
const ALWAYS_BLOCKED = blockList([
  ["0.0.0.0", 8, "ipv4"],
  ["169.254.0.0", 16, "ipv4"], // link-local, cloud metadata
  ["100.100.100.200", 32, "ipv4"], // cloud metadata
  ["224.0.0.0", 4, "ipv4"],
  ["240.0.0.0", 4, "ipv4"],
  ["::", 128, "ipv6"],
  ["fe80::", 10, "ipv6"],
  ["fd00:ec2::254", 128, "ipv6"], // cloud metadata
  ["ff00::", 8, "ipv6"],
]);

/** Blocked in production only, so local development can target localhost. */
const INTERNAL = blockList([
  ["10.0.0.0", 8, "ipv4"],
  ["100.64.0.0", 10, "ipv4"],
  ["127.0.0.0", 8, "ipv4"],
  ["172.16.0.0", 12, "ipv4"],
  ["192.168.0.0", 16, "ipv4"],
  ["198.18.0.0", 15, "ipv4"],
  ["::1", 128, "ipv6"],
  ["64:ff9b::", 96, "ipv6"],
  ["fc00::", 7, "ipv6"],
]);

/** IPv4-mapped IPv6 addresses match the IPv4 rules. */
export function isBlockedAddress(
  address: string,
  options: { production: boolean },
): boolean {
  const version = isIP(address);
  if (version === 0) return true;
  const family: Family = version === 4 ? "ipv4" : "ipv6";
  if (ALWAYS_BLOCKED.check(address, family)) return true;
  return options.production && INTERNAL.check(address, family);
}

const BLOCKED_TARGET =
  "Private, loopback and link-local targets are not allowed.";

/** `url.hostname` without IPv6 brackets or a trailing dot. */
const hostOf = (url: URL): string =>
  url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");

/**
 * Policy for operator-configured outbound URLs (revalidation webhook, preview).
 * - absolute URL, no credentials, no fragment
 * - https only in production (http is allowed for local development)
 * - no literal private/loopback/link-local host (see `isBlockedAddress`)
 *
 * This check does not resolve DNS. Use `checkResolvedTarget` before sending.
 */
export function validateOutboundUrl(
  raw: unknown,
  options: { production: boolean },
): UrlPolicyResult {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { ok: false, reason: "URL is required." };
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: "Must be an absolute URL." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, reason: "Only http(s) URLs are allowed." };
  }
  if (options.production && url.protocol !== "https:") {
    return { ok: false, reason: "https:// is required in production." };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "URLs must not contain credentials." };
  }
  if (url.hash) {
    return { ok: false, reason: "URLs must not contain a fragment." };
  }
  const host = hostOf(url);
  const blocked = isIP(host)
    ? isBlockedAddress(host, options)
    : options.production &&
      (host === "localhost" || host.endsWith(".localhost"));
  if (blocked) {
    return { ok: false, reason: BLOCKED_TARGET };
  }
  return { ok: true, url };
}

export type Resolve = (host: string) => Promise<{ address: string }[]>;

/** Part of the longest a delivery can take, which job recovery relies on. */
export const DNS_LOOKUP_TIMEOUT_MS = 10_000;

const resolveAll: Resolve = (host) =>
  withTimeout(
    lookup(host, { all: true }),
    DNS_LOOKUP_TIMEOUT_MS,
    "The DNS lookup",
  );

/**
 * Resolve the host and reject if ANY address is blocked. Throws when DNS fails.
 * `fetch` resolves again, so this does not stop a DNS server that changes its
 * answer between the two lookups.
 */
export async function checkResolvedTarget(
  url: URL,
  options: { production: boolean },
  resolve: Resolve = resolveAll,
): Promise<UrlPolicyResult> {
  const host = hostOf(url);
  const addresses = isIP(host) ? [{ address: host }] : await resolve(host);
  if (
    addresses.length === 0 ||
    addresses.some(({ address }) => isBlockedAddress(address, options))
  ) {
    return { ok: false, reason: BLOCKED_TARGET };
  }
  return { ok: true, url };
}
