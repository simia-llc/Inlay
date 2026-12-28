// Conformance checks for a local bridge provider (docs/LOCAL-BRIDGE.md#conformance).
// A shell or browser extension runs these in its own tests:
//   const failures = await checkLocalBridgeProvider(provider, { sample: { name: 'print.label', major: 1, args: {...} } });
//   assert.deepEqual(failures, []);
// The checks call hello, and call the sample operation once (when given), so
// the sample must be safe to run in a test environment.
import { LOCAL_BRIDGE_CONTRACT, LOCAL_ERROR_CODES, isLocalValue, validateLocalProvider, validateOperations } from './local-bridge.mjs';

const TEST_APP = Object.freeze({
  appId: 'conformance.app', revision: '1.0.0', sha256: '0'.repeat(64), instanceId: 'conformance',
    regionId: 'conformance', origin: null, company: null
});

export async function checkLocalBridgeProvider(provider, { sample, app = TEST_APP } = {}) {
  const failures = [];
  const check = (condition, message) => { if (!condition) failures.push(message); };
  try { validateLocalProvider(provider); }
  catch (error) { return [`provider shape: ${error.message}`]; }
  check(provider.contract === LOCAL_BRIDGE_CONTRACT, `provider.contract is '${LOCAL_BRIDGE_CONTRACT}'`);
  let operations;
  try {
    const controller = new AbortController();
    const answer = await provider.hello({ app: structuredClone(app), signal: controller.signal });
    operations = validateOperations(answer?.operations);
  } catch (error) { failures.push(`hello: ${error.message}`); }
  if (operations && sample) {
    check(operations[sample.name]?.includes(sample.major ?? 1), `hello lists the sample ${sample.name}@${sample.major ?? 1}`);
    try {
      const result = await provider.call({
        name: sample.name,
          major: sample.major ?? 1,
          args: structuredClone(sample.args ?? {}),
          signal: new AbortController().signal,
          app: structuredClone(app)
      });
      check(result === undefined || isLocalValue(result), 'call resolves with a JSON value');
    } catch (error) {
      check(LOCAL_ERROR_CODES.includes(error?.code), `call rejects with a contract code (got ${error?.code ?? 'none'})`);
    }
    // A cancelled call must settle (resolve or reject) rather than hang.
    const controller = new AbortController(); controller.abort(Object.assign(Error('cancelled'), { code: 'CANCELLED' }));
    // settleMs is how long the check waits (default 5 s, a test-time wait, not
    // a contract limit); a provider that never settles would otherwise hang the run.
    let settled = false, timer;
    await Promise.race([
      Promise.resolve()
        .then(() => provider.call({
          name: sample.name, major: sample.major ?? 1, args: structuredClone(sample.args ?? {}),
            signal: controller.signal, app: structuredClone(app)
        }))
        .then(() => { settled = true; }, () => { settled = true; }),
      new Promise(resolve => { timer = setTimeout(resolve, sample.settleMs ?? 5000); })
    ]);
    clearTimeout(timer);
    check(settled, 'a call with an already aborted signal settles');
  }
  return failures;
}
