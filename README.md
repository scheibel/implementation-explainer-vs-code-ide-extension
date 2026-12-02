# Implementation Explainer

Implementation Explainer discovers concepts in opened source files with GPT-6.1 Terra and verifies their locations locally. Selecting a concept requests a full explanation of that occurrence in the **Secondary Side Bar**. [Upstream template](https://github.com/scheibel/vs-code-ide-extension-test)

## Run locally

1. Open this folder in desktop VS Code 1.106 or later and run **npm ci** with Node.js 20.3 or later to install ast-grep for your platform.
2. Put the paid OpenAI API key on one line in **OpenAPI-token.secret** in the analyzed workspace folder or the extension folder. A workspace key takes precedence. The file is excluded from Git and extension packages.
3. Select **Run Implementation Explainer** in **Run and Debug** and press **F5**.
4. Open a source file. The status bar shows discovery progress, then the number of distinct concepts. Click the count to open the file map beside the source.
5. Click a map node to jump to its first occurrence and open the explanation in the **Secondary Side Bar**. Relationship arrows indicate direction. Dashed links can cross other links. The **Relationships** list names each connection and links to the line that demonstrates it.
6. Left-click the **comment bubble in the editor gutter** to expand the concepts on that line. Select a concept name to open its explanation in the Secondary Side Bar. Each name includes its source range so you can distinguish repeated occurrences. Click the bubble again to collapse the list. Keyboard users can run **Choose Concept on This Line…** or **Explain Concept at Cursor** from the Command Palette.

7. In the **Secondary Side Bar**, read the walkthrough beside its source snippet. A worked example can include a value table or a flow diagram. Follow a linked concept name to explore its occurrence in the file. Select an earlier name in the breadcrumb trail to return to its explanation and exact source selection.

The gutter uses read-only VS Code comment threads. They also appear in the **Comments** view and follow the editor’s comment visibility setting. Source-text hover stays available for ordinary language information.

Discovery requests concept names, categories, AST matchers, and evidence across language constructs, computing principles, and domain knowledge. It publishes the first verified locations immediately and may request one coverage review for gaps or syntax-only findings. The gutter and map read the report locally. Selecting a concept requests an explanation, a worked example, and relevant connections for that occurrence. Related explanations load when you follow their links. The explanation stays open as you navigate and offers **Cancel Explanation** during generation.

## Explainer Profile

Open **Explainer Profile** from the Activity Bar in the Primary Side Bar. Expand a field and choose a value. Each selection saves automatically in VS Code’s local storage for this workspace. The numeric fields also offer **Enter a value…** for a custom limit.

Under **Developer expertise**, choose **Novice**, **Experienced**, or **Expert** independently for programming languages, programming theory, domain knowledge, and project-specific technologies. All four start at **Experienced**. For example, an experienced programmer learning the project's domain can request an expert treatment of language details and a novice introduction to domain terms. The next explanation uses these levels, including explanations opened through related links or breadcrumbs.

The **Model requests** section starts with the following defaults.

| Control | Default |
| --- | --- |
| Reasoning effort | Low |
| Reasoning mode | Standard |
| Output verbosity | Low |
| Processing tier | Standard |
| Output token limit | 8,192 per request, including reasoning tokens |
| Timeout | 120 seconds per request |

Discovery and its optional coverage review share one snapshot of these settings. Explanations use the settings saved at selection time. Choose **Fast (premium)** to request paid fast processing. For large files that exhaust the output limit, raise the limit and reopen the file to run discovery again.

## Linter output

The linter consumes the discovery JSON in memory. Each report includes the schema version, document URI, document version, concepts, relations, and line coverage. Each directed relation records two concept IDs (`from` and `to`), a verb phrase in `label`, and a verified `evidence` path and range. Each concept carries an ID, display name, category, matcher, and current instances. Common concepts have fixed catalog IDs such as **lambda** and **event-listener**. Terra can also name concepts beyond the catalog, such as **concept.binary-search**. Instance paths are relative to the containing workspace folder. Standalone files use their basename and can be located by the report’s document URI. Range positions use zero-based lines and UTF-16 character offsets, with an exclusive end.

Coverage counts lines where a verified source quote or AST match starts. This keeps a function declaration from counting its entire body as explained. The line count skips blanks, standalone delimiters, and common comment forms. It is an estimate used to direct the review.

A linter can reuse the following matcher against any JavaScript file with ast-grep. The rule matches calls across changes to the receiver, event name, or callback.

```json
{
  "kind": "ast-grep",
  "language": "javascript",
  "rule": { "pattern": "$TARGET.addEventListener($$$ARGS)" }
}
```

Edits rerun verified AST matchers locally. Findings and relationships based on quoted evidence expire when the buffer changes. The gutter and any open map update to the rematched locations. Concept findings stay out of the Problems panel. Within a VS Code session, reopening identical content can reuse discovery. Repeated selections of the same occurrence share a pending request or reuse its completed explanation. The bounded in-memory caches distinguish files, languages, and source contents. Editing the surrounding code also changes the explanation cache key.

## Development

Run **npm test** to exercise file-open behavior, structured API responses, AST matching, and source ranges with a synthetic API key.
