"use client";
export default function PageError({ reset }: { reset: () => void }) {
  return (
    <section className="terminal-page" role="alert">
      <h2>本页暂时无法加载</h2>
      <p>可以重试，或从菜单进入其他模块。</p>
      <button className="terminal-retry" onClick={reset}>
        重试
      </button>{" "}
      <button className="terminal-retry" onClick={() => window.location.reload()}>
        重新加载页面
      </button>
    </section>
  );
}
