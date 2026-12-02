# Implementation Explainer

Implementation Explainer analyzes source files as you open them in VS Code. It sends the opened buffer to GPT-6.1 Terra, verifies the reported concepts against the source, and shows an informational diagnostic at each occurrence. Hover over a marked range to read its explanation, or select a finding in the **Problems** panel to jump to the code. [Upstream template](https://github.com/scheibel/vs-code-ide-extension-test)

## Run locally

1. Open this folder in desktop VS Code 1.106 or later and run **npm ci** with Node.js 20.3 or later to install ast-grep for your platform.
2. Put the paid OpenAI API key on one line in **OpenAPI-token.secret** in the analyzed workspace folder or the extension folder. A workspace key takes precedence. The file is excluded from Git and extension packages.
3. Select **Run Implementation Explainer** in **Run and Debug** and press **F5**.
4. Open a source file in the Extension Development Host. Look for **Implementation Explainer** findings in the **Problems** panel. Each diagnostic shows the concept name, explanation, and ID. VS Code displays analysis failures as notifications.

## Linter output

The linter consumes the JSON report in memory. Each report includes the schema version, document URI, document version, and concepts. Each concept carries an ID, a display name, a short explanation, a matcher, and the current instances. Common concepts have fixed catalog IDs such as **lambda** and **event-listener**. Terra names additional concepts by their conventional name or qualified public API, such as **concept.binary-search**. Instance paths are relative to the containing workspace folder. Standalone files use their basename and can be located by the report’s document URI. Range positions use zero-based lines and UTF-16 character offsets, with an exclusive end.

A linter can reuse the following matcher against any JavaScript file with ast-grep. The rule matches calls across changes to the receiver, event name, or callback.

```json
{
  "kind": "ast-grep",
  "language": "javascript",
  "rule": { "pattern": "$TARGET.addEventListener($$$ARGS)" }
}
```

The extension checks structural patterns and node kinds locally for languages including JavaScript, TypeScript, Python, Go, and Rust. Edits rerun verified AST matchers on the current buffer without another model request. Concepts identified only by an exact source excerpt have a null matcher. Their diagnostics expire when the file changes. Closing the last tab for a file and reopening it requests a fresh analysis of all concepts. The extension keeps no analysis history.

## Development

Run **npm test** to exercise file-open behavior, structured API responses, AST matching, and source ranges with a synthetic API key.
