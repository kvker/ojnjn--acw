# projects/game 工作单元说明

「ojnjn」——纯前端 3D（Vite + TypeScript + Three.js）H5 游戏。技术栈参考 Blade & Bark（`~/project/self/mine-daodun--acw/projects/game`），当前为脚手架阶段，玩法与目标平台待确认。

## 技术栈

- 构建：Vite（`base: './'`，产物资源使用相对路径）
- 语言：TypeScript（strict）
- 渲染：Three.js
- 测试：Vitest；端到端浏览器自动化可用 playwright-core

## 常用命令

```bash
npm run dev          # 本地开发（127.0.0.1:5173）
npm run typecheck
npm run test
npm run build        # 类型检查 + vite build -> dist/
npm run check        # typecheck + test + build
```

npm 安装用 `--registry=https://registry.npmmirror.com`。

## 边界与约定

- 当前尚未定义具体玩法、平台 SDK、多语言与发布流程；这些属于待确认事项，不得脑补。
- `index.html` 的页面 title 暂为 `ojnjn`，待正式命名后同步修改。
- 美术资源优先程序化生成（Canvas / 几何体 / WebAudio），避免引入外部网络请求与外部素材。
