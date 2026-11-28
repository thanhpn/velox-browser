export type * from './types.js';
export type { DiffHunkLine, SessionBranchRecord, SessionBranchTabItem } from './chrono/chronogit.js';
export type { HybridSearchHit } from './memory/vector-rrf.js';
export type { OmniboxIntentResult } from './ai/router.js';
export {
  evaluateFormulaMetric,
  validateLegoUiPayload,
  type LegoBarChartBlock,
  type LegoComparisonTableBlock,
  type LegoFormulaSliderBlock,
  type LegoMetricRowBlock,
  type LegoUiBlock,
} from './ai/lego-schema.js';
export {
  predictTargetHitFromSamples,
  type CursorSample,
  type TargetRect,
} from './tabs/freeze-score.js';
export { resolveVeloxError, type VeloxErrorInfo } from './ai/error-codes.js';
