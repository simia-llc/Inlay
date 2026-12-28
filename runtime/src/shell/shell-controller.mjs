const CONTROL_NAMES = ['titleBar', 'overflowMenu', 'environmentInfo', 'mainMenu'];

function clone(value) {
  return structuredClone(value);
}

export class ShellController {
  constructor({
    baseline = {
      titleBar: { visible: true },
      overflowMenu: { visible: true },
      environmentInfo: { visible: true },
      mainMenu: { mode: 'native', open: false }
    },
    support = {
      titleBar: true,
      overflowMenu: true,
      environmentInfo: true,
      mainMenu: true
    }
  } = {}) {
    this.baseline = clone(baseline);
    this.support = { ...support };
    this.claims = new Map();
    this.listeners = new Set();
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  #emit() {
    const state = this.getState();
    for (const listener of this.listeners) listener(state);
  }

  #effective() {
    const state = clone(this.baseline);
    const activeClaims = [...this.claims.values()];
    for (const claim of activeClaims) {
      for (const name of CONTROL_NAMES) {
        if (claim.fields[name] !== undefined) state[name] = clone(claim.fields[name]);
      }
    }
    return state;
  }

  claim(instanceId, generation) {
    const token = `${instanceId}:${generation}`;
    if (!this.claims.has(token)) this.claims.set(token, { token, fields: {} });
    return token;
  }

  configure(token, requested = {}) {
    const claim = this.claims.get(token);
    if (!claim) throw new Error('Shell ownership token is not active');
    const applied = {};
    const unsupported = [];
    const conflicts = [];
    for (const name of CONTROL_NAMES) {
      if (requested[name] === undefined) continue;
      if (!this.support[name]) {
        unsupported.push(name);
        continue;
      }
      if (name === 'mainMenu' && !['native', 'docked', 'overlay'].includes(requested[name].mode)) {
        unsupported.push(name);
        continue;
      }
      claim.fields[name] = clone(requested[name]);
      applied[name] = clone(requested[name]);
    }
    const result = {
      requested: clone(requested),
      applied,
      unsupported,
      conflicts,
      effective: this.#effective(),
      supported: { ...this.support }
    };
    this.#emit();
    return result;
  }

  release(token) {
    const removed = this.claims.delete(token);
    if (removed) this.#emit();
    return removed;
  }

  getState() {
    return {
      supported: { ...this.support },
      effective: this.#effective(),
      owners: [...this.claims.keys()]
    };
  }
}
