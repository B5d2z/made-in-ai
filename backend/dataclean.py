import html, re, unicodedata

CATEGORIES = ("raw", "instruction", "preference", "conversation")
INVISIBLE = re.compile("[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b\u2060\ufeff\u202a-\u202e\u2066-\u2069]")
TAGS = re.compile(r"</?(?:br|p|div|span|font|b|i|u|strong|em)(?:\s[^<>]*)?/?>", re.I)
SPACES = re.compile(r"(?<=\S)[ \t\u00a0]{2,}")
LINES = re.compile(r"\n[ \t]*\n(?:[ \t]*\n)+")
REPEAT = re.compile(r"([!?.\u061f\u060c~=_*#-])\1{9,}")
ARABIC = re.compile(r"[\u0600-\u06ff\u0750-\u077f]")
LATIN = re.compile(r"[A-Za-z]")
MOJIBAKE = re.compile(r"(?:[\u00d8\u00d9][\u0080-\u00bf\u2018-\u203a\u0152-\u0192]){3,}")
ROLES = {"user": "user", "human": "user", "assistant": "assistant", "gpt": "assistant", "bot": "assistant", "model": "assistant", "system": "system"}


class Damaged(ValueError):
    pass


def decode(raw):
    try:
        return raw.decode("utf-8-sig"), False
    except UnicodeDecodeError:
        text = raw.decode("cp1256", "replace")
        if len(ARABIC.findall(text)) > 3 and "\ufffd" not in text:
            return text, True
        raise


def unscramble(text):
    if not MOJIBAKE.search(text):
        return text
    for codec in ("cp1252", "latin-1"):
        try:
            return text.encode(codec).decode("utf-8")
        except UnicodeError:
            continue
    raise Damaged("ترميز تالف لا يمكن إصلاحه")


def clean(text):
    if not text:
        return ""
    text = unscramble(text)
    if text.count("\ufffd") > max(2, len(text) // 100):
        raise Damaged("النص يحتوي رموزاً تالفة")
    text = text.replace("\ufffd", "").replace("\r\n", "\n").replace("\r", "\n")
    text = unicodedata.normalize("NFC", INVISIBLE.sub("", text))
    if "&" in text:
        text = html.unescape(text)
    if "<" in text:
        text = TAGS.sub(" ", text)
    text = SPACES.sub(" ", text)
    text = LINES.sub("\n\n", text)
    return REPEAT.sub(lambda m: m.group(1) * 3, text).strip()


def category_of(record):
    if "messages" in record:
        return "conversation"
    if "chosen" in record:
        return "preference"
    if "response" in record:
        return "instruction"
    return "raw" if "text" in record else None


def language_of(arabic, latin):
    total = arabic + latin
    if not total:
        return "other"
    if arabic / total > 0.8:
        return "ar"
    return "en" if latin / total > 0.8 else "mixed"


def strings(record):
    for value in record.values():
        if isinstance(value, str):
            yield value
        elif isinstance(value, list):
            for turn in value:
                yield turn.get("content", "")


def methods_for(category):
    if category == "preference":
        return ["dpo", "lora", "qlora", "full"]
    if category in ("raw", "instruction", "conversation"):
        return ["scratch", "lora", "qlora", "full", "distill"]
    return []
