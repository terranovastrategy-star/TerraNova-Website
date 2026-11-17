/**
 * Passphrase login for the local CMS. The passphrase is stored only as a
 * scrypt hash in cms-data/auth.json; delete that file to set a new one.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DATA } = require("./store");

const AUTH_FILE = path.join(DATA, "auth.json");
const SESSION_TTL = 12 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const LOCKOUT = 30 * 1000;
const sessions = new Map();
let failures = 0;
let lockedUntil = 0;

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(AUTH_FILE, "utf8"));
  } catch (err) {
    return null;
  }
}

function isConfigured() {
  return Boolean(readConfig());
}

function derive(passphrase, salt) {
  return crypto.scryptSync(String(passphrase), Buffer.from(salt, "hex"), 64).toString("hex");
}

function setup(passphrase) {
  if (isConfigured()) return { ok: false, message: "A passphrase is already set." };
  if (String(passphrase || "").length < 8) return { ok: false, message: "Use at least 8 characters." };
  const salt = crypto.randomBytes(16).toString("hex");
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(AUTH_FILE, JSON.stringify({ salt, hash: derive(passphrase, salt), createdAt: new Date().toISOString() }, null, 2));
  return { ok: true, token: createSession() };
}

function login(passphrase) {
  const config = readConfig();
  if (!config) return { ok: false, message: "No passphrase has been set yet." };
  if (Date.now() < lockedUntil) {
    return { ok: false, message: "Too many attempts. Wait " + Math.ceil((lockedUntil - Date.now()) / 1000) + " seconds." };
  }
  const expected = Buffer.from(config.hash, "hex");
  const actual = Buffer.from(derive(passphrase || "", config.salt), "hex");
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    failures += 1;
    if (failures >= MAX_FAILURES) {
      failures = 0;
      lockedUntil = Date.now() + LOCKOUT;
    }
    return { ok: false, message: "That passphrase is not correct." };
  }
  failures = 0;
  return { ok: true, token: createSession() };
}

function createSession() {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, Date.now() + SESSION_TTL);
  return token;
}

function readToken(req) {
  const header = req.headers.cookie || "";
  const match = header.match(/(?:^|;\s*)cms_session=([a-f0-9]{64})/);
  return match ? match[1] : null;
}

/** Valid sessions slide forward on each use. */
function isAuthenticated(req) {
  const token = readToken(req);
  if (!token) return false;
  const expires = sessions.get(token);
  if (!expires || expires < Date.now()) {
    sessions.delete(token);
    return false;
  }
  sessions.set(token, Date.now() + SESSION_TTL);
  return true;
}

function logout(req) {
  const token = readToken(req);
  if (token) sessions.delete(token);
}

function sessionCookie(token) {
  return "cms_session=" + token + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" + SESSION_TTL / 1000;
}

function clearCookie() {
  return "cms_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0";
}

module.exports = { clearCookie, isAuthenticated, isConfigured, login, logout, sessionCookie, setup };
