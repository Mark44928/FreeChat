export async function resolve(specifier, context, next) {
  if (specifier.startsWith("https://")) {
    return { url: "data:text/javascript,export default function MarkdownIt(){ const md={ render:(s)=>String(s), utils:{escapeHtml:(s)=>String(s)}, core:{ruler:{push(){}}}, renderer:{rules:{}} }; return md; }", shortCircuit: true };
  }
  return next(specifier, context);
}
