// A persona handoff waits for reads started by the newly mounted scope,
// including follow-up reads started when its first response renders.
export class PersonaReads {
  pending = new Set<Promise<unknown>>();
  async settle(signal: AbortSignal) {
    const nextTask = () => new Promise(resolve => setTimeout(resolve, 16));
    do {
      await nextTask();
      if (signal.aborted || !this.pending.size) return;
      await Promise.race([Promise.allSettled([...this.pending]), new Promise<void>(resolve => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      })]);
    } while (!signal.aborted);
  }
}
let collecting: PersonaReads | undefined;
export function collectPersonaReads() {
  const reads = new PersonaReads();
  collecting = reads;
  return { reads, end: () => { if (collecting === reads) collecting = undefined; } };
}
export function trackPersonaRead<T>(promise: Promise<T>) {
  const reads = collecting;
  if (reads) {
    reads.pending.add(promise);
    const done = () => { reads.pending.delete(promise); };
    void promise.then(done, done);
  }
  return promise;
}
