// HTML for the login screens. Everything here is public: do not add member content.

const MESSAGES = {
  cancelled: "已取消登入。",
  expired: "登入逾時，請再試一次。",
  failed: "登入失敗，請稍後再試。",
  not_eligible: "這個帳號不在開放名單內。本網站僅限臺大醫學系學生使用，請確認登入的是學校帳號。",
  bad_email: "請輸入 @ntu.edu.tw 或 @g.ntu.edu.tw 的學校信箱。",
  too_many: "寄送次數太多，請稍候再試。如果剛剛已經申請過，請先檢查收件匣和垃圾信匣。",
  send_failed: "驗證信寄送失敗，請稍後再試。",
  link_invalid: "這個登入連結已失效或已使用過，請重新申請。",
};

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function layout(title, body) {
  return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title} | NTUMEDSA</title>
<meta name="description" content="國立臺灣大學醫學系學生會 (NTUMEDSA) 網站，僅限臺大醫學系學生登入使用。">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700&amp;family=Noto+Sans+TC:wght@400;500;700&amp;display=swap">
<link rel="stylesheet" href="/style.css">
<style>
.auth { width: 100%; max-width: 420px; }
.auth .header { margin-bottom: 32px; }
.panel { width: 100%; padding: 28px; background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 24px; }
.panel h2 { font-size: 1.15rem; margin-bottom: 12px; }
.panel p { color: var(--text-secondary); font-size: .95rem; margin-bottom: 16px; }
.panel p:last-child { margin-bottom: 0; }
.panel strong { color: var(--text-primary); overflow-wrap: anywhere; }
.button { display: block; width: 100%; padding: 13px 20px; border: 1px solid #7c3aed; border-radius: 14px; background: #7c3aed; color: #fff; font: inherit; font-weight: 600; text-align: center; text-decoration: none; cursor: pointer; }
.button:hover { background: #6d28d9; }
.button.secondary { background: #fff; color: #6d28d9; }
.button.secondary:hover { background: #f5f3ff; }
.button:focus-visible, .panel input:focus-visible { outline: 3px solid #c4b5fd; outline-offset: 2px; }
.panel label { display: block; font-weight: 600; font-size: .95rem; margin-bottom: 8px; }
.panel input[type=email] { width: 100%; padding: 12px 14px; margin-bottom: 12px; border: 1px solid #9ca3af; border-radius: 12px; font: inherit; }
.divider { margin: 24px 0; border: 0; border-top: 1px solid var(--card-border); }
.notice { width: 100%; padding: 14px 18px; margin-bottom: 16px; border-radius: 14px; background: #fff1f2; color: #9f1239; font-size: .95rem; }
.notice.info { background: #fffbeb; color: #78350f; }
.notice a { color: inherit; font-weight: 700; }
.contact { margin-top: 24px; text-align: center; font-size: .9rem; color: var(--text-secondary); }
.contact a { color: #6d28d9; }
</style>
</head>
<body>
<main class="container auth">
<header class="header">
<div class="logo"><img src="/logo.png" alt="NTUMEDSA Logo"></div>
<h1>NTUMEDSA</h1>
<p class="subtitle">國立臺灣大學醫學系學生會</p>
</header>
${body}
<p class="contact">無法登入？請聯絡 <a href="mailto:contact@ntumedsa.org">contact@ntumedsa.org</a></p>
</main>
</body>
</html>`;
}

/** Google refuses to sign in inside app webviews, so spot the common ones. */
export function embeddedBrowser(userAgent = "") {
  if (/\bLine\//i.test(userAgent)) return "line";
  return /Instagram|FBAN|FBAV|Threads|; wv\)/i.test(userAgent) ? "other" : null;
}

export function loginPage({ error, next, google, email, userAgent }) {
  const query = encodeURIComponent(next);
  const message = Object.hasOwn(MESSAGES, error ?? "") ? MESSAGES[error] : null;
  const embedded = google ? embeddedBrowser(userAgent) : null;
  const parts = [];
  if (message) parts.push(`<p class="notice" role="alert">${message}</p>`);
  if (embedded === "line") {
    parts.push(`<p class="notice info">LINE 內建瀏覽器無法使用 Google 登入。<a href="/auth/login?next=${query}&amp;openExternalBrowser=1">改用手機瀏覽器開啟</a></p>`);
  } else if (embedded) {
    parts.push(`<p class="notice info">App 內建瀏覽器無法使用 Google 登入，請從選單選擇「在瀏覽器中開啟」。</p>`);
  }
  const methods = [];
  if (google) {
    methods.push(`<h2>使用 Google 登入</h2>
<p>適用 @g.ntu.edu.tw 帳號</p>
<a class="button" href="/auth/google?next=${query}">使用 @g.ntu.edu.tw 登入</a>`);
  }
  if (email) {
    methods.push(`<h2>使用驗證信登入</h2>
<form method="post" action="/auth/email">
<input type="hidden" name="next" value="${escapeHtml(next)}">
<label for="email">學校信箱</label>
<input id="email" name="email" type="email" required autocomplete="email" placeholder="學號@ntu.edu.tw">
<button class="button secondary" type="submit">寄送登入連結</button>
</form>`);
  }
  parts.push(`<section class="panel"><p>本網站僅限臺大醫學系學生使用，請以學校帳號登入。</p>${methods.join('<hr class="divider">')}</section>`);
  return layout("登入", parts.join("\n"));
}

export function emailSentPage(email) {
  return layout("請查看信箱", `<section class="panel"><h2>登入連結已寄出</h2>
<p>我們已寄信到 <strong>${escapeHtml(email)}</strong>。請在 15 分鐘內開啟信中的連結。</p>
<p>沒收到的話，請檢查垃圾信匣；1 分鐘後可以<a href="/auth/login">重新申請</a>。</p></section>`);
}

// Mail scanners open links on their own, so opening one must not use it up.
export function confirmPage(email, token) {
  return layout("確認登入", `<section class="panel"><h2>確認登入</h2>
<p>即將以 <strong>${escapeHtml(email)}</strong> 在這個瀏覽器登入。</p>
<form method="post" action="/auth/verify">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<button class="button" type="submit">確認登入</button>
</form></section>`);
}

export function unavailablePage() {
  return layout("暫時無法使用", `<section class="panel"><h2>登入功能尚未設定完成</h2>
<p>網站管理者需要先完成登入設定，請稍後再試。</p></section>`);
}

export function loginEmail(link) {
  return {
    subject: "NTUMEDSA 網站登入連結",
    text: `請在 15 分鐘內開啟以下連結，登入 NTUMEDSA 網站：\n\n${link}\n\n連結只能使用一次。如果不是你本人申請，請忽略這封信，也不要轉寄。`,
    html: `<p>請在 15 分鐘內開啟以下連結，登入 NTUMEDSA 網站：</p><p><a href="${escapeHtml(link)}">登入 NTUMEDSA</a></p><p>連結只能使用一次。如果不是你本人申請，請忽略這封信，也不要轉寄。</p>`,
  };
}
