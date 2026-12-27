import type { StageSceneMetadata } from '../types.js';
import { createShaderProgram, EFFECT_FRAGMENT } from './shaders.js';

type Post = NonNullable<StageSceneMetadata['post']>;

// 0x6a5ee0: two triangular tables, packed as luminance and alpha.
// The generator includes the last distance. The shader uses the unincremented stride.
export function mlaaAreas(distance: number): Uint8Array {
  const n = distance + 1, width = n * 5;
  const pixels = new Uint8Array(width * width * 2);
  // 0x6a61cd..0x6a6269. Tile order is [second crossing][first crossing].
  const a = [0,0,0,0,0, 2,2,0,2,2, 0,0,0,0,0, 1,1,0,1,1, 0,1,0,2,0];
  const b = [0,2,0,1,0, 0,2,0,1,1, 0,0,0,0,0, 0,2,0,1,2, 0,2,0,1,0];
  for (let tile = 0; tile < 25; ++tile) {
    const start = ((tile % 5) + Math.floor(tile / 5) * width) * n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const weight = x === y ? 0.125 / (x + y + 1) : 0.5 * Math.abs(x - y) / (x + y + 1);
      const at = (start + y * width + x) * 2;
      for (let channel = 1; channel <= 2; channel++) {
        const copies = Number(x >= y && a[tile] === channel) + Number(y >= x && b[tile] === channel);
        pixels[at + channel - 1] = Math.round(255 * weight * copies);
      }
    }
  }
  return pixels;
}

const SOURCE = `
uniform sampler2D uImage;
uniform sampler2D uBloom;
uniform int uGlowing;
vec3 source(vec2 uv) {
  vec3 c = textureLod(uImage, uv, 0.0).rgb;
  if (uGlowing == 0) return tone(min(c, 1.0));
  if (uGlowing == 3) return tone(c);
  vec3 glow = textureLod(uBloom, uv, 0.0).rgb;
  return uGlowing == 1 ? tone(c + glow) : tone(c) + glow;
}
`;

// DefaultPEMlaaEdge.cg:64-80, Weight:57-169, Blend:26-71.
// There are only two relevant edges per pixel. Search and blend in the same draw.
const MLAA = `
uniform sampler2D uColor;
uniform sampler2D uAreas;
uniform vec2 uMlaa;
float luma(vec2 p) {
  return dot(textureLod(uColor,p,0.0).rgb,vec3(0.2126,0.7152,0.0722));
}
float edge(vec2 p, vec2 across) {
  return step(uMlaa.x, abs(luma(p) - luma(p - across)));
}
float reach(vec2 p, vec2 along, vec2 across) {
  for (int j = 0; j < 8; ++j) {
    float d = float(j * 2);
    float a = edge(p + (d + 1.0) * along, across);
    float b = edge(p + (d + 2.0) * along, across);
    if (a + b < 1.8) return d + a + b;
  }
  return 16.0;
}
float crossing(vec2 p, vec2 along, vec2 across) {
  return 3.0 * edge(p, along) + edge(p - across, along);
}
vec2 weights(vec2 p, vec2 along, vec2 across) {
  if (edge(p, across) == 0.0) return vec2(0);
  float l = reach(p, -along, across), r = reach(p, along, across);
  vec2 ends = vec2(crossing(p - l * along, along, across),
                   crossing(p + (r + 1.0) * along, along, across));
  return textureLod(uAreas, (uMlaa.y * ends + vec2(l,r)) / (5.0 * uMlaa.y - 1.0), 0.0).rg;
}
vec3 resolve(vec2 uv) {
  vec2 pixel = vec2(1.0,-1.0) / vec2(textureSize(uColor,0));
  vec2 x = vec2(pixel.x,0), y = vec2(0,pixel.y);
  vec4 a = vec4(weights(uv,x,y).r, weights(uv+y,x,y).g,
                weights(uv,y,x).r, weights(uv+x,y,x).g);
  vec4 w = a*a*a;
  float total = dot(w,vec4(1));
  if (total < 1e-5) return textureLod(uColor,uv,0.0).rgb;
  return (textureLod(uColor,uv-y*a.r,0.0).rgb*w.r + textureLod(uColor,uv+y*a.g,0.0).rgb*w.g
        + textureLod(uColor,uv-x*a.b,0.0).rgb*w.b + textureLod(uColor,uv+x*a.a,0.0).rgb*w.a) / total;
}
`;

