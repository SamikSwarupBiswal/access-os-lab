import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";

process.env.NODE_ENV = "test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017";
process.env.MONGODB_DATABASE = "access_os_test";
process.env.JWT_SECRET = "test-secret-that-is-at-least-32-characters";
process.env.PUBLIC_API_URL = "http://127.0.0.1";
process.env.CLIENT_ORIGINS = "https://student.example";

describe("Socket.IO transport", () => {
  const closeCallbacks: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await Promise.all(closeCallbacks.splice(0).map((close) => close()));
  });

  it("handles the polling handshake before the Express fallback", async () => {
    const { createApplication } = await import("./app.js");
    const server = createServer();
    const { hub } = createApplication(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closeCallbacks.push(
      () =>
        new Promise<void>((resolve) => {
          hub.io.close(() => resolve());
        })
    );

    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Server did not bind");
    const response = await fetch(
      `http://127.0.0.1:${address.port}/socket.io/?EIO=4&transport=polling`,
      { headers: { Origin: "https://student.example" } }
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(
      "https://student.example"
    );
    expect(await response.text()).toContain('"sid"');
  });
});
