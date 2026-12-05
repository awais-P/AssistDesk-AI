import {
  API_REFERENCE,
  BASICS_GLOSSARY,
  DB_AND_SECURITY,
  FRAMEWORK_GUIDE,
  MANUAL_TESTING_PLAN,
  OPS_GUIDE,
  PROJECT_STRUCTURE,
  READING_GUIDE,
} from "../data/handbook.js";
import { renderInteractiveDiagram } from "./diagram-renderer.js";
import { escapeHtml, pillClass } from "./nav.js";

function renderStructureMap(container, state) {
  const folder =
    PROJECT_STRUCTURE.folders.find((f) => f.id === state.selectedFolderId) ||
    PROJECT_STRUCTURE.folders[0];
  const isFullscreen = Boolean(state.structureFullscreen);

  container.innerHTML = `
    <section class="hero">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;">
        <span class="pill pill-blue">Repository Structure • 134 API Routes • 122 Libs • 73 Components • 45 Models</span>
        <button class="btn btn-sm" data-nav-doc="framework">Framework &amp; Entry Points →</button>
      </div>
      <h1>Architecture Map &amp; Project Structure</h1>
      <p>${escapeHtml(PROJECT_STRUCTURE.summary)}</p>
    </section>

    <section class="diagram-stage ${isFullscreen ? "fullscreen" : ""}" style="margin-bottom:18px;">
      <div class="diagram-toolbar">
        <div>
          <strong style="font-size:14px;">${escapeHtml(PROJECT_STRUCTURE.dependencyDiagram.title)}</strong>
          <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(PROJECT_STRUCTURE.dependencyDiagram.subtitle)}</div>
        </div>
        <div class="diagram-controls">
          <button class="btn btn-primary btn-sm" id="toggle-structure-fullscreen-btn">
            ${isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen (F)"}
          </button>
        </div>
      </div>
      <div class="diagram-body">
        <div class="diagram-scroll">
          ${renderInteractiveDiagram({
            diagram: PROJECT_STRUCTURE.dependencyDiagram,
            selectedNodeId: null,
            selectedEdgeId: null,
            zoom: 1,
          })}
        </div>
      </div>
    </section>

    <div class="split-layout" style="margin-bottom:18px;">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Folder &amp; Layer Directory (${PROJECT_STRUCTURE.folders.length} groups)</h2>
            <p class="card-subtitle">Click any folder to inspect what lives inside, who calls it, and what it depends on.</p>
          </div>
        </div>
        <div class="stepper-list">
          ${PROJECT_STRUCTURE.folders
            .map(
              (f) => `
            <button class="step-row ${f.id === folder.id ? "active" : ""}" data-select-folder="${escapeHtml(f.id)}">
              <span class="step-index">📁</span>
              <div>
                <div class="mono" style="font-weight:700;font-size:13px;">${escapeHtml(f.path)}</div>
                <div style="font-size:11.5px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(f.owner)}</div>
              </div>
              <span class="code-chip">${escapeHtml(f.count)}</span>
            </button>
          `,
            )
            .join("")}
        </div>
      </section>

      <aside class="card inspector-sticky">
        <span class="pill pill-blue" style="margin-bottom:8px;">${escapeHtml(folder.count)}</span>
        <h2 class="card-title mono">${escapeHtml(folder.path)}</h2>
        <p class="card-subtitle" style="margin-bottom:12px;">Owned by: <strong>${escapeHtml(folder.owner)}</strong></p>

        <div class="kv-list">
          <div class="kv-item">
            <div class="kv-label">Purpose</div>
            <div style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(folder.role)}</div>
          </div>
          <div class="kv-item">
            <div class="kv-label">Key Files</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${folder.keyFiles.map((kf) => `<span class="code-chip">${escapeHtml(kf)}</span>`).join("")}
            </div>
          </div>
          <div class="kv-item">
            <div class="kv-label">Used / Called By</div>
            <div style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(folder.usedBy)}</div>
          </div>
          <div class="kv-item">
            <div class="kv-label">Depends On</div>
            <div style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(folder.dependsOn)}</div>
          </div>
        </div>
      </aside>
    </div>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Architectural Boundaries &amp; Dependency Rules</h2>
          <p class="card-subtitle">Structural rules that keep AssistDesk modular and safe across Edge, Node, and Browser.</p>
        </div>
      </div>
      <div class="grid-2">
        ${PROJECT_STRUCTURE.boundaries
          .map(
            (b) => `
          <div style="background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-md);padding:12px 14px;">
            <strong style="font-size:13px;">${escapeHtml(b.rule)}</strong>
            <p style="margin:4px 0 0;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(b.detail)}</p>
          </div>
        `,
          )
          .join("")}
      </div>
    </section>
  `;
}

