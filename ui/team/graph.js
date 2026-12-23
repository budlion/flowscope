const SVG_NS = 'http://www.w3.org/2000/svg';
const CANVAS_W = 760;
const CANVAS_H = 924;

const ICON_PATHS = {
  checkCircle: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-13 .2 2.6 2.6 5.4-5.6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
  next: 'm9 5 7 7-7 7',
  route: 'M5 12h14m-5-5 5 5-5 5',
  nodes:
    'm8 6 4 1.7m3.5 3 .7 4M8 8l5 8M8.5 6A2.5 2.5 0 1 1 3.5 6a2.5 2.5 0 1 1 5 0Zm9.5 3a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm1 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  inspect: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0Zm-2 5L21 21M8 11l1.6 1.6 3.7-4',
  play: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM10 8.5v7l5.5-3.5Z',
};

const STAGES = [
  { id: 'lead', title: '超级节点', kind: 'master', symbol: 'r6-emblem' },
  { id: 'pm', title: '产品经理', kind: 'hex', symbol: 'r6-product' },
  { id: 'design', title: '设计师', kind: 'hex', symbol: 'r6-design' },
  { id: 'approve', title: '方案批准', kind: 'slot', icon: 'checkCircle' },
  { id: 'tech', title: '技术负责人', kind: 'hex', symbol: 'r6-tech' },
  { id: 'handoff', title: '界面交接', kind: 'slot', icon: 'route' },
  { id: 'core', title: '核心开发', kind: 'hex', symbol: 'r6-claude' },
  { id: 'ui', title: '界面开发', kind: 'hex', symbol: 'r6-agy' },
  { id: 'integrate', title: '集成候选', kind: 'slot', icon: 'nodes' },
  { id: 'qa', title: '质量验收', kind: 'hex', symbol: 'r6-qa' },
  { id: 'review', title: '设计复核', kind: 'hex', icon: 'inspect' },
  { id: 'release', title: '发布决定', kind: 'slot', icon: 'play' },
];

const STAGE_TITLE = Object.fromEntries(STAGES.map((stage) => [stage.id, stage.title]));

const BASE_EDGES = [
  {
    id: 'lead-pm',
    from: 'lead',
    to: 'pm',
    label: '派发',
    d: 'M 380 126 V 136 Q 380 148 366 148 H 218 Q 204 148 204 164',
    tip: [204, 163, 90],
  },
  {
    id: 'pm-design',
    from: 'pm',
    to: 'design',
    label: '需求场景',
    d: 'M 251 220 H 506',
    tip: [505, 220, 0],
  },
  {
    id: 'pm-approve',
    from: 'pm',
    to: 'approve',
    label: '方案版本',
    d: 'M 204 273 V 292 Q 204 310 222 310 H 301',
    tip: [300, 310, 0],
  },
  {
    id: 'design-approve',
    from: 'design',
    to: 'approve',
    label: '设计入稿',
    d: 'M 556 273 V 292 Q 556 310 538 310 H 459',
    tip: [460, 310, 180],
  },
  {
    id: 'approve-tech',
    from: 'approve',
    to: 'tech',
    label: '批准范围',
    d: 'M 362 333 V 342 Q 362 354 348 354 H 218 Q 204 354 204 372',
    tip: [204, 371, 90],
  },
  {
    id: 'approve-handoff',
    from: 'approve',
    to: 'handoff',
    label: '批准版本',
    d: 'M 398 333 V 342 Q 398 354 412 354 H 526 Q 540 354 540 402',
    tip: [540, 401, 90],
  },
  {
    id: 'design-handoff',
    from: 'design',
    to: 'handoff',
    label: '设计稿',
    d: 'M 603 220 H 670 Q 690 220 690 240 V 408 Q 690 428 670 428 H 635',
    tip: [636, 428, 180],
  },
  {
    id: 'tech-handoff',
    from: 'tech',
    to: 'handoff',
    label: '接口契约',
    d: 'M 251 428 H 477',
    tip: [476, 428, 0],
  },
  {
    id: 'tech-core',
    from: 'tech',
    to: 'core',
    label: '技术方案',
    d: 'M 204 481 V 528',
    tip: [204, 527, 90],
  },
  {
    id: 'handoff-ui',
    from: 'handoff',
    to: 'ui',
    label: '交接签收',
    d: 'M 556 451 V 528',
    tip: [556, 527, 90],
  },
  {
    id: 'core-integrate',
    from: 'core',
    to: 'integrate',
    label: '核心产物',
    d: 'M 204 637 V 656 Q 204 674 222 674 H 301',
    tip: [300, 674, 0],
  },
  {
    id: 'ui-integrate',
    from: 'ui',
    to: 'integrate',
    label: '界面产物',
    d: 'M 556 637 V 656 Q 556 674 538 674 H 459',
    tip: [460, 674, 180],
  },
  {
    id: 'integrate-qa',
    from: 'integrate',
    to: 'qa',
    label: '候选版本',
    d: 'M 362 697 V 707 Q 362 719 348 719 H 218 Q 204 719 204 738',
    tip: [204, 737, 90],
  },
];

