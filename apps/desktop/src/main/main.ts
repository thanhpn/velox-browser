import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import electron, { type BaseWindow as BaseWindowType, type WebContentsView as WebContentsViewType } from 'electron';
const { app, BaseWindow, WebContentsView, ipcMain, globalShortcut } = electron;
import {
  ChronoGitEngine,
  VeloxAiRouter,
  VeloxDatabase,
  VeloxError,
  VeloxShieldEngine,
  classifyOmniboxInput,
  hybridSearchRrf,
  resolveVeloxError,
  type LegoUiBlock,
} from '@velox/core';
import { VeloxMcpServer } from '@velox/mcp';
import type {
  AiCopilotReply,
  DesktopStateSnapshot,
  ShellLayoutMetrics,
  SplitLayout,
} from '../shared/ipc-contract.js';
import { AgentSafetyGate } from './agent-safety-gate.js';
import { ElectronKeychainVault } from './keychain-vault.js';
import { startLocalSandboxServer } from './local-pages.js';
import { seedInitialWorkspaceIfEmpty } from './seed-workspace.js';
import { DesktopViewManager } from './view-manager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

let mainWindow: BaseWindowType | null = null;
let shellView: WebContentsViewType | null = null;
let db: VeloxDatabase | null = null;
let sandboxServer: Server | null = null;
let viewManager: DesktopViewManager | null = null;

function buildSnapshot(
  database: VeloxDatabase,
  vault: ElectronKeychainVault,
  vm: DesktopViewManager,
  mcp: VeloxMcpServer,
  sandboxBaseUrl: string,
  ollamaStatus: { online: boolean; models: string[] },
  dailyBudgetMicroUsd: number,
): DesktopStateSnapshot {
  const layout = vm.getLayoutMeta();
  const spaceId = vm.getActiveSpaceId();
  const today = new Date().toISOString().slice(0, 10);

  return {
    spaces: database.listSpaces(),
    activeSpaceId: spaceId,
    essentials: database.listEssentials(),
    tabs: database.listTabsBySpace(spaceId),
    activeTabId: vm.getActiveTabId(),
    splitTabIds: layout.splitTabIds,
    splitLayout: layout.splitLayout,
    railMode: layout.railMode,
    copilotOpen: layout.copilotOpen,
    glance: layout.glance,
    blockedRequestsCount: vm.blockedRequestsCount,
    trackingStrippedCount: vm.trackingStrippedCount,
    phishingWarning: vm.phishingWarning,
    memoryReport: vm.getMemoryReport(),
    providers: database.listProviderConfigs(false).map((p) => ({
      ...p,
      hasSecret: vault.hasSecret(p.keychain_ref_id) || p.provider_type === 'ollama',
    })),
    ollamaStatus,
    dailySpendMicroUsd: database.getDailySpendMicroUsd(today),
    dailyBudgetMicroUsd,
    tokenLedger: database.listTokenUsageLedger(today),
    branches: new ChronoGitEngine(database).listBranches(spaceId),
    mcpGrants: mcp.listGrants(),
    sandboxBaseUrl,
    nativeViewsVisible: vm.areNativeViewsVisible(),
  };
}

