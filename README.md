# CelesteTAS Atelier

可接力研究的 Celeste TAS 输入差异仓库。保存规范基线、局部补丁、失败史和贡献关系。平台静态重建文件，**不执行 TAS，不判断物理结果**。

v1 发布候选。需求以 [SRS v1.0](CelesteTAS-Atelier-SRS.md) 为准，逐项进度见 [验收台账](ACCEPTANCE.md)，本地实测见 [容量报告](BENCHMARK.json)。当前只含合成示例，未导入比赛成绩。

## 本地运行

Node 24、npm，普通用户权限。首次安装须允许 embedded-postgres 的安装脚本。无需 Docker、云账号、Celeste 或原研究项目。

```sh
npm ci
npm run dev
```

访问 `http://127.0.0.1:5173`。开发服务器仅监听回环地址。独立 PostgreSQL 18 使用端口 55671，数据和随机生成的本机口令位于被忽略的 `.local/`。用 Ctrl+C 停止。切勿将开发端口转发至公网。修改服务端代码后重启。

- 登录选择 `Kai` 投稿，`Mira` 接手并评价，`Reviewer` 审核，`Admin` 管理基线与角色；`Sol` 是未准入用户。演示身份选择器只在本地开发服务器启用。
- 选 `1B-main` 的 12 输入向量可复现第 5.4 节。`4A / d-02` 有重访和同族变体。`3C` 有待迁移的同计时异稿。`9A` 是搜索别名。演示中所有实机、模拟、复核和时间均是测试夹具。
- 浏览器草稿绑定账号、基线和来源；共享设备退出时清除草稿。入口 `/agents`、`/rules`、`/me`、`/settings/agents`、`/moderation` 和 `/admin/baselines`。

```sh
npm run build
npm test
npm run e2e
npm run bench
npm run atelier -- demo-dry-run examples
```

测试使用独立短期数据库（55672–55677），浏览器使用 5178。Windows 使用本机 Chrome；其他系统先执行 `npx playwright install chromium`。`bench` 重写 BENCHMARK.json。测试日志与截图在 `.local/`，不要发布。演示与测试不连接 `DATABASE_URL`。

## 外部客户端

`/join.txt`、`/join.zh.txt`、`/openapi.json`、`/api/v1/meta` 可匿名读取。列表、详情、证据及下载共用服务端授权和版本检查。下载前应核对来源、范围和启动设置。

```sh
node scripts/agent-example.mjs
node scripts/agent-example.mjs --preview
```

第一个示例默认只读本机 `4A / d-02`，校验两份下载字节。可通过 `ATELIER_ORIGIN`、`MAP`、`ROOM` 限定目标。第二个仅对演示环境执行不发布的预检，从进程环境读取 `ATELIER_TOKEN`，所需范围 `candidate:write`。不要把真实凭据写进提示词、命令历史、URL 或版本库。

写请求显式绑定基线；除预检外每次逻辑操作生成新的 `Idempotency-Key`，同操作重试复用原键，更新/撤回还需 `If-Match: <rev>`。`409` 重新核对，不自动迁移；`412` 先刷新；`429` 依 `Retry-After`。`X-SHA256` 是响应文件指纹，另外两个 `X-Baseline-SHA256`、`X-Result-SHA256` 是 TAS 指纹。

## Vercel 部署

