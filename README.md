# ZCode Pet

一只住在桌面上的狐娘：ZCode 的 AI 在思考、干活、等你回应还是已经完成，看她一眼就知道；她还会显示当前这一轮写得多快。

zcode-pet 是一个 ZCode 插件，带着一只独立的 Electron 小应用：不改 ZCode 的 `app.asar`，也不重签名。它只读 ZCode 留在磁盘上的事件日志和用量表，所以能和 ZCode 的 Computer Use 同时使用。

## 安装

只需要 ZCode 和 macOS 13 或更高版本（Apple 芯片）。不用 Node，也不用 npm。

1. ZCode → 设置 → 插件 → 发现，在「插件市场」一栏填入 `Kevinzzz6/zcode-pet`（也接受仓库的完整网址），点「添加插件市场」，确认风险提示。
2. 在「市场插件」里安装 `zcode-pet`，然后重启 ZCode。插件第一次加载时如果 ZCode 询问是否启用 `zcode-pet`，选允许。

用命令行是同样的两步：

```sh
zcode plugins marketplace add Kevinzzz6/zcode-pet
zcode plugins install zcode-pet@zcode-pet-marketplace
```

这个仓库本身就是插件市场：`marketplace.json` 列出唯一的插件，插件在 `plugins/zcode-pet/`，桌宠程序就在里面。

**第一次启动要联网等一会儿。** 插件带着桌宠程序，但不带着运行它的 Electron（解压后 259 MB）。所以 ZCode 第一次启动这个插件时会下载一次 Electron `45.6.1`（约 115 MB），核对它的 SHA-256 之后才使用，解压到 `~/.zcode-pet/runtime/`。桌宠在那之后才出现，之前什么都不显示。下载失败就下次启动 ZCode 再试。这一步只发生一次，其余时候不联网。

换了 Electron 版本的更新会再下载一次（从 0.2.0 或更早的版本升上来就是）。旧的那份留在 `~/.zcode-pet/runtime/` 里，可以删。

之后她随 ZCode 一起出现、一起退出。

## 卸载

在 ZCode 里卸载插件并移除市场（设置 → 插件 → 已安装 → `zcode-pet` → 卸载，再到「发现」里移除 `zcode-pet-marketplace`），然后重启 ZCode。

卸载不会动 `~/.zcode-pet`。想收回磁盘空间就把它删掉：里面有约 259 MB 的 Electron，设置和位置也在里面。

## 设置

设置都在 `~/.zcode-pet/config.json`，保存后立即生效：

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 显示桌宠 |
| `scale` | `1.5` | 大小，`0.6`–`2.5` |
| `volume` | `0.9` | 音量，`0`–`1` |
| `sound` | `"duck"` | 音效，`"duck"` 或 `"fx1"` |
| `bubble` | `true` | 点击和状态变化时说话 |
| `tps` | `true` | 气泡里显示输出速度（见下） |

托盘菜单里有同样的开关：

- **隐藏桌宠 / 显示桌宠**
- **大小**：很小、小、中（默认）、大、很大，选了立即生效并记住（写进 `config.json` 的 `scale`）
- **显示速度**：气泡里的测速
- **说话**：点击和状态变化时的台词
- **打开设置文件夹**：打开 `~/.zcode-pet`
- **退出**：随 ZCode 启动时显示“退出（随 ZCode 下次启动再出现）”

除了大小，托盘里的改动只对这一次运行有效，不会写回 `config.json`。

## 测速

气泡里只显示你在 ZCode 里正开着的那个对话的速度：写的时候是估算（≈），这一轮结束后换成精确值（=）显示 12 秒。正开着的对话没在跑、别的对话在跑时，只显示“在忙 · 2”，不显示别人的数字。

错过了精确值，把鼠标停在她身上，会再显示一次当前对话上一轮的精确值（盖“上轮”章），移开就收起。只记桌宠启动以后的回合，不写文件。

有些请求量不出写字速度：中转站把回复攒着最后一下发过来，或者模型先在后台思考、思考内容不显示但照样计入输出。这样的请求单算会是上千 tok/s，她会把它剔掉；一整轮都是这种请求时，改为从发出请求开始计时，并标“含等待”。

ZCode 按可见正文估出来的实时速度，只有和这一轮已完成请求的速度在同一量级（一半到两倍之间）时才显示，差得远就显示已完成请求的速度。这一轮还没有请求完成时没有对照，估算照常显示。有的模型（目前是 Claude Opus）的输出大部分不出现在可见正文里，估算经常对不上，这时你看到的多半是已完成请求的速度。

