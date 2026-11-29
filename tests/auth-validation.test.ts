import test from "node:test";
import assert from "node:assert/strict";
import { registrationUsernameSchema, usernameSchema } from "../src/lib/auth-validation";

test("username schema accepts normalized names without requiring email", () => {
  for (const username of ["analyst", " Analyst01 ", "投资者_甲", "user.name", "admin"]) {
    const parsed = usernameSchema.safeParse(username);
    assert.equal(parsed.success, true);
    if (parsed.success) assert.equal(parsed.data, username.trim());
  }
});

test("username schema rejects empty, overlong and whitespace names", () => {
  for (const username of ["", "two words", "a".repeat(65), "two\twords"]) {
    const parsed = usernameSchema.safeParse(username);
    assert.equal(parsed.success, false);
    if (!parsed.success) assert.ok(parsed.error.issues[0]?.message);
  }
});

test("registration reserves the administrator name", () => {
  for (const username of ["admin", " ADMIN "]) {
    const parsed = registrationUsernameSchema.safeParse(username);
    assert.equal(parsed.success, false);
    if (!parsed.success) assert.equal(parsed.error.issues[0]?.message, "admin 为系统管理员保留用户名");
  }
  assert.equal(registrationUsernameSchema.safeParse("analyst").success, true);
});
