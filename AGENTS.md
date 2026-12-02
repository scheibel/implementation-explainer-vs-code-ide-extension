# Implementation Explainer

This repository contains a desktop VS Code extension written in CommonJS JavaScript. It discovers concepts in visible source files, verifies their occurrences locally, and generates a full explanation when the developer selects one. Use the requirements document for feature status and the README for setup. [Requirements](REQUIREMENTS.md) · [Run locally](README.md#run-locally)

## Follow a request through the code

| Where | Responsibility |
| --- | --- |
| [package.json](package.json) and [src/extension.js](src/extension.js) | Declare views and commands, activate the extension, and connect discovery to the explanation UI. |
| [src/conceptAnalysis.js](src/conceptAnalysis.js) | Handle visible editors, file lifecycle, credential lookup, discovery, optional coverage review, report and progress events, and local rematching after edits. |
| [src/terra.js](src/terra.js) | Own the model ID, concept catalog, prompts, and strict response schemas. Discovery returns metadata and evidence. The on-demand call returns the explanation and walkthrough. |
| [src/conceptReport.js](src/conceptReport.js) | Filter source files, run ast-grep on the buffer, locate exact quotes, normalize ranges, group occurrences, verify relationship anchors, and measure coverage. The model response becomes a linter report here. |
| [src/explanations.js](src/explanations.js) and [src/explanationView.js](src/explanationView.js) | Resolve hover and keyboard selections against the current report, manage pending requests, and render the selected explanation in the Secondary Side Bar. |
| [src/conceptEditor.js](src/conceptEditor.js) and [src/conceptMap.js](src/conceptMap.js) | Display discovery status, decorate the gutter, resolve line and map selections against the current report, and lay out the file map. Map navigation uses a single allowlisted command in a script-free webview. |
| [src/sessionCache.js](src/sessionCache.js) | Build snapshot keys from URI, language, and a content hash, and bound the session caches. |

## Contracts to preserve

- Opening a file can trigger discovery and a coverage review. The gutter, hover, and file map read the current report locally. Selecting a map node or choosing an occurrence can incur a request for teaching text.
- Keep occurrence ranges zero-based, UTF-16, and end-exclusive through matching, gutter selection, and map navigation. Convert to one-based positions for the displayed source location.
- Before publishing asynchronous results, check document version, cancellation, and the active selection as appropriate. Cached explanations belong to a specific snapshot, concept, and range.
- Use the existing credential lookup and source filters on model request paths. Keep the real key out of source payloads, logs, test fixtures, and extension packages. The webview escapes model text and runs with scripts disabled.

## Development and verification

Use Node.js 20.3 or later and desktop VS Code 1.106 or later. Run `npm ci` to install the platform-specific ast-grep binary, then `npm test` to run the Node test suite. The extension runs directly from its JavaScript entry point.

- Discovery tests exercise the real parser, source filters, Unicode ranges, coverage review, caching, and edit behavior. [Discovery tests](test/conceptAnalysis.test.js)
- Map tests cover source-evidenced relations, the crossing-free layout, status updates, gutter choices, and stale navigation. [Map tests](test/conceptMap.test.js)
- Explanation tests cover hover actions, overlapping selections, request sharing, cancellation, stale responses, cache reuse, and sidebar rendering. They use mocked model responses and synthetic credentials. [Explanation tests](test/explanations.test.js)
- For an editor smoke test, launch **Run Implementation Explainer** with **F5**, open the sidebar example in the Extension Development Host, then open the map from the status bar and select a node, or right-click a marked line number to choose an occurrence. With a configured paid key, this exercises the live API. [Launch configuration](.vscode/launch.json) · [Example source](examples/sidebar.js)
