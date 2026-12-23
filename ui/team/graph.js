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
  { id: 'release', title: '发布', kind: 'slot', icon: 'play' },
];

const TOOLS = new Map([
  ['claude', 'Claude Code'],
  ['agy', 'Antigravity'],
]);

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
  'design-handoff': ['M519 220 Q534 220 534 238 V406 Q534 428 528 428', 530, 428, 180],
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

// Side branches use the free channels between rows. Keep the main path centred even
// if all extra roles sit on just one side. Coordinates are in the original SVG space.
function branches(items, edges, compact, serial) {
  const stages = [...STAGES];
  const links = [...edges];
  const count = new Map();
  const left = compact ? 288 : 204;
  const right = CANVAS_W - left;
  const gate = compact ? 52 : 76;
  // Side, centre y, incoming bus y, outgoing bus y, source ports, destination port.
  const routes = {
    pm: [-1, 142, 66, 220, [[327, 66]], [left - 47, 220]],
    design: [1, 116, 54, 184, [[left + 44, 202, 202]], [right + 34, 184]],
    tech: [-1, 346, 281, 410, [[380 - gate + 14, 288]], [left - 45, 410]],
    core: [-1, 504, 444, 568, [[left - 45, 444]], [left - 45, 568]],
    ui: [1, 514, 458, 576, [[right + 32, 451]], [right + 47, 576]],
    integrate: [
      -1,
      649,
      591,
      707,
      [
        [left - 47, 591],
        [right - 28, 624, 645],
      ],
      [380 - gate + 14, 696],
    ],
    qa: [-1, 790, 733, 852, [[380 - gate + 16, 696]], [left - 26, 837]],
    review: [
      1,
      722,
      660,
      782,
      serial ? [[left + 38, 768, 756]] : [[380 + gate - 12, 652]],
      [right + 45, 782],
    ],
    release: [
      1,
      856,
      800,
      917,
      [...(serial ? [] : [[left + 28, 835, 850]]), [right + 47, 800]],
      [380 + gate - 14, 906],
    ],
  };
  let gutter = 0;
  for (const role of Array.isArray(items) ? items.slice(0, 8) : []) {
    if (
      !role ||
      !Object.hasOwn(routes, role.before) ||
      !/^role_[a-z0-9_-]+$/i.test(role.id) ||
      stages.some((s) => s.id === role.id)
    )
      continue;
    const [side, y, enter, exit, ports, [tx, ty]] = routes[role.before];
    const lane = count.get(role.before) || 0;
    count.set(role.before, lane + 1);
    const x = 380 + side * ((compact ? 196 : 288) + lane * 122);
    gutter = Math.max(gutter, Math.abs(x - 380) + 65 - 380);
    stages.push({ id: role.id, title: role.title, kind: 'hex', icon: 'nodes', x, y });
    function connect(from, to, label, points, tagX, tagY) {
      const [px, py] = points.at(-2);
      const [endX, endY] = points.at(-1);
      const angle = (Math.atan2(endY - py, endX - px) * 180) / Math.PI;
      links.push({
        id: from + '-' + to,
        from,
        to,
        label,
        x: tagX,
        y: tagY,
        d: roundedRoute(points),
        tip: [endX, endY, angle],
      });
    }
    const upstream = edges.filter((edge) => edge.to === role.before);
    upstream.forEach(({ from }, index) => {
      const [sx, sy, via] = ports[index];
      const bx = x + (index - (upstream.length - 1) / 2) * 30;
      const gap = role.before === 'design' ? right - 60 : side < 0 ? left - 68 : right + 68;
      const head = via
        ? [
            [sx, sy],
            [sx, via],
            [gap, via],
            [gap, enter],
          ]
        : [
            [sx, sy],
            [sx, enter],
          ];
      // The compact design handoff passes just below the lead rather than under its icon.
      if (compact && role.before === 'design') head.splice(-1, 1, [gap, 137], [452, 137], [452, enter]);
      connect(from, role.id, '交接', [...head, [bx, enter], [bx, y - 51]], bx, Math.min(enter, y - 60));
    });
    const tail = [
      [x, y + 53],
      [x, exit],
      [tx, exit],
    ];
    if (ty !== exit) tail.push([tx, ty]);
    connect(role.id, role.before, '前置完成', tail, x, Math.min(exit, y + 60));
  }
  return { stages, links, gutter };
}

