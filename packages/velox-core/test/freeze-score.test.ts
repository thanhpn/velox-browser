import { describe, expect, it } from 'vitest';
import {
  buildGuardMask,
  computeMemoryBudgetReport,
  evaluateTabFreezeScore,
  predictTargetHitFromSamples,
  rankEvictionCandidates,
} from '../src/tabs/freeze-score.js';

describe('TabLifecycleEngine (FreezeScore, GuardMask & Anticipatory Raycaster)', () => {
  it('protects any tab with a non-zero GuardMask bit', () => {
    const mediaMask = buildGuardMask({ playingMedia: true });
    const evalMedia = evaluateTabFreezeScore({
      tabId: 't_meet',
      ramMb: 900,
      revisitCount: 0,
      idleMinutes: 90,
      graphDegree: 0,
      guardMask: mediaMask,
    });
    expect(evalMedia.protected).toBe(true);
    expect(evalMedia.freezePriority).toBe(Number.NEGATIVE_INFINITY);
  });

  it('ranks idle memory-heavy low-utility tabs above frequently revisited docs tabs', () => {
    const candidates = rankEvictionCandidates([
      { tabId: 't_docs', ramMb: 120, revisitCount: 25, idleMinutes: 4, graphDegree: 3, guardMask: 0 },
      { tabId: 't_ads_heavy', ramMb: 620, revisitCount: 1, idleMinutes: 45, graphDegree: 0, guardMask: 0 },
      { tabId: 't_pinned', ramMb: 500, revisitCount: 1, idleMinutes: 120, graphDegree: 0, guardMask: buildGuardMask({ pinnedOrInSplit: true }) },
    ]);
    expect(candidates.map((c) => c.tabId)).toEqual(['t_ads_heavy', 't_docs']);

    const tabs = Array.from({ length: 30 }, (_, idx) => ({
      isFrozen: idx >= 4,
      ramMb: 150,
    }));
    const report = computeMemoryBudgetReport(tabs);
    expect(report.savingsPercent).toBeGreaterThan(75);
  });

  it('triggers anticipatory pre-wakeup only when cursor decelerates toward a sleeping tab', () => {
    const target = [{ id: 'tab_sleep_1', left: 100, top: 80, right: 260, bottom: 116 }];
    const hit = predictTargetHitFromSamples(
      [
        { x: 40, y: 100, tMs: 0 },
        { x: 80, y: 98, tMs: 50 }, // v = 0.8 px/ms
        { x: 105, y: 98, tMs: 100 }, // v = 0.5 px/ms (decelerating toward 100..260)
      ],
      target,
    );
    expect(hit?.targetId).toBe('tab_sleep_1');
  });
});
