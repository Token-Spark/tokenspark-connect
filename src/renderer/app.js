'use strict';
/* 渲染层：所有可见文案都走 i18n 词条（t()），组件里不写死任何一句话。 */
const api = window.tokenspark;
const i18n = window.TSi18n;
const t = (key, vars) => i18n.t(key, vars);
const $ = (id) => document.getElementById(id);

const ICONS = { 'claude-code': 'CC', codex: 'CX', chatgpt: 'GPT', workbuddy: 'WB' };
const STAGE_ORDER = ['backup', 'write', 'verify'];
const DEFAULT_MODEL = 'glm-5.3-flash';
// ChatGPT 桌面端与 Codex 共用 ~/.codex/config.toml，两张卡功能重合：
// 只渲染 chatgpt 那张（写入是超集，额外带桌面端模型发现开关），隐藏 codex 卡。
const HIDDEN_CLIENT_IDS = new Set(['codex']);
const MODEL_CLIENT_IDS = new Set(['claude-code', 'codex', 'chatgpt', 'workbuddy']);

const state = {
  locale: i18n.locale,
  clients: [],
  keyConfigured: false,
  keyNote: 'none',
  masked: '',
  health: null,
  backupRoot: '',
  logFile: '',
  busy: false,
  stage: null,
  activeClient: null,
  guideClient: null,
  guideGenerated: false,
  guide: null,
  models: [],
  selectedModels: {},
  diffs: {},
  errors: {},
  errorSites: {},
  toastSpec: null,
  toastIsError: false,
  keyMessageSpec: null
};
let toastTimer = null;

function pause(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function rawMessage(error) {
  return String((error && error.message) || error || '').replace(/^Error invoking remote method '[^']+': Error: /, '');
}

/** 主进程抛 `CODE::message`，这里把 code 映射成本地化文案，未知 code 回落通用句。 */
function errorText(error) {
  const raw = rawMessage(error);
  const index = raw.indexOf('::');
  if (index > 0) {
    const code = raw.slice(0, index);
    const detail = raw.slice(index + 2);
    const key = `error.${code}`;
    if (i18n.has(key)) return t(key, { message: detail });
    return detail ? `${t('error.generic')} (${code})` : t('error.generic');
  }
  return raw || t('error.generic');
}

function healthText(health) {
  if (!health) return '';
  const key = `health.${health.code || 'unknown'}`;
  const detail = String(health.message || '').slice(0, 300);
  if (i18n.has(key)) return t(key, { status: health.status, detail });
  return t('health.unknown');
}

/** 远端模型目录只在这里落库：健康检查 / bootstrap 都会带回来，下拉直接复用。 */
function updateModelsFromHealth(health) {
  const list = health && Array.isArray(health.models) ? health.models : [];
  state.models = list.filter((id) => typeof id === 'string' && id.trim());
}

function preferredModel() {
  const list = state.models;
  if (list.includes(DEFAULT_MODEL)) return DEFAULT_MODEL;
  return list[0] || DEFAULT_MODEL;
}

function closeModelMenus() {
  for (const menu of document.querySelectorAll('.model-menu')) {
    menu.classList.add('hidden');
    menu.classList.remove('drop-up');
    const combo = menu.closest('.model-combo');
    if (!combo) continue;
    const input = combo.querySelector('.model-input');
    const toggle = combo.querySelector('.model-toggle');
    if (input) input.setAttribute('aria-expanded', 'false');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }
}

/** 自绘候选列表：不像原生 datalist 那样按输入值过滤，始终展示 /v1/models 的完整目录。 */
function fillModelMenu(menu, input, client) {
  menu.replaceChildren();
  const list = Array.isArray(state.models) ? state.models : [];
  const head = document.createElement('div');
  head.className = 'model-menu-head';
  head.textContent = list.length ? t('model.available', { count: i18n.number(list.length) }) : t('model.empty');
  menu.append(head);
  for (const id of list) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'model-option';
    option.setAttribute('role', 'option');
    option.setAttribute('data-model-option', id);
    option.title = id;
    option.textContent = id;
    const selected = input.value.trim() === id;
    option.classList.toggle('selected', selected);
    option.setAttribute('aria-selected', selected ? 'true' : 'false');
    option.addEventListener('click', () => {
      input.value = id;
      state.selectedModels[client.id] = id;
      closeModelMenus();
      input.focus();
    });
    menu.append(option);
  }
}

