// Container-owned departure coordination. Handlers own business saves; the host
// only accepts an explicit resolution of the generation it actually presented.
const fault = (code, message = code) => Object.assign(Error(message), { code });
export function createDepartureCoordinator({ present = async () => ({ decision: 'cancel' }) } = {}) {
  const owners = new Set();
  let operation, insideGuard;
  const read = selected => [...owners].filter(owner => selected(owner) && !owner.closed)
    .map(owner => ({ owner, participants: owner.readParticipants() }));
  const fingerprint = rows => JSON.stringify(rows.map(({ owner, participants }) => [owner.id,
    participants.map(p => [p.id, p.generation, p.dirty, p.registration])]));
  function request({ key, select = () => true, validate = () => {}, reason = 'navigation', requester } = {}) {
    if (!key) return Promise.reject(fault('INVALID_DEPARTURE'));
    // Calling navigation from a guard cannot wait for the very guard it owns.
    if (insideGuard && requester === insideGuard) return Promise.reject(fault('REENTRANT_DEPARTURE'));
    if (operation) return operation.key === key ? operation.promise : Promise.reject(fault('DEPARTURE_IN_PROGRESS'));
    const token = { key, id: crypto.randomUUID(), promise: null };
    operation = token;
    token.promise = Promise.resolve().then(async () => {
      let rows;
      const report = [], guarded = new Set();
      const releases = [], watching = new Set(); let rejectGone;
      const gone = new Promise((_, reject) => { rejectGone = reject; });
      // Attach rejection handling even while no handler is currently awaited.
      gone.catch(() => {});
      const watch = owner => {
        if (watching.has(owner)) return;
        watching.add(owner);
        const abort = () => {
          rejectGone(fault('HOST_CLOSED'));
          reset();
        };
        owner.signal.addEventListener('abort', abort, { once: true });
        releases.push(() => owner.signal.removeEventListener('abort', abort));
      };
      const reset = () => {
        releases.splice(0).forEach(release => release());
        for (const owner of owners) if (!owner.closed && select(owner)) owner.phase('active', reason);
        if (operation === token) {
          operation = undefined;
          insideGuard = undefined;
        }
      };
      // The departure as accepted: expected is the fingerprint commit checks again, or null when the unsaved state could
      // not be read and the person chose to leave anyway.
      const accept = (ownersNow, expected) => {
        for (const owner of ownersNow) owner.phase('committing', reason);
        let settled = false;
        return Object.freeze({ status: 'accepted', transitionId: token.id, report,
          cancel() { if (!settled) { settled = true; reset(); } },
          commit(action = () => {}) {
            if (settled) throw fault('STALE_DEPARTURE');
            settled = true;
            if (operation !== token) throw fault('STALE_DEPARTURE');
            if (expected !== null) {
              // The check finds changes made after the person answered. commit is synchronous, so a state that can no
              // longer be read cannot be asked about here: the answer given on the last good read stands, rather than
              // refusing a departure that was already accepted.
              let now = expected;
              try { now = fingerprint(read(select)); } catch {}
              if (now !== expected) { reset(); throw fault('DEPARTURE_CHANGED'); }
            }
            // action must begin the already prepared transition synchronously.
            // No lifetime abort occurs while the response transport is live.
            try { return action(); } finally { reset(); }
          }
        });
      };
      // When an owner's unsaved state cannot be read (a participant's snapshot throws or is invalid), nothing is known
      // to be safe to discard, and refusing every departure would trap the person on the screen. They are asked: Leave
      // anyway or Stay. Leave guards still run first.
      const unknown = async () => {
        const selected = [...owners].filter(owner => select(owner) && !owner.closed);
        for (const owner of selected) {
          watch(owner);
          owner.phase('guarding', reason);
          if (guarded.has(owner)) continue;
          guarded.add(owner);
          for (const guard of owner.guards()) {
            let answer;
            insideGuard = owner;
            try { answer = await Promise.race([guard({ departureId: token.id, reason, signal: owner.signal }), gone]); }
            finally { if (operation === token) insideGuard = undefined; }
            if (answer?.decision !== 'allow') { reset(); return { status: 'cancelled', report }; }
          }
        }
        const choice = await Promise.race([present({ departureId: token.id, reason, unknown: true, participants: [] }), gone]);
        if (choice?.decision !== 'leave') { reset(); return { status: 'cancelled', report }; }
        report.push({ status: 'unknown', action: 'leave' });
        return accept(selected, null);
      };
      const readOrUnknown = () => { try { return read(select); } catch { return null; } };
      try {
        rows = readOrUnknown();
        if (!rows) return await unknown();
        for (;;) {
          for (const { owner } of rows) {
            watch(owner);
            owner.phase('guarding', reason);
            if (guarded.has(owner)) continue;
            guarded.add(owner);
            // Registrations made while guarding apply to the next departure.
            for (const guard of owner.guards()) {
              let answer;
              insideGuard = owner;
              try { answer = await Promise.race([guard({ departureId: token.id, reason, signal: owner.signal }), gone]); }
              finally { if (operation === token) insideGuard = undefined; }
              if (answer?.decision !== 'allow') { reset(); return { status: 'cancelled', report }; }
            }
          }
          const dirty = rows.flatMap(({ owner, participants }) => participants.filter(p => p.dirty).map(p => ({ ...p, owner })));
          if (dirty.length) {
            const choice = await Promise.race([present({ departureId: token.id, reason, participants: dirty.map(p => ({
              ownerId: p.owner.id, id: p.id, generation: p.generation, summary: p.summary,
              actions: p.save ? ['save', 'discard', 'cancel'] : ['discard', 'cancel']
            })) }), gone]);
            if (!['save', 'discard'].includes(choice?.decision)) { reset(); return { status: 'cancelled', report }; }
            let failed = false, unreadable = false;
            // One participant's current row, or null when its state can no longer be read.
            const reread = p => { try { return { row: p.owner.readParticipants().find(value => value.registration === p.registration) }; } catch { return null; } };
            for (const p of dirty) {
              // Recheck before invoking business code after an earlier await.
              const before = reread(p);
              if (!before) { unreadable = true; break; }
              const current = before.row;
              if (!current || !current.dirty || current.generation !== p.generation) continue;
              try {
                const handler = p[choice.decision];
                if (typeof handler !== 'function') throw fault('ACTION_UNAVAILABLE');
                const result = await Promise.race([handler({ departureId: token.id, generation: p.generation, signal: p.owner.signal }), gone]);
                if (p.owner.closed || result?.status !== 'resolved' || result.generation !== p.generation) throw fault('UNRESOLVED_DEPARTURE');
                report.push({ ownerId: p.owner.id, id: p.id, generation: p.generation, action: choice.decision, status: 'resolved' });
                const after = reread(p);
                if (!after) { unreadable = true; break; }
                if (after.row?.dirty && after.row.generation === p.generation) throw fault('PARTICIPANT_STILL_DIRTY');
              } catch (error) {
                failed = true;
                report.push({
                  ownerId: p.owner.id, id: p.id, generation: p.generation, status: 'unresolved',
                    code: error.code ?? 'HANDLER_FAILED'
                });
              }
            }
            if (failed) { reset(); return { status: 'cancelled', report }; }
            if (unreadable) return await unknown();
          }
          const next = readOrUnknown();
          if (!next) return await unknown();
          if (next.some(row => !guarded.has(row.owner)) || next.some(row => row.participants.some(p => p.dirty))) { rows = next; continue; }
          await Promise.race([validate(), gone]);
          const final = readOrUnknown();
          if (!final) return await unknown();
          if (fingerprint(final) !== fingerprint(next)) { rows = final; continue; }
          return accept(final.map(row => row.owner), fingerprint(final));
        }
      } catch (error) { reset(); throw error; }
    });
    return token.promise;
  }
  return Object.freeze({ register(owner) { owners.add(owner); return () => owners.delete(owner); }, request });
}

