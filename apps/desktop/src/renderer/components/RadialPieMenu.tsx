import React, { useState } from 'react';

export type RadialActionId =
  | 'summarize'
  | 'freeze'
  | 'split'
  | 'glance'
  | 'chrono'
  | 'spatial';

interface RadialPieMenuProps {
  center: { x: number; y: number } | null;
  microAudioEnabled: boolean;
  onAction: (action: RadialActionId) => void;
  onClose: () => void;
}

const SLICES: Array<{ id: RadialActionId; label: string; angleDeg: number }> = [
  { id: 'summarize', label: 'Tóm tắt AI', angleDeg: -90 },
  { id: 'glance', label: 'Glance Nhanh', angleDeg: -30 },
  { id: 'split', label: 'Chia 2 Màn', angleDeg: 30 },
  { id: 'chrono', label: 'ChronoGit', angleDeg: 90 },
  { id: 'freeze', label: 'Ngủ Tab', angleDeg: 150 },
  { id: 'spatial', label: 'Canvas ⌘M', angleDeg: -150 },
];

function playSoftAudioPulse(enabled: boolean): void {
  if (!enabled || document.hidden) return;
  try {
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 540;
    gain.gain.setValueAtTime(0.08, ctx.currentTime); // Hard capped <= 12%
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.012);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.012);
    setTimeout(() => void ctx.close(), 40);
  } catch {
    // Micro-audio is strictly best-effort
  }
}

export function RadialPieMenu({ center, microAudioEnabled, onAction, onClose }: RadialPieMenuProps) {
  const [hoverSlice, setHoverSlice] = useState<RadialActionId | null>(null);
  if (!center) return null;

  const handleMouseMove = (e: React.MouseEvent) => {
    const dx = e.clientX - center.x;
    const dy = e.clientY - center.y;
    const r = Math.hypot(dx, dy);
    if (r < 24) {
      setHoverSlice(null); // Safe cancel dead-zone r < 24px
      return;
    }
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    let best = SLICES[0]!;
    let bestDelta = 360;
    for (const s of SLICES) {
      const diff = Math.abs((((deg - s.angleDeg) % 360) + 540) % 360 - 180);
      if (diff < bestDelta) {
        bestDelta = diff;
        best = s;
      }
    }
    if (hoverSlice !== best.id) {
      setHoverSlice(best.id);
      playSoftAudioPulse(microAudioEnabled);
    }
  };

  return (
    <div
      className="radial-overlay"
      role="menu"
      aria-label="Menu tròn 6 hướng"
      onMouseMove={handleMouseMove}
      onClick={() => {
        if (hoverSlice) onAction(hoverSlice);
        onClose();
      }}
    >
      <div className="radial-wheel" style={{ left: `${center.x}px`, top: `${center.y}px` }}>
        <div
          className="t-caption"
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            transform: 'translate(-50%, -50%)',
            textAlign: 'center',
          }}
        >
          {hoverSlice ? 'Thả để chạy' : 'Vùng huỷ'}
        </div>
        {SLICES.map((s) => {
          const rad = (s.angleDeg * Math.PI) / 180;
          const x = 120 + Math.cos(rad) * 86;
          const y = 120 + Math.sin(rad) * 86;
          return (
            <button
              key={s.id}
              type="button"
              className={`radial-slice-btn ${hoverSlice === s.id ? 'active' : ''}`}
              style={{ left: `${x}px`, top: `${y}px` }}
              onClick={(e) => {
                e.stopPropagation();
                onAction(s.id);
                onClose();
              }}
            >
              {s.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
