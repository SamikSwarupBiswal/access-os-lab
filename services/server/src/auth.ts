import { createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "./config.js";

export interface AccessClaims extends jwt.JwtPayload {
  sub: string;
  role: "professor" | "student";
  name?: string;
  email?: string;
  sessionId?: string;
  participantId?: string;
}

export interface AuthenticatedRequest extends Request {
  access?: AccessClaims;
}

export function signProfessorToken(
  professorId: string,
  name: string,
  email?: string
): string {
  return jwt.sign({ role: "professor", name, ...(email ? { email } : {}) }, config.JWT_SECRET, {
    subject: professorId,
    expiresIn: "12h",
    issuer: "access-os"
  });
}

export function signStudentToken(
  userId: string,
  sessionId: string,
  participantId: string
): string {
  return jwt.sign(
    { role: "student", sessionId, participantId },
    config.JWT_SECRET,
    { subject: userId, expiresIn: "8h", issuer: "access-os" }
  );
}

export function verifyToken(token: string): AccessClaims {
  return jwt.verify(token, config.JWT_SECRET, {
    issuer: "access-os"
  }) as AccessClaims;
}

export function requireAuth(
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction
): void {
  const value = request.headers.authorization;
  if (!value?.startsWith("Bearer ")) {
    response.status(401).json({ error: "Authentication required" });
    return;
  }
  try {
    request.access = verifyToken(value.slice(7));
    next();
  } catch {
    response.status(401).json({ error: "Session expired or invalid" });
  }
}

export function requireRole(role: AccessClaims["role"]) {
  return (request: AuthenticatedRequest, response: Response, next: NextFunction): void => {
    if (request.access?.role !== role) {
      response.status(403).json({ error: `${role} access required` });
      return;
    }
    next();
  };
}

export function createOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
