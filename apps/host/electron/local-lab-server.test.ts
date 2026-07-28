import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { io, type Socket } from "socket.io-client";
import { afterEach, describe, expect, it } from "vitest";
import {
  LocalLabServer,
  selectLanAddress,
  type LocalLabInfo
} from "./local-lab-server.js";

const sockets: Socket[] = [];
const servers: LocalLabServer[] = [];
const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.disconnect();
  for (const server of servers.splice(0)) await server.stop();
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

function interfaceEntry(address: string) {
  return {
    address,
    netmask: "255.255.255.0",
    family: "IPv4" as const,
    mac: "00:11:22:33:44:55",
    internal: false,
    cidr: `${address}/24`
  };
}

async function jsonRequest<T>(
  url: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers
    }
  });
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body;
}

function nextEvent<T>(socket: Socket, event: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 3000);
    socket.once(event, (value: T) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

async function connectSocket(info: LocalLabInfo, token: string): Promise<Socket> {
  const socket = io(info.studentUrl, {
    path: "/api/socket.io",
    auth: { token },
    transports: ["websocket"]
  });
  sockets.push(socket);
  await nextEvent(socket, "connect");
  return socket;
}

describe("selectLanAddress", () => {
  it("prefers a physical Ethernet adapter over virtual and wireless adapters", () => {
    const address = selectLanAddress({
      "vEthernet (WSL)": [interfaceEntry("172.22.16.1")],
      "Wi-Fi": [interfaceEntry("192.168.1.30")],
      Ethernet: [interfaceEntry("10.20.30.40")]
    });
    expect(address).toBe("10.20.30.40");
  });

  it("returns null when no private IPv4 interface is available", () => {
    expect(
      selectLanAddress({
        Ethernet: [
          { ...interfaceEntry("169.254.10.20"), internal: false }
        ]
      })
    ).toBeNull();
  });
});

describe("LocalLabServer", () => {
  it("serves the student app and relays an approved control event over the LAN socket", async () => {
    const root = await mkdtemp(join(tmpdir(), "access-os-local-lab-"));
    temporaryDirectories.push(root);
    await writeFile(
      join(root, "index.html"),
      "<!doctype html><title>Local student</title><main>Student LAN app</main>",
      "utf8"
    );
    const server = new LocalLabServer(root);
    servers.push(server);
    const info = await server.start({
      professorName: "Prof. Sharma",
      address: "127.0.0.1",
      port: 0
    });

    const studentPage = await fetch(info.studentUrl);
    expect(await studentPage.text()).toContain("Student LAN app");
    expect(
      await jsonRequest<{ service: string }>(`${info.apiBaseUrl}/health`)
    ).toEqual(expect.objectContaining({ service: "access-os-local-lab" }));

    const created = await jsonRequest<{ session: { id: string; roomCode: string } }>(
      `${info.apiBaseUrl}/sessions`,
      { method: "POST" },
      info.professorToken
    );
    const joined = await jsonRequest<{
      token: string;
      participant: { id: string };
    }>(`${info.apiBaseUrl}/sessions/join`, {
      method: "POST",
      body: JSON.stringify({
        roomCode: created.session.roomCode,
        firstName: "Maya"
      })
    });

    const hostSocket = await connectSocket(info, info.professorToken);
    hostSocket.emit("subscribe-session", created.session.id);
    const studentSocket = await connectSocket(info, joined.token);

    const requestCreated = nextEvent<{
      id: string;
      participantId: string;
    }>(hostSocket, "request.created");
    await jsonRequest(
      `${info.apiBaseUrl}/sessions/${created.session.id}/requests`,
      { method: "POST" },
      joined.token
    );
    const accessRequest = await requestCreated;

    const grantUpdated = nextEvent<{
      id: string;
      participantId: string;
      status: string;
    }>(studentSocket, "grant.updated");
    await jsonRequest(
      `${info.apiBaseUrl}/requests/${accessRequest.id}/decision`,
      {
        method: "POST",
        body: JSON.stringify({ decision: "allow" })
      },
      info.professorToken
    );
    const grant = await grantUpdated;
    expect(grant.status).toBe("active");

    const relayed = nextEvent<{
      channel: string;
      event: { type: string; grantId: string };
    }>(hostSocket, "control.input");
    studentSocket.emit("control.input", {
      channel: "control",
      event: {
        type: "key",
        grantId: grant.id,
        participantId: joined.participant.id,
        sequence: 0,
        sentAt: Date.now(),
        code: "KeyA",
        key: "a",
        action: "down",
        repeat: false
      }
    });
    expect(await relayed).toEqual(
      expect.objectContaining({
        channel: "control",
        event: expect.objectContaining({
          type: "key",
          grantId: grant.id
        })
      })
    );
  });
});
