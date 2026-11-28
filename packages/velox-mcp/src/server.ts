import {
  ChronoGitEngine,
  VeloxDatabase,
  hybridSearchRrf,
  redactSensitiveText,
  sanitizeHtmlToCleanText,
} from '@velox/core';

export interface McpJsonRpcRequest {
  jsonrpc: '2.0';
  id: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpJsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpClientGrantRecord {
  client_id: string;
  client_name: string;
  allowed_spaces_json: string;
  allow_shadow_swarm: number;
  token_keychain_ref: string;
  last_called_at: number | null;
  revoked_at: number | null;
}

export interface PageContentProvider {
  getCleanOrRawHtml(tabId: string): Promise<string | null> | string | null;
}

export class VeloxMcpServer {
  private readonly chrono: ChronoGitEngine;

  constructor(
    private readonly db: VeloxDatabase,
    private readonly pageProvider?: PageContentProvider,
  ) {
    this.chrono = new ChronoGitEngine(db);
  }

  grantClient(input: {
    clientId: string;
    clientName: string;
    allowedSpaces: string[];
    allowShadowSwarm?: boolean;
    tokenKeychainRef?: string;
  }): void {
    this.db.raw
      .prepare(
        `INSERT INTO mcp_client_grants (client_id, client_name, allowed_spaces_json, allow_shadow_swarm, token_keychain_ref, last_called_at, revoked_at)
         VALUES (?1, ?2, ?3, ?4, ?5, NULL, NULL)
         ON CONFLICT(client_id) DO UPDATE SET
           client_name = excluded.client_name,
           allowed_spaces_json = excluded.allowed_spaces_json,
           allow_shadow_swarm = excluded.allow_shadow_swarm,
           revoked_at = NULL`,
      )
      .run(
        input.clientId,
        input.clientName,
        JSON.stringify(input.allowedSpaces),
        input.allowShadowSwarm ? 1 : 0,
        input.tokenKeychainRef ?? `velox.mcp.${input.clientId}`,
      );
  }

  revokeClient(clientId: string, revokedAt = Date.now()): void {
    this.db.raw
      .prepare('UPDATE mcp_client_grants SET revoked_at = ?2 WHERE client_id = ?1')
      .run(clientId, revokedAt);
  }

  listGrants(): McpClientGrantRecord[] {
    return this.db.raw
      .prepare('SELECT * FROM mcp_client_grants ORDER BY client_name ASC')
      .all() as unknown as McpClientGrantRecord[];
  }

