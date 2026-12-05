# Landfall

**出海宣发三轨体检与错峰排期工作台（知乎黑客松 S3 · 湾区共创季 · AI × 出海）**

- **在线体验**：[https://landfall.zichengyu.com](https://landfall.zichengyu.com)（免登录即可完整体验全部核心流程；支持知乎 OAuth 可选登录同步云端历史）
- **项目演示视频（3 分 12 秒实操实录）**：[`docs/landfall-demo.mp4`](docs/landfall-demo.mp4)（附字幕 [`docs/landfall-demo.srt`](docs/landfall-demo.srt)）
- **产品说明计划书**：[`research/04-产品说明计划书-Landfall.md`](research/04-产品说明计划书-Landfall.md)
- **独立部署手册**：[`deploy/landfall/PUBLISH.md`](deploy/landfall/PUBLISH.md)

面向大湾区消费电子 / 智能硬件、跨境电商 / 独立站与 AI / SaaS 出海团队，在素材上线前完成**硬规则拦截、知乎社区实测与直答长尾二审、合规 Diff 改写复检、多市场体检单导出、以及 0ms 错峰排期**。

> **底层复用与原创边界如实披露**：本项目在开源仓库 [clearrun-global](https://github.com/zicheng-yu/clearrun-global)（衍生自 [ClearRun](https://github.com/zicheng-yu/clearrun)）的 0ms 撞档压力排期引擎与 Cloudflare Worker 工程底座之上，独立设计并构建了面向出海赛道的 **Landfall 三轨融合架构**（知乎实测 × 全网实时监管 × 直答 SSE 流式长尾二审）、**深圳硬件出海日本《景品表示法》/《薬機法》长尾案例**、**无工具通用大模型基线对照**、**合规逐行 Diff 改写自动复检闭环**、**SSRF 安全隔离落地页 URL 抓取**、**多市场体检单导出卡片与云端/本地历史记录**、**品牌私有知乎知识库 RAG**、**知乎热榜排期雷达**与**知乎 OAuth 会话体系**，并使用独立域名 `landfall.zichengyu.com`、独立 Worker `landfall` 与独立 D1 数据库 `landfall-db` 隔离部署。

---

## 界面一览

| 总览工作台（大湾区行业模板 & 三轨架构） | Beat 1：韩国主视觉硬规则红框 & 多市场切换 |
| --- | --- |
| ![Landfall 总览工作台](docs/images/01-overview.png) | ![韩国主视觉硬规则拦截](docs/images/02-scan-kr.png) |

| Beat 2 & 3：日本长尾诚实边界 × Diff 改写 × 知乎直答二审 & RAG | Beat 4：0ms 档期压力日历 & 知乎热榜雷达 |
| --- | --- |
| ![日本硬件长尾二审与合规改写](docs/images/03-scan-jp-zhihu.png) | ![0ms 档期压力日历与知乎热榜雷达](docs/images/04-launch-radar.png) |

---

## 核心架构：三轨融合，诚实划界

```
多模态素材 / 公开落地页 URL（POST /api/fetch-url）
  ├── 轨道 1｜受控感知 + 确定性规则库（KR / US / SG）
  │     22 类受控信号词表 → 17 条已核实规则（21 个带权威出处案例）→ 0 幻觉拦截
  │     未覆盖市场（如日本 JP）拒绝给出虚高 100 分，主动声明“长尾二审”
  ├── 轨道 2｜知乎社区实测 + 全网实时监管（GET /api/zhihu/evidence）
  │     zhihu_search（真实踩坑经验）+ global_search（SearchDB=realtime 官方法条）+ D1 24h 缓存
  ├── 轨道 3｜知乎直答 SSE 流式长尾二审（POST /api/zhihu/audit）
  │     zhida-thinking-1p5 / zhida-agent / zhida-fast-1p5 流式思考过程 + 追问兜底
  ├── Beat 3｜合规改写与自动复检闭环（POST /api/rewrite）
  │     最小必要改写 + 纯前端 LCS 行级 Diff + 一键采纳自动复检（视觉风险不越权清除）
  ├── M3 扩展｜多市场体检单导出 · 云端/本地历史 · 品牌知乎知识库 RAG
  │     Markdown / 摘要卡片导出 + /api/history（OAuth 云端 D1 / 匿名本地）+ /api/zhihu/knowledge/*
  └── Beat 4｜0ms 档期压力引擎 + 知乎热榜雷达（POST /api/launch & GET /api/zhihu/radar）
        素材信号自动映射档期阻断（如猪肉主题阻断新加坡斋月周）+ 12h 缓存热榜窗口提醒
```

## 诚实口径与安全护栏

- **来源显式标注**：界面始终区分 `live`（知乎/多模态实时）、`cache`（D1 缓存）、`fixture`/`snapshot`（预置示例或离线演示快照），绝不把离线快照伪装成实时分析。
- **不给虚高 100 分**：轨道 1 静态规则仅覆盖韩/美/新；切至日本（`JP`）时明确提示 L1 未覆盖并交由知乎直答排查。100 分仅表示当前已收录规则未命中，不是法律合规认证。
- **无登录墙**：知乎 OAuth 登录（`/api/auth/zhihu/*`）按官方实测协议搭建（兼容 `authorization_code` 回调、Cookie 补齐 `state`、`code: 20000` 判定与 int64 `uid` 无损解析）；未配置 `ZHIHU_OAUTH_APP_ID` 时顶栏自动隐藏登录按钮，免登录即可完整使用核心功能。
- **SSRF 防护**：`POST /api/fetch-url` 禁止内网/本地/云元数据地址、原始 IP 字面量、非 80/443 端口、凭据 URL，并对最多 3 跳重定向逐跳二次校验，限制 8s 超时与 512KB 体积上限。
- **预算与限流**：视觉模型经 D1 台账执行日限 `$1` / 总限 `$10` 封顶；知乎证据与热榜走 D1 长效 TTL 缓存（24h / 12h）保护免费日配额；无任何自动发帖/评论接口。

---

## 本地运行与测试

需要 Node.js 22.18 或更高版本。

```sh
npm ci
npm run dev:mock                  # 离线演示模式：所有核心流程与 4 个 Beat 均可在无密钥下完整演示
npm run typecheck && npm test     # 完整类型检查 + 21 个测试文件 / 105 个自动化测试
npm run build && npm run build:mock
```

接入实时知乎开放平台与视觉模型：

```sh
cp .dev.vars.example .dev.vars
# 填入 ZHIHU_ACCESS_SECRET（知乎实时检索 / 直答二审 / 热榜 / 知识库 / 实时改写）
# 可选填入 OPENROUTER_API_KEY（自有图片多模态感知）
# 可选填入 ZHIHU_OAUTH_APP_ID / ZHIHU_OAUTH_APP_KEY（知乎 OAuth 登录联调）
npm run dev
```

生产环境独立部署至 Cloudflare Workers + D1 请见 [`deploy/landfall/PUBLISH.md`](deploy/landfall/PUBLISH.md)。

---

## 知识库校验

所有规则（17 条）与案例（21 个）均已核实并附官方或主流媒体原始 HTTPS 出处（FTC、韩国 MSIT/PIPC、新加坡 MHA/NHB/AGC、Korea Herald、AP News 等）。修改 [`knowledge/`](knowledge/) 后执行：

```sh
npm run knowledge        # 校验并重新生成 src/shared/knowledge.gen.ts
npm run knowledge:check  # 校验生成文件与 YAML 同步
```

## 目录结构

```
deploy/landfall/        独立部署指南（Cloudflare Worker landfall + D1 landfall-db）
docs/images/            Landfall 工作台界面截图
knowledge/              规则、案例与日历 YAML 唯一数据源
migrations/             D1 迁移（0001 花费台账 + 0002 知乎缓存/OAuth 会话/历史记录）
scripts/                知识库校验与代码生成
src/shared/             受控词表、知识库、示例案例、Diff 改写、基线对照、体检单导出与契约
src/engine/creative/    轨道 1：受控信号 → 确定性规则裁决
src/engine/launch/      Beat 4：0ms 多市场档期压力引擎
src/worker/             Cloudflare Worker API（/scan /rewrite /fetch-url /zhihu/* /history /auth/zhihu/* /launch /health）
src/client/             Landfall 工作台（WorkflowView / ScanView / RewritePanel / ZhihuTrackPanel / ExportReportDialog / HistoryDialog / LaunchView）
test/                   Worker 契约、SSRF 安全、OAuth 偏差、Diff 复检、M3 闭环与端到端 UI 测试
research/               知乎黑客松 S3 PRD、技术调研与产品说明计划书
```

## License

[MIT](LICENSE)
