export * from 'monaco-editor/editor/editor.api.js';
import { languages } from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/features/register.all.js';
// register.all includes viewport/range tokens; document token providers also
// need this contribution (the advanced consumer contract uses both).
import 'monaco-editor/editor/contrib/semanticTokens/browser/documentSemanticTokens.js';
// Syntax colouring for common formats, so every app gets it. These are
// Monaco's own Monarch grammars, loaded per language on first use; they need
// no worker. Apps still
// own language services (completion, diagnostics) and may register their own.
import 'monaco-editor/languages/definitions/register.all.js';
// JSON's grammar lives with its language service, which needs a JSON worker
// this provider doesn't start; its main-thread tokenizer is used on its own.
import { createTokenizationSupport } from 'monaco-editor/languages/features/json/tokenization.js';
languages.register({ id: 'json', extensions: ['.json', '.bowerrc', '.jshintrc', '.jscsrc', '.eslintrc', '.babelrc', '.har'], aliases: ['JSON', 'json'], mimetypes: ['application/json'] });
languages.setTokensProvider('json', createTokenizationSupport(true));
languages.setLanguageConfiguration('json', {
  wordPattern: /(-?\d*\.\d\w*)|([^[{\]}:",\s]+)/g,
  comments: { lineComment: '//', blockComment: ['/*', '*/'] },
  brackets: [['{', '}'], ['[', ']']],
  autoClosingPairs: [{ open: '{', close: '}', notIn: ['string'] }, { open: '[', close: ']', notIn: ['string'] }, { open: '"', close: '"', notIn: ['string'] }]
});
