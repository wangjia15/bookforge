-- 支持 Obsidian 风格的图片尺寸：![[img.png|400]] 或 ![alt|400](img.png)
-- 将末尾的 |数字 解析为宽度，转成 Pandoc 的 width 属性
function Image(el)
  local alt = pandoc.utils.stringify(el.caption)
  local base, width = alt:match("^(.-)%s*|%s*(%d+)$")
  if width then
    el.caption = { pandoc.Str(base) }
    el.attributes["width"] = width .. "px"
  end
  return el
end
