const { createHash } = require('node:crypto');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { SessionCache } = require('./sessionCache');
const { layoutMap } = require('./mapLayout');

function drawInWorker(input) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: input });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => { if (code) reject(new Error('Map layout worker exited with code ' + code)); });
  });
}

if (!isMainThread && require.main === module) {
  parentPort.postMessage(layoutMap(workerData));
}

function createLayoutCache(demo, draw = drawInWorker) {
  const layouts = new SessionCache(24, 'map-layout-v3', demo);
  const pending = new Map();
  return function getLayout(input) {
    const key = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const cached = layouts.get(key);
    if (cached) return Promise.resolve(cached);
    if (!pending.has(key)) {
      const job = (async () => {
        const saved = await layouts.restore(key);
        if (saved) {
          layouts.remember(key, saved);
          return saved;
        }
        const result = await draw(input);
        layouts.set(key, result);
        return result;
      })().finally(() => pending.delete(key));
      pending.set(key, job);
    }
    return pending.get(key);
  };
}

module.exports = { createLayoutCache };
