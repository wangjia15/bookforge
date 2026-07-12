# ============================================================
#  BookForge —— Obsidian Markdown → EPUB / PDF / Audiobook
#  一切逻辑收敛于此，Templater / CI / 命令行 / Obsidian 插件共用同一入口
# ============================================================

# ---- 可配置变量（命令行可覆盖，如 make BOOK=mybook）----------
BOOK        ?= book
MANUSCRIPT  := manuscript
BUILD       := build
DIST        := dist
ASSETS      := assets

METADATA    := $(BUILD)/metadata.yaml
EPUB_CSS    := $(BUILD)/epub.css
TYPST_PRE   := $(BUILD)/preamble.typ
FILTERS     := --lua-filter=$(BUILD)/filters/insert-frontmatter.lua \
               --lua-filter=$(BUILD)/filters/strip-wikilinks.lua \
               --lua-filter=$(BUILD)/filters/chapter-headings.lua \
               --lua-filter=$(BUILD)/filters/image-scale.lua
# pandoc --standalone 会在 HTML 顶部加 title-block（从 metadata 读 title/author/date），
# 我们用 insert-frontmatter.lua 自己的封面/扉页/版权页 + toc，重复了。这里压住。
NO_TITLE_BLOCK := -V title-block-header= -V toc-title=目录
# 把封面/插图等本地资源 inline 进 HTML，避免 Chromium 找不到 file://
PANDOC_HTML_OPTS := --self-contained

# Makefile 生成的 metadata.yaml （仅在不存在或环境变量变化时重生）
# 插件运行时 saveSettings 会写一份；命令行调 make 会依据 BF_* 变量生成。
# awk 里手动 fallback（Make 的 ?= 不会通过 export 生效）。
# 不嵌套函数，改为用三元链。
$(BUILD)/metadata.yaml: FORCE
	@awk 'BEGIN { \
		title     = (("BF_TITLE"     in ENVIRON) && ENVIRON["BF_TITLE"]     != "") ? ENVIRON["BF_TITLE"]     : "书名占位符"; \
		subtitle  = (("BF_SUBTITLE"  in ENVIRON) && ENVIRON["BF_SUBTITLE"]  != "") ? ENVIRON["BF_SUBTITLE"]  : "副标题"; \
		author    = (("BF_AUTHOR"    in ENVIRON) && ENVIRON["BF_AUTHOR"]    != "") ? ENVIRON["BF_AUTHOR"]    : "Leo"; \
		date      = (("BF_DATE"      in ENVIRON) && ENVIRON["BF_DATE"]      != "") ? ENVIRON["BF_DATE"]      : "2026"; \
		publisher = (("BF_PUBLISHER" in ENVIRON) && ENVIRON["BF_PUBLISHER"] != "") ? ENVIRON["BF_PUBLISHER"] : "自出版"; \
		isbn      = (("BF_ISBN"      in ENVIRON) && ENVIRON["BF_ISBN"]      != "") ? ENVIRON["BF_ISBN"]      : "000-0-00-000000-0"; \
		language  = (("BF_LANGUAGE"  in ENVIRON) && ENVIRON["BF_LANGUAGE"]  != "") ? ENVIRON["BF_LANGUAGE"]  : "zh-CN"; \
		rights    = (("BF_RIGHTS"    in ENVIRON) && ENVIRON["BF_RIGHTS"]    != "") ? ENVIRON["BF_RIGHTS"]    : ""; \
		if (rights == "") rights = "© " date " " author ". All rights reserved."; \
		printf("---\n"); \
		printf("title: %s\n", title); \
		printf("subtitle: %s\n", subtitle); \
		printf("author: %s\n", author); \
		printf("language: %s\n", language); \
		printf("date: %s\n", date); \
		printf("rights: %s\n", rights); \
		printf("publisher: %s\n", publisher); \
		printf("cover-image: assets/cover.png\n"); \
		printf("identifier:\n"); \
		printf("  - scheme: ISBN\n"); \
		printf("    text: %s\n", isbn); \
		printf("---\n"); \
	}' > $@

# 展平后的单文件书稿（中间产物）
FLAT        := $(BUILD)/$(BOOK).flat.md

