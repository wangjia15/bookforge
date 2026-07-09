-- 规范化章节标题：给 level-1 标题加"第 N 章"前缀（如已有则跳过）
-- 并清理标题里残留的 Obsidian 链接语法
local chapter = 0

-- 把 Inline 列表里的 Str 节点按 [[xxx|yyy]] / [[xxx]] 重组
local function clean_wikilinks_inlines(inlines)
  local out = {}
  local buffer = {}  -- 累积普通文本
  local function flush()
    if #buffer > 0 then
      local s = table.concat(buffer)
      -- 一次性把 [[..|..]] / [[..]] 清理
      s = s:gsub("%[%[([^%]|]+)%]%]", "%1")  -- [[目标]] -> 目标
      -- 整段作为单个 Str 推回（不要逐字节/字符拆，会破坏多字节字符）
      out[#out+1] = pandoc.Str(s)
      buffer = {}
    end
  end
  for _, inl in ipairs(inlines) do
    if inl.t == "Str" then
      buffer[#buffer+1] = inl.text
    elseif inl.t == "SoftBreak" or inl.t == "LineBreak" then
      buffer[#buffer+1] = " "
    else
      flush()
      out[#out+1] = inl
    end
  end
  flush()
  return out
end

function Header(el)
  -- 清理标题中的 wikilink：[[链接|显示]] → 显示
  el.content = clean_wikilinks_inlines(el.content)
  local txt = pandoc.utils.stringify(el)
  if el.level == 1 then
    -- 序、后记、附录等不计入章节编号；只有正文才递增
    local is_frontmatter = txt:match("^第") or txt:match("^序")
       or txt:match("^后记") or txt:match("^附录") or txt:match("^前言")
       or txt:match("^致谢") or txt:match("^参考文献") or txt:match("^书目")
    if not is_frontmatter then
      chapter = chapter + 1
    end
    -- 若作者未手动写"第X章/序/后记"等，则自动编号
    if not txt:match("^第") and not txt:match("^序")
       and not txt:match("^后记") and not txt:match("^附录") then
      table.insert(el.content, 1,
        pandoc.Str("第 " .. chapter .. " 章　"))
    end
  end
  return el
end
