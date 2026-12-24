import {
  NODES,
  EDGES,
  createInitialState,
  countBoardCows,
  getPlayerPhase,
  getLegalMoves,
  getCapturableNodes,
  getOpponent,
  isNodeInMill,
  applyMove,
} from './rules.js';
import { chooseMove } from './ai.js';
import { sound } from './sound.js?v=3';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEWBOX_MIN = -32;
const VIEWBOX_SIZE = 664;
const BOARD_PADDING = 44;
const GRID_STEP = (600 - BOARD_PADDING * 2) / 6; // ~85.33 SVG units per logical grid step
const HIT_RADIUS = 38; // Generous non-overlapping tap target (< 42.6 half-step)
const COW_RADIUS = 25.5;
const DRAG_THRESHOLD_PX = 6;
const SNAP_RADIUS_SVG = 58;
const AI_STEP_DELAY_MS = 400;
const STORAGE_THEME_KEY = 'morabaraba_court_theme';

const THEMES = Object.freeze({
  arena: Object.freeze({
    key: 'arena',
    metaColor: '#121622',
    boardStops: ['#faf5e8', '#f5efe0', '#e8dec6'],
    socketStops: ['#4d4840', '#22201d', '#0e0d0c'],
    lightStops: ['#ffffff', '#f7f1e3', '#e3d5b7', '#c6b186'],
    darkStops: ['#4a4e5c', '#1c1f28', '#101218', '#07080b'],
    sparkColors: ['#0057B8', '#F4B400', '#D92B2B', '#008751', '#FFFFFF'],
    victoryColors: ['#0057B8', '#F4B400', '#D92B2B', '#008751', '#F5EFE0'],
  }),
  masters: Object.freeze({
    key: 'masters',
    metaColor: '#19120D',
    boardStops: ['#4e2e1b', '#3e2314', '#26140a'],
    socketStops: ['#5c3820', '#231208', '#0f0703'],
    lightStops: ['#fffef7', '#f3e4c6', '#d5bc8d', '#ac8f5b'],
    darkStops: ['#4f5058', '#1f1f24', '#101014', '#070709'],
    sparkColors: ['#C81D25', '#F2B705', '#1D4ED8', '#15803D', '#FFFFFF'],
    victoryColors: ['#F2B705', '#C81D25', '#1D4ED8', '#15803D', '#F3D99B', '#FFFFFF'],
  }),
  premier: Object.freeze({
    key: 'premier',
    metaColor: '#1A1412',
    boardStops: ['#b3442b', '#9e3822', '#782615'],
    socketStops: ['#7a2a17', '#4a170c', '#290b05'],
    lightStops: ['#ffffff', '#f6efe0', '#e3d5ba', '#c4b18e'],
    darkStops: ['#4c515c', '#1d2027', '#101217', '#07080a'],
    sparkColors: ['#F3EAD8', '#2A9D8F', '#D68C2E', '#9E3822'],
    victoryColors: ['#9E3822', '#F3EAD8', '#2A9D8F', '#D68C2E', '#F7F0DF'],
  }),
});

const PLAYER_LABELS = {
  light: 'Light',
  dark: 'Dark',
};

function nodeCoords(nodeId) {
  const n = NODES[nodeId];
  return {
    cx: BOARD_PADDING + n.x * GRID_STEP,
    cy: BOARD_PADDING + n.y * GRID_STEP,
  };
}

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    el.setAttribute(key, String(val));
  }
  return el;
}

/* ============================================================================
 * Slim 32-Unit (4.8%) Full-Opacity Inline SVG Decorative Board Frames
 * Frame outer bounds: [-32, -32] to [632, 632] (664x664)
 * Inner court bounds: [0, 0] to [600, 600] (600x600)
 * ============================================================================ */

function buildArenaFrame() {
  const frag = document.createDocumentFragment();

  frag.appendChild(createSvgEl('rect', { x: -32, y: -32, width: 664, height: 664, fill: '#111111' }));

  // 10 crisp 60x30 geometric mural tiles = 600 units exact!
  const buildStrip = (transform) => {
    const g = createSvgEl('g', { transform });
    g.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 600, height: 30, fill: '#FFFFFF' }));
    g.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 600, height: 2.6, fill: '#111111' }));
    g.appendChild(createSvgEl('rect', { x: 0, y: 27.4, width: 600, height: 2.6, fill: '#111111' }));

    const tileW = 60;
    const schemes = [
      { left: '#0057B8', right: '#008751', tri: '#D92B2B', chev: '#F4B400', inner: '#0057B8' },
      { left: '#008751', right: '#0057B8', tri: '#F4B400', chev: '#D92B2B', inner: '#008751' },
    ];

    for (let i = 0; i < 10; i += 1) {
      const sc = schemes[i % 2];
      const tg = createSvgEl('g', { transform: `translate(${i * tileW}, 0)` });

      tg.appendChild(createSvgEl('rect', { x: 0, y: 2.6, width: 2, height: 24.8, fill: '#111111' }));

      // Left stepped pyramid
      tg.appendChild(
        createSvgEl('polygon', {
          points: '2,27.4 2,8 8.2,8 8.2,14.5 14,14.5 14,21 19.5,21 19.5,27.4',
          fill: sc.left,
          stroke: '#111111',
          'stroke-width': 1.6,
        })
      );
      tg.appendChild(
        createSvgEl('polygon', {
          points: '4.2,25.6 4.2,17.2 9.5,17.2 9.5,22.2 14,22.2 14,25.6',
          fill: '#FFFFFF',
          stroke: '#111111',
          'stroke-width': 1.1,
        })
      );

      // Right stepped pyramid (mirrored)
      tg.appendChild(
        createSvgEl('polygon', {
          points: '58,27.4 58,8 51.8,8 51.8,14.5 46,14.5 46,21 40.5,21 40.5,27.4',
          fill: sc.right,
          stroke: '#111111',
          'stroke-width': 1.6,
        })
      );
      tg.appendChild(
        createSvgEl('polygon', {
          points: '55.8,25.6 55.8,17.2 50.5,17.2 50.5,22.2 46,22.2 46,25.6',
          fill: '#FFFFFF',
          stroke: '#111111',
          'stroke-width': 1.1,
        })
      );

      // Top accent triangles
      tg.appendChild(
        createSvgEl('polygon', {
          points: '8,2.6 24.5,2.6 16.2,11.8',
          fill: sc.chev,
          stroke: '#111111',
          'stroke-width': 1.5,
        })
      );
      tg.appendChild(
        createSvgEl('polygon', {
          points: '35.5,2.6 52,2.6 43.8,11.8',
          fill: sc.chev,
          stroke: '#111111',
          'stroke-width': 1.5,
        })
      );

      // Central bold triangle & nested chevron
      tg.appendChild(
        createSvgEl('polygon', {
          points: '15.5,27.4 30,4.8 44.5,27.4',
          fill: sc.tri,
          stroke: '#111111',
          'stroke-width': 1.8,
        })
      );
      tg.appendChild(
        createSvgEl('polygon', {
          points: '21,27.4 30,12.4 39,27.4',
          fill: '#FFFFFF',
          stroke: '#111111',
          'stroke-width': 1.4,
        })
      );
      tg.appendChild(
        createSvgEl('polygon', {
          points: '24.5,27.4 30,18 35.5,27.4',
          fill: sc.chev,
          stroke: '#111111',
          'stroke-width': 1.3,
        })
      );
      tg.appendChild(
        createSvgEl('polygon', {
          points: '27.4,27.4 30,22.8 32.6,27.4',
          fill: sc.inner,
        })
      );

      g.appendChild(tg);
    }
    return g;
  };

  frag.appendChild(buildStrip('translate(0, -31)'));
  frag.appendChild(buildStrip('translate(600, 631) rotate(180)'));
  frag.appendChild(buildStrip('translate(631, 0) rotate(90)'));
  frag.appendChild(buildStrip('translate(-31, 600) rotate(270)'));

  // 4 Crisp 32x32 Geometric Corner Medallions
  const corners = [
    [-32, -32],
    [600, -32],
    [600, 600],
    [-32, 600],
  ];
  for (const [cx, cy] of corners) {
    const cg = createSvgEl('g', { transform: `translate(${cx}, ${cy})` });
    cg.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 32, height: 32, fill: '#111111' }));
    cg.appendChild(
      createSvgEl('rect', {
        x: 2.5,
        y: 2.5,
        width: 27,
        height: 27,
        fill: '#FFFFFF',
        stroke: '#111111',
        'stroke-width': 1.4,
      })
    );
    cg.appendChild(
      createSvgEl('polygon', {
        points: '16,4 28,16 16,28 4,16',
        fill: '#0057B8',
        stroke: '#111111',
        'stroke-width': 1.6,
      })
    );
    cg.appendChild(
      createSvgEl('rect', {
        x: 9.8,
        y: 9.8,
        width: 12.4,
        height: 12.4,
        fill: '#D92B2B',
        stroke: '#FFFFFF',
        'stroke-width': 1.4,
      })
    );
    cg.appendChild(
      createSvgEl('polygon', {
        points: '16,11 21,16 16,21 11,16',
        fill: '#F4B400',
        stroke: '#111111',
        'stroke-width': 1.2,
      })
    );
    cg.appendChild(createSvgEl('circle', { cx: 16, cy: 16, r: 2, fill: '#008751' }));
    frag.appendChild(cg);
  }

  return frag;
}

