// A package can declare the Epicor build lane it was built for (manifest inlay.target, a key of
// native/build-targets.json). Inlay is built per lane too, and refuses a package built for another one.
// A package without inlay.target, or an Inlay build that does not know its lane, is not checked.
// The Kinetic release names customers know; internal version numbers stay out of these messages.
export const TARGET_RELEASES = Object.freeze({
  'epicor-11.3.200-ef6': '2024.2',
  'epicor-12.1-ef6': '2025.2',
  'epicor-12.2-efcore': '2026.100'
});
export const targetPattern = /^[a-z0-9][a-z0-9.-]*$/;
export const targetRelease = target => TARGET_RELEASES[target] ?? target;
// The refusal shown to an administrator, or '' when the package may be used here.
export function packageTargetProblem(declared, running) {
  if (!declared || !running || declared === running) return '';
  return `This package was built for Epicor Kinetic ${targetRelease(declared)}; this system runs Kinetic ${targetRelease(running)}. Use the package built for this version.`;
}
