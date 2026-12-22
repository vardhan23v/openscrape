import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import { lookup } from "node:dns/promises";
import {
  validateUrlForFetch,
  type UrlSecurityOptions,
} from "@openscrape/shared";

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function splitAuthority(authority: string): { hostname: string; port: number } | null {
  const trimmed = authority.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end < 0) return null;
    const hostname = trimmed.slice(1, end);
    const rest = trimmed.slice(end + 1);
    const port = rest.startsWith(":") ? Number(rest.slice(1)) : 443;
    return Number.isInteger(port) && port > 0 && port <= 65535 ? { hostname, port } : null;
  }
  const colon = trimmed.lastIndexOf(":");
  if (colon < 0) return { hostname: trimmed, port: 443 };
  const hostname = trimmed.slice(0, colon);
  const port = Number(trimmed.slice(colon + 1));
  return hostname && Number.isInteger(port) && port > 0 && port <= 65535
    ? { hostname, port }
    : null;
}

async function resolveAddresses(
  hostname: string,
  port: number,
  options: UrlSecurityOptions,
): Promise<string[]> {
  const host = hostname.startsWith("[")
    ? hostname
    : hostname.includes(":")
      ? `[${hostname}]`
      : hostname;
  // `validateUrlForFetch` returns the addresses it already vetted. When the
  // caller explicitly allows private networking it short-circuits without
  // resolving, so resolve here (no security decision is being made then).
  const validated = await validateUrlForFetch(`https://${host}:${port}/`, options);
  if (validated.addresses.length > 0) return validated.addresses;
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
}

/**
 * A local forward proxy used as the browser's only network path.
 *
 * Chromium resolves hostnames itself, which makes `route()`-based validation a
 * DNS-rebinding TOCTOU: the guard can approve a public address and the browser
 * can then connect to a private one. Routing every request through this proxy
 * means the vetted IP is exactly the IP the proxy connects to.
 */
export class SafeBrowserProxy {
  private server: http.Server | null = null;
  private port = 0;
  private readonly sockets = new Set<net.Socket>();

  constructor(private readonly options: UrlSecurityOptions = {}) {}

  get listeningPort(): number {
    return this.port;
  }

