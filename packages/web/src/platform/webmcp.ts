import { EMDGEN_AGENT_TOOLS, type EmdgenSession } from '@emdgen/core';

interface WebMcpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

interface NavigatorModelContext {
  registerTool?: (tool: WebMcpToolDefinition) => void;
  unregisterTool?: (name: string) => void;
  provideContext?: (ctx: { tools: WebMcpToolDefinition[] }) => void;
}

declare global {
  interface Navigator {
    modelContext?: NavigatorModelContext;
  }
  interface Window {
    __emdgen?: {
      listTools: () => typeof EMDGEN_AGENT_TOOLS;
      callTool: (name: string, args?: Record<string, unknown>) => Record<string, unknown>;
    };
  }
}

export interface WebMcpRegistrationStatus {
  nativeWebMcpSupported: boolean;
  registeredToolCount: number;
}

/**
 * Registers @emdgen/core tools with browser-native WebMCP (navigator.modelContext)
 * when available, and exposes window.__emdgen for browser automation / devtools.
 */
export function registerBrowserWebMcp(session: EmdgenSession): {
  status: WebMcpRegistrationStatus;
  cleanup: () => void;
} {
  // Always expose a clean programmatic handle on window
  window.__emdgen = {
    listTools: () => EMDGEN_AGENT_TOOLS,
    callTool: (name: string, args?: Record<string, unknown>) => session.executeTool(name, args),
  };

  const modelContext = typeof navigator !== 'undefined' ? navigator.modelContext : undefined;
  if (!modelContext) {
    return {
      status: {
        nativeWebMcpSupported: false,
        registeredToolCount: 0,
      },
      cleanup: () => {
        delete window.__emdgen;
      },
    };
  }

  const tools: WebMcpToolDefinition[] = EMDGEN_AGENT_TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    execute: async (args: Record<string, unknown>) => session.executeTool(tool.name, args ?? {}),
  }));

  if (typeof modelContext.provideContext === 'function') {
    modelContext.provideContext({ tools });
  } else if (typeof modelContext.registerTool === 'function') {
    for (const tool of tools) {
      modelContext.registerTool(tool);
    }
  }

  return {
    status: {
      nativeWebMcpSupported: true,
      registeredToolCount: tools.length,
    },
    cleanup: () => {
      if (typeof modelContext.unregisterTool === 'function') {
        for (const tool of tools) {
          try {
            modelContext.unregisterTool(tool.name);
          } catch {
            // ignore
          }
        }
      }
      delete window.__emdgen;
    },
  };
}
