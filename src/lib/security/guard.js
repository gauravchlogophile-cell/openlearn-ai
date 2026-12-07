/** Request inspection: the cheap checks that run before anything else touches a request.
 *
 *  Nothing here talks to a network or a database, so it is fast, testable and cannot be the
 *  thing that fails. It looks only at the shape of a request (method, path, query, a few
 *  headers, declared body size), never at a person. It returns a verdict; the middleware
 *  decides what to do with it (refuse, count a strike, record an event).
 *
 *  What this is not: a web application firewall. Cloudflare's WAF at the edge is the broad
 *  net (see docs/security/owner-checklist.md). This is the part that knows Lrnon's own routes,
 *  which an edge rule cannot: that /api/hit takes a kilobyte, that /api/sky is same-origin only.
 */
import { ALLOWED_METHODS, MAX_URL_LENGTH, BODY_LIMITS, policyNameFor, canonicalPath } from './policy.js';

/** Paths nobody legitimate asks Lrnon for. A request for one is a scanner looking for something
 *  a different site has. Matched on the lower-cased, decoded path. */
const PROBE_PATHS = [
  /* Routes the framework adds that no Lrnon page uses: an image-resizing service and server islands. Both have
     had security advisories (30 November 2026). Unused doors are shut. */
  /^\/(_image|_server-islands|_actions)(\/|$)/,
  /^\/\.(env|git|svn|hg|aws|ssh|htaccess|htpasswd|ds_store|npmrc|docker)/, /^\/wp-(admin|login|content|includes|json)/, /^\/xmlrpc\.php/, /^\/phpmyadmin/, /^\/pma\//,
  /^\/cgi-bin\//, /^\/server-status/, /^\/actuator/, /^\/boaform/, /^\/vendor\/phpunit/, /^\/(config|backup|dump|db|database)\.(php|sql|json|zip|bak|tar)/,
  /\.(php|asp|aspx|jsp|cgi)$/, /^\/(etc|proc|var|usr|bin)\//, /^\/(solr|jenkins|manager\/html|console|admin\.php|administrator)/,
];

/** Strings that appear in injection attempts and in almost nothing else. Applied to the decoded
 *  path and query (and the User-Agent), never to a request body: bodies are validated by the
 *  route that owns them, against its own shape. */
