import { CAMERA_MOTION_0, SPACE } from '@muniplay/core';
import type { AspectMode, OpticalViewport, PointerUnprojection, ProjectedPoint } from './types.js';

const DEG_TO_RAD = Math.PI / 180;

/**
 * Standard AirHold world Y height (4 * AIR_HEIGHT_UNIT = 15.574, corresponding to c2s h=5).
 */
export const STANDARD_AIR_WORLD_Y = 4.0 * SPACE.AIR_HEIGHT_UNIT; // 15.573999404907227

/**
 * Converts a CHUNITHM `.c2s` 1-based Air height (h=1 -> ground Y=0, h=5 -> Y=15.574)
 * into 3D world Y coordinate.
 */
export function airHeightToWorldY(height: number): number {
  const h = height > 1.0 ? height - 1.0 : 0.0;
  return h * SPACE.AIR_HEIGHT_UNIT;
}

/**
 * Converts a CHUNITHM `.c2s` 1-based Air height into floating AirAction bar world Y (+0.15).
 */
export function airHeightToWorldYBar(height: number): number {
  return airHeightToWorldY(height) + SPACE.AIR_BAR_Y_OFFSET;
}

/**
 * Creates or fills a 4x4 identity matrix (column-major).
 */
export function mat4Identity(out: Float32Array = new Float32Array(16)): Float32Array {
  out[0] = 1;
  out[1] = 0;
  out[2] = 0;
  out[3] = 0;
  out[4] = 0;
  out[5] = 1;
  out[6] = 0;
  out[7] = 0;
  out[8] = 0;
  out[9] = 0;
  out[10] = 1;
  out[11] = 0;
  out[12] = 0;
  out[13] = 0;
  out[14] = 0;
  out[15] = 1;
  return out;
}

/**
 * Right-handed LookAt view matrix (column-major, OpenGL / WebGL2 convention).
 */
export function mat4LookAtRH(
  eye: readonly [number, number, number],
  target: readonly [number, number, number],
  up: readonly [number, number, number],
  out: Float32Array = new Float32Array(16),
): Float32Array {
  const ex = eye[0];
  const ey = eye[1];
  const ez = eye[2];

  // zAxis = normalize(eye - target)
  let zx = ex - target[0];
  let zy = ey - target[1];
  let zz = ez - target[2];
  let zLen = Math.hypot(zx, zy, zz);
  if (zLen === 0) {
    zz = 1;
  } else {
    zLen = 1 / zLen;
    zx *= zLen;
    zy *= zLen;
    zz *= zLen;
  }

  // xAxis = normalize(cross(up, zAxis))
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xLen = Math.hypot(xx, xy, xz);
  if (xLen === 0) {
    xx = 1;
    xy = 0;
    xz = 0;
  } else {
    xLen = 1 / xLen;
    xx *= xLen;
    xy *= xLen;
    xz *= xLen;
  }

  // yAxis = cross(zAxis, xAxis)
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;

  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;

  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;

  out[12] = -(xx * ex + xy * ey + xz * ez);
  out[13] = -(yx * ex + yy * ey + yz * ez);
  out[14] = -(zx * ex + zy * ey + zz * ez);
  out[15] = 1;
  return out;
}

/**
 * Right-handed Perspective projection matrix for WebGL2 NDC Z in [-1, 1] (column-major).
 * Exact scaling: yScale = 1 / tan(fovYRad / 2), xScale = yScale / aspect.
 */
export function mat4PerspectiveFovRH(
  fovYRad: number,
  aspect: number,
  near: number,
  far: number,
  out: Float32Array = new Float32Array(16),
): Float32Array {
  const yScale = 1.0 / Math.tan(fovYRad * 0.5);
  const xScale = yScale / aspect;
  const nf = 1.0 / (near - far);

  out[0] = xScale;
  out[1] = 0;
  out[2] = 0;
  out[3] = 0;

  out[4] = 0;
  out[5] = yScale;
  out[6] = 0;
  out[7] = 0;

  out[8] = 0;
  out[9] = 0;
  out[10] = (far + near) * nf;
  out[11] = -1;

  out[12] = 0;
  out[13] = 0;
  out[14] = 2 * far * near * nf;
  out[15] = 0;
  return out;
}

