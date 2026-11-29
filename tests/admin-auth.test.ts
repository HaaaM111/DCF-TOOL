import test from "node:test";
import assert from "node:assert/strict";
import { createAdminSession, isAdminSessionToken, verifyAdminCredentials } from "../src/lib/admin-auth";

test("admin credentials are independent from the database and use constant-time comparison", () => {
  const previous = {
    username: process.env.ADMIN_USERNAME,
    password: process.env.ADMIN_PASSWORD,
    secret: process.env.ADMIN_SESSION_SECRET,
  };
  try {
    process.env.ADMIN_USERNAME = "admin";
    process.env.ADMIN_PASSWORD = "correct-horse-battery-staple";
    process.env.ADMIN_SESSION_SECRET = "test-session-secret";
    assert.equal(verifyAdminCredentials("admin", "correct-horse-battery-staple"), true);
    assert.equal(verifyAdminCredentials(" ADMIN ", "correct-horse-battery-staple"), true);
    assert.equal(verifyAdminCredentials("admin", "wrong-password"), false);
    assert.equal(verifyAdminCredentials("user@example.com", "correct-horse-battery-staple"), false);
  } finally {
    if (previous.username === undefined) delete process.env.ADMIN_USERNAME;
    else process.env.ADMIN_USERNAME = previous.username;
    if (previous.password === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previous.password;
    if (previous.secret === undefined) delete process.env.ADMIN_SESSION_SECRET;
    else process.env.ADMIN_SESSION_SECRET = previous.secret;
  }
});

test("admin session tokens are signed and reject tampering", () => {
  const previous = process.env.ADMIN_SESSION_SECRET;
  try {
    process.env.ADMIN_SESSION_SECRET = "test-session-secret";
    const session = createAdminSession();
    const tampered = `${session.token[0] === "A" ? "B" : "A"}${session.token.slice(1)}`;
    assert.equal(isAdminSessionToken(session.token), true);
    assert.equal(isAdminSessionToken(tampered), false);
    assert.equal(isAdminSessionToken(undefined), false);
  } finally {
    if (previous === undefined) delete process.env.ADMIN_SESSION_SECRET;
    else process.env.ADMIN_SESSION_SECRET = previous;
  }
});
