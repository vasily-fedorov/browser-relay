import Fastify from 'fastify';
import cors from '@fastify/cors';
import { WebSocketServer } from 'ws';
import { createWsServer } from './ws-server.js';
import { getAllSessions, getSession, getSessionCount } from './sessions.js';
import { createAuthProvider } from './auth/index.js';
import type { AuthProvider } from './auth/types.js';
import { createMcpServer } from './mcp-manager.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

const PORT = parseInt(process.env.RELAY_PORT || '8080', 10);
const HOST = process.env.RELAY_HOST || '0.0.0.0';

async function main() {
  const auth: AuthProvider = await createAuthProvider();
  await auth.load();
  console.log(`Auth provider: ${auth.name}`);

  const fastify = Fastify({ logger: false });

  await fastify.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      return cb(null, true);
    },
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    credentials: true,
  });

  fastify.get('/health', async () => ({
    status: 'ok',
    sessions: getSessionCount(),
    uptime: process.uptime(),
  }));

  function resetMcpTransport(session: NonNullable<ReturnType<typeof getSession>>): void {
    if (session.mcpTransport) {
      try {
        session.mcpTransport.close().catch(() => {});
      } catch {}
    }
    if (session.mcpServer) {
      try {
        session.mcpServer.close().catch(() => {});
      } catch {}
    }

    const mcpTransport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    mcpTransport.onclose = () => {
      if (session.mcpTransport === mcpTransport) {
        session.mcpTransport = null;
        session.mcpServer = null;
      }
      console.log(`MCP transport closed for ${session.login}, will recreate on next request`);
    };

    const mcpServer = createMcpServer(session);
    session.mcpServer = mcpServer;
    session.mcpTransport = mcpTransport;

    mcpServer.connect(mcpTransport).catch((err) => {
      console.error(`MCP connect error for ${session.login}:`, err);
    });

    console.log(`MCP transport (re)created for ${session.login}`);
  }

  // No fallback to "first connected browser": an unknown token must never drive
  // somebody else's Chrome. Registered-but-offline token is a 503 instead.
  function mcpSession(
    token: string,
    reply: { code: (c: number) => { send: (b: unknown) => void } },
    notConnected: string,
  ): NonNullable<ReturnType<typeof getSession>> | undefined {
    if (!auth.validate(token).valid) {
      reply.code(401).send({ error: 'Invalid or unknown token' });
      return undefined;
    }
    const session = getSession(token);
    if (!session) {
      reply.code(503).send({ error: notConnected });
      return undefined;
    }
    return session;
  }

  fastify.post('/mcp', async (request, reply) => {
    const authHeader = request.headers['authorization'];
    let token = '';
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7);
    }
    const session = mcpSession(token, reply, 'No browser extension connected for this token.');
    if (!session) {
      return;
    }

    resetMcpTransport(session);

    try {
      await session.mcpTransport!.handleRequest(request.raw, reply.raw, request.body);
      session.mcpTransport = null;
      session.mcpServer = null;
    } catch (error) {
      if (!reply.sent) {
        reply.code(500).send({ error: 'MCP request processing error' });
      }
    }
  });

  fastify.get('/mcp', async (request, reply) => {
    const authHeader = request.headers['authorization'];
    let token = '';
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7);
    }
    const session = mcpSession(token, reply, 'No browser extension connected for this token');
    if (!session) {
      return;
    }

    if (!session.mcpTransport) {
      resetMcpTransport(session);
    }

    try {
      await session.mcpTransport!.handleRequest(request.raw, reply.raw);
      if (!reply.sent) {
        reply.hijack();
      }
    } catch (error) {
      if (!reply.sent) {
        reply.code(500).send({ error: 'MCP SSE error' });
      }
    }
  });

  fastify.delete('/mcp', async (request, reply) => {
    const authHeader = request.headers['authorization'];
    let token = '';
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7);
    }
    const session = mcpSession(token, reply, 'No browser extension connected for this token');
    if (!session) {
      return;
    }

    if (session.mcpTransport) {
      try {
        await session.mcpTransport.handleRequest(request.raw, reply.raw);
        session.mcpTransport = null;
        session.mcpServer = null;
        if (!reply.sent) {
          reply.code(204).send();
        }
      } catch (error) {
        if (!reply.sent) {
          reply.code(500).send({ error: 'MCP session deletion error' });
        }
      }
    } else {
      reply.code(204).send();
    }
  });

  if (auth.registerRoutes) {
    await auth.registerRoutes(fastify, {
      sessions: () =>
        getAllSessions().map((s) => ({ login: s.login, meta: s.meta, connectedAt: s.connectedAt })),
    });
  }

  await fastify.listen({ port: PORT, host: HOST });

  const wss = createWsServer(fastify.server, auth);

  console.log(`Relay server running on http://${HOST}:${PORT}`);
  console.log(`  WebSocket: ws://${HOST}:${PORT}/ws`);
  console.log(`  MCP endpoint: http://${HOST}:${PORT}/mcp`);
  console.log(`  Health: http://${HOST}:${PORT}/health`);

  const shutdown = () => {
    console.log('\nShutting down...');
    wss.close(() => {
      fastify.close().then(() => process.exit(0));
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start relay server:', err);
  process.exit(1);
});
