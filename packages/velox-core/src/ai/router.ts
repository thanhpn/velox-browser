import { randomBytes } from 'node:crypto';
import type { VeloxDatabase } from '../db/database.js';
import { redactSensitiveText, wrapUntrustedPageContext } from '../privacy/redactor.js';
import type { AiProviderConfigRecord, ModelRole, ProviderType } from '../types.js';
import { buildCanonicalCachedPrefix } from './context-pruner.js';
import { VeloxError } from './error-codes.js';

export interface UnifiedChatMessage {
  sender: 'user' | 'assistant' | 'tool';
  text: string;
  untrustedPageContext?: Array<{
    tabId: string;
    url: string;
    title: string;
    extractedText: string;
  }>;
}

export interface UnifiedChatRequest {
  requestId: string;
  role: ModelRole;
  systemPrompt: string;
  messages: UnifiedChatMessage[];
  maxOutputTokens: number;
  temperature: number;
  allowFallback: boolean;
  preferredProviderId?: string;
  allowExcludedDomainOverride?: boolean;
  redactContactPii?: boolean;
  dailyBudgetMicroUsd?: number;
}

export interface UnifiedStreamChunk {
  requestId: string;
  deltaText: string;
  modelUsed: string;
  providerId: string;
  fallbackNotice?: string;
  redactedCount?: number;
  finishReason?: 'stop' | 'length' | 'error';
  usage?: {
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    estimatedCostMicroUsd: number;
  };
}

export interface OmniboxIntentResult {
  intent: 'url' | 'command' | 'cross_tab_ai' | 'ai_answer' | 'search';
  normalizedTarget: string;
  instantAnswer?: string;
  confidence: number;
  latencyMs: number;
}

export interface KeychainResolver {
  getSecret(keychainRefId: string): Promise<string | null> | string | null;
}

export interface RouterDeps {
  db: VeloxDatabase;
  keychain: KeychainResolver;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  nowDateString?: () => string;
}

/**
 * <15ms local Omnibox Intent Classifier (Dia-superior: handles URLs, safe math,
 * commands `>`, cross-tab `@tabs`/`@split`, natural AI queries, and web search).
 */
export function classifyOmniboxInput(rawInput: string): OmniboxIntentResult {
  const t0 = performance.now();
  const trimmed = rawInput.trim();
  const finish = (
    intent: OmniboxIntentResult['intent'],
    normalizedTarget: string,
    confidence: number,
    instantAnswer?: string,
  ): OmniboxIntentResult => ({
    intent,
    normalizedTarget,
    instantAnswer,
    confidence,
    latencyMs: Math.round((performance.now() - t0) * 1000) / 1000,
  });

  if (!trimmed) return finish('search', '', 1);
  if (trimmed.startsWith('>')) {
    return finish('command', trimmed.slice(1).trim(), 0.99);
  }
  if (/^@(?:tabs|split|memory)\b/i.test(trimmed)) {
    return finish('cross_tab_ai', trimmed, 0.98);
  }

  // Safe arithmetic calculator (strictly digits + +-*/() only, zero eval)
  if (/^[0-9+\-*/().\s]{3,40}$/.test(trimmed) && /[+\-*/]/.test(trimmed)) {
    const val = evaluateSafeArithmetic(trimmed);
    if (val !== null) {
      return finish('ai_answer', trimmed, 0.97, `= ${Number.isInteger(val) ? val : val.toFixed(4).replace(/\.?0+$/, '')}`);
    }
  }

  if (/^(https?:\/\/|velox:\/\/|about:)/i.test(trimmed)) {
    return finish('url', trimmed, 1);
  }

  if (
    /^(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/.*)?$/i.test(trimmed) ||
    (!/\s/.test(trimmed) && /^[a-z0-9-]+(?:\.[a-z]{2,})+(?:\/.*)?$/i.test(trimmed))
  ) {
    const proto = /^(?:localhost|127\.0\.0\.1)/i.test(trimmed) ? 'http://' : 'https://';
    return finish('url', `${proto}${trimmed}`, 0.96);
  }

  if (
    trimmed.endsWith('?') ||
    /^(so sánh|tóm tắt|giải thích|dịch|viết|tìm hiểu|hãy|tại sao|làm sao|compare|summarize|explain|how|why)\b/i.test(
      trimmed,
    )
  ) {
    return finish('ai_answer', trimmed, 0.9);
  }

  return finish('search', trimmed, 0.85);
}

