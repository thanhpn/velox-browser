const api = {
  async call(path, method = 'GET', body) {
    const res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok) throw new Error(json.messageVi || json.error || `HTTP ${res.status}`);
    return json;
  },
};

let state = null;
let railMode = 'expanded';
let pendingApproval = null;
let lastFailedAction = null;
const replies = [];
let copilotLoading = false;

const el = (id) => document.getElementById(id);
// Chạy trong Velox.app: trang web của tab do Chromium (CEF) vẽ đè lên ô giữ chỗ, không dùng iframe.
const NATIVE = new URLSearchParams(location.search).has('native');

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showUiError(err, retryFn = null) {
  lastFailedAction = retryFn;
  el('ui-error-msg').textContent = err?.message || 'Đã có lỗi kết nối máy chủ cục bộ.';
  el('btn-ui-retry').classList.toggle('hidden', !retryFn);
  el('ui-error-banner').classList.remove('hidden');
}

function clearUiError() {
  lastFailedAction = null;
  el('ui-error-banner').classList.add('hidden');
}

async function runUiAction(actionFn) {
  try {
    clearUiError();
    await actionFn();
  } catch (err) {
    showUiError(err, actionFn);
  }
}

function setTheme(theme) {
  const root = document.documentElement;
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
}

function renderAll() {
  if (!state) return;

  const activeSpace = state.spaces.find((s) => s.id === state.activeSpaceId);
  const persona = el('shell-persona-select').value || activeSpace?.persona || 'dev';
  document.documentElement.setAttribute('data-persona', persona);
  el('stage-persona-badge').textContent = `Chế độ: ${persona}`;
  el('stage-partition-label').textContent = `Phiên: ${activeSpace?.sessionPartition || ''}`;
  el('shield-stat-pill').textContent = `🛡 ${state.blockedRequestsCount} chặn · ${state.memoryReport.savingsPercent}% RAM`;
  el('ollama-badge').textContent = state.ollamaStatus.online ? `Ollama (${state.ollamaStatus.models.length})` : 'BYOK Ready';

  const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
  if (activeTab && document.activeElement !== el('velox-omnibox-input')) {
    el('velox-omnibox-input').value = activeTab.url;
  }

  const phishEl = el('phishing-alert-badge');
  if (state.phishingWarning?.isSuspicious) {
    phishEl.textContent = state.phishingWarning.reasons[0] || 'Cảnh báo tên miền đáng ngờ';
    phishEl.classList.remove('hidden');
  } else {
    phishEl.classList.add('hidden');
  }

  const railEl = el('velox-rail');
  const stripEl = el('horizontal-tabstrip');
  const hotspotEl = el('zen-hotspot');
  railEl.classList.remove('collapsed', 'hidden-rail', 'zen-flyout');
  stripEl.classList.add('hidden');
  hotspotEl.classList.add('hidden');
  if (railMode === 'collapsed') railEl.classList.add('collapsed');
  else if (railMode === 'horizontal') {
    railEl.classList.add('hidden-rail');
    stripEl.classList.remove('hidden');
  } else if (railMode === 'zen-compact') {
    railEl.classList.add('hidden-rail');
    hotspotEl.classList.remove('hidden');
  }

  el('essentials-grid').className = `essentials-grid ${railMode === 'collapsed' ? 'collapsed' : ''}`;
  el('essentials-grid').innerHTML = state.essentials
    .map(
      (ess) =>
        `<button type="button" class="essential-tile" data-url="${escapeHtml(ess.url)}" title="${escapeHtml(ess.title)}"><span>${escapeHtml(ess.icon)}</span>${railMode === 'collapsed' ? '' : `<span>${escapeHtml(ess.title)}</span>`}</button>`,
    )
    .join('');

  el('space-list').innerHTML = state.spaces
    .map(
      (sp) =>
        `<button type="button" class="space-pill ${sp.id === state.activeSpaceId ? 'active' : ''}" data-space-id="${escapeHtml(sp.id)}"><span>${escapeHtml(sp.icon)} ${railMode === 'collapsed' ? '' : escapeHtml(sp.name)}</span>${railMode === 'collapsed' ? '' : `<span class="pill">${escapeHtml(sp.persona)}</span>`}</button>`,
    )
    .join('');

  el('tab-list').innerHTML = state.tabs
    .map(
      (t) => `
      <div class="tab-row ${t.id === state.activeTabId ? 'active' : ''} ${t.isFrozen ? 'frozen' : ''}" data-tab-id="${escapeHtml(t.id)}">
        <span class="t-caption">${t.isFrozen ? 'Zzz' : t.isPinned ? '📌' : '◉'}</span>
        ${railMode === 'collapsed' ? '' : `<span class="tab-title">${escapeHtml(t.title)}</span>${t.isFrozen ? '<span class="pill mono">48KB</span>' : `<button type="button" class="btn" data-freeze-id="${escapeHtml(t.id)}" title="Đóng băng Tab">❄</button>`}<button type="button" class="btn" data-close-id="${escapeHtml(t.id)}" aria-label="Đóng ${escapeHtml(t.title)}">✕</button>`}
      </div>`,
    )
    .join('');
  stripEl.innerHTML = state.tabs
    .map(
      (t) =>
        `<button type="button" class="btn ${t.id === state.activeTabId ? 'btn-primary' : ''}" data-tab-id="${escapeHtml(t.id)}">${escapeHtml(t.title)}</button>`,
    )
    .join('');

  el('btn-split').textContent = `Split: ${state.splitLayout}`;
  const splitGrid = el('split-grid');
  splitGrid.className = `split-grid ${state.splitLayout === 'single' ? 'split-single' : state.splitLayout}`;
  const paneIds = state.splitTabIds.length > 0 ? state.splitTabIds : state.activeTabId ? [state.activeTabId] : [];
  if (paneIds.length === 0) {
    splitGrid.innerHTML = `<div class="state-box"><div class="t-heading">Không có Tab đang mở</div><button id="btn-empty-newtab" type="button" class="btn btn-primary">Tạo Tab Mới</button></div>`;
  } else {
    splitGrid.innerHTML = paneIds
      .map((id) => {
        const t = state.tabs.find((x) => x.id === id);
        if (!t) return '';
        const bar = `<div class="stage-persona-bar"><strong class="t-caption">${escapeHtml(t.title)}</strong><span class="pill mono">${escapeHtml(t.url)}</span></div>`;
        if (NATIVE) return `<div class="pane-frame">${bar}<div class="pane-iframe" data-native-tab="${escapeHtml(t.id)}"></div></div>`;
        const src = t.url.startsWith('http://127.0.0.1') ? t.url : `/api/proxy-preview?url=${encodeURIComponent(t.url)}`;
        return `<div class="pane-frame">${bar}<iframe class="pane-iframe" src="${escapeHtml(src)}" title="${escapeHtml(t.title)}"></iframe></div>`;
      })
      .join('');
  }

  const sgEl = el('safety-gate-box');
  if (pendingApproval) {
    el('safety-gate-msg').textContent = pendingApproval.consequenceMessage;
    sgEl.classList.remove('hidden');
  } else {
    sgEl.classList.add('hidden');
  }

  renderCopilotStream();
  syncNativeViews();
}

