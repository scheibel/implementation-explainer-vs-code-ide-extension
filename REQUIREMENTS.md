# Implementation Explainer requirements

Implementation Explainer helps a developer answer two questions about the code they are reading. Which concepts occur here? How does this particular occurrence work? The current scope is a single-root workspace.

## Implemented

| Feature | Required behavior |
| --- | --- |
| Discovery on file open | Analyze the current buffer when a supported source file becomes visible in VS Code. Identify language constructs, computing principles, and domain knowledge. Allow several concepts to apply to the same expression. |
| Model access and credentials | Use the OpenAI Responses API with the paid API key and a recent Terra model, currently `gpt-6.1-terra`. Read `OpenAPI-token.secret` from the containing workspace folder, falling back to the extension folder. Exclude credential files from discovery and skip requests whose source contains the configured key. |
| Concept matching | Group occurrences under stable concept IDs. Support concepts beyond the built-in catalog. Prefer reusable ast-grep AST patterns or node kinds and verify them against the opened buffer. When a rule cannot establish the finding, accept an exact source quote that can be located in the buffer. |
| Linter report | Produce versioned JSON in memory with the document URI, document version, path, coverage, concepts, and directed relations with source evidence. Each concept has an ID, name, category, matcher (possibly null), and instances with file paths and ranges. Paths are workspace-relative where possible. Ranges use zero-based lines and UTF-16 offsets with an exclusive end. |
| Coverage | Aim to explain nearly all substantive lines. Publish verified findings from the first discovery request. If coverage is below 90%, or a file with multiple substantive lines has only language-level findings, allow one focused discovery review. Count the starting lines of verified quotes and matches so a function declaration alone cannot account for its entire body. Retain the initial findings if the review fails. |
| Editor feedback | Mark each line where an occurrence starts with one collapsed, read-only comment thread. A primary click on its gutter icon expands a local list of concepts intersecting that line, including their ranges. Selecting a name opens its explanation. Keep concept lists off source-text hover. Offer **Choose Concept on This Line…** for keyboard and context-menu access. Keep concept findings out of Problems and the console. Show analysis failures in the UI. On edits, rerun verified AST rules locally and discard findings that depended solely on an old quote. |
| Discovery status | Show progress for the active file during discovery, coverage review, and local rematching. On completion, display the number of distinct concepts, including zero. Clicking the count opens the file map. |
| Concept map for one file | Display concepts and labeled, directed relations in a map beside the source. Accept relations with two verified endpoints and a locatable evidence quote. Selecting a node reveals its first occurrence in source order and opens its full explanation in the Secondary Side Bar. Selecting a relationship’s line link reveals its supporting code. Opening the map reads the current report locally. |
| Map layout | Lay out a connected, crossing-free subgraph within each connected component, add further edges while they fit, and route the remaining crossings as visually distinct exceptions. Include isolated nodes. |
| Lazy explanation | Keep discovery and explanation generation separate. Expanding a gutter icon shows the concepts locally. Selecting a concept name, or running **Explain Concept at Cursor**, requests an explanation for the selected occurrence. Offer a choice when ranges overlap. The optional coverage review belongs to discovery. |
| Explanation quality | Teach how the mechanism works, why it matters, and a relevant consequence or tradeoff. Include a worked example that follows actual values, calls, or decisions at the selected occurrence through to an observable outcome. Ground the walkthrough in the surrounding code. |
| Reading surface | Display the full explanation and walkthrough in the **Secondary Side Bar**, with the concept name, file, and range. Keep it visible as the developer navigates. Show generation progress and a cancel action. Indicate when the source has changed and prevent late responses from replacing the current selection. |
| Richer explanations | Show the exact selected source alongside the walkthrough. When a visual clarifies the example, render a captioned table of values or a labeled flow diagram from structured explanation data. |
| Related concept links | Name related concepts in the explanation, link their names, and describe each connection. Limit destinations to verified concepts in the current file. When a concept has several occurrences, use the occurrence nearest the selection. Open the linked explanation on demand or reuse its cached result. |
| Explanation breadcrumbs | Show the path from the original occurrence through linked explanations. Selecting an earlier breadcrumb restores that explanation and its exact editor selection. An independent selection starts a new path. Source edits or closure disable links from the old snapshot. |
| Project-specific expertise profile | Provide an **Explainer Profile** form in the Primary Side Bar. Store choices locally for the developer and workspace. Save each change automatically. Programming languages, programming theory, domain knowledge, and project-specific technologies each support **novice**, **experienced**, and **expert** and initially use **experienced**. |
| Model request configuration | Use low reasoning effort, standard reasoning mode, low output verbosity, standard processing, an 8,192-token budget, and a 120-second timeout per request by default. Allow the developer to configure all six settings in the same form. Discovery and its coverage review share a snapshot. |
| Personalized explanations | Apply the four expertise levels independently to the relevant terminology, examples, and depth of every on-demand explanation. A saved change applies to the next selection, including related links and breadcrumbs. Editing the form itself incurs no model request. |
| Session caching | Cache discovery by document URI, language, source content, and request settings. Cache explanations by that snapshot, concept ID, range, and developer expertise. Share a pending request for repeated selections of the same occurrence. Keep caches bounded and in memory for the session. Occurrences need no identity or history across revisions. |

## Planned

| Feature | Required behavior |
| --- | --- |
| Concept map across files | Extend the file-level map to multiple files. Use shared concept IDs to collect occurrences and source evidence to support relations that cross file boundaries. |

## Design choices still open

- Separate expertise ratings for individual programming languages remain a proposal.
