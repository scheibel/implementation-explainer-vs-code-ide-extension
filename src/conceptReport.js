const { execFile } = require('node:child_process');
const path = require('node:path');
const runFile = require('node:util').promisify(execFile);

const astLanguages = new Map([
  ...('c cpp csharp css dart elixir go haskell hcl html java javascript kotlin lua nix php python ruby rust scala solidity swift typescript zig')
    .split(' ').map(language => [language, language]),
  ['javascriptreact', 'javascript'], ['typescriptreact', 'tsx'], ['shellscript', 'bash'],
  ['cuda-cpp', 'cpp'], ['terraform', 'hcl']
]);

// These source languages can still report exact evidence without a bundled grammar.
const otherSourceLanguages = new Set(
  'abap ada apex assembly bat clojure cobol coffeescript crystal d dockerfile elm erlang fsharp fortran gdscript glsl groovy hlsl julia lisp makefile matlab nim objective-c objective-cpp ocaml pascal perl perl6 powershell r racket razor sass scss smalltalk sql svelte tcl vb verilog vhdl vue wgsl'.split(' ')
);
const nonCodeModes = new Set(
  'bibtex csv diff dotenv git-commit git-rebase ignore ini json jsonc jsonl latex log markdown plaintext properties search-result snippet toml tsv xml yaml'.split(' ')
);

function isSourceFile(uri, languageId, grammarLanguages) {
  if (uri.scheme !== 'file' && uri.scheme !== 'vscode-remote') return false;
  if (/(^|\/)\.(aws|ssh|gnupg|kube)(\/|$)/i.test(uri.path)) return false;
  const name = path.posix.basename(uri.path).toLowerCase();
  if (/(^|\.)(env|secret|secrets|pem|key|p12|pfx|credentials)(\.|$)/.test(name)) return false;
  if (/^(id_(rsa|dsa|ecdsa|ed25519)|\.netrc|\.npmrc|\.pypirc|\.envrc|\.git-credentials)$/.test(name)) return false;
  return astLanguages.has(languageId) || otherSourceLanguages.has(languageId) ||
    (!nonCodeModes.has(languageId) && Boolean(grammarLanguages?.has(languageId)));
}

async function findAstRanges(language, rule, source, position, signal) {
  const binary = path.join(path.dirname(require.resolve('@ast-grep/cli/package.json')),
    process.platform === 'win32' ? 'ast-grep.exe' : 'ast-grep');
  const flag = typeof rule.pattern === 'string' ? '--pattern=' + rule.pattern : '--kind=' + rule.kind;
  // Pass the rule as one literal argument. Only the opened buffer is parsed, via stdin.
  const command = runFile(binary, ['run', '--stdin', '--json=compact', '--lang', language, flag],
    { cwd: __dirname, signal, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  // The parser can reject a rule before consuming stdin (EPIPE).
  command.child.stdin.on('error', () => {});
  command.child.stdin.end(source);
  let output;
  try {
    output = (await command).stdout;
  } catch (error) {
    signal.throwIfAborted();
    if (typeof error.code === 'number' || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return [];
    throw new Error('Could not run ast-grep (' + error.code + ').');
  }
  return JSON.parse(output).map(({ range }) => ({
    start: position(range.start), end: position(range.end)
  }));
}

function astPositions(lines) {
  // ast-grep columns count Unicode code points. VS Code counts UTF-16 code units.
  const columns = lines.map(text => {
    if (!/[\uD800-\uDBFF]/.test(text)) return null;
    const offsets = [0];
    for (const char of text) offsets.push(offsets[offsets.length - 1] + char.length);
    return offsets;
  });
  return ({ line, column }) => ({ line, character: columns[line]?.[column] ?? column });
}

function locateAnchor({ line, quote, occurrence }, source, lineStarts) {
  if (!quote || !Number.isInteger(occurrence) || occurrence < 0 ||
      !Number.isInteger(line) || line < 0 || line >= lineStarts.length) return;
  const startOfLine = lineStarts[line];
  const nextLine = lineStarts[line + 1] ?? source.length + 1;
  let from = startOfLine;
  let index;
  for (let i = 0; i <= occurrence; i++) {
    index = source.indexOf(quote, from);
    if (index < 0 || index >= nextLine) return;
    from = index + quote.length;
  }
  const lastLine = line + quote.split('\n').length - 1;
  return {
    start: { line, character: index - startOfLine },
    end: { line: lastLine, character: index + quote.length - lineStarts[lastLine] }
  };
}

function comparePositions(a, b) {
  return a.line - b.line || a.character - b.character;
}

async function buildReport({ concepts, file, documentUri, version, lines, astLanguage, signal }) {
  const source = lines.join('\n');
  const lineStarts = [0];
  for (let i = 1; i < lines.length; i++) lineStarts.push(lineStarts[i - 1] + lines[i - 1].length + 1);
  const position = astPositions(lines);
  const groups = new Map();
  for (const { id, name, explanation, rule, anchors } of concepts) {
    signal.throwIfAborted();
    const evidence = anchors.map(anchor => locateAnchor(anchor, source, lineStarts)).filter(Boolean);
    let ranges = evidence;
    let matchedRule = null;
    if (astLanguage && rule) {
      const matches = await findAstRanges(astLanguage, rule, source, position, signal);
      if (matches.length && evidence.every(anchor => matches.some(match =>
        comparePositions(match.start, anchor.start) <= 0 && comparePositions(match.end, anchor.end) >= 0))) {
        matchedRule = rule;
        ranges = matches;
      }
    }
    if (!ranges.length) continue;
    if (!groups.has(id)) groups.set(id, { id, name, explanation, rules: new Map(), ranges: new Map() });
    const group = groups.get(id);
    group.rules.set(JSON.stringify(matchedRule), matchedRule);
    for (const range of ranges) group.ranges.set(JSON.stringify(range), range);
  }
  const results = Array.from(groups.values(), group => {
    const rules = Array.from(group.rules.values());
    const matcher = rules.includes(null) ? null : {
      kind: 'ast-grep', language: astLanguage, rule: rules.length === 1 ? rules[0] : { any: rules }
    };
    const instances = Array.from(group.ranges.values(), range => ({ path: file, range }));
    instances.sort((a, b) => comparePositions(a.range.start, b.range.start));
    return { id: group.id, name: group.name, explanation: group.explanation, matcher, instances };
  });
  return { schemaVersion: 1, documentUri, path: file, documentVersion: version, concepts: results };
}

module.exports = { astLanguages, isSourceFile, buildReport };
