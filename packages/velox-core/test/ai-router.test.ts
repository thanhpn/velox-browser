import { describe, expect, it } from 'vitest';
import { VeloxDatabase } from '../src/db/database.js';
import { buildCanonicalCachedPrefix, pruneContextHeadingBm25 } from '../src/ai/context-pruner.js';
import { resolveVeloxError } from '../src/ai/error-codes.js';
import { evaluateFormulaMetric, validateLegoUiPayload } from '../src/ai/lego-schema.js';
import { VeloxAiRouter, classifyOmniboxInput } from '../src/ai/router.js';

function streamFromStrings(lines: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const l of lines) controller.enqueue(enc.encode(`${l}\n`));
      controller.close();
    },
  });
}

describe('VeloxAiRouter, ContextPruner & LegoUI', () => {
  it('classifies omnibox intents in <15ms including URLs, math, commands, and @tabs', () => {
    const rUrl = classifyOmniboxInput('github.com/velox/browser');
    expect(rUrl.intent).toBe('url');
    expect(rUrl.normalizedTarget).toBe('https://github.com/velox/browser');
    expect(rUrl.latencyMs).toBeLessThan(15);

    const rMath = classifyOmniboxInput('(1250 + 750) * 1.1');
    expect(rMath.intent).toBe('ai_answer');
    expect(rMath.instantAnswer).toBe('= 2200');

    expect(classifyOmniboxInput('> freeze idle tabs').intent).toBe('command');
    expect(classifyOmniboxInput('@tabs so sánh bảng giá').intent).toBe('cross_tab_ai');
    expect(classifyOmniboxInput('cách tối ưu sqlite wal').intent).toBe('search');
  });

  it('prunes multi-heading documents with BM25 and builds byte-identical prefix cache order', () => {
    const doc = [
      '# Giới thiệu chung',
      'Nội dung mô tả dài '.repeat(25),
      '## Kiến trúc Mạng',
      'Dùng HTTP/3 QUIC và Prefetch '.repeat(20),
      '## Thuật toán Prefix Cache',
      'Sắp xếp cứng System Prompt rồi đến danh sách tab theo tabId giúp tăng tỷ lệ hit 85%.',
      '## Phụ lục Giấy phép',
      'Điều khoản sử dụng dài dòng '.repeat(25),
    ].join('\n');

    const pruned = pruneContextHeadingBm25(doc, 'Prefix Cache tabId', {
      maxOutputChars: 700,
      topKSections: 1,
    });
    expect(pruned.prunedText).toContain('tăng tỷ lệ hit 85%');
    expect(pruned.reductionRatio).toBeGreaterThan(0.5);

    const pA = buildCanonicalCachedPrefix({
      personaSystemPrompt: 'SYS',
      queryForPruning: 'cache',
      tabs: [
        { tabId: 'tab_b', url: 'https://b.test', title: 'B', cleanText: '# B\nBeta' },
        { tabId: 'tab_a', url: 'https://a.test', title: 'A', cleanText: '# A\nAlpha' },
      ],
    });
    const pB = buildCanonicalCachedPrefix({
      personaSystemPrompt: 'SYS',
      queryForPruning: 'cache',
      tabs: [
        { tabId: 'tab_a', url: 'https://a.test', title: 'A', cleanText: '# A\nAlpha' },
        { tabId: 'tab_b', url: 'https://b.test', title: 'B', cleanText: '# B\nBeta' },
      ],
    });
    expect(pA.orderedTabIds).toEqual(['tab_a', 'tab_b']);
    expect(pA.prefixHashHex).toBe(pB.prefixHashHex);
  });

  it('validates declarative Lego UI schemas and blocks unsafe HTML/eval or non-zero baseline', () => {
    const valid = validateLegoUiPayload([
      {
        type: 'bar_chart',
        title: 'Chi phí tháng',
        unit: 'USD',
        minY: 0,
        bars: [
          { label: 'Velox', value: 4 },
          { label: 'Thường', value: 24 },
        ],
      },
      {
        type: 'formula_slider',
        title: 'Mô phỏng tải AI',
        sliderLabel: 'Lưu lượng',
        min: 1,
        max: 4,
        step: 1,
        defaultMultiplier: 1,
        metrics: [{ name: 'Ước tính/ngày', baseValue: 1.5, scaleFactor: 0.25, unit: 'USD', precision: 2 }],
      },
    ]);
    expect(valid.valid).toBe(true);
    const slider = valid.blocks[1];
    if (slider?.type === 'formula_slider') {
      expect(evaluateFormulaMetric(slider.metrics[0]!, 3)).toBe('2.25 USD');
    }

    const unsafe = validateLegoUiPayload([{ type: 'metric_row', items: [{ label: '<script>alert(1)</script>', value: '1' }] }]);
    expect(unsafe.valid).toBe(false);

    const badBaseline = validateLegoUiPayload([{ type: 'bar_chart', title: 'Bias', unit: '$', minY: 10, bars: [{ label: 'A', value: 12 }] }]);
    expect(badBaseline.valid).toBe(false);
    expect(resolveVeloxError('AI_BUDGET_EXCEEDED').recoveryAction).toContain('AI cục bộ');
  });

  it('retries 429, falls back across BYOK providers, records atomic usage, and obeys daily budget cap', async () => {
    const db = new VeloxDatabase(':memory:');
    try {
      db.upsertProviderConfig({
        id: 'prov_openai',
        provider_type: 'openai',
        display_name: 'OpenAI',
        base_url: 'https://api.openai.com/v1',
        default_model: 'gpt-4.1-mini',
        role_fast_model: 'gpt-4.1-nano',
        role_balanced_model: 'gpt-4.1-mini',
        role_reasoning_model: 'o3-mini',
        role_vision_model: 'gpt-4.1',
        keychain_ref_id: 'kc.openai',
        priority_order: 1,
        is_enabled: 1,
        updated_at: 1000,
      });
      db.upsertProviderConfig({
        id: 'prov_anthropic',
        provider_type: 'anthropic',
        display_name: 'Anthropic Claude',
        base_url: 'https://api.anthropic.com',
        default_model: 'claude-sonnet-4-5',
        role_fast_model: 'claude-haiku-4-5',
        role_balanced_model: 'claude-sonnet-4-5',
        role_reasoning_model: 'claude-sonnet-4-5',
        role_vision_model: 'claude-sonnet-4-5',
        keychain_ref_id: 'kc.anthropic',
        priority_order: 2,
        is_enabled: 1,
        updated_at: 1000,
      });
      db.upsertProviderConfig({
        id: 'prov_ollama',
        provider_type: 'ollama',
        display_name: 'Local Ollama',
        base_url: 'http://127.0.0.1:11434',
        default_model: 'qwen2.5:7b',
        role_fast_model: 'qwen2.5:3b',
        role_balanced_model: 'qwen2.5:7b',
        role_reasoning_model: 'qwen2.5:7b',
        role_vision_model: null,
        keychain_ref_id: 'local.ollama',
        priority_order: 3,
        is_enabled: 1,
        updated_at: 1000,
      });

      const calls: string[] = [];
      const mockFetch = (async (url: string | URL) => {
        const u = String(url);
        calls.push(u);
        if (u.includes('openai.com')) {
          return new Response('rate limit', { status: 429 });
        }
        if (u.includes('anthropic.com')) {
          return new Response(
            streamFromStrings([
              'data: {"type":"message_start","message":{"usage":{"input_tokens":500,"cache_read_input_tokens":400}}}',
              'data: {"type":"content_block_delta","delta":{"text":"Xin chào "}}',
              'data: {"type":"content_block_delta","delta":{"text":"từ Claude!"}}',
              'data: {"type":"message_stop","usage":{"output_tokens":50}}',
            ]),
            { status: 200 },
          );
        }
        return new Response(
          streamFromStrings([
            '{"message":{"content":"Chạy $0 cục bộ"},"done":false}',
            '{"message":{"content":""},"done":true,"prompt_eval_count":100,"eval_count":20}',
          ]),
          { status: 200 },
        );
      }) as typeof fetch;

      const router = new VeloxAiRouter({
        db,
        keychain: {
          getSecret: (ref) => (ref === 'kc.openai' ? 'sk-test-1' : ref === 'kc.anthropic' ? 'sk-ant-1' : null),
        },
        fetchImpl: mockFetch,
        sleepImpl: async () => {},
        nowDateString: () => '2026-11-28',
      });

      const chunks = [];
      for await (const c of router.streamChat({
        requestId: 'req_1',
        role: 'balanced',
        systemPrompt: 'Assistant',
        messages: [
          {
            sender: 'user',
            text: 'Tóm tắt key sk-1234567890abcdefghijklmnop',
            untrustedPageContext: [
              { tabId: 't1', url: 'https://example.com', title: 'Ex', extractedText: '# Ex\nOK' },
            ],
          },
        ],
        maxOutputTokens: 256,
        temperature: 0.2,
        allowFallback: true,
        dailyBudgetMicroUsd: 5000,
      })) {
        chunks.push(c);
      }

      // OpenAI tried 1 + 2 retries = 3 calls, then fell back to Anthropic
      expect(calls.filter((c) => c.includes('openai'))).toHaveLength(3);
      expect(chunks.map((c) => c.deltaText).join('')).toBe('Xin chào từ Claude!');
      expect(chunks[0]?.fallbackNotice).toContain('Anthropic Claude');
      expect(chunks[0]?.redactedCount).toBe(1);
      expect(db.getDailySpendMicroUsd('2026-11-28')).toBeGreaterThan(0);

      // Force daily budget exceeded -> automatically routes to $0 local Ollama
      const localChunks = [];
      for await (const c of router.streamChat({
        requestId: 'req_2',
        role: 'fast',
        systemPrompt: 'Assistant',
        messages: [{ sender: 'user', text: 'Ping' }],
        maxOutputTokens: 64,
        temperature: 0,
        allowFallback: true,
        dailyBudgetMicroUsd: 1,
      })) {
        localChunks.push(c);
      }
      expect(localChunks.map((c) => c.deltaText).join('')).toBe('Chạy $0 cục bộ');
      expect(localChunks[0]?.providerId).toBe('prov_ollama');
    } finally {
      db.close();
    }
  });
});
