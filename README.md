# Liquid Glass Web

> **零外部依赖、框架无关的苹果 Liquid Glass（iOS 26 / macOS Tahoe 风格）网页光学引擎与 AI Agent Skill**
>
> Zero-dependency, framework-agnostic Apple Liquid Glass web optics engine & AI Agent Skill.

[![License: Non-Commercial](https://img.shields.io/badge/License-Non--Commercial-orange.svg)](./LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-brightgreen.svg)](#)
[![Frameworks](https://img.shields.io/badge/Frameworks-HTML%20%7C%20React%20%7C%20Vue%20%7C%20Svelte-blue.svg)](#)

---

## 核心特性

- **零依赖、跨框架**：纯原生 HTML / CSS / JS 实现，不绑定 React、Vue、Tailwind 或 Three.js，任意网页项目均可直接接入。
- **跨浏览器自适应真折射**：
  - **Chrome / Edge（Chromium）**：自动走 120Hz 原生 GPU 合成器真折射（滚动 0ms 延迟、背景文字 0px 错位、0 卡顿）。
  - **Safari / Firefox**：自动无缝切换至**全局单离屏 WebGL2 + 共享视口缓存**渲染引擎（规避 WebGL 上下文数量限制，滚动 O(1) 裁切）。
  - **受限环境**：平滑回退至高质感纯 CSS 液态玻璃与无障碍对比度护栏。
- **电影级光学细节**：圆润代理场凸面折射（消除小圆角折痕）、RGB 三通道边缘物理色散、黄金角螺旋磨砂、菲涅尔非均匀迎光高光、底部暖色焦散（Warm Caustic）与环境彩色反光。
- **苹果级液态物理手感**：解析式阻尼弹簧（永不发散）、X/Y 错频果冻悬停、按住拖动**保体积拉伸（PULL）**与橡皮筋回弹、按压保色相内散射柔光、自动父链背景亮度反色（`data-glass-tone`）。
- **底层静默节能**：静止时自动停帧休眠，不在界面上暴露多余的 GPU / 调试状态徽章。
- **内置丰富光学模式**：支持 `Clear`（晶莹）、`Regular`（标准）、`Frosted`（高可读）、`Droplet`（强透镜）、`Tinted`（着色）以及专属定制模式 **「高透的李逵」**（`0.0px` 零模糊高透、`12px` 极窄锐倒角、`38` 强折射、`6.0` 彩虹色散、`2.20` 高饱和）。

---

## 目录结构

```text
liquid-glass-web/
├── SKILL.md                           # AI Agent Skill 主入口（支持直接 clone 安装）
├── LICENSE                            # 非商业开源许可协议（Non-Commercial）
├── references/
│   ├── optics-and-tokens.md           # 光学原理、弹簧数学模型与完整参数预设表
│   └── liquid-dom-integration.md      # React 19 / WebGPU 开源生态参考
├── templates/
│   ├── liquid-glass.css               # 全浏览器液态玻璃 Token 与组件样式
│   ├── liquid-physics.js              # 解析式弹簧、保体积 PULL 拉伸与自动亮度反色
│   ├── liquid-refraction.js           # Chromium 原生 GPU 合成器零延迟真折射引擎
│   ├── liquid-glass-engine.js         # 全浏览器单 WebGL2 共享缓存引擎 + 智能路由
│   └── liquid-glass-webgl.js          # 独立 WebGL2 Smooth-Min 水滴拉丝融合舞台
├── examples/
│   └── preview.html                   # 源码版交互式预览与实时调参台
└── dist/
    └── liquid-glass-demo.html         # 单文件离线演示包（下载双击即可预览）
```

---

## 快速开始

### 方式一：安装为 AI Agent Skill

本项目根目录即标准 Skill 结构，直接克隆到对应技能目录即可生效：

```bash
# Antigravity 全局安装（所有项目生效）
git clone https://github.com/CoderSSJ/liquid-glass-web.git ~/.gemini/config/skills/liquid-glass-web

# Codex / 通用 Agent 工具全局安装
git clone https://github.com/CoderSSJ/liquid-glass-web.git ~/.agents/skills/liquid-glass-web

# 或仅安装到当前前端仓库供团队共享
git clone https://github.com/CoderSSJ/liquid-glass-web.git .agents/skills/liquid-glass-web
```

安装后在新对话中直接说：
- 「用液态玻璃风格帮我做这个网页 / 导航栏 / 卡片」
- 「把这个区域做成**高透的李逵**」

### 方式二：手动接入任意前端项目（3 步零依赖）

拷贝 `templates/` 目录下的 CSS 与 JS 文件，在页面中引入：

```html
<link rel="stylesheet" href="./templates/liquid-glass.css" />

<!-- 标准透明液态玻璃卡片 -->
<div class="lg-surface lg-regular lg-card" data-liquid-glass>
  你的页面内容
</div>

<!-- 支持按住拖拽拉伸的「高透的李逵」按钮 -->
<button class="lg-surface lg-likui lg-btn" data-liquid-glass data-lg-preset="likui" data-lg-pull>
  高透的李逵
</button>

<script src="./templates/liquid-physics.js"></script>
<script src="./templates/liquid-refraction.js"></script>
<script src="./templates/liquid-glass-engine.js"></script>
<script>
  const engine = createAdaptiveLiquidGlass({ engine: 'auto' });
</script>
```

### 方式三：离线体验交互演示

直接下载仓库中的 [`dist/liquid-glass-demo.html`](./dist/liquid-glass-demo.html)（或前往 [Releases](https://github.com/CoderSSJ/liquid-glass-web/releases) 下载打包好的压缩包），**双击文件即可在浏览器离线预览**，支持切换极光 / 暖阳 / 浅色 / 光学网格背景、拖动水滴融合及实时调节全部光学参数。

---

## 开源许可（非商业）

本项目采用 **[非商业开源许可协议 (Non-Commercial Open Source License)](./LICENSE)** 发布：
- 允许免费用于**个人学习、学术研究、技术评估与非营利开源项目**（需保留原始版权及许可声明）；
- **禁止未经书面授权用于任何商业用途**（含商业产品、付费网站/SaaS、外包商业交付及转售）。
- 如需商业授权，请联系：`static_ssj@outlook.com`（杭州栖界科技有限公司 / 孙士杰）。