function renderBasicsGlossary(container, state) {
  const filter = (state.basicsFilter || "").trim().toLowerCase();
  const activeCat = state.basicsCategory || "all";
  const totalCount = BASICS_GLOSSARY.categories.reduce((sum, c) => sum + c.items.length, 0);

  const categories = BASICS_GLOSSARY.categories
    .filter((cat) => activeCat === "all" || cat.id === activeCat)
    .map((cat) => ({
      ...cat,
      items: filter
        ? cat.items.filter(
            (it) =>
              it.term.toLowerCase().includes(filter) ||
              it.short.toLowerCase().includes(filter) ||
              it.howItWorks.toLowerCase().includes(filter) ||
              it.whereInProject.toLowerCase().includes(filter),
          )
        : cat.items,
    }))
    .filter((cat) => cat.items.length > 0);

  container.innerHTML = `
    <section class="hero">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;">
        <span class="pill pill-blue">Programming &amp; System Concepts 101 • ${totalCount} Topics</span>
        <button class="btn btn-sm" data-nav-doc="framework">Framework &amp; Entry Points →</button>
      </div>
      <h1>Programming, Security &amp; AI Basics Explained</h1>
      <p>${escapeHtml(BASICS_GLOSSARY.intro)}</p>

      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:14px;align-items:center;">
        <button class="btn btn-sm ${activeCat === "all" ? "btn-primary" : ""}" data-basics-cat="all">All (${totalCount})</button>
        ${BASICS_GLOSSARY.categories
          .map(
            (cat) => `
          <button class="btn btn-sm ${activeCat === cat.id ? "btn-primary" : ""}" data-basics-cat="${escapeHtml(cat.id)}">
            ${escapeHtml(cat.name)} (${cat.items.length})
          </button>
        `,
          )
          .join("")}
      </div>

      <input
        id="basics-filter-input"
        class="search-input"
        style="margin-top:12px;max-width:520px;"
        type="search"
        placeholder="Filter concepts (e.g. CSRF, SSRF, HMAC, SSE, WebSocket, Prisma, RAG)..."
        value="${escapeHtml(state.basicsFilter || "")}"
      />
    </section>

    <div style="display:flex;flex-direction:column;gap:18px;">
      ${
        categories.length === 0
          ? `<div class="card" style="color:var(--text-muted);">No concepts match "${escapeHtml(state.basicsFilter)}".</div>`
          : categories
              .map(
                (cat) => `
          <section class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">${escapeHtml(cat.name)}</h2>
                <p class="card-subtitle">${cat.items.length} concepts</p>
              </div>
            </div>
            <div class="grid-2">
              ${cat.items
                .map(
                  (item) => `
                <article style="background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-md);padding:14px 16px;display:flex;flex-direction:column;gap:8px;">
                  <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;">
                    <strong style="font-size:13.5px;color:var(--text-primary);">${escapeHtml(item.term)}</strong>
                  </div>
                  <div style="font-size:12.5px;font-weight:600;color:var(--text-secondary);">${escapeHtml(item.short)}</div>
                  <p style="margin:0;font-size:12.5px;color:var(--text-secondary);line-height:1.55;">${escapeHtml(item.howItWorks)}</p>
                  <div style="margin-top:auto;padding-top:6px;border-top:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;gap:8px;">
                    <span class="kv-label" style="margin:0;">Used in:</span>
                    <span class="code-chip">${escapeHtml(item.whereInProject)}</span>
                  </div>
                </article>
              `,
                )
                .join("")}
            </div>
          </section>
        `,
              )
              .join("")
      }
    </div>
  `;
}

