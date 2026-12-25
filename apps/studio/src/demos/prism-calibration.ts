import type { BassSection, ChordSection, DemoMusicRecipe, SynthNoteEvent } from './dsp.js';

const B36 = '0123456789abcdefghijklmnopqrstuvwxyz';

function b36(n: number): string {
  return B36[Math.max(0, Math.min(35, Math.round(n)))];
}

/**
 * Emits a single `.sus` measure line `#mmmCC:...` placing `token` (2 chars) at `tick` (0..383).
 * Uses the smallest clean divisor of 384 that lands exactly on `tick`.
 */
function susLine(measure: number, channel: string, tick: number, token: string): string {
  const mStr = String(measure).padStart(3, '0');
  let div = 1;
  if (tick !== 0) {
    const g = gcd(384, tick);
    div = 384 / g;
  }
  const slot = Math.round((tick * div) / 384);
  let body = '';
  for (let i = 0; i < div; i++) {
    body += i === slot ? token : '00';
  }
  return `#${mStr}${channel}: ${body}`;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

const ALL_16_ALD_COLORS = [
  'DEF',
  'RED',
  'ORN',
  'YEL',
  'GRN',
  'CYN',
  'BLU',
  'VLT',
  'PNK',
  'PPL',
  'AQA',
  'LIM',
  'DGR',
  'GRY',
  'BLK',
  'NON',
] as const;

const ALL_8_EX_DIRS = ['UP', 'DW', 'CE', 'RC', 'LC', 'RS', 'LS', 'BS'] as const;

/**
 * Builds Demo 1 — Prism Calibration in ALL THREE chart formats (`.c2s`, `.sus`, `.ugc`)
 * with synchronized musical phrasing and gameplay mechanics at 140 BPM (~55s).
 */
function buildPrismCalibrationSources(): { c2s: string; sus: string; ugc: string } {
  const c2s: string[] = [
    'VERSION\t1.11.00\t1.11.00',
    'MUSIC\t9001',
    'SEQUENCEID\t0',
    'DIFFICULT\t02',
    'LEVEL\t12.5',
    'CREATOR\tMuniPlay Studio',
    'BPM_DEF\t140.000\t140.000\t140.000\t140.000',
    'MET_DEF\t4\t4',
    'RESOLUTION\t384',
    'CLK_DEF\t384',
    'PROGJUDGE_BPM\t240.000',
    'PROGJUDGE_AER\t0.999',
    'TUTORIAL\t0',
    'BPM\t0\t0\t140.000',
    'MET\t0\t0\t4\t4',
    'CLK\t0\t0',
    'CLK\t0\t96',
    'CLK\t0\t192',
    'CLK\t0\t288',
  ];

  const sus: string[] = [
    '#TITLE "Prism Calibration"',
    '#ARTIST "MuniPlay Sound Lab"',
    '#DESIGNER "MuniPlay Studio"',
    '#DIFFICULTY 2',
    '#PLAYLEVEL 12+',
    '#BASEBPM 140',
    '#REQUEST "ticks_per_beat 480"',
    '#BPM01: 140',
    '#00008: 01',
  ];

  const ugc: string[] = [
    '@VER 8',
    '@TITLE Prism Calibration',
    '@ARTIST MuniPlay Sound Lab',
    '@DESIGN MuniPlay Studio',
    '@DIFF 2',
    '@CONST 12.5',
    '@TICKS 96',
    "@BEAT 0:4/4",
    "@BPM 0'0:140",
    "c 0'0",
    "c 0'96",
    "c 0'192",
    "c 0'288",
  ];

  const addTap = (bar: number, tick: number, lane: number, width: number): void => {
    c2s.push(`TAP\t${bar}\t${tick}\t${lane}\t${width}`);
    sus.push(susLine(bar, `1${b36(lane)}`, tick, `1${b36(width)}`));
    ugc.push(`t ${bar}'${tick} ${lane} ${width}`);
  };

  const addExTap = (
    bar: number,
    tick: number,
    lane: number,
    width: number,
    dir: (typeof ALL_8_EX_DIRS)[number],
  ): void => {
    c2s.push(`CHR\t${bar}\t${tick}\t${lane}\t${width}\t${dir}`);
    const susType = dir === 'DW' ? '6' : '2';
    sus.push(susLine(bar, `1${b36(lane)}`, tick, `${susType}${b36(width)}`));
    ugc.push(`x ${bar}'${tick} ${lane} ${width} ${dir}`);
  };

  const addFlick = (bar: number, tick: number, lane: number, width: number, dir: 'L' | 'R'): void => {
    c2s.push(`FLK\t${bar}\t${tick}\t${lane}\t${width}\t${dir}`);
    sus.push(susLine(bar, `1${b36(lane)}`, tick, `3${b36(width)}`));
    ugc.push(`f ${bar}'${tick} ${lane} ${width} ${dir}`);
  };

  const addMine = (bar: number, tick: number, lane: number, width: number): void => {
    c2s.push(`MNE\t${bar}\t${tick}\t${lane}\t${width}`);
    sus.push(susLine(bar, `1${b36(lane)}`, tick, `4${b36(width)}`));
    ugc.push(`d ${bar}'${tick} ${lane} ${width}`);
  };

  let holdChanIdx = 0;
  const addHold = (
    bar: number,
    tick: number,
    lane: number,
    width: number,
    len: number,
    isEx = false,
    exDir: (typeof ALL_8_EX_DIRS)[number] = 'UP',
  ): void => {
    const endTotal = bar * 384 + tick + len;
    const endBar = Math.floor(endTotal / 384);
    const endTick = endTotal - endBar * 384;
    if (isEx) {
      c2s.push(`HXD\t${bar}\t${tick}\t${lane}\t${width}\t${len}\t${exDir}`);
    } else {
      c2s.push(`HLD\t${bar}\t${tick}\t${lane}\t${width}\t${len}`);
    }
    const ch = b36(holdChanIdx++ % 36);
    sus.push(susLine(bar, `2${b36(lane)}${ch}`, tick, `1${b36(width)}`));
    sus.push(susLine(endBar, `2${b36(lane)}${ch}`, endTick, `2${b36(width)}`));
    ugc.push(`h ${bar}'${tick} ${lane} ${width} ${endBar}'${endTick}`);
  };

  const addAir = (
    bar: number,
    tick: number,
    lane: number,
    width: number,
    dir: 'AIR' | 'AUR' | 'AUL' | 'ADW' | 'ADR' | 'ADL',
    parentTag: string,
    color = 'DEF',
  ): void => {
    c2s.push(`${dir}\t${bar}\t${tick}\t${lane}\t${width}\t${parentTag}\t${color}`);
    const susAirMap: Record<typeof dir, string> = {
      AIR: '1',
      ADW: '2',
      AUL: '3',
      AUR: '4',
      ADR: '5',
      ADL: '6',
    };
    sus.push(susLine(bar, `5${b36(lane)}`, tick, `${susAirMap[dir]}${b36(width)}`));
    ugc.push(`a ${bar}'${tick} ${lane} ${width} ${dir}`);
  };

  // =========================================================================
  // Bars 1–3: Tap Width Calibration (every width 2..16!)
  // =========================================================================
  const widthSpec: Array<[number, number, number, number]> = [
    // [bar, tick, lane, width]
    [1, 0, 0, 2],
    [1, 96, 13, 3],
    [1, 192, 2, 4],
    [1, 288, 9, 5],
    [2, 0, 0, 6],
    [2, 96, 9, 7],
    [2, 192, 0, 8],
    [2, 288, 7, 9],
    [3, 0, 0, 10],
    [3, 48, 5, 11],
    [3, 96, 0, 12],
    [3, 144, 3, 13],
    [3, 192, 0, 14],
    [3, 240, 1, 15],
    [3, 288, 0, 16],
  ];
  for (const [b, t, l, w] of widthSpec) {
    addTap(b, t, l, w);
  }

  // =========================================================================
  // Bar 4: 16th-Note Stairs (ascending & descending across 16 lanes)
  // =========================================================================
  for (let i = 0; i < 8; i++) {
    addTap(4, i * 24, i * 2, 2);
  }
  for (let i = 0; i < 8; i++) {
    addTap(4, 192 + i * 24, 14 - i * 2, 2);
  }

  // =========================================================================
  // Bars 5–6: All 8 CHR ExTap Directional Bursts (UP, DW, CE, RC, LC, RS, LS, BS)
  // =========================================================================
  const exPositions: Array<[number, number, number, number, (typeof ALL_8_EX_DIRS)[number]]> = [
    [5, 0, 0, 4, 'UP'],
    [5, 96, 12, 4, 'DW'],
    [5, 192, 4, 8, 'CE'],
    [5, 288, 10, 6, 'RC'],
    [6, 0, 0, 6, 'LC'],
    [6, 96, 8, 6, 'RS'],
    [6, 192, 2, 6, 'LS'],
    [6, 288, 0, 16, 'BS'],
  ];
  for (const [b, t, l, w, dir] of exPositions) {
    addExTap(b, t, l, w, dir);
    // Syncopated companion taps between bursts
    if (t < 288) {
      addTap(b, t + 48, (l + 6) % 12, 3);
    }
  }

  // =========================================================================
  // Bars 7–10: HLD + HXD + AER-trimmed terminal AIR
  // =========================================================================
  // Bar 7: Standard HLD + HXD pair
  addHold(7, 0, 0, 4, 336, false);
  addHold(7, 0, 12, 4, 336, true, 'RC');
  addTap(7, 96, 6, 4);
  addTap(7, 192, 6, 4);
  addTap(7, 288, 6, 4);

  // Bar 8: HLD + terminal AIR (AER-trimmed) & HXD + terminal AIR (parent HLD matches noteType=1!)
  addHold(8, 0, 1, 4, 288, false);
  addAir(8, 288, 1, 4, 'AIR', 'HLD', 'CYN');
  addHold(8, 0, 11, 4, 288, true, 'UP');
  addAir(8, 288, 11, 4, 'AIR', 'HLD', 'PNK');
  addTap(8, 96, 6, 4);
  addTap(8, 192, 6, 4);

  // Bar 9–10: Staggered HLD / HXD with diagonal AUR / AUL terminal Airs
  addHold(9, 0, 0, 4, 192, false);
  addAir(9, 192, 0, 4, 'AUR', 'HLD', 'YEL');
  addHold(9, 192, 12, 4, 192, true, 'LC');
  addAir(10, 0, 12, 4, 'AUL', 'HLD', 'GRN');
  addTap(9, 96, 6, 4);
  addTap(9, 288, 6, 4);
  addHold(10, 96, 4, 8, 240, true, 'CE');
  addAir(10, 336, 4, 8, 'AIR', 'HLD', 'DEF');

  // =========================================================================
  // Bars 11–14: SLD vs SLC vs NCL Slides (and Bezier curve in .sus)
  // =========================================================================
  // Bar 11: Multi-relay SLD chain with guide line
  c2s.push('SLD\t11\t0\t0\t4\t192\t6\t4\tSLD');
  c2s.push('SLD\t11\t192\t6\t4\t192\t12\t4\tSLD');
  sus.push(susLine(11, '30a', 0, '14'));
  sus.push(susLine(11, '36a', 192, '34'));
  sus.push(susLine(12, '3ca', 0, '24'));
  ugc.push("s 11'0 0 4 ; 11'192 6 4 ; 12'0 12 4");
  addTap(11, 96, 12, 4);
  addTap(11, 288, 0, 4);

  // Bar 12: Smooth SLC curve chain (non-relay curve points in C2S/UGC, Bezier type=4 in SUS)
  c2s.push('SLC\t12\t0\t12\t4\t96\t8\t4\tSLD');
  c2s.push('SLC\t12\t96\t8\t4\t96\t2\t4\tSLD');
  c2s.push('SLC\t12\t192\t2\t4\t96\t6\t4\tSLD');
  c2s.push('SLD\t12\t288\t6\t4\t96\t10\t4\tSLD');
  sus.push(susLine(12, '3cb', 0, '14'));
  sus.push(susLine(12, '32b', 192, '44'));
  sus.push(susLine(13, '3ab', 0, '24'));
  ugc.push("s 12'0 12 4 ; 12'96 8 4 C ; 12'192 2 4 C ; 12'288 6 4 C ; 13'0 10 4");

  // Bar 13: Dual mirror NCL slides (no guide line in C2S)
  c2s.push('SLD\t13\t0\t0\t4\t192\t4\t4\tNCL');
  c2s.push('SLD\t13\t192\t4\t4\t192\t0\t4\tNCL');
  c2s.push('SLD\t13\t0\t12\t4\t192\t8\t4\tNCL');
  c2s.push('SLD\t13\t192\t8\t4\t192\t12\t4\tNCL');
  sus.push(susLine(13, '30c', 0, '14'));
  sus.push(susLine(13, '34c', 192, '34'));
  sus.push(susLine(14, '30c', 0, '24'));
  sus.push(susLine(13, '3cd', 0, '14'));
  sus.push(susLine(13, '38d', 192, '34'));
  sus.push(susLine(14, '3cd', 0, '24'));
  ugc.push("s 13'0 0 4 ; 13'192 4 4 ; 14'0 0 4");
  ugc.push("s 13'0 12 4 ; 13'192 8 4 ; 14'0 12 4");

  // Bar 14: ExSlide (SXD + SXC) with terminal AIR
  c2s.push('SXC\t14\t0\t2\t4\t192\t10\t4\tSLD\tRS');
  c2s.push('SXD\t14\t192\t10\t4\t144\t6\t4\tSLD\tCE');
  c2s.push('AIR\t14\t336\t6\t4\tSLD\tORN');
  sus.push(susLine(14, '32e', 0, '14'));
  sus.push(susLine(14, '3ae', 192, '44'));
  sus.push(susLine(14, '36e', 336, '24'));
  sus.push(susLine(14, '56', 336, '14'));
  ugc.push("s 14'0 2 4 ; 14'192 10 4 C ; 14'336 6 4");
  ugc.push("a 14'336 6 4 AIR");

  // =========================================================================
  // Bars 15–16: FLK Edge Outer-Snap & Center Flick Runs
  // =========================================================================
  addFlick(15, 0, 0, 4, 'L');
  addFlick(15, 96, 12, 4, 'R');
  addFlick(15, 192, 0, 2, 'L');
  addFlick(15, 288, 14, 2, 'R');
  addTap(15, 48, 6, 4);
  addTap(15, 144, 6, 4);
  addTap(15, 240, 6, 4);
  addTap(15, 336, 6, 4);

  addFlick(16, 0, 4, 4, 'L');
  addFlick(16, 96, 8, 4, 'R');
  addFlick(16, 192, 2, 4, 'L');
  addAir(16, 192, 2, 4, 'AUL', 'FLK', 'CYN');
  addFlick(16, 288, 10, 4, 'R');
  addAir(16, 288, 10, 4, 'AUR', 'FLK', 'PNK');

  // =========================================================================
  // Bars 17–18: All 6 Air Directions (AIR, AUR, AUL, ADW, ADR, ADL)
  // =========================================================================
  const all6Airs: Array<[number, number, number, number, 'AIR' | 'AUR' | 'AUL' | 'ADW' | 'ADR' | 'ADL', string]> = [
    [17, 0, 2, 4, 'AIR', 'GRN'],
    [17, 96, 10, 4, 'AUR', 'CYN'],
    [17, 192, 2, 4, 'AUL', 'BLU'],
    [17, 288, 6, 4, 'ADW', 'PNK'],
    [18, 0, 10, 4, 'ADR', 'RED'],
    [18, 96, 2, 4, 'ADL', 'VLT'],
    [18, 192, 0, 8, 'AIR', 'YEL'],
    [18, 288, 8, 8, 'ADW', 'ORN'],
  ];
  for (const [b, t, l, w, dir, col] of all6Airs) {
    addTap(b, t, l, w);
    addAir(b, t, l, w, dir, 'TAP', col);
  }

  // =========================================================================
  // Bars 19–20: AHD / AHX AirHolds (with intermediate Actions & AHX ends)
  // =========================================================================
  // Bar 19: TAP + chained AHD -> AHD (intermediate Action at 19:192 + end Action at 20:0)
  addTap(19, 0, 1, 4);
  c2s.push('AHD\t19\t0\t1\t4\tTAP\t192\tGRN');
  c2s.push('AHD\t19\t192\t1\t4\tAHD\t192\tGRN');
  sus.push(susLine(19, '41a', 0, '14'));
  sus.push(susLine(19, '41a', 192, '34'));
  sus.push(susLine(20, '41a', 0, '24'));
  ugc.push("H 19'0 1 4 20'0 1");
  ugc.push("T 19'192 1 4");
  addTap(19, 96, 10, 4);
  addTap(19, 192, 8, 4);
  addTap(19, 288, 12, 4);

  // Bar 20: CHR + chained AHD -> AHX (intermediate Action at 20:192 + no-action AHX end at 21:0)
  addExTap(20, 0, 11, 4, 'UP');
  c2s.push('AHD\t20\t0\t11\t4\tCHR\t192\tCYN');
  c2s.push('AHX\t20\t192\t11\t4\tAHD\t192\tCYN');
  sus.push(susLine(20, '4bb', 0, '14'));
  sus.push(susLine(20, '4bb', 192, '34'));
  sus.push(susLine(21, '4bb', 0, '54'));
  ugc.push("H 20'0 11 4 21'0 AHX");
  ugc.push("T 20'192 11 4");
  addTap(20, 96, 2, 4);
  addTap(20, 192, 4, 4);
  addTap(20, 288, 0, 4);

  // =========================================================================
  // Bars 21–23: ASD / ASC 3D Height Curves (C2S + UGC; mirrored by AirHold+Slide in SUS)
  // =========================================================================
  // Ribbon 1 (Bars 21..22): weaves left->right->left across heights 5.0 -> 7.5 -> 3.0 -> 6.5 -> 5.0
  addExTap(21, 0, 1, 4, 'RS');
  c2s.push('ASC\t21\t0\t1\t4\tCHR\t5.0\t192\t6\t4\t7.5\tCYN');
  c2s.push('ASD\t21\t192\t6\t4\tASC\t7.5\t192\t11\t4\t3.0\tCYN');
  c2s.push('ASC\t22\t0\t11\t4\tASD\t3.0\t192\t6\t4\t6.5\tCYN');
  c2s.push('ASD\t22\t192\t6\t4\tASC\t6.5\t192\t1\t4\t5.0\tCYN');
  ugc.push("S 21'0 1 4 5.0 ; 21'192 6 4 7.5 ASC ; 22'0 11 4 3.0 ASD ; 22'192 6 4 6.5 ASC ; 23'0 1 4 5.0 ASD");
  sus.push(susLine(21, '41c', 0, '14'));
  sus.push(susLine(22, '41c', 0, '34'));
  sus.push(susLine(23, '41c', 0, '24'));

  // Ribbon 2 (Bars 21..22): counter-weaving opposite height phase
  addExTap(21, 0, 11, 4, 'LS');
  c2s.push('ASC\t21\t0\t11\t4\tCHR\t7.0\t192\t6\t4\t3.5\tPNK');
  c2s.push('ASD\t21\t192\t6\t4\tASC\t3.5\t192\t1\t4\t7.0\tPNK');
  c2s.push('ASC\t22\t0\t1\t4\tASD\t7.0\t192\t6\t4\t4.0\tPNK');
  c2s.push('ASD\t22\t192\t6\t4\tASC\t4.0\t192\t11\t4\t6.0\tPNK');
  ugc.push("S 21'0 11 4 7.0 ; 21'192 6 4 3.5 ASC ; 22'0 1 4 7.0 ASD ; 22'192 6 4 4.0 ASC ; 23'0 11 4 6.0 ASD");
  sus.push(susLine(21, '4bd', 0, '14'));
  sus.push(susLine(22, '4bd', 0, '34'));
  sus.push(susLine(23, '4bd', 0, '24'));

  // Bar 23: Ground SLD launching into ascending ASD/ASC sky arc
  c2s.push('SLD\t23\t0\t0\t4\t192\t6\t4\tSLD');
  c2s.push('ASC\t23\t192\t6\t4\tSLD\t4.5\t96\t9\t4\t7.5\tVLT');
  c2s.push('ASD\t23\t288\t9\t4\tASC\t7.5\t96\t12\t4\t5.0\tVLT');
  ugc.push("s 23'0 0 4 ; 23'192 6 4");
  ugc.push("S 23'192 6 4 4.5 ; 23'288 9 4 7.5 ASC ; 24'0 12 4 5.0 ASD");
  sus.push(susLine(23, '30f', 0, '14'));
  sus.push(susLine(23, '36f', 192, '24'));
  sus.push(susLine(23, '46e', 192, '14'));
  sus.push(susLine(24, '46e', 0, '24'));

  // =========================================================================
  // Bars 24–27: All 16 ALD AirCrush Colors (DEF..BLK + NON invisible rail!)
  // =========================================================================
  for (let idx = 0; idx < ALL_16_ALD_COLORS.length; idx++) {
    const color = ALL_16_ALD_COLORS[idx];
    const bar = 24 + Math.floor(idx / 4);
    const tick = (idx % 4) * 96;
    const laneA = (idx % 2 === 0) ? (idx % 4) * 3 : 12 - (idx % 4) * 3;
    const laneB = Math.max(0, Math.min(12, laneA + (idx % 2 === 0 ? 3 : -3)));
    const hA = 4.5 + (idx % 3) * 1.0;
    const hB = 6.5 - (idx % 3) * 0.8;
    const endTotal = bar * 384 + tick + 96;
    const endBar = Math.floor(endTotal / 384);
    const endTick = endTotal - endBar * 384;

    c2s.push(
      `ALD\t${bar}\t${tick}\t${laneA}\t4\t48\t${hA.toFixed(1)}\t96\t${laneB}\t4\t${hB.toFixed(1)}\t${color}`,
    );
    ugc.push(
      `C ${bar}'${tick} ${laneA} 4 48 ${hA.toFixed(1)} ${endBar}'${endTick} ${laneB} 4 ${hB.toFixed(1)} ${color}`,
    );
    // Ground beat-locked taps underneath all 16 AirCrush bursts (present across all 3 formats!)
    addTap(bar, tick, (laneA + 4) % 12, 4);
  }

  // =========================================================================
  // Bars 28–30: MNE Hazard Lanes & Full Mechanics Synthesis
  // =========================================================================
  // Bar 28: Outer hazard mines framing center taps, then center mines framing outer taps
  addMine(28, 0, 0, 4);
  addMine(28, 0, 12, 4);
  addTap(28, 0, 5, 6);
  addMine(28, 96, 5, 6);
  addTap(28, 96, 0, 4);
  addTap(28, 96, 12, 4);
  addMine(28, 192, 0, 4);
  addMine(28, 192, 12, 4);
  addExTap(28, 192, 5, 6, 'CE');
  addMine(28, 288, 6, 4);
  addFlick(28, 288, 0, 4, 'L');
  addFlick(28, 288, 12, 4, 'R');

  // Bar 29: MNE + attached AUR + 16th mini-stairs + edge Flicks
  addMine(29, 0, 6, 4);
  addAir(29, 0, 6, 4, 'AUR', 'MNE', 'RED');
  for (let k = 0; k < 4; k++) {
    addTap(29, 96 + k * 24, k * 3, 3);
  }
  addFlick(29, 192, 12, 4, 'R');
  for (let k = 0; k < 4; k++) {
    addTap(29, 240 + k * 24, 13 - k * 3, 3);
  }
  addFlick(29, 336, 0, 4, 'L');

  // Bar 30: Climax combo (HXD+AIR + SLD+SLC + ALD)
  addHold(30, 0, 0, 4, 288, true, 'UP');
  addAir(30, 288, 0, 4, 'AIR', 'HLD', 'YEL');
  c2s.push('SLD\t30\t0\t12\t4\t144\t8\t4\tSLD');
  c2s.push('SLC\t30\t144\t8\t4\t144\t12\t4\tSLD');
  sus.push(susLine(30, '3cg', 0, '14'));
  sus.push(susLine(30, '38g', 144, '44'));
  sus.push(susLine(30, '3cg', 288, '24'));
  ugc.push("s 30'0 12 4 ; 30'144 8 4 C ; 30'288 12 4");
  c2s.push('ALD\t30\t0\t4\t8\t48\t5.5\t288\t4\t8\t6.5\tAQA');
  ugc.push("C 30'0 4 8 48 5.5 30'288 4 8 6.5 AQA");

  // =========================================================================
  // Bars 31–32: Finale
  // =========================================================================
  for (let k = 0; k < 8; k++) {
    addTap(31, k * 24, k * 2, 2);
  }
  addExTap(31, 192, 0, 8, 'LC');
  addExTap(31, 240, 8, 8, 'RC');
  addFlick(31, 288, 0, 4, 'L');
  addFlick(31, 336, 12, 4, 'R');

  addExTap(32, 0, 0, 16, 'BS');
  addAir(32, 0, 0, 16, 'AIR', 'CHR', 'DEF');

  return {
    c2s: c2s.join('\n'),
    sus: sus.join('\n'),
    ugc: ugc.join('\n'),
  };
}

export const PRISM_CALIBRATION_SOURCES = buildPrismCalibrationSources();

/**
 * Deterministic stereo DSP music recipe for Prism Calibration (140 BPM, A minor / C major).
 */
export const PRISM_CALIBRATION_RECIPE: DemoMusicRecipe = (() => {
  // Energetic 4-bar chord progression: Am9 -> Fmaj7 -> Cmaj7 -> G6
  const progRoots = [45, 41, 48, 43]; // A2, F2, C3, G2
  const progChords: readonly (readonly number[])[] = [
    [57, 60, 64, 67], // Am7
    [53, 57, 60, 64], // Fmaj7
    [60, 64, 67, 71], // Cmaj7
    [55, 59, 62, 67], // G
  ];

  const bassSections: BassSection[] = [];
  const chordSections: ChordSection[] = [];
  for (let bar = 1; bar <= 31; bar++) {
    const idx = (bar - 1) & 3;
    const isBreak = bar >= 21 && bar <= 23;
    const isClimax = bar >= 24 && bar <= 31;
    bassSections.push({
      bar,
      lengthBars: 1,
      rootMidi: progRoots[idx],
      pattern: isBreak ? 'sustained' : isClimax ? 'arp' : bar <= 6 ? 'eighth' : 'octave',
      velocity: isBreak ? 0.28 : 0.35,
    });
    chordSections.push({
      bar,
      lengthBars: 1,
      midis: progChords[idx],
      rhythm: isBreak ? 'pad' : isClimax ? 'gate' : 'stabs',
      velocity: isClimax ? 0.24 : 0.2,
    });
  }
  chordSections.push({ bar: 32, lengthBars: 1, midis: [57, 60, 64, 69], rhythm: 'pad', velocity: 0.26 });

  // Catchy lead motif locked to phrase structure
  const leadNotes: SynthNoteEvent[] = [];
  const bellNotes: SynthNoteEvent[] = [];
  const phraseA = [
    [0, 48, 76],
    [48, 48, 79],
    [96, 48, 81],
    [144, 48, 79],
    [192, 96, 76],
    [288, 48, 74],
    [336, 48, 72],
  ] as const;
  const phraseB = [
    [0, 48, 72],
    [48, 48, 76],
    [96, 48, 79],
    [144, 48, 84],
    [192, 96, 83],
    [288, 96, 79],
  ] as const;

  for (let bar = 1; bar <= 31; bar++) {
    const motif = (bar & 1) === 1 ? phraseA : phraseB;
    const transpose = bar >= 24 ? 12 : 0;
    for (let i = 0; i < motif.length; i++) {
      const [tick, len, midi] = motif[i];
      leadNotes.push({
        bar,
        tick,
        lengthTicks: len - 6,
        midi: midi + (transpose > 0 && i >= 3 ? 0 : 0),
        velocity: bar >= 24 ? 0.33 : 0.28,
        pan: ((bar + i) & 1) === 0 ? -0.2 : 0.2,
      });
    }
    // High sparkle FM bells on Air & AirCrush showcase bars (17..31)
    if (bar >= 17) {
      const chord = progChords[(bar - 1) & 3];
      for (let b = 0; b < 4; b++) {
        bellNotes.push({
          bar,
          tick: b * 96,
          lengthTicks: 64,
          midi: chord[b % chord.length] + 24,
          velocity: 0.2,
          pan: (b & 1) === 0 ? -0.55 : 0.55,
        });
      }
    }
  }
  leadNotes.push({ bar: 32, tick: 0, lengthTicks: 288, midi: 81, velocity: 0.36, pan: 0 });
  bellNotes.push({ bar: 32, tick: 0, lengthTicks: 288, midi: 93, velocity: 0.25, pan: 0 });

  return {
    seed: 0x50524953, // "PRIS"
    totalBars: 33,
    tempoMap: [{ bar: 0, tick: 0, bpm: 140 }],
    bassSections,
    chordSections,
    leadNotes,
    bellNotes,
    drumSections: [
      { startBar: 0, endBar: 1, style: 'intro' },
      { startBar: 1, endBar: 7, style: 'intro' },
      { startBar: 7, endBar: 21, style: 'drive' },
      { startBar: 21, endBar: 24, style: 'break' },
      { startBar: 24, endBar: 32, style: 'climax' },
      { startBar: 32, endBar: 33, style: 'outro' },
    ],
    leadFmRatio: 2.0,
    leadFmIndex: 2.4,
    bellFmRatio: 3.5,
    bellFmIndex: 3.8,
    filterCutoffHz: 4600,
    filterResonance: 1.5,
    delayBeats: 0.75,
    delayFeedback: 0.32,
    delayMix: 0.22,
    chorusMix: 0.2,
    masterGain: 1.0,
  };
})();
