-- 清理正文中残留的 Obsidian wikilink 语法：
--   [[目标]]             -> 目标
--   [[目标|显示文本]]    -> 显示文本
--   ![[图片]] / ![[图片|宽]] 不动（交给 image-scale 处理）
--   嵌入式 ![[image.svg]] 在 image-scale 里被解析，这里不重复处理

local function clean_inlines(inlines)
  local out = {}
  local buf = {}
  local function flush()
    if #buf > 0 then
      local s = table.concat(buf)
      -- [[目标|显示]] -> 显示
      s = s:gsub("%[%[([^%]|]+)|([^%]]+)%]%]", "%2")
      -- [[目标]] -> 目标
      s = s:gsub("%[%[([^%]|]+)%]%]", "%1")
      -- 整段作为单个 Str 推回（不要逐字节拆，会破坏多字节字符）
      out[#out+1] = pandoc.Str(s)
      buf = {}
    end
  end
  for _, inl in ipairs(inlines) do
    if inl.t == "Str" then
      buf[#buf+1] = inl.text
    elseif inl.t == "SoftBreak" or inl.t == "LineBreak" then
      buf[#buf+1] = " "
    else
      flush()
      out[#out+1] = inl
    end
  end
  flush()
  return out
end

function Str(el) return el end

function Para(el)
  el.content = clean_inlines(el.content)
  return el
end

function Plain(el)
  el.content = clean_inlines(el.content)
  return el
end

function Header(el)
  el.content = clean_inlines(el.content)
  return el
end