function renderFrameworkGuide(container) {
  container.innerHTML = `
    <section class="hero">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;">
        <span class="pill pill-blue">Next.js 15 App Router • React 19 • Prisma 7 • Node.js</span>
        <button class="btn btn-sm" data-nav-doc="guide">Next: How to Read Code →</button>
      </div>
      <h1>How the Framework Works &amp; Entry Points</h1>
      <p>${escapeHtml(FRAMEWORK_GUIDE.summary)}</p>
    </section>

    <section class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div>
          <h2 class="card-title">All 5 Entry Points of AssistDesk AI</h2>
          <p class="card-subtitle">Where execution begins depending on whether traffic comes from boot, browser, iframe widget, or webhook.</p>
        </div>
      </div>
      <div class="kv-list">
        ${FRAMEWORK_GUIDE.entryPoints
          .map(
            (ep) => `
          <div class="kv-item">
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="pill ${pillClass(ep.color)}">${escapeHtml(ep.surface)}</span>
                <span class="code-chip">${escapeHtml(ep.entryFile)}</span>
              </div>
              <span style="font-size:12px;color:var(--text-muted);">${escapeHtml(ep.trigger)}</span>
            </div>
            <pre class="code-block" style="margin-top:6px;">${escapeHtml(ep.flow)}</pre>
          </div>
        `,
          )
          .join("")}
      </div>
    </section>

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Boot &amp; Request Lifecycle (5 Stages)</h2>
            <p class="card-subtitle">Order of execution from server start to response flush.</p>
          </div>
        </div>
        <div class="kv-list">
          ${FRAMEWORK_GUIDE.bootAndRequestPipeline
            .map(
              (st) => `
            <div class="kv-item">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;">
                <strong style="font-size:13px;color:var(--accent-blue);">${escapeHtml(st.stage)}</strong>
                <span class="code-chip">${escapeHtml(st.file)}</span>
              </div>
              <div class="mono" style="font-size:11.5px;color:var(--accent-emerald);margin-top:3px;">${escapeHtml(st.exportName)} • ${escapeHtml(st.when)}</div>
              <p style="margin:4px 0 0;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(st.whatItDoes)}</p>
            </div>
          `,
            )
            .join("")}
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Next.js 15 &amp; Prisma Mechanics</h2>
            <p class="card-subtitle">Framework conventions used throughout AssistDesk AI.</p>
          </div>
        </div>
        <div class="kv-list">
          ${FRAMEWORK_GUIDE.nextjsMechanics
            .map(
              (m) => `
            <div class="kv-item">
              <strong style="font-size:13px;">${escapeHtml(m.title)}</strong>
              <p style="margin:4px 0 0;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(m.detail)}</p>
            </div>
          `,
            )
            .join("")}
        </div>
      </section>
    </div>
  `;
}

