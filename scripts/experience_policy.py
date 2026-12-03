"""Reject corrupt experience amounts; never clamp them into a real requirement."""
import re

MAX_EXPERIENCE_YEARS = 35


def valid_experience(value):
    if value is None or isinstance(value, bool):
        return False
    text = str(value).strip()
    if not text:
        return False
    numbers = [float(n) for n in re.findall(r'\d+(?:\.\d+)?', text)]
    divisor = 12 if re.search(r'month', text, re.I) and not re.search(r'year|yr', text, re.I) else 1
    negative = re.search(r'(?:^|[^\d\s])\s*[-−]\s*\d', text)
    return not negative and all(n / divisor <= MAX_EXPERIENCE_YEARS for n in numbers)


def sanitize_experience(value):
    return str(value).strip() if valid_experience(value) else ''


# Match the WHOLE amount, including invalid ranges, so 3-3506 cannot become 6.
_OCR_EXPERIENCE = re.compile(
    r'(?<![\w.])(?:[-−]\s*)?\d+(?:\.\d+)?\s*'
    r'(?:(?:[-–—−]|to)\s*\d+(?:\.\d+)?\s*)?\+?\s*'
    r'(?:years?|yrs?|months?)\b|\bfreshers?\b', re.I)


def extract_ocr_experience(text):
    """Use explicit OCR amounts only. Joined digits such as 3506 are ambiguous."""
    for match in _OCR_EXPERIENCE.finditer(text or ''):
        value = match.group().strip()
        if not valid_experience(value):
            continue
        if re.fullmatch(r'freshers?', value, re.I):
            return 'Fresher'
        value = re.sub(r'\s*(?:[–—−]|\bto\b)\s*', '-', value, flags=re.I)
        return re.sub(r'(?<=\d)(?=years?|yrs?|months?)', ' ', value, flags=re.I)
    return ''
