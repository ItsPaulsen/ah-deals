// Puts the page's encrypted data in a secret GitHub gist, where the page reads it (site/app.js).
// The hourly data used to be committed to the repo, and every commit was a Vercel deploy:
// Vercel's free plan rate-limited them (2026-12-04) and the site froze. Now only code changes
// deploy. The file is the same encrypted one the site served before: only the password opens it.
//
// Needs GIST_ID (an Actions variable: the gist's id) and GIST_TOKEN (an Actions secret: a token
// that can write the user's gists). Without them it says so and the run commits the file as before.

import fs from 'node:fs/promises';

const id = process.env.GIST_ID;
const token = process.env.GIST_TOKEN;
if (!id || !token) {
  console.log('Gist: no GIST_ID or GIST_TOKEN, the data goes in the repo as before');
  process.exit(2);
}
const content = await fs.readFile(new URL('../site/data/deals.enc.json', import.meta.url), 'utf8');
const res = await fetch(`https://api.github.com/gists/${id}`, {
  method: 'PATCH',
  headers: {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'ah-deals',
  },
  body: JSON.stringify({ files: { 'deals.enc.json': { content } } }),
});
if (!res.ok) {
  console.log(`Gist: update failed (${res.status}), the data goes in the repo as before`);
  process.exit(2);
}
console.log('Gist: data updated');