function renderReadingGuide(container, state) {
  const doneSet = new Set(state.checkedGuideSteps || []);
  const completedCount = READING_GUIDE.steps.filter((s) => doneSet.has(s.id)).length;
  const pct = Math.round((completedCount / READING_GUIDE.steps.length) * 100);

  container.innerHTML = `
    <section class="hero">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;">
        <span class="pill pill-emerald">Recommended Reading Order • ${completedCount}/${READING_GUIDE.steps.length} Complete</span>
        <button class="btn btn-sm" data-quick-view="overview">Back to Overview</button>
      </div>
      <h1>The Easiest Way to Understand AssistDesk AI Code</h1>
      <p>${escapeHtml(READING_GUIDE.intro)}</p>
      <div class="progress-track" style="margin-top:14px;">
        <div class="progress-fill" style="width:${pct}%;"></div>
      </div>
    </section>

    <div style="display:flex;flex-direction:column;gap:16px;">
      ${READING_GUIDE.steps
        .map((step) => {
          const isDone = doneSet.has(step.id);
          return `
          <section class="card" style="${isDone ? "border-color:var(--border-strong);" : ""}">
            <div class="card-header">
              <div style="display:flex;align-items:flex-start;gap:12px;">
                <button
                  class="step-index"
                  data-toggle-guide-step="${escapeHtml(step.id)}"
                  title="Mark step complete"
                  style="${isDone ? "background:var(--text-primary);border-color:var(--text-primary);color:var(--bg-canvas);" : ""}"
                >
                  ${isDone ? "✓" : step.number}
                </button>
                <div>
                  <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
                    <h2 class="card-title">${escapeHtml(step.title)}</h2>
                    <span class="pill pill-blue">${escapeHtml(step.duration)}</span>
                  </div>
                  <p class="card-subtitle">${escapeHtml(step.why)}</p>
                </div>
              </div>
              <button class="btn btn-primary btn-sm" data-guide-jump="${escapeHtml(step.id)}">
                ${escapeHtml(step.jump.label)} →
              </button>
            </div>

            <div class="grid-2">
              <div>
                <div class="kv-label">Files to Open in Order</div>
                <div style="display:flex;flex-wrap:wrap;gap:6px;">
                  ${step.files.map((f) => `<span class="code-chip">${escapeHtml(f)}</span>`).join("")}
                </div>
              </div>
              <div>
                <div class="kv-label">What to Look For</div>
                <ul style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;color:var(--text-secondary);font-size:12.5px;">
                  ${step.takeaways.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}
                </ul>
              </div>
            </div>
          </section>
        `;
        })
        .join("")}
    </div>
  `;
}