function modelRow(client) {
  const row = document.createElement('div');
  row.className = 'model-row';
  const label = document.createElement('label');
  label.className = 'model-label';
  label.htmlFor = `model-${client.id}`;
  label.textContent = t('model.label');

  const combo = document.createElement('div');
  combo.className = 'model-combo';

  const input = document.createElement('input');
  input.className = 'model-input';
  input.id = `model-${client.id}`;
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('data-model-for', client.id);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', `model-menu-${client.id}`);
  input.disabled = state.busy;
  input.value = state.selectedModels[client.id] || preferredModel();

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'model-toggle';
  toggle.setAttribute('data-model-toggle-for', client.id);
  toggle.setAttribute('aria-label', t('model.choose'));
  toggle.setAttribute('aria-haspopup', 'listbox');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.title = t('model.choose');
  toggle.disabled = state.busy;

  const menu = document.createElement('div');
  menu.className = 'model-menu hidden';
  menu.id = `model-menu-${client.id}`;
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('data-model-menu-for', client.id);

  input.addEventListener('input', () => {
    state.selectedModels[client.id] = input.value.trim();
    const current = input.value.trim();
    for (const option of menu.querySelectorAll('.model-option')) {
      const selected = option.getAttribute('data-model-option') === current;
      option.classList.toggle('selected', selected);
      option.setAttribute('aria-selected', selected ? 'true' : 'false');
    }
  });

  function openMenu(focusOption) {
    closeModelMenus();
    fillModelMenu(menu, input, client);
    menu.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-expanded', 'true');
    const rect = combo.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    if (spaceBelow < menu.offsetHeight + 8 && spaceAbove > spaceBelow) menu.classList.add('drop-up');
    const selected = menu.querySelector('.model-option.selected') || menu.querySelector('.model-option');
    if (focusOption && selected) selected.focus();
    else if (selected && typeof selected.scrollIntoView === 'function') selected.scrollIntoView({ block: 'nearest' });
  }

  toggle.addEventListener('click', (event) => {
    event.stopPropagation();
    if (menu.classList.contains('hidden')) openMenu(false);
    else closeModelMenus();
  });
  input.addEventListener('click', () => {
    if (menu.classList.contains('hidden')) openMenu(false);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); openMenu(true); }
    else if (event.key === 'Escape') closeModelMenus();
  });
  menu.addEventListener('keydown', (event) => {
    const options = [...menu.querySelectorAll('.model-option')];
    if (!options.length) {
      if (event.key === 'Escape') { closeModelMenus(); input.focus(); }
      return;
    }
    const index = options.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') { event.preventDefault(); options[(index + 1 + options.length) % options.length].focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); options[(index - 1 + options.length) % options.length].focus(); }
    else if (event.key === 'Escape') { event.preventDefault(); closeModelMenus(); input.focus(); }
  });

  combo.append(input, toggle, menu);
  row.append(label, combo);
  return row;
}

function toast(spec, isError = false) {
  clearTimeout(toastTimer);
  state.toastSpec = typeof spec === 'string' ? { key: spec } : spec;
  state.toastIsError = Boolean(isError);
  const node = $('toast');
  node.textContent = t(state.toastSpec.key, state.toastSpec.vars);
  node.className = `toast${isError ? ' error' : ''}`;
  toastTimer = setTimeout(() => { node.classList.add('hidden'); state.toastSpec = null; }, 6500);
}

function retranslateToast() {
  if (!state.toastSpec) return;
  const node = $('toast');
  if (node.classList.contains('hidden')) return;
  node.textContent = t(state.toastSpec.key, state.toastSpec.vars);
}

