import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const TYPES = { js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", gif: "image/gif", mp4: "video/mp4", html: "text/html" };
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

async function certificate() {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "crystal-cert-"));
  const [key, cert] = ["key.pem", "cert.pem"].map(name => path.join(folder, name));
  await run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=crystal.test"]);
  const pair = { key: await fs.readFile(key), cert: await fs.readFile(cert) };
  await fs.rm(folder, { recursive: true, force: true });
  return pair;
}

const listen = (server, port = 0) => new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(port, "127.0.0.1", () => resolve(server.address().port));
});

export async function serve() {
  const pages = new Map();
  const hits = [];

  const answer = async (request, response) => {
    const host = request.headers.host.replace(/:\d+$/, "");
    const url = new URL(request.url, `http://${host}`);
    hits.push(`${host}${request.url}`);
    const page = pages.get(host + url.pathname) ?? pages.get(`${host}/*`);
    const extension = url.pathname.split(".").at(-1);
    let body = page;
    let headers = {};
    if (typeof body === "function") body = await body(url, request);
    if (body && typeof body === "object" && !Buffer.isBuffer(body)) ({ body, headers = {} } = body);
    if (body === undefined) body = extension === "png" ? PIXEL : extension === "js" ? `(self.loaded ??= []).push(${JSON.stringify(host + url.pathname)});` : "";
    const type = TYPES[extension] ?? "text/html";
    response.writeHead(200, { "content-type": `${type}${type.startsWith("text/") ? "; charset=utf-8" : ""}`, "access-control-allow-origin": "*", "cache-control": "no-store", ...headers });
    response.end(body);
  };

  const plain = http.createServer(answer);
  const secure = https.createServer(await certificate(), answer);
  const [port, securePort] = [await listen(plain), await listen(secure)];
  return {
    port,
    securePort,
    hits,
    page: (address, body) => pages.set(address, body),
    asked: text => hits.some(hit => hit.includes(text)),
    forget: () => hits.splice(0),
    close: () => {
      for (const server of [plain, secure]) {
        server.closeAllConnections();
        server.close();
      }
    },
  };
}
