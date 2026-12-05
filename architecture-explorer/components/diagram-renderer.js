/**
 * Dual-engine SVG diagram renderer for AssistDesk Architecture Explorer:
 *  1. `sequence`: True UML Sequence Diagrams (lifelines, activation bars, alt/loop groups,
 *     numbered solid calls, dashed returns, self-calls) — zero overlapping arrows.
 *  2. `architecture`: Swimlane Orthogonal Flow Diagrams (lane columns, Manhattan rounded-corner
 *     paths routed through inter-lane gutters, compact numbered badges on dense maps,
 *     node focus highlighting, zoom & fullscreen support).
 */

const COLOR_MAP = {
  sky: "#71717a",
  indigo: "#8c8c96",
  violet: "#a1a1aa",
  emerald: "#b4b4be",
  amber: "#d4d4d8",
  rose: "#63636e",
};

function esc(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function roundedOrthogonalPath(points, radius = 8) {
  if (points.length < 2) return "";
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [px, py] = points[i - 1];
    const [cx, cy] = points[i];
    const [nx, ny] = points[i + 1];
    const v1x = cx - px;
    const v1y = cy - py;
    const v2x = nx - cx;
    const v2y = ny - cy;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r <= 0.5) {
      d += ` L ${cx} ${cy}`;
      continue;
    }
    const p1x = cx - (v1x / len1) * r;
    const p1y = cy - (v1y / len1) * r;
    const p2x = cx + (v2x / len2) * r;
    const p2y = cy + (v2y / len2) * r;
    d += ` L ${p1x} ${p1y} Q ${cx} ${cy} ${p2x} ${p2y}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last[0]} ${last[1]}`;
  return d;
}

function buildOrthogonalRoute(fromNode, toNode, slotOffset, idx) {
  const fCx = fromNode.x + fromNode.w / 2;
  const fCy = fromNode.y + fromNode.h / 2;
  const tCx = toNode.x + toNode.w / 2;
  const tCy = toNode.y + toNode.h / 2;

  const sameColumn = Math.abs(fCx - tCx) < 40;

  if (sameColumn) {
    const side = idx % 2 === 0 ? 1 : -1;
    const edgeX = side > 0 ? Math.max(fromNode.x + fromNode.w, toNode.x + toNode.w) : Math.min(fromNode.x, toNode.x);
    const detourX = edgeX + side * (22 + Math.abs(slotOffset) * 10);
    const startX = side > 0 ? fromNode.x + fromNode.w : fromNode.x;
    const endX = side > 0 ? toNode.x + toNode.w : toNode.x;
    const pts = [
      [startX, fCy],
      [detourX, fCy],
      [detourX, tCy],
      [endX, tCy],
    ];
    return {
      d: roundedOrthogonalPath(pts, 8),
      labelX: detourX,
      labelY: (fCy + tCy) / 2,
    };
  }

  const goingRight = tCx > fCx;
  const startX = goingRight ? fromNode.x + fromNode.w : fromNode.x;
  const endX = goingRight ? toNode.x : toNode.x + toNode.w;
  const startY = fCy + slotOffset * 8;
  const endY = tCy + slotOffset * 8;
  const gutterX = (startX + endX) / 2 + slotOffset * 9;

  const pts =
    Math.abs(startY - endY) < 4
      ? [
          [startX, startY],
          [endX, endY],
        ]
      : [
          [startX, startY],
          [gutterX, startY],
          [gutterX, endY],
          [endX, endY],
        ];

  return {
    d: roundedOrthogonalPath(pts, 9),
    labelX: gutterX,
    labelY: (startY + endY) / 2 + slotOffset * 6,
  };
}

