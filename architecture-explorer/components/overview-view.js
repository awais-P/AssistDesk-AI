import { DIAGRAMS } from "../data/diagrams.js";
import {
  BOOT_SEQUENCE,
  COMMUNICATION_MATRIX,
  PRISMA_DOMAINS,
  PROJECT_STATS,
  SYSTEM_LAYERS,
} from "../data/overview.js";
import { renderInteractiveDiagram } from "./diagram-renderer.js";
import { escapeHtml, pillClass } from "./nav.js";

export function renderOverviewView(container, modules, state) {
  const systemMap = DIAGRAMS[0];
  const isFullscreen = Boolean(state?.overviewFullscreen);
  const showAllLabels = Boolean(state?.showAllLabels);

  container.innerHTML = `
    <section class="hero">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;">
        <span class="pill pill-blue">AssistDesk AI • Next.js 15 + LangGraph + Prisma + PostgreSQL</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-primary btn-sm" data-nav-doc="structure">Architecture Map &amp; Structure</button>
          <button class="btn btn-sm" data-nav-doc="basics">Programming Basics (CSRF, SSE, RAG)</button>
          <button class="btn btn-sm" data-nav-doc="framework">Framework &amp; Entry Points</button>
          <button class="btn btn-sm" data-quick-view="flows">Explore Start-to-End Runs</button>
        </div>
      </div>
      <h1>How AssistDesk AI Works End-to-End</h1>
      <p>
        Use the left sidebar to inspect any of the <strong>11 modules</strong>, step through <strong>7 start-to-end runtime flows</strong>,
        or inspect <strong>6 UML sequence &amp; swimlane architecture diagrams</strong>. Hover or click numbered badges to reveal labels, or open any diagram fullscreen.
      </p>
    </section>

    <section class="grid-4" style="margin-bottom:18px;">
      ${PROJECT_STATS.map(
        (stat) => `
        <div class="stat-card">
          <div class="stat-value">${escapeHtml(stat.value)}</div>
          <div class="stat-label"><strong>${escapeHtml(stat.label)}</strong></div>
          <div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">${escapeHtml(stat.detail)}</div>
        </div>
      `,
      ).join("")}
    </section>

    <section class="diagram-stage ${isFullscreen ? "fullscreen" : ""} ${showAllLabels ? "show-all-labels" : ""}" style="margin-bottom:18px;">
      <div class="diagram-toolbar">
        <div>
          <strong style="font-size:14px;">System Communication Architecture Map</strong>
          <div style="font-size:12px;color:var(--text-secondary);">Hover a numbered arrow to preview, or click any box/arrow to open it in the Payload Inspector.</div>
        </div>
        <div class="diagram-controls">
          <button class="btn btn-sm" id="toggle-labels-btn">${showAllLabels ? "Compact Badges" : "Show All Labels"}</button>
          <button class="btn btn-sm" data-quick-view="diagrams">Open Inspector →</button>
          <button class="btn btn-primary btn-sm" id="toggle-overview-fullscreen-btn">
            ${isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen"}
          </button>
        </div>
      </div>
      <div class="diagram-body">
        <div class="diagram-scroll">
          ${renderInteractiveDiagram({
            diagram: systemMap,
            selectedNodeId: state?.overviewSelectedNode || null,
            selectedEdgeId: null,
            zoom: 1,
          })}
        </div>
      </div>
    </section>

    <section class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div>
          <h2 class="card-title">System Architecture Layers</h2>
          <p class="card-subtitle">Click any component pill to open its owning module.</p>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;">
        ${SYSTEM_LAYERS.map(
          (layer) => `
          <div style="background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-md);padding:12px 14px;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
              <strong>${escapeHtml(layer.name)}</strong>
              <span class="pill ${pillClass(layer.color)}">${layer.items.length} components</span>
            </div>
            <p style="margin:0 0 10px;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(layer.description)}</p>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              ${layer.items
                .map(
                  (item) => `
                <button class="module-chip-btn" data-jump-module="${escapeHtml(item.moduleId)}">
                  <span class="mono" style="font-size:12px;">${escapeHtml(item.label)}</span>
                </button>
              `,
                )
                .join("")}
            </div>
          </div>
        `,
        ).join("")}
      </div>
    </section>

    <section class="grid-2" style="margin-bottom:18px;">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Server Boot &amp; Background Loops</h2>
            <p class="card-subtitle">Executed once by <span class="code-chip">instrumentation.ts</span> on Node startup.</p>
          </div>
        </div>
        <div class="kv-list">
          ${BOOT_SEQUENCE.map(
            (b) => `
            <div class="kv-item">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <span class="mono" style="font-size:12.5px;font-weight:700;color:var(--accent-blue);">${b.step}. ${escapeHtml(b.fn)}</span>
                <span class="code-chip">${escapeHtml(b.file)}</span>
              </div>
              <p style="margin:4px 0 0;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(b.detail)}</p>
            </div>
          `,
          ).join("")}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">PostgreSQL + Prisma Domain Map (45 Models)</h2>
            <p class="card-subtitle">Data ownership across <span class="code-chip">prisma/schema.prisma</span>.</p>
          </div>
        </div>
        <div class="kv-list">
          ${PRISMA_DOMAINS.map(
            (d) => `
            <div class="kv-item">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                <strong style="font-size:12.5px;">${escapeHtml(d.domain)}</strong>
                <span class="pill ${pillClass(d.color)}">${d.models.length} models</span>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${d.models.map((m) => `<span class="code-chip">${escapeHtml(m)}</span>`).join("")}
              </div>
            </div>
          `,
          ).join("")}
        </div>
      </div>
    </section>

    <section class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div>
          <h2 class="card-title">Cross-Module Communication Matrix</h2>
          <p class="card-subtitle">Exact entry routes, downstream calls, payloads sent, and target modules.</p>
        </div>
      </div>
      <div class="matrix-table-wrap">
        <table class="matrix-table">
          <thead>
            <tr>
              <th>Caller / Surface</th>
              <th>Entry Function / Route</th>
              <th>Downstream Functions Called</th>
              <th>Payload Sent</th>
              <th>Module Path</th>
            </tr>
          </thead>
          <tbody>
            ${COMMUNICATION_MATRIX.map(
              (row) => `
              <tr>
                <td><strong>${escapeHtml(row.caller)}</strong></td>
                <td><span class="code-chip">${escapeHtml(row.entry)}</span></td>
                <td>${row.calls.map((c) => `<span class="code-chip" style="margin:2px;">${escapeHtml(c)}</span>`).join(" ")}</td>
                <td style="color:var(--text-secondary);">${escapeHtml(row.sends)}</td>
                <td><span class="pill pill-indigo">${escapeHtml(row.target)}</span></td>
              </tr>
            `,
            ).join("")}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">All Modules (${modules.length})</h2>
          <p class="card-subtitle">Also accessible directly from the left sidebar.</p>
        </div>
      </div>
      <div class="grid-3">
        ${modules
          .map(
            (mod) => `
          <button class="module-chip-btn" style="padding:14px;" data-jump-module="${escapeHtml(mod.id)}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
              <span class="pill ${pillClass(mod.color)}">${escapeHtml(mod.code)}</span>
              <span style="font-size:11px;color:var(--text-muted);">${escapeHtml(mod.layer)}</span>
            </div>
            <div style="font-weight:700;font-size:13.5px;margin-bottom:4px;">${escapeHtml(mod.name)}</div>
            <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(mod.summary.slice(0, 112))}...</div>
          </button>
        `,
          )
          .join("")}
      </div>
    </section>
  `;
}
