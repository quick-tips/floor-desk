// The app's MCP server, which an analysis' agent calls for what its dump doesn't hold: VOS's error
// history and event trace, the fleet, earlier analyses; and to hand its conclusions and skill
// suggestions back to the app.
//
// It runs in the main process, so the tools use the same VOS login, pinned certificate and caches
// as the window. It listens on loopback only, on a port the system picks. Each agent run is given
// its own URL, /mcp/<secret>, which names the analysis the run is for: the tools answer about that
// analysis' dump and robot only, and the URL stops working when the run ends. A request that
// carries an Origin header (a web page) is refused. Stateless: every request gets a fresh server
// and transport, as follow-ups run a new agent process anyway.

import { app } from 'electron'
import { randomBytes } from 'crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'http'
import type { AddressInfo } from 'net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { MCP_SERVER } from './names'
import { INSTRUCTIONS, registerTools } from './tools'

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/** Secret path segment -> analysis id. */
const runs = new Map<string, string>()
let listening: Promise<number> | null = null
let port = 0

function listen(): Promise<number> {
  listening ??= new Promise((resolve, reject) => {
    const http = createServer((req, res) => void handle(req, res))
    http.on('error', (e) => {
      listening = null
      reject(e)
    })
    http.listen(0, '127.0.0.1', () => {
      port = (http.address() as AddressInfo).port
      resolve(port)
    })
    // nothing to wait for once the app quits: the runs it serves are stopped too
    http.unref()
  })
  return listening
}

function deny(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ error: message }))
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // A web page can post to loopback, but can neither leave its Origin off nor forge Host.
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
  if (
    !LOOPBACK.has(req.socket.remoteAddress ?? '') ||
    req.headers.origin !== undefined ||
    !hosts.includes((req.headers.host ?? '').toLowerCase())
  ) {
    deny(res, 403, 'Robot Log Analyzer answers its own agent runs only.')
    return
  }
  const m = /^\/mcp\/([0-9a-f]{48})$/.exec((req.url ?? '').split('?')[0])
  const analysisId = m ? runs.get(m[1]) : undefined
  if (!analysisId) {
    deny(res, 404, 'No agent run at this address. It ended, or the app restarted.')
    return
  }

  const server = new McpServer(
    { name: MCP_SERVER, version: app.getVersion() },
    { instructions: INSTRUCTIONS }
  )
  registerTools(server, analysisId)
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  })
  res.on('close', () => {
    void transport.close()
    void server.close()
  })
  try {
    await server.connect(transport)
    await transport.handleRequest(req, res)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    if (!res.headersSent) deny(res, 500, message)
    else res.end()
  }
}

/** A URL for one agent run of an analysis; `close` takes it out of use when the run ends. */
export async function openMcpRun(analysisId: string): Promise<{ url: string; close(): void }> {
  const p = await listen()
  const secret = randomBytes(24).toString('hex')
  runs.set(secret, analysisId)
  return {
    url: `http://127.0.0.1:${p}/mcp/${secret}`,
    close: () => void runs.delete(secret)
  }
}
