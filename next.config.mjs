/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  outputFileTracingIncludes: {
    "/*": ["./src/generated/prisma/**/*.node", "./src/generated/prisma-base/**/*.node"],
  },
  outputFileTracingExcludes: {
    "/*": ["./.env*", "./prisma/*.db*", "./prisma/backup/**"],
  },
  distDir: process.env.NEXT_BUILD_DIR || ".next",
  agentRules: false,
  // 发布构建必须通过 TypeScript 检查。
  typescript: {
    ignoreBuildErrors: false,
  },

  // pdf-parse 为 CJS 模块且依赖相对路径读取测试文件（debug 模式），
  // 必须保持服务器端外部引用，避免 webpack 打包后运行时崩溃
  serverExternalPackages: ["pdf-parse"],

  // 安全响应头 + CORS（全站生效，nginx 层可再叠加）
  async headers() {
    // 应用层 OPTIONS 预检会动态回显 Origin；实际请求的 ACAO 头由这里静态提供
    // （构建时读取 CORS_ORIGIN，多域名取第一个，部署时填真实域名）
    const corsOrigins = (process.env.CORS_ORIGIN ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const scriptSrc =
      process.env.NODE_ENV === "production"
        ? "script-src 'self' 'unsafe-inline'"
        : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
    const csp = [
      "default-src 'self'",
      scriptSrc,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; ");
    return [
      ...(corsOrigins.length > 0
        ? [
            {
              source: "/api/:path*",
              headers: [
                { key: "Access-Control-Allow-Origin", value: corsOrigins[0] },
                { key: "Access-Control-Allow-Methods", value: "GET,POST,PUT,DELETE,OPTIONS" },
                { key: "Access-Control-Allow-Headers", value: "Content-Type, Authorization, X-Requested-With" },
                { key: "Vary", value: "Origin" },
              ],
            },
          ]
        : []),
      {
        source: "/(.*)",
        headers: [
          // 禁止页面被嵌入 iframe（防点击劫持）
          { key: "X-Frame-Options", value: "DENY" },
          // 禁止浏览器 MIME 类型嗅探
          { key: "X-Content-Type-Options", value: "nosniff" },
          // 限制来源信息外泄
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // 禁用摄像头/麦克风/定位（本工具不需要）
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Content-Security-Policy",
            value: csp,
          },
        ],
      },
    ];
  },
};

export default nextConfig;
