import { DIAGRAMS } from "../data/diagrams.js";
import { renderInteractiveDiagram } from "./diagram-renderer.js";
import { escapeHtml, pillClass } from "./nav.js";

export function buildInspectorContent({ diagram, selectedNodeId, selectedEdgeId }) {
  const isSeq = diagram.kind === "sequence";
  const actorsOrNodes = isSeq ? diagram.actors : diagram.nodes;
  const edgesOrMessages = isSeq ? diagram.messages : diagram.edges;

  const nodeMap = new Map(actorsOrNodes.map((n) => [n.id, n]));
  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) : null;
  const selectedEdge = selectedEdgeId
    ? edgesOrMessages.find((e) => e.id === selectedEdgeId)
    : edgesOrMessages[0];

  if (selectedNode) {
    const incoming = edgesOrMessages.filter((e) => e.to === selectedNode.id);
    const outgoing = edgesOrMessages.filter((e) => e.from === selectedNode.id);
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
        <span class="pill ${pillClass(selectedNode.color)}">${isSeq ? "Participant Selected" : "Node Isolated"}</span>
        ${!isSeq ? `<button class="btn btn-sm" id="clear-node-focus-btn">Show All Edges</button>` : ""}
      </div>
      <h2 class="card-title">${escapeHtml(selectedNode.title)}</h2>
      <p class="card-subtitle mono" style="margin-bottom:10px;">${escapeHtml(selectedNode.file)}</p>
      <p style="margin:0 0 12px;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(selectedNode.sub)}</p>

      <div class="kv-list">
        <div class="kv-item">
          <div class="kv-label">Receives (${incoming.length})</div>
          ${
            incoming.length === 0
              ? `<div style="font-size:12px;color:var(--text-muted);">Entry participant in this diagram.</div>`
              : incoming
                  .map(
                    (e) => `
              <button class="comm-edge-card" style="width:100%;text-align:left;margin-top:6px;" data-inspect-edge="${escapeHtml(e.id)}">
                <div style="display:flex;justify-content:space-between;gap:6px;">
                  <strong>${escapeHtml(nodeMap.get(e.from)?.title || e.from)}</strong>
                  <span class="mono" style="font-size:11px;color:var(--accent-blue);">${escapeHtml(e.label)}</span>
                </div>
                <div style="color:var(--text-secondary);margin-top:2px;">${escapeHtml(e.payload)}</div>
              </button>
            `,
                  )
                  .join("")
          }
        </div>
        <div class="kv-item">
          <div class="kv-label">Sends (${outgoing.length})</div>
          ${
            outgoing.length === 0
              ? `<div style="font-size:12px;color:var(--text-muted);">Terminal target in this diagram.</div>`
              : outgoing
                  .map(
                    (e) => `
              <button class="comm-edge-card" style="width:100%;text-align:left;margin-top:6px;" data-inspect-edge="${escapeHtml(e.id)}">
                <div style="display:flex;justify-content:space-between;gap:6px;">
                  <strong>${escapeHtml(nodeMap.get(e.to)?.title || e.to)}</strong>
                  <span class="mono" style="font-size:11px;color:var(--accent-emerald);">${escapeHtml(e.label)}</span>
                </div>
                <div style="color:var(--text-secondary);margin-top:2px;">${escapeHtml(e.payload)}</div>
              </button>
            `,
                  )
                  .join("")
          }
        </div>
      </div>
    `;
  }

  if (selectedEdge) {
    const from = nodeMap.get(selectedEdge.from);
    const to = nodeMap.get(selectedEdge.to);
    const stepNum = edgesOrMessages.findIndex((e) => e.id === selectedEdge.id) + 1;
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
        <span class="pill pill-amber">${isSeq ? `Step #${stepNum}` : `Path #${stepNum}`}</span>
        <span class="pill ${isSeq ? "pill-indigo" : "pill-blue"}">${isSeq ? "UML Sequence" : "Swimlane Flow"}</span>
      </div>
      <h2 class="card-title mono">${escapeHtml(selectedEdge.label)}</h2>
      <p class="card-subtitle" style="margin-bottom:12px;">
        <strong>${escapeHtml(from?.title || selectedEdge.from)}</strong> → <strong>${escapeHtml(to?.title || selectedEdge.to)}</strong>
      </p>
      <div class="kv-list">
        <div class="kv-item">
          <div class="kv-label">Caller File</div>
          <span class="code-chip">${escapeHtml(from?.file || "")}</span>
        </div>
        <div class="kv-item">
          <div class="kv-label">Target File</div>
          <span class="code-chip">${escapeHtml(to?.file || "")}</span>
        </div>
        <div class="kv-item">
          <div class="kv-label">What Is Sent (Payload / Args)</div>
          <pre class="code-block">${escapeHtml(selectedEdge.payload)}</pre>
        </div>
        <div class="kv-item">
          <div class="kv-label">What Comes Back / Side Effect</div>
          <pre class="code-block">${escapeHtml(selectedEdge.returns)}</pre>
        </div>
      </div>
    `;
  }

  return "";
}

export function renderDiagramsView(container, state) {
  const diagram = DIAGRAMS.find((d) => d.id === state.diagramId) || DIAGRAMS[0];
  const isSeq = diagram.kind === "sequence";
  const isDense = !isSeq && diagram.edges.length > 10;
  const edgesOrMessages = isSeq ? diagram.messages : diagram.edges;
  const selectedEdge = state.selectedEdgeId
    ? edgesOrMessages.find((e) => e.id === state.selectedEdgeId)
    : edgesOrMessages[0];

  const isFullscreen = Boolean(state.diagramFullscreen);
  const showInspector = state.diagramInspectorOpen !== false;
  const showAllLabels = Boolean(state.showAllLabels);

  const inspectorHtml = buildInspectorContent({
    diagram,
    selectedNodeId: state.selectedNodeId,
    selectedEdgeId: selectedEdge?.id || null,
  });

  const stageMarkup = `
    <section class="diagram-stage ${isFullscreen ? "fullscreen" : ""} ${showAllLabels ? "show-all-labels" : ""}">
      <div class="diagram-toolbar">
        <div>
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="pill ${isSeq ? "pill-indigo" : "pill-blue"}">${isSeq ? "UML Sequence Diagram" : "Swimlane Architecture"}</span>
            <strong style="font-size:14px;">${escapeHtml(diagram.title)}</strong>
          </div>
          <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">${escapeHtml(diagram.subtitle)}</div>
        </div>
        <div class="diagram-controls">
          ${
            isDense
              ? `<button class="btn btn-sm" id="toggle-labels-btn" title="Toggle compact numbered badges vs all labels">${showAllLabels ? "Compact Badges" : "Show All Labels"}</button>`
              : ""
          }
          <button class="btn btn-sm" id="zoom-out-btn" title="Zoom out">−</button>
          <button class="btn btn-sm" id="zoom-reset-btn" title="Reset zoom">${Math.round((state.diagramZoom || 1) * 100)}%</button>
          <button class="btn btn-sm" id="zoom-in-btn" title="Zoom in">+</button>
          <button class="btn btn-sm" id="toggle-inspector-btn">${showInspector ? "Hide Inspector" : "Show Inspector"}</button>
          <button class="btn btn-primary btn-sm" id="toggle-fullscreen-btn" title="Shortcut: F / Esc">
            ${isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen (F)"}
          </button>
        </div>
      </div>
      <div class="diagram-body">
        <div class="diagram-scroll">
          ${renderInteractiveDiagram({
            diagram,
            selectedNodeId: state.selectedNodeId,
            selectedEdgeId: selectedEdge?.id || null,
            zoom: state.diagramZoom || 1,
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

  if (isFullscreen || !showInspector) {
    container.innerHTML = stageMarkup;
    return;
  }

  container.innerHTML = `
    <div class="split-layout">
      ${stageMarkup}
      <aside class="card inspector-sticky">
        ${inspectorHtml}
      </aside>
    </div>
  `;
}
