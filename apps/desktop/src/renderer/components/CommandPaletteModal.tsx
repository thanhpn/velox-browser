import React, { useState } from 'react';
import type { HybridSearchHit } from '@velox/core/browser';
import type { DesktopStateSnapshot } from '../../shared/ipc-contract.js';

interface CommandPaletteModalProps {
  state: DesktopStateSnapshot;
  onClose: () => void;
  onNavigate: (input: string) => Promise<void>;
  onSelectTab: (tabId: string) => Promise<void>;
  onOpenChrono: () => void;
  onOpenSpatial: () => void;
  onOpenByok: () => void;
}

export function CommandPaletteModal({
  state,
  onClose,
  onNavigate,
  onSelectTab,
  onOpenChrono,
  onOpenSpatial,
  onOpenByok,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [memoryHits, setMemoryHits] = useState<HybridSearchHit[]>([]);

  const handleChange = async (val: string) => {
    setQuery(val);
    if (val.trim().length >= 2) {
      setMemoryHits(await window.velox.searchMemory(val));
    } else {
      setMemoryHits([]);
    }
  };

  const filteredTabs = state.tabs.filter(
    (t) =>
      !query.trim() ||
      t.title.toLowerCase().includes(query.toLowerCase()) ||
      t.url.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Bảng lệnh Intent ⌘K">
      <div className="modal-panel" style={{ width: 'min(680px, 92vw)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 className="t-title">Bảng Lệnh Ý Định & Tìm Kiếm Lai RRF (`⌘K`)</h2>
          <button type="button" className="btn" onClick={onClose}>
            Đóng bảng lệnh
          </button>
        </div>

        <form
          className="form-field"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!query.trim()) return;
            await onNavigate(query);
            onClose();
          }}
        >
          <label htmlFor="cmd-palette-input" className="form-label">
            Gõ URL, lệnh, tên Tab hoặc câu hỏi cho Ambient RAG
          </label>
          <input
            id="cmd-palette-input"
            className="form-input"
            autoFocus
            value={query}
            onChange={(e) => void handleChange(e.target.value)}
            placeholder="Tìm tab, lịch sử FTS5 + Int8 vector hoặc nhập URL..."
          />
        </form>

        <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-soft" onClick={onOpenByok}>
            Mở BYOK Keychain Studio
          </button>
          <button type="button" className="btn btn-soft" onClick={onOpenChrono}>
            Mở ChronoGit & Diff
          </button>
          <button type="button" className="btn btn-soft" onClick={onOpenSpatial}>
            Mở Spatial Canvas (⌘M)
          </button>
        </div>

        {filteredTabs.length > 0 && (
          <div style={{ display: 'grid', gap: 'var(--sp-1)' }}>
            <div className="t-caption">Tab trong Space hiện tại</div>
            {filteredTabs.slice(0, 5).map((t) => (
              <button
                key={t.id}
                type="button"
                className="btn"
                style={{ justifyContent: 'space-between' }}
                onClick={async () => {
                  await onSelectTab(t.id);
                  onClose();
                }}
              >
                <span>{t.title}</span>
                <span className="pill mono">{t.is_frozen ? 'Zzz' : 'Live'}</span>
              </button>
            ))}
          </div>
        )}

        {memoryHits.length > 0 && (
          <div style={{ display: 'grid', gap: 'var(--sp-1)' }}>
            <div className="t-caption">Kết quả Ký ức Ngữ nghĩa (Hybrid FTS5 + Int8 RRF)</div>
            {memoryHits.map((hit) => (
              <button
                key={hit.pageId}
                type="button"
                className="btn"
                style={{ justifyContent: 'space-between' }}
                onClick={async () => {
                  await onNavigate(hit.url);
                  onClose();
                }}
              >
                <span>{hit.title}</span>
                <span className="pill pill-accent mono">RRF {hit.rrfScore.toFixed(4)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
