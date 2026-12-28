import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = resolve('dist-production');
const manifest = JSON.parse(await readFile(join(root, 'route-manifest.json'), 'utf8'));
const routes = manifest.routes;
const routePaths = new Set(routes.map(({ route }) => normalizeRoute(route)));
const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.woff2':'font/woff2', '.xml':'application/xml; charset=utf-8' };

function normalizeRoute(value) {
  const pathname = new URL(value, 'https://audit.invalid').pathname.replace(/\/{2,}/g, '/');
  return pathname === '/' ? '/' : `${pathname.replace(/\/$/, '')}/`;
}

const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    let file = resolve(root, `.${pathname}`);
    if (file !== root && !file.startsWith(`${root}${sep}`)) throw new Error('Path outside production output');
    if (existsSync(file) && (await stat(file)).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file) && !extname(file)) file = join(file, 'index.html');
    const data = await readFile(file);
    response.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream' });
    response.end(data);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  }
});
server.listen(0, '127.0.0.1');
await new Promise((resolveListen) => server.once('listening', resolveListen));
const origin = `http://127.0.0.1:${server.address().port}`;
const browserPath = process.env.VIRSAPUR_BROWSER_PATH || [join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe'), join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google/Chrome/Application/chrome.exe')].find(existsSync);
const browser = await chromium.launch({ headless: true, ...(browserPath ? { executablePath: browserPath } : {}), args: ['--disable-gpu'] });
const report = { startedAt: new Date().toISOString(), routeCount: routes.length, viewports: [375, 768, 1440], routes: [], brokenInternalLinks: [], brokenImages: [], unnamedLinks: [], unlabelledFields: [], unnamedActions: [], responsiveOverflows: [], navigationFailures: [], emptyStateIssues: [] };
let next = 0;
const requestedWorkers = Number(process.env.VIRSAPUR_ROUTE_QA_WORKERS || 3);
const workerCount = Math.min(Math.max(1, Number.isInteger(requestedWorkers) ? requestedWorkers : 3), routes.length);

