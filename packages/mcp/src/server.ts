import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { EMDGEN_AGENT_TOOLS, type EmdgenSession } from '@emdgen/core';

/**
 * Builds an MCP Server instance backed by an EmdgenSession.
 * Exposes all canonical @emdgen/core tools plus MCP resources for live inspection.
 */
export function createEmdgenMcpServer(session: EmdgenSession): Server {
  const server = new Server(
    {
      name: 'emdgen-mcp',
      version: '0.1.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = EMDGEN_AGENT_TOOLS.map((t) => {
      if (t.name === 'export_artifact') {
        return {
          name: t.name,
          description:
            t.description +
            ' Optionally provide outputPath to save the artifact directly to disk.',
          inputSchema: {
            ...t.inputSchema,
            properties: {
              ...(t.inputSchema.properties as Record<string, unknown>),
              outputPath: {
                type: 'string',
                description: 'Optional local filesystem path to write the exported file directly.',
              },
            },
          },
        };
      }
      return {
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      };
    });

    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: rawArgs } = request.params;
    const args = (rawArgs ?? {}) as Record<string, unknown>;

    try {
      const result = session.executeTool(name, args);

      // Optional disk write for export_artifact when running in Node MCP server
      if (name === 'export_artifact' && typeof args.outputPath === 'string' && args.outputPath.trim()) {
        const resolved = path.resolve(args.outputPath.trim());
        const encoding = result.encoding === 'base64' ? 'base64' : 'utf-8';
        const dataStr = String(result.data ?? '');
        const buffer =
          encoding === 'base64' ? Buffer.from(dataStr, 'base64') : Buffer.from(dataStr, 'utf-8');
        await writeFile(resolved, buffer);

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  savedTo: resolved,
                  filename: result.filename,
                  format: result.format,
                  bytesWritten: buffer.byteLength,
                },
                null,
                2
              ),
            },
          ],
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Error executing ${name}: ${message}`,
          },
        ],
      };
    }
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: 'emdgen://design/current',
        name: 'Current Electromagnetic Design',
        description: 'Live JSON snapshot of active device parameters, electrical/magnetic specs, and warnings.',
        mimeType: 'application/json',
      },
      {
        uri: 'emdgen://design/gcode',
        name: 'Current Winder G-Code',
        description: 'Generated 2-axis coil winder G-code program for the active design.',
        mimeType: 'text/plain',
      },
      {
        uri: 'emdgen://design/femm',
        name: 'Current FEMM 4.2 Axisymmetric Model',
        description: 'Finite-element magnetics (.fem) problem file for the active design.',
        mimeType: 'text/plain',
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;
    if (uri === 'emdgen://design/current') {
      const data = session.executeTool('get_current_design');
      return {
        contents: [
          {
            uri,
            mimeType: 'application/json',
            text: JSON.stringify(data, null, 2),
          },
        ],
      };
    }
    if (uri === 'emdgen://design/gcode') {
      return {
        contents: [
          {
            uri,
            mimeType: 'text/plain',
            text: session.getResult().gcode.code,
          },
        ],
      };
    }
    if (uri === 'emdgen://design/femm') {
      const fea = session.getResult().feaExport;
      if (!fea) {
        throw new Error('FEMM export is not available for the active device type.');
      }
      return {
        contents: [
          {
            uri,
            mimeType: 'text/plain',
            text: fea.content,
          },
        ],
      };
    }
    if (uri === 'emdgen://design/dxf') {
      const cad2D = session.getResult().cad2D;
      if (!cad2D) {
        throw new Error('2D DXF lamination export is only available for laminated motor stator designs.');
      }
      return {
        contents: [
          {
            uri,
            mimeType: 'application/dxf',
            text: cad2D.dxfContent,
          },
        ],
      };
    }
    throw new Error(`Unknown resource URI: ${uri}`);
  });

  return server;
}
