// Production web server: static dist/client + TanStack Start fetch handler.
// Replaces `vite preview` for hosting: zero framework deps at runtime,
// plain node:http. Static files stream from disk with immutable caching for
// hashed assets; everything else goes to the SSR bundle (same entry the
// workerd deploy uses — the bundle is platform-neutral).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

const entry = await import("./dist/server/index.js");
const fetchFn = entry?.default?.fetch ?? entry?.default;
if (typeof fetchFn !== "function") {
  throw new Error("server bundle has no fetch handler");
}

const CLIENT_DIR = join(process.cwd(), "dist", "client") + sep;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json",
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  try {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    } catch {
      res.statusCode = 400;
      res.end("bad request");
      return;
    }
    if (req.method === "GET" || req.method === "HEAD") {
      const rel = normalize(pathname.replace(/^\/+/, "") || "index.html");
      const file = join(CLIENT_DIR, rel);
      if (file.startsWith(CLIENT_DIR)) {
        try {
          const data = await readFile(file);
          const immutable = rel.startsWith("assets" + sep);
          res.writeHead(200, {
            "content-type": MIME[extname(file)] ?? "application/octet-stream",
            "cache-control": immutable ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate",
          });
          res.end(req.method === "HEAD" ? undefined : data);
          return;
        } catch {
          /* not a static file — fall through to the app handler */
        }
      }
    }

    const host = req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost";
    const proto = String(req.headers["x-forwarded-proto"] ?? "https").split(",")[0];
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) {
        for (const x of v) headers.append(k, x);
      } else {
        headers.set(k, v);
      }
    }
    let body;
    if (req.method !== "GET" && req.method !== "HEAD") {
      const buf = await readBody(req);
      if (buf.length) body = buf;
    }
    const response = await fetchFn(new Request(new URL(req.url ?? "/", `${proto}://${host}`), { method: req.method, headers, body }));
    res.statusCode = response.status;
    response.headers.forEach((v, k) => {
      const name = k.toLowerCase();
      if (name === "content-encoding" || name === "content-length" || name === "transfer-encoding") return;
      res.setHeader(k, v);
    });
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    res.statusCode = 500;
    res.end(`server error: ${String(e?.message ?? e).slice(0, 200)}`);
  }
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => console.log(`[web] listening on :${port}`));
