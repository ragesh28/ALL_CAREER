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


def senior_role(title):
    """Classify this role, never a colleague mentioned in the description."""
    title = str(title or '')
    if re.search(r'\b(?:intern(?:ship)?|trainee|assistant\s+to)\b', title, re.I):
        return False
    role = re.split(r'\b(?:supporting|reporting\s+to|working\s+with)\b', title, flags=re.I)[0]
    return bool(re.search(r'\b(?:senior|sr\.?|principal|staff|manager|director|head|chief|vice\s+president)\b|\b(?:team|technical|tech|engineering|project)\s+lead\b|^lead\b(?!\s+generation)', role, re.I))


def zero_experience(value):
    value = str(value or '')
    numbers = [float(n) for n in re.findall(r'\d+(?:\.\d+)?', value)]
    return bool(numbers and max(numbers) == 0 or not numbers and re.search(r'\bfreshers?|entry.level|no\s+(?:prior\s+|work\s+)*experience\b', value, re.I))


def requires_prior_experience(description):
    """Only requirements for the applicant, not 'work with senior colleagues'."""
    description = re.sub(r'\b(?:no|without)\s+(?:prior\s+|previous\s+|work\s+|professional\s+|industry\s+)*experience\s*(?:is\s+)?(?:required|needed|necessary)?', '', str(description or ''), flags=re.I)
    if re.search(r'\b(?:experienced\s+(?:candidates|professionals)\s+(?:only|required)|prior\s+(?:industry\s+|work\s+|professional\s+)?experience\s+(?:is\s+)?(?:required|mandatory)|demonstrated\s+(?:industry|professional|work)\s+experience)\b', description, re.I):
        return True
    if re.search(r'\b(?:this\s+(?:role|position)\s+is\s+(?:a\s+)?|(?:role|job\s+title|position)\s*[:=-]\s*|(?:hiring|seeking|looking\s+for)\s+(?:a\s+|an\s+)?)(?:senior|sr\.?|principal|staff|lead|manager|director)\b', description, re.I):
        return True
    for match in re.finditer(r'\b(\d+(?:\.\d+)?)\s*(?:\+|[-–—]\s*\d+)?\s*years?\s*(?:of\s+)?(?:relevant\s+|professional\s+|work\s+|industry\s+)*experience\b', description, re.I):
        if float(match[1]) <= 0:
            continue
        context = description[max(0,match.start()-70):match.end()+30]
        if re.search(r'colleagues?|co.workers?|team\s+members?|company|founded|established|history', context, re.I):
            continue
        if re.search(r'\b(?:required|requirements|requires?|must|minimum|at\s+least|qualifications|eligibility)\b', context, re.I):
            return True
    return False


def experience_for_role(value, title='', description=''):
    value = sanitize_experience(value)
    # A legacy extraction placeholder is not evidence of fresher eligibility.
    if re.fullmatch(r'freshers?\s*[/|&]\s*experienced', value, re.I):
        return ''
    if zero_experience(value) and (senior_role(title) or requires_prior_experience(description)):
        return ''
    return value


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
