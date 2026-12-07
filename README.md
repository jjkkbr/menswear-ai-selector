# 男装 AI 选品工作台（Phase 1）

面向男装电商运营的商品发现、筛选和人工决策工作台。Phase 1 汇集淘宝、拼多多、抖音候选商品，结合供货成本、销量与评价信号、AI 图像评估及运营反馈，形成可交接给后续拼多多自动上品与投流模块的待办队列。

## 核心能力

- 使用 `(1688 供货价 + 7 元固定成本) × 3.2` 计算建议拼多多售价，并展示净利、Max CPA、净利率和盈亏平衡 ROI。
- 提供秋冬、休闲百搭与商务男装筛选规则，以及销量、评价新鲜度、黑名单和季节风险提示。
- 支持 DeepSeek 多模态 FLASH 快评与 PRO 深度复核，展示风格、季节适配、视觉评分、侵权风险、差评痛点及拼多多差异化卖点。
- 保存采纳、观察和驳回决策及结构化原因，形成运营偏好记忆。
- 管理候选池、待上品队列、对标店铺和规则；支持 CSV / JSON 导入导出。

## Windows 本地启动

需要 Node.js 24.x。PowerShell 中通过 `cmd /c` 调用 npm，以避免 `npm.ps1` 执行策略拦截：

```powershell
cmd /c "npm install"
cmd /c "npm run dev:server"
cmd /c "npm run dev:web"
```

在两个终端分别运行 server 与 web。Vite 工作台地址为 `http://127.0.0.1:5173`，后端默认监听 `http://127.0.0.1:3100`，SQLite 数据及缓存图片默认位于项目 `data/` 目录。

## DeepSeek 配置

在根目录 `.env` 设置 `DEEPSEEK_API_KEY`，或设置 `DEEPSEEK_API_KEY_FILE=<path-to-your-DEEPSEEK_API_KEY.txt>` 指向本机密钥文件。可通过 `DEEPSEEK_FLASH_MODEL` 与 `DEEPSEEK_PRO_MODEL` 指定模型名称。`.env` 和密钥文件不得提交到 Git；请使用本地安全存储管理凭据。


## 浏览器扩展（Phase 2）

在 Chrome 或 Edge 打开 chrome://extensions 或 edge://extensions，开启开发者模式并加载 `apps/extension`。启动后端与工作台后，在扩展弹窗设置地址，即可从淘宝/天猫收集商品、收藏并巡检对标店铺，或在 1688 搜索及详情页面关联货源。

更多安装与使用说明见 apps/extension/README.md。

## 局域网多人找品与 Dify

在共享服务器上使用局域网监听地址（例如设置 `HOST=0.0.0.0`，并以 `npm run dev -w @menswear/web -- --host 0.0.0.0` 启动工作台）。各运营浏览器重新加载扩展 v0.4.0，填写服务器的后端和工作台地址，保存并授权后刷新工作台。新版任务由创建它的浏览器轮询，旧版扩展继续处理无归属任务。可在找品弹窗填写运营昵称和筛选本机任务。客户端 ID 用于队列归属，局域网服务应限制在可信网络内。

在「男装规则 & 偏好记忆」填写 Dify 地址、Dataset ID 与 Dataset API Key，测试连通性后启用并保存。服务端也可从 `.env.example` 列出的环境变量读取配置。启用后会把采纳/驳回的商品信息、标签及备注发送到所选知识库，DeepSeek 规划和评估会参考相关检索片段。手动历史同步会追加最近 50 条记录，重复操作可能产生重复片段。同步失败的记录仍保留在本地，可在配置页查看状态并手动补同步。
