-- ============================================================
--  insert-frontmatter.lua —— 根据元数据在正文最前插入扉页 / 版权页
--
--  从 pandoc metadata 读取（Makefile 用 --metadata-file 注入）：
--    - title, subtitle, author, publisher, date, isbn, rights
--    - bf-include-half-title       (bool, "true"/"false")
--    - bf-half-title-with-subtitle (bool)
--    - bf-include-copyright-page   (bool)
--
--  通过 Pandoc(doc) 在末尾追加 pages，把所有 frontmatter blocks 摆在最前。
--  Pandoc 在 EPUB/PDF 输出里会按顺序渲染。
-- ============================================================

local function meta_string(meta, key, default)
  if meta and meta[key] then
    return pandoc.utils.stringify(meta[key])
  end
  return default or ""
end

local function meta_bool(meta, key, default)
  local v = meta_string(meta, key, "")
  if v == "true" or v == "1" or v == "yes" then return true end
  if v == "false" or v == "0" or v == "no" then return false end
  return default
end

-- Pandoc 文档级：在 doc.blocks 前面插入扉页 / 版权页。
-- Pandoc 的 page break 在 EPUB 里用 RawBlock("latex", "\\newpage") 或 RawBlock("html", "<div style=\"page-break-after: always\"></div>")
function Pandoc(doc)
  local meta = doc.meta
  local title = meta_string(meta, "title", "书名")
  local subtitle = meta_string(meta, "subtitle", "")
  local author = meta_string(meta, "author", "")
  local publisher = meta_string(meta, "publisher", "")
  local date = meta_string(meta, "date", "")
  local rights = meta_string(meta, "rights", "")

  -- identifier
  local isbn = ""
  if meta.identifier then
    for _, id in ipairs(meta.identifier) do
      if id.scheme == "ISBN" and id.text then
        isbn = pandoc.utils.stringify(id.text)
        break
      end
    end
  end

  local include_half = meta_bool(meta, "bf-include-half-title", true)
  local half_with_sub = meta_bool(meta, "bf-half-title-with-subtitle", false)
  local include_copy = meta_bool(meta, "bf-include-copyright-page", true)

  local pre = {}
  local function page_break()
    -- 三个 output 都生效的 page break：latex 用 \clearpage，HTML 用 CSS 页面断
    -- pandoc 的 RawBlock 会根据 target 跳过不识别的格式
    table.insert(pre, pandoc.RawBlock("latex", "\\clearpage"))
    table.insert(pre, pandoc.RawBlock("html", '<div style="page-break-after: always;"></div>'))
  end

  -- 0) 封面页：HTML 链路才需要；EPUB 链路 pandoc 用 --epub-cover-image 自动加
  -- 由 bf-frontend metadata 标识
  local frontend = meta_string(meta, "bf-frontend", "html")
  local cover_image = meta_string(meta, "cover-image", "")
  if frontend ~= "epub" and cover_image ~= "" and cover_image ~= nil then
    table.insert(pre, pandoc.Para({
      pandoc.Image({pandoc.Str("")}, cover_image),
    }))
    page_break()
  end

  -- 1) 扉页：半标题页（只书名），独立一页
  -- 紧接封面之后的 page_break 已经把前面断了，这里直接放内容
  if include_half then
    -- 用很多空行+居中标题实现垂直居中感
    for _ = 1, 6 do
      table.insert(pre, pandoc.Para({ pandoc.Str("") }))
    end
    table.insert(pre, pandoc.Para({
      pandoc.Strong(pandoc.Str(title)),
    }))
    if half_with_sub and subtitle ~= "" then
      table.insert(pre, pandoc.Para({ pandoc.Str(subtitle) }))
    end
  end

  -- 2) 版权页
  if include_copy then
    page_break()
    for _ = 1, 10 do
      table.insert(pre, pandoc.Para({ pandoc.Str("") }))
    end
    table.insert(pre, pandoc.Para({ pandoc.Str(title) }))
    if subtitle ~= "" then
      table.insert(pre, pandoc.Para({ pandoc.Str(subtitle) }))
    end
    for _ = 1, 3 do
      table.insert(pre, pandoc.Para({ pandoc.Str("") }))
    end
    if author ~= "" then
      table.insert(pre, pandoc.Para({ pandoc.Str("作者：" .. author) }))
    end
    if publisher ~= "" then
      table.insert(pre, pandoc.Para({ pandoc.Str("出品：" .. publisher) }))
    end
    if date ~= "" then
      table.insert(pre, pandoc.Para({ pandoc.Str("出版年：" .. date) }))
    end
    if isbn ~= "" then
      table.insert(pre, pandoc.Para({ pandoc.Str("ISBN：" .. isbn) }))
    end
    if rights ~= "" then
      table.insert(pre, pandoc.Para({ pandoc.Str(rights) }))
    end
  end

  -- 如果是 EPUB/PDF 链路，需要让 title/author 不再被插到正文章节前面
  -- pandoc 的 title block 是单独渲染的（来自 metadata），不受我们插入影响
  if #pre > 0 then
    -- 把 frontmatter 插到 doc.blocks 最前
    local new_blocks = {}
    for _, b in ipairs(pre) do table.insert(new_blocks, b) end
    for _, b in ipairs(doc.blocks) do table.insert(new_blocks, b) end
    doc.blocks = new_blocks
  end
  return doc
end
