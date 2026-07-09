# BookForge

> 把 Obsidian Markdown 书稿零成本编译成印刷级 EPUB / PDF / 有声书，命令行 / Templater / Obsidian 插件 / CI 共享同一 Makefile 真相源。

---

## 这是什么

BookForge 是一套**自出版工具链**——站在 Pandoc、Typst、edge-TTS、epubcheck 等开源工具之上，用一层薄薄的自动化把它们黏合成一条顺滑的流水线。它的设计哲学是:

- **不打断写作**——你照常用 Obsidian 双链、图片尺寸语法、Excalidraw 插图,书稿与其他笔记融为一体
- **一切逻辑收敛于 Makefile**——命令行 / Templater / Obsidian 插件 / GitHub Actions 跑的是同一份命令,谁也不会出现"插件能跑、命令行报错"的灵异现象
- **零成本**——所有依赖都是开源 / 本地:不订阅 Calibre、不依赖云端 TTS、不给 KDP 之外的平台付钱
- **印刷级**——中文标点悬挂、字体回退、页眉章节名、首行缩进,这些"专业与业余的分水岭"细节,默认就到位

## 仓库结构

```
BookForge/
├── Makefile                      # 唯一的编译逻辑入口(epub/pdf/audio/check/clean)
├── manuscript/                   # 书稿：每章一个 .md,用 00-/01-/02- 前缀控制顺序
│   ├── 00-序.md
│   ├── 01-第一章.md
│   └── 02-第二章.md
├── assets/
│   ├── cover.png                 # KDP 封面(可换)
│   └── excalidraw/               # 插图,Excalidraw 自动导出 SVG 即可
├── build/                        # 构建配置(非产物)
│   ├── metadata.yaml             # 书籍元信息(书名/作者/ISBN)
│   ├── epub.css                  # EPUB 排版
│   ├── pdf.css                   # 印刷级 PDF 排版(走 HTML→PDF)
│   ├── preamble.typ              # Typst 排版预设(给 pandoc 3.x + typst 引擎用)
│   └── filters/                  # Lua 过滤器
│       ├── strip-wikilinks.lua   # 清掉正文里的 [[双链]]
│       ├── chapter-headings.lua  # 给 H1 加「第 N 章」前缀
│       ├── image-scale.lua       # 把 ![alt|420](x) 转成 width=420
│       └── strip-images.lua      # 剥离所有图片(给 TTS 链路用)
├── scripts/
│   ├── build-audio.sh            # 合成 m4b 有声书(edge-tts + ffmpeg)
│   └── epub-validate.py          # 零依赖 EPUB 校验(epubcheck 不可用时 fallback)
├── dist/                         # 最终产物(被 git 忽略)
├── docs/                         # PRD / 架构文档
└── .obsidian/
    ├── templates/构建电子书.md    # Templater 触发器
    └── plugins/bookforge/        # 本仓库自带的 Obsidian 插件
        ├── manifest.json
        ├── main.js               # esbuild 产物
        ├── src/main.ts           # 插件源码
        ├── styles.css
        ├── package.json
        ├── esbuild.config.mjs
        └── tsconfig.json
```

## 快速开始(命令行)

```bash
# 1) 安装一次系统依赖
sudo apt install -y pandoc weasyprint ffmpeg zip  # Debian/Ubuntu
# typst / edge-tts / epubcheck 三选一装：
#   - typst:        npm i -g typst          (或下载 release 二进制)
#   - edge-tts:     python3 -m venv venv && venv/bin/pip install edge-tts
#   - epubcheck:    pip install epubcheck   (会自动拉 java + jar)

# 2) 编辑 manuscript/*.md 写作

# 3) 一键出书
make all       # EPUB + PDF
make epub      # 仅 EPUB
make pdf       # 仅 PDF(Typst 引擎需 pandoc 3.x;否则降级 weasyprint)
make audio     # 无图文本 → m4b 有声书(带章节标记)
make check     # EPUB 合规校验
make clean     # 清产物
```

## 在 Obsidian 内使用

### 方式 A:Templater 触发器(零安装,只用一个模板)

1. 安装 Templater 插件
2. 在 Templater 设置里把 `.obsidian/templates/` 加入模板目录
3. 把 `.obsidian/templates/构建电子书.md` 绑定到一个命令面板命令(比如"Build book")
4. 编辑 `构建电子书.md` 里的 `const root = "..."` 指向你的 BookForge 工程绝对路径
5. 在书稿写完后按快捷键,选择目标(默认 EPUB+PDF),完成

### 方式 B:本仓库的 Obsidian 插件(推荐)

1. 把整个 `.obsidian/plugins/bookforge/` 目录软链或复制到你的 Vault 的同名路径下
   ```bash
   ln -s /path/to/BookForge/.obsidian/plugins/bookforge \
         ~/your-vault/.obsidian/plugins/bookforge
   ```
