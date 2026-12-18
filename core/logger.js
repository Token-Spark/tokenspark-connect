const fs = require('node:fs');
const path = require('node:path');
const { redactObject } = require('./redact');

class Logger {
  constructor({ filePath = null, secrets = [], maxEntries = 500 } = {}) {
    this.filePath = filePath;
    this.secrets = secrets;
    this.maxEntries = maxEntries;
    this.entries = [];
    if (filePath) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
      if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, '', { mode: 0o600 });
      try { fs.chmodSync(filePath, 0o600); } catch {}
    }
  }

  addSecret(secret) {
    if (secret && !this.secrets.includes(secret)) this.secrets.push(secret);
  }

  log(level, event, data = {}) {
    const entry = redactObject({ timestamp: new Date().toISOString(), level, event, ...data }, this.secrets);
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.splice(0, this.entries.length - this.maxEntries);
    if (this.filePath) {
      try { fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, { mode: 0o600 }); } catch { /* 日志失败不影响配置操作。 */ }
    }
    return entry;
  }

  info(event, data) { return this.log('info', event, data); }
  warn(event, data) { return this.log('warn', event, data); }
  error(event, data) { return this.log('error', event, data); }
  recent() { return this.entries.map((entry) => structuredClone(entry)); }
}

module.exports = { Logger };
