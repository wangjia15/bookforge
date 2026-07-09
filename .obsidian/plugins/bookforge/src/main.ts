/**
 * BookForge —— Obsidian 插件
 *
 * 定位：薄壳。真正干活的 `make <target>` 命令被 shell 调用。
 * 命令行 / Templater / 本插件 / GitHub Actions 共享同一 Makefile 真相源。
 *
 * 命令：
 *   - BookForge: Build all          → make all
 *   - BookForge: Build EPUB         → make epub
 *   - BookForge: Build PDF          → make pdf
 *   - BookForge: Build Audiobook    → make audio
 *   - BookForge: Validate EPUB      → make check
 *   - BookForge: Clean              → make clean
 *   - BookForge: Open build panel   → 打开设置面板 / Ribbon 触发
 *   - BookForge: Open dist folder   → 资源管理器打开 dist/
 */

import { App, Editor, MarkdownView, Notice, Plugin, PluginSettingTab, Setting, TFile, TFolder, Platform, normalizePath, setIcon } from "obsidian";
import { spawn, ChildProcessWithoutNullStreams } from "child_process";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";

/* ============================================================
 *  设置项
 * ============================================================ */
interface BookForgeSettings {
  /** BookForge 工程根目录（含 Makefile 的目录）。默认 = 当前 vault 根。 */
  projectRoot: string;
  /** 产物书名（传给 make BOOK=）。 */
  bookName: string;
  /** TTS 音色（TTS_VOICE 环境变量）。 */
  ttsVoice: string;
  /** TTS 语速（TTS_RATE 环境变量）。 */
  ttsRate: string;
  /** 编译前是否尝试关闭 PDF 预览（macOS Preview）。 */
  closePreviewBeforeBuild: boolean;
  /** 编译完成是否在资源管理器中打开 dist/。 */
  openDistAfterBuild: boolean;
  /** Makefile 路径（相对 projectRoot）。 */
  makefilePath: string;
  /** 自定义 PATH（依赖未在默认 PATH 时用）。一行一个。 */
  extraPath: string;
  /** 终端超时（秒）。 */
  timeoutSeconds: number;
  /** 内部：用 edge-tts 时使用的 Python 解释器（含 venv）。 */
  pythonInterpreter: string;

  /* ----- 书元信息（写回 build/metadata.yaml） ----- */
  /** 书名。 */
  metaTitle: string;
  /** 副标题。 */
  metaSubtitle: string;
  /** 作者。 */
  metaAuthor: string;
  /** 出版年份。 */
  metaDate: string;
  /** 出版社/出品方。 */
  metaPublisher: string;
  /** 版权声明。 */
  metaRights: string;
  /** ISBN。 */
  metaIsbn: string;
  /** 语言代码，如 zh-CN、en-US。 */
  metaLanguage: string;

  /* ----- 封面 ----- */
  /** 封面图（Vault 内的文件路径），留空则用 assets/cover.png。 */
  coverImage: string;

  /* ----- 页眉 ----- */
  /** 偶数页页眉（支持 {title} / {author} 占位符）。 */
  headerLeft: string;
  /** 奇数页页眉（同上）。 */
  headerRight: string;
  /** 隐藏页眉（封面/扉页/目录/第一章首页）。 */
  headerHidden: boolean;

  /* ----- 扉页 ----- */
  /** 是否插入扉页（独立的一页，只有书名/副标题/作者）。 */
  includeHalfTitle: boolean;
  /** 扉页副标题（半标题页通常没有副标题，勾上后会出现）。 */
  halfTitleWithSubtitle: boolean;
  /** 是否插入版权页（紧跟扉页的版权/ISBN 信息页）。 */
  includeCopyrightPage: boolean;

  /* ----- 字体回退 ----- */
  /** 字体回退链，逗号分隔。第一个是首选，依次回退。 */
  fontStack: string;
}

