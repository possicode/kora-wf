import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginTailwindcss } from "@rsbuild/plugin-tailwindcss";

/** 与 cli/src/board/index.ts 的 BOARD_PORT 保持一致。 */
const BOARD_ORIGIN = "http://127.0.0.1:4173";

export default defineConfig({
  plugins: [pluginReact(), pluginTailwindcss()],
  source: {
    entry: { index: "./src/index.tsx" },
  },
  html: {
    // 模板在 public/index.html，标题与骨架都由它决定
    template: "./public/index.html",
  },
  output: {
    // 产物由 cli 随包发布，`kora-wf board` 从 cli/web/ 提供静态资源
    distPath: { root: "../cli/web" },
    cleanDistPath: true,
    legalComments: "none",
  },
  server: {
    port: 3000,
    // 前端使用 BrowserRouter，刷新 /runs/<id> 时回退到 index.html
    historyApiFallback: true,
    proxy: { "/api": BOARD_ORIGIN },
  },
});
