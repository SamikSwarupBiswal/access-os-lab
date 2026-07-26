import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(8080),
  MONGODB_URI: z.string().min(1),
  MONGODB_DATABASE: z.string().default("access_os"),
  JWT_SECRET: z.string().min(32),
  PUBLIC_API_URL: z.string().url(),
  CLIENT_ORIGINS: z.string().min(1),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z
    .string()
    .default("false")
    .transform((value) => value === "true"),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().default("Access OS <no-reply@localhost>"),
  PROFESSOR_EMAIL_ALLOWLIST: z.string().optional(),
  PROFESSOR_NAME_ALLOWLIST: z.string().optional(),
  PROFESSOR_ACCESS_CODE: z.string().min(8).max(128).optional()
});

export const config = schema.parse(process.env);
export const clientOrigins = config.CLIENT_ORIGINS.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
if (!clientOrigins.includes("null")) clientOrigins.push("null");
export const professorAllowlist = new Set(
  (config.PROFESSOR_EMAIL_ALLOWLIST ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
);
export const professorNameAllowlist = new Set(
  (config.PROFESSOR_NAME_ALLOWLIST ?? "")
    .split(",")
    .map((name) =>
      name.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US")
    )
    .filter(Boolean)
);