function makeButton(labelKey, className, handler, options = {}) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = t(labelKey);
  element.disabled = Boolean(options.disabled);
  if (options.attr) {
    for (const [name, value] of Object.entries(options.attr)) element.setAttribute(name, value);
  }
  if (className === 'text-button') element.className = className;
  else element.className = `button ${className}`;
  element.addEventListener('click', handler);
  return element;
}

function pillSpec(client) {
  const map = {
    not_installed: ['pill.not_installed', 'neutral'],
    installed_unconfigured: ['pill.installed_unconfigured', 'neutral'],
    configured_elsewhere: ['pill.configured_elsewhere', 'warn'],
    tokenspark_pending: ['pill.tokenspark_pending', 'info'],
    connected: ['pill.connected', 'good'],
    error: ['pill.error', 'bad']
  };
  return map[client.state] || ['pill.installed_unconfigured', 'neutral'];
}

function setConnectionChrome(connected, messageKey) {
  state.keyConfigured = connected;
  state.keyMessageSpec = messageKey ? { key: messageKey } : null;
  syncChrome();
}

/** 顶部状态与 Key 说明是动态文案，每次 render 后按当前语言重写，避免被静态词条覆盖。 */
function syncChrome() {
  $('status-entry').classList.toggle('connected', state.keyConfigured);
  $('status-entry-text').textContent = t(state.keyConfigured ? 'status.connected' : 'status.waiting');
  const spec = state.keyMessageSpec;
  $('key-message').textContent = spec ? t(spec.key, spec.vars) : '';
}

function showHealth(message, health) {
  const node = $('health');
  node.replaceChildren();
  const text = document.createElement('span');
  text.className = 'health-text';
  text.textContent = message;
  node.append(text);
  // 401/403 说明 Key 无效或额度不足：把排查动作和转化入口合成一个「去控制台」直达链接。
  if (health && health.code === 'AUTH_FAILED') {
    node.append(siteLinkButton('console', 'site.checkKey', 'health-auth', 'health-link'));
  }
  node.classList.remove('hidden');
}
function clearHealth() { $('health').classList.add('hidden'); }

/** 跳转 TokenSpark 官网的链接按钮：target 必须在 core/site-links.js 的表里，主进程负责拼 URL。 */
function siteLinkButton(target, labelKey, source, extraClass) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `site-link${extraClass ? ` ${extraClass}` : ''}`;
  button.setAttribute('data-site-target', target);
  button.setAttribute('data-site-source', source);
  const label = document.createElement('span');
  label.textContent = t(labelKey);
  const arrow = document.createElement('span');
  arrow.className = 'site-arrow';
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = '↗';
  button.append(label, arrow);
  return button;
}

async function openSite(target, source) {
  try { await api.openSite(target, source || 'app'); }
  catch (error) { toast(errorText(error), true); }
}

function stagePanel(client) {
  const wrapper = document.createElement('div');
  wrapper.className = 'progress-panel';
  const steps = document.createElement('div');
  steps.className = 'progress-steps';
  const currentIndex = STAGE_ORDER.indexOf(state.stage || 'backup');
  STAGE_ORDER.forEach((stage, index) => {
    const step = document.createElement('span');
    const done = index < currentIndex;
    step.className = `progress-step${done ? ' done' : ''}${index === currentIndex ? ' current' : ''}`;
    const dot = document.createElement('span'); dot.className = 'step-dot';
    step.append(dot, document.createTextNode(t(`progress.${stage}`)));
    steps.append(step);
    if (index < STAGE_ORDER.length - 1) {
      const separator = document.createElement('span'); separator.className = 'progress-sep'; separator.textContent = '·';
      steps.append(separator);
    }
  });
  const track = document.createElement('div'); track.className = 'progress-track';
  const fill = document.createElement('div'); fill.className = 'progress-fill';
  fill.style.width = `${((currentIndex + 1) / STAGE_ORDER.length) * 100}%`;
  track.append(fill);
  const note = document.createElement('p');
  note.className = 'progress-note';
  note.setAttribute('data-progress-note', client.id);
  note.textContent = t(`progress.note${(state.stage || 'backup').replace(/^./, (char) => char.toUpperCase())}`);
  wrapper.append(steps, track, note);
  return wrapper;
}

