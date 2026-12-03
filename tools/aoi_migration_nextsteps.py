"""Old app next steps and layout notes -> `nextSteps[]` / `notes` of a version file (docs/aoi-model.md,
"Next steps (as built)").

Old next steps live in `layout.next_steps` ([{id, title, detail, outcome, status, origin}]); the old three-state
status becomes done (complete) or open (anything else); the outcome is kept under the detail. Items that were not
recorded by a person (`origin` other than "recorded", e.g. the old hard-coded guidance for one AOI family) are not
migrated. Old layout notes (`layout.notes`, text or {text}) become the notes box. Reports give counts only.
Pure Python, unit-tested with made-up payloads.
"""
import hashlib
import re

MAX_TEXT = 300
MAX_DETAIL = 5000


def _clean(v):
    return re.sub(r"\s+", " ", str(v or "")).strip()


def _id(variation_id, old_id, i):
    return "ns-" + hashlib.sha256(f"{variation_id}|{old_id}|{i}".encode()).hexdigest()[:12]


def notes_of(layout):
    n = layout.get("notes")
    if isinstance(n, str):
        return n[:50000]
    if isinstance(n, dict):
        for k in ("text", "notes", "body"):
            if isinstance(n.get(k), str):
                return n[k][:50000]
    return ""


def convert_layout(layout, variation_id):
    """(notes, steps, stats)."""
    steps = []
    stats = {"old": 0, "steps": 0, "done": 0, "skipped-guidance": 0, "skipped-empty": 0, "notes": False}
    raw = layout.get("next_steps")
    for i, s in enumerate(raw if isinstance(raw, list) else []):
        if not isinstance(s, dict):
            continue
        stats["old"] += 1
        origin = s.get("origin")
        if origin not in (None, "", "recorded", "user"):
            stats["skipped-guidance"] += 1
            continue
        text = _clean(s.get("title"))[:MAX_TEXT]
        if not text:
            stats["skipped-empty"] += 1
            continue
        detail = str(s.get("detail") or "").strip()
        outcome = str(s.get("outcome") or "").strip()
        if outcome:
            detail = (detail + "\n\n" if detail else "") + f"Desired outcome: {outcome}"
        done = s.get("status") == "complete"
        steps.append({"id": _id(variation_id, s.get("id"), i), "text": text, "detail": detail[:MAX_DETAIL], "done": done})
        stats["steps"] += 1
        stats["done"] += done
    notes = notes_of(layout)
    stats["notes"] = bool(notes.strip())
    return notes, steps, stats
