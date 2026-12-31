import type { ReactNode } from "react";

interface AppHeaderProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  fluid?: boolean;
}

// All authenticated pages use the same AppShell. Only module actions belong here.
export default function AppHeader({ title, subtitle, actions, children }: AppHeaderProps) {
  if (!children) return actions ? <div className="terminal-toolbar">{actions}</div> : null;
  return (
    <div className="app-main">
      {(title || subtitle || actions) && (
        <header className="page-heading">
          {(title || subtitle) && (
            <div>
              {title && <h1>{title}</h1>}
              {subtitle && <p>{subtitle}</p>}
            </div>
          )}
          {actions && <div className="heading-actions">{actions}</div>}
        </header>
      )}
      {children}
    </div>
  );
}
