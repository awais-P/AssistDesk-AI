import { DIAGRAMS } from "../data/diagrams.js";
import { FLOWS } from "../data/flows.js";
import { API_REFERENCE, BASICS_GLOSSARY, DB_AND_SECURITY, FRAMEWORK_GUIDE, MANUAL_TESTING_PLAN, OPS_GUIDE, PROJECT_STRUCTURE, READING_GUIDE } from "../data/handbook.js";
import { MODULES } from "../data/modules.js";
import { renderDiagramsView } from "./diagrams-view.js";
import { renderFlowsView } from "./flows-view.js";
import { renderHandbookView } from "./handbook-view.js";
import { renderModulesView } from "./modules-view.js";
import { renderSidebar, renderTopbar } from "./nav.js";
import { renderOverviewView } from "./overview-view.js";

function loadSavedGuideSteps() {
  try {
    const raw = localStorage.getItem("assistdesk_explorer_guide_done");
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function loadSavedManualTests() {
  try {
    const raw = localStorage.getItem("assistdesk_explorer_manual_tests_done");
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

const state = {
  view: "overview",
  docId: "structure",
  selectedFolderId: PROJECT_STRUCTURE.folders[0].id,
  structureFullscreen: false,
  apiFilter: "",
  expandedApiExamples: ["widget:POST:/api/widget/[widgetId]/messages", "v1:GET/POST:/api/v1/tickets"],
  expandAllApiExamples: false,
  basicsFilter: "",
  basicsCategory: "all",
  checkedGuideSteps: loadSavedGuideSteps(),
  checkedManualTests: loadSavedManualTests(),
  testingFilter: "",
  testingPhase: "all",
  moduleId: MODULES[0].id,
  moduleEdgeId: null,
  moduleFullscreen: false,
  moduleInspectorOpen: true,
  flowId: FLOWS[0].id,
  flowStepIndex: 0,
  flowPlaying: false,
  diagramId: DIAGRAMS[0].id,
  diagramZoom: 1,
  diagramFullscreen: false,
  diagramInspectorOpen: true,
  showAllLabels: false,
  selectedNodeId: null,
  selectedEdgeId: DIAGRAMS[0].edges[0].id,
  overviewSelectedNode: null,
  overviewFullscreen: false,
  searchQuery: "",
  theme: localStorage.getItem("assistdesk_explorer_theme") || "dark",
  openGroups: { docs: true, flows: true, diagrams: true, modules: true },
  mobileMenuOpen: false,
};

let playTimer = null;

function stopAutoPlay() {
  if (playTimer) {
    clearInterval(playTimer);
    playTimer = null;
  }
  state.flowPlaying = false;
}

function toggleAutoPlay() {
  if (state.flowPlaying) {
    stopAutoPlay();
    render();
    return;
  }

  state.flowPlaying = true;
  playTimer = setInterval(() => {
    const flow = FLOWS.find((f) => f.id === state.flowId) || FLOWS[0];
    if (state.flowStepIndex >= flow.steps.length - 1) {
      stopAutoPlay();
    } else {
      state.flowStepIndex += 1;
    }
    render();
  }, 2400);
  render();
}

function firstEdgeIdFor(diagram) {
  return diagram.kind === "sequence" ? diagram.messages[0]?.id || null : diagram.edges[0]?.id || null;
}

function exitAllFullscreen() {
  state.diagramFullscreen = false;
  state.moduleFullscreen = false;
  state.overviewFullscreen = false;
  state.structureFullscreen = false;
}

function buildSearchIndex() {
  const hits = [];

  for (const mod of MODULES) {
    hits.push({
      kind: `Module ${mod.code}`,
      title: mod.name,
      subtitle: mod.summary.slice(0, 90),
      search: `${mod.code} ${mod.name} ${mod.summary} ${mod.tables.join(" ")} ${mod.files.join(" ")}`.toLowerCase(),
      action: () => {
        state.view = "modules";
        state.moduleId = mod.id;
        state.moduleEdgeId = null;
      },
    });

    for (const fn of mod.keyFunctions) {
      hits.push({
        kind: "Function",
        title: fn.name,
        subtitle: `${mod.code} • ${fn.file}`,
        search: `${fn.name} ${fn.file} ${fn.role}`.toLowerCase(),
        action: () => {
          state.view = "modules";
          state.moduleId = mod.id;
          state.moduleEdgeId = null;
        },
      });
    }
  }

  for (const flow of FLOWS) {
    hits.push({
      kind: "Run Flow",
      title: flow.title,
      subtitle: flow.trigger,
      search: `${flow.title} ${flow.trigger} ${flow.steps.map((s) => `${s.title} ${s.fn}`).join(" ")}`.toLowerCase(),
      action: () => {
        state.view = "flows";
        state.flowId = flow.id;
        state.flowStepIndex = 0;
      },
    });
  }

  for (const diag of DIAGRAMS) {
    const items = diag.kind === "sequence" ? diag.actors : diag.nodes;
    hits.push({
      kind: diag.kind === "sequence" ? "Sequence" : "Diagram",
      title: diag.title,
      subtitle: diag.subtitle,
      search: `${diag.title} ${diag.subtitle} ${items.map((n) => n.title).join(" ")}`.toLowerCase(),
      action: () => {
        state.view = "diagrams";
        state.diagramId = diag.id;
        state.selectedNodeId = null;
        state.selectedEdgeId = firstEdgeIdFor(diag);
      },
    });
  }

  for (const folder of PROJECT_STRUCTURE.folders) {
    hits.push({
      kind: "Folder",
      title: folder.path,
      subtitle: `${folder.count} • ${folder.owner}`,
      search: `${folder.path} ${folder.owner} ${folder.role} ${folder.keyFiles.join(" ")}`.toLowerCase(),
      action: () => {
        state.view = "handbook";
        state.docId = "structure";
        state.selectedFolderId = folder.id;
      },
    });
  }

  for (const cat of BASICS_GLOSSARY.categories) {
    for (const item of cat.items) {
      hits.push({
        kind: "Concept 101",
        title: item.term,
        subtitle: item.short,
        search: `${cat.name} ${item.term} ${item.short} ${item.howItWorks} ${item.whereInProject}`.toLowerCase(),
        action: () => {
          state.view = "handbook";
          state.docId = "basics";
          state.basicsCategory = "all";
          state.basicsFilter = item.term.split(" ")[0];
        },
      });
    }
  }

  for (const ep of FRAMEWORK_GUIDE.entryPoints) {
    hits.push({
      kind: "Entry Point",
      title: `${ep.surface} (${ep.entryFile})`,
      subtitle: ep.flow,
      search: `${ep.surface} ${ep.entryFile} ${ep.trigger} ${ep.flow}`.toLowerCase(),
      action: () => {
        state.view = "handbook";
        state.docId = "framework";
      },
    });
  }

  for (const mech of FRAMEWORK_GUIDE.nextjsMechanics) {
    hits.push({
      kind: "Framework",
      title: mech.title,
      subtitle: mech.detail.slice(0, 90),
      search: `${mech.title} ${mech.detail}`.toLowerCase(),
      action: () => {
        state.view = "handbook";
        state.docId = "framework";
      },
    });
  }

  for (const step of READING_GUIDE.steps) {
    hits.push({
      kind: "Reading Guide",
      title: `Step ${step.number}: ${step.title}`,
      subtitle: step.why.slice(0, 90),
      search: `${step.title} ${step.why} ${step.files.join(" ")} ${step.takeaways.join(" ")}`.toLowerCase(),
      action: () => {
        state.view = "handbook";
        state.docId = "guide";
      },
    });
  }

  for (const zone of API_REFERENCE.zones) {
    for (const ep of zone.endpoints) {
      hits.push({
        kind: "API Route",
        title: `${ep.method} ${ep.path}`,
        subtitle: ep.desc,
        search: `${zone.name} ${ep.method} ${ep.path} ${ep.desc}`.toLowerCase(),
        action: () => {
          state.view = "handbook";
          state.docId = "api";
          state.apiFilter = ep.path;
        },
      });
    }
  }

  for (const sec of [...DB_AND_SECURITY.pgPatterns, ...DB_AND_SECURITY.securityControls]) {
    hits.push({
      kind: "DB & Security",
      title: sec.title,
      subtitle: sec.file,
      search: `${sec.title} ${sec.file} ${sec.detail}`.toLowerCase(),
      action: () => {
        state.view = "handbook";
        state.docId = "security";
      },
    });
  }

  for (const cmd of OPS_GUIDE.commands) {
    hits.push({
      kind: "Ops / Test",
      title: cmd.cmd,
      subtitle: cmd.desc,
      search: `${cmd.cmd} ${cmd.desc}`.toLowerCase(),
      action: () => {
        state.view = "handbook";
        state.docId = "ops";
      },
    });
  }

  for (const phase of MANUAL_TESTING_PLAN.phases) {
    for (const tc of phase.cases) {
      hits.push({
        kind: tc.id,
        title: tc.feature,
        subtitle: `${tc.route} — ${tc.expected}`,
        search: `${tc.id} ${tc.feature} ${tc.route} ${tc.steps} ${tc.expected}`.toLowerCase(),
        action: () => {
          state.view = "handbook";
          state.docId = "testing";
          state.testingFilter = tc.id;
          state.testingPhase = "all";
        },
      });
    }
  }

  return hits;
}

const SEARCH_INDEX = buildSearchIndex();

function findSearchResults(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return SEARCH_INDEX.filter((item) => item.search.includes(q));
}

function render() {
  document.documentElement.setAttribute("data-theme", state.theme);

  const sidebar = document.getElementById("sidebar");
  const topbar = document.getElementById("topbar");
  const workspace = document.getElementById("workspace");

  const results = findSearchResults(state.searchQuery);
  const catalogs = { modules: MODULES, flows: FLOWS, diagrams: DIAGRAMS };

  renderSidebar(sidebar, state, catalogs);
  renderTopbar(topbar, state, results, catalogs);

  if (state.view === "overview") {
    renderOverviewView(workspace, MODULES, state);
  } else if (state.view === "handbook") {
    renderHandbookView(workspace, state);
  } else if (state.view === "modules") {
    renderModulesView(workspace, MODULES, state);
  } else if (state.view === "flows") {
    renderFlowsView(workspace, state);
  } else if (state.view === "diagrams") {
    renderDiagramsView(workspace, state);
  }

  wireEvents(results);
}

function wireEvents(searchResults) {
  document.querySelectorAll("[data-toggle-group]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const group = btn.getAttribute("data-toggle-group");
      state.openGroups[group] = state.openGroups[group] === false;
      render();
    });
  });

  document.querySelectorAll("[data-nav-view], [data-quick-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      stopAutoPlay();
      exitAllFullscreen();
      state.view = btn.getAttribute("data-nav-view") || btn.getAttribute("data-quick-view");
      state.mobileMenuOpen = false;
      render();
    });
  });

  document.querySelectorAll("[data-nav-doc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      stopAutoPlay();
      exitAllFullscreen();
      state.view = "handbook";
      state.docId = btn.getAttribute("data-nav-doc");
      state.mobileMenuOpen = false;
      render();
    });
  });

  document.querySelectorAll("[data-toggle-guide-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-toggle-guide-step");
      const next = new Set(state.checkedGuideSteps);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      state.checkedGuideSteps = [...next];
      localStorage.setItem("assistdesk_explorer_guide_done", JSON.stringify(state.checkedGuideSteps));
      render();
    });
  });

  document.querySelectorAll("[data-guide-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-guide-jump");
      const step = READING_GUIDE.steps.find((s) => s.id === id);
      if (!step) return;
      stopAutoPlay();
      exitAllFullscreen();
      const target = step.jump.action;
      state.view = target.view;
      if (target.docId) state.docId = target.docId;
      if (target.flowId) {
        state.flowId = target.flowId;
        state.flowStepIndex = 0;
      }
      if (target.diagramId) {
        state.diagramId = target.diagramId;
        const diag = DIAGRAMS.find((d) => d.id === target.diagramId) || DIAGRAMS[0];
        state.selectedNodeId = null;
        state.selectedEdgeId = firstEdgeIdFor(diag);
      }
      render();
    });
  });

  const basicsFilterInput = document.getElementById("basics-filter-input");
  basicsFilterInput?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.basicsFilter = e.target.value;
    render();
    const fresh = document.getElementById("basics-filter-input");
    if (fresh) {
      fresh.focus();
      if (typeof pos === "number") fresh.setSelectionRange(pos, pos);
    }
  });

  document.querySelectorAll("[data-basics-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.basicsCategory = btn.getAttribute("data-basics-cat") || "all";
      render();
    });
  });

  document.querySelectorAll("[data-toggle-manual-test]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-toggle-manual-test");
      const next = new Set(state.checkedManualTests);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      state.checkedManualTests = [...next];
      localStorage.setItem("assistdesk_explorer_manual_tests_done", JSON.stringify(state.checkedManualTests));
      render();
    });
  });

  document.getElementById("reset-manual-tests-btn")?.addEventListener("click", () => {
    state.checkedManualTests = [];
    localStorage.setItem("assistdesk_explorer_manual_tests_done", "[]");
    render();
  });

  const testingFilterInput = document.getElementById("testing-filter-input");
  testingFilterInput?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.testingFilter = e.target.value;
    render();
    const fresh = document.getElementById("testing-filter-input");
    if (fresh) {
      fresh.focus();
      if (typeof pos === "number") fresh.setSelectionRange(pos, pos);
    }
  });

  document.querySelectorAll("[data-testing-phase]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.testingPhase = btn.getAttribute("data-testing-phase") || "all";
      render();
    });
  });

  document.querySelectorAll("[data-select-folder]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedFolderId = btn.getAttribute("data-select-folder");
      render();
    });
  });

  document.getElementById("toggle-structure-fullscreen-btn")?.addEventListener("click", () => {
    state.structureFullscreen = !state.structureFullscreen;
    render();
  });

  document.querySelectorAll("[data-toggle-api-example]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-toggle-api-example");
      const next = new Set(state.expandedApiExamples);
      if (state.expandAllApiExamples) {
        state.expandAllApiExamples = false;
        next.clear();
      }
      if (next.has(key)) next.delete(key);
      else next.add(key);
      state.expandedApiExamples = [...next];
      render();
    });
  });

  document.getElementById("toggle-all-api-examples-btn")?.addEventListener("click", () => {
    state.expandAllApiExamples = !state.expandAllApiExamples;
    render();
  });

  const apiFilterInput = document.getElementById("api-filter-input");
  apiFilterInput?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.apiFilter = e.target.value;
    render();
    const fresh = document.getElementById("api-filter-input");
    if (fresh) {
      fresh.focus();
      if (typeof pos === "number") fresh.setSelectionRange(pos, pos);
    }
  });

  document.querySelectorAll("[data-nav-module], [data-jump-module], [data-select-module]").forEach((btn) => {
    btn.addEventListener("click", () => {
      stopAutoPlay();
      exitAllFullscreen();
      state.view = "modules";
      state.moduleId =
        btn.getAttribute("data-nav-module") ||
        btn.getAttribute("data-jump-module") ||
        btn.getAttribute("data-select-module");
      state.moduleEdgeId = null;
      state.mobileMenuOpen = false;
      render();
    });
  });

  document.querySelectorAll("[data-nav-flow]").forEach((btn) => {
    btn.addEventListener("click", () => {
      stopAutoPlay();
      exitAllFullscreen();
      state.view = "flows";
      state.flowId = btn.getAttribute("data-nav-flow");
      state.flowStepIndex = 0;
      state.mobileMenuOpen = false;
      render();
    });
  });

  document.querySelectorAll("[data-nav-diagram]").forEach((btn) => {
    btn.addEventListener("click", () => {
      stopAutoPlay();
      exitAllFullscreen();
      state.view = "diagrams";
      state.diagramId = btn.getAttribute("data-nav-diagram");
      const diag = DIAGRAMS.find((d) => d.id === state.diagramId) || DIAGRAMS[0];
      state.selectedNodeId = null;
      state.selectedEdgeId = firstEdgeIdFor(diag);
      state.diagramZoom = 1;
      state.mobileMenuOpen = false;
      render();
    });
  });

  document.querySelectorAll("[data-select-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      stopAutoPlay();
      state.flowStepIndex = Number(btn.getAttribute("data-select-step"));
      render();
    });
  });

  document.getElementById("flow-prev-btn")?.addEventListener("click", () => {
    stopAutoPlay();
    state.flowStepIndex = Math.max(0, state.flowStepIndex - 1);
    render();
  });

  document.getElementById("flow-next-btn")?.addEventListener("click", () => {
    stopAutoPlay();
    const flow = FLOWS.find((f) => f.id === state.flowId) || FLOWS[0];
    state.flowStepIndex = Math.min(flow.steps.length - 1, state.flowStepIndex + 1);
    render();
  });

  document.getElementById("flow-play-btn")?.addEventListener("click", toggleAutoPlay);

  document.querySelectorAll("[data-node-id]").forEach((nodeEl) => {
    nodeEl.addEventListener("click", () => {
      const nodeId = nodeEl.getAttribute("data-node-id");
      if (state.view === "overview") {
        state.overviewFullscreen = false;
        state.view = "diagrams";
        state.diagramId = DIAGRAMS[0].id;
        state.selectedNodeId = nodeId;
        state.selectedEdgeId = null;
      } else if (state.view === "diagrams") {
        state.selectedNodeId = state.selectedNodeId === nodeId ? null : nodeId;
        state.selectedEdgeId = state.selectedNodeId ? null : firstEdgeIdFor(DIAGRAMS.find((d) => d.id === state.diagramId) || DIAGRAMS[0]);
      } else if (state.view === "modules") {
        const mod = MODULES.find((m) => m.id === state.moduleId);
        if (!mod) return;
        if (nodeId.startsWith("in-")) {
          const edge = mod.inboundCallers[Number(nodeId.slice(3))];
          if (edge?.target && edge.target !== mod.id) {
            state.moduleId = edge.target;
            state.moduleEdgeId = null;
          }
        } else if (nodeId.startsWith("out-")) {
          const edge = mod.outboundCallees[Number(nodeId.slice(4))];
          if (edge?.target && edge.target !== mod.id) {
            state.moduleId = edge.target;
            state.moduleEdgeId = null;
          }
        }
      }
      render();
    });
  });

  document.querySelectorAll("[data-edge-id], [data-inspect-edge]").forEach((edgeEl) => {
    edgeEl.addEventListener("click", () => {
      const edgeId = edgeEl.getAttribute("data-edge-id") || edgeEl.getAttribute("data-inspect-edge");
      if (state.view === "overview") {
        state.overviewFullscreen = false;
        state.view = "diagrams";
        state.diagramId = DIAGRAMS[0].id;
        state.selectedEdgeId = edgeId;
        state.selectedNodeId = null;
      } else if (state.view === "modules") {
        state.moduleEdgeId = edgeId;
      } else {
        state.selectedEdgeId = edgeId;
        state.selectedNodeId = null;
      }
      render();
    });
  });

  document.getElementById("clear-node-focus-btn")?.addEventListener("click", () => {
    const diag = DIAGRAMS.find((d) => d.id === state.diagramId) || DIAGRAMS[0];
    state.selectedNodeId = null;
    state.selectedEdgeId = firstEdgeIdFor(diag);
    render();
  });

  document.getElementById("zoom-in-btn")?.addEventListener("click", () => {
    state.diagramZoom = Math.min(1.8, Number((state.diagramZoom + 0.15).toFixed(2)));
    render();
  });

  document.getElementById("zoom-out-btn")?.addEventListener("click", () => {
    state.diagramZoom = Math.max(0.6, Number((state.diagramZoom - 0.15).toFixed(2)));
    render();
  });

  document.getElementById("zoom-reset-btn")?.addEventListener("click", () => {
    state.diagramZoom = 1;
    render();
  });

  document.getElementById("toggle-fullscreen-btn")?.addEventListener("click", () => {
    state.diagramFullscreen = !state.diagramFullscreen;
    render();
  });

  document.getElementById("toggle-inspector-btn")?.addEventListener("click", () => {
    state.diagramInspectorOpen = state.diagramInspectorOpen === false;
    render();
  });

  document.getElementById("toggle-labels-btn")?.addEventListener("click", () => {
    state.showAllLabels = !state.showAllLabels;
    render();
  });

  document.getElementById("toggle-overview-fullscreen-btn")?.addEventListener("click", () => {
    state.overviewFullscreen = !state.overviewFullscreen;
    render();
  });

  document.getElementById("toggle-module-fullscreen-btn")?.addEventListener("click", () => {
    state.moduleFullscreen = !state.moduleFullscreen;
    render();
  });

  document.getElementById("toggle-module-inspector-btn")?.addEventListener("click", () => {
    state.moduleInspectorOpen = state.moduleInspectorOpen === false;
    render();
  });

  document.getElementById("mobile-menu-btn")?.addEventListener("click", () => {
    state.mobileMenuOpen = !state.mobileMenuOpen;
    render();
  });

  const searchInput = document.getElementById("global-search-input");
  searchInput?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    state.searchQuery = e.target.value;
    render();
    const fresh = document.getElementById("global-search-input");
    if (fresh) {
      fresh.focus();
      if (typeof pos === "number") fresh.setSelectionRange(pos, pos);
    }
  });

  document.querySelectorAll("[data-search-hit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.getAttribute("data-search-hit"));
      const hit = searchResults[idx];
      if (hit) {
        stopAutoPlay();
        exitAllFullscreen();
        hit.action();
        state.searchQuery = "";
        state.mobileMenuOpen = false;
        render();
      }
    });
  });

  document.getElementById("toggle-theme-btn")?.addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    localStorage.setItem("assistdesk_explorer_theme", state.theme);
    render();
  });
}

