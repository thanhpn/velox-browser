export interface VeloxErrorInfo {
  code: string;
  messageVi: string;
  recoveryAction: string;
}

const ERROR_DICTIONARY: Record<string, VeloxErrorInfo> = {
  AI_KEY_MISSING: {
    code: 'AI_KEY_MISSING',
    messageVi: 'Chưa cấu hình khoá API cho nhà cung cấp này.',
    recoveryAction: 'Mở cài đặt khoá BYOK',
  },
  AI_KEY_INVALID: {
    code: 'AI_KEY_INVALID',
    messageVi: 'Khoá API không hợp lệ hoặc đã bị thu hồi từ nhà cung cấp.',
    recoveryAction: 'Cập nhật khoá',
  },
  AI_RATE_LIMITED: {
    code: 'AI_RATE_LIMITED',
    messageVi: 'Nhà cung cấp đang giới hạn tần suất gọi (Rate Limit).',
    recoveryAction: 'Chuyển model dự phòng',
  },
  AI_BUDGET_EXCEEDED: {
    code: 'AI_BUDGET_EXCEEDED',
    messageVi: 'Đã đạt hạn mức chi tiêu AI trong ngày để bảo vệ ví của bạn.',
    recoveryAction: 'Dùng AI cục bộ ($0)',
  },
  AI_LOCAL_DAEMON_OFFLINE: {
    code: 'AI_LOCAL_DAEMON_OFFLINE',
    messageVi: 'Không tìm thấy dịch vụ Ollama/LM Studio đang chạy trên máy.',
    recoveryAction: 'Quét lại',
  },
  AI_CONTEXT_TOO_LARGE: {
    code: 'AI_CONTEXT_TOO_LARGE',
    messageVi: 'Nội dung các tab chọn vượt quá giới hạn độ dài của mô hình này.',
    recoveryAction: 'Tự rút gọn ngữ cảnh',
  },
  AI_DOMAIN_EXCLUDED: {
    code: 'AI_DOMAIN_EXCLUDED',
    messageVi: 'Trang này thuộc nhóm nhạy cảm nên AI bị khoá quyền đọc tự động.',
    recoveryAction: 'Mở khoá tạm 1 lần',
  },
  AGENT_BLOCKED_SENSITIVE_DOMAIN: {
    code: 'AGENT_BLOCKED_SENSITIVE_DOMAIN',
    messageVi: 'Tác vụ tự động bị chặn trên tên miền nhạy cảm để đảm bảo an toàn.',
    recoveryAction: 'Tôi sẽ tự thao tác',
  },
  SYNC_PAIRING_EXPIRED: {
    code: 'SYNC_PAIRING_EXPIRED',
    messageVi: 'Mã ghép đôi đã hết hạn để bảo vệ chuỗi đồng bộ.',
    recoveryAction: 'Tạo mã QR mới',
  },
  SYNC_DECRYPT_FAILED: {
    code: 'SYNC_DECRYPT_FAILED',
    messageVi: 'Không thể giải mã dữ liệu đồng bộ. Kiểm tra lại chuỗi 24 từ hoặc ghép đôi lại.',
    recoveryAction: 'Nhập lại 24 từ',
  },
};

export function resolveVeloxError(code: string): VeloxErrorInfo {
  const known = ERROR_DICTIONARY[code];
  if (known) return known;
  return {
    code,
    messageVi: `Đã xảy ra sự cố hệ thống (${code}). Vui lòng thử lại hoặc chuyển chế độ dự phòng.`,
    recoveryAction: 'Thử lại',
  };
}

export class VeloxError extends Error {
  public readonly info: VeloxErrorInfo;

  constructor(public readonly code: string, detail?: string) {
    const info = resolveVeloxError(code);
    super(detail ? `${info.messageVi} [${code}: ${detail}]` : `${info.messageVi} [${code}]`);
    this.name = 'VeloxError';
    this.info = info;
  }
}
