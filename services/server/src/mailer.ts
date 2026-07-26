import nodemailer from "nodemailer";
import { config } from "./config.js";

const transport =
  config.SMTP_HOST && config.SMTP_USER && config.SMTP_PASSWORD
    ? nodemailer.createTransport({
        host: config.SMTP_HOST,
        port: config.SMTP_PORT,
        secure: config.SMTP_SECURE,
        auth: {
          user: config.SMTP_USER,
          pass: config.SMTP_PASSWORD
        }
      })
    : null;

export async function sendMagicLink(email: string, link: string): Promise<void> {
  if (!transport) {
    if (config.NODE_ENV === "production") {
      throw new Error("SMTP is not configured");
    }
    console.info(`[development magic link] ${link}`);
    return;
  }
  await transport.sendMail({
    from: config.SMTP_FROM,
    to: email,
    subject: "Sign in to Access OS Professor",
    text: `Open this one-time link on the professor laptop:\n\n${link}\n\nThe link expires in 15 minutes.`,
    html: `<p>Open this one-time link on the professor laptop:</p><p><a href="${link}">Sign in to Access OS</a></p><p>This link expires in 15 minutes.</p>`
  });
}
