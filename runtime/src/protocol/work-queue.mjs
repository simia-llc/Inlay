// No admission ceiling by default. An explicit concurrency budget queues work;
// it never turns a burst into a failed operation. Cancellation before dispatch
// guarantees that the work callback was not invoked.
export class WorkQueue {
  constructor(concurrency = null) {
    if (concurrency !== null && (!Number.isSafeInteger(concurrency) || concurrency < 1)) throw Error('Concurrency must be a positive integer or null');
    this.concurrency = concurrency ?? Infinity; this.active = 0; this.waiting = []; this.closed = null;
  }
  run(work, signal) {
    if (this.closed) return Promise.reject(this.closed);
    if (signal?.aborted) return Promise.reject(this.cancelled());
    return new Promise((resolve, reject) => {
      const entry = { work, resolve, reject, signal };
      entry.abort = () => {
        const index = this.waiting.indexOf(entry);
        if (index < 0) return;
        this.waiting.splice(index, 1); signal.removeEventListener('abort', entry.abort); reject(this.cancelled());
      };
      signal?.addEventListener('abort', entry.abort, { once: true });
      this.waiting.push(entry); this.drain();
    });
  }
  cancelled() { return Object.assign(Error('Queued request canceled before dispatch'), { code: 'CANCELLED', details: { outcomeUnknown: false } }); }
  drain() {
    while (!this.closed && this.active < this.concurrency && this.waiting.length) {
      const entry = this.waiting.shift(); entry.signal?.removeEventListener('abort', entry.abort); this.active++;
      // Invoke synchronously to preserve native request ordering; completion releases the slot.
      let work; try { work = entry.work(); } catch (error) { work = Promise.reject(error); }
      Promise.resolve(work).then(value => { this.active--; entry.resolve(value); this.drain(); },
        error => { this.active--; entry.reject(error); this.drain(); });
    }
  }
  close(error = Error('Request queue closed')) {
    this.closed = error;
    for (const entry of this.waiting.splice(0)) { entry.signal?.removeEventListener('abort', entry.abort); entry.reject(error); }
  }
  get state() { return { active: this.active, waiting: this.waiting.length }; }
}
