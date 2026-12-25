import {
  AIR_COLOR_PALETTE,
  FIELD_COLOR_TINTS,
  FIELD_WALL_Z_TABLE,
  MS_PER_FRAME,
  SPACE,
  calcPosXCenter,
  calcPosZ,
  getDcmMultiplier,
  getEffectiveDeltaFrame,
  resolveSpeedValue,
  sampleAirSlideStateInto,
  sampleSlideLaneWidthInto,
  type AirDirection,
  type AirSlideSample,
  type ChartData,
  type NoteData,
  type SlideSample,
} from '@muniplay/core';
import {
  GLYPH_VERTEX_FLOATS,
  GRADE_GUILTY,
  GlyphQuadBatcher,
  createGlyphAtlas,
} from '../geometry/glyph-atlas.js';
import {
  NOTE_STYLE,
  NOTE_VERTEX_FLOATS,
  SIMPLE_VERTEX_FLOATS,
  buildAirChevronMesh,
  buildAirStemMesh,
  buildNote9SliceMesh,
} from '../geometry/note-mesh.js';
import {
  RIBBON_VERTEX_FLOATS,
  RibbonBatcher,
  calcActiveHoldGlow,
  unpackRgbHex,
} from '../geometry/ribbon-batcher.js';
import {
  STANDARD_AIR_WORLD_Y,
  airHeightToWorldY,
  airHeightToWorldYBar,
  computeOpticalViewport,
  createCameraMatrices,
  unprojectPointer as unprojectPointerMath,
  updateCameraMatrices,
  type CameraMatrices,
} from '../math.js';
import type {
  AspectMode,
  ChartIR,
  FieldRendererOptions,
  IFieldRenderer,
  OpticalViewport,
  PointerUnprojection,
  RenderFrameState,
  RendererTelemetry,
} from '../types.js';
import { getStagePalette } from './palettes.js';
import { MAX_PARTICLES, PARTICLE_INSTANCE_FLOATS, ParticlePool } from './particles.js';
import {
  BACKDROP_FS,
  BACKDROP_VS,
  BARLINE_FS,
  BARLINE_VS,
  CHEVRON_FS,
  CHEVRON_VS,
  FIELD_DECK_FS,
  FIELD_DECK_VS,
  GLYPH_FS,
  GLYPH_VS,
  NOTE_FS,
  NOTE_VS,
  PARTICLE_FS,
  PARTICLE_VS,
  RIBBON_FS,
  RIBBON_VS,
  WALL_FS,
  WALL_VS,
  createShaderProgram,
} from './shaders.js';

const MAX_BARLINES = 512;
const MAX_NOTE_INSTANCES = 4096;
const MAX_AIR_INSTANCES = 2048;
const NOTE_INSTANCE_FLOATS = 12;
const AIR_INSTANCE_FLOATS = 12;

function getAirDirectionParams(dir: AirDirection | undefined): {
  tiltRad: number;
  flipY: number;
  isDown: boolean;
} {
  switch (dir) {
    case 'AUR':
      return { tiltRad: -0.44, flipY: 1, isDown: false };
    case 'AUL':
      return { tiltRad: 0.44, flipY: 1, isDown: false };
    case 'ADW':
      return { tiltRad: 0.0, flipY: -1, isDown: true };
    case 'ADR':
      return { tiltRad: 0.44, flipY: -1, isDown: true };
    case 'ADL':
      return { tiltRad: -0.44, flipY: -1, isDown: true };
    case 'AIR':
    default:
      return { tiltRad: 0.0, flipY: 1, isDown: false };
  }
}

export class WebGL2FieldRenderer implements IFieldRenderer {
  public readonly backend = 'webgl2' as const;

  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private readonly gl: WebGL2RenderingContext;
  private readonly maxDpr: number;
  private readonly aspectMode: AspectMode;
  private defaultStagePalette: number;

  private chart: ChartIR | null = null;
  private bufferWidth = 1280;
  private bufferHeight = 720;
  private readonly viewport: OpticalViewport = { x: 0, y: 0, width: 1280, height: 720, aspect: 16 / 9 };
  private readonly camera: CameraMatrices;

  // Offscreen MSAA FBO
  private readonly msaaSamples: number;
  private msaaFbo: WebGLFramebuffer | null = null;
  private msaaColorRb: WebGLRenderbuffer | null = null;
  private msaaDepthRb: WebGLRenderbuffer | null = null;

  // Shader programs
  private readonly backdropProg: WebGLProgram;
  private readonly deckProg: WebGLProgram;
  private readonly barlineProg: WebGLProgram;
  private readonly ribbonProg: WebGLProgram;
  private readonly noteProg: WebGLProgram;
  private readonly chevronProg: WebGLProgram;
  private readonly wallProg: WebGLProgram;
  private readonly glyphProg: WebGLProgram;
  private readonly particleProg: WebGLProgram;

  // Cached uniform locations
  private readonly uBackdrop: Record<string, WebGLUniformLocation | null>;
  private readonly uDeck: Record<string, WebGLUniformLocation | null>;
  private readonly uBarline: Record<string, WebGLUniformLocation | null>;
  private readonly uRibbon: Record<string, WebGLUniformLocation | null>;
  private readonly uNote: Record<string, WebGLUniformLocation | null>;
  private readonly uChevron: Record<string, WebGLUniformLocation | null>;
  private readonly uWall: Record<string, WebGLUniformLocation | null>;
  private readonly uGlyph: Record<string, WebGLUniformLocation | null>;
  private readonly uParticle: Record<string, WebGLUniformLocation | null>;

  // VAOs & VBOs
  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly deckVao: WebGLVertexArrayObject;
  private readonly deckVbo: WebGLBuffer;
  private readonly wallVao: WebGLVertexArrayObject;
  private readonly wallVbo: WebGLBuffer;
  private readonly barlineVao: WebGLVertexArrayObject;
  private readonly barlineQuadVbo: WebGLBuffer;
  private readonly barlineInstVbo: WebGLBuffer;

  private readonly ribbonVao: WebGLVertexArrayObject;
  private readonly ribbonVbo: WebGLBuffer;
  private readonly ribbonIbo: WebGLBuffer;
  private ribbonVboCapBytes = 0;
  private ribbonIboCapBytes = 0;

  private readonly noteVao: WebGLVertexArrayObject;
  private readonly noteMeshVbo: WebGLBuffer;
  private readonly noteMeshIbo: WebGLBuffer;
  private readonly noteInstVbo: WebGLBuffer;
  private readonly noteIndexCount: number;

  private readonly chevronVao: WebGLVertexArrayObject;
  private readonly chevronMeshVbo: WebGLBuffer;
  private readonly chevronMeshIbo: WebGLBuffer;
  private readonly chevronInstVbo: WebGLBuffer;
  private readonly chevronIndexCount: number;

  private readonly stemVao: WebGLVertexArrayObject;
  private readonly stemMeshVbo: WebGLBuffer;
  private readonly stemMeshIbo: WebGLBuffer;
  private readonly stemInstVbo: WebGLBuffer;
  private readonly stemIndexCount: number;

  private readonly glyphVao: WebGLVertexArrayObject;
  private readonly glyphVbo: WebGLBuffer;
  private readonly glyphIbo: WebGLBuffer;
  private readonly glyphTexture: WebGLTexture;

  private readonly particleVao: WebGLVertexArrayObject;
  private readonly particleQuadVbo: WebGLBuffer;
  private readonly particleInstVbo: WebGLBuffer;

  // Zero-GC pre-allocated CPU buffers & batchers
  private readonly laneGlow = new Float32Array(16);
  private readonly barlineData = new Float32Array(MAX_BARLINES * 2);
  private readonly noteInstData = new Float32Array(MAX_NOTE_INSTANCES * NOTE_INSTANCE_FLOATS);
  private readonly airBarInstData = new Float32Array(MAX_AIR_INSTANCES * NOTE_INSTANCE_FLOATS);
  private readonly chevronInstData = new Float32Array(MAX_AIR_INSTANCES * AIR_INSTANCE_FLOATS);
  private readonly stemInstData = new Float32Array(MAX_AIR_INSTANCES * AIR_INSTANCE_FLOATS);
  private readonly irRailInstData = new Float32Array(12 * AIR_INSTANCE_FLOATS);
  private readonly colorScratch = new Float32Array(3);

  private readonly shadowBatcher = new RibbonBatcher(2048);
  private readonly groundRibbonBatcher = new RibbonBatcher(8192);
  private readonly airRibbonBatcher = new RibbonBatcher(4096);
  private readonly fieldInfoBatcher: GlyphQuadBatcher;
  private readonly judgePopupBatcher: GlyphQuadBatcher;
  private readonly particlePool = new ParticlePool();

  // Zero-GC per-frame instance counters
  private curGroundNoteCount = 0;
  private curAirBarCount = 0;
  private curChevronCount = 0;
  private curStemCount = 0;

