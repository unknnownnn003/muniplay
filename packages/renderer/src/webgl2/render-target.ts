/** Colour and optional depth for a stage, or a colour target for a resolve. */
export class RenderTarget {
  readonly framebuffer: WebGLFramebuffer | null;
  readonly color: WebGLTexture | null;
  private readonly depth: WebGLRenderbuffer | null;
  ready = false;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly format: number, private readonly needsDepth = true) {
    this.framebuffer = gl.createFramebuffer();
    this.color = gl.createTexture();
    this.depth = needsDepth ? gl.createRenderbuffer() : null;
  }

  resize(width: number, height: number): void {
    const gl = this.gl;
    if (!this.framebuffer || !this.color || (this.needsDepth && !this.depth)) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.bindTexture(gl.TEXTURE_2D, this.color);
    gl.texImage2D(gl.TEXTURE_2D, 0, this.format, width, height, 0, gl.RGBA,
      this.format === gl.RGBA16F ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.color, 0);
    if (this.depth) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    }
    this.ready = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  dispose(): void {
    this.gl.deleteFramebuffer(this.framebuffer);
    this.gl.deleteTexture(this.color);
    this.gl.deleteRenderbuffer(this.depth);
  }
}
