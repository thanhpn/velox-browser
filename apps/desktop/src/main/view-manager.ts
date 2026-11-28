import { randomUUID } from 'node:crypto';
import electron, { type BaseWindow as BaseWindowType, type WebContentsView as WebContentsViewType } from 'electron';

const { WebContentsView, session } = electron;
import {
  ChronoGitEngine,
  VeloxDatabase,
  VeloxShieldEngine,
  buildGuardMask,
  computeMemoryBudgetReport,
  evaluateTabFreezeScore,
  indexPageEmbedding,
  redactSensitiveText,
  sanitizeHtmlToCleanText,
  type TabStateRecord,
} from '@velox/core';
import type {
  DesktopStateSnapshot,
  GlanceState,
  RailMode,
  ShellLayoutMetrics,
  SplitLayout,
} from '../shared/ipc-contract.js';

export class DesktopViewManager {
  private readonly views = new Map<string, WebContentsViewType>();
  private readonly hookedPartitions = new Set<string>();
  private glanceView: WebContentsViewType | null = null;
  private glanceState: GlanceState = { open: false, url: '', title: '', tldrBullets: [] };

  private activeSpaceId = 'sp_dev';
  private activeTabId: string | null = null;
  private splitTabIds: string[] = [];
  private splitLayout: SplitLayout = 'single';
  private layoutMetrics: ShellLayoutMetrics = {
    railMode: 'expanded',
    copilotOpen: true,
    topBarHeight: 54,
    overlayOpen: false,
  };

  public blockedRequestsCount = 0;
  public trackingStrippedCount = 0;
  public phishingWarning: { isSuspicious: boolean; reasons: string[] } | null = null;

  constructor(
    private readonly win: BaseWindowType,
    private readonly db: VeloxDatabase,
    private readonly shield: VeloxShieldEngine,
    private readonly sandboxBaseUrl: string,
    private readonly onStateChanged: () => void,
  ) {
    const spaces = this.db.listSpaces();
    if (spaces[0]) this.activeSpaceId = spaces[0].id;
    const tabs = this.db.listTabsBySpace(this.activeSpaceId);
    const firstActive = tabs.find((t) => t.is_frozen === 0) ?? tabs[0];
    if (firstActive) {
      this.activeTabId = firstActive.id;
      this.splitTabIds = [firstActive.id];
    }
  }

  getActiveSpaceId(): string {
    return this.activeSpaceId;
  }

  getActiveTabId(): string | null {
    return this.activeTabId;
  }

  getActiveWebContents(): Electron.WebContents | null {
    if (!this.activeTabId) return null;
    return this.views.get(this.activeTabId)?.webContents ?? null;
  }

  areNativeViewsVisible(): boolean {
    if (this.layoutMetrics.overlayOpen || this.glanceState.open) {
      return Array.from(this.views.values()).some((v) => v.getVisible());
    }
    return true;
  }

  private ensureSessionAdblockHook(partition: string): void {
    if (this.hookedPartitions.has(partition)) return;
    this.hookedPartitions.add(partition);
    const ses = session.fromPartition(partition);
    ses.webRequest.onBeforeRequest((details, callback) => {
      const rule = this.db.getDomainRule(details.referrer || details.url);
      const match = this.shield.matchRequest(details.url, details.referrer ?? '', rule);
      if (match.blocked) {
        this.blockedRequestsCount += 1;
        this.onStateChanged();
        callback({ cancel: true });
        return;
      }
      callback({ cancel: false });
    });
  }

