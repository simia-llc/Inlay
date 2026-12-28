// :root in an app's packaged styles means the app's own document, which in Inlay's mount is the stand-in <html>
// element marked data-inlay-document inside the shadow root. This rewrites :root in every rule (nested rules included)
// to that selector, so theme custom properties declared on :root apply to the app. The native editor controller and
// the test host both use it, so an app's styles scope the same way in either.
export function scopeStyleRules(rules) {
  for (const rule of rules) {
    if (typeof rule.selectorText === 'string') {
      let output = '', quote;
      const source = rule.selectorText;
      for (let index = 0; index < source.length; index++) {
        const character = source[index];
        if (character === '\\') { output += character + (source[++index] ?? ''); continue; }
        if (quote) { output += character; if (character === quote) quote = undefined; continue; }
        if (character === '"' || character === "'") { quote = character; output += character; continue; }
        if (source.slice(index, index + 5) === ':root' && !/[\w-]/.test(source[index + 5] ?? '')) { output += '[data-inlay-document]'; index += 4; }
        else output += character;
      }
      rule.selectorText = output;
    }
    if (rule.cssRules) scopeStyleRules(rule.cssRules);
  }
}
