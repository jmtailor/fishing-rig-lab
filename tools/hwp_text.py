"""HWP(OLE)·HWPX(zip) 문서에서 문단 텍스트를 뽑는 작은 도구."""
import io, re, struct, zipfile, zlib


def hwp_text(data: bytes) -> str:
    if data[:2] == b"PK":  # HWPX
        z = zipfile.ZipFile(io.BytesIO(data))
        secs = sorted(n for n in z.namelist() if re.match(r"Contents/section\d+\.xml", n))
        paras = []
        for n in secs:
            xml = z.read(n).decode("utf-8", "ignore")
            for para in re.findall(r"<hp:p[ >].*?</hp:p>", xml, re.S):
                t = "".join(re.findall(r"<hp:t[^>]*>(.*?)</hp:t>", para, re.S))
                t = re.sub(r"<[^>]+>", "", t).strip()
                if t:
                    paras.append(t)
        return "\n".join(paras)
    import olefile
    ole = olefile.OleFileIO(data)
    hdr = ole.openstream("FileHeader").read()
    compressed = bool(struct.unpack_from("<I", hdr, 36)[0] & 1)
    out = []
    streams = sorted([e for e in ole.listdir() if e[0] == "BodyText"], key=lambda e: int(e[1][7:] or 0))
    for name in streams:
        raw = ole.openstream(name).read()
        if compressed:
            raw = zlib.decompress(raw, -15)
        i = 0
        while i + 4 <= len(raw):
            h = struct.unpack_from("<I", raw, i)[0]; i += 4
            tag, size = h & 0x3FF, (h >> 20) & 0xFFF
            if size == 0xFFF:
                size = struct.unpack_from("<I", raw, i)[0]; i += 4
            if tag == 67:  # HWPTAG_PARA_TEXT
                txt = raw[i:i + size].decode("utf-16le", "ignore")
                out.append("".join(ch if ord(ch) >= 32 else " " for ch in txt).strip())
            i += size
    return "\n".join(x for x in out if x)