// DefaultPEFxaa3.cg:24-82. The corner origin is only a quarter pixel from the centre.
const FXAA = `
uniform sampler2D uColor;
vec3 tap(vec2 p) { return textureLod(uColor,p,0.0).rgb; }
float luma(vec3 c) { return dot(c, vec3(0.299,0.587,0.114)); }
vec3 resolve(vec2 uv) {
  vec2 stepUV = vec2(1,-1) / vec2(textureSize(uColor,0));
  vec2 p = uv - stepUV * 0.25;
  float nw = luma(tap(p)), ne = luma(tap(p + vec2(stepUV.x,0)));
  float sw = luma(tap(p + vec2(0,stepUV.y))), se = luma(tap(p + stepUV));
  float mid = luma(tap(uv));
  float lo = min(mid,min(min(nw,ne),min(sw,se)));
  float hi = max(mid,max(max(nw,ne),max(sw,se)));
  vec2 d = vec2((sw+se)-(nw+ne),(nw+sw)-(ne+se));
  float reduce = max((nw+ne+sw+se)/32.0,1.0/128.0);
  d = stepUV * clamp(d / (min(abs(d.x),abs(d.y))+reduce),-8.0,8.0);
  vec3 a = (tap(uv-d/6.0) + tap(uv+d/6.0)) * 0.5;
  vec3 b = a*0.5 + (tap(uv-d*0.5) + tap(uv+d*0.5))*0.25;
  float v = luma(b);
  return v < lo || v > hi ? a : b;
}
`;

const DEPTH = `
uniform highp sampler2D uDepth;
uniform vec3 uPlanes;
uniform vec4 uCoc;
float distanceAt(vec2 uv) {
  float z = textureLod(uDepth,uv,0.0).r;
  // DefaultColorCompress.h:221. Use the rounded projection coefficients.
  return uPlanes.y / (z + uPlanes.x);
}
`;
const GAUSS = `
const float weights[6] = float[6](0.199471,0.176033,0.120985,0.064759,0.026995,0.008764);
layout(location=0) out vec4 image;
layout(location=1) out vec4 blur;
`;

// DefaultPEDofDownPS.cg:83-91 + DefaultPEDofGauss.cg, header 1.
// Downsample and horizontal convolution share the same output grid.
const DOWN = `
uniform vec2 uSize;
vec4 down(vec2 grid) {
  vec2 uv = clamp(grid,vec2(0.5),uSize-0.5) / uSize;
  vec2 rates = clamp(uCoc.xz * distanceAt(uv) + uCoc.yw,0.0,1.0);
  // Bilinear sample of the already filtered full-resolution picture.
  vec2 size = vec2(textureSize(uImage,0));
  vec2 q = uv*size-0.5, t = fract(q), p = floor(q)+0.5;
  vec3 lo = mix(source(p/size),source((p+vec2(1,0))/size),t.x);
  vec3 hi = mix(source((p+vec2(0,1))/size),source((p+1.0)/size),t.x);
  return vec4(mix(lo,hi,t.y),max(rates.x,rates.y));
}
void main() {
  image = down(gl_FragCoord.xy);
  vec4 sum = image * weights[0];
  float total = weights[0];
  for (int i=1; i<=5; i++) {
    vec2 dx = vec2(i,0);
    sum += (down(gl_FragCoord.xy+dx)+down(gl_FragCoord.xy-dx))*weights[i];
    total += 2.0 * weights[i];
  }
  blur = sum / total;
}
`;

// Vertical Gauss, DefaultPEDofNearCoc:16-19 and SmallBlurPS:28-43.
// Bilinear samples at half-texel offsets use four adjacent near-CoC results.
const MEDIUM = `
uniform sampler2D uDown;
uniform sampler2D uHorizontal;
vec4 vertical(vec2 uv, vec2 dy) {
  vec4 sum = textureLod(uHorizontal,uv,0.0)*weights[0];
  float total = weights[0];
  for (int i=1; i<=5; i++) {
    vec2 d = float(i)*dy;
    sum += (textureLod(uHorizontal,uv+d,0.0)+textureLod(uHorizontal,uv-d,0.0))*weights[i];
    total += 2.0 * weights[i];
  }
  return sum / total;
}
void main() {
  vec2 pixel = 1.0 / vec2(textureSize(uDown,0));
  vec2 uv = gl_FragCoord.xy * pixel;
  vec4 cells[9];
  for (int j=0; j<9; ++j) {
    vec2 p = clamp(uv+vec2(j%3-1,j/3-1)*pixel,0.5*pixel,1.0-0.5*pixel);
    vec4 v = vertical(p,vec2(0,pixel.y));
    if (j == 4) blur = v;
    vec4 s = textureLod(uDown,p,0.0);
    cells[j] = vec4(s.rgb,2.0*max(v.a,s.a)-s.a);
  }
  vec3 sum = cells[4].rgb;
  float count = 1.0;
  for (int j=0; j<4; ++j) {
    int k = j+j/2;
    vec4 s = (cells[k]+cells[k+1]+cells[k+3]+cells[k+4])*0.25;
    if (s.a > 0.1) { sum += s.rgb; count += 1.0; }
  }
  image = vec4(sum/count,cells[4].a);
}
`;

