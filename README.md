# 福州交通出行仪表盘

福州地铁、公交和国铁的本地查询看板。按合肥 `CITY-PLAYBOOK.md` 的方法，地铁地图、运行图和站点面板共用同一份数据。

在线 Demo 由 GitHub Pages 自动发布。 [https://rui-zc.github.io/fuzhou-transportation/](https://rui-zc.github.io/fuzhou-transportation/)

每次推送到 `main`、手动触发或定时任务运行时，GitHub Actions 会执行测试、生成 Demo、部署 Pages，并创建带构建产物的 Release。在线静态 Demo 使用仓库快照，公交和授权实时接口在本地 Node 服务中运行。

## 启动

需要 Node.js 22 或以上版本，无需安装 npm 依赖。

```powershell
npm start
```

打开 [http://127.0.0.1:5186](http://127.0.0.1:5186)。地铁基础资料和地理线网可离线查看。公交、国铁和高德底图在查询时联网。

## 公交 Cloudflare Worker

`worker/` contains a Cloudflare Worker proxy for the 福州市民卡公交接口. Deploy it with `wrangler deploy` from that directory. Set `BUS_API_URL` to the deployed Worker URL when running `node tools/build_site.mjs`, so the static site sends `/api/bus/*` requests to the Worker.

启用高德街道底图时，将 `.env.example` 复制为 `.env`，填入高德 Web 端应用的 `AMAP_JS_KEY` 与 `AMAP_SECURITY_CODE`，在高德控制台配置访问域名，再重启服务。Node 服务只向浏览器提供 Web Key，安全密钥由本站 `/_AMapService/` 代理使用。GitHub Pages 静态 Demo 没有服务端代理，设置弹窗会把两项配置保存在当前浏览器本地，并直接用高德 JS API 加载底图。

服务端支持 `DEMO_MODE=1`。没有实时授权时，地铁、公交和国铁接口使用仓库内的演示数据，便于本地联调和验收。页面会用 Cookie 保存模式、站点、线路、图层和运行图设置，保存 180 天。完整交接信息见 [HANDOFF.md](HANDOFF.md)。

项目采用 MIT + NO CLAUDE（MITNC-1.0）协议。它保留 MIT 式授权，同时排除 Anthropic、Claude、Claude Code 及其相关抓取、训练和评测系统。完整条款见 [LICENSE](LICENSE)。

## 数据覆盖

「总览」叠加地铁、公交、国铁，可单独开关图层。地铁位置按排班推算。公交位置跟踪公交页当前选中的线路和方向。公交目录按市民卡返回的线路 ID 去重，查询时更新，并用本地快照支持离线浏览。2026 年 12 月 25 日快照包括 453 条线路、898 个方向，453 条都有可画几何。这个数字代表市民卡的目录覆盖。

鼠标位于地图上时，直接用滚轮围绕指针缩放。总览图例的「仅看公交」会隐藏其他交通图层，并适配公交线网范围。公交页保留可分页筛选的完整市民卡线路目录。

公交默认地图使用线路站序中的 5,452 个站点 ID。缩放后显示更多站名，点击站点或文字查看经过线路。地铁站在公交和总览图上也可点击。快照生成时有两条线路的站序查询失败，已保留早前的线路几何。

选择公交线路后，地图绘制该线路两个方向的线路和全部有效 GPS 车辆，右侧同时显示双向车辆、下一站和预计到站状态。选中线路的首站后，右侧还会列出该站的其他公交线路。

国铁底图来自 [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，ODbL 1.0。福州及周边矩形范围内按名称汇总 16 条线路及联络线、24 个铁路站点，滨海快线归入地铁。包含福厦高铁福州段（OSM 命名为甬广高速线）、合福高速线、福平线、杭深线等。已校验站号的 11 个铁路站点可点选查询 12306。

基础资料核查日期为 2026 年 12 月 24 日。运营日和界面统一使用北京时间，以 04:00 为运营日边界。末班跨午夜时显示「次日」。

| 数据 | 来源与覆盖 | 缺口 |
| --- | --- | --- |
| 地铁逐站首末班、行车间隔 | [福州地铁服务时间](https://www.fzmtr.com/services/schedule)。1、2、4、5、6 号线和滨海快线，共 121 个停靠站序、106 座运营站、14 座换乘站 | 临时调图和节假日调整以运营方公告为准。班次间隔计算使用自然工作日和周末 |
| 地铁站点与换乘 ID | [高德福州地铁图](https://maps.amap.com/ssr/subway/fuzhou-3501)及其线网数据。GCJ-02。站组按高德 ID 合并，运行方向和站序由运营方页面核对 | 高德列出的莲花、壶井、滨海西无官网运营时刻。地图以站间连线表达线路 |
| 运行图和列车位置 | 首末班使用逐站公布值。1、2、4、5、6 号线在已公布间隔时段内据首末班生成估算车次。地图按这些班次显示推算位置，站点面板显示预计到站分钟和计划时刻。6 号线展示万寿区间边界车次。滨海快线绘制已公布的普通首末班、清晨直达和大站车 | 分钟级数据未细分停站秒数。滨海快线普通车只有最小间隔，全天快车缺少准确发车相位，运行图保留已知车次 |
| 地铁实时预测 | [e福州地铁时刻查询](https://zh-dtcx.efzhou.com:8090/metro-time-front/#/homePage?showFlag=1)独立访问时，线路与站点 API 返回业务 401。看板提供站级实时接入契约 | 缺可用的福州地铁预测数据源 |
| 公交 | [福州市民卡实时公交](https://che.fzsmk.cn/#/Home)。线路目录、站序、GPS、到站距离、起点发车计划和运营公告。选线后每 20 秒查询动态数据 | 白天验证取得 1 路 GPS 和 16 路距离回报。位置筛除超过 120 秒的 GPS |
| 车来了 MCP | 已评估公开仓库与工具说明，当前看板使用福州市民卡这一已验证的城市数据源 | 此环境没有已连接的车来了 MCP 工具 |
| 国铁 | [铁路 12306 正晚点](https://www.12306.cn/zgzfw/resources/web/zwdcx.html)与 rail.re 交路记录。没有授权位置接口时，地图显示明确标注的排班推算位置，并提供正晚点查询 | 实测车次候选可查，抽查正晚点返回「查询失败，请稍后重试」。公开正晚点接口没有列车经纬度，列车状态网页带验证流程 |

公交页默认围绕福州市政府查询站点。要查看其他区域，可输入公交线路名或站名，选择具体方向和站点。起点预计发车作为独立字段展示。

## 地铁实时接口

在 `.env` 设置 `FZ_METRO_LIVE_URL`。如授权接口需要 Bearer Token，设置 `FZ_METRO_LIVE_TOKEN`。本地服务向该地址发出 GET，查询参数 `station` 是 `web/data/network.json` 中的高德站组 ID。运营方站号可在上游适配器内按站组映射。

返回示例。时间字段为 Unix 毫秒，接入时使用实际观测与预测时间。

```json
{
  "station": "350100020612036",
  "is_fixture": true,
  "rows": [
    {
      "line": "1号线",
      "terminal": "三江口",
      "observedAt": 1798134000000,
      "arrivalAt": 1798134060000
    }
  ]
}
```

带 `is_fixture: true` 的响应显示「演示到站」。服务端核对查询车站、过站线路、预测时间，并滤除观测超过 90 秒的数据。实时预测用于站点到发栏。

## 国铁列车位置接口

按车次查询时，页面独立请求 [rail.re 的开源前端](https://github.com/Arnie97/moerail)所用的公开接口，展示最近五条车次动车组交路记录。字段包括车组编号和记录时刻。列车经纬度仍使用单独的位置源。

配置 `FZ_RAIL_LIVE_URL` 后，本地服务以 GET 查询列车位置，如需 Bearer Token 可设置 `FZ_RAIL_LIVE_TOKEN`。上游返回 `coordinateSystem: "GCJ-02"` 和 `vehicles`，每条包括 `train`（车次）、`point: [经度, 纬度]`、`observedAt`（Unix 毫秒）。服务端丢弃超出线网范围或超过 90 秒的记录。测试源可声明 `is_fixture: true`，页面标为演示位置。rail.re 开源项目当前公开的是车次与动车组交路记录，没有公开列车实时经纬度接口，因此看板不会把交路记录画成实时车辆。拿到铁路运营方位置接口后只需配置这两个变量即可显示地图车辆。

## 重建和验证

```powershell
python tools/build_network.py --checked 2026-12-24
node tools/update-bus-catalog.mjs
node tools/update-bus-geometry.mjs
python tools/build_rail.py
npm test
```

生成器从官网服务时间和高德线网读取数据，对照每条线的站点数量、运营站序和坐标。重新核查时使用当天日期。上游页面更新导致逐线核验失败时，先核查变化。可用 `--operator` 和 `--amap` 传入本地源快照重建。

本地验证包括逐线站序数量与换乘组、首末班跨午夜、运行图和位置联动、区间与大站车、实时夹具和过期过滤。Edge 桌面及手机尺寸验证覆盖搜索、选站、切线、缩放、运行图、首末班表、公交方向切换和国铁换乘联动。