// Báo cho Velox.app vùng nào vẽ trang web của tab nào. Khi modal/Glance mở thì ẩn hết,
// vì trang web native luôn nằm đè lên HTML của shell.
let lastNativeViews = '';
const nativeResizeWatch = NATIVE ? new ResizeObserver(() => syncNativeViews()) : null;
function syncNativeViews() {
  if (!NATIVE || !state) return;
  const overlayOpen = !el('modal-backdrop').classList.contains('hidden') || !el('glance-overlay').classList.contains('hidden');
  const views = overlayOpen
    ? []
    : [...document.querySelectorAll('[data-native-tab]')]
        .map((node) => {
          const tab = state.tabs.find((t) => t.id === node.dataset.nativeTab);
          const r = node.getBoundingClientRect();
          return tab && { tabId: tab.id, url: tab.url, x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
        })
        .filter((v) => v && v.width > 0 && v.height > 0);
  // Ô giữ chỗ có thể dịch chỗ mà khung ngoài không đổi cỡ (vd thanh tiêu đề cao lên khi font nạp xong).
  document.querySelectorAll('[data-native-tab]').forEach((node) => nativeResizeWatch.observe(node));
  // Tab đã đóng hoặc đóng băng thì Velox.app huỷ trang để giải phóng bộ nhớ.
  const liveTabIds = state.tabs.filter((t) => !t.is_frozen).map((t) => t.id);
  const key = JSON.stringify({ views, liveTabIds });
  if (key === lastNativeViews) return;
  lastNativeViews = key;
  api.call('/api/native/views', 'POST', { views, liveTabIds }).catch((err) => showUiError(err));
}

function renderLegoBlock(block) {
  if (block.type === 'bar_chart') {
    const maxVal = Math.max(1, ...block.bars.map((b) => b.value));
    const cols = block.bars
      .map((b) => {
        const scale = Math.max(0.05, Math.min(1, b.value / maxVal));
        return `<div class="mono-bar-col"><span class="t-caption mono">${b.value} ${escapeHtml(block.unit)}</span><div class="mono-bar-fill" style="transform:scaleY(${scale})"></div><span class="t-caption">${escapeHtml(b.label)}</span></div>`;
      })
      .join('');
    return `<div class="mono-chart"><div class="t-label">${escapeHtml(block.title)}</div><div class="mono-bars-grid">${cols}</div><span class="t-caption">Trục gốc cố định: 0 ${escapeHtml(block.unit)}</span></div>`;
  }
  if (block.type === 'formula_slider') {
    const metricsHtml = block.metrics
      .map((m) => `<div class="row-between"><span class="t-caption">${escapeHtml(m.name)}</span><strong class="t-label mono" data-formula-base="${m.baseValue}" data-formula-scale="${m.scaleFactor}" data-formula-unit="${escapeHtml(m.unit)}" data-formula-prec="${m.precision}">${m.baseValue.toFixed(m.precision)} ${escapeHtml(m.unit)}</strong></div>`)
      .join('');
    return `<div class="card"><div class="t-label">${escapeHtml(block.title)}</div><div class="form-field"><label for="lego-formula-range" class="t-caption">${escapeHtml(block.slider_label || block.sliderLabel)}: <strong id="lego-mult-val" class="mono">1x</strong></label><input id="lego-formula-range" type="range" min="${block.min}" max="${block.max}" step="${block.step}" value="${block.default_multiplier || block.defaultMultiplier || 1}"></div>${metricsHtml}</div>`;
  }
  return '';
}

function renderCopilotStream() {
  const container = el('copilot-stream');
  if (copilotLoading) {
    container.innerHTML = `<div class="stack-gap" aria-label="Đang tải dữ liệu AI"><div class="skeleton skeleton-short"></div><div class="skeleton skeleton-tall"></div></div>`;
    return;
  }
  if (replies.length === 0) {
    container.innerHTML = `
      <div class="state-box">
        <div class="t-label">Sẵn sàng đồng hành cùng Tab của bạn</div>
        <p class="t-caption no-margin">Hỏi bất cứ điều gì về trang đang mở hoặc thử mô phỏng RAM & Chi phí.</p>
        <button id="btn-lego-demo" type="button" class="btn btn-primary">So sánh RAM & Giá (Lego UI)</button>
      </div>`;
    return;
  }
  container.innerHTML = replies
    .map(({ q, reply }) => {
      const legoHtml = (reply.legoBlocks || []).map(renderLegoBlock).join('');
      const errHtml = reply.errorInfo
        ? `<div class="state-box state-box-error" role="alert"><div class="t-label">[${escapeHtml(reply.errorInfo.code)}] ${escapeHtml(reply.errorInfo.messageVi)}</div><div class="velox-nav-group"><button type="button" class="btn" data-action="rescan-ollama">Quét lại Ollama</button><button type="button" class="btn btn-primary" data-action="open-byok">${escapeHtml(reply.errorInfo.recoveryAction)}</button></div></div>`
        : '';
      return `
        <div class="copilot-msg user"><span class="t-body">${escapeHtml(q)}</span></div>
        <div class="copilot-msg">
          <div class="row-wrap">
            <span class="pill mono">${escapeHtml(reply.modelUsed)}</span>
            ${reply.redactedCount > 0 ? `<span class="pill pill-success mono">Đã che ${reply.redactedCount} mục riêng tư</span>` : ''}
            <span class="pill pill-accent mono">Đệm #${escapeHtml(reply.prefixHashHex)}</span>
          </div>
          <p class="t-body pre-wrap">${escapeHtml(reply.text)}</p>
          ${legoHtml}
          ${errHtml}
        </div>`;
    })
    .join('');
}

async function askCopilot(query) {
  const q = query.trim();
  if (!q || copilotLoading) return;
  copilotLoading = true;
  el('btn-copilot-send').disabled = true;
  renderCopilotStream();
  try {
    await runUiAction(async () => {
      const reply = await api.call('/api/copilot', 'POST', {
        query: q,
        role: el('copilot-role').value,
      });
      replies.push({ q, reply });
    });
  } finally {
    copilotLoading = false;
    el('btn-copilot-send').disabled = false;
    renderCopilotStream();
  }
}

async function openChronoModal() {
  const data = await api.call('/api/chrono');
  const diffHtml = data.diffLines
    .map((l) => `<div class="diff-line diff-${l.kind}">${l.kind === 'add' ? '+ ' : l.kind === 'remove' ? '- ' : '  '}${escapeHtml(l.text)}</div>`)
    .join('');
  const brHtml = state.branches
    .map(
      (b) => `<div class="card"><div class="t-label mono">${escapeHtml(b.branchName)}</div><div class="t-caption">Trạng thái: ${escapeHtml(b.status)} · ${b.tabs.length} tab</div></div>`,
    )
    .join('');
  const mcpHtml = state.mcpGrants
    .map(
      (g) => `<div class="card"><div class="t-label">${escapeHtml(g.client_name)}</div><div class="t-caption mono">Spaces: ${escapeHtml(g.allowed_spaces_json)} · ${g.revoked_at ? 'Đã thu hồi' : 'Đang hoạt động'}</div>${g.revoked_at ? '' : `<button type="button" class="btn btn-danger" data-revoke-mcp="${escapeHtml(g.client_id)}">Thu hồi quyền MCP</button>`}</div>`,
    )
    .join('');

  el('modal-panel').innerHTML = `
    <div class="row-between">
      <h2 class="t-title">ChronoGit BLAKE3+Zstd, Myers Diff & Local MCP</h2>
      <button type="button" class="btn" id="btn-close-modal">Đóng cửa sổ</button>
    </div>
    <div class="card">
      <div class="row-between">
        <h3 class="t-heading">Myers Diff (${data.snapshots.length} bản lưu)</h3>
        <button type="button" class="btn btn-primary" id="btn-chrono-capture">Chụp bản lưu mới</button>
      </div>
      ${diffHtml}
    </div>
    <div class="card"><h3 class="t-heading">Nhánh Phiên Làm Việc</h3>${brHtml}</div>
    <div class="card"><h3 class="t-heading">Cổng Local MCP (velox-mcp)</h3>${mcpHtml}</div>
  `;
  el('modal-backdrop').classList.remove('hidden');
  el('modal-backdrop').setAttribute('aria-label', 'ChronoGit & Session Branching');
}

function openSpatialModal(zoom = 0.85) {
  const isOverview = zoom < 0.45;
  const isDetail = zoom >= 0.9;
  const cards = state.tabs
    .map((t, idx) => {
      const x = (idx % 3) * 260 + 24;
      const y = Math.floor(idx / 3) * 180 + 24;
      return `<div class="spatial-card" style="left:${x}px;top:${y}px">${isOverview ? `<span class="pill pill-accent mono">${t.isFrozen ? 'Zzz' : 'Live'}</span> <strong>${escapeHtml(t.title)}</strong>` : `<div class="t-label">${escapeHtml(t.title)}</div><p class="t-caption">${escapeHtml(t.cachedSummary || t.url)}</p>${isDetail ? `<button type="button" class="btn btn-primary" data-spatial-tab="${escapeHtml(t.id)}">Mở ngay Tab này</button>` : ''}`}</div>`;
    })
    .join('');
  el('modal-panel').innerHTML = `
    <div class="row-between row-wrap">
      <h2 class="t-title">Không gian Vô cực & Thu phóng Ngữ nghĩa (Zoom ${zoom.toFixed(2)}x)</h2>
      <div class="velox-nav-group">
        <button type="button" class="btn" data-zoom="0.38">Toàn cảnh (0.38x)</button>
        <button type="button" class="btn" data-zoom="0.75">Tóm tắt (0.75x)</button>
        <button type="button" class="btn btn-soft" data-zoom="1.0">Chi tiết (1.0x)</button>
        <button type="button" class="btn btn-primary" id="btn-close-modal">Đóng Canvas</button>
      </div>
    </div>
    <div class="spatial-viewport"><div class="spatial-stage" style="transform:matrix3d(${zoom},0,0,0, 0,${zoom},0,0, 0,0,1,0, 0,0,0,1)">${cards}</div></div>
  `;
  el('modal-backdrop').classList.remove('hidden');
  el('modal-backdrop').setAttribute('aria-label', 'Spatial Canvas ⌘M');
}

function openByokModal() {
  const spend = (state.dailySpendMicroUsd / 1_000_000).toFixed(4);
  const budget = (state.dailyBudgetMicroUsd / 1_000_000).toFixed(2);
  el('modal-panel').innerHTML = `
    <div class="row-between">
      <h2 class="t-title">BYOK Keychain & Ngân sách AI</h2>
      <button type="button" class="btn" id="btn-close-modal">Đóng cửa sổ</button>
    </div>
    <div class="mono-chart">
      <div class="row-between"><span class="t-label">Chi tiêu hôm nay</span><span class="t-label mono">$${spend} / $${budget} USD</span></div>
      <div class="mono-bars-grid">
        <div class="mono-bar-col"><span class="t-caption mono">$${spend}</span><div class="mono-bar-fill" style="transform:scaleY(${Math.max(0.05, Number(spend) / Math.max(0.01, Number(budget)))})"></div><span class="t-caption">Đã dùng</span></div>
        <div class="mono-bar-col"><span class="t-caption mono">$${budget}</span><div class="mono-bar-fill" style="transform:scaleY(1);opacity:0.35"></div><span class="t-caption">Trần ngày</span></div>
      </div>
    </div>
    <form id="byok-form" class="stack-gap-lg">
      <div class="form-field">
        <label for="byok-provider" class="form-label">Nhà cung cấp AI</label>
        <select id="byok-provider" class="form-input">
          <option value="openai">OpenAI BYOK</option>
          <option value="anthropic">Anthropic Claude BYOK</option>
          <option value="gemini">Google Gemini BYOK</option>
          <option value="ollama">Local Ollama ($0)</option>
        </select>
      </div>
      <div class="form-field">
        <label for="byok-key" class="form-label">API Key (Lưu bằng OS Keychain Native)</label>
        <input id="byok-key" type="password" class="form-input mono" placeholder="sk-... hoặc AIza..." />
        <span id="byok-key-err" class="form-error hidden"></span>
      </div>
      <div id="byok-notice" class="pill pill-success hidden"></div>
      <div class="velox-nav-group">
        <button id="btn-byok-save" type="submit" class="btn btn-primary">Lưu khoá vào Keychain</button>
        <button id="btn-byok-ollama" type="button" class="btn" data-action="rescan-ollama">Quét lại Ollama</button>
      </div>
    </form>
  `;
  el('modal-backdrop').classList.remove('hidden');
  el('modal-backdrop').setAttribute('aria-label', 'BYOK Keychain & Ngân sách AI');
}

function closeModal() {
  el('modal-backdrop').classList.add('hidden');
}

function validateByokInput() {
  const input = el('byok-key');
  const errEl = el('byok-key-err');
  if (!input || !errEl) return true;
  const val = input.value.trim();
  if (val && val.length < 12) {
    errEl.textContent = 'Khoá API quá ngắn (tối thiểu 12 ký tự). Velox giữ nguyên dữ liệu bạn đang nhập.';
    errEl.classList.remove('hidden');
    return false;
  }
  errEl.classList.add('hidden');
  return true;
}

const CLICK_HANDLERS = {
  'btn-close-modal': () => closeModal(),
  'btn-ui-dismiss-err': () => clearUiError(),
  'btn-ui-retry': () => lastFailedAction && runUiAction(lastFailedAction),
  'btn-rail-cycle': (target) => {
    const order = ['expanded', 'collapsed', 'horizontal', 'zen-compact'];
    railMode = order[(order.indexOf(railMode) + 1) % order.length];
    target.textContent = railMode === 'zen-compact' ? 'Zen 99%' : railMode === 'collapsed' ? 'Thu gọn' : railMode === 'horizontal' ? 'Tab ngang' : 'Tab dọc';
    renderAll();
  },
  'btn-new-tab': () => runUiAction(async () => { state = await api.call('/api/tabs', 'POST', {}); renderAll(); }),
  'btn-empty-newtab': () => runUiAction(async () => { state = await api.call('/api/tabs', 'POST', {}); renderAll(); }),
  'btn-glance': () => runUiAction(async () => {
    const g = await api.call('/api/glance', 'POST', { url: '/sandbox/pricing' });
    el('glance-title').textContent = g.title;
    el('glance-tldr').textContent = g.tldrBullets.join(' · ');
    el('glance-iframe').src = g.url;
    el('glance-overlay').classList.remove('hidden');
  }),
  'btn-glance-close': () => el('glance-overlay').classList.add('hidden'),
  'btn-glance-tab': () => runUiAction(async () => {
    state = await api.call('/api/glance/promote', 'POST', { split: false });
    el('glance-overlay').classList.add('hidden');
    renderAll();
  }),
  'btn-glance-split': () => runUiAction(async () => {
    state = await api.call('/api/glance/promote', 'POST', { split: true });
    el('glance-overlay').classList.add('hidden');
    renderAll();
  }),
  'btn-split': () => runUiAction(async () => {
    const order = ['single', 'split-2v', 'split-2h', 'split-4'];
    const next = order[(order.indexOf(state.splitLayout) + 1) % order.length];
    state = await api.call('/api/split', 'POST', { layout: next });
    renderAll();
  }),
  'btn-chrono': () => runUiAction(() => openChronoModal()),
  'btn-spatial': () => openSpatialModal(0.85),
  'btn-byok': () => openByokModal(),
  'btn-copilot': () => el('velox-copilot').classList.toggle('hidden'),
  'btn-lego-demo': () => askCopilot('So sánh RAM và mô phỏng bảng giá chi phí của trang này'),
  'btn-agent-run': () => runUiAction(async () => {
    const res = await api.call('/api/agent/run', 'POST', { goal: 'Kiểm tra và đặt hàng trên trang hiện tại' });
    if (res.approval) pendingApproval = res.approval;
    renderAll();
  }),
  'btn-approve-gate': () => pendingApproval && runUiAction(async () => {
    await api.call('/api/agent/resolve', 'POST', { runId: pendingApproval.runId, approved: true });
    pendingApproval = null;
    renderAll();
  }),
  'btn-reject-gate': () => pendingApproval && runUiAction(async () => {
    await api.call('/api/agent/resolve', 'POST', { runId: pendingApproval.runId, approved: false });
    pendingApproval = null;
    renderAll();
  }),
  'btn-panic-stop': () => runUiAction(async () => {
    await api.call('/api/agent/panic-stop', 'POST');
    pendingApproval = null;
    renderAll();
  }),
  'btn-persona-tool': () => runUiAction(async () => {
    const res = await api.call('/api/persona-tool', 'POST', { persona: el('shell-persona-select').value });
    const card = el('persona-result-card');
    card.innerHTML = `<div class="row-between"><strong>${escapeHtml(res.toolName)}</strong><button type="button" class="btn" id="btn-hide-persona-card">Ẩn</button></div><pre class="t-caption mono no-margin pre-wrap">${escapeHtml(res.summary)}\n${escapeHtml(res.data)}</pre>`;
    card.classList.remove('hidden');
  }),
  'btn-hide-persona-card': () => el('persona-result-card').classList.add('hidden'),
  'btn-chrono-capture': () => runUiAction(async () => {
    await api.call('/api/chrono/capture', 'POST', {});
    await openChronoModal();
  }),
};

document.addEventListener('click', async (e) => {
  const target = e.target.closest('button, .tab-row');
  if (!target) return;

  if (CLICK_HANDLERS[target.id]) return CLICK_HANDLERS[target.id](target);
  if (target.dataset.action === 'open-byok') return openByokModal();
  if (target.dataset.action === 'rescan-ollama') {
    return runUiAction(async () => { state = await api.call('/api/ollama/rescan', 'POST'); renderAll(); });
  }
  if (target.dataset.revokeMcp) {
    return runUiAction(async () => { state = await api.call('/api/mcp/revoke', 'POST', { clientId: target.dataset.revokeMcp }); await openChronoModal(); });
  }
  if (target.dataset.zoom) return openSpatialModal(Number(target.dataset.zoom));
  if (target.dataset.spatialTab) {
    return runUiAction(async () => { state = await api.call('/api/tabs/activate', 'POST', { tabId: target.dataset.spatialTab }); closeModal(); renderAll(); });
  }
  if (target.dataset.url) {
    return runUiAction(async () => { state = await api.call('/api/navigate', 'POST', { input: target.dataset.url }); renderAll(); });
  }
  if (target.dataset.spaceId) {
    return runUiAction(async () => {
      state = await api.call('/api/spaces/switch', 'POST', { spaceId: target.dataset.spaceId });
      const sp = state.spaces.find((s) => s.id === state.activeSpaceId);
      if (sp) el('shell-persona-select').value = sp.persona;
      renderAll();
    });
  }
  if (target.dataset.freezeId) {
    return runUiAction(async () => { state = await api.call('/api/tabs/freeze', 'POST', { tabId: target.dataset.freezeId }); renderAll(); });
  }
  if (target.dataset.closeId) {
    return runUiAction(async () => { state = await api.call('/api/tabs/close', 'POST', { tabId: target.dataset.closeId }); renderAll(); });
  }
  if (target.dataset.tabId) {
    return runUiAction(async () => { state = await api.call('/api/tabs/activate', 'POST', { tabId: target.dataset.tabId }); renderAll(); });
  }
});

document.addEventListener('blur', (e) => {
  if (e.target.id === 'byok-key') validateByokInput();
}, true);

document.addEventListener('input', (e) => {
  if (e.target.id === 'lego-formula-range') {
    const mult = Number(e.target.value);
    const lbl = el('lego-mult-val');
    if (lbl) lbl.textContent = `${mult}x`;
    e.target.closest('.card').querySelectorAll('[data-formula-base]').forEach((node) => {
      const base = Number(node.dataset.formulaBase);
      const scale = Number(node.dataset.formulaScale);
      const unit = node.dataset.formulaUnit;
      const prec = Number(node.dataset.formulaPrec);
      node.textContent = `${(base * (1 + (mult - 1) * scale)).toFixed(prec)} ${unit}`;
    });
  }
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id === 'omnibox-form') {
    const val = el('velox-omnibox-input').value;
    return runUiAction(async () => { state = await api.call('/api/navigate', 'POST', { input: val }); renderAll(); });
  }
  if (e.target.id === 'copilot-form') {
    const inp = el('copilot-prompt-input');
    const q = inp.value;
    inp.value = '';
    return askCopilot(q);
  }
  if (e.target.id === 'byok-form') {
    if (!validateByokInput()) return;
    const btn = el('btn-byok-save');
    btn.disabled = true;
    try {
      await runUiAction(async () => {
        state = await api.call('/api/byok/save', 'POST', {
          providerType: el('byok-provider').value,
          apiKey: el('byok-key').value,
        });
        el('byok-key').value = '';
        const notice = el('byok-notice');
        notice.textContent = 'Đã lưu khoá an toàn vào OS Keychain.';
        notice.classList.remove('hidden');
        renderAll();
      });
    } finally {
      btn.disabled = false;
    }
  }
});

