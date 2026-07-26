export type BridgeMessage =
  | { type: "ready" }
  | { type: "localInput"; device: "mouse" | "keyboard"; at: number }
  | { type: "error"; message: string };

export function parseBridgeMessage(line: string): BridgeMessage {
  const value: unknown = JSON.parse(line);
  if (!value || typeof value !== "object") {
    throw new Error("Bridge message must be an object");
  }

  const message = value as Record<string, unknown>;
  if (message.type === "ready") return { type: "ready" };
  if (
    message.type === "localInput" &&
    (message.device === "mouse" || message.device === "keyboard") &&
    typeof message.at === "number" &&
    Number.isFinite(message.at)
  ) {
    return {
      type: "localInput",
      device: message.device,
      at: message.at
    };
  }
  if (message.type === "error" && typeof message.message === "string") {
    return { type: "error", message: message.message };
  }
  throw new Error("Bridge message does not match the protocol");
}
