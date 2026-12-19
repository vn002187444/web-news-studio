/**
 * Post-deploy Playwright Smoke Test (Mobile 375x812 + Desktop 1440x900).
 * Verifies: HTTP 200, 0 uncaught page errors, 0 horizontal overflow,
 * 0 broken images (naturalWidth === 0), and Organization/WebSite JSON-LD.
 *
 * Run:
 *   BASE_URL=https://news.minds.io.vn node scripts/playwright-smoke.mjs
 */
import { chromium } from 'playwright';

const BASE_URL = (process.env.BASE_URL || 'https://news.minds.io.vn').replace(/\/+$/, '');

const TARGETS = [
  { name: 'vi-mobile-375', path: '/vi', viewport: { width: 375, height: 812 } },
  { name: 'en-mobile-375', path: '/en', viewport: { width: 375, height: 812 } },
  { name: 'vi-desktop-1440', path: '/vi', viewport: { width: 1440, height: 900 } },
];

async function checkPage(browser, target) {
  const context = await browser.newContext({
    viewport: target.viewport,
    userAgent:
      'Mozilla/5.0 (compatible; NewsStudioSmokeCI/1.0; +https://news.minds.io.vn)',
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const failedAssets = [];

  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Ignore optional third-party analytics / ad-blocked network noise
      if (!/googletagmanager|google-analytics|tradingview|binance/i.test(txt)) {
        consoleErrors.push(txt);
      }
    }
  });
  page.on('response', (res) => {
    const url = res.url();
    if (res.status() >= 400 && url.startsWith(BASE_URL)) {
      failedAssets.push({ url, status: res.status() });
    }
  });

  const url = `${BASE_URL}${target.path}`;
  const resp = await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
  const status = resp ? resp.status() : 0;
  await page.waitForTimeout(800);

  const metrics = await page.evaluate(() => {
    const imgs = Array.from(document.querySelectorAll('img'));
    const brokenImgs = imgs
      .filter((img) => img.complete && img.naturalWidth === 0)
      .map((img) => img.src);
    const jsonLdTypes = [];
    for (const el of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const parsed = JSON.parse(el.textContent || '{}');
        if (Array.isArray(parsed['@graph'])) {
          for (const node of parsed['@graph']) {
            if (node && node['@type']) jsonLdTypes.push(node['@type']);
          }
        } else if (parsed['@type']) {
          jsonLdTypes.push(parsed['@type']);
        }
      } catch {
        // ignore parse errors
      }
    }
    const firstArticleHref =
      Array.from(document.querySelectorAll('a[href]'))
        .map((a) => a.getAttribute('href') || '')
        .find((href) => /^\/vi\/[a-z0-9-]+\/[a-z0-9-]+$/i.test(href)) || null;

    return {
      title: document.title,
      h1: document.querySelector('h1')?.textContent?.trim()?.slice(0, 80) || '',
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      totalImgs: imgs.length,
      brokenImgs,
      jsonLdTypes,
      firstArticleHref,
    };
  });

  await context.close();

  const failures = [];
  if (status !== 200) failures.push(`HTTP ${status} (expected 200)`);
  if (pageErrors.length > 0) failures.push(`pageerror x${pageErrors.length}: ${pageErrors[0]}`);
  if (metrics.horizontalOverflow) {
    failures.push(`horizontal overflow (${metrics.scrollWidth}px > ${metrics.innerWidth}px)`);
  }
  if (metrics.brokenImgs.length > 0) {
    failures.push(`broken images x${metrics.brokenImgs.length}: ${metrics.brokenImgs[0]}`);
  }
  if (failedAssets.length > 0) {
    failures.push(`first-party 4xx/5xx x${failedAssets.length}: ${failedAssets[0].status} ${failedAssets[0].url}`);
  }
  if (!metrics.h1) failures.push('missing non-empty <h1>');
  if (target.path === '/vi' || target.path === '/en') {
    if (!metrics.jsonLdTypes.includes('Organization') || !metrics.jsonLdTypes.includes('WebSite')) {
      failures.push(`missing Organization/WebSite JSON-LD (got: ${metrics.jsonLdTypes.join(', ')})`);
    }
  }

  console.log(
    JSON.stringify({
      target: target.name,
      url,
      status,
      overflow: metrics.horizontalOverflow,
      imgs: `${metrics.totalImgs - metrics.brokenImgs.length}/${metrics.totalImgs}`,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      jsonLdTypes: metrics.jsonLdTypes,
      ok: failures.length === 0,
      failures,
    })
  );

  return { ok: failures.length === 0, failures, firstArticleHref: metrics.firstArticleHref };
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  let allOk = true;
  let articleHref = null;

  try {
    for (const target of TARGETS) {
      const res = await checkPage(browser, target);
      if (!res.ok) allOk = false;
      if (!articleHref && res.firstArticleHref) articleHref = res.firstArticleHref;
    }

    if (articleHref) {
      const artRes = await checkPage(browser, {
        name: 'article-mobile-375',
        path: articleHref,
        viewport: { width: 375, height: 812 },
      });
      if (!artRes.ok) allOk = false;
    }
  } finally {
    await browser.close();
  }

  if (!allOk) {
    console.error('❌ Playwright smoke test FAILED');
    process.exit(1);
  }
  console.log('✅ Playwright smoke test PASSED (375px mobile + 1440px desktop)');
}

main().catch((err) => {
  console.error('❌ Playwright smoke crash:', err);
  process.exit(1);
});