function buildMastersFrame() {
  const frag = document.createDocumentFragment();

  frag.appendChild(createSvgEl('rect', { x: -32, y: -32, width: 664, height: 664, fill: '#111111' }));

  const palette = {
    K: '#111111',
    W: '#FFFFFF',
    R: '#C81D25',
    Y: '#F2B705',
    B: '#1D4ED8',
    G: '#15803D',
  };

  const richGrid = [
    'GBWBGKKRYWRY',
    'BWRWBGKYWBWY',
    'WRYRWGGWBGBW',
    'BWRWBGKYWBWY',
    'GBWBGKKRYWRY',
  ];

  // 12 cols x 6.25 = 75 -> 8 exact repeats across 600 units!
  const beadW = 6.25;
  const beadH = 5.4;
  const patW = 12 * beadW; // 75
  const patH = 5 * beadH;  // 27

  const defs = createSvgEl('defs');
  const pat = createSvgEl('pattern', {
    id: 'masters-bead-pattern',
    width: patW,
    height: patH,
    patternUnits: 'userSpaceOnUse',
  });
  pat.appendChild(createSvgEl('rect', { x: 0, y: 0, width: patW, height: patH, fill: '#111111' }));

  for (let row = 0; row < richGrid.length; row += 1) {
    const line = richGrid[row];
    for (let col = 0; col < line.length; col += 1) {
      const code = line[col];
      const fill = palette[code] || palette.K;
      const bx = col * beadW + 0.42;
      const by = row * beadH + 0.42;
      const bw = beadW - 0.84;
      const bh = beadH - 0.84;

      pat.appendChild(
        createSvgEl('rect', {
          x: bx.toFixed(2),
          y: by.toFixed(2),
          width: bw.toFixed(2),
          height: bh.toFixed(2),
          rx: 2.1,
          ry: 2.1,
          fill,
        })
      );

      if (code !== 'K') {
        pat.appendChild(
          createSvgEl('ellipse', {
            cx: (bx + bw * 0.36).toFixed(2),
            cy: (by + bh * 0.3).toFixed(2),
            rx: (bw * 0.24).toFixed(2),
            ry: (bh * 0.16).toFixed(2),
            fill: '#FFFFFF',
            opacity: code === 'W' ? '0.65' : '0.38',
          })
        );
      }
    }
  }
  defs.appendChild(pat);
  frag.appendChild(defs);

  const strips = [
    'translate(0, -29.5)',
    'translate(600, 629.5) rotate(180)',
    'translate(629.5, 0) rotate(90)',
    'translate(-29.5, 600) rotate(270)',
  ];
  for (const transform of strips) {
    const sg = createSvgEl('g', { transform });
    sg.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 600, height: patH, fill: 'url(#masters-bead-pattern)' }));
    sg.appendChild(createSvgEl('line', { x1: 0, y1: -1.3, x2: 600, y2: -1.3, stroke: '#F2B705', 'stroke-width': 1.2 }));
    sg.appendChild(createSvgEl('line', { x1: 0, y1: patH + 1.3, x2: 600, y2: patH + 1.3, stroke: '#F2B705', 'stroke-width': 1.2 }));
    frag.appendChild(sg);
  }

  // 4 Beaded 5x5 Diamond Corner Rosettes (32x32)
  const cornerGrid = [
    'KRWRK',
    'RWYWR',
    'WYBYW',
    'RWYWR',
    'KRWRK',
  ];
  const corners = [
    [-31, -31],
    [601, -31],
    [601, 601],
    [-31, 601],
  ];
  for (const [cx, cy] of corners) {
    const cg = createSvgEl('g', { transform: `translate(${cx}, ${cy})` });
    cg.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 30, height: 30, fill: '#111111' }));
    for (let r = 0; r < 5; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        const code = cornerGrid[r][c];
        cg.appendChild(
          createSvgEl('rect', {
            x: c * 5.8 + 0.7,
            y: r * 5.8 + 0.7,
            width: 4.8,
            height: 4.8,
            rx: 2,
            fill: palette[code],
          })
        );
      }
    }
    frag.appendChild(cg);
  }

  return frag;
}

function buildMastersCourtAccents() {
  const frag = document.createDocumentFragment();
  // Compact shield-stitch corner accents tucked neatly clear of outer nodes at 44/556
  const corners = [
    { x: 16, y: 16, rot: -45 },
    { x: 584, y: 16, rot: 45 },
    { x: 584, y: 584, rot: 135 },
    { x: 16, y: 584, rot: -135 },
  ];
  for (const c of corners) {
    const g = createSvgEl('g', { transform: `translate(${c.x}, ${c.y}) rotate(${c.rot})` });
    g.appendChild(createSvgEl('line', { x1: 0, y1: -8, x2: 0, y2: 8, stroke: '#120803', 'stroke-width': 1.8, 'stroke-linecap': 'round' }));
    for (const dy of [-4.6, 0, 4.6]) {
      g.appendChild(
        createSvgEl('rect', {
          x: -4.2,
          y: dy - 1.2,
          width: 8.4,
          height: 2.4,
          rx: 1.1,
          fill: '#F3D99B',
          stroke: '#160A04',
          'stroke-width': 0.8,
          opacity: 0.7,
        })
      );
    }
    frag.appendChild(g);
  }
  return frag;
}

function buildPremierFrame() {
  const frag = document.createDocumentFragment();

  const defs = createSvgEl('defs');
  const weavePat = createSvgEl('pattern', {
    id: 'premier-weave-pattern',
    width: 10,
    height: 10,
    patternUnits: 'userSpaceOnUse',
  });
  weavePat.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 10, height: 10, fill: '#F3EAD8' }));
  weavePat.appendChild(createSvgEl('path', { d: 'M0 2.5 H10 M0 7.5 H10', stroke: '#DFD2B8', 'stroke-width': 0.85 }));
  weavePat.appendChild(createSvgEl('path', { d: 'M2.5 0 V10 M7.5 0 V10', stroke: '#E8DEC7', 'stroke-width': 0.85 }));
  defs.appendChild(weavePat);

  // 25-unit repeat x 24 tiles = 600 exact!
  const trimPat = createSvgEl('pattern', {
    id: 'premier-diamond-trim',
    width: 25,
    height: 12,
    patternUnits: 'userSpaceOnUse',
  });
  trimPat.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 25, height: 12, fill: '#F3EAD8' }));
  trimPat.appendChild(createSvgEl('polygon', { points: '12.5,0.6 23,6 12.5,11.4 2,6', fill: '#141414' }));
  trimPat.appendChild(createSvgEl('polygon', { points: '12.5,2.8 18.8,6 12.5,9.2 6.2,6', fill: '#D68C2E' }));
  trimPat.appendChild(createSvgEl('circle', { cx: 12.5, cy: 6, r: 1.4, fill: '#F3EAD8' }));
  trimPat.appendChild(createSvgEl('circle', { cx: 0, cy: 6, r: 1.3, fill: '#141414' }));
  trimPat.appendChild(createSvgEl('circle', { cx: 25, cy: 6, r: 1.3, fill: '#141414' }));
  defs.appendChild(trimPat);
  frag.appendChild(defs);

  frag.appendChild(createSvgEl('rect', { x: -32, y: -32, width: 664, height: 664, fill: 'url(#premier-weave-pattern)' }));

  // Sharp parallel black braid stripes around the 32-unit border
  frag.appendChild(createSvgEl('rect', { x: -29.8, y: -29.8, width: 659.6, height: 659.6, rx: 17, fill: 'none', stroke: '#141414', 'stroke-width': 3.8 }));
  frag.appendChild(createSvgEl('rect', { x: -23.6, y: -23.6, width: 647.2, height: 647.2, rx: 14, fill: 'none', stroke: '#141414', 'stroke-width': 2.0 }));
  frag.appendChild(createSvgEl('rect', { x: -5.2, y: -5.2, width: 610.4, height: 610.4, rx: 10, fill: 'none', stroke: '#141414', 'stroke-width': 2.6 }));
  frag.appendChild(createSvgEl('rect', { x: -0.8, y: -0.8, width: 601.6, height: 601.6, rx: 8.5, fill: 'none', stroke: '#141414', 'stroke-width': 1.5 }));

  const strips = [
    'translate(0, -20.5)',
    'translate(600, 620.5) rotate(180)',
    'translate(620.5, 0) rotate(90)',
    'translate(-20.5, 600) rotate(270)',
  ];
  for (const transform of strips) {
    const sg = createSvgEl('g', { transform });
    sg.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 600, height: 12, fill: 'url(#premier-diamond-trim)' }));
    frag.appendChild(sg);
  }

  // 4 Crisp Braided Corner Rosettes
  const corners = [
    [-14.5, -14.5],
    [614.5, -14.5],
    [614.5, 614.5],
    [-14.5, 614.5],
  ];
  for (const [cx, cy] of corners) {
    const cg = createSvgEl('g', { transform: `translate(${cx}, ${cy})` });
    cg.appendChild(createSvgEl('rect', { x: -7.5, y: -7.5, width: 15, height: 15, fill: '#141414', rx: 1.8 }));
    cg.appendChild(createSvgEl('polygon', { points: '0,-6 6,0 0,6 -6,0', fill: '#F3EAD8' }));
    cg.appendChild(createSvgEl('polygon', { points: '0,-3.5 3.5,0 0,3.5 -3.5,0', fill: '#D68C2E' }));
    cg.appendChild(createSvgEl('circle', { cx: 0, cy: 0, r: 1.3, fill: '#141414' }));
    frag.appendChild(cg);
  }

  return frag;
}

/* ============================================================================
 * Bespoke Weighted 3D Medallion Piece Artwork per Theme (COW_RADIUS = 25.5)
 * ============================================================================ */

