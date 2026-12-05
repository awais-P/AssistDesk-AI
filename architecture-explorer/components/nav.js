/**
 * Sidebar-first navigation, topbar breadcrumbs, global search, and theme switcher.
 */

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function pillClass(color) {
  const map = {
    sky: "pill-blue",
    indigo: "pill-indigo",
    violet: "pill-violet",
    emerald: "pill-emerald",
    amber: "pill-amber",
    rose: "pill-rose",
  };
  return map[color] || "pill-blue";
}

const HANDBOOK_NAV = [
  { id: "structure", label: "Architecture Map & Structure", tag: "TREE" },
  { id: "basics", label: "Programming & Tech Basics", tag: "101" },
  { id: "framework", label: "Framework & Entry Points", tag: "NEXT" },
  { id: "guide", label: "How to Read Code", tag: "START" },
  { id: "api", label: "API & Webhooks", tag: "API" },
  { id: "security", label: "Database & Security", tag: "SEC" },
  { id: "ops", label: "Setup, Plans & Tests", tag: "OPS" },
  { id: "testing", label: "Manual Testing Plan", tag: "TEST" },
];

export function renderSidebar(container, state, { modules, flows, diagrams }) {
  const openGroups = state.openGroups || { docs: true, flows: true, diagrams: true, modules: true };

  container.className = `sidebar ${state.mobileMenuOpen ? "open" : ""}`;
  container.innerHTML = `
    <div class="brand">
      <div class="brand-left">
        <div class="brand-mark">AD</div>
        <div>
          <div class="brand-title">AssistDesk AI</div>
          <div class="brand-sub">Architecture &amp; Docs</div>
        </div>
      </div>
    </div>

    <div class="nav-group">
      <div class="nav-list">
        <button class="nav-btn ${state.view === "overview" ? "active" : ""}" data-nav-view="overview">
          <span class="nav-btn-label">Whole Project Overview</span>
          <span class="nav-tag">MAP</span>
        </button>
      </div>
    </div>

    <div class="nav-group">
      <button class="nav-group-toggle" data-toggle-group="docs" aria-expanded="${openGroups.docs !== false}">
        <span>Project Docs &amp; Guides (${HANDBOOK_NAV.length})</span>
        <span>${openGroups.docs === false ? "+" : "−"}</span>
      </button>
      ${
        openGroups.docs === false
          ? ""
          : `<div class="nav-list">
          ${HANDBOOK_NAV.map(
            (item) => `
            <button class="nav-btn ${state.view === "handbook" && state.docId === item.id ? "active" : ""}" data-nav-doc="${escapeHtml(item.id)}">
              <span class="nav-btn-label">${escapeHtml(item.label)}</span>
              <span class="nav-tag">${escapeHtml(item.tag)}</span>
            </button>
          `,
          ).join("")}
        </div>`
      }
    </div>

    <div class="nav-group">
      <button class="nav-group-toggle" data-toggle-group="flows" aria-expanded="${openGroups.flows !== false}">
        <span>Start-to-End Runs (${flows.length})</span>
        <span>${openGroups.flows === false ? "+" : "−"}</span>
      </button>
      ${
        openGroups.flows === false
          ? ""
          : `<div class="nav-list">
          ${flows
            .map(
              (f, i) => `
            <button class="nav-btn ${state.view === "flows" && state.flowId === f.id ? "active" : ""}" data-nav-flow="${escapeHtml(f.id)}" title="${escapeHtml(f.title)}">
              <span class="nav-btn-label">${escapeHtml(f.title.replace(/^\d+\.\s*/, ""))}</span>
              <span class="nav-tag">R${i + 1}</span>
            </button>
          `,
            )
            .join("")}
        </div>`
      }
    </div>

    <div class="nav-group">
      <button class="nav-group-toggle" data-toggle-group="diagrams" aria-expanded="${openGroups.diagrams !== false}">
        <span>Code Diagrams (${diagrams.length})</span>
        <span>${openGroups.diagrams === false ? "+" : "−"}</span>
      </button>
      ${
        openGroups.diagrams === false
          ? ""
          : `<div class="nav-list">
          ${diagrams
            .map(
              (d) => `
            <button class="nav-btn ${state.view === "diagrams" && state.diagramId === d.id ? "active" : ""}" data-nav-diagram="${escapeHtml(d.id)}" title="${escapeHtml(d.title)}">
              <span class="nav-btn-label">${escapeHtml(d.title.replace(/^\d+\.\s*/, ""))}</span>
              <span class="nav-tag">${d.kind === "sequence" ? "SEQ" : "FLOW"}</span>
            </button>
          `,
            )
            .join("")}
        </div>`
      }
    </div>

    <div class="nav-group">
      <button class="nav-group-toggle" data-toggle-group="modules" aria-expanded="${openGroups.modules !== false}">
        <span>Modules (${modules.length})</span>
        <span>${openGroups.modules === false ? "+" : "−"}</span>
      </button>
      ${
        openGroups.modules === false
          ? ""
          : `<div class="nav-list">
          ${modules
            .map(
              (m) => `
            <button class="nav-btn ${state.view === "modules" && state.moduleId === m.id ? "active" : ""}" data-nav-module="${escapeHtml(m.id)}" title="${escapeHtml(m.name)}">
              <span class="nav-btn-label">${escapeHtml(m.name)}</span>
              <span class="nav-tag">${escapeHtml(m.code)}</span>
            </button>
          `,
            )
            .join("")}
        </div>`
      }
    </div>
  `;
}

