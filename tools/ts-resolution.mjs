/**
 * Resolution hooks for running `tools/*.ts` directly in Node (`node --experimental-strip-types`).
 *
 * Node strips the types but does not resolve extensionless imports, and `src/sim/*` imports its own modules that way
 * (`./car`, `../config`) because that is what Vite and the browser use. These hooks add the `.ts` back for relative
 * specifiers, so a tool can drive the real sim instead of a reimplementation of it.
 */
export async function resolve(specifier, context, nextResolve) {
  if (!specifier.startsWith('.')) return nextResolve(specifier, context);
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    for (const suffix of ['.ts', '.mjs', '/index.ts']) {
      try {
        return await nextResolve(new URL(specifier + suffix, context.parentURL).href, context);
      } catch {
        // not this suffix; keep looking
      }
    }
    throw error;
  }
}
