/**
 * 客户风险体检报告生成器 · 后端
 * 只用 Node 标准库：没有依赖，克隆下来就能跑。
 * 密钥只从环境变量读，仓库里不出现密钥字面值。
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeRisk } from './lib/metrics.js';
import { explainWithModel, readConfig } from './lib/llm.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

async function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath.replace(/^\/+/, ''));
  const file = path.join(PUBLIC, rel);
  // 防目录穿越：最终路径必须还在 public 里
  if (!file.startsWith(PUBLIC + path.sep) && file !== PUBLIC) {
    res.writeHead(403).end('禁止访问');
    return;
  }
  try {
    const body = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('没有这个文件');
  }
}

function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new RangeError('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

async function handleReport(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    return json(res, 400, { error: '请求体不是合法的 JSON' });
  }

  let risk;
  try {
    risk = computeRisk(payload);
  } catch (err) {
    return json(res, 400, { error: err.message });
  }

  const model = await explainWithModel(risk, readConfig());
  return json(res, 200, {
    calc: risk,
    narrative: model.ok ? model.text : null,
    model: model.ok ? { ok: true, name: model.model } : { ok: false, error: model.error },
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'POST' && url.pathname === '/api/report') {
    return handleReport(req, res);
  }
  if (req.method === 'GET' && url.pathname === '/api/health') {
    const cfg = readConfig();
    return json(res, 200, { ok: true, modelConfigured: Boolean(cfg.apiKey), model: cfg.model });
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(res, url.pathname);
  }
  res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' }).end('不支持的请求方法');
});

server.listen(PORT, () => {
  const cfg = readConfig();
  console.log(`客户风险体检助手已启动：http://localhost:${PORT}`);
  console.log(cfg.apiKey ? `大模型：${cfg.model}（已配置密钥）` : '大模型：未配置 DEEPSEEK_API_KEY，只显示规则计算结果');
});
