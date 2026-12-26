import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EmdgenSession,
  applyMachineConstraintsToParameters,
  getDeviceGenerator,
  listWinderMachines,
  type DeviceGenerationResult,
  type EmdgenStateSnapshot,
} from '@emdgen/core';
import { registerBrowserWebMcp, type WebMcpRegistrationStatus } from '../platform/webmcp';

export type McpSyncState = 'disconnected' | 'connecting' | 'connected';

interface SyncMessage {
  type: 'state_sync' | 'update_state' | 'ping' | 'pong';
  source?: string;
  snapshot?: EmdgenStateSnapshot;
}

const DEFAULT_WS_URL = 'ws://127.0.0.1:3457';

export function useEmdgenStore() {
  const sessionRef = useRef<EmdgenSession | null>(null);
  if (!sessionRef.current) {
    sessionRef.current = new EmdgenSession('electromagnet');
  }
  const session = sessionRef.current;

  const [result, setResult] = useState<DeviceGenerationResult>(() => session.getResult());
  const [mcpSyncState, setMcpSyncState] = useState<McpSyncState>('disconnected');
  const [wsUrl, setWsUrl] = useState<string>(DEFAULT_WS_URL);
  const [lastSyncSource, setLastSyncSource] = useState<string | null>(null);
  const [webMcpStatus, setWebMcpStatus] = useState<WebMcpRegistrationStatus>({
    nativeWebMcpSupported: false,
    registeredToolCount: 0,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const suppressOutgoingRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);

  // Subscribe React state & outgoing WS sync to session updates
  useEffect(() => {
    const unsub = session.subscribe((snapshot, nextResult) => {
      setResult(nextResult);
      if (!suppressOutgoingRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
        const msg: SyncMessage = {
          type: 'update_state',
          source: 'ui',
          snapshot,
        };
        wsRef.current.send(JSON.stringify(msg));
      }
    });
    return unsub;
  }, [session]);

  // Register Browser WebMCP tools
  useEffect(() => {
    const { status, cleanup } = registerBrowserWebMcp(session);
    setWebMcpStatus(status);
    return cleanup;
  }, [session]);

  // Connect to MCP Live Sync Hub via WebSocket
  const connectSync = useCallback(
    (targetUrl = wsUrl) => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }

      setMcpSyncState('connecting');
      try {
        const ws = new WebSocket(targetUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          setMcpSyncState('connected');
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as SyncMessage;
            if (msg.type === 'state_sync' && msg.snapshot) {
              suppressOutgoingRef.current = true;
              try {
                session.applySnapshot(
                  msg.snapshot.deviceType,
                  msg.snapshot.params,
                  msg.snapshot.revision,
                  msg.snapshot.machineId
                );
                setLastSyncSource(msg.source ?? 'mcp');
              } finally {
                suppressOutgoingRef.current = false;
              }
            }
          } catch {
            // ignore malformed sync message
          }
        };

        ws.onclose = () => {
          setMcpSyncState('disconnected');
          wsRef.current = null;
          reconnectTimerRef.current = window.setTimeout(() => {
            connectSync(targetUrl);
          }, 5000);
        };

        ws.onerror = () => {
          // Will trigger onclose cleanly
        };
      } catch {
        setMcpSyncState('disconnected');
      }
    },
    [session, wsUrl]
  );

  useEffect(() => {
    connectSync(wsUrl);
    return () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, [connectSync, wsUrl]);

  const generator = useMemo(
    () => getDeviceGenerator(result.deviceType)!,
    [result.deviceType]
  );

  const machines = useMemo(() => listWinderMachines(), []);
  const machine = result.machine;

  const constrainedParameters = useMemo(
    () => applyMachineConstraintsToParameters(generator.parameters, machine),
    [generator.parameters, machine]
  );

  const selectMachine = useCallback(
    (machineId: string) => {
      session.selectMachine(machineId);
    },
    [session]
  );

  const selectDeviceType = useCallback(
    (deviceType: string) => {
      session.executeTool('generate_device', {
        deviceType,
        machineId: result.machineId,
      });
    },
    [session, result.machineId]
  );

  const updateParam = useCallback(
    (key: string, value: unknown) => {
      const current = session.getSnapshot();
      session.applySnapshot(
        current.deviceType,
        {
          ...current.params,
          [key]: value,
        },
        undefined,
        current.machineId
      );
    },
    [session]
  );

  const applyPreset = useCallback(
    (presetId: string) => {
      session.executeTool('generate_device', {
        deviceType: result.deviceType,
        machineId: result.machineId,
        presetId,
      });
    },
    [session, result.deviceType, result.machineId]
  );

  const resetDefaults = useCallback(() => {
    session.executeTool('generate_device', {
      deviceType: result.deviceType,
      machineId: result.machineId,
    });
  }, [session, result.deviceType, result.machineId]);

  return {
    session,
    generator,
    machine,
    machines,
    constrainedParameters,
    result,
    selectMachine,
    selectDeviceType,
    updateParam,
    applyPreset,
    resetDefaults,
    mcpSyncState,
    wsUrl,
    setWsUrl,
    reconnectSync: () => connectSync(wsUrl),
    lastSyncSource,
    webMcpStatus,
  };
}
