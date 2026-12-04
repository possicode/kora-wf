import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginSvgr } from "@rsbuild/plugin-svgr";
import { pluginTailwindcss } from "@rsbuild/plugin-tailwindcss";
import { BOARD_HOST, BOARD_PORT } from "@possicode/kora-wf-board-contract";

/** 与 board/contract/src/protocol.ts 保持一致。 */
const BOARD_ORIGIN = `http://${BOARD_HOST}:${BOARD_PORT}`;

export default defineConfig({
  plugins: [pluginReact(), pluginSvgr({ svgrOptions: { exportType: "named" } }), pluginTailwindcss()],
  source: {
    entry: { index: "./src/index.tsx" },
  },
  html: {
    // 模板在 public/index.html，标题与骨架都由它决定
    template: "./public/index.html",
  },
  output: {
    // 产物由 cli 在打包时复制到 cli/web，`kora-wf board` 从那里提供静态资源
    distPath: { root: "dist" },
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
