'use strict';
/**
 * 外部环境变量冲突扫描。
 *
 * 为什么需要：客户端读配置文件没问题，但用户 shell 里早就 export 了
 * ANTHROPIC_API_KEY / CLAUDE_CODE_USE_BEDROCK / OPENAI_API_KEY 之类，
 * 这些变量在不少客户端里优先级高于配置文件，于是「配置写对了还是不生效」。
 * 我们只负责发现并说清是哪个变量，不读取、不打印、不修改它的值。
 */

const MASK = '已设置（值已隐藏）';

const RULES = {
  'claude-code': [
    {
      test: (name) => name === 'ANTHROPIC_API_KEY' || name === 'ANTHROPIC_AUTH_TOKEN' || name === 'ANTHROPIC_BASE_URL',
      severity: 'high',
      reason: 'auth'
    },
    {
      test: (name) => /^CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY)$/.test(name),
      severity: 'high',
      reason: 'protocol'
    },
    {
      test: (name) => /^(ANTHROPIC_|AWS_|VERTEX_REGION_|CLAUDE_CODE_)/.test(name),
      severity: 'warn',
      reason: 'related'
    }
  ],
  codex: [
    {
      test: (name) => name === 'OPENAI_API_KEY' || name === 'OPENAI_BASE_URL',
      severity: 'high',
      reason: 'auth'
    }
  ],
  // WorkBuddy 与 ChatGPT 桌面读的是文件/图形界面配置，进程环境变量不是主要变量源
  workbuddy: [],
  chatgpt: []
};

const REQUIRED_ENV = {
  codex: { authMode: 'env', variable: 'TOKENSPARK_API_KEY' }
};

function isSet(value) {
  return typeof value === 'string' ? value.trim().length > 0 : value !== undefined && value !== null;
}

/**
 * @returns {Array<{variable:string, severity:'high'|'warn'|'error', reason:string, kind:string, masked:string}>}
 */
function envConflicts(clientId, env = {}, options = {}) {
  const rules = RULES[clientId] || [];
  const report = [];
  const claimed = new Set();

  for (const rule of rules) {
    for (const name of Object.keys(env)) {
      if (claimed.has(name)) continue;
      if (!rule.test(name)) continue;
      if (!isSet(env[name])) continue;
      claimed.add(name);
      report.push({ variable: name, severity: rule.severity, reason: rule.reason, kind: 'present', masked: MASK });
    }
  }

  const required = REQUIRED_ENV[clientId];
  if (required && options.authMode === required.authMode && !isSet(env[required.variable])) {
    report.push({
      variable: required.variable,
      severity: 'error',
      reason: 'required',
      kind: 'missing',
      masked: '未设置'
    });
  }
  return report;
}

module.exports = { envConflicts, RULES, REQUIRED_ENV, MASK };
