// 看板页面共用 HTML shell（与 /briefing 风格一致）。

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function inline(s) {
  return esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

export function shell(title, inner) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin:0; background:#f5f3ef; color:#1f2328;
         font-family:-apple-system,"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif; }
  main { max-width:780px; margin:28px auto; padding:0 20px 48px; }
  .nav { display:flex; gap:10px; margin-bottom:14px; flex-wrap:wrap; }
  .nav a { font-size:13px; text-decoration:none; color:#1677ff; background:#fff;
           border-radius:999px; padding:6px 12px; box-shadow:0 1px 4px rgba(0,0,0,.05); }
  .card { background:#fff; border-radius:14px; box-shadow:0 2px 14px rgba(0,0,0,.07);
          padding:24px 28px; }
  h1 { font-size:24px; margin:0 0 4px; }
  .sub { color:#8a8f98; font-size:13px; margin:0 0 18px; }
  .deadline { border:1px solid #ececec; border-radius:10px; padding:14px 16px;
              margin:12px 0; border-left:6px solid #c9ced6; }
  .deadline.u1 { border-left-color:#e5484d; }
  .deadline.u3 { border-left-color:#f76b15; }
  .deadline.u7 { border-left-color:#f5b300; }
  .deadline.over { opacity:.55; }
  .chip { display:inline-block; font-size:12px; border-radius:999px; background:#eef3ff;
          color:#1677ff; padding:2px 8px; margin-right:8px; }
  .dl-title { font-weight:600; }
  .dl-meta { color:#5f6570; font-size:13px; margin-top:6px; line-height:1.7; }
  .days { float:right; font-weight:700; font-size:14px; }
  .notice { padding:12px 0; border-bottom:1px dashed #e6e6e6; }
  .notice:last-child { border-bottom:none; }
  .notice a { color:#1f2328; font-weight:600; text-decoration:none; }
  .notice a:hover { color:#1677ff; text-decoration:underline; }
  .notice .meta { color:#8a8f98; font-size:12px; margin-top:4px; }
  .empty { color:#8a8f98; text-align:center; padding:34px 0; line-height:1.8; }
  @media (prefers-color-scheme: dark) {
    body { background:#141519; color:#e6e6e6; }
    .nav a { background:#1d1f24; color:#4f8cff; box-shadow:none; }
    .card { background:#1d1f24; box-shadow:none; }
    .deadline { border-color:#2a2d33; }
    .dl-meta { color:#a7adb8; }
    .notice { border-color:#2a2d33; }
    .notice a { color:#e6e6e6; }
    .notice a:hover { color:#4f8cff; }
    .notice .meta, .sub, .empty { color:#888; }
  }
</style>
</head>
<body>
<main>
  <nav class="nav">
    <a href="/briefing">📋 简报</a>
    <a href="/deadlines">⏳ 学业日程</a>
    <a href="/notices">📢 通知</a>
  </nav>
  <div class="card">
${inner}
  </div>
</main>
</body>
</html>`;
}
