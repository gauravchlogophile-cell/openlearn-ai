/** The Worker's bindings: secrets, the KV namespace, the rate limiters, the static files and the version id.
 *
 *  Since Astro 6 the Cloudflare adapter no longer hands these to a route as `locals.runtime.env` (reading that
 *  now throws); they come from the platform module. Every server file gets them from here, so there is one
 *  place to look the next time the platform moves them. The execution context, for waitUntil, is
 *  `locals.cfContext`.
 *
 *  Imported when asked for, not at the top of the file: pages are built in Node, which loads the middleware
 *  and has no `cloudflare:` modules. A static import here stops the whole build.
 */
export async function workerEnv(): Promise<any> {
  const { env } = await import('cloudflare:workers');
  return env;
}
