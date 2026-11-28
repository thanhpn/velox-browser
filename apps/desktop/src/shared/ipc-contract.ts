import type {
  AiProviderConfigRecord,
  DiffHunkLine,
  GlobalEssentialRecord,
  HybridSearchHit,
  LegoUiBlock,
  ModelRole,
  OmniboxIntentResult,
  PersonaId,
  ProviderType,
  SessionBranchRecord,
  SpaceRecord,
  TabStateRecord,
  TokenUsageLedgerRow,
} from '@velox/core/browser';

export type RailMode = 'expanded' | 'collapsed' | 'horizontal' | 'zen-compact';
export type SplitLayout = 'single' | 'split-2v' | 'split-2h' | 'split-4';
export type ThemeMode = 'system' | 'light' | 'dark';
export type DataViewState = 'normal' | 'loading' | 'empty' | 'error';

export interface ShellLayoutMetrics {
  railMode: RailMode;
  copilotOpen: boolean;
  topBarHeight: number;
  overlayOpen: boolean;
}

export interface GlanceState {
  open: boolean;
  url: string;
  title: string;
  tldrBullets: string[];
}

export interface AgentApprovalPrompt {
  runId: string;
  tabUrl: string;
  actionType: string;
  targetNodeRef: string;
  consequenceMessage: string;
}

export interface DesktopStateSnapshot {
  spaces: SpaceRecord[];
  activeSpaceId: string;
  essentials: GlobalEssentialRecord[];
  tabs: TabStateRecord[];
  activeTabId: string | null;
  splitTabIds: string[];
  splitLayout: SplitLayout;
  railMode: RailMode;
  copilotOpen: boolean;
  glance: GlanceState;
  blockedRequestsCount: number;
  trackingStrippedCount: number;
  phishingWarning: { isSuspicious: boolean; reasons: string[] } | null;
  memoryReport: {
    activeTabs: number;
    frozenTabs: number;
    traditionalRamMb: number;
    veloxRamMb: number;
    savingsPercent: number;
  };
  providers: Array<AiProviderConfigRecord & { hasSecret: boolean }>;
  ollamaStatus: { online: boolean; models: string[] };
  dailySpendMicroUsd: number;
  dailyBudgetMicroUsd: number;
  tokenLedger: TokenUsageLedgerRow[];
  branches: SessionBranchRecord[];
  mcpGrants: Array<{
    client_id: string;
    client_name: string;
    allowed_spaces_json: string;
    last_called_at: number | null;
    revoked_at: number | null;
  }>;
  sandboxBaseUrl: string;
  nativeViewsVisible: boolean;
}

export interface AiCopilotReply {
  requestId: string;
  text: string;
  legoBlocks: LegoUiBlock[];
  modelUsed: string;
  providerId: string;
  redactedCount: number;
  prefixHashHex: string;
  fallbackNotice?: string;
  errorInfo?: { code: string; messageVi: string; recoveryAction: string };
}

export interface VeloxDesktopBridge {
  getState(): Promise<DesktopStateSnapshot>;
  onStateUpdated(cb: (state: DesktopStateSnapshot) => void): () => void;
  setLayout(metrics: ShellLayoutMetrics): Promise<void>;
  setThemeAndPersona(payload: { theme: ThemeMode; persona: PersonaId }): Promise<void>;
  switchSpace(spaceId: string): Promise<DesktopStateSnapshot>;
  createSpace(payload: { name: string; persona: PersonaId; icon: string }): Promise<DesktopStateSnapshot>;
  createTab(payload: { url?: string; spaceId?: string; activate?: boolean }): Promise<DesktopStateSnapshot>;
  activateTab(tabId: string): Promise<DesktopStateSnapshot>;
  closeTab(tabId: string): Promise<DesktopStateSnapshot>;
  navigateActive(rawInput: string): Promise<{
    state: DesktopStateSnapshot;
    intent: OmniboxIntentResult;
  }>;
  classifyOmnibox(rawInput: string): Promise<OmniboxIntentResult>;
  goBack(): Promise<void>;
  goForward(): Promise<void>;
  reloadActive(): Promise<void>;
  freezeTab(tabId: string): Promise<DesktopStateSnapshot>;
  wakeTab(tabId: string): Promise<DesktopStateSnapshot>;
  setSplitLayout(layout: SplitLayout): Promise<DesktopStateSnapshot>;
  openGlance(url: string): Promise<DesktopStateSnapshot>;
  promoteGlanceToTab(split: boolean): Promise<DesktopStateSnapshot>;
  closeGlance(): Promise<DesktopStateSnapshot>;
  inspectActivePersonaTool(): Promise<{ toolName: string; summary: string; data: unknown }>;
  askCopilot(payload: {
    query: string;
    role: ModelRole;
    includeTabContext: boolean;
    includeSplitTabs: boolean;
    allowExcludedOverride?: boolean;
  }): Promise<AiCopilotReply>;
  saveProviderKey(payload: {
    providerId: string;
    providerType: ProviderType;
    displayName: string;
    baseUrl: string;
    defaultModel: string;
    apiKey: string;
    dailyBudgetMicroUsd: number;
  }): Promise<DesktopStateSnapshot>;
  rescanOllama(): Promise<DesktopStateSnapshot>;
  captureChronoSnapshot(url?: string): Promise<{
    snapshots: Array<{ id: string; url: string; content_blake3: string; byte_size: number; captured_at: number }>;
  }>;
  diffChronoSnapshots(olderId: string, newerId: string): Promise<DiffHunkLine[]>;
  listChronoSnapshots(url?: string): Promise<
    Array<{ id: string; content_blake3: string; byte_size: number; captured_at: number }>
  >;
  createSessionBranch(branchName: string): Promise<DesktopStateSnapshot>;
  mergeSessionBranch(branchId: string): Promise<DesktopStateSnapshot>;
  discardSessionBranch(branchId: string): Promise<DesktopStateSnapshot>;
  searchMemory(query: string): Promise<HybridSearchHit[]>;
  runAgentAction(payload: { goal: string }): Promise<{
    status: 'completed' | 'waiting_approval' | 'waiting_human' | 'aborted' | 'blocked';
    message: string;
    approval?: AgentApprovalPrompt;
  }>;
  resolveAgentApproval(runId: string, approved: boolean): Promise<{ status: string; message: string }>;
  panicStopAgent(): Promise<{ aborted: boolean }>;
  revokeMcpClient(clientId: string): Promise<DesktopStateSnapshot>;
  onAgentPaused(cb: (prompt: AgentApprovalPrompt) => void): () => void;
}