// DefaultPEDof.cg:23-31,64-95. Constants from 0x6a3685 and 0x6a36dd.
const DOF = `
uniform sampler2D uMedium;
uniform sampler2D uLargeBlur;
vec3 resolve(vec2 uv) {
  vec4 medium = textureLod(uMedium,uv,0.0);
  float z = distanceAt(uv);
  float coc = z > uPlanes.z ? 0.0 : max(medium.a,clamp(uCoc.z*z+uCoc.w,0.0,1.0));
  vec2 w = clamp(vec2(-1.25,1.25)*coc+vec2(1.25,-0.2499999851),0.0,1.0);
  return mix(source(uv),medium.rgb*w.x+textureLod(uLargeBlur,uv,0.0).rgb*w.y,coc);
}
`;

const HEADER = '#version 300 es\nprecision highp float;\nprecision highp sampler2D;\n';
const COPY = `
out vec4 image;
void main() { image = vec4(source(gl_FragCoord.xy/vec2(textureSize(uImage,0))),1); }
`;

type Pass = { program: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };

/** Filter-specific resources. All programs and textures live across frames. */
export class StagePost {
  private readonly prepare: Pass;
  private readonly medium?: Pass;
  readonly finish: Pass;
  private readonly fbo: WebGLFramebuffer[] = [];
  private readonly tex: WebGLTexture[] = [];
  private readonly area?: WebGLTexture;
  private depth?: WebGLTexture;
  private width = 0;
  private height = 0;
  private distance = 0;
  private readonly planes = new Float32Array(3);
  private readonly coc = new Float32Array(4);