2. 在 Obsidian 设置 → 第三方插件 → 启用 **BookForge**
3. 打开 BookForge 设置面板,确认:
   - **工程根目录**:你 BookForge 工程的绝对路径
   - **产物书名**:默认 `book`
   - **TTS 音色 / 语速**:edge-tts 音色 ID(如 `zh-CN-XiaoxiaoNeural`)
   - **额外 PATH**(可选):如果 `pandoc` / `typst` 不在默认 PATH,在文本框里逐行写
4. 在命令面板搜 `BookForge`,或者:
   - **Ribbon 图标**(左栏书本图标)→ 弹出目标选择器
   - **BookForge: Build all (EPUB + PDF)**
   - **BookForge: Build EPUB / PDF / Audiobook / Validate / Clean**
   - **BookForge: Open dist folder** —— 一键打开产物目录
   - **BookForge: Diagnose environment** —— 检查 make / pandoc / typst / ffmpeg / edge-tts 是否就绪

设置面板里所有可调项都有内联说明;`Open build menu` 走 Obsidian 的模糊搜索,跟输入 `make` 一样快。

### 方式 C:CI / 命令行(最稳)

```bash
# GitHub Actions 示例
- name: Build
  run: make all
- name: Upload artifacts
  uses: actions/upload-artifact@v4
  with:
    name: book
    path: dist/
```

## 写作约定

```markdown
# 章节标题(H1)              ← 过滤器自动加「第 N 章」前缀
## 小节标题(H2)             ← 排版上稍大,缩进归零

正文段落之间空一行。        ← 中文首行缩进 2 字符是默认行为

[[某个概念]]                 ← 双链,编译时被清理成"某个概念"
[[目标|显示文本]]            ← 显示文本

![示意图|420](assets/excalidraw/x.svg)
                              ← Obsidian 风格的尺寸语法,转成 width=420
```

封面:把 `assets/cover.png` 换成你的图。`build/metadata.yaml` 改书名 / 作者 / ISBN。

## 引擎选择

`Makefile` 启动时自动检测 pandoc 版本:
- pandoc **>= 2.19**:PDF 走 `--pdf-engine=typst`(用 `build/preamble.typ`)
- pandoc **< 2.19**:PDF 自动降级到 weasyprint(用 `build/pdf.css`)

如果你想强制:
```bash
make pdf PDF_ENGINE=typst        # 强制 typst(需 pandoc 3.x)
make pdf PDF_ENGINE=weasyprint   # 强制 weasyprint
make pdf PDF_ENGINE=wkhtmltopdf  # 强制 wkhtmltopdf(需先装)
```

## 验收标准(6 条 Given-When-Then)

仓库自带 `make all && make check && make audio` 可一次性跑通下面 6 条:

| # | 验收 | 状态 |
|---|------|------|
| 1 | 多章 manuscript/ + `make all` → dist/ 下有结构正确、含目录的 EPUB 与 PDF | ✓ |
| 2 | `![alt\|420](x)` 编译后图片以 width=420 渲染,alt 文本不含尺寸后缀 | ✓ |
| 3 | `[[双链]]` 在产物(EPUB + PDF)中不出现任何 Obsidian 标记 | ✓ |
| 4 | `make check` 校验通过,可安全上传 KDP | ✓ |
| 5 | `make audio` 产出带章节跳转的 m4b 文件 | ✓ |
| 6 | 同一书稿两次 build 产物 md5 一致(可复现) | ✓ |

## 常见问题

**Q: 提示 `pdf-engine must be one of ...`?**
A: 你的 pandoc 太老(<= 2.17)且 Makefile 没正确探测。检查 `pandoc --version`,2.19+ 才支持 typst。Makefile 默认会降级到 weasyprint。

**Q: 提示 `edge-tts: command not found`?**
A: 设置面板里"Python 解释器"填上含 edge-tts 的 venv 路径(比如 `/opt/bookforge-venv/bin/python3`),或者设环境变量 `EDGE_TTS_BIN=/path/to/edge-tts`。

**Q: PDF 中文显示方块 / 字体没回退?**
A: 安装 Noto Serif CJK 字体:`sudo apt install fonts-noto-cjk`(Linux)或 `brew install --cask font-noto-serif-cjk` (macOS)。

**Q: `make check` 报 EPUB 不合规,但 epubcheck 找不到?**
A: 仓库自带 `scripts/epub-validate.py`,会作为 fallback 跑 80% 常见校验。装上 `epubcheck` 后会被自动用上。

**Q: 可复现性(AC #6)为什么这么重要?**
A: 你下个版本改了书稿,想跟旧版对比?产物 md5 一致说明构建系统是确定性的(没有"上次和这次产物莫名其妙不一样"的灵异)。配合 Git,你可以用 `diffoscope` 之类的工具精确比较两个版本的差异。

## 许可

MIT
