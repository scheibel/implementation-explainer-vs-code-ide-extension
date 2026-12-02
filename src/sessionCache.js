const { createHash } = require('node:crypto');

function snapshotKey(document, source) {
  const digest = createHash('sha256').update(source).digest('hex');
  return JSON.stringify([document.uri.toString(), document.languageId, digest]);
}

class SessionCache {
  constructor(limit, kind, demo) {
    this.limit = limit;
    this.kind = kind;
    this.demo = demo;
    this.entries = new Map();
    demo?.track(kind, this.entries);
  }

  get(key) {
    const value = this.entries.get(key);
    if (value !== undefined) this.remember(key, value);
    return value;
  }

  remember(key, value) {
    this.entries.delete(key);
    this.entries.set(key, value);
    if (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value);
  }

  set(key, value) {
    this.remember(key, value);
    return this.demo?.save(this.kind, key, value);
  }

  restore(key) {
    return this.demo?.read(this.kind, key);
  }
}

module.exports = { snapshotKey, SessionCache };
