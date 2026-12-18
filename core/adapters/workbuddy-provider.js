const { ConnectError } = require('../errors');
const { msg, normalizeLocale } = require('./../i18n');

/**
 * WorkBuddy 自定义 Provider 的能力边界。
 * TODO(验收后实现)：只有在官方文档或真机抓包确认字段名、路径、鉴权语义后，才允许开启。
 * 这不是一个空实现：默认路径会明确拒绝写入，避免把猜测字段用于生产配置。
 */
class WorkBuddyProviderAdapter {
  constructor(context) { this.context = context; this.id = 'workbuddy-provider'; this.verified = false; }
  isEnabled(env = this.context.env) {
    return this.verified && env.TOKENSPARK_ENABLE_UNVERIFIED_WORKBUDDY_PROVIDER === '1';
  }
  detect() {
    return {
      id: this.id,
      name: 'WorkBuddy 自定义 Provider（待验证）',
      capability: 'unverified_provider',
      state: 'tokenspark_pending',
      stateLabel: msg(normalizeLocale(this.context.locale), 'state.unverified_provider'),
      canApply: false,
      warnings: [msg(normalizeLocale(this.context.locale), 'warn.workbuddy.providerUnverified')]
    };
  }
  buildChanges() {
    throw new ConnectError('UNVERIFIED_CAPABILITY', 'WorkBuddy 自定义 Provider 尚未验证。请使用已实现的 MCP 接入，不要开启实验开关绕过。');
  }
}

module.exports = { WorkBuddyProviderAdapter };
