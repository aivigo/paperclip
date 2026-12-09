#!/usr/bin/env node
/**
 * MERSOL Jira MCP Server
 * ----------------------
 * MCP server (streamable HTTP) cho Jira Server/Data Center 8.13.
 * Thiet ke rieng cho pipeline SDLC cua Finviet tren Paperclip.
 *
 * PHAM VI QUYEN (co y gioi han):
 *   - DOC   : backlog board, chi tiet issue, tim kiem JQL
 *   - GHI   : them comment, them/go label trong danh sach cho phep
 *   - CAM   : doi status, sua field, tao issue, xoa bat ky thu gi
 *   - CAM   : moi project khac MERSOL
 *
 * CHAY:
 *   export JIRA_URL="https://hotro.finviet.com.vn"
 *   export JIRA_USER="viet.huynh@finviet.com.vn"
 *   export JIRA_PASSWORD="<mat khau Jira cua ban>"
 *   node mersol-jira-mcp.mjs
 *
 * Mac dinh lang nghe tai http://127.0.0.1:8848/mcp (doi bang PORT / HOST).
 * Yeu cau Node 18+ (dung fetch san co, khong can npm install).
 */

import http from 'node:http';
import { randomUUID } from 'node:crypto';

// ---------------------------------------------------------------- config ---

const JIRA_URL = (process.env.JIRA_URL || 'https://hotro.finviet.com.vn').replace(/\/+$/, '');
const JIRA_USER = process.env.JIRA_USER || '';
const JIRA_PASSWORD = process.env.JIRA_PASSWORD || '';
const PROJECT_KEY = process.env.JIRA_PROJECT_KEY || 'MERSOL';
const BOARD_ID = process.env.JIRA_BOARD_ID || '217';
const PORT = Number(process.env.PORT || 8848);
const HOST = process.env.HOST || '127.0.0.1';

/** Chi nhung label nay moi duoc them/go. Label cua team khong bi dung toi. */
const ALLOWED_LABELS = new Set([
  'AI-PIPELINE',
  'AI-BA-APPROVED',
  'AI-ARCH-APPROVED',
  'AI-PLAN-APPROVED',
  'AI-QC-PASSED',
  'AI-QC-FAILED',
  'AI-MR-OPENED',
  'AI-NEEDS-INFO',
  'AI-ESCALATED',
]);

const KEY_RE = new RegExp(`^${PROJECT_KEY}-\\d+$`);

if (!JIRA_USER || !JIRA_PASSWORD) {
  console.error('[mersol-mcp] Thieu JIRA_USER hoac JIRA_PASSWORD trong bien moi truong.');
  process.exit(1);
}

const AUTH = 'Basic ' + Buffer.from(`${JIRA_USER}:${JIRA_PASSWORD}`).toString('base64');

// ------------------------------------------------------------ jira client ---

async function jira(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${JIRA_URL}${path}`, {
    method,
    headers: {
      Authorization: AUTH,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Jira ${method} ${path} -> HTTP ${res.status}: ${text.slice(0, 400)}`);
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function assertKey(key) {
  if (typeof key !== 'string' || !KEY_RE.test(key.trim().toUpperCase())) {
    throw new Error(`Issue key khong hop le hoac khong thuoc project ${PROJECT_KEY}: ${key}`);
  }
  return key.trim().toUpperCase();
}

/** Ep moi JQL nam trong project MERSOL, du agent truyen gi di nua. */
function scopeJql(jql) {
  const extra = (jql || '').trim();
  if (!extra) return `project = ${PROJECT_KEY} ORDER BY updated DESC`;
  const orderMatch = extra.match(/\border\s+by\b/i);
  if (orderMatch) {
    const head = extra.slice(0, orderMatch.index).trim();
    const tail = extra.slice(orderMatch.index).trim();
    return head
      ? `project = ${PROJECT_KEY} AND (${head}) ${tail}`
      : `project = ${PROJECT_KEY} ${tail}`;
  }
  return `project = ${PROJECT_KEY} AND (${extra}) ORDER BY updated DESC`;
}

function slimIssue(i) {
  const f = i.fields || {};
  return {
    key: i.key,
    type: f.issuetype?.name,
    status: f.status?.name,
    statusCategory: f.status?.statusCategory?.name,
    summary: f.summary,
    labels: f.labels || [],
    assignee: f.assignee?.displayName || null,
    reporter: f.reporter?.displayName || null,
    priority: f.priority?.name || null,
    created: f.created,
    updated: f.updated,
    url: `${JIRA_URL}/browse/${i.key}`,
  };
}

// ------------------------------------------------------------------ tools ---