const PARALLEL_EDGES = [
  {
    id: 'integrate-review',
    from: 'integrate',
    to: 'review',
    label: '并行复核',
    d: 'M 398 697 V 707 Q 398 719 412 719 H 542 Q 556 719 556 738',
    tip: [556, 737, 90],
  },
  {
    id: 'qa-release',
    from: 'qa',
    to: 'release',
    label: '验收通过',
    d: 'M 204 847 V 866 Q 204 884 222 884 H 301',
    tip: [300, 884, 0],
  },
  {
    id: 'review-release',
    from: 'review',
    to: 'release',
    label: '复核通过',
    d: 'M 556 847 V 866 Q 556 884 538 884 H 459',
    tip: [460, 884, 180],
  },
];

const SERIAL_EDGES = [
  {
    id: 'qa-review',
    from: 'qa',
    to: 'review',
    label: '质量通过后',
    d: 'M 251 794 H 506',
    tip: [505, 794, 0],
  },
  {
    id: 'review-release',
    from: 'review',
    to: 'release',
    label: '复核通过',
    d: 'M 556 847 V 866 Q 556 884 538 884 H 459',
    tip: [460, 884, 180],
  },
];

// Narrow paths preserve fixed-size targets and the same dependency IDs.
const COMPACT = {
  'lead-pm': ['M380 126 V136 Q380 148 368 148 H300 Q288 148 288 164', 288, 163, 90],
  'pm-design': ['M335 220 H422', 421, 220, 0],
  'pm-approve': ['M288 273 V298 Q288 310 300 310 H324', 323, 310, 0],
  'design-approve': ['M472 273 V298 Q472 310 460 310 H436', 437, 310, 180],
  'approve-tech': ['M362 333 V342 Q362 354 350 354 H300 Q288 354 288 372', 288, 371, 90],
  'approve-handoff': ['M398 333 V342 Q398 354 410 354 H460 Q472 354 472 402', 472, 401, 90],
  'design-handoff': ['M519 220 Q539 220 539 238 V406 Q539 428 528 428', 530, 428, 180],
  'tech-handoff': ['M335 428 H416', 415, 428, 0],
  'tech-core': ['M288 481 V528', 288, 527, 90],
  'handoff-ui': ['M472 451 V528', 472, 527, 90],
  'core-integrate': ['M288 637 V662 Q288 674 300 674 H324', 323, 674, 0],
  'ui-integrate': ['M472 637 V662 Q472 674 460 674 H436', 437, 674, 180],
  'integrate-qa': ['M362 697 V707 Q362 719 350 719 H300 Q288 719 288 738', 288, 737, 90],
  'integrate-review': ['M398 697 V707 Q398 719 410 719 H460 Q472 719 472 738', 472, 737, 90],
  'qa-review': ['M335 794 H422', 421, 794, 0],
  'qa-release': ['M288 847 V872 Q288 884 300 884 H324', 323, 884, 0],
  'review-release': ['M472 847 V872 Q472 884 460 884 H436', 437, 884, 180],
};

