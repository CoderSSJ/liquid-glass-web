# Liquid Glass Web

网页端液态玻璃（Liquid Glass）效果实现与 AI Agent Skill。采用原生 HTML / CSS / JavaScript 编写，无外部运行时依赖，不限定前端框架。

- **在线效果预览**：https://coderssj.github.io/liquid-glass-web/

## 实现方式

- **渲染路由（`createAdaptiveLiquidGlass`）**：
  - Chromium 浏览器：基于圆角矩形 SDF 烘焙凸面法线位移贴图与高光/焦散贴图，通过 SVG `<filter>` 配合 `backdrop-filter` 渲染边缘折射与 RGB 通道色散。
  - 非 Chromium 浏览器：使用单个离屏 WebGL2 上下文与视口背景缓存绘制折射表面，并回拷至各元素的 2D Canvas。
  - 不支持上述特性时：回退为标准 CSS `backdrop-filter` 样式。
- **交互与物理（`liquid-physics.js`）**：提供解析式阻尼弹簧、悬停微动效、按住拖拽拉伸（`data-lg-pull`），以及沿 DOM 父链计算背景亮度以切换明暗文本（`data-glass-tone`）。
- **独立液滴融合画布（`liquid-glass-webgl.js`）**：基于 WebGL2 片元着色器与 Smooth-Min SDF，支持拖拽液滴与主胶囊的融合演示。

## 内置样式与预设

- 基础档位：`.lg-clear`、`.lg-regular`、`.lg-frosted`、`.lg-droplet`、`.lg-tinted`
- 自定义预设「高透的李逵」（`.lg-likui` / `data-lg-preset="likui"`）：
  - `refraction: 38`、`bezelWidth: 12`、`aberration: 6.0`、`blur: 0.0`、`saturate: 2.20`、`caustic: 0.35`、`blendK: 58`

## 目录结构

```text
liquid-glass-web/
├── SKILL.md                           # Agent Skill 定义与使用规范
├── LICENSE                            # 专有版权声明
├── references/
│   ├── optics-and-tokens.md           # 光学公式、弹簧参数与预设数值
│   └── liquid-dom-integration.md      # 第三方开源库集成参考
├── templates/
│   ├── liquid-glass.css               # 样式变量与基础组件类
│   ├── liquid-physics.js              # 弹簧物理与背景亮度检测
│   ├── liquid-refraction.js           # SVG backdrop-filter 折射实现
│   ├── liquid-glass-engine.js         # 单 WebGL2 引擎与自适应入口
│   └── liquid-glass-webgl.js          # 独立 WebGL2 液滴融合画布
├── examples/
│   └── preview.html                   # 交互预览与参数调节页
├── dist/
│   └── liquid-glass-demo.html         # 全部样式与脚本内联后的单文件预览页
└── docs/
    └── index.html                     # GitHub Pages 在线演示入口
```

## 使用方法

### 作为 Agent Skill 使用

将仓库目录放入对应工具的技能目录：

- Antigravity 全局：`~/.gemini/config/skills/liquid-glass-web`
- 通用全局：`~/.agents/skills/liquid-glass-web`
- 项目级：`<project>/.agents/skills/liquid-glass-web`

### 在网页中直接引入

```html
<link rel="stylesheet" href="./templates/liquid-glass.css" />

<div class="lg-surface lg-regular lg-card" data-liquid-glass>内容</div>

<button class="lg-surface lg-likui lg-btn" data-liquid-glass data-lg-preset="likui" data-lg-pull>
  按钮
</button>

<script src="./templates/liquid-physics.js"></script>
<script src="./templates/liquid-refraction.js"></script>
<script src="./templates/liquid-glass-engine.js"></script>
<script>
  createAdaptiveLiquidGlass({ engine: 'auto' });
</script>
```

### 在线与本地预览

- 在线预览：https://coderssj.github.io/liquid-glass-web/
- 本地预览：直接用浏览器打开 `dist/liquid-glass-demo.html`，或通过本地静态服务访问 `examples/preview.html`。

## 开源许可

本项目采用非商业署名开源许可协议（详见 [LICENSE](./LICENSE)）：

- 仅限非商业用途免费使用、修改与分发（禁止未经授权的商业使用）。
- 使用或分发本项目时必须保留原作者署名：**孙士杰（CoderSSJ）**，并保留原始许可声明。
- 商业授权联系：`static_ssj@outlook.com`。
