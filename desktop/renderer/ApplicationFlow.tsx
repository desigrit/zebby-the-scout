import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { applicationFlow, type FlowNode } from "../../lib/application-flow";
import type { ApplicationOutcome } from "../../lib/application-types";

const barWidth = 7;
const colors = {
  Applied: "var(--activity-applied)",
  "Heard back": "var(--activity-heard-back)",
  "Interview scheduled": "var(--activity-interview)",
  "Offer received": "var(--activity-offer, #397dbe)",
  Rejected: "var(--activity-rejected)",
  Declined: "var(--activity-declined)",
};

type Branch = {
  node: FlowNode;
  depth: number;
  top: number;
  height: number;
  parent?: Branch;
  offset: number;
};

function layout(root: FlowNode) {
  const branches: Branch[] = [];
  let cursor = 0, columns = 0;
  const gap = 27;
  const scale = Math.min(30, 144 / Math.max(1, root.count));

  // Lay out endpoints in order, then centre each shared band over its children.
  // Allocating the space for labels at the leaves keeps every path uncrossed.
  function position(node: FlowNode, depth: number, parent?: Branch): Branch {
    const branch: Branch = { node, parent, depth, offset: 0, top: cursor, height: 0 };
    branches.push(branch);
    columns = Math.max(columns, depth);
    if (!node.children.length) {
      branch.height = Math.max(1.5, node.count * scale);
      cursor += branch.height + gap;
    } else {
      for (const child of node.children) {
        const next = position(child, depth + 1, branch);
        next.offset = branch.height;
        branch.height += next.height;
      }
      branch.top += (cursor - gap - branch.top - branch.height) / 2;
    }
    return branch;
  }
  position(root, 0);
  return { branches, columns, height: cursor - gap };
}

function isAncestor(ancestor: Branch, branch: Branch): boolean {
  for (let node: Branch | undefined = branch; node; node = node.parent) {
    if (ancestor === node) return true;
  }
  return false;
}

function diagramPath(branch: Branch, step: number) {
  if (!branch.parent) return;
  const end = branch.depth * step, start = end - step + barWidth, mid = (start + end) / 2;
  // Trace both edges so adjacent bands stay separate even on steep bends.
  const from = branch.parent.top + branch.offset;
  const { top: to, height } = branch;
  return `M${start} ${from} C${mid} ${from} ${mid} ${to} ${end} ${to}
    V${to + height} C${mid} ${to + height} ${mid} ${from + height} ${start} ${from + height} Z`;
}

export default function ApplicationFlow({ applications, total }: { applications: ApplicationOutcome[]; total: number }) {
  const chart = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<Branch>();
  const { branches, columns, height } = useMemo(() => layout(applicationFlow(applications)), [applications]);
  useLayoutEffect(() => {
    const figure = chart.current!;
    // Paint the full graph on the first frame. ResizeObserver handles later
    // changes to the pane, including sidebar toggles and window resizing.
    const style = getComputedStyle(figure);
    setWidth(figure.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(figure);
    return () => observer.disconnect();
  }, []);
  const active = selected && branches.includes(selected) ? selected : undefined;
  const step = (width - 137) / Math.max(1, columns);
  const count = applications.length;
  const scope = count === total ? `${count.toLocaleString()} ${count === 1 ? "application" : "applications"} · All time`
    : `${count.toLocaleString()} of ${total.toLocaleString()} applications`;

  return <figure className="application-activity application-flow" ref={chart} aria-label="Application flow, Sankey chart">
    <figcaption className="activity-caption">
      <span>Application flow</span>
      <span>{active ? active.node.detail || `${active.node.count.toLocaleString()} of ${count.toLocaleString()} · ${Math.round(active.node.count / count * 100)}%` : scope}</span>
    </figcaption>
    {count > 0 && <svg className="flow-chart" width="100%" height={height + 50} role="group" aria-label="Applications by stage">
      <g transform="translate(0 32)">
        {branches.map((branch) => {
          const { node, depth, top, parent } = branch, x = depth * step;
          const endpoint = !node.children.length;
          const labelX = endpoint ? x + barWidth + 9 : parent ? x + barWidth + 20 : x;
          const labelY = endpoint ? top + branch.height / 2 + 4 : top - 10;
          const muted = active && !isAncestor(active, branch) && !isAncestor(branch, active);
          const description = `${node.label}, ${node.count}${node.detail ? ", " + node.detail : ""}`;
          return <g key={depth + ":" + parent?.node.label + ":" + node.label} className="flow-branch" role="img" aria-label={description} tabIndex={0}
            data-muted={muted || undefined} data-active={branch === active || undefined} color={colors[node.status]}
            onMouseEnter={() => setSelected(branch)} onMouseLeave={() => setSelected(undefined)}
            onFocus={() => setSelected(branch)} onBlur={() => setSelected(undefined)}>
            {parent && <path className="flow-band" d={diagramPath(branch, step)} />}
            <rect x={x} y={top} width={barWidth} height={branch.height} rx={2} fill="currentColor" />
            <text x={labelX} y={labelY} textAnchor={parent && !endpoint ? "end" : "start"}>
              <tspan fontWeight={650}>{node.count.toLocaleString()}</tspan>
              <tspan dx="5">{node.label}</tspan>
            </text>
          </g>;
        })}
      </g>
    </svg>}
  </figure>;
}
