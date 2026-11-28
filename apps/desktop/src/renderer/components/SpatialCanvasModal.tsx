import React, { useState } from 'react';
import type { DesktopStateSnapshot } from '../../shared/ipc-contract.js';

interface SpatialCanvasModalProps {
  state: DesktopStateSnapshot;
  onSelectTab: (tabId: string) => void;
  onClose: () => void;
}

export function SpatialCanvasModal({ state, onSelectTab, onClose }: SpatialCanvasModalProps) {
  const [zoom, setZoom] = useState(0.85);
  const [pan, setPan] = useState({ x: 24, y: 24 });

  const zoomLevelLabel =
    zoom < 0.45 ? 'Mức 1: Toàn cảnh Cụm Space' : zoom < 0.9 ? 'Mức 2: Thẻ Tóm tắt Ngữ nghĩa' : 'Mức 3: Chi tiết Tương tác WebMCP';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Spatial Canvas ⌘M">
      <div className="modal-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--sp-3)', flexWrap: 'wrap' }}>
          <div>
            <h2 className="t-title">Không gian Vô cực & Thu phóng Ngữ nghĩa (Spatial Canvas)</h2>
            <p className="t-caption" style={{ margin: 0 }}>
              {zoomLevelLabel} · Zoom: <strong className="mono">{zoom.toFixed(2)}x</strong>
            </p>
          </div>
          <div style={{ display: 'flex', gap: 'var(--sp-2)', alignItems: 'center' }}>
            <button type="button" className="btn" onClick={() => setZoom(0.38)}>
              Toàn cảnh (0.38x)
            </button>
            <button type="button" className="btn" onClick={() => setZoom(0.75)}>
              Tóm tắt (0.75x)
            </button>
            <button type="button" className="btn btn-soft" onClick={() => setZoom(1.0)}>
              Chi tiết (1.0x)
            </button>
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Đóng Canvas
            </button>
          </div>
        </div>

        <div className="form-field">
          <label htmlFor="spatial-zoom-slider" className="form-label">
            Thanh thu phóng ngữ nghĩa (Semantic Zoom 0.30x – 1.25x)
          </label>
          <input
            id="spatial-zoom-slider"
            type="range"
            min={0.3}
            max={1.25}
            step={0.05}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
        </div>

        <div
          className="spatial-viewport"
          onWheel={(e) => setPan((p) => ({ x: p.x - e.deltaX * 0.35, y: p.y - e.deltaY * 0.35 }))}
        >
          <div
            style={{
              transform: `matrix3d(${zoom},0,0,0, 0,${zoom},0,0, 0,0,1,0, ${pan.x},${pan.y},0,1)`,
              transformOrigin: '0 0',
              position: 'relative',
              width: '100%',
              height: '100%',
            }}
          >
            {state.tabs.map((tab, idx) => {
              const x = (idx % 3) * 260;
              const y = Math.floor(idx / 3) * 185;
              const isOverview = zoom < 0.45;
              const isDetail = zoom >= 0.9;

              return (
                <div
                  key={tab.id}
                  className="spatial-card"
                  style={{ left: `${x}px`, top: `${y}px`, borderColor: tab.id === state.activeTabId ? 'var(--accent)' : undefined }}
                >
                  {isOverview ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)' }}>
                      <span className="pill pill-accent mono">{tab.is_frozen ? 'Zzz' : 'Live'}</span>
                      <strong className="t-label" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {tab.title}
                      </strong>
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gap: 'var(--sp-2)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong className="t-label">{tab.title}</strong>
                        <span className="pill mono">{Math.round(tab.estimated_ram_kb / 1024)} MB</span>
                      </div>
                      <p className="t-caption" style={{ margin: 0 }}>
                        {tab.cached_summary || tab.url}
                      </p>
                      {isDetail && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => {
                            onSelectTab(tab.id);
                            onClose();
                          }}
                        >
                          Mở ngay Tab này
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
