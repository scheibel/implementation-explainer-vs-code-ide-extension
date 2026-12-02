const { test } = require('node:test');
const assert = require('node:assert/strict');
const picomatch = require('picomatch');
const { scanWorkspace } = require('../src/profileScan');

test('a project scan resolves file languages and collects declared dependencies and tools across a single workspace', async () => {
  const root = { uri: { path: '/project' } };
  const uri = name => ({ scheme: 'vscode-remote', path: '/project/' + name, toString: () => 'remote:/project/' + name });
  const files = {
    'src/main.js': '', 'query.gql': '', 'src/scoring.rules': '', 'src/queries/items.model': '', 'migrate.sql': '',
    'Workflow-QA': '', 'src/example.special.js': '', 'src/tool': '', 'secrets.js': '',
    'package.json': '{"dependencies":{"unused-on-disk":"latest"}}',
    'frontend/package.json': '{"peerDependencies":{"react":"18"},"optionalDependencies":{"@example/widget":"2"}}',
    'plugins/composer.json': '{"require":{"vendor/framework":"^3","php":"^8"}}',
    'compose.yaml': '', 'Dockerfile.ci': '', 'backend/build.gradle.kts': '',
    'backend/requirements-dev.txt': 'Test_Lib[fast]>=2\n-r credentials.txt\nhttps://example.test/a.whl\n',
    'backend/pyproject.toml': '[project]\ndependencies = ["test-lib", "Flask>=3"]\n[dependency-groups]\ndev = ["pytest"]',
    'tools/Cargo.toml': '[workspace.dependencies]\ncodec = { package = "real-codec", version = "1" }',
    'README.md': '', 'broken/package.json': '{', 'node_modules/foo/package.json': '{"dependencies":{"vendor-only":""}}',
    '.aws/package.json': '{"dependencies":{"credential-dir":""}}', 'config.secret.sql': '', 'gen/dist/unused.proto': ''
  };
  const reads = [];
  const vscode = {
    RelativePattern: class { constructor(base, pattern) { assert.equal(base, root); assert.equal(pattern, '**/*'); } },
    workspace: {
      getConfiguration(section, scope) {
        assert.equal(section, 'files');
        assert.equal(scope, root.uri);
        return { get: () => ({ 'src/queries/*.model': 'project-query', '*.rules': 'rule-dsl' }) };
      },
      textDocuments: [
        { uri: uri('src/tool'), languageId: 'shellscript' }, { uri: uri('query.gql'), languageId: 'plaintext' },
        { uri: uri('package.json'), languageId: 'json', getText: () =>
          '{"devDependencies":{"react":"19"},"scripts":{"unused":"cmd"},"engines":{"vscode":"1"},"packageManager":"pnpm@9"}' }
      ],
      findFiles: async (_include, exclude) => Object.keys(files)
        .filter(name => !picomatch.isMatch(name, exclude, { dot: true })).map(uri),
      fs: { readFile: async location => {
        const name = location.path.slice('/project/'.length);
        reads.push(name);
        return Buffer.from(files[name]);
      } }
    },
    extensions: { all: [{ packageJSON: { contributes: { languages: [
      { id: 'javascript', extensions: ['.js'], aliases: ['JavaScript'] },
      { id: 'template', extensions: ['.special.js'] }, { id: 'workflow', filenamePatterns: ['Workflow-*'] },
      { id: 'markdown', extensions: ['.md'] }, { id: 'rule-dsl', aliases: ['Business Rules'] },
      { id: 'yaml', extensions: ['.yaml'] }
    ] } } }] }
  };
  const { inventory, unreadable } = await scanWorkspace(vscode, root);
  assert.equal(unreadable, 1);
  assert.deepEqual(inventory.languages.map(x => x.id).sort(),
    ['graphql', 'javascript', 'kotlin', 'project-query', 'rule-dsl', 'shellscript', 'sql', 'template', 'workflow']);
  assert.equal(inventory.languages.find(x => x.id === 'rule-dsl').label, 'Business Rules');
  assert.deepEqual(inventory.technologies.map(x => x.id).sort(), [
    'cargo:real-codec', 'composer:vendor/framework', 'npm:@example/widget', 'npm:react',
    'pypi:flask', 'pypi:pytest', 'pypi:test-lib', 'tool:cargo', 'tool:composer',
    'tool:docker', 'tool:docker compose', 'tool:gradle', 'tool:pnpm', 'tool:vs code'
  ]);
  assert.deepEqual(reads.sort(), ['backend/pyproject.toml', 'backend/requirements-dev.txt', 'broken/package.json',
    'frontend/package.json', 'plugins/composer.json', 'tools/Cargo.toml']);
});
