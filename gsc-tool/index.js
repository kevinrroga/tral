/**
 * Alba Visa — Google Search Console Tool
 *
 * Commands:
 *   node index.js          — submit sitemap + check all pages
 *   node index.js sitemap  — submit sitemap only
 *   node index.js check    — check indexing status only
 */

const { google } = require('googleapis');
const { OAuth2Client } = require('google-auth-library');
const http = require('http');
const { URL } = require('url');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

// ─── Config ───────────────────────────────────────────────────────────────────

const SITE_URL     = 'https://albavisa.com/';
const SITEMAP_URL  = 'https://albavisa.com/sitemap.xml';
const REDIRECT_URI = 'http://localhost:3000/oauth2callback';

const CREDENTIALS_FILE = path.join(__dirname, 'credentials.json');
const TOKEN_FILE       = path.join(__dirname, 'token.json');

const SCOPES = [
  'https://www.googleapis.com/auth/webmasters',
];

// All pages worth tracking — add new ones here as the site grows
const PAGES = [
  'https://albavisa.com/',
  'https://albavisa.com/en/',
  'https://albavisa.com/az/',
  'https://albavisa.com/en/albania-residence-permit/',
  'https://albavisa.com/en/albania-work-permit/',
  'https://albavisa.com/en/company-formation-albania/',
  'https://albavisa.com/en/family-reunification-visa-albania/',
  'https://albavisa.com/en/diploma-equivalency-albania/',
  'https://albavisa.com/en/moving-to-albania-from-turkey/',
  'https://albavisa.com/en/working-remotely-from-albania/',
  'https://albavisa.com/arnavutluk-oturma-izni/',
  'https://albavisa.com/arnavutluk-calisma-izni/',
  'https://albavisa.com/arnavutlukta-sirket-kurulumu/',
  'https://albavisa.com/aile-birlestirme-vizesi-arnavutluk/',
  'https://albavisa.com/arnavutluk-diploma-denklik/',
  'https://albavisa.com/az/albaniya-yasayis-icazesi/',
  'https://albavisa.com/az/albaniya-is-icazesi/',
  'https://albavisa.com/az/albaniya-sirket-qeydiyyati/',
  'https://albavisa.com/az/albaniya-aile-birlesme-vizesi/',
  'https://albavisa.com/az/albaniya-diplom-taninmasi/',
];

// ─── Setup instructions ───────────────────────────────────────────────────────

function printSetupInstructions() {
  console.log(`
╔══════════════════════════════════════════════════════════════════╗
║           FIRST-TIME SETUP — credentials.json missing           ║
╚══════════════════════════════════════════════════════════════════╝

One-time setup (5–10 minutes):

  1. Open: https://console.cloud.google.com/
     → Create a new project (call it "Alba Visa" or anything)

  2. In the left menu: APIs & Services → Library
     → Search "Google Search Console API" → Enable it

  3. APIs & Services → Credentials → Create Credentials
     → OAuth 2.0 Client ID
     → Application type: Desktop app
     → Name: Alba Visa GSC Tool
     → Click Create

  4. In the OAuth client dialog that appears:
     → Add Authorized redirect URI: http://localhost:3000/oauth2callback
     → Save

  5. Download the JSON file (the download icon on the right)
     → Rename it to: credentials.json
     → Move it to: gsc-tool/credentials.json  (this folder)

  6. Run this script again: node index.js

Note: Google may show an "unverified app" warning during the OAuth
screen. Click "Advanced" → "Go to Alba Visa GSC Tool (unsafe)" —
this is expected for personal developer apps that haven't been
submitted for Google's review.
`);
}

// ─── OAuth ────────────────────────────────────────────────────────────────────

async function authenticate() {
  const raw = JSON.parse(fs.readFileSync(CREDENTIALS_FILE, 'utf8'));
  const { client_id, client_secret } = raw.installed || raw.web;

  const oAuth2Client = new OAuth2Client(client_id, client_secret, REDIRECT_URI);

  // Reuse saved token if present and not expired
  if (fs.existsSync(TOKEN_FILE)) {
    const saved = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
    oAuth2Client.setCredentials(saved);

    // Refresh silently if the access token is stale
    if (saved.expiry_date && saved.expiry_date < Date.now() + 60_000) {
      try {
        const { credentials } = await oAuth2Client.refreshAccessToken();
        oAuth2Client.setCredentials(credentials);
        fs.writeFileSync(TOKEN_FILE, JSON.stringify(credentials, null, 2));
      } catch {
        // Token unrefreshable — delete it and fall through to full OAuth
        fs.unlinkSync(TOKEN_FILE);
      }
    }

    if (fs.existsSync(TOKEN_FILE)) {
      return oAuth2Client;
    }
  }

  // Full OAuth flow
  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent',
  });

  console.log('\nOpening browser for Google authorization...\n');
  openBrowser(authUrl);

  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      if (!req.url.startsWith('/oauth2callback')) return;

      const params = new URL(req.url, 'http://localhost:3000').searchParams;
      const code  = params.get('code');
      const error = params.get('error');

      res.writeHead(200, { 'Content-Type': 'text/html' });

      if (error) {
        res.end('<h2>Authorization cancelled. You can close this tab.</h2>');
        server.close();
        reject(new Error(`OAuth error: ${error}`));
        return;
      }

      res.end('<h2>Authorization complete. You can close this tab.</h2>');
      server.close();

      try {
        const { tokens } = await oAuth2Client.getToken(code);
        oAuth2Client.setCredentials(tokens);
        fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokens, null, 2));
        console.log('Authorized and token saved.\n');
        resolve(oAuth2Client);
      } catch (err) {
        reject(err);
      }
    });

    server.on('error', reject);
    server.listen(3000, () => {
      console.log('Waiting for authorization (browser should have opened)...');
      console.log('If the browser did not open, visit this URL manually:');
      console.log(authUrl + '\n');
    });
  });
}

