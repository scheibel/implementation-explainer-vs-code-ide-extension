# Implementation Explainer

This repository contains a desktop VS Code extension written in CommonJS JavaScript. It discovers concepts in visible source files, verifies their occurrences locally, and generates a full explanation when the developer selects one. Use the requirements document for feature status and the README for setup. [Requirements](REQUIREMENTS.md) · [Run locally](README.md#run-locally)

## Follow a request through the code

| Where | Responsibility |
| --- | --- |
| [package.json](package.json) and [src/extension.js](src/extension.js) | Declare views and commands, activate the extension, and connect discovery to the explanation UI. |
| [src/conceptAnalysis.js](src/conceptAnalysis.js) | Handle visible editors, file lifecycle, credential lookup, discovery, optional coverage review, report and progress events, and local rematching after edits. |
| [src/terra.js](src/terra.js) | Own the model ID, concept catalog, prompts, and strict response schemas. Discovery returns metadata and evidence. The on-demand call returns teaching prose, optional structured visuals, and links by verified concept ID. |
| [src/conceptReport.js](src/conceptReport.js) | Filter source files, run ast-grep on the buffer, locate exact quotes, normalize ranges, group occurrences, verify relationship anchors, and measure coverage. The model response becomes a linter report here. |
| [src/explanations.js](src/explanations.js) and [src/explanationView.js](src/explanationView.js) | Resolve gutter links and keyboard selections against the current report, manage pending requests, and render snippets, tables, flow diagrams, and related links in the Secondary Side Bar. Breadcrumbs retain the exact targets and completed explanations along the current path. |
| [src/conceptGutter.js](src/conceptGutter.js) | Compute the largest local concept-to-reader level gap per occurrence start line. Paint a colored gutter decoration and maintain the adjacent clickable thread for nonnegative gaps. Repaint on saved expertise changes and when an editor split becomes visible. |
| [src/conceptEditor.js](src/conceptEditor.js) and [src/conceptMap.js](src/conceptMap.js) | Display discovery status and render the active file’s expertise-area hierarchy and relationship graph in the Secondary Side Bar. Both layouts resolve selections against the current report using a single allowlisted command with the current source version. |
| [src/mapPresentation.js](src/mapPresentation.js), [src/mapLayout.js](src/mapLayout.js), and [src/mapRouting.js](src/mapRouting.js) | Keep one card per verified concept. Pack expertise-area rectangles and their cards on a fixed-pitch grid using only node data. Route edges through the gutters after placement and reserve the region headings. [The viewport](src/mapViewport.js) fits the grid to the available pane and handles zoom and pan locally. [The layout cache](src/mapLayoutCache.js) runs misses in a worker and persists geometry in demo mode. Bump the layout cache version when changing its geometry or format. Build source links from the current report. |
| [src/profile.js](src/profile.js) and [src/profileView.js](src/profileView.js) | Define request defaults, validate and persist workspace-local preferences, and render the script-free **Explainer Profile** form in the Primary Side Bar. |
| [src/profileScan.js](src/profileScan.js) | Identify workspace languages from file associations and technologies from tool files and dependency manifests. Only the explicit profile scan action runs this search. |
| [src/sessionCache.js](src/sessionCache.js) and [src/demoCache.js](src/demoCache.js) | Build snapshot keys, bound the session caches, and optionally persist results for demo replay in VS Code workspace storage. Bump the demo cache format when changing a prompt, output schema, or report matching semantics. |

## Contracts to preserve

- Opening a file can trigger discovery and a coverage review. The gutter and file map read the current report locally. Selecting a map node or choosing an occurrence can incur a request for teaching text.
- Keep occurrence ranges zero-based, UTF-16, and end-exclusive through matching, gutter selection, and map navigation. Convert to one-based positions for the displayed source location.
- Before publishing asynchronous results, check document version, cancellation, and the active selection as appropriate. Cached and pending explanations belong to a specific snapshot, concept, range, expertise profile, and request configuration. Validate saved breadcrumbs against that key. Discovery uses only the request settings and shares a snapshot across its coverage review.
- Use the existing credential lookup and source filters on model request paths. Keep the real key out of source payloads, logs, test fixtures, and extension packages. Escape model text in every webview. Keep scripts disabled for Explanation and Profile. The map allows a nonce-bound, extension-owned viewport script and a single navigation command. Build explanation links locally and validate each against the current sidebar page and source snapshot.

## Development and verification

Use Node.js 20.3 or later and desktop VS Code 1.106 or later. Run `npm ci` to install the platform-specific ast-grep binary, then `npm test` to run the Node test suite. The extension runs directly from its JavaScript entry point.

- Profile tests cover form actions, validation, workspace persistence, and rating inheritance across rescans. Scanner tests exercise custom DSLs, dependency manifests, and excluded files. [Profile tests](test/profile.test.js) · [Scan tests](test/profileScan.test.js)
- Demo cache tests cover promotion from the session cache, persistence, the mode switch, and recovery from damaged entries or failed writes. [Demo cache tests](test/demoCache.test.js)
- Discovery tests exercise the real parser, source filters, Unicode ranges, coverage review, caching, and edit behavior. [Discovery tests](test/conceptAnalysis.test.js)
- Map tests cover source-evidenced relations, fixed treemap placement, obstacle-aware edge routing, status updates, gutter thread updates and links, and stale navigation. [Map tests](test/conceptMap.test.js)
- Explanation tests cover explicit selections, overlapping occurrences, request sharing, cancellation, stale responses, cache reuse, rich sidebar rendering, related links, and breadcrumb navigation. They use mocked model responses and synthetic credentials. [Explanation tests](test/explanations.test.js)
- For an editor smoke test, launch **Run Implementation Explainer** with **F5**, open the sidebar example in the Extension Development Host, then open the map from the status bar and select a node, or left-click a gutter comment icon and choose an occurrence. With a configured paid key, this exercises the live API. [Launch configuration](.vscode/launch.json) · [Example source](examples/sidebar.js)
