import { FLOWS } from "../data/flows.js";
import { escapeHtml } from "./nav.js";

export function renderFlowsView(container, state) {
  const flow = FLOWS.find((f) => f.id === state.flowId) || FLOWS[0];
  const stepIndex = Math.min(Math.max(0, state.flowStepIndex), flow.steps.length - 1);
  const step = flow.steps[stepIndex];
  const progressPct = Math.round(((stepIndex + 1) / flow.steps.length) * 100);

  container.innerHTML = `
    <section class="card" style="margin-bottom:18px;">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
        <div>
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
            <span class="pill pill-indigo">${escapeHtml(flow.badge)}</span>
            <span class="pill pill-emerald">Step ${stepIndex + 1} of ${flow.steps.length}</span>
          </div>
          <h1 style="margin:0;font-size:19px;">${escapeHtml(flow.title)}</h1>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="btn btn-sm" id="flow-prev-btn" ${stepIndex === 0 ? "disabled" : ""}>← Prev</button>
          <button class="btn btn-primary btn-sm" id="flow-play-btn">${state.flowPlaying ? "Pause Auto-Run" : "Auto-Play Run"}</button>
          <button class="btn btn-sm" id="flow-next-btn" ${stepIndex === flow.steps.length - 1 ? "disabled" : ""}>Next →</button>
        </div>
      </div>

      <div class="progress-track" aria-hidden="true">
        <div class="progress-fill" style="width:${progressPct}%;"></div>
      </div>

      <div class="grid-2" style="margin-top:14px;">
        <div class="comm-edge-card">
          <div class="kv-label">Run Trigger</div>
          <div>${escapeHtml(flow.trigger)}</div>
        </div>
        <div class="comm-edge-card">
          <div class="kv-label">End Outcome</div>
          <div>${escapeHtml(flow.outcome)}</div>
        </div>
      </div>
    </section>

    <div class="split-layout">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Execution Timeline</h2>
            <p class="card-subtitle">Click any step (or use ← / → arrow keys) to trace the call stack.</p>
          </div>
        </div>
        <div class="stepper-list">
          ${flow.steps
            .map(
              (s, idx) => `
            <button class="step-row ${idx === stepIndex ? "active" : idx < stepIndex ? "visited" : ""}" data-select-step="${idx}">
              <span class="step-index">${idx + 1}</span>
              <div>
                <div style="font-weight:700;font-size:13px;">${escapeHtml(s.title)}</div>
                <div class="mono" style="font-size:11.5px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(s.fn)}</div>
              </div>
              <span class="code-chip">${escapeHtml(s.actor.split("/").pop())}</span>
            </button>
          `,
            )
            .join("")}
        </div>
      </section>

      <aside class="card inspector-sticky">
        <div class="card-header">
          <div>
            <span class="pill pill-blue" style="margin-bottom:6px;">Active Frame • Step ${stepIndex + 1}</span>
            <h2 class="card-title">${escapeHtml(step.title)}</h2>
            <p class="card-subtitle mono">${escapeHtml(step.actor)}</p>
          </div>
        </div>

        <div class="kv-list">
          <div class="kv-item">
            <div class="kv-label">Function / Call Chain</div>
            <pre class="code-block">${escapeHtml(step.fn)}</pre>
          </div>

          <div class="kv-item">
            <div class="kv-label">Payload Received</div>
            <pre class="code-block">${escapeHtml(step.receives)}</pre>
          </div>

          <div class="kv-item">
            <div class="kv-label">Data Sent / Returned</div>
            <pre class="code-block">${escapeHtml(step.sends)}</pre>
          </div>

          <div class="kv-item">
            <div class="kv-label">Database &amp; Side Effects</div>
            <div style="font-size:12.5px;color:var(--text-secondary);white-space:pre-line;">${escapeHtml(step.db)}</div>
          </div>

          <div class="kv-item">
            <div class="kv-label">Why It Works This Way</div>
            <div style="font-size:12.5px;color:var(--text-primary);">${escapeHtml(step.notes)}</div>
          </div>
        </div>
      </aside>
    </div>
  `;
}
