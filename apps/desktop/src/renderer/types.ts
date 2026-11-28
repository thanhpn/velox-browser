import type { VeloxDesktopBridge } from '../shared/ipc-contract.js';

declare global {
  interface Window {
    velox: VeloxDesktopBridge;
  }
}

export type ActiveModal =
  | null
  | 'byok'
  | 'chrono'
  | 'spatial'
  | 'command_palette';
