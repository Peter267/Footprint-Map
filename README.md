<img width="1900" height="554" alt="image" src="https://github.com/user-attachments/assets/7b88649e-f152-4de4-bc2a-209ae0a55f73" />

# 足迹地图 (Footprint Map)

一个展示个人旅行足迹的交互式地图应用：默认是一颗可以拖动的立体地球，放大到预设级别后自动变为平面地图；`config.js` 中列出的到访城市会按「第二级行政区」（地级市 / 直辖市下辖区）自动点亮为浅蓝色。

## 功能特点

- **立体地球 ↔ 平面地图自动切换**：默认 3D 地球视图，放大到 `3.45` 级切换平面地图，缩小到 `3.12` 级恢复地球（阈值可在 `config.js` 调整，带迟滞避免抖动）
- **两种底图**：标准使用 Mapbox 中国版样式（`light-zh-v1`，中国政府审图通过，数据由 eMapgo 提供），地形为 Mapbox 全球样式（`outdoors-v12`），两种视图模式下均可切换
- **足迹点亮**：按第二级行政区划点亮的浅蓝色填充 + 描边，点亮结果由 `visitedCities` 在启动时推导，页面不提供编辑入口
- **足迹标记**：不同类型的到访（旅游、研学、出差、探亲、住处）使用不同颜色标记，点击查看时间、形式与笔记
- **地形地球**：立体地球贴一张本地地形图纹理（高程分层设色 + 晕渲 + 海深），大陆呈沙色 / 草绿 / 褐色的地形图配色，海洋按水深分色，取代此前的纯色绿大陆 + 蓝海洋；平面模式仍使用审图通过的浅色底图
- **日夜光照与城市灯光**：按当前时间计算太阳直射点压暗背光半球，夜半球叠加真实城市灯光（NASA VIIRS City Lights），晨昏线与灯光每 5 分钟刷新一次；平面模式自动隐藏
- 地球模式带蓝色边缘光与星空（Mapbox 雾效），国家与海洋名称反白显示
- 界面极简：底图切换位于页面下方中部，缩放与地图版权在右下角，不占用左右两侧视野
- 响应式：窄屏下缩放、版权与 Mapbox 标志在右侧自下而上堆叠，避免与底部切换条重叠

## 技术栈

