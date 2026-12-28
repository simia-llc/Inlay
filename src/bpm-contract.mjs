const key = /^[A-Za-z][A-Za-z0-9_-]*$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// BpDirective row values from the native editor's visibility selector.
// These differ from DirectiveVisibilityScope method-filter flags (1/2/4).
export const bpmVisibilityScopes = Object.freeze({company:0, tenant:1, global:2});
export const bpmPhaseTypes = Object.freeze({BO:Object.freeze({pre:1,base:2,post:3}),DB:Object.freeze({'in-transaction':0,standard:1})});
export function validateBpmSourceRow(declaration, row) {
  validateBpmDeclarations([declaration]);
  if (!object(row)
    || String(row.DirectiveID).toLowerCase() !== declaration.directiveId.toLowerCase()
    || row.Source !== declaration.source
    || row.BpMethodCode !== declaration.method)
    throw Error('BPM source directive identity differs from its declaration');
  if (row.VisibilityScope !== bpmVisibilityScopes[declaration.scope]) throw Error('BPM source scope differs from its declaration');
  if (row.DirectiveType !== bpmPhaseTypes[declaration.source][declaration.phase]) throw Error('BPM source phase differs from its declaration');
  if (row.Order !== declaration.order || row.IsEnabled !== declaration.enabled) throw Error('BPM source order or enabled state differs from its declaration');
  if (row.IsProtected === true || typeof row.Body !== 'string' || !row.Body.trim()) throw Error('BPM source must contain an inspectable directive body');
  return structuredClone(row);
}
// Scope and enabled state are mandatory: importing a directive must never
// silently broaden its audience or make an enabled decision for the author.
export function validateBpmDeclarations(value = []) {
  if (!Array.isArray(value)) throw Error('BPM declarations must be an array');
  const ids = new Set();
  for (const directive of value) {
    if (!object(directive) || !key.test(directive.id ?? '') || ids.has(directive.id.toLowerCase())) throw Error('Invalid or duplicate BPM identity');
    ids.add(directive.id.toLowerCase());
    if (!['BO', 'DB'].includes(directive.source)) throw Error('General BPM source must be BO or DB; query directives belong to their query package');
    if (typeof directive.method !== 'string' || !/^(Ice|Erp)\.[A-Za-z][A-Za-z0-9_.]*$/.test(directive.method))
      throw Error('BPM requires an exact native method or table identity');
    const phases = directive.source === 'BO' ? ['pre', 'base', 'post'] : ['in-transaction', 'standard'];
    if (!phases.includes(directive.phase)) throw Error('BPM phase does not match its source');
    if (!['company', 'tenant', 'global'].includes(directive.scope)) throw Error('BPM scope must be explicit');
    if (typeof directive.enabled !== 'boolean') throw Error('BPM enabled state must be explicit');
    if (!Number.isInteger(directive.order) || directive.order < 0 || directive.order > 2147483647) throw Error('BPM execution order must be explicit');
    if (typeof directive.path !== 'string' || !/^bpm\/[A-Za-z0-9][A-Za-z0-9._-]*\.bpm$/.test(directive.path)) throw Error('Invalid BPM package path');
    if (typeof directive.directiveId !== 'string'
      || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(directive.directiveId)
      || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(directive.directiveId))
      throw Error('BPM requires its exact source directive ID');
  }
  return structuredClone(value);
}