const DEFAULT_SETTINGS: BookForgeSettings = {
  projectRoot: "",
  bookName: "book",
  ttsVoice: "zh-CN-XiaoxiaoNeural",
  ttsRate: "+0%",
  closePreviewBeforeBuild: true,
  openDistAfterBuild: false,
  makefilePath: "Makefile",
  extraPath: "",
  timeoutSeconds: 600,
  pythonInterpreter: "",
  metaTitle: "书名占位符",
  metaSubtitle: "副标题",
  metaAuthor: "Leo",
  metaDate: "2026",
  metaPublisher: "自出版",
  metaRights: "",
  metaIsbn: "000-0-00-000000-0",
  metaLanguage: "zh-CN",
  coverImage: "",
  headerLeft: "{title}",
  headerRight: "{author}　·　第 {chapter} 章",
  headerHidden: true,
  includeHalfTitle: true,
  halfTitleWithSubtitle: false,
  includeCopyrightPage: true,
  fontStack: "Noto Serif CJK SC, Source Han Serif SC, Noto Serif CJK JP, serif",
};

/* ============================================================
 *  工具函数
 * ============================================================ */
const isWin = process.platform === "win32";

/** 把 PATH 串展开成数组，方便 spawn env 用。 */
function buildEnv(settings: BookForgeSettings): NodeJS.ProcessEnv {
  const env = { ...process.env };
  if (settings.extraPath.trim()) {
    const sep = isWin ? ";" : ":";
    env.PATH = settings.extraPath
      .split(/\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .join(sep) + sep + (env.PATH || "");
  }
  if (settings.ttsVoice) env.TTS_VOICE = settings.ttsVoice;
  if (settings.ttsRate) env.TTS_RATE = settings.ttsRate;
  return env;
}

/** 把任意路径统一成绝对路径，相对 projectRoot 解析。 */
function resolveProjectPath(settings: BookForgeSettings, rel: string): string {
  const base = settings.projectRoot || (app as App).vault.getRoot().path;
  if (path.isAbsolute(rel)) return rel;
  return path.resolve(base, rel);
}

/* ============================================================
 *  模板渲染（从 Settings 产出 metadata.yaml / CSS 文件）
 * ============================================================ */

function yamlEscape(s: string): string {
  // 简化处理：含 ' " # 之一的用单引号
  if (/[:#'"&*?|<>=!%@`]/.test(s) || /^\s|\s$/.test(s) || s === "") {
    return `'${s.replace(/'/g, "''")}'`;
  }
  return s;
}

function renderMetadataYaml(s: BookForgeSettings): string {
  return `---
title: ${yamlEscape(s.metaTitle || "")}
subtitle: ${yamlEscape(s.metaSubtitle || "")}
author: ${yamlEscape(s.metaAuthor || "")}
language: ${yamlEscape(s.metaLanguage || "zh-CN")}
date: ${yamlEscape(s.metaDate || "")}
rights: ${yamlEscape(s.metaRights || "© " + (s.metaDate || new Date().getFullYear()) + " " + (s.metaAuthor || "") + ". All rights reserved.")}
publisher: ${yamlEscape(s.metaPublisher || "自出版")}
cover-image: assets/cover.png
identifier:
  - scheme: ISBN
    text: ${yamlEscape(s.metaIsbn || "000-0-00-000000-0")}
---
`;
}

function renderHeaderCss(s: BookForgeSettings): string {
  const L = (s.headerLeft ?? "{title}").replace(/"/g, '\\"');
  const R = (s.headerRight ?? "{author}　·　第 {chapter} 章").replace(/"/g, '\\"');
  const hidden = s.headerHidden;
  return `/* BookForge · 自动生成——别手动改（会覆盖） */
:root {
  --bf-header-left: "${L}";
  --bf-header-right: "${R}";
}
@page {
  @top-left   { content: var(--bf-header-left); }
  @top-right  { content: var(--bf-header-right); }
  @bottom-center { content: counter(page); }
}
${hidden ? `@page :first { @top-left { content: ""; } @top-right { content: ""; } }` : ""}
`;
}

function renderFontCss(s: BookForgeSettings): string {
  const stack = (s.fontStack || "Noto Serif CJK SC, serif")
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean)
    .map((f) => `"${f}"`)
    .join(", ");
  return `/* BookForge · 自动生成——别手动改（会覆盖） */
html, body, p, h1, h2, h3, h4, h5, h6, blockquote, li, td, th {
  font-family: ${stack};
}
`;
}

/** 用 shell 执行命令并把 stdout/stderr 回调出来。返回 { code, stdout, stderr, killed }。 */
function runShell(
  cmd: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  onLine: (chunk: string, stream: "out" | "err") => void,
  timeoutMs: number,
): Promise<{ code: number | null; stdout: string; stderr: string; killed: boolean }> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let killed = false;

    const child: ChildProcessWithoutNullStreams = spawn(cmd, {
      cwd,
      env,
      shell: true,
      // 让 child 走和父进程相同的 PATH 解析
    });

    let timer: NodeJS.Timeout | null = null;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        killed = true;
        try { child.kill("SIGTERM"); } catch {}
        setTimeout(() => { try { child.kill("SIGKILL"); } catch {} }, 2000);
      }, timeoutMs);
    }

    child.stdout.on("data", (b) => {
      const s = b.toString("utf8");
      stdout += s;
      onLine(s, "out");
    });
    child.stderr.on("data", (b) => {
      const s = b.toString("utf8");
      stderr += s;
      onLine(s, "err");
    });
    child.on("error", (e) => {
      stderr += `\n[spawn error] ${e.message}\n`;
      onLine(`\n[spawn error] ${e.message}\n`, "err");
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code, stdout, stderr, killed });
    });
  });
}