/** 能力徽标：一键写入 / 需 MCP。两张卡的能力差异必须一眼看出来，不靠文案互相暗示。 */
function modeSpec(client) {
  if (client.capability === 'mcp_only') return ['badge.mcp', 'mcp'];
  if (client.capability === 'config_write') return ['badge.write', 'write'];
  return ['badge.write', 'write'];
}

function fieldRow(labelKey, value, extra) {
  const row = document.createElement('div');
  row.className = 'guide-row';
  const label = document.createElement('span');
  label.className = 'guide-label';
  label.textContent = t(labelKey);
  const content = document.createElement('span');
  content.className = 'guide-value';
  content.textContent = value;
  row.append(label, content);
  if (extra) row.append(extra);
  return row;
}

function copyButton(textKey, value, attr) {
  return makeButton(textKey, 'text-button', async (event) => {
    const button = event.currentTarget;
    try {
      await api.copyText(value);
      button.textContent = t('action.copied');
      setTimeout(() => { button.textContent = t(textKey); }, 2200);
      toast({ key: 'toast.copied' });
    } catch (error) { toast(errorText(error), true); }
  }, { attr });
}

/** ChatGPT 面板：只给「能一键完成的那部分」——字段、复制、公网暴露步骤，并写明做不到什么。 */
function chatgptPanel() {
  const guide = state.guide;
  const panel = document.createElement('div');
  panel.className = 'guide-panel mcp';
  if (!guide) {
    const pending = document.createElement('p');
    pending.className = 'guide-copy';
    pending.textContent = t('guide.chatgpt.pending');
    panel.append(pending);
    return panel;
  }
  const notice = document.createElement('p');
  notice.className = 'guide-notice';
  notice.textContent = t('guide.chatgpt.boundary');
  panel.append(notice);

  const fields = document.createElement('div');
  fields.className = 'guide-fields';
  fields.append(
    fieldRow('guide.field.name', guide.name),
    fieldRow('guide.field.url', guide.serverUrl, copyButton('action.copy', guide.serverUrl, { 'data-copy': 'server-url' })),
    fieldRow('guide.field.transport', guide.transport),
    fieldRow('guide.field.auth', guide.authentication)
  );
  panel.append(fields);

  const steps = document.createElement('ol');
  steps.className = 'guide-steps';
  for (const step of guide.steps) {
    const item = document.createElement('li');
    item.textContent = step;
    steps.append(item);
  }
  panel.append(steps);

  const local = document.createElement('details');
  local.className = 'guide-extra';
  const summary = document.createElement('summary');
  summary.textContent = t('guide.chatgpt.tunnelTitle');
  const serve = document.createElement('code');
  serve.textContent = guide.localServeCommand;
  const tunnel = document.createElement('code');
  tunnel.textContent = guide.tunnelCommand;
  const localCopy = copyButton('action.copy', `${guide.localServeCommand}\n${guide.tunnelCommand}`, { 'data-copy': 'tunnel' });
  local.append(summary, serve, tunnel, localCopy);
  panel.append(local);

  const limitsWrap = document.createElement('details');
  limitsWrap.className = 'guide-extra guide-limits-wrap';
  const limitsSummary = document.createElement('summary');
  limitsSummary.textContent = t('guide.limitsTitle');
  limitsWrap.append(limitsSummary);
  const limits = document.createElement('ul');
  limits.className = 'guide-limits';
  for (const limit of guide.limits) {
    const item = document.createElement('li');
    item.textContent = limit;
    limits.append(item);
  }
  limitsWrap.append(limits);
  panel.append(limitsWrap);

  panel.append(makeButton('action.copyAll', 'text-button', async (event) => {
    const button = event.currentTarget;
    try {
      await api.copyText(guide.guideText);
      button.textContent = t('action.copied');
      setTimeout(() => { button.textContent = t('action.copyAll'); }, 2200);
      toast({ key: 'toast.copied' });
    } catch (error) { toast(errorText(error), true); }
  }, { attr: { 'data-copy-all': 'chatgpt' } }));
  return panel;
}

