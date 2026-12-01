import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { staticTokensProvider } from './static-tokens.js';
import type { AuthProvider } from './types.js';

export type { AuthProvider, AuthResult } from './types.js';

function isAuthProvider(value: unknown): value is AuthProvider {
  const candidate = value as Partial<AuthProvider> | null;
  return (
    !!candidate &&
    typeof candidate.name === 'string' &&
    typeof candidate.load === 'function' &&
    typeof candidate.validate === 'function'
  );
}

/**
 * Resolve the provider named by `AUTH_PROVIDER`, or the static token file.
 *
 * The external module must export a provider as default or as `provider`; it is
 * imported after the relay starts, so a broken module fails fast with a clear
 * message instead of serving an unauthenticated relay.
 */
export async function createAuthProvider(): Promise<AuthProvider> {
  const modulePath = process.env.AUTH_PROVIDER;
  if (!modulePath) return staticTokensProvider;

  const url = pathToFileURL(resolve(modulePath)).href;
  let loaded: unknown;
  try {
    loaded = await import(url);
  } catch (error) {
    throw new Error(`Cannot import AUTH_PROVIDER module at ${modulePath}: ${String(error)}`);
  }

  const mod = loaded as { default?: unknown; provider?: unknown };
  const provider = mod.default ?? mod.provider;
  if (!isAuthProvider(provider)) {
    throw new Error(
      `AUTH_PROVIDER module ${modulePath} must export { name, load, validate } as default or as "provider"`,
    );
  }

  return provider;
}
