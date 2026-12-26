/**
 * Hardware-agnostic coil winder transport & G-code line streamer.
 * Supports both WNR1 ESP32 protocol (ok q=<free>, real-time ? / ! / ~ / 0x18,
 * host-managed ; @EMDGEN_PAUSE markers) and generic GRBL/Marlin winders.
 */

export type WinderConnectionState = 'disconnected' | 'connecting' | 'connected' | 'streaming' | 'paused' | 'error';

export interface WinderStatus {
  state: WinderConnectionState;
  portLabel?: string;
  currentLine: number;
  totalLines: number;
  lastResponse?: string;
  errorMessage?: string;
  pauseReason?: string;
}

export interface WinderTransport {
  readonly name: string;
  connect(options?: { baudRate?: number }): Promise<void>;
  disconnect(): Promise<void>;
  sendLine(line: string): Promise<string>;
  /** Optional single-byte real-time command (WNR1: '?', '!', '~', '\x18') */
  sendRealtime?(byte: string): Promise<string>;
  isConnected(): boolean;
}

/**
 * Virtual WNR1 / generic winder simulator for testing G-code streaming workflows
 * without physical hardware connected. Emulates WNR1 `ok q=<free>` and `?`/`!`/`~`/`0x18`.
 */
export class MockWinderTransport implements WinderTransport {
  readonly name = 'Virtual WNR1 Simulator';
  private connected = false;
  private delayMs: number;
  private paused = false;
  private estop = false;

  constructor(delayMs = 25) {
    this.delayMs = delayMs;
  }

  async connect(): Promise<void> {
    this.connected = true;
    this.paused = false;
    this.estop = false;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }

  isConnected(): boolean {
    return this.connected;
  }

  async sendRealtime(byte: string): Promise<string> {
    if (!this.connected) throw new Error('MockWinderTransport is not connected');
    if (byte === '?') {
      const st = this.estop ? 'ESTOP' : this.paused ? 'PAUSE' : 'IDLE';
      return `status state=${st} A=0.000 X=0.000 Y=0.000 q=0/64 mode=ABS hold=1 lim=-`;
    }
    if (byte === '!') {
      this.paused = true;
      return 'event PAUSED';
    }
    if (byte === '~') {
      this.paused = false;
      return 'event RESUMED';
    }
    if (byte === '\x18') {
      this.estop = true;
      return 'event ESTOP';
    }
    return `ok rt`;
  }

  async sendLine(line: string): Promise<string> {
    if (!this.connected) {
      throw new Error('MockWinderTransport is not connected');
    }
    if (line.trim().toUpperCase() === 'M999') {
      this.estop = false;
      return 'event ESTOP_CLEARED | ok q=64';
    }
    if (this.estop) {
      return 'err ESTOP_ACTIVE send M999 to clear';
    }
    if (line.trim().toUpperCase() === 'M115') {
      return 'info name=WNR1 fw=1.0.0 board=NODEMCU-32S axes=AX queue=64 baud=115200 | ok q=64';
    }
    await new Promise((r) => setTimeout(r, this.delayMs));
    return `ok q=63 (${line.slice(0, 28)})`;
  }
}

interface StreamItem {
  kind: 'command' | 'host_pause';
  text: string;
}

export class GCodeStreamer {
  private aborted = false;
  private paused = false;

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  abort(): void {
    this.aborted = true;
    this.paused = false;
  }

  async stream(
    transport: WinderTransport,
    lines: string[],
    onProgress?: (status: WinderStatus) => void
  ): Promise<void> {
    this.aborted = false;
    this.paused = false;

    const items: StreamItem[] = [];
    for (const raw of lines) {
      const pauseMatch = raw.match(/;\s*@EMDGEN_PAUSE\s*(.*)$/i);
      if (pauseMatch) {
        items.push({
          kind: 'host_pause',
          text: pauseMatch[1]?.trim() || 'Operator pause — click Resume to continue',
        });
        continue;
      }
      const cmd = raw.split(';')[0].trim();
      if (cmd.length > 0) {
        items.push({ kind: 'command', text: cmd });
      }
    }

    const totalCommands = items.filter((it) => it.kind === 'command').length;
    let sentCommands = 0;

    for (let i = 0; i < items.length; i++) {
      if (this.aborted) {
        onProgress?.({
          state: 'connected',
          currentLine: sentCommands,
          totalLines: totalCommands,
          lastResponse: 'Aborted by operator',
        });
        return;
      }

      const item = items[i];
      if (item.kind === 'host_pause') {
        this.paused = true;
        onProgress?.({
          state: 'paused',
          currentLine: sentCommands,
          totalLines: totalCommands,
          pauseReason: item.text,
          lastResponse: item.text,
        });
      }

      while (this.paused && !this.aborted) {
        await new Promise((r) => setTimeout(r, 100));
      }

      if (this.aborted) return;
      if (item.kind === 'host_pause') continue;

      const resp = await transport.sendLine(item.text);
      sentCommands++;

      // Respect WNR1 firmware error responses cleanly
      if (resp.startsWith('err ')) {
        onProgress?.({
          state: 'error',
          currentLine: sentCommands,
          totalLines: totalCommands,
          errorMessage: resp,
        });
        return;
      }

      // If WNR1 reports queue full (ok q=0), wait briefly before next line
      if (/ok\s+q=0\b/i.test(resp)) {
        await new Promise((r) => setTimeout(r, 120));
      }

      onProgress?.({
        state: 'streaming',
        currentLine: sentCommands,
        totalLines: totalCommands,
        lastResponse: resp,
      });
    }

    onProgress?.({
      state: 'connected',
      currentLine: totalCommands,
      totalLines: totalCommands,
      lastResponse: 'Winding program finished',
    });
  }
}
