import React, { useState } from 'react';
import type { ProviderType } from '@velox/core/browser';
import type { DesktopStateSnapshot } from '../../shared/ipc-contract.js';

interface ByokStudioModalProps {
  state: DesktopStateSnapshot;
  onClose: () => void;
  onUpdated: (next: DesktopStateSnapshot) => void;
}

export function ByokStudioModal({ state, onClose, onUpdated }: ByokStudioModalProps) {
  const [providerType, setProviderType] = useState<ProviderType>('openai');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [defaultModel, setDefaultModel] = useState('gpt-4.1-mini');
  const [apiKey, setApiKey] = useState('');
  const [dailyBudgetUsd, setDailyBudgetUsd] = useState(
    String((state.dailyBudgetMicroUsd / 1_000_000).toFixed(2)),
  );
  const [keyError, setKeyError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const validateKeyOnBlur = (): boolean => {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      setKeyError(null);
      return true;
    }
    if (providerType !== 'ollama' && trimmed.length < 12) {
      setKeyError('Khoá API quá ngắn (tối thiểu 12 ký tự). Velox giữ nguyên dữ liệu bạn đang nhập để bạn sửa.');
      return false;
    }
    setKeyError(null);
    return true;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateKeyOnBlur()) return;
    const budgetMicro = Math.max(100_000, Math.round(Number(dailyBudgetUsd || '2') * 1_000_000));
    const next = await window.velox.saveProviderKey({
      providerId: `prov_${providerType}`,
      providerType,
      displayName: `${providerType.toUpperCase()} BYOK`,
      baseUrl,
      defaultModel,
      apiKey,
      dailyBudgetMicroUsd: budgetMicro,
    });
    onUpdated(next);
    setApiKey('');
    setSavedNotice('Đã mã hoá và lưu khoá vào OS Keychain (0 byte plaintext trong SQLite).');
  };

  const spendUsd = state.dailySpendMicroUsd / 1_000_000;
  const budgetUsd = state.dailyBudgetMicroUsd / 1_000_000;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="BYOK Keychain & Ngân sách AI">
      <div className="modal-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 className="t-title">BYOK AI Studio & Khoá Phần cứng OS Keychain</h2>
            <p className="t-caption" style={{ margin: 0 }}>
              Tự cắm API Key OpenAI, Anthropic, Gemini, DeepSeek hoặc dùng Local Ollama chi phí $0.
            </p>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Đóng cửa sổ
          </button>
        </div>

        {/* Monochrome Spend vs Budget Chart starting at 0 */}
        <div className="mono-chart">
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span className="t-label">Chi tiêu hôm nay (micro_usd)</span>
            <span className="t-label mono">
              ${spendUsd.toFixed(4)} / ${budgetUsd.toFixed(2)} USD
            </span>
          </div>
          <div className="mono-bars-grid">
            <div className="mono-bar-col">
              <span className="t-caption mono">${spendUsd.toFixed(4)}</span>
              <div
                className="mono-bar-fill"
                style={{ height: `${Math.max(4, Math.min(100, Math.round((spendUsd / Math.max(0.01, budgetUsd)) * 100)))}%` }}
              />
              <span className="t-caption">Đã dùng</span>
            </div>
            <div className="mono-bar-col">
              <span className="t-caption mono">${budgetUsd.toFixed(2)}</span>
              <div className="mono-bar-fill" style={{ height: '100%', opacity: 0.35 }} />
              <span className="t-caption">Trần ngày</span>
            </div>
          </div>
        </div>

        <form onSubmit={(e) => void handleSave(e)} style={{ display: 'grid', gap: 'var(--sp-3)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 'var(--sp-3)' }}>
            <div className="form-field">
              <label htmlFor="byok-provider" className="form-label">Nhà cung cấp AI</label>
              <select
                id="byok-provider"
                className="form-input"
                value={providerType}
                onChange={(e) => {
                  const pt = e.target.value as ProviderType;
                  setProviderType(pt);
                  if (pt === 'anthropic') {
                    setBaseUrl('https://api.anthropic.com');
                    setDefaultModel('claude-sonnet-4-5');
                  } else if (pt === 'gemini') {
                    setBaseUrl('https://generativelanguage.googleapis.com');
                    setDefaultModel('gemini-2.5-flash');
                  } else if (pt === 'ollama') {
                    setBaseUrl('http://127.0.0.1:11434');
                    setDefaultModel('qwen2.5:7b');
                  } else {
                    setBaseUrl('https://api.openai.com/v1');
                    setDefaultModel('gpt-4.1-mini');
                  }
                }}
              >
                <option value="openai">OpenAI / Custom</option>
                <option value="anthropic">Anthropic Claude</option>
                <option value="gemini">Google Gemini</option>
                <option value="deepseek">DeepSeek</option>
                <option value="groq">Groq</option>
                <option value="ollama">Local Ollama ($0)</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="byok-model" className="form-label">Model mặc định</label>
              <input
                id="byok-model"
                className="form-input"
                value={defaultModel}
                onChange={(e) => setDefaultModel(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="byok-budget" className="form-label">Trần chi tiêu ngày (USD)</label>
              <input
                id="byok-budget"
                className="form-input mono"
                type="number"
                step="0.5"
                min="0.1"
                value={dailyBudgetUsd}
                onChange={(e) => setDailyBudgetUsd(e.target.value)}
              />
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="byok-key" className="form-label">API Key (Lưu bằng OS Keychain safeStorage)</label>
            <input
              id="byok-key"
              type="password"
              className="form-input mono"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              onBlur={validateKeyOnBlur}
              placeholder="sk-... hoặc AIza..."
            />
            {keyError && <span className="form-error">{keyError}</span>}
          </div>

          {savedNotice && <div className="pill pill-success">{savedNotice}</div>}

          <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary">
              Lưu khoá vào Keychain
            </button>
            <button
              type="button"
              className="btn"
              onClick={async () => onUpdated(await window.velox.rescanOllama())}
            >
              Quét lại Ollama ({state.ollamaStatus.online ? `${state.ollamaStatus.models.length} model` : 'Offline'})
            </button>
          </div>
        </form>

        <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
          {state.providers.map((p) => (
            <span key={p.id} className={`pill ${p.hasSecret ? 'pill-success' : ''}`}>
              {p.display_name}: {p.hasSecret ? 'Đã cấu hình Keychain' : 'Chưa có khoá'}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
