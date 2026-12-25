---
name: liquid-glass-web
description: >-
  Apply authentic Apple Liquid Glass (iOS 26 / macOS Tahoe style) optical glass aesthetics
  to web pages, apps, dashboards, landing pages, and interactive UI components.
  Framework-agnostic and zero-dependency (HTML/Vue/React/Svelte): features single-context
  WebGL2 DOM refraction, golden-angle spiral frost, Fresnel specular rims, warm caustics,
  environmental color reflection, out-of-phase jelly springs, volume-preserving pull physics,
  and free-at-rest idle scheduling.
  Use whenever the user asks for "液态玻璃", "Liquid Glass", "苹果玻璃风格", "流体玻璃",
  "折射玻璃 UI", "高透的李逵", or wants to upgrade a web interface beyond flat backdrop-filter blur.
---

# Liquid Glass Web v2.0（跨框架、零依赖苹果液态玻璃网页指南）

本技能用于将任意技术栈的网页（纯 HTML / React / Vue / Svelte / Next.js）打造成具备**全浏览器真实光学折射、黄金角螺旋磨砂、边缘环境反光、底部暖色焦散、果冻弹簧物理与静止零开销**的苹果 Liquid Glass（iOS 26 / macOS Tahoe）风格。

---

## 一、核心视觉与工程铁律

1. **玻璃是功能浮层，不是全屏背景**
   - 只把液态玻璃用在浮动控件与核心交互层：胶囊导航栏、底部 Dock、按钮组、分段控制器、浮动工具条、媒体卡片、弹出菜单。
   - **禁止**把长表单、大段阅读区或侧栏容器全部糊成玻璃，避免层级坍塌。
2. **禁止玻璃套玻璃（No Glass-on-Glass）**
   - 同一视觉层级最多存在一层主要折射玻璃；内部选中态胶囊用高通透微亮填充，不叠第二层折射。
3. **双材质分工：`clear` vs `tinted`**
   - **Clear（默认 `data-lg-material="clear"`）**：背后有摄影、极光渐变、网格、文字等丰富视觉内容时使用，启用完整光学折射、色散与环境反光。
   - **Tinted（`data-lg-material="tinted"` + `.lg-tinted`）**：背后是单调纯白/纯黑底板时使用着色玻璃，避免透明玻璃发灰失焦。
4. **自动亮度反色与对比度护栏**
   - 通过 `LiquidPhysics.detectBackdropTone(el)` 自动沿 DOM 父链计算背景相对亮度（阈值 `0.52`），写入 `data-glass-tone="light" | "dark"` 自动切换文字颜色，保证正文满足 WCAG AA（≥ 4.5:1）。
5. **静止零开销（静默运行，严禁暴露 GPU 状态 UI）**
   - 引擎底层按需 `wake()` 调度，动画收敛且无交互时自动停帧休眠，不空转烧显卡。
   - **严禁在生成的网页界面中添加任何 GPU 状态、渲染引擎名称、FPS、休眠指示灯或类似技术调试徽章**（如“0% GPU”、“GPU 合成器”、“WebGL2 运行中”等），保持界面纯净克制。
6. **物理间距规范**
   - 支持相邻融并的按钮组（`.lg-btn-group`）内间距保持 `4px ~ 6px`（按住拖动靠近时会像水滴一样无缝拉丝融合）；不希望误融并的独立按钮保持 `≥ 8px` 间距。

---

## 二、零依赖跨框架渐进架构（不限技术栈）

按以下优先级自动协作，**不绑定 React/Vue/Tailwind/Three.js，零实验性 Flag**：

| 层级 | 模板资产 | 能力与适用场景 | 浏览器覆盖 |
| :--- | :--- | :--- | :--- |
| **智能自适应主入口（推荐）** | [liquid-physics.js](./templates/liquid-physics.js) + [liquid-refraction.js](./templates/liquid-refraction.js) + [liquid-glass-engine.js](./templates/liquid-glass-engine.js) | 调用 `createAdaptiveLiquidGlass()` 自动路由：**Chromium 走 120Hz 原生 GPU 合成器真折射（滚动 0ms 延迟、0px 错位、0 卡顿，含代理场法线/RGB 色散/暖色焦散）**；**Safari / Firefox 自动无缝切换至共享视口缓存的单 WebGL2 DOM 引擎**；全平台统一具备果冻弹簧、保体积 PULL 拉伸、按压内散射与底层静默休眠 | Chrome / Edge / Safari / Firefox（100% 现代浏览器） |
| **独立视觉舞台（Hero 液滴融合）** | [liquid-glass-webgl.js](./templates/liquid-glass-webgl.js) | 适合 Hero 焦点区与高表现力动态背景上的多水滴 Smooth-Min 拉丝融合、黄金角螺旋磨砂与拖拽交互，带离屏 `IntersectionObserver` 自动节能 | 全现代浏览器 |
| **全浏览器 CSS 保底基座** | [liquid-glass.css](./templates/liquid-glass.css) | 禁用 GPU/WebGL、首帧加载前或 `prefers-reduced-transparency` 开启时的优雅降级 | 100% 浏览器 |

> 如项目本身就是 **React 19 + Tailwind CSS v4** 并需要 21 个现成无障碍表单组件（Select / Date Reel / Dialog 等），也可参考 [references/liquid-dom-integration.md](./references/liquid-dom-integration.md) 中收录的开源生态（Liquid Glass UI & Liquid DOM）。