export function createHostLifecycle({ id = crypto.randomUUID(), coordinator = createDepartureCoordinator(), windowRef, notifyClose = () => {} } = {}) {
  const abort = new AbortController(), participants = new Map(), guards = new Set(), cleanups = new Map(), listeners = new Set();
  const pending = new Set(), failures = [];
  let phase = 'starting', reason, registration = 0, dirty = false, dirtyGeneration = 0, closed = false;
  const assertOpen = () => { if (closed) throw fault('HOST_CLOSED'); };
  const state = () => ({
    phase,
      reason,
      active: !closed,
      visible: windowRef?.document?.visibilityState !== 'hidden',
      dirty: readParticipants().some(p => p.dirty),
      pendingCleanup: pending.size,
      cleanupFailures: [...failures]
  });
  const emit = () => { for (const listener of listeners) { try { listener(state()); } catch { /* One observer cannot interrupt lifecycle ownership. */ } } };
  function readParticipants() {
    if (closed) return [];
    const result = [...participants.values()].map(p => {
      const value = p.snapshot();
      if (!value
        || typeof value.dirty !== 'boolean'
        || !['string','number'].includes(typeof value.generation)
        || typeof value.generation === 'number' && !Number.isSafeInteger(value.generation))
        throw fault('INVALID_PARTICIPANT_SNAPSHOT');
      return { ...p, dirty: value.dirty, generation: value.generation, summary: String(value.summary ?? p.id) };
    });
    if (dirty) result.push({ id: '$legacy-dirty', registration: -1, dirty, generation: dirtyGeneration, summary: 'Unsaved application changes',
      discard: async ({ generation }) => { if (generation === dirtyGeneration) dirty = false; return { status: 'resolved', generation }; } });
    return result;
  }
  const owner = { id, get closed() { return closed; }, signal: abort.signal, readParticipants, guards: () => [...guards],
    phase(value, why) { if (!closed) { phase = value; reason = why; emit(); } } };
  const unregister = coordinator.register(owner);
  const beforeUnload = event => { if (!closed && readParticipants().some(p => p.dirty)) { event.preventDefault(); event.returnValue = ''; } };
  windowRef?.addEventListener?.('beforeunload', beforeUnload);
  const api = Object.freeze({ signal: abort.signal, state,
    subscribe(listener) {
      assertOpen();
      if (typeof listener !== 'function') throw TypeError('A lifecycle listener is required');
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    participate(participant) {
      assertOpen();
      if (!participant?.id
        || participant.id === '$legacy-dirty'
        || typeof participant.snapshot !== 'function'
        || typeof participant.discard !== 'function'
        || participant.save !== undefined && typeof participant.save !== 'function')
        throw fault('INVALID_PARTICIPANT');
      if (participants.has(participant.id)) throw fault('PARTICIPANT_CONFLICT');
      const entry = { ...participant, registration: ++registration }; participants.set(entry.id, entry);
      return () => { if (participants.get(entry.id) === entry) participants.delete(entry.id); };
    },
    beforeLeave(guard) {
      assertOpen();
      if (typeof guard !== 'function') throw TypeError('A leave guard is required');
      guards.add(guard);
      return () => guards.delete(guard);
    },
    defer(dispose, { label = 'application-resource' } = {}) {
      assertOpen();
      if (typeof dispose !== 'function') throw TypeError('A cleanup callback is required');
      const token = {};
      cleanups.set(token, { dispose, label });
      return () => cleanups.delete(token);
    },
    setDirty(value) { assertOpen(); if (typeof value !== 'boolean') throw TypeError('Dirty state must be boolean'); dirty = value; dirtyGeneration++; emit(); }
  });
  return Object.freeze({ api, owner,
    activate() { owner.phase('active'); },
    prepare(options) {
      assertOpen();
      return coordinator.request({ ...options, requester: owner, select: options?.select ?? (candidate => candidate === owner) });
    },
    close(why = 'forced-context-loss') {
      if (closed) return;
      phase = 'closing'; reason = why;
      // Set the fence before notifying to make recursive teardown exactly once.
      closed = true;
      const run = (action, label) => {
        try {
          const value = action();
          if (value?.then) {
            const task = Promise.resolve(value)
              .catch(error => failures.push({ label, code: error.code ?? 'CLEANUP_FAILED' }))
              .finally(() => {
                pending.delete(task);
                emit();
              });
            pending.add(task);
          }
        } catch (error) { failures.push({ label, code: error.code ?? 'CLEANUP_FAILED' }); }
      };
      run(notifyClose, 'close-notification'); abort.abort(fault('HOST_CLOSED'));
      unregister(); windowRef?.removeEventListener?.('beforeunload', beforeUnload);
      for (const { dispose, label } of cleanups.values()) run(dispose, label);
      cleanups.clear(); participants.clear(); guards.clear(); phase = 'closed'; emit(); listeners.clear();
    }
  });
}
