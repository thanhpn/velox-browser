// Real Chromium E2E Smoke Verifier driving compiled native Rust `velox-desktop` binary
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import readline from 'node:readline';

const require = createRequire(import.meta.url);
const { chromium } = require('/Users/thanhpn/.npm/_npx/e41f203b7505f1fb/node_modules/playwright-core');

const repoRoot = '/Users/thanhpn/Documents/mbfs-dvc/velox-browser';
const rustBin = resolve(repoRoot, 'target/debug/velox-desktop');

async function run() {
  const proc = spawn(rustBin, ['--server-only', '--in-memory'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const baseUrl = await new Promise((resolveUrl, rejectUrl) => {
    const timer = setTimeout(() => rejectUrl(new Error('Timed out waiting for Rust host URL')), 15_000);
    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      if (line.startsWith('VELOX_RUST_HOST_URL=')) {
        clearTimeout(timer);
        resolveUrl(line.split('=')[1].trim());
      }
    });
    proc.stderr.on('data', (chunk) => process.stderr.write(chunk));
  });

  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('#velox-omnibox-input');

    // 1. Seeded State + Pre-DOM Bloom Adblock hit on /sandbox/welcome
    await page.waitForTimeout(400);
    const initial = await page.evaluate(async () => (await fetch('/api/state')).json());
    assert.equal(initial.spaces.length, 3, 'Expected 3 Spaces');
    assert.equal(initial.essentials.length, 4, 'Expected 4 Global Essentials');
    assert.ok(initial.blockedRequestsCount >= 1, 'Expected Rust L2 Bloom Shield block >= 1');

    // 2. 3 Theme states (Theo hệ thống unlabeled, Sáng, Tối) & 125% Font Scale
    const themeSel = page.locator('#shell-theme-select');
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-theme')), false);
    await themeSel.selectOption('light');
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'light');
    await themeSel.selectOption('dark');
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
    await themeSel.selectOption('system');
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-theme')), false);

    await page.locator('#shell-font-select').selectOption('xl');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), '20px');
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
      false,
      'Zero horizontal overflow at 125%',
    );
    await page.locator('#shell-font-select').selectOption('md');

    // 3. Glance 3-bullet TL;DR + Promote to Split
    await page.click('#btn-glance');
    await page.waitForSelector('#glance-overlay:not(.hidden)');
    assert.ok((await page.locator('#glance-tldr').textContent()).includes('•'));
    await page.click('#btn-glance-split');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#split-grid.split-2v').count(), 1);

    // 4. Hover-Edge Zen Compact Mode
    await page.click('#btn-rail-cycle'); // expanded -> collapsed
    await page.click('#btn-rail-cycle'); // collapsed -> horizontal
    await page.click('#btn-rail-cycle'); // horizontal -> zen-compact
    await page.waitForSelector('#zen-hotspot:not(.hidden)');
    await page.click('#btn-rail-cycle'); // back to expanded

    // 5. ChronoGit BLAKE3+Zstd Myers Diff & Spatial Canvas Semantic Zoom
    await page.click('#btn-chrono');
    await page.waitForSelector('.diff-add');
    await page.click('#btn-close-modal');

    await page.click('#btn-spatial');
    await page.waitForSelector('.spatial-viewport');
    await page.click('button[data-zoom="0.38"]');
    await page.click('button[data-zoom="1.0"]');
    await page.click('#btn-close-modal');

    // 6. BYOK Keychain onBlur validation (preserves input on error)
    await page.click('#btn-byok');
    await page.fill('#byok-key', 'short');
    await page.locator('#byok-key').blur();
    assert.ok((await page.locator('#byok-key-err').textContent()).includes('quá ngắn'));
    assert.equal(await page.locator('#byok-key').inputValue(), 'short');
    await page.fill('#byok-key', 'sk-proj-rust-e2e-verification-key-12345');
    await page.locator('#byok-key').blur();
    await page.click('#btn-byok-save');
    await page.waitForSelector('#byok-notice:not(.hidden)');
    await page.click('#btn-close-modal');

    // 7. Copilot Empty -> Lego UI FormulaSlider -> Error recovery -> Safety Gate
    await page.click('#btn-lego-demo');
    await page.waitForSelector('#lego-formula-range');
    await page.click('#btn-agent-run');
    await page.waitForSelector('#safety-gate-box:not(.hidden)');
    await page.click('#btn-reject-gate');
    await page.waitForSelector('#safety-gate-box', { state: 'hidden' });

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);

    console.log('VELOX_RUST_CHROMIUM_E2E_PASS', {
      spaces: initial.spaces.length,
      essentials: initial.essentials.length,
      blockedRequestsCount: initial.blockedRequestsCount,
      ramSavingsPct: initial.memoryReport.savingsPercent,
    });
  } finally {
    await browser.close();
    proc.kill('SIGINT');
  }
}

run().catch((err) => {
  console.error('VELOX_RUST_E2E_FAIL:', err);
  process.exit(1);
});
