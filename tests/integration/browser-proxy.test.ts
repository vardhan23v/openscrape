import http from "node:http";
import net from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SafeBrowserProxy } from "@openscrape/browser";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

function httpThroughProxy(
  proxyPort: number,
  targetUrl: string,
): Promise<{ statusCode: number; body: string }> {
  const target = new URL(targetUrl);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: proxyPort,
        method: "GET",
        path: targetUrl,
        headers: { host: target.host },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            statusCode: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });
}

function connectThroughProxy(
  proxyPort: number,
  authority: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port: proxyPort }, () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    let data = "";
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(data);
    }, 1000);
    socket.on("data", (chunk) => {
      data += chunk.toString("utf8");
      if (data.includes("\r\n\r\n")) {
        clearTimeout(timer);
        socket.destroy();
        resolve(data);
      }
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

let fixture: FixtureServer;

beforeAll(async () => {
  fixture = await startFixtureServer();
});

afterAll(async () => {
  await fixture?.close();
});

describe("browser egress proxy", () => {
  it("refuses private addresses when private networking is disabled", async () => {
    const proxy = new SafeBrowserProxy({
      allowPrivateNetwork: false,
      allowedPorts: [fixture.port],
    });
    const port = await proxy.start();
    try {
      const response = await httpThroughProxy(port, `${fixture.baseUrl}/about`);
      expect(response.statusCode).toBe(403);
      const tunnel = await connectThroughProxy(port, `127.0.0.1:${fixture.port}`);
      expect(tunnel).toContain("403");
    } finally {
      await proxy.close();
    }
  });

  it("pins allowed requests to the vetted address", async () => {
    const proxy = new SafeBrowserProxy({
      allowPrivateNetwork: true,
      allowedPorts: [fixture.port],
    });
    const port = await proxy.start();
    try {
      const response = await httpThroughProxy(port, `${fixture.baseUrl}/about`);
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("Fixture");
    } finally {
      await proxy.close();
    }
  });

  it("enforces the port allowlist before connecting", async () => {
    const proxy = new SafeBrowserProxy({
      allowPrivateNetwork: true,
      allowedPorts: [fixture.port + 1],
    });
    const port = await proxy.start();
    try {
      const response = await httpThroughProxy(port, `${fixture.baseUrl}/about`);
      expect(response.statusCode).toBe(403);
    } finally {
      await proxy.close();
    }
  });
});