window.addEventListener("keydown", (e) => {
  const inInput = document.activeElement?.tagName === "INPUT";

  if (e.key === "/" && !inInput) {
    e.preventDefault();
    document.getElementById("global-search-input")?.focus();
  } else if (e.key === "Escape") {
    if (state.diagramFullscreen || state.moduleFullscreen || state.overviewFullscreen || state.structureFullscreen) {
      exitAllFullscreen();
      render();
    } else if (state.searchQuery || state.mobileMenuOpen) {
      state.searchQuery = "";
      state.mobileMenuOpen = false;
      render();
    }
  } else if ((e.key === "f" || e.key === "F") && !inInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (state.view === "diagrams") {
      state.diagramFullscreen = !state.diagramFullscreen;
      render();
    } else if (state.view === "modules") {
      state.moduleFullscreen = !state.moduleFullscreen;
      render();
    } else if (state.view === "overview") {
      state.overviewFullscreen = !state.overviewFullscreen;
      render();
    } else if (state.view === "handbook" && state.docId === "structure") {
      state.structureFullscreen = !state.structureFullscreen;
      render();
    }
  } else if (state.view === "flows" && !inInput) {
    const flow = FLOWS.find((f) => f.id === state.flowId) || FLOWS[0];
    if (e.key === "ArrowRight" && state.flowStepIndex < flow.steps.length - 1) {
      stopAutoPlay();
      state.flowStepIndex += 1;
      render();
    } else if (e.key === "ArrowLeft" && state.flowStepIndex > 0) {
      stopAutoPlay();
      state.flowStepIndex -= 1;
      render();
    }
  }
});

render();
