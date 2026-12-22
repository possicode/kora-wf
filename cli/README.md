# @possicode/kora-wf

开源项目，源码见 [github.com/possicode/kora-wf](https://github.com/possicode/kora-wf)。

kora-wf 命令行工具，要求 Node.js >= 22.12。

```bash
npm install --global @possicode/kora-wf
cd /path/to/project
kora-wf install     # 安装技能到当前项目；加 --scope user 装到用户目录
kora-wf board       # 启动只读面板 http://127.0.0.1:4173
```

| 子命令 | 用途 |
| --- | --- |
| `install` | 安装随包技能；`--from <zip>` 安装已打包的 bundle |
| `lint` | 只读校验工作流定义 |
| `pack` | 把 bundle 目录打包成 zip |
| `board` | 启动工作流面板，需与 run 数据在同一目录 |

`lint`、`pack` 由编排技能内部调用，通常不需要手动执行。各命令的参数与行为用
`kora-wf <子命令> --help` 查看。

没有全局安装时，在命令前加 `npx --package @possicode/kora-wf`，例如：

```bash
npx --package @possicode/kora-wf kora-wf install
```
