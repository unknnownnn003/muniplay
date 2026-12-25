/**
 * Procedural 9-slice beveled 3D note VBOs, 3D extruded Air directional chevrons,
 * and Layer 29 vertical Air stems.
 *
 * All meshes are clean-room procedural geometry with exact SDHD physical dimensions:
 * - Note Z_local in [-4.4837, +5.6046] (scaled by noteThickness in shader)
 * - Note Y_local in [0.0, 1.85]
 * - Non-stretching end-caps so 1-lane and 16-lane notes share crisp arcade bevels.
 */

export const NOTE_Z_MIN = -4.4837;
export const NOTE_Z_MAX = 5.6046;
export const NOTE_Y_MIN = 0.0;
export const NOTE_Y_MAX = 1.85;

/** Stride in floats for 9-slice note vertices: [anchorX, capOffsetX, y, z, nx, ny, nz, region, u, v] */
export const NOTE_VERTEX_FLOATS = 10;

/** Stride in floats for standard 3D mesh vertices: [x, y, z, nx, ny, nz, u, v] */
export const SIMPLE_VERTEX_FLOATS = 8;

export const NOTE_STYLE = {
  TAP: 0,
  EXTAP: 1,
  FLICK_L: 2,
  FLICK_R: 3,
  MINE: 4,
  HOLD: 5,
  SLIDE: 6,
  SLIDE_JOINT: 7,
  AIR_ACTION: 8,
} as const;

export type NoteStyleCode = (typeof NOTE_STYLE)[keyof typeof NOTE_STYLE];

export interface ProceduralMeshData {
  vertices: Float32Array;
  indices: Uint16Array;
  vertexFloats: number;
  vertexCount: number;
  indexCount: number;
}

interface SliceCol {
  anchorX: number; // -1 = left edge, +1 = right edge
  offsetX: number; // signed world-space offset from anchored edge
  region: number; // 0 = metallic cap, 1 = body bevel, 2 = bright center core
  u: number;
}

interface ProfilePt {
  y: number;
  z: number;
  ny: number;
  nz: number;
  v: number;
  coreBand: boolean;
}

/**
 * Builds the procedural 9-slice beveled 3D ground/air-bar note mesh.
 *
 * Cross-section along Z (from back Z_MIN=-4.4837 to front Z_MAX=+5.6046) forms a crisp
 * chamfered arcade block (`Y in [0, 1.85]`) with a raised luminous core crown.
 * Horizontal slices along X anchor the left/right metallic end-caps (`0.85` world units)
 * to `anchorX = -1` and `anchorX = +1` so center spans stretch cleanly from 1 to 16 lanes.
 */
