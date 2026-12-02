const path = require('node:path').posix;
const picomatch = require('picomatch');
const { parse: parseToml } = require('smol-toml');
const { isSafeSourcePath, isSourceFile } = require('./conceptReport');

const excluded = '**/{.git,.hg,.svn,.aws,.ssh,.kube,.gnupg,node_modules,bower_components,vendor,.venv,venv,site-packages,__pycache__,.terraform,.next,dist,build,target,coverage}/**';

// Cover common languages whose VS Code extension may be absent.
const fallbackLanguages = [
  { id: 'kotlin', aliases: ['Kotlin'], extensions: ['.kt', '.kts'] },
  { id: 'scala', aliases: ['Scala'], extensions: ['.scala'] },
  { id: 'dart', aliases: ['Dart'], extensions: ['.dart'] },
  { id: 'elixir', aliases: ['Elixir'], extensions: ['.ex', '.exs'] },
  { id: 'haskell', aliases: ['Haskell'], extensions: ['.hs', '.lhs'] },
  { id: 'julia', aliases: ['Julia'], extensions: ['.jl'] },
  { id: 'zig', aliases: ['Zig'], extensions: ['.zig'] },
  { id: 'sql', aliases: ['SQL'], extensions: ['.sql'] },
  { id: 'graphql', aliases: ['GraphQL'], extensions: ['.graphql', '.gql'] },
  { id: 'terraform', aliases: ['Terraform'], extensions: ['.tf', '.tfvars'] },
  { id: 'proto', aliases: ['Protocol Buffers'], extensions: ['.proto'] },
  { id: 'gherkin', aliases: ['Gherkin'], extensions: ['.feature'] },
  { id: 'prisma', aliases: ['Prisma Schema'], extensions: ['.prisma'] },
  { id: 'cmake', aliases: ['CMake'], filenames: ['CMakeLists.txt'], extensions: ['.cmake'] }
];

function languageMatcher(vscode, root) {
  const names = new Map(), suffixes = new Map(), labels = new Map();
  const patterns = [];
  function association(pattern, id) {
    const match = picomatch(pattern, { nocase: true, dot: true, nonegate: true });
    return { id, match: (name, relative, absolute) =>
      pattern.includes('/') ? match(relative) || match(absolute) : match(name) };
  }
  const contributions = vscode.extensions.all.flatMap(ext => ext.packageJSON.contributes?.languages ?? []);
  for (const language of [...fallbackLanguages, ...contributions]) {
    const { id, aliases, extensions, filenames, filenamePatterns } = language;
    labels.set(id, aliases?.[0] || labels.get(id) || id);
    for (const name of filenames ?? []) names.set(name.toLowerCase(), id);
    for (const ext of extensions ?? []) suffixes.set(ext.toLowerCase(), id);
    for (const pattern of filenamePatterns ?? []) patterns.push(association(pattern, id));
  }
  const settings = vscode.workspace.getConfiguration('files', root.uri).get('associations', {});
  const configured = Object.entries(settings).filter(([, id]) => typeof id === 'string' && id)
    .sort(([a], [b]) => b.length - a.length)
    .map(([pattern, id]) => association(pattern, id));
  const registered = new Set([...labels.keys(), ...configured.map(item => item.id)]);

  return (uri, document) => {
    const name = path.basename(uri.path).toLowerCase();
    const relative = path.relative(root.uri.path, uri.path);
    const matches = item => item.match(name, relative, uri.path);
    let id = (document && document.languageId !== 'plaintext' && document.languageId) ||
      configured.find(matches)?.id || names.get(name) || patterns.find(matches)?.id;
    // Test the longest suffix first, e.g. ".blade.php" before ".php".
    for (let dot = name.indexOf('.'); !id && dot !== -1; dot = name.indexOf('.', dot + 1)) {
      id = suffixes.get(name.slice(dot));
    }
    if (id && isSourceFile(uri, id, registered)) return { id, label: labels.get(id) || id };
  };
}

const toolFiles = new Map([
  ['package-lock.json', 'npm'], ['npm-shrinkwrap.json', 'npm'], ['yarn.lock', 'Yarn'], ['pnpm-lock.yaml', 'pnpm'],
  ['bun.lock', 'Bun'], ['bun.lockb', 'Bun'], ['.nvmrc', 'Node.js'], ['.node-version', 'Node.js'],
  ['deno.json', 'Deno'], ['deno.jsonc', 'Deno'], ['cargo.toml', 'Cargo'], ['go.mod', 'Go modules'],
  ['pom.xml', 'Maven'], ['build.gradle', 'Gradle'], ['build.gradle.kts', 'Gradle'], ['cmakelists.txt', 'CMake'],
  ['makefile', 'Make'], ['gnumakefile', 'Make'], ['composer.json', 'Composer'], ['gemfile', 'Bundler'],
  ['poetry.lock', 'Poetry'], ['uv.lock', 'uv']
]);