function guidePanel(client) {
  if (client.id === 'chatgpt') return chatgptPanel();
  const panel = document.createElement('div');
  panel.className = 'guide-panel';
  const copy = document.createElement('p');
  copy.className = 'guide-copy';
  copy.textContent = state.guideGenerated ? t('guide.generated') : t('guide.pending');
  panel.append(copy);
  return panel;
}

function errorNote(client) {
  const note = document.createElement('div');
  note.className = 'card-error';
  const text = document.createElement('p');
  text.textContent = state.errors[client.id];
  note.append(text);
  const site = state.errorSites[client.id];
  if (site) note.append(siteLinkButton(site.target, site.labelKey, site.source, 'card-error-link'));
  note.append(makeButton('action.retry', 'text-button', () => connect(client), { attr: { 'data-retry-for': client.id } }));
  return note;
}

function diffLink(client) {
  const details = document.createElement('details');
  details.className = 'diff-link';
  details.setAttribute('data-diff-for', client.id);
  const summary = document.createElement('summary');
  summary.textContent = t('action.viewChanges');
  const pre = document.createElement('pre');
  pre.textContent = state.diffs[client.id] || '';
  details.append(summary, pre);
  return details;
}

function renderClients() {
  const root = $('clients');
  root.replaceChildren();
  for (const client of state.clients) {
    if (HIDDEN_CLIENT_IDS.has(client.id)) continue;
    const card = document.createElement('article');
    card.className = 'client-card';
    card.setAttribute('data-client', client.id);
    card.setAttribute('data-state', client.state);

    const head = document.createElement('div');
    head.className = 'card-head';
    const icon = document.createElement('div');
    icon.className = `client-icon ${client.id}`;
    icon.textContent = ICONS[client.id] || 'AI';
    const title = document.createElement('div');
    title.className = 'card-title';
    const heading = document.createElement('h3');
    // 合并卡的品牌名走词条，Codex / ChatGPT 桌面端是同一个客户端。
    const nameKey = `clients.${client.id}.name`;
    heading.textContent = i18n.has(nameKey) ? t(nameKey) : client.name;
    title.append(heading);
    const [pillKey, pillStyle] = pillSpec(client);
    const pill = document.createElement('span');
    pill.className = `status-pill ${pillStyle}`;
    pill.setAttribute('data-pill-for', client.id);
    pill.textContent = t(pillKey);
    head.append(icon, title, pill);

    const description = document.createElement('p');
    description.className = 'card-description';
    description.textContent = t(`clients.${client.id}.description`);

    const bottom = document.createElement('div');
    bottom.className = 'card-bottom';
    const capability = document.createElement('div');
    capability.className = 'capability';
    const [badgeKey, badgeKind] = modeSpec(client);
    const badge = document.createElement('span');
    badge.className = `mode-badge ${badgeKind}`;
    badge.setAttribute('data-mode-for', client.id);
    badge.textContent = t(badgeKey);
    const capabilityText = document.createElement('span');
    capabilityText.className = 'capability-text';
    capabilityText.textContent = t(`clients.${client.id}.capability`);
    capability.append(badge, capabilityText);

    if (Array.isArray(client.warnings) && client.warnings.length) {
      const notice = document.createElement('details');
      notice.className = 'card-warnings';
      notice.setAttribute('data-warnings-for', client.id);
      const summary = document.createElement('summary');
      summary.textContent = t('card.notice', { count: client.warnings.length });
      const list = document.createElement('ul');
      for (const warning of client.warnings) {
        const item = document.createElement('li');
        item.textContent = warning;
        list.append(item);
      }
      notice.append(summary, list);
      card.append(head, description, bottom, notice);
    } else {
      card.append(head, description, bottom);
    }

    if (state.guideClient === client.id) card.append(guidePanel(client));
    if (state.activeClient === client.id && state.busy) card.append(stagePanel(client));
    if (state.diffs[client.id] && (client.state === 'connected' || client.state === 'tokenspark_pending')) {
      card.append(diffLink(client));
    }
    if (state.errors[client.id]) card.append(errorNote(client));

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    if (client.state === 'connected' || client.state === 'tokenspark_pending') {
      actions.append(makeButton('action.restore', 'text-button', () => restore(client), {
        disabled: state.busy, attr: { 'data-restore-for': client.id }
      }));
    }

    let labelKey = 'action.connect';
    if (client.state === 'connected' || client.state === 'tokenspark_pending') labelKey = 'action.reconfigure';

    // ChatGPT 桌面端与 Codex 共用 config.toml，走和其它客户端一样的一键写入流程。
    const disabled = state.busy || !client.installed;
    actions.append(makeButton(labelKey, 'primary small', () => connect(client), {
      disabled, attr: { 'data-connect-for': client.id }
    }));
    // 网页版没有可写配置，保留一个次要入口生成/复制 MCP 连接器字段。
    if (client.id === 'chatgpt') {
      actions.append(makeButton('action.copyMcp', 'text-button', () => generateGuide(client), {
        disabled: state.busy, attr: { 'data-guide-for': client.id }
      }));
    }

    if (MODEL_CLIENT_IDS.has(client.id)) bottom.append(modelRow(client));
    bottom.append(capability, actions);
    card.append(bottom);
    root.append(card);
  }
}

