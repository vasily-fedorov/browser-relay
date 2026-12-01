# Authentication providers

The relay ships one provider and loads another only if you name it, so a fork is
never needed to add your own identity model.

## Bundled provider: `static-tokens`

Reads `AUTH_TOKENS_FILE` (default `tokens.json`), a JSON array:

```json
[{ "login": "alice", "token": "long-random-string" }]
```

If the file is missing or empty, any non-empty token is accepted and its first
eight characters become the login. That is a development convenience; populate
the file for a real deployment.

## Custom provider

Point `AUTH_PROVIDER` at a module and export a provider object as the default
export or as `provider`:

```js
// relay-auth.mjs
export default {
  name: 'team-auth',

  load() {
    // read your token store, open a database, warm a cache
  },

  validate(token) {
    // called for every /ws handshake and every /mcp request
    return { valid: true, login: 'alice', meta: { team: 'payments' } };
  },

  registerRoutes(app, ctx) {
    // optional: private HTTP routes, for example a token registry
    app.get('/my/sessions', async () => ({ sessions: ctx.sessions() }));
  },
};
```

```bash
AUTH_PROVIDER=/etc/relay/relay-auth.mjs node dist/index.js
```

### Contract

| Member                | Required | Purpose                                                                                     |
| --------------------- | -------- | ------------------------------------------------------------------------------------------- |
| `name`                | yes      | Shown once in the startup log.                                                              |
| `load()`              | yes      | Runs before the server listens. Throw to fail startup.                                      |
| `validate(token)`     | yes      | Returns `{ valid }`, plus `login` and an opaque `meta` object when valid.                   |
| `registerRoutes(app)` | no       | Receives the Fastify instance before it starts listening, so routes are registered in time. |

`validate` drives both transports. An invalid token closes the WebSocket with
`AUTH_ERROR` and answers `/mcp` with `401`; a valid token whose browser is not
connected gets `503`. The relay never falls back to another session, so `valid`
must be false for anything you do not intend to serve.

`meta` is not interpreted by the relay. It is attached to the session and
returned wherever the relay reports sessions, which lets a provider expose its
own identifiers without the relay knowing what they mean: `ctx.sessions()` gives
`{ login, meta, connectedAt }` per live browser.

### Notes

- The module is imported with a dynamic `import()`, so both CommonJS and ES
  modules work. An ES module is the simplest choice: no build step, just copy the
  file next to your deployment.
- If the module throws on import, or does not export `{ name, load, validate }`,
  the relay refuses to start rather than serving unauthenticated traffic.
- The bundled `static-tokens` provider stays available: leave `AUTH_PROVIDER`
  unset to use it.
