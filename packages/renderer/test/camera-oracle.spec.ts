import { barlineDepthScale } from '../src/math.js';
import { describe, expect, it } from 'vitest';
import {
  CAMERA_MOTION_0,
  DEFAULT_PLAY_OPTIONS,
  FIELD_WALL_Z_TABLE,
  JUDGE_POS_Z_OFFSETS,
  SPACE,
  calcPosXCenter,
  calcPosXEdge,
  parseC2s,
  type SimulationSnapshot,
} from '@muniplay/core';
import {
  EXTAP_BURST_COUNT,
  GLYPH_VERTEX_FLOATS,
  GRADE_ATTACK,
  GRADE_GUILTY,
  GRADE_JCR,
  GRADE_JHV,
  GRADE_JUSTICE,
  GlyphQuadBatcher,
  ParticlePool,
  SIMPLE_VERTEX_FLOATS,
  airHeightToWorldY,
  buildAirChevronMesh,
  computeOpticalViewport,
  createCameraMatrices,
  createFieldRenderer,
  createGlyphAtlas,
  evaluateJudgePopupDisplay,
  mat4LookAtRH,
  mat4Multiply,
  mat4PerspectiveFovRH,
  projectWorldToScreen,
  unprojectPointer,
  updateCameraMatrices,
  type FieldInfoMode,
} from '@muniplay/renderer';