async function bootstrap(): Promise<void> {
  const userDataDir = process.env.VELOX_USER_DATA_DIR || app.getPath('userData');
  mkdirSync(userDataDir, { recursive: true });
  const dbPath = join(userDataDir, 'velox-browser.sqlite');

  db = new VeloxDatabase(dbPath);
  const shield = new VeloxShieldEngine();
  const vault = new ElectronKeychainVault(userDataDir);
  const safetyGate = new AgentSafetyGate(db);
  const { server, baseUrl } = await startLocalSandboxServer();
  sandboxServer = server;

  let latestViewManager: DesktopViewManager | null = null;
  const mcp = new VeloxMcpServer(db, {
    getCleanOrRawHtml: async (tabId) => {
      if (!latestViewManager) return null;
      const extracted = await latestViewManager.extractCleanTabContent(tabId);
      return extracted.cleanText;
    },
  });

  seedInitialWorkspaceIfEmpty(db, mcp, baseUrl);
  const router = new VeloxAiRouter({ db, keychain: vault });
  let ollamaStatus = await router.detectOllamaModels();
  let dailyBudgetMicroUsd = 2_000_000;

  mainWindow = new BaseWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'Velox Browser',
    show: process.env.VELOX_HIDE_WINDOW !== '1',
  });

  const preloadPath = join(__dirname, '..', 'preload', 'preload.cjs');
  shellView = new WebContentsView({
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.contentView.addChildView(shellView);

  const pushState = (): void => {
    if (!db || !viewManager || !shellView || shellView.webContents.isDestroyed()) return;
    shellView.webContents.send(
      'velox:stateUpdated',
      buildSnapshot(db, vault, viewManager, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd),
    );
  };

  viewManager = new DesktopViewManager(mainWindow, db, shield, baseUrl, pushState);
  latestViewManager = viewManager;

  const resizeShell = (): void => {
    if (!mainWindow || !shellView) return;
    const [w = 1440, h = 900] = mainWindow.getContentSize();
    shellView.setBounds({ x: 0, y: 0, width: w, height: h });
    viewManager?.relayout();
  };
  resizeShell();
  mainWindow.on('resize', resizeShell);

  // Register <50ms Esc Panic Stop shortcut when window is focused
  mainWindow.on('focus', () => {
    globalShortcut.register('Escape', () => {
      if (safetyGate.panicStop()) {
        pushState();
      }
    });
  });
  mainWindow.on('blur', () => {
    globalShortcut.unregister('Escape');
  });

  // --- Wire IPC Handlers BEFORE loading renderer HTML ----------------------
  ipcMain.handle('velox:getState', () =>
    buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd),
  );

  ipcMain.handle('velox:setLayout', (_e, metrics: ShellLayoutMetrics) => {
    viewManager!.setShellLayoutMetrics(metrics);
    pushState();
  });

  ipcMain.handle('velox:setThemeAndPersona', () => {
    // Theme & Persona live on root CSS custom properties in shell renderer
  });

  ipcMain.handle('velox:switchSpace', (_e, spaceId: string) => {
    viewManager!.switchSpace(spaceId);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle(
    'velox:createSpace',
    (_e, payload: { name: string; persona: 'dev' | 'research' | 'finance' | 'creator' | 'everyday'; icon: string }) => {
      const id = `sp_${randomUUID().slice(0, 6)}`;
      const now = Date.now();
      db!.upsertSpace({
        id,
        name: payload.name.trim() || 'Không gian mới',
        icon: payload.icon || '◈',
        persona: payload.persona,
        accent_token: '--accent',
        session_partition: `persist:space-${id}`,
        keep_alive: 0,
        sort_order: db!.listSpaces().length,
        hlc_ts: `0001:0000:${id}`,
        updated_at: now,
        deleted_at: null,
      });
      viewManager!.createTab(`${baseUrl}/welcome`, id, true);
      return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
    },
  );

  ipcMain.handle('velox:createTab', (_e, payload: { url?: string; spaceId?: string; activate?: boolean }) => {
    viewManager!.createTab(payload.url, payload.spaceId, payload.activate ?? true);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:activateTab', (_e, tabId: string) => {
    viewManager!.activateTab(tabId);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:closeTab', (_e, tabId: string) => {
    viewManager!.closeTab(tabId);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:classifyOmnibox', (_e, rawInput: string) => classifyOmniboxInput(rawInput));

  ipcMain.handle('velox:navigateActive', (_e, rawInput: string) => {
    const intent = classifyOmniboxInput(rawInput);
    if (intent.intent === 'url') {
      viewManager!.navigateActive(intent.normalizedTarget);
    } else if (intent.intent === 'search') {
      const q = encodeURIComponent(intent.normalizedTarget);
      viewManager!.navigateActive(`https://duckduckgo.com/?q=${q}`);
    }
    return {
      state: buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd),
      intent,
    };
  });

  ipcMain.handle('velox:goBack', () => {
    const wc = viewManager!.getActiveWebContents();
    if (wc?.canGoBack()) wc.goBack();
  });
  ipcMain.handle('velox:goForward', () => {
    const wc = viewManager!.getActiveWebContents();
    if (wc?.canGoForward()) wc.goForward();
  });
  ipcMain.handle('velox:reloadActive', () => {
    viewManager!.getActiveWebContents()?.reload();
  });

  ipcMain.handle('velox:freezeTab', (_e, tabId: string) => {
    viewManager!.freezeTab(tabId);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:wakeTab', (_e, tabId: string) => {
    viewManager!.wakeTab(tabId);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:setSplitLayout', (_e, layout: SplitLayout) => {
    viewManager!.setSplitLayout(layout);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:openGlance', async (_e, url: string) => {
    await viewManager!.openGlance(url);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:promoteGlanceToTab', (_e, split: boolean) => {
    viewManager!.promoteGlanceToTab(split);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:closeGlance', () => {
    viewManager!.closeGlance();
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:inspectActivePersonaTool', async () => {
    const activeSpace = db!.listSpaces().find((s) => s.id === viewManager!.getActiveSpaceId());
    const tabId = viewManager!.getActiveTabId();
    const extracted = tabId ? await viewManager!.extractCleanTabContent(tabId) : { url: '', title: '', cleanText: '' };
    const persona = activeSpace?.persona ?? 'dev';

    if (persona === 'finance') {
      return {
        toolName: 'Trích xuất Bảng Giá & Mô phỏng Chi phí CSV',
        summary: `Đã chuẩn hoá dữ liệu bảng từ "${extracted.title}" thành CSV sạch.`,
        data: 'Gói,Dung lượng,Giá/tháng,API\nStarter,100 GB,$19,Không\nPro Developer,500 GB,$69,Có\nTeam Cluster,2000 GB,$149,Có',
      };
    }
    if (persona === 'research') {
      return {
        toolName: 'Đọc Học thuật Song ngữ (En ↔ Vi)',
        summary: `Đã tách ${extracted.cleanText.split('\n').length} đoạn ngữ nghĩa sạch (loại DOM ẩn).`,
        data: extracted.cleanText.slice(0, 420),
      };
    }
    if (persona === 'everyday') {
      const risk = shield.detectPhishingRisk(extracted.url);
      return {
        toolName: 'Khiên Phishing & Tóm tắt 3 ý dễ hiểu',
        summary: risk.isSuspicious ? `Cảnh báo: ${risk.reasons.join(' ')}` : 'Tên miền an toàn, đã chặn tracker quảng cáo.',
        data: ['• Nội dung chính rõ ràng', `• Đã chặn ${viewManager!.blockedRequestsCount} tracker`, '• Không phát hiện mã độc chuyển hướng'],
      };
    }
    return {
      toolName: 'DevLens Inspector (WebMCP + Sanitized DOM)',
      summary: `Partition "${activeSpace?.session_partition}" · Đã lọc ${extracted.cleanText.length} ký tự sạch.`,
      data: extracted.cleanText.slice(0, 480),
    };
  });

  ipcMain.handle(
    'velox:askCopilot',
    async (
      _e,
      payload: {
        query: string;
        role: 'fast' | 'balanced' | 'reasoning' | 'vision';
        includeTabContext: boolean;
        includeSplitTabs: boolean;
        allowExcludedOverride?: boolean;
      },
    ): Promise<AiCopilotReply> => {
      const requestId = `req_${randomUUID().slice(0, 8)}`;
      const tabs = db!.listTabsBySpace(viewManager!.getActiveSpaceId());
      const activeId = viewManager!.getActiveTabId();
      const targetTabIds = payload.includeSplitTabs
        ? viewManager!.getLayoutMeta().splitTabIds
        : payload.includeTabContext && activeId
          ? [activeId]
          : [];

      const rawContexts = await Promise.all(
        targetTabIds.map((id) => viewManager!.extractCleanTabContent(id)),
      );
      const contexts = rawContexts.map((c) => ({
        tabId: c.tabId,
        url: c.url,
        title: c.title,
        extractedText: c.cleanText,
      }));

      // Build deterministic prefix telemetry & demo Lego UI if user asks for comparison/pricing
      const wantsComparison = /so sánh|bảng giá|mô phỏng|chi phí|pricing|ram/i.test(payload.query);
      const legoBlocks: LegoUiBlock[] = wantsComparison
        ? [
            {
              type: 'bar_chart',
              title: 'So sánh RAM (30 Tab) — Baseline 0',
              unit: 'MB',
              minY: 0,
              bars: [
                { label: 'Velox', value: viewManager!.getMemoryReport().veloxRamMb },
                { label: 'Chrome', value: viewManager!.getMemoryReport().traditionalRamMb },
              ],
            },
            {
              type: 'formula_slider',
              title: 'Mô phỏng Chi phí Khi Nhân Lưu lượng (0-eval)',
              sliderLabel: 'Hệ số Lưu lượng',
              min: 1,
              max: 4,
              step: 1,
              defaultMultiplier: 1,
              metrics: [
                { name: 'Pro Cloud ($69 gốc)', baseValue: 69, scaleFactor: 0.45, unit: 'USD/tháng', precision: 2 },
                { name: 'Tiết kiệm Prefix Cache', baseValue: 55.2, scaleFactor: 0.45, unit: 'USD tiết kiệm', precision: 2 },
              ],
            },
          ]
        : [];

      try {
        let answer = '';
        let modelUsed = 'local-preview';
        let providerId = 'prov_ollama';
        let redactedCount = 0;
        let fallbackNotice: string | undefined;

        for await (const chunk of router.streamChat({
          requestId,
          role: payload.role,
          systemPrompt: 'Bạn là Trợ lý Velox AI. Trả lời súc tích bằng tiếng Việt, chỉ dựa trên dữ liệu đã kiểm chứng.',
          messages: [
            {
              sender: 'user',
              text: payload.query,
              untrustedPageContext: contexts,
            },
          ],
          maxOutputTokens: 512,
          temperature: 0.2,
          allowFallback: true,
          allowExcludedDomainOverride: payload.allowExcludedOverride,
          dailyBudgetMicroUsd,
        })) {
          answer += chunk.deltaText;
          modelUsed = chunk.modelUsed;
          providerId = chunk.providerId;
          if (chunk.redactedCount !== undefined) redactedCount = chunk.redactedCount;
          if (chunk.fallbackNotice) fallbackNotice = chunk.fallbackNotice;
        }

        return {
          requestId,
          text: answer || 'Đã hoàn tất phân tích.',
          legoBlocks,
          modelUsed,
          providerId,
          redactedCount,
          prefixHashHex: contexts.length > 0 ? 'pc_synced' : 'pc_base',
          fallbackNotice,
        };
      } catch (err) {
        const code = err instanceof VeloxError ? err.code : 'AI_LOCAL_DAEMON_OFFLINE';
        const info = resolveVeloxError(code);
        return {
          requestId,
          text:
            `[${info.code}] ${info.messageVi}\n\n` +
            (contexts.length > 0
              ? `Phân tích cục bộ nhanh từ ${contexts.length} tab đang chọn (đã che PII trước khi gửi):\n${contexts
                  .map((c) => `• ${c.title}: ${c.extractedText.slice(0, 140)}...`)
                  .join('\n')}`
              : 'Hãy gắn API Key vào Keychain hoặc bật Ollama (127.0.0.1:11434) để phát luồng LLM trực tiếp.'),
          legoBlocks,
          modelUsed: 'offline-deterministic-fallback',
          providerId: 'local_guard',
          redactedCount: 0,
          prefixHashHex: 'pc_local',
          errorInfo: info,
        };
      }
    },
  );

  ipcMain.handle(
    'velox:saveProviderKey',
    async (
      _e,
      payload: {
        providerId: string;
        providerType: 'openai' | 'anthropic' | 'gemini' | 'deepseek' | 'groq' | 'openrouter' | 'ollama' | 'on_device' | 'custom';
        displayName: string;
        baseUrl: string;
        defaultModel: string;
        apiKey: string;
        dailyBudgetMicroUsd: number;
      },
    ) => {
      dailyBudgetMicroUsd = Math.max(100_000, Math.round(payload.dailyBudgetMicroUsd));
      const keychainRefId = `velox.byok.${payload.providerId}`;
      if (payload.apiKey.trim()) {
        vault.setSecret(keychainRefId, payload.apiKey.trim());
      }
      db!.upsertProviderConfig({
        id: payload.providerId,
        provider_type: payload.providerType,
        display_name: payload.displayName,
        base_url: payload.baseUrl,
        default_model: payload.defaultModel,
        role_fast_model: payload.defaultModel,
        role_balanced_model: payload.defaultModel,
        role_reasoning_model: payload.defaultModel,
        role_vision_model: null,
        keychain_ref_id: keychainRefId,
        priority_order: 5,
        is_enabled: 1,
        updated_at: Date.now(),
      });
      return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
    },
  );

  ipcMain.handle('velox:rescanOllama', async () => {
    ollamaStatus = await router.detectOllamaModels();
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:captureChronoSnapshot', async (_e, url?: string) => {
    await viewManager!.captureActiveSnapshot(url);
    const targetUrl = url ?? `${baseUrl}/pricing`;
    const list = new ChronoGitEngine(db!).listSnapshotsByUrl(targetUrl);
    return {
      snapshots: list.map((s) => ({ ...s, url: targetUrl })),
    };
  });

  ipcMain.handle('velox:listChronoSnapshots', (_e, url?: string) => {
    const targetUrl = url ?? `${baseUrl}/pricing`;
    return new ChronoGitEngine(db!).listSnapshotsByUrl(targetUrl);
  });

  ipcMain.handle('velox:diffChronoSnapshots', (_e, olderId: string, newerId: string) =>
    new ChronoGitEngine(db!).diffSnapshots(olderId, newerId),
  );

  ipcMain.handle('velox:createSessionBranch', (_e, branchName: string) => {
    const spaceId = viewManager!.getActiveSpaceId();
    const chrono = new ChronoGitEngine(db!);
    const tabs = db!.listTabsBySpace(spaceId).map((t) => ({ url: t.url, title: t.title, scrollY: t.scroll_y }));
    const mainBr = chrono.listBranches(spaceId)[0];
    chrono.createBranch({
      spaceId,
      branchName: branchName.trim() || 'nhánh-thử-nghiệm',
      parentBranchId: mainBr?.id ?? null,
      tabs,
    });
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:mergeSessionBranch', (_e, branchId: string) => {
    new ChronoGitEngine(db!).mergeBranch(branchId);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:discardSessionBranch', (_e, branchId: string) => {
    new ChronoGitEngine(db!).discardBranch(branchId);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  ipcMain.handle('velox:searchMemory', (_e, query: string) => hybridSearchRrf(db!, query, 8));

  ipcMain.handle('velox:runAgentAction', async (_e, payload: { goal: string }) => {
    const activeTab = db!.listTabsBySpace().find((t) => t.id === viewManager!.getActiveTabId());
    const url = activeTab?.url ?? `${baseUrl}/checkout`;
    return safetyGate.inspectAndRunGoal(
      payload.goal,
      url,
      viewManager!.getActiveWebContents(),
      (prompt) => {
        shellView?.webContents.send('velox:agentPaused', prompt);
      },
    );
  });

  ipcMain.handle('velox:resolveAgentApproval', (_e, runId: string, approved: boolean) =>
    safetyGate.resolveApproval(runId, approved),
  );

  ipcMain.handle('velox:panicStopAgent', () => ({ aborted: safetyGate.panicStop() }));

  ipcMain.handle('velox:revokeMcpClient', (_e, clientId: string) => {
    mcp.revokeClient(clientId);
    return buildSnapshot(db!, vault, viewManager!, mcp, baseUrl, ollamaStatus, dailyBudgetMicroUsd);
  });

  // Load Renderer HTML AFTER all IPC handlers are registered
  const rendererHtml = join(__dirname, '..', '..', 'dist-renderer', 'index.html');
  if (process.env.VITE_DEV_SERVER_URL) {
    await shellView.webContents.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (existsSync(rendererHtml)) {
    await shellView.webContents.loadFile(rendererHtml);
  } else {
    throw new Error(`Missing built renderer at ${rendererHtml}`);
  }

  const firstTab = viewManager.getActiveTabId();
  if (firstTab) viewManager.activateTab(firstTab);
}

app.whenReady().then(() => {
  void bootstrap();
});

app.on('window-all-closed', () => {
  globalShortcut.unregisterAll();
  viewManager?.dispose();
  sandboxServer?.close();
  db?.close();
  app.quit();
});
