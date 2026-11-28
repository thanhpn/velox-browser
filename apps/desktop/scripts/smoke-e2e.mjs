import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const desktopRoot = resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const playwrightPath = [
  resolve(desktopRoot, '../../node_modules/playwright-core'),
  '/Users/thanhpn/.npm/_npx/e41f203b7505f1fb/node_modules/playwright-core',
].find((p) => existsSync(p));

if (!playwrightPath) {
  throw new Error('Could not locate playwright-core to launch Electron smoke E2E.');
}

const { _electron: electron } = require(playwrightPath);
const electronExecutable = require(resolve(desktopRoot, 'node_modules/electron'));

async function findShellWindow(electronApp, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const win of electronApp.windows()) {
      if (win.url().includes('dist-renderer/index.html')) {
        return win;
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  const urls = electronApp.windows().map((w) => w.url());
  throw new Error(`Timed out finding shell window (dist-renderer/index.html). Open windows: ${urls.join(', ')}`);
}

async function run() {
  const userDataDir = mkdtempSync(join(tmpdir(), 'velox-e2e-'));
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  childEnv.VELOX_USER_DATA_DIR = userDataDir;
  childEnv.VELOX_HIDE_WINDOW = '1';

  const electronApp = await electron.launch({
    executablePath: electronExecutable,
    args: [resolve(desktopRoot, 'dist-main/main/main.js')],
    env: childEnv,
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const page = await findShellWindow(electronApp);
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.waitForSelector('#velox-omnibox-input', { timeout: 15_000 });

    // 1. Verify initial seeded state & real Chromium WebContentsView adblock
    const initialState = await page.evaluate(async () => window.velox.getState());
    assert.equal(initialState.spaces.length, 3, 'Expected 3 seeded Spaces');
    assert.equal(initialState.essentials.length, 4, 'Expected 4 Global Essentials');
    assert.ok(initialState.memoryReport.savingsPercent > 35, 'Expected positive RAM savings report');
    assert.ok(initialState.memoryReport.veloxRamMb < initialState.memoryReport.traditionalRamMb);

    await page.waitForTimeout(800);
    const afterLoad = await page.evaluate(async () => window.velox.getState());
    assert.ok(
      afterLoad.blockedRequestsCount >= 1,
      `Expected Pre-DOM Bloom Adblock to block /welcome tracker, got ${afterLoad.blockedRequestsCount}`,
    );

    // 2. Verify 3 Theme States (Theo hệ thống unlabeled, Sáng, Tối), 5 Personas & 125% Font Scale
    const themeSelect = page.locator('#shell-theme-select');
    assert.equal(
      await page.evaluate(() => document.documentElement.hasAttribute('data-theme')),
      false,
      'Theo hệ thống must NOT set data-theme attribute',
    );
    await themeSelect.selectOption('light');
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'light');
    await themeSelect.selectOption('dark');
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
    await themeSelect.selectOption('system');
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-theme')), false);

    await page.locator('#shell-font-select').selectOption('xl');
    const fontSize = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
    assert.equal(fontSize, '20px', 'Expected 125% (20px) root font scale');
    const overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert.equal(overflowX, false, 'Expected zero horizontal overflow at 125% font scale');
    await page.locator('#shell-font-select').selectOption('md');

    // 3. Verify Glance Preview & Split-View & ChronoGit Modal hiding native views
    await page.getByRole('button', { name: 'Glance Preview' }).click();
    await page.waitForTimeout(400);
    const glanceOpenState = await page.evaluate(async () => window.velox.getState());
    assert.equal(glanceOpenState.glance.open, true);
    await page.getByRole('button', { name: 'Đóng Glance' }).click();

    await page.getByRole('button', { name: 'ChronoGit' }).click();
    await page.waitForSelector('[aria-label="ChronoGit & Session Branching"]');
    const modalState = await page.evaluate(async () => window.velox.getState());
    assert.equal(
      modalState.nativeViewsVisible,
      false,
      'Native WebContentsView MUST hide while modal overlay is open',
    );
    const diffAddCount = await page.locator('.diff-add').count();
    assert.ok(diffAddCount >= 1, 'Expected Myers Diff + hunk lines visible in ChronoGit');
    await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();

    // 4. Verify Spatial Canvas Semantic Zoom
    await page.getByRole('button', { name: 'Canvas ⌘M' }).click();
    await page.waitForSelector('[aria-label="Spatial Canvas ⌘M"]');
    await page.getByRole('button', { name: 'Toàn cảnh (0.38x)' }).click();
    await page.getByRole('button', { name: 'Chi tiết (1.0x)' }).click();
    await page.getByRole('button', { name: 'Đóng Canvas' }).click();

    // 5. Verify BYOK Keychain Vault onBlur validation & storage
    await page.getByRole('button', { name: 'BYOK Vault' }).click();
    await page.waitForSelector('[aria-label="BYOK Keychain & Ngân sách AI"]');
    await page.locator('#byok-key').fill('short');
    await page.locator('#byok-key').blur();
    assert.ok((await page.locator('.form-error').textContent())?.includes('quá ngắn'));
    assert.equal(await page.locator('#byok-key').inputValue(), 'short', 'onBlur validation must preserve input');
    await page.locator('#byok-key').fill('sk-proj-e2e-verification-key-123456');
    await page.locator('#byok-key').blur();
    await page.getByRole('button', { name: 'Lưu khoá vào Keychain' }).click();
    await page.waitForSelector('text=OS Keychain');
    await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();

    // 6. Verify Copilot Lego UI FormulaSlider + Safety Gate on /checkout
    await page.getByRole('button', { name: 'So sánh RAM & Giá (Lego UI)' }).click();
    await page.waitForSelector('#lego-formula-range', { timeout: 10_000 });

    const tabs = (await page.evaluate(async () => window.velox.getState())).tabs;
    const checkoutTab = tabs.find((t) => t.url.includes('/checkout'));
    assert.ok(checkoutTab, 'Expected seeded /checkout tab');
    await page.evaluate(async (id) => window.velox.activateTab(id), checkoutTab.id);
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Chạy Agent WebMCP' }).click();
    await page.waitForSelector('[aria-label="Cổng Phanh An Toàn"]', { timeout: 8000 });
    await page.getByRole('button', { name: 'Từ chối & giữ nguyên' }).click();

    // 7. Verify Mandatory Loading & Error UI states
    const stateToggleBtn = page.locator('button', { hasText: 'Trạng thái UI:' });
    await stateToggleBtn.click(); // normal -> loading
    await page.waitForSelector('[aria-label="Đang tải dữ liệu AI"]');
    await stateToggleBtn.click(); // loading -> empty
    await stateToggleBtn.click(); // empty -> error
    await page.waitForSelector('text=[AI_LOCAL_DAEMON_OFFLINE]');

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

    console.log('VELOX_E2E_PASS', {
      spaces: initialState.spaces.length,
      essentials: initialState.essentials.length,
      blockedRequestsCount: afterLoad.blockedRequestsCount,
      ramSavingsPct: initialState.memoryReport.savingsPercent,
      diffAddCount,
    });
  } finally {
    await electronApp.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('VELOX_E2E_FAIL:', err);
  process.exit(1);
});
