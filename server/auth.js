// Benutzer-Authentifizierung: Registrierung, Login, Session-Cookie.
// Bewusst ohne externe Abhängigkeiten – Node-Standard-Crypto (scrypt) genügt.
import crypto from "node:crypto";
import { db } from "./db.js";

const SESSION_TTL_MS = 30 * 24 * 3600_000; // 30 Tage
const COOKIE_NAME = "wr_session";

// ---------------------------------------------------------------- Passwörter

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password, stored) {
  try {
    const [, saltHex, hashHex] = String(stored).split("$");
    if (!saltHex || !hashHex) return false;
    const hash = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 64);
    const expected = Buffer.from(hashHex, "hex");
    return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- Validierung

export function validateCredentials(username, password) {
  if (typeof username !== "string" || typeof password !== "string") {
    return "Bitte Benutzername und Passwort übergeben.";
  }
  const name = username.trim();
  if (!/^[\wÄÖÜäöüß .-]{3,30}$/.test(name)) {
    return "Benutzername: 3–30 Zeichen (Buchstaben, Zahlen, _ . - Leerzeichen).";
  }
  if (password.length < 8) return "Passwort muss mindestens 8 Zeichen haben.";
  if (password.length > 200) return "Passwort zu lang.";
  return null;
}

// ---------------------------------------------------------------- Sessions

export function createSession(userId, res) {
  const token = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  db.prepare(
    "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).run(token, userId, now, now + SESSION_TTL_MS);
  // Secure-Flag nur über TLS, damit das Cookie bei HTTP-Betrieb erhalten bleibt
  const secure = res.socket?.encrypted ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure}`
  );
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

/** Liefert { id, username } oder null; verlängert gültige Sessions automatisch. */
export function getSessionUser(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const session = db.prepare("SELECT * FROM sessions WHERE token = ?").get(token);
  if (!session) return null;
  if (session.expires_at < Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
    return null;
  }
  const user = db.prepare("SELECT id, username, is_admin FROM users WHERE id = ?").get(session.user_id);
  if (!user) return null;
  // Sliding Expiration
  db.prepare("UPDATE sessions SET expires_at = ? WHERE token = ?").run(Date.now() + SESSION_TTL_MS, token);
  return user;
}

export function destroySession(req, res) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (token) db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

/** Express-Middleware: verlangt eine gültige Session. */
export function requireAuth(req, res, next) {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ error: "Bitte anmelden." });
  req.user = user;
  next();
}

/** Express-Middleware: verlangt Admin-Rechte (nach requireAuth). */
export function requireAdmin(req, res, next) {
  if (!req.user?.is_admin) {
    return res.status(403).json({ error: "Nur für Administratoren." });
  }
  next();
}

// ---------------------------------------------------------------- Rate-Limit (Anmeldungen)

const attempts = new Map(); // ip -> { count, resetAt }
const MAX_ATTEMPTS = 15;
const WINDOW_MS = 15 * 60_000;

export function rateLimitLogin(req, res, next) {
  const ip = req.ip || req.socket?.remoteAddress || "?";
  const now = Date.now();
  let entry = attempts.get(ip);
  if (!entry || entry.resetAt < now) {
    entry = { count: 0, resetAt: now + WINDOW_MS };
    attempts.set(ip, entry);
  }
  entry.count++;
  if (entry.count > MAX_ATTEMPTS) {
    return res.status(429).json({ error: "Zu viele Versuche – bitte in 15 Minuten erneut versuchen." });
  }
  next();
}

// Alt-Sessions occasional aufräumen
setInterval(() => {
  try { db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now()); } catch { /* ignore */ }
}, 3600_000);