function roundedRoute(points) {
  const path = points.filter(([x, y], i) => !i || x !== points[i - 1][0] || y !== points[i - 1][1]);
  let d = 'M' + path[0].join(' ');
  for (let i = 1; i < path.length - 1; i++) {
    const [x, y] = path[i];
    const near = ([tx, ty]) => {
      const k = Math.min(0.5, 9 / Math.hypot(tx - x, ty - y));
      return [x + (tx - x) * k, y + (ty - y) * k].join(' ');
    };
    d += ' L' + near(path[i - 1]) + ' Q' + x + ' ' + y + ' ' + near(path[i + 1]);
  }
  return d + ' L' + path.at(-1).join(' ');
}

const URGENT_RE = /需核对|待核实|需返工|返工|失败|驳回|阻断|阻塞|异常|冲突|待你|待确认|待签收|等回执|待决定/;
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

  const focus = svgEl(doc, 'use', {
    class: 'r6-focus',
    href: '#r6-hex',
    transform: 'translate(-4 -4.48) scale(1.08)',
  });
  if (isMaster) {
    svg.appendChild(svgEl(doc, 'use', { href: '#r6-hub', width: '100', height: '114' }));
    svg.appendChild(focus);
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

  svg.appendChild(focus);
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
    if (
      event.target &&
      typeof event.target.closest === 'function' &&
      event.target.closest('button, .rc6g-hit')
    )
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

// Only store this display preference. The shell may disallow persistent storage.
const legendPreference = 'relaycomb.team.legend';
let legendOpen;
try {
  const stored = localStorage.getItem(legendPreference);
  if (stored === 'open' || stored === 'closed') legendOpen = stored === 'open';
} catch {}

function makeLegend(doc, mode, port, hostId, compact) {
  const bar = el(doc, 'div', 'rc6g-legend');
  const toggle = el(doc, 'button', 'rc6g-mode-pill');
  const key = el(doc, 'div', 'rc6g-legend-key');
  const description = mode === 'serial' ? '先质量后设计' : '并行复核';
  key.id = 'rc6g-key-' + hostId;
  toggle.type = 'button';
  toggle.dataset.focusKey = 'legend';
  toggle.setAttribute('aria-controls', key.id);
  toggle.append(el(doc, 'b', '', description), el(doc, 'span', '', '图例'), makeStrokeIcon(doc, 'next', 13));
  const setOpen = (open) => {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.title = (open ? '收起' : '展开') + '图例';
    key.hidden = !open;
  };
  setOpen(legendOpen ?? !compact);
  toggle.addEventListener('click', () => {
    const current = port.querySelector('[data-stage][aria-pressed="true"]');
    const before = port.getBoundingClientRect();
    const selected = current?.getBoundingClientRect();
    legendOpen = key.hidden;
    setOpen(legendOpen);
    try {
      localStorage.setItem(legendPreference, legendOpen ? 'open' : 'closed');
    } catch {}
    // Keep an already visible selection visible without recentering a panned map.
    if (legendOpen && selected && selected.top >= before.top && selected.bottom <= before.bottom) {
      const delta = selected.bottom + 12 - port.getBoundingClientRect().bottom;
      if (delta > 0) port.scrollTop += delta;
    }
  });
  bar.append(toggle, key);

  const items = [
    ['rc6g-swatch-ready', '就绪或运行中'],
    ['rc6g-swatch-later', '待上游'],
    ['rc6g-swatch-impact', '变更影响'],
  ];

  for (const [cls, text] of items) {
    const item = el(doc, 'span', 'rc6g-legend-item');
    item.appendChild(el(doc, 'i', `rc6g-swatch ${cls}`));
    item.appendChild(el(doc, 'span', '', text));
    key.appendChild(item);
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

  const compact = host.clientWidth < 680;
  const { stages, links, gutter } = branches(
    st.extra,
    BASE_EDGES.concat(mode === 'serial' ? SERIAL_EDGES : PARALLEL_EDGES),
    compact,
    mode === 'serial',
  );
  const names = new Map(stages.map((stage) => [stage.id, stage.title]));
  const flows = messages(host, st, names);
  const prevPort = host.querySelector('.rc6g-port');
  const prevScrollLeft = prevPort ? prevPort.scrollLeft : 0;
  const prevScrollTop = prevPort ? prevPort.scrollTop : 0;
  const activeEl = doc.activeElement;
  const prevFocusKey =
    activeEl && host.contains(activeEl) && activeEl.dataset ? activeEl.dataset.focusKey || '' : '';

  const labels = {};
  const tones = {};
  for (const stage of stages) {
    const raw = st[stage.id];
    labels[stage.id] = raw === undefined || raw === null ? '' : String(raw);
    tones[stage.id] = classifyStatus(labels[stage.id]);
  }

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
  canvas.style.width = CANVAS_W + gutter * 2 + 'px';
  canvas.style.setProperty('--rail-offset', gutter + 'px');
  root.classList.toggle('rc6g-compact', compact);

  const wireSvg = svgEl(doc, 'svg', {
    class: 'rc6g-wires',
    viewBox: `${-gutter} 0 ${CANVAS_W + gutter * 2} ${CANVAS_H}`,
    width: CANVAS_W + gutter * 2,
    height: CANVAS_H,
    'aria-hidden': 'true',
    focusable: 'false',
  });

  const tagFrag = doc.createDocumentFragment();

  for (const edge of links) {
    const { kind, marked } = buildEdgeState(edge, tones, selectedStage, impactedSet);
    const stateClasses = `rc6g-state-${kind}${marked ? ' rc6g-marked' : ''}`;

    const route = compact && COMPACT[edge.id];
    const d = route ? route[0] : edge.d;
    wireSvg.appendChild(
      svgEl(doc, 'path', {
        class: `rc6g-wire ${stateClasses}`,
        d,
      }),
    );

    const [tx, ty, angle] = route ? route.slice(1) : edge.tip;
    const transform = angle ? `translate(${tx} ${ty}) rotate(${angle})` : `translate(${tx} ${ty})`;
    wireSvg.appendChild(
      svgEl(doc, 'polygon', {
        class: `rc6g-tip ${stateClasses}`,
        points: '-4.5,-4.5 4.5,0 -4.5,4.5 -2.88,0',
        transform,
      }),
    );

    const fromName = names.get(edge.from);
    const toName = names.get(edge.to);
    const depText = `${fromName} → ${toName} · ${edge.label}`;

    const tagBtn = el(doc, 'button', `rc6g-tag rc6g-tag-${edge.id} ${stateClasses}`, edge.label);
    if (edge.x != null) {
      tagBtn.classList.add('rc6g-joint');
      locate(tagBtn, edge);
      tagBtn.replaceChildren();
    }
    tagBtn.type = 'button';
    tagBtn.dataset.edge = edge.id;
    tagBtn.dataset.from = edge.from;
    tagBtn.dataset.to = edge.to;
    tagBtn.dataset.focusKey = `edge:${edge.id}`;
    tagBtn.title = depText;
    tagBtn.setAttribute('aria-label', `${depText}，选择${toName}`);
    const hit = svgEl(doc, 'path', { class: 'rc6g-hit', d });
    wireSvg.appendChild(hit);
    const message = flows.bind(tagBtn, hit, edge);
    const receiver = message || edge;
    hit.addEventListener('click', () => tagBtn.click());
    tagBtn.addEventListener('click', () => {
      if (onSelect) onSelect(receiver.to, { from: receiver.from, label: receiver.label || edge.label });
    });
    tagFrag.appendChild(tagBtn);
  }

  canvas.appendChild(wireSvg);

  for (const stage of stages) {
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

    const assigned = st.assignments?.[stage.id];
    const tools = Array.isArray(assigned) ? [...new Set(assigned.filter((tool) => TOOLS.has(tool)))] : [];
    const ariaParts = [stage.title, ...tools.map((tool) => TOOLS.get(tool))];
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
      flows.bind(btn);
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

    if (stage.x != null) locate(btn, stage);
    flows.bind(btn);
    btn.appendChild(makeHexGem(doc, hostId, stage.id, isMaster, isUrgent && !isMaster));
    if (isImpacted) {
      btn.appendChild(makeImpactHalo(doc));
    }

    if (tools.length && (stage.x != null || stage.id === 'ui' || stage.id === 'core')) {
      const icons = el(doc, 'span', 'rc6g-glyph rc6g-tools');
      for (const tool of tools)
        icons.appendChild(makeSymbolIcon(doc, 'r6-' + tool, tools.length > 1 ? 21 : 24));
      btn.appendChild(icons);
    } else if (stage.symbol) {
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

  // The primary roles come before the optional dependency details in Tab order.
  canvas.appendChild(tagFrag);
  port.appendChild(canvas);
  root.appendChild(port);
  root.appendChild(makeLegend(doc, mode, port, hostId, compact));

  host.replaceChildren(root);

  if (prevPort && flows.sameScope) {
    const previousWidth = prevPort.querySelector('.rc6g-canvas').style.width;
    port.scrollLeft = prevScrollLeft + gutter - (parseFloat(previousWidth) - CANVAS_W) / 2;
    port.scrollTop = prevScrollTop;
  }

  if (prevFocusKey && flows.sameScope) {
    for (const btn of root.querySelectorAll('button')) {
      if (btn.dataset && btn.dataset.focusKey === prevFocusKey && typeof btn.focus === 'function') {
        btn.focus({ preventScroll: true });
        break;
      }
    }
  }
  flows.mount(root, port, hostId);
}

function locate(button, point) {
  button.style.left = point.x + 'px';
  button.style.top = point.y + 'px';
}

// A redraw can be a selection or resize, not a new event. Keep one bounded
// cursor per mount and never carry content across project or task boundaries.
const inboxes = new WeakMap();
function messages(host, st, names) {
  const doc = host.ownerDocument;
  const previous = inboxes.get(host);
  const sameScope = previous?.scope === st.flowScope && !!previous;
  const seen = sameScope ? previous.seen : new Set();
  const last = new Map();
  const byKey = new Map();
  const current = { scope: st.flowScope, seen };
  const resume = sameScope && previous.open;
  previous?.dispose?.();
  inboxes.set(host, current);
  let latest, fresh;
  for (const item of Array.isArray(st.flows) ? st.flows : []) {
    if (
      !item ||
      !names.has(item.from) ||
      !names.has(item.to) ||
      item.id == null ||
      typeof item.text !== 'string' ||
      !item.text.trim()
    )
      continue;
    latest = item;
    fresh = sameScope && st.flowScope != null && !seen.has(item.id);
    seen.add(item.id);
    last.set(item.from, item);
    last.set(item.to, item);
    last.set([item.from, item.to].sort().join(':'), item);
  }
  while (seen.size > 256) seen.delete(seen.values().next().value);

  let root, port, bubble, hover, timeout, frame, cleanup;
  const keyFor = (item) => 'edge:' + [item.from, item.to].sort().join(':');
  function hide() {
    clearTimeout(hover);
    clearTimeout(timeout);
    cancelAnimationFrame(frame);
    frame = null;
    cleanup?.abort();
    cleanup = null;
    if (current.open) byKey.get(current.open.key)?.button.removeAttribute('aria-describedby');
    current.open = null;
    bubble?.classList.remove('rc6g-visible');
    bubble?.setAttribute('aria-hidden', 'true');
  }
  current.dispose = hide;

  function show(key, kind, until, restoring = false) {
    const entry = byKey.get(key);
    if (!root?.isConnected || !entry || !root.clientWidth) return;
    const { button, item } = entry;
    if (kind === 'hover' && (current.open?.kind === 'pin' || current.open?.kind === 'focus')) return;
    hide();
    current.open = { key, kind, until };
    const line = el(doc, 'div', 'rc6g-route');
    line.append(
      el(doc, 'b', '', names.get(item.from)),
      makeStrokeIcon(doc, 'route', 14),
      el(doc, 'b', '', names.get(item.to)),
      el(doc, 'time', '', item.time || ''),
    );
    const content = el(doc, 'p');
    if (item.label) content.append(el(doc, 'b', '', item.label + ' · '));
    content.append(el(doc, 'span', '', item.text));
    bubble.replaceChildren(line, content);
    bubble.setAttribute('aria-hidden', 'false');
    button.setAttribute('aria-describedby', bubble.id);
    const update = () => {
      frame = null;
      if (!root.isConnected || !root.clientWidth) return hide();
      const anchors = [
        button,
        byKey.get('stage:' + item.to)?.button,
        byKey.get('stage:' + item.from)?.button,
      ];
      positionMessage(port, bubble, anchors);
    };
    update();
    if (!current.open) return;
    bubble.classList.toggle('rc6g-resume', restoring);
    bubble.classList.add('rc6g-visible');
    const move = () => {
      frame ??= requestAnimationFrame(update);
    };
    cleanup = new AbortController();
    const options = { signal: cleanup.signal };
    port.addEventListener('scroll', move, options);
    window.addEventListener('resize', move, options);
    const resize = new ResizeObserver(move);
    resize.observe(port);
    cleanup.signal.addEventListener('abort', () => resize.disconnect(), { once: true });
    doc.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') hide();
      },
      options,
    );
    doc.addEventListener(
      'pointerdown',
      (event) => {
        if (!button.contains(event.target)) hide();
      },
      options,
    );
    if (until) timeout = setTimeout(hide, Math.max(0, until - Date.now()));
  }

  function bind(button, hit, edge) {
    const key = edge ? keyFor(edge) : button.dataset.focusKey;
    const item = last.get(key.replace(/^.+?:/, ''));
    if (!item) return;
    byKey.set(key, { button, item });
    button.removeAttribute('title');
    button.classList.add('rc6g-has-message');
    const hint = edge
      ? names.get(item.from) +
        ' → ' +
        names.get(item.to) +
        ' · ' +
        (item.label || edge.label) +
        '，选择' +
        names.get(item.to)
      : button.getAttribute('aria-label');
    button.setAttribute('aria-label', hint + '，有协作消息');
    for (const target of hit ? [button, hit] : [button]) {
      target.addEventListener('pointerenter', (event) => {
        if (!root || event.pointerType === 'touch' || event.buttons) return;
        if (current.open?.key === key) {
          if (current.open.kind === 'auto') {
            clearTimeout(timeout);
            current.open.kind = 'hover';
          }
          return;
        }
        clearTimeout(hover);
        hover = setTimeout(() => show(key, 'hover'), 190);
      });
      target.addEventListener('pointerleave', () => {
        clearTimeout(hover);
        if (current.open?.key === key && current.open.kind === 'hover') hide();
      });
    }
    button.addEventListener('focus', () => {
      if (root && button.matches(':focus-visible')) show(key, 'focus');
    });
    button.addEventListener('blur', () => {
      if (current.open?.key === key && current.open.kind !== 'auto') hide();
    });
    button.addEventListener('click', () => {
      if (current.open?.key === key && current.open.kind === 'pin') hide();
      else show(key, 'pin', Date.now() + 6500);
    });
    return item;
  }
  function mount(container, viewport, id) {
    root = container;
    port = viewport;
    if (!byKey.size) return;
    bubble = el(doc, 'div', 'rc6g-message');
    bubble.id = 'rc6g-message-' + id;
    bubble.setAttribute('role', 'tooltip');
    bubble.setAttribute('aria-live', 'polite');
    bubble.setAttribute('aria-atomic', 'true');
    bubble.setAttribute('aria-hidden', 'true');
    root.appendChild(bubble);
    if (
      resume &&
      resume.kind !== 'hover' &&
      (resume.kind !== 'auto' || !fresh) &&
      (!resume.until || resume.until > Date.now()) &&
      byKey.has(resume.key)
    ) {
      show(resume.key, resume.kind, resume.until, true);
    } else if (fresh && !doc.hidden) {
      const key = keyFor(latest);
      show(byKey.has(key) ? key : 'stage:' + latest.to, 'auto', Date.now() + 4600);
    }
  }
  return { sameScope, bind, mount };
}

// The popover lives outside the masked scrolling canvas. Prefer the actual
// edge, then either visible endpoint. Never move the viewport for a message.
function positionMessage(port, bubble, anchors) {
  const bounds = port.getBoundingClientRect();
  const floor = port.clientHeight - 6;
  const maxHeight = Math.max(0, floor - 6) + 'px';
  if (bubble.style.maxHeight !== maxHeight) bubble.style.maxHeight = maxHeight;
  const width = bubble.offsetWidth;
  const height = bubble.offsetHeight;
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const anchor = anchors
    .filter(Boolean)
    .map((node) => node.getBoundingClientRect())
    .find(
      (rect) =>
        rect.right > bounds.left &&
        rect.left < bounds.right &&
        rect.bottom > bounds.top &&
        rect.top < bounds.top + floor,
    );

  const x = anchor ? anchor.left + anchor.width / 2 - bounds.left : bounds.width / 2;
  const y = anchor ? anchor.top + anchor.height / 2 - bounds.top : 0;
  const vertical = anchor ? anchor.height / 2 + 9 : 8;
  const horizontal = anchor ? anchor.width / 2 + 9 : 8;
  const avoid = [...port.querySelectorAll('[data-stage]')].map((node) => node.getBoundingClientRect());
  const selected = port.querySelector('[data-stage][aria-pressed="true"]')?.getBoundingClientRect();
  function overlap(rect, left, top) {
    const dx = Math.min(rect.right, left + width) - Math.max(rect.left, left);
    const dy = Math.min(rect.bottom, top + height) - Math.max(rect.top, top);
    return Math.max(0, dx) * Math.max(0, dy);
  }
  const choices = [
    [x - width / 2, y + vertical],
    [x - width / 2, y - height - vertical],
    [x + horizontal, y - height / 2],
    [x - width - horizontal, y - height / 2],
    [6, 6],
    [bounds.width - width - 6, 6],
    [6, floor - height],
    [bounds.width - width - 6, floor - height],
  ];
  let best;
  for (const [cx, cy] of choices) {
    const left = clamp(cx, 6, bounds.width - width - 6);
    const top = clamp(cy, 6, floor - height);
    const covered = (rect) => overlap(rect, left + bounds.left, top + bounds.top);
    const score =
      (anchor ? 20 * covered(anchor) : 0) +
      (selected ? 12 * covered(selected) : 0) +
      avoid.reduce((total, node) => total + covered(node), 0) +
      Math.abs(left + width / 2 - x) +
      Math.abs(top + height / 2 - y) +
      5 * (Math.abs(left - cx) + Math.abs(top - cy));
    if (!best || score < best.score) best = { left, top, score };
  }
  bubble.style.left = best.left + 'px';
  bubble.style.top = best.top + 'px';
}
