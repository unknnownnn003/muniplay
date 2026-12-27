interface TimerExtension {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

/** Fixed pool of asynchronous samples. Never wait for a pending result. */
export class GpuTimer {
  private readonly ext: TimerExtension | null;
  private readonly queries: WebGLQuery[] = [];
  private readonly pending = new Uint8Array(4);
  private readonly frameIds = new Float64Array(4);
  private readonly generations = new Uint32Array(4);
  private generation = 0;
  private head = 0;
  private tail = 0;
  private every = 0;
  private active = false;
  ms: number | null = null;
  resultId: number | null = null;
  samples = 0;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExtension | null;
    if (!this.ext) return;
    for (let i = 0; i < this.pending.length; i++) {
      const query = gl.createQuery();
      if (!query) break;
      this.queries.push(query);
    }
  }

  get resourceCount(): number {
    return this.queries.length;
  }

  invalidate(): void {
    this.generation++;
    this.ms = null;
    this.resultId = null;
  }

  begin(frameId = 0): void {
    const gl = this.gl;
    const ext = this.ext;
    const length = this.queries.length;
    if (!ext || !length) return;

    if (this.pending[this.head] && gl.getQueryParameter(this.queries[this.head], gl.QUERY_RESULT_AVAILABLE)) {
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        this.invalidate();
      } else if (this.generations[this.head] === this.generation) {
        this.ms = gl.getQueryParameter(this.queries[this.head], gl.QUERY_RESULT) / 1e6;
        this.resultId = this.frameIds[this.head];
        this.samples++;
      }
      this.pending[this.head] = 0;
      this.head = (this.head + 1) % length;
    }
    this.every = (this.every + 1) & 3;
    if (this.every !== 0 || this.pending[this.tail]) return;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, this.queries[this.tail]);
    this.frameIds[this.tail] = frameId;
    this.active = true;
  }

  end(): void {
    if (!this.active) return;
    this.gl.endQuery(this.ext!.TIME_ELAPSED_EXT);
    this.pending[this.tail] = 1;
    this.generations[this.tail] = this.generation;
    this.tail = (this.tail + 1) % this.queries.length;
    this.active = false;
  }

  dispose(): void {
    this.end();
    for (const query of this.queries) this.gl.deleteQuery(query);
  }
}
