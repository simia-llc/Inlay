// Canonical format-2 resource and alias rules shared by host, packagers and inspectors.
const id = /^[a-z0-9][a-z0-9.-]*$/, revision = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const fail = message => { throw Object.assign(Error(message), { code: 'INVALID_PACKAGE_DECLARATION' }); };
export function validatePackageAliases(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('packages must be an object');
  const result = Object.create(null);
  for (const [alias, target] of Object.entries(value)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(alias) || ['__proto__','prototype','constructor'].includes(alias)) fail('Invalid package alias');
    if (!target
      || typeof target !== 'object'
      || Array.isArray(target)
      || Object.keys(target).some(k => !['appId','revision','selection','optional'].includes(k)))
      fail('Invalid package declaration: ' + alias);
    if (typeof target.appId !== 'string' || !id.test(target.appId) || target.appId.startsWith('inlay.')) fail('Invalid resource identity: ' + alias);
    const pinned = Object.hasOwn(target, 'revision'), active = Object.hasOwn(target, 'selection');
    if (pinned === active
      || pinned && (typeof target.revision !== 'string' || !revision.test(target.revision))
      || active && target.selection !== 'active'
      || Object.hasOwn(target, 'optional') && typeof target.optional !== 'boolean')
      fail('Select one exact revision or selection active: ' + alias);
    result[alias] = { appId: target.appId, ...(pinned ? { revision: target.revision } : { selection: 'active' }), optional: target.optional ?? false };
  }
  return result;
}
// One build of each shared component per Inlay: an app names Inlay's shared providers and About media with
// selection "active", never an exact revision (packages) or content hash (shared providers). Install and activation
// refuse a pin (server/resource-lifecycle.cs refuseSharedComponentPins); runtime reads never apply this rule, so a
// version installed earlier keeps running. Returns the refusal message, or null.
export const SHARED_COMPONENTS = Object.freeze(['inlay-provider-monaco', 'inlay-provider-axe', 'inlay-provider-html', 'inlay-about', 'inlay-provider-charts']);
export function sharedComponentPinProblem(manifest = {}) {
  const packages = manifest?.packages && typeof manifest.packages === 'object' ? manifest.packages : {};
  const reserved = target => target && typeof target === 'object' && SHARED_COMPONENTS.includes(target.appId);
  const pinned = Object.values(packages).some(target => reserved(target) && Object.hasOwn(target, 'revision'))
    || Object.values(manifest?.providers && typeof manifest.providers === 'object' ? manifest.providers : {})
      .some(provider => provider?.source === 'shared'
        && Object.hasOwn(provider, 'artifactDigest')
        && reserved(Object.hasOwn(packages, provider.alias) ? packages[provider.alias] : null));
  if (!pinned) return null;
  const name = typeof manifest?.inlay?.name === 'string' && manifest.inlay.name ? manifest.inlay.name : manifest?.appId;
  return `${name} does not work with this version of Inlay because it was built for a different one. Get an updated ${name} from its publisher and install that.`;
}
// Extension points: an app declares the points it
// offers; a resource package contributes one provider to each point it joins.
const point = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/, contract = /^[a-z0-9][a-z0-9./-]*$/, root = /^\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*$/;
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const version = value => Number.isSafeInteger(value) && value >= 1;
export function validateExtensions(meta = {}, kind = 'app') {
  if (meta.extensionPoints !== undefined) {
    if (kind !== 'app' || !plain(meta.extensionPoints)) fail('Only apps declare extensionPoints, as an object');
    for (const [name, declared] of Object.entries(meta.extensionPoints))
      if (!point.test(name) || !plain(declared) || Object.keys(declared).some(k => k !== 'version')
        || !version(declared.version))
        fail('Invalid extension point: ' + name);
  }
  if (meta.contributes !== undefined) {
    if (kind !== 'resources' || !Array.isArray(meta.contributes)) fail('Only resource packages contribute, as an array');
    const seen = new Set();
    for (const item of meta.contributes) {
      if (!plain(item)
        || Object.keys(item).some(k => !['point','version','provider'].includes(k))
        || typeof item.point !== 'string'
        || !point.test(item.point)
        || !version(item.version)
        || seen.has(item.point))
        fail('Invalid contribution');
      const provider = item.provider;
      if (!plain(provider)
        || Object.keys(provider).some(k => !['root','contract'].includes(k))
        || typeof provider.root !== 'string'
        || !root.test(provider.root)
        || typeof provider.contract !== 'string'
        || !contract.test(provider.contract))
        fail('Invalid contribution provider: ' + item.point);
      seen.add(item.point);
    }
  }
}
export function validatePackageKind(manifest) {
  const kind = manifest.kind ?? 'app';
  if (!['app', 'resources'].includes(kind)) fail('Unsupported package kind');
  validatePackageAliases(manifest.packages);
  validateExtensions(manifest.inlay ?? {}, kind);
  if (kind === 'resources') {
    if (manifest.format !== 2 || manifest.entrypoint !== null) fail('Resources require format 2 and entrypoint null');
    for (const key of ['slots','data'])
      if (manifest[key] !== undefined && (!Array.isArray(manifest[key]) || manifest[key].length))
        fail('Resources cannot declare ' + key);
    const meta = manifest.inlay ?? {};
    for (const key of ['dependencies','backends','queries','reports','searches','nativeApps','layers','menus','schedules','bpm'])
      if (meta[key] !== undefined && (!Array.isArray(meta[key]) || meta[key].length))
        fail('Resources cannot declare ' + key);
    for (const key of ['configuration','seedData'])
      if (meta[key] !== undefined
        && (!meta[key] || typeof meta[key] !== 'object' || Array.isArray(meta[key]) || Object.keys(meta[key]).length))
        fail('Resources cannot declare ' + key);
    if (meta.launch !== undefined && meta.launch !== null) fail('Resources cannot declare launch');
  } else if (manifest.entrypoint !== 'index.html') fail('Executable apps require index.html');
  return kind;
}
