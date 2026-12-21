const { ConfigManager } = require('./manager');
const { verifyHealth, dryRunSelfCheck } = require('./health');
const { Logger } = require('./logger');
const { STATES, STATE_LABELS, stateLabel, DEFAULT_API_BASE_URL, DEFAULT_MCP_URL } = require('./constants');
const { normalizeLocale, msg, stateLabels } = require('./i18n');
const { redactSecrets, redactObject } = require('./redact');
const { resolveStateHome } = require('./paths');
const { ConnectError, publicError } = require('./errors');
const { validateMcpUrl } = require('./mcp/url');
const { createServer: createMcpServer } = require('./mcp/http-server.cjs');
const { envConflicts } = require('./env-checker');
const { SITE_ORIGIN, SITE_TARGETS, siteTargets, buildSiteUrl, isOfficialUrl } = require('./site-links');
const { Journal } = require('./journal');
const { DEFAULT_WORKBUDDY_MODEL } = (() => ({ DEFAULT_WORKBUDDY_MODEL: require('./adapters/workbuddy').DEFAULT_MODEL_ID }))();

module.exports = {
  envConflicts,
  Journal,
  ConfigManager, verifyHealth, dryRunSelfCheck, Logger,
  STATES, STATE_LABELS, stateLabel, DEFAULT_API_BASE_URL, DEFAULT_MCP_URL,
  normalizeLocale, msg, stateLabels,
  redactSecrets, redactObject, resolveStateHome, ConnectError, publicError,
  validateMcpUrl, DEFAULT_WORKBUDDY_MODEL, createMcpServer,
  SITE_ORIGIN, SITE_TARGETS, siteTargets, buildSiteUrl, isOfficialUrl
};
