/** Injected time source (docs/sections/04 §1: tests never call Date.now() directly). Unix seconds, UTC. */
export interface Clock {
  nowSeconds(): number;
}

export const systemClock: Clock = {
  nowSeconds: () => Math.floor(Date.now() / 1000),
};

/** Manually driven clock for tests. */
export class FixedClock implements Clock {
  constructor(private t: number) {}
  nowSeconds(): number {
    return this.t;
  }
  set(t: number): void {
    this.t = t;
  }
  advance(seconds: number): void {
    this.t += seconds;
  }
}