function render() {
  renderClients();
  i18n.apply();
  syncChrome();
  retranslateToast();
}

function requireKey() {
  if (state.keyConfigured) return true;
  toast({ key: 'toast.needKey' }, true);
  const input = $('api-key');
  input.focus();
  return false;
}

function setStage(stage) {
  state.stage = stage;
  state.stageAt = Date.now();
  renderClients();
}

/** 每个阶段至少停留 520ms，保证用户看得见「备份中 → 写入中 → 验证中」，也便于截图取证。 */
const MIN_STAGE_MS = 520;
async function holdStage() {
  const rest = MIN_STAGE_MS - (Date.now() - (state.stageAt || 0));
  if (rest > 0) await pause(rest);
}

async function connect(client) {
  if (state.busy) return;
  if (!requireKey()) return;
  state.busy = true;
  state.activeClient = client.id;
  delete state.errors[client.id];
  delete state.errorSites[client.id];
  setStage('backup');
  await holdStage();
  try {
    const model = MODEL_CLIENT_IDS.has(client.id) ? (state.selectedModels[client.id] || preferredModel()) : '';
    const plan = await api.preview(client.id, { model, authMode: 'inline' });
    state.diffs[client.id] = plan.files.map((file) => `${file.path}\n${file.diff}`).join('\n\n');
    await api.apply(plan.id, { consent: true });
    await holdStage();
    setStage('verify');
    await holdStage();
    const result = await api.verify();
    state.clients = result.clients;
    state.health = result.health;
    updateModelsFromHealth(result.health);
    if (!result.health.ok) {
      state.errors[client.id] = t('error.healthFailed', { message: healthText(result.health) });
      if (result.health.code === 'AUTH_FAILED') {
        state.errorSites[client.id] = { target: 'console', labelKey: 'site.checkKey', source: `connect-${client.id}` };
      }
      toast({ key: 'toast.savedVerifyFailed' }, true);
    } else {
      clearHealth();
      const count = typeof result.health.modelCount === 'number' ? i18n.number(result.health.modelCount) : '';
      setConnectionChrome(true, null);
      state.keyMessageSpec = count ? { key: 'status.models', vars: { count } } : null;
      syncChrome();
      const current = state.clients.find((item) => item.id === client.id);
      if (current && current.state === 'connected') {
        const needsRestart = client.id === 'chatgpt' || client.id === 'workbuddy';
        toast({ key: needsRestart ? 'toast.connectedRestart' : 'toast.connected', vars: { name: client.name } });
      } else toast({ key: 'toast.pending' });
    }
  } catch (error) {
    state.errors[client.id] = errorText(error);
    delete state.errorSites[client.id];
    toast(errorText(error), true);
  } finally {
    state.busy = false;
    state.activeClient = null;
    state.stage = null;
    render();
  }
}

