import type { FastifyInstance } from 'fastify';

export interface AuthResult {
  /** Whether the relay may serve this token. */
  valid: boolean;
  /** Human-readable session name shown to the agent and in logs. */
  login?: string;
  /**
   * Opaque provider data attached to the session and handed back wherever the
   * relay reports sessions. The relay itself never interprets it.
   */
  meta?: Record<string, unknown>;
}

export interface SessionView {
  login: string;
  meta?: Record<string, unknown>;
  connectedAt: number;
}

export interface AuthRouteContext {
  /** Live sessions, for provider-owned admin endpoints. */
  sessions(): SessionView[];
}

/**
 * Pluggable authentication for the relay.
 *
 * The bundled provider reads a static `tokens.json`. Deployments that need their
 * own identity model (several agents, self-registration, admin API) point
 * `AUTH_PROVIDER` at a module exporting a provider, instead of forking the relay.
 */
export interface AuthProvider {
  /** Identifier used in startup logs. */
  name: string;
  /** Called once before the server starts listening. */
  load(): void | Promise<void>;
  /** Decide whether a WebSocket `/ws` handshake or an `/mcp` request is allowed. */
  validate(token: string): AuthResult;
  /** Optional extra HTTP routes, for example a private token registry API. */
  registerRoutes?(app: FastifyInstance, ctx: AuthRouteContext): void | Promise<void>;
}