/** 同步执行 quick check 命令，捕获退出码。 */
function probe(cmd: string, cwd: string, env: NodeJS.ProcessEnv, timeoutMs = 8000): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(cmd, { cwd, env, shell: true });
    let done = false;
    const timer = setTimeout(() => {
      if (!done) { done = true; try { child.kill("SIGKILL"); } catch {} ; resolve(null); }
    }, timeoutMs);
    child.on("error", () => {
      if (done) return;
      done = true; clearTimeout(timer); resolve(null);
    });
    child.on("close", (code) => {
      if (done) return;
      done = true; clearTimeout(timer); resolve(code);
    });
  });
}

/* ============================================================
 *  插件主体
 * ============================================================ */
export default class BookForgePlugin extends Plugin {
  settings: BookForgeSettings;
  ribbonEl: HTMLElement | null = null;
  statusBarItem: HTMLElement | null = null;

  async onload() {
    await this.loadSettings();

    // Ribbon 按钮（侧边栏小图标）
    this.ribbonEl = this.addRibbonIcon("book-open", "BookForge · 构建书稿", (evt) => {
      this.openBuildMenu(evt);
    });

    // 状态栏
    this.statusBarItem = this.addStatusBarItem();
    this.statusBarItem.setText("BookForge · 待命");
    this.statusBarItem.title = "BookForge 插件就绪";

    // 命令面板
    this.addCommand({
      id: "build-all",
      name: "Build all (EPUB + PDF)",
      callback: () => this.runTarget("all"),
    });
    this.addCommand({
      id: "build-epub",
      name: "Build EPUB",
      callback: () => this.runTarget("epub"),
    });
    this.addCommand({
      id: "build-pdf",
      name: "Build PDF (Typst)",
      callback: () => this.runTarget("pdf"),
    });
    this.addCommand({
      id: "build-audio",
      name: "Build Audiobook (m4b)",
      callback: () => this.runTarget("audio"),
    });
    this.addCommand({
      id: "check",
      name: "Validate EPUB (epubcheck)",
      callback: () => this.runTarget("check"),
    });
    this.addCommand({
      id: "clean",
      name: "Clean build artifacts",
      callback: () => this.runTarget("clean"),
    });
    this.addCommand({
      id: "open-dist",
      name: "Open dist folder",
      callback: () => this.openDistFolder(),
    });
    this.addCommand({
      id: "open-menu",
      name: "Open build menu",
      callback: () => this.openBuildMenu(),
    });
    this.addCommand({
      id: "doctor",
      name: "Diagnose environment",
      callback: () => this.diagnose(),
    });

    // 设置面板
    this.addSettingTab(new BookForgeSettingTab(this.app, this));
  }

