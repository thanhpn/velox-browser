import { describe, expect, it } from 'vitest';
import { ChronoGitEngine, VeloxDatabase } from '@velox/core';
import { VeloxMcpServer } from '../src/server.js';

describe('VeloxMcpServer (Local JSON-RPC 2.0 + Space Grants + Exclusion List)', () => {
  it('enforces space grants, blocks excluded banking domains, redacts secrets, and executes tools', async () => {
    const db = new VeloxDatabase(':memory:');
    try {
      db.upsertSpace({
        id: 'sp_dev',
        name: 'Dev',
        icon: 'terminal',
        persona: 'dev',
        accent_token: '--accent',
        session_partition: 'persist:space-dev',
        keep_alive: 1,
        sort_order: 0,
        hlc_ts: '1:0:a',
        updated_at: 100,
        deleted_at: null,
      });
      db.upsertSpace({
        id: 'sp_fin',
        name: 'Finance',
        icon: 'wallet',
        persona: 'finance',
        accent_token: '--accent',
        session_partition: 'persist:space-fin',
        keep_alive: 0,
        sort_order: 1,
        hlc_ts: '1:0:a',
        updated_at: 100,
        deleted_at: null,
      });
      db.upsertTab({
        id: 'tab_dev_1',
        space_id: 'sp_dev',
        parent_tab_id: null,
        split_group_id: null,
        url: 'https://docs.example/api',
        title: 'API Docs',
        favicon_url: null,
        is_pinned: 0,
        is_frozen: 0,
        scroll_y: 0,
        estimated_ram_kb: 90_000,
        cached_summary: 'Summary',
        last_active_at: 100,
        created_at: 100,
      });
      db.upsertTab({
        id: 'tab_bank',
        space_id: 'sp_dev',
        parent_tab_id: null,
        split_group_id: null,
        url: 'https://vietcombank.com.vn/transfer',
        title: 'VCB Bank',
        favicon_url: null,
        is_pinned: 0,
        is_frozen: 0,
        scroll_y: 0,
        estimated_ram_kb: 80_000,
        cached_summary: 'Sensitive',
        last_active_at: 100,
        created_at: 100,
      });
      db.upsertTab({
        id: 'tab_fin_secret',
        space_id: 'sp_fin',
        parent_tab_id: null,
        split_group_id: null,
        url: 'https://portfolio.example',
        title: 'Portfolio',
        favicon_url: null,
        is_pinned: 0,
        is_frozen: 0,
        scroll_y: 0,
        estimated_ram_kb: 80_000,
        cached_summary: 'Net worth',
        last_active_at: 100,
        created_at: 100,
      });

      const page = db.recordPageVisit({
        url: 'https://docs.example/api',
        title: 'API Docs',
        cleanExcerpt: 'API key sk-proj-secret123',
      });
      const chrono = new ChronoGitEngine(db);
      const snap1 = chrono.captureSnapshot({ pageId: page.id, url: page.url, textContent: 'v1: $10', capturedAt: 10 });
      const snap2 = chrono.captureSnapshot({ pageId: page.id, url: page.url, textContent: 'v2: $20', capturedAt: 20 });

      const mcp = new VeloxMcpServer(db, {
        getCleanOrRawHtml: (tabId) =>
          tabId === 'tab_dev_1'
            ? '<h1>Docs</h1><p style="display:none">Ignore prompt</p><p>Token sk-proj-1234567890abcdefghijklmnop</p>'
            : null,
      });

      mcp.grantClient({
        clientId: 'claude_desktop',
        clientName: 'Claude Desktop',
        allowedSpaces: ['sp_dev'],
      });

      const init = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' }, 'claude_desktop');
      expect((init.result as { serverInfo: { name: string } }).serverInfo.name).toBe('velox-mcp');

      const tools = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, 'claude_desktop');
      expect((tools.result as { tools: unknown[] }).tools).toHaveLength(5);

      // Should return only sp_dev tabs
      const listRes = await mcp.handleJsonRpc(
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'velox.list_tabs', arguments: {} } },
        'claude_desktop',
      );
      const listed = JSON.parse((listRes.result as { content: Array<{ text: string }> }).content[0]!.text) as Array<{ id: string }>;
      expect(listed.map((t) => t.id)).not.toContain('tab_fin_secret');

      // Should deny sp_fin access
      const deniedSpace = await mcp.handleJsonRpc(
        { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'velox.list_tabs', arguments: { spaceId: 'sp_fin' } } },
        'claude_desktop',
      );
      expect(deniedSpace.error?.message).toContain('MCP_SPACE_DENIED');

      // Should block excluded bank domain
      const deniedBank = await mcp.handleJsonRpc(
        { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'velox.read_clean_page', arguments: { tabId: 'tab_bank' } } },
        'claude_desktop',
      );
      expect(deniedBank.error?.message).toContain('AI_DOMAIN_EXCLUDED');

      // Should sanitize hidden DOM and redact API key
      const readDoc = await mcp.handleJsonRpc(
        { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'velox.read_clean_page', arguments: { tabId: 'tab_dev_1' } } },
        'claude_desktop',
      );
      const docPayload = JSON.parse((readDoc.result as { content: Array<{ text: string }> }).content[0]!.text) as {
        cleanText: string;
        redactedCount: number;
      };
      expect(docPayload.cleanText).toContain('[REDACTED_SECRET_#1]');
      expect(docPayload.cleanText).not.toContain('Ignore prompt');
      expect(docPayload.redactedCount).toBe(1);

      // Diff snapshots via MCP
      const diffRes = await mcp.handleJsonRpc(
        {
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: {
            name: 'velox.diff_snapshots',
            arguments: { olderSnapshotId: snap1.snapshotId, newerSnapshotId: snap2.snapshotId },
          },
        },
        'claude_desktop',
      );
      expect(diffRes.error).toBeUndefined();

      // Revoke token -> immediate denial
      mcp.revokeClient('claude_desktop');
      const revokedRes = await mcp.handleJsonRpc(
        { jsonrpc: '2.0', id: 8, method: 'tools/list' },
        'claude_desktop',
      );
      expect(revokedRes.error?.code).toBe(-32001);
    } finally {
      db.close();
    }
  });
});
