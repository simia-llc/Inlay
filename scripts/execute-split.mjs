// Execute split: cuts cold regions out of the composed Execute body into
// Private Functions so no single Function body is large enough to make the Epicor import compile slow.
//
// Execute keeps every hot operation and builds its shared helpers exactly as before. For a moved region it fills one
// context carrier (DataSet "InlayRequest", table "Context") with the request state and helper delegates the region
// uses, and calls the Private Function once (about 17 ms, measured). The Private Function binds those entries to the
// same names, so the region's statements run as written. Exceptions pass through unchanged (measured).
//
// Bindings (server/execute-split.json, checked against the C# data flow by a test):
//   value  read only, never reassigned anywhere in Execute: passed once.
//   live   read only here, but reassigned elsewhere in Execute (it may change during the call): read through a getter.
//   var    written by the region: read through a getter and written through a setter, so Execute sees each write at
//          once (its failure handling reads some of these).
// Only the moved region's text is rewritten (live/var names become __get_X() and __set_X(...)); Execute's own code
// and the server sources are unchanged.
export const SPLIT_CONTRACT = 'inlay/execute-split/1';
const MULTI = [
  '>>=', '<<=', '??=', '==', '!=', '<=', '>=', '=>', '&&', '||', '??', '?.', '::', '++', '--', '+=', '-=', '*=', '/=',
  '%=', '&=', '|=', '^=', '->'
];

