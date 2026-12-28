export function assertConnecting(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Connection cancelled', 'AbortError');
}

export class ControllerConnection {
  private attempt?: AbortController;
  private pending?: Promise<void>;
  private disposed = false;

  constructor(private readonly close: () => Promise<void>) {}

  attach(open: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (this.disposed) return Promise.reject(new DOMException('Connection cancelled', 'AbortError'));
    const closed = this.disconnect();
    const attempt = this.attempt = new AbortController();
    return this.track(closed.then(() => {
      assertConnecting(attempt.signal);
      return open(attempt.signal);
    }));
  }

  disconnect(): Promise<void> {
    this.attempt?.abort();
    this.attempt = undefined;
    const pending = this.pending;
    return this.track(this.close().finally(() => pending));
  }

  dispose(): boolean {
    if (this.disposed) return false;
    this.disposed = true;
    void this.disconnect().catch(() => {});
    return true;
  }

  private track(task: Promise<void>): Promise<void> {
    const pending = this.pending = task.catch(() => {});
    void pending.then(() => {
      if (this.pending === pending) this.pending = undefined;
    });
    return task;
  }
}
