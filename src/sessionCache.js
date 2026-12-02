const { createHash } = require('node:crypto');

function snapshotKey(document, source) {
  const digest = createHash('sha256').update(source).digest('hex');
  return JSON.stringify([document.uri.toString(), document.languageId, digest]);
}

class SessionCache {
  constructor(limit) {
    this.limit = limit;
    this.entries = new Map();
  }

  get(key) {
    const value = this.entries.get(key);
    if (value !== undefined) this.set(key, value);
    return value;
  }

  set(key, value) {
    this.entries.delete(key);
    this.entries.set(key, value);
    if (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value);
  }
}

module.exports = { snapshotKey, SessionCache };