// A small C# lexer: identifiers, numbers, strings (regular, verbatim, interpolated), chars, comments, operators.
export function lex(code) {
  const tokens = []; let i = 0;
  const push = (kind, start) => tokens.push({ kind, text: code.slice(start, i), start, end: i });
  const skipString = () => { // at the opening quote of a regular or verbatim string, with prefix already consumed
    const verbatim = code[i - 1] === '@' || (code[i - 1] === '$' && code[i - 2] === '@'), interpolated = /\$/.test(code.slice(Math.max(0, i - 2), i));
    i++;
    while (i < code.length) {
      const c = code[i];
      if (verbatim && c === '"' && code[i + 1] === '"') { i += 2; continue; }
      if (!verbatim && c === '\\') { i += 2; continue; }
      if (interpolated && c === '{') { if (code[i + 1] === '{') { i += 2; continue; } skipHole(); continue; }
      if (c === '"') { i++; return; }
      i++;
    }
    throw Error('Unterminated string in a moved region');
  };
  const skipHole = () => {
    let depth = 0;
    do {
      const c = code[i];
      if (c === '"' || (c === '@' && code[i + 1] === '"') || (c === '$' && /["@]/.test(code[i + 1]))) {
        while (code[i] !== '"') i++;
        skipString();
        continue;
      }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      i++;
    } while (depth > 0 && i < code.length);
  };
  while (i < code.length) {
    const c = code[i], start = i;
    if (/\s/.test(c)) { while (i < code.length && /\s/.test(code[i])) i++; push('ws', start); continue; }
    if (c === '/' && code[i + 1] === '/') { while (i < code.length && code[i] !== '\n') i++; push('comment', start); continue; }
    if (c === '/' && code[i + 1] === '*') {
      i = code.indexOf('*/', i + 2);
      if (i < 0) throw Error('Unterminated comment in a moved region');
      i += 2;
      push('comment', start);
      continue;
    }
    if (c === '"'
      || ((c === '@' || c === '$')
        && (code[i + 1] === '"' || ((code[i + 1] === '@' || code[i + 1] === '$') && code[i + 2] === '"')))) {
      while (code[i] !== '"') i++;
      skipString();
      push('str', start);
      continue;
    }
    if (c === "'") { i++; while (code[i] !== "'") { if (code[i] === '\\') i++; i++; } i++; push('str', start); continue; }
    if (/[A-Za-z_@]/.test(c)) { i++; while (i < code.length && /[A-Za-z0-9_]/.test(code[i])) i++; push('id', start); continue; }
    if (/[0-9]/.test(c)) { while (i < code.length && /[0-9A-Za-z_.]/.test(code[i])) i++; push('num', start); continue; }
    const op = MULTI.find(m => code.startsWith(m, i)); i += op ? op.length : 1; push('punct', start);
  }
  return tokens;
}

// Rewrites a region so live/var bindings go through accessors. Throws on forms it does not support.
export function rewriteRegion(region, bindings) {
  const live = new Map(bindings.filter(b => b.mode === 'live' || b.mode === 'var').map(b => [b.name, b]));
  if (!live.size) return region;
  const tokens = lex(region), sig = tokens.map((t, n) => n).filter(n => tokens[n].kind !== 'ws' && tokens[n].kind !== 'comment');
  const pos = new Map(sig.map((n, k) => [n, k]));
  const prevSig = n => { const k = pos.get(n); return k > 0 ? tokens[sig[k - 1]] : null; };
  const nextSigIndex = n => { const k = pos.get(n); return k + 1 < sig.length ? sig[k + 1] : -1; };
  // The end (exclusive token index) of the expression after an assignment operator: the first ; ) ] } at depth 0.
  // A comma at depth 0 is refused: it is either a generic argument list (F<A,B>()) or a second expression, and the
  // two cannot be told apart without parsing.
  const expressionEnd = (from, name) => {
    let depth = 0;
    for (let n = from; n < tokens.length; n++) {
      const t = tokens[n];
      if (t.kind !== 'punct') continue;
      if ('([{'.includes(t.text)) depth++;
      else if (')]}'.includes(t.text)) {
        if (depth === 0) return n;
        depth--;
      } else if (t.text === ';' && depth === 0) return n;
      else if (t.text === ',' && depth === 0)
        throw Error(`The assignment to ${name} in a moved region has a top-level comma (generic arguments or a list); assign through a local first`);
    }
    throw Error('Assignment without an end in a moved region');
  };
  // Only a statement-level assignment can become a setter call (the setter returns nothing).
  const STATEMENT_START = new Set([';', '{', '}', ')', 'else', 'do', '=>']);
  // An interpolated string keeps its holes inside one token: refuse a bound name there rather than leave it unbound.
  const holeNames = text => {
    const names = [];
    let i = text.indexOf('"') + 1;
    while (i < text.length) {
      if (text[i] === '{' && text[i + 1] === '{') {
        i += 2;
        continue;
      }
      if (text[i] !== '{') {
        i++;
        continue;
      }
      let depth = 0, start = i;
      do {
        if (text[i] === '{') depth++;
        else if (text[i] === '}') depth--;
        i++;
      } while (depth > 0 && i < text.length);
      for (const h of lex(text.slice(start + 1, i - 1))) if (h.kind === 'id') names.push(h.text);
    }
    return names;
  };
  const render = (from, to) => {
    let out = '';
    for (let n = from; n < to;) {
      const t = tokens[n];
      const binding = t.kind === 'id' ? live.get(t.text) : null;
      const before = prevSig(n);
      if (t.kind === 'str' && /^(\$@?|@\$)"/.test(t.text)) {
        const hit = holeNames(t.text).find(h => live.has(h));
        if (hit) throw Error(`Interpolated string uses ${hit} in a moved region; read it into a local first`);
      }
      if (!binding || (before && (before.text === '.' || before.text === '?.' || before.text === '::'))) { out += t.text; n++; continue; }
      if (before && before.text === '(' && pos.get(n) > 1 && tokens[sig[pos.get(n) - 2]].text === 'nameof')
        throw Error(`nameof(${t.text}) in a moved region is not supported`);
      const after = nextSigIndex(n), op = after >= 0 ? tokens[after] : null;
      // name: after ( , or a statement boundary is a named argument or label; after ? it is the middle of a ternary.
      if (op && op.text === ':' && (!before || ['(', ',', ';', '{', '}'].includes(before.text)))
        throw Error(`Named argument or label ${t.text} in a moved region is not supported`);
      if (op && (op.text === '++' || op.text === '--') || before && (before.text === '++' || before.text === '--'))
        throw Error(`Increment of ${t.text} in a moved region is not supported`);
      if (op && op.kind === 'punct' && (op.text === '=' || /^[-+*/%&|^]=$|^\?\?=$|^<<=$|^>>=$/.test(op.text))) {
        if (binding.mode !== 'var') throw Error(`${t.text} is written by a moved region but bound as ${binding.mode}`);
        if (before && !STATEMENT_START.has(before.text))
          throw Error(`The assignment to ${t.text} in a moved region is used as a value (after '${before.text}'); make it a statement of its own`);
        const end = expressionEnd(after + 1, t.text), value = render(after + 1, end).trim();
        out += op.text === '=' ? `__set_${t.text}(${value})` : `__set_${t.text}(__get_${t.text}()${op.text.slice(0, -1)}(${value}))`;
        n = end; continue;
      }
      out += `__get_${t.text}()`; n++;
    } return out; };
  return render(0, tokens.length);
}

const lineAt = (code, marker, what) => {
  const parts = code.split(marker);
  if (parts.length !== 2) throw Error(`${what} must appear exactly once in the composed Execute body (found ${parts.length - 1})`);
  return parts[0].length;
};

// The full statement that declares a helper at the top level of Execute's try block (4-space indent), from its line
// start to its closing semicolon. Refuses a name that is not declared exactly once that way.
export function helperStatement(code, name) {
  const pattern = new RegExp(`\\n {4}(?!return\\b)[A-Za-z_][\\w.<>,\\[\\] ]*?\\s${name}\\s*=(?![=>])`, 'g');
  const found = [...code.matchAll(pattern)];
  if (found.length !== 1) throw Error(`Helper ${name} must be declared exactly once at the top of Execute (found ${found.length})`);
  const start = found[0].index + 1;
  const tokens = lex(code.slice(start));
  let depth = 0;
  for (const t of tokens) {
    if (t.kind !== 'punct') continue;
    if ('([{'.includes(t.text)) depth++;
    else if (')]}'.includes(t.text)) depth--;
    else if (t.text === ';' && depth === 0) return { start, end: start + t.end, text: code.slice(start, start + t.end) };
  }
  throw Error(`Helper ${name} has no end`);
}

// Where Execute's dispatcher begins: the carrier builders are declared just before it, after every helper they bind.
export const DISPATCH_START = '    if (operation == "response.inspect" || operation == "response.close") {';

// Splits the composed Execute code.
// config.functions: [{ function, prologue?, moveHelpers: [names], bindings: [{name,type,mode}], regions: [{start,end}] }]
// A region is the text between its start line and its end line (the branch body). moveHelpers are cold-only helper
// declarations cut out of Execute and placed, in source order, at the top of the Function that needs them.
// prologues: { name: code } supplies code placed at the top of a moved Function (for example the licence store).
export function splitExecute(code, config, prologues = {}) {
  const functions = [], removed = new Map();
  // Cut every region first (bodies), then the moved helpers, so offsets stay simple.
  const bodies = new Map();
  for (const fn of config.functions) {
    if (!/^Execute[A-Z][A-Za-z]+$/.test(fn.function)) throw Error(`Invalid split Function name ${fn.function}`);
    bodies.set(fn.function, fn.regions.map((region, index) => {
      const a = lineAt(code, region.start, `Split start ${index} of ${fn.function}`) + region.start.length;
      const b = lineAt(code, region.end, `Split end ${index} of ${fn.function}`);
      if (b <= a) throw Error(`Split markers ${index} of ${fn.function} are out of order`);
      const body = code.slice(a, b);
      code = code.slice(0, a) + `        __splitCall_${fn.function}(${index});\n` + code.slice(b);
      return body;
    }));
  }
  for (const fn of config.functions) for (const name of fn.moveHelpers ?? []) {
    if (removed.has(name)) continue;
    const statement = helperStatement(code, name);
    removed.set(name, { text: statement.text, order: statement.start });
    code = code.slice(0, statement.start) + code.slice(statement.end);
  }
  // Keep each moved Function's helpers in the order they had in Execute (a lambda may only name earlier locals).
  const order = new Map([...removed.entries()].map(([name, h]) => [name, h.order]));
  let builders = '';
  for (const fn of config.functions) {
    const columns = [`"contract"`], values = [JSON.stringify(SPLIT_CONTRACT + ':' + fn.function)], binds = [], probes = [];
    for (const { name, type, mode } of fn.bindings) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || !['value', 'live', 'var', 'function'].includes(mode))
        throw Error(`Invalid binding ${name} (${mode}) in ${fn.function}`);
      if (removed.has(name)) throw Error(`${fn.function} binds ${name}, which moved out of Execute`);
      // A local function of Execute (it may update Execute's own state) passes as a typed delegate to the same method.
      const bind = (local, column, cast, read) => {
        columns.push(JSON.stringify(column));
        binds.push(`var ${local}=(${cast})${read(`__splitRow[${JSON.stringify(column)}]`)};`);
        probes.push(`__splitProbe=(${cast})${read(`__splitRow[${JSON.stringify(column)}]`)};`);
      };
      if (mode === 'function') { values.push(`new ${type}(${name})`); bind(name, name, type, x => x); continue; }
      if (mode === 'value') { values.push(name); bind(name, name, type, x => `__splitValue(${x})`); continue; }
      values.push(`(Func<${type}>)(()=>${name})`); bind(`__get_${name}`, 'get ' + name, `Func<${type}>`, x => x);
      if (mode === 'var') { values.push(`(Action<${type}>)(__splitSet=>${name}=__splitSet)`); bind(`__set_${name}`, 'set ' + name, `Action<${type}>`, x => x); }
    }
    builders += `    // ${fn.function} holds cold operations moved out of Execute. One call, one carrier.
    Action<int> __splitCall_${fn.function}=__splitRegion=>{
        var __split=new System.Data.DataSet("InlayRequest");var __splitTable=__split.Tables.Add("Context");
        foreach(var __splitColumn in new[]{${columns.join(',')}})__splitTable.Columns.Add(__splitColumn,typeof(object));
        __splitTable.Rows.Add(new object[]{${values.join(',')}});
        this.ThisLib.${fn.function}(__split,__splitRegion);
    };
`;
    const helpers = [...(fn.moveHelpers ?? [])].sort((x, y) => order.get(x) - order.get(y))
      .map(name => rewriteRegion(removed.get(name).text, fn.bindings))
      .join('\n');
    const prologue = fn.prologue ? (prologues[fn.prologue] ?? (() => { throw Error(`Unknown split prologue ${fn.prologue}`); })()) + '\n' : '';
    const dispatch = bodies.get(fn.function)
      .map((body, index) => `${index ? 'else ' : ''}if(iRegion==${index}){\n${rewriteRegion(body, fn.bindings)}}\n`)
      .join('') + 'else throw new Ice.BLException("Inlay could not complete an internal call. Reinstall Inlay.");';
    const callee = `oDone=false;
// Moved from Execute (contract ${SPLIT_CONTRACT}). Every name below is bound from Execute's carrier.
if(iRequestContext==null||iRequestContext.Tables["Context"]==null||iRequestContext.Tables["Context"].Rows.Count!=1||!iRequestContext.Tables["Context"].Columns.Contains("contract")||!Object.Equals(iRequestContext.Tables["Context"].Rows[0]["contract"],${JSON.stringify(SPLIT_CONTRACT + ':' + fn.function)}))throw new Ice.BLException("Inlay could not complete an internal call. Reinstall Inlay.");
var __splitRow=iRequestContext.Tables["Context"].Rows[0];
Func<object,object> __splitValue=__splitStored=>__splitStored is DBNull?null:__splitStored;
// Every entry is checked before any is bound, so a carrier that does not match this Function fails with one known error.
try{
foreach(var __splitColumn in new[]{${columns.join(',')}})if(!iRequestContext.Tables["Context"].Columns.Contains(__splitColumn))throw new InvalidCastException(__splitColumn);
object __splitProbe;
${probes.join('\n')}
}catch(Exception __splitError) when (!(__splitError is Ice.BLException)){throw new Ice.BLException("Inlay could not complete an internal call. Reinstall Inlay.");}
${binds.join('\n')}
${prologue}${helpers}
${dispatch}
oDone=true;
`;
    functions.push({ id: fn.function, code: callee, regions: bodies.get(fn.function) });
  }
  const at = lineAt(code, DISPATCH_START, 'The dispatcher start');
  code = code.slice(0, at) + builders + code.slice(at);
  return { code, functions };
}