function pythonRequirement(line, add) {
  if (typeof line !== 'string') return;
  const match = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)(?=\s*(?:$|[#@;[<>=!~(]))/.exec(line);
  if (match) add('pypi', match[1].toLowerCase().replace(/[-_.]+/g, '-'));
}

function requirements(text, add) {
  for (const line of text.split(/\r?\n/)) pythonRequirement(line, add);
}

const manifestReaders = new Map([
  ['pyproject.toml', (text, add) => {
    const config = parseToml(text);
    const groups = [config.project?.dependencies, ...Object.values(config.project?.['optional-dependencies'] ?? {}),
      ...Object.values(config['dependency-groups'] ?? {}), config['build-system']?.requires];
    for (const group of groups) {
      if (Array.isArray(group)) group.forEach(line => pythonRequirement(line, add));
    }
    if (config.tool?.poetry) {
      add('tool', 'poetry', 'Poetry');
      const poetry = config.tool.poetry;
      for (const group of [poetry, ...Object.values(poetry.group ?? {})]) {
        for (const name of Object.keys(group.dependencies ?? {})) {
          if (name !== 'python') pythonRequirement(name, add);
        }
      }
    }
  }],
  ['cargo.toml', (text, add) => {
    const config = parseToml(text);
    for (const group of [config, config.workspace, ...Object.values(config.target ?? {})]) {
      for (const field of ['dependencies', 'build-dependencies', 'dev-dependencies']) {
        for (const [alias, spec] of Object.entries(group?.[field] ?? {})) {
          const name = spec?.package ?? alias;
          if (typeof name === 'string' && /^[\w-]+$/.test(name)) add('cargo', name);
        }
      }
    }
  }],
  ['package.json', (text, add) => {
    const manifest = JSON.parse(text);
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const pkg of Object.keys(manifest[field] ?? {})) {
        if (/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(pkg)) add('npm', pkg);
      }
    }
    if (manifest.engines?.node) add('tool', 'node.js', 'Node.js');
    if (manifest.engines?.vscode) add('tool', 'vs code', 'VS Code');
    const manager = /^(npm|pnpm|yarn|bun)@/.exec(manifest.packageManager);
    if (manager) add('tool', manager[1], { yarn: 'Yarn', bun: 'Bun' }[manager[1]] ?? manager[1]);
  }],
  ['composer.json', (text, add) => {
    const manifest = JSON.parse(text);
    for (const field of ['require', 'require-dev']) {
      for (const pkg of Object.keys(manifest[field] ?? {})) {
        if (/^[\w.-]+\/[\w.-]+$/.test(pkg)) add('composer', pkg);
      }
    }
  }]
]);

async function scanWorkspace(vscode, root) {
  const { workspace } = vscode;
  const matchLanguage = languageMatcher(vscode, root);
  const files = await workspace.findFiles(new vscode.RelativePattern(root, '**/*'), excluded);
  const open = new Map(workspace.textDocuments.map(doc => [doc.uri.toString(), doc]));
  const languages = new Map(), technologies = new Map();
  let unreadable = 0;
  for (const uri of files) {
    if (!isSafeSourcePath(uri)) continue;
    const doc = open.get(uri.toString());
    const language = matchLanguage(uri, doc);
    if (language) languages.set(language.id, language.label);
    const name = path.basename(uri.path).toLowerCase();
    let tool = toolFiles.get(name);
    if (/^dockerfile(?:\.|$)|\.dockerfile$/.test(name)) tool = 'Docker';
    if (/^(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml$/.test(name)) tool = 'Docker Compose';
    if (/\.(cs|fs|vb)proj$/.test(name)) tool = '.NET';
    if (/\.tf$/.test(name)) tool = 'Terraform';
    if (tool) technologies.set('tool:' + tool.toLowerCase(), tool);
    const reader = manifestReaders.get(name) || (/^requirements(?:[-.][\w.-]+)?\.txt$/.test(name) && requirements);
    if (reader) {
      try {
        const text = doc ? doc.getText() : Buffer.from(await workspace.fs.readFile(uri)).toString('utf8');
        reader(text.replace(/^\uFEFF/, ''), (prefix, id, label = id) => technologies.set(prefix + ':' + id, label));
      } catch {
        unreadable++;
      }
    }
  }
  const subjects = map => Array.from(map, ([id, label]) => ({ id, label }));
  return { inventory: { languages: subjects(languages), technologies: subjects(technologies) }, unreadable };
}

module.exports = { scanWorkspace };