| 用途 | 选型 |
| --- | --- |
| 地图渲染 | [Mapbox GL JS](https://www.mapbox.com/mapbox-gl-js) 3.35.2（CDN 引入，支持 `globe` 投影与雾效） |
| 底图 | 标准：Mapbox 中国版 `light-zh-v1`（审图通过）；地形：`outdoors-v12` |
| 地球纹理 | 本地生成（Mapzen Terrarium DEM + MODIS IGBP 土地覆盖 + NASA VIIRS City Lights），随仓库提供 |
| 行政区划数据 | 阿里云 [DataV.GeoAtlas](https://datav.aliyun.com/portal/school/atlas/area_selector)，本地构建为 `data/regions.js` |
| 字体 | [LXGW WenKai](https://github.com/lxgw/LxgwWenKai) |

> 早期版本基于 Leaflet，只能做平面墨卡托投影。现按需求改为 Mapbox GL JS：原生支持球体投影、大气与雾效，底图换用与参考站相同的 Mapbox 样式。

## 运行

1. **申请 Mapbox 公开令牌**：登录 <https://account.mapbox.com/access-tokens/> 创建 `pk.` 开头的令牌，并在令牌的 Restrictions 中填写本站域名。
2. **填入令牌**：在项目根目录执行 `node tools/gen-token.mjs pk.xxx` 生成 `token.js`（该文件不入库），或临时用 `?token=pk.xxx` 访问。
3. **启动本地服务器**（地图需要 WebGL 与远程瓦片，不要直接双击 `index.html`）：

```bash
python serve.py          # 默认 http://127.0.0.1:8080/
python serve.py 9000     # 指定端口
```

未填写令牌时页面会显示配置引导卡片，而不是白屏。

项目没有打包步骤：`index.html` 直接加载 `token.js`、`config.js`、`data/regions.js`、`script.js`，改完刷新即可。

## 部署

令牌不进版本库，由构建时注入：

| 平台 | 做法 |
| --- | --- |
| Vercel | 项目环境变量添加 `MAPBOX_TOKEN`，构建命令 `node tools/build.mjs`、输出目录 `public`（仓库已带 `vercel.json`，无需在面板重复设置）。构建脚本注入令牌并把静态文件整理进 `public/` |
| 其他静态托管 | 本地执行 `node tools/gen-token.mjs pk.xxx` 后，把 `token.js` 一并上传（不要提交到仓库） |

`token.js` 已在 `.gitignore` 中，`token.js` 缺失时页面会显示配置引导而不是白屏。

## 目录结构

```
index.html              页面结构（Mapbox GL JS / CSS 走 CDN）
style.css               界面样式
config.js               站点配置：视角、底图、足迹数据（不含令牌）
script.js               地图逻辑：投影切换 / 底图切换 / 点亮交互
token.js                Mapbox 令牌，构建生成，不入库
data/regions.js         476 个第二级行政区边界（前端内嵌，免额外请求）
data/regions.geojson    同一份数据的标准 GeoJSON（供其他工具使用）
data/nine-dash.geojson  南海诸岛界线
assets/terrain/3/       地球地形瓦片（Web Mercator z3，8×8 共 64 张，随仓库提供）
assets/earth-lights.jpg 夜间城市灯光强度图（Web Mercator 2048²）
assets/space.svg        地球模式的星空背景
tools/build-regions.mjs 行政区划数据构建脚本（Node 18+，无第三方依赖）
tools/gen-token.mjs     本地令牌注入脚本（只生成 token.js）
tools/build.mjs         部署构建：注入令牌 + 整理 public/ 目录
vercel.json             Vercel 构建配置
serve.py                本地预览服务器
```

## 配置

### 添加足迹

编辑 `config.js` 中的 `visitedCities`：

```javascript
{
    name: "城市名称",
    lat: 纬度,
    lng: 经度,
    date: "到访时间",
    type: "旅游", // 可选: 旅游, 研学, 出差, 探亲, 住处
    note: "相关笔记"
}
```

### 调整地球 / 平面切换阈值

```javascript
view: {
    globeZoom: 2.35,      // 初始缩放（地球）
    flatEnterZoom: 3.45,  // 放大到该级别 -> 平面地图
    globeBackZoom: 3.12,  // 缩小到该级别 -> 恢复地球
}
```

### 更换底图样式

```javascript
basemaps: {
    standard: 'mapbox://styles/mapbox/light-zh-v1', // 中国版浅色；也可换 streets-zh-v1 / dark-zh-v1
    terrain: 'mapbox://styles/mapbox/outdoors-v12'
}
```

立体地球的表面纹理与底图选择无关，固定使用 `assets/terrain/3/` 下的本地瓦片。

Mapbox 中国版三套样式均通过国内审图：`streets-zh-v1`（街景）、`light-zh-v1`（浅色）、`dark-zh-v1`（暗黑），数据由 eMapgo 提供。
也可以填入自建的 Mapbox Studio 样式地址（`mapbox://styles/你的账号/样式ID`）。

### 链接参数

```
?token=pk.xxx                      临时指定令牌
?lng=116.4&lat=39.9&z=5.4&bm=terrain   指定初始视角与底图
```

## 重新构建行政区划数据

数据源为 DataV.GeoAtlas（GCJ-02），构建时做 Douglas-Peucker 抽稀（容差 0.006°）与坐标取整：

```bash
node tools/build-regions.mjs
```

输出 `data/regions.geojson`（1.8 MB）、`data/regions.js` 与 `data/nine-dash.geojson`。修改 `TOL` 环境变量可调整精度。

## 说明

- **坐标系**：行政区划数据来自 DataV（高德系 GCJ-02）。标准底图为 Mapbox 中国版样式（eMapgo 数据），与中国地图口径一致；地形底图与地球纹理为全球数据（WGS84），二者在高倍下约有百米级偏移，肉眼基本不可见。
- **行政区划口径**：普通省份取地级市 / 自治州 / 盟 / 地区；直辖市与特别行政区取其下辖区县，共 476 个。
- **底图服务合规**：标准底图使用 Mapbox 中国版样式（政府审图通过，数据由 eMapgo 提供）；地形底图与地球纹理为 Mapbox 全球样式 / 公开科学数据，无中国版替代。公开部署前请按当地要求自行评估。
- **地形纹理**：基于 Mapzen Terrarium 高程（含海深）与 MODIS IGBP 年度土地覆盖生成，高程分层设色 + 西北向晕渲，切片为 Web Mercator z3；太阳赤纬与均时差为近似算法（晨昏线误差约 0.5° 以内）。
- **城市灯光**：取自 NASA GIBS `VIIRS_CityLights_2012`，只保留暖色灯光并做辉光处理；夜色纹理按 1536×1536 墨卡托生成，仅覆盖 ±85°，两极极点附近有约 5° 不参与压暗，低倍球体下位于球缘，视觉影响可忽略。
- **令牌安全**：`pk.` 令牌会暴露在前端，请务必在 Mapbox 控制台配置 URL 限制；不要把带 `sk.` 的密钥写入仓库。

## 开源协议

本项目采用 [MIT 许可证](https://opensource.org/licenses/MIT) 开源
