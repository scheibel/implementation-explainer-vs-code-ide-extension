# Implementation Explainer

A VS Code extension starter with a tree view in the primary side bar’s Explorer and sample diagnostics for the active text editor. It runs directly from JavaScript. [Upstream template](https://github.com/scheibel/vs-code-ide-extension-test)

## Run locally

1. Open this folder in desktop VS Code 1.106 or later.
2. Select **Run Implementation Explainer** in **Run and Debug** and press **F5**.
3. In the Extension Development Host, open **Explorer** and expand **Implementation Explainer** to see the hint **Hover over a highlighted word**.
4. Create a text file and type `Hello, world!`. Hover over either word or open the **Problems** panel to see its informational diagnostic. Edit the text or switch files to see the findings follow the active editor.

## Development

The [extension entry point](src/extension.js) registers the Explorer tree declared in [package.json](package.json). To replace the sample word rule with implementation-specific findings, edit [src/wordDiagnostics.js](src/wordDiagnostics.js) and restart the debug session.
