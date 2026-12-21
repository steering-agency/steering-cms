import { getPayload, type Payload } from "payload";
import config from "@payload-config";

export const API = process.env.CMS_PUBLIC_URL ?? "http://localhost:3000";

export async function getTestPayload(): Promise<Payload> {
  return getPayload({ config });
}

export async function login(
  payload: Payload,
  email: string,
  password: string,
): Promise<string> {
  const result = await payload.login({
    collection: "users",
    data: { email, password },
  });
  if (!result.token) throw new Error(`login failed for ${email}`);
  return result.token;
}

export async function rest(
  path: string,
  init: RequestInit & { token?: string; apiKey?: string } = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("Authorization", `JWT ${init.token}`);
  if (init.apiKey) {
    headers.set("Authorization", `api-tokens API-Key ${init.apiKey}`);
  }
  return fetch(`${API}${path}`, { ...init, headers });
}

export function restrictedKeysPresent(value: unknown): string[] {
  const found = new Set<string>();
  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node && typeof node === "object") {
      for (const [key, child] of Object.entries(node)) {
        if (
          key === "revalidateUrl" ||
          key === "revalidateSecret" ||
          key === "previewUrl" ||
          key === "previewSecret"
        ) {
          found.add(key);
        }
        walk(child);
      }
    }
  };
  walk(value);
  return [...found];
}
