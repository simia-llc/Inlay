// Manifest inlay.requires: what a host must offer before an app starts
// (docs/LOCAL-BRIDGE.md#manifest-requirements).
//   'kinetic-client'            the Kinetic client layer (trans, DataViews, events)
//   'local:<operation>@<major>' a local bridge operation
// Any other token of the general form <kind> or <kind>:<value> is accepted, so
// a package built for a newer Inlay still installs; this version of Inlay
// treats it as unmet, and refuses to start the app. A malformed known kind is
// refused when the package is validated. server/execute.cs applies the same
// grammar on install.
import { validOperationName } from './local-bridge.mjs';

const GENERAL = /^[a-z][a-z0-9-]*(?::[\x21-\x7e]+)?$/;
// A major version is at most 15 digits so it is always a safe JavaScript
// integer (Number.MAX_SAFE_INTEGER has 16); the server applies the same rule.
const LOCAL = /^local:([^@]+)@([1-9][0-9]{0,14})$/;

export function parseRequirement(token) {
  if (typeof token !== 'string' || !GENERAL.test(token)) return null;
  if (token === 'kinetic-client') return { kind: 'kinetic-client', token };
  if (token.startsWith('local:')) {
    const match = LOCAL.exec(token);
    return match && validOperationName(match[1]) && Number.isSafeInteger(Number(match[2]))
      ? { kind: 'local', token, name: match[1], major: Number(match[2]) }
      : null;
  }
  if (token.startsWith('kinetic-client:')) return null;
  return { kind: 'unknown', token };
}

export function validateRequires(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(token => !parseRequirement(token)) || new Set(value).size !== value.length)
    throw Error("inlay.requires must be a unique array of requirement tokens such as 'kinetic-client' or 'local:<operation>@<major>'");
  return [...value];
}

// Returns the requirement tokens the host does not meet. operations is the
// local bridge's served map ({ name: [majors] }).
export function unmetRequirements(requires, { kineticClient, operations = {} }) {
  return requires.filter(token => {
    const requirement = parseRequirement(token);
    if (!requirement || requirement.kind === 'unknown') return true;
    if (requirement.kind === 'kinetic-client') return !kineticClient;
    return !operations[requirement.name]?.includes(requirement.major);
  });
}
