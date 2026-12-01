import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AuthProvider, AuthResult } from './types.js';

const DEFAULT_TOKENS_FILE = 'tokens.json';

interface TokenEntry {
  login: string;
  token: string;
}

const tokensMap = new Map<string, string>();

/**
 * Default provider: a static JSON array of `{ login, token }` pairs, read from
 * `AUTH_TOKENS_FILE`. An empty or missing file accepts any non-empty token so a
 * fresh local setup works; production deployments must populate it.
 */
export const staticTokensProvider: AuthProvider = {
  name: 'static-tokens',

  load(): void {
    const path = resolve(process.env.AUTH_TOKENS_FILE || DEFAULT_TOKENS_FILE);
    if (!existsSync(path)) {
      console.warn(`Tokens file not found: ${path}. Starting with empty token list.`);
      return;
    }
    try {
      const entries: TokenEntry[] = JSON.parse(readFileSync(path, 'utf-8'));
      if (!Array.isArray(entries)) {
        throw new Error('Tokens file must contain a JSON array');
      }
      tokensMap.clear();
      for (const entry of entries) {
        if (entry.token && entry.login) {
          tokensMap.set(entry.token, entry.login);
        }
      }
      console.log(`[auth:static-tokens] Loaded ${tokensMap.size} tokens from ${path}`);
    } catch (error) {
      console.error('[auth:static-tokens] Failed to load tokens:', error);
    }
  },

  validate(token: string): AuthResult {
    if (tokensMap.size === 0) {
      return token ? { valid: true, login: token.substring(0, 8) } : { valid: false };
    }
    const login = tokensMap.get(token);
    return login ? { valid: true, login } : { valid: false };
  },
};
