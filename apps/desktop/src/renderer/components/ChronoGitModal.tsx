import React, { useEffect, useState } from 'react';
import type { DiffHunkLine } from '@velox/core/browser';
import type { DesktopStateSnapshot } from '../../shared/ipc-contract.js';

interface ChronoGitModalProps {
  state: DesktopStateSnapshot;
  onClose: () => void;
  onUpdated: (next: DesktopStateSnapshot) => void;
}

export function ChronoGitModal({ state, onClose, onUpdated }: ChronoGitModalProps) {
  const targetUrl = `${state.sandboxBaseUrl}/pricing`;
  const [snapshots, setSnapshots] = useState<
    Array<{ id: string; content_blake3: string; byte_size: number; captured_at: number }>
  >([]);
  const [diffLines, setDiffLines] = useState<DiffHunkLine[]>([]);
  const [branchName, setBranchName] = useState('');
  const [pendingRevokeId, setPendingRevokeId] = useState<string | null>(null);

  const loadSnapshots = async () => {
    const list = await window.velox.listChronoSnapshots(targetUrl);
    setSnapshots(list);
    if (list.length >= 2) {
      const older = list[list.length - 1]!;
      const newer = list[0]!;
      setDiffLines(await window.velox.diffChronoSnapshots(older.id, newer.id));
    }
  };

  useEffect(() => {
    void loadSnapshots();
  }, []);

  const handleCapture = async () => {
    await window.velox.captureChronoSnapshot(targetUrl);
    await loadSnapshots();
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchName.trim()) return;
    onUpdated(await window.velox.createSessionBranch(branchName));
    setBranchName('');
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="ChronoGit & Session Branching">
      <div className="modal-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--sp-2)' }}>
          <div>
            <h2 className="t-title">ChronoGit Time-Travel, Session Branching & Local MCP</h2>
            <p className="t-caption" style={{ margin: 0 }}>
              Lưu ảnh chụp CAS khử trùng lặp, so khớp thay đổi bằng Myers Diff và rẽ nhánh cụm Tab.
            </p>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Đóng cửa sổ
          </button>
        </div>

        {/* Myers Diff Section */}
        <section className="card" style={{ padding: 'var(--sp-4)', display: 'grid', gap: 'var(--sp-3)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--sp-2)' }}>
            <h3 className="t-heading">Myers Diff — Theo dõi biến động bảng giá</h3>
            <button type="button" className="btn btn-primary" onClick={() => void handleCapture()}>
              Chụp bản lưu mới ({snapshots.length})
            </button>
          </div>
          <div style={{ display: 'grid', gap: 'var(--sp-1)' }}>
            {diffLines.length === 0 ? (
              <div className="state-box">
                <span className="t-caption">Chưa đủ 2 ảnh chụp để so khớp diff.</span>
              </div>
            ) : (
              diffLines.map((line, i) => (
                <div key={i} className={`diff-line diff-${line.kind}`}>
                  {line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '- ' : '  '}
                  {line.text}
                </div>
              ))
            )}
          </div>
        </section>

        {/* Session Branching DAG */}
        <section className="card" style={{ padding: 'var(--sp-4)', display: 'grid', gap: 'var(--sp-3)' }}>
          <h3 className="t-heading">Nhánh Phiên Làm Việc (Session Branching DAG)</h3>
          <form onSubmit={(e) => void handleCreateBranch(e)} style={{ display: 'flex', gap: 'var(--sp-2)', alignItems: 'flex-end' }}>
            <div className="form-field" style={{ flex: 1 }}>
              <label htmlFor="chrono-branch-name" className="form-label">Tên nhánh thử nghiệm mới</label>
              <input
                id="chrono-branch-name"
                className="form-input"
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                placeholder="vd: test-so-sanh-api"
              />
            </div>
            <button type="submit" className="btn btn-primary">
              Rẽ nhánh phiên hiện tại
            </button>
          </form>

          <div style={{ display: 'grid', gap: 'var(--sp-2)' }}>
            {state.branches.map((br) => (
              <div
                key={br.id}
                className="card-elevated"
                style={{ padding: 'var(--sp-3)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--sp-2)' }}
              >
                <div>
                  <div className="t-label mono">{br.branch_name}</div>
                  <div className="t-caption">
                    Trạng thái: <strong>{br.status}</strong> · {br.tabs.length} tab
                  </div>
                </div>
                {br.status === 'active' && br.branch_name !== 'main' && (
                  <div style={{ display: 'flex', gap: 'var(--sp-2)' }}>
                    <button
                      type="button"
                      className="btn btn-soft"
                      onClick={async () => onUpdated(await window.velox.mergeSessionBranch(br.id))}
                    >
                      Gộp vào nhánh chính
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={async () => onUpdated(await window.velox.discardSessionBranch(br.id))}
                    >
                      Huỷ bỏ nhánh
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Local MCP Grants */}
        <section className="card" style={{ padding: 'var(--sp-4)', display: 'grid', gap: 'var(--sp-2)' }}>
          <h3 className="t-heading">Cổng Local MCP (`velox-mcp`)</h3>
          {state.mcpGrants.map((g) => (
            <div
              key={g.client_id}
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--sp-2)' }}
            >
              <div>
                <div className="t-label">{g.client_name}</div>
                <div className="t-caption mono">
                  Spaces: {g.allowed_spaces_json} · {g.revoked_at ? 'Đã thu hồi' : 'Đang hoạt động'}
                </div>
              </div>
              {!g.revoked_at && pendingRevokeId !== g.client_id && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => setPendingRevokeId(g.client_id)}
                >
                  Thu hồi quyền MCP
                </button>
              )}
              {pendingRevokeId === g.client_id && (
                <div style={{ display: 'flex', gap: 'var(--sp-2)' }}>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={async () => {
                      onUpdated(await window.velox.revokeMcpClient(g.client_id));
                      setPendingRevokeId(null);
                    }}
                  >
                    Xác nhận ngắt vĩnh viễn client
                  </button>
                  <button type="button" className="btn" onClick={() => setPendingRevokeId(null)}>
                    Giữ lại
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
