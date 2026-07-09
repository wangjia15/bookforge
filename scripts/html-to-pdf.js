#!/usr/bin/env node
/**
 * html-to-pdf.js —— 用 Playwright/Chromium 把 HTML 编译成 PDF
 * 解决 weasyprint 对 .ttc 多语种字体 subset 时的 cmap 丢失问题
 * 用法: node html-to-pdf.js <input.html> <output.pdf>
 */
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

async function main() {
  const [, , input, output] = process.argv;
  if (!input || !output) {
    console.error("用法: node html-to-pdf.js <input.html> <output.pdf>");
    process.exit(2);
  }
  const absInput = path.resolve(input);
  if (!fs.existsSync(absInput)) {
    console.error(`✗ 输入文件不存在: ${absInput}`);
    process.exit(2);
  }

  // 默认从 ~/.cache/ms-playwright/chromium-1223/chrome-linux/chrome 走
  // 也可以手动覆盖
  const fsChrome = "/root/.cache/ms-playwright/chromium-1223/chrome-linux/chrome";
  const launchOpts = { headless: true };
  if (fs.existsSync(fsChrome)) launchOpts.executablePath = fsChrome;
  const browser = await chromium.launch(launchOpts);
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto("file://" + absInput, { waitUntil: "networkidle" });
    await page.emulateMedia({ media: "print" });
    await page.pdf({
      path: output,
      width: "176mm",   // ISO-B5: 176×250mm
      height: "250mm",
      printBackground: true,
      displayHeaderFooter: false,
      headerTemplate: `
        <div style="font-size:8px;width:100%;padding:0 18mm;color:#555;
                    border-bottom:0.3pt solid #b8b8b8;padding-bottom:3pt;
                    display:flex;justify-content:space-between;">
          <span class="title"></span>
          <span class="chapter"></span>
        </div>`,
      footerTemplate: `
        <div style="font-size:8px;width:100%;text-align:center;color:#555;">
          <span class="pageNumber"></span>
        </div>`,
      margin: {
        top: "20mm",
        bottom: "18mm",
        left: "22mm",
        right: "18mm",
      },
    });
    console.log("✓ " + output);
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error("✗ " + (e.stack || e.message));
  process.exit(1);
});
