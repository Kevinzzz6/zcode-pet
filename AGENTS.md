# AGENTS.md

以下规则只针对修改本仓库的代码。

- 提交前运行 `npm run typecheck`、`npm test`、`npm run build`。
- 桌宠出问题时，最坏结果只能是“桌宠没出现”或“某项显示不生效”：不改 ZCode 的安装目录，不向宿主抛异常，hook 脚本永远退出 0，除第一次取 Electron 外不联网。
- `plugins/zcode-pet/` 里的 `extension.js` 和 `app/` 是构建产物，要跟源码一起提交：ZCode 从市场安装时不构建，仓库里是什么就跑什么。`npm run build` 生成它们，CI 会重新构建并比对。
- 安装/卸载只走 ZCode 自带的插件管理。这个仓库本身就是插件市场：`marketplace.json` 在根目录，插件在 `plugins/zcode-pet/`。开发者用 `npm run pet -- install` / `uninstall`，不直接编辑 `~/.zcode/cli/config.json`；ZCode CLI 不可用时打印手动步骤并以 1 退出。
- 运行应用的 Electron 不随插件携带，由 extension 在哪台机器第一次需要时下载（`src/plugin/runtime.ts`，只支持 macOS Apple 芯片）。换版本要同时改版本号、写死的 SHA-256 和 `package.json` 里开发依赖 `electron` 的大版本，并用 `ZCODE_PET_LIVE=1 npm test` 核对。