async function worker() {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1 });
  async function evaluateAfterRedirect(callback) {
    let lastError;
    for (let attempt = 0; attempt < 5; attempt++) {
      try { return await page.evaluate(callback); }
      catch (error) {
        lastError = error;
        if (!String(error?.message || error).includes('Execution context was destroyed')) throw error;
        await page.waitForTimeout(250);
      }
    }
    throw lastError;
  }
  while (next < routes.length) {
    const route = routes[next++].route;
    let response;
    try {
      response = await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForLoadState('load', { timeout: 7000 }).catch(() => {});
      // Some legacy routes are published as meta-refresh aliases. Let the browser
      // finish that canonical redirect before measuring or starting the next route.
      await page.waitForTimeout(350);
      await page.waitForLoadState('load', { timeout: 3000 }).catch(() => {});
      if (!response?.ok()) {
        report.navigationFailures.push({ route, status: response?.status() || 0 });
        continue;
      }
      const pageData = await evaluateAfterRedirect(() => {
        const links = [...document.querySelectorAll('a[href]')].map((anchor) => ({ href: anchor.href, raw: anchor.getAttribute('href'), name: (anchor.innerText || anchor.getAttribute('aria-label') || anchor.title || [...anchor.querySelectorAll('img[alt]')].map((img) => img.alt).join(' ')).trim() }));
        const actions = [...document.querySelectorAll('button, input[type="button"], input[type="submit"]')].filter((control) => !control.disabled).map((control) => ({ name: (control.innerText || control.value || control.getAttribute('aria-label') || control.title || '').trim(), type: control.type || control.tagName.toLowerCase() }));
        const fields = [...document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea')].map((control) => ({ name: control.name || control.id || control.type || control.tagName.toLowerCase(), labelled: Boolean(control.labels?.length || control.getAttribute('aria-label') || control.getAttribute('aria-labelledby') || control.title) }));
        const schedule = document.body.dataset.route === '/whats-on' ? { records: document.querySelectorAll('[data-collection] [data-record]').length, noUpcomingVisible: Boolean(document.querySelector('[data-no-upcoming-trips]:not([hidden])')), noMatchVisible: Boolean(document.querySelector('[data-collection-empty]:not([hidden])')) } : null;
        const images = [...document.querySelectorAll('img[src]')].map((image) => ({ src: image.getAttribute('src'), current: image.currentSrc || image.src }));
        return { links, images, actions, fields, schedule };
      });
      // Resize the actual viewport and measure layout after styles recalculate.
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: width < 500 ? 812 : 900 });
        const measurement = await evaluateAfterRedirect(() => new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve({
            width: innerWidth,
            scrollWidth: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0),
            clientWidth: document.documentElement.clientWidth,
          })));
        }));
        if (measurement.scrollWidth > measurement.width + 1) report.responsiveOverflows.push({ route, ...measurement });
      }
      for (const link of pageData.links) {
        if (!link.name) report.unnamedLinks.push({ source: route, href: link.raw });
        const raw = link.raw || '';
        if (!raw || raw.startsWith('#') || /^(?:mailto:|tel:|javascript:|data:)/i.test(raw)) continue;
        const target = new URL(link.href);
        if (target.origin !== origin) continue;
        if (target.pathname.startsWith('/api/')) continue;
        const normalized = normalizeRoute(target.pathname);
        if (routePaths.has(normalized)) continue;
        if (extname(target.pathname)) {
          const linkedFile = resolve(root, `.${decodeURIComponent(target.pathname)}`);
          if (!linkedFile.startsWith(`${root}${sep}`) || !existsSync(linkedFile)) report.brokenInternalLinks.push({ source: route, href: raw, target: target.pathname });
        } else {
          report.brokenInternalLinks.push({ source: route, href: raw, target: normalized });
        }
      }
      for (const field of pageData.fields) if (!field.labelled) report.unlabelledFields.push({ route, field: field.name });
      for (const image of pageData.images) {
        const target = new URL(image.current || image.src, origin);
        if (target.origin !== origin || !target.pathname.startsWith('/')) continue;
        const imageFile = resolve(root, `.${decodeURIComponent(target.pathname)}`);
        if (!imageFile.startsWith(`${root}${sep}`) || !existsSync(imageFile)) report.brokenImages.push({ source: route, src: image.src, target: target.pathname });
      }
      for (const action of pageData.actions) if (!action.name) report.unnamedActions.push({ route, type: action.type });
      if (pageData.schedule) {
        const expectedNoUpcoming = pageData.schedule.records === 0;
        if (pageData.schedule.noUpcomingVisible !== expectedNoUpcoming || pageData.schedule.noMatchVisible === expectedNoUpcoming) report.emptyStateIssues.push({ route, ...pageData.schedule });
      }
      report.routes.push(route);
    } catch (error) {
      report.navigationFailures.push({ route, error: String(error?.message || error) });
    }
  }
  await page.close();
}

try {
  await Promise.all(Array.from({ length: workerCount }, worker));
} finally {
  await browser.close();
  await new Promise((resolveClose) => server.close(resolveClose));
}

report.finishedAt = new Date().toISOString();
report.passed = report.routes.length === report.routeCount && report.navigationFailures.length === 0 && report.responsiveOverflows.length === 0 && report.brokenInternalLinks.length === 0 && report.brokenImages.length === 0 && report.unnamedLinks.length === 0 && report.unlabelledFields.length === 0 && report.unnamedActions.length === 0 && report.emptyStateIssues.length === 0;
const output = resolve('qa-artifacts/full-route-responsive-report.json');
await (await import('node:fs/promises')).mkdir(resolve('qa-artifacts'), { recursive: true });
await (await import('node:fs/promises')).writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ passed: report.passed, visited: report.routes.length, routes: report.routeCount, viewportsPerRoute: report.viewports.length, responsiveOverflows: report.responsiveOverflows.slice(0, 40), responsiveOverflowCount: report.responsiveOverflows.length, brokenInternalLinks: report.brokenInternalLinks.slice(0, 40), brokenInternalLinkCount: report.brokenInternalLinks.length, brokenImages: report.brokenImages.slice(0, 40), brokenImageCount: report.brokenImages.length, unnamedLinks: report.unnamedLinks.slice(0, 40), unnamedLinkCount: report.unnamedLinks.length, unlabelledFields: report.unlabelledFields.slice(0, 40), unlabelledFieldCount: report.unlabelledFields.length, navigationFailures: report.navigationFailures.slice(0, 30), navigationFailureCount: report.navigationFailures.length, unnamedActionCount: report.unnamedActions.length, emptyStateIssues: report.emptyStateIssues, report: output }, null, 2));
if (!report.passed) process.exitCode = 1;
