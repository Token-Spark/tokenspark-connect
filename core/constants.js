const STATES = Object.freeze({
  NOT_INSTALLED: 'not_installed',
  UNCONFIGURED: 'installed_unconfigured',
  ELSEWHERE: 'configured_elsewhere',
  PENDING: 'tokenspark_pending',
  CONNECTED: 'connected',
  ERROR: 'error'
});

const { stateLabels } = require('./i18n');

// 默认中文表；多语种场景请用 stateLabel(state, locale)，不要直接读这张表。
const STATE_LABELS = Object.freeze(stateLabels('zh-CN'));

function stateLabel(state, locale = 'zh-CN') {
  return stateLabels(locale)[state] || stateLabels('zh-CN')[state] || state;
}

const CLIENT_IDS = Object.freeze(['claude-code', 'codex', 'chatgpt', 'workbuddy']);
const DEFAULT_API_BASE_URL = 'https://tokenspark.uno/v1';
const DEFAULT_MCP_URL = 'https://mcp.tokenspark.uno/mcp';
const PLAN_TTL_MS = 10 * 60 * 1000;
const APP_DIR_NAME = '.tokenspark/connect';

module.exports = {
  STATES, STATE_LABELS, stateLabel, CLIENT_IDS, DEFAULT_API_BASE_URL, DEFAULT_MCP_URL,
  PLAN_TTL_MS, APP_DIR_NAME
};