  onunload() {
    if (this.ribbonEl) (this.ribbonEl as any).remove?.();
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    if (!this.settings.projectRoot) {
      this.settings.projectRoot = (this.app as App).vault.getRoot().path;
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
    // 同步书元信息到 build/metadata.yaml、封面到 assets/cover.png、字体/CSS 重生
    try {
      await this.applyMetadataToProject();
    } catch (e: any) {
      console.warn("[BookForge] applyMetadataToProject 失败：", e?.message || e);
    }
  }

  /**
   * 把设置面板里的书元信息写回 build/metadata.yaml，
   * 封面复制到 assets/cover.png，重生 build/pdf.css 让页眉使用占位符后的字串。
   * 异常不指错 UI——以免设置保存后点不开。
   */
  async applyMetadataToProject() {
    const root = this.settings.projectRoot || (this.app as App).vault.getRoot().path;
    if (!fs.existsSync(root)) return;

    const metaPath = path.join(root, "build", "metadata.yaml");
    const yaml = renderMetadataYaml(this.settings);
    fs.mkdirSync(path.dirname(metaPath), { recursive: true });
    fs.writeFileSync(metaPath, yaml, "utf8");

    // 封面
    if (this.settings.coverImage && this.settings.coverImage.trim()) {
      const srcRel = this.settings.coverImage.trim();
      let srcAbs: string;
      if (path.isAbsolute(srcRel)) {
        srcAbs = srcRel;
      } else {
        // 优先当作 vault 路径（通过 adapter 解），再 fallback 到 projectRoot
        const adapter = (this.app as App).vault.adapter;
        try {
          srcAbs = (adapter as any).getBasePath
            ? (adapter as any).getBasePath() + "/" + srcRel
            : path.resolve(root, srcRel);
        } catch {
          srcAbs = path.resolve(root, srcRel);
        }
      }
      if (fs.existsSync(srcAbs)) {
        const dst = path.join(root, "assets", "cover.png");
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(srcAbs, dst);
      }
    }

    // 生成 build/header.css —— pdf.css @import 它
    const headerCss = renderHeaderCss(this.settings);
    fs.writeFileSync(path.join(root, "build", "header.css"), headerCss, "utf8");

    // 字体链
    const fontCss = renderFontCss(this.settings);
    fs.writeFileSync(path.join(root, "build", "font.css"), fontCss, "utf8");
  }

  /* ------------------------------------------------------ *
   *  构建入口
   * ------------------------------------------------------ */

  /** 打开一个简易目标选择器。 */
  async openBuildMenu(evt?: MouseEvent) {
    const choices: { id: string; name: string; desc: string }[] = [
      { id: "all",     name: "EPUB + PDF",         desc: "默认：一键产出 EPUB 与印刷级 PDF" },
      { id: "epub",    name: "仅 EPUB",            desc: "只产出电子书" },
      { id: "pdf",     name: "仅 PDF（Typst）",    desc: "只产出印刷级 PDF" },
      { id: "audio",   name: "有声书 m4b",         desc: "edge-tts + ffmpeg 合成" },
      { id: "check",   name: "EPUB 质检",          desc: "epubcheck 上架前拦截" },
      { id: "clean",   name: "清理",               desc: "删除 dist/ 与中间产物" },
    ];

    // 走 Obsidian 的 FuzzySuggestModal 比手搓更稳
    const { FuzzySuggestModal } = await import("obsidian");
    class TargetPicker extends FuzzySuggestModal<typeof choices[number]> {
      constructor(app: App, private plugin: BookForgePlugin) { super(app); }
      getItems() { return choices; }
      getItemText(item: typeof choices[number]) { return item.name; }
      onChooseItem(item: typeof choices[number]) {
        this.plugin.runTarget(item.id as any);
      }
    }
    new TargetPicker(this.app, this).open();
  }

  /** 真正的执行器。 */
  async runTarget(target: "all" | "epub" | "pdf" | "audio" | "check" | "clean") {
    const root = this.settings.projectRoot;
    if (!root || !fs.existsSync(root)) {
      new Notice(`❌ BookForge 工程根目录不存在: ${root}`);
      return;
    }
    const makefileAbs = resolveProjectPath(this.settings, this.settings.makefilePath);
    if (!fs.existsSync(makefileAbs)) {
      new Notice(`❌ 找不到 Makefile: ${makefileAbs}\n请在设置里配置 projectRoot / makefilePath`);
      return;
    }

    if (target === "preview" || target === "pdf") {
      if (this.settings.closePreviewBeforeBuild && process.platform === "darwin") {
        runShell(`osascript -e 'quit app "Preview"' 2>/dev/null || true`, root, process.env, () => {}, 2000);
      }
    }

    const env = buildEnv(this.settings);
    // 把 BookForge 插件的 UI 设置传给 Makefile
    env.BF_HALF_TITLE = this.settings.includeHalfTitle ? "true" : "false";
    env.BF_HALF_SUB = this.settings.halfTitleWithSubtitle ? "true" : "false";
    env.BF_COPYRIGHT = this.settings.includeCopyrightPage ? "true" : "false";
    const t0 = Date.now();
    new Notice(`▶ BookForge: make ${target}`);
    if (this.statusBarItem) this.statusBarItem.setText(`BookForge · 编译中: ${target}`);

    const cmd = `${isWin ? "make" : "make"} BOOK=${shellQuote(this.settings.bookName)} ${target}`;
    const { code, stdout, stderr, killed } = await runShell(
      cmd, root, env,
      (chunk, _stream) => {
        // 把每行用 console 打到 console(开发期有用),状态栏只显示最新一行
        const tail = chunk.trim().split(/\r?\n/).pop() || "";
        if (this.statusBarItem && tail) this.statusBarItem.setText(`BookForge · ${tail.slice(0, 60)}`);
      },
      this.settings.timeoutSeconds * 1000,
    );

    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (code === 0) {
      new Notice(`✓ BookForge: make ${target} 完成（${secs}s）`, 6000);
      if (this.statusBarItem) this.statusBarItem.setText(`BookForge · ${target} ✓ ${secs}s`);
    } else {
      const reason = killed ? "超时被中止" : `退出码 ${code}`;
      const tail = (stderr || stdout).split(/\r?\n/).filter(Boolean).slice(-3).join("\n");
      new Notice(`❌ BookForge: make ${target} 失败（${reason}）\n${tail}`, 12000);
      if (this.statusBarItem) this.statusBarItem.setText(`BookForge · ${target} ✗ ${reason}`);
    }

    if (this.settings.openDistAfterBuild && code === 0 && (target === "all" || target === "epub" || target === "pdf" || target === "audio")) {
      this.openDistFolder();
    }
  }

  /** 打开 dist/ 文件夹。 */
  async openDistFolder() {
    const dist = resolveProjectPath(this.settings, "dist");
    if (!fs.existsSync(dist)) {
      new Notice(`⚠ dist/ 尚未生成: ${dist}`);
      return;
    }
    const { shell } = require("electron");
    if (shell?.openPath) {
      await shell.openPath(dist);
    } else {
      // 降级到系统 open
      if (isWin) runShell(`start "" "${dist}"`, this.settings.projectRoot, process.env, () => {}, 3000);
      else if (process.platform === "darwin") runShell(`open "${dist}"`, this.settings.projectRoot, process.env, () => {}, 3000);
      else runShell(`xdg-open "${dist}"`, this.settings.projectRoot, process.env, () => {}, 3000);
    }
  }

  /** 从 Vault 里选一张图作为封面。 */
  async pickCoverImage() {
    const { MarkdownView, TFile, Notice } = await import("obsidian");
    // 简单实现：列出 assets/ 下的文件；或叫用户输入路径。
    // 用一个模态输入：实际从所有图片类型过滤
    const files = this.app.vault.getFiles().filter((f: any) =>
      /\.(png|jpe?g|webp)$/i.test(f.path),
    );
    if (files.length === 0) {
      new Notice("Vault 里没找到 png/jpg/webp 图片。直接在上方文本框填路径吧。");
      return;
    }
    const { FuzzySuggestModal } = await import("obsidian");
    class FilePicker extends FuzzySuggestModal<any> {
      constructor(app: App, private plugin: BookForgePlugin) { super(app); }
      getItems() { return files; }
      getItemText(f: any) { return f.path; }
      onChooseItem(f: any) {
        this.plugin.settings.coverImage = f.path;
        this.plugin.saveData(this.plugin.settings).then(() => {
          this.plugin.applyMetadataToProject();
        });
        new Notice(`✓ 封面已选：${f.path}`);
      }
    }
    new FilePicker(this.app, this).open();
  }

  /** 环境诊断: 哪些依赖在/缺。 */
  async diagnose() {
    const root = this.settings.projectRoot;
    const env = buildEnv(this.settings);
    const checks: { name: string; cmd: string }[] = [
      { name: "make",       cmd: "command -v make && make --version | head -1" },
      { name: "pandoc",     cmd: "command -v pandoc && pandoc --version | head -1" },
      { name: "typst",      cmd: "command -v typst && typst --version" },
      { name: "epubcheck",  cmd: "command -v epubcheck && epubcheck --version 2>&1 | head -1" },
      { name: "ffmpeg",     cmd: "command -v ffmpeg && ffmpeg -version 2>&1 | head -1" },
      { name: "ffprobe",    cmd: "command -v ffprobe && ffprobe -version 2>&1 | head -1" },
      { name: "edge-tts",   cmd: `${this.settings.pythonInterpreter || "python3"} -c "import edge_tts; print('edge-tts', getattr(edge_tts,'__version__','installed'))"` },
    ];
    const lines: string[] = [];
    for (const c of checks) {
      const code = await probe(`bash -lc ${shellQuote(c.cmd)}`, root, env, 10000);
      lines.push(`${code === 0 ? "✓" : "✗"}  ${c.name}`);
    }
    new Notice(`BookForge 环境诊断:\n${lines.join("\n")}`, 10000);
    console.info("BookForge diagnose:\n" + lines.join("\n"));
  }
}

/* ============================================================
 *  Shell quoting
 * ============================================================ */
/** 给 bash -lc "..." / spawn shell:true 用，最小但够用的转义。 */
function shellQuote(s: string): string {
  if (process.platform !== "win32") return `'${s.replace(/'/g, `'\\''`)}'`;
  return `"${s.replace(/"/g, `\\"`)}"`;
}