function buildCowVisual(owner, cx, cy, themeKey, { filterId = 'piece-shadow' } = {}) {
  const frag = document.createDocumentFragment();
  const isLight = owner === 'light';

  if (themeKey === 'arena') {
    if (isLight) {
      // Grand Arena Light: Cobalt blue & gold geometric ring with crisp ivory center
      frag.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS,
          fill: '#0057B8',
          stroke: '#111111',
          'stroke-width': 1.5,
          filter: `url(#${filterId})`,
        })
      );
      frag.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS - 4.0,
          fill: '#F4B400',
          stroke: '#111111',
          'stroke-width': 1.15,
        })
      );
      const tickR = COW_RADIUS - 3.6;
      for (const [dx, dy] of [[0, -tickR], [tickR, 0], [0, tickR], [-tickR, 0]]) {
        frag.appendChild(createSvgEl('circle', { cx: cx + dx, cy: cy + dy, r: 1.5, fill: '#FFFFFF' }));
      }
      frag.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS - 7.4,
          fill: 'url(#cow-light-grad)',
          stroke: '#111111',
          'stroke-width': 1.0,
        })
      );
      frag.appendChild(
        createSvgEl('polygon', {
          points: `${cx},${cy - 8.2} ${cx + 8.2},${cy} ${cx},${cy + 8.2} ${cx - 8.2},${cy}`,
          fill: '#0057B8',
          stroke: '#111111',
          'stroke-width': 1.15,
        })
      );
      frag.appendChild(
        createSvgEl('polygon', {
          points: `${cx},${cy - 4.0} ${cx + 4.0},${cy} ${cx},${cy + 4.0} ${cx - 4.0},${cy}`,
          fill: '#F4B400',
        })
      );
    } else {
      // Grand Arena Dark: Deep crimson & obsidian ring with ochre-gold center detail
      frag.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS,
          fill: '#D92B2B',
          stroke: '#111111',
          'stroke-width': 1.5,
          filter: `url(#${filterId})`,
        })
      );
      frag.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS - 4.2,
          fill: 'url(#cow-dark-grad)',
          stroke: '#F4B400',
          'stroke-width': 1.3,
        })
      );
      frag.appendChild(
        createSvgEl('path', {
          d: `M ${cx - 12.8} ${cy - 7.8} A 15 15 0 0 1 ${cx + 6.2} ${cy - 13.6}`,
          fill: 'none',
          stroke: 'rgba(255, 255, 255, 0.34)',
          'stroke-width': 1.9,
          'stroke-linecap': 'round',
        })
      );
      frag.appendChild(
        createSvgEl('polygon', {
          points: `${cx},${cy - 8.4} ${cx + 8.4},${cy} ${cx},${cy + 8.4} ${cx - 8.4},${cy}`,
          fill: 'none',
          stroke: '#F4B400',
          'stroke-width': 1.9,
        })
      );
      frag.appendChild(
        createSvgEl('polygon', {
          points: `${cx},${cy - 4.0} ${cx + 4.0},${cy} ${cx},${cy + 4.0} ${cx - 4.0},${cy}`,
          fill: '#F4B400',
        })
      );
    }
    return frag;
  }

  if (themeKey === 'masters') {
    if (isLight) {
      // Master's Cup Light: Warm ivory bone medallion with metallic gold rim & black shield-stitch center
      frag.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS,
          fill: '#F2B705',
          stroke: '#4A3306',
          'stroke-width': 1.35,
          filter: `url(#${filterId})`,
        })
      );
      frag.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS - 3.3,
          fill: 'url(#cow-light-grad)',
          stroke: 'rgba(255, 255, 255, 0.55)',
          'stroke-width': 0.95,
        })
      );
      frag.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: 17.0,
          fill: 'none',
          stroke: 'rgba(138, 98, 28, 0.36)',
          'stroke-width': 1.25,
        })
      );
      frag.appendChild(
        createSvgEl('line', {
          x1: cx,
          y1: cy - 9.4,
          x2: cx,
          y2: cy + 9.4,
          stroke: '#111111',
          'stroke-width': 2.0,
          'stroke-linecap': 'round',
        })
      );
      for (const dy of [-5.4, 0, 5.4]) {
        frag.appendChild(
          createSvgEl('rect', {
            x: cx - 5.8,
            y: cy + dy - 1.45,
            width: 11.6,
            height: 2.9,
            rx: 1.4,
            fill: '#111111',
          })
        );
      }
    } else {
      // Master's Cup Dark: Jet ebony medallion encircled by tiny red, yellow, and white bead dots
      frag.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS,
          fill: '#141418',
          stroke: '#000000',
          'stroke-width': 1.2,
          filter: `url(#${filterId})`,
        })
      );
      frag.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS - 1.9,
          fill: 'url(#cow-dark-grad)',
        })
      );
      const beadColors = ['#C81D25', '#F2B705', '#FFFFFF'];
      const beadRingR = COW_RADIUS - 4.0;
      for (let i = 0; i < 12; i += 1) {
        const ang = (Math.PI * 2 * i) / 12 - Math.PI / 2;
        frag.appendChild(
          createSvgEl('circle', {
            cx: (cx + Math.cos(ang) * beadRingR).toFixed(2),
            cy: (cy + Math.sin(ang) * beadRingR).toFixed(2),
            r: 2.4,
            fill: beadColors[i % 3],
            stroke: '#09090B',
            'stroke-width': 0.55,
          })
        );
      }
      frag.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: 14.2,
          fill: 'none',
          stroke: 'rgba(242, 183, 5, 0.42)',
          'stroke-width': 1.25,
        })
      );
      frag.appendChild(
        createSvgEl('path', {
          d: `M ${cx - 10} ${cy - 6.2} A 11.8 11.8 0 0 1 ${cx + 5} ${cy - 10.6}`,
          fill: 'none',
          stroke: 'rgba(255, 255, 255, 0.36)',
          'stroke-width': 1.8,
          'stroke-linecap': 'round',
        })
      );
      frag.appendChild(createSvgEl('circle', { cx, cy, r: 3.4, fill: '#F2B705' }));
    }
    return frag;
  }

  // Premier Open ('premier')
  if (isLight) {
    // Premier Open Light: Crisp ivory medallion with concentric black braid rings
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: COW_RADIUS,
        fill: '#141414',
        filter: `url(#${filterId})`,
      })
    );
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: COW_RADIUS - 2.5,
        fill: 'url(#cow-light-grad)',
      })
    );
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: 18.2,
        fill: 'none',
        stroke: '#141414',
        'stroke-width': 2.4,
      })
    );
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: 12.6,
        fill: 'none',
        stroke: '#141414',
        'stroke-width': 1.65,
      })
    );
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: 7.1,
        fill: 'none',
        stroke: '#141414',
        'stroke-width': 1.4,
      })
    );
    frag.appendChild(createSvgEl('circle', { cx, cy, r: 2.7, fill: '#141414' }));
  } else {
    // Premier Open Dark: Glossy obsidian medallion trimmed with turquoise (#2A9D8F) and white bead dots
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: COW_RADIUS,
        fill: '#14161A',
        stroke: '#000000',
        'stroke-width': 1.2,
        filter: `url(#${filterId})`,
      })
    );
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: COW_RADIUS - 1.9,
        fill: 'url(#cow-dark-grad)',
      })
    );
    const beadRingR = COW_RADIUS - 4.0;
    for (let i = 0; i < 12; i += 1) {
      const ang = (Math.PI * 2 * i) / 12 - Math.PI / 2;
      frag.appendChild(
        createSvgEl('circle', {
          cx: (cx + Math.cos(ang) * beadRingR).toFixed(2),
          cy: (cy + Math.sin(ang) * beadRingR).toFixed(2),
          r: 2.4,
          fill: i % 2 === 0 ? '#2A9D8F' : '#FFFFFF',
          stroke: '#08090B',
          'stroke-width': 0.55,
        })
      );
    }
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: 14.0,
        fill: 'none',
        stroke: 'rgba(42, 157, 143, 0.55)',
        'stroke-width': 1.35,
      })
    );
    frag.appendChild(
      createSvgEl('path', {
        d: `M ${cx - 10} ${cy - 6.2} A 11.8 11.8 0 0 1 ${cx + 5} ${cy - 10.6}`,
        fill: 'none',
        stroke: 'rgba(255, 255, 255, 0.36)',
        'stroke-width': 1.8,
        'stroke-linecap': 'round',
      })
    );
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: 3.7,
        fill: '#2A9D8F',
        stroke: '#FFFFFF',
        'stroke-width': 0.95,
      })
    );
  }

  return frag;
}

/**
 * Lightweight 60fps Canvas particle controller for board capture/mill sparks
 * and victory confetti behind the Game Over card. Auto-sleeps when idle.
 */
class ParticleSystem {
  constructor(boardCanvas, victoryCanvas) {
    this.boardCanvas = boardCanvas;
    this.victoryCanvas = victoryCanvas;
    this.boardCtx = boardCanvas ? boardCanvas.getContext('2d') : null;
    this.victoryCtx = victoryCanvas ? victoryCanvas.getContext('2d') : null;
    this.boardParticles = [];
    this.victoryParticles = [];
    this.rafId = null;
    this.lastTime = 0;
    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  _syncCanvasSize(canvas, ctx) {
    if (!canvas || !ctx) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w: rect.width, h: rect.height };
  }

  _svgToBoardPx(svgX, svgY, dims) {
    return {
      x: ((svgX - VIEWBOX_MIN) / VIEWBOX_SIZE) * dims.w,
      y: ((svgY - VIEWBOX_MIN) / VIEWBOX_SIZE) * dims.h,
    };
  }