  constructor(private gl: WebGL2RenderingContext, readonly config: Post, private format: number,
              fullscreen: string, composite: string, tone: string) {
    const programs: WebGLProgram[] = [];
    const build = (vs: string, fs: string): Pass => {
      const program = createShaderProgram(gl, vs, HEADER + fs, config.kind);
      programs.push(program);
      const u: Pass['u'] = {};
      for (const name of ['uImage','uBloom','uGlowing','uTone','uMono','uDepth','uPlanes','uCoc','uSize',
        'uDown','uHorizontal','uMedium','uLargeBlur','uColor','uMlaa','uAreas','uTexture','uGlowRect','uViewProj']) {
        u[name] = gl.getUniformLocation(program, name);
      }
      return { program, u };
    };
    try {
      const dof = config.kind === 'dof';
      this.prepare = build(fullscreen, tone + SOURCE + (dof ? DEPTH + GAUSS + DOWN : COPY));
      if (dof) this.medium = build(fullscreen, GAUSS + MEDIUM);
      this.finish = build(composite, (dof ? tone + SOURCE + DEPTH + DOF : config.kind === 'fxaa' ? FXAA : MLAA) + `
in vec2 vUv;
flat in vec4 vRect;
in vec3 vColor;
flat in int vBack;
out vec4 fragColor;
${EFFECT_FRAGMENT}
void main() {
  if (vBack != 0) { effect(vColor); return; }
  fragColor = vec4(resolve(gl_FragCoord.xy/vec2(textureSize(${dof ? 'uImage' : 'uColor'},0))),1);
}
`);
      if (config.kind === 'mlaa') {
        this.distance = [9,17,33,65,129][config.size];
        const n = 5 * (this.distance + 1);
        this.area = this.texture(gl.RG8, n, n, gl.NEAREST);
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,n,n,gl.RG,gl.UNSIGNED_BYTE,mlaaAreas(this.distance));
      }
    } catch (error) {
      for (const program of programs) gl.deleteProgram(program);
      if (this.area) gl.deleteTexture(this.area);
      throw error;
    }
  }

  private texture(format: number, w: number, h: number, filter: number): WebGLTexture {
    const gl = this.gl, texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  resize(w: number, h: number, screen: WebGLFramebuffer): void {
    const gl = this.gl, dof = this.config.kind === 'dof';
    this.releaseTargets();
    if (this.config.kind === 'dof') {
      this.depth = this.texture(gl.DEPTH_COMPONENT24, w, h, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER,screen);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,this.depth,0);
      w = Math.max(1, Math.floor(w / this.config.divisor));
      h = Math.max(1, Math.floor(h / this.config.divisor));
    }
    this.width = w;
    this.height = h;
    const outputs = dof ? [gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1] : [gl.COLOR_ATTACHMENT0];
    for (let j = 0; j < outputs.length; ++j) {
      this.fbo.push(gl.createFramebuffer()!);
      gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbo[j]);
      for (const output of outputs) {
        const t = this.texture(this.format,w,h,gl.LINEAR);
        this.tex.push(t);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,output,gl.TEXTURE_2D,t,0);
      }
      if (dof) gl.drawBuffers(outputs);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }

  setCamera(near: number, far: number, distance: number): void {
    const d = this.config;
    if (d.kind !== 'dof') return;
    const focus = d.focus ?? distance;
    // 0x6b3d7c..98 and 0x6e1650..a2: systemParam.zw = P[2][2:4].
    const f = Math.fround;
    const n = f(near), z = f(far), inv = f(1 / f(n - z));
    this.planes[0] = z * inv;
    this.planes[1] = f(n * z) * inv;
    this.planes[2] = d.sky;
    // 0x6a33ac..0x6a33ff uses signed, rounded reciprocals in both equations.
    this.coc[0] = -1 / f(d.nearRate);
    this.coc[1] = -f(f(focus) - f(d.nearOffset)) * this.coc[0];
    this.coc[2] = 1 / f(d.farRate);
    this.coc[3] = -f(f(focus) + f(d.farOffset)) * this.coc[2];
  }

  private bind(pass: Pass, name: string, unit: number, tex: WebGLTexture | null): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.uniform1i(pass.u[name],unit);
  }

  private input(pass: Pass, image: WebGLTexture, bloom: WebGLTexture | null, glowing: number, tone: Float32Array): void {
    const gl = this.gl, u = pass.u;
    gl.useProgram(pass.program);
    this.bind(pass,'uImage',0,image);
    this.bind(pass,'uBloom',1,bloom);
    gl.uniform1i(u.uGlowing,glowing);
    gl.uniform4fv(u.uTone,tone,1,4);
    gl.uniform4f(u.uMono,tone[5],tone[6],tone[7],tone[0]);
    if (this.depth) {
      this.bind(pass,'uDepth',3,this.depth);
      gl.uniform3fv(u.uPlanes,this.planes);
      gl.uniform4fv(u.uCoc,this.coc);
    }
  }

  /** Leaves finish bound for the joined stage and back-effects draw. */
  begin(image: WebGLTexture, bloom: WebGLTexture | null, glowing: number, tone: Float32Array): number {
    const gl = this.gl;
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0,0,this.width,this.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbo[0]);
    this.input(this.prepare,image,bloom,glowing,tone);
    if (this.depth) gl.uniform2f(this.prepare.u.uSize,this.width,this.height);
    gl.drawArrays(gl.TRIANGLES,0,3);
    if (this.medium) {
      gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbo[1]);
      gl.useProgram(this.medium.program);
      this.bind(this.medium,'uDown',4,this.tex[0]);
      this.bind(this.medium,'uHorizontal',5,this.tex[1]);
      gl.drawArrays(gl.TRIANGLES,0,3);
      this.input(this.finish,image,bloom,glowing,tone);
      this.bind(this.finish,'uMedium',4,this.tex[2]);
      this.bind(this.finish,'uLargeBlur',5,this.tex[3]);
    } else {
      gl.useProgram(this.finish.program);
      this.bind(this.finish,'uColor',0,this.tex[0]);
      if (this.config.kind === 'mlaa') {
        this.bind(this.finish,'uAreas',1,this.area!);
        gl.uniform2f(this.finish.u.uMlaa,this.config.threshold,this.distance);
      }
    }
    gl.activeTexture(gl.TEXTURE0);
    return this.medium ? 2 : 1;
  }

  private releaseTargets(): void {
    for (const f of this.fbo) this.gl.deleteFramebuffer(f);
    for (const t of this.tex) this.gl.deleteTexture(t);
    this.fbo.length = this.tex.length = 0;
    if (this.depth) this.gl.deleteTexture(this.depth);
    this.depth = undefined;
  }

  dispose(): void {
    this.releaseTargets();
    if (this.area) this.gl.deleteTexture(this.area);
    this.gl.deleteProgram(this.prepare.program);
    if (this.medium) this.gl.deleteProgram(this.medium.program);
    this.gl.deleteProgram(this.finish.program);
  }
}
