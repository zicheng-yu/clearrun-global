# Landfall 生产部署指南（Cloudflare Workers + D1）

本指南用于将 **Landfall** 独立部署到 **`landfall.zichengyu.com`**，与旧 `clearrun` / `clearrun-global`（`global-clearrun.zichengyu.com`）的 Worker、域名与 D1 数据库彻底隔离。

## 1. 创建独立 D1 数据库与建表（只需执行一次）

在已经登录 Cloudflare（`npx wrangler login`）的本机执行：

```sh
npx wrangler d1 create landfall-db
```

把返回的 `database_id`（UUID）填入 [`src/shared/deploy-target.ts`](../../src/shared/deploy-target.ts) 中的 `LIVE_DB_PLACEHOLDER`（或替换为独立 `LIVE_DB_ID`），再执行两次迁移建表：

```sh
npx wrangler d1 execute landfall-db --remote --file=./migrations/0001_llm_spend.sql
npx wrangler d1 execute landfall-db --remote --file=./migrations/0002_zhihu.sql
```

*(注：Worker 首次请求时也会通过 `ensureSchema` 自动 `CREATE TABLE IF NOT EXISTS`，提前执行迁移更稳妥。)*

## 2. 写入 Worker 生产密钥（不入库、不进源码）

```sh
# 必选：知乎开放平台 Access Secret（https://developer.zhihu.com/profile）
npx wrangler secret put ZHIHU_ACCESS_SECRET --name landfall

# 可选：多模态视觉模型密钥（用于自有上传图片感知）
npx wrangler secret put OPENROUTER_API_KEY --name landfall

# 可选：黑客松 S3 分配 OAuth 凭证后写入（未配置时自动隐藏登录按钮，不设登录墙）
npx wrangler secret put ZHIHU_OAUTH_APP_KEY --name landfall
```

拿到 `ZHIHU_OAUTH_APP_ID` 后，在 [`cloudflare.config.ts`](../../cloudflare.config.ts) 填入 `ZHIHU_OAUTH_APP_ID`，并确保黑客松后台登记的回调地址完全一致：
`https://landfall.zichengyu.com/api/auth/zhihu/callback`

## 3. 构建并预演部署

```sh
npm run typecheck && npm test
npm run build
npx cf deploy --dry-run --provision false
```

核对 dry-run 输出：
- Worker 名：`landfall`（严禁覆盖 `clearrun` 或 `clearrun-global`）
- 绑定域名：`landfall.zichengyu.com`
- D1 数据库：`landfall-db`

确认无误后去掉 `--dry-run` 正式发布：

```sh
npx cf deploy --provision false
```

## 4. 上线冒烟验收清单

1. 访问 `https://landfall.zichengyu.com/api/health`：确认 `name: "Landfall"`、`zhihu.mode: "live"` 及实时 `quotas` 正常返回，且**不含任何密钥**。
2. 免登录完成 Beat 1（韩国/美国案例 + 通用大模型基线对照）、Beat 2（日本硬件案例 + 知乎直答流式二审）、Beat 3（Diff 改写 + 自动复检 + 导出体检单）与 Beat 4（排期引擎 + 热榜雷达）。
3. 配置 OAuth 后验证「知乎登录 → 回调写 Cookie → 保存云端历史记录 → 退出登录清空会话」完整闭环。