function evaluateSafeArithmetic(expr: string): number | null {
  const tokens = expr.match(/\d+(?:\.\d+)?|[+\-*/()]/g);
  if (!tokens || tokens.join('') !== expr.replace(/\s+/g, '')) return null;
  let pos = 0;

  const parseExpr = (): number => {
    let left = parseTerm();
    while (tokens[pos] === '+' || tokens[pos] === '-') {
      const op = tokens[pos++]!;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };
  const parseTerm = (): number => {
    let left = parseFactor();
    while (tokens[pos] === '*' || tokens[pos] === '/') {
      const op = tokens[pos++]!;
      const right = parseFactor();
      if (op === '/' && right === 0) throw new Error('DIV0');
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };
  const parseFactor = (): number => {
    if (tokens[pos] === '(') {
      pos++;
      const val = parseExpr();
      if (tokens[pos] !== ')') throw new Error('PAREN');
      pos++;
      return val;
    }
    if (tokens[pos] === '-') {
      pos++;
      return -parseFactor();
    }
    const raw = tokens[pos++];
    if (!raw || !/^\d/.test(raw)) throw new Error('NUM');
    return Number(raw);
  };

  try {
    const res = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(res)) return null;
    return res;
  } catch {
    return null;
  }
}

export function selectModelForRole(provider: AiProviderConfigRecord, role: ModelRole): string {
  switch (role) {
    case 'fast':
      return provider.role_fast_model ?? provider.default_model;
    case 'balanced':
      return provider.role_balanced_model ?? provider.default_model;
    case 'reasoning':
      return provider.role_reasoning_model ?? provider.default_model;
    case 'vision':
      return provider.role_vision_model ?? provider.default_model;
  }
}

export function estimateCostMicroUsd(
  providerType: ProviderType,
  inputTokens: number,
  cachedInputTokens: number,
  outputTokens: number,
): number {
  if (providerType === 'ollama' || providerType === 'on_device') return 0;
  // Conservative average blended rates in micro-USD per 1K tokens
  const uncachedIn = Math.max(0, inputTokens - cachedInputTokens);
  const inRatePer1K = providerType === 'deepseek' ? 270 : providerType === 'groq' ? 150 : 1000;
  const cachedRatePer1K = Math.round(inRatePer1K * 0.25);
  const outRatePer1K = providerType === 'deepseek' ? 1100 : providerType === 'groq' ? 400 : 3000;
  return Math.round(
    (uncachedIn * inRatePer1K + cachedInputTokens * cachedRatePer1K + outputTokens * outRatePer1K) / 1000,
  );
}

class RetryableHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class VeloxAiRouter {
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly nowDateString: () => string;

  constructor(private readonly deps: RouterDeps) {
    this.fetchImpl = deps.fetchImpl ?? globalThis.fetch;
    this.sleepImpl = deps.sleepImpl ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.nowDateString =
      deps.nowDateString ?? (() => new Date().toISOString().slice(0, 10));
  }

  async detectOllamaModels(baseUrl = 'http://127.0.0.1:11434'): Promise<{ online: boolean; models: string[] }> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      const res = await this.fetchImpl(`${baseUrl.replace(/\/$/, '')}/api/tags`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return { online: false, models: [] };
      const json = (await res.json()) as { models?: Array<{ name: string }> };
      return {
        online: true,
        models: (json.models ?? []).map((m) => m.name),
      };
    } catch {
      return { online: false, models: [] };
    }
  }

  async *streamChat(req: UnifiedChatRequest): AsyncGenerator<UnifiedStreamChunk> {
    const usageDate = this.nowDateString();
    const dailySpend = this.deps.db.getDailySpendMicroUsd(usageDate);
    const budgetCap = req.dailyBudgetMicroUsd ?? 2_000_000; // Default $2.00/day safety cap

    // Domain exclusion check across all attached tab contexts
    for (const msg of req.messages) {
      for (const ctx of msg.untrustedPageContext ?? []) {
        if (!req.allowExcludedDomainOverride && this.deps.db.isDomainAiExcluded(ctx.url)) {
          throw new VeloxError('AI_DOMAIN_EXCLUDED', ctx.url);
        }
      }
    }

    const enabled = this.deps.db.listProviderConfigs(true);
    if (enabled.length === 0) {
      throw new VeloxError('AI_KEY_MISSING', 'Chưa bật nhà cung cấp AI nào.');
    }

    const orderedCandidates = req.preferredProviderId
      ? [
          ...enabled.filter((p) => p.id === req.preferredProviderId),
          ...enabled.filter((p) => p.id !== req.preferredProviderId),
        ]
      : enabled;

    // If daily budget reached, permit only $0 local providers
    const budgetFiltered =
      dailySpend >= budgetCap
        ? orderedCandidates.filter((p) => p.provider_type === 'ollama' || p.provider_type === 'on_device')
        : orderedCandidates;

    if (budgetFiltered.length === 0) {
      throw new VeloxError('AI_BUDGET_EXCEEDED');
    }

    const candidates = req.allowFallback ? budgetFiltered : [budgetFiltered[0]!];
    const sessionNonce = randomBytes(6).toString('hex');
    const lastUserQuery = [...req.messages].reverse().find((m) => m.sender === 'user')?.text ?? '';

    let lastError: unknown;
    for (let idx = 0; idx < candidates.length; idx++) {
      const provider = candidates[idx]!;
      const modelId = selectModelForRole(provider, req.role);
      const isLocal = provider.provider_type === 'ollama' || provider.provider_type === 'on_device';

      const apiKey = isLocal ? '' : await this.deps.keychain.getSecret(provider.keychain_ref_id);
      if (!isLocal && !apiKey) {
        lastError = new VeloxError('AI_KEY_MISSING', provider.display_name);
        continue;
      }

      // Apply 4-layer redaction + nonce wrapping + canonical prefix cache order
      let totalRedacted = 0;
      const tabSlices = [];
      for (const msg of req.messages) {
        for (const ctx of msg.untrustedPageContext ?? []) {
          const textForSend = isLocal
            ? ctx.extractedText
            : (() => {
                const res = redactSensitiveText(ctx.extractedText, {
                  redactContactPii: req.redactContactPii !== false,
                });
                totalRedacted += res.redactedCount;
                return res.redactedText;
              })();
          tabSlices.push({
            tabId: ctx.tabId,
            url: ctx.url,
            title: ctx.title,
            cleanText: wrapUntrustedPageContext(ctx.tabId, ctx.url, textForSend, sessionNonce),
          });
        }
      }

      const { systemPrefix } = buildCanonicalCachedPrefix({
        personaSystemPrompt: req.systemPrompt,
        tabs: tabSlices,
        queryForPruning: lastUserQuery,
      });

      const preparedMessages = req.messages.map((m) => {
        if (isLocal || m.sender === 'assistant') return { role: m.sender, content: m.text };
        const res = redactSensitiveText(m.text, { redactContactPii: req.redactContactPii !== false });
        totalRedacted += res.redactedCount;
        return { role: m.sender === 'tool' ? 'user' : m.sender, content: res.redactedText };
      });

      const fallbackNotice =
        idx > 0 ? `Đã tự chuyển dự phòng sang ${provider.display_name} (${modelId}).` : undefined;

      const delays = [500, 1500];
      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          let emittedAny = false;
          for await (const chunk of this.dispatchProviderStream({
            provider,
            modelId,
            apiKey: apiKey ?? '',
            systemPrefix,
            messages: preparedMessages,
            maxOutputTokens: req.maxOutputTokens,
            temperature: req.temperature,
            requestId: req.requestId,
          })) {
            const augmented: UnifiedStreamChunk = {
              ...chunk,
              fallbackNotice: !emittedAny ? fallbackNotice : undefined,
              redactedCount: !emittedAny ? totalRedacted : undefined,
            };
            emittedAny = true;
            if (augmented.usage) {
              this.deps.db.recordTokenUsageAtomic({
                usageDate,
                providerId: provider.id,
                modelId,
                inputTokens: augmented.usage.inputTokens,
                cachedInputTokens: augmented.usage.cachedInputTokens,
                outputTokens: augmented.usage.outputTokens,
                costMicroUsd: augmented.usage.estimatedCostMicroUsd,
              });
            }
            yield augmented;
          }
          return;
        } catch (err) {
          lastError = err;
          if (err instanceof RetryableHttpError && attempt < delays.length) {
            await this.sleepImpl(delays[attempt]!);
            continue;
          }
          break;
        }
      }
    }

    if (lastError instanceof VeloxError) throw lastError;
    if (lastError instanceof RetryableHttpError) {
      throw new VeloxError('AI_RATE_LIMITED');
    }
    throw lastError instanceof Error ? lastError : new VeloxError('AI_PROVIDER_ERROR');
  }

  private async *dispatchProviderStream(params: {
    provider: AiProviderConfigRecord;
    modelId: string;
    apiKey: string;
    systemPrefix: string;
    messages: Array<{ role: string; content: string }>;
    maxOutputTokens: number;
    temperature: number;
    requestId: string;
  }): AsyncGenerator<UnifiedStreamChunk> {
    const { provider, modelId, apiKey } = params;
    const base = provider.base_url.replace(/\/$/, '');

    if (provider.provider_type === 'ollama') {
      let res: Response;
      try {
        res = await this.fetchImpl(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: modelId,
            stream: true,
            keep_alive: '15m',
            options: { temperature: params.temperature, num_predict: params.maxOutputTokens },
            messages: [{ role: 'system', content: params.systemPrefix }, ...params.messages],
          }),
        });
      } catch {
        throw new VeloxError('AI_LOCAL_DAEMON_OFFLINE');
      }
      if (!res.ok || !res.body) throw new VeloxError('AI_LOCAL_DAEMON_OFFLINE', `HTTP ${res.status}`);

      for await (const line of iterateLines(res.body)) {
        if (!line) continue;
        const json = JSON.parse(line) as {
          message?: { content?: string };
          done?: boolean;
          prompt_eval_count?: number;
          eval_count?: number;
        };
        const deltaText = json.message?.content ?? '';
        yield {
          requestId: params.requestId,
          deltaText,
          modelUsed: modelId,
          providerId: provider.id,
          finishReason: json.done ? 'stop' : undefined,
          usage: json.done
            ? {
                inputTokens: json.prompt_eval_count ?? 0,
                cachedInputTokens: 0,
                outputTokens: json.eval_count ?? 0,
                estimatedCostMicroUsd: 0,
              }
            : undefined,
        };
      }
      return;
    }

    if (provider.provider_type === 'anthropic') {
      const res = await this.fetchImpl(`${base}/v1/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: modelId,
          max_tokens: params.maxOutputTokens,
          temperature: params.temperature,
          stream: true,
          system: [{ type: 'text', text: params.systemPrefix, cache_control: { type: 'ephemeral' } }],
          messages: params.messages.map((m) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: m.content,
          })),
        }),
      });
      this.throwOnHttpError(res.status);
      if (!res.body) return;
      let inputTokens = 0;
      let cachedInputTokens = 0;
      let outputTokens = 0;

      for await (const line of iterateLines(res.body)) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        const evt = JSON.parse(payload) as {
          type?: string;
          delta?: { text?: string };
          message?: { usage?: { input_tokens?: number; cache_read_input_tokens?: number } };
          usage?: { output_tokens?: number };
        };
        if (evt.message?.usage) {
          inputTokens = evt.message.usage.input_tokens ?? 0;
          cachedInputTokens = evt.message.usage.cache_read_input_tokens ?? 0;
        }
        if (evt.usage?.output_tokens !== undefined) {
          outputTokens = evt.usage.output_tokens;
        }
        if (evt.type === 'content_block_delta' && evt.delta?.text) {
          yield {
            requestId: params.requestId,
            deltaText: evt.delta.text,
            modelUsed: modelId,
            providerId: provider.id,
          };
        } else if (evt.type === 'message_stop') {
          yield {
            requestId: params.requestId,
            deltaText: '',
            modelUsed: modelId,
            providerId: provider.id,
            finishReason: 'stop',
            usage: {
              inputTokens,
              cachedInputTokens,
              outputTokens,
              estimatedCostMicroUsd: estimateCostMicroUsd(
                provider.provider_type,
                inputTokens,
                cachedInputTokens,
                outputTokens,
              ),
            },
          };
        }
      }
      return;
    }

    if (provider.provider_type === 'gemini') {
      const endpoint = `${base}/v1beta/models/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
      const res = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: params.systemPrefix }] },
          contents: params.messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          })),
          generationConfig: {
            maxOutputTokens: params.maxOutputTokens,
            temperature: params.temperature,
          },
        }),
      });
      this.throwOnHttpError(res.status);
      if (!res.body) return;

      for await (const line of iterateLines(res.body)) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        const evt = JSON.parse(payload) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
          usageMetadata?: {
            promptTokenCount?: number;
            cachedContentTokenCount?: number;
            candidatesTokenCount?: number;
          };
        };
        const text = evt.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
        const done = evt.candidates?.[0]?.finishReason === 'STOP';
        const inTok = evt.usageMetadata?.promptTokenCount ?? 0;
        const cachedTok = evt.usageMetadata?.cachedContentTokenCount ?? 0;
        const outTok = evt.usageMetadata?.candidatesTokenCount ?? 0;
        yield {
          requestId: params.requestId,
          deltaText: text,
          modelUsed: modelId,
          providerId: provider.id,
          finishReason: done ? 'stop' : undefined,
          usage: done
            ? {
                inputTokens: inTok,
                cachedInputTokens: cachedTok,
                outputTokens: outTok,
                estimatedCostMicroUsd: estimateCostMicroUsd('gemini', inTok, cachedTok, outTok),
              }
            : undefined,
        };
      }
      return;
    }

    // OpenAI-compatible SSE (openai, deepseek, groq, openrouter, custom)
    const chatUrl = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    const res = await this.fetchImpl(chatUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelId,
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: params.maxOutputTokens,
        temperature: params.temperature,
        messages: [{ role: 'system', content: params.systemPrefix }, ...params.messages],
      }),
    });
    this.throwOnHttpError(res.status);
    if (!res.body) return;

    for await (const line of iterateLines(res.body)) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      const evt = JSON.parse(payload) as {
        choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          prompt_tokens_details?: { cached_tokens?: number };
        };
      };
      const deltaText = evt.choices?.[0]?.delta?.content ?? '';
      const finishReason = evt.choices?.[0]?.finish_reason === 'stop' ? 'stop' : undefined;
      const inTok = evt.usage?.prompt_tokens ?? 0;
      const cachedTok = evt.usage?.prompt_tokens_details?.cached_tokens ?? 0;
      const outTok = evt.usage?.completion_tokens ?? 0;
      yield {
        requestId: params.requestId,
        deltaText,
        modelUsed: modelId,
        providerId: provider.id,
        finishReason,
        usage: evt.usage
          ? {
              inputTokens: inTok,
              cachedInputTokens: cachedTok,
              outputTokens: outTok,
              estimatedCostMicroUsd: estimateCostMicroUsd(
                provider.provider_type,
                inTok,
                cachedTok,
                outTok,
              ),
            }
          : undefined,
      };
    }
  }

  private throwOnHttpError(status: number): void {
    if (status === 401 || status === 403) {
      throw new VeloxError('AI_KEY_INVALID', `HTTP ${status}`);
    }
    if (status === 429 || status === 503 || status === 504) {
      throw new RetryableHttpError(status, `HTTP ${status}`);
    }
    if (status === 413) {
      throw new VeloxError('AI_CONTEXT_TOO_LARGE', `HTTP ${status}`);
    }
    if (status >= 400) {
      throw new VeloxError('AI_PROVIDER_ERROR', `HTTP ${status}`);
    }
  }
}

async function* iterateLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx = buffer.indexOf('\n');
      while (idx !== -1) {
        yield buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        idx = buffer.indexOf('\n');
      }
    }
    const tail = (buffer + decoder.decode()).trim();
    if (tail) yield tail;
  } finally {
    reader.releaseLock();
  }
}
