/**
 * Token of the currently authenticated relay connection.
 *
 * The service worker sets this on AUTH_OK and clears it when the connection is
 * lost. Tools read it from here instead of importing the relay module, which
 * would create an import cycle.
 */

let activeToken = '';

export function setActiveToken(token: string): void {
  activeToken = token;
}

export function getActiveToken(): string {
  return activeToken;
}
