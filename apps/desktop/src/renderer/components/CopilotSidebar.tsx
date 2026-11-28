import React, { useState } from 'react';
import { evaluateFormulaMetric, type LegoUiBlock, type ModelRole } from '@velox/core/browser';
import type {
  AgentApprovalPrompt,
  AiCopilotReply,
  DataViewState,
  DesktopStateSnapshot,
} from '../../shared/ipc-contract.js';

interface CopilotSidebarProps {
  state: DesktopStateSnapshot;
  dataViewState: DataViewState;
  onSetDataViewState: (s: DataViewState) => void;
  pendingApproval: AgentApprovalPrompt | null;
  onResolveApproval: (runId: string, approved: boolean) => Promise<void>;
  onPanicStop: () => Promise<void>;
  onOpenByok: () => void;
  onRescanOllama: () => Promise<void>;
}

function LegoBlockView({ block }: { block: LegoUiBlock }) {
  const [multiplier, setMultiplier] = useState(
    block.type === 'formula_slider' ? block.defaultMultiplier : 1,
  );

  if (block.type === 'bar_chart') {
    const maxVal = Math.max(1, ...block.bars.map((b) => b.value));
    return (
      <div className="mono-chart">
        <div className="t-label">{block.title}</div>
        <div className="mono-bars-grid" aria-label={block.title}>
          {block.bars.map((bar) => {
            const pct = Math.max(4, Math.round((bar.value / maxVal) * 100));
            return (
              <div key={bar.label} className="mono-bar-col">
                <span className="t-caption mono">
                  {bar.value} {block.unit}
                </span>
                <div className="mono-bar-fill" style={{ height: `${pct}%` }} />
                <span className="t-caption">{bar.label}</span>
              </div>
            );
          })}
        </div>
        <span className="t-caption">Trục gốc cố định: 0 {block.unit}</span>
      </div>
    );
  }

  if (block.type === 'formula_slider') {
    return (
      <div className="card-elevated" style={{ padding: 'var(--sp-3)', display: 'grid', gap: 'var(--sp-2)' }}>
        <div className="t-label">{block.title}</div>
        <div className="form-field">
          <label htmlFor="lego-formula-range" className="t-caption">
            {block.sliderLabel}: <strong className="mono">{multiplier}x</strong>
          </label>
          <input
            id="lego-formula-range"
            type="range"
            min={block.min}
            max={block.max}
            step={block.step}
            value={multiplier}
            onChange={(e) => setMultiplier(Number(e.target.value))}
          />
        </div>
        {block.metrics.map((m) => (
          <div key={m.name} style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--sp-2)' }}>
            <span className="t-caption">{m.name}</span>
            <strong className="t-label mono">{evaluateFormulaMetric(m, multiplier)}</strong>
          </div>
        ))}
      </div>
    );
  }

  if (block.type === 'metric_row') {
    return (
      <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
        {block.items.map((item) => (
          <div key={item.label} className="pill pill-accent mono">
            {item.label}: {item.value}
          </div>
        ))}
      </div>
    );
  }

  return null;
}