export function renderTopbar(container, state, searchResults, { modules, flows, diagrams }) {
  let section = "Overview";
  let current = "Whole System Architecture";

  if (state.view === "handbook") {
    section = "Project Docs";
    const doc = HANDBOOK_NAV.find((d) => d.id === state.docId) || HANDBOOK_NAV[0];
    current = doc.label;
  } else if (state.view === "modules") {
    section = "Modules";
    const mod = modules.find((m) => m.id === state.moduleId) || modules[0];
    current = `${mod.code} — ${mod.name}`;
  } else if (state.view === "flows") {
    section = "Start-to-End Runs";
    const flow = flows.find((f) => f.id === state.flowId) || flows[0];
    current = flow.title;
  } else if (state.view === "diagrams") {
    section = "Code Diagrams";
    const diag = diagrams.find((d) => d.id === state.diagramId) || diagrams[0];
    current = diag.title;
  }

  const dropdown =
    state.searchQuery.trim().length > 0
      ? `
      <div class="search-dropdown" role="listbox">
        ${
          searchResults.length === 0
            ? `<div style="padding:10px 12px;color:var(--text-muted);font-size:12.5px;">No matching modules, functions, routes, files, or models.</div>`
            : searchResults
                .slice(0, 12)
                .map(
                  (hit, idx) => `
              <button class="search-hit" data-search-hit="${idx}">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <strong style="font-size:12.5px;">${escapeHtml(hit.title)}</strong>
                  <span class="pill pill-blue">${escapeHtml(hit.kind)}</span>
                </div>
                <span style="font-size:11.5px;color:var(--text-secondary);">${escapeHtml(hit.subtitle)}</span>
              </button>
            `,
                )
                .join("")
        }
      </div>
    `
      : "";

  container.innerHTML = `
    <div class="breadcrumb">
      <button class="btn btn-sm mobile-menu-btn" id="mobile-menu-btn" aria-label="Toggle navigation">Menu</button>
      <span style="color:var(--text-secondary);white-space:nowrap;">${escapeHtml(section)}</span>
      <span class="breadcrumb-sep">/</span>
      <span class="breadcrumb-current">${escapeHtml(current)}</span>
    </div>

    <div class="search-box">
      <input
        id="global-search-input"
        class="search-input"
        type="search"
        placeholder="Search modules, functions, /api/* routes, models, setup..."
        value="${escapeHtml(state.searchQuery)}"
        aria-label="Search architecture"
      />
      <span class="search-kbd">/</span>
      ${dropdown}
    </div>

    <div class="topbar-actions">
      <button class="btn btn-sm" id="toggle-theme-btn" title="Switch dark/light theme">
        ${state.theme === "dark" ? "Light Mode" : "Dark Mode"}
      </button>
    </div>
  `;
}
