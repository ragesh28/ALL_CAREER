export function workflowPaths(steps) {
  const indexById = new Map(steps.map((step, index) => [step?.id, index]).filter(([id]) => id != null));
  const paths = new Map();
  const pathByIndex = [];
  const next = [];
  const previous = [];
  for (const [index, step] of steps.entries()) {
    if (!step) continue;
    const parentId = step.branchParentId || step.branchForStepId;
    const key = step.branchId ? 'recorded:' + step.branchId : parentId ? 'legacy:' + parentId : null;
    if (!paths.has(key)) {
      paths.set(key, { indices: [], parent: indexById.get(parentId), recorded: Boolean(step.branchId) });
    }
    const path = paths.get(key);
    const last = path.indices.at(-1);
    if (last !== undefined) {
      next[last] = index;
      previous[index] = last;
    }
    path.indices.push(index);
    pathByIndex[index] = path;
  }
  const branches = new Map();
  for (const path of paths.values()) {
    if (path.parent === undefined) continue;
    if (!branches.has(path.parent)) branches.set(path.parent, []);
    branches.get(path.parent).push(path);
  }
  return { indexById, pathByIndex, next, previous, branches, first: paths.get(null)?.indices[0] };
}

// Select only the recorded alternatives leading to a test or recording checkpoint.
export function checkpointBranches(graph, checkpoint) {
  const selected = new Map();
  let path = graph.pathByIndex[checkpoint];
  while (path?.parent !== undefined) {
    if (selected.has(path.parent)) throw new Error('This branch has a circular connection.');
    selected.set(path.parent, path.indices[0]);
    path = graph.pathByIndex[path.parent];
  }
  return selected;
}

export function workflowGraphLayout(steps) {
  const graph = workflowPaths(steps);
  const links = [];
  const outgoing = steps.map(() => []);
  function connect(from, to, kind) {
    if (to === undefined || from === to || outgoing[from].some(link => link.to === to)) return;
    const link = { from, to, kind };
    links.push(link);
    outgoing[from].push(link);
  }

  for (const [index, step] of steps.entries()) {
    if (!step) continue;
    if (step.type === 'branch_if') {
      connect(index, graph.indexById.get(step.thenStepId), 'condition');
      connect(index, graph.indexById.get(step.elseStepId), 'branch');
    } else if (!step.stopAfter && !['skip_job', 'stop', 'full_end'].includes(step.type) &&
               !['skip_job', 'stop'].includes(step.action)) {
      connect(index, graph.indexById.get(step.connectTo) ?? graph.next[index], 'main');
    }
    if (step.onError === 'branch') connect(index, graph.indexById.get(step.branchStepId), 'failure');
    for (const path of graph.branches.get(index) || []) {
      connect(index, path.indices[0], path.recorded ? 'branch' : 'failure');
    }
  }

  const positions = new Map();
  const forks = [];
  let row = 0;
  function placeTrack(start, column) {
    if (start === undefined || positions.has(start)) return;
    let index = start;
    while (index !== undefined && !positions.has(index)) {
      positions.set(index, { column, row });
      const [primary, ...branches] = outgoing[index];
      for (const branch of branches) forks.push({ index: branch.to, column: column + 1 });
      // A branch with no main continuation still gets a separate lane.
      if (primary?.kind === 'branch' || primary?.kind === 'failure') {
        forks.push({ index: primary.to, column: column + 1 });
        break;
      }
      index = primary?.to;
      column++;
    }
    row++;
  }
  let forkIndex = 0;
  function placeForks() {
    while (forkIndex < forks.length) {
      const fork = forks[forkIndex++];
      placeTrack(fork.index, fork.column);
    }
  }
  placeTrack(graph.first, 0);
  placeForks();
  for (const index of steps.keys()) {
    if (!steps[index]) continue;
    placeTrack(index, 0);
    placeForks();
  }

  const cardWidth = 204;
  const cardHeight = 108;
  const columnGap = 58;
  const rowGap = 48;
  const padding = 28;
  // Use the saved connections to position the cards and the runnable connections to draw the lines.
  const liveLinks = [];
  const outputs = new Set();
  const inputs = new Set();
  for (const link of links) {
    if (steps[link.from].disabled) continue;
    let to = link.to;
    const via = new Set();
    while (steps[to]?.disabled && !via.has(to)) {
      via.add(to);
      to = graph.next[to];
    }
    if (!steps[to] || steps[to].disabled || to === link.from) continue;
    if (liveLinks.some(edge => edge.from === link.from && edge.to === to)) continue;
    liveLinks.push({ ...link, to, via: [...via] });
    inputs.add(to);
    outputs.add(link.from);
  }
  const nodesByIndex = steps.map((step, index) => {
    if (!step) return null;
    const { column, row } = positions.get(index);
    return {
      step, index, branch: graph.pathByIndex[index]?.parent !== undefined || row > 0,
      x: padding + column * (cardWidth + columnGap),
      y: padding + row * (cardHeight + rowGap),
      hasInput: inputs.has(index),
      hasOutput: outputs.has(index),
    };
  });
  const edges = liveLinks.map(link => {
    const from = nodesByIndex[link.from];
    const to = nodesByIndex[link.to];
    const x1 = from.x + cardWidth;
    const y1 = from.y + cardHeight / 2;
    const x2 = to.x;
    const y2 = to.y + cardHeight / 2;
    if (link.via.length && x2 > x1) {
      const top = Math.min(from.y, to.y, ...link.via.map(index => nodesByIndex[index].y)) - 16;
      const turn = Math.min(columnGap / 2, (x2 - x1) / 2);
      const curve = `M ${x1} ${y1} C ${x1 + turn} ${y1}, ${x1} ${top}, ${x1 + turn} ${top} H ${x2 - turn} C ${x2} ${top}, ${x2 - turn} ${y2}, ${x2} ${y2}`;
      return { ...link, curve };
    }
    const length = Math.max(22, (x2 - x1) / 2);
    const detour = Math.max(from.y, to.y) + cardHeight + 18;
    const curve = x2 > x1
      ? `M ${x1} ${y1} C ${x1 + length} ${y1}, ${x2 - length} ${y2}, ${x2} ${y2}`
      : `M ${x1} ${y1} C ${x1 + 24} ${y1}, ${x1 + 24} ${detour}, ${x1} ${detour} H ${x2} C ${x2 - 24} ${detour}, ${x2 - 24} ${y2}, ${x2} ${y2}`;
    return { ...link, curve };
  });
  const nodes = nodesByIndex.filter(Boolean);
  return {
    nodes, edges, cardWidth, cardHeight,
    width: Math.max(0, ...nodes.map(node => node.x + cardWidth)) + padding,
    height: Math.max(0, ...nodes.map(node => node.y + cardHeight)) + padding,
  };
}