export function buildNote9SliceMesh(): ProceduralMeshData {
  const zBack = NOTE_Z_MIN;
  const zBackBevel = NOTE_Z_MIN + 1.05;
  const zCoreBack = -1.65;
  const zCoreFront = 2.15;
  const zFrontBevel = NOTE_Z_MAX - 1.15;
  const zFront = NOTE_Z_MAX;

  const yBase = NOTE_Y_MIN;
  const yWall = 0.72;
  const yShoulder = 1.58;
  const yCrown = NOTE_Y_MAX;

  const cols: SliceCol[] = [
    { anchorX: -1, offsetX: 0.0, region: 0, u: 0.0 },
    { anchorX: -1, offsetX: 0.42, region: 0, u: 0.08 },
    { anchorX: -1, offsetX: 0.85, region: 1, u: 0.18 },
    { anchorX: 1, offsetX: -0.85, region: 1, u: 0.82 },
    { anchorX: 1, offsetX: -0.42, region: 0, u: 0.92 },
    { anchorX: 1, offsetX: 0.0, region: 0, u: 1.0 },
  ];

  // Longitudinal profile (back-to-front along Z, top shell)
  const profile: ProfilePt[] = [
    { y: yBase, z: zBack, ny: 0.0, nz: -1.0, v: 0.0, coreBand: false },
    { y: yWall, z: zBack, ny: 0.25, nz: -0.968, v: 0.1, coreBand: false },
    { y: yShoulder, z: zBackBevel, ny: 0.82, nz: -0.57, v: 0.25, coreBand: false },
    { y: yCrown, z: zCoreBack, ny: 0.99, nz: -0.14, v: 0.4, coreBand: true },
    { y: yCrown, z: zCoreFront, ny: 0.99, nz: 0.14, v: 0.62, coreBand: true },
    { y: yShoulder, z: zFrontBevel, ny: 0.82, nz: 0.57, v: 0.78, coreBand: false },
    { y: yWall, z: zFront, ny: 0.25, nz: 0.968, v: 0.92, coreBand: false },
    { y: yBase, z: zFront, ny: 0.0, nz: 1.0, v: 1.0, coreBand: false },
  ];

  const verts: number[] = [];
  const inds: number[] = [];

  const pushVert = (
    anchorX: number,
    offsetX: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    region: number,
    u: number,
    v: number,
  ): number => {
    const idx = verts.length / NOTE_VERTEX_FLOATS;
    verts.push(anchorX, offsetX, y, z, nx, ny, nz, region, u, v);
    return idx;
  };

  // Emit swept top + front/back bevel strips across the 6 X-slices
  const rows = profile.length;
  const colCount = cols.length;
  const gridStart = 0;

  for (let r = 0; r < rows; r++) {
    const pt = profile[r];
    for (let c = 0; c < colCount; c++) {
      const col = cols[c];
      // Slight bevel slope on outer end-cap columns for crisp specular highlight
      let nx = 0.0;
      let yAdj = pt.y;
      if (c === 0) {
        nx = -0.78;
        yAdj = pt.y * 0.78;
      } else if (c === colCount - 1) {
        nx = 0.78;
        yAdj = pt.y * 0.78;
      } else if (c === 1) {
        nx = -0.32;
        yAdj = pt.y * 0.96;
      } else if (c === colCount - 2) {
        nx = 0.32;
        yAdj = pt.y * 0.96;
      }

      // Normalize normal
      const nLen = Math.hypot(nx, pt.ny, pt.nz) || 1;
      const region = pt.coreBand && col.region === 1 ? 2 : col.region;
      pushVert(
        col.anchorX,
        col.offsetX,
        yAdj,
        pt.z,
        nx / nLen,
        pt.ny / nLen,
        pt.nz / nLen,
        region,
        col.u,
        pt.v,
      );
    }
  }

  // Triangulate top/front/back surface with CCW outward normals
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < colCount - 1; c++) {
      const i00 = gridStart + r * colCount + c;
      const i10 = i00 + 1;
      const i01 = i00 + colCount;
      const i11 = i01 + 1;
      inds.push(i00, i01, i10);
      inds.push(i10, i01, i11);
    }
  }

  // Emit crisp left & right solid end-cap skirts so side profiles never look hollow
  const emitSideCap = (anchorX: number, normalX: number, u: number, flip: boolean): void => {
    const baseIdx = verts.length / NOTE_VERTEX_FLOATS;
    // Fan center at bottom midpoint
    const centerIdx = pushVert(anchorX, 0.0, yBase, 0.5 * (zBack + zFront), normalX, 0, 0, 0, u, 0.5);
    for (let r = 0; r < rows; r++) {
      const pt = profile[r];
      pushVert(anchorX, 0.0, pt.y * 0.78, pt.z, normalX, 0, 0, 0, u, pt.v);
    }
    for (let r = 0; r < rows - 1; r++) {
      const a = baseIdx + 1 + r;
      const b = baseIdx + 2 + r;
      if (flip) {
        inds.push(centerIdx, b, a);
      } else {
        inds.push(centerIdx, a, b);
      }
    }
  };

  emitSideCap(-1, -1.0, 0.0, false);
  emitSideCap(1, 1.0, 1.0, true);

  return {
    vertices: new Float32Array(verts),
    indices: new Uint16Array(inds),
    vertexFloats: NOTE_VERTEX_FLOATS,
    vertexCount: verts.length / NOTE_VERTEX_FLOATS,
    indexCount: inds.length,
  };
}

/**
 * Builds a 3D extruded directional chevron VBO for AIR / AUR / AUL / ADW / ADR / ADL.
 *
 * Local coordinates:
 * - X in [-0.5, +0.5] (scaled by note world width * 0.72)
 * - Y in [-0.5, +0.5] (pointing UP toward +Y; flipped to -Y for ADW/ADR/ADL, tilted for diagonal)
 * - Z in [-1.15, +1.15] (extruded 3D thickness)
 */