const INJECTION = [
  { rule: 'sql', re: /(\bunion\b[\s\S]{0,20}\bselect\b|\bselect\b[\s\S]{0,30}\bfrom\b[\s\S]{0,30}\b(information_schema|pg_catalog|users)\b|'\s*or\s*'?1'?\s*=\s*'?1|;\s*drop\s+table|\bsleep\s*\(\s*\d|\bbenchmark\s*\(|\bpg_sleep\b|--\s*$)/i },
  { rule: 'xss', re: /(<\s*script|<\s*img[^>]+onerror|javascript\s*:|\bon(error|load|click|mouseover)\s*=|<\s*svg[^>]+onload|<\s*iframe)/i },
  { rule: 'template', re: /(\$\{\s*jndi\s*:|\{\{[\s\S]{0,20}\}\}|<%[\s\S]{0,20}%>|\$\{[^}]{1,40}\})/i },
  { rule: 'command', re: /(;\s*(cat|ls|id|wget|curl|nc|bash|sh)\s|\|\s*(nc|bash|sh)\b|`[^`]{1,40}`|\$\([^)]{1,40}\))/i },
  { rule: 'traversal', re: /(\.\.[\\/]|%2e%2e|%252e|\.\.%2f|\\\.\.|%00|\x00)/i },
];

/** User-Agents of tools whose purpose is to attack. Legitimate security researchers can use
 *  other tools; blocking these costs a legitimate visitor nothing. */
const ATTACK_TOOLS = /(sqlmap|nikto|nmap|masscan|zgrab|dirbuster|gobuster|wfuzz|ffuf|hydra|acunetix|nessus|openvas|havij|nuclei|wpscan|metasploit|python-requests\/[01]\.|go-http-client\/1\.1 \(zgrab|libwww-perl|\bgrabber\b|jaeles)/i;

const decode = (s) => { try { return decodeURIComponent(String(s)); } catch { return String(s); } };

/** @typedef {{action:'allow'|'block', status?:number, class?:string, rule?:string, severity?:'low'|'medium'|'high', strike?:boolean, detail?:Record<string,string>}} Verdict */

/** `route` is the route the router matched, when the caller knows it; otherwise the canonical form of the path
 *  decides which route this is.
 *  @param {{method:string, pathname:string, search?:string, route?:string, headers:{get:(k:string)=>string|null}, url?:string}} req
 *  @returns {Verdict} */
export function inspect(req) {
  const method = String(req.method).toUpperCase();
  const pathname = String(req.pathname ?? '/');
  const search = String(req.search ?? '');
  const h = (k) => req.headers.get(k) ?? '';
  const route = req.route?.startsWith('/api/') ? req.route : canonicalPath(pathname);
  const policy = policyNameFor(route);
  const isApi = route.startsWith('/api/');

  if (!ALLOWED_METHODS.includes(method)) return { action: 'block', status: 405, class: 'probe', rule: 'method', severity: 'low', strike: true };

  if ((pathname + search).length > MAX_URL_LENGTH) return { action: 'block', status: 414, class: 'oversize', rule: 'url_length', severity: 'low', strike: true };

  const decoded = canonicalPath(pathname);   // a doubled slash or an encoded letter must not hide a probe
  for (const re of PROBE_PATHS) if (re.test(decoded)) return { action: 'block', status: 404, class: 'probe', rule: 'probe_path', severity: 'low', strike: true };

  const haystack = decode(decode(pathname + search)) + ' ' + h('user-agent');
  for (const { rule, re } of INJECTION) {
    if (re.test(haystack) || re.test(pathname + search)) return { action: 'block', status: 400, class: 'injection', rule, severity: 'high', strike: true };
  }

  const ua = h('user-agent');
  if (ATTACK_TOOLS.test(ua)) return { action: 'block', status: 403, class: 'tool', rule: 'attack_tool', severity: 'high', strike: true };
  if (isApi && !ua) return { action: 'block', status: 403, class: 'tool', rule: 'no_user_agent', severity: 'low', strike: true };

  if (isApi && (method === 'POST')) {
    const declared = Number(h('content-length'));
    const cap = BODY_LIMITS[policy] ?? BODY_LIMITS.default;
    if (Number.isFinite(declared) && declared > cap) return { action: 'block', status: 413, class: 'oversize', rule: 'body_size', severity: 'low', strike: true };
    // Same-origin only. The one exception is CSP reports, which a browser sends without the page's origin.
    if (policy !== 'csp') {
      const origin = h('origin');
      const host = h('host');
      let ok = false;
      try { ok = Boolean(origin) && new URL(origin).host === host; } catch { ok = false; }
      if (!ok) {
        let claimed = origin ? 'unreadable' : 'none';
        try { if (origin) claimed = new URL(origin).host; } catch { /* keeps "unreadable" */ }
        return { action: 'block', status: 403, class: 'bad_origin', rule: 'origin', severity: 'medium', strike: true, detail: { origin: claimed, agent: agentFamily(ua) } };
      }
    }
  }
  return { action: 'allow' };
}

/** A coarse description of who is asking, kept with a refused request so patterns can be told apart. It is a family
 *  name, never the User-Agent text itself. */
export function agentFamily(ua = '') {
  if (!ua) return 'none';
  if (/googlebot|google-inspectiontool|adsbot-google|googleother/i.test(ua)) return 'googlebot';
  if (/bingbot|bingpreview/i.test(ua)) return 'bingbot';
  if (/headlesschrome|phantomjs|puppeteer|playwright|selenium/i.test(ua)) return 'headless';
  if (/bot|crawl|spider|slurp|facebookexternalhit|preview|scan|monitor|fetch/i.test(ua)) return 'bot';
  if (/^(curl|wget|python|go-http|java|node|axios|okhttp|libwww)/i.test(ua)) return 'script';
  return 'browser';
}

/** Exposed so tests can check the lists without reaching into the module. */
export const GUARD_RULES = Object.freeze({ probes: PROBE_PATHS.length, injection: INJECTION.map((i) => i.rule), tools: true });
