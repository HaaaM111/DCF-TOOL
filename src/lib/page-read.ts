// Retry transient failures only for idempotent, authenticated reads. Never retry a write.
export class PageReadError extends Error {}
export async function pageRead<T>(url: string, signal?: AbortSignal, timeout = 8500): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const limit = AbortSignal.timeout(timeout);
    const combined = signal ? AbortSignal.any([signal, limit]) : limit;
    try {
      const response = await fetch(url, { cache: "no-store", signal: combined });
      if (response.status === 401) {
        const next = location.pathname + location.search;
        location.replace("/sign-in?next=" + encodeURIComponent(next));
        throw new PageReadError("登录已过期，请重新登录");
      }
      if (response.status === 429) throw new PageReadError("请求较频繁，请稍后重试");
      if (!response.ok) {
        if (response.status >= 500) throw new Error("upstream");
        throw new PageReadError("当前内容不可用，请检查权限或稍后重试");
      }
      return (await response.json()) as T;
    } catch (error) {
      if (signal?.aborted || error instanceof PageReadError) throw error;
      if (attempt || limit.aborted)
        throw new PageReadError(limit.aborted ? "加载超时，请重试" : "连接暂时中断，请重试");
      await new Promise((resolve) => setTimeout(resolve, 350));
      signal?.throwIfAborted();
    }
  }
}
