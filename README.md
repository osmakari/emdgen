# emdgen

Parametric **Electromagnetic Device Generator** & Coil Winder Studio — designed to run as both a **Web App** and an **Electron Desktop App**, with first-class **MCP** (stdio & Streamable HTTP + live UI sync) and **WebMCP** agent integration.

## Architecture

```
emdgen/
├── packages/
│   ├── core/       @emdgen/core     — Pure TypeScript engine: device plugins, coil/wire physics,
│   │                                  2D Biot-Savart B-field, FEMM 4.2 exporter, 3D STL/OBJ CAD,
│   │                                  winder G-code generator, hardware transport, canonical agent tools
│   ├── web/        @emdgen/web      — React + Vite + Three.js studio UI (3D CAD/winding preview,
│   │                                  2D B-field heatmap, G-code & Web Serial winder control, WebMCP)
│   ├── mcp/        @emdgen/mcp      — External MCP server (stdio & Streamable HTTP) + WebSocket
│   │                                  live state sync hub for real-time UI updates
│   └── electron/   @emdgen/electron — Electron wrapper hosting the web UI, native Save dialogs,
│                                      Web Serial support, and embedded MCP/live-sync server
```

## Quick Start

```bash
pnpm install
pnpm build
pnpm test
```

### Run Web App + Live MCP Server
```bash
pnpm dev:all
```
- Web UI: `http://localhost:5173`
- Streamable HTTP MCP endpoint: `http://127.0.0.1:3456/mcp` (health check at `/health`)
- Live UI WebSocket Sync Hub: `ws://127.0.0.1:3457`

### Run Electron Desktop App
```bash
pnpm build
pnpm --filter @emdgen/electron start
```
(Or run `pnpm dev` in one terminal and `pnpm dev:electron` in another for hot-reload desktop development.)

## Connecting AI Agents (MCP & WebMCP)

### 1. External MCP Client via `stdio` (Claude Desktop / Cursor / Antigravity)
After running `pnpm build`, add this MCP server entry:

```json
{
  "mcpServers": {
    "emdgen": {
      "command": "node",
      "args": ["/Users/seppa/haksi/emdg/emdgen/packages/mcp/dist/index.js", "--stdio"]
    }
  }
}
```
If the web app + `pnpm dev:mcp` (or Electron app) is already open, the `stdio` server automatically attaches to `ws://127.0.0.1:3457` so any parameter changes made by the agent immediately update the live 3D CAD, 2D B-field, and G-code views.

### 2. Streamable HTTP MCP Endpoint
Point HTTP-capable MCP clients at:
```
http://127.0.0.1:3456/mcp
```

### 3. Browser WebMCP
When opened in a browser supporting `navigator.modelContext`, `@emdgen/web` automatically registers all canonical `@emdgen/core` tools via WebMCP (and also exposes `window.__emdgen`).

### Available MCP Tools
- `list_device_types` — List active and planned device generators
- `get_device_schema` — Inspect parameter schemas, ranges, units, and presets
- `get_current_design` — Inspect current design metrics, meshes, and engineering warnings
- `generate_device` — Create a device from a preset and/or parameter overrides
- `update_parameters` — Patch specific parameters and recompute live
- `get_winding_gcode` — Retrieve generated 2-axis coil winder G-code & layer table
- `export_artifact` — Export `bobbin_stl`, `core_stl`, `assembly_stl`, `obj`, `femm`, `gcode`, or `json` (with optional `outputPath` in Node MCP)

## Adding New Device Generators

Implement the `DeviceGenerator` interface in `packages/core/src/devices/` and register it in `packages/core/src/devices/registry.ts`. Planned next generators:
- `bldc_motor` — BLDC / PMSM stator & winding schemes
- `stepper_motor` — Hybrid / VR stepper motor phase coils
- `transformer` — Primary/secondary bobbin & E-core transformer