  spawnBoardBurst(svgX, svgY, colors, count = 22, power = 1) {
    if (this.reducedMotion || !this.boardCanvas) return;
    const dims = this._syncCanvasSize(this.boardCanvas, this.boardCtx);
    if (!dims) return;

    const { x: px, y: py } = this._svgToBoardPx(svgX, svgY, dims);

    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const speed = (65 + Math.random() * 145) * power;
      this.boardParticles.push({
        x: px,
        y: py,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 1.9 + Math.random() * 2.8,
        life: 0,
        maxLife: 0.28 + Math.random() * 0.22,
        color: colors[i % colors.length],
      });
    }
    this._ensureRunning();
  }

  spawnMillSparkles(mill, colors) {
    if (this.reducedMotion || !this.boardCanvas) return;
    const dims = this._syncCanvasSize(this.boardCanvas, this.boardCtx);
    if (!dims) return;

    const p0 = nodeCoords(mill[0]);
    const p2 = nodeCoords(mill[2]);
    const count = 14;
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      const sx = p0.cx + (p2.cx - p0.cx) * t;
      const sy = p0.cy + (p2.cy - p0.cy) * t;
      const { x, y } = this._svgToBoardPx(sx, sy, dims);
      const angle = Math.random() * Math.PI * 2;
      const speed = 18 + Math.random() * 44;
      this.boardParticles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 12,
        size: 1.8 + Math.random() * 2.2,
        life: 0,
        maxLife: 0.34 + Math.random() * 0.22,
        color: colors[i % colors.length],
      });
    }
    this._ensureRunning();
  }

  spawnVictoryConfetti(colors) {
    if (this.reducedMotion || !this.victoryCanvas) return;
    const dims = this._syncCanvasSize(this.victoryCanvas, this.victoryCtx);
    if (!dims) return;

    const palette =
      colors && colors.length > 0
        ? colors
        : ['#0057B8', '#F4B400', '#D92B2B', '#008751', '#F5EFE0'];
    const cx = dims.w * 0.5;
    const cy = dims.h * 0.34;

    // Celebratory burst of fluttering ribbons and twinkling 4-point sparkles across the overlay
    for (let i = 0; i < 88; i += 1) {
      const isSparkle = i % 4 === 0;
      const fromTopStream = i >= 56;
      const angle = fromTopStream
        ? Math.PI * 0.5 + (Math.random() - 0.5) * 0.6
        : -Math.PI * 0.5 + (Math.random() - 0.5) * Math.PI * 1.55;
      const speed = fromTopStream ? 55 + Math.random() * 110 : 130 + Math.random() * 270;

      this.victoryParticles.push({
        x: fromTopStream
          ? Math.random() * dims.w
          : cx + (Math.random() - 0.5) * Math.min(dims.w * 0.42, 180),
        y: fromTopStream ? -14 - Math.random() * 60 : cy + (Math.random() - 0.5) * 44,
        vx: Math.cos(angle) * speed,
        vy: fromTopStream ? speed : Math.sin(angle) * speed - 65,
        w: isSparkle ? 4.5 + Math.random() * 4.2 : 9.5 + Math.random() * 7.5,
        h: isSparkle ? 4.5 + Math.random() * 4.2 : 3.2 + Math.random() * 2.4,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * (isSparkle ? 4.2 : 7.5),
        flip: Math.random() * Math.PI * 2,
        vFlip: 4.5 + Math.random() * 5.5,
        wobble: Math.random() * Math.PI * 2,
        life: 0,
        maxLife: 1.85 + Math.random() * 1.15,
        color: palette[i % palette.length],
        isSparkle,
      });
    }
    this._ensureRunning();
  }

  clearAll() {
    this.boardParticles.length = 0;
    this.victoryParticles.length = 0;
    if (this.boardCtx && this.boardCanvas) {
      this.boardCtx.clearRect(0, 0, this.boardCanvas.width, this.boardCanvas.height);
    }
    if (this.victoryCtx && this.victoryCanvas) {
      this.victoryCtx.clearRect(0, 0, this.victoryCanvas.width, this.victoryCanvas.height);
    }
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _ensureRunning() {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    this.rafId = window.requestAnimationFrame((now) => this._tick(now));
  }

  _tick(now) {
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    if (this.boardCtx && this.boardCanvas) {
      const dims = this._syncCanvasSize(this.boardCanvas, this.boardCtx);
      if (dims) {
        this.boardCtx.clearRect(0, 0, dims.w, dims.h);
        const drag = Math.pow(0.06, dt);
        for (let i = this.boardParticles.length - 1; i >= 0; i -= 1) {
          const p = this.boardParticles[i];
          p.life += dt;
          if (p.life >= p.maxLife) {
            this.boardParticles.splice(i, 1);
            continue;
          }
          p.vx *= drag;
          p.vy = p.vy * drag + 65 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;

          const alpha = 1 - p.life / p.maxLife;
          const r = p.size * (0.45 + alpha * 0.55);
          this.boardCtx.globalAlpha = alpha;
          this.boardCtx.fillStyle = p.color;
          this.boardCtx.beginPath();
          this.boardCtx.arc(p.x, p.y, r, 0, Math.PI * 2);
          this.boardCtx.fill();
        }
        this.boardCtx.globalAlpha = 1;
      }
    }

    if (this.victoryCtx && this.victoryCanvas) {
      const dims = this._syncCanvasSize(this.victoryCanvas, this.victoryCtx);
      if (dims) {
        this.victoryCtx.clearRect(0, 0, dims.w, dims.h);
        const airDrag = Math.pow(0.36, dt);
        for (let i = this.victoryParticles.length - 1; i >= 0; i -= 1) {
          const p = this.victoryParticles[i];
          p.life += dt;
          if (p.life >= p.maxLife) {
            this.victoryParticles.splice(i, 1);
            continue;
          }
          p.vx *= airDrag;
          p.vy = p.vy * airDrag + (p.isSparkle ? 145 : 235) * dt;
          p.wobble += 5.5 * dt;
          p.flip += p.vFlip * dt;
          p.x += (p.vx + Math.sin(p.wobble) * 28) * dt;
          p.y += p.vy * dt;
          p.rot += p.vRot * dt;

          const remain = 1 - p.life / p.maxLife;
          const alpha = remain < 0.3 ? remain / 0.3 : 1;
          const ctx = this.victoryCtx;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          if (p.isSparkle) {
            // Twinkling 4-point star sparkle
            const twinkle = 0.55 + 0.45 * Math.abs(Math.sin(p.flip));
            ctx.globalAlpha = alpha * twinkle;
            const r = p.w * (0.7 + 0.3 * twinkle);
            const inner = r * 0.28;
            ctx.beginPath();
            ctx.moveTo(0, -r);
            ctx.lineTo(inner, -inner);
            ctx.lineTo(r, 0);
            ctx.lineTo(inner, inner);
            ctx.lineTo(0, r);
            ctx.lineTo(-inner, inner);
            ctx.lineTo(-r, 0);
            ctx.lineTo(-inner, -inner);
            ctx.closePath();
            ctx.fill();
          } else {
            // 3D tumbling curved confetti ribbon
            const scaleY = Math.max(0.22, Math.abs(Math.cos(p.flip)));
            ctx.globalAlpha = alpha * 0.94;
            ctx.scale(1, scaleY);
            ctx.beginPath();
            ctx.moveTo(-p.w * 0.5, -p.h * 0.45);
            ctx.quadraticCurveTo(0, -p.h * 0.95, p.w * 0.5, -p.h * 0.35);
            ctx.lineTo(p.w * 0.5, p.h * 0.45);
            ctx.quadraticCurveTo(0, p.h * 0.05, -p.w * 0.5, p.h * 0.55);
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();
        }
        this.victoryCtx.globalAlpha = 1;
      }
    }

    if (this.boardParticles.length > 0 || this.victoryParticles.length > 0) {
      this.rafId = window.requestAnimationFrame((t) => this._tick(t));
    } else {
      this.rafId = null;
    }
  }
}

class MorabarabaApp {
  constructor() {
    // Theme configuration (persisted in localStorage, Grand Arena default)
    this.theme = this._readSavedTheme();

    // Game mode configuration (defaults shown in initial Setup modal)
    this.mode = 'ai'; // '2p' | 'ai'
    this.aiDifficulty = 'medium'; // 'easy' | 'medium' | 'hard'
    this.colorPreference = 'light'; // 'light' | 'dark' | 'random'
    this.humanColor = 'light';
    this.aiColor = 'dark';
    this.hasStartedGame = false;
    this.assignedSideLabel = null;
    this.gameOverDismissed = false;

    // Draft selections inside Setup Modal
    this.draftMode = this.mode;
    this.draftDifficulty = this.aiDifficulty;
    this.draftColorPref = this.colorPreference;

    // Game & interaction state
    this.state = createInitialState();
    this.matchStats = this._createEmptyStats();
    this.undoSnapshot = null;
    this.selectedNode = null;
    this.newlyPlacedNode = null;
    this.hiddenNode = null;

    // Async timers / animation handles
    this.aiTimerId = null;
    this.animFrameId = null;
    this.shakeTimerId = null;
    this.isAiThinking = false;
    this.isAnimating = false;

    // Active drag state
    this.drag = null;

    // DOM references
    this.elMetaThemeColor = document.getElementById('meta-theme-color');
    this.elBtnSettings = document.getElementById('btn-settings');
    this.elCardLight = document.getElementById('player-card-light');
    this.elCardDark = document.getElementById('player-card-dark');
    this.elRoleLight = document.getElementById('role-light');
    this.elRoleDark = document.getElementById('role-dark');
    this.elHandLight = document.getElementById('hand-light');
    this.elHandDark = document.getElementById('hand-dark');
    this.elBoardLight = document.getElementById('board-light');
    this.elBoardDark = document.getElementById('board-dark');

    // Header & floating status pills
    this.elCapturePill = document.getElementById('capture-pill');
    this.elSidePill = document.getElementById('side-pill');
    this.elBtnSound = document.getElementById('btn-sound');
    this.elIconSoundOn = document.getElementById('icon-sound-on');
    this.elIconSoundOff = document.getElementById('icon-sound-off');

    // Bottom bar controls (Undo & Reset)
    this.elBtnUndo = document.getElementById('btn-undo');
    this.elBtnReset = document.getElementById('btn-reset');

    // Setup modal DOM
    this.elSetupModal = document.getElementById('setup-modal');
    this.elSetupTitle = document.getElementById('setup-modal-title');
    this.elSetupAiOptions = document.getElementById('setup-ai-options');
    this.elSetupActions = document.getElementById('setup-modal-actions');
    this.elBtnSetupClose = document.getElementById('btn-setup-close');
    this.elBtnSetupCancel = document.getElementById('btn-setup-cancel');
    this.elBtnSetupStart = document.getElementById('btn-setup-start');

    // Game Over overlay DOM
    this.elGameOverModal = document.getElementById('gameover-modal');
    this.elGameOverEyebrow = document.getElementById('gameover-eyebrow');
    this.elGameOverTitle = document.getElementById('gameover-title');
    this.elGameOverRibbon = document.getElementById('gameover-ribbon');
    this.elStatCaptures = document.getElementById('stat-captures');
    this.elStatMills = document.getElementById('stat-mills');
    this.elStatMoves = document.getElementById('stat-moves');
    this.elBtnGameOverClose = document.getElementById('btn-gameover-close');
    this.elBtnPlayAgain = document.getElementById('btn-play-again');

    // Board & SVG layers
    this.elBoardFrame = document.getElementById('board-frame');
    this.boardSvg = document.getElementById('board-svg');
    this.layerThemeFrame = document.getElementById('layer-theme-frame');
    this.layerCourtAccents = document.getElementById('layer-court-accents');
    this.layerLines = document.getElementById('layer-lines');
    this.layerMills = document.getElementById('layer-mills');
    this.layerPips = document.getElementById('layer-pips');
    this.layerTargets = document.getElementById('layer-targets');
    this.layerPieces = document.getElementById('layer-pieces');
    this.layerFx = document.getElementById('layer-fx');
    this.layerHits = document.getElementById('layer-hits');
    this.layerDrag = document.getElementById('layer-drag');

    // 60fps Particle FX controller
    this.fx = new ParticleSystem(
      document.getElementById('fx-canvas'),
      document.getElementById('victory-canvas')
    );

    this._applyTheme(this.theme, { persist: false, skipRender: true });
    this._buildStaticBoard();
    this._bindBoardPointers();
    this._bindControls();
    this._bindSetupModal();
    this._bindGameOverModal();
    this._syncSoundButton();
    this.render();

    // Immediately show Game Setup on launch; do NOT start AI until Start Game is tapped
    this._openSetupModal({ isLaunch: true });
  }

  _readSavedTheme() {
    try {
      const saved = window.localStorage.getItem(STORAGE_THEME_KEY);
      if (saved && THEMES[saved]) return saved;
    } catch {
      // Ignore storage errors
    }
    return 'arena';
  }

  _applyTheme(themeKey, { persist = true, skipRender = false } = {}) {
    const key = THEMES[themeKey] ? themeKey : 'arena';
    const cfg = THEMES[key];
    this.theme = key;

    document.documentElement.setAttribute('data-theme', key);
    if (this.elMetaThemeColor) {
      this.elMetaThemeColor.setAttribute('content', cfg.metaColor);
    }

    const setStops = (prefix, stops) => {
      for (let i = 0; i < stops.length; i += 1) {
        const el = document.getElementById(`${prefix}-${i}`);
        if (el) el.setAttribute('stop-color', stops[i]);
      }
    };
    setStops('grad-board', cfg.boardStops);
    setStops('grad-socket', cfg.socketStops);
    setStops('grad-light', cfg.lightStops);
    setStops('grad-dark', cfg.darkStops);

    // Rebuild full-opacity inline SVG decorative border frame & court accents
    this.layerThemeFrame.replaceChildren();
    this.layerCourtAccents.replaceChildren();
    if (key === 'arena') {
      this.layerThemeFrame.appendChild(buildArenaFrame());
    } else if (key === 'masters') {
      this.layerThemeFrame.appendChild(buildMastersFrame());
      this.layerCourtAccents.appendChild(buildMastersCourtAccents());
    } else {
      this.layerThemeFrame.appendChild(buildPremierFrame());
    }

    if (persist) {
      try {
        window.localStorage.setItem(STORAGE_THEME_KEY, key);
      } catch {
        // Ignore storage errors
      }
    }

    if (!skipRender) {
      this.render();
    }
  }

  _getThemeConfig() {
    return THEMES[this.theme] || THEMES.arena;
  }

  _isAiTurn(state = this.state) {
    return (
      this.hasStartedGame &&
      this.mode === 'ai' &&
      state.status === 'playing' &&
      state.currentPlayer === this.aiColor
    );
  }

  _isInputLocked() {
    return !this.hasStartedGame || this.isAnimating || this.isAiThinking || this._isAiTurn();
  }

  _cancelPendingWork() {
    if (this.aiTimerId !== null) {
      window.clearTimeout(this.aiTimerId);
      this.aiTimerId = null;
    }
    if (this.animFrameId !== null) {
      window.cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    if (this.shakeTimerId !== null) {
      window.clearTimeout(this.shakeTimerId);
      this.shakeTimerId = null;
    }
    this.isAiThinking = false;
    this.isAnimating = false;
    this.drag = null;
    this.hiddenNode = null;
    this.boardSvg.classList.remove('is-dragging');
    this.elBoardFrame.classList.remove('is-shaking', 'is-shaking-hard');
    this.layerDrag.replaceChildren();
    this.layerFx.replaceChildren();
  }

  _buildStaticBoard() {
    // 1. Layered inlaid / etched playing lines
    for (const [a, b] of EDGES) {
      const p1 = nodeCoords(a);
      const p2 = nodeCoords(b);

      this.layerLines.appendChild(
        createSvgEl('line', {
          x1: p1.cx,
          y1: p1.cy + 1.2,
          x2: p2.cx,
          y2: p2.cy + 1.2,
          class: 'board-line-groove',
        })
      );
      this.layerLines.appendChild(
        createSvgEl('line', {
          x1: p1.cx,
          y1: p1.cy,
          x2: p2.cx,
          y2: p2.cy,
          class: 'board-line',
        })
      );
      this.layerLines.appendChild(
        createSvgEl('line', {
          x1: p1.cx,
          y1: p1.cy - 0.7,
          x2: p2.cx,
          y2: p2.cy - 0.7,
          class: 'board-line-sheen',
        })
      );
    }

    // 2. 24 Recessed intersection sockets
    for (let i = 0; i < NODES.length; i += 1) {
      const { cx, cy } = nodeCoords(i);
      const socket = createSvgEl('g', { class: 'node-socket' });
      socket.appendChild(createSvgEl('circle', { cx, cy: cy + 0.6, r: 9.2, class: 'socket-rim' }));
      socket.appendChild(createSvgEl('circle', { cx, cy, r: 8.1, class: 'socket-well' }));
      socket.appendChild(createSvgEl('circle', { cx, cy, r: 2.3, class: 'socket-pin' }));
      this.layerPips.appendChild(socket);
    }

    // 3. Generous invisible tap targets
    for (let i = 0; i < NODES.length; i += 1) {
      const { cx, cy } = nodeCoords(i);
      const hit = createSvgEl('circle', {
        cx,
        cy,
        r: HIT_RADIUS,
        class: 'hit-target',
        'data-node': i,
        role: 'button',
        tabindex: '0',
        'aria-label': `Intersection ${NODES[i].label}`,
      });
      hit.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          sound.unlock();
          this.handleNodeTap(i);
        }
      });
      this.layerHits.appendChild(hit);
    }
  }

  _spawnLandingPulse(nodeId) {
    const { cx, cy } = nodeCoords(nodeId);
    const ring = createSvgEl('circle', {
      cx,
      cy,
      r: COW_RADIUS,
      class: 'landing-pulse',
    });
    this.layerFx.appendChild(ring);
    window.setTimeout(() => ring.remove(), 400);
  }

  _triggerCaptureFx(targetNodeId, capturedOwner, isSecondCapture) {
    const { cx, cy } = nodeCoords(targetNodeId);
    const themeCfg = this._getThemeConfig();

    // 1. Subtle 2px board shake
    this.elBoardFrame.classList.remove('is-shaking', 'is-shaking-hard');
    void this.elBoardFrame.offsetWidth;
    const shakeClass = isSecondCapture ? 'is-shaking-hard' : 'is-shaking';
    this.elBoardFrame.classList.add(shakeClass);
    if (this.shakeTimerId !== null) window.clearTimeout(this.shakeTimerId);
    this.shakeTimerId = window.setTimeout(() => {
      this.elBoardFrame.classList.remove('is-shaking', 'is-shaking-hard');
      this.shakeTimerId = null;
    }, 260);

    // 2. Fast shrink-pop animation on captured cow + flash ring
    const flash = createSvgEl('circle', {
      cx,
      cy,
      r: COW_RADIUS + 2,
      class: 'capture-flash-ring',
    });
    const ghost = createSvgEl('g', { class: 'captured-ghost' });
    ghost.appendChild(buildCowVisual(capturedOwner, cx, cy, this.theme, { filterId: 'piece-shadow' }));
    this.layerFx.appendChild(flash);
    this.layerFx.appendChild(ghost);
    window.setTimeout(() => {
      flash.remove();
      ghost.remove();
    }, 280);

    // 3. 60fps Canvas spark burst
    this.fx.spawnBoardBurst(
      cx,
      cy,
      themeCfg.sparkColors,
      isSecondCapture ? 28 : 22,
      isSecondCapture ? 1.2 : 1.0
    );
  }

  _clientToSvg(clientX, clientY) {
    const ctm = this.boardSvg.getScreenCTM();
    if (!ctm) return { x: 300, y: 300 };
    const pt = this.boardSvg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const svgPt = pt.matrixTransform(ctm.inverse());
    return { x: svgPt.x, y: svgPt.y };
  }

  _findNodeAtSvgPoint(x, y, maxRadius = HIT_RADIUS) {
    let best = null;
    let bestDist = maxRadius;
    for (let i = 0; i < NODES.length; i += 1) {
      const { cx, cy } = nodeCoords(i);
      const d = Math.hypot(x - cx, y - cy);
      if (d <= bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  _findSnapTarget(rawX, rawY, liftedX, liftedY, legalDestinations) {
    let best = null;
    let bestDist = SNAP_RADIUS_SVG;
    for (const nodeId of legalDestinations) {
      const { cx, cy } = nodeCoords(nodeId);
      const dist = Math.min(
        Math.hypot(liftedX - cx, liftedY - cy),
        Math.hypot(rawX - cx, rawY - cy)
      );
      if (dist <= bestDist) {
        bestDist = dist;
        best = nodeId;
      }
    }
    return best;
  }

  _bindBoardPointers() {
    this.boardSvg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      sound.unlock();
      if (this._isInputLocked() || this.state.status !== 'playing') return;

      const svgPt = this._clientToSvg(e.clientX, e.clientY);
      const nodeId = this._findNodeAtSvgPoint(svgPt.x, svgPt.y, HIT_RADIUS + 4);
      if (nodeId === null) return;

      const phase = getPlayerPhase(this.state, this.state.currentPlayer);
      const canDragPhase =
        this.state.pendingCaptures === 0 && (phase === 'moving' || phase === 'flying');
      const legalMoves = getLegalMoves(this.state);
      const legalDestsFromNode = canDragPhase
        ? legalMoves.filter((m) => m.from === nodeId).map((m) => m.to)
        : [];

      if (
        canDragPhase &&
        this.state.board[nodeId] === this.state.currentPlayer &&
        legalDestsFromNode.length > 0
      ) {
        this.drag = {
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          originNode: nodeId,
          owner: this.state.currentPlayer,
          legalDestinations: legalDestsFromNode,
          startClientX: e.clientX,
          startClientY: e.clientY,
          currentX: nodeCoords(nodeId).cx,
          currentY: nodeCoords(nodeId).cy,
          active: false,
          hoverTarget: null,
          dragEl: null,
        };
        try {
          this.boardSvg.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture is unsupported
        }
        e.preventDefault();
        return;
      }

      e.preventDefault();
      this.handleNodeTap(nodeId);
    });

    this.boardSvg.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.pointerId) return;

      const dx = e.clientX - this.drag.startClientX;
      const dy = e.clientY - this.drag.startClientY;

      if (!this.drag.active) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        this._activateDrag(e);
      }

      e.preventDefault();
      this._updateDragPosition(e);
    });

    const finishDrag = (e, cancelled) => {
      if (!this.drag || e.pointerId !== this.drag.pointerId) return;
      const drag = this.drag;
      this.drag = null;

      try {
        if (this.boardSvg.hasPointerCapture(e.pointerId)) {
          this.boardSvg.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }

      if (!drag.active) {
        if (!cancelled) {
          this.handleNodeTap(drag.originNode);
        }
        return;
      }

      this.boardSvg.classList.remove('is-dragging');

      const dropTarget = !cancelled ? drag.hoverTarget : null;
      if (dropTarget !== null) {
        const legalMoves = getLegalMoves(this.state);
        const move = legalMoves.find((m) => m.from === drag.originNode && m.to === dropTarget);
        if (move) {
          const dest = nodeCoords(dropTarget);
          this._animateDragElement(
            drag.dragEl,
            drag.currentX,
            drag.currentY,
            dest.cx,
            dest.cy,
            1.16,
            1.0,
            85,
            () => {
              this.hiddenNode = null;
              this.layerDrag.replaceChildren();
              this._commitMove(move, { fromDrag: true });
            }
          );
          return;
        }
      }

      sound.playReturn();
      const origin = nodeCoords(drag.originNode);
      this._animateDragElement(
        drag.dragEl,
        drag.currentX,
        drag.currentY,
        origin.cx,
        origin.cy,
        1.16,
        1.0,
        180,
        () => {
          this.hiddenNode = null;
          this.layerDrag.replaceChildren();
          this.render();
        }
      );
    };

    this.boardSvg.addEventListener('pointerup', (e) => finishDrag(e, false));
    this.boardSvg.addEventListener('pointercancel', (e) => finishDrag(e, true));
  }

  _activateDrag(e) {
    const drag = this.drag;
    drag.active = true;
    this.selectedNode = drag.originNode;
    this.hiddenNode = drag.originNode;
    this.newlyPlacedNode = null;
    this.boardSvg.classList.add('is-dragging');
    sound.playSelect();

    const g = createSvgEl('g', { class: 'drag-cow' });
    g.appendChild(buildCowVisual(drag.owner, 0, 0, this.theme, { filterId: 'drag-shadow' }));
    this.layerDrag.replaceChildren(g);
    drag.dragEl = g;

    this.render();
    this._updateDragPosition(e);
  }

  _updateDragPosition(e) {
    const drag = this.drag;
    const raw = this._clientToSvg(e.clientX, e.clientY);
    const thumbOffset = drag.pointerType === 'touch' ? -28 : -10;
    const liftedX = Math.max(16, Math.min(584, raw.x));
    const liftedY = Math.max(16, Math.min(584, raw.y + thumbOffset));

    drag.currentX = liftedX;
    drag.currentY = liftedY;

    if (drag.dragEl) {
      drag.dragEl.setAttribute(
        'transform',
        `translate(${liftedX.toFixed(1)}, ${liftedY.toFixed(1)}) scale(1.18)`
      );
    }

    const nextHover = this._findSnapTarget(
      raw.x,
      raw.y,
      liftedX,
      liftedY,
      drag.legalDestinations
    );
    if (nextHover !== drag.hoverTarget) {
      drag.hoverTarget = nextHover;
      this._renderBoard();
    }
  }

  _animateDragElement(el, fromX, fromY, toX, toY, fromScale, toScale, durationMs, onDone) {
    this.isAnimating = true;
    const startTime = performance.now();

    const step = (now) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const x = fromX + (toX - fromX) * eased;
      const y = fromY + (toY - fromY) * eased;
      const sc = fromScale + (toScale - fromScale) * eased;

      if (el) {
        el.setAttribute(
          'transform',
          `translate(${x.toFixed(1)}, ${y.toFixed(1)}) scale(${sc.toFixed(3)})`
        );
      }

      if (t < 1) {
        this.animFrameId = window.requestAnimationFrame(step);
      } else {
        this.animFrameId = null;
        this.isAnimating = false;
        onDone();
      }
    };

    this.animFrameId = window.requestAnimationFrame(step);
  }

  _animateAndCommitMove(move) {
    if (move.type !== 'move' && move.type !== 'fly') {
      this._commitMove(move);
      return;
    }

    const owner = this.state.currentPlayer;
    const from = nodeCoords(move.from);
    const to = nodeCoords(move.to);
    const isFly = move.type === 'fly';
    const duration = isFly ? 250 : 195;

    this.hiddenNode = move.from;
    this.selectedNode = null;
    this.render();

    const g = createSvgEl('g', { class: 'drag-cow' });
    g.appendChild(
      buildCowVisual(owner, 0, 0, this.theme, {
        filterId: isFly ? 'drag-shadow' : 'piece-shadow',
      })
    );
    this.layerDrag.replaceChildren(g);

    this.isAnimating = true;
    const startTime = performance.now();

    const step = (now) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const arcLift = Math.sin(t * Math.PI) * (isFly ? 22 : 7);
      const scale = 1 + Math.sin(t * Math.PI) * (isFly ? 0.16 : 0.06);
      const x = from.cx + (to.cx - from.cx) * eased;
      const y = from.cy + (to.cy - from.cy) * eased - arcLift;

      g.setAttribute(
        'transform',
        `translate(${x.toFixed(1)}, ${y.toFixed(1)}) scale(${scale.toFixed(3)})`
      );

      if (t < 1) {
        this.animFrameId = window.requestAnimationFrame(step);
      } else {
        this.animFrameId = null;
        this.isAnimating = false;
        this.hiddenNode = null;
        this.layerDrag.replaceChildren();
        this._commitMove(move, { fromAnimation: true });
      }
    };

    this.animFrameId = window.requestAnimationFrame(step);
  }

  _bindControls() {
    this.elBtnUndo.addEventListener('click', () => {
      sound.unlock();
      this.handleUndo();
    });
    this.elBtnReset.addEventListener('click', () => {
      sound.unlock();
      this.startNewGame();
    });
    this.elBtnSound.addEventListener('click', () => {
      sound.toggleMute();
      this._syncSoundButton();
    });
    this.elBtnSettings.addEventListener('click', () => {
      sound.unlock();
      this._openSetupModal({ isLaunch: !this.hasStartedGame });
    });
  }

  _bindSetupModal() {
    const closeIfAllowed = () => {
      if (!this.hasStartedGame) return;
      this.elSetupModal.hidden = true;
    };

    this.elBtnSetupClose.addEventListener('click', closeIfAllowed);
    this.elBtnSetupCancel.addEventListener('click', closeIfAllowed);
    this.elSetupModal.addEventListener('click', (e) => {
      if (e.target === this.elSetupModal) closeIfAllowed();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.elSetupModal.hidden) closeIfAllowed();
    });

    // Live-preview and persist Court Theme immediately on tap
    this.elSetupModal.querySelectorAll('[data-setup-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.unlock();
        const chosenTheme = btn.getAttribute('data-setup-theme');
        sound.playSelect();
        this._applyTheme(chosenTheme, { persist: true });
        this._syncSetupModal();
      });
    });

    this.elSetupModal.querySelectorAll('[data-setup-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.unlock();
        this.draftMode = btn.getAttribute('data-setup-mode');
        sound.playSelect();
        this._syncSetupModal();
      });
    });

    this.elSetupModal.querySelectorAll('[data-setup-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.unlock();
        this.draftDifficulty = btn.getAttribute('data-setup-diff');
        sound.playSelect();
        this._syncSetupModal();
      });
    });

    this.elSetupModal.querySelectorAll('[data-setup-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.unlock();
        this.draftColorPref = btn.getAttribute('data-setup-color');
        sound.playSelect();
        this._syncSetupModal();
      });
    });

    this.elBtnSetupStart.addEventListener('click', () => {
      sound.unlock();
      this.mode = this.draftMode;
      this.aiDifficulty = this.draftDifficulty;
      this.colorPreference = this.draftColorPref;
      this.hasStartedGame = true;
      this.elSetupModal.hidden = true;
      this.startNewGame();
    });
  }

  _bindGameOverModal() {
    this.elBtnGameOverClose.addEventListener('click', () => {
      this.gameOverDismissed = true;
      this.elGameOverModal.hidden = true;
    });
    this.elGameOverModal.addEventListener('click', (e) => {
      if (e.target === this.elGameOverModal) {
        this.gameOverDismissed = true;
        this.elGameOverModal.hidden = true;
      }
    });
    this.elBtnPlayAgain.addEventListener('click', () => {
      sound.unlock();
      this.startNewGame();
    });
  }

  _createEmptyStats() {
    return {
      captures: { light: 0, dark: 0 },
      mills: { light: 0, dark: 0 },
      moves: 0,
    };
  }

  _cloneStats(stats) {
    return {
      captures: { light: stats.captures.light, dark: stats.captures.dark },
      mills: { light: stats.mills.light, dark: stats.mills.dark },
      moves: stats.moves,
    };
  }

  _openSetupModal({ isLaunch = false } = {}) {
    this.draftMode = this.mode;
    this.draftDifficulty = this.aiDifficulty;
    this.draftColorPref = this.colorPreference;

    this.elSetupTitle.textContent = isLaunch ? 'uMlabalaba' : 'Setup';
    this.elBtnSetupClose.hidden = isLaunch;
    this.elBtnSetupCancel.hidden = isLaunch;
    this.elSetupActions.classList.toggle('is-single', isLaunch);

    this._syncSetupModal();
    this.elSetupModal.hidden = false;
  }

  _syncSetupModal() {
    this.elSetupModal.querySelectorAll('[data-setup-theme]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.getAttribute('data-setup-theme') === this.theme));
    });
    this.elSetupModal.querySelectorAll('[data-setup-mode]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.getAttribute('data-setup-mode') === this.draftMode));
    });
    this.elSetupModal.querySelectorAll('[data-setup-diff]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.getAttribute('data-setup-diff') === this.draftDifficulty));
    });
    this.elSetupModal.querySelectorAll('[data-setup-color]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.getAttribute('data-setup-color') === this.draftColorPref));
    });

    this.elSetupAiOptions.hidden = this.draftMode !== 'ai';
  }

  _syncSoundButton() {
    const muted = sound.isMuted();
    this.elBtnSound.setAttribute('aria-pressed', String(!muted));
    this.elBtnSound.setAttribute(
      'aria-label',
      muted ? 'Sound muted, tap to unmute' : 'Sound on, tap to mute'
    );
    this.elIconSoundOn.hidden = muted;
    this.elIconSoundOff.hidden = !muted;
  }

  startNewGame() {
    this._cancelPendingWork();
    this.fx.clearAll();
    this.hasStartedGame = true;
    this.gameOverDismissed = false;
    this.elGameOverModal.hidden = true;

    if (this.mode === 'ai') {
      if (this.colorPreference === 'random') {
        this.humanColor = Math.random() < 0.5 ? 'light' : 'dark';
        this.aiColor = getOpponent(this.humanColor);
        this.assignedSideLabel = `You: ${PLAYER_LABELS[this.humanColor]}`;
      } else {
        this.humanColor = this.colorPreference;
        this.aiColor = getOpponent(this.humanColor);
        this.assignedSideLabel = null;
      }
    } else {
      this.assignedSideLabel = null;
    }

    this.state = createInitialState();
    this.matchStats = this._createEmptyStats();
    this.undoSnapshot = null;
    this.selectedNode = null;
    this.newlyPlacedNode = null;
    sound.playSelect();
    this.render();
    this._maybeScheduleAiTurn();
  }

  handleUndo() {
    if (!this.undoSnapshot) return;
    this._cancelPendingWork();
    this.fx.clearAll();
    this.state = this.undoSnapshot.state;
    this.matchStats = this._cloneStats(this.undoSnapshot.stats);
    this.undoSnapshot = null;
    this.selectedNode = null;
    this.newlyPlacedNode = null;
    this.assignedSideLabel = null;
    this.gameOverDismissed = false;
    this.elGameOverModal.hidden = true;
    sound.playUndo();
    this.render();
  }

  _commitMove(move, { fromDrag = false, fromAnimation = false } = {}) {
    const prev = this.state;
    const actor = prev.currentPlayer;
    const isHumanActor = this.mode === '2p' || actor === this.humanColor;
    const capturedOwner = move.type === 'capture' ? prev.board[move.target] : null;
    const themeCfg = this._getThemeConfig();

    if (isHumanActor) {
      this.undoSnapshot = {
        state: prev,
        stats: this._cloneStats(this.matchStats),
      };
      this.assignedSideLabel = null;
    }

    const next = applyMove(prev, move);
    this.state = next;
    this.selectedNode = null;
    this.newlyPlacedNode = !fromDrag && !fromAnimation && move.type === 'place' ? move.to : null;

    // Update live match stats
    if (move.type === 'capture') {
      this.matchStats.captures[actor] += 1;
    } else {
      this.matchStats.moves += 1;
      if (next.formedMills.length > 0) {
        this.matchStats.mills[actor] += next.formedMills.length;
      }
    }

    // Audio + synchronized 60fps visual FX
    const isSecondCapture = move.type === 'capture' && prev.lastMove?.type === 'capture';
    if (move.type === 'capture') {
      sound.playCapture(isSecondCapture);
      if (capturedOwner) {
        this._triggerCaptureFx(move.target, capturedOwner, isSecondCapture);
      }
    } else {
      this._spawnLandingPulse(move.to);
      if (next.pendingCaptures > 0) {
        sound.playMill(next.pendingCaptures);
        for (const mill of next.formedMills) {
          this.fx.spawnMillSparkles(mill, themeCfg.sparkColors);
        }
      } else if (move.type === 'place') {
        sound.playPlace();
      } else {
        sound.playMove(move.type === 'fly');
      }
    }

    const isCelebrationWin =
      next.status === 'won' && (this.mode === '2p' || next.winner === this.humanColor);

    if (next.status !== 'playing') {
      this.gameOverDismissed = false;
      sound.playGameOver(!isCelebrationWin);
    }

    // Render first so Game Over overlay & victory canvas are visible before spawning confetti
    this.render();

    if (isCelebrationWin) {
      this.fx.spawnVictoryConfetti(themeCfg.victoryColors);
    }

    this._maybeScheduleAiTurn();
  }

  _maybeScheduleAiTurn() {
    if (!this._isAiTurn()) {
      this.isAiThinking = false;
      return;
    }

    this.isAiThinking = true;
    this.render();

    const delay = this.state.pendingCaptures > 0 ? 420 : AI_STEP_DELAY_MS;
    this.aiTimerId = window.setTimeout(() => {
      this.aiTimerId = null;
      if (!this._isAiTurn()) {
        this.isAiThinking = false;
        this.render();
        return;
      }

      const aiMove = chooseMove(this.state, this.aiDifficulty);
      if (!aiMove) {
        this.isAiThinking = false;
        this.render();
        return;
      }

      this.isAiThinking = false;
      if (aiMove.type === 'move' || aiMove.type === 'fly') {
        this._animateAndCommitMove(aiMove);
      } else {
        this._commitMove(aiMove);
      }
    }, delay);
  }

  handleNodeTap(nodeId) {
    if (this._isInputLocked() || this.state.status !== 'playing') return;

    const legalMoves = getLegalMoves(this.state);

    if (this.state.pendingCaptures > 0) {
      const capMove = legalMoves.find((m) => m.type === 'capture' && m.target === nodeId);
      if (capMove) {
        this._commitMove(capMove);
      }
      return;
    }

    const phase = getPlayerPhase(this.state, this.state.currentPlayer);

    if (phase === 'placing') {
      const placeMove = legalMoves.find((m) => m.type === 'place' && m.to === nodeId);
      if (placeMove) {
        this._commitMove(placeMove);
      }
      return;
    }

    if (this.selectedNode === nodeId) {
      this.selectedNode = null;
      sound.playSelect();
      this.render();
      return;
    }

    if (this.selectedNode !== null) {
      const move = legalMoves.find((m) => m.from === this.selectedNode && m.to === nodeId);
      if (move) {
        this._animateAndCommitMove(move);
        return;
      }
    }

    if (this.state.board[nodeId] === this.state.currentPlayer) {
      const hasMoveFromHere = legalMoves.some((m) => m.from === nodeId);
      if (hasMoveFromHere) {
        this.selectedNode = nodeId;
        this.newlyPlacedNode = null;
        sound.playSelect();
        this.render();
      }
    }
  }

  render() {
    this._renderHud();
    this._renderBoard();
  }

  _renderHud() {
    const { state } = this;
    const current = state.currentPlayer;
    const isAiMode = this.mode === 'ai';

    this.elRoleLight.hidden = !isAiMode;
    this.elRoleDark.hidden = !isAiMode;
    if (isAiMode) {
      const lightIsHuman = this.humanColor === 'light';
      this.elRoleLight.textContent = lightIsHuman ? 'You' : 'AI';
      this.elRoleLight.className = `role-badge ${lightIsHuman ? 'is-human' : 'is-ai'}`;
      this.elRoleDark.textContent = lightIsHuman ? 'AI' : 'You';
      this.elRoleDark.className = `role-badge ${lightIsHuman ? 'is-ai' : 'is-human'}`;
    }

    this.elHandLight.textContent = String(state.inHand.light);
    this.elHandDark.textContent = String(state.inHand.dark);
    this.elBoardLight.textContent = String(countBoardCows(state.board, 'light'));
    this.elBoardDark.textContent = String(countBoardCows(state.board, 'dark'));

    this.elCardLight.classList.toggle('is-active', state.status === 'playing' && current === 'light');
    this.elCardDark.classList.toggle('is-active', state.status === 'playing' && current === 'dark');
    this.elCardLight.classList.toggle('is-winner', state.status === 'won' && state.winner === 'light');
    this.elCardDark.classList.toggle('is-winner', state.status === 'won' && state.winner === 'dark');

    if (state.status === 'playing' && state.pendingCaptures > 0) {
      this.elCapturePill.hidden = false;
      this.elCapturePill.textContent = `Capture ${state.pendingCaptures}`;
      this.elSidePill.hidden = true;
    } else {
      this.elCapturePill.hidden = true;
      if (state.status === 'playing' && this.hasStartedGame && this.assignedSideLabel) {
        this.elSidePill.hidden = false;
        this.elSidePill.textContent = this.assignedSideLabel;
      } else {
        this.elSidePill.hidden = true;
      }
    }

    if (state.status !== 'playing' && !this.gameOverDismissed) {
      let outcome = 'draw';
      let eyebrow = 'DRAW';
      let title = 'EVEN MATCH';
      let showRibbon = false;

      if (state.status === 'won') {
        if (isAiMode) {
          if (state.winner === this.humanColor) {
            outcome = 'win';
            eyebrow = 'VICTORY!';
            title = 'YOU WIN!';
            showRibbon = true;
          } else {
            outcome = 'loss';
            eyebrow = 'DEFEAT';
            title = 'AI WINS';
            showRibbon = false;
          }
        } else {
          outcome = 'win';
          eyebrow = 'VICTORY!';
          title = `${PLAYER_LABELS[state.winner].toUpperCase()} WINS!`;
          showRibbon = true;
        }
      }

      const statSubject = isAiMode
        ? this.humanColor
        : state.status === 'won'
          ? state.winner
          : null;
      const captures = statSubject
        ? this.matchStats.captures[statSubject]
        : this.matchStats.captures.light + this.matchStats.captures.dark;
      const mills = statSubject
        ? this.matchStats.mills[statSubject]
        : this.matchStats.mills.light + this.matchStats.mills.dark;

      this.elGameOverModal.setAttribute('data-outcome', outcome);
      this.elGameOverEyebrow.textContent = eyebrow;
      this.elGameOverTitle.textContent = title;
      this.elGameOverRibbon.hidden = !showRibbon;
      this.elStatCaptures.textContent = String(captures);
      this.elStatMills.textContent = String(mills);
      this.elStatMoves.textContent = String(this.matchStats.moves);
      this.elGameOverModal.hidden = false;
    } else if (state.status === 'playing') {
      this.elGameOverModal.hidden = true;
    }

    this.elBtnUndo.disabled = this.undoSnapshot === null;
  }

  _renderBoard() {
    const { state } = this;
    const legalMoves = getLegalMoves(state);
    const current = state.currentPlayer;
    const phase = getPlayerPhase(state, current);
    const lightFlying = state.status === 'playing' && getPlayerPhase(state, 'light') === 'flying';
    const darkFlying = state.status === 'playing' && getPlayerPhase(state, 'dark') === 'flying';
    const humanCanAct =
      this.hasStartedGame &&
      state.status === 'playing' &&
      !this._isAiTurn() &&
      !this.isAnimating;

    this.layerMills.replaceChildren();
    this.layerTargets.replaceChildren();
    this.layerPieces.replaceChildren();

    // 1. Animated golden mill beams (with dark contrast halo so it glows brightly on all 3 surfaces)
    if (state.formedMills.length > 0 && state.pendingCaptures > 0) {
      for (const mill of state.formedMills) {
        const start = nodeCoords(mill[0]);
        const end = nodeCoords(mill[2]);
        this.layerMills.appendChild(
          createSvgEl('line', {
            x1: start.cx,
            y1: start.cy,
            x2: end.cx,
            y2: end.cy,
            class: 'mill-beam-outline',
          })
        );
        this.layerMills.appendChild(
          createSvgEl('line', {
            x1: start.cx,
            y1: start.cy,
            x2: end.cx,
            y2: end.cy,
            class: 'mill-beam-glow',
            filter: 'url(#mill-glow)',
          })
        );
        this.layerMills.appendChild(
          createSvgEl('line', {
            x1: start.cx,
            y1: start.cy,
            x2: end.cx,
            y2: end.cy,
            class: 'mill-beam-core',
          })
        );
      }
    }

    // 2. Origin ghost ring while dragging a piece
    if (this.drag && this.drag.active) {
      const origin = nodeCoords(this.drag.originNode);
      this.layerTargets.appendChild(
        createSvgEl('circle', {
          cx: origin.cx,
          cy: origin.cy,
          r: COW_RADIUS - 3,
          class: 'origin-ghost-ring',
        })
      );
    }

    // 3. Last-move glowing ring
    const lastTargetNode =
      state.lastMove && state.lastMove.type !== 'capture' ? state.lastMove.to : null;
    if (lastTargetNode !== null && lastTargetNode !== this.hiddenNode && state.board[lastTargetNode]) {
      const { cx, cy } = nodeCoords(lastTargetNode);
      this.layerTargets.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS + 6.5,
          class: 'last-move-ring-soft',
        })
      );
      this.layerTargets.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS + 5.5,
          class: 'last-move-ring',
        })
      );
    }

    // 4. Legal move / capture target highlights
    const destinationSet = new Set();
    const selectableSet = new Set();
    const capturableSet = new Set();

    if (humanCanAct || (this.drag && this.drag.active)) {
      if (state.pendingCaptures > 0) {
        for (const id of getCapturableNodes(state, current)) {
          capturableSet.add(id);
        }
      } else if (phase === 'placing') {
        for (const m of legalMoves) destinationSet.add(m.to);
      } else {
        for (const m of legalMoves) {
          selectableSet.add(m.from);
          if (this.selectedNode === m.from) {
            destinationSet.add(m.to);
          }
        }
      }
    }

    const snapHover = this.drag && this.drag.active ? this.drag.hoverTarget : null;

    for (const nodeId of destinationSet) {
      const { cx, cy } = nodeCoords(nodeId);
      if (phase === 'placing') {
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 14,
            class: 'target-ring-placing',
          })
        );
      } else if (snapHover === nodeId) {
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 23,
            class: 'target-ring-snap',
          })
        );
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 6.5,
            class: 'target-dot-move',
          })
        );
      } else {
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 17,
            class: 'target-ring-move',
          })
        );
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 13.5,
            class: 'target-ring-move-inner',
          })
        );
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 5.5,
            class: 'target-dot-move',
          })
        );
      }
    }

    // 5. Render bespoke themed medallions + Flying aura & state halos
    const opponent = getOpponent(current);

    for (let i = 0; i < state.board.length; i += 1) {
      const owner = state.board[i];
      if (!owner || i === this.hiddenNode) continue;

      const { cx, cy } = nodeCoords(i);
      const isSelected = this.selectedNode === i;
      const isCapturable = capturableSet.has(i);
      const isOwnerFlying = owner === 'light' ? lightFlying : darkFlying;
      const isProtectedOppMill =
        humanCanAct &&
        state.pendingCaptures > 0 &&
        owner === opponent &&
        !isCapturable &&
        isNodeInMill(state.board, i);
      const isSelectable =
        humanCanAct &&
        state.pendingCaptures === 0 &&
        phase !== 'placing' &&
        this.selectedNode === null &&
        selectableSet.has(i);

      const g = createSvgEl('g', {
        class: `cow-group${isSelected ? ' is-selected' : ''}${
          this.newlyPlacedNode === i ? ' is-new' : ''
        }`,
      });

      if (isOwnerFlying && !isCapturable && !isSelected) {
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 7,
            class: 'cow-flying-aura-soft',
          })
        );
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 5.5,
            class: 'cow-flying-aura',
          })
        );
      }

      if (isSelected) {
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 6.5,
            class: 'cow-selected-ring',
          })
        );
      } else if (isCapturable) {
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 7.5,
            class: 'cow-capturable-outer',
          })
        );
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 4,
            class: 'cow-capturable-inner',
          })
        );
      } else if (isProtectedOppMill) {
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 4.5,
            class: 'cow-protected-ring',
          })
        );
      } else if (isSelectable && !isOwnerFlying) {
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 4,
            class: 'cow-selectable-halo',
          })
        );
      }

      g.appendChild(buildCowVisual(owner, cx, cy, this.theme, { filterId: 'piece-shadow' }));
      this.layerPieces.appendChild(g);
    }

    // 6. Update hit-target accessibility & drag cursors
    const hitCircles = this.layerHits.children;
    for (let i = 0; i < hitCircles.length; i += 1) {
      const hit = hitCircles[i];
      const owner = state.board[i];
      const isDraggable =
        humanCanAct &&
        state.pendingCaptures === 0 &&
        phase !== 'placing' &&
        selectableSet.has(i);
      const interactive =
        humanCanAct &&
        (destinationSet.has(i) ||
          capturableSet.has(i) ||
          selectableSet.has(i) ||
          this.selectedNode === i);

      hit.classList.toggle('is-draggable', isDraggable);
      hit.classList.toggle('is-disabled', !interactive);

      const pieceDesc = owner ? `${PLAYER_LABELS[owner]} cow` : 'empty';
      const actionHint = capturableSet.has(i)
        ? ', capturable'
        : destinationSet.has(i)
          ? ', legal move'
          : this.selectedNode === i
            ? ', selected'
            : '';
      hit.setAttribute('aria-label', `${NODES[i].label}: ${pieceDesc}${actionHint}`);
    }
  }
}

new MorabarabaApp();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  });
}
