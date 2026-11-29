"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import BrandLogo from "@/components/brand-logo";
import PasswordInput from "@/components/password-input";
import { registrationUsernameSchema, usernameSchema } from "@/lib/auth-validation";

export default function AuthForm({ mode }: { mode: "signin" | "signup" }) {
  const router = useRouter();
  const signup = mode === "signup";
  const [username, setUsername] = useState("");
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const usernameResult = (signup ? registrationUsernameSchema : usernameSchema).safeParse(username);
  const usernameError = usernameTouched && !usernameResult.success
    ? usernameResult.error.issues[0]?.message ?? "请输入用户名"
    : "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUsernameTouched(true);
    if (!usernameResult.success) {
      setError("");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/auth/${signup ? "signup" : "signin"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "暂时无法完成，请稍后重试");
      router.replace("/home");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "暂时无法完成，请稍后重试");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-page">
      <BrandLogo className="auth-brand" href="/" label="ValueInsight 首页" />
      <section className="auth-panel">
        <p className="auth-label">VALUEINSIGHT ACCOUNT</p>
        <h1>{signup ? "创建你的账户" : "欢迎回来"}</h1>
        <p className="auth-intro">{signup ? "开启个人专属的投资研究空间。" : "登录以继续你的研究。"}</p>
        <form onSubmit={submit}>
          <label htmlFor="auth-username">用户名</label>
          <input
            id="auth-username"
            name="username"
            type="text"
            autoComplete="username"
            required
            maxLength={64}
            value={username}
            aria-invalid={Boolean(usernameError)}
            aria-describedby={usernameError ? "auth-username-error" : undefined}
            onChange={(event) => {
              setUsername(event.target.value);
              if (error) setError("");
            }}
            onBlur={() => setUsernameTouched(true)}
            onInvalid={(event) => {
              event.preventDefault();
              setUsernameTouched(true);
            }}
          />
          {usernameError && <p id="auth-username-error" className="auth-field-error" role="alert">{usernameError}</p>}
          {!signup && <small className="auth-hint auth-username-hint">使用你的用户名登录；管理员使用独立的管理员账户。</small>}
          <label htmlFor="auth-password">密码</label>
          <PasswordInput id="auth-password" name="password" autoComplete={signup ? "new-password" : "current-password"} required minLength={signup ? 10 : 1} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
          {signup && <small className="auth-hint">至少 10 位。你的研究数据会与其他账户隔离。</small>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="auth-submit" type="submit" disabled={loading}>{loading ? "请稍候…" : signup ? "Sign Up" : "Sign In"}<span aria-hidden="true">↗</span></button>
        </form>
        <p className="auth-switch">{signup ? "已有账户？" : "还没有账户？"} <Link href={signup ? "/sign-in" : "/sign-up"}>{signup ? "Sign In" : "Sign Up"}</Link></p>
      </section>
      <p className="auth-footnote">登录后进入你的专属研究工作区</p>
    </main>
  );
}
