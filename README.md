# Implementation Explainer

Implementation Explainer discovers concepts in opened source files with GPT-6.1 Terra and verifies their locations locally. Selecting a concept requests a full explanation of that occurrence in the **Secondary Side Bar**. [Upstream template](https://github.com/scheibel/vs-code-ide-extension-test)

## Run locally

1. Open this folder in desktop VS Code 1.106 or later and run **npm ci** with Node.js 20.3 or later to install ast-grep for your platform.
2. Put the paid OpenAI API key on one line in **OpenAPI-token.secret** in the analyzed workspace folder or the extension folder. A workspace key takes precedence. The file is excluded from Git and extension packages.
3. Select **Run Implementation Explainer** in **Run and Debug** and press **F5**.
4. Open a source file. The status bar shows discovery progress, then the number of distinct concepts. Click the count or run **Implementation Explainer: Open File Concept Map** to focus **Concepts** in the **Secondary Side Bar**. The map follows the active source file.
5. The map groups concepts under **Programming languages**, **Programming theory**, **Domain knowledge**, and **Project-specific technologies**. Expand or collapse an area, or select a concept to jump to its first occurrence and open its explanation. Concepts appear in source order within each area. **Unassigned** holds concepts whose report has no recognized area.
   Choose **Relationships** to see a treemap of the file. Each labeled rectangle contains the concepts for one expertise area. Every concept has a visible card, including concepts with no relationships. Select a card to open its explanation at the first source occurrence.

   The map packs cards in source order within each area. It then routes the labeled arrows through the gaps between cards. Changing only the relationships keeps the cards in place. Dashed arrows mark routes that meet or cross another route.

   The graph fits the available width and height as you resize or maximize the Secondary Side Bar. Scroll over the graph to zoom at the pointer and drag to pan. With the diagram focused, use **+** and **−** to zoom, the arrow keys to pan, and **Home** to show the whole graph. The toolbar also offers zoom and **Reset view**. Expand **Relationships** below the figure to see the full phrases and jump to their evidence lines.
6. Left-click the **comment bubble in the editor gutter** to expand the concepts on that line. Select a concept name to open its explanation in the Secondary Side Bar. Each name includes its source range so you can distinguish repeated occurrences. Click the bubble again to collapse the list. Keyboard users can run **Choose Concept on This Line…** or **Explain Concept at Cursor** from the Command Palette.

7. In the **Secondary Side Bar**, read the walkthrough beside its source snippet. A worked example can include a value table or a flow diagram. Follow a linked concept name to explore its occurrence in the file. Select an earlier name in the breadcrumb trail to return to its explanation and exact source selection.

The gutter uses read-only VS Code comment threads. They also appear in the **Comments** view and follow the editor’s comment visibility setting. Source-text hover stays available for ordinary language information.

The colored marker beside the clickable comment bubble shows how far a concept is above your current rating. Levels run from **Novice (1)** through **Experienced (2)** to **Expert (3)**.

| Concept level minus your level | Gutter marker |
| --- | --- |
| +2 | Red triangle |
| +1 | Yellow diamond |
| 0 | Blue circle |
| Below 0 | No marker or comment bubble when all concepts on the line are below your level |

When concepts overlap, the largest gap sets the marker. Click the adjacent bubble to see each concept’s level and your corresponding rating. The file map and **Explain Concept at Cursor** give access to concepts below your level.

Discovery requests concept names, categories, AST matchers, and evidence across language constructs, computing principles, and domain knowledge. It publishes the first verified locations immediately and may request one coverage review for gaps or syntax-only findings. The gutter and map read the report locally. Selecting a concept requests an explanation, a worked example, and relevant connections for that occurrence. Related explanations load when you follow their links. The explanation stays open as you navigate and offers **Cancel Explanation** during generation.

## Explainer Profile

Open **Explainer Profile** from the Activity Bar in the Primary Side Bar. Expand a field and choose a value. Each selection saves automatically in VS Code’s local storage for this workspace. The numeric fields also offer **Enter a value…** for a custom limit.

Under **Developer expertise**, choose **Novice**, **Experienced**, or **Expert** independently for programming languages, programming theory, domain knowledge, and project-specific technologies. All four start at **Experienced**. For example, an experienced programmer learning the project's domain can request an expert treatment of language details and a novice introduction to domain terms. The next explanation uses these levels, including explanations opened through related links or breadcrumbs.

Choose **Scan languages and technologies** to search the current workspace folder, including files you haven’t opened. Under **Languages** and **Technologies**, set a level for each subject you want to personalize. For example, you can select **Expert** for JavaScript, **Novice** for SQL, and **Experienced** for Docker. **Use default** follows the current language or technology default.

The scan runs locally on demand. It recognizes general-purpose and domain-specific languages by file, using VS Code language associations, installed language extensions, and common DSL filenames and extensions. It finds technologies through build and tool files such as Dockerfiles and Maven POMs, and reads declared dependencies from npm, Python, Cargo, and Composer manifests. Embedded languages and libraries used only in source code can go undetected. Rescan after changing the project. If a subject disappears, its saved rating becomes active again when a later scan finds it.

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

Discovery assigns each concept a difficulty and an expertise area using the source alone. Saving an expertise change updates the gutter locally. The next explanation receives your profile and the rating for the selected concept’s primary area. A named language or technology rating takes precedence over that area’s default.

## Demo mode

Open **Explainer Profile → Demo mode settings** and enable **Implementation Explainer: Demo Mode** (`implementationExplainer.demoMode`). The boolean defaults to `false`.

To rehearse, open the demo file and select the occurrences you plan to explain. Repeat those selections for each expertise profile you plan to show. Discovery is shared across profiles. Open the file map during rehearsal to cache its layout. Enabling demo mode also saves completed results still in the current session’s caches.

On the next run, open the same workspace and file. Matching reports and explanations load from VS Code’s local workspace storage before credential lookup, so a rehearsed demo can run offline. Changed source, request settings, explanation context, or expertise can require a live request. Turning demo mode off resumes session-only caching and keeps the saved entries for a later demo.

## Linter output

The linter consumes the discovery JSON in memory. Each report includes the schema version, document URI, document version, concepts, relations, and line coverage. Each directed relation records two concept IDs (`from` and `to`), a verb phrase in `label`, and a verified `evidence` path and range. Each concept carries an ID, display name, category, matcher, and current instances. Common concepts have fixed catalog IDs such as **lambda** and **event-listener**. Terra can also name concepts beyond the catalog, such as **concept.binary-search**. Instance paths are relative to the containing workspace folder. Standalone files use their basename and can be located by the report’s document URI. Range positions use zero-based lines and UTF-16 character offsets, with an exclusive end.

Coverage counts lines where a verified source quote or AST match starts. This keeps a function declaration from counting its entire body as explained. The line count skips blanks, standalone delimiters, and common comment forms. It is an estimate used to direct the review.

Report schema version 2 adds `level` (1–3), `expertiseArea`, and `subject` to each concept. A subject can identify a language such as `sql` or a technology such as `npm:react`. General theory and domain concepts use a null subject. A missing difficulty assessment leaves the concept available in the map.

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