function renderApiReference(container, state) {
  const filter = (state.apiFilter || "").trim().toLowerCase();
  const expandedSet = new Set(state.expandedApiExamples || []);
  const expandAll = Boolean(state.expandAllApiExamples);

  const zones = API_REFERENCE.zones
    .map((zone) => ({
      ...zone,
      endpoints: filter
        ? zone.endpoints.filter(
            (e) =>
              e.path.toLowerCase().includes(filter) ||
              e.desc.toLowerCase().includes(filter) ||
              e.method.toLowerCase().includes(filter) ||
              zone.name.toLowerCase().includes(filter),
          )
        : zone.endpoints,
    }))
    .filter((z) => z.endpoints.length > 0);

  container.innerHTML = `
    <section class="card" style="margin-bottom:18px;">
      <div class="card-header" style="margin-bottom:10px;">
        <div>
          <h1 style="margin:0;font-size:20px;">API Routes &amp; Signed Webhooks Reference</h1>
          <p class="card-subtitle">Click <strong>Payload</strong> on any endpoint to inspect the exact headers, request body passed, and response received.</p>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="pill pill-blue">${API_REFERENCE.zones.reduce((sum, z) => sum + z.endpoints.length, 0)} endpoint groups</span>
          <button class="btn btn-sm" id="toggle-all-api-examples-btn">
            ${expandAll ? "Collapse All Payloads" : "Expand All Payloads"}
          </button>
        </div>
      </div>
      <input
        id="api-filter-input"
        class="search-input"
        type="search"
        placeholder="Filter endpoints (e.g. /api/v1, widget, voice, slack, webhook)..."
        value="${escapeHtml(state.apiFilter || "")}"
      />
    </section>

    <div style="display:flex;flex-direction:column;gap:16px;">
      ${
        zones.length === 0
          ? `<div class="card" style="color:var(--text-muted);">No endpoints match "${escapeHtml(state.apiFilter)}".</div>`
          : zones
              .map(
                (zone) => `
          <section class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">${escapeHtml(zone.name)}</h2>
                <p class="card-subtitle">Auth: <span class="code-chip">${escapeHtml(zone.auth)}</span></p>
              </div>
              <span class="pill ${pillClass(zone.color)}">${zone.endpoints.length} routes</span>
            </div>
            <div class="matrix-table-wrap">
              <table class="matrix-table">
                <thead>
                  <tr>
                    <th style="width:130px;">Method</th>
                    <th style="width:300px;">Path</th>
                    <th>Behavior &amp; Data Flow</th>
                    <th style="width:110px;">Example</th>
                  </tr>
                </thead>
                <tbody>
                  ${zone.endpoints
                    .map((ep) => {
                      const epKey = `${zone.id}:${ep.method}:${ep.path}`;
                      const isOpen = Boolean(ep.example) && (expandAll || expandedSet.has(epKey));
                      return `
                      <tr>
                        <td><span class="pill ${pillClass(zone.color)} mono">${escapeHtml(ep.method)}</span></td>
                        <td><span class="code-chip">${escapeHtml(ep.path)}</span></td>
                        <td style="color:var(--text-secondary);">${escapeHtml(ep.desc)}</td>
                        <td>
                          ${
                            ep.example
                              ? `<button class="btn btn-sm ${isOpen ? "btn-primary" : ""}" data-toggle-api-example="${escapeHtml(epKey)}">${isOpen ? "Hide" : "Payload"}</button>`
                              : `<span style="font-size:11.5px;color:var(--text-muted);">—</span>`
                          }
                        </td>
                      </tr>
                      ${
                        isOpen && ep.example
                          ? `
                        <tr>
                          <td colspan="4" style="background:var(--bg-elevated);padding:14px;">
                            <div class="grid-2">
                              <div>
                                <div class="kv-label">Data Passed (Headers / Request)</div>
                                ${
                                  ep.example.headers
                                    ? `<pre class="code-block" style="margin-bottom:8px;">${escapeHtml(ep.example.headers)}</pre>`
                                    : ""
                                }
                                ${
                                  ep.example.request
                                    ? `<pre class="code-block">${escapeHtml(ep.example.request)}</pre>`
                                    : `<div style="font-size:12px;color:var(--text-muted);">No request body (GET / header-only).</div>`
                                }
                              </div>
                              <div>
                                <div class="kv-label">Data Received (Response / Stream)</div>
                                <pre class="code-block">${escapeHtml(ep.example.response)}</pre>
                              </div>
                            </div>
                          </td>
                        </tr>
                      `
                          : ""
                      }
                    `;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>
          </section>
        `,
              )
              .join("")
      }
    </div>
  `;
}

function renderSecurityAndDb(container) {
  container.innerHTML = `
    <section class="hero">
      <span class="pill pill-amber" style="margin-bottom:8px;">
        PostgreSQL 16 + Prisma 7 • ${DB_AND_SECURITY.counts.models} Models • ${DB_AND_SECURITY.counts.enums} Enums
      </span>
      <h1>Database Architecture &amp; Security Controls</h1>
      <p>
        How AssistDesk models multi-tenant data in PostgreSQL, coordinates concurrency without Redis, and enforces defense-in-depth across Auth, CSRF, RBAC, encryption, SSRF, and unverified widget chatters.
      </p>
    </section>

    <section class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div>
          <h2 class="card-title">Prisma Schema by Functional Domain (${DB_AND_SECURITY.counts.models} Models)</h2>
          <p class="card-subtitle">Defined in <span class="code-chip">prisma/schema.prisma</span>.</p>
        </div>
      </div>
      <div class="grid-2">
        ${DB_AND_SECURITY.domains
          .map(
            (d) => `
          <div style="background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-md);padding:12px 14px;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
              <strong style="font-size:13px;">${escapeHtml(d.name)}</strong>
              <span class="pill ${pillClass(d.color)}">${d.models.length} models</span>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${d.models.map((m) => `<span class="code-chip">${escapeHtml(m)}</span>`).join("")}
            </div>
          </div>
        `,
          )
          .join("")}
      </div>
    </section>

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">PostgreSQL Concurrency &amp; Realtime Patterns</h2>
            <p class="card-subtitle">Locking, leases, and pub/sub without external brokers.</p>
          </div>
        </div>
        <div class="kv-list">
          ${DB_AND_SECURITY.pgPatterns
            .map(
              (p) => `
            <div class="kv-item">
              <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;">
                <strong style="font-size:13px;color:var(--accent-blue);">${escapeHtml(p.title)}</strong>
                <span class="code-chip">${escapeHtml(p.file)}</span>
              </div>
              <p style="margin:5px 0 0;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(p.detail)}</p>
            </div>
          `,
            )
            .join("")}
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Defense-in-Depth Security Controls</h2>
            <p class="card-subtitle">Enforced across edge middleware, APIs, tools, and memory.</p>
          </div>
        </div>
        <div class="kv-list">
          ${DB_AND_SECURITY.securityControls
            .map(
              (s) => `
            <div class="kv-item">
              <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;">
                <strong style="font-size:13px;color:var(--accent-emerald);">${escapeHtml(s.title)}</strong>
                <span class="code-chip">${escapeHtml(s.file)}</span>
              </div>
              <p style="margin:5px 0 0;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(s.detail)}</p>
            </div>
          `,
            )
            .join("")}
        </div>
      </section>
    </div>
  `;
}

function renderOpsAndSetup(container) {
  container.innerHTML = `
    <section class="hero">
      <span class="pill pill-indigo" style="margin-bottom:8px;">Setup, Billing Plans, Testing &amp; Production</span>
      <h1>Local Setup, Plans, Testing &amp; Deployment</h1>
      <p>
        Everything needed to run AssistDesk AI locally, inspect plan quotas, run unit/integration/Playwright suites, and deploy on Node.js or serverless hosts.
      </p>
    </section>

    <section class="grid-2" style="margin-bottom:18px;">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Technology Stack</h2>
            <p class="card-subtitle">Verified from <span class="code-chip">package.json</span>.</p>
          </div>
        </div>
        <div class="kv-list">
          ${OPS_GUIDE.stack
            .map(
              (s) => `
            <div class="kv-item">
              <div class="kv-label">${escapeHtml(s.layer)}</div>
              <div style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(s.tech)}</div>
            </div>
          `,
            )
            .join("")}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Environment Variable Groups</h2>
            <p class="card-subtitle">Documented in <span class="code-chip">.env.example</span>.</p>
          </div>
        </div>
        <div class="kv-list">
          ${OPS_GUIDE.envGroups
            .map(
              (g) => `
            <div class="kv-item">
              <div class="kv-label">${escapeHtml(g.group)}</div>
              <div class="mono" style="font-size:11.5px;color:var(--text-secondary);">${escapeHtml(g.vars)}</div>
            </div>
          `,
            )
            .join("")}
        </div>
      </div>
    </section>

    <section class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div>
          <h2 class="card-title">Subscription Plans &amp; Limits (Module 3)</h2>
          <p class="card-subtitle">Defined in <span class="code-chip">src/lib/billing-plans.ts</span>.</p>
        </div>
      </div>
      <div class="matrix-table-wrap">
        <table class="matrix-table">
          <thead>
            <tr>
              <th>Plan</th>
              <th>Monthly / Yearly</th>
              <th>AI Replies</th>
              <th>AI Agents</th>
              <th>Chatbots</th>
              <th>Team Seats</th>
              <th>KB Sources</th>
            </tr>
          </thead>
          <tbody>
            ${OPS_GUIDE.plans
              .map(
                (p) => `
              <tr>
                <td><strong>${escapeHtml(p.name)}</strong> <span class="code-chip">${escapeHtml(p.key)}</span></td>
                <td>${escapeHtml(p.monthly)} / ${escapeHtml(p.yearly)}</td>
                <td>${escapeHtml(p.aiReplies)}</td>
                <td>${escapeHtml(p.agents)}</td>
                <td>${escapeHtml(p.chatbots)}</td>
                <td>${escapeHtml(p.seats)}</td>
                <td>${escapeHtml(p.kb)}</td>
              </tr>
            `,
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>

    <section class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Commands &amp; Test Suites</h2>
            <p class="card-subtitle">39 unit + 29 integration + 21 Playwright UI specs.</p>
          </div>
        </div>
        <div class="kv-list">
          ${OPS_GUIDE.commands
            .map(
              (c) => `
            <div class="kv-item">
              <span class="code-chip">${escapeHtml(c.cmd)}</span>
              <div style="font-size:12.5px;color:var(--text-secondary);margin-top:4px;">${escapeHtml(c.desc)}</div>
            </div>
          `,
            )
            .join("")}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Deployment Targets</h2>
            <p class="card-subtitle">From <span class="code-chip">DEPLOYMENT.md</span> &amp; <span class="code-chip">vercel.json</span>.</p>
          </div>
        </div>
        <div class="kv-list">
          ${OPS_GUIDE.deployment
            .map(
              (d) => `
            <div class="kv-item">
              <strong style="font-size:13px;color:var(--accent-blue);">${escapeHtml(d.target)}</strong>
              <p style="margin:5px 0 0;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(d.notes)}</p>
            </div>
          `,
            )
            .join("")}
        </div>
      </div>
    </section>
  `;
}

function renderManualTestingPlan(container, state) {
  const doneSet = new Set(state.checkedManualTests || []);
  const allCases = MANUAL_TESTING_PLAN.phases.flatMap((p) => p.cases);
  const completedCount = allCases.filter((c) => doneSet.has(c.id)).length;
  const pct = allCases.length ? Math.round((completedCount / allCases.length) * 100) : 0;

  const q = (state.testingFilter || "").trim().toLowerCase();
  const selectedPhase = state.testingPhase || "all";

  const filteredPhases = MANUAL_TESTING_PLAN.phases
    .filter((p) => selectedPhase === "all" || p.id === selectedPhase)
    .map((p) => ({
      ...p,
      cases: p.cases.filter((c) => {
        if (!q) return true;
        return `${c.id} ${c.feature} ${c.route} ${c.prereq} ${c.steps} ${c.expected}`.toLowerCase().includes(q);
      }),
    }))
    .filter((p) => p.cases.length > 0);

  container.innerHTML = `
    <section class="hero">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;">
        <span class="pill pill-emerald">${completedCount}/${allCases.length} Passed (${pct}%) • 16 Phases</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm" id="reset-manual-tests-btn">Reset Checklist</button>
          <button class="btn btn-sm" data-nav-doc="ops">Env &amp; Plans</button>
        </div>
      </div>
      <h1>AssistDesk AI — Complete Manual Testing Plan</h1>
      <p>${escapeHtml(MANUAL_TESTING_PLAN.intro)}</p>
      <div class="progress-track" style="margin-top:14px;">
        <div class="progress-fill" style="width:${pct}%;"></div>
      </div>
    </section>

    <section class="grid-2" style="margin-bottom:18px;">
      ${MANUAL_TESTING_PLAN.launchModes
        .map(
          (mode) => `
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">${escapeHtml(mode.title)}</h2>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
            ${mode.commands.map((cmd) => `<span class="code-chip">${escapeHtml(cmd)}</span>`).join("")}
          </div>
          <p style="margin:0;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(mode.notes)}</p>
        </div>
      `,
        )
        .join("")}
    </section>

    <section class="card" style="margin-bottom:18px;">
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-bottom:12px;">
        <input
          id="testing-filter-input"
          class="search-input"
          style="max-width:420px;"
          type="search"
          placeholder="Filter test cases (e.g. refund, voice, MT-24, CSRF, Slack)..."
          value="${escapeHtml(state.testingFilter || "")}"
        />
        <span style="font-size:12px;color:var(--text-muted);">
          Showing ${filteredPhases.reduce((sum, p) => sum + p.cases.length, 0)} of ${allCases.length} checks
        </span>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        <button class="btn btn-sm ${selectedPhase === "all" ? "btn-primary" : ""}" data-testing-phase="all">All Phases</button>
        ${MANUAL_TESTING_PLAN.phases
          .map(
            (p) => `
          <button class="btn btn-sm ${selectedPhase === p.id ? "btn-primary" : ""}" data-testing-phase="${escapeHtml(p.id)}">
            ${escapeHtml(p.title.split(" — ")[0])}
          </button>
        `,
          )
          .join("")}
      </div>
    </section>

    <div style="display:flex;flex-direction:column;gap:16px;">
      ${
        filteredPhases.length === 0
          ? `<div class="card" style="color:var(--text-muted);">No test cases match "${escapeHtml(state.testingFilter)}".</div>`
          : filteredPhases
              .map((phase) => {
                const phaseDone = phase.cases.filter((c) => doneSet.has(c.id)).length;
                return `
              <section class="card">
                <div class="card-header">
                  <div>
                    <h2 class="card-title">${escapeHtml(phase.title)}</h2>
                  </div>
                  <span class="pill pill-blue">${phaseDone}/${phase.cases.length} done</span>
                </div>
                <div class="kv-list">
                  ${phase.cases
                    .map((tc) => {
                      const isDone = doneSet.has(tc.id);
                      return `
                      <div class="kv-item" style="${isDone ? "border-color:var(--border-strong);opacity:0.86;" : ""}">
                        <div style="display:flex;align-items:flex-start;gap:12px;">
                          <button
                            class="step-index"
                            data-toggle-manual-test="${escapeHtml(tc.id)}"
                            title="Mark ${escapeHtml(tc.id)} passed"
                            style="flex-shrink:0;margin-top:2px;${isDone ? "background:var(--text-primary);border-color:var(--text-primary);color:var(--bg-canvas);" : ""}"
                          >
                            ${isDone ? "✓" : "○"}
                          </button>
                          <div style="flex:1;min-width:0;">
                            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
                              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
                                <span class="pill pill-indigo mono">${escapeHtml(tc.id)}</span>
                                <strong style="font-size:13.5px;${isDone ? "text-decoration:line-through;color:var(--text-secondary);" : ""}">${escapeHtml(tc.feature)}</strong>
                              </div>
                              <span class="code-chip">${escapeHtml(tc.route)}</span>
                            </div>
                            <div style="font-size:12px;color:var(--text-muted);margin-bottom:4px;">
                              <strong>Prereq:</strong> ${escapeHtml(tc.prereq)}
                            </div>
                            <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:4px;">
                              <strong>Steps:</strong> ${escapeHtml(tc.steps)}
                            </div>
                            <div style="font-size:12.5px;color:var(--text-primary);">
                              <strong>Expected:</strong> ${escapeHtml(tc.expected)}
                            </div>
                          </div>
                        </div>
                      </div>
                    `;
                    })
                    .join("")}
                </div>
              </section>
            `;
              })
              .join("")
      }
    </div>
  `;
}

export function renderHandbookView(container, state) {
  switch (state.docId) {
    case "structure":
      renderStructureMap(container, state);
      break;
    case "basics":
      renderBasicsGlossary(container, state);
      break;
    case "framework":
      renderFrameworkGuide(container);
      break;
    case "api":
      renderApiReference(container, state);
      break;
    case "security":
      renderSecurityAndDb(container);
      break;
    case "ops":
      renderOpsAndSetup(container);
      break;
    case "testing":
      renderManualTestingPlan(container, state);
      break;
    default:
      renderReadingGuide(container, state);
      break;
  }
}
