/** Is this request body bigger than the route allows?
 *
 *  The declared Content-Length cannot be trusted to answer that: a request sent in
 *  pieces ("chunked") declares no length at all, and until the first security test of
 *  30 November 2026 such a request walked straight past the size limit. So the body is
 *  actually read, from a copy, and reading stops as soon as it passes the cap: an
 *  enormous body costs at most the cap plus one piece. The original is left unread
 *  for the route.
 *  @param {Request} request @param {number} cap bytes @returns {Promise<boolean>} */
export async function bodyExceeds(request, cap) {
  if (!request.body) return false;
  const reader = request.clone().body.getReader();
  let seen = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return false;
    seen += value.byteLength;
    if (seen > cap) { reader.cancel().catch(() => {}); return true; }
  }
}