el('velox-omnibox-input').addEventListener('input', (e) => {
  runUiAction(async () => {
    const res = await api.call('/api/omnibox/classify', 'POST', { input: e.target.value });
    el('intent-badge').textContent = res.intent;
    const pill = el('instant-answer-pill');
    if (res.instantAnswer) {
      pill.textContent = res.instantAnswer;
      pill.classList.remove('hidden');
    } else {
      pill.classList.add('hidden');
    }
  });
});

el('shell-theme-select').addEventListener('change', (e) => setTheme(e.target.value));
el('shell-persona-select').addEventListener('change', renderAll);
el('shell-font-select').addEventListener('change', (e) => document.documentElement.setAttribute('data-font-scale', e.target.value));
el('zen-hotspot').addEventListener('mouseenter', () => {
  el('velox-rail').classList.remove('hidden-rail');
  el('velox-rail').classList.add('zen-flyout');
});
el('velox-rail').addEventListener('mouseleave', () => {
  if (railMode === 'zen-compact') {
    el('velox-rail').classList.remove('zen-flyout');
    el('velox-rail').classList.add('hidden-rail');
  }
});

runUiAction(async () => {
  state = await api.call('/api/state');
  renderAll();
});

if (NATIVE) {
  // Bố cục đổi (thu gọn rail, đổi cỡ cửa sổ) hoặc mở/đóng lớp phủ → vẽ lại đúng chỗ.
  new ResizeObserver(syncNativeViews).observe(el('split-grid'));
  window.addEventListener('resize', syncNativeViews);
  document.fonts.ready.then(syncNativeViews);
  const overlayWatch = new MutationObserver(syncNativeViews);
  overlayWatch.observe(el('modal-backdrop'), { attributes: true, attributeFilter: ['class'] });
  overlayWatch.observe(el('glance-overlay'), { attributes: true, attributeFilter: ['class'] });

  // Tiêu đề/URL do trang web tự đổi được Velox.app ghi vào DB; lấy về định kỳ.
  let lastStateJson = '';
  setInterval(async () => {
    try {
      const json = JSON.stringify(await api.call('/api/state'));
      if (json === lastStateJson) return;
      lastStateJson = json;
      state = JSON.parse(json);
      renderAll();
    } catch {
      // Lỗi tạm thời; lần lấy sau sẽ thử lại.
    }
  }, 1500);
}
