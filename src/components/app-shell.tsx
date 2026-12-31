"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  BulbFilled,
  BulbOutlined,
  DashboardOutlined,
  FundOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  SafetyCertificateOutlined,
  FileAddOutlined,
  FileSearchOutlined,
  HomeOutlined,
  RobotOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import { useTheme } from "@/app/providers";
import { companySections } from "@/app/(terminal)/company/[ticker]/sections";
import BrandLogo from "./brand-logo";
import AccountMenu from "./account-menu";

const navigation = [
  { href: "/home", label: "首页", icon: HomeOutlined },
  { href: "/valuation/board", label: "估值看板", icon: DashboardOutlined },
  { href: "/investment", label: "投资工作台", icon: FundOutlined },
  { href: "/valuation/new", label: "新增估值", icon: FileAddOutlined },
  { href: "/announcements", label: "公告中心", icon: FileSearchOutlined },
  { href: "/agent", label: "智能体", icon: RobotOutlined },
  { href: "/settings", label: "设置", icon: SettingOutlined },
];

const shortLabels: Record<string, string> = {
  "/home": "首页",
  "/valuation/board": "看板",
  "/investment": "投资",
  "/valuation/new": "新增",
  "/announcements": "公告",
  "/agent": "智能体",
  "/settings": "设置",
  "/admin": "管理",
};
export default function AppShell({ children, admin }: { children: ReactNode; admin: boolean }) {
  const rawPath = usePathname();
  const pathname = rawPath === "/dashboard" ? "/home" : rawPath;
  const [compact, setCompact] = useState(false);
  const { mode, toggle } = useTheme();
  const themeLabel = mode === "dark" ? "切换浅色" : "切换深色";
  const items = admin
    ? [...navigation, { href: "/admin", label: "管理控制台", icon: SafetyCertificateOutlined }]
    : navigation;
  const active =
    pathname.startsWith("/company/") || pathname === "/model/edit" ? "/valuation/board" : pathname;
  const current = items.find((item) => item.href === pathname);
  const suffix = pathname.split("/").slice(3).join("/");
  const section = Object.values(companySections).find((item) => item.suffix.slice(1) === suffix);
  const title =
    current?.label ?? (pathname.startsWith("/company/") ? (section?.label ?? "标的详情") : "编辑估值假设");
  const home = pathname === "/home";
  useEffect(() => {
    document.body.classList.toggle("home-interaction-mode", home);
    return () => document.body.classList.remove("home-interaction-mode");
  }, [home]);
  return (
    <div className="terminal-shell" data-compact={compact}>
      <a
        href="#terminal-content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-paper focus:p-3"
      >
        跳至内容
      </a>
      <header className="terminal-shell-header">
        <div className="terminal-shell-leading">
          <button
            type="button"
            className="navbar-icon-btn terminal-collapse"
            aria-controls="terminal-navigation"
            aria-label={compact ? "展开菜单" : "收起菜单"}
            aria-expanded={!compact}
            onClick={() => setCompact(!compact)}
          >
            {compact ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
          </button>
          <BrandLogo className="terminal-shell-brand" href="/home" />
          <span className="terminal-shell-title">{title}</span>
        </div>
        <div className="terminal-shell-controls">
          <button
            type="button"
            aria-label={themeLabel}
            title={themeLabel}
            className="navbar-icon-btn"
            onClick={toggle}
          >
            {mode === "dark" ? <BulbFilled aria-hidden /> : <BulbOutlined aria-hidden />}
          </button>
          <AccountMenu terminal className="navbar-icon-btn" />
        </div>
      </header>
      <nav id="terminal-navigation" aria-label="主导航" className="terminal-nav">
        {items.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            prefetch={false}
            title={label}
            aria-label={label}
            aria-current={active === href ? "page" : undefined}
            className={"terminal-nav-item" + (active === href ? " active" : "")}
          >
            <Icon aria-hidden />
            <span className="terminal-nav-label" data-short={shortLabels[href]}>
              {label}
            </span>
          </Link>
        ))}
      </nav>
      <main id="terminal-content" tabIndex={-1} className="terminal-shell-content">
        {home ? <div className="home-shell">{children}</div> : children}
      </main>
    </div>
  );
}
