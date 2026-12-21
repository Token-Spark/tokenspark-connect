import { app, BrowserWindow, clipboard, ipcMain, safeStorage, shell, IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import fs from 'node:fs';

const core = require('../core') as any;
const { atomicWrite, readSnapshot, removeFile } = require('../core/fs-utils') as any;

const SUPPORTED_LOCALES = ['zh-CN', 'en'];

let mainWindow: BrowserWindow | null = null;
let manager: any;
let logger: any;
let sessionKey = '';
let lastHealth: any = null;
let secretFile = '';
let settingsFile = '';

async function secureBackend(): Promise<{ available: boolean; backend: string }> {
  const backend = typeof safeStorage.getSelectedStorageBackend === 'function'
    ? safeStorage.getSelectedStorageBackend()
    : 'unknown';
  let available = false;
  try { available = await safeStorage.isAsyncEncryptionAvailable() && backend !== 'basic_text'; } catch { available = false; }
  return { available, backend };
}

function maskKeyOf(key: string): string {
  if (!key) return '';
  return key.length > 9 ? `sk-…${key.slice(-4)}` : 'sk-…';
}

function normalizeLocale(value: unknown): string {
  if (typeof value === 'string' && SUPPORTED_LOCALES.includes(value)) return value;
  return 'zh-CN';
}

/** 系统语言：中文 → zh-CN，其余 → en（首批只支持这两种）。 */
function systemLocale(): string {
  let locale = 'en';
  try { locale = app.getLocale(); } catch { locale = 'en'; }
  return String(locale).toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

function readSavedLocale(): string | null {
  try {
    const snapshot = readSnapshot(settingsFile);
    if (!snapshot.exists) return null;
    const parsed = JSON.parse(snapshot.content);
    if (parsed && typeof parsed.locale === 'string' && SUPPORTED_LOCALES.includes(parsed.locale)) return parsed.locale;
    return null;
  } catch { return null; }
}

async function currentLocale(): Promise<string> {
  return normalizeLocale(readSavedLocale() || systemLocale());
}

function persistLocale(locale: string) {
  let previous: any = {};
  try {
    const snapshot = readSnapshot(settingsFile);
    if (snapshot.exists) previous = JSON.parse(snapshot.content) || {};
  } catch { previous = {}; }
  atomicWrite(settingsFile, `${JSON.stringify({ ...previous, locale }, null, 2)}\n`, { mode: 0o600 });
}

async function keyStatus() {
  const secure = await secureBackend();
  let persisted = false;
  try { persisted = readSnapshot(secretFile).exists; } catch { persisted = false; }
  const stored = sessionKey || '';
  return {
    configured: Boolean(stored || (persisted && secure.available)),
    source: persisted && secure.available ? 'keychain' : stored ? 'memory' : 'none',
    note: secure.available ? 'keychain' : stored ? 'memory_only' : 'none',
    backend: secure.backend,
    masked: maskKeyOf(stored)
  };
}

async function getApiKey(): Promise<string> {
  if (sessionKey) return sessionKey;
  try {
    const snapshot = readSnapshot(secretFile);
    if (snapshot.exists && (await secureBackend()).available) {
      sessionKey = safeStorage.decryptString(Buffer.from(snapshot.content.trim(), 'base64'));
      logger.addSecret(sessionKey);
    }
  } catch (error: any) {
    logger.warn('key.load_failed', { message: error.message });
  }
  return sessionKey;
}

function assertClient(clientId: unknown): asserts clientId is string {
  if (typeof clientId !== 'string' || !manager.clientIds.includes(clientId)) {
    throw new Error('UNKNOWN_CLIENT::unknown client id');
  }
}

function handle(channel: string, listener: (event: IpcMainInvokeEvent, payload: any) => any) {
  ipcMain.handle(channel, async (event, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) throw new Error('FORBIDDEN::foreign window');
    try { return await listener(event, payload); }
    catch (error: any) {
      const info = core.publicError(error);
      const safeMessage = core.redactSecrets(String(info.message || error), sessionKey ? [sessionKey] : []);
      logger.error('ipc.failed', { channel, error: { code: info.code, message: safeMessage } });
      // 渲染层按 `CODE::message` 拆分：code 用于本地化，message 只作回退。
      throw new Error(`${info.code || 'INTERNAL_ERROR'}::${safeMessage}`);
    }
  });
}

function emitStage(stage: string) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('progress:stage', { stage });
}

