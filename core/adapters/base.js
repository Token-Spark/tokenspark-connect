const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { ConnectError } = require('../errors');

function parseJson(content, filePath) {
  if (!content.trim()) return {};
  try { return JSON.parse(content); } catch (error) {
    throw new ConnectError('INVALID_JSON', `JSON 配置损坏，未自动修改：${filePath}`, { cause: error.message });
  }
}

function serializeJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function defaultCommandExists(command, env = process.env, platform = process.platform) {
  const executable = platform === 'win32' ? 'where' : 'which';
  try {
    const result = spawnSync(executable, [command], { env, encoding: 'utf8', timeout: 2500, windowsHide: true });
    return result.status === 0;
  } catch { return false; }
}

function anyPathExists(candidates) {
  return candidates.some((candidate) => {
    try { return fs.existsSync(candidate); } catch { return false; }
  });
}

function baseResult(id, name, capability, locale = 'zh-CN') {
  return {
    id, name, capability,
    installed: false,
    state: 'not_installed',
    stateLabel: require('../constants').stateLabel('not_installed', locale),
    configPaths: [],
    details: [],
    warnings: [],
    canApply: false,
    canRestore: true,
    verified: null
  };
}

module.exports = { parseJson, serializeJson, defaultCommandExists, anyPathExists, baseResult };
