import { contextBridge, ipcRenderer } from 'electron';

const invoke = (channel: string, payload?: unknown) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('tokenspark', Object.freeze({
  bootstrap: () => invoke('app:bootstrap'),
  saveKey: (key: string) => invoke('key:save', { key }),
  keyStatus: () => invoke('key:status'),
  clearKey: () => invoke('key:clear'),
  setLocale: (locale: string) => invoke('locale:set', { locale }),
  chatgptGuide: () => invoke('guide:chatgpt'),
  copyText: (text: string) => invoke('clipboard:write', { text }),
  scan: (options?: { health?: unknown }) => invoke('clients:scan', options || {}),
  preview: (clientId: string, options: { model?: string; authMode?: string; mcpUrl?: string }) => invoke('config:preview', { clientId, ...options }),
  apply: (planId: string, options?: { consent?: boolean }) => invoke('config:apply', { planId, ...(options || {}) }),
  restore: (clientId: string) => invoke('config:restore', { clientId }),
  verify: () => invoke('verify:run'),
  selfCheck: () => invoke('self-check:run'),
  exportDiagnostics: () => invoke('diagnostics:export'),
  reveal: (path: string) => invoke('path:reveal', { path }),
  openSite: (target: string, source?: string) => invoke('site:open', { target, source: source || '' }),
  onProgress: (callback: (payload: { stage: string }) => void) => {
    const listener = (_event: unknown, payload: { stage: string }) => callback(payload);
    ipcRenderer.on('progress:stage', listener);
    return () => ipcRenderer.removeListener('progress:stage', listener);
  }
}));