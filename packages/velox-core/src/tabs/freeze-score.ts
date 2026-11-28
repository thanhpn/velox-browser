export const GUARD_AUDIO_VIDEO = 1 << 0;
export const GUARD_WEBRTC = 1 << 1;
export const GUARD_DIRTY_FORM = 1 << 2;
export const GUARD_SPACE_KEEP_ALIVE = 1 << 3;
export const GUARD_ACTIVE_DOWNLOAD = 1 << 4;
export const GUARD_PINNED_OR_SPLIT = 1 << 5;

export interface TabFreezeInput {
  tabId: string;
  ramMb: number;
  revisitCount: number;
  idleMinutes: number;
  graphDegree: number;
  guardMask: number;
}

export interface TabFreezeEvaluation {
  tabId: string;
  protected: boolean;
  utility: number;
  freezePriority: number;
}

export interface MemoryBudgetSummary {
  activeTabs: number;
  frozenTabs: number;
  traditionalRamMb: number;
  veloxRamMb: number;
  savingsPercent: number;
}

export interface CursorSample {
  x: number;
  y: number;
  tMs: number;
}

export interface TargetRect {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const WF = 0.45;
const WR = 0.4;
const WG = 0.15;
const ALPHA = 0.08;
const GAMMA = 1.15;
const EPS = 0.05;

export function buildGuardMask(flags: {
  playingMedia?: boolean;
  activeWebRtc?: boolean;
  dirtyForm?: boolean;
  spaceKeepAlive?: boolean;
  downloading?: boolean;
  pinnedOrInSplit?: boolean;
}): number {
  let mask = 0;
  if (flags.playingMedia) mask |= GUARD_AUDIO_VIDEO;
  if (flags.activeWebRtc) mask |= GUARD_WEBRTC;
  if (flags.dirtyForm) mask |= GUARD_DIRTY_FORM;
  if (flags.spaceKeepAlive) mask |= GUARD_SPACE_KEEP_ALIVE;
  if (flags.downloading) mask |= GUARD_ACTIVE_DOWNLOAD;
  if (flags.pinnedOrInSplit) mask |= GUARD_PINNED_OR_SPLIT;
  return mask;
}

export function evaluateTabFreezeScore(tab: TabFreezeInput): TabFreezeEvaluation {
  const utility =
    WF * Math.log(1 + Math.max(0, tab.revisitCount)) +
    WR * Math.exp(-ALPHA * Math.max(0, tab.idleMinutes)) +
    WG * Math.max(0, tab.graphDegree);

  if (tab.guardMask !== 0) {
    return {
      tabId: tab.tabId,
      protected: true,
      utility,
      freezePriority: Number.NEGATIVE_INFINITY,
    };
  }

  const ramTerm = Math.pow(Math.max(1, tab.ramMb), GAMMA);
  return {
    tabId: tab.tabId,
    protected: false,
    utility,
    freezePriority: ramTerm / (utility + EPS),
  };
}

export function rankEvictionCandidates(tabs: TabFreezeInput[]): TabFreezeEvaluation[] {
  return tabs
    .map(evaluateTabFreezeScore)
    .filter((entry) => !entry.protected)
    .sort((a, b) => b.freezePriority - a.freezePriority);
}

export function computeMemoryBudgetReport(tabs: Array<{ isFrozen: boolean; ramMb: number }>): MemoryBudgetSummary {
  const active = tabs.filter((t) => !t.isFrozen);
  const frozen = tabs.filter((t) => t.isFrozen);
  const traditionalRamMb = Math.max(150, tabs.reduce((acc, t) => acc + Math.max(t.ramMb, 150), 150));
  const activeVeloxMb = active.reduce((acc, t) => acc + t.ramMb * 0.69, 0); // ~31% Pre-DOM network pruning savings
  const frozenStubsMb = (frozen.length * 48) / 1024;
  const runtimeOverheadMb = 225; // Browser shell + GPU + velox-core
  const veloxRamMb = Math.round(activeVeloxMb + frozenStubsMb + runtimeOverheadMb);
  const savingsPercent = Math.max(
    0,
    Math.round(((traditionalRamMb - veloxRamMb) / traditionalRamMb) * 1000) / 10,
  );
  return {
    activeTabs: active.length,
    frozenTabs: frozen.length,
    traditionalRamMb: Math.round(traditionalRamMb),
    veloxRamMb,
    savingsPercent,
  };
}

/**
 * Cursor Trajectory Raycaster (docs/10 §2.6): detects decelerating pointer approach
 * toward a sleeping tab within lookahead [100ms, 150ms].
 */
export function predictTargetHitFromSamples(
  samples: readonly [CursorSample, CursorSample, CursorSample],
  targets: readonly TargetRect[],
): { targetId: string; hitTimeMs: number } | null {
  const [p0, p1, p2] = samples;
  const dt1 = Math.max(1, p1.tMs - p0.tMs);
  const dt2 = Math.max(1, p2.tMs - p1.tMs);

  const v1x = (p1.x - p0.x) / dt1;
  const v1y = (p1.y - p0.y) / dt1;
  const v2x = (p2.x - p1.x) / dt2;
  const v2y = (p2.y - p1.y) / dt2;

  const ax = (v2x - v1x) / dt2;
  const ay = (v2y - v1y) / dt2;

  // Must be moving and decelerating into target (a . v < 0)
  const speedSq = v2x * v2x + v2y * v2y;
  if (speedSq < 0.0025) return null;
  if (ax * v2x + ay * v2y >= 0) return null;

  for (const horizon of [100, 125, 150]) {
    const px = p2.x + v2x * horizon;
    const py = p2.y + v2y * horizon;
    for (const rect of targets) {
      if (px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom) {
        return { targetId: rect.id, hitTimeMs: horizon };
      }
    }
  }
  return null;
}