  async handleJsonRpc(
    req: McpJsonRpcRequest,
    clientId: string,
  ): Promise<McpJsonRpcResponse> {
    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: '2025-03-26',
          serverInfo: { name: 'velox-mcp', version: '0.1.0' },
          capabilities: { tools: {} },
        },
      };
    }

    const grant = this.db.raw
      .prepare('SELECT * FROM mcp_client_grants WHERE client_id = ?1')
      .get(clientId) as McpClientGrantRecord | undefined;

    if (!grant || grant.revoked_at !== null) {
      return {
        jsonrpc: '2.0',
        id: req.id,
        error: { code: -32001, message: 'MCP client unauthorized or revoked.' },
      };
    }

    this.db.raw
      .prepare('UPDATE mcp_client_grants SET last_called_at = ?2 WHERE client_id = ?1')
      .run(clientId, Date.now());

    const allowedSpaces = new Set(JSON.parse(grant.allowed_spaces_json) as string[]);

    if (req.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          tools: [
            {
              name: 'velox.list_tabs',
              description: 'Liệt kê các tab được phép theo Space ID.',
              inputSchema: { type: 'object', properties: { spaceId: { type: 'string' } } },
            },
            {
              name: 'velox.read_clean_page',
              description: 'Đọc nội dung sạch của tab (đã loại DOM ẩn và che PII/Secrets).',
              inputSchema: {
                type: 'object',
                required: ['tabId'],
                properties: { tabId: { type: 'string' } },
              },
            },
            {
              name: 'velox.search_memory',
              description: 'Tìm kiếm lai FTS5 BM25 + Int8 Vector trong Ambient RAG cục bộ.',
              inputSchema: {
                type: 'object',
                required: ['query'],
                properties: { query: { type: 'string' }, limit: { type: 'number' } },
              },
            },
            {
              name: 'velox.diff_snapshots',
              description: 'Chạy Myers Diff so sánh 2 bản chụp ChronoGit của một trang web.',
              inputSchema: {
                type: 'object',
                required: ['olderSnapshotId', 'newerSnapshotId'],
                properties: {
                  olderSnapshotId: { type: 'string' },
                  newerSnapshotId: { type: 'string' },
                },
              },
            },
            {
              name: 'velox.create_branch',
              description: 'Tạo nhánh phiên làm việc mới (Session Branching DAG) trong Space.',
              inputSchema: {
                type: 'object',
                required: ['spaceId', 'branchName'],
                properties: { spaceId: { type: 'string' }, branchName: { type: 'string' } },
              },
            },
          ],
        },
      };
    }

    if (req.method === 'tools/call') {
      const toolName = String(req.params?.name ?? '');
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;

      try {
        const result = await this.executeTool(toolName, args, allowedSpaces);
        return {
          jsonrpc: '2.0',
          id: req.id,
          result: { content: [{ type: 'text', text: JSON.stringify(result) }] },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id: req.id,
          error: {
            code: -32002,
            message: err instanceof Error ? err.message : 'MCP tool execution failed',
          },
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    };
  }

  private async executeTool(
    name: string,
    args: Record<string, unknown>,
    allowedSpaces: Set<string>,
  ): Promise<unknown> {
    if (name === 'velox.list_tabs') {
      const spaceId = typeof args.spaceId === 'string' ? args.spaceId : undefined;
      if (spaceId && !allowedSpaces.has(spaceId)) {
        throw new Error(`MCP_SPACE_DENIED: Space ${spaceId} không nằm trong quyền truy cập.`);
      }
      return this.db.listTabsBySpace(spaceId).filter((t) => allowedSpaces.has(t.space_id));
    }

    if (name === 'velox.read_clean_page') {
      const tabId = String(args.tabId ?? '');
      const tab = this.db.listTabsBySpace().find((t) => t.id === tabId);
      if (!tab) throw new Error(`Tab not found: ${tabId}`);
      if (!allowedSpaces.has(tab.space_id)) {
        throw new Error(`MCP_SPACE_DENIED: Tab thuộc Space ${tab.space_id} bị khoá quyền.`);
      }
      if (this.db.isDomainAiExcluded(tab.url)) {
        throw new Error(`AI_DOMAIN_EXCLUDED: ${tab.url}`);
      }
      const raw = (await this.pageProvider?.getCleanOrRawHtml(tab.id)) ?? tab.cached_summary ?? tab.title;
      const sanitized = sanitizeHtmlToCleanText(raw);
      const { redactedText, redactedCount } = redactSensitiveText(sanitized, { redactContactPii: true });
      return { tabId: tab.id, url: tab.url, title: tab.title, cleanText: redactedText, redactedCount };
    }

    if (name === 'velox.search_memory') {
      const query = String(args.query ?? '');
      const limit = typeof args.limit === 'number' ? args.limit : 8;
      return hybridSearchRrf(this.db, query, limit);
    }

    if (name === 'velox.diff_snapshots') {
      const olderSnapshotId = String(args.olderSnapshotId ?? '');
      const newerSnapshotId = String(args.newerSnapshotId ?? '');
      return this.chrono.diffSnapshots(olderSnapshotId, newerSnapshotId);
    }

    if (name === 'velox.create_branch') {
      const spaceId = String(args.spaceId ?? '');
      const branchName = String(args.branchName ?? '');
      if (!allowedSpaces.has(spaceId)) {
        throw new Error(`MCP_SPACE_DENIED: Space ${spaceId} không nằm trong quyền truy cập.`);
      }
      const tabs = this.db
        .listTabsBySpace(spaceId)
        .map((t) => ({ url: t.url, title: t.title, scrollY: t.scroll_y }));
      return this.chrono.createBranch({ spaceId, branchName, tabs });
    }

    throw new Error(`Unknown tool: ${name}`);
  }
}