  // Zero-GC scratch objects & seen-tick dedup ring for particles
  private readonly slideSampleScratch: SlideSample = { lane: 0, width: 1 };
  private readonly airSlideSampleScratch: AirSlideSample = { lane: 0, width: 1, height: 1 };
  private readonly seenParticleTicks = new Int32Array(64);
  private seenParticleCursor = 0;

  // Frame state & telemetry
  private lastRenderMs = 0;
  private disposed = false;
  private resourceAllocCount = 0;
  private readonly telemetry: RendererTelemetry = {
    backend: 'webgl2',
    drawCalls: 0,
    activeNotes: 0,
    activeRibbonQuads: 0,
    resourceAllocCount: 0,
  };

  constructor(options: FieldRendererOptions, existingGl?: WebGL2RenderingContext) {
    this.canvas = options.canvas;
    this.maxDpr = options.maxDpr ?? 2;
    this.aspectMode = options.aspectMode ?? 'locked-16-9';
    this.defaultStagePalette = options.stagePalette ?? 0;

    const gl =
      existingGl ??
      (this.canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: true,
        stencil: false,
        powerPreference: 'high-performance',
        premultipliedAlpha: false,
      }) as WebGL2RenderingContext | null);

    if (!gl) {
      throw new Error('[renderer] WebGL2 context unavailable');
    }
    this.gl = gl;

    const ctxAttrs = gl.getContextAttributes?.();
    const canBlitToDefault = !ctxAttrs || (!ctxAttrs.antialias && ctxAttrs.alpha !== false);
    const maxSamples = canBlitToDefault ? Number(gl.getParameter(gl.MAX_SAMPLES) ?? 0) : 0;
    this.msaaSamples = maxSamples >= 2 ? Math.min(4, maxSamples) : 0;

    this.camera = createCameraMatrices();

    // Compile all 9 shader programs
    this.backdropProg = createShaderProgram(gl, BACKDROP_VS, BACKDROP_FS, 'backdrop');
    this.deckProg = createShaderProgram(gl, FIELD_DECK_VS, FIELD_DECK_FS, 'fieldDeck');
    this.barlineProg = createShaderProgram(gl, BARLINE_VS, BARLINE_FS, 'barline');
    this.ribbonProg = createShaderProgram(gl, RIBBON_VS, RIBBON_FS, 'ribbon');
    this.noteProg = createShaderProgram(gl, NOTE_VS, NOTE_FS, 'note');
    this.chevronProg = createShaderProgram(gl, CHEVRON_VS, CHEVRON_FS, 'chevron');
    this.wallProg = createShaderProgram(gl, WALL_VS, WALL_FS, 'fieldWall');
    this.glyphProg = createShaderProgram(gl, GLYPH_VS, GLYPH_FS, 'glyph');
    this.particleProg = createShaderProgram(gl, PARTICLE_VS, PARTICLE_FS, 'particle');

    this.uBackdrop = this.cacheUniforms(this.backdropProg, [
      'uSkyTop',
      'uSkyHorizon',
      'uSkyGlow',
      'uTime',
      'uFieldColorTint',
    ]);
    this.uDeck = this.cacheUniforms(this.deckProg, [
      'uViewProj',
      'uDeckBase',
      'uRailTrim',
      'uGoalLine',
      'uKeyBeam',
      'uFieldColorTint',
      'uGuideDivisions',
      'uWallZ',
      'uWallEnabled',
      'uWallFeather',
      'uLaneGlow',
    ]);
    this.uBarline = this.cacheUniforms(this.barlineProg, ['uViewProj', 'uWallZ', 'uWallEnabled', 'uWallFeather']);
    this.uRibbon = this.cacheUniforms(this.ribbonProg, ['uViewProj', 'uWallZ', 'uWallEnabled', 'uWallFeather']);
    this.uNote = this.cacheUniforms(this.noteProg, [
      'uViewProj',
      'uNoteThickness',
      'uTime',
      'uWallZ',
      'uWallEnabled',
      'uWallFeather',
    ]);
    this.uChevron = this.cacheUniforms(this.chevronProg, ['uViewProj', 'uWallZ', 'uWallEnabled', 'uWallFeather']);
    this.uWall = this.cacheUniforms(this.wallProg, ['uViewProj', 'uWallZ', 'uWallTrim']);
    this.uGlyph = this.cacheUniforms(this.glyphProg, [
      'uViewProj',
      'uAtlas',
      'uWallZ',
      'uWallEnabled',
      'uWallFeather',
      'uClipWall',
    ]);
    this.uParticle = this.cacheUniforms(this.particleProg, ['uViewProj', 'uCamRight', 'uCamUp']);

    // 1. Empty VAO for fullscreen backdrop triangle
    this.emptyVao = this.createVao();

    // 2. Field deck quad (X in [-35.2, +35.2], Y=0, Z in [-600, +50])
    this.deckVao = this.createVao();
    this.deckVbo = this.createBuf();
    gl.bindVertexArray(this.deckVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.deckVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -35.2, 0.0, 50.0,
         35.2, 0.0, 50.0,
        -35.2, 0.0, -600.0,
         35.2, 0.0, -600.0,
      ]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);

    // 3. FieldWall 3D shutter quad (X in [-36, +36], Y in [0, 54])
    this.wallVao = this.createVao();
    this.wallVbo = this.createBuf();
    gl.bindVertexArray(this.wallVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.wallVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        SPACE.FIELD_WALL_X_MIN, SPACE.FIELD_WALL_Y_MIN,
        SPACE.FIELD_WALL_X_MAX, SPACE.FIELD_WALL_Y_MIN,
        SPACE.FIELD_WALL_X_MIN, SPACE.FIELD_WALL_Y_MAX,
        SPACE.FIELD_WALL_X_MAX, SPACE.FIELD_WALL_Y_MAX,
      ]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

    // 4. Instanced Barlines
    this.barlineVao = this.createVao();
    this.barlineQuadVbo = this.createBuf();
    this.barlineInstVbo = this.createBuf();
    gl.bindVertexArray(this.barlineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.barlineQuadVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -32.0,  0.5,
         32.0,  0.5,
        -32.0, -0.5,
         32.0, -0.5,
      ]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.barlineInstVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.barlineData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 8, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 8, 4);
    gl.vertexAttribDivisor(2, 1);

    // 5. Dynamic Ribbon VAO/VBO/IBO
    this.ribbonVao = this.createVao();
    this.ribbonVbo = this.createBuf();
    this.ribbonIbo = this.createBuf();
    gl.bindVertexArray(this.ribbonVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonVbo);
    this.ribbonVboCapBytes = this.groundRibbonBatcher.vertices.byteLength;
    gl.bufferData(gl.ARRAY_BUFFER, this.ribbonVboCapBytes, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ribbonIbo);
    this.ribbonIboCapBytes = this.groundRibbonBatcher.indices.byteLength;
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.ribbonIboCapBytes, gl.DYNAMIC_DRAW);
    const rStride = RIBBON_VERTEX_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, rStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, rStride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, rStride, 20);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, rStride, 36);

    // 6. Instanced 9-slice 3D Note VAO
    const noteMesh = buildNote9SliceMesh();
    this.noteIndexCount = noteMesh.indexCount;
    this.noteVao = this.createVao();
    this.noteMeshVbo = this.createBuf();
    this.noteMeshIbo = this.createBuf();
    this.noteInstVbo = this.createBuf();
    gl.bindVertexArray(this.noteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.noteMeshVbo);
    gl.bufferData(gl.ARRAY_BUFFER, noteMesh.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.noteMeshIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, noteMesh.indices, gl.STATIC_DRAW);
    const nStride = NOTE_VERTEX_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, nStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, nStride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, nStride, 16);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, nStride, 28);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.noteInstVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.noteInstData.byteLength, gl.DYNAMIC_DRAW);
    const niStride = NOTE_INSTANCE_FLOATS * 4;
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, niStride, 0);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, niStride, 16);
    gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 4, gl.FLOAT, false, niStride, 32);
    gl.vertexAttribDivisor(6, 1);

    // 7. Instanced 3D Extruded Air Chevron VAO
    const chevronMesh = buildAirChevronMesh();
    this.chevronIndexCount = chevronMesh.indexCount;
    this.chevronVao = this.createVao();
    this.chevronMeshVbo = this.createBuf();
    this.chevronMeshIbo = this.createBuf();
    this.chevronInstVbo = this.createBuf();
    this.setupAirInstancedVao(
      this.chevronVao,
      this.chevronMeshVbo,
      this.chevronMeshIbo,
      this.chevronInstVbo,
      chevronMesh.vertices,
      chevronMesh.indices,
      this.chevronInstData.byteLength,
    );

    // 8. Instanced Layer 29 Vertical Air Stem & IR Side Rail VAO
    const stemMesh = buildAirStemMesh();
    this.stemIndexCount = stemMesh.indexCount;
    this.stemVao = this.createVao();
    this.stemMeshVbo = this.createBuf();
    this.stemMeshIbo = this.createBuf();
    this.stemInstVbo = this.createBuf();
    this.setupAirInstancedVao(
      this.stemVao,
      this.stemMeshVbo,
      this.stemMeshIbo,
      this.stemInstVbo,
      stemMesh.vertices,
      stemMesh.indices,
      this.stemInstData.byteLength,
    );

    // 9. Procedural Boot-Time Glyph Atlas & Quad Batcher
    const atlas = createGlyphAtlas();
    this.fieldInfoBatcher = new GlyphQuadBatcher(atlas, 128, 1);
    this.judgePopupBatcher = new GlyphQuadBatcher(atlas, 256, 32);

    this.glyphTexture = gl.createTexture()!;
    this.resourceAllocCount++;
    gl.bindTexture(gl.TEXTURE_2D, this.glyphTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (atlas.canvas) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas as TexImageSource);
      gl.generateMipmap(gl.TEXTURE_2D);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    }

    this.glyphVao = this.createVao();
    this.glyphVbo = this.createBuf();
    this.glyphIbo = this.createBuf();
    gl.bindVertexArray(this.glyphVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glyphVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.judgePopupBatcher.vertices.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.glyphIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.judgePopupBatcher.indices.byteLength, gl.DYNAMIC_DRAW);
    const gStride = GLYPH_VERTEX_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, gStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, gStride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, gStride, 20);

    // 10. Instanced 4,096-slot Particle VAO
    this.particleVao = this.createVao();
    this.particleQuadVbo = this.createBuf();
    this.particleInstVbo = this.createBuf();
    gl.bindVertexArray(this.particleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleQuadVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleInstVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.particlePool.instanceData.byteLength, gl.DYNAMIC_DRAW);
    const pStride = PARTICLE_INSTANCE_FLOATS * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, pStride, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, pStride, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, pStride, 32);
    gl.vertexAttribDivisor(3, 1);

    gl.bindVertexArray(null);
    this.seenParticleTicks.fill(-1);

    // Initialize buffer dimensions & MSAA FBO
    const initW = Math.max(1, this.canvas.width || 1280);
    const initH = Math.max(1, this.canvas.height || 720);
    this.resize(initW, initH, 1);
  }

  private createVao(): WebGLVertexArrayObject {
    const vao = this.gl.createVertexArray();
    if (!vao) throw new Error('[renderer] Failed to create VAO');
    this.resourceAllocCount++;
    return vao;
  }

  private createBuf(): WebGLBuffer {
    const buf = this.gl.createBuffer();
    if (!buf) throw new Error('[renderer] Failed to create WebGLBuffer');
    this.resourceAllocCount++;
    return buf;
  }

  private cacheUniforms(
    prog: WebGLProgram,
    names: readonly string[],
  ): Record<string, WebGLUniformLocation | null> {
    const map: Record<string, WebGLUniformLocation | null> = {};
    for (let i = 0; i < names.length; i++) {
      map[names[i]] = this.gl.getUniformLocation(prog, names[i]);
    }
    return map;
  }

  private setupAirInstancedVao(
    vao: WebGLVertexArrayObject,
    meshVbo: WebGLBuffer,
    meshIbo: WebGLBuffer,
    instVbo: WebGLBuffer,
    vertices: Float32Array,
    indices: Uint16Array,
    instBytes: number,
  ): void {
    const gl = this.gl;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, meshVbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    const stride = SIMPLE_VERTEX_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);

    gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
    gl.bufferData(gl.ARRAY_BUFFER, instBytes, gl.DYNAMIC_DRAW);
    const iStride = AIR_INSTANCE_FLOATS * 4;
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, iStride, 0);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, iStride, 16);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, iStride, 32);
    gl.vertexAttribDivisor(5, 1);
  }

  private rebuildMsaaFbo(): void {
    const gl = this.gl;
    if (this.msaaFbo) {
      gl.deleteFramebuffer(this.msaaFbo);
      this.msaaFbo = null;
    }
    if (this.msaaColorRb) {
      gl.deleteRenderbuffer(this.msaaColorRb);
      this.msaaColorRb = null;
    }
    if (this.msaaDepthRb) {
      gl.deleteRenderbuffer(this.msaaDepthRb);
      this.msaaDepthRb = null;
    }

    if (this.msaaSamples < 2) return;

    const fbo = gl.createFramebuffer();
    const colorRb = gl.createRenderbuffer();
    const depthRb = gl.createRenderbuffer();
    if (!fbo || !colorRb || !depthRb) return;

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.bindRenderbuffer(gl.RENDERBUFFER, colorRb);
    gl.renderbufferStorageMultisample(
      gl.RENDERBUFFER,
      this.msaaSamples,
      gl.RGBA8,
      this.bufferWidth,
      this.bufferHeight,
    );
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colorRb);

    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorageMultisample(
      gl.RENDERBUFFER,
      this.msaaSamples,
      gl.DEPTH_COMPONENT24,
      this.bufferWidth,
      this.bufferHeight,
    );
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);

    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
      this.msaaFbo = fbo;
      this.msaaColorRb = colorRb;
      this.msaaDepthRb = depthRb;
      this.resourceAllocCount += 3;
    } else {
      gl.deleteFramebuffer(fbo);
      gl.deleteRenderbuffer(colorRb);
      gl.deleteRenderbuffer(depthRb);
    }
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  setChart(chart: ChartIR | null): void {
    this.chart = chart;
    this.judgePopupBatcher.clearPopups();
    this.particlePool.reset();
    this.seenParticleTicks.fill(-1);
    this.seenParticleCursor = 0;
    this.lastRenderMs = 0;
  }

  resize(widthCssPx: number, heightCssPx: number, dpr = 1): void {
    if (this.disposed) return;
    const clampedDpr = Math.max(1, Math.min(this.maxDpr, Number.isFinite(dpr) ? dpr : 1));
    const w = Math.max(1, Math.round(widthCssPx * clampedDpr));
    const h = Math.max(1, Math.round(heightCssPx * clampedDpr));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.bufferWidth = w;
    this.bufferHeight = h;

    computeOpticalViewport(w, h, this.aspectMode, this.viewport);
    updateCameraMatrices(this.camera, this.viewport.aspect);
    this.rebuildMsaaFbo();
  }

  unprojectPointer(normX: number, normY: number): PointerUnprojection {
    // Map top-down canvas-normalized [0..1] into optical viewport-normalized [0..1],
    // accounting for WebGL2's bottom-left gl.viewport Y origin and rejecting pillarbox/letterbox margins.
    const px = normX * this.bufferWidth;
    const py = normY * this.bufferHeight;
    const topMargin = this.bufferHeight - this.viewport.y - this.viewport.height;
    const vpNormX = (px - this.viewport.x) / this.viewport.width;
    const vpNormY = (py - topMargin) / this.viewport.height;
    if (vpNormX < 0 || vpNormX > 1 || vpNormY < 0 || vpNormY > 1) {
      return { rawLane: -1, lane: -1, row: 0, airZone: 0 };
    }
    return unprojectPointerMath(vpNormX, vpNormY, this.camera.invViewProj);
  }

  getTelemetry(): RendererTelemetry {
    this.telemetry.resourceAllocCount =
      this.resourceAllocCount +
      this.shadowBatcher.allocCount +
      this.groundRibbonBatcher.allocCount +
      this.airRibbonBatcher.allocCount;
    return { ...this.telemetry };
  }

  private drawRibbonBatch(batcher: RibbonBatcher, wallZ: number, wallEnabled: number): number {
    if (batcher.indexCount === 0) return 0;
    const gl = this.gl;
    gl.useProgram(this.ribbonProg);
    gl.uniformMatrix4fv(this.uRibbon.uViewProj, false, this.camera.viewProj);
    gl.uniform1f(this.uRibbon.uWallZ, wallZ);
    gl.uniform1f(this.uRibbon.uWallEnabled, wallEnabled);
    gl.uniform1f(this.uRibbon.uWallFeather, SPACE.FIELD_WALL_FEATHER);

    gl.bindVertexArray(this.ribbonVao);
    const vBytes = batcher.vertexCount * RIBBON_VERTEX_FLOATS * 4;
    const iBytes = batcher.indexCount * 4;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonVbo);
    if (vBytes > this.ribbonVboCapBytes) {
      this.ribbonVboCapBytes = batcher.vertices.byteLength;
      gl.bufferData(gl.ARRAY_BUFFER, this.ribbonVboCapBytes, gl.DYNAMIC_DRAW);
      this.resourceAllocCount++;
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, batcher.vertices.subarray(0, batcher.vertexCount * RIBBON_VERTEX_FLOATS));

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ribbonIbo);
    if (iBytes > this.ribbonIboCapBytes) {
      this.ribbonIboCapBytes = batcher.indices.byteLength;
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.ribbonIboCapBytes, gl.DYNAMIC_DRAW);
      this.resourceAllocCount++;
    }
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, batcher.indices.subarray(0, batcher.indexCount));

    gl.drawElements(gl.TRIANGLES, batcher.indexCount, gl.UNSIGNED_INT, 0);
    return 1;
  }

  private drawGlyphBatch(batcher: GlyphQuadBatcher, wallZ: number, wallEnabled: number, clipWall: number): number {
    if (batcher.indexCount === 0) return 0;
    const gl = this.gl;
    gl.useProgram(this.glyphProg);
    gl.uniformMatrix4fv(this.uGlyph.uViewProj, false, this.camera.viewProj);
    gl.uniform1i(this.uGlyph.uAtlas, 0);
    gl.uniform1f(this.uGlyph.uWallZ, wallZ);
    gl.uniform1f(this.uGlyph.uWallEnabled, wallEnabled);
    gl.uniform1f(this.uGlyph.uWallFeather, SPACE.FIELD_WALL_FEATHER);
    gl.uniform1f(this.uGlyph.uClipWall, clipWall);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.glyphTexture);
    gl.bindVertexArray(this.glyphVao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.glyphVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, batcher.vertices.subarray(0, batcher.vertexCount * GLYPH_VERTEX_FLOATS));
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.glyphIbo);
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, batcher.indices.subarray(0, batcher.indexCount));

    gl.drawElements(gl.TRIANGLES, batcher.indexCount, gl.UNSIGNED_INT, 0);
    return 1;
  }

  private pushNoteInstance(
    buf: Float32Array,
    count: number,
    maxCount: number,
    centerX: number,
    y: number,
    z: number,
    halfW: number,
    style: number,
    heightScale: number,
    zScale: number,
    glow: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): number {
    if (count >= maxCount) return count;
    let o = count * NOTE_INSTANCE_FLOATS;
    buf[o++] = centerX;
    buf[o++] = y;
    buf[o++] = z;
    buf[o++] = halfW;
    buf[o++] = style;
    buf[o++] = heightScale;
    buf[o++] = zScale;
    buf[o++] = glow;
    buf[o++] = r;
    buf[o++] = g;
    buf[o++] = b;
    buf[o++] = a;
    return count + 1;
  }

  private pushAirInstance(
    buf: Float32Array,
    count: number,
    maxCount: number,
    x: number,
    y: number,
    z: number,
    tiltRad: number,
    sx: number,
    sy: number,
    sz: number,
    flipY: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): number {
    if (count >= maxCount) return count;
    let o = count * AIR_INSTANCE_FLOATS;
    buf[o++] = x;
    buf[o++] = y;
    buf[o++] = z;
    buf[o++] = tiltRad;
    buf[o++] = sx;
    buf[o++] = sy;
    buf[o++] = sz;
    buf[o++] = flipY;
    buf[o++] = r;
    buf[o++] = g;
    buf[o++] = b;
    buf[o++] = a;
    return count + 1;
  }

  render(state: RenderFrameState): void {
    if (this.disposed) return;
    const gl = this.gl;
    const opts = state.options;
    const palette = getStagePalette(state.stagePalette ?? this.defaultStagePalette);

    const timeSec = state.curMs * 0.001;
    // Detect backward seek / loop wrap so stale particles and popups clear cleanly
    if (this.lastRenderMs > 0 && state.curMs < this.lastRenderMs - 100) {
      this.particlePool.reset();
      this.judgePopupBatcher.clearPopups();
      this.seenParticleTicks.fill(-1);
      this.seenParticleCursor = 0;
    }
    const dtSec = this.lastRenderMs === 0 ? 1 / 60 : Math.max(0, Math.min(0.05, (state.curMs - this.lastRenderMs) * 0.001));
    this.lastRenderMs = state.curMs;

    const speedValue = resolveSpeedValue(opts.speed);
    const offsetAFrames = opts.applyOffsetA ? opts.offsetA : 0.0;
    const visualFrame = state.curFrame + offsetAFrames;
    const visualMs = visualFrame * MS_PER_FRAME;
    const wallEnabled = opts.fieldWallLevel > 0 ? 1.0 : 0.0;
    const wallZ = FIELD_WALL_Z_TABLE[opts.fieldWallLevel] ?? FIELD_WALL_Z_TABLE[0];
    const fieldColorTint = FIELD_COLOR_TINTS[opts.fieldColorLevel] ?? 1.0;
    const noteThickness = state.noteThickness ?? 1.0;
    const glowPhase = (state.curMs * 0.0032) % 1.0;

    // Bind offscreen MSAA FBO if available
    if (this.msaaFbo) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaaFbo);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // Clear full buffer (pillarbox/letterbox bars stay pure deep black)
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, this.bufferWidth, this.bufferHeight);
    gl.clearColor(0.01, 0.012, 0.02, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Restrict optical rendering to the 16:9 or wide-optical viewport
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(this.viewport.x, this.viewport.y, this.viewport.width, this.viewport.height);
    gl.viewport(this.viewport.x, this.viewport.y, this.viewport.width, this.viewport.height);

    let drawCalls = 0;
    let activeNotes = 0;

    // =========================================================================
    // PASS 1: Stage Backdrop & Horizon Skybox
    // =========================================================================
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.backdropProg);
    gl.uniform3fv(this.uBackdrop.uSkyTop, palette.skyTop);
    gl.uniform3fv(this.uBackdrop.uSkyHorizon, palette.skyHorizon);
    gl.uniform3fv(this.uBackdrop.uSkyGlow, palette.skyGlow);
    gl.uniform1f(this.uBackdrop.uTime, timeSec);
    gl.uniform1f(this.uBackdrop.uFieldColorTint, fieldColorTint);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    drawCalls++;

    // =========================================================================
    // PASS 2: 3D Field Deck, GuideLines, GoalLine, & 16-Lane Touch Key-Beams
    // =========================================================================
    const gMask = state.input.groundMask;
    const gPress = state.input.groundPressure;
    for (let lane = 0; lane < 16; lane++) {
      const bitHi = (gMask >>> (lane * 2)) & 1;
      const bitLo = (gMask >>> (lane * 2 + 1)) & 1;
      let gVal = bitHi || bitLo ? 1.0 : 0.0;
      if (gPress && gPress.length >= 32) {
        const pMax = Math.max(gPress[lane * 2], gPress[lane * 2 + 1]);
        if (pMax > gVal) gVal = pMax;
      }
      this.laneGlow[lane] = gVal;
    }

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.deckProg);
    gl.uniformMatrix4fv(this.uDeck.uViewProj, false, this.camera.viewProj);
    gl.uniform3fv(this.uDeck.uDeckBase, palette.deckBase);
    gl.uniform3fv(this.uDeck.uRailTrim, palette.railTrim);
    gl.uniform3fv(this.uDeck.uGoalLine, palette.goalLine);
    gl.uniform3fv(this.uDeck.uKeyBeam, palette.keyBeam);
    gl.uniform1f(this.uDeck.uFieldColorTint, fieldColorTint);
    gl.uniform1f(this.uDeck.uGuideDivisions, opts.guideLineDivision);
    gl.uniform1f(this.uDeck.uWallZ, wallZ);
    gl.uniform1f(this.uDeck.uWallEnabled, wallEnabled);
    gl.uniform1f(this.uDeck.uWallFeather, SPACE.FIELD_WALL_FEATHER);
    gl.uniform1fv(this.uDeck.uLaneGlow, this.laneGlow);
    gl.bindVertexArray(this.deckVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    drawCalls++;

    // =========================================================================
    // PASS 3: 6-Level IR Air Side Rails (left & right pillars at X = ±34.5)
    // =========================================================================
    let irCount = 0;
    const airMask = state.input.airMask;
    for (let lvl = 0; lvl < 6; lvl++) {
      const lit = ((airMask >>> lvl) & 1) !== 0;
      const yBase = lvl * SPACE.AIR_HEIGHT_UNIT;
      const h = SPACE.AIR_HEIGHT_UNIT * 0.82;
      const r = lit ? 0.25 : palette.railTrim[0] * 0.3;
      const g = lit ? 1.0 : palette.railTrim[1] * 0.3;
      const b = lit ? 0.72 : palette.railTrim[2] * 0.35;
      const a = lit ? 0.92 : 0.28;
      irCount = this.pushAirInstance(
        this.irRailInstData, irCount, 12,
        -34.5, yBase, SPACE.Z_JUDGE, 0,
        lit ? 1.35 : 0.75, h, lit ? 2.4 : 1.4, 1,
        r, g, b, a,
      );
      irCount = this.pushAirInstance(
        this.irRailInstData, irCount, 12,
        34.5, yBase, SPACE.Z_JUDGE, 0,
        lit ? 1.35 : 0.75, h, lit ? 2.4 : 1.4, 1,
        r, g, b, a,
      );
    }
    if (irCount > 0) {
      gl.useProgram(this.chevronProg);
      gl.uniformMatrix4fv(this.uChevron.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(this.uChevron.uWallZ, wallZ);
      gl.uniform1f(this.uChevron.uWallEnabled, 0.0);
      gl.uniform1f(this.uChevron.uWallFeather, SPACE.FIELD_WALL_FEATHER);
      gl.bindVertexArray(this.stemVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.stemInstVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.irRailInstData.subarray(0, irCount * AIR_INSTANCE_FLOATS));
      gl.drawElementsInstanced(gl.TRIANGLES, this.stemIndexCount, gl.UNSIGNED_SHORT, 0, irCount);
      drawCalls++;
    }

    // =========================================================================
    // PASS 4: Barlines & Beat Subdivisions
    // =========================================================================
    const chart = this.chart;
    if (chart && chart.barLines.length > 0) {
      let blCount = 0;
      const lines = chart.barLines;
      for (let i = 0; i < lines.length && blCount < MAX_BARLINES; i++) {
        const bl = lines[i];
        const df = getEffectiveDeltaFrame(chart, bl.timelineId, visualMs, bl.msec, true);
        const dcm = getDcmMultiplier(chart, visualFrame, df, opts.applyOffsetA, opts.applyDcm);
        const z = calcPosZ(df, speedValue, dcm);
        if (z < SPACE.VISIBILITY_Z_MIN || z > 30.0) continue;
        this.barlineData[blCount * 2] = z;
        this.barlineData[blCount * 2 + 1] = bl.isMajor ? 1.0 : 0.0;
        blCount++;
      }
      if (blCount > 0) {
        gl.useProgram(this.barlineProg);
        gl.uniformMatrix4fv(this.uBarline.uViewProj, false, this.camera.viewProj);
        gl.uniform1f(this.uBarline.uWallZ, wallZ);
        gl.uniform1f(this.uBarline.uWallEnabled, wallEnabled);
        gl.uniform1f(this.uBarline.uWallFeather, SPACE.FIELD_WALL_FEATHER);
        gl.bindVertexArray(this.barlineVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.barlineInstVbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.barlineData.subarray(0, blCount * 2));
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, blCount);
        drawCalls++;
      }
    }

    // =========================================================================
    // PASS 5: Layer 14 On-Track FieldInfo (All 11 Modes, 1 Draw Call)
    // =========================================================================
    this.fieldInfoBatcher.reset();
    this.fieldInfoBatcher.emitFieldInfo(state.fieldInfoMode ?? 'COMBO', state.snapshot);
    drawCalls += this.drawGlyphBatch(this.fieldInfoBatcher, wallZ, wallEnabled, 1.0);

    // =========================================================================
    // PASS 5b (FieldWall 3D Shutter): Drawn BEFORE foreground notes/ribbons/stems
    // so depth-mask-off Air ribbons & stems in front of the wall are never occluded!
    // =========================================================================
    if (wallEnabled > 0.5) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.useProgram(this.wallProg);
      gl.uniformMatrix4fv(this.uWall.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(this.uWall.uWallZ, wallZ);
      gl.uniform3fv(this.uWall.uWallTrim, palette.wallTrim);
      gl.bindVertexArray(this.wallVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      drawCalls++;
    }

    // =========================================================================
    // COLLECT CHART GEOMETRY (Passes 6..9)
    // =========================================================================
    this.shadowBatcher.reset();
    this.groundRibbonBatcher.reset();
    this.airRibbonBatcher.reset();

    this.curGroundNoteCount = 0;
    this.curAirBarCount = 0;
    this.curChevronCount = 0;
    this.curStemCount = 0;

    if (chart) {
      const notes = chart.notes;
      const isAutoplay = state.snapshot.mode === 'autoplay';
      for (let i = 0; i < notes.length; i++) {
        activeNotes += this.collectNoteGeometry(
          chart,
          notes[i],
          visualFrame,
          visualMs,
          speedValue,
          opts.applyOffsetA,
          opts.applyDcm,
          glowPhase,
          isAutoplay,
          state.input.groundMask,
          state.input.airMask,
          state.snapshot.holdLoopActive,
          state.snapshot.slideLoopActive,
          state.snapshot.airHoldLoopActive,
        );
      }
    }

    const groundNoteCount = this.curGroundNoteCount;
    const airBarCount = this.curAirBarCount;
    const chevronCount = this.curChevronCount;
    const stemCount = this.curStemCount;

    // =========================================================================
    // PASS 6: Layer 28 Ground Drop-Shadows Beneath AHD/ASD/ASC
    // =========================================================================
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
    drawCalls += this.drawRibbonBatch(this.shadowBatcher, wallZ, wallEnabled);

    // =========================================================================
    // PASS 7: Ground Hold & Slide Ribbons
    // =========================================================================
    drawCalls += this.drawRibbonBatch(this.groundRibbonBatcher, wallZ, wallEnabled);

    // =========================================================================
    // PASS 8: Ground 9-Slice 3D Notes
    // =========================================================================
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);

    if (groundNoteCount > 0) {
      gl.useProgram(this.noteProg);
      gl.uniformMatrix4fv(this.uNote.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(this.uNote.uNoteThickness, noteThickness);
      gl.uniform1f(this.uNote.uTime, timeSec);
      gl.uniform1f(this.uNote.uWallZ, wallZ);
      gl.uniform1f(this.uNote.uWallEnabled, wallEnabled);
      gl.uniform1f(this.uNote.uWallFeather, SPACE.FIELD_WALL_FEATHER);
      gl.bindVertexArray(this.noteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.noteInstVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.noteInstData.subarray(0, groundNoteCount * NOTE_INSTANCE_FLOATS));
      gl.drawElementsInstanced(gl.TRIANGLES, this.noteIndexCount, gl.UNSIGNED_SHORT, 0, groundNoteCount);
      drawCalls++;
    }

    // =========================================================================
    // PASS 9: Layer 29 Air Stems, 3D Air Ribbons/Rails, Floating AirAction Bars, & 3D Air Chevrons
    // =========================================================================
    gl.depthMask(false);
    // 9a. 3D AirHold / AirSlide / Air-Crush rails (back-face culling ON to verify reverse-scroll winding!)
    gl.enable(gl.CULL_FACE);
    drawCalls += this.drawRibbonBatch(this.airRibbonBatcher, wallZ, wallEnabled);
    gl.disable(gl.CULL_FACE);

    // 9b. Layer 29 Vertical Air Stems
    if (stemCount > 0) {
      gl.useProgram(this.chevronProg);
      gl.uniformMatrix4fv(this.uChevron.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(this.uChevron.uWallZ, wallZ);
      gl.uniform1f(this.uChevron.uWallEnabled, wallEnabled);
      gl.uniform1f(this.uChevron.uWallFeather, SPACE.FIELD_WALL_FEATHER);
      gl.bindVertexArray(this.stemVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.stemInstVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.stemInstData.subarray(0, stemCount * AIR_INSTANCE_FLOATS));
      gl.drawElementsInstanced(gl.TRIANGLES, this.stemIndexCount, gl.UNSIGNED_SHORT, 0, stemCount);
      drawCalls++;
    }

    gl.depthMask(true);
    // 9c. Floating 3D AirAction bars (Y + 0.15)
    if (airBarCount > 0) {
      gl.useProgram(this.noteProg);
      gl.uniformMatrix4fv(this.uNote.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(this.uNote.uNoteThickness, noteThickness * 0.72);
      gl.uniform1f(this.uNote.uTime, timeSec);
      gl.uniform1f(this.uNote.uWallZ, wallZ);
      gl.uniform1f(this.uNote.uWallEnabled, wallEnabled);
      gl.uniform1f(this.uNote.uWallFeather, SPACE.FIELD_WALL_FEATHER);
      gl.bindVertexArray(this.noteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.noteInstVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.airBarInstData.subarray(0, airBarCount * NOTE_INSTANCE_FLOATS));
      gl.drawElementsInstanced(gl.TRIANGLES, this.noteIndexCount, gl.UNSIGNED_SHORT, 0, airBarCount);
      drawCalls++;
    }

    // 9d. 3D Extruded Air Directional Chevrons
    if (chevronCount > 0) {
      gl.useProgram(this.chevronProg);
      gl.uniformMatrix4fv(this.uChevron.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(this.uChevron.uWallZ, wallZ);
      gl.uniform1f(this.uChevron.uWallEnabled, wallEnabled);
      gl.uniform1f(this.uChevron.uWallFeather, SPACE.FIELD_WALL_FEATHER);
      gl.bindVertexArray(this.chevronVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.chevronInstVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.chevronInstData.subarray(0, chevronCount * AIR_INSTANCE_FLOATS));
      gl.drawElementsInstanced(gl.TRIANGLES, this.chevronIndexCount, gl.UNSIGNED_SHORT, 0, chevronCount);
      drawCalls++;
    }

    // =========================================================================
    // PASS 11: 4,096-Slot Additive ExTap Particle Bursts & 3D World-Z JudgePos Popups
    // =========================================================================
    this.emitParticlesFromJudges(state);
    const liveParticles = this.particlePool.update(dtSec);
    if (liveParticles > 0) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.useProgram(this.particleProg);
      gl.uniformMatrix4fv(this.uParticle.uViewProj, false, this.camera.viewProj);
      // Camera right & up axes directly from view matrix rows 0 and 1
      const v = this.camera.view;
      gl.uniform3f(this.uParticle.uCamRight, v[0], v[4], v[8]);
      gl.uniform3f(this.uParticle.uCamUp, v[1], v[5], v[9]);

      gl.bindVertexArray(this.particleVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.particleInstVbo);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        this.particlePool.instanceData.subarray(0, liveParticles * PARTICLE_INSTANCE_FLOATS),
      );
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, liveParticles);
      drawCalls++;
    }

    // 3D World-Z JudgePos popups (unconditional JHV FAST/LATE suppression)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    this.judgePopupBatcher.ingestJudges(state.recentJudges, state.curMs, opts);
    this.judgePopupBatcher.reset();
    this.judgePopupBatcher.emitJudgePopups(state.curMs, opts);
    drawCalls += this.drawGlyphBatch(this.judgePopupBatcher, wallZ, wallEnabled, 0.0);

    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.SCISSOR_TEST);

    // Resolve MSAA FBO to default framebuffer
    if (this.msaaFbo) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaaFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(
        0, 0, this.bufferWidth, this.bufferHeight,
        0, 0, this.bufferWidth, this.bufferHeight,
        gl.COLOR_BUFFER_BIT,
        gl.NEAREST,
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    this.telemetry.drawCalls = drawCalls;
    this.telemetry.activeNotes = activeNotes;
    this.telemetry.activeRibbonQuads =
      this.shadowBatcher.quadCount +
      this.groundRibbonBatcher.quadCount +
      this.airRibbonBatcher.quadCount;
  }

  private hasSeenParticleTick(tickId: number): boolean {
    for (let i = 0; i < this.seenParticleTicks.length; i++) {
      if (this.seenParticleTicks[i] === tickId) return true;
    }
    return false;
  }

  private emitParticlesFromJudges(state: RenderFrameState): void {
    const judges = state.recentJudges;
    if (judges.length === 0) return;

    const MAX_SPAWNS_PER_FRAME = 48;
    let spawnedThisFrame = 0;

    for (let i = 0; i < judges.length; i++) {
      const ev = judges[i];
      if (this.hasSeenParticleTick(ev.tickId)) continue;
      this.seenParticleTicks[this.seenParticleCursor] = ev.tickId;
      this.seenParticleCursor = (this.seenParticleCursor + 1) & 63;

      if (ev.grade === GRADE_GUILTY) continue;
      if (spawnedThisFrame >= MAX_SPAWNS_PER_FRAME) continue;

      const x = calcPosXCenter(ev.lane, ev.width);
      const y = ev.height > 1.0 ? airHeightToWorldY(ev.height) : 0.4;
      const w = ev.width * SPACE.LANE_WIDTH;

      if (ev.category === 'EXTAP') {
        const note = this.chart?.notes[ev.noteId];
        const exDir = note && note.id === ev.noteId ? note.exDirection : undefined;
        spawnedThisFrame += this.particlePool.emitExTapBurst(x, y, SPACE.Z_JUDGE, w, exDir ?? 'UP');
      } else if (ev.category === 'FLICK') {
        spawnedThisFrame += this.particlePool.emitHitBurst(x, y, SPACE.Z_JUDGE, w, 0.35, 0.9, 1.0, 9, 0.44, 1.05, 1.0);
      } else if (ev.category === 'AIR' || ev.category === 'AIR_ACTION') {
        spawnedThisFrame += this.particlePool.emitHitBurst(x, y, SPACE.Z_JUDGE, w, 0.22, 0.98, 0.62, 8, 0.42, 1.0, 1.0);
      } else if (
        ev.category === 'HOLD_TICK' ||
        ev.category === 'SLIDE_TICK' ||
        ev.category === 'AIR_HOLD_TICK' ||
        ev.category === 'AIR_SLIDE_TICK' ||
        ev.category === 'AIR_CRUSH_TICK'
      ) {
        spawnedThisFrame += this.particlePool.emitHitBurst(x, y, SPACE.Z_JUDGE, w, 1.0, 0.84, 0.32, 3, 0.28, 0.78, 0.78);
      } else {
        spawnedThisFrame += this.particlePool.emitHitBurst(x, y, SPACE.Z_JUDGE, w, 1.0, 0.42, 0.52, 7, 0.42, 1.0, 1.0);
      }
    }
  }

  private isGroundMaskTouchingSpan(groundMask32: number, lane: number, width: number): boolean {
    if (groundMask32 === 0) return false;
    const lo = Math.max(0, Math.floor(lane - 0.5));
    const hi = Math.min(15, Math.ceil(lane + width + 0.5) - 1);
    for (let l = lo; l <= hi; l++) {
      if (((groundMask32 >>> (l * 2)) & 3) !== 0) return true;
    }
    return false;
  }

  private collectNoteGeometry(
    chart: ChartData,
    note: NoteData,
    visualFrame: number,
    visualMs: number,
    speedValue: number,
    applyOffset: boolean,
    applyDcm: boolean,
    glowPhase: number,
    isAutoplay: boolean,
    groundMask32: number,
    airMask: number,
    holdLoopActive: boolean,
    slideLoopActive: boolean,
    airHoldLoopActive: boolean,
  ): number {
    let visibleCount = 0;
    const singleNoteZMax = isAutoplay ? SPACE.Z_JUDGE + 2.0 : SPACE.Z_JUDGE + 14.0;

    // 1. Standalone AirCrush (ALD)
    if (note.noteType === 9) {
      const dfStart = getEffectiveDeltaFrame(chart, note.timelineId, visualMs, note.msec, true);
      const dfEnd = getEffectiveDeltaFrame(chart, note.endTimelineId, visualMs, note.endMsec, true);
      const zStart = calcPosZ(dfStart, speedValue, getDcmMultiplier(chart, visualFrame, dfStart, applyOffset, applyDcm));
      const zEnd = calcPosZ(dfEnd, speedValue, getDcmMultiplier(chart, visualFrame, dfEnd, applyOffset, applyDcm));

      if (Math.min(zStart, zEnd) <= SPACE.RIBBON_CLIP_Z_MAX && Math.max(zStart, zEnd) >= SPACE.RIBBON_CLIP_Z_MIN) {
        // Clip AirCrush rails cleanly at Z_JUDGE once passing/consuming so they never shoot to Z=+50
        const railZMax = visualMs >= note.msec ? SPACE.Z_JUDGE : SPACE.RIBBON_CLIP_Z_MAX;
        this.airRibbonBatcher.emitAirCrushRails(
          chart,
          note,
          visualFrame,
          visualMs,
          speedValue,
          applyOffset,
          applyDcm,
          SPACE.RIBBON_CLIP_Z_MIN,
          railZMax,
        );

        const nodes = note.airCrushNodes;
        if (nodes && nodes.length >= 2) {
          const hex = AIR_COLOR_PALETTE[note.airCrushColor ?? 'DEF'] ?? AIR_COLOR_PALETTE.DEF;
          unpackRgbHex(note.airCrushColor === 'NON' ? 0x00d8ff : hex, this.colorScratch);
          const ticks = note.airCrushTicks;
          if (ticks && ticks.length > 0) {
            let seg = 0;
            const lastSeg = nodes.length - 2;
            for (let k = 0; k < ticks.length; k++) {
              const rt = ticks[k];
              while (seg < lastSeg && rt > nodes[seg + 1].resTick) {
                seg++;
              }
              const a = nodes[seg];
              const b = nodes[seg + 1];
              const segSpan = Math.max(1, b.resTick - a.resTick);
              const u = Math.max(0, Math.min(1, (rt - a.resTick) / segSpan));
              const tMs = a.msec + (b.msec - a.msec) * u;
              const tDf = getEffectiveDeltaFrame(chart, a.timelineId, visualMs, tMs, true);
              const tz = calcPosZ(tDf, speedValue, getDcmMultiplier(chart, visualFrame, tDf, applyOffset, applyDcm));
              if (tz < SPACE.VISIBILITY_Z_MIN || tz > singleNoteZMax) continue;
              const lane = a.lane + (b.lane - a.lane) * u;
              const width = a.width + (b.width - a.width) * u;
              const height = a.height + (b.height - a.height) * u;
              const fadePast = tz > SPACE.Z_JUDGE ? Math.max(0, 1 - (tz - SPACE.Z_JUDGE) / 14.0) : 1.0;
              this.curAirBarCount = this.pushNoteInstance(
                this.airBarInstData,
                this.curAirBarCount,
                MAX_AIR_INSTANCES,
                calcPosXCenter(lane, width),
                airHeightToWorldYBar(height),
                tz,
                width * SPACE.LANE_WIDTH * 0.5,
                NOTE_STYLE.AIR_ACTION,
                0.68,
                0.8,
                1.25,
                this.colorScratch[0],
                this.colorScratch[1],
                this.colorScratch[2],
                0.95 * fadePast,
              );
              visibleCount++;
            }
          }
        }
      }
      return visibleCount;
    }

    // 2. Ground Note head / body / tail
    const dfHead = getEffectiveDeltaFrame(chart, note.timelineId, visualMs, note.msec, true);
    const zHead = calcPosZ(dfHead, speedValue, getDcmMultiplier(chart, visualFrame, dfHead, applyOffset, applyDcm));

    const dfTail =
      note.endMsec !== note.msec
        ? getEffectiveDeltaFrame(chart, note.endTimelineId, visualMs, note.endMsec, true)
        : dfHead;
    const zTail =
      note.endMsec !== note.msec
        ? calcPosZ(dfTail, speedValue, getDcmMultiplier(chart, visualFrame, dfTail, applyOffset, applyDcm))
        : zHead;

    const minGroundZ = Math.min(zHead, zTail);
    const maxGroundZ = Math.max(zHead, zTail);

    if (minGroundZ <= SPACE.RIBBON_CLIP_Z_MAX && maxGroundZ >= SPACE.RIBBON_CLIP_Z_MIN) {
      const headVisible = zHead >= SPACE.VISIBILITY_Z_MIN && zHead <= singleNoteZMax;
      const tailVisible = zTail >= SPACE.VISIBILITY_Z_MIN && zTail <= singleNoteZMax;
      const headAlpha = zHead > SPACE.Z_JUDGE ? Math.max(0, 1 - (zHead - SPACE.Z_JUDGE) / 14.0) : 1.0;
      const tailAlpha = zTail > SPACE.Z_JUDGE ? Math.max(0, 1 - (zTail - SPACE.Z_JUDGE) / 14.0) : 1.0;

      if (note.noteType === 0) {
        // TAP / ExTap
        if (headVisible) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.lane, note.width),
            0.05,
            zHead,
            note.width * SPACE.LANE_WIDTH * 0.5,
            note.isEx ? NOTE_STYLE.EXTAP : NOTE_STYLE.TAP,
            1.0,
            1.0,
            note.isEx ? 1.25 : 1.0,
            1, 1, 1, headAlpha,
          );
          visibleCount++;
        }
      } else if (note.noteType === 4) {
        // FLICK
        if (headVisible) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.lane, note.width),
            0.05,
            zHead,
            note.width * SPACE.LANE_WIDTH * 0.5,
            note.flickDirection === 'R' ? NOTE_STYLE.FLICK_R : NOTE_STYLE.FLICK_L,
            1.05,
            1.0,
            1.1,
            1, 1, 1, headAlpha,
          );
          visibleCount++;
        }
      } else if (note.noteType === 11) {
        // MINE
        if (headVisible) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.lane, note.width),
            0.05,
            zHead,
            note.width * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.MINE,
            0.85,
            0.9,
            1.0,
            1, 1, 1, headAlpha,
          );
          visibleCount++;
        }
      } else if (note.noteType === 1) {
        // HOLD / ExHold
        const inProgress = visualMs >= note.msec && visualMs <= note.endMsec;
        const isHeld =
          inProgress &&
          (isAutoplay ||
            (groundMask32 !== 0
              ? this.isGroundMaskTouchingSpan(groundMask32, note.lane, note.width)
              : holdLoopActive));
        const clipAtJudge = visualMs >= note.msec;
        this.groundRibbonBatcher.emitGroundHold(
          chart, note, visualFrame, visualMs, speedValue, applyOffset, applyDcm, isHeld, glowPhase, clipAtJudge,
        );
        const headZDraw = inProgress ? SPACE.Z_JUDGE : zHead;
        if (headZDraw >= SPACE.VISIBILITY_Z_MIN && headZDraw <= singleNoteZMax) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.lane, note.width),
            0.08,
            headZDraw,
            note.width * SPACE.LANE_WIDTH * 0.5,
            note.isEx && !inProgress ? NOTE_STYLE.EXTAP : NOTE_STYLE.HOLD,
            1.0,
            1.0,
            isHeld ? calcActiveHoldGlow(glowPhase) : 1.0,
            1, 1, 1, inProgress && !isHeld ? 0.55 : headAlpha,
          );
          visibleCount++;
        }
        if (tailVisible) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.endLane, note.endWidth),
            0.08,
            zTail,
            note.endWidth * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.HOLD,
            0.72,
            0.68,
            1.0,
            1, 1, 1, tailAlpha,
          );
        }
      } else if (note.noteType === 2) {
        // SLIDE (SLD / SXD / SLC / SXC)
        const inProgress = visualMs >= note.msec && visualMs <= note.endMsec;
        let headLane = note.lane;
        let headWidth = note.width;
        if (inProgress && note.slideNodes && note.slideNodes.length > 0) {
          sampleSlideLaneWidthInto(note.slideNodes, visualMs, this.slideSampleScratch);
          headLane = this.slideSampleScratch.lane;
          headWidth = this.slideSampleScratch.width;
        }
        const isHeld =
          inProgress &&
          (isAutoplay ||
            (groundMask32 !== 0
              ? this.isGroundMaskTouchingSpan(groundMask32, headLane, headWidth)
              : slideLoopActive));
        const clipAtJudge = visualMs >= note.msec;
        this.groundRibbonBatcher.emitGroundSlide(
          chart, note, visualFrame, visualMs, speedValue, applyOffset, applyDcm, isHeld, glowPhase, clipAtJudge,
        );
        const headZDraw = inProgress ? SPACE.Z_JUDGE : zHead;
        if (headZDraw >= SPACE.VISIBILITY_Z_MIN && headZDraw <= singleNoteZMax) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(headLane, headWidth),
            0.08,
            headZDraw,
            headWidth * SPACE.LANE_WIDTH * 0.5,
            note.isEx && !inProgress ? NOTE_STYLE.EXTAP : NOTE_STYLE.SLIDE,
            1.0,
            1.0,
            isHeld ? calcActiveHoldGlow(glowPhase) : 1.0,
            1, 1, 1, inProgress && !isHeld ? 0.55 : headAlpha,
          );
          visibleCount++;
        }
        if (tailVisible) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.endLane, note.endWidth),
            0.08,
            zTail,
            note.endWidth * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.SLIDE,
            0.72,
            0.68,
            1.0,
            1, 1, 1, tailAlpha,
          );
        }
      }
    }

    // 3. Attached Air (airType 3 = AIR, 5 = AHD/AHX, 8 = ASD/ASC)
    if (note.airType !== 0) {
      const airStartZ = zTail;
      if (airStartZ >= SPACE.VISIBILITY_Z_MIN && airStartZ <= singleNoteZMax) {
        const dirParams = getAirDirectionParams(note.airDirection);
        const centerX = calcPosXCenter(note.endLane, note.endWidth);
        const noteW = note.endWidth * SPACE.LANE_WIDTH;

        // Emerald for UP, Magenta for DOWN, or custom airColor
        const defaultHex = dirParams.isDown ? 0xff2ea6 : 0x1ce878;
        const customHex = note.airColor && note.airColor !== 'DEF' ? AIR_COLOR_PALETTE[note.airColor] : undefined;
        unpackRgbHex(customHex ?? defaultHex, this.colorScratch);
        const cr = this.colorScratch[0];
        const cg = this.colorScratch[1];
        const cb = this.colorScratch[2];

        const chevY =
          note.airType === 8 && note.airSlideNodes && note.airSlideNodes.length > 0
            ? Math.max(4.5, airHeightToWorldY(note.airSlideNodes[0].height))
            : note.airType === 5
              ? STANDARD_AIR_WORLD_Y * 0.65
              : STANDARD_AIR_WORLD_Y * 0.58;
        // Connect AirHold stem cleanly all the way up to STANDARD_AIR_WORLD_Y (no floating gap!)
        const stemH =
          note.airType === 5 ? STANDARD_AIR_WORLD_Y - 0.2 : Math.max(2.5, chevY - 1.2);
        const airFade = airStartZ > SPACE.Z_JUDGE ? Math.max(0, 1 - (airStartZ - SPACE.Z_JUDGE) / 14.0) : 1.0;

        // Layer 29 vertical stem legs connecting ground note to floating chevron/ribbon
        this.curStemCount = this.pushAirInstance(
          this.stemInstData,
          this.curStemCount,
          MAX_AIR_INSTANCES,
          centerX,
          0.2,
          airStartZ,
          0,
          Math.max(0.55, noteW * 0.08),
          stemH,
          0.55,
          1,
          cr,
          cg,
          cb,
          0.78 * airFade,
        );

        // 3D Extruded directional chevron
        this.curChevronCount = this.pushAirInstance(
          this.chevronInstData,
          this.curChevronCount,
          MAX_AIR_INSTANCES,
          centerX,
          chevY,
          airStartZ,
          dirParams.tiltRad,
          Math.max(3.4, noteW * 0.72),
          6.8,
          1.0,
          dirParams.flipY,
          cr,
          cg,
          cb,
          0.96 * airFade,
        );
        visibleCount++;
      }

      if (note.airType === 5 && note.airEndMsec !== undefined) {
        const inProgress = visualMs >= note.endMsec && visualMs <= note.airEndMsec;
        const isHeld =
          inProgress && (isAutoplay || (airMask !== 0 ? true : airHoldLoopActive));
        const clipAtJudge = visualMs >= note.endMsec;
        // Emit Layer 28 shadow into shadowBatcher and 3D AirHold ribbon into airRibbonBatcher
        this.shadowBatcher.emitAirHold(
          chart, note, visualFrame, visualMs, speedValue, applyOffset, applyDcm, isHeld, glowPhase, true, false, clipAtJudge,
        );
        this.airRibbonBatcher.emitAirHold(
          chart, note, visualFrame, visualMs, speedValue, applyOffset, applyDcm, isHeld, glowPhase, false, true, clipAtJudge,
        );

        // Active glowing cursor bar at Z_JUDGE while AirHold is in progress
        const hex = AIR_COLOR_PALETTE[note.airColor ?? 'DEF'] ?? 0xff2ea6;
        unpackRgbHex(note.airColor && note.airColor !== 'DEF' ? hex : 0xff42b8, this.colorScratch);
        const yBar = STANDARD_AIR_WORLD_Y + SPACE.AIR_BAR_Y_OFFSET;

        if (inProgress) {
          this.curAirBarCount = this.pushNoteInstance(
            this.airBarInstData,
            this.curAirBarCount,
            MAX_AIR_INSTANCES,
            calcPosXCenter(note.endLane, note.endWidth),
            yBar,
            SPACE.Z_JUDGE,
            note.endWidth * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.AIR_ACTION,
            0.72,
            0.85,
            isHeld ? calcActiveHoldGlow(glowPhase) : 0.9,
            this.colorScratch[0],
            this.colorScratch[1],
            this.colorScratch[2],
            isHeld ? 0.96 : 0.52,
          );
          visibleCount++;
        }

        // Floating 3D AirAction bars on airHoldNodes & airEndAction
        if (note.airHoldNodes) {
          for (let j = 0; j < note.airHoldNodes.length; j++) {
            const ahn = note.airHoldNodes[j];
            if (!ahn.hasAction) continue;
            const dfA = getEffectiveDeltaFrame(chart, ahn.timelineId, visualMs, ahn.msec, true);
            const zA = calcPosZ(dfA, speedValue, getDcmMultiplier(chart, visualFrame, dfA, applyOffset, applyDcm));
            if (zA < SPACE.VISIBILITY_Z_MIN || zA > singleNoteZMax) continue;
            this.curAirBarCount = this.pushNoteInstance(
              this.airBarInstData,
              this.curAirBarCount,
              MAX_AIR_INSTANCES,
              calcPosXCenter(note.endLane, note.endWidth),
              yBar,
              zA,
              note.endWidth * SPACE.LANE_WIDTH * 0.5,
              NOTE_STYLE.AIR_ACTION,
              0.72,
              0.85,
              1.2,
              this.colorScratch[0],
              this.colorScratch[1],
              this.colorScratch[2],
              0.96,
            );
          }
        }
        if (note.airEndAction) {
          const dfE = getEffectiveDeltaFrame(chart, note.endTimelineId, visualMs, note.airEndMsec, true);
          const zE = calcPosZ(dfE, speedValue, getDcmMultiplier(chart, visualFrame, dfE, applyOffset, applyDcm));
          if (zE >= SPACE.VISIBILITY_Z_MIN && zE <= singleNoteZMax) {
            this.curAirBarCount = this.pushNoteInstance(
              this.airBarInstData,
              this.curAirBarCount,
              MAX_AIR_INSTANCES,
              calcPosXCenter(note.endLane, note.endWidth),
              yBar,
              zE,
              note.endWidth * SPACE.LANE_WIDTH * 0.5,
              NOTE_STYLE.AIR_ACTION,
              0.72,
              0.85,
              1.2,
              this.colorScratch[0],
              this.colorScratch[1],
              this.colorScratch[2],
              0.96,
            );
          }
        }
      } else if (note.airType === 8 && note.airSlideNodes && note.airSlideNodes.length >= 2) {
        const airEnd = note.airEndMsec ?? note.airSlideNodes[note.airSlideNodes.length - 1].msec;
        const inProgress = visualMs >= note.endMsec && visualMs <= airEnd;
        const isHeld =
          inProgress && (isAutoplay || (airMask !== 0 ? true : airHoldLoopActive));
        const clipAtJudge = visualMs >= note.endMsec;
        this.shadowBatcher.emitAirSlide(
          chart, note, visualFrame, visualMs, speedValue, applyOffset, applyDcm, isHeld, glowPhase, true, false, clipAtJudge,
        );
        this.airRibbonBatcher.emitAirSlide(
          chart, note, visualFrame, visualMs, speedValue, applyOffset, applyDcm, isHeld, glowPhase, false, true, clipAtJudge,
        );

        const hex = AIR_COLOR_PALETTE[note.airColor ?? 'DEF'] ?? 0xff42b8;
        unpackRgbHex(note.airColor && note.airColor !== 'DEF' ? hex : 0xff42b8, this.colorScratch);
        const nodes = note.airSlideNodes;

        // Active glowing cursor bar at Z_JUDGE tracking sampleAirSlideState while AirSlide is in progress
        if (inProgress) {
          sampleAirSlideStateInto(nodes, visualMs, this.airSlideSampleScratch);
          this.curAirBarCount = this.pushNoteInstance(
            this.airBarInstData,
            this.curAirBarCount,
            MAX_AIR_INSTANCES,
            calcPosXCenter(this.airSlideSampleScratch.lane, this.airSlideSampleScratch.width),
            airHeightToWorldYBar(this.airSlideSampleScratch.height),
            SPACE.Z_JUDGE,
            this.airSlideSampleScratch.width * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.AIR_ACTION,
            0.72,
            0.85,
            isHeld ? calcActiveHoldGlow(glowPhase) : 0.9,
            this.colorScratch[0],
            this.colorScratch[1],
            this.colorScratch[2],
            isHeld ? 0.96 : 0.52,
          );
          visibleCount++;
        }

        // Emit floating 3D AirAction bars on relay ASD nodes
        for (let j = 1; j < nodes.length; j++) {
          const asn = nodes[j];
          if (!asn.isRelay) continue;
          const dfA = getEffectiveDeltaFrame(chart, asn.timelineId, visualMs, asn.msec, true);
          const zA = calcPosZ(dfA, speedValue, getDcmMultiplier(chart, visualFrame, dfA, applyOffset, applyDcm));
          if (zA < SPACE.VISIBILITY_Z_MIN || zA > singleNoteZMax) continue;
          this.curAirBarCount = this.pushNoteInstance(
            this.airBarInstData,
            this.curAirBarCount,
            MAX_AIR_INSTANCES,
            calcPosXCenter(asn.lane, asn.width),
            airHeightToWorldYBar(asn.height),
            zA,
            asn.width * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.AIR_ACTION,
            0.72,
            0.85,
            1.2,
            this.colorScratch[0],
            this.colorScratch[1],
            this.colorScratch[2],
            0.96,
          );
        }
      }
    }

    return visibleCount;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;

    if (this.msaaFbo) gl.deleteFramebuffer(this.msaaFbo);
    if (this.msaaColorRb) gl.deleteRenderbuffer(this.msaaColorRb);
    if (this.msaaDepthRb) gl.deleteRenderbuffer(this.msaaDepthRb);

    gl.deleteProgram(this.backdropProg);
    gl.deleteProgram(this.deckProg);
    gl.deleteProgram(this.barlineProg);
    gl.deleteProgram(this.ribbonProg);
    gl.deleteProgram(this.noteProg);
    gl.deleteProgram(this.chevronProg);
    gl.deleteProgram(this.wallProg);
    gl.deleteProgram(this.glyphProg);
    gl.deleteProgram(this.particleProg);

    gl.deleteVertexArray(this.emptyVao);
    gl.deleteVertexArray(this.deckVao);
    gl.deleteVertexArray(this.wallVao);
    gl.deleteVertexArray(this.barlineVao);
    gl.deleteVertexArray(this.ribbonVao);
    gl.deleteVertexArray(this.noteVao);
    gl.deleteVertexArray(this.chevronVao);
    gl.deleteVertexArray(this.stemVao);
    gl.deleteVertexArray(this.glyphVao);
    gl.deleteVertexArray(this.particleVao);

    gl.deleteBuffer(this.deckVbo);
    gl.deleteBuffer(this.wallVbo);
    gl.deleteBuffer(this.barlineQuadVbo);
    gl.deleteBuffer(this.barlineInstVbo);
    gl.deleteBuffer(this.ribbonVbo);
    gl.deleteBuffer(this.ribbonIbo);
    gl.deleteBuffer(this.noteMeshVbo);
    gl.deleteBuffer(this.noteMeshIbo);
    gl.deleteBuffer(this.noteInstVbo);
    gl.deleteBuffer(this.chevronMeshVbo);
    gl.deleteBuffer(this.chevronMeshIbo);
    gl.deleteBuffer(this.chevronInstVbo);
    gl.deleteBuffer(this.stemMeshVbo);
    gl.deleteBuffer(this.stemMeshIbo);
    gl.deleteBuffer(this.stemInstVbo);
    gl.deleteBuffer(this.glyphVbo);
    gl.deleteBuffer(this.glyphIbo);
    gl.deleteBuffer(this.particleQuadVbo);
    gl.deleteBuffer(this.particleInstVbo);
    gl.deleteTexture(this.glyphTexture);
  }
}