/**
 * Multiplies two column-major 4x4 matrices: out = a * b.
 * Safe if out aliases a or b (uses local temporaries).
 */
export function mat4Multiply(
  a: Float32Array,
  b: Float32Array,
  out: Float32Array = new Float32Array(16),
): Float32Array {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

  const b00 = b[0], b01 = b[1], b02 = b[2], b03 = b[3];
  const b10 = b[4], b11 = b[5], b12 = b[6], b13 = b[7];
  const b20 = b[8], b21 = b[9], b22 = b[10], b23 = b[11];
  const b30 = b[12], b31 = b[13], b32 = b[14], b33 = b[15];

  out[0] = a00 * b00 + a10 * b01 + a20 * b02 + a30 * b03;
  out[1] = a01 * b00 + a11 * b01 + a21 * b02 + a31 * b03;
  out[2] = a02 * b00 + a12 * b01 + a22 * b02 + a32 * b03;
  out[3] = a03 * b00 + a13 * b01 + a23 * b02 + a33 * b03;

  out[4] = a00 * b10 + a10 * b11 + a20 * b12 + a30 * b13;
  out[5] = a01 * b10 + a11 * b11 + a21 * b12 + a31 * b13;
  out[6] = a02 * b10 + a12 * b11 + a22 * b12 + a32 * b13;
  out[7] = a03 * b10 + a13 * b11 + a23 * b12 + a33 * b13;

  out[8] = a00 * b20 + a10 * b21 + a20 * b22 + a30 * b23;
  out[9] = a01 * b20 + a11 * b21 + a21 * b22 + a31 * b23;
  out[10] = a02 * b20 + a12 * b21 + a22 * b22 + a32 * b23;
  out[11] = a03 * b20 + a13 * b21 + a23 * b22 + a33 * b23;

  out[12] = a00 * b30 + a10 * b31 + a20 * b32 + a30 * b33;
  out[13] = a01 * b30 + a11 * b31 + a21 * b32 + a31 * b33;
  out[14] = a02 * b30 + a12 * b31 + a22 * b32 + a32 * b33;
  out[15] = a03 * b30 + a13 * b31 + a23 * b32 + a33 * b33;
  return out;
}

/**
 * Inverts a column-major 4x4 matrix. Returns null if singular.
 */
export function mat4Invert(
  m: Float32Array,
  out: Float32Array = new Float32Array(16),
): Float32Array | null {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-12) return null;
  const invDet = 1.0 / det;

  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * invDet;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * invDet;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * invDet;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * invDet;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * invDet;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * invDet;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * invDet;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * invDet;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * invDet;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * invDet;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * invDet;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * invDet;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * invDet;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * invDet;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * invDet;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * invDet;
  return out;
}

/**
 * Builds the canonical CAMERA_MOTION_0 View, Proj, ViewProj, and InvViewProj matrices.
 */
export interface CameraMatrices {
  view: Float32Array;
  proj: Float32Array;
  viewProj: Float32Array;
  invViewProj: Float32Array;
  aspect: number;
}

export function createCameraMatrices(aspect: number = CAMERA_MOTION_0.aspect): CameraMatrices {
  const cam: CameraMatrices = {
    view: new Float32Array(16),
    proj: new Float32Array(16),
    viewProj: new Float32Array(16),
    invViewProj: new Float32Array(16),
    aspect,
  };
  updateCameraMatrices(cam, aspect);
  return cam;
}

