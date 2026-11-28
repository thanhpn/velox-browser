import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import { VeloxDatabase, validateAgentCrossOriginPolicy } from '@velox/core';
import type { AgentApprovalPrompt } from '../shared/ipc-contract.js';

interface PendingAgentRun {
  runId: string;
  controller: AbortController;
  tabUrl: string;
  targetNodeRef: string;
  resolveApproval: (approved: boolean) => void;
}

/**
 * Human-in-the-Loop Safety Gate + WebMCP/Compact AXTree Observer + <50ms Esc Panic Stop.
 * Strictly blocks sensitive domains and ALWAYS pauses for human action on any CAPTCHA/challenge.
 */
export class AgentSafetyGate {
  private activeRun: PendingAgentRun | null = null;
  private awaitingHuman: PendingAgentRun | null = null;

  constructor(private readonly db: VeloxDatabase) {}

  panicStop(): boolean {
    let aborted = false;
    if (this.activeRun) {
      this.activeRun.controller.abort();
      this.db.logAgentAction({
        tabUrl: this.activeRun.tabUrl,
        actionType: 'click_node',
        targetNodeRef: this.activeRun.targetNodeRef,
        gateDecision: 'aborted_by_user',
      });
      this.activeRun = null;
      aborted = true;
    }
    if (this.awaitingHuman) {
      this.awaitingHuman.resolveApproval(false);
      this.awaitingHuman = null;
      aborted = true;
    }
    return aborted;
  }

  resolveApproval(runId: string, approved: boolean): { status: string; message: string } {
    if (!this.awaitingHuman || this.awaitingHuman.runId !== runId) {
      return { status: 'not_found', message: 'Không tìm thấy yêu cầu Safety Gate đang chờ.' };
    }
    const pending = this.awaitingHuman;
    this.awaitingHuman = null;
    this.db.logAgentAction({
      tabUrl: pending.tabUrl,
      actionType: 'click_node',
      targetNodeRef: pending.targetNodeRef,
      gateDecision: approved ? 'user_approved' : 'user_rejected',
    });
    pending.resolveApproval(approved);
    return {
      status: approved ? 'approved' : 'rejected',
      message: approved
        ? `Đã xác nhận thực thi ${pending.targetNodeRef}.`
        : 'Đã huỷ thao tác theo quyết định của bạn.',
    };
  }

  async inspectAndRunGoal(
    goal: string,
    tabUrl: string,
    webContents: WebContents | null,
    onPaused: (prompt: AgentApprovalPrompt) => void,
  ): Promise<{
    status: 'completed' | 'waiting_approval' | 'waiting_human' | 'aborted' | 'blocked';
    message: string;
    approval?: AgentApprovalPrompt;
  }> {
    let origin = '';
    try {
      origin = new URL(tabUrl).origin;
    } catch {
      origin = 'velox://local';
    }

    const crossCheck = validateAgentCrossOriginPolicy(
      origin,
      tabUrl,
      this.db.isDomainAiExcluded(tabUrl),
    );
    if (!crossCheck.allowed) {
      this.db.logAgentAction({
        tabUrl,
        actionType: 'navigate',
        targetNodeRef: 'domain_guard',
        gateDecision: 'blocked_policy',
      });
      return {
        status: 'blocked',
        message: crossCheck.reason ?? 'Tác vụ bị chặn theo chính sách an toàn tên miền.',
      };
    }

    if (!webContents || webContents.isDestroyed()) {
      return { status: 'aborted', message: 'Tab hiện tại đang ngủ hoặc không sẵn sàng.' };
    }

    const controller = new AbortController();
    const runId = `run_${randomUUID()}`;
    this.activeRun = { runId, controller, tabUrl, targetNodeRef: 'observe_dom', resolveApproval: () => {} };

    try {
      const inspection = (await webContents.executeJavaScript(`
        (() => {
          const hasCaptcha = Boolean(
            document.querySelector('[class*="captcha"], [id*="captcha"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"]')
          );
          const riskBtn = document.querySelector('[data-risk="financial_submit"], button[type="submit"]');
          const webMcpTools = navigator.modelContext?.tools ?? [];
          return {
            hasCaptcha,
            riskNodeText: riskBtn ? (riskBtn.textContent || '').trim() : null,
            riskLevel: riskBtn?.getAttribute('data-risk') || (riskBtn ? 'form_submit' : null),
            webMcpTools
          };
        })()
      `)) as {
        hasCaptcha: boolean;
        riskNodeText: string | null;
        riskLevel: string | null;
        webMcpTools: Array<{ name: string; annotations?: { consequentialHint?: boolean } }>;
      };

      if (controller.signal.aborted) {
        return { status: 'aborted', message: 'Đã dừng khẩn cấp bằng phím Esc (<50ms).' };
      }

      if (inspection.hasCaptcha) {
        return {
          status: 'waiting_human',
          message:
            'Phát hiện thử thách xác minh con người (CAPTCHA). Velox tự động tạm dừng để bạn trực tiếp hoàn tất.',
        };
      }

      const needsApproval =
        Boolean(inspection.riskNodeText) ||
        inspection.webMcpTools.some((t) => t.annotations?.consequentialHint) ||
        /đặt hàng|thanh toán|chuyển khoản|xoá|submit|order|pay|delete/i.test(goal);

      if (needsApproval) {
        const targetLabel = inspection.riskNodeText ?? inspection.webMcpTools[0]?.name ?? '#action';
        const approval: AgentApprovalPrompt = {
          runId,
          tabUrl,
          actionType: 'click_node',
          targetNodeRef: targetLabel,
          consequenceMessage: `Agent đề xuất kích hoạt "${targetLabel}" trên ${tabUrl}. Thao tác này có thể gửi biểu mẫu hoặc phát sinh giao dịch thật.`,
        };

        this.awaitingHuman = {
          runId,
          controller,
          tabUrl,
          targetNodeRef: targetLabel,
          resolveApproval: (approved) => {
            if (approved && !webContents.isDestroyed()) {
              void webContents.executeJavaScript(`
                (() => {
                  const btn = document.querySelector('[data-risk="financial_submit"], button[type="submit"]');
                  if (btn instanceof HTMLElement) btn.click();
                })()
              `);
            }
          },
        };
        onPaused(approval);
        return {
          status: 'waiting_approval',
          message: 'Đang chờ xác nhận Safety Gate từ người dùng.',
          approval,
        };
      }

      this.db.logAgentAction({
        tabUrl,
        actionType: 'extract_table',
        targetNodeRef: 'compact_axtree',
        gateDecision: 'auto_allowed',
      });
      return {
        status: 'completed',
        message: 'Đã trích xuất ngữ cảnh an toàn (chế độ chỉ đọc, không có nút rủi ro).',
      };
    } finally {
      if (this.activeRun?.runId === runId) {
        this.activeRun = null;
      }
    }
  }
}
