#!/usr/bin/env python3
"""Turn lesson markdown and question modules into the JSON the site reads."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
LESSON_DIR = ROOT / "content" / "lessons"
QUESTION_DIR = ROOT / "content" / "questions"
OUT = ROOT / "site" / "data"

SCORED = {"1": 31, "2": 25, "3": 38, "4": 31}
PRETEST = {"1": 6, "2": 5, "3": 8, "4": 6}


def parse_lesson(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    if not text.startswith("---"):
        raise SystemExit(f"{path} is missing front matter")
    _, fm, body = text.split("---", 2)
    meta: dict[str, object] = {}
    key = None
    buf: list[str] = []

    def flush() -> None:
        nonlocal key, buf
        if key:
            meta[key] = "\n".join(buf).strip()
        key = None
        buf = []

    for line in fm.splitlines():
        if re.match(r"^[A-Za-z0-9_]+:\s*", line):
            flush()
            k, v = line.split(":", 1)
            key = k.strip()
            value = v.strip().strip('"').strip("'")
            buf = [value] if value else []
        else:
            buf.append(line.strip())
    flush()

    def as_list(value: object) -> list[str]:
        if not value:
            return []
        items = []
        for line in str(value).splitlines():
            line = line.strip()
            if line.startswith("- "):
                items.append(line[2:].strip().strip('"').strip("'"))
        if not items and str(value).strip():
            items.append(str(value).strip())
        return items

    sources = []
    for item in as_list(meta.get("sources")):
        if "|" not in item:
            raise SystemExit(f"{path} source needs 'Label | url': {item}")
        label, url = item.split("|", 1)
        sources.append({"label": label.strip(), "url": url.strip()})

    lesson = {
        "id": str(meta["id"]).strip(),
        "order": int(str(meta["order"]).strip()),
        "domain": str(meta["domain"]).strip(),
        "minutes": int(str(meta["minutes"]).strip()),
        "title": str(meta["title"]).strip(),
        "summary": str(meta.get("summary", "")).strip(),
        "remember": as_list(meta.get("remember")),
        "sources": sources,
        "body": body.strip() + "\n",
    }
    if not lesson["remember"]:
        raise SystemExit(f"{path} needs remember bullets")
    return lesson


def load_question_items() -> list[dict]:
    items: list[dict] = []
    for path in sorted(QUESTION_DIR.glob("*.py")):
        spec = importlib.util.spec_from_file_location(path.stem, path)
        if spec is None or spec.loader is None:
            raise SystemExit(f"Could not load {path}")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        items.extend(getattr(module, "ITEMS", []))
    return items


def arrange(item: dict, qid: str) -> dict:
    wrongs = list(item["wrongs"])
    why_wrong = list(item["why_wrong"])
    if len(wrongs) != 3 or len(why_wrong) != 3:
        raise SystemExit(f"{qid} needs 3 wrong answers and 3 explanations")
    slot = int(hashlib.sha256(qid.encode()).hexdigest(), 16) % 4
    choices = wrongs[:]
    whys = why_wrong[:]
    choices.insert(slot, item["correct"])
    whys.insert(slot, item["why_correct"])
    if len(set(choices)) != 4:
        raise SystemExit(f"{qid} has duplicate choices")
    for text in choices + whys + [item["stem"]]:
        if not str(text).strip():
            raise SystemExit(f"{qid} has empty text")
    return {
        "id": qid,
        "domain": str(item["domain"]),
        "task": str(item["task"]),
        "lesson": str(item.get("lesson") or ""),
        "quiz": bool(item.get("quiz")),
        "quizOrder": int(item.get("quiz_order") or 0),
        "stem": item["stem"].strip(),
        "vignette": (item.get("vignette") or "").strip(),
        "choices": [c.strip() for c in choices],
        "answer": slot,
        "why": [w.strip() for w in whys],
    }


def main() -> None:
    lessons = [parse_lesson(path) for path in sorted(LESSON_DIR.glob("*.md"))]
    lessons.sort(key=lambda lesson: lesson["order"])
    ids = [lesson["id"] for lesson in lessons]
    if len(ids) != len(set(ids)):
        raise SystemExit("Duplicate lesson ids")

    raw_items = load_question_items()
    questions = []
    seen_stems = set()
    for index, item in enumerate(raw_items, start=1):
        qid = item.get("id") or f"q{index:04d}"
        question = arrange(item, qid)
        if question["stem"] in seen_stems:
            raise SystemExit(f"Duplicate stem for {qid}")
        seen_stems.add(question["stem"])
        questions.append(question)
    dup_ids = [qid for qid, n in Counter(q["id"] for q in questions).items() if n > 1]
    if dup_ids:
        raise SystemExit(f"Duplicate question ids: {dup_ids[:8]}")

    by_lesson: dict[str, list[dict]] = {}
    by_domain: dict[str, int] = {}
    for question in questions:
        by_domain[question["domain"]] = by_domain.get(question["domain"], 0) + 1
        if question["quiz"] and question["lesson"]:
            by_lesson.setdefault(question["lesson"], []).append(question)

    for lesson in lessons:
        quiz = by_lesson.get(lesson["id"], [])
        if len(quiz) < 10:
            raise SystemExit(f"Lesson {lesson['id']} has {len(quiz)} quiz items, need 10")

    for domain, need in SCORED.items():
        have = by_domain.get(domain, 0)
        required = need + PRETEST[domain]
        if have < required:
            raise SystemExit(f"Domain {domain} has {have} questions, need at least {required}")

    flashcards = json.loads((ROOT / "content" / "flashcards.json").read_text(encoding="utf-8"))
    resources = json.loads((ROOT / "content" / "resources.json").read_text(encoding="utf-8"))
    catalog = json.loads((ROOT / "content" / "catalog.json").read_text(encoding="utf-8"))

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "lessons.json").write_text(json.dumps(lessons, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (OUT / "questions.json").write_text(json.dumps(questions, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (OUT / "flashcards.json").write_text(json.dumps(flashcards, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (OUT / "resources.json").write_text(json.dumps(resources, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (OUT / "catalog.json").write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(f"lessons {len(lessons)}")
    print(f"questions {len(questions)}")
    print("by domain " + ", ".join(f"{k}:{by_domain.get(k, 0)}" for k in ["1", "2", "3", "4", "E"]))
    print(f"flashcards {len(flashcards)}")


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:
        sys.exit(0)
