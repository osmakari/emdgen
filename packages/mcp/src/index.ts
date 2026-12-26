#!/usr/bin/env node
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { EmdgenSession } from '@emdgen/core';
import { createEmdgenMcpServer } from './server.js';
import { LiveSyncBridge } from './sync-hub.js';

export interface StartMcpOptions {
  mode: 'stdio' | 'http';
  httpPort: number;
  wsPort: number;
  host: string;
}

function parseArgs(argv: string[]): StartMcpOptions {
  const isStdio = argv.includes('--stdio');
  const getFlagValue = (flag: string, fallback: string): string => {
    const idx = argv.indexOf(flag);
    return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : fallback;
  };

  return {
    mode: isStdio ? 'stdio' : 'http',
    httpPort: Number(getFlagValue('--port', process.env.EMDGEN_MCP_PORT ?? '3456')),
    wsPort: Number(getFlagValue('--ws-port', process.env.EMDGEN_WS_PORT ?? '3457')),
    host: getFlagValue('--host', '127.0.0.1'),
  };
}

export async function startEmdgenMcpRuntime(options: StartMcpOptions) {
  const session = new EmdgenSession('electromagnet');
  const syncBridge = new LiveSyncBridge(session, {
    host: options.host,
    port: options.wsPort,
  });

  const syncInfo = await syncBridge.start();

  if (options.mode === 'stdio') {
    const server = createEmdgenMcpServer(session);
    const transport = new StdioServerTransport();
    await server.connect(transport);
    // Log exclusively to stderr in stdio mode so stdout stays valid JSON-RPC
    console.error(
      `[emdgen-mcp] stdio MCP server ready (UI live sync ${syncInfo.mode} @ ${syncInfo.url})`
    );
    return { session, syncBridge, close: async () => syncBridge.close() };
  }

  // Streamable HTTP MCP server + health endpoint
  const transports = new Map<string, StreamableHTTPServerTransport>();

  const httpServer = http.createServer(async (req, res) => {
    // Allow browser-based MCP clients / local inspector tools
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, mcp-session-id');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url ?? '/', `http://${options.host}:${options.httpPort}`);

    if (reqUrl.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'emdgen-mcp',
          mcpEndpoint: `http://${options.host}:${options.httpPort}/mcp`,
          wsSyncUrl: syncInfo.url,
          connectedUiClients: syncBridge.getClientCount(),
          activeDesign: session.getResult().displayName,
        })
      );
      return;
    }

    if (reqUrl.pathname !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found. Use POST /mcp or GET /health.' }));
      return;
    }

    try {
      const sessionId = req.headers['mcp-session-id'] as string | undefined;

      // Read body for POST requests
      let parsedBody: unknown = undefined;
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const raw = Buffer.concat(chunks).toString('utf-8');
        parsedBody = raw.length > 0 ? JSON.parse(raw) : undefined;
      }

      let transport = sessionId ? transports.get(sessionId) : undefined;
      if (!transport) {
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => {
            transports.set(id, transport!);
          },
        });
        transport.onclose = () => {
          if (transport?.sessionId) {
            transports.delete(transport.sessionId);
          }
        };
        const server = createEmdgenMcpServer(session);
        await server.connect(transport);
      }

      await transport.handleRequest(req, res, parsedBody);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: message }));
      }
    }
  });

  await new Promise<void>((resolve) => {
    httpServer.listen(options.httpPort, options.host, () => resolve());
  });

  console.error(
    `[emdgen-mcp] Streamable HTTP MCP server listening on http://${options.host}:${options.httpPort}/mcp`
  );
  console.error(
    `[emdgen-mcp] Live UI WebSocket sync (${syncInfo.mode}) on ${syncInfo.url}`
  );

  return {
    session,
    syncBridge,
    httpServer,
    close: async () => {
      for (const t of transports.values()) {
        await t.close();
      }
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await syncBridge.close();
    },
  };
}

// Run as CLI if executed directly
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('/index.js') || process.argv[1].endsWith('/index.ts'));

if (isDirectRun) {
  const opts = parseArgs(process.argv.slice(2));
  startEmdgenMcpRuntime(opts).catch((err) => {
    console.error('[emdgen-mcp] Fatal startup error:', err);
    process.exit(1);
  });
}
