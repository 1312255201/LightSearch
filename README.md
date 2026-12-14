# 轻搜 · LightSearch

双击 `release\轻搜.exe` 即可启动。适用于 Windows x64，无需安装 ripgrep、Excel 或开发环境。所有搜索都在本机完成，程序不会编辑原文件。

## 文本搜索

1. 选择文件夹，或直接把文件夹拖入窗口。
2. 输入一段文字，例如「连接失败」或 `TODO`，按 Enter。
3. 在左侧选择文件，右侧显示行号、高亮和前后各两行。双击一行可复制显示的文字。「定位文件」在资源管理器中选中文件。

默认按原文匹配，忽略大小写。打开「筛选」可用 `*.txt, *.md` 限制文件类型，或在排除框中输入 `node_modules, target, *.log`。使用正则时可以输入 `ERROR|WARN` 查找两类日志。默认遵守 ripgrep 的忽略规则，显式包含的文件模式可能覆盖忽略规则。

## 表格搜索

1. 点击「表格搜索」，选择单个 CSV、TSV、XLSX、XLSM、XLSB 或 XLS，也可以选择文件夹递归搜索多张表。
2. 如果前两行是标题和说明，实际字段在第三行，请把「表头行」改成 3。
3. 点「选择字段」，从表头勾选一列或多列。也可在输入框里用逗号分隔多个完整列名。留空搜索所有列。工作表留空时包含所有工作表与 CSV，指定名称时只在该工作表里查找。
4. 输入关键词，按 Enter。默认按包含关系匹配。勾选「整格匹配」适合精确查找订单号等内容。
5. 点击结果查看文件名、工作表、字段和单元格位置。Windows 兼容窗口双击命中项预览同一行其他字段，Ctrl+C 复制单元格。Tauri 窗口单击预览，可点「复制」。

**试一试**　选择随附的 `examples` 文件夹，选择「城市」字段，输入「杭州」，勾选「整格匹配」。应找到 [客户.csv](examples/客户.csv) 和 [订单.xlsx](examples/订单.xlsx) 中各一个单元格。「杭州市」和其他列中的「杭州」不会命中。工作表改为「订单」后只剩 C2。

## 快捷键与限制

- Ctrl+O 选择路径，Ctrl+F 聚焦关键词，Enter 搜索，Esc 停止。读取大工作簿时，停止可能需要等到当前文件打开完毕。
- CSV 支持逗号、制表符和分号。优先识别 UTF-8，可在筛选中强制使用 GB18030。CSV 行号按记录计数，带引号的换行内容算一条记录。
- Excel 搜索读取已保存的单元格值，不运行宏、不重算公式。格式化日期、金额和用数字格式补出的前导零可能与 Excel 显示不同。加密文件需要先另存为未加密副本。列名含逗号时可先留空搜索全部字段。
- 选择字段时最多预览 30 个文件、1000 个字段。实际搜索不受这个预览数量限制。结果最多显示 5000 个匹配行或单元格，约 12 MiB。过长的文本显示片段，同行预览最多列出 16 个其他非空字段。
- 不搜索 PDF、图片或 Word 的内部内容。表格模式使用 Rust 的 CSV 解析器和 calamine，文本模式使用内置的 ripgrep 16。第三方声明见 [ThirdParty.txt](public/ThirdParty.txt)。

## 首次启动

主窗口使用 Tauri 2。在系统 WebView2 初始化超过 3 秒时，程序会自动打开 Windows 原生兼容窗口，避免长时间白屏。兼容窗口基于 .NET Framework WPF，使用同一套 Rust 搜索引擎，通过进程管道通信。程序会记住上次成功打开的界面。可用 `轻搜.exe --tauri` 单次强制尝试 Tauri，或用 `轻搜.exe --compat` 直接启动原生窗口。

最近 12 次搜索条件存放在 `%LOCALAPPDATA%\com.lightsearch.desktop\history.json`，可在历史记录中清空。该目录还保存启动耗时与模式（startup.log），以及按需释放的内置程序。仅复制轻搜主程序即可运行。

## 致谢与第三方组件

轻搜建立在下列开源项目之上，感谢它们的作者和维护者。

| 组件 | 用途 | 许可证 |
| --- | --- | --- |
| [ripgrep](https://github.com/BurntSushi/ripgrep) 16.0.0 | 文本搜索引擎，随程序分发未修改的官方 `rg.exe` | MIT 或 Unlicense |
| [Tauri](https://tauri.app) 2 | 桌面程序框架和窗口 | MIT 或 Apache-2.0 |
| [calamine](https://crates.io/crates/calamine) | 读取 Excel 工作簿 | MIT |
| [csv](https://crates.io/crates/csv) | 解析 CSV 和 TSV | MIT 或 Unlicense |
| [encoding_rs](https://crates.io/crates/encoding_rs) | 识别 UTF-8 与 GB18030 编码 | MIT 或 Apache-2.0，部分为 BSD-3-Clause |
| [regex](https://crates.io/crates/regex) | 表格搜索的匹配 | MIT 或 Apache-2.0 |
| [ignore](https://crates.io/crates/ignore) | 遍历文件夹并应用忽略规则 | MIT 或 Unlicense |
| [rfd](https://crates.io/crates/rfd) | 原生文件对话框 | MIT |
| [lucide](https://lucide.dev) | 界面图标 | ISC |

主程序里编译进了两百多个 Rust 组件，其中少数采用 MPL-2.0，均未修改，源代码可从各自的 crates.io 页面下载。Vite、TypeScript 和 Tauri CLI 只在构建时使用，不随程序分发。程序使用系统已安装的 Microsoft WebView2 运行时和 .NET Framework，这两个组件也不随程序分发。

MIT、ISC、BSD 和 Apache-2.0 等许可证都要求分发时保留版权声明和许可证全文。完整的组件清单、版权声明和许可证全文在 [ThirdParty.txt](public/ThirdParty.txt)，请与 `轻搜.exe` 放在一起分发。依赖变化后运行 `npm run third-party` 重新生成。

## 从源码构建

开发环境为 Node.js 24、Rust MSVC x64、Visual Studio C++ 工具、Windows SDK、.NET Framework 4.8 和 WebView2。若本机没有把 Cargo 加入 PATH，可在当前 PowerShell 运行 `$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"`。

```powershell
npm ci
npm run prepare-rg
npm run tauri dev
```

以下命令按顺序执行。测试版会自动运行并退出，完成后需要重建正式版。输出为 `src-tauri\target\release\lightsearch.exe`。

```powershell
npm run build
cargo test --release --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
npm run test:desktop
node tests/desktop.mjs --tauri
node tests/desktop.mjs --compat
npm run package
```

升级依赖后运行 `npm run third-party` 更新 `public/ThirdParty.txt`。
