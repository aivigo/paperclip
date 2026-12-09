#!/usr/bin/env node
/**
 * AgentMemory MCP Server
 * ----------------------
 * Cau MCP (streamable HTTP) noi Paperclip voi agentmemory v0.9.33 chay local.
 * Cung kieu voi mersol-jira-mcp.mjs: Paperclip khong goi REST truc tiep duoc,
 * no chi noi MCP, nen can mot cau nho o giua.
 *
 * agentmemory KHONG co endpoint /mcp. No chi co REST:
 *   - API goc  http://localhost:3111/agentmemory/*   (can token)
 *   - Viewer   http://localhost:3113/agentmemory/*   (proxy, khong can token)
 * Server nay mac dinh di qua Viewer 3113 cho don gian.
 *
 * CHAY:
 *   export AGENTMEMORY_URL="http://127.0.0.1:3113"
 *   export AGENTMEMORY_PROJECT="MERSOL"
 *   node agentmemory-mcp.mjs
 *
 * Mac dinh lang nghe http://127.0.0.1:8849/mcp (doi bang PORT / MCP_HOST).
 * Node 18+, khong can npm install.
 */

import http from 'node:http';
import { randomUUID } from 'node:crypto';

const AM_URL = (process.env.AGENTMEMORY_URL || 'http://127.0.0.1:3113').replace(/\/+$/, '');
const AM_TOKEN = process.env.AGENTMEMORY_TOKEN || '';
const DEFAULT_PROJECT = process.env.AGENTMEMORY_PROJECT || 'MERSOL';
const PORT = Number(process.env.PORT || 8849);
const HOST = process.env.MCP_HOST || process.env.HOST || '127.0.0.1';

/** Tran token mac dinh cho moi lan tim kiem. Chinh bang AGENTMEMORY_MAX_TOKENS. */
const DEFAULT_MAX_TOKENS = Number(process.env.AGENTMEMORY_MAX_TOKENS || 1500);

const MEMORY_TYPES = ['fact', 'decision', 'procedure', 'preference', 'issue'];

// ------------------------------------------------------------------ http ---

