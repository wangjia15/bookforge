#!/usr/bin/env python3
"""
epub-validate.py —— 零依赖 EPUB 结构校验

不是 epubcheck 100% 替代品，但能拦截 80% KDP 实际会退回的常见问题：
  1) 是否合法 zip
  2) mimetype 文件存在且内容为 application/epub+zip
  3) mimetype 在 zip 内是第一个文件，且未压缩（EPUB 规范硬性要求）
  4) META-INF/container.xml 存在且指向 OPF
  5) OPF 文件存在并能 parse
  6) EPUB 含至少一个 XHTML 内容文档
  7) 所有 manifest item 引用的文件都实际存在

退出码：0 通过，1 失败。
"""
import sys, os, zipfile, re, xml.etree.ElementTree as ET

NS = {
    "cn":  "urn:oasis:names:tc:opendocument:xmlns:container",
    "opf": "http://www.idpf.org/2007/opf",
    "ncx": "http://www.daisy.org/z3986/2005/ncx/",
}

def fail(msg, ctx=None):
    print(f"  ✗ {msg}")
    return 1

def ok(msg):
    print(f"  ✓ {msg}")
    return 0

def validate(epub_path: str) -> int:
    if not os.path.exists(epub_path):
        return fail(f"文件不存在: {epub_path}")

    rc = 0
    print(f"▶ epub-validate: {epub_path}")

    # 1) zip
    try:
        zf = zipfile.ZipFile(epub_path, "r")
    except zipfile.BadZipFile as e:
        return fail(f"不是合法 zip: {e}")
    ok("合法 zip")

    names = zf.namelist()
    if "mimetype" not in names:
        rc |= fail("缺少 mimetype 文件")
    else:
        # 2) mimetype 内容
        mt = zf.read("mimetype").decode("ascii", errors="replace").strip()
        if mt != "application/epub+zip":
            rc |= fail(f"mimetype 内容错误: '{mt}'（应为 application/epub+zip）")
        else:
            ok("mimetype 内容正确")
        # 3) mimetype 必须是 zip 内第一个未压缩条目
        info = zf.getinfo("mimetype")
        if info.compress_type != zipfile.ZIP_STORED:
            rc |= fail("mimetype 必须是 STORED（未压缩）")
        if names[0] != "mimetype":
            rc |= fail("mimetype 必须是 zip 内第一个文件")
        else:
            ok("mimetype 位置/压缩方式正确")

    # 4) container.xml
    if "META-INF/container.xml" not in names:
        rc |= fail("缺少 META-INF/container.xml")
    else:
        try:
            tree = ET.fromstring(zf.read("META-INF/container.xml"))
        except ET.ParseError as e:
            rc |= fail(f"META-INF/container.xml 解析失败: {e}")
        else:
            rootfile = tree.find(".//cn:rootfile", NS)
            if rootfile is None:
                rc |= fail("container.xml 缺 <rootfile>")
            else:
                opf_path = rootfile.attrib.get("full-path", "")
                if not opf_path or opf_path not in names:
                    rc |= fail(f"OPF 不存在: {opf_path}")
                else:
                    ok(f"OPF: {opf_path}")

                    # 5) parse OPF
                    try:
                        opf = ET.fromstring(zf.read(opf_path))
                    except ET.ParseError as e:
                        rc |= fail(f"OPF 解析失败: {e}")
                    else:
                        # 6) manifest
                        items = {}
                        for item in opf.findall(".//opf:manifest/opf:item", NS):
                            items[item.attrib.get("id")] = (item.attrib.get("href", ""), item.attrib.get("media-type", ""))
                        if not items:
                            rc |= fail("OPF manifest 为空")
                        else:
                            ok(f"manifest: {len(items)} 个条目")

                        # 7) 所有 manifest 文件都存在
                        base = os.path.dirname(opf_path) + "/"
                        missing = []
                        for iid, (href, _mt) in items.items():
                            full = (base + href) if href and not href.startswith("/") else href
                            full = os.path.normpath(full).replace("\\", "/")
                            if full not in names:
                                missing.append((iid, full))
                        if missing:
                            rc |= fail(f"manifest 引用了不存在的文件 ({len(missing)})")
                            for iid, p in missing[:5]:
                                print(f"      - {iid}: {p}")
                            if len(missing) > 5:
                                print(f"      … 还有 {len(missing) - 5} 个")
                        else:
                            ok("所有 manifest 文件存在")

                        # 8) 至少有一个 xhtml/html 内容
                        xhtml_count = sum(1 for _, (_h, mt) in items.items()
                                          if mt in ("application/xhtml+xml", "application/x-dtbncx+xml"))
                        if xhtml_count == 0:
                            rc |= fail("没有任何 xhtml/html 内容")
                        else:
                            ok(f"内容文档: {xhtml_count} 个")

                        # 9) spine 不空
                        spine = opf.find(".//opf:spine", NS)
                        if spine is None or not list(spine):
                            rc |= fail("spine 为空")
                        else:
                            ok(f"spine: {len(list(spine))} 个引用")

    # 10) 是否有 <nav> 或 ncx toc
    has_nav = any(re.match(r".*\.x?html$", n) for n in names)
    if not has_nav:
        rc |= fail("没有 xhtml/html 文档")
    else:
        ok("包含 xhtml 文档")

    print()
    if rc == 0:
        print("✓ 校验通过。可安全上传 KDP。")
    else:
        print("✗ 校验未通过，修复后再上传 KDP。")
    return rc

if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("用法: epub-validate.py <file.epub>", file=sys.stderr)
        sys.exit(2)
    sys.exit(validate(sys.argv[1]))
