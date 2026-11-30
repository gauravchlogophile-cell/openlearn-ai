/** Where to send someone after they sign in, from the `?next=` in the address.
 *
 *  Only a page on this site is honoured. An "open redirect" on a sign-in page is how a
 *  phishing message borrows a real domain: the link starts with lrnon.org and ends
 *  somewhere else.
 *
 *  The first version checked that the value started with one slash and not two. That is
 *  not enough: browsers read a backslash as a slash, and silently drop tabs and line
 *  breaks, so `/\evil.example` and `/<tab>/evil.example` both went to another site
 *  (found by the security test of 30 November 2026). So the value is now refused if it
 *  holds any of those characters, and what is left is resolved by the browser's own URL
 *  rules and must still be on this origin.
 *
 *  @param {string|null} raw the value of ?next=
 *  @param {string} origin this site's origin, e.g. location.origin
 *  @param {string} [fallback] */
export function safeReturnPath(raw, origin, fallback = '/account') {
  if (!raw || raw[0] !== '/' || /[\\\u0000-\u001f\u007f]/.test(raw)) return fallback;
  let url;
  try { url = new URL(raw, origin); } catch { return fallback; }
  // "//host" as a path would be read as another site when handed back to location.replace.
  if (url.origin !== origin || url.pathname.startsWith('//')) return fallback;
  return url.pathname + url.search + url.hash;
}
