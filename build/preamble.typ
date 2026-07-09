// ============================================================
//  Typst 排版预设 —— 经 Pandoc --include-in-header 注入
//  控制中文字体回退、页眉章节名、页脚页码、标题层级样式
// ============================================================

// ---- 全局字号与行距 ----------------------------------------
#set text(
  size: 10.5pt,
  lang: "zh",
  region: "cn",
  // 正文字体：西文用 Source Serif，中文回退到思源宋体
  // 换成你系统里实际装的字体即可（fc-list 查看）
  font: ("Source Serif 4", "Source Han Serif SC", "Noto Serif CJK SC"),
)

#set par(
  justify: true,
  leading: 0.9em,      // 行距，中文正文偏舒展
  first-line-indent: (amount: 2em, all: true),  // 首行缩进两字符
)

// ---- 页面：印刷级开本 + 页眉页脚 ---------------------------
#set page(
  paper: "iso-b5",     // B5 接近国内单行本；KDP 可换 "us-trade"（6×9in）
  margin: (inside: 2.2cm, outside: 1.8cm, top: 2.2cm, bottom: 2cm),
  numbering: "1",
  number-align: center,
  // 页眉：偶数页书名，奇数页当前章节名
  header: context {
    let page-num = counter(page).get().first()
    // 取当前页所在的最近一级标题
    let headings = query(heading.where(level: 1))
    let current = none
    for h in headings {
      if h.location().page() <= page-num { current = h }
    }
    set text(size: 8.5pt, fill: luma(40%))
    if calc.even(page-num) {
      align(left)[BookForge]           // 偶数页：书名，可改
    } else if current != none {
      align(right)[#current.body]      // 奇数页：章节名
    }
    line(length: 100%, stroke: 0.3pt + luma(70%))
  },
)

// ---- 标题层级样式 ------------------------------------------
#show heading.where(level: 1): it => {
  pagebreak(weak: true)               // 每章另起一页
  set text(size: 20pt, weight: "bold")
  set par(first-line-indent: 0pt)
  block(above: 2em, below: 1.2em)[#it.body]
}

#show heading.where(level: 2): it => {
  set text(size: 14pt, weight: "bold")
  set par(first-line-indent: 0pt)
  block(above: 1.4em, below: 0.8em)[#it.body]
}

#show heading.where(level: 3): it => {
  set text(size: 11.5pt, weight: "bold")
  set par(first-line-indent: 0pt)
  block(above: 1em, below: 0.5em)[#it.body]
}

// ---- 图片：居中 + 图注 -------------------------------------
#show figure: it => {
  set par(first-line-indent: 0pt)
  align(center)[#it]
}
#show figure.caption: set text(size: 9pt, fill: luma(35%))

// ---- 引用块：左侧竖线 --------------------------------------
#show quote.where(block: true): it => {
  set text(fill: luma(30%), style: "italic")
  block(
    inset: (left: 1em),
    stroke: (left: 2pt + luma(60%)),
  )[#it.body]
}

// ---- 代码块：等宽字体 + 浅底 -------------------------------
#show raw.where(block: true): it => {
  set text(font: ("JetBrains Mono", "Source Han Sans SC"), size: 9pt)
  block(
    fill: luma(96%),
    inset: 8pt,
    radius: 3pt,
    width: 100%,
  )[#it]
}
