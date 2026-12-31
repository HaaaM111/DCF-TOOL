"use client";

import { createContext, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Drawer } from "antd";
import {
  BulbFilled,
  BulbOutlined,
  DashboardOutlined, FundOutlined,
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

export const AppShellContext = createContext(false);

const navigation = [
  { href: "/home", label: "首页", icon: HomeOutlined },
  { href: "/valuation/board", label: "估值看板", icon: DashboardOutlined },
  { href: "/investment", label: "投资工作台", icon: FundOutlined },
  { href: "/valuation/new", label: "新增估值", icon: FileAddOutlined },
  { href: "/announcements", label: "公告中心", icon: FileSearchOutlined },
  { href: "/agent", label: "智能体", icon: RobotOutlined },
  { href: "/settings", label: "设置", icon: SettingOutlined },
];

function Navigation({ pathname, onSelect }: { pathname: string; onSelect?: () => void }) {
  return (
    <nav aria-label="主导航" className="terminal-nav">
      {navigation.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            onClick={onSelect}
            aria-current={active ? "page" : undefined}
            className={`terminal-nav-item${active ? " active" : ""}`}
          >
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const { mode, toggle } = useTheme();
  const themeLabel = mode === "dark" ? "切换浅色" : "切换深色";
  const current = navigation.find(({ href }) => pathname === href || pathname.startsWith(`${href}/`));
  const companySuffix = pathname.split("/").slice(3).join("/");
  const companyModule = Object.values(companySections).find(({ suffix }) => suffix.slice(1) === companySuffix);
  const title = current?.label ?? (pathname.startsWith("/company/")
    ? companyModule?.label ?? "标的详情"
    : pathname === "/model/edit" ? "编辑估值假设" : "估值工作台");

  return (
    <AppShellContext.Provider value={true}>
      <a href="#terminal-content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-paper focus:p-3">跳至内容</a>
      <div className="terminal-shell">
        <header className="terminal-shell-header">
          <div className="terminal-shell-leading">
            <BrandLogo
              className="terminal-shell-brand"
              href="/home"
              label="打开导航菜单"
              ariaExpanded={open}
              onClick={(event) => {
                event.preventDefault();
                setOpen(true);
              }}
            />
            <span className="terminal-shell-title">{title}</span>
          </div>
          <div className="terminal-shell-controls">
            <button type="button" aria-label={themeLabel} title={themeLabel} className="navbar-icon-btn" onClick={toggle}>
              {mode === "dark" ? <BulbFilled aria-hidden="true" /> : <BulbOutlined aria-hidden="true" />}
            </button>
            <AccountMenu terminal className="navbar-icon-btn" />
          </div>
        </header>
        <main id="terminal-content" tabIndex={-1} className="terminal-shell-content">{children}</main>
      </div>
      <Drawer
        title={<BrandLogo className="navbar-brand" href="/home" label="关闭导航菜单" onClick={(event) => { event.preventDefault(); setOpen(false); }} />}
        rootClassName="app-navigation-drawer"
        classNames={{ mask: "app-navigation-drawer-mask" }}
        placement="left"
        size={280}
        open={open}
        onClose={() => setOpen(false)}
        styles={{
          body: { padding: 0, background: "var(--canvas)" },
          header: { background: "var(--canvas)", borderBottom: "1px solid var(--line)" },
        }}
      >
        <Navigation pathname={pathname} onSelect={() => setOpen(false)} />
      </Drawer>
    </AppShellContext.Provider>
  );
}
