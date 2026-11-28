export interface LegoMetricRowBlock {
  type: 'metric_row';
  items: Array<{ label: string; value: string; delta?: string }>;
}

export interface LegoBarChartBlock {
  type: 'bar_chart';
  title: string;
  unit: string;
  minY: 0; // Enforced zero baseline per UI guideline
  bars: Array<{ label: string; value: number }>;
}

export interface LegoFormulaSliderBlock {
  type: 'formula_slider';
  title: string;
  sliderLabel: string;
  min: number;
  max: number;
  step: number;
  defaultMultiplier: number;
  metrics: Array<{
    name: string;
    baseValue: number;
    scaleFactor: number;
    unit: string;
    precision: number;
  }>;
}

export interface LegoComparisonTableBlock {
  type: 'comparison_table';
  title: string;
  columns: string[];
  rows: string[][];
}

export type LegoUiBlock =
  | LegoMetricRowBlock
  | LegoBarChartBlock
  | LegoFormulaSliderBlock
  | LegoComparisonTableBlock;

export interface LegoValidationResult {
  valid: boolean;
  blocks: LegoUiBlock[];
  rejectionReason?: string;
}

const UNSAFE_HTML_OR_SCRIPT_RE = /<\s*script|javascript:|onerror\s*=|onload\s*=|\beval\s*\(|new\s+Function/i;

function containsUnsafeStrings(value: unknown): boolean {
  if (typeof value === 'string') {
    return UNSAFE_HTML_OR_SCRIPT_RE.test(value);
  }
  if (Array.isArray(value)) {
    return value.some(containsUnsafeStrings);
  }
  if (value && typeof value === 'object') {
    return Object.values(value).some(containsUnsafeStrings);
  }
  return false;
}

/**
 * Schema-Driven Generative Lego UI Validator (docs/10 §2.5):
 * Zero eval/HTML/JS permitted; FormulaSlider strictly uses declarative numeric linear parameters.
 */
export function validateLegoUiPayload(rawJson: unknown): LegoValidationResult {
  if (containsUnsafeStrings(rawJson)) {
    return {
      valid: false,
      blocks: [],
      rejectionReason: 'Phát hiện mã HTML/JavaScript bị cấm trong dữ liệu Lego UI.',
    };
  }

  const candidates = Array.isArray(rawJson) ? rawJson : [rawJson];
  const validBlocks: LegoUiBlock[] = [];

  for (const item of candidates) {
    if (!item || typeof item !== 'object') {
      return { valid: false, blocks: [], rejectionReason: 'Phần tử Lego không đúng cấu trúc.' };
    }
    const obj = item as Record<string, unknown>;

    if (obj.type === 'metric_row' && Array.isArray(obj.items)) {
      const ok = obj.items.every(
        (m) =>
          m &&
          typeof m === 'object' &&
          typeof (m as Record<string, unknown>).label === 'string' &&
          typeof (m as Record<string, unknown>).value === 'string',
      );
      if (!ok) return { valid: false, blocks: [], rejectionReason: 'metric_row không hợp lệ.' };
      validBlocks.push(obj as unknown as LegoMetricRowBlock);
      continue;
    }

    if (obj.type === 'bar_chart' && typeof obj.title === 'string' && Array.isArray(obj.bars)) {
      if (obj.minY !== undefined && obj.minY !== 0) {
        return {
          valid: false,
          blocks: [],
          rejectionReason: 'Biểu đồ cột bắt buộc trục Y bắt đầu từ 0.',
        };
      }
      const ok = obj.bars.every(
        (b) =>
          b &&
          typeof b === 'object' &&
          typeof (b as Record<string, unknown>).label === 'string' &&
          typeof (b as Record<string, unknown>).value === 'number' &&
          Number.isFinite((b as Record<string, unknown>).value) &&
          ((b as Record<string, unknown>).value as number) >= 0,
      );
      if (!ok) return { valid: false, blocks: [], rejectionReason: 'bar_chart có giá trị âm/lỗi.' };
      validBlocks.push({
        type: 'bar_chart',
        title: obj.title,
        unit: typeof obj.unit === 'string' ? obj.unit : '',
        minY: 0,
        bars: obj.bars as Array<{ label: string; value: number }>,
      });
      continue;
    }

    if (
      obj.type === 'formula_slider' &&
      typeof obj.title === 'string' &&
      typeof obj.min === 'number' &&
      typeof obj.max === 'number' &&
      obj.max > obj.min &&
      Array.isArray(obj.metrics)
    ) {
      const ok = obj.metrics.every(
        (m) =>
          m &&
          typeof m === 'object' &&
          typeof (m as Record<string, unknown>).name === 'string' &&
          typeof (m as Record<string, unknown>).baseValue === 'number' &&
          typeof (m as Record<string, unknown>).scaleFactor === 'number',
      );
      if (!ok) return { valid: false, blocks: [], rejectionReason: 'formula_slider sai tham số.' };
      validBlocks.push(obj as unknown as LegoFormulaSliderBlock);
      continue;
    }

    if (
      obj.type === 'comparison_table' &&
      typeof obj.title === 'string' &&
      Array.isArray(obj.columns) &&
      Array.isArray(obj.rows)
    ) {
      validBlocks.push(obj as unknown as LegoComparisonTableBlock);
      continue;
    }

    return {
      valid: false,
      blocks: [],
      rejectionReason: `Loại widget không được phép: ${String(obj.type)}`,
    };
  }

  return { valid: validBlocks.length > 0, blocks: validBlocks };
}

export function evaluateFormulaMetric(
  metric: LegoFormulaSliderBlock['metrics'][number],
  multiplier: number,
): string {
  const value = metric.baseValue * (1 + (multiplier - 1) * metric.scaleFactor);
  const rounded = value.toFixed(Math.max(0, Math.min(4, metric.precision)));
  return `${rounded} ${metric.unit}`.trim();
}
