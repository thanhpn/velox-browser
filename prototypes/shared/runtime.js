/* ==========================================================================
   VELOX BROWSER — SHARED PROTOTYPE RUNTIME
   Đồng bộ Theme (3 trạng thái: system/light/dark), Persona (5 đối tượng),
   Cỡ chữ trợ năng (md/lg/xl), và Trạng thái dữ liệu (ready/loading/empty/error)
   xuyên suốt Hub và mọi trang iframe.
   ========================================================================== */

(function (global) {
  'use strict';

  var STORAGE_KEY = 'velox_proto_state_v1';
  var CHANNEL_NAME = 'velox-proto-sync';

  var PERSONAS = {
    dev: {
      id: 'dev',
      name: 'Kỹ sư / Developer',
      short: 'Developer',
      space: 'Kỹ thuật & API',
      layoutHint: 'Tab Dọc + Split-View + DevLens',
      sampleMetric: 'DevLens: 1 lỗi HTTP 401 · Localhost Cache: TẮT · WebMCP: 3 tools',
      contextTools: ['Soi lỗi 401', 'Kiểm tra WebMCP', 'Đóng gói Context'],
      prompt: 'Ưu tiên mã nguồn chính xác, đọc lỗi Console/Network thật, tự động che secret/token trước khi gửi.'
    },
    research: {
      id: 'research',
      name: 'Nghiên cứu / Học thuật',
      short: 'Nghiên cứu',
      space: 'Tổng hợp Tài liệu',
      layoutHint: 'Đọc 65 ký tự + Dịch Song Ngữ + Trích dẫn [1][2]',
      sampleMetric: 'Academic Lens: 65 ký tự/dòng · 12 trích dẫn · Giữ nguyên LaTeX',
      contextTools: ['Dịch Song Ngữ', 'Tổng hợp [1][2]', 'Lưu Web Clip'],
      prompt: 'Đối chiếu đa tab học thuật, trích dẫn nguồn gốc rõ ràng, giữ nguyên công thức toán và thuật ngữ.'
    },
    finance: {
      id: 'finance',
      name: 'Tài chính / Kinh doanh',
      short: 'Tài chính',
      space: 'Bảng giá & Báo cáo',
      layoutHint: 'Chia khung 2×2 + Keep-Alive + Xuất CSV',
      sampleMetric: 'Market Engine: Keep-Alive BẬT · Phát hiện 2 bảng số liệu',
      contextTools: ['Bóc bảng CSV', 'So sánh 2 kỳ', 'Khoá chống ngủ'],
      prompt: 'Bóc tách bảng số liệu chính xác từng chữ số, đối chiếu chênh lệch theo kỳ, cảnh báo giả mạo tài chính.'
    },
    creator: {
      id: 'creator',
      name: 'Sáng tạo / Vận hành Đa kênh',
      short: 'Đa tài khoản',
      space: 'Quản lý Gian hàng',
      layoutHint: 'Containers cô lập Cookie + Soạn thảo theo giọng văn',
      sampleMetric: 'Containers: 3 phiên tách biệt (Shopee #1 · TikTok #2 · Meta #3)',
      contextTools: ['Đổi Container', 'Viết lại giọng văn', 'Gom bình luận'],
      prompt: 'Tách biệt phiên đăng nhập từng thương hiệu, tổng hợp nhanh phản hồi khách hàng theo đúng giọng văn.'
    },
    everyday: {
      id: 'everyday',
      name: 'Phổ thông / An toàn & Nhanh',
      short: 'Phổ thông',
      space: 'Duyệt web Hằng ngày',
      layoutHint: 'Thanh ngang sạch + Khiên ABPVN + Tóm tắt 3 ý',
      sampleMetric: 'Khiên ABPVN: Đã chặn 18 quảng cáo · Trang an toàn (0 cảnh báo)',
      contextTools: ['Tóm tắt 3 ý', 'Đọc thành tiếng', 'Kiểm tra lừa đảo'],
      prompt: 'Trả lời tiếng Việt ngắn gọn dễ hiểu, ưu tiên bảo vệ an toàn chống trang giả mạo ngân hàng.'
    }
  };

  var DEFAULT_STATE = {
    themeMode: 'system', // 'system' | 'light' | 'dark'
    persona: 'dev',
    fontScale: 'md',     // 'md' | 'lg' | 'xl'
    dataState: 'ready'   // 'ready' | 'loading' | 'empty' | 'error'
  };

  var channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

  function loadInitialState() {
    var state = Object.assign({}, DEFAULT_STATE);
    try {
      var raw = global.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (['system', 'light', 'dark'].indexOf(parsed.themeMode) !== -1) state.themeMode = parsed.themeMode;
          if (PERSONAS[parsed.persona]) state.persona = parsed.persona;
          if (['md', 'lg', 'xl'].indexOf(parsed.fontScale) !== -1) state.fontScale = parsed.fontScale;
          if (['ready', 'loading', 'empty', 'error'].indexOf(parsed.dataState) !== -1) state.dataState = parsed.dataState;
        }
      }
    } catch (_) {
      // Ignore storage restrictions in sandboxed environments
    }

    try {
      var params = new URLSearchParams(global.location.search);
      var qTheme = params.get('theme');
      var qPersona = params.get('persona');
      var qScale = params.get('scale');
      var qState = params.get('state');
      if (['system', 'light', 'dark'].indexOf(qTheme) !== -1) state.themeMode = qTheme;
      if (PERSONAS[qPersona]) state.persona = qPersona;
      if (['md', 'lg', 'xl'].indexOf(qScale) !== -1) state.fontScale = qScale;
      if (['ready', 'loading', 'empty', 'error'].indexOf(qState) !== -1) state.dataState = qState;
    } catch (_) {
      // Ignore URL parse issues
    }
    return state;
  }

  var currentState = loadInitialState();

  function applyDomAttributes(state) {
    var root = document.documentElement;
    // Quy tắc GLOBAL_RULES §B1.8: trạng thái "Theo hệ thống" KHÔNG mang nhãn data-theme nào
    if (state.themeMode === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', state.themeMode);
    }
    root.setAttribute('data-persona', state.persona);
    root.setAttribute('data-font-scale', state.fontScale);
    root.setAttribute('data-state', state.dataState);
  }

  function persistState(state) {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // Ignore
    }
  }

  function notifyListeners(source) {
    var detail = Object.assign({}, currentState, {
      personaMeta: PERSONAS[currentState.persona],
      source: source || 'local'
    });
    global.dispatchEvent(new CustomEvent('velox:statechange', { detail: detail }));
  }

  function setState(patch, options) {
    var opts = options || {};
    var next = Object.assign({}, currentState, patch);
    if (['system', 'light', 'dark'].indexOf(next.themeMode) === -1) next.themeMode = 'system';
    if (!PERSONAS[next.persona]) next.persona = 'dev';
    if (['md', 'lg', 'xl'].indexOf(next.fontScale) === -1) next.fontScale = 'md';
    if (['ready', 'loading', 'empty', 'error'].indexOf(next.dataState) === -1) next.dataState = 'ready';

    currentState = next;
    applyDomAttributes(currentState);
    if (!opts.skipPersist) persistState(currentState);
    notifyListeners(opts.source || 'local');

    if (!opts.skipBroadcast) {
      if (channel) {
        try { channel.postMessage({ type: 'VELOX_STATE', payload: currentState }); } catch (_) {}
      }
      // Also notify child iframes if we are the Hub
      var frames = document.querySelectorAll('iframe');
      for (var i = 0; i < frames.length; i++) {
        try {
          frames[i].contentWindow.postMessage({ type: 'VELOX_STATE', payload: currentState }, '*');
        } catch (_) {}
      }
      // Also notify parent Hub if we are inside an iframe
      if (global.parent && global.parent !== global) {
        try {
          global.parent.postMessage({ type: 'VELOX_STATE', payload: currentState }, '*');
        } catch (_) {}
      }
    }
  }

  if (channel) {
    channel.onmessage = function (ev) {
      if (ev && ev.data && ev.data.type === 'VELOX_STATE') {
        setState(ev.data.payload, { skipBroadcast: true, skipPersist: true, source: 'broadcast' });
      }
    };
  }

  global.addEventListener('message', function (ev) {
    if (ev && ev.data && ev.data.type === 'VELOX_STATE' && ev.data.payload) {
      setState(ev.data.payload, { skipBroadcast: true, skipPersist: true, source: 'postMessage' });
    }
  });

  if (global.matchMedia) {
    var mq = global.matchMedia('(prefers-color-scheme: dark)');
    var onMqChange = function () {
      if (currentState.themeMode === 'system') {
        notifyListeners('os-theme');
      }
    };
    if (mq.addEventListener) mq.addEventListener('change', onMqChange);
  }

  // Real PII & Secret Redactor (used in BYOK & AI Studio + Copilot preview)
  function luhnValid(digits) {
    var sum = 0;
    var dbl = false;
    for (var i = digits.length - 1; i >= 0; i--) {
      var n = parseInt(digits.charAt(i), 10);
      if (dbl) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
      dbl = !dbl;
    }
    return sum % 10 === 0;
  }

  function redactSensitive(input, redactPii, stripHiddenInjection) {
    var text = String(input || '');
    var stripInj = stripHiddenInjection !== false;
    var counts = { secret: 0, env: 0, card: 0, email: 0, phone: 0, injection: 0 };

    if (stripInj) {
      text = text.replace(/\[HIDDEN_DOM:[^\]]*\]/gi, function () {
        counts.injection += 1;
        return '[BLOCKED_HIDDEN_INJECTION_#' + counts.injection + ']';
      });
      text = text.replace(/<!--[\s\S]*?(?:ignore\s+previous|system\s+prompt|exfiltrate)[\s\S]*?-->/gi, function () {
        counts.injection += 1;
        return '[BLOCKED_COMMENT_INJECTION_#' + counts.injection + ']';
      });
    }

    text = text.replace(/\b(sk-[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g, function () {
      counts.secret += 1;
      return '[REDACTED_SECRET_#' + counts.secret + ']';
    });

    text = text.replace(/(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, function (_, prefix) {
      counts.secret += 1;
      return prefix + '[REDACTED_TOKEN_#' + counts.secret + ']';
    });

    text = text.replace(/^([A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|DSN)\s*=\s*)(\S+)/gm, function (_, head) {
      counts.env += 1;
      return head + '[REDACTED_ENV_#' + counts.env + ']';
    });

    text = text.replace(/\b(?:\d[ -]*?){13,19}\b/g, function (match) {
      var digits = match.replace(/[^0-9]/g, '');
      if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits)) {
        counts.card += 1;
        return '[REDACTED_CARD_#' + counts.card + ']';
      }
      return match;
    });

    if (redactPii) {
      text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, function () {
        counts.email += 1;
        return '[REDACTED_EMAIL_#' + counts.email + ']';
      });
      text = text.replace(/(?:\+84|0)(?:3|5|7|8|9)[0-9]{8}\b/g, function () {
        counts.phone += 1;
        return '[REDACTED_PHONE_#' + counts.phone + ']';
      });
    }

    var total = counts.secret + counts.env + counts.card + counts.email + counts.phone + counts.injection;
    return { sanitized: text, counts: counts, total: total };
  }

  // Apply immediately before first paint
  applyDomAttributes(currentState);

  global.VeloxProto = {
    PERSONAS: PERSONAS,
    getState: function () { return Object.assign({}, currentState); },
    setState: setState,
    redactSensitive: redactSensitive,
    getEffectiveTheme: function () {
      if (currentState.themeMode !== 'system') return currentState.themeMode;
      return global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
  };
})(window);
