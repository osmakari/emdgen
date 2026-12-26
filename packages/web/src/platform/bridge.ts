import type { WinderTransport } from '@emdgen/core';

export interface ElectronPlatformBridge {
  isElectron: true;
  platform: string;
  mcpStatus?: () => Promise<{ running: boolean; mcpUrl: string; wsUrl: string }>;
  saveFile: (options: {
    filename: string;
    data: string | Uint8Array;
    binary?: boolean;
  }) => Promise<{ saved: boolean; path?: string }>;
}

declare global {
  interface Window {
    emdgenElectron?: ElectronPlatformBridge;
  }
}

export function isElectronRuntime(): boolean {
  return Boolean(typeof window !== 'undefined' && window.emdgenElectron?.isElectron);
}

export async function saveArtifactFile(
  filename: string,
  data: string | Uint8Array,
  mimeType = 'application/octet-stream'
): Promise<boolean> {
  if (typeof window !== 'undefined' && window.emdgenElectron?.saveFile) {
    const res = await window.emdgenElectron.saveFile({
      filename,
      data,
      binary: data instanceof Uint8Array,
    });
    return res.saved;
  }

  // Standard browser download
  let blobPart: BlobPart;
  if (data instanceof Uint8Array) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    blobPart = copy.buffer;
  } else {
    blobPart = data;
  }
  const blob = new Blob([blobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}

/**
 * Web Serial API transport for sending G-code lines directly from Chrome/Edge/Electron
 * to USB-connected coil winder firmware (GRBL / Marlin / custom STM32/ESP32 controller).
 */
interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}

interface NavigatorWithSerial extends Navigator {
  serial?: {
    requestPort(): Promise<SerialPortLike>;
  };
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export class WebSerialWinderTransport implements WinderTransport {
  readonly name = 'USB Web Serial Winder';
  private port: SerialPortLike | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private encoder = new TextEncoder();
  private decoder = new TextDecoder();
  private rxBuffer = '';

  isConnected(): boolean {
    return this.port !== null && this.writer !== null;
  }

  async connect(options: { baudRate?: number } = {}): Promise<void> {
    const nav = navigator as NavigatorWithSerial;
    if (!nav.serial) {
      throw new Error('Web Serial API is not supported in this browser. Use Chrome, Edge, or Electron.');
    }
    const port = await nav.serial.requestPort();
    await port.open({ baudRate: options.baudRate ?? 115200 });
    this.port = port;
    this.writer = port.writable?.getWriter() ?? null;
    this.reader = port.readable?.getReader() ?? null;
    this.rxBuffer = '';
  }

  async disconnect(): Promise<void> {
    try {
      await this.reader?.cancel();
      this.reader?.releaseLock();
      this.writer?.releaseLock();
      await this.port?.close();
    } finally {
      this.reader = null;
      this.writer = null;
      this.port = null;
    }
  }

  async sendRealtime(byte: string): Promise<string> {
    if (!this.writer) {
      throw new Error('Serial port is not connected');
    }
    await this.writer.write(this.encoder.encode(byte.slice(0, 1)));
    return this.readLineWithTimeout(1500);
  }

  async sendLine(line: string): Promise<string> {
    if (!this.writer) {
      throw new Error('Serial port is not connected');
    }
    await this.writer.write(this.encoder.encode(line.trim() + '\n'));
    return this.readLineWithTimeout(5000);
  }

  private async readLineWithTimeout(timeoutMs: number): Promise<string> {
    if (!this.reader) return 'sent';
    const timeoutAt = Date.now() + timeoutMs;
    while (Date.now() < timeoutAt) {
      const nlIdx = this.rxBuffer.indexOf('\n');
      if (nlIdx >= 0) {
        const resp = this.rxBuffer.slice(0, nlIdx).trim();
        this.rxBuffer = this.rxBuffer.slice(nlIdx + 1);
        return resp || 'ok';
      }
      const { value, done } = await this.reader.read();
      if (done) break;
      if (value) {
        this.rxBuffer += this.decoder.decode(value, { stream: true });
      }
    }
    return 'sent (no reply)';
  }
}
