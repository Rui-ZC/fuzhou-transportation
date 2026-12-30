# 福州交通项目交接文档

## 本次交付

- 修复高德 JS API 底图代理。`/v4/map/styles` 与 `/vmap/` 请求转发到 `webapi.amap.com`，其余高德 REST 请求转发到 `restapi.amap.com`，安全密钥只在服务端追加。
- 增加高德配置接口的运行时校验和底图重试逻辑。保存配置后会立即尝试加载，不需要刷新页面。
- 增加 `fz-transit-preferences` cookie。页面会保存当前模式、站点、线路、方向、图层开关、运行图显示方式和比例等习惯。服务端提供 `/api/preferences` 读写接口，Cookie 有效期 180 天。
- 增加 `DEMO_MODE=1`。没有实时授权时，服务端使用本地数据提供地铁到站、公交线路、公交车辆、公交到站、国铁位置和公交目录演示结果。
- 静态 Demo 配置文件包含 Demo API 配置，页面在 GitHub Pages 上仍可展示演示地铁到站和铁路位置。
- 增加 `web/favicon.svg`，并在页面头部配置 favicon 与 Apple Touch Icon。
- 增加 About 弹窗和页脚入口，展示项目说明与 MIT + NO CLAUDE（MITNC-1.0）协议链接。
- 增加根目录 `LICENSE`，并在静态 Demo 构建时一并复制到 `site/LICENSE`。

## 启动

```powershell
npm start
```

默认地址是 `http://127.0.0.1:5186`。`.env.example` 已包含 `DEMO_MODE=1`。接入高德时填写 `AMAP_JS_KEY` 与 `AMAP_SECURITY_CODE`，在高德控制台把实际访问域名加入 Web 服务白名单。

## 发布

```powershell
npm test
node tools/build_site.mjs
```

GitHub Actions 文件 `.github/workflows/ci.yml` 会在 `main` 分支推送后执行测试、生成 `site`、部署 GitHub Pages，并创建构建 Release。生产服务需要使用 Node.js 22，设置 `DEMO_MODE=0` 后才会只使用已配置的实时数据源。

## 接口检查

- `GET /api/config` 返回高德配置状态、Demo 状态和实时源状态。
- `POST /api/config` 接收 `{ "key": "...", "securityCode": "..." }`，并写入项目根目录 `.env`。
- `GET/POST /api/preferences` 使用 Cookie 保存前端偏好。
- `/_AMapService/*` 是高德安全密钥代理。浏览器不会收到 `AMAP_SECURITY_CODE`。

## 验证记录

- `npm test` 通过 6 个测试。
- 本地服务检查通过。`GET /api/config` 返回 Demo 状态，`GET /api/metro/live` 返回演示到站，`/_AMapService/v4/map/styles` 返回 200。
- `node tools/build_site.mjs` 生成静态 Demo，并包含 favicon 与 `demo-config.json`。

## 运维注意

- 高德 Web Key 的访问域名白名单必须包含部署域名。Node 服务通过同源代理转发高德请求，页面不需要暴露安全密钥。GitHub Pages 静态 Demo 没有服务端代理，设置弹窗会把 Key 和安全密钥保存在当前浏览器的本地存储，并用高德 JS API 的 `securityJsCode` 直接加载底图。
- `.env` 不纳入 Git。生产环境通过部署平台的环境变量或服务器本地 `.env` 注入密钥。
- Cookie 只保存页面偏好与公开 Web Key 相关状态，不保存高德安全密钥。服务端的安全密钥仍只存在环境变量或 `.env`。
- MITNC-1.0 是源码可用协议，不是 OSI 标准开源许可证。本项目采用 MIT + NO CLAUDE 版本，排除 Anthropic、Claude、Claude Code 及其相关系统，完整条款以仓库内 `LICENSE` 为准。
