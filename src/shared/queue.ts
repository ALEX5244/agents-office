/** Очередь одного агента: задания выполняются строго по одному. */
export class JobQueue<T> {
  #waiting: T[] = [];
  #busy = false;
  readonly #work: (job: T) => Promise<void>;
  constructor(work: (job: T) => Promise<void>) { this.#work = work; }

  get waiting(): number { return this.#waiting.length; }
  get busy(): boolean { return this.#busy; }

  add(job: T): void {
    this.#waiting.push(job);
    if (!this.#busy) void this.#drain();
  }

  /** Убирает всё, что ещё не началось. */
  clear(): T[] { return this.#waiting.splice(0); }

  async #drain(): Promise<void> {
    this.#busy = true;
    try {
      while (this.#waiting.length) {
        try { await this.#work(this.#waiting.shift()!); } catch (error) { console.error(error); }
      }
    } finally { this.#busy = false; }
  }
}