const TOOLS = [
  {
    name: 'mersol_backlog',
    description:
      `Liet ke issue trong backlog cua board ${BOARD_ID} (project ${PROJECT_KEY}). ` +
      'Day la nguon viec dau vao cua pipeline: US va task moi deu nam o backlog. ' +
      'Co the loc theo issue type, status va label.',
    inputSchema: {
      type: 'object',
      properties: {
        issue_type: { type: 'string', description: 'Loc theo loai, vd Story, Task, Bug, Sub-task, Epic.' },
        status: { type: 'string', description: 'Loc theo ten status, vd "To Do", "Ready-For-Dev".' },
        label: { type: 'string', description: 'Chi lay issue co label nay.' },
        without_label: { type: 'string', description: 'Loai bo issue co label nay, vd AI-BA-APPROVED.' },
        max_results: { type: 'number', description: 'So issue tra ve, mac dinh 30, toi da 100.' },
      },
    },
  },
  {
    name: 'mersol_search',
    description:
      `Tim issue bang JQL. Dieu kien luon duoc gioi han trong project ${PROJECT_KEY}, ` +
      'khong truy cap duoc project khac. Truyen phan dieu kien, vd: status = "To Do" AND labels is EMPTY.',
    inputSchema: {
      type: 'object',
      properties: {
        jql: { type: 'string', description: 'Phan dieu kien JQL, khong can viet project = ...' },
        max_results: { type: 'number', description: 'So issue tra ve, mac dinh 30, toi da 100.' },
      },
    },
  },
  {
    name: 'mersol_issue',
    description:
      'Doc chi tiet mot issue: mo ta, acceptance criteria, label, status, sub-task, issue link va toan bo comment. ' +
      'Dung truoc khi phan tich hoac review.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: `Issue key, vd ${PROJECT_KEY}-1234.` },
        max_comments: { type: 'number', description: 'So comment gan nhat tra ve, mac dinh 20.' },
      },
      required: ['key'],
    },
  },
  {
    name: 'mersol_comment',
    description:
      'Them mot comment vao issue. Day la cach duy nhat agent ghi ket qua phan tich, thiet ke, ke hoach ' +
      'hay ket qua review len Jira. Khong doi duoc status.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: `Issue key, vd ${PROJECT_KEY}-1234.` },
        body: { type: 'string', description: 'Noi dung comment. Ho tro wiki markup cua Jira Server.' },
      },
      required: ['key', 'body'],
    },
  },
  {
    name: 'mersol_add_labels',
    description:
      'Gan label cua pipeline vao issue. Chi nhan cac label: ' +
      [...ALLOWED_LABELS].join(', ') + '. Label khac se bi tu choi.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: `Issue key, vd ${PROJECT_KEY}-1234.` },
        labels: { type: 'array', items: { type: 'string' }, description: 'Danh sach label can them.' },
      },
      required: ['key', 'labels'],
    },
  },
  {
    name: 'mersol_remove_labels',
    description:
      'Go label cua pipeline khoi issue. Chi go duoc cac label do pipeline tao ra, khong dung toi label cua team.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: `Issue key, vd ${PROJECT_KEY}-1234.` },
        labels: { type: 'array', items: { type: 'string' }, description: 'Danh sach label can go.' },
      },
      required: ['key', 'labels'],
    },
  },
];

const clamp = (n, d, max) => Math.min(Math.max(Number(n) || d, 1), max);