/**
 * ChatGPT 网页版兜底：只生成 MCP 字段 + 复制到剪贴板 + 展开面板，不写任何文件。
 * 桌面端的一键写入走 connect()；这里给没有桌面端、只能用网页版的用户。
 */
async function generateGuide(client) {
  if (state.busy) return;
  state.busy = true;
  state.activeClient = client.id;
  delete state.errors[client.id];
  delete state.errorSites[client.id];
  setStage('write');
  try {
    const guide = await api.chatgptGuide();
    state.guide = guide;
    state.guideClient = client.id;
    state.guideGenerated = true;
    try {
      await api.copyText(guide.clipboard);
      toast({ key: 'toast.guideCopied', vars: { url: guide.serverUrl } });
    } catch {
      toast({ key: 'toast.guideGenerated' });
    }
  } catch (error) {
    state.errors[client.id] = errorText(error);
    toast(errorText(error), true);
  } finally {
    state.busy = false;
    state.activeClient = null;
    state.stage = null;
    render();
  }
}

async function restore(client) {
  if (state.busy) return;
  state.busy = true;
  state.activeClient = client.id;
  delete state.errorSites[client.id];
  try {
    await api.restore(client.id);
    state.clients = await api.scan({ health: state.health });
    delete state.diffs[client.id];
    delete state.errors[client.id];
    delete state.errorSites[client.id];
    if (state.guideClient === client.id) { state.guideClient = null; state.guide = null; state.guideGenerated = false; }
    toast({ key: 'toast.restored', vars: { name: client.name } });
  } catch (error) {
    state.errors[client.id] = errorText(error);
    toast(errorText(error), true);
  } finally {
    state.busy = false;
    state.activeClient = null;
    render();
  }
}

async function rescan() {
  try {
    state.clients = await api.scan({ health: state.health });
    render();
  } catch (error) { toast(errorText(error), true); }
}

async function reveal(target) {
  try { await api.reveal(target); } catch (error) { toast(errorText(error), true); }
}

function switchLocale(code) {
  if (code === state.locale || state.busy) return;
  state.locale = i18n.setLocale(code);
  i18n.markLocaleSwitch(state.locale);
  if (typeof api.setLocale === 'function') {
    api.setLocale(state.locale).catch(() => { /* 语言持久化失败不影响本次切换 */ });
  }
  render();
}

document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element) || !event.target.closest('.model-combo')) closeModelMenus();
});

/* 所有官网跳转入口（静态按钮 + 动态生成的健康提示/错误条按钮）共用这一个委托监听。 */
document.addEventListener('click', (event) => {
  const trigger = event.target instanceof Element ? event.target.closest('[data-site-target]') : null;
  if (!trigger) return;
  openSite(trigger.getAttribute('data-site-target') || '', trigger.getAttribute('data-site-source') || 'app');
});

