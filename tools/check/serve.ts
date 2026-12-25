import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { gzipSync } from "node:zlib";

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
};

/** 把資料夾當成網站跑起來。文字檔會壓縮，跟正式主機一樣，量到的速度才接近真實情況。 */
export async function serve(folder: string) {
  const root = path.resolve(folder);
  const server = createServer(async (request, response) => {
    const found = await load(root, request.url!).catch(() => null); // 路徑寫錯、檔案不存在，都回 404
    if (!found) return void response.writeHead(404).end();
    const isText = /text|json|svg/.test(found.type);
    response.writeHead(200, { "content-type": found.type, ...(isText && { "content-encoding": "gzip" }) });
    response.end(isText ? gzipSync(found.body) : found.body);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    stop() {
      server.close();
      server.closeAllConnections();
    },
  };
}

async function load(root: string, address: string) {
  const location = decodeURIComponent(new URL(address, "http://localhost").pathname);
  const file = path.join(root, location.endsWith("/") ? `${location}index.html` : location);
  if (!file.startsWith(root + path.sep)) throw new Error(`${location} 在網站外面`);
  return { body: await readFile(file), type: contentTypes[path.extname(file)] ?? "application/octet-stream" };
}
