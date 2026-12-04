# 养号增长 BI

TikTok 账号增长看板。含管理总览、团队执行、账号管理、Excel 导入导出、手动刷新和云端全量刷新。数据库初始为空，首次使用请在账号管理页添加账号或导入 Excel。

## 部署到 ChatGPT Sites

在**接收方 GPT 账号**的 Codex 中，选择或克隆本仓库，发送以下一条指令：

> 按本仓库的 DEPLOY-SITES.md，把养号增长 BI 部署到我的 ChatGPT Sites 账号，并接入云端定时刷新。

Codex 用 Sites 工具创建私有站点并构建发布，Sites 自动配置 D1。Cloudflare 定时接入使用接收方授权的账号及新站专用令牌。已经发布的站点随同该站点自己的权限和数据库独立运行。

## 一键部署到 Cloudflare Workers

需要 Node.js 22.13+、npm 和一个可使用 Workers、D1 的 Cloudflare 账号。

- Windows 下载或克隆仓库后双击 `DEPLOY.cmd`，按提示完成 Cloudflare 登录。
- macOS 和 Linux 在仓库根目录运行 `npm ci && npm run deploy -- --login`。

脚本构建看板、创建 D1、应用迁移、发布 Worker、启用定时刷新。成功后终端显示站点 URL、登录名 `admin` 和随机生成的访问密码。请私下保存密码。也可预先通过进程环境提供 `DASHBOARD_PASSWORD`（24–128 位，允许字母、数字、短横线和下划线）。再次运行会复用当前目录记录的部署资源，未指定密码时会生成新密码。

如登录关联了多个 Cloudflare 账号，先设置 `CLOUDFLARE_ACCOUNT_ID`。首次部署需要该账号启用 Workers 子域名，并留有一条 Cron Trigger 额度。免费额度等以 Cloudflare 为准。

## 定时和数据口径

- 北京时间 08:00、12:00、16:00 刷新全量账号，使用一条 UTC Cron `0 0,4,8 * * *`。
- 调度器经固定美国西部的私有转发器调用看板。电脑关闭时任务照常在云端运行。
- 粉丝数和视频总数来自 TikTok 公开主页。今日视频数用今昨日主页视频总数之差估算。缺少基线时显示数据不足。
- 账号资料通过界面或 Excel 导入。历史快照从新站开始积累，继续使用真实历史的团队可通过独立的私有迁移包恢复。

## 本地运行

运行 `npm ci`、`npm run db:local` 和 `npm run dev`，打开终端给出的地址。测试部署配置可运行 `npm run deploy -- --plan`，此命令只打印配置计划。
