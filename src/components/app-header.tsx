"use client";

import { useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BulbFilled, BulbOutlined } from "@ant-design/icons";
import { useTheme } from "@/app/providers";
import { AppShellContext } from "./app-shell";
import BrandLogo from "./brand-logo";

const NAV_ITEMS = [
  { key: "/home", label: "首页" },
  { key: "/valuation/board", label: "估值看板" },
  { key: "/announcements", label: "公告中心" },
  { key: "/agent", label: "智能体" },
  { key: "/admin", label: "管理控制台" },
];

interface AppHeaderProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  fluid?: boolean;
}

function SignInIcon() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
      <path d="M12 3.5h4.5v13H12M2.5 10h9m-3.5-3.5L11.5 10 8 13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SignUpIcon() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
      <circle cx="7.25" cy="6.25" r="3" stroke="currentColor" strokeWidth="1.5" />
      <path d="M1.75 17c.45-2.8 2.4-4.25 5.5-4.25 1.2 0 2.2.22 3 .67M15 10.5v7m-3.5-3.5h7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export default function AppHeader({ title, subtitle, actions, children, fluid = false }: AppHeaderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const withinShell = useContext(AppShellContext);
  const { mode, toggle } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [userRole, setUserRole] = useState("");

  useEffect(() => setMenuOpen(false), [pathname]);
  useEffect(() => {
    document.body.classList.toggle("home-interaction-mode", pathname === "/home");
    return () => document.body.classList.remove("home-interaction-mode");
  }, [pathname]);
  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((response) => {
        if (response.status === 401) {
          const next = `${window.location.pathname}${window.location.search}`;
          window.location.href = `/sign-in?next=${encodeURIComponent(next)}`;
          return null;
        }
        return response.ok ? response.json() : null;
      })
      .then((data) => {
        if (!active) return;
        setUsername(data?.user?.username ?? "");
        setUserRole(data?.user?.role ?? "");
      })
      .catch(() => { if (active) { setUsername(""); setUserRole(""); } });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [menuOpen]);

  if (withinShell) return actions ? <div className="terminal-toolbar">{actions}</div> : null;

  const activeKey = NAV_ITEMS.find((item) => pathname.startsWith(item.key))?.key;
  const visibleNavItems = NAV_ITEMS.filter((item) => item.key !== "/admin" || userRole === "admin");
  const navigate = (path: string) => {
    setMenuOpen(false);
    router.push(path);
  };
  const signOut = async () => {
    await fetch("/api/auth/signout", { method: "POST" });
    router.replace("/");
    router.refresh();
  };

  return (
    <div className={`app-shell${fluid ? " fluid" : ""}${pathname === "/home" ? " home-shell" : ""}`}>
      <header className="navbar">
        <div className="navbar-inner">
          <div className="navbar-left">
            <BrandLogo
              label="打开导航菜单"
              ariaExpanded={menuOpen}
              onClick={(event) => { event.preventDefault(); setMenuOpen(true); }}
            />
            <nav className="navbar-menu" aria-label="主导航">
              {visibleNavItems.map((item) => (
                <a
                  key={item.key}
                  className={activeKey === item.key ? "active" : ""}
                  aria-current={activeKey === item.key ? "page" : undefined}
                  href={item.key}
                  onClick={(event) => { event.preventDefault(); navigate(item.key); }}
                >
                  {item.label}
                </a>
              ))}
            </nav>
          </div>
          <div className="navbar-right">
            <a href="/sign-in" className="navbar-btn navbar-btn-outline navbar-btn-signin" hidden={Boolean(username)}><SignInIcon />Sign In</a>
            <a href="/sign-up" className="navbar-btn navbar-btn-primary" hidden={Boolean(username)}><SignUpIcon />Sign Up</a>
            {username && <span className="navbar-user-name">{username}</span>}
            {username && <button type="button" className="navbar-btn navbar-btn-outline" onClick={signOut}>Sign Out</button>}
            <button type="button" className="navbar-icon-btn" aria-label={mode === "dark" ? "切换浅色" : "切换深色"} title={mode === "dark" ? "切换浅色" : "切换深色"} onClick={toggle}>
              {mode === "dark" ? <BulbFilled /> : <BulbOutlined />}
            </button>
          </div>
        </div>
      </header>

      {menuOpen && (
        <>
          <div className="navbar-sheet-overlay" onClick={() => setMenuOpen(false)} aria-hidden="true" />
          <aside className="navbar-sheet" id="mobile-navigation" aria-label="主导航">
            <div className="navbar-sheet-head">
              <BrandLogo />
              <button type="button" className="navbar-icon-btn" aria-label="关闭导航菜单" onClick={() => setMenuOpen(false)}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" /></svg>
              </button>
            </div>
            <nav className="navbar-sheet-nav" aria-label="主导航">
              {visibleNavItems.map((item) => (
                <a key={item.key} className={activeKey === item.key ? "active" : ""} aria-current={activeKey === item.key ? "page" : undefined} href={item.key} onClick={(event) => { event.preventDefault(); navigate(item.key); }}>
                  {item.label}
                </a>
              ))}
            </nav>
          </aside>
        </>
      )}

      <main className="app-main">
        {fluid ? children : (
          <>
            {(title || subtitle || actions) && (
              <header className="page-heading">
                {(title || subtitle) && <div>{title && <h1>{title}</h1>}{subtitle && <p>{subtitle}</p>}</div>}
                {actions && <div className="heading-actions">{actions}</div>}
              </header>
            )}
            {children}
          </>
        )}
      </main>
    </div>
  );
}
