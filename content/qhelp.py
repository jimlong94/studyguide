"""Helper for question modules. Not loaded as a question file."""


def Q(qid, domain, task, lesson, quiz_order, stem, correct, wrongs, why_correct, why_wrong, vignette=""):
    if len(wrongs) != 3 or len(why_wrong) != 3:
        raise ValueError(f"{qid} needs 3 distractors")
    return {
        "id": qid,
        "domain": domain,
        "task": task,
        "lesson": lesson,
        "quiz": quiz_order > 0,
        "quiz_order": quiz_order,
        "stem": stem,
        "correct": correct,
        "wrongs": wrongs,
        "why_correct": why_correct,
        "why_wrong": why_wrong,
        "vignette": vignette,
    }
