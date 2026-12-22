# 网页版资源包系统：支持范围与实测记录（2026-12-23）

浏览器实测环境：本地 VoxelMC 站点 + Xvfb / Mesa 真实 WebGL2，逐个把 `rp-tests` 的 50 个资源包送进页面自身的
`rpCollectFromZip` → `rpBuildPack` → `ResourcePacks.addPack` → `ResourcePacks.apply`，再检查 `renderer` 状态与
`gl.getError()`。

## 结果概览

- 50 个样本中 **37 个可以导入并应用**（之前 19 个），13 个仍不支持或只含数据文件。
- 应用后 `gl.getError() === 0`，换包 / 停用 / 删除后能还原到原版贴图与原始分辨率。
- 主要收益：任意分辨率方块 / 物品贴图、粒子贴图、实体贴图、CEM 实体动作、ETF 随机实体、GUI / HUD / 环境贴图、
  OptiFine 自定义天空层、自定义音效、动画 `.mcmeta` 时序、旧版或 26.4 字体替换。

## 已支持的资源类型

| 类型 | 来源路径 | 实现 |
| --- | --- | --- |
| 方块 / 物品贴图 | `assets/minecraft/textures/block\|item/**.png` | 进图集，保留包自身分辨率（众数宽度，夹 16–128，个别更高分辨率最近邻缩到该尺寸）；支持混合分辨率资源包 |
| 粒子贴图 | `assets/minecraft/textures/particle/*.png` | 映射到图集 `p_<名字>` 层（火焰、烟雾、泡泡、药水、爆裂等） |
| 实体贴图 | `assets/minecraft/textures/entity/**.png` | 进 `ETEX_OVERRIDE`，覆盖对应生物 / 装备 / 船 / 箱子贴图 |
| 实体动作（CEM） | `optifine/cem/**`、`emf/cem/**` 的 `.jem/.jpm/.properties` | 全部模型层（358 层）与 645 条动画表达式全量校验通过；207 个 `.jem` 正常挂载 |
| ETF 随机实体 | `optifine/random/entity/**` 与 `mcpatcher/random/entity/**` 的 `.properties/.png` | 解析 `skins/textures.N`、`weights`、`baby`、`name` 等条件；按实体对象固定随机结果，换包自动失效重选 |
| GUI / HUD / 杂项 | `textures/gui/**`、`textures/misc/**` 等 528 个内置图键 | `src/js/rp_imgmap.js`（由 26.4 官方 jar 逐像素比对生成）把原版路径映射到 `renderer.images` 键；支持 2x/4x 图源按逻辑尺寸绘制 |
| 环境贴图 | `textures/environment/**`、`colormap/*` | 日月、月相（4×2 拆 8 张或 26.4 独立月相图）、云、雨雪、末地天空、群系调色板即时替换 |
| 自定义天空盒 | `optifine\|mcpatcher/sky/world0/sky*.properties` + 3×2 cube 贴图 | 解析 `source/blend/startFade*/endFade*/rotate/speed/axis/weather`，着色器按视线方向取立方体面，支持 alpha/add/multiply/screen/replace 与昼夜淡入淡出（Dramatic Skys 9 层生效） |
| 动画 `.mcmeta` | `textures/**.png.mcmeta` | 记录 `frames` 顺序、每帧 `time`、`frametime`、`interpolate`；运行时用 per-layer 动画表查帧，兼容 prismarine 的 300 tick / 帧；原版 52 组动画时序来自 26.4 jar |
| 字体 | `font/default.json` + `textures/font/*.png` | 解析 bitmap provider 的 `file/chars/ascent`，把包内字形重画到界面字体图集；同时兼容只放 `textures/font/ascii.png` 的旧包；停用后还原 |
| 音效 | `sounds.json` + `assets/minecraft/sounds/**/*.ogg` | 合并事件表，按事件名覆盖候选音效与音量 / 音高；`Sound.decode` 优先用包内音频；切换包时清音效缓存 |
| 着色器（局部） | `shaders/core/lightmap.fsh` | 识别“整张 lightmap 输出白色”的 Fullbright UB 类效果，把光照表涂满白并立即生效 |
| 持久化 | IndexedDB `voxelmc-resource-packs` | 像素、实体、CEM、动画、GUI 图、音效、随机实体规则、字体、天空层、全亮标记一并保存；启动自动恢复 |

## 仍然不支持的内容

并非所有 Java 版资源包都能生效；下列内容仍会被安全跳过，并在导入结果里说明：

| 未支持 | 说明 / 样本 |
| --- | --- |
| `blockstates/**.json` 与 `models/block/**`、`models/item/**` 的几何 / 变体 | 网页版方块的几何形状由代码定义，不能直接套用原版 JSON 模型；例如 Fast Better Grass（改草方块模型）、Low Shield（改盾牌模型）无法生效 |
| `.properties` 随机方块纹理 / CTM 连接纹理 | `optifine/random/block` 的变体纹理名通常是新的图集层，当前图集只有固定 2793 层；连接纹理需要方块面级邻居匹配，未实现 |
| 语言包 `lang/*.json` | 网页版界面文本为硬编码中文，没有原版语言键系统；语言包（如 PT-BR、Enchantment Descriptions）无法翻译界面 |
| 其它非 minecraft 命名空间 / 模组内容 | 如 Xaero 的小地图图标等模组内容、`waystones`、`legendarytooltips`、AE2 等模组命名空间不参与；Even Better Enchants 的附魔图标属于模组 / 附加功能，不映射 |
| 多数光影包 | 只识别 `lightmap.fsh` 的全亮写法；完整 OptiFine/IRIS GLSL 着色器不能直接放进 WebGL2 渲染管线 |
| 部分杂项 | 如 物品模型 JSON 的自定义图标、X-ray 透视行为（Xray Ultimate 只有 `pack.mcmeta` 时无内容可做） |
| 资源包 GUI 动画（`gui/**.png.mcmeta`） | GUI 动画帧表未接入 |
| 极高分辨率混用 | 图集单格统一尺寸；混合分辨率包中少数更高分辨率贴图会缩到众数尺寸（64x 包里 54 张 128x 会被缩到 64x） |

## 测试样本分类

- **可用（37）**：贴图类（方块 / 物品 / 粒子）、GUI 类（Default Dark Mode、Mandala GUI、Enhanced Boss Bars）、
  环境类（Dramatic Skys、Fullbright UB）、实体类（Fresh Animations / Extensions、Tissou 等 CEM/ETF 实体贴图）、
  Bare Bones / Faithful 32x / 64x / Default HD 128x 等高分辨率包。
- **不可用（13）**：模型几何 / 语言 / 纯数据 / 非 minecraft 命名空间，经 collector 识别后给出明确错误，不影响已有包。

## 改动文件

- `src/js/screens.js`：解析、构建、持久化、应用（图集 / 实体 / CEM / 动画 / GUI / 音效 / ETF / 字体 / 天空 / 全亮）
- `src/js/render.js`：图片覆盖 API、动画查表纹理与着色器、全亮 lightmap、自定义天空盒程序与 `rpSetSky`
- `src/js/ui.js`：逻辑尺寸绘制、字体重建
- `src/js/audio.js`：音效覆盖与缓存清理
- `src/js/emodel.js`：ETF 变体选择、`etex` 变体路径
- `src/js/shaders.js`：光影顶点着色器的动画查表
- `src/js/rp_imgmap.js`（新增）：528 个 GUI / 环境图键映射 + 原版动画时序表
- `tools/rebuild_from_release.py`：把无分段标记的 `rp_imgmap.js` 内联到整页开头
