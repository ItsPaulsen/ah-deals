// Blizzard's Game Data API: a client-credentials token and GET with retries.
// Needs BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET (a client from develop.battle.net).

export function env(name, fallback) {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === '') throw new Error(`Missing ${name} (see .env.example)`);
  return value;
}

export const region = () => env('AH_REGION', 'eu');
export const dynamicNs = (name) => `dynamic-${name}-${region()}`;
export const staticNs = (name) => `static-${name}-${region()}`;

let token = null;
async function getToken() {
  if (token) return token;
  const auth = Buffer.from(`${env('BLIZZARD_CLIENT_ID')}:${env('BLIZZARD_CLIENT_SECRET')}`).toString('base64');
  const res = await fetch('https://oauth.battle.net/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`Battle.net login failed (${res.status}): check the client ID and secret`);
  token = (await res.json()).access_token;
  return token;
}

// The parsed JSON, or null for a 404. Retries rate limits and server errors.
export async function get(path, namespace, tries = 4) {
  const url = `https://${region()}.api.blizzard.com${path}?namespace=${namespace}&locale=en_GB`;
  for (let attempt = 0; attempt < tries; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${await getToken()}` } });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1) ** 2));
      continue;
    }
    throw new Error(`${path}: ${res.status}`);
  }
  throw new Error(`${path}: gave up after ${tries} tries`);
}

// Runs fn over items, `limit` at a time
export async function pool(items, limit, fn) {
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}