  async start(): Promise<number> {
    if (this.server) return this.port;
    const server = http.createServer((request, response) => {
      void this.handleRequest(request, response).catch(() => response.destroy());
    });
    server.on("connect", (request, socket, head) => {
      void this.handleConnect(request, socket, head).catch(() => socket.destroy());
    });
    server.on("connection", (socket) => {
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
    });
    server.on("clientError", (_error, socket) => {
      socket.destroy();
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("Browser proxy did not bind to a TCP port");
    }
    this.server = server;
    this.port = address.port;
    return this.port;
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.port = 0;
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  private reject(socket: Duplex, status: number, reason: string): void {
    if (socket.destroyed) return;
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
  }

  private async handleConnect(
    request: http.IncomingMessage,
    clientSocket: Duplex,
    head: Buffer,
  ): Promise<void> {
    const authority = splitAuthority(request.url ?? "");
    if (!authority) {
      this.reject(clientSocket, 400, "Bad Request");
      return;
    }
    let addresses: string[];
    try {
      addresses = await resolveAddresses(authority.hostname, authority.port, this.options);
    } catch {
      this.reject(clientSocket, 403, "Forbidden");
      return;
    }
    if (addresses.length === 0) {
      this.reject(clientSocket, 403, "Forbidden");
      return;
    }

    let upstream: net.Socket | null = null;
    for (const address of addresses) {
      const candidate = net.connect({ host: address, port: authority.port });
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            candidate.destroy(new Error("Proxy upstream connect timed out"));
          }, 10_000);
          candidate.once("connect", () => {
            clearTimeout(timer);
            resolve();
          });
          candidate.once("error", (error) => {
            clearTimeout(timer);
            reject(error);
          });
        });
        upstream = candidate;
        break;
      } catch {
        candidate.destroy();
      }
    }
    if (!upstream) {
      this.reject(clientSocket, 502, "Bad Gateway");
      return;
    }

    this.sockets.add(upstream);
    upstream.on("close", () => this.sockets.delete(upstream!));
    clientSocket.on("error", () => upstream?.destroy());
    upstream.on("error", () => clientSocket.destroy());

    clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  }

  private async handleRequest(
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    const raw = request.url ?? "";
    let target: URL;
    try {
      target = new URL(raw);
    } catch {
      this.rejectHttp(response, 400, "Bad Request");
      return;
    }
    if (target.protocol !== "http:") {
      this.rejectHttp(response, 400, "Bad Request");
      return;
    }
    let addresses: string[];
    try {
      addresses = await resolveAddresses(
        target.hostname.replace(/^\[|\]$/g, ""),
        Number(target.port || 80),
        this.options,
      );
    } catch {
      this.rejectHttp(response, 403, "Forbidden");
      return;
    }
    if (addresses.length === 0) {
      this.rejectHttp(response, 403, "Forbidden");
      return;
    }

    const headers: Record<string, string | string[]> = {};
    for (const [key, value] of Object.entries(request.headers)) {
      if (value === undefined) continue;
      if (HOP_BY_HOP.has(key.toLowerCase())) continue;
      headers[key] = value;
    }
    headers.host = target.host;

    const port = Number(target.port || 80);
    let upstream: http.ClientRequest | null = null;
    for (const address of addresses) {
      try {
        upstream = await this.makeUpstreamRequest(address, port, target, request, headers, response);
        break;
      } catch {
        // try the next vetted address
      }
    }
    if (!upstream) {
      this.rejectHttp(response, 502, "Bad Gateway");
      return;
    }
    request.pipe(upstream);
  }

  private makeUpstreamRequest(
    address: string,
    port: number,
    target: URL,
    request: http.IncomingMessage,
    headers: Record<string, string | string[]>,
    response: http.ServerResponse,
  ): Promise<http.ClientRequest> {
    return new Promise((resolve, reject) => {
      const upstream = http.request({
        host: address,
        port,
        method: request.method,
        path: `${target.pathname}${target.search}`,
        headers,
        setHost: false,
        agent: false,
        timeout: 10_000,
      });
      upstream.once("timeout", () => upstream.destroy(new Error("Proxy upstream timed out")));
      upstream.once("response", (upstreamResponse) => {
        const responseHeaders: Record<string, string | string[]> = {};
        for (const [key, value] of Object.entries(upstreamResponse.headers)) {
          if (value === undefined) continue;
          if (key.toLowerCase() === "transfer-encoding") continue;
          responseHeaders[key] = value;
        }
        response.writeHead(upstreamResponse.statusCode ?? 502, responseHeaders);
        upstreamResponse.pipe(response);
        upstreamResponse.on("error", () => response.destroy());
      });
      upstream.once("upgrade", (upstreamResponse, upstreamSocket, upstreamHead) => {
        const socket = response.socket;
        if (!socket) {
          upstreamSocket.destroy();
          return;
        }
        const lines = [`HTTP/1.1 101 Switching Protocols`];
        for (let index = 0; index < upstreamResponse.rawHeaders.length; index += 2) {
          lines.push(
            `${upstreamResponse.rawHeaders[index]}: ${upstreamResponse.rawHeaders[index + 1]}`,
          );
        }
        socket.write(`${lines.join("\r\n")}\r\n\r\n`);
        if (upstreamHead.length > 0) socket.write(upstreamHead);
        this.sockets.add(upstreamSocket);
        upstreamSocket.on("close", () => this.sockets.delete(upstreamSocket));
        upstreamSocket.pipe(socket);
        socket.pipe(upstreamSocket);
        resolve(upstream);
      });
      upstream.once("error", reject);
      upstream.once("socket", (socket) => {
        socket.once("connect", () => resolve(upstream));
      });
      request.on("error", () => upstream.destroy());
    });
  }

  private rejectHttp(response: http.ServerResponse, status: number, _reason: string): void {
    if (response.headersSent) {
      response.destroy();
      return;
    }
    response.writeHead(status, { connection: "close", "content-length": "0" });
    response.end();
  }
}
