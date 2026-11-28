import React, { useEffect, useRef, useState } from 'react';
import { predictTargetHitFromSamples, type CursorSample, type OmniboxIntentResult, type PersonaId } from '@velox/core/browser';
import type {
  AgentApprovalPrompt,
  DataViewState,
  DesktopStateSnapshot,
  RailMode,
  SplitLayout,
  ThemeMode,
} from '../shared/ipc-contract.js';
import type { ActiveModal } from './types.js';
import { ByokStudioModal } from './components/ByokStudioModal.js';
import { ChronoGitModal } from './components/ChronoGitModal.js';
import { CommandPaletteModal } from './components/CommandPaletteModal.js';
import { CopilotSidebar } from './components/CopilotSidebar.js';
import { RadialPieMenu, type RadialActionId } from './components/RadialPieMenu.js';
import { SpatialCanvasModal } from './components/SpatialCanvasModal.js';

const INTENT_LABELS: Record<OmniboxIntentResult['intent'], string> = {
  url: 'URL',
  search: 'Tìm kiếm',
  command: 'Lệnh >',
  cross_tab_ai: '@tabs AI',
  ai_answer: 'Hỏi AI / Tính',
};

export function App() {
  const [state, setState] = useState<DesktopStateSnapshot | null>(null);
  const [theme, setTheme] = useState<ThemeMode>('system');
  const [persona, setPersona] = useState<PersonaId>('dev');
  const [fontScale, setFontScale] = useState<'md' | 'lg' | 'xl'>('md');
  const [railMode, setRailMode] = useState<RailMode>('expanded');
  const [copilotOpen, setCopilotOpen] = useState(true);
  const [zenFlyoutVisible, setZenFlyoutVisible] = useState(false);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [dataViewState, setDataViewState] = useState<DataViewState>('normal');
  const [omniboxText, setOmniboxText] = useState('');
  const [intentPreview, setIntentPreview] = useState<OmniboxIntentResult | null>(null);
  const [personaToolNote, setPersonaToolNote] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<AgentApprovalPrompt | null>(null);
  const [radialCenter, setRadialCenter] = useState<{ x: number; y: number } | null>(null);
  const [microAudioEnabled, setMicroAudioEnabled] = useState(false);

  const cursorSamplesRef = useRef<CursorSample[]>([]);
  const tabRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const activeTab = state?.tabs.find((t) => t.id === state.activeTabId) ?? null;

  // Apply 3 theme states (strictly NO data-theme for 'system') + 5 Persona + Font Scale
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', theme);
    }
    root.setAttribute('data-persona', persona);
    root.setAttribute('data-font-scale', fontScale);
  }, [theme, persona, fontScale]);

  // Sync layout & overlay visibility with Main Process BaseWindow/WebContentsView manager
  useEffect(() => {
    const overlayOpen = Boolean(activeModal) || Boolean(radialCenter) || (railMode === 'zen-compact' && zenFlyoutVisible);
    void window.velox?.setLayout({
      railMode,
      copilotOpen,
      topBarHeight: 54,
      overlayOpen,
    });
  }, [railMode, copilotOpen, activeModal, radialCenter, zenFlyoutVisible]);

  useEffect(() => {
    let unsubState = () => {};
    let unsubAgent = () => {};

    void window.velox.getState().then((initial) => {
      setState(initial);
      const sp = initial.spaces.find((s) => s.id === initial.activeSpaceId);
      if (sp) setPersona(sp.persona);
      const tab = initial.tabs.find((t) => t.id === initial.activeTabId);
      if (tab) setOmniboxText(tab.url);
    });

    unsubState = window.velox.onStateUpdated((next) => {
      setState(next);
      const tab = next.tabs.find((t) => t.id === next.activeTabId);
      if (tab && document.activeElement?.id !== 'velox-omnibox-input') {
        setOmniboxText(tab.url);
      }
    });
    unsubAgent = window.velox.onAgentPaused((prompt) => {
      setPendingApproval(prompt);
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setActiveModal((m) => (m === 'command_palette' ? null : 'command_palette'));
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setActiveModal((m) => (m === 'spatial' ? null : 'spatial'));
      } else if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setRailMode((m) => (m === 'zen-compact' ? 'expanded' : 'zen-compact'));
      } else if (e.key === 'Escape') {
        if (activeModal) setActiveModal(null);
        if (radialCenter) setRadialCenter(null);
        void window.velox.panicStopAgent();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      unsubState();
      unsubAgent();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeModal, radialCenter]);

  const handleOmniboxInput = async (val: string) => {
    setOmniboxText(val);
    setIntentPreview(await window.velox.classifyOmnibox(val));
  };

  const handleNavigate = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (trimmed.startsWith('>')) {
      const cmd = trimmed.slice(1).trim().toLowerCase();
      if (cmd.includes('spatial')) setActiveModal('spatial');
      else if (cmd.includes('chrono') || cmd.includes('diff')) setActiveModal('chrono');
      else if (cmd.includes('byok') || cmd.includes('key')) setActiveModal('byok');
      else if (cmd.includes('zen')) setRailMode('zen-compact');
      return;
    }
    const res = await window.velox.navigateActive(trimmed);
    setState(res.state);
    setIntentPreview(res.intent);
    if (res.intent.intent === 'ai_answer' && !res.intent.instantAnswer) {
      setCopilotOpen(true);
    }
  };

  // Anticipatory Cursor Raycast over sleeping tabs (docs/10 §2.6)
  const handleRailMouseMove = (e: React.MouseEvent) => {
    if (!state) return;
    const samples = cursorSamplesRef.current;
    samples.push({ x: e.clientX, y: e.clientY, tMs: performance.now() });
    if (samples.length > 3) samples.shift();
    if (samples.length < 3) return;

    const frozenTargets = state.tabs
      .filter((t) => t.is_frozen === 1)
      .flatMap((t) => {
        const el = tabRefs.current.get(t.id);
        if (!el) return [];
        const r = el.getBoundingClientRect();
        return [{ id: t.id, left: r.left, top: r.top, right: r.right, bottom: r.bottom }];
      });

    if (frozenTargets.length === 0) return;
    const hit = predictTargetHitFromSamples(
      [samples[0]!, samples[1]!, samples[2]!],
      frozenTargets,
    );
    if (hit) {
      void window.velox.wakeTab(hit.targetId).then(setState);
    }
  };

  const handleRadialAction = async (action: RadialActionId) => {
    if (!state) return;
    if (action === 'chrono') setActiveModal('chrono');
    else if (action === 'spatial') setActiveModal('spatial');
    else if (action === 'split') {
      const next: SplitLayout = state.splitLayout === 'single' ? 'split-2v' : 'single';
      setState(await window.velox.setSplitLayout(next));
    } else if (action === 'freeze' && state.activeTabId) {
      setState(await window.velox.freezeTab(state.activeTabId));
    } else if (action === 'glance') {
      setState(await window.velox.openGlance(`${state.sandboxBaseUrl}/pricing`));
    } else if (action === 'summarize') {
      setCopilotOpen(true);
    }
  };

  if (!state) {
    return (
      <div className="velox-shell" style={{ padding: 'var(--sp-6)' }}>
        <div className="skeleton" style={{ height: '42px', width: '100%' }} />
        <div style={{ display: 'grid', gridTemplateColumns: '240px 1fr 320px', gap: 'var(--sp-4)', marginTop: 'var(--sp-4)' }}>
          <div className="skeleton" style={{ height: '480px' }} />
          <div className="skeleton" style={{ height: '480px' }} />
          <div className="skeleton" style={{ height: '480px' }} />
        </div>
      </div>
    );
  }

  return (
    <div
      className="velox-shell"
      onContextMenu={(e) => {
        if (e.altKey) {
          e.preventDefault();
          setRadialCenter({ x: e.clientX, y: e.clientY });
        }
      }}
    >
      {/* Top Bar + Dynamic Island Intent Omnibox */}
      <header className="velox-topbar">
        <div className="velox-nav-group">
          <button
            type="button"
            className={`icon-btn ${railMode === 'zen-compact' ? 'active' : ''}`}
            title="Chuyển bố cục Thanh Tab (Dọc / Thu gọn / Ngang / Zen Hover)"
            onClick={() =>
              setRailMode((m) =>
                m === 'expanded'
                  ? 'collapsed'
                  : m === 'collapsed'
                    ? 'horizontal'
                    : m === 'horizontal'
                      ? 'zen-compact'
                      : 'expanded',
              )
            }
          >
            {railMode === 'zen-compact' ? 'Zen 99%' : railMode === 'collapsed' ? 'Thu gọn' : railMode === 'horizontal' ? 'Tab ngang' : 'Tab dọc'}
          </button>
          <button type="button" className="icon-btn" aria-label="Quay lại" onClick={() => void window.velox.goBack()}>
            ←
          </button>
          <button type="button" className="icon-btn" aria-label="Tiến tới" onClick={() => void window.velox.goForward()}>
            →
          </button>
          <button type="button" className="icon-btn" aria-label="Tải lại" onClick={() => void window.velox.reloadActive()}>
            ↻
          </button>
        </div>

        {/* Dynamic Island + Intent Classifier */}
        <form
          className="dynamic-island-omnibox"
          onSubmit={(e) => {
            e.preventDefault();
            void handleNavigate(omniboxText);
          }}
        >
          <span className="pill pill-accent">
            {intentPreview ? INTENT_LABELS[intentPreview.intent] : 'URL'}
          </span>
          <label htmlFor="velox-omnibox-input" style={{ position: 'absolute', left: '-9999px' }}>
            Thanh địa chỉ và lệnh ý định Velox
          </label>
          <input
            id="velox-omnibox-input"
            className="omnibox-input mono"
            value={omniboxText}
            onChange={(e) => void handleOmniboxInput(e.target.value)}
            placeholder="Nhập URL, phép tính, lệnh >, @tabs hoặc câu hỏi..."
          />
          {intentPreview?.instantAnswer && (
            <span className="pill pill-success mono">{intentPreview.instantAnswer}</span>
          )}
          <span className="pill pill-success mono" title="Pre-DOM Bloom Adblock + Tracker Stripper">
            🛡 {state.blockedRequestsCount} chặn · {state.memoryReport.savingsPercent}% RAM
          </span>
        </form>

        {/* Action & Customizer Controls */}
        <div className="velox-nav-group">
          <button
            type="button"
            className="btn"
            onClick={async () => setState(await window.velox.openGlance(`${state.sandboxBaseUrl}/pricing`))}
          >
            Glance Preview
          </button>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const order: SplitLayout[] = ['single', 'split-2v', 'split-2h', 'split-4'];
              const next = order[(order.indexOf(state.splitLayout) + 1) % order.length]!;
              setState(await window.velox.setSplitLayout(next));
            }}
          >
            Split: {state.splitLayout}
          </button>
          <button type="button" className="btn" onClick={() => setActiveModal('chrono')}>
            ChronoGit
          </button>
          <button type="button" className="btn" onClick={() => setActiveModal('spatial')}>
            Canvas ⌘M
          </button>
          <button type="button" className="btn" onClick={() => setActiveModal('byok')}>
            BYOK Vault
          </button>
          <button
            type="button"
            className={`btn ${copilotOpen ? 'btn-primary' : ''}`}
            onClick={() => setCopilotOpen((v) => !v)}
          >
            Copilot AI
          </button>
        </div>
      </header>

      {/* Horizontal Tabstrip when user picks Classic Top Tabs */}
      {railMode === 'horizontal' && (
        <div className="horizontal-tabstrip">
          {state.tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`btn ${t.id === state.activeTabId ? 'btn-primary' : ''}`}
              onClick={async () => setState(await window.velox.activateTab(t.id))}
            >
              {t.title} {t.is_frozen ? '(Zzz)' : ''}
            </button>
          ))}
          <button
            type="button"
            className="btn btn-soft"
            onClick={async () => setState(await window.velox.createTab({}))}
          >
            + Tab mới
          </button>
        </div>
      )}

      {/* Main Body */}
      <div className="velox-body">
        {/* Zen Hover-Edge Hotspot (<= 6px left edge slides out sidebar) */}
        {railMode === 'zen-compact' && (
          <div
            className="zen-edge-hotspot"
            onMouseEnter={() => setZenFlyoutVisible(true)}
            aria-label="Vùng trượt mở thanh Tab Zen"
          />
        )}

        {/* Adaptive Vertical Sidebar / Collapsed Rail / Zen Flyout */}
        {railMode !== 'horizontal' && (
          <nav
            className={`velox-rail ${railMode === 'collapsed' ? 'collapsed' : ''} ${
              railMode === 'zen-compact' ? (zenFlyoutVisible ? 'zen-flyout' : 'hidden-rail') : ''
            }`}
            aria-label="Không gian & Danh sách Tab"
            onMouseMove={handleRailMouseMove}
            onMouseLeave={() => {
              if (railMode === 'zen-compact') setZenFlyoutVisible(false);
            }}
          >
            {/* Global Essentials */}
            <div className={`essentials-grid ${railMode === 'collapsed' ? 'collapsed' : ''}`}>
              {state.essentials.map((ess) => (
                <button
                  key={ess.id}
                  type="button"
                  className="essential-tile"
                  title={`${ess.title} (${ess.url})`}
                  onClick={() => void handleNavigate(ess.url)}
                >
                  <span>{ess.icon}</span>
                  {railMode !== 'collapsed' && <span>{ess.title}</span>}
                </button>
              ))}
            </div>

            {/* Spaces Switcher (Isolated Containers) */}
            <div className="space-list">
              {railMode !== 'collapsed' && <span className="t-caption">Không gian & Container</span>}
              {state.spaces.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  className={`space-pill ${sp.id === state.activeSpaceId ? 'active' : ''}`}
                  onClick={async () => {
                    const next = await window.velox.switchSpace(sp.id);
                    setState(next);
                    setPersona(sp.persona);
                  }}
                >
                  <span>
                    {sp.icon} {railMode !== 'collapsed' ? sp.name : ''}
                  </span>
                  {railMode !== 'collapsed' && <span className="pill">{sp.persona}</span>}
                </button>
              ))}
            </div>

            {/* Tab List + Live FreezeScore & Guard Badges */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              {railMode !== 'collapsed' && <span className="t-caption">Tab ({state.tabs.length})</span>}
              <button
                type="button"
                className="btn btn-soft"
                style={{ minHeight: '28px', padding: '0 8px' }}
                onClick={async () => setState(await window.velox.createTab({}))}
              >
                +
              </button>
            </div>

            <div className="tab-list">
              {state.tabs.map((tab) => (
                <div
                  key={tab.id}
                  ref={(el) => {
                    if (el) tabRefs.current.set(tab.id, el);
                    else tabRefs.current.delete(tab.id);
                  }}
                  className={`tab-row ${tab.id === state.activeTabId ? 'active' : ''} ${tab.is_frozen ? 'frozen' : ''}`}
                  onClick={async () => setState(await window.velox.activateTab(tab.id))}
                >
                  <span className="t-caption">{tab.is_frozen ? 'Zzz' : tab.is_pinned ? '📌' : '◉'}</span>
                  {railMode !== 'collapsed' && (
                    <>
                      <span className="tab-title">{tab.title}</span>
                      {tab.is_frozen === 0 ? (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Đóng băng Tab (giảm RAM)"
                          onClick={async (e) => {
                            e.stopPropagation();
                            setState(await window.velox.freezeTab(tab.id));
                          }}
                        >
                          ❄
                        </button>
                      ) : (
                        <span className="pill mono">48KB</span>
                      )}
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Đóng ${tab.title}`}
                        onClick={async (e) => {
                          e.stopPropagation();
                          setState(await window.velox.closeTab(tab.id));
                        }}
                      >
                        ✕
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>

            {/* Adaptive Theme / Persona / Accessibility Controls */}
            {railMode !== 'collapsed' && (
              <div style={{ display: 'grid', gap: 'var(--sp-2)', borderTop: '1px solid var(--border-subtle)', paddingTop: 'var(--sp-2)' }}>
                <div className="form-field">
                  <label htmlFor="shell-theme-select" className="t-caption">Nền giao diện</label>
                  <select
                    id="shell-theme-select"
                    className="form-input"
                    value={theme}
                    onChange={(e) => setTheme(e.target.value as ThemeMode)}
                  >
                    <option value="system">Theo hệ thống</option>
                    <option value="light">Sáng</option>
                    <option value="dark">Tối</option>
                  </select>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--sp-1)' }}>
                  <div className="form-field">
                    <label htmlFor="shell-persona-select" className="t-caption">Persona</label>
                    <select
                      id="shell-persona-select"
                      className="form-input"
                      value={persona}
                      onChange={(e) => setPersona(e.target.value as PersonaId)}
                    >
                      <option value="dev">Dev</option>
                      <option value="research">Research</option>
                      <option value="finance">Finance</option>
                      <option value="creator">Creator</option>
                      <option value="everyday">Phổ thông</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label htmlFor="shell-font-select" className="t-caption">Cỡ chữ</label>
                    <select
                      id="shell-font-select"
                      className="form-input"
                      value={fontScale}
                      onChange={(e) => setFontScale(e.target.value as 'md' | 'lg' | 'xl')}
                    >
                      <option value="md">100%</option>
                      <option value="lg">112%</option>
                      <option value="xl">125%</option>
                    </select>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 'var(--sp-1)', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ minHeight: '28px', fontSize: 'var(--fs-caption)' }}
                    onClick={() =>
                      setDataViewState((s) =>
                        s === 'normal' ? 'loading' : s === 'loading' ? 'empty' : s === 'empty' ? 'error' : 'normal',
                      )
                    }
                  >
                    Trạng thái UI: {dataViewState}
                  </button>
                  <button
                    type="button"
                    className={`btn ${microAudioEnabled ? 'btn-soft' : ''}`}
                    style={{ minHeight: '28px', fontSize: 'var(--fs-caption)' }}
                    onClick={() => setMicroAudioEnabled((v) => !v)}
                  >
                    Âm vi mô: {microAudioEnabled ? 'Bật' : 'Tắt'}
                  </button>
                </div>
              </div>
            )}
          </nav>
        )}

        {/* Viewport Stage: Hosts Persona Bar, Glance Controls & Native Chromium WebContentsViews */}
        <main className="velox-stage">
          <div className="stage-persona-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
              <span className="pill pill-accent">Persona: {persona}</span>
              <span className="t-caption mono">
                Container: {state.spaces.find((s) => s.id === state.activeSpaceId)?.session_partition}
              </span>
              {state.phishingWarning?.isSuspicious && (
                <span className="pill pill-danger">{state.phishingWarning.reasons[0]}</span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)' }}>
              {state.glance.open && (
                <>
                  <span className="pill pill-accent">Glance: {state.glance.title}</span>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ minHeight: '28px' }}
                    onClick={async () => setState(await window.velox.promoteGlanceToTab(false))}
                  >
                    Mở thành Tab chính
                  </button>
                  <button
                    type="button"
                    className="btn btn-soft"
                    style={{ minHeight: '28px' }}
                    onClick={async () => setState(await window.velox.promoteGlanceToTab(true))}
                  >
                    Đưa vào Split-View
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ minHeight: '28px' }}
                    onClick={async () => setState(await window.velox.closeGlance())}
                  >
                    Đóng Glance
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-soft"
                style={{ minHeight: '28px' }}
                onClick={async () => {
                  const res = await window.velox.inspectActivePersonaTool();
                  setPersonaToolNote(`${res.toolName}: ${res.summary}`);
                }}
              >
                Công cụ {persona.toUpperCase()}
              </button>
              <button
                type="button"
                className="btn"
                style={{ minHeight: '28px' }}
                onClick={(e) => setRadialCenter({ x: e.clientX || 480, y: e.clientY || 320 })}
              >
                Radial Menu
              </button>
            </div>
          </div>

          {personaToolNote && (
            <div className="inline-result-card" style={{ marginBottom: 'var(--sp-2)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="t-label">{personaToolNote}</span>
                <button type="button" className="btn btn-ghost" onClick={() => setPersonaToolNote(null)}>
                  Ẩn kết quả
                </button>
              </div>
            </div>
          )}

          {/* Behind Native WebContentsView (Visible when all tabs closed or overlay hides views) */}
          <div className="stage-webview-placeholder">
            {!activeTab ? (
              <div className="state-box">
                <div className="t-heading">Không có Tab đang mở trong Không gian này</div>
                <p className="t-body">Mở một tab mới hoặc chọn một ứng dụng từ Global Essentials bên trái.</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={async () => setState(await window.velox.createTab({}))}
                >
                  Tạo Tab Mới
                </button>
              </div>
            ) : (
              <div className="t-caption mono">
                Đang hiển thị {state.splitTabIds.length} WebContentsView · Native Visible: {String(state.nativeViewsVisible)}
              </div>
            )}
          </div>
        </main>

        {/* AI Copilot Sidebar */}
        {copilotOpen && (
          <CopilotSidebar
            state={state}
            dataViewState={dataViewState}
            onSetDataViewState={setDataViewState}
            pendingApproval={pendingApproval}
            onResolveApproval={async (runId, approved) => {
              await window.velox.resolveAgentApproval(runId, approved);
              setPendingApproval(null);
            }}
            onPanicStop={async () => {
              await window.velox.panicStopAgent();
              setPendingApproval(null);
            }}
            onOpenByok={() => setActiveModal('byok')}
            onRescanOllama={async () => {
              setState(await window.velox.rescanOllama());
              setDataViewState('normal');
            }}
          />
        )}
      </div>

      {/* Modals (Native WebContentsView automatically hidden via setShellOverlayOpen) */}
      {activeModal === 'byok' && (
        <ByokStudioModal
          state={state}
          onClose={() => setActiveModal(null)}
          onUpdated={setState}
        />
      )}
      {activeModal === 'chrono' && (
        <ChronoGitModal
          state={state}
          onClose={() => setActiveModal(null)}
          onUpdated={setState}
        />
      )}
      {activeModal === 'spatial' && (
        <SpatialCanvasModal
          state={state}
          onSelectTab={async (tabId) => setState(await window.velox.activateTab(tabId))}
          onClose={() => setActiveModal(null)}
        />
      )}
      {activeModal === 'command_palette' && (
        <CommandPaletteModal
          state={state}
          onClose={() => setActiveModal(null)}
          onNavigate={handleNavigate}
          onSelectTab={async (tabId) => setState(await window.velox.activateTab(tabId))}
          onOpenChrono={() => setActiveModal('chrono')}
          onOpenSpatial={() => setActiveModal('spatial')}
          onOpenByok={() => setActiveModal('byok')}
        />
      )}
      <RadialPieMenu
        center={radialCenter}
        microAudioEnabled={microAudioEnabled}
        onAction={(act) => void handleRadialAction(act)}
        onClose={() => setRadialCenter(null)}
      />
    </div>
  );
}