export function updateCameraMatrices(cam: CameraMatrices, aspect: number, pixels?: Pick<OpticalViewport, 'width' | 'height'>): void {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.1 ? aspect : CAMERA_MOTION_0.aspect;
  cam.aspect = safeAspect;
  mat4LookAtRH(CAMERA_MOTION_0.eye, CAMERA_MOTION_0.target, CAMERA_MOTION_0.up, cam.view);
  mat4PerspectiveFovRH(
    CAMERA_MOTION_0.fovYDeg * DEG_TO_RAD,
    safeAspect,
    CAMERA_MOTION_0.near,
    CAMERA_MOTION_0.far,
    cam.proj,
  );
  if (pixels) offsetHalfPixel(cam.proj, pixels.width, pixels.height);
  mat4Multiply(cam.proj, cam.view, cam.viewProj);
  mat4Invert(cam.viewProj, cam.invViewProj);
}

/**
 * The arcade projects (0, 0, z) and intersects the rays five pixels above
 * and below it with Y=0 (0xd661d0..0xd663e9). On this plane NDC y is a
 * ratio of two linear functions of Z, so we can invert it directly.
 */
export function barlineDepthScale(z: number, viewProj: Float32Array): number {
  const y = (viewProj[9] * z + viewProj[13]) / (viewProj[11] * z + viewProj[15]);
  const above = y + 10 / 1080;
  const below = y - 10 / 1080;
  const farZ = (viewProj[13] - above * viewProj[15]) / (above * viewProj[11] - viewProj[9]);
  const nearZ = (viewProj[13] - below * viewProj[15]) / (below * viewProj[11] - viewProj[9]);
  return (nearZ - farZ) / 2.9;
}

/**
 * Moves a projection half a pixel right and down. Direct3D 9 samples pixels at their corner, so
 * everything the game draws in 3D sits there, and vertical lines at x = 0 fall on one pixel column.
 */
export function offsetHalfPixel(viewProj: Float32Array, width: number, height: number): void {
  for (let c = 0; c < 16; c += 4) {
    viewProj[c] += viewProj[c + 3] / width;
    viewProj[c + 1] -= viewProj[c + 3] / height;
  }
}

/**
 * Minimum aspect ratio under fixed `CAMERA_MOTION_0.fovYDeg` (27.5 deg) that keeps all 16 lanes,
 * outer rails/field walls (`X = +-36` at `Z = -65`), and passing notes (`X = +-32` at `Z = -48`)
 * inside `[-1, 1]` without horizontal clipping or vertical FOV distortion.
 */
export const MIN_FIELD_ASPECT = 1.26;

/**
 * Computes the optical viewport rectangle inside a physical canvas buffer.
 * - `locked-16-9`: preserves exact 16:9 arcade framing with pillarbox/letterbox centering.
 * - `wide-optical`: fills full buffer while keeping vertical FOV locked to 27.5 deg.
 * - `fit-field`: keeps vertical FOV locked to 27.5 deg, trimming excess empty side wings down to
 *   `MIN_FIELD_ASPECT` (1.26) on narrow/square/portrait containers and Hor+ filling on `>= 1.26`.
 */
export function computeOpticalViewport(
  bufferWidth: number,
  bufferHeight: number,
  aspectMode: AspectMode = 'locked-16-9',
  out: OpticalViewport = { x: 0, y: 0, width: 1, height: 1, aspect: 16 / 9 },
): OpticalViewport {
  const w = Math.max(1, bufferWidth);
  const h = Math.max(1, bufferHeight);
  const curAspect = w / h;
  if (aspectMode === 'wide-optical') {
    out.x = 0;
    out.y = 0;
    out.width = w;
    out.height = h;
    out.aspect = curAspect;
    return out;
  }
  if (aspectMode === 'fit-field') {
    if (curAspect >= MIN_FIELD_ASPECT) {
      out.x = 0;
      out.y = 0;
      out.width = w;
      out.height = h;
      out.aspect = curAspect;
      return out;
    }
    const vpH = Math.max(1, Math.round(w / MIN_FIELD_ASPECT));
    out.x = 0;
    out.y = Math.floor((h - vpH) * 0.5);
    out.width = w;
    out.height = vpH;
    out.aspect = MIN_FIELD_ASPECT;
    return out;
  }

  const targetAspect = CAMERA_MOTION_0.aspect; // 16 / 9
  if (curAspect > targetAspect) {
    const vpW = Math.round(h * targetAspect);
    out.x = Math.floor((w - vpW) * 0.5);
    out.y = 0;
    out.width = vpW;
    out.height = h;
  } else {
    const vpH = Math.round(w / targetAspect);
    out.x = 0;
    out.y = Math.floor((h - vpH) * 0.5);
    out.width = w;
    out.height = vpH;
  }
  out.aspect = targetAspect;
  return out;
}

