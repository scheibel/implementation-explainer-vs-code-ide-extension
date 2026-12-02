const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { registerDemoCache } = require('../src/demoCache');
const { SessionCache } = require('../src/sessionCache');
const settings = require('../package.json').contributes.configuration.properties;

test('demo mode promotes warm results, replays persisted entries after restart, and recovers from damaged or unwritable storage', async t => {
  const setting = settings['implementationExplainer.demoMode'];
  assert.equal(setting.type, 'boolean');
  assert.equal(setting.default, false);
  const storageUri = await fs.mkdtemp(path.join(os.tmpdir(), 'explainer-cache-test-'));
  t.after(() => fs.rm(storageUri, { recursive: true, force: true }));
  let enabled = false, change;
  const warnings = [];
  const disk = { readFile: fs.readFile, writeFile: fs.writeFile, rename: (from, to) => fs.rename(from, to),
    delete: fs.unlink, createDirectory: dir => fs.mkdir(dir, { recursive: true }) };
  const open = () => registerDemoCache({
    Uri: { joinPath: path.join }, window: { showWarningMessage: msg => warnings.push(msg) },
    workspace: { fs: disk, getConfiguration: () => ({ get: () => enabled }), onDidChangeConfiguration(fn) { change = fn; } }
  }, { storageUri, subscriptions: [] });
  const toggle = value => {
    enabled = value;
    change({ affectsConfiguration: id => id === 'implementationExplainer.demoMode' });
  };
  const demo = open();
  const cache = new SessionCache(2, 'explanation', demo);
  await cache.set('novice', 'Novice walkthrough');
  assert.deepEqual(await fs.readdir(storageUri), []);
  toggle(true);
  await demo.flush();
  await Promise.all([cache.set('experienced', 'Experienced walkthrough'), cache.set('expert', 'Expert walkthrough')]);
  assert.equal(cache.get('novice'), undefined);
  const restored = open();
  assert.equal(await restored.read('explanation', 'novice'), 'Novice walkthrough');
  assert.equal(await restored.read('explanation', 'expert'), 'Expert walkthrough');
  assert.equal(await restored.read('discovery', 'expert'), undefined);
  toggle(false);
  assert.equal(await restored.read('explanation', 'novice'), undefined);
  await restored.save('explanation', 'disabled', 'Never persisted');
  toggle(true);
  assert.equal(await restored.read('explanation', 'disabled'), undefined);
  const [folder] = await fs.readdir(storageUri);
  const directory = path.join(storageUri, folder);
  const files = await fs.readdir(directory);
  assert.equal(files.length, 3);
  assert.ok(files.every(file => /^[a-f0-9]{64}$/.test(file)));
  for (const file of files) await fs.writeFile(path.join(directory, file), 'damaged');
  assert.equal(await restored.read('explanation', 'novice'), undefined);
  const writeFile = disk.writeFile;
  disk.writeFile = async () => { throw new Error('Disk full'); };
  await restored.save('explanation', 'novice', 'Unsaved');
  assert.equal(warnings.length, 1);
  disk.writeFile = writeFile;
  await restored.save('explanation', 'novice', 'Regenerated');
  assert.equal(await restored.read('explanation', 'novice'), 'Regenerated');
});
