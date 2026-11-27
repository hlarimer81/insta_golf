/**
 * Secrets Manager reads shared by the Lambdas, cached per container.
 */
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";

const cache = new Map();

/** The secret's string, parsed as JSON when it is JSON. */
export async function readSecret(id, region = process.env.AWS_REGION) {
  if (cache.has(id)) return cache.get(id);
  const sm = new SecretsManagerClient({ region });
  const res = await sm.send(new GetSecretValueCommand({ SecretId: id }));
  let value = res.SecretString ?? "";
  try {
    value = JSON.parse(value);
  } catch {
    /* raw string */
  }
  cache.set(id, value);
  return value;
}

/**
 * One API key from its own secret: stored as the raw key, or as key/value
 * JSON ({"GEMINI_API_KEY": "..."}, the console's default), under `name` or
 * as the only value.
 */
export async function readKeySecret(id, name, region) {
  const v = await readSecret(id, region);
  if (typeof v === "string") return v.trim();
  if (v && typeof v === "object") {
    if (typeof v[name] === "string") return v[name].trim();
    const vals = Object.values(v).filter((x) => typeof x === "string");
    if (vals.length === 1) return vals[0].trim();
  }
  return "";
}

/**
 * The Instagram token: IG_ACCESS_TOKEN from the environment, else the
 * IG_TOKEN_SECRET secret as a raw token or {"IG_ACCESS_TOKEN": "..."}.
 */
export async function getIgToken(region) {
  if (process.env.IG_ACCESS_TOKEN) return process.env.IG_ACCESS_TOKEN;
  const v = await readSecret(process.env.IG_TOKEN_SECRET, region);
  return typeof v === "string" ? v : v.IG_ACCESS_TOKEN ?? v.token;
}