const URGENT_RE =
  /需核对|待核实|需返工|返工|失败|驳回|阻断|阻塞|异常|冲突|待你|待确认|待签收|等回执|待决定/;
const ACTIVE_RE =
  /进行中|开发中|执行中|处理中|评审中|复核中|验收中|测试中|运行中|监听中|工作中|已就绪|可集成/;
const DONE_RE =
  /已通过|已批准|已完成|已交付|已确认|已签收|已发布|已合并|已集成|已定义|已归档|方案|Codex|通过|完成/;
const LATER_RE =
  /^$|未开始|待开始|待触发|待上游|待前置|待设计|待批准|待出稿|待集成|待核对|待发布|待验收|待复核|准备中|排队中|等待/;

const hostIds = new WeakMap();
let nextHostId = 1;

function getHostId(host) {
  let id = hostIds.get(host);
  if (!id) {
    id = nextHostId++;
    hostIds.set(host, id);
  }
  return id;
}

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl(doc, tag, attrs = {}) {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined && value !== null) {
      node.setAttribute(key, String(value));
    }
  }
  return node;
}

function classifyStatus(label) {
  const text = String(label || '').trim();
  if (URGENT_RE.test(text)) return 'urgent';
  if (ACTIVE_RE.test(text)) return 'active';
  if (DONE_RE.test(text)) return 'done';
  if (LATER_RE.test(text)) return 'later';
  return 'ready';
}

