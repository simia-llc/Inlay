// Content is source text, not a String.replace replacement program. A callback
// preserves JavaScript/C# dollar sequences such as $&, $`, $' and $$ verbatim.
export const injectTemplateContent = (template, marker, content) => template.replace(marker, () => content);
