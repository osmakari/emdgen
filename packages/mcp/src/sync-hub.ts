import { WebSocket, WebSocketServer } from 'ws';
import type { EmdgenSession, EmdgenStateSnapshot } from '@emdgen/core';

export interface SyncMessage {
  type: 'state_sync' | 'update_state' | 'ping' | 'pong';
  source?: string;
  snapshot?: EmdgenStateSnapshot;
}

/**
 * Bidirectional live-sync bridge between EmdgenSession (used by MCP tools)
 * and any connected Browser / Electron UI clients over WebSocket.
 *
 * If another process already owns the WebSocket hub port (for example, the dev
 * HTTP/WS server or Electron app is already running while a stdio MCP client starts),
 * this bridge automatically attaches as a WebSocket client to stay in sync.
 */
export class LiveSyncBridge {
  private wss: WebSocketServer | null = null;
  private upstreamClient: WebSocket | null = null;
  private unsubscribeSession: (() => void) | null = null;
  private suppressBroadcast = false;
  private readonly port: number;
  private readonly host: string;
  private readonly session: EmdgenSession;

  constructor(session: EmdgenSession, options: { host?: string; port?: number } = {}) {
    this.session = session;
    this.host = options.host ?? '127.0.0.1';
    this.port = options.port ?? 3457;
  }

  async start(): Promise<{ mode: 'server' | 'client'; url: string }> {
    const url = `ws://${this.host}:${this.port}`;

    this.unsubscribeSession = this.session.subscribe((snapshot) => {
      if (this.suppressBroadcast) return;
      this.broadcastSnapshot(snapshot);
    });

    try {
      await this.startServer();
      return { mode: 'server', url };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EADDRINUSE') {
        this.connectAsClient(url);
        return { mode: 'client', url };
      }
      throw err;
    }
  }

  private startServer(): Promise<void> {
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({ host: this.host, port: this.port });

      const onError = (err: Error) => {
        wss.close();
        reject(err);
      };

      wss.once('error', onError);
      wss.once('listening', () => {
        wss.off('error', onError);
        this.wss = wss;

        wss.on('connection', (socket) => {
          // Immediately push current state to new UI/agent client
          const initMsg: SyncMessage = {
            type: 'state_sync',
            source: 'mcp-hub',
            snapshot: this.session.getSnapshot(),
          };
          socket.send(JSON.stringify(initMsg));

          socket.on('message', (raw) => {
            try {
              const msg = JSON.parse(raw.toString()) as SyncMessage;
              if (msg.type === 'ping') {
                socket.send(JSON.stringify({ type: 'pong' }));
                return;
              }
              if ((msg.type === 'update_state' || msg.type === 'state_sync') && msg.snapshot) {
                this.applyRemoteSnapshot(msg.snapshot, socket);
              }
            } catch {
              // Ignore malformed messages
            }
          });
        });

        resolve();
      });
    });
  }

  private connectAsClient(url: string): void {
    const ws = new WebSocket(url);
    this.upstreamClient = ws;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as SyncMessage;
        if ((msg.type === 'state_sync' || msg.type === 'update_state') && msg.snapshot) {
          this.applyRemoteSnapshot(msg.snapshot);
        }
      } catch {
        // Ignore malformed messages
      }
    });

    ws.on('error', () => {
      // Non-fatal in stdio mode if hub closes
    });
  }

  private applyRemoteSnapshot(snapshot: EmdgenStateSnapshot, sender?: WebSocket): void {
    this.suppressBroadcast = true;
    try {
      this.session.applySnapshot(
        snapshot.deviceType,
        snapshot.params,
        snapshot.revision,
        snapshot.machineId
      );
    } finally {
      this.suppressBroadcast = false;
    }

    // Relay to other connected WebSocket clients if we are the hub
    if (this.wss) {
      const payload = JSON.stringify({
        type: 'state_sync',
        source: 'relay',
        snapshot: this.session.getSnapshot(),
      } satisfies SyncMessage);
      for (const client of this.wss.clients) {
        if (client !== sender && client.readyState === WebSocket.OPEN) {
          client.send(payload);
        }
      }
    }
  }

  private broadcastSnapshot(snapshot: EmdgenStateSnapshot): void {
    const payload = JSON.stringify({
      type: 'state_sync',
      source: 'mcp-server',
      snapshot,
    } satisfies SyncMessage);

    if (this.wss) {
      for (const client of this.wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(payload);
        }
      }
    }

    if (this.upstreamClient && this.upstreamClient.readyState === WebSocket.OPEN) {
      this.upstreamClient.send(
        JSON.stringify({
          type: 'update_state',
          source: 'mcp-stdio-client',
          snapshot,
        } satisfies SyncMessage)
      );
    }
  }

  getClientCount(): number {
    return this.wss ? this.wss.clients.size : this.upstreamClient?.readyState === WebSocket.OPEN ? 1 : 0;
  }

  async close(): Promise<void> {
    this.unsubscribeSession?.();
    this.upstreamClient?.close();
    if (this.wss) {
      await new Promise<void>((resolve) => this.wss?.close(() => resolve()));
      this.wss = null;
    }
  }
}
