# AssistDesk AI — Architecture Explorer

A standalone, modular, zero-dependency web application for understanding how every module in **AssistDesk AI** works, communicates, and executes from start to end.

## Run Locally

From the `architecture-explorer` folder (or the repository root):

```powershell
node architecture-explorer/server.mjs
```

Then open [http://127.0.0.1:4100](http://127.0.0.1:4100).

## Folder Structure

```text
architecture-explorer/
├── index.html                 # Application shell
├── server.mjs                 # Zero-dependency Node static server
├── package.json               # Standalone start script
├── styles/
│   ├── tokens.css             # Design tokens & dark/light themes
│   ├── layout.css             # App shell, sidebar, topbar, responsive layout
│   ├── components.css         # Cards, badges, run stepper, search, inspector
│   └── diagrams.css           # Interactive SVG diagrams & animated flow lines
├── data/
│   ├── overview.js            # Whole-system layers, boot lifecycle, DB map, module matrix
│   ├── modules.js             # Deep-dive specs for all 11+ AssistDesk modules
│   ├── flows.js               # 7 start-to-end runtime execution walkthroughs
│   └── diagrams.js            # 6 interactive function-to-function code diagrams
└── components/
    ├── diagram-renderer.js    # Interactive SVG flow & sequence diagram engine
    ├── nav.js                 # Sidebar navigation, global search, theme toggle
    ├── overview-view.js       # Project overview & module communication matrix
    ├── modules-view.js        # Per-module inspector (callers, callees, functions, DB)
    ├── flows-view.js          # Interactive start-to-end run simulator
    ├── diagrams-view.js       # Code-level function-call & payload diagrams
    └── main.js                # State store, routing, keyboard shortcuts
```