---

## 三、标准落地流程（3 步接入任意网页）

1. **引入样式与自适应引擎脚本**
   - 引入 [templates/liquid-glass.css](./templates/liquid-glass.css)、[templates/liquid-physics.js](./templates/liquid-physics.js)、[templates/liquid-refraction.js](./templates/liquid-refraction.js) 与 [templates/liquid-glass-engine.js](./templates/liquid-glass-engine.js)。
   - 为需要液态玻璃质感的元素添加 `.lg-surface`、形态类（`.lg-pill` / `.lg-card` / `.lg-dock` / `.lg-btn` / `.lg-icon-btn`）以及 `data-liquid-glass` 属性。
2. **配置材质、光学档位与液态物理手感**
   - 光学档位：`.lg-clear`（晶莹）、`.lg-regular`（标准）、`.lg-frosted`（高可读）、`.lg-droplet`（强透镜）、`.lg-tinted`（纯色底着色）、**`.lg-likui`（高透的李逵，专属极致高透锐折射模式）**。
   - 液态手感属性：
     - `data-lg-preset="likui"`（或直接加类名 `.lg-likui`）：一键激活「**高透的李逵**」专属模式；
     - `data-lg-pull`：开启按住拖拽**保体积拉伸（PULL）**与橡皮筋阻尼回弹；
     - `data-lg-cohesive="true"`：在 WebGL2 模式下开启相邻 `< 6px` 按钮的 **SDF 水滴融并**；
     - `data-lg-material="clear" | "tinted"`：指定透明折射或着色玻璃材质；
     - 可选光学微调：`data-lg-bezel`、`data-lg-refraction`、`data-lg-aberration`、`data-lg-blur`、`data-lg-caustic`、`data-lg-mirror`。
   - 调用 `const engine = createAdaptiveLiquidGlass({ engine: 'auto' })` 即可一键激活全页（Chromium 自动走零延迟原生合成器真折射，Safari/Firefox 自动走单 WebGL2 共享缓存引擎，不要把引擎/GPU 状态渲染到页面 UI 中）。

### 专属定制模式：「高透的李逵」（`.lg-likui` / `data-lg-preset="likui"`）

当用户指定“把某区域 / 某组件做成**高透的李逵**”时，**严格按以下 7 项光学参数落地**（零模糊完全高透、极窄锐利倒角、拉满边缘折射与彩虹色散、超艳丽通透饱和度与高粘连液滴融合）：

| 参数 | 数值 | 对应属性 / 配置项 |
| :--- | :---: | :--- |
| 折射强度 (Refraction) | **`38`** | `data-lg-refraction="38"` / `refraction: 38` |
| 倒角折射带宽度 (Bezel) | **`12px`** | `data-lg-bezel="12"` / `bezelWidth: 12` |
| RGB 边缘色散 (Dispersion) | **`6.0`** | `data-lg-aberration="6.0"` / `aberration: 6.0` |
| 螺旋磨砂半径 (Spiral Frost / Blur) | **`0.0px`** | `data-lg-blur="0"` / `blur: 0` |
| 色彩通透饱和度 (Saturate) | **`2.20`** | `--lg-saturate: 2.2` / `saturate: 2.2` |
| 焦散与环境反光 (Caustic / Mirror) | **`0.35`** | `data-lg-caustic="0.35"` / `caustic: 0.35, mirror: 0.38` |
| 液滴粘连融合度 (Smooth-Min) | **`58`** | WebGL2 舞台 `blendK: 58` |

快捷用法：直接给目标元素加 `class="lg-surface lg-likui ..."` 与 `data-liquid-glass data-lg-preset="likui"`，引擎会自动加载上述完整参数；若同时使用独立 WebGL2 融合舞台（`createLiquidGlassStage`），同步传入 `refraction: 38, bezel: 12, aberration: 6.0, blur: 0, saturate: 2.2, caustic: 0.35, mirror: 0.38, blendK: 58`。
3. **动态背景与节奏控制**
   - 切换页面主题/壁纸后调用 `engine.invalidateAll(true)` 立即刷新 DOM 背景纹理与自动亮度反色。
   - 调用 `LiquidPhysics.setGlassTempo('quick')` 可全局加速交互弹簧与过渡节奏（而不改变弹簧曲线形态）。
   - 详细光学公式与参数表见 [references/optics-and-tokens.md](./references/optics-and-tokens.md)，完整交互范例见 [examples/preview.html](./examples/preview.html)。

---

## 四、交付前视觉与性能自检清单

- [ ] **全浏览器真折射验证**：玻璃倒角边缘对背后的网格、渐变或文字产生清晰弯曲折射，且能观察到轻微 RGB 色散、边缘环境反光与底部暖色焦散。
- [ ] **界面纯净无调试噪音**：页面上不存在 GPU 状态、渲染模式、FPS 或休眠圆点等无意义技术标签。
- [ ] **物理手感验证**：悬停按钮有轻微错频果冻弹性，按住拖动产生保体积拉伸与按压内散射柔光，松手 Q 弹回位；紧邻按钮拉近时平滑融并。
- [ ] **文字可读性与降级安全**：切换浅色/深色背景时 `data-glass-tone` 自动适配文字颜色；禁用 WebGL2 时界面平滑回退到 CSS 液态玻璃，无黑块、无文字丢失。
