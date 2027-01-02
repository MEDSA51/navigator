# 學校信箱登入

全站（含意見回饋頁）都要登入才看得到。檢查在 Netlify Edge Function 執行，未登入的人拿不到任何網頁內容；只有登入頁用到的 `style.css` 和 `logo.png` 是公開的。

## 誰可以登入

- 格式為 `b` + 2 位數字系級 + `401` + 3 位數字座號的 `@g.ntu.edu.tw` 或 `@ntu.edu.tw` 帳號（例如 `b12401001`）。
- `ALLOWED_EMAILS` 例外名單上的學校帳號。

規則寫在 `netlify/lib/eligibility.js`。

| 登入方式 | 適用帳號 |
|---|---|
| Google 登入 | `@g.ntu.edu.tw` |
| 驗證信 | `@ntu.edu.tw`（`@g.ntu.edu.tw` 也可以） |

登入狀態保留 30 天。登入連結 15 分鐘內有效、只能用一次；同一信箱每分鐘最多申請 1 次、每小時 5 次。

## 上線前設定

**先設定環境變數，再合併到 `main`。** 沒設定好時網站會顯示「登入功能尚未設定完成」，所有人都進不去。

在 Netlify 的 Project configuration → Environment variables 新增：

| 變數 | 內容 |
|---|---|
| `AUTH_SECRET` | 必填，至少 32 字元的隨機字串，見下方 |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | Google 登入用 |
| `RESEND_API_KEY`、`EMAIL_FROM` | 驗證信用，例如 `NTUMEDSA <login@mail.ntumedsa.org>` |
| `ALLOWED_EMAILS` | 選填，例外名單 |
| `EXTRA_HOSTS` | 選填，主網域以外可登入的網址（只填主機名稱），例如測試站 |

兩種登入方式至少要設定一種；沒設定的那種不會出現在登入頁。這些值不要寫進 repo。變更後要重新部署才會生效。

產生 `AUTH_SECRET`（更換它會讓所有人登出）：

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

### Google 登入

1. 用學會持有的帳號在 Google Cloud 建立專案，OAuth 同意畫面選 External，並發布為 In production（Testing 狀態只有測試名單上的人能登入）。
2. 建立 Web application 類型的 OAuth client，Authorized redirect URIs 填：
   - `https://ntumedsa.org/auth/callback`
   - 測試站的固定網址加上 `/auth/callback`

不在主網域或 `EXTRA_HOSTS` 的網址（例如隨機產生的 Deploy Preview）會轉到正式站，避免登入連結被導向假網站。

### 驗證信

1. 註冊 [Resend](https://resend.com)，新增子網域（例如 `mail.ntumedsa.org`），不要動到 `contact@ntumedsa.org` 使用的 Zoho 設定。
2. 依 Resend 指示在 DNS 新增紀錄，驗證完成後建立只能寄信的 API key。
3. 關閉該網域的 click tracking，以免登入連結被改寫。

## 例外名單

`ALLOWED_EMAILS` 以逗號或空白分隔：

- `b12345678`：這個帳號在兩個學校網域都能登入。
- `someone@ntu.edu.tw`：只允許這個信箱。

從名單移除並重新部署後，對方已登入的狀態也會失效。

## 上線前在測試站確認

- [ ] 部署紀錄顯示 `gate` 和 `login-email` 兩個 Edge Function 打包成功
- [ ] 未登入時執行 `curl -i -H "x-nf-passthrough: 1" 測試站網址`，結果是轉到登入頁，不是首頁內容（這個 header 在本機的 `netlify dev` 會跳過登入檢查）
- [ ] 未登入時執行 `curl -i --path-as-is 測試站網址/foo/../auth/email`，結果不是首頁內容
- [ ] 未登入時開啟首頁和 `/feedback` 都會轉到登入頁
- [ ] 用真的 `@g.ntu.edu.tw` 帳號登入
- [ ] 真的 `@ntu.edu.tw` 信箱收得到驗證信，且沒進垃圾信匣
- [ ] 驗證信連結可以登入，第二次使用同一連結會被拒絕
- [ ] 非醫學系帳號被拒絕
- [ ] 登入後送出意見回饋，Netlify Forms 有收到
- [ ] 從 LINE 和 Instagram 開啟網站

不要啟用 Netlify 的 Split Testing：啟用後 Edge Function 不會執行，網站會變成公開。

## 開發

```
npm install
npm test
```

本機執行可用 `npx netlify dev`，變數放在 `.env`（已被 git 忽略）。
