# 部署到接收方 ChatGPT Sites

使用在接收方 Codex 会话中启用的 Sites 技能。仓库以空数据库启动，仅提供数据库结构、看板源码和定时程序。

1. 为接收方保留独立工作目录。在当前接收账号使用 Sites 工具新建私有站点。把项目 ID 写到**部署副本**的 `.openai/hosting.json`，保留 `d1: "DB"`，避免把带项目 ID 的修改推回模板仓库。
2. 安装锁定依赖，按 Sites 原生工作流构建、打包并发布到新项目的 Sites 源码仓库。保留 `drizzle/`，由 Sites 应用 D1 迁移。发布后验证管理总览、团队执行和账号管理能从空库加载。
3. 云端定时刷新启用时，使用 `get_site` 提供的**新站**访问令牌。若当前站点未提供，无人值守调用需要用户在 Sites 授权后配置此令牌。授权接收方 Cloudflare 账号后执行 `npm run deploy:scheduler -- https://你的新站.chatgpt.site`。通过进程环境变量 `SITE_ACCESS_TOKEN` 或标准输入传入令牌，执行时不要打印令牌。脚本先验证访问，再配置固定美国西部的私有转发器与定时器。接收账号如有多个 Cloudflare 账号，传入所选 `CLOUDFLARE_ACCOUNT_ID`。
4. 返回新站访问地址、定时配置及已验证的功能。当天没有账号时，添加或导入后即可在页面刷新。

如希望直接部署到 Cloudflare Workers，使用 README 中的 `npm run deploy` 或 Windows 的 `DEPLOY.cmd`。
