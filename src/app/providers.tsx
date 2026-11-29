"use client";

import {
  ConfigProvider,
  App as AntdApp,
  theme as antdTheme,
} from "antd";
import zhCN from "antd/locale/zh_CN";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  ReactNode,
} from "react";
import { preferencesSchema, workspaceDefaults, workspaceStorageKey, type WorkspacePreferences } from "@/lib/workspace-preferences";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";

dayjs.locale("zh-cn");

type ThemeMode = "light" | "dark";
interface ThemeCtx {
  mode: ThemeMode;
  toggle: () => void;
  setTheme: (value: ThemeMode) => void;
}
const ThemeContext = createContext<ThemeCtx>({ mode: "light", toggle: () => {}, setTheme: () => {} });
export const useTheme = () => useContext(ThemeContext);
const WorkspaceContext = createContext({
  preferences: workspaceDefaults,
  savePreferences: (_value: WorkspacePreferences) => {},
});
export const useWorkspace = () => useContext(WorkspaceContext);

function buildTheme(mode: ThemeMode) {
  const isDark = mode === "dark";
  const palette = isDark
    ? {
        primary: "#a2bcff",
        success: "#7aa88b",
        error: "#df907e",
        warning: "#d6ae72",
        info: "#8fa8cc",
        layout: "#191a1b",
        container: "#202122",
        elevated: "#252628",
        border: "#2e3033",
        borderSecondary: "#292b2e",
        text: "#ededed",
        textSecondary: "#a0a0a0",
        tableHead: "#242627",
        rowHover: "#27292c",
        fill: "#292b2e",
      }
    : {
        primary: "#1d1d1b",
        success: "#3f6b4f",
        error: "#b0452b",
        warning: "#c03f13",
        info: "#6b655e",
        layout: "#e2dedb",
        container: "#ece7e1",
        elevated: "#f1ece6",
        border: "#cdc6be",
        borderSecondary: "#d8d1c8",
        text: "#1d1d1b",
        textSecondary: "#6b655e",
        tableHead: "#ded7cd",
        rowHover: "#e6e0d8",
        fill: "#ded7cd",
      };

  return {
    algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: palette.primary,
      colorSuccess: palette.success,
      colorError: palette.error,
      colorWarning: palette.warning,
      colorInfo: palette.info,
      colorBgLayout: palette.layout,
      colorBgContainer: palette.container,
      colorBgElevated: palette.elevated,
      colorBorder: palette.border,
      colorBorderSecondary: palette.borderSecondary,
      colorText: palette.text,
      colorTextSecondary: palette.textSecondary,
      colorFillSecondary: palette.fill,
      borderRadius: 4,
      fontFamily: 'Georgia, "Times New Roman", "Songti SC", "Noto Serif SC", "SimSun", "Source Han Serif SC", serif',
    },
    components: {
      Card: {
        borderRadiusLG: 2,
        boxShadowTertiary: "none",
      },
      Tag: {
        borderRadiusSM: 2,
      },
      Button: {
        fontWeight: 400,
      },
      Input: {
        borderRadius: 2,
      },
      Table: {
        headerBg: palette.tableHead,
        headerColor: palette.textSecondary,
        rowHoverBg: palette.rowHover,
      },
    },
  };
}

export default function Providers({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>("light");
  const [preferences, setPreferences] = useState(workspaceDefaults);

  useEffect(() => {
    const saved = localStorage.getItem("dcf-theme");
    if (saved === "dark" || saved === "light") setMode(saved);
    try {
      const parsed = preferencesSchema.safeParse(JSON.parse(localStorage.getItem(workspaceStorageKey) ?? "null"));
      if (parsed.success) setPreferences(parsed.data);
    } catch {}
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", mode === "dark");
    document.documentElement.style.colorScheme = mode;
  }, [mode]);

  const setTheme = (value: ThemeMode) => {
    localStorage.setItem("dcf-theme", value);
    setMode(value);
  };
  const savePreferences = (value: WorkspacePreferences) => {
    const next = preferencesSchema.parse(value);
    localStorage.setItem(workspaceStorageKey, JSON.stringify(next));
    setPreferences(next);
  };

  return (
    <ThemeContext.Provider value={{ mode, toggle: () => setTheme(mode === "light" ? "dark" : "light"), setTheme }}>
      <WorkspaceContext.Provider value={{ preferences, savePreferences }}>
        <ConfigProvider locale={zhCN} theme={buildTheme(mode)}>
          <AntdApp>{children}</AntdApp>
        </ConfigProvider>
      </WorkspaceContext.Provider>
    </ThemeContext.Provider>
  );
}