/* ============================================================
 *  设置面板
 * ============================================================ */
import { FuzzySuggestModal } from "obsidian";

class BookForgeSettingTab extends PluginSettingTab {
  plugin: BookForgePlugin;

  constructor(app: App, plugin: BookForgePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("bookforge-panel");

    containerEl.createEl("h2", { text: "BookForge" });
    containerEl.createEl("p", {
      text: "在 Obsidian 内一键把 Markdown 书稿编译成 EPUB / PDF / 有声书。逻辑收敛于 Makefile。",
    });

    // --- 工程设置 ---
    containerEl.createEl("h3", { text: "工程" });

    new Setting(containerEl)
      .setName("工程根目录")
      .setDesc("BookForge 工程（含 Makefile）的绝对路径。默认 = 当前 Vault 根目录。")
      .addText((t) => {
        t.setPlaceholder("/Users/you/vaults/main/BookForge")
          .setValue(this.plugin.settings.projectRoot)
          .onChange(async (v) => {
            this.plugin.settings.projectRoot = v.trim();
            await this.plugin.saveSettings();
          });
        t.inputEl.style.width = "100%";
      })
      .addButton((b) =>
        b.setButtonText("…").onClick(async () => {
          // 简化处理：让用户直接修改文本框
          new Notice("请在输入框内填入 BookForge 工程绝对路径。");
        }),
      );

    new Setting(containerEl)
      .setName("Makefile 路径")
      .setDesc("相对工程根目录的路径。")
      .addText((t) => {
        t.setValue(this.plugin.settings.makefilePath)
          .onChange(async (v) => {
            this.plugin.settings.makefilePath = v.trim() || "Makefile";
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("产物书名")
      .setDesc("传递给 make BOOK= 的值，决定 dist/<name>.epub 等文件名前缀。")
      .addText((t) => {
        t.setValue(this.plugin.settings.bookName)
          .onChange(async (v) => {
            this.plugin.settings.bookName = (v.trim() || "book").replace(/[^\w.\-]/g, "_");
            await this.plugin.saveSettings();
          });
      });

    // --- 书籍元信息 ---
    containerEl.createEl("h3", { text: "书籍元信息" });
    containerEl.createEl("p", {
      text: "这些值会同步到 build/metadata.yaml，会出现在封面、版权页、EPUB/PDF 元数据里。",
      cls: "setting-item-description",
    });

    const metaFields: Array<[keyof BookForgeSettings, string, string]> = [
      ["metaTitle",     "书名",      "出现在封面、版权页、EPUB/PDF 标题元数据。"],
      ["metaSubtitle",  "副标题",    "封面 / 扉页用。"],
      ["metaAuthor",    "作者",      ""],
      ["metaDate",      "出版年",    "如 2026。"],
      ["metaPublisher", "出版社 / 出品方", ""],
      ["metaIsbn",      "ISBN",      "KDP 需要的标识符。"],
      ["metaLanguage",  "语言代码",  "默认 zh-CN，English: en-US。"],
      ["metaRights",    "版权声明",  "留空则自动生成 © 年份 作者。"],
    ];
    for (const [key, name, desc] of metaFields) {
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addText((t) => {
          t.setValue(String((this.plugin.settings as any)[key] ?? ""))
            .onChange(async (v) => {
              (this.plugin.settings as any)[key] = v;
              await this.plugin.saveSettings();
            });
        });
    }

    // --- 封面 ---
    containerEl.createEl("h3", { text: "封面" });
    new Setting(containerEl)
      .setName("封面图（Vault 路径）")
      .setDesc("留空则用 assets/cover.png。保存后会自动复制到该路径。")
      .addText((t) => {
        t.setPlaceholder("assets/cover.jpg")
          .setValue(this.plugin.settings.coverImage)
          .onChange(async (v) => {
            this.plugin.settings.coverImage = v.trim();
            await this.plugin.saveSettings();
          });
        t.inputEl.style.width = "100%";
      })
      .addButton((b) =>
        b.setButtonText("从 Vault 选…").onClick(() => this.plugin.pickCoverImage()),
      );

    // --- 页眉 ---
    containerEl.createEl("h3", { text: "页眉" });
    containerEl.createEl("p", {
      text: "页眉支持占位符：{title} {author} {chapter} {date}。可以混合中文和占位符。",
      cls: "setting-item-description",
    });
    new Setting(containerEl)
      .setName("偶数页页眉（左）")
      .addText((t) => {
        t.setValue(this.plugin.settings.headerLeft)
          .onChange(async (v) => {
            this.plugin.settings.headerLeft = v;
            await this.plugin.saveSettings();
          });
        t.inputEl.style.width = "100%";
      });
    new Setting(containerEl)
      .setName("奇数页页眉（右）")
      .addText((t) => {
        t.setValue(this.plugin.settings.headerRight)
          .onChange(async (v) => {
            this.plugin.settings.headerRight = v;
            await this.plugin.saveSettings();
          });
        t.inputEl.style.width = "100%";
      });
    new Setting(containerEl)
      .setName("首页隐藏页眉（封面/扉页/章节首页）")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.headerHidden).onChange(async (v) => {
          this.plugin.settings.headerHidden = v;
          await this.plugin.saveSettings();
        }),
      );

    // --- 扉页 / 版权页 ---
    containerEl.createEl("h3", { text: "扉页与版权页" });
    new Setting(containerEl)
      .setName("插入扉页（半标题页）")
      .setDesc("独立一页只有书名，传统出版书脊前的必备页。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.includeHalfTitle).onChange(async (v) => {
          this.plugin.settings.includeHalfTitle = v;
          await this.plugin.saveSettings();
        }),
      );
    new Setting(containerEl)
      .setName("扉页包含副标题")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.halfTitleWithSubtitle).onChange(async (v) => {
          this.plugin.settings.halfTitleWithSubtitle = v;
          await this.plugin.saveSettings();
        }),
      );
    new Setting(containerEl)
      .setName("插入版权页")
      .setDesc("紧跟扉页，显示作者/出版社/ISBN/版权声明。KDP 上架必需。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.includeCopyrightPage).onChange(async (v) => {
          this.plugin.settings.includeCopyrightPage = v;
          await this.plugin.saveSettings();
        }),
      );

    // --- 字体 ---
    containerEl.createEl("h3", { text: "字体回退链" });
    new Setting(containerEl)
      .setName("字体回退（逗号分隔）")
      .setDesc("第一个是首选，依次回退。系统缺哪个会自动用下一个。")
      .addTextArea((t) => {
        t.setValue(this.plugin.settings.fontStack)
          .onChange(async (v) => {
            this.plugin.settings.fontStack = v;
            await this.plugin.saveSettings();
          });
        t.inputEl.rows = 2;
        t.inputEl.style.width = "100%";
        t.inputEl.style.fontFamily = "var(--font-monospace)";
      });

    // --- TTS ---
    containerEl.createEl("h3", { text: "有声书 (TTS)" });

    new Setting(containerEl)
      .setName("TTS 音色")
      .setDesc("edge-tts 音色 ID。中文常用：zh-CN-XiaoxiaoNeural / zh-CN-YunxiNeural / zh-CN-YunyangNeural。")
      .addText((t) => {
        t.setValue(this.plugin.settings.ttsVoice)
          .onChange(async (v) => {
            this.plugin.settings.ttsVoice = v.trim() || "zh-CN-XiaoxiaoNeural";
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("TTS 语速")
      .setDesc("edge-tts 语速，如 +0% / +10% / -5%。")
      .addText((t) => {
        t.setValue(this.plugin.settings.ttsRate)
          .onChange(async (v) => {
            this.plugin.settings.ttsRate = v.trim() || "+0%";
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Python 解释器")
      .setDesc("edge-tts 所在 Python（可填 venv 路径）。留空用 python3。")
      .addText((t) => {
        t.setValue(this.plugin.settings.pythonInterpreter)
          .onChange(async (v) => {
            this.plugin.settings.pythonInterpreter = v.trim();
            await this.plugin.saveSettings();
          });
      });

    // --- 体验 ---
    containerEl.createEl("h3", { text: "体验" });

    new Setting(containerEl)
      .setName("PDF 预览器自动退出 (macOS)")
      .setDesc("编译 PDF 前先关 Preview，避免文件占用；不影响其他平台。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.closePreviewBeforeBuild).onChange(async (v) => {
          this.plugin.settings.closePreviewBeforeBuild = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("完成后打开 dist/ 文件夹")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.openDistAfterBuild).onChange(async (v) => {
          this.plugin.settings.openDistAfterBuild = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("终端超时 (秒)")
      .addText((t) => {
        t.setValue(String(this.plugin.settings.timeoutSeconds))
          .onChange(async (v) => {
            const n = parseInt(v, 10);
            this.plugin.settings.timeoutSeconds = isNaN(n) ? 600 : Math.max(30, n);
            await this.plugin.saveSettings();
          });
      });

    // --- PATH ---
    containerEl.createEl("h3", { text: "PATH 覆盖（高级）" });
    new Setting(containerEl)
      .setName("额外 PATH")
      .setDesc("一行一个。当 make / pandoc / typst 等不在默认 PATH 时使用。")
      .addTextArea((t) => {
        t.setValue(this.plugin.settings.extraPath)
          .setPlaceholder("/opt/homebrew/bin\n/Users/you/.local/bin")
          .onChange(async (v) => {
            this.plugin.settings.extraPath = v;
            await this.plugin.saveSettings();
          });
        t.inputEl.rows = 4;
        t.inputEl.style.width = "100%";
        t.inputEl.style.fontFamily = "var(--font-monospace)";
      });

    // --- 操作 ---
    containerEl.createEl("h3", { text: "操作" });

    const grid = containerEl.createDiv({ cls: "bookforge-target-grid" });
    const targets: Array<[string, string, string]> = [
      ["all",   "EPUB + PDF",   "make all"],
      ["epub",  "EPUB",         "make epub"],
      ["pdf",   "PDF",          "make pdf"],
      ["audio", "Audiobook",    "make audio"],
      ["check", "EPUB 质检",    "make check"],
      ["clean", "清理",         "make clean"],
    ];
    for (const [id, name, desc] of targets) {
      const btn = grid.createDiv({ cls: "bookforge-target-btn" });
      btn.createDiv({ cls: "name", text: name });
      btn.createDiv({ cls: "desc", text: desc });
      btn.addEventListener("click", () => {
        this.plugin.runTarget(id as any);
      });
    }

    new Setting(containerEl)
      .setName("环境诊断")
      .setDesc("检查 make / pandoc / typst / epubcheck / ffmpeg / edge-tts 是否就绪。")
      .addButton((b) => b.setButtonText("运行诊断").onClick(() => this.plugin.diagnose()))
      .addButton((b) =>
        b.setButtonText("打开 dist/").onClick(() => this.plugin.openDistFolder()),
      );
  }
}
