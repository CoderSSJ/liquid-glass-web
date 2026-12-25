# 开源液态玻璃生态集成参考（React / WebGPU 专项）

本技能自带的 `templates/liquid-glass-engine.js` + `liquid-physics.js` + `liquid-glass.css` 已是**零外部依赖、框架无关、全浏览器可用的完整方案**。

如果目标项目本身已绑定特定现代框架生态，也可按需选用以下两套 MIT 开源方案：

---

## 1. Liquid Glass UI（React 19 + Tailwind CSS v4 完整组件库）

- **文档站**：`https://liquidglass.onemorethink.dev/docs`
- **许可证**：MIT
- **核心特点**：
  - 类似 shadcn/ui 的源码拷贝模式，提供 **21 个完整无障碍组件**（`Button`、`Action Button`、`Button Group`、`Tabs`、`Badge`、`Slide to Confirm`、`Card`、`Slider`、`Switch`、`Checkbox`、`Select`、`Dropdown Menu`、`Popover`、`Menu`、`Search`、`Input`、`Dialog`、`Accordion`、`Toast`、`Date Reel`、`Sweep`）。
  - 底层纯 TypeScript 单 WebGL2 上下文 + DOM 区域光栅化 + 静止零开销 + 解析式果冻弹簧与 `pull` 拉伸。
- **CLI 安装方式**（要求 React 19 + Tailwind v4 + `@/` 别名）：
  ```bash
  npx shadcn@4.24.1 add https://liquidglass.onemorethink.dev/r/liquid-glass.json
  ```
- **关键规范**：
  - 仅通过 `props`（`material="clear|tinted"`、`tint`、`size="sm|md|lg|xl"`、`pull`、`tempo="default|quick"`）与 `className` 定制，不改引擎常量；
  - 独立玻璃按钮保持 `≥ 8px` 间距防止误融并。

---

## 2. Liquid DOM（WebGPU + SwiftUI 风格布局，与 LiquidMorph 同源）

- **源码仓库**：`https://github.com/AndrewPrifer/liquid-dom`
- **许可证**：MIT（`@liquid-dom/core` / `@liquid-dom/layout` / `@liquid-dom/react` / `@liquid-dom/three`）
- **适用边界**：
  - 依赖 WebGPU（`navigator.gpu`）及实验性 HTML-in-Canvas Flag（如 `chrome://flags/#canvas-draw-element`）。
  - 更适合 Electron / Tauri / WebView2 桌面宿主或 WebGPU 实验室场景；面向公网用户的常规网页应优先使用本技能自带的跨浏览器 WebGL2 DOM 引擎（`templates/liquid-glass-engine.js`）。