# 章节文件按文件名排序拼接；用 00- 01- 02- 前缀控制顺序
CHAPTERS    := $(sort $(wildcard $(MANUSCRIPT)/*.md))

# 产物
EPUB        := $(DIST)/$(BOOK).epub
PDF         := $(DIST)/$(BOOK).pdf
EPUB_TEXT   := $(DIST)/$(BOOK).text.epub   # 无图版，喂给 TTS
AUDIO       := $(DIST)/$(BOOK).m4b

PANDOC      ?= pandoc
# Typst 直出 PDF 需要 pandoc >= 2.19；旧版默认降级到 weasyprint
# 但 weasyprint 在某些 sandbox 不稳定，提供 HTML→Chromium 后端作为兜底。
PDF_ENGINE  ?= $(shell command -v weasyprint >/dev/null 2>&1 && echo weasyprint || (command -v chromium >/dev/null 2>&1 || ls /root/.cache/ms-playwright/chromium-1223/chrome-linux/chrome >/dev/null 2>&1) && echo chromium || echo typst)
ifeq ($(PDF_ENGINE),typst)
  PDF_ENGINE_FLAG := --pdf-engine=typst
else ifeq ($(PDF_ENGINE),chromium)
  # chromium 后端：先 pandoc 出 HTML，Chromium 转 PDF
  PDF_ENGINE_FLAG :=
else
  PDF_ENGINE_FLAG := --pdf-engine=$(PDF_ENGINE)
endif

# ------------------------------------------------------------
.PHONY: all epub pdf audio check flatten clean help preview

all: epub pdf ## 生成 EPUB 与 PDF（默认目标）

# 让产物可复现：固定 mtime / SOURCE_DATE_EPOCH
export SOURCE_DATE_EPOCH ?= 1700000000
# pandoc zip 内文件的 mtime 固定（避免产物 md5 漂移）
ZIPFLAGS  ?= --quiet -X
PANDOC_ZIP_OPTS ?= --mtime=@$(SOURCE_DATE_EPOCH)

# BookForge 插件通过环境变量传给 make 的开关
BF_HALF_TITLE    ?= true
BF_HALF_SUB      ?= false
BF_COPYRIGHT     ?= true
BF_FRONTEND       ?= html
# Makefile 默认不向 sub-shell 导出自定义变量；awk 需要它们。手动 export。
export BF_HALF_TITLE BF_HALF_SUB BF_COPYRIGHT
export BF_TITLE BF_SUBTITLE BF_AUTHOR BF_DATE BF_PUBLISHER BF_ISBN BF_LANGUAGE BF_RIGHTS
export BF_HEADER_LEFT BF_HEADER_RIGHT BF_HEADER_HIDDEN
export BF_FONT_STACK

# 默认书元信息（当环境变量未设、或未用 Obsidian 插件时使用）
BF_TITLE         ?= 书名占位符
BF_SUBTITLE      ?= 副标题
BF_AUTHOR        ?= Leo
BF_DATE          ?= 2026
BF_PUBLISHER     ?= 自出版
BF_ISBN          ?= 000-0-00-000000-0
BF_LANGUAGE      ?= zh-CN
BF_RIGHTS        ?=
BF_HEADER_LEFT   ?= {title}
BF_HEADER_RIGHT  ?= {author}　·　第 {chapter} 章
BF_HEADER_HIDDEN ?= true
BF_FONT_STACK    ?= Noto Serif CJK SC, Source Han Serif SC, Noto Serif CJK JP, serif

# 生成插件同等效果的 build/header.css / build/font.css（保证命令行 + 插件同效果）
# 用 awk 处理以避免 shell 引号嵌套。
$(BUILD)/header.css: FORCE
	@L=$${BF_HEADER_LEFT:-书名占位符}; \
	 R=$${BF_HEADER_RIGHT:-Leo　·　第 X 章}; \
	 HIDDEN=$${BF_HEADER_HIDDEN:-true}; \
	 printf "/* auto-generated by Makefile */\n" > $@; \
	 printf "@page { @top-left { content: \"%s\"; } @top-right { content: \"%s\"; } @bottom-center { content: counter(page); } }\n" "$$L" "$$R" >> $@; \
	 if [ "$$HIDDEN" = "true" ]; then printf "@page :first { @top-left { content: \"\"; } @top-right { content: \"\"; } }\n" >> $@; fi

$(BUILD)/font.css: FORCE
	@STACK=$${BF_FONT_STACK:-Noto Serif CJK SC, Source Han Serif SC, Noto Serif CJK JP, serif}; \
	 FIRST=1; \
	 printf "/* auto-generated by Makefile */\nhtml, body, p, h1, h2, h3, h4, h5, h6, blockquote, li, td, th { font-family:" > $@; \
	 IFS=,; for f in $$STACK; do \
		ff=$$(echo "$$f" | sed 's/^[[:space:]]*//;s/[[:space:]]*$$//'); \
		[ -z "$$ff" ] && continue; \
		if [ -z "$$FIRST" ]; then printf ", " >> $@; fi; \
		printf " \"%s\"" "$$ff" >> $@; \
		FIRST=; \
	 done; \
	 printf "; }\n" >> $@

FORCE:

help: ## 列出所有可用目标
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-12s\033[0m %s\n",$$1,$$2}'

# ---- 1. 展平：多章合一 -------------------------------------
$(FLAT): $(CHAPTERS) | $(BUILD)
	@echo "▶ 展平 $(words $(CHAPTERS)) 个章节文件…"
	@cat $(CHAPTERS) > $@

flatten: $(FLAT) ## 仅展平，便于调试

# ---- 2. EPUB（Pandoc 主链路，兼容 2.17+）-------------------
$(EPUB): $(FLAT) $(BUILD)/metadata.yaml $(EPUB_CSS) $(BUILD)/header.css $(BUILD)/font.css | $(DIST)
	@echo "▶ 编译 EPUB…"
	@# 生成 frontmatter override：插件设置的 bf-* flag 会覆盖默认
	@BF_FRONTEND=epub; printf 'bf-include-half-title: %s\nbf-half-title-with-subtitle: %s\nbf-include-copyright-page: %s\nbf-frontend: %s\n' \
		"$(BF_HALF_TITLE)" "$(BF_HALF_SUB)" "$(BF_COPYRIGHT)" "$${BF_FRONTEND:-html}" > $(BUILD)/.bf-override.yaml
	@$(PANDOC) $(FLAT) \
		--metadata-file=$(METADATA) \
		--metadata-file=$(BUILD)/.bf-override.yaml \
		--css=$(EPUB_CSS) \
		--toc --toc-depth=2 --epub-chapter-level=1 \
		--epub-cover-image=$(ASSETS)/cover.png \
		--resource-path=.:$(ASSETS) \
		$(FILTERS) \
		-o $@
	@# 固定 zip 内文件 mtime 保障可复现（zip -X 去额外字段）
	@if command -v zip >/dev/null 2>&1; then \
		MTIME=$$(python3 -c 'import datetime; print(datetime.datetime.fromtimestamp($(SOURCE_DATE_EPOCH), datetime.UTC).strftime("%Y-%m-%d %H:%M:%S"))'); \
		mkdir -p $(DIST)/.epubtmp && cd $(DIST)/.epubtmp && rm -rf * && \
			unzip -q ../$(notdir $@) && \
			find . -exec touch -d "$$MTIME" {} + && \
			zip -X -q -X -r ../$(notdir $@) mimetype META-INF EPUB -x "*.DS_Store"; \
		rm -rf $(DIST)/.epubtmp; \
	fi
	@echo "  ✓ $@"

epub: $(EPUB) ## 生成 EPUB

# 无图文本版：给 TTS / ElevenReader / 自建有声书用
$(EPUB_TEXT): $(FLAT) $(BUILD)/metadata.yaml $(BUILD)/header.css $(BUILD)/font.css | $(DIST)
	@echo "▶ 编译无图 EPUB（供 TTS）…"
	@printf 'bf-include-half-title: %s\nbf-half-title-with-subtitle: %s\nbf-include-copyright-page: %s\nbf-frontend: %s\n' \
		"$(BF_HALF_TITLE)" "$(BF_HALF_SUB)" "$(BF_COPYRIGHT)" "$${BF_FRONTEND:-html}" > $(BUILD)/.bf-override.yaml
	@$(PANDOC) $(FLAT) \
		--metadata-file=$(METADATA) \
		--metadata-file=$(BUILD)/.bf-override.yaml \
		--toc --toc-depth=2 --epub-chapter-level=1 \
		--lua-filter=$(BUILD)/filters/strip-images.lua \
		-o $@

# ---- 3. PDF（Typst 直出，绕开 Calibre）--------------------
# pandoc 2.19+ 原生支持 typst output；旧版可用 PDF_ENGINE=weasyprint 走 HTML
# 若两者都不可用，fallback 到 chromium（playwright）走 HTML→PDF
$(PDF): $(FLAT) $(BUILD)/metadata.yaml $(TYPST_PRE) $(BUILD)/header.css $(BUILD)/font.css | $(DIST)
	@echo "▶ 编译 PDF（引擎: $(PDF_ENGINE)）…"
	@printf 'bf-include-half-title: %s\nbf-half-title-with-subtitle: %s\nbf-include-copyright-page: %s\nbf-frontend: %s\n' \
		"$(BF_HALF_TITLE)" "$(BF_HALF_SUB)" "$(BF_COPYRIGHT)" "$${BF_FRONTEND:-html}" > $(BUILD)/.bf-override.yaml
	@if [ ! -d "$(CURDIR)/.obsidian/plugins/bookforge/node_modules/playwright" ]; then cd $(CURDIR)/.obsidian/plugins/bookforge && npm install --no-audit --no-fund --silent; fi
	@if [ "$(PDF_ENGINE)" = "typst" ]; then \
		$(PANDOC) $(FLAT) \
			--metadata-file=$(BUILD)/metadata.yaml \
			--metadata-file=$(BUILD)/.bf-override.yaml \
			--toc --toc-depth=2 \
			--resource-path=.:$(ASSETS) \
			$(PDF_ENGINE_FLAG) \
			--include-in-header=$(TYPST_PRE) \
			$(FILTERS) \
			-o $@; \
	elif [ "$(PDF_ENGINE)" = "chromium" ]; then \
		$(PANDOC) $(FLAT) \
			--template=$(BUILD)/template.html \
			--metadata-file=$(BUILD)/metadata.yaml \
			--metadata-file=$(BUILD)/.bf-override.yaml \
			--css=$(BUILD)/pdf.css \
			--toc --toc-depth=2 \
			--resource-path=.:$(ASSETS) \
			--self-contained \
			$(FILTERS) \
			--standalone \
			-o $(BUILD)/.tmp.html && \
		NODE_PATH=$(CURDIR)/.obsidian/plugins/bookforge/node_modules \
			node $(CURDIR)/scripts/html-to-pdf.js $(BUILD)/.tmp.html $@ && \
		rm -f $(BUILD)/.tmp.html; \
	else \
		$(PANDOC) $(FLAT) \
			--metadata-file=$(BUILD)/metadata.yaml \
			--metadata-file=$(BUILD)/.bf-override.yaml \
			--css=$(BUILD)/pdf.css \
			--toc --toc-depth=2 \
			--resource-path=.:$(ASSETS) \
			$(PDF_ENGINE_FLAG) \
			$(FILTERS) \
			-o $@; \
	fi
	@echo "  ✓ $@"

pdf: $(PDF) ## 生成 PDF

# ---- 4. 有声书（edge-tts + ffmpeg，本地零成本）-----------
audio: $(EPUB_TEXT) ## 由无图文本合成 m4b 有声书
	@echo "▶ 合成有声书…"
	@bash scripts/build-audio.sh $(EPUB_TEXT) $(AUDIO)
	@echo "  ✓ $(AUDIO)"

# ---- 5. 质检：上传 KDP 前拦截退回 --------------------------
# 优先用 epubcheck（Java）；未装则 fallback 到零依赖 Python 校验器
check: $(EPUB) ## 校验 EPUB 合规性
	@echo "▶ EPUB 校验…"
	@if command -v epubcheck >/dev/null 2>&1; then \
		epubcheck $(EPUB) || (echo "  ✗ 校验未通过，修复后再上传 KDP"; exit 1); \
	else \
		python3 scripts/epub-validate.py $(EPUB) || exit 1; \
	fi
	@echo "  ✓ 通过"

# ---- 辅助 --------------------------------------------------
$(BUILD) $(DIST):
	@mkdir -p $@

install: ## 安装/恢复插件依赖（chromium PDF 引擎需要）
	@if [ ! -d "$(CURDIR)/.obsidian/plugins/bookforge/node_modules/playwright" ]; then \
		cd $(CURDIR)/.obsidian/plugins/bookforge && npm install --no-audit --no-fund; \
	else \
		echo "  ✓ 依赖已就绪"; \
	fi

clean: ## 清空中间产物与 dist
	@rm -rf $(DIST) $(FLAT)
	@echo "  ✓ 已清理"

preview: pdf ## 生成 PDF 并打开预览
	@open $(PDF) 2>/dev/null || xdg-open $(PDF) 2>/dev/null || true