## 平台支持

目前只支持 macOS 13 或更高版本（Apple 芯片），和 ZCode 自己的要求一样。

其他系统上插件可以装，但不会去下载 Electron，桌宠不出现，ZCode 的扩展日志里会有一行说明。Windows 和 Linux 的桌宠窗口代码还在，但没有在插件市场这种装法下验证过，也没有为它们准备 Electron：Linux 上 Wayland 不能让应用自己摆放窗口，也做不到“透明处穿透、不透明处可点”。

## 和 Canvas 的关系

zcode-pet 是从 [ZCode Canvas](https://github.com/Kevinzzz6/zcode-canvas) 的桌宠拆出来的独立应用，保留了她的样子、气泡、台词、音效和测速。

拆出来之后两边各自演进，读数规则、安装方式和运行方式都不一样了，Canvas 的文档和设计说明不适用于这里；这里的行为以这份 README 为准。

- Canvas 修改 ZCode 的 `app.asar` 来换肤，macOS 上打补丁期间 Computer Use 用不了；zcode-pet 不碰 ZCode 的任何文件，也不重签名，所以能和 Computer Use 共存。
- Canvas 的桌宠住在 ZCode 主进程里，随 ZCode 窗口出现和退出；zcode-pet 是独立应用，由 ZCode 插件启动。
- 两个可以只装一个。同时开着会看到两只桌宠，关掉其中一个即可。

她的文件都在 `~/.zcode-pet/`：`config.json`、`pet-position.json`、`app.log`、`alive`、`inbox/`、`runtime/`（Electron）。运行时对 ZCode 只读，不读对话内容，不开端口。唯一的联网是第一次启动时下载 Electron。

## 开发

需要 Node.js 20 或更高版本。`electron` 这个开发依赖只为类型定义而装：它自己声明要 Node 22.12 以上，更低的版本上安装时会多一条版本警告，不影响使用。

```sh
npm ci
npm run build        # 把插件就地构建到 plugins/zcode-pet，并给两个清单写上版本号
npm run typecheck
npm test             # 加上 ZCODE_PET_LIVE=1 会再向 Electron 的发布方核对写死的校验值
```

`plugins/zcode-pet/` 里的 `extension.js` 和 `app/` 是构建产物，要提交。ZCode 从市场安装插件时不构建任何东西，仓库里是什么就跑什么。改了源码就重新构建，把产物和源码一起提交；CI 会重新构建一遍，检查提交的产物和源码对得上。

想在 ZCode 里试自己的改动，先构建，再用 `npm run pet -- <command>`：

```sh
npm run pet -- install    # 把 marketplace.json 和 plugins/zcode-pet 复制到 ~/.zcode-pet/marketplace，再用 ZCode 的插件管理登记它
npm run pet -- status     # 插件是否装好、Electron 在不在、应用是否在运行
npm run pet -- start      # 不经过 ZCode 的扩展，直接启动；从托盘退出
npm run pet -- uninstall [--purge]
```

`install` 不会修改 ZCode 的配置文件。它会自己找 ZCode 的命令行：`ZCODE_CLI` 环境变量、PATH 上的 `zcode`，或 macOS 上 ZCode.app 内置的那份。找不到或某一步失败时，它会打印在 ZCode 界面里手动添加的步骤，并以退出码 1 结束。

不带扩展启动的那只不知道你正开着哪个对话，也没有 ZCode 的实时速度：只有一个对话在跑时才显示速度，几个同时跑时只显示“在忙 · 2”，悬停也看不到上一轮。已经有一只在跑时不会出现两只：ZCode 拉起的实例优先。

### 换一个 Electron 版本

改 `src/plugin/runtime.ts` 里 `RUNTIME` 的版本号和 SHA-256（取自该版本发布的 `SHASUMS256.txt`），把 `package.json` 里的开发依赖 `electron` 升到同一个大版本（只用它的类型定义），再用 `ZCODE_PET_LIVE=1 npm test` 核对。Electron 按版本号各放一个文件夹：已经装过旧版 Electron 的机器会再下载一次，旧的那份留在 `~/.zcode-pet/runtime/`，可以删。

## 致谢

形象、气泡、台词和音效来自 [zcode-fox-widget](https://github.com/pigeon189/zcode-fox-widget)（MIT）及其上游 [DeepSeek-Balance-Whale-Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget)。

## 许可

[MIT](LICENSE)
