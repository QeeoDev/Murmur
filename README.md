# Murmur

> 部署在 **Cloudflare Workers + D1 + R2 + Durable Objects** 上的私密聊天与邮箱应用。
> 邀请制注册、单聊 / 群聊、朋友圈、在线状态、图片文件、实时消息，外加一个能收能发的站内邮箱。
> 不用买服务器，全部跑在 Cloudflare 的免费额度里。

**一句话简介**：一个可以自己部署的私密聊天 + 邮箱，数据在自己账号里，界面轻、手机能用。

![Murmur 界面预览](docs/preview.png)

---

## ⚠️ 先看这里（必读）

1. **消息不是端到端加密。** 聊天内容、朋友圈、邮件正文以明文存放在 D1 / R2，你能在数据库层面看到所有人的数据。别拿它传账号密码、证件、财务信息这类敏感内容。
2. **自建服务要自己承担管理责任。** 开放注册 + 邮件能力可能被用来发垃圾邮件或做违规事情；请保持邀请制、及时清理账号，不要拿它做批量注册、欺诈或骚扰。由此产生的后果由部署者自行承担。
3. **Cloudflare / Brevo 都有服务条款和额度。** 邮件收发依赖 Cloudflare Email Routing 与 Brevo，超量、滥用可能被限流或封禁；重要业务别直接压在免费额度上，建议用独立小号与独立域名试水。
4. 本项目按「现状」提供，因使用本项目导致的账号、数据、法律或其他损失，作者不负责。

---

## ✨ 功能

- **账号与安全** — 首个注册账号自动成为管理员；之后默认邀请制（8 位邀请码）；PBKDF2-SHA256 密码、HttpOnly 签名 Cookie、改密后旧会话立即失效
- **聊天** — 单聊、群聊（建群 / 改名 / 加人 / 管理员 / 退群 / 解散）、群内系统提示
- **消息** — 文本、图片预览、文件、语音、回复、2 分钟内撤回、表情回应、会话内搜索、多选批量转发
- **实时状态** — WebSocket 实时收发，断线自动降级轮询；未读数、已读回执、正在输入、在线 / 最后在线
- **在线状态** — 预设与自定义 emoji + 文案，显示在资料卡、私聊标题、发现页和头像角标
- **社交** — 好友申请与通讯录、发现页（按用户名 / ID / 邮箱 / 所在地搜索，也能搜群）、朋友圈、个人名片与二维码分享
- **邮箱** — 每个用户一个数字 ID 地址 + 一个自定义英文地址；收信、附件、HTML 安全渲染；通过 Brevo 发信；全站每日发信上限与每用户附件配额
- **细节** — 贴纸 / 表情 / 颜文字、明暗主题、移动端单列布局、PWA（manifest + Service Worker）、粘贴与拖拽上传、长按菜单
- **管理后台** — `/admin` 邀请码、用户禁用与重置密码、品牌名 / 公告、操作审计

---

## 🎯 部署前准备

| 材料 | 说明 | 必需？ |
| --- | --- | --- |
| Cloudflare 账号 | 免费注册 | ✅ |
| 一个托管在 Cloudflare 的域名 | 站点入口 + 收信子域 | ✅ |
| D1 数据库 | 面板点几下创建，复制 Database ID | ✅ |
| R2 桶 | 存头像、聊天图片、文件与邮件附件 | ✅ |
| Node.js >= 20 | 只有「本地手动部署」需要 | ⚠️ |
| Brevo 账号 | 想发邮件才需要（收信不依赖它） | 可选 |
| 一双手 | 跟着步骤走 | ✅ |

---

## 🚀 部署教程

### 方式一：GitHub Actions 自动部署（推荐）

**第一步：Fork 项目**

点仓库右上角 **Fork**，把仓库搬到自己账号下。

**第二步：创建 D1 数据库**

Cloudflare 面板 → **Storage & Databases → D1 SQL Database → Create**，名字随意（例如 `murmur`），建好复制 **Database ID**。