export function CopilotSidebar({
  state,
  dataViewState,
  onSetDataViewState,
  pendingApproval,
  onResolveApproval,
  onPanicStop,
  onOpenByok,
  onRescanOllama,
}: CopilotSidebarProps) {
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<ModelRole>('balanced');
  const [includeTab, setIncludeTab] = useState(true);
  const [includeSplit, setIncludeSplit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replies, setReplies] = useState<Array<{ q: string; reply: AiCopilotReply }>>([]);
  const [agentStatus, setAgentStatus] = useState<string | null>(null);

  const handleSend = async (customQuery?: string) => {
    const q = (customQuery ?? query).trim();
    if (!q || busy) return;
    setBusy(true);
    try {
      const reply = await window.velox.askCopilot({
        query: q,
        role,
        includeTabContext: includeTab,
        includeSplitTabs: includeSplit,
      });
      setReplies((prev) => [...prev, { q, reply }]);
      if (!customQuery) setQuery('');
    } finally {
      setBusy(false);
    }
  };

  const handleRunAgent = async () => {
    const res = await window.velox.runAgentAction({ goal: 'Kiểm tra và đặt hàng trên trang hiện tại' });
    setAgentStatus(res.message);
  };

  return (
    <aside className="velox-copilot" aria-label="Velox AI Copilot">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--sp-2)' }}>
        <h2 className="t-heading">Velox Copilot AI</h2>
        <span className="pill pill-accent mono">
          {state.ollamaStatus.online ? 'Ollama $0' : 'BYOK Ready'}
        </span>
      </div>

      {/* Prefix Cache & PII Context Selector */}
      <div style={{ display: 'flex', gap: 'var(--sp-1)', flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${includeTab ? 'btn-soft' : ''}`}
          style={{ minHeight: '28px', fontSize: 'var(--fs-caption)' }}
          onClick={() => setIncludeTab((v) => !v)}
        >
          @tab hiện tại
        </button>
        <button
          type="button"
          className={`btn ${includeSplit ? 'btn-soft' : ''}`}
          style={{ minHeight: '28px', fontSize: 'var(--fs-caption)' }}
          onClick={() => setIncludeSplit((v) => !v)}
        >
          @split ({state.splitTabIds.length})
        </button>
        <select
          aria-label="Vai trò Mô hình AI"
          value={role}
          onChange={(e) => setRole(e.target.value as ModelRole)}
          className="form-input"
          style={{ minHeight: '28px', padding: '2px 6px', fontSize: 'var(--fs-caption)' }}
        >
          <option value="fast">Nhanh ($0 ưu tiên)</option>
          <option value="balanced">Cân bằng</option>
          <option value="reasoning">Suy luận sâu</option>
          <option value="vision">Thị giác</option>
        </select>
      </div>

      {/* Explicit Human-in-the-Loop Safety Gate Prompt */}
      {pendingApproval && (
        <div className="state-box state-box-error" role="alertdialog" aria-label="Cổng Phanh An Toàn">
          <div className="t-label">Safety Gate: Chờ xác nhận</div>
          <p className="t-caption" style={{ color: 'inherit', margin: 0 }}>
            {pendingApproval.consequenceMessage}
          </p>
          <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void onResolveApproval(pendingApproval.runId, true)}
            >
              Xác nhận gửi đơn hàng
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void onResolveApproval(pendingApproval.runId, false)}
            >
              Từ chối & giữ nguyên
            </button>
          </div>
        </div>
      )}

      {/* Agent Actions & Esc Panic Stop */}
      <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-soft" onClick={() => void handleRunAgent()}>
          Chạy Agent WebMCP
        </button>
        <button type="button" className="btn btn-danger" onClick={() => void onPanicStop()}>
          Dừng khẩn cấp (Esc)
        </button>
      </div>
      {agentStatus && <div className="pill pill-warning">{agentStatus}</div>}

      {/* Mandatory 3 Data States + Live Replies */}
      <div className="copilot-stream">
        {dataViewState === 'loading' && (
          <div style={{ display: 'grid', gap: 'var(--sp-2)' }} aria-label="Đang tải dữ liệu AI">
            <div className="skeleton" style={{ height: '24px', width: '65%' }} />
            <div className="skeleton" style={{ height: '72px', width: '100%' }} />
            <div className="skeleton" style={{ height: '48px', width: '85%' }} />
          </div>
        )}

        {dataViewState === 'error' && (
          <div className="state-box state-box-error">
            <div className="t-label">[AI_LOCAL_DAEMON_OFFLINE] Không tìm thấy Ollama</div>
            <p className="t-caption" style={{ color: 'inherit', margin: 0 }}>
              Không kết nối được 127.0.0.1:11434 hoặc chưa cấu hình khoá đám mây.
            </p>
            <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
              <button type="button" className="btn" onClick={() => void onRescanOllama()}>
                Quét lại Ollama
              </button>
              <button type="button" className="btn btn-primary" onClick={onOpenByok}>
                Mở cài đặt khoá BYOK
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => onSetDataViewState('normal')}>
                Đóng thông báo
              </button>
            </div>
          </div>
        )}

        {dataViewState === 'empty' || (dataViewState === 'normal' && replies.length === 0) ? (
          <div className="state-box">
            <div className="t-label">Sẵn sàng đồng hành cùng Tab của bạn</div>
            <p className="t-caption" style={{ margin: 0 }}>
              Hỏi bất cứ điều gì về trang đang mở, hoặc thử mô phỏng chi phí & RAM bằng Lego UI.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleSend('So sánh RAM và mô phỏng bảng giá chi phí của trang này')}
            >
              So sánh RAM & Giá (Lego UI)
            </button>
          </div>
        ) : null}

        {dataViewState === 'normal' &&
          replies.map(({ q, reply }) => (
            <React.Fragment key={reply.requestId}>
              <div className="copilot-msg user">
                <span className="t-body">{q}</span>
              </div>
              <div className="copilot-msg">
                <div style={{ display: 'flex', gap: 'var(--sp-1)', flexWrap: 'wrap' }}>
                  <span className="pill mono">{reply.modelUsed}</span>
                  {reply.redactedCount > 0 && (
                    <span className="pill pill-success mono">
                      Đã che {reply.redactedCount} mục PII
                    </span>
                  )}
                  <span className="pill pill-accent mono">Prefix #{reply.prefixHashHex}</span>
                </div>
                {reply.fallbackNotice && <div className="pill pill-warning">{reply.fallbackNotice}</div>}
                <p className="t-body" style={{ whiteSpace: 'pre-wrap' }}>
                  {reply.text}
                </p>
                {reply.legoBlocks.map((block, idx) => (
                  <LegoBlockView key={`${reply.requestId}_${idx}`} block={block} />
                ))}
                {reply.errorInfo && (
                  <button type="button" className="btn btn-soft" onClick={onOpenByok}>
                    {reply.errorInfo.recoveryAction}
                  </button>
                )}
              </div>
            </React.Fragment>
          ))}
      </div>

      {/* Accessible Label-Outside Form */}
      <form
        className="form-field"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
      >
        <label htmlFor="copilot-prompt-input" className="form-label">
          Hỏi AI về trang hiện tại
        </label>
        <div style={{ display: 'flex', gap: 'var(--sp-2)' }}>
          <input
            id="copilot-prompt-input"
            className="form-input"
            style={{ flex: 1 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Nhập câu hỏi hoặc lệnh @tabs..."
          />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Đang xử lý...' : 'Gửi câu hỏi'}
          </button>
        </div>
      </form>
    </aside>
  );
}