function openBrowser(url) {
  const cmd =
    process.platform === 'win32' ? `start "" "${url}"` :
    process.platform === 'darwin' ? `open "${url}"` :
    `xdg-open "${url}"`;
  exec(cmd, (err) => {
    if (err) console.log(`Could not open browser automatically: ${err.message}`);
  });
}

// ─── Search Console actions ───────────────────────────────────────────────────

async function submitSitemap(auth) {
  const webmasters = google.webmasters({ version: 'v3', auth });
  process.stdout.write('Submitting sitemap... ');

  try {
    await webmasters.sitemaps.submit({
      siteUrl: SITE_URL,
      feedpath: SITEMAP_URL,
    });
    console.log('done.\n');
  } catch (err) {
    if (err.code === 403) {
      console.log('\n\n  Error: Permission denied.');
      console.log('  Make sure albavisa.com is verified in your Search Console account.');
      console.log('  Go to: https://search.google.com/search-console → Add Property');
      console.log('  Then run this script again.\n');
    } else {
      console.log(`\n  Failed: ${err.message}\n`);
    }
  }
}

async function checkIndexing(auth) {
  const sc = google.searchconsole({ version: 'v1', auth });

  console.log('Checking indexing status for all pages...\n');

  const verdictLabel = {
    PASS:        '✓ Indexed',
    FAIL:        '✗ Not indexed',
    NEUTRAL:     '~ Neutral',
    VERDICT_UNSPECIFIED: '? Unknown',
  };

  let indexed = 0;
  let notIndexed = 0;
  let errors = 0;

  for (const pageUrl of PAGES) {
    try {
      const res = await sc.urlInspection.index.inspect({
        requestBody: {
          inspectionUrl: pageUrl,
          siteUrl: SITE_URL,
        },
      });

      const result      = res.data.inspectionResult;
      const indexResult = result.indexStatusResult;
      const verdict     = indexResult.verdict;
      const state       = indexResult.coverageState || verdict;
      const crawled     = indexResult.lastCrawlTime
        ? new Date(indexResult.lastCrawlTime).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
        : 'never';

      const label = verdictLabel[verdict] || `? ${verdict}`;
      if (verdict === 'PASS') indexed++; else notIndexed++;

      console.log(`  ${label.padEnd(16)} ${pageUrl}`);
      console.log(`  ${''.padEnd(16)} ${state} · last crawled: ${crawled}`);
      console.log();

    } catch (err) {
      errors++;
      console.log(`  ? Error          ${pageUrl}`);
      console.log(`                   ${err.message}`);
      console.log();
    }
  }

  console.log('─'.repeat(60));
  console.log(`  ${indexed} indexed · ${notIndexed} not indexed · ${errors} errors`);

  if (notIndexed > 0) {
    console.log(`
  Tip: pages showing "Not indexed" are likely just waiting to be
  crawled. Submitting the sitemap (run: node index.js sitemap) tells
  Google to crawl them. New pages typically appear within 1–4 weeks.`);
  }

  console.log();
}

// ─── Entry point ─────────────────────────────────────────────────────────────

async function main() {
  console.log('\n═══════════════════════════════════════════');
  console.log('  Alba Visa — Google Search Console Tool  ');
  console.log('═══════════════════════════════════════════\n');

  if (!fs.existsSync(CREDENTIALS_FILE)) {
    printSetupInstructions();
    process.exit(0);
  }

  let auth;
  try {
    auth = await authenticate();
  } catch (err) {
    console.error(`\nAuthentication failed: ${err.message}\n`);
    process.exit(1);
  }

  const command = process.argv[2] || 'all';

  if (command !== 'check') {
    await submitSitemap(auth);
  }

  if (command !== 'sitemap') {
    await checkIndexing(auth);
  }
}

main().catch((err) => {
  console.error(`\nFatal error: ${err.message}\n`);
  process.exit(1);
});
