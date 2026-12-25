/**
 * Pure zero-import `.c2s` source generator for Demo 3 — Hyperion 120.
 * 180 BPM, 52 bars (~69.3s), tuned so `chart.judgeCounts.all === 3000` EXACTLY.
 *
 * Kept free of local `.js` imports so both TypeScript/Vite and native Node v24
 * (`scripts/bench-zero-alloc.mjs`) can import the exact same SSOT chart source.
 */

const RAINBOW_COLORS = [
  'RED',
  'ORN',
  'YEL',
  'GRN',
  'CYN',
  'BLU',
  'VLT',
  'PNK',
  'AQA',
  'LIM',
] as const;

const EX_DIRS = ['UP', 'DW', 'CE', 'RC', 'LC', 'RS', 'LS', 'BS'] as const;

function buildHyperion120C2s(): string {
  const lines: string[] = [
    'VERSION\t1.11.00\t1.11.00',
    'MUSIC\t9003',
    'SEQUENCEID\t0',
    'DIFFICULT\t04',
    'LEVEL\t15.2',
    'CREATOR\tMuniPlay Studio',
    'BPM_DEF\t180.000\t180.000\t180.000\t180.000',
    'MET_DEF\t4\t4',
    'RESOLUTION\t384',
    'CLK_DEF\t384',
    'PROGJUDGE_BPM\t240.000',
    'PROGJUDGE_AER\t0.999',
    'TUTORIAL\t0',
    'BPM\t0\t0\t180.000',
    'MET\t0\t0\t4\t4',
    'CLK\t0\t0',
    'CLK\t0\t96',
    'CLK\t0\t192',
    'CLK\t0\t288',

    // =========================================================================
    // Act IV Climax Soflan Drop & Split Choreography (Bars 29–36)
    // =========================================================================
    'SFL\t29\t0\t192\t0.500',
    'STP\t29\t192\t96',
    'SFL\t29\t288\t96\t1.650',
    'SFL\t30\t0\t384\t1.350',
    'DCM\t30\t0\t384\t1.300',
    'SLA\t31\t0\t0\t8\t768\t1',
    'SLA\t31\t0\t8\t8\t768\t2',
    'SLP\t31\t0\t768\t0.750\t1',
    'SLP\t31\t0\t768\t1.500\t2',
    'SFL\t33\t0\t384\t1.250',
    'SFL\t35\t192\t192\t1.400',
  ];

  // =========================================================================
  // Act I (Bars 1–8): High-Speed 16th ExTap/Tap Streams, Jacks & Flicks
  // =========================================================================
  for (let bar = 1; bar <= 8; bar++) {
    const rev = (bar & 1) === 0;
    for (let step = 0; step < 16; step++) {
      const tick = step * 24;
      const lane = rev ? 14 - ((step * 2) % 16) : (step * 2) % 16;
      if (step % 4 === 0) {
        const dir = EX_DIRS[(bar + step / 4) % EX_DIRS.length];
        lines.push(`CHR\t${bar}\t${tick}\t${lane}\t2\t${dir}`);
        if (step === 0 || step === 8) {
          lines.push(`AIR\t${bar}\t${tick}\t${lane}\t2\tCHR\t${RAINBOW_COLORS[bar % RAINBOW_COLORS.length]}`);
        }
      } else if (step === 14) {
        lines.push(`FLK\t${bar}\t${tick}\t${lane}\t2\t${lane < 8 ? 'L' : 'R'}`);
      } else {
        lines.push(`TAP\t${bar}\t${tick}\t${lane}\t2`);
      }
    }
    // Counter-hand 8th chord accents
    for (let b = 0; b < 4; b++) {
      const oppLane = rev ? b * 3 : 12 - b * 3;
      lines.push(`TAP\t${bar}\t${b * 96 + 48}\t${oppLane}\t3`);
    }
  }

  // =========================================================================
  // Act II (Bars 9–18): 4 Simultaneous SLC Ground Weaves + 4 Simultaneous ASC Air Weaves
  // =========================================================================
  for (let block = 0; block < 5; block++) {
    const b0 = 9 + block * 2;
    const b1 = b0 + 1;
    // 4 simultaneous ground SLD/SLC weaving ribbons (width 3 each)
    const groundPaths: ReadonlyArray<readonly [number, number, number, number, number]> = [
      [0, 3, 6, 3, 0],
      [4, 7, 10, 7, 4],
      [9, 6, 3, 6, 9],
      [13, 10, 7, 10, 13],
    ];
    for (let r = 0; r < 4; r++) {
      const [l0, l1, l2, l3, l4] = groundPaths[r];
      lines.push(`SLC\t${b0}\t0\t${l0}\t3\t192\t${l1}\t3\tSLD`);
      lines.push(`SLD\t${b0}\t192\t${l1}\t3\t192\t${l2}\t3\tSLD`);
      lines.push(`SLC\t${b1}\t0\t${l2}\t3\t192\t${l3}\t3\tSLD`);
      lines.push(`SLD\t${b1}\t192\t${l3}\t3\t192\t${l4}\t3\tSLD`);
    }

    // 4 simultaneous 3D ASD/ASC aerial weaving ribbons launched from CHR heads
    const airConfigs: ReadonlyArray<{ lanes: readonly [number, number, number]; heights: readonly [number, number, number]; col: string }> = [
      { lanes: [0, 5, 1], heights: [4.5, 7.0, 5.0], col: RAINBOW_COLORS[(block * 4) % 10] },
      { lanes: [4, 9, 5], heights: [6.5, 4.0, 6.5], col: RAINBOW_COLORS[(block * 4 + 1) % 10] },
      { lanes: [8, 3, 7], heights: [5.0, 7.5, 4.5], col: RAINBOW_COLORS[(block * 4 + 2) % 10] },
      { lanes: [12, 7, 11], heights: [7.0, 4.5, 7.0], col: RAINBOW_COLORS[(block * 4 + 3) % 10] },
    ];
    for (let r = 0; r < 4; r++) {
      const cfg = airConfigs[r];
      const [al0, al1, al2] = cfg.lanes;
      const [h0, h1, h2] = cfg.heights;
      lines.push(`CHR\t${b0}\t96\t${al0}\t3\t${EX_DIRS[r]}`);
      lines.push(`ASC\t${b0}\t96\t${al0}\t3\tCHR\t${h0.toFixed(1)}\t288\t${al1}\t3\t${h1.toFixed(1)}\t${cfg.col}`);
      lines.push(`ASD\t${b1}\t0\t${al1}\t3\tASC\t${h1.toFixed(1)}\t288\t${al2}\t3\t${h2.toFixed(1)}\t${cfg.col}`);
    }

    // Driving 8th ground accents underneath
    for (let s = 0; s < 8; s++) {
      lines.push(`TAP\t${b0}\t${s * 48}\t${(s * 2) % 14}\t2`);
      lines.push(`TAP\t${b1}\t${s * 48}\t${14 - ((s * 2) % 14)}\t2`);
    }
  }

  // =========================================================================
  // Act III (Bars 19–28): Rainbow ALD Air-Crush Curtains + Rapid 16th Streams
  // =========================================================================
  for (let bar = 19; bar <= 28; bar++) {
    const idx = bar - 19;
    const colA = RAINBOW_COLORS[idx % RAINBOW_COLORS.length];
    const colB = RAINBOW_COLORS[(idx + 5) % RAINBOW_COLORS.length];
    const colC = RAINBOW_COLORS[(idx + 2) % RAINBOW_COLORS.length];

    // 3 overlapping colorful ALD Air-Crush curtains per bar (density 24 -> 17 ticks/curtain -> 51 ticks/bar!)
    lines.push(`ALD\t${bar}\t0\t0\t4\t24\t4.5\t192\t6\t4\t7.0\t${colA}`);
    lines.push(`ALD\t${bar}\t192\t6\t4\t24\t7.0\t192\t12\t4\t4.5\t${colA}`);
    lines.push(`ALD\t${bar}\t0\t12\t4\t24\t7.0\t192\t6\t4\t4.5\t${colB}`);
    lines.push(`ALD\t${bar}\t192\t6\t4\t24\t4.5\t192\t0\t4\t7.0\t${colB}`);
    lines.push(`ALD\t${bar}\t0\t4\t8\t48\t6.0\t384\t4\t8\t6.0\t${colC}`);

    // Rapid 16th ground stream with ExTap downbeats & Flick upbeats
    for (let step = 0; step < 16; step++) {
      const tick = step * 24;
      const lane = ((step * 3 + idx * 2) % 14);
      if (step === 0 || step === 8) {
        lines.push(`CHR\t${bar}\t${tick}\t${lane}\t3\t${EX_DIRS[(idx + step) % EX_DIRS.length]}`);
      } else if (step === 4 || step === 12) {
        lines.push(`FLK\t${bar}\t${tick}\t${lane < 8 ? 0 : 12}\t4\t${lane < 8 ? 'L' : 'R'}`);
      } else {
        lines.push(`TAP\t${bar}\t${tick}\t${lane}\t2`);
      }
    }
  }

  // =========================================================================
  // Act IV (Bars 29–36): Climax Soflan Drop + Split SLA + Aerial Surge
  // =========================================================================
  // Bar 29: Brake -> Freeze -> Explosive Launch
  lines.push('HXD\t29\t0\t0\t6\t192\tLC');
  lines.push('HXD\t29\t0\t10\t6\t192\tRC');
  lines.push('CHR\t29\t192\t0\t16\tBS');
  lines.push('AIR\t29\t192\t0\t16\tCHR\tRED');
  for (let k = 0; k < 4; k++) {
    lines.push(`TAP\t29\t${288 + k * 24}\t${k * 4}\t4`);
  }

  // Bars 30–36: Full-throttle climax drop with Holds, Slides, AHD, and ALD bursts
  for (let bar = 30; bar <= 36; bar++) {
    const col = RAINBOW_COLORS[bar % RAINBOW_COLORS.length];
    // Left half holds/slides (TL1 on bars 31–32)
    lines.push(`HXD\t${bar}\t0\t0\t4\t192\tUP`);
    lines.push(`AIR\t${bar}\t192\t0\t4\tHLD\t${col}`);
    lines.push(`SLD\t${bar}\t192\t0\t4\t192\t4\t4\tSLD`);
    // Right half rapid 16th attack (TL2 on bars 31–32)
    for (let step = 0; step < 16; step++) {
      const tick = step * 24;
      const lane = 8 + ((step * 2) % 8);
      if (step % 4 === 0) {
        lines.push(`CHR\t${bar}\t${tick}\t${lane}\t2\t${EX_DIRS[step % EX_DIRS.length]}`);
      } else {
        lines.push(`TAP\t${bar}\t${tick}\t${lane}\t2`);
      }
    }
    // Overhead AirCrush burst + AirHold
    lines.push(`ALD\t${bar}\t0\t2\t12\t24\t5.5\t384\t2\t12\t6.5\t${col}`);
    lines.push(`TAP\t${bar}\t0\t4\t4`);
    lines.push(`AHD\t${bar}\t0\t4\t4\tTAP\t192\t${col}`);
    lines.push(`AHD\t${bar}\t192\t4\t4\tAHD\t192\t${col}`);
  }

  // =========================================================================
  // Act V (Bars 37–51): Maximum-Density Quad-Weave + Rainbow Curtains + 16th Finale
  // =========================================================================
  for (let bar = 37; bar <= 50; bar++) {
    const idx = bar - 37;
    const colA = RAINBOW_COLORS[idx % RAINBOW_COLORS.length];
    const colB = RAINBOW_COLORS[(idx + 4) % RAINBOW_COLORS.length];

    // 4 simultaneous ground SLC/SLD weaves every bar
    lines.push(`SLC\t${bar}\t0\t0\t3\t192\t3\t3\tSLD`);
    lines.push(`SLD\t${bar}\t192\t3\t3\t192\t0\t3\tSLD`);
    lines.push(`SLC\t${bar}\t0\t4\t3\t192\t7\t3\tSLD`);
    lines.push(`SLD\t${bar}\t192\t7\t3\t192\t4\t3\tSLD`);
    lines.push(`SLC\t${bar}\t0\t9\t3\t192\t6\t3\tSLD`);
    lines.push(`SLD\t${bar}\t192\t6\t3\t192\t9\t3\tSLD`);
    lines.push(`SLC\t${bar}\t0\t13\t3\t192\t10\t3\tSLD`);
    lines.push(`SLD\t${bar}\t192\t10\t3\t192\t13\t3\tSLD`);

    // 2 crossing rainbow ALD curtains (density 48 -> 9 ticks each = 18 ticks/bar)
    lines.push(`ALD\t${bar}\t0\t0\t6\t48\t5.0\t384\t10\t6\t7.0\t${colA}`);
    lines.push(`ALD\t${bar}\t0\t10\t6\t48\t7.0\t384\t0\t6\t5.0\t${colB}`);

    // 2 overhead ASC/ASD ribbons
    lines.push(`CHR\t${bar}\t0\t2\t4\tLC`);
    lines.push(`ASC\t${bar}\t0\t2\t4\tCHR\t4.5\t192\t6\t4\t7.5\t${colA}`);
    lines.push(`ASD\t${bar}\t192\t6\t4\tASC\t7.5\t192\t10\t4\t5.0\t${colA}`);
    lines.push(`CHR\t${bar}\t0\t10\t4\tRC`);
    lines.push(`ASC\t${bar}\t0\t10\t4\tCHR\t7.0\t192\t6\t4\t4.5\t${colB}`);
    lines.push(`ASD\t${bar}\t192\t6\t4\tASC\t4.5\t192\t2\t4\t6.5\t${colB}`);

    // 16th-note accent stream
    for (let step = 0; step < 16; step++) {
      const tick = step * 24;
      const lane = (step * 2 + idx) % 14;
      if (step === 15) {
        lines.push(`FLK\t${bar}\t${tick}\t${lane < 8 ? 0 : 12}\t4\t${lane < 8 ? 'L' : 'R'}`);
      } else {
        lines.push(`TAP\t${bar}\t${tick}\t${lane}\t2`);
      }
    }
  }

  // Bar 51: Pre-finale accelerating stair climb (13 taps + 2 edge flicks -> exact 3000 total judges!)
  const bar51Ticks = [0, 48, 96, 120, 144, 168, 192, 216, 240, 264, 288, 312, 336];
  for (let i = 0; i < bar51Ticks.length; i++) {
    lines.push(`TAP\t51\t${bar51Ticks[i]}\t${(i * 2) % 16}\t2`);
  }
  lines.push('FLK\t51\t192\t0\t4\tL');
  lines.push('FLK\t51\t288\t12\t4\tR');

  // Bar 52: Grand 16-lane Finale!
  lines.push('CHR\t52\t0\t0\t16\tCE');
  lines.push('AIR\t52\t0\t0\t16\tCHR\tDEF');

  // Verified SDHD Footer Metadata
  lines.push('T_JUDGE_TAP\t792');
  lines.push('T_JUDGE_HLD\t29');
  lines.push('T_JUDGE_SLD\t796');
  lines.push('T_JUDGE_AIR\t1339');
  lines.push('T_JUDGE_FLK\t44');
  lines.push('T_JUDGE_ALL\t3000');

  return lines.join('\n');
}

export const HYPERION_120_C2S = buildHyperion120C2s();
