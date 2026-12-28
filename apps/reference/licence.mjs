// Licence check in vendor code (developer guide, "Licences for paid apps"), shown only in a Reference test
// build: scripts/build-reference.mjs --licence-test-trust writes the vendor's roots into this module's private constant
// below, inside the app's own bundle, and declares them in the manifest. They are never on globalThis, where a host
// could change them. The bundled checkLicence verifies the stored keys here; get() is shown beside
// it as Inlay's informational answer. A normal Reference build has no trust and shows nothing.
import { checkLicence } from '../../src/licence-check.mjs';

// Replaced at build time by the test trust as a JavaScript literal; null in a normal build.
const TRUST = /*INLAY_REFERENCE_TRUST*/null;

const describe = result => ({ mode: result.mode, entitlements: result.entitlements.map(({ name, source, keyId, state }) => ({ name, source, keyId, state })), error: result.error });

export function attachLicencePanel(inlay, host) {
  const trust = TRUST;
  if (!trust) return null;
  const section = document.createElement('section'); section.id = 'licence'; section.setAttribute('aria-label', 'License check');
  const heading = document.createElement('h2'); heading.textContent = 'License check (test build)';
  const intro = document.createElement('p'); intro.textContent = 'This build carries its vendor’s test roots and verifies the stored keys in its own code. Inlay’s own answer is shown beside it for comparison only.';
  const run = document.createElement('button'); run.textContent = 'Check again';
  const output = document.createElement('output'); output.id = 'licence-result'; output.setAttribute('aria-live', 'polite');
  section.append(heading, intro, run, output);
  host.before(section);
  const check = async refresh => {
    output.dataset.state = 'pending'; output.textContent = 'Checking…';
    const [vendor, inlayAnswer] = await Promise.all([checkLicence(inlay, trust, { refresh }), inlay.ready().then(() => inlay.licence.get({ refresh }))]);
    output.textContent = JSON.stringify({ vendorCheck: describe(vendor), inlayGet: describe(inlayAnswer) }, null, 2);
    output.dataset.state = vendor.error ? 'error' : 'complete';
    return { vendor, inlayAnswer };
  };
  run.onclick = () => check(true);
  return check(false);
}
