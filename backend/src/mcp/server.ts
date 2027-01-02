/**
 * Read-write remote MCP endpoint (`/mcp`), Streamable HTTP transport.
 *
 * The server is stateless: every POST carries one JSON-RPC message (or a
 * batch) and gets a plain JSON reply, so no session store or Durable Object
 * is needed. Requests only reach this handler after
 * `@cloudflare/workers-oauth-provider` has validated the bearer token.
 */

import type { Env } from '../types';
import { TOOL_DEFINITIONS, callTool } from './tools';

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0] as string;
const SERVER_INFO = { name: 'mileage-tracker', title: 'Mileage Tracker', version: '0.5.0' };
const INSTRUCTIONS =
  'Read and manage a personal tax mileage log. Use summarize_mileage for totals ' +
  '(business, commuting, personal miles by year, month or vehicle) and list_trips for ' +
  'individual drives. Use summarize_activity_time for time logged per Tempo activity by local ' +
  'day or week (totals, record counts and times only, never comments or categories). Use ' +
  'create_trip for a missed drive, update_trip to classify, ' +
  'annotate or mark a trip reviewed, and delete_trip only when the owner asks to remove ' +
  'a trip. Only reviewed trips go into the tax export.';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: string | number | null; result: unknown }
  | { jsonrpc: '2.0'; id: string | number | null; error: { code: number; message: string } };

export const mcpHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'POST') {
      // No server-initiated stream: GET is not offered, and there is no session to DELETE.
      return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return rpcJson(rpcError(null, -32700, 'Parse error'), 400);
    }

    if (Array.isArray(body)) {
      const responses = (await Promise.all(body.map((message) => handleMessage(env, message)))).filter(
        (response): response is JsonRpcResponse => response !== null,
      );
      return responses.length === 0 ? new Response(null, { status: 202 }) : rpcJson(responses);
    }

    const response = await handleMessage(env, body);
    return response === null ? new Response(null, { status: 202 }) : rpcJson(response);
  },
};

async function handleMessage(env: Env, message: unknown): Promise<JsonRpcResponse | null> {
  if (!isRequest(message)) {
    // Responses from the client (we never send requests) and malformed objects.
    if (typeof message === 'object' && message !== null && 'id' in message && !('method' in message)) {
      return null;
    }
    return rpcError(null, -32600, 'Invalid Request');
  }

  const id = message.id;
  const isNotification = id === undefined;

  try {
    const result = await dispatch(env, message);
    if (isNotification) return null;
    if (result instanceof RpcFailure) return rpcError(id ?? null, result.code, result.message);
    return { jsonrpc: '2.0', id: id ?? null, result };
  } catch (error) {
    console.error('MCP request failed', error);
    return isNotification ? null : rpcError(id ?? null, -32603, 'Internal error');
  }
}

class RpcFailure {
  constructor(
    readonly code: number,
    readonly message: string,
  ) {}
}

async function dispatch(env: Env, message: JsonRpcRequest): Promise<unknown> {
  const params = message.params ?? {};
  switch (message.method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return {
        protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      };
    }
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOL_DEFINITIONS };
    case 'tools/call': {
      const name = params.name;
      if (typeof name !== 'string') {
        return new RpcFailure(-32602, 'tools/call requires a tool name');
      }
      if (!TOOL_DEFINITIONS.some((tool) => tool.name === name)) {
        return new RpcFailure(-32602, `Unknown tool: ${name}`);
      }
      return callTool(env, name, params.arguments);
    }
    default:
      if (message.method.startsWith('notifications/')) {
        return {};
      }
      return new RpcFailure(-32601, `Method not found: ${message.method}`);
  }
}

function isRequest(value: unknown): value is JsonRpcRequest {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { jsonrpc?: unknown }).jsonrpc === '2.0' &&
    typeof (value as { method?: unknown }).method === 'string'
  );
}

function rpcError(id: string | number | null, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function rpcJson(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
