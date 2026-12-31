#!/usr/bin/env python3
"""Extract the three font subsets from docs/design/bloodpay-dashboard.html into ui/assets/*.woff.

Licenses (checked from the name tables of the embedded files): Playfair Display, Inter and JetBrains Mono are all
SIL Open Font License 1.1. Playfair Display declares a RESERVED FONT NAME, and these files are SUBSETS (modified
versions), so the OFL does not let the subset keep the name "Playfair Display": this script renames its family to
"BloodPay Serif" inside the font (name IDs 1, 4, 6, 16, 3) and keeps the copyright notice (ID 0) and license
fields. Inter and JetBrains Mono declare no reserved name and keep theirs. The license text is in
THIRD-PARTY-NOTICES.md and is served at /ui/assets/fonts-license.txt.
"""
import re, base64, struct, zlib, sys, os
src = sys.argv[1] if len(sys.argv) > 1 else "docs/design/bloodpay-dashboard.html"
out = sys.argv[2] if len(sys.argv) > 2 else "ui/assets"
h = open(src).read()

def parse(b):
    n = struct.unpack(">H", b[12:14])[0]
    tabs = []
    for i in range(n):
        tag, off, cl, ol, cs = struct.unpack(">4sIIII", b[44+i*20:64+i*20])
        d = b[off:off+cl]
        tabs.append((tag, zlib.decompress(d) if cl < ol else d))
    return b[:12], tabs

def rename_name_table(nt, old_new):
    fmt, cnt, so = struct.unpack(">HHH", nt[:6])
    recs = []
    for i in range(cnt):
        pid, eid, lid, nid, ln, o = struct.unpack(">6H", nt[6+i*12:18+i*12])
        raw = nt[so+o:so+o+ln]
        recs.append([pid, eid, lid, nid, raw])
    for r in recs:
        if r[3] in old_new and r[0] == 3:
            r[4] = old_new[r[3]].encode("utf-16-be")
        elif r[3] in old_new:
            r[4] = old_new[r[3]].encode("mac_roman", "replace")
    pool = b""; hdr = b""
    for r in recs:
        hdr += struct.pack(">6H", r[0], r[1], r[2], r[3], len(r[4]), len(pool)); pool += r[4]
    return struct.pack(">HHH", fmt, len(recs), 6 + 12*len(recs)) + hdr + pool

def pack(head12, tabs):
    n = len(tabs)
    off = 44 + 20*n
    dirb = b""; body = b""; total = 12 + 16*n
    for tag, d in tabs:
        comp = zlib.compress(d, 9)
        use = comp if len(comp) < len(d) else d
        pad = (-len(use)) % 4
        dirb += struct.pack(">4sIIII", tag, off + len(body), len(use), len(d), 0)
        body += use + b"\x00"*pad
        total += (len(d) + 3) & ~3
    hdr = head12[:8] + struct.pack(">I", 44 + len(dirb) + len(body)) + struct.pack(">H", n) + b"\x00\x00" + struct.pack(">I", total) + head12[8:12][:0]
    flavor = head12[4:8]
    hdr = b"wOFF" + flavor + struct.pack(">I", 44 + len(dirb) + len(body)) + struct.pack(">HH", n, 0) + struct.pack(">I", total) + struct.pack(">HH", 1, 0) + struct.pack(">IIIII", 0, 0, 0, 0, 0)
    return hdr + dirb + body

names = {"Playfair Display": "bloodpay-serif", "Inter": "inter", "JetBrains Mono": "jetbrains-mono"}
os.makedirs(out, exist_ok=True)
for m in re.finditer(r'font-family:"([^"]+)";src:url\(data:font/woff;base64,([A-Za-z0-9+/=]+)\)', h):
    fam, b = m.group(1), base64.b64decode(m.group(2))
    head12, tabs = parse(b)
    if fam == "Playfair Display":
        new = {1: "BloodPay Serif", 4: "BloodPay Serif", 6: "BloodPaySerif-ExtraBold", 16: "BloodPay Serif", 3: "BloodPaySerif;subset of Playfair Display 1.203"}
        tabs = [(t, rename_name_table(d, new) if t == b"name" else d) for t, d in tabs]
    data = pack(head12, tabs)
    open(f"{out}/{names[fam]}.woff", "wb").write(data)
    print(fam, "->", f"{out}/{names[fam]}.woff", len(data), "bytes")
