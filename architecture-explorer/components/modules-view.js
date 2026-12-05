import { buildModuleFlowDiagram, renderInteractiveDiagram } from "./diagram-renderer.js";
import { escapeHtml, pillClass } from "./nav.js";

export function renderModulesView(container, modules, state) {
  const mod = modules.find((m) => m.id === state.moduleId) || modules[0];
  const byId = new Map(modules.map((m) => [m.id, m]));
  const modDiagram = buildModuleFlowDiagram(mod, modules);
  const selectedEdge =
    modDiagram.edges.find((e) => e.id === state.moduleEdgeId) || modDiagram.edges[0];
  const isFullscreen = Boolean(state.moduleFullscreen);
  const showInspector = state.moduleInspectorOpen !== false;

  const inspectorHtml = selectedEdge
    ? `
      <span class="pill pill-amber" style="margin-bottom:8px;">Connection Details</span>
      <h2 class="card-title mono">${escapeHtml(selectedEdge.label)}</h2>
      <p class="card-subtitle" style="margin-bottom:12px;">
        <strong>${escapeHtml(modDiagram.nodes.find((n) => n.id === selectedEdge.from)?.title || "")}</strong>
        →
        <strong>${escapeHtml(modDiagram.nodes.find((n) => n.id === selectedEdge.to)?.title || "")}</strong>
      </p>
      <div class="kv-list">
        <div class="kv-item">
          <div class="kv-label">Payload Sent</div>
          <pre class="code-block">${escapeHtml(selectedEdge.payload)}</pre>
        </div>
        <div class="kv-item">
          <div class="kv-label">Result / Handoff</div>
          <pre class="code-block">${escapeHtml(selectedEdge.returns)}</pre>
        </div>
        <div class="kv-item">
          <div class="kv-label">Connected Modules (Jump)</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;">
            ${[...new Set([...mod.inboundCallers, ...mod.outboundCallees].map((c) => c.target))]
              .filter((id) => id !== mod.id)
              .map((id) => {
                const target = byId.get(id);
                return target
                  ? `<button class="btn btn-sm" data-select-module="${escapeHtml(target.id)}">${escapeHtml(target.code)}: ${escapeHtml(target.name.split(",")[0])}</button>`
                  : "";
              })
              .join("")}
          </div>
        </div>
      </div>
    `
    : "";

  const stageMarkup = `
    <section class="diagram-stage ${isFullscreen ? "fullscreen" : ""}">
      <div class="diagram-toolbar">
        <div>
          <strong style="font-size:13.5px;">${escapeHtml(mod.code)} Inbound &amp; Outbound Wiring Diagram</strong>
          <div style="font-size:12px;color:var(--text-secondary);">Click any arrow to inspect payload, or click a neighbor box to jump to that module.</div>
        </div>
        <div class="diagram-controls">
          <button class="btn btn-sm" id="toggle-module-inspector-btn">${showInspector ? "Hide Inspector" : "Show Inspector"}</button>
          <button class="btn btn-primary btn-sm" id="toggle-module-fullscreen-btn">
            ${isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen (F)"}
          </button>
        </div>
      </div>
      <div class="diagram-body">
        <div class="diagram-scroll" style="padding:14px;">
          ${renderInteractiveDiagram({
            diagram: modDiagram,
            selectedNodeId: null,
            selectedEdgeId: selectedEdge?.id || null,
            zoom: 1,
          })}
        </div>
        ${
          isFullscreen && showInspector
            ? `<aside class="diagram-drawer">${inspectorHtml}</aside>`
            : ""
        }
      </div>
    </section>
  `;

  container.innerHTML = `
    <section class="card" style="margin-bottom:18px;">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;">
        <div style="display:flex;align-items:center;gap:10px;">
          <span class="pill ${pillClass(mod.color)}">${escapeHtml(mod.code)}</span>
          <h1 style="margin:0;font-size:20px;">${escapeHtml(mod.name)}</h1>
        </div>
        <span class="pill pill-indigo">${escapeHtml(mod.layer)}</span>
      </div>
      <p style="margin:0 0 12px;color:var(--text-secondary);max-width:86ch;">${escapeHtml(mod.summary)}</p>
      <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
        <span class="kv-label" style="margin:0 6px 0 0;">Prisma Models:</span>
        ${mod.tables.map((t) => `<span class="code-chip">${escapeHtml(t)}</span>`).join("")}
      </div>
    </section>

    ${
      isFullscreen || !showInspector
        ? `<div style="margin-bottom:18px;">${stageMarkup}</div>`
        : `
          <div class="split-layout" style="margin-bottom:18px;">
            ${stageMarkup}
            <aside class="card inspector-sticky">${inspectorHtml}</aside>
          </div>
        `
    }

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Key Functions &amp; Entrypoints</h2>
            <p class="card-subtitle">Core functions implementing ${escapeHtml(mod.code)}.</p>
          </div>
        </div>
        <div class="kv-list">
          ${mod.keyFunctions
            .map(
              (fn) => `
            <div class="kv-item">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;">
                <span class="mono" style="font-size:12.5px;font-weight:700;color:var(--accent-blue);">${escapeHtml(fn.name)}</span>
                <span class="code-chip">${escapeHtml(fn.file)}</span>
              </div>
              <p style="margin:5px 0 0;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(fn.role)}</p>
            </div>
          `,
            )
            .join("")}
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Source Files &amp; Design Invariants</h2>
            <p class="card-subtitle">Files and safety/consistency guarantees in code.</p>
          </div>
        </div>

        <div class="kv-label" style="margin-bottom:6px;">Files in AssistDesk-AI</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px;">
          ${mod.files.map((f) => `<span class="code-chip">${escapeHtml(f)}</span>`).join("")}
        </div>

        <div class="kv-label" style="margin-bottom:6px;">Enforced Invariants</div>
        <ul style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:8px;color:var(--text-secondary);font-size:12.5px;">
          ${mod.invariants.map((inv) => `<li>${escapeHtml(inv)}</li>`).join("")}
        </ul>
      </section>
    </div>
  `;
}