**第三步：创建 API Token**

头像 → **My Profile → API Tokens → Create Token**，用 **Edit Cloudflare Workers** 模板打底，再补这些权限：

- `Account → D1 → Edit`
- `Account → R2 → Edit`
- `Zone → Zone → Read`
- 需要自动同步收信地址规则时再加 `Zone → Email Routing → Edit`

建好立刻复制，**Token 只显示一次**。

**第四步：配置 Secrets**

Fork 的仓库 → **Settings → Secrets and variables → Actions**，按下表添加：

| Secret | 必填 | 填什么 |
| --- | --- | --- |
| `CF_API_TOKEN` | ✅ | 第三步创建的 Token |
| `CF_ACCOUNT_ID` | ✅ | Cloudflare 面板首页右侧的 Account ID |
| `SITE_DOMAIN` | ✅ | 站点完整域名，例如 `chat.example.com` |
| `D1_DATABASE_ID` | ✅ | 第二步复制的 Database ID |
| `SESSION_SECRET` | ✅ | 会话签名密钥，至少 32 位随机串 |
| `D1_DATABASE_NAME` | 可选 | D1 名称，默认 `murmur` |
| `R2_BUCKET` | 可选 | R2 桶名，默认 `murmur-media` |
| `WORKER_NAME` | 可选 | Worker 名称，默认 `murmur` |
| `BRAND` | 可选 | 站点品牌名，默认 `Murmur` |
| `MAIL_DOMAIN` | 可选 | 收信域名，默认 `mail.<SITE_DOMAIN>` |
| `CF_ZONE_ID` | 可选 | 域名所在 Zone ID，配合下一步的收信规则自动同步 |
| `CF_EMAIL_API_TOKEN` | 可选 | 最小权限 Token（`Zone → Email Routing → Edit` + `Zone → Zone → Read`），用于自动为每个邮箱地址建收信规则 |
| `BREVO_API_KEY` | 可选 | Brevo v3 API Key，不配只能收信、不能发信 |
| `USER_MEDIA_QUOTA_MB` / `USER_MAIL_QUOTA_MB` | 可选 | 每用户 R2 媒体 / 邮件附件配额（MB），默认 1024 / 500 |
| `GLOBAL_MAIL_DAILY_LIMIT` | 可选 | 全站每日发信上限，默认 280 |

> `CF_API_TOKEN` 是部署用的高权限 Token，只交给 Actions；
> `CF_EMAIL_API_TOKEN` 才会写进 Worker 运行时用来自动同步收信规则，两者建议分开。

**第五步：开始部署**

仓库顶部 **Actions → Deploy to Cloudflare → Run workflow → Run**。
流水线会自动：生成部署配置 → 创建 R2 桶（已存在则跳过）→ 远程建表 → 构建前端 → 部署 Worker → 写入 Secrets。

Secrets 没配齐时流水线会自动跳过（绿灯），不会报错。push 到 `main` 也会自动部署。

**第六步：配置收信**

