/** The one thing Lrnon takes from the platform module (see lib/worker-env.ts). Declared here so the type
 *  check does not need Cloudflare's full type package. Bindings are untyped on purpose, as they were when
 *  they arrived on `locals`. */
declare module 'cloudflare:workers' {
  export const env: unknown;
}
