// Local test server: in-memory Postgres + the Netlify functions + static files.
// Usage: node tools/local-server.mjs [port]
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";
import { NetlifyDB } from "@netlify/database-dev";

const root = new URL("..", import.meta.url).pathname;
if (existsSync(join(root, ".env")))
  for (const line of readFileSync(join(root, ".env"), "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }

const db = new NetlifyDB({ logger: () => {} });
process.env.NETLIFY_DB_URL = await db.start();
await db.applyMigrations(join(root, "netlify/database/migrations"));
globalThis.Netlify = { env: { get: (k) => process.env[k] } };

const port = Number(process.argv[2] || 8888);
process.env.SITE_URL ||= `http://localhost:${port}`;

// Minimal stand-in for URLPattern (not in Node 22): supports :param segments.
class Pattern {
  constructor(path) {
    this.keys = [];
    this.re = new RegExp("^" + path.replace(/:(\w+)/g, (_, k) => (this.keys.push(k), "([^/]+)")) + "$");
  }
  test(url) { return this.re.test(url.pathname); }
  exec(url) {
    const m = url.pathname.match(this.re);
    return { pathname: { groups: Object.fromEntries(this.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) } };
  }
}
const fns = [];
for (const name of ["boards", "claim", "order", "waitlist", "admin", "venmo-email", "hourly", "share"]) {
  const mod = await import(join(root, "netlify/functions", `${name}.mjs`));
  const paths = [].concat(mod.config?.path ?? []);
  for (const p of paths) fns.push({ name, pattern: new Pattern(p), handler: mod.default });
  if (name === "hourly") fns.push({ name, pattern: new Pattern("/__hourly"), handler: mod.default });
}

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".png": "image/png" };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const fn = fns.find((f) => f.pattern.test(url));
  if (fn) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const params = fn.pattern.exec(url).pathname.groups;
    const waits = [];
    const context = { params, site: { url: process.env.SITE_URL }, waitUntil: (p) => waits.push(p) };
    try {
      const out = (await fn.handler(request, context)) ?? new Response(null, { status: 204 });
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(Buffer.from(await out.arrayBuffer()));
    } catch (e) {
      console.error(e);
      res.writeHead(500).end(String(e));
    }
    await Promise.allSettled(waits);
    return;
  }
  let path = url.pathname === "/" ? "/index.html" : url.pathname;
  try {
    const body = await readFile(join(root, "public", path));
    res.writeHead(200, { "content-type": types[extname(path)] || "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(port, () => console.log(`Local squares site on http://localhost:${port}`));
