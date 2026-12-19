const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { ConfigManager, Logger } = require('../core');

function fixture(t, commands = ['claude', 'codex', 'workbuddy']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenspark-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = {
    TOKENSPARK_TEST_HOME: root,
    TOKENSPARK_CONNECT_HOME: path.join(root, 'state'),
    CLAUDE_CONFIG_DIR: path.join(root, '.claude'),
    CODEX_HOME: path.join(root, '.codex'),
    WORKBUDDY_HOME: path.join(root, '.workbuddy'),
    CODEBUDDY_HOME: path.join(root, '.codebuddy'),
    LOCALAPPDATA: path.join(root, 'LocalAppData')
  };
  const manager = new ConfigManager({
    env, platform: 'linux', stateHome: env.TOKENSPARK_CONNECT_HOME, logger: new Logger(),
    commandExists: (command) => commands.includes(command)
  });
  return { root, env, manager };
}
function write(file, content, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, content, { mode });
  return file;
}
// Windows 的 fs.chmod 不实现 POSIX 权限位（README §7 已记录），只在非 Windows 校验语义。
function assertConfidentialMode(file, expected) {
  if (process.platform === 'win32') return;
  assert.strictEqual(fs.statSync(file).mode & 0o777, expected);
}
function claudePath(env) { return path.join(env.CLAUDE_CONFIG_DIR, 'settings.json'); }
function codexPath(env) { return path.join(env.CODEX_HOME, 'config.toml'); }
function workbuddyPath(env) { return path.join(env.WORKBUDDY_HOME, 'models.json'); }
function workbuddyLegacyPath(env) { return path.join(env.CODEBUDDY_HOME, 'models.json'); }
const KEY = 'sk-test-super-secret-1234567890';
module.exports = { fixture, write, assertConfidentialMode, claudePath, codexPath, workbuddyPath, workbuddyLegacyPath, KEY };
