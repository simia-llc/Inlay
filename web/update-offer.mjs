// "Update available" in Applications: an app whose stored versions include one newer than its active version.
// The source is the app's own stored versions in the registry (uploaded packages, kept until deleted), so the
// offer is only as current as what an administrator uploaded. Inlay does not look anywhere else for updates and
// never activates one by itself: the offer opens the normal activation review.
//
// Revisions are compared as semantic versions (semver.org 2.0.0 precedence, except that digits inside a pre-release
// identifier count as numbers: see naturalCompare), after the parts that do not change the version are set aside:
// - a Kinetic build-lane tag "-epicor<major>.<minor>" at the end: the same app version built for one Kinetic
//   release. Only revisions with the same lane tag as the active one are compared, because another lane's
//   package is not meant for this Kinetic release;
// - a rebuild tag "-build.<n>": the same version with new content. With equal versions, a higher rebuild is newer,
//   and no rebuild tag counts as rebuild 0.
// A revision that is not a semantic version is never offered, and an active revision that is not one gets no offer:
// Inlay cannot tell which is newer. Pure functions.

const SEMVER = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function parseRevision(revision) {
  if (typeof revision !== 'string') return null;
  let rest = revision, lane = '', rebuild = 0;
  const laneMatch = /-epicor(\d+\.\d+)$/.exec(rest);
  if (laneMatch) { lane = laneMatch[1]; rest = rest.slice(0, laneMatch.index); }
  const buildMatch = /-build\.(0|[1-9]\d*)$/.exec(rest);
  // BigInt: a version number has no size limit in semver, so none is imposed here.
  if (buildMatch) { rebuild = BigInt(buildMatch[1]); rest = rest.slice(0, buildMatch.index); }
  const match = SEMVER.exec(rest);
  if (!match) return null;
  return { numbers: match.slice(1, 4).map(BigInt), pre: match[4] ? match[4].split('.') : [], lane, rebuild: BigInt(rebuild) };
}

const numeric = value => /^\d+$/.test(value);
// Within a pre-release identifier that mixes letters and digits, digit runs compare as numbers, so "dev16" is
// after "dev8", as app builds are numbered. Strict semver would compare them as text and put "dev16" first, which
// would offer an older build as an update.
function naturalCompare(p, q) {
  const a = p.match(/\d+|\D+/g), b = q.match(/\d+|\D+/g);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    if (numeric(a[i]) && numeric(b[i]) && BigInt(a[i]) !== BigInt(b[i])) return BigInt(a[i]) < BigInt(b[i]) ? -1 : 1;
    return a[i] < b[i] ? -1 : 1;
  }
  return a.length === b.length ? (p < q ? -1 : p > q ? 1 : 0) : a.length < b.length ? -1 : 1;
}
// semver.org §11: numbers, then a version without pre-release above one with it, then identifier by identifier.
export function compareRevisions(a, b) {
  const x = parseRevision(a), y = parseRevision(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.numbers[i] !== y.numbers[i]) return x.numbers[i] < y.numbers[i] ? -1 : 1;
  if (x.pre.length !== y.pre.length && (!x.pre.length || !y.pre.length)) return x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === q) continue;
    if (numeric(p) && numeric(q)) return BigInt(p) < BigInt(q) ? -1 : 1;
    if (numeric(p) !== numeric(q)) return numeric(p) ? -1 : 1;
    const order = naturalCompare(p, q); if (order) return order;
  }
  if (x.pre.length !== y.pre.length) return x.pre.length < y.pre.length ? -1 : 1;
  if (x.rebuild !== y.rebuild) return x.rebuild < y.rebuild ? -1 : 1;
  return 0;
}

// The newest stored revision that is newer than the active one, or null. Only for an app with an active version,
// and never one whose deletion is unfinished. When the app's last recorded change activated the version that is active
// now, an administrator chose it over the newer stored ones (a rollback, or a newer version held back), so nothing is
// offered until the next change, such as an upload.
export function newerStoredVersion(app) {
  return chosenOverNewer(app) ? null : newestNewer(app);
}

// The newer stored version that is not offered because an administrator chose the active one, or null. Copy
// diagnostics names it, so a hidden offer can be told apart from a version built for another Kinetic release.
export function heldBackVersion(app) {
  return chosenOverNewer(app) ? newestNewer(app) : null;
}

function chosenOverNewer(app) {
  const change = app?.lastChange;
  return change?.kind === 'activate' && change.revision === app.active && !['failed', 'interrupted'].includes(change.status);
}

function newestNewer(app) {
  if (!app?.active || app.deletionPending || app.recoveryRequired) return null;
  const active = parseRevision(app.active);
  if (!active) return null;
  let best = null;
  for (const revision of app.versions ?? []) {
    if (revision === app.active || app.versionDeletionPending?.includes(revision)) continue;
    const candidate = parseRevision(revision);
    if (!candidate || candidate.lane !== active.lane) continue;
    if (compareRevisions(revision, app.active) === 1 && (best === null || compareRevisions(revision, best) === 1)) best = revision;
  }
  return best;
}

// Every app with an offer: Map appId → revision.
export function updateOffers(apps) {
  const offers = new Map();
  for (const app of apps ?? []) { const revision = newerStoredVersion(app); if (revision) offers.set(app.appId, revision); }
  return offers;
}