/**
 * Projects a 3D world point (x, y, z) through a column-major viewProj matrix into
 * screen pixel coordinates (top-left origin: X in [0..vpWidth], Y in [0..vpHeight]).
 */
export function projectWorldToScreen(
  x: number,
  y: number,
  z: number,
  vpWidth: number,
  vpHeight: number,
  viewProj: Float32Array,
  out: ProjectedPoint = {
    x: 0,
    y: 0,
    z: 0,
    w: 1,
    ndcX: 0,
    ndcY: 0,
    ndcZ: 0,
    visible: false,
  },
): ProjectedPoint {
  const cx = viewProj[0] * x + viewProj[4] * y + viewProj[8] * z + viewProj[12];
  const cy = viewProj[1] * x + viewProj[5] * y + viewProj[9] * z + viewProj[13];
  const cz = viewProj[2] * x + viewProj[6] * y + viewProj[10] * z + viewProj[14];
  const cw = viewProj[3] * x + viewProj[7] * y + viewProj[11] * z + viewProj[15];

  out.w = cw;
  if (cw <= 1e-6) {
    out.ndcX = 0;
    out.ndcY = 0;
    out.ndcZ = -2;
    out.x = 0;
    out.y = 0;
    out.z = -2;
    out.visible = false;
    return out;
  }

  const invW = 1.0 / cw;
  const ndcX = cx * invW;
  const ndcY = cy * invW;
  const ndcZ = cz * invW;

  out.ndcX = ndcX;
  out.ndcY = ndcY;
  out.ndcZ = ndcZ;
  out.x = (ndcX * 0.5 + 0.5) * vpWidth;
  out.y = (0.5 - ndcY * 0.5) * vpHeight;
  out.z = ndcZ;
  out.visible = ndcZ >= -1.0 && ndcZ <= 1.0;
  return out;
}

/**
 * Unprojects normalized viewport coordinates (normX in [0..1] left->right, normY in [0..1] top->bottom)
 * onto the 3D ground plane (Y=0 around Z=-65 for 16x2 ground lanes) and 6 vertical IR Air height zones.
 *
 * Uses exact camera ray casting through `invViewProj`:
 * - Ground zone (`airZone = 0`): intersects the ray with `Y = 0` to compute exact continuous `rawLane`
 *   and `row` (`0` = upper half `worldZ <= -65`, `1` = lower half `worldZ > -65`).
 * - Air IR zones (`airZone = 1..6`): when the ray passes above `Y = AIR_HEIGHT_UNIT` at the judge plane
 *   `Z = -65` (or above the horizon), maps judge-plane height cleanly into IR beams `1..6` and computes
 *   `rawLane` at the judge plane `Z = -65`.
 */