function renderArchitectureDiagram({ diagram, selectedNodeId, selectedEdgeId, zoom }) {
  const nodeMap = new Map(diagram.nodes.map((n) => [n.id, n]));
  const connectedEdgeIds = new Set();
  const connectedNodeIds = new Set();
  const isDense = diagram.edges.length > 10;

  if (selectedNodeId) {
    connectedNodeIds.add(selectedNodeId);
    for (const e of diagram.edges) {
      if (e.from === selectedNodeId || e.to === selectedNodeId) {
        connectedEdgeIds.add(e.id);
        connectedNodeIds.add(e.from);
        connectedNodeIds.add(e.to);
      }
    }
  }

  const lanesMarkup = (diagram.lanes || [])
    .map(
      (lane) => `
      <g>
        <rect class="diag-lane-bg" x="${lane.x}" y="14" width="${lane.w}" height="${diagram.height - 28}" rx="12" />
        <rect class="diag-lane-header" x="${lane.x + 1}" y="15" width="${lane.w - 2}" height="44" rx="11" />
        <text x="${lane.x + lane.w / 2}" y="35" text-anchor="middle" fill="var(--text-primary)" font-size="12" font-weight="700">
          ${esc(lane.title)}
        </text>
        <text x="${lane.x + lane.w / 2}" y="50" text-anchor="middle" fill="var(--text-muted)" font-size="10.5">
          ${esc(lane.subtitle)}
        </text>
      </g>
    `,
    )
    .join("");

  const pairCounts = new Map();
  const edgesMarkup = diagram.edges
    .map((edge, idx) => {
      const fromNode = nodeMap.get(edge.from);
      const toNode = nodeMap.get(edge.to);
      if (!fromNode || !toNode) return "";

      const key = `${edge.from}->${edge.to}`;
      const seen = pairCounts.get(key) ?? 0;
      pairCounts.set(key, seen + 1);
      const slotOffset = seen === 0 ? (idx % 3) - 1 : seen;

      const { d, labelX, labelY } = buildOrthogonalRoute(fromNode, toNode, slotOffset, idx);
      const isSelected = selectedEdgeId === edge.id;
      const isHighlighted = selectedNodeId && connectedEdgeIds.has(edge.id);
      const isDimmed = selectedNodeId && !connectedEdgeIds.has(edge.id);
      const color = isSelected ? "var(--text-primary)" : "#71717a";
      const marker = isSelected ? "url(#arrow-active)" : "url(#arrow-default)";
      const labelText = `${idx + 1}. ${edge.shortLabel || edge.label}`;
      const pillW = Math.min(185, Math.max(78, labelText.length * 6.3 + 16));

      const labelMarkup = isDense
        ? `
          <g class="edge-compact-badge" pointer-events="none">
            <circle class="diag-edge-badge" cx="${labelX}" cy="${labelY}" r="10.5" />
            <text class="diag-edge-badge-text" x="${labelX}" y="${labelY + 3.5}" text-anchor="middle" font-family="var(--font-mono)" font-size="10" font-weight="700" fill="var(--text-primary)">
              ${idx + 1}
            </text>
          </g>
          <g class="edge-full-pill" pointer-events="none">
            <rect class="diag-edge-pill" x="${labelX - pillW / 2}" y="${labelY - 10}" width="${pillW}" height="20" rx="6" />
            <text x="${labelX}" y="${labelY + 3.5}" text-anchor="middle" font-family="var(--font-mono)" font-size="10" fill="var(--text-primary)">
              ${esc(labelText.slice(0, 27))}
            </text>
          </g>
        `
        : `
          <rect class="diag-edge-pill" x="${labelX - pillW / 2}" y="${labelY - 10}" width="${pillW}" height="20" rx="6" />
          <text x="${labelX}" y="${labelY + 3.5}" text-anchor="middle" font-family="var(--font-mono)" font-size="10" fill="var(--text-primary)" pointer-events="none">
            ${esc(labelText.slice(0, 27))}
          </text>
        `;

      return `
        <g class="diag-edge ${isSelected ? "selected" : ""} ${isHighlighted ? "highlighted" : ""} ${isDimmed ? "dimmed" : ""}" data-edge-id="${esc(edge.id)}">
          <path class="edge-hit" d="${d}" />
          <path class="edge-line" d="${d}" stroke="${color}" marker-end="${marker}" />
          ${labelMarkup}
        </g>
      `;
    })
    .join("");

  const nodesMarkup = diagram.nodes
    .map((node) => {
      const stroke = COLOR_MAP[node.color] || "#71717a";
      const isSelected = selectedNodeId === node.id;
      const isDimmed = selectedNodeId && !connectedNodeIds.has(node.id);

      return `
        <g class="diag-node ${isSelected ? "selected" : ""} ${isDimmed ? "dimmed" : ""}" data-node-id="${esc(node.id)}">
          <rect class="node-card" x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="10"
            fill="var(--bg-surface)" stroke="${stroke}" stroke-width="${isSelected ? 2.6 : 1.5}" />
          <rect x="${node.x}" y="${node.y}" width="5" height="${node.h}" rx="2.5" fill="${stroke}" />
          <text x="${node.x + 14}" y="${node.y + 24}" fill="var(--text-primary)" font-size="12.5" font-weight="700">
            ${esc(node.title)}
          </text>
          <text x="${node.x + 14}" y="${node.y + 42}" fill="var(--text-secondary)" font-size="10.5" font-family="var(--font-mono)">
            ${esc(node.sub.slice(0, 29))}
          </text>
        </g>
      `;
    })
    .join("");

  const widthPct = Math.round(zoom * 100);

  return `
    <svg class="diagram-svg" style="width:${widthPct}%;min-width:${Math.round(diagram.width * zoom * 0.72)}px;" viewBox="0 0 ${diagram.width} ${diagram.height}" role="img" aria-label="${esc(diagram.title)}">
      <defs>
        <marker id="arrow-default" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#71717a" />
        </marker>
        <marker id="arrow-active" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7.5" markerHeight="7.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#e4e4e7" />
        </marker>
      </defs>
      ${lanesMarkup}
      ${edgesMarkup}
      ${nodesMarkup}
    </svg>
  `;
}

