"""Shared packer. Empty ITEMS so the builder can import this file safely."""
from content.qhelp import Q
ITEMS = []

def pack(rows):
    out = []
    for row in rows:
        (qid, domain, task, lesson, order, stem, correct, wrongs, why_c, why_w) = row[:10]
        vignette = row[10] if len(row) > 10 else ""
        out.append(Q(qid, domain, task, lesson, order, stem, correct, wrongs, why_c, why_w, vignette))
    return out
