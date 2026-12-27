// Copies a part of the page with its headings and tables, so that a document or a letter keeps them. True when it worked;
// otherwise the part stays selected, and the person can press the keys.
const asPart = (type, content) => ({ [type]: new Blob([content], { type }) });

export async function copyPart(node, text) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ ...asPart('text/html', node.outerHTML), ...asPart('text/plain', text) })]);
    return true;
  } catch {
    // Refused, as on an address without https. Copying what is selected still works there.
    getSelection().selectAllChildren(node);
    if (!document.execCommand('copy')) return false;
    getSelection().removeAllRanges();
    return true;
  }
}