function renderSequenceDiagram({ diagram, selectedNodeId, selectedEdgeId, zoom }) {
  const actors = diagram.actors;
  const messages = diagram.messages;
  const groups = diagram.groups || [];

  const padX = 28;
  const colWidth = 176;
  const actorW = 152;
  const actorH = 54;
  const topY = 20;
  const rowStartY = 118;
  const rowStep = 50;

  const width = Math.max(880, padX * 2 + actors.length * colWidth);
  const lifelineEndY = rowStartY + messages.length * rowStep + 26;
  const height = lifelineEndY + actorH + 28;

  const actorX = new Map();
  actors.forEach((a, i) => {
    actorX.set(a.id, padX + i * colWidth + colWidth / 2);
  });

  const groupsMarkup = groups
    .map((g) => {
      const y1 = rowStartY + g.fromStep * rowStep - 24;
      const y2 = rowStartY + g.toStep * rowStep + 24;
      const x1 = 18;
      const w = width - 36;
      const tagW = Math.max(110, g.label.length * 6.8 + 20);
      return `
        <g>
          <rect class="seq-group-box" x="${x1}" y="${y1}" width="${w}" height="${y2 - y1}" rx="8" />
          <rect class="seq-group-tag" x="${x1}" y="${y1}" width="${tagW}" height="20" rx="5" />
          <text x="${x1 + 9}" y="${y1 + 13.5}" fill="var(--text-primary)" font-size="10.5" font-weight="700" font-family="var(--font-mono)">
            ${esc(g.label)}
          </text>
        </g>
      `;
    })
    .join("");

  const lifelinesMarkup = actors
    .map((a) => {
      const cx = actorX.get(a.id);
      return `<line class="seq-lifeline" x1="${cx}" y1="${topY + actorH}" x2="${cx}" y2="${lifelineEndY}" />`;
    })
    .join("");

  const activationsMarkup = messages
    .map((m, idx) => {
      if (m.kind === "return") return "";
      const tx = actorX.get(m.to);
      if (tx === undefined) return "";
      const y = rowStartY + idx * rowStep - 8;
      return `<rect class="seq-activation" x="${tx - 5}" y="${y}" width="10" height="26" rx="2" />`;
    })
    .join("");

  const messagesMarkup = messages
    .map((m, idx) => {
      const x1 = actorX.get(m.from);
      const x2 = actorX.get(m.to);
      if (x1 === undefined || x2 === undefined) return "";
      const y = rowStartY + idx * rowStep;
      const isSelected = selectedEdgeId === m.id;
      const isReturn = m.kind === "return";
      const isSelf = m.from === m.to || m.kind === "self";
      const stroke = isSelected ? "var(--text-primary)" : isReturn ? "#71717a" : "#a1a1aa";
      const dash = isReturn ? 'stroke-dasharray="5 4"' : "";
      const marker = isSelected ? "url(#seq-arrow-active)" : isReturn ? "url(#seq-arrow-return)" : "url(#seq-arrow-call)";
      const numberedLabel = `${idx + 1}. ${m.label}`;

      if (isSelf) {
        const loopW = 54;
        const pathD = `M ${x1 + 5} ${y - 6} L ${x1 + loopW} ${y - 6} L ${x1 + loopW} ${y + 12} L ${x1 + 7} ${y + 12}`;
        return `
          <g class="seq-msg-row ${isSelected ? "selected" : ""}" data-edge-id="${esc(m.id)}">
            <rect class="seq-row-bg" x="14" y="${y - 22}" width="${width - 28}" height="44" rx="6" />
            <path class="seq-arrow" d="${pathD}" fill="none" stroke="${stroke}" stroke-width="2" marker-end="${marker}" />
            <text x="${x1 + loopW + 8}" y="${y + 4}" fill="var(--text-primary)" font-size="11.5" font-family="var(--font-mono)" font-weight="${isSelected ? "700" : "500"}">
              ${esc(numberedLabel)}
            </text>
          </g>
        `;
      }

      const dir = x2 > x1 ? 1 : -1;
      const startX = x1 + dir * 6;
      const endX = x2 - dir * 8;
      const midX = (startX + endX) / 2;

      return `
        <g class="seq-msg-row ${isSelected ? "selected" : ""}" data-edge-id="${esc(m.id)}">
          <rect class="seq-row-bg" x="14" y="${y - 22}" width="${width - 28}" height="44" rx="6" />
          <line class="seq-arrow" x1="${startX}" y1="${y + 4}" x2="${endX}" y2="${y + 4}" stroke="${stroke}" stroke-width="2" ${dash} marker-end="${marker}" />
          <rect x="${midX - Math.min(260, numberedLabel.length * 3.4 + 12)}" y="${y - 16}" width="${Math.min(520, numberedLabel.length * 6.8 + 24)}" height="18" rx="4" fill="var(--bg-canvas)" />
          <text x="${midX}" y="${y - 3}" text-anchor="middle" fill="${isReturn ? "var(--text-secondary)" : "var(--text-primary)"}" font-size="11.5" font-family="var(--font-mono)" font-weight="${isSelected ? "700" : "500"}">
            ${esc(numberedLabel)}
          </text>
        </g>
      `;
    })
    .join("");

  const actorCards = (yPos) =>
    actors
      .map((a) => {
        const cx = actorX.get(a.id);
        const x = cx - actorW / 2;
        const stroke = COLOR_MAP[a.color] || "#71717a";
        const isSelected = selectedNodeId === a.id;
        return `
          <g class="diag-node ${isSelected ? "selected" : ""}" data-node-id="${esc(a.id)}">
            <rect class="node-card" x="${x}" y="${yPos}" width="${actorW}" height="${actorH}" rx="9"
              fill="var(--bg-surface)" stroke="${stroke}" stroke-width="${isSelected ? 2.5 : 1.5}" />
            <rect x="${x}" y="${yPos}" width="${actorW}" height="4" rx="2" fill="${stroke}" />
            <text x="${cx}" y="${yPos + 23}" text-anchor="middle" fill="var(--text-primary)" font-size="12" font-weight="700">
              ${esc(a.title)}
            </text>
            <text x="${cx}" y="${yPos + 40}" text-anchor="middle" fill="var(--text-secondary)" font-size="10" font-family="var(--font-mono)">
              ${esc(a.sub.slice(0, 23))}
            </text>
          </g>
        `;
      })
      .join("");

  const widthPct = Math.round(zoom * 100);

  return `
    <svg class="diagram-svg" style="width:${widthPct}%;min-width:${Math.round(width * zoom * 0.75)}px;" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(diagram.title)}">
      <defs>
        <marker id="seq-arrow-call" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#a1a1aa" />
        </marker>
        <marker id="seq-arrow-return" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="#71717a" stroke-width="1.6" />
        </marker>
        <marker id="seq-arrow-active" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7.5" markerHeight="7.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#e4e4e7" />
        </marker>
      </defs>
      ${groupsMarkup}
      ${lifelinesMarkup}
      ${activationsMarkup}
      ${messagesMarkup}
      ${actorCards(topY)}
      ${actorCards(lifelineEndY)}
    </svg>
  `;
}