describe('camera-oracle: 1920x1080 CAMERA_MOTION_0 golden landmarks & pointer unprojection', () => {
  const W = 1920;
  const H = 1080;
  const cam = createCameraMatrices(CAMERA_MOTION_0.aspect);

  it('scales the 2.9-unit barline by the span between the two ground intersections', () => {
    // Independent ray intersections using the camera pitch and vertical FOV.
    const pitch = Math.atan(54 / 190.5);
    const focal = 540 / Math.tan(27.5 * Math.PI / 360);
    for (const z of [-550, -400, -300, -100, -65]) {
      const y = focal * Math.tan(Math.atan(57 / (44 - z)) - pitch);
      const far = 44 - 57 / Math.tan(pitch + Math.atan((y - 5) / focal));
      const near = 44 - 57 / Math.tan(pitch + Math.atan((y + 5) / focal));
      expect(barlineDepthScale(z, cam.viewProj) * 2.9).toBeCloseTo(near - far, 4);
    }
  });

  it('matches all 7 golden 1920x1080 CAMERA_MOTION_0 pixel landmarks within <= 0.01 px', () => {
    // 1. Judge Center (0, 0, -65) -> (960.00, 1000.24)
    const judgeCenter = projectWorldToScreen(0, 0, SPACE.Z_JUDGE, W, H, cam.viewProj);
    expect(Math.abs(judgeCenter.x - 960.0)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(judgeCenter.y - 1000.24)).toBeLessThanOrEqual(0.01);

    // 2. Judge Left (-32, 0, -65) -> (373.54, 1000.24)
    const judgeLeft = projectWorldToScreen(SPACE.FIELD_X_MIN, 0, SPACE.Z_JUDGE, W, H, cam.viewProj);
    expect(Math.abs(judgeLeft.x - 373.54)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(judgeLeft.y - 1000.24)).toBeLessThanOrEqual(0.01);

    // 3. Judge Right (+32, 0, -65) -> (1546.46, 1000.24)
    const judgeRight = projectWorldToScreen(SPACE.FIELD_X_MAX, 0, SPACE.Z_JUDGE, W, H, cam.viewProj);
    expect(Math.abs(judgeRight.x - 1546.46)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(judgeRight.y - 1000.24)).toBeLessThanOrEqual(0.01);

    // 4. Judge Air h=5 (0, 15.574, -65) -> (960.00, 732.43)
    const airY = airHeightToWorldY(5);
    expect(airY).toBeCloseTo(15.574, 3);
    const judgeAir = projectWorldToScreen(0, airY, SPACE.Z_JUDGE, W, H, cam.viewProj);
    expect(Math.abs(judgeAir.x - 960.0)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(judgeAir.y - 732.43)).toBeLessThanOrEqual(0.01);

    // 5. Spawn -550 (0, 0, -550) -> (960.00, 137.17)
    const spawnFar = projectWorldToScreen(0, 0, SPACE.VISIBILITY_Z_MIN, W, H, cam.viewProj);
    expect(Math.abs(spawnFar.x - 960.0)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(spawnFar.y - 137.17)).toBeLessThanOrEqual(0.01);

    // 6. Joint Far -600 (0, 0, -600) -> (960.00, 120.30)
    const jointFar = projectWorldToScreen(0, 0, SPACE.RIBBON_CLIP_Z_MIN, W, H, cam.viewProj);
    expect(Math.abs(jointFar.x - 960.0)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(jointFar.y - 120.3)).toBeLessThanOrEqual(0.01);

    // 7. Wall -460 (-32..+32, 0, -460) -> (818.89..1101.11, 175.71)
    const wallLeft = projectWorldToScreen(SPACE.FIELD_X_MIN, 0, FIELD_WALL_Z_TABLE[0], W, H, cam.viewProj);
    const wallRight = projectWorldToScreen(SPACE.FIELD_X_MAX, 0, FIELD_WALL_Z_TABLE[0], W, H, cam.viewProj);
    expect(Math.abs(wallLeft.x - 818.89)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(wallLeft.y - 175.71)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(wallRight.x - 1101.11)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(wallRight.y - 175.71)).toBeLessThanOrEqual(0.01);
  });

  it.each([320, 1920, 3840])('inverts the raster offset at a %s px lane and row boundary', (width) => {
    const height = width * 9 / 16;
    const c = createCameraMatrices();
    updateCameraMatrices(c, 16 / 9, { width, height });
    const p = projectWorldToScreen(-0.006, 0, -65.012, width, height, c.viewProj);
    expect(p.x).toBeGreaterThan(width / 2);
    expect(unprojectPointer(p.x / width, p.y / height, c.invViewProj)).toMatchObject({ lane: 7, row: 0 });
  });

  it('verifies exact RH LookAt + PerspectiveFovRH matrix formulas (WebGL2 Z in [-1, 1])', () => {
    const view = mat4LookAtRH(CAMERA_MOTION_0.eye, CAMERA_MOTION_0.target, CAMERA_MOTION_0.up);
    const fovRad = (CAMERA_MOTION_0.fovYDeg * Math.PI) / 180;
    const proj = mat4PerspectiveFovRH(fovRad, CAMERA_MOTION_0.aspect, CAMERA_MOTION_0.near, CAMERA_MOTION_0.far);

    const expectedYScale = 1 / Math.tan(fovRad / 2);
    const expectedXScale = expectedYScale / CAMERA_MOTION_0.aspect;
    expect(proj[5]).toBeCloseTo(expectedYScale, 5);
    expect(proj[0]).toBeCloseTo(expectedXScale, 5);
    expect(proj[11]).toBe(-1);

    const vp = mat4Multiply(proj, view);
    const pt = projectWorldToScreen(0, 0, -65, W, H, vp);
    expect(pt.visible).toBe(true);
    expect(pt.ndcZ).toBeGreaterThan(-1);
    expect(pt.ndcZ).toBeLessThan(1);
    expect(Math.abs(pt.y - 1000.24)).toBeLessThanOrEqual(0.01);
  });

  it('round-trips unprojectPointer accurately across all 16x2 ground lanes, OOB, and Air zones 1..6', () => {
    // Ground lanes 0..15, upper row (Z = -68) and lower row (Z = -62)
    for (let lane = 0; lane < 16; lane++) {
      const worldX = calcPosXCenter(lane, 1);

      const upperScreen = projectWorldToScreen(worldX, 0, SPACE.Z_JUDGE - 3.0, W, H, cam.viewProj);
      const uRes = unprojectPointer(upperScreen.x / W, upperScreen.y / H, cam.invViewProj);
      expect(uRes.lane).toBe(lane);
      expect(uRes.rawLane).toBeCloseTo(lane + 0.5, 4);
      expect(uRes.row).toBe(0);
      expect(uRes.airZone).toBe(0);

      const lowerScreen = projectWorldToScreen(worldX, 0, SPACE.Z_JUDGE + 3.0, W, H, cam.viewProj);
      const lRes = unprojectPointer(lowerScreen.x / W, lowerScreen.y / H, cam.invViewProj);
      expect(lRes.lane).toBe(lane);
      expect(lRes.rawLane).toBeCloseTo(lane + 0.5, 4);
      expect(lRes.row).toBe(1);
      expect(lRes.airZone).toBe(0);
    }

    // Outside field bounds -> lane = -1
    const oobLeft = projectWorldToScreen(calcPosXEdge(-1.5), 0, SPACE.Z_JUDGE, W, H, cam.viewProj);
    const oobLRes = unprojectPointer(oobLeft.x / W, oobLeft.y / H, cam.invViewProj);
    expect(oobLRes.lane).toBe(-1);
    expect(oobLRes.rawLane).toBeLessThan(0);

    const oobRight = projectWorldToScreen(calcPosXEdge(17.5), 0, SPACE.Z_JUDGE, W, H, cam.viewProj);
    const oobRRes = unprojectPointer(oobRight.x / W, oobRight.y / H, cam.invViewProj);
    expect(oobRRes.lane).toBe(-1);
    expect(oobRRes.rawLane).toBeGreaterThan(16);

    // Vertical Air IR zones 1..6 above ground at Z = -65
    for (let zone = 1; zone <= 6; zone++) {
      const worldY = (zone + 0.5) * SPACE.AIR_HEIGHT_UNIT;
      const airScreen = projectWorldToScreen(calcPosXCenter(7, 2), worldY, SPACE.Z_JUDGE, W, H, cam.viewProj);
      const airRes = unprojectPointer(airScreen.x / W, airScreen.y / H, cam.invViewProj);
      expect(airRes.airZone).toBe(zone);
      expect(airRes.rawLane).toBeCloseTo(8.0, 3);
    }

    // Above horizon -> clamped to highest airZone 6
    const skyRes = unprojectPointer(0.5, 0.02, cam.invViewProj);
    expect(skyRes.airZone).toBe(6);
  });

  it('computes locked-16-9 and wide-optical viewports cleanly', () => {
    const ultraWide = computeOpticalViewport(2560, 1080, 'locked-16-9');
    expect(ultraWide.width).toBe(1920);
    expect(ultraWide.height).toBe(1080);
    expect(ultraWide.x).toBe(320);
    expect(ultraWide.aspect).toBeCloseTo(16 / 9, 6);

    const wideOpt = computeOpticalViewport(2560, 1080, 'wide-optical');
    expect(wideOpt.width).toBe(2560);
    expect(wideOpt.x).toBe(0);
    expect(wideOpt.aspect).toBeCloseTo(2560 / 1080, 6);
  });
});

