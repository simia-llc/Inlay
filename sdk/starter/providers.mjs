// The manifest entries for Inlay's shared providers that inlay-app.json switches on: Nexus (linked diagrams), Monaco
// (code editor), HTML (DOMPurify sanitizing) and axe (accessibility checks). Charts and three.js have their own files
// beside this one. Active selection, so the app always uses the build installed on the system; Inlay refuses an app
// that pins a shared component's revision. The entries have the shape each provider's own documentation gives.
const PROVIDERS = Object.freeze({
  nexus: { appId: 'inlay-provider-nexus', entry: { root: '/', selection: 'active', id: 'nexus', profile: 'standard', contract: 'inlay/nexus/1' } },
  monaco: { appId: 'inlay-provider-monaco', entry: { selection: 'active' } },
  html: { appId: 'inlay-provider-html', entry: { selection: 'active' } },
  axe: { appId: 'inlay-provider-axe', entry: { selection: 'active' } }
});

// Every provider switch of inlay-app.json, in the order the manifest lists them. Each key is also the default alias,
// the name the SDK's acquire calls use.
export const PROVIDER_KEYS = Object.freeze(['charts', 'three', ...Object.keys(PROVIDERS)]);

export function addProvider(manifest, name, options = {}) {
  const { alias = name, optional = true } = options;
  const unknown = Object.keys(options).find(key => !['alias', 'optional'].includes(key));
  if (unknown) throw TypeError(`"${name}" has "${unknown}", which the kit does not use. Known keys: alias, optional. An app always uses the version installed with Inlay.`);
  if (typeof alias !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(alias)) throw TypeError(`"${name}.alias" must start with a letter or digit and hold only letters, digits, ".", "_" and "-".`);
  if (typeof optional !== 'boolean') throw TypeError(`"${name}.optional" must be true or false.`);
  const { appId, entry } = PROVIDERS[name];
  return {
    ...manifest,
    packages: { ...(manifest.packages ?? {}), [alias]: { appId, selection: 'active', optional } },
    providers: { ...(manifest.providers ?? {}), [alias]: { source: 'shared', alias, ...entry } }
  };
}