function registerIpc() {
  handle('app:bootstrap', async () => {
    const key = await getApiKey();
    const status = await keyStatus();
    // 已保存 Key 时启动就验证一次：让「已接入」在重开应用后依然成立，并把模型目录带进界面。
    // 网络失败不阻塞启动，仅记录日志，交由用户手动「重新检测」。
    if (key && !lastHealth) {
      try {
        lastHealth = await verifyHealthCompat({ baseUrl: core.DEFAULT_API_BASE_URL, apiKey: key, logger });
      } catch (error: any) {
        logger.warn('health.bootstrap_failed', { message: String(error && error.message || error) });
      }
    }
    return {
      version: app.getVersion(), platform: process.platform,
      apiBaseUrl: core.DEFAULT_API_BASE_URL, mcpUrl: core.DEFAULT_MCP_URL,
      backupRoot: path.join(manager.stateHome, 'backups'),
      logFile: path.join(app.getPath('userData'), 'logs', 'connect.log'),
      locale: await currentLocale(), locales: SUPPORTED_LOCALES,
      key: { ...status, masked: maskKeyOf(key) },
      health: lastHealth,
      clients: manager.scan({ health: lastHealth }),
      limits: {
        chatgpt: 'config_write',
        workbuddy: 'config_write'
      }
    };
  });
  handle('key:save', async (_event, payload) => {
    const key = payload && typeof payload.key === 'string' ? payload.key.trim() : '';
    if (!key || key.length > 4096) throw new Error('INVALID_KEY::key length 0..4096');
    sessionKey = key;
    logger.addSecret(key);
    const secure = await secureBackend();
    let persisted = false;
    if (secure.available) {
      try {
        atomicWrite(secretFile, `${safeStorage.encryptString(key).toString('base64')}\n`, { mode: 0o600 });
        persisted = true;
      } catch (error: any) { logger.warn('key.encrypt_failed', { message: error.message }); }
    }
    if (!persisted) { try { removeFile(secretFile); } catch {} }
    logger.info('key.saved', { storage: persisted ? 'keychain' : 'memory', backend: secure.backend });
    return { ...(await keyStatus()), masked: maskKeyOf(key) };
  });
  handle('key:status', () => keyStatus());
  handle('key:clear', () => {
    sessionKey = '';
    removeFile(secretFile);
    logger.info('key.cleared');
    return keyStatus();
  });
  handle('locale:set', async (_event, payload) => {
    const requested = payload && payload.locale;
    if (typeof requested !== 'string' || !SUPPORTED_LOCALES.includes(requested)) {
      throw new Error('INVALID_LOCALE::unsupported locale');
    }
    if (!(await getApiKey())) {
      // 没有 Key 也允许切语言：语言属于界面偏好，不是凭据操作。
    }
    persistLocale(requested);
    manager.setLocale(requested);
    logger.info('locale.set', { locale: requested });
    return { locale: manager.locale };
  });
  handle('guide:chatgpt', () => manager.chatgptGuide());
  handle('clipboard:write', (_event, payload) => {
    const text = payload && typeof payload.text === 'string' ? payload.text : '';
    if (!text || text.length > 8192) throw new Error('INVALID_TEXT::clipboard text 0..8192');
    clipboard.writeText(text);
    return { ok: true, length: text.length };
  });
  handle('clients:scan', (_event, payload) => manager.scan({ health: payload?.health || null }));
  handle('config:preview', async (_event, payload) => {
    assertClient(payload?.clientId);
    return manager.preview(payload.clientId, {
      apiKey: await getApiKey(),
      model: typeof payload.model === 'string' ? payload.model : '',
      authMode: payload.authMode === 'env' ? 'env' : 'inline',
      mcpUrl: typeof payload.mcpUrl === 'string' ? payload.mcpUrl : core.DEFAULT_MCP_URL
    });
  });
  handle('config:apply', (_event, payload) => manager.apply(String(payload?.planId || ''), {
    consent: payload?.consent !== false,
    onStage: emitStage
  }));
  handle('config:restore', (_event, payload) => {
    assertClient(payload?.clientId);
    return manager.restoreLatest(payload.clientId);
  });
  handle('verify:run', async () => {
    lastHealth = await verifyHealthCompat({ baseUrl: core.DEFAULT_API_BASE_URL, apiKey: await getApiKey(), logger });
    return { health: lastHealth, clients: manager.scan({ health: lastHealth }) };
  });
  handle('self-check:run', async () => core.dryRunSelfCheck({ baseUrl: core.DEFAULT_API_BASE_URL }));
  handle('diagnostics:export', async () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = manager.locale === 'en' ? `TokenSpark-diagnostics-${stamp}.json` : `TokenSpark-诊断-${stamp}.json`;
    const target = path.join(app.getPath('downloads'), name);
    manager.exportDiagnostics(target, {
      appVersion: app.getVersion(), electron: process.versions.electron, node: process.version,
      platform: process.platform, arch: process.arch, locale: manager.locale,
      keyStorage: { ...(await keyStatus()), configured: undefined },
      clients: manager.scan({ health: lastHealth }), health: lastHealth, logs: logger.recent()
    });
    return { ok: true, path: target };
  });
  handle('path:reveal', async (_event, payload) => {
    const target = path.resolve(String(payload?.path || ''));
    const allowed = [path.resolve(core.resolveStateHome()), path.resolve(app.getPath('downloads')), path.resolve(path.join(app.getPath('userData'), 'logs'))];
    if (!allowed.some((root) => target === root || target.startsWith(`${root}${path.sep}`))) throw new Error('PATH_DENIED::outside allowed roots');
    if (!fs.existsSync(target)) throw new Error('PATH_MISSING::file not found');
    shell.showItemInFolder(target);
    return { ok: true };
  });
  // 只接受跳转表里的 target 名字，URL、语言与 utm 参数都在主进程拼装，渲染层无法注入任意外链。
  handle('site:open', async (_event, payload) => {
    const target = payload && typeof payload.target === 'string' ? payload.target : '';
    const source = payload && typeof payload.source === 'string' ? payload.source : '';
    let url: string;
    try {
      url = core.buildSiteUrl(target, { locale: manager.locale, source });
    } catch {
      throw new core.ConnectError('UNKNOWN_SITE_TARGET', `unsupported target: ${target.slice(0, 40)}`);
    }
    if (!core.isOfficialUrl(url)) throw new core.ConnectError('URL_DENIED', 'only official TokenSpark HTTPS pages');
    try {
      await shell.openExternal(url);
    } catch (error: any) {
      logger.warn('site.open_failed', { target, source, message: String(error && error.message || error) });
      throw new core.ConnectError('SITE_OPEN_FAILED', String(error && error.message || error));
    }
    logger.info('site.opened', { target, source });
    return { ok: true, target };
  });
}

async function verifyHealthCompat(options: any) { return core.verifyHealth(options); }

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900, height: 640, minWidth: 820, minHeight: 600, useContentSize: true,
    title: 'Token Spark Connect',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      devTools: !app.isPackaged, webSecurity: true
    }
  });
  mainWindow.webContents.on('did-finish-load', () => logger.info('window.loaded'));
  mainWindow.webContents.on('did-fail-load', (_event, code, description) => logger.error('window.load_failed', { code, description }));
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });
  app.whenReady().then(async () => {
    logger = new core.Logger({ filePath: path.join(app.getPath('userData'), 'logs', 'connect.log') });
    secretFile = path.join(app.getPath('userData'), 'secrets', 'api-key.bin');
    settingsFile = path.join(app.getPath('userData'), 'settings.json');
    const locale = await currentLocale();
    manager = new core.ConfigManager({ logger, locale });
    logger.info('app.ready', { platform: process.platform, arch: process.arch, locale });
    registerIpc();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}