export function renderInteractiveDiagram({ diagram, selectedNodeId, selectedEdgeId, zoom = 1 }) {
  if (diagram.kind === "sequence") {
    return renderSequenceDiagram({ diagram, selectedNodeId, selectedEdgeId, zoom });
  }
  return renderArchitectureDiagram({ diagram, selectedNodeId, selectedEdgeId, zoom });
}

/**
 * Generates an interactive 3-column orthogonal SVG diagram for any Module's
 * Inbound Callers -> This Module -> Outbound Callees.
 */
export function buildModuleFlowDiagram(mod, allModules) {
  const byId = new Map(allModules.map((m) => [m.id, m]));
  const inCount = Math.max(1, mod.inboundCallers.length);
  const outCount = Math.max(1, mod.outboundCallees.length);
  const maxRows = Math.max(inCount, outCount, 2);
  const rowH = 84;
  const height = Math.max(300, 86 + maxRows * rowH);

  const nodes = [];
  const edges = [];

  mod.inboundCallers.forEach((edge, i) => {
    const target = byId.get(edge.target);
    const id = `in-${i}`;
    nodes.push({
      id,
      x: 34,
      y: 78 + i * rowH,
      w: 220,
      h: 62,
      title: target ? `${target.code}: ${target.name.split(",")[0]}` : edge.target,
      sub: edge.label,
      color: target?.color || "sky",
      file: target?.files?.[0] || "",
      jumpModuleId: target?.id || null,
    });
    edges.push({
      id: `ein-${i}`,
      from: id,
      to: "center",
      label: edge.label,
      shortLabel: edge.label.split("(")[0],
      payload: edge.payload,
      returns: `Processed inside ${mod.code}`,
      color: "#8c8c96",
    });
  });

  nodes.push({
    id: "center",
    x: 360,
    y: Math.round(height / 2 - 42),
    w: 240,
    h: 84,
    title: `${mod.code} • ${mod.name.split(",")[0]}`,
    sub: `${mod.files.length} files • ${mod.tables.length} models`,
    color: mod.color,
    file: mod.files[0] || "",
  });

  mod.outboundCallees.forEach((edge, i) => {
    const target = byId.get(edge.target);
    const id = `out-${i}`;
    nodes.push({
      id,
      x: 706,
      y: 78 + i * rowH,
      w: 220,
      h: 62,
      title: target ? `${target.code}: ${target.name.split(",")[0]}` : edge.target,
      sub: edge.label,
      color: target?.color || "emerald",
      file: target?.files?.[0] || "",
      jumpModuleId: target?.id || null,
    });
    edges.push({
      id: `eout-${i}`,
      from: "center",
      to: id,
      label: edge.label,
      shortLabel: edge.label.split("(")[0],
      payload: edge.payload,
      returns: `Handled by ${target ? target.code : edge.target}`,
      color: "#a1a1aa",
    });
  });

  return {
    id: `mod-${mod.id}`,
    kind: "architecture",
    title: `${mod.code} Communication Wiring`,
    width: 960,
    height,
    lanes: [
      { title: "Inbound Callers", subtitle: "Trigger this module", x: 18, w: 252 },
      { title: `${mod.code} Core`, subtitle: mod.layer, x: 344, w: 272 },
      { title: "Outbound Callees", subtitle: "Called by this module", x: 690, w: 252 },
    ],
    nodes,
    edges,
  };
}