$('connect-key').addEventListener('click', async () => {
  const input = $('api-key');
  const key = input.value.trim();
  if (!key) { input.focus(); showHealth(t('error.NO_API_KEY')); return; }
  const button = $('connect-key');
  button.disabled = true;
  button.textContent = t('key.verifying');
  clearHealth();
  try {
    const status = await api.saveKey(key);
    const result = await api.verify();
    state.clients = result.clients;
    state.health = result.health;
    updateModelsFromHealth(result.health);
    if (!result.health.ok) {
      showHealth(healthText(result.health), result.health);
      setConnectionChrome(false, null);
      renderClients();
      return;
    }
    state.keyConfigured = true;
    state.masked = status.masked || '';
    state.keyNote = status.note || 'none';
    input.value = '';
    $('masked-key').textContent = state.masked;
    $('key-editor').classList.add('hidden');
    $('key-connected').classList.remove('hidden');
    const count = typeof result.health.modelCount === 'number' ? i18n.number(result.health.modelCount) : '';
    setConnectionChrome(true, state.keyNote === 'keychain' ? 'key.noteKeychain' : 'key.noteMemory');
    state.keyMessageSpec = count ? { key: 'status.models', vars: { count } } : state.keyMessageSpec;
    syncChrome();
    renderClients();
  } catch (error) {
    showHealth(errorText(error));
  } finally {
    button.disabled = false;
    button.textContent = t('key.verify');
  }
});

$('toggle-key').addEventListener('click', () => {
  const input = $('api-key');
  const visible = input.type === 'text';
  input.type = visible ? 'password' : 'text';
  $('toggle-key').textContent = t(visible ? 'key.show' : 'key.hide');
});

$('api-key').addEventListener('keydown', (event) => { if (event.key === 'Enter') $('connect-key').click(); });

$('change-key').addEventListener('click', () => {
  $('key-editor').classList.remove('hidden');
  $('key-connected').classList.add('hidden');
  $('api-key').focus();
});

$('status-entry').addEventListener('click', async () => {
  if (!state.keyConfigured) { $('api-key').focus(); return; }
  try {
    const result = await api.verify();
    state.clients = result.clients;
    state.health = result.health;
    updateModelsFromHealth(result.health);
    if (!result.health.ok) showHealth(healthText(result.health), result.health);
    else clearHealth();
    render();
  } catch (error) { toast(errorText(error), true); }
});

$('scan').addEventListener('click', rescan);
$('backup-location').addEventListener('click', () => reveal(state.backupRoot));
$('open-logs').addEventListener('click', () => reveal(state.logFile));
$('export').addEventListener('click', async () => {
  try {
    const result = await api.exportDiagnostics();
    toast({ key: 'toast.diagnostics', vars: { path: result.path } });
  } catch (error) { toast(errorText(error), true); }
});

for (const option of document.querySelectorAll('[data-locale]')) {
  option.addEventListener('click', () => switchLocale(option.getAttribute('data-locale')));
}

if (typeof api.onProgress === 'function') {
  api.onProgress((payload) => {
    if (!state.busy || !payload || !STAGE_ORDER.includes(payload.stage)) return;
    if (payload.stage === state.stage) return;
    state.stage = payload.stage;
    state.stageAt = Date.now();
    renderClients();
  });
}

i18n.onChange(() => retranslateToast());

(async function start() {
  try {
    const bootstrap = await api.bootstrap();
    state.backupRoot = bootstrap.backupRoot;
    state.logFile = bootstrap.logFile;
    state.clients = bootstrap.clients;
    state.keyConfigured = bootstrap.key.configured;
    state.masked = bootstrap.key.masked || '';
    state.keyNote = bootstrap.key.note || 'none';
    state.health = bootstrap.health || null;
    updateModelsFromHealth(bootstrap.health);
    i18n.setLocale(bootstrap.locale || 'zh-CN');
    state.locale = i18n.locale;
    $('version').textContent = `v${bootstrap.version}`;
    if (state.keyConfigured) {
      $('key-editor').classList.add('hidden');
      $('key-connected').classList.remove('hidden');
      $('masked-key').textContent = state.masked || t('key.savedFallback');
      setConnectionChrome(true, state.keyNote === 'keychain' ? 'key.noteKeychain' : 'key.noteMemory');
    } else {
      setConnectionChrome(false, null);
    }
    render();
  } catch (error) { toast(errorText(error), true); }
})();