不做这步永远收不到邮件，见下方 [📬 配置收信（Email Routing）](#-配置收信email-routing)。

**第七步：注册管理员**

打开站点，注册的第一个账号自动成为管理员；之后所有注册默认需要邀请码。

---

### 方式二：本地手动部署

```bash
# 1. 克隆并安装
git clone https://github.com/QeeoDev/Murmur.git
cd murmur
npm install

# 2. 本地环境变量
cp .dev.vars.example .dev.vars    # 填一个足够长的 SESSION_SECRET

# 3. 登录 Cloudflare
npx wrangler login

# 4. 创建 D1 与 R2（只需一次）
npx wrangler d1 create murmur
npx wrangler r2 bucket create murmur-media

# 5. 复制部署配置，把真实值填进去（该文件不入库）
cp wrangler.jsonc wrangler.local.jsonc
#   - d1_databases[0].database_id  改成上一步输出的 ID
#   - routes[0].pattern            改成你的站点域名
#   - vars.SITE_URL / BRAND / MAIL_DOMAIN 改成自己的

# 6. 远程建表（schema 全部 IF NOT EXISTS，可重复执行）
npm run db:init:remote

# 7. 写入 Secrets
npx wrangler secret put SESSION_SECRET     # 必填，至少 32 位随机串
npx wrangler secret put BREVO_API_KEY      # 可选，发信
npx wrangler secret put CF_API_TOKEN       # 可选，自动同步收信规则（最小权限）

# 8. 部署
npm run deploy
```

> 仓库里的 `wrangler.jsonc` 是干净模板；`wrangler.local.jsonc` 已被 `.gitignore` 忽略，
> `deploy` / `db:init:remote` / `tail` 会自动优先使用它，真实域名和数据库 ID 不会提交。

---

### 📬 配置收信（Email Routing）

Murmur 的收信链路完全依赖 Cloudflare Email Routing：

**1. 给收信域名加 MX / SPF**

如果 `MAIL_DOMAIN` 是主域（例如 `example.com`），在 Cloudflare 开启 Email Routing 时会自动加好。
如果是子域（例如 `mail.example.com`），需要手动给该子域补上与主域相同的记录：

| 类型 | 名称 | 内容 | 优先级 |
| --- | --- | --- | --- |
| MX | `mail` | `route1.mx.cloudflare.net` | 21 |
| MX | `mail` | `route2.mx.cloudflare.net` | 22 |
| MX | `mail` | `route3.mx.cloudflare.net` | 23 |
| TXT | `mail` | `v=spf1 include:_spf.mx.cloudflare.net ~all` | — |

**2. 把邮件交给 Worker**

两种方式二选一：

- **自动（推荐）**：Worker 里配好 `CF_API_TOKEN`（最小权限，`Zone → Email Routing → Edit`）+
  `vars.CF_ZONE_ID` + `vars.WORKER_NAME`。定时任务每 17 分钟对账一次，自动为用户地址创建
  `literal` 规则（规则名以 `murmur:` 开头），地址停用或删除时会清理规则。
- **手动**：Cloudflare 面板 → 域名 → **Email → Email Routing → Routing rules** → 新建规则，
  匹配具体地址（如 `123456@mail.example.com`）→ 动作选 **Send to a Worker** → 选择你的 Worker。
  每个邮箱地址都要建一条。

> Murmur 用的是「指定地址 literal 规则」，不依赖 catch-all；即使同域名的 catch-all 被其他服务占用也不冲突。
> Cloudflare 每个域名最多 200 条地址规则，用户量大时请注意。

**3. 测试**

给你的数字 ID 地址（在站点「邮箱」页能看到）发一封邮件，几秒内应出现在收件箱。
收不到就按顺序排查：MX / SPF 是否生效 → 规则是否指向正确的 Worker → `MAIL_DOMAIN` 是否一致 → 地址是否被停用。

---

### 📮 配置发信（可选）

1. 注册 [Brevo](https://www.brevo.com/)，在 **Senders & IP → Domains** 里添加发信域名，
   按提示配置 DKIM / brevo-code 等 DNS 记录（发信域建议与 `MAIL_DOMAIN` 一致）。
2. 在 Brevo **SMTP & API → API Keys** 创建 v3 API Key。
3. 写入 Worker：

```bash
npx wrangler secret put BREVO_API_KEY
```

没配置时站点仍可正常收信，只是发信会提示「发信服务未配置」。
全站每日发信上限用 `vars.GLOBAL_MAIL_DAILY_LIMIT` 控制（默认 280，给 Brevo 留余量）。

---

### 🧑‍💼 首次登录与管理后台

- 首次部署后打开站点，**注册的第一个账号自动成为管理员**。
- 之后的注册默认走邀请制：管理员在 `设置` 或 `https://你的域名/admin` 生成 8 位邀请码。
- `/admin` 只有这一个入口，前台没有任何链接：邀请码、用户禁用 / 重置密码、品牌名、公告、审计记录都在这里。
- 想改成开放注册，在管理后台的注册方式里切换。

---

## ⚙️ 配置说明

### 环境变量（`wrangler.jsonc` 的 `vars`）

| 变量 | 说明 | 默认 |
| --- | --- | --- |
| `SITE_URL` | 站点主地址，用于展示与绝对链接 | 必填 |
| `BRAND` | 默认品牌名，可在后台覆盖 | `Murmur` |
| `MAIL_DOMAIN` | 收信 / 发信域名，需要在 Email Routing 配 MX | `mail.example.com` |
| `WORKER_NAME` | Worker 名称，自动同步收信规则时用 | `murmur` |
| `CF_ZONE_ID` | 域名所在 Zone ID，配合 `CF_API_TOKEN` 自动同步规则 | 空 |
| `USER_MEDIA_QUOTA_MB` | 每用户 R2 媒体配额（MB） | 1024 |
| `USER_MAIL_QUOTA_MB` | 每用户邮件附件配额（MB） | 500 |
| `GLOBAL_MAIL_DAILY_LIMIT` | 全站每日发信上限 | 280 |

### Secrets（`npx wrangler secret put <名称>`）

| Secret | 必需？ | 说明 |
| --- | --- | --- |
| `SESSION_SECRET` | ✅ | 会话 Cookie 签名密钥，至少 16 字符，建议 32 字节以上随机串 |
| `BREVO_API_KEY` | 可选 | 发信通道；不配只能收信 |
| `CF_API_TOKEN` | 可选 | 最小权限 Token，自动同步 Email Routing 地址规则 |

### 绑定

| 绑定 | 类型 | 说明 |
| --- | --- | --- |
| `DB` | D1 | 用户、会话、消息、邮件元数据 |
| `MEDIA` | R2 | 头像、聊天图片、文件、邮件附件正文 |
| `CHAT_ROOM` | Durable Object | 每个会话一个，WebSocket 扇出 |

### 站点图标

站点图标固定放在 R2 的 `site/icon.png`，并通过公开路由 `/api/site-icon` 提供：

```bash
npx wrangler r2 object put <R2 桶名>/site/icon.png \
  --file=icon.png --content-type=image/png --remote
```

然后在管理后台「设置」里把图标地址填成 `/api/site-icon`（或直接写 `settings` 表的 `icon`）。
前台、登录页和 `/admin` 的 favicon 都会跟随这个站点图标。没配置时默认使用仓库自带的 `/icon.svg`。

---

## 💻 本地开发

```bash
npm install
cp .dev.vars.example .dev.vars   # 填 SESSION_SECRET
npm run db:init                  # 本地 D1 建表
npm run dev                      # http://127.0.0.1:8788
```

- `npm run dev` 会先合并前端分片，再启动 `wrangler dev --local`
- 模板里的占位域名在本地可以直接跑；本地邮件不会真的投递，配置好远程环境后再测收发
- `npm run check`：合并前端并做语法检查
- 本地数据在 `.wrangler/state`，想重置就删掉后重新 `npm run db:init`

---

## ❓ 常见问题

**Q：部署后注册 / 登录一直失败？**
99% 是没配 `SESSION_SECRET`，或者长度不足 16 字符。补上后重新部署即可。

**Q：收不到邮件？**
按顺序查：收信域 MX / SPF 是否生效 → Email Routing 规则是否指向正确的 Worker → `MAIL_DOMAIN` 是否一致 → 该地址是否被停用。用自动同步时，规则每 17 分钟对账一次，刚建号可以稍等或手动跑一次 cron。

**Q：发信失败？**
检查 `BREVO_API_KEY`、发信域是否在 Brevo 完成认证、当日额度是否用完；未配置时只能收信。

**Q：邀请码从哪来？**
第一个账号是管理员；之后在 `设置` 或 `/admin` 生成 8 位邀请码。也可以把注册方式改为开放注册。

**Q：改了 `schema.sql` 之后？**
本地和远程都要重新执行；给已有表加列请用 `ALTER TABLE`。

**Q：媒体 / 附件 404？**
检查 R2 绑定名 `MEDIA`、桶名是否与配置一致，以及是否触发了每用户配额。

**Q：换域名 / 换邮箱域名？**
改 `SITE_URL`、`routes.pattern` 与 `MAIL_DOMAIN` 后重新部署；收信子域要同步更新 MX / SPF 与 Email Routing 规则。

**Q：数据怎么备份？**
D1 用 `wrangler d1 export` 导出 SQL，R2 按桶自行备份；备份文件含明文聊天与邮件，注意存放安全。

---

## 🏗️ 架构与目录

```
浏览器 ──HTTPS──▶ Worker fetch()
                    ├─ /api/*      鉴权、限流、D1 读写、R2 上传
                    ├─ /api/ws     WebSocket → Durable Object（每会话一个）
                    └─ 静态资源     public/（Worker 先行处理安全头）

发件人 ──MX──▶ Cloudflare Email Routing ──▶ Worker email()
                                              └─ postal-mime 解析 → D1 + R2

定时任务（每 17 分钟）
  ├─ 清理限流记录 / 过期邀请码 / 孤儿媒体
  └─ 对账 Email Routing 地址规则（配置了 CF_API_TOKEN 才执行）
```

```
public/                  # index.html、构建产物 app.js / style.css、admin、manifest、sw
src/client/*.js          # 前端源码分片（按文件名顺序合并）
src/styles/*.css         # 样式分片（按文件名顺序合并）
scripts/build-client.mjs # 合并前端分片
scripts/configure-deploy.mjs # GitHub Actions 生成部署配置
src/index.js             # Worker 入口：安全头、静态资源、email、scheduled
src/api/                 # auth / conversations / messages / media / users / friends / mail / admin / ws
src/chat-room.js         # Durable Object，WebSocket 扇出
src/store.js             # 消息写入、联表补全、广播
src/mail.js              # 收信、MIME 解析、附件落 R2
src/brevo.js             # Brevo 发信
src/mail-routing.js      # Email Routing 地址规则对账
schema.sql               # D1 表结构（可重复执行）
```

实时链路：`wss://<host>/api/ws?conv=<id>` → Worker 校验会话 Cookie 与成员身份 → `ChatRoom`。
消息正文写 D1 成功后再广播；WebSocket 不可用时前端自动降级为增量轮询。

---

## 🔒 安全设计

- **会话**：`HttpOnly; Secure; SameSite=Lax` Cookie，HMAC-SHA256 签名；签名混入当前密码哈希，改密 / 管理员重置后旧会话立即失效
- **密码**：PBKDF2-SHA256（15000 次）；写请求校验 `Origin` + `x-mm-csrf` 头
- **上传**：类型白名单 + 魔数校验，单文件 25MB；SVG / HTML 强制下载；支持媒体与附件配额
- **存储**：聊天图片、头像、朋友圈、邮件附件正文都存 R2，D1 只保存元数据与 `r2_key`
- **邮件正文**：HTML 经白名单清洗后直接渲染，脚本 / iframe / 表单 / 固定定位等一律移除；链接强制 `noopener noreferrer`
- **权限**：附件与朋友圈图片按成员 / 好友关系鉴权；撤回会尽量立即删除 R2 对象
- **CSP**：默认只允许自身脚本；邮件里的远程图片允许 https 加载（介意追踪像素的话可自行收紧）
- **限流**：登录、注册、发消息、上传、搜索、输入中都有独立窗口；限流存储异常时 fail closed
- **审计**：管理操作写入 `admin_events`

再次提醒：消息与邮件正文是明文存储，管理员在数据库层面可见；请勿用于高度敏感的信息。

---

## 📄 License

[MIT](LICENSE)。二开随意，部署前记得把默认域名、密钥和配额改成自己的。
