const SENSITIVE_KEY = /(api[-_]?key|auth[-_]?token|authorization|bearer[-_]?token|experimental_bearer_token|ANTHROPIC_AUTH_TOKEN|OPENAI_API_KEY|TOKENSPARK_API_KEY)/i;

function redactSecrets(input, secrets = []) {
  if (input === undefined || input === null) return input;
  let text = String(input);
  const ordered = [...new Set(secrets.filter((value) => typeof value === 'string' && value.length >= 4))]
    .sort((a, b) => b.length - a.length);
  for (const secret of ordered) text = text.split(secret).join('[API Key 已脱敏]');
  text = text
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[已脱敏]')
    .replace(/\bsk-[A-Za-z0-9_-]{6,}\b/g, '[API Key 已脱敏]')
    .replace(/(["']?(?:api[-_]?key|auth[-_]?token|authorization|experimental_bearer_token|ANTHROPIC_AUTH_TOKEN|OPENAI_API_KEY|TOKENSPARK_API_KEY)["']?\s*[:=]\s*)(["'])(.*?)\2/gi, '$1$2[已脱敏]$2')
    .replace(/((?:api[-_]?key|auth[-_]?token|experimental_bearer_token|ANTHROPIC_AUTH_TOKEN|OPENAI_API_KEY|TOKENSPARK_API_KEY)\s*=\s*)([^\s#]+)/gi, '$1"[已脱敏]"');
  return text;
}

function redactObject(value, secrets = []) {
  if (typeof value === 'string') return redactSecrets(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redactObject(item, secrets));
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = SENSITIVE_KEY.test(key) ? '[已脱敏]' : redactObject(item, secrets);
    }
    return result;
  }
  return value;
}

module.exports = { redactSecrets, redactObject };