  private getOrMountTabView(tab: TabStateRecord): WebContentsViewType {
    const existing = this.views.get(tab.id);
    if (existing) return existing;

    const space = this.db.listSpaces().find((s) => s.id === tab.space_id);
    const partition = space?.session_partition ?? 'persist:space-dev';
    this.ensureSessionAdblockHook(partition);

    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition,
      },
    });
    view.setBorderRadius(10);
    this.views.set(tab.id, view);
    this.win.contentView.addChildView(view);

    view.webContents.on('did-finish-load', () => {
      const title = view.webContents.getTitle() || tab.title;
      const url = view.webContents.getURL() || tab.url;
      this.db.upsertTab({
        ...tab,
        title,
        url,
        is_frozen: 0,
        last_active_at: Date.now(),
      });
      this.phishingWarning = this.shield.detectPhishingRisk(url);
      this.onStateChanged();
    });

    view.webContents.setWindowOpenHandler(({ url }) => {
      void this.openGlance(url);
      return { action: 'deny' };
    });

    void view.webContents.loadURL(tab.url).catch(() => {});
    return view;
  }

  setShellLayoutMetrics(metrics: ShellLayoutMetrics): void {
    this.layoutMetrics = metrics;
    this.relayout();
  }

  relayout(): void {
    const [width = 1440, height = 900] = this.win.getContentSize();
    const leftOffset =
      this.layoutMetrics.railMode === 'expanded'
        ? 248
        : this.layoutMetrics.railMode === 'collapsed'
          ? 56
          : 0;
    const rightOffset = this.layoutMetrics.copilotOpen ? 348 : 0;
    const topOffset =
      this.layoutMetrics.railMode === 'zen-compact'
        ? 44
        : this.layoutMetrics.railMode === 'horizontal'
          ? 94
          : Math.max(54, this.layoutMetrics.topBarHeight);

    const pad = 8;
    const availW = Math.max(240, width - leftOffset - rightOffset - pad * 2);
    const availH = Math.max(180, height - topOffset - pad);

    const visibleIds = this.computeVisibleSplitTabIds();
    const hideAllTabs = this.layoutMetrics.overlayOpen;

    for (const [id, view] of this.views.entries()) {
      const idx = visibleIds.indexOf(id);
      if (hideAllTabs || idx === -1) {
        view.setVisible(false);
        continue;
      }

      const tab = this.db.listTabsBySpace().find((t) => t.id === id);
      if (tab && tab.is_frozen === 1) {
        view.setVisible(false);
        continue;
      }

      view.setVisible(true);
      const rect = this.computePaneRect(idx, visibleIds.length, leftOffset + pad, topOffset, availW, availH);
      view.setBounds(rect);
    }

    if (this.glanceView) {
      if (this.layoutMetrics.overlayOpen || !this.glanceState.open) {
        this.glanceView.setVisible(false);
      } else {
        this.glanceView.setVisible(true);
        const gw = Math.min(760, Math.max(360, availW - 80));
        const gh = Math.min(540, Math.max(280, availH - 80));
        this.glanceView.setBounds({
          x: Math.round(leftOffset + pad + (availW - gw) / 2),
          y: Math.round(topOffset + 56),
          width: gw,
          height: gh,
        });
      }
    }
  }

  private computeVisibleSplitTabIds(): string[] {
    if (!this.activeTabId) return [];
    const spaceTabs = this.db.listTabsBySpace(this.activeSpaceId).filter((t) => t.is_frozen === 0);
    const maxPanes =
      this.splitLayout === 'single' ? 1 : this.splitLayout === 'split-4' ? 4 : 2;
    const picked = [this.activeTabId];
    for (const candidate of [...this.splitTabIds, ...spaceTabs.map((t) => t.id)]) {
      if (picked.length >= maxPanes) break;
      if (!picked.includes(candidate) && spaceTabs.some((t) => t.id === candidate)) {
        picked.push(candidate);
      }
    }
    this.splitTabIds = picked;
    for (const id of picked) {
      const t = spaceTabs.find((x) => x.id === id);
      if (t) this.getOrMountTabView(t);
    }
    return picked;
  }

  private computePaneRect(
    index: number,
    total: number,
    x0: number,
    y0: number,
    w: number,
    h: number,
  ): Electron.Rectangle {
    const gap = 8;
    if (total <= 1 || this.splitLayout === 'single') {
      return { x: x0, y: y0, width: w, height: h };
    }
    if (this.splitLayout === 'split-2v') {
      const pw = Math.floor((w - gap) / 2);
      return { x: x0 + index * (pw + gap), y: y0, width: pw, height: h };
    }
    if (this.splitLayout === 'split-2h') {
      const ph = Math.floor((h - gap) / 2);
      return { x: x0, y: y0 + index * (ph + gap), width: w, height: ph };
    }
    // split-4 (2x2 grid)
    const pw = Math.floor((w - gap) / 2);
    const ph = Math.floor((h - gap) / 2);
    const col = index % 2;
    const row = Math.floor(index / 2);
    return { x: x0 + col * (pw + gap), y: y0 + row * (ph + gap), width: pw, height: ph };
  }

  switchSpace(spaceId: string): void {
    this.activeSpaceId = spaceId;
    const tabs = this.db.listTabsBySpace(spaceId);
    const first = tabs.find((t) => t.is_frozen === 0) ?? tabs[0] ?? null;
    if (first && first.is_frozen === 1) {
      this.wakeTab(first.id);
    }
    this.activeTabId = first?.id ?? null;
    this.splitTabIds = first ? [first.id] : [];
    this.relayout();
  }

  createTab(rawUrl?: string, spaceId?: string, activate = true): TabStateRecord {
    const targetSpace = spaceId ?? this.activeSpaceId;
    const cleaned = this.shield.stripTrackingParams(rawUrl ?? `${this.sandboxBaseUrl}/welcome`);
    this.trackingStrippedCount += cleaned.strippedCount;
    const now = Date.now();
    const tab: TabStateRecord = {
      id: `tab_${randomUUID().slice(0, 8)}`,
      space_id: targetSpace,
      parent_tab_id: this.activeTabId,
      split_group_id: null,
      url: cleaned.cleanUrl,
      title: 'Đang tải trang...',
      favicon_url: null,
      is_pinned: 0,
      is_frozen: 0,
      scroll_y: 0,
      estimated_ram_kb: 96_000,
      cached_summary: null,
      last_active_at: now,
      created_at: now,
    };
    this.db.upsertTab(tab);
    if (activate) {
      this.activeSpaceId = targetSpace;
      this.activeTabId = tab.id;
    }
    this.getOrMountTabView(tab);
    this.relayout();
    return tab;
  }

  activateTab(tabId: string): void {
    const tab = this.db.listTabsBySpace().find((t) => t.id === tabId);
    if (!tab) return;
    if (tab.is_frozen === 1) {
      this.wakeTab(tab.id);
    }
    this.activeSpaceId = tab.space_id;
    this.activeTabId = tab.id;
    this.phishingWarning = this.shield.detectPhishingRisk(tab.url);
    this.getOrMountTabView(tab);
    this.relayout();
  }

  closeTab(tabId: string): void {
    const view = this.views.get(tabId);
    if (view) {
      this.win.contentView.removeChildView(view);
      view.webContents.close();
      this.views.delete(tabId);
    }
    this.db.deleteTab(tabId);
    if (this.activeTabId === tabId) {
      const next = this.db.listTabsBySpace(this.activeSpaceId)[0] ?? null;
      this.activeTabId = next?.id ?? null;
      if (next && next.is_frozen === 1) this.wakeTab(next.id);
    }
    this.relayout();
  }

  navigateActive(rawUrl: string): void {
    const cleaned = this.shield.stripTrackingParams(rawUrl);
    this.trackingStrippedCount += cleaned.strippedCount;
    this.phishingWarning = this.shield.detectPhishingRisk(cleaned.cleanUrl);

    if (!this.activeTabId) {
      this.createTab(cleaned.cleanUrl);
      return;
    }
    const tab = this.db.listTabsBySpace().find((t) => t.id === this.activeTabId);
    if (!tab) return;
    const updated: TabStateRecord = {
      ...tab,
      url: cleaned.cleanUrl,
      is_frozen: 0,
      last_active_at: Date.now(),
    };
    this.db.upsertTab(updated);
    const view = this.getOrMountTabView(updated);
    void view.webContents.loadURL(cleaned.cleanUrl).catch(() => {});
    this.relayout();
  }

  freezeTab(tabId: string): void {
    const tab = this.db.listTabsBySpace().find((t) => t.id === tabId);
    if (!tab) return;

    const evalScore = evaluateTabFreezeScore({
      tabId: tab.id,
      ramMb: Math.max(60, Math.round(tab.estimated_ram_kb / 1024)),
      revisitCount: 1,
      idleMinutes: 25,
      graphDegree: 0,
      guardMask: buildGuardMask({ pinnedOrInSplit: tab.is_pinned === 1 }),
    });

    const summary = tab.cached_summary ?? `Tab ngủ (${tab.title}) — giải phóng ~${Math.round(tab.estimated_ram_kb / 1024)} MB RAM`;
    const view = this.views.get(tabId);
    if (view) {
      this.win.contentView.removeChildView(view);
      view.webContents.close();
      this.views.delete(tabId);
    }
    this.db.setTabFrozen(tabId, true, summary);
    if (this.activeTabId === tabId && !evalScore.protected) {
      const candidate = this.db.listTabsBySpace(this.activeSpaceId).find((t) => t.id !== tabId && t.is_frozen === 0);
      this.activeTabId = candidate?.id ?? null;
    }
    this.relayout();
  }

  wakeTab(tabId: string): void {
    const tab = this.db.listTabsBySpace().find((t) => t.id === tabId);
    if (!tab) return;
    const restored: TabStateRecord = {
      ...tab,
      is_frozen: 0,
      estimated_ram_kb: 96_000,
      last_active_at: Date.now(),
    };
    this.db.upsertTab(restored);
    this.getOrMountTabView(restored);
    this.relayout();
  }

  setSplitLayout(layout: SplitLayout): void {
    this.splitLayout = layout;
    this.relayout();
  }

  async openGlance(rawUrl: string): Promise<void> {
    const cleaned = this.shield.stripTrackingParams(rawUrl);
    const space = this.db.listSpaces().find((s) => s.id === this.activeSpaceId);
    const partition = space?.session_partition ?? 'persist:space-dev';
    this.ensureSessionAdblockHook(partition);

    if (!this.glanceView) {
      this.glanceView = new WebContentsView({
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          partition,
        },
      });
      this.glanceView.setBorderRadius(12);
      this.win.contentView.addChildView(this.glanceView);
    }

    this.glanceState = {
      open: true,
      url: cleaned.cleanUrl,
      title: 'Đang mở Glance Preview...',
      tldrBullets: [
        '• Bóc tách nhanh trang liên kết trong cửa sổ nổi (giữ nguyên vị trí cuộn trang mẹ).',
        '• Chạy qua bộ lọc Pre-DOM Bloom Adblock & Tracking Stripper.',
        '• Nhấn "Mở thành tab chính" hoặc "Đưa vào Split-View" bất kỳ lúc nào.',
      ],
    };

    void this.glanceView.webContents.loadURL(cleaned.cleanUrl).catch(() => {});
    this.glanceView.webContents.once('did-finish-load', () => {
      const title = this.glanceView?.webContents.getTitle() || cleaned.cleanUrl;
      this.glanceState = { ...this.glanceState, title };
      this.onStateChanged();
    });
    this.relayout();
  }

  promoteGlanceToTab(split: boolean): void {
    if (!this.glanceState.open || !this.glanceState.url) return;
    const newTab = this.createTab(this.glanceState.url, this.activeSpaceId, !split);
    if (split) {
      this.splitTabIds = [this.activeTabId ?? newTab.id, newTab.id];
      if (this.splitLayout === 'single') this.splitLayout = 'split-2v';
    }
    this.closeGlance();
  }

  closeGlance(): void {
    this.glanceState = { open: false, url: '', title: '', tldrBullets: [] };
    if (this.glanceView) {
      this.glanceView.setVisible(false);
    }
    this.relayout();
  }

  async extractCleanTabContent(tabId: string): Promise<{ tabId: string; url: string; title: string; cleanText: string }> {
    const tab = this.db.listTabsBySpace().find((t) => t.id === tabId);
    if (!tab) return { tabId, url: '', title: '', cleanText: '' };
    const view = this.views.get(tabId);
    if (view && !view.webContents.isDestroyed()) {
      try {
        const html = (await view.webContents.executeJavaScript('document.body ? document.body.innerHTML : ""')) as string;
        const cleanText = sanitizeHtmlToCleanText(html);
        if (cleanText) {
          return { tabId: tab.id, url: tab.url, title: tab.title, cleanText };
        }
      } catch {
        // Fallback to SQLite cached summary when view is mid-navigation
      }
    }
    return {
      tabId: tab.id,
      url: tab.url,
      title: tab.title,
      cleanText: tab.cached_summary ?? tab.title,
    };
  }

  async captureActiveSnapshot(urlOverride?: string): Promise<void> {
    const tab = this.db.listTabsBySpace().find((t) => t.id === this.activeTabId);
    const targetUrl = urlOverride ?? tab?.url ?? `${this.sandboxBaseUrl}/pricing`;
    const extracted = tab ? await this.extractCleanTabContent(tab.id) : { title: targetUrl, cleanText: '' };
    const clean = redactSensitiveText(extracted.cleanText || 'Ảnh chụp trạng thái trang.').redactedText;
    const page = this.db.recordPageVisit({
      url: targetUrl,
      title: extracted.title || targetUrl,
      cleanExcerpt: clean.slice(0, 280),
      spaceId: this.activeSpaceId,
      dwellSeconds: 15,
    });
    indexPageEmbedding(this.db, page.id, `${page.title} ${clean}`);
    const chrono = new ChronoGitEngine(this.db);
    chrono.captureSnapshot({ pageId: page.id, url: targetUrl, textContent: clean });
  }

  getLayoutMeta(): { railMode: RailMode; copilotOpen: boolean; splitLayout: SplitLayout; splitTabIds: string[]; glance: GlanceState } {
    return {
      railMode: this.layoutMetrics.railMode,
      copilotOpen: this.layoutMetrics.copilotOpen,
      splitLayout: this.splitLayout,
      splitTabIds: this.splitTabIds,
      glance: this.glanceState,
    };
  }

  getMemoryReport(): DesktopStateSnapshot['memoryReport'] {
    const allTabs = this.db.listTabsBySpace();
    return computeMemoryBudgetReport(
      allTabs.map((t) => ({
        isFrozen: t.is_frozen === 1,
        ramMb: Math.max(96, Math.round(t.estimated_ram_kb / 1024)),
      })),
    );
  }

  dispose(): void {
    for (const view of this.views.values()) {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
    this.views.clear();
    if (this.glanceView && !this.glanceView.webContents.isDestroyed()) {
      this.glanceView.webContents.close();
    }
    this.glanceView = null;
  }
}