describe('glyph-atlas, JudgePos, FieldInfo (11 modes), and ParticlePool', () => {
  it('unconditionally suppresses FAST/LATE on JHV and honors JudgeDisplayMode + JudgePos Z offsets', () => {
    // JHV with fastLateMode='ALL' and timingSide='FAST' MUST suppress FAST/LATE
    const jhv = evaluateJudgePopupDisplay(GRADE_JHV, 'FAST', 'ALL', 'ALL', 2);
    expect(jhv.showMain).toBe(true);
    expect(jhv.mainKey).toBe('CRITICAL');
    expect(jhv.isHeaven).toBe(true);
    expect(jhv.showSub).toBe(false);
    expect(jhv.worldZ).toBe(SPACE.Z_JUDGE + JUDGE_POS_Z_OFFSETS[2]);

    // JCR with fastLateMode='ALL' shows FAST, but 'JUSTICE_BELOW' suppresses it
    const jcrAll = evaluateJudgePopupDisplay(GRADE_JCR, 'FAST', 'ALL', 'ALL', 0);
    expect(jcrAll.showSub).toBe(true);
    expect(jcrAll.subKey).toBe('FAST');
    expect(jcrAll.worldZ).toBe(-65);

    const jcrJusBelow = evaluateJudgePopupDisplay(GRADE_JCR, 'FAST', 'ALL', 'JUSTICE_BELOW', 1);
    expect(jcrJusBelow.showSub).toBe(false);
    expect(jcrJusBelow.worldZ).toBe(-105);

    // JUSTICE with JUSTICE_BELOW shows LATE; ATTACK_BELOW suppresses JUSTICE
    expect(evaluateJudgePopupDisplay(GRADE_JUSTICE, 'LATE', 'ALL', 'JUSTICE_BELOW', 3).showSub).toBe(true);
    expect(evaluateJudgePopupDisplay(GRADE_JUSTICE, 'LATE', 'ALL', 'ATTACK_BELOW', 3).showSub).toBe(false);
    expect(evaluateJudgePopupDisplay(GRADE_ATTACK, 'LATE', 'ALL', 'ATTACK_BELOW', 3).showSub).toBe(true);

    // NO_JHV hides JHV main text; ERROR_ONLY hides JHV & JCR; OFF hides all
    expect(evaluateJudgePopupDisplay(GRADE_JHV, 'NONE', 'NO_JHV', 'ALL', 0).showMain).toBe(false);
    expect(evaluateJudgePopupDisplay(GRADE_JCR, 'FAST', 'ERROR_ONLY', 'ALL', 0).showMain).toBe(false);
    expect(evaluateJudgePopupDisplay(GRADE_GUILTY, 'LATE', 'OFF', 'ALL', 0).showMain).toBe(false);
  });

  it('batches all 11 Layer 14 FieldInfo modes cleanly in headless Node', () => {
    const atlas = createGlyphAtlas();
    const batcher = new GlyphQuadBatcher(atlas);
    const snap: SimulationSnapshot = {
      mode: 'autoplay',
      curFrame: 600,
      curMs: 10000,
      score: 1_008_500,
      ceilingScore: 1_009_200,
      maxScore: 1_010_000,
      combo: 245,
      maxCombo: 245,
      rank: 'SSS',
      lamp: 'AJ',
      gauge: 0.95,
      cleared: true,
      trackSkipped: false,
      judgedCount: 245,
      totalCount: 500,
      counts: { jhv: 200, jcr: 40, jus: 5, atk: 0, mis: 0, fast: 3, late: 2 },
      holdLoopActive: false,
      slideLoopActive: false,
      airHoldLoopActive: false,
      finished: false,
    };

    const modes: FieldInfoMode[] = [
      'OFF',
      'COMBO',
      'SCORE',
      'SCORE_MINUS',
      'BORDER_S',
      'BORDER_S_PLUS',
      'BORDER_SS',
      'BORDER_SS_PLUS',
      'BORDER_SSS',
      'BORDER_SSS_PLUS',
      'FAST_LATE',
    ];

    for (const m of modes) {
      batcher.reset();
      batcher.emitFieldInfo(m, snap);
      if (m === 'OFF') {
        expect(batcher.quadCount).toBe(0);
      } else {
        expect(batcher.quadCount).toBeGreaterThan(0);
      }
    }
  });

  it('emits all 8 ExTap directional bursts into the 4,096-slot ParticlePool', () => {
    const pool = new ParticlePool();
    expect(pool.capacity).toBe(4096);
    const dirs = ['UP', 'DW', 'CE', 'RC', 'LC', 'RS', 'LS', 'BS'] as const;
    for (const d of dirs) {
      pool.emitExTapBurst(0, 0, -65, 16, d);
    }
    const active = pool.update(1 / 60);
    expect(active).toBe(dirs.length * EXTAP_BURST_COUNT);
    // Advance past lifetime -> all particles expire cleanly
    for (let i = 0; i < 40; i++) pool.update(0.05);
    expect(pool.update(0.05)).toBe(0);
  });

  it('deduplicates rolling recentJudges, stacks note popups, and tints mid-song COMBO gold/cyan', () => {
    const atlas = createGlyphAtlas();
    const batcher = new GlyphQuadBatcher(atlas);

    const rollingJudges = [
      { tickId: 10, noteId: 1, category: 'TAP' as const, grade: GRADE_JHV, timingSide: 'NONE' as const, deltaFrame: 0, frame: 100, lane: 4, width: 4, height: 0 },
      { tickId: 11, noteId: 2, category: 'TAP' as const, grade: GRADE_JHV, timingSide: 'NONE' as const, deltaFrame: 0, frame: 100, lane: 10, width: 4, height: 0 },
    ];

    // Feed the exact same 2-element rolling array across 10 consecutive frames
    for (let f = 0; f < 10; f++) {
      batcher.ingestJudges(rollingJudges, 1000 + f * 16.67, DEFAULT_PLAY_OPTIONS);
    }
    const activeAfterRolling = batcher.popups.filter((p) => p.active);
    expect(activeAfterRolling.length).toBe(2);
    // StartMs must remain anchored at initial ingestion (1000ms), NOT reset every frame!
    expect(activeAfterRolling[0].startMs).toBe(1000);
    expect(activeAfterRolling[1].startMs).toBe(1000);

    // Another note close to tickId 10 stacks on top of it, as on the cabinet
    batcher.ingestJudges(
      [
        { tickId: 12, noteId: 3, category: 'TAP' as const, grade: GRADE_JUSTICE, timingSide: 'LATE' as const, deltaFrame: 2, frame: 105, lane: 5, width: 4, height: 0 },
      ],
      1180,
      DEFAULT_PLAY_OPTIONS,
    );
    expect(batcher.popups.filter((p) => p.active).length).toBe(3);

    // Mid-song COMBO FieldInfo (lamp === 'NONE') must tint gold on AJ pace and cyan on FC pace
    const baseSnap: SimulationSnapshot = {
      mode: 'autoplay',
      curFrame: 200,
      curMs: 3333,
      score: 500_000,
      ceilingScore: 1_010_000,
      maxScore: 1_010_000,
      combo: 80,
      maxCombo: 80,
      rank: 'D',
      lamp: 'NONE',
      gauge: 0.4,
      cleared: false,
      trackSkipped: false,
      judgedCount: 80,
      totalCount: 200,
      counts: { jhv: 80, jcr: 0, jus: 0, atk: 0, mis: 0, fast: 0, late: 0 },
      holdLoopActive: false,
      slideLoopActive: false,
      airHoldLoopActive: false,
      finished: false,
    };

    batcher.reset();
    batcher.emitFieldInfo('COMBO', baseSnap);
    // Vertex color r,g,b at offset 5,6,7 -> gold (1.0, 0.88, 0.32)
    expect(batcher.vertices[5]).toBeCloseTo(1.0, 2);
    expect(batcher.vertices[6]).toBeCloseTo(0.88, 2);
    expect(batcher.vertices[7]).toBeCloseTo(0.32, 2);

    batcher.reset();
    batcher.emitFieldInfo('COMBO', {
      ...baseSnap,
      counts: { ...baseSnap.counts, atk: 1 },
    });
    // FC pace -> cyan (0.38, 0.92, 1.0)
    expect(batcher.vertices[5]).toBeCloseTo(0.38, 2);
    expect(batcher.vertices[6]).toBeCloseTo(0.92, 2);
    expect(batcher.vertices[7]).toBeCloseTo(1.0, 2);
  });

  it('rejects pillarbox and letterbox margins in unprojectPointer and fixes Air chevron outward bevel normals', () => {
    const noop = () => {};
    const mockCtx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'center', textBaseline: 'middle',
      save: noop, restore: noop, beginPath: noop, closePath: noop, rect: noop, clip: noop,
      fillRect: noop, moveTo: noop, lineTo: noop, fill: noop, stroke: noop, fillText: noop,
      createLinearGradient: () => ({ addColorStop: noop }),
    };
    const mockCanvas = {
      width: 2560,
      height: 1080,
      getContext: (type: string) => (type === '2d' ? mockCtx : null),
    } as unknown as HTMLCanvasElement;

    const renderer = createFieldRenderer({ canvas: mockCanvas, backend: 'canvas2d', aspectMode: 'locked-16-9' });

    // Ultrawide 2560x1080 pillarboxed: left/right black bars must return lane=-1, airZone=0
    renderer.resize(2560, 1080, 1);
    const leftBar = renderer.unprojectPointer(0.05, 0.5);
    expect(leftBar.lane).toBe(-1);
    expect(leftBar.airZone).toBe(0);
    const rightBar = renderer.unprojectPointer(0.95, 0.5);
    expect(rightBar.lane).toBe(-1);
    expect(rightBar.airZone).toBe(0);

    // Narrow 900x600 letterboxed: top/bottom black bars must return lane=-1, airZone=0
    renderer.resize(900, 600, 1);
    const topBar = renderer.unprojectPointer(0.5, 0.02);
    expect(topBar.lane).toBe(-1);
    expect(topBar.airZone).toBe(0);
    const bottomBar = renderer.unprojectPointer(0.5, 0.98);
    expect(bottomBar.lane).toBe(-1);
    expect(bottomBar.airZone).toBe(0);

    // Verify buildAirChevronMesh() side bevel normals point OUTWARD (not inward)
    const chev = buildAirChevronMesh();
    const v = chev.vertices;
    // Side bevel vertices start after front (6) + back (6) = 12 vertices
    // Edge 0->1 goes from apex (0, 0.5) to (-0.5, -0.1): outward normal must have nx < 0, ny > 0!
    const edge0Nx = v[12 * SIMPLE_VERTEX_FLOATS + 3];
    const edge0Ny = v[12 * SIMPLE_VERTEX_FLOATS + 4];
    expect(edge0Nx).toBeLessThan(0);
    expect(edge0Ny).toBeGreaterThan(0);
    expect(GLYPH_VERTEX_FLOATS).toBe(9);
  });

  it('falls back cleanly to Canvas2DFallbackRenderer via createFieldRenderer and renders a full chart frame', () => {
    const noop = () => {};
    const labels = new Map<string, number>();
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'center',
      textBaseline: 'middle',
      save: noop,
      restore: noop,
      beginPath: noop,
      closePath: noop,
      rect: noop,
      clip: noop,
      fillRect: noop,
      moveTo: noop,
      lineTo: noop,
      fill: noop,
      stroke: noop,
      fillText: (text: string, _x: number, y: number) => labels.set(text, y),
      createLinearGradient: () => ({ addColorStop: noop }),
    };
    const mockCanvas = {
      width: 1920,
      height: 1080,
      getContext: (type: string) => (type === '2d' ? mockCtx : null),
    } as unknown as HTMLCanvasElement;

    const renderer = createFieldRenderer({
      canvas: mockCanvas,
      backend: 'auto',
      aspectMode: 'locked-16-9',
      stagePalette: 0,
    });
    expect(renderer.backend).toBe('canvas2d');

    const chart = parseC2s(
      [
        'BPM\t0\t0\t120',
        'TAP\t1\t0\t0\t4',
        'CHR\t1\t48\t4\t4\tUP',
        'HLD\t1\t96\t8\t4\t96',
        'SLD\t1\t192\t2\t4\t96\t6\t4\tSLD',
        'ALD\t1\t288\t4\t4\t48\t5.0\t96\t8\t4\t5.0\tCYN',
      ].join('\n'),
    );

    renderer.setChart(chart);
    renderer.resize(1920, 1080, 1);
    const snap: SimulationSnapshot = {
      mode: 'autoplay',
      curFrame: 120,
      curMs: 2000,
      score: 500_000,
      ceilingScore: 1_010_000,
      maxScore: 1_010_000,
      combo: 42,
      maxCombo: 42,
      rank: 'C',
      lamp: 'AJC',
      gauge: 0.5,
      cleared: false,
      trackSkipped: false,
      judgedCount: 42,
      totalCount: 100,
      counts: { jhv: 42, jcr: 0, jus: 0, atk: 0, mis: 0, fast: 0, late: 0 },
      holdLoopActive: true,
      slideLoopActive: false,
      airHoldLoopActive: false,
      finished: false,
    };

    renderer.render({
      curFrame: 120,
      curMs: 2000,
      options: { ...DEFAULT_PLAY_OPTIONS, fieldWallLevel: 4, guideLineDivision: 8 },
      snapshot: snap,
      recentJudges: [],
      input: { groundMask: 0x0003, airMask: 0b001100 },
      fieldInfoMode: 'COMBO',
    });

    const tel = renderer.getTelemetry();
    expect(tel.backend).toBe('canvas2d');
    expect(tel.drawCalls).toBeGreaterThan(4);
    expect(tel.activeNotes).toBeGreaterThan(0);

    const judge = { category: 'TAP', grade: GRADE_JUSTICE, timingSide: 'FAST', lane: 9, width: 3,
      height: 0, tickId: 1, noteId: 1, frame: 120, deltaFrame: -3 } as const;
    for (const curFrame of [120, 126]) {
      renderer.render({
        curFrame, curMs: curFrame * 1000 / 60,
        options: { ...DEFAULT_PLAY_OPTIONS, judgePosIndex: 3 },
        snapshot: { ...snap, ceilingScore: 1_009_982 },
        input: { groundMask: 0, airMask: 0 }, recentJudges: [judge], fieldInfoMode: 'SCORE_MINUS',
      });
    }
    expect(labels.get('SCORE 1,009,982')).toBeCloseTo(441, 0);
    expect(labels.get('42')).toBeGreaterThan(labels.get('SCORE 1,009,982')!);
    expect(labels.get('FAST')).toBeGreaterThan(labels.get('JUSTICE')!);
    expect(labels.get('FAST')).toBeLessThan(410);

    // Center judge line unprojection via renderer matches exact lane 8 boundary
    const unproj = renderer.unprojectPointer(0.5, 1000.24 / 1080);
    expect(unproj.rawLane).toBeCloseTo(8.0, 2);
    expect(unproj.airZone).toBe(0);

    renderer.dispose();
  });
});
