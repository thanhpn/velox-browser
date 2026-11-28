import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopStateSnapshot, ShellLayoutMetrics, VeloxDesktopBridge } from '../shared/ipc-contract.js';

const api: VeloxDesktopBridge = {
  getState: () => ipcRenderer.invoke('velox:getState'),
  onStateUpdated: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, state: DesktopStateSnapshot) => cb(state);
    ipcRenderer.on('velox:stateUpdated', handler);
    return () => ipcRenderer.removeListener('velox:stateUpdated', handler);
  },
  setLayout: (metrics: ShellLayoutMetrics) => ipcRenderer.invoke('velox:setLayout', metrics),
  setThemeAndPersona: (payload) => ipcRenderer.invoke('velox:setThemeAndPersona', payload),
  switchSpace: (spaceId) => ipcRenderer.invoke('velox:switchSpace', spaceId),
  createSpace: (payload) => ipcRenderer.invoke('velox:createSpace', payload),
  createTab: (payload) => ipcRenderer.invoke('velox:createTab', payload),
  activateTab: (tabId) => ipcRenderer.invoke('velox:activateTab', tabId),
  closeTab: (tabId) => ipcRenderer.invoke('velox:closeTab', tabId),
  navigateActive: (rawInput) => ipcRenderer.invoke('velox:navigateActive', rawInput),
  classifyOmnibox: (rawInput) => ipcRenderer.invoke('velox:classifyOmnibox', rawInput),
  goBack: () => ipcRenderer.invoke('velox:goBack'),
  goForward: () => ipcRenderer.invoke('velox:goForward'),
  reloadActive: () => ipcRenderer.invoke('velox:reloadActive'),
  freezeTab: (tabId) => ipcRenderer.invoke('velox:freezeTab', tabId),
  wakeTab: (tabId) => ipcRenderer.invoke('velox:wakeTab', tabId),
  setSplitLayout: (layout) => ipcRenderer.invoke('velox:setSplitLayout', layout),
  openGlance: (url) => ipcRenderer.invoke('velox:openGlance', url),
  promoteGlanceToTab: (split) => ipcRenderer.invoke('velox:promoteGlanceToTab', split),
  closeGlance: () => ipcRenderer.invoke('velox:closeGlance'),
  inspectActivePersonaTool: () => ipcRenderer.invoke('velox:inspectActivePersonaTool'),
  askCopilot: (payload) => ipcRenderer.invoke('velox:askCopilot', payload),
  saveProviderKey: (payload) => ipcRenderer.invoke('velox:saveProviderKey', payload),
  rescanOllama: () => ipcRenderer.invoke('velox:rescanOllama'),
  captureChronoSnapshot: (url) => ipcRenderer.invoke('velox:captureChronoSnapshot', url),
  diffChronoSnapshots: (olderId, newerId) => ipcRenderer.invoke('velox:diffChronoSnapshots', olderId, newerId),
  listChronoSnapshots: (url) => ipcRenderer.invoke('velox:listChronoSnapshots', url),
  createSessionBranch: (branchName) => ipcRenderer.invoke('velox:createSessionBranch', branchName),
  mergeSessionBranch: (branchId) => ipcRenderer.invoke('velox:mergeSessionBranch', branchId),
  discardSessionBranch: (branchId) => ipcRenderer.invoke('velox:discardSessionBranch', branchId),
  searchMemory: (query) => ipcRenderer.invoke('velox:searchMemory', query),
  runAgentAction: (payload) => ipcRenderer.invoke('velox:runAgentAction', payload),
  resolveAgentApproval: (runId, approved) => ipcRenderer.invoke('velox:resolveAgentApproval', runId, approved),
  panicStopAgent: () => ipcRenderer.invoke('velox:panicStopAgent'),
  revokeMcpClient: (clientId) => ipcRenderer.invoke('velox:revokeMcpClient', clientId),
  onAgentPaused: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, prompt: Parameters<typeof cb>[0]) => cb(prompt);
    ipcRenderer.on('velox:agentPaused', handler);
    return () => ipcRenderer.removeListener('velox:agentPaused', handler);
  },
};

contextBridge.exposeInMainWorld('velox', api);