export function buildAirChevronMesh(): ProceduralMeshData {
  // 2D chevron polygon (6 vertices forming an upward-pointing thick V-arrow)
  // Ordered CCW when viewed from +Z (camera)
  const poly: ReadonlyArray<readonly [number, number]> = [
    [0.0, 0.52], // 0: top apex
    [-0.5, -0.08], // 1: left outer wing
    [-0.5, -0.44], // 2: left bottom tip
    [0.0, 0.14], // 3: inner notch
    [0.5, -0.44], // 4: right bottom tip
    [0.5, -0.08], // 5: right outer wing
  ];

  // Triangulate the 2D chevron into 4 clean triangles (CCW from +Z)
  const faceTris: ReadonlyArray<readonly [number, number, number]> = [
    [0, 1, 3],
    [1, 2, 3],
    [0, 3, 5],
    [3, 4, 5],
  ];

  const zFront = 1.15;
  const zBack = -1.15;

  const verts: number[] = [];
  const inds: number[] = [];

  const pushV = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
  ): number => {
    const idx = verts.length / SIMPLE_VERTEX_FLOATS;
    verts.push(x, y, z, nx, ny, nz, u, v);
    return idx;
  };

  // Front face (+Z)
  const frontStart = 0;
  for (let i = 0; i < poly.length; i++) {
    const [px, py] = poly[i];
    pushV(px, py, zFront, 0, 0, 1, px + 0.5, py + 0.5);
  }
  for (let i = 0; i < faceTris.length; i++) {
    const [a, b, c] = faceTris[i];
    inds.push(frontStart + a, frontStart + b, frontStart + c);
  }

  // Back face (-Z)
  const backStart = verts.length / SIMPLE_VERTEX_FLOATS;
  for (let i = 0; i < poly.length; i++) {
    const [px, py] = poly[i];
    pushV(px, py, zBack, 0, 0, -1, px + 0.5, py + 0.5);
  }
  for (let i = 0; i < faceTris.length; i++) {
    const [a, b, c] = faceTris[i];
    inds.push(backStart + a, backStart + c, backStart + b);
  }

  // Extruded side bevel quads around perimeter
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[j];
    const ex = x1 - x0;
    const ey = y1 - y0;
    // Outward 2D normal for CCW polygon is (ey, -ex) — verify: edge (0->1)=(-0.5,-0.6) -> (-0.6, +0.5) outward left-up!
    const len = Math.hypot(ex, ey) || 1;
    const nx = ey / len;
    const ny = -ex / len;

    const v0 = pushV(x0, y0, zFront, nx, ny, 0, 0, 0);
    const v1 = pushV(x1, y1, zFront, nx, ny, 0, 1, 0);
    const v2 = pushV(x0, y0, zBack, nx, ny, 0, 0, 1);
    const v3 = pushV(x1, y1, zBack, nx, ny, 0, 1, 1);
    inds.push(v0, v2, v1);
    inds.push(v1, v2, v3);
  }

  return {
    vertices: new Float32Array(verts),
    indices: new Uint16Array(inds),
    vertexFloats: SIMPLE_VERTEX_FLOATS,
    vertexCount: verts.length / SIMPLE_VERTEX_FLOATS,
    indexCount: inds.length,
  };
}

/**
 * Builds a sleek 3D vertical stem leg mesh for Layer 29 Air indicators (Y in [0, 1], X in [-0.5, 0.5], Z in [-0.5, 0.5]).
 * Instanced on left and right edges (or center pillar) connecting ground notes to floating Air chevrons.
 */
export function buildAirStemMesh(): ProceduralMeshData {
  const verts: number[] = [];
  const inds: number[] = [];

  const pushQuad = (
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
    nx: number, ny: number, nz: number,
  ): void => {
    const base = verts.length / SIMPLE_VERTEX_FLOATS;
    verts.push(
      x0, y0, z0, nx, ny, nz, 0, 0,
      x1, y1, z1, nx, ny, nz, 1, 0,
      x2, y2, z2, nx, ny, nz, 0, 1,
      x3, y3, z3, nx, ny, nz, 1, 1,
    );
    inds.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  };

  // Front (+Z), Back (-Z), Left (-X), Right (+X) faces of unit vertical pillar
  pushQuad(-0.5, 0, 0.5, 0.5, 0, 0.5, -0.5, 1, 0.5, 0.5, 1, 0.5, 0, 0, 1);
  pushQuad(0.5, 0, -0.5, -0.5, 0, -0.5, 0.5, 1, -0.5, -0.5, 1, -0.5, 0, 0, -1);
  pushQuad(-0.5, 0, -0.5, -0.5, 0, 0.5, -0.5, 1, -0.5, -0.5, 1, 0.5, -1, 0, 0);
  pushQuad(0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 1, 0.5, 0.5, 1, -0.5, 1, 0, 0);

  return {
    vertices: new Float32Array(verts),
    indices: new Uint16Array(inds),
    vertexFloats: SIMPLE_VERTEX_FLOATS,
    vertexCount: verts.length / SIMPLE_VERTEX_FLOATS,
    indexCount: inds.length,
  };
}
