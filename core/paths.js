const os = require('node:os');
const path = require('node:path');
const { APP_DIR_NAME } = require('./constants');

function homeDir(env = process.env, platform = process.platform) {
  return env.TOKENSPARK_TEST_HOME || os.homedir();
}

function resolveStateHome(env = process.env) {
  if (env.TOKENSPARK_CONNECT_HOME) return path.resolve(env.TOKENSPARK_CONNECT_HOME);
  return path.join(homeDir(env), ...APP_DIR_NAME.split('/'));
}

function claudeSettingsPath(env = process.env, platform = process.platform) {
  const root = env.CLAUDE_CONFIG_DIR || path.join(homeDir(env, platform), '.claude');
  return path.join(root, 'settings.json');
}

function codexHome(env = process.env, platform = process.platform) {
  return env.CODEX_HOME || path.join(homeDir(env, platform), '.codex');
}

function workbuddyHome(env = process.env, platform = process.platform) {
  return env.WORKBUDDY_HOME || path.join(homeDir(env, platform), '.workbuddy');
}

/** CodeBuddy / 旧版 WorkBuddy 的自定义模型目录，只用于检测与提示，不主动写入。 */
function codebuddyHome(env = process.env, platform = process.platform) {
  return env.CODEBUDDY_HOME || path.join(homeDir(env, platform), '.codebuddy');
}

function chatGptCandidates(env = process.env, platform = process.platform) {
  const home = homeDir(env, platform);
  if (platform === 'darwin') {
    return [path.join('/Applications', 'ChatGPT.app'), path.join(home, 'Applications', 'ChatGPT.app')];
  }
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return [
      path.join(local, 'Microsoft', 'WindowsApps', 'ChatGPT.exe'),
      path.join(local, 'Programs', 'ChatGPT', 'ChatGPT.exe')
    ];
  }
  return [];
}

function normalizeBaseUrl(value, { stripV1 = false } = {}) {
  if (typeof value !== 'string') return '';
  let url;
  try { url = new URL(value.trim()); } catch { return ''; }
  if (!['https:', 'http:'].includes(url.protocol)) return '';
  url.hash = '';
  url.search = '';
  let pathname = url.pathname.replace(/\/+$/, '');
  if (stripV1 && /\/v1$/i.test(pathname)) pathname = pathname.slice(0, -3);
  url.pathname = pathname;
  return url.toString().replace(/\/$/, '');
}

module.exports = {
  homeDir, resolveStateHome, claudeSettingsPath, codexHome, workbuddyHome, codebuddyHome,
  chatGptCandidates, normalizeBaseUrl
};
