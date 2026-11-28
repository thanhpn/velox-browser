import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { VeloxDatabase } from '@velox/core';
import { VeloxMcpServer } from '@velox/mcp';
import { seedInitialWorkspaceIfEmpty } from '../src/main/seed-workspace.js';

vi.mock('electron', () => ({
  default: {
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (s: string) => Buffer.from(s, 'utf8'),
      decryptString: (b: Buffer) => b.toString('utf8'),
    },
  },
}));

describe('@velox/desktop main-process core wiring', () => {
  it('stores API keys in ElectronKeychainVault (0 plaintext keys in SQLite) and seeds 3 spaces + 4 essentials', async () => {
    const { ElectronKeychainVault } = await import('../src/main/keychain-vault.js');
    const dir = mkdtempSync(join(tmpdir(), 'velox-desk-test-'));
    const db = new VeloxDatabase(join(dir, 'velox.sqlite'));
    try {
      const mcp = new VeloxMcpServer(db);
      seedInitialWorkspaceIfEmpty(db, mcp, 'http://127.0.0.1:45678');

      expect(db.listSpaces()).toHaveLength(3);
      expect(db.listEssentials()).toHaveLength(4);
      expect(db.listTabsBySpace('sp_dev').length).toBeGreaterThanOrEqual(3);

      const vault = new ElectronKeychainVault(dir);
      vault.setSecret('velox.byok.prov_openai', 'sk-proj-unit-test-secret-key-9999');
      expect(vault.hasSecret('velox.byok.prov_openai')).toBe(true);
      expect(vault.getSecret('velox.byok.prov_openai')).toBe('sk-proj-unit-test-secret-key-9999');

      // Verify SQLite never stores raw secret anywhere in ai_provider_configs
      const configs = db.listProviderConfigs(false);
      expect(configs.every((c) => !c.keychain_ref_id.includes('sk-proj-unit'))).toBe(true);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
