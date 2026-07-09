-- 移除所有图片，避免 TTS 朗读"图片"或 alt 文本干扰听感
function Image(el)
  return {}
end
-- 同时移除仅含图片的空段落
function Para(el)
  if #el.content == 0 then return {} end
  return el
end