export function unprojectPointer(
  normX: number,
  normY: number,
  invViewProj: Float32Array,
  out: PointerUnprojection = { rawLane: -1, lane: -1, row: 0, airZone: 0 },
): PointerUnprojection {
  const ndcX = normX * 2.0 - 1.0;
  const ndcY = 1.0 - normY * 2.0;

  // Unproject near (ndcZ = -1) and far (ndcZ = +1) points to form exact world ray
  const nx =
    invViewProj[0] * ndcX + invViewProj[4] * ndcY - invViewProj[8] + invViewProj[12];
  const ny =
    invViewProj[1] * ndcX + invViewProj[5] * ndcY - invViewProj[9] + invViewProj[13];
  const nz =
    invViewProj[2] * ndcX + invViewProj[6] * ndcY - invViewProj[10] + invViewProj[14];
  const nw =
    invViewProj[3] * ndcX + invViewProj[7] * ndcY - invViewProj[11] + invViewProj[15];

  const fx =
    invViewProj[0] * ndcX + invViewProj[4] * ndcY + invViewProj[8] + invViewProj[12];
  const fy =
    invViewProj[1] * ndcX + invViewProj[5] * ndcY + invViewProj[9] + invViewProj[13];
  const fz =
    invViewProj[2] * ndcX + invViewProj[6] * ndcY + invViewProj[10] + invViewProj[14];
  const fw =
    invViewProj[3] * ndcX + invViewProj[7] * ndcY + invViewProj[11] + invViewProj[15];

  if (Math.abs(nw) < 1e-8 || Math.abs(fw) < 1e-8) {
    out.rawLane = -1;
    out.lane = -1;
    out.row = 0;
    out.airZone = 0;
    return out;
  }

  const invNw = 1.0 / nw;
  const invFw = 1.0 / fw;
  const ox = nx * invNw;
  const oy = ny * invNw;
  const oz = nz * invNw;

  const dx = fx * invFw - ox;
  const dy = fy * invFw - oy;
  const dz = fz * invFw - oz;

  // 1. Intersect ray with judge plane Z = Z_JUDGE (-65.0) to evaluate Air height zone
  let judgeX = 0;
  let judgeY = 0;
  let hitJudgePlane = false;
  if (Math.abs(dz) > 1e-7) {
    const tZ = (SPACE.Z_JUDGE - oz) / dz;
    if (tZ > 0) {
      judgeX = ox + dx * tZ;
      judgeY = oy + dy * tZ;
      hitJudgePlane = true;
    }
  }

  // 2. Intersect ray with ground plane Y = 0
  let groundX = judgeX;
  let groundZ: number = SPACE.Z_JUDGE;
  let hitGround = false;
  if (Math.abs(dy) > 1e-7) {
    const tY = -oy / dy;
    if (tY > 0) {
      groundX = ox + dx * tY;
      groundZ = oz + dz * tY;
      hitGround = true;
    }
  }

  // Classify ground vs 6-level IR Air zones using judge-plane height:
  // Y < 1 * AIR_HEIGHT_UNIT (~3.8935) -> ground touch zone (airZone = 0)
  // Y >= 1 * AIR_HEIGHT_UNIT -> Air IR zones 1..6 (step = AIR_HEIGHT_UNIT)
  const airUnit = SPACE.AIR_HEIGHT_UNIT;
  let airZone = 0;
  if (!hitGround) {
    // Ray points at or above horizon -> highest Air IR beam
    airZone = 6;
  } else if (hitJudgePlane && judgeY >= airUnit) {
    const rawZone = Math.floor(judgeY / airUnit);
    airZone = rawZone < 1 ? 1 : rawZone > 6 ? 6 : rawZone;
  }

  // Compute continuous rawLane:
  // - In ground zone: exact ground-plane X intersection (handles full 16x2 slider trapezoid)
  // - In air zone: exact judge-plane X intersection (round-trips floating Air notes at Z=-65)
  const worldX = airZone === 0 && hitGround ? groundX : judgeX;
  const rawLane = (worldX - SPACE.FIELD_X_MIN) / SPACE.LANE_WIDTH;
  const lane = rawLane >= 0 && rawLane < SPACE.LANE_COUNT ? Math.floor(rawLane) : -1;

  // Row: 0 = upper half (further from player, Z <= -65), 1 = lower half (closer, Z > -65)
  const row: 0 | 1 = airZone === 0 && hitGround && groundZ > SPACE.Z_JUDGE ? 1 : 0;

  out.rawLane = rawLane;
  out.lane = lane;
  out.row = row;
  out.airZone = airZone;
  return out;
}