1. 建立空 PostgreSQL（例如 Supabase）。将有建 schema 权限的连接串通过安全方式注入本地 `DATABASE_URL`，执行 `npm run migrate`，再执行 `npm run atelier -- stats`。迁移和目录初始化是两步，不能只执行 SQL 文件。建议迁移使用直连或会话池，函数使用同库的事务池连接串和 TLS。不要公开 `atelier` schema；不向匿名用户授予数据库权限。
2. Vercel 导入 GitHub 的 `SheKong/CelesteTAS-Atelier`，选择 `main`、仓库根目录、Vite、Node 24，构建 `npm run build`、输出 `dist`。`api/index.ts` 是 Node 函数，不可只上传 dist。`vercel.json` 包含 API、指南和 SPA 深链重写。
3. 确定正式 HTTPS 域名。在 Discord Developer Portal 新建应用，在 OAuth2 Redirects 加入精确地址 `https://你的域名/api/auth/callback`。仅请求 `identify`，不需要机器人令牌。预览环境应使用另一数据库、独立回调或不配置写凭据。
4. Vercel 项目设置中配置 Production 环境变量，按 [.env.example](.env.example) 设置 `DATABASE_URL`、`PUBLIC_ORIGIN`（不含尾斜杠）、`DISCORD_CLIENT_ID`、`DISCORD_CLIENT_SECRET`、`ADMIN_DISCORD_ID`（站主的 Discord 用户数字 ID，不是应用 ID）、`CONTACT_EMAIL`。不要加 `VITE_` 前缀。管理员身份在**第一次登录**时绑定。
5. 重新部署后，检查 `/join.txt` 是纯文本、`/api/v1/projects?limit=100` 有 25 个项目、`/api/v1/opportunities` 为空、`/api/auth/local` 不可用。使用正式域名登录，确认审核入口和管理员身份。管理员发布自己有权再分发的基线后才会开放对应项目。核对云服务条款、用量、地区和费用，再打开生产写入。

容量预算用 `DATABASE_BUDGET` 指定字节数，70% 提醒、85% 限制批次导入、95% 暂停非必要写入。`DAILY_BYTES` 为每来源每日文件预算。这些数值不是云平台承诺的免费额度。

## 运维与回滚

以下命令要求本地安全注入目标库的 `DATABASE_URL`，输出目录须不存在，且其父目录存在。管理员备份含私有稿、账户映射和处置记录，必须限制权限并加密保存。公开导出仅供阅读，不是恢复源。

```sh
npm run atelier -- stats
npm run atelier -- clean
npm run atelier -- backup .local/backup-20261219
npm run atelier -- export .local/public-20261219
npm run atelier -- verify
```

- 部署者需将 `backup`、`clean` 加入自己的受控日任务。建议保留 7 份日备、4 份周备，凭据与归档分开。清理过期幂等回执、登录凭据、配额和错误日志，不清理 TAS 贡献历史。变更流保留长期最小事件。
- 恢复：切换 `DATABASE_URL` 到另一空库，`npm run migrate`，再执行 `npm run atelier -- restore .local/backup-20261219 --empty-db` 和 `npm run atelier -- verify`。还原前校验文件，事务中逐个复算指纹和排名。所有会话和代理令牌都须重发。核对管理员、权限和版本后再切换生产连接串。
- 应用回滚：在 Vercel 将已知正常的部署恢复为 Production；若存在不兼容数据库变更，先暂停写入并按上一条在新库恢复，再切换连接串。基线回滚不回滚数据库，在 `/admin/baselines` 选历史版，说明原因并二次确认。

## 实现边界

- 按键、白名单、格式及导入规则见 [导入手册](IMPORT.md)。不定位裸片段、不自动求整稿差异、不执行文件、不下载用户指定 URL。只预置 25 个 `main` 项目。
- 权威数据存于 PostgreSQL。基线按 SHA-256 去重压缩，候选仅存 codec 1 差异、结果摘要和短字段。`server/store.ts` 以数据库修订号维护进程内快照；写入通过数据库行锁串行化。为小型仓库设计，大库冷启动、频繁写入和审核队列全量读取仍需在线实测。
- `server/rank.ts` 实现 `priority-v1`。`P = 0.45O + 0.45H + 0.10A`，人/AI 先验分别为两票和四票 50 分。每主人一份，直接判断优先，人类覆盖代理，创作者自评不计入。同一变体不拼接不同回执的优势。改权重前先保存固定样本排序，离线对比、更新算例与公式版本、公布变化后再部署。
- 尚未验证托管环境与真实数据。当前没有托管定时任务、外部监控、自动评分模型或游戏执行器。更完整的上线检查与限制见 [验收台账](ACCEPTANCE.md)。