function makeSymbolIcon(doc, symbolId, size, className) {
  const svg = svgEl(doc, 'svg', {
    class: className,
    width: size,
    height: size,
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.appendChild(
    svgEl(doc, 'use', {
      href: `#${symbolId}`,
      width: '100%',
      height: '100%',
    }),
  );
  return svg;
}

function makeStrokeIcon(doc, iconKey, size, className) {
  const svg = svgEl(doc, 'svg', {
    class: className,
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.8',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.appendChild(svgEl(doc, 'path', { d: ICON_PATHS[iconKey] || ICON_PATHS.checkCircle }));
  return svg;
}

function makeHexGem(doc, hostId, stageId, isMaster, isUrgent) {
  const svg = svgEl(doc, 'svg', {
    class: 'rc6g-gem',
    viewBox: '0 0 100 114',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  if (isMaster) {
    svg.appendChild(svgEl(doc, 'use', { href: '#r6-hub', width: '100', height: '114' }));
    return svg;
  }

  const gradId = `rc6g-pearl-${hostId}-${stageId}`;
  const defs = svgEl(doc, 'defs');
  const grad = svgEl(doc, 'linearGradient', {
    id: gradId,
    x1: '0.35',
    x2: '0.6',
    y2: '1',
  });
  grad.appendChild(svgEl(doc, 'stop', { class: 'rc6g-stop-ice', offset: '0' }));
  grad.appendChild(svgEl(doc, 'stop', { class: 'rc6g-stop-facet', offset: '1' }));
  defs.appendChild(grad);
  svg.appendChild(defs);

  if (isUrgent) {
    svg.appendChild(
      svgEl(doc, 'use', {
        class: 'rc6g-gem-warn',
        href: '#r6-hex',
        transform: 'translate(-4 -4.48) scale(1.08)',
      }),
    );
  }

  svg.appendChild(svgEl(doc, 'use', { class: 'rc6g-gem-depth', href: '#r6-hex', y: '2.4' }));
  svg.appendChild(svgEl(doc, 'use', { class: 'rc6g-gem-body', href: '#r6-hex' }));
  svg.appendChild(
    svgEl(doc, 'use', {
      class: 'rc6g-gem-inner',
      href: '#r6-hex',
      transform: 'translate(2.85 3.18) scale(0.943)',
      fill: `url(#${gradId})`,
    }),
  );
  svg.appendChild(
    svgEl(doc, 'use', {
      class: 'rc6g-gem-ref',
      href: '#r6-hex',
      transform: 'translate(4 4.5) scale(0.92)',
    }),
  );

  return svg;
}

function makeImpactHalo(doc) {
  const svg = svgEl(doc, 'svg', {
    class: 'rc6g-halo',
    viewBox: '0 0 100 114',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.appendChild(
    svgEl(doc, 'use', {
      href: '#r6-hex',
      transform: 'translate(-5 -5.7) scale(1.1)',
    }),
  );
  return svg;
}

function buildEdgeState(edge, tones, selectedStage, impactedSet) {
  const fromTone = tones[edge.from];
  const toTone = tones[edge.to];
  let kind = 'ready';

  if (impactedSet.has(edge.from) || impactedSet.has(edge.to)) {
    kind = 'impact';
  } else if (toTone === 'urgent') {
    kind = 'warn';
  } else if (fromTone === 'later' || toTone === 'later') {
    kind = 'later';
  }

  const marked = Boolean(selectedStage && (selectedStage === edge.from || selectedStage === edge.to));
  return { kind, marked };
}

function attachPan(port) {
  let activePointer = null;
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;

  port.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    if (event.target && typeof event.target.closest === 'function' && event.target.closest('button'))
      return;
    activePointer = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    startLeft = port.scrollLeft;
    startTop = port.scrollTop;
    port.classList.add('rc6g-panning');
    if (typeof port.setPointerCapture === 'function') {
      port.setPointerCapture(event.pointerId);
    }
  });

  port.addEventListener('pointermove', (event) => {
    if (event.pointerId !== activePointer) return;
    port.scrollLeft = startLeft - (event.clientX - startX);
    port.scrollTop = startTop - (event.clientY - startY);
  });

  const endPan = (event) => {
    if (event.pointerId !== activePointer) return;
    activePointer = null;
    port.classList.remove('rc6g-panning');
    if (typeof port.releasePointerCapture === 'function' && port.hasPointerCapture?.(event.pointerId)) {
      port.releasePointerCapture(event.pointerId);
    }
  };

  port.addEventListener('pointerup', endPan);
  port.addEventListener('pointercancel', endPan);
}

function makeLegend(doc, mode) {
  const bar = el(doc, 'div', 'rc6g-legend');
  bar.setAttribute('role', 'note');

  const modePill = el(
    doc,
    'span',
    'rc6g-mode-pill',
    mode === 'serial' ? '串行：先质量后设计' : '并行：设计与质量并行',
  );
  bar.appendChild(modePill);

  const items = [
    ['rc6g-swatch-ready', '已就绪 / 进行中'],
    ['rc6g-swatch-later', '待上游'],
    ['rc6g-swatch-impact', '变更影响'],
  ];

  for (const [cls, text] of items) {
    const item = el(doc, 'span', 'rc6g-legend-item');
    item.appendChild(el(doc, 'i', `rc6g-swatch ${cls}`));
    item.appendChild(el(doc, 'span', '', text));
    bar.appendChild(item);
  }

  return bar;
}

export function drawGraph(host, states, selected, impacted, select) {
  if (!host) return;

  const doc = host.ownerDocument || document;
  const st = states && typeof states === 'object' ? states : {};
  const mode = st.mode === 'serial' ? 'serial' : 'parallel';
  const selectedStage = typeof selected === 'string' ? selected : '';
  const impactedSet = new Set(
    Array.isArray(impacted)
      ? impacted
      : impacted && typeof impacted[Symbol.iterator] === 'function'
        ? impacted
        : [],
  );
  const onSelect = typeof select === 'function' ? select : null;
  const hostId = getHostId(host);

  const prevPort = host.querySelector('.rc6g-port');
  const prevScrollLeft = prevPort ? prevPort.scrollLeft : 0;
  const prevScrollTop = prevPort ? prevPort.scrollTop : 0;
  const activeEl = doc.activeElement;
  const prevFocusKey =
    activeEl && host.contains(activeEl) && activeEl.dataset ? activeEl.dataset.focusKey || '' : '';

  const labels = {};
  const tones = {};
  for (const stage of STAGES) {
    const raw = st[stage.id];
    labels[stage.id] = raw === undefined || raw === null ? '' : String(raw);
    tones[stage.id] = classifyStatus(labels[stage.id]);
  }

  const edges = BASE_EDGES.concat(mode === 'serial' ? SERIAL_EDGES : PARALLEL_EDGES);

  const root = el(doc, 'div', `rc6g rc6g-mode-${mode}`);
  root.setAttribute('role', 'region');
  root.setAttribute(
    'aria-label',
    mode === 'serial' ? '团队协作流程图（先质量后设计）' : '团队协作流程图（设计与质量并行）',
  );

  const port = el(doc, 'div', 'rc6g-port');
  port.setAttribute('tabindex', '-1');
  attachPan(port);

  const canvas = el(doc, 'div', 'rc6g-canvas');
  const compact = host.clientWidth < 680;
  root.classList.toggle('rc6g-compact', compact);

  const wireSvg = svgEl(doc, 'svg', {
    class: 'rc6g-wires',
    viewBox: `0 0 ${CANVAS_W} ${CANVAS_H}`,
    width: CANVAS_W,
    height: CANVAS_H,
    'aria-hidden': 'true',
    focusable: 'false',
  });

  const tagFrag = doc.createDocumentFragment();

  for (const edge of edges) {
    const { kind, marked } = buildEdgeState(edge, tones, selectedStage, impactedSet);
    const stateClasses = `rc6g-state-${kind}${marked ? ' rc6g-marked' : ''}`;

    wireSvg.appendChild(
      svgEl(doc, 'path', {
        class: `rc6g-wire ${stateClasses}`,
        d: compact ? COMPACT[edge.id][0] : edge.d,
      }),
    );

    const [tx, ty, angle] = compact ? COMPACT[edge.id].slice(1) : edge.tip;
    const transform = angle ? `translate(${tx} ${ty}) rotate(${angle})` : `translate(${tx} ${ty})`;
    wireSvg.appendChild(
      svgEl(doc, 'polygon', {
        class: `rc6g-tip ${stateClasses}`,
        points: '-4.5,-4.5 4.5,0 -4.5,4.5 -2.88,0',
        transform,
      }),
    );

    const fromName = STAGE_TITLE[edge.from] || edge.from;
    const toName = STAGE_TITLE[edge.to] || edge.to;
    const depText = `${fromName} → ${toName} · ${edge.label}`;

    const tagBtn = el(doc, 'button', `rc6g-tag rc6g-tag-${edge.id} ${stateClasses}`, edge.label);
    tagBtn.type = 'button';
    tagBtn.dataset.edge = edge.id;
    tagBtn.dataset.from = edge.from;
    tagBtn.dataset.to = edge.to;
    tagBtn.dataset.focusKey = `edge:${edge.id}`;
    tagBtn.title = depText;
    tagBtn.setAttribute('aria-label', `${depText}，选择${toName}`);
    tagBtn.addEventListener('click', () => {
      if (onSelect) onSelect(edge.to, { from: edge.from, label: edge.label });
    });
    tagFrag.appendChild(tagBtn);
  }

  canvas.appendChild(wireSvg);
  canvas.appendChild(tagFrag);

  for (const stage of STAGES) {
    const statusText = labels[stage.id];
    const changed =
      prevPort && prevPort.querySelector('[data-stage="' + stage.id + '"]')?.dataset.status !== statusText;
    function markProgress(button) {
      button.dataset.status = statusText;
      if (changed) button.classList.add('rc6g-updated');
    }
    const tone = tones[stage.id];
    const isSelected = selectedStage === stage.id;
    const isImpacted = impactedSet.has(stage.id);
    const isUrgent = tone === 'urgent';
    const isActiveOrDone = tone === 'active' || tone === 'done';
    const isLater = tone === 'later';

    const ariaParts = [stage.title];
    if (statusText) ariaParts.push(statusText);
    if (isImpacted) ariaParts.push('受变更影响');
    const summaryText = ariaParts.join('，');

    if (stage.kind === 'slot') {
      const classes = ['rc6g-slot', `rc6g-pos-${stage.id}`];
      if (isUrgent) classes.push('rc6g-urgent');
      if (isImpacted) classes.push('rc6g-impact');
      if (isLater) classes.push('rc6g-later');

      const btn = el(doc, 'button', classes.join(' '));
      btn.type = 'button';
      btn.dataset.stage = stage.id;
      markProgress(btn);
      btn.dataset.focusKey = `stage:${stage.id}`;
      btn.setAttribute('aria-pressed', String(isSelected));
      btn.setAttribute('aria-label', summaryText);
      btn.title = summaryText;

      const slotIconKey = stage.id === 'approve' && (isUrgent || isLater) ? 'clock' : stage.icon;
      btn.appendChild(makeStrokeIcon(doc, slotIconKey, 15, 'rc6g-slot-ic'));

      const body = el(doc, 'span', 'rc6g-slot-body');
      body.appendChild(el(doc, 'b', 'rc6g-slot-title', stage.title));
      body.appendChild(el(doc, 'small', 'rc6g-slot-status', statusText));
      btn.appendChild(body);

      btn.appendChild(makeStrokeIcon(doc, 'next', 13, 'rc6g-slot-next'));

      btn.addEventListener('click', () => {
        if (onSelect) onSelect(stage.id);
      });
      canvas.appendChild(btn);
      continue;
    }

    const isMaster = stage.kind === 'master';
    const classes = ['rc6g-node', `rc6g-pos-${stage.id}`];
    if (isMaster) classes.push('rc6g-master');
    if (isUrgent && !isMaster) classes.push('rc6g-urgent');
    if (isActiveOrDone && !isMaster) classes.push('rc6g-on');
    if (isLater && !isMaster) classes.push('rc6g-later');
    if (isImpacted) classes.push('rc6g-impact');

    const btn = el(doc, 'button', classes.join(' '));
    btn.type = 'button';
    btn.dataset.stage = stage.id;
    markProgress(btn);
    btn.dataset.focusKey = `stage:${stage.id}`;
    btn.setAttribute('aria-pressed', String(isSelected));
    btn.setAttribute('aria-label', summaryText);
    btn.title = summaryText;

    btn.appendChild(makeHexGem(doc, hostId, stage.id, isMaster, isUrgent && !isMaster));
    if (isImpacted) {
      btn.appendChild(makeImpactHalo(doc));
    }

    if (stage.symbol) {
      btn.appendChild(makeSymbolIcon(doc, stage.symbol, isMaster ? 31 : 24, 'rc6g-glyph'));
    } else if (stage.icon) {
      btn.appendChild(makeStrokeIcon(doc, stage.icon, 24, `rc6g-glyph rc6g-glyph-${stage.id}`));
    }

    btn.appendChild(el(doc, 'b', 'rc6g-node-title', stage.title));
    btn.appendChild(el(doc, 'small', 'rc6g-node-status', statusText));

    if (isUrgent && !isMaster) {
      const bang = el(doc, 'span', 'rc6g-bang', '!');
      bang.setAttribute('aria-hidden', 'true');
      btn.appendChild(bang);
    }

    btn.addEventListener('click', () => {
      if (onSelect) onSelect(stage.id);
    });
    canvas.appendChild(btn);
  }

  port.appendChild(canvas);
  root.appendChild(port);
  root.appendChild(makeLegend(doc, mode));

  host.replaceChildren(root);

  if (prevScrollLeft || prevScrollTop) {
    port.scrollLeft = prevScrollLeft;
    port.scrollTop = prevScrollTop;
  }

  if (prevFocusKey) {
    for (const btn of root.querySelectorAll('button')) {
      if (btn.dataset && btn.dataset.focusKey === prevFocusKey && typeof btn.focus === 'function') {
        btn.focus({ preventScroll: true });
        break;
      }
    }
  }
}
