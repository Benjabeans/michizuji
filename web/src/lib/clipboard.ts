/**
 * Puts text on the clipboard. Call it straight from a press: the fallback only works then.
 *
 * The page is often served over plain http on a private network, where browsers give no
 * clipboard API. There the text goes through a hidden field and the old copy command, and the
 * focus is put back where it was. False when neither way works.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Refused (no permission, or the page lost the focus): try the old way.
  }
  const had = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.setAttribute('aria-hidden', 'true');
  field.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;';
  document.body.appendChild(field);
  field.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  field.remove();
  had?.focus({ preventScroll: true });
  return ok;
}