async function callTool(name, args = {}) {
  switch (name) {
    case 'mersol_backlog': {
      const want = clamp(args.max_results, 30, 100);
      const fields = 'summary,status,issuetype,labels,assignee,reporter,priority,created,updated';
      const out = [];
      let startAt = 0;
      // Backlog co the rat dai; quet theo trang cho den khi du so luong can.
      while (out.length < want && startAt < 600) {
        const page = await jira(
          `/rest/agile/1.0/board/${BOARD_ID}/backlog?startAt=${startAt}&maxResults=100&fields=${fields}`
        );
        const issues = page.issues || [];
        if (!issues.length) break;
        for (const raw of issues) {
          const i = slimIssue(raw);
          if (args.issue_type && i.type !== args.issue_type) continue;
          if (args.status && i.status !== args.status) continue;
          if (args.label && !i.labels.includes(args.label)) continue;
          if (args.without_label && i.labels.includes(args.without_label)) continue;
          out.push(i);
          if (out.length >= want) break;
        }
        startAt += issues.length;
        if (startAt >= (page.total || 0)) break;
      }
      return { board: Number(BOARD_ID), project: PROJECT_KEY, returned: out.length, issues: out };
    }

    case 'mersol_search': {
      const want = clamp(args.max_results, 30, 100);
      const jql = scopeJql(args.jql);
      const res = await jira('/rest/api/2/search', {
        method: 'POST',
        body: {
          jql,
          maxResults: want,
          fields: ['summary', 'status', 'issuetype', 'labels', 'assignee', 'reporter', 'priority', 'created', 'updated'],
        },
      });
      return { jql, total: res.total, issues: (res.issues || []).map(slimIssue) };
    }

    case 'mersol_issue': {
      const key = assertKey(args.key);
      const maxComments = clamp(args.max_comments, 20, 100);
      const i = await jira(
        `/rest/api/2/issue/${key}?fields=summary,description,status,issuetype,labels,assignee,reporter,priority,created,updated,subtasks,issuelinks,parent,comment,duedate,components,fixVersions`
      );
      const f = i.fields || {};
      const comments = (f.comment?.comments || []).slice(-maxComments).map((c) => ({
        author: c.author?.displayName,
        created: c.created,
        body: c.body,
      }));
      return {
        ...slimIssue(i),
        description: f.description || null,
        components: (f.components || []).map((c) => c.name),
        fixVersions: (f.fixVersions || []).map((v) => v.name),
        duedate: f.duedate || null,
        parent: f.parent ? { key: f.parent.key, summary: f.parent.fields?.summary } : null,
        subtasks: (f.subtasks || []).map((s) => ({
          key: s.key,
          summary: s.fields?.summary,
          status: s.fields?.status?.name,
        })),
        links: (f.issuelinks || []).map((l) => ({
          type: l.type?.name,
          inward: l.inwardIssue?.key,
          outward: l.outwardIssue?.key,
        })),
        comment_count: f.comment?.total ?? comments.length,
        comments,
      };
    }

    case 'mersol_comment': {
      const key = assertKey(args.key);
      const body = String(args.body || '').trim();
      if (!body) throw new Error('Comment rong.');
      const res = await jira(`/rest/api/2/issue/${key}/comment`, { method: 'POST', body: { body } });
      return { ok: true, key, comment_id: res?.id, url: `${JIRA_URL}/browse/${key}` };
    }

    case 'mersol_add_labels':
    case 'mersol_remove_labels': {
      const key = assertKey(args.key);
      const labels = (Array.isArray(args.labels) ? args.labels : [args.labels])
        .filter(Boolean)
        .map((l) => String(l).trim());
      if (!labels.length) throw new Error('Danh sach label rong.');
      const bad = labels.filter((l) => !ALLOWED_LABELS.has(l));
      if (bad.length) {
        throw new Error(
          `Label khong duoc phep: ${bad.join(', ')}. Chi dung: ${[...ALLOWED_LABELS].join(', ')}`
        );
      }
      const op = name === 'mersol_add_labels' ? 'add' : 'remove';
      await jira(`/rest/api/2/issue/${key}`, {
        method: 'PUT',
        body: { update: { labels: labels.map((l) => ({ [op]: l })) } },
      });
      const after = await jira(`/rest/api/2/issue/${key}?fields=labels`);
      return { ok: true, key, operation: op, labels: after.fields?.labels || [] };
    }

    default:
      throw new Error(`Tool khong ton tai: ${name}`);
  }
}

// -------------------------------------------------------------- mcp layer ---

const PROTOCOL_VERSION = '2025-06-18';
const sessions = new Set();

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}
function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

async function handleRpc(msg) {
  const { id, method, params } = msg;

  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'mersol-jira', version: '1.0.0' },
      instructions:
        `Jira ${PROJECT_KEY} (board ${BOARD_ID}) cho pipeline SDLC. ` +
        'Chi doc issue, them comment va gan label pipeline. Khong doi status, khong tao hay xoa issue.',
    });
  }

  if (method === 'ping') return rpcResult(id, {});
  if (method === 'tools/list') return rpcResult(id, { tools: TOOLS });

  if (method === 'tools/call') {
    const toolName = params?.name;
    try {
      const data = await callTool(toolName, params?.arguments || {});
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
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, jira: JIRA_URL, project: PROJECT_KEY, board: BOARD_ID }));
  }

  if (url.pathname !== '/mcp') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'not found' }));
  }

  // Mot so client mo SSE stream truoc; giu ket noi mo, server khong day event.
  if (req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(': mersol-jira mcp ready\n\n');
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
    // Notification (khong co id) thi khong tra loi.
    if (msg && msg.id === undefined) continue;
    replies.push(await handleRpc(msg));
  }

  const headers = { 'Content-Type': 'application/json' };
  if (newSession) headers['Mcp-Session-Id'] = newSession;

  if (!replies.length) return res.writeHead(202, headers).end();

  const out = Array.isArray(payload) ? replies : replies[0];
  const accept = String(req.headers.accept || '');
  // Neu client chi chap nhan SSE thi boc ket qua trong mot event.
  if (accept.includes('text/event-stream') && !accept.includes('application/json')) {
    res.writeHead(200, {
      ...headers,
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
    });
    res.write(`event: message\ndata: ${JSON.stringify(out)}\n\n`);
    return res.end();
  }

  res.writeHead(200, headers);
  res.end(JSON.stringify(out));
});

server.listen(PORT, HOST, async () => {
  console.log(`[mersol-mcp] MCP endpoint : http://${HOST}:${PORT}/mcp`);
  console.log(`[mersol-mcp] Jira         : ${JIRA_URL}`);
  console.log(`[mersol-mcp] Project      : ${PROJECT_KEY} (board ${BOARD_ID})`);
  console.log(`[mersol-mcp] Tai khoan    : ${JIRA_USER}`);
  try {
    const me = await jira('/rest/api/2/myself');
    console.log(`[mersol-mcp] Dang nhap OK : ${me.displayName || me.name}`);
  } catch (err) {
    console.error(`[mersol-mcp] KHONG dang nhap duoc Jira: ${err.message}`);
  }
});