async function am(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (AM_TOKEN) headers.Authorization = `Bearer ${AM_TOKEN}`;

  const res = await fetch(`${AM_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text.slice(0, 500) };
  }

  if (!res.ok) {
    const msg = data?.error?.message || data?.error || `HTTP ${res.status}`;
    throw new Error(`agentmemory ${method} ${path}: ${msg}`);
  }
  return data;
}

// ----------------------------------------------------------------- tools ---

const TOOLS = [
  {
    name: 'memory_search',
    description:
      'Tim trong bo nho dai han bang ngon ngu tu nhien. DUNG CAI NAY TRUOC khi doc lai file lon, ' +
      'doc lai lich su ticket hay hoi lai nguoi dung. Ket qua bi gioi han theo tran token nen re hon nhieu ' +
      'so voi viec nap lai ca file. Tra ve ca so token da dung.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Cau hoi bang ngon ngu tu nhien, vi du "quyet dinh ve endpoint revenue channels".' },
        limit: { type: 'integer', description: 'So ket qua toi da (mac dinh 8).' },
        max_tokens: { type: 'integer', description: `Tran token cho ket qua (mac dinh ${DEFAULT_MAX_TOKENS}).` },
        project: { type: 'string', description: `Loc theo project (mac dinh ${DEFAULT_PROJECT}).` },
      },
      required: ['query'],
    },
  },
  {
    name: 'memory_remember',
    description:
      'Luu MOT dieu dang nho vao bo nho dai han: quyet dinh kien truc, quy uoc code, bug da tung gap va cach sua, ' +
      'y thich cua nguoi dung. Viet ngan gon, tu lap (doc ra la hieu, khong can ngu canh phien nay). ' +
      'KHONG luu: noi dung file, log day du, bi mat, token, mat khau.',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Noi dung can nho, 1-3 cau, tu lap.' },
        title: { type: 'string', description: 'Tieu de ngan (tuy chon).' },
        type: { type: 'string', enum: MEMORY_TYPES, description: 'Loai bo nho (mac dinh fact).' },
        project: { type: 'string', description: `Project (mac dinh ${DEFAULT_PROJECT}).` },
        tags: { type: 'array', items: { type: 'string' }, description: 'The phan loai, vi du ["MERSOL-2295","api"].' },
        files: { type: 'array', items: { type: 'string' }, description: 'Duong dan file lien quan (tuy chon).' },
      },
      required: ['content'],
    },
  },
  {
    name: 'memory_context',
    description:
      'Nap khoi ngu canh da duoc co dac cho mot phien lam viec. Goi MOT lan o dau luot lam viec ' +
      'de lay lai nhung gi da biet thay vi doc lai toan bo lich su.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Ma phien, vi du ma ticket "MERSOL-2295".' },
        project: { type: 'string', description: `Project (mac dinh ${DEFAULT_PROJECT}).` },
      },
      required: ['sessionId'],
    },
  },
  {
    name: 'memory_recent',
    description: 'Liet ke cac bo nho gan nhat. Dung de kiem tra xem mot dieu da duoc luu chua truoc khi luu trung.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'So ban ghi (mac dinh 10).' },
        project: { type: 'string', description: `Project (mac dinh ${DEFAULT_PROJECT}).` },
      },
    },
  },
  {
    name: 'memory_health',
    description: 'Kiem tra agentmemory con song va dang ket noi engine hay khong.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function slimMemory(m = {}) {
  return {
    id: m.id,
    title: m.title,
    type: m.type,
    content: m.content,
    project: m.project,
    tags: (m.tags && m.tags.length ? m.tags : m.concepts) || [],
    strength: m.strength,
    updatedAt: m.updatedAt,
  };
}

async function callTool(name, args = {}) {
  const project = args.project || DEFAULT_PROJECT;

  switch (name) {
    case 'memory_search': {
      const q = String(args.query || '').trim();
      if (!q) throw new Error('Thieu query.');
      const data = await am('/agentmemory/search', {
        method: 'POST',
        body: {
          query: q,
          limit: args.limit || 8,
          max_tokens: args.max_tokens || DEFAULT_MAX_TOKENS,
          project,
        },
      });
      return {
        matched: data.matched_count ?? (data.results || []).length,
        tokens_used: data.tokens_used,
        excluded_by_budget: data.excluded_by_budget,
        truncated: data.truncated,
        results: (data.results || []).map(slimMemory),
      };
    }

    case 'memory_remember': {
      const content = String(args.content || '').trim();
      if (!content) throw new Error('Thieu content.');
      if (content.length > 4000) throw new Error('content qua dai (toi da 4000 ky tu). Rut gon lai.');
      const body = { content, project };
      if (args.title) body.title = args.title;
      if (args.type) {
        if (!MEMORY_TYPES.includes(args.type)) {
          throw new Error(`type khong hop le. Chon mot trong: ${MEMORY_TYPES.join(', ')}`);
        }
        body.type = args.type;
      }
      if (Array.isArray(args.tags) && args.tags.length) {
        // agentmemory luu the duoi ten `concepts`; gui ca hai cho chac.
        body.concepts = args.tags;
        body.tags = args.tags;
      }
      if (Array.isArray(args.files) && args.files.length) body.files = args.files;

      const data = await am('/agentmemory/remember', { method: 'POST', body });
      return { saved: true, memory: slimMemory(data.memory || data) };
    }

    case 'memory_context': {
      const sessionId = String(args.sessionId || '').trim();
      if (!sessionId) throw new Error('Thieu sessionId.');
      const data = await am('/agentmemory/context', {
        method: 'POST',
        body: { sessionId, project },
      });
      return { blocks: data.blocks, tokens: data.tokens, context: data.context };
    }

    case 'memory_recent': {
      const limit = args.limit || 10;
      const data = await am(`/agentmemory/memories?limit=${encodeURIComponent(limit)}`);
      const list = data.list || data.memories || data.items || [];
      return {
        count: list.length,
        memories: list
          .filter((m) => !project || !m.project || m.project === project)
          .map(slimMemory),
      };
    }

    case 'memory_health': {
      const data = await am('/agentmemory/health');
      return {
        connectionState: data?.health?.connectionState,
        circuitBreaker: data?.circuitBreaker?.state,
        alerts: data?.health?.alerts || [],
      };
    }

    default:
      throw new Error(`Tool khong ton tai: ${name}`);
  }
}

// ------------------------------------------------------------- transport ---

const PROTOCOL_VERSION = '2025-06-18';
const sessions = new Set();

const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

async function handleRpc(msg) {
  const { id, method, params } = msg;

  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'agentmemory', version: '1.0.0' },
      instructions:
        'Bo nho dai han dung chung cho cac agent. Truoc khi doc lai file lon hay lich su ticket, ' +
        'goi memory_search. Sau khi chot mot quyet dinh hay phat hien mot quy uoc, goi memory_remember. ' +
        'Dau moi luot lam viec tren mot ticket, goi memory_context voi sessionId la ma ticket.',
    });
  }

  if (method === 'ping') return rpcResult(id, {});
  if (method === 'tools/list') return rpcResult(id, { tools: TOOLS });

  if (method === 'tools/call') {
    try {
      const data = await callTool(params?.name, params?.arguments || {});
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        isError: false,
      });
    } catch (err) {
      return rpcResult(id, {
        content: [{ type: 'text', text: `Loi: ${err.message}` }],
        isError: true,
      });
    }
  }

  if (method === 'resources/list') return rpcResult(id, { resources: [] });
  if (method === 'prompts/list') return rpcResult(id, { prompts: [] });

  return rpcError(id, -32601, `Method not found: ${method}`);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 4e6) reject(new Error('Body qua lon'));
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');

  if (req.method === 'OPTIONS') return res.writeHead(204).end();

  if (url.pathname === '/health') {
    let upstream = 'unknown';
    try {
      const h = await am('/agentmemory/health');
      upstream = h?.health?.connectionState || 'ok';
    } catch (e) {
      upstream = `error: ${e.message}`;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, agentmemory: AM_URL, project: DEFAULT_PROJECT, upstream }));
  }

  if (url.pathname !== '/mcp') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'not found' }));
  }

  if (req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(': agentmemory mcp ready\n\n');
    const keepAlive = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => clearInterval(keepAlive));
    return;
  }

  if (req.method === 'DELETE') {
    const sid = req.headers['mcp-session-id'];
    if (sid) sessions.delete(sid);
    return res.writeHead(204).end();
  }

  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'method not allowed' }));
  }

  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(rpcError(null, -32700, 'Parse error')));
  }

  const batch = Array.isArray(payload) ? payload : [payload];
  const replies = [];
  let newSession = null;

  for (const msg of batch) {
    if (msg?.method === 'initialize') {
      newSession = randomUUID();
      sessions.add(newSession);
    }
    if (msg && msg.id === undefined) continue;
    replies.push(await handleRpc(msg));
  }

  const headers = { 'Content-Type': 'application/json' };
  if (newSession) headers['Mcp-Session-Id'] = newSession;

  if (!replies.length) return res.writeHead(202, headers).end();

  const out = Array.isArray(payload) ? replies : replies[0];
  const accept = String(req.headers.accept || '');
  if (accept.includes('text/event-stream') && !accept.includes('application/json')) {
    res.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write(`event: message\ndata: ${JSON.stringify(out)}\n\n`);
    return res.end();
  }

  res.writeHead(200, headers);
  res.end(JSON.stringify(out));
});

server.listen(PORT, HOST, async () => {
  console.log(`[agentmemory-mcp] MCP endpoint : http://${HOST}:${PORT}/mcp`);
  console.log(`[agentmemory-mcp] agentmemory  : ${AM_URL}`);
  console.log(`[agentmemory-mcp] Project      : ${DEFAULT_PROJECT}`);
  try {
    const h = await am('/agentmemory/health');
    console.log(`[agentmemory-mcp] Ket noi OK   : ${h?.health?.connectionState}`);
  } catch (err) {
    console.error(`[agentmemory-mcp] KHONG goi duoc agentmemory: ${err.message}`);
  }
});
