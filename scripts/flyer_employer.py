"""Read employer evidence on a flyer, without company catalogs or domain guessing."""
import re

_PRODUCT = re.compile(r'\b(?:microsof[t]?[\s.]*(?:teams|office|excel|word|azure|365)|google[\s.]*(?:meet|forms?|maps?|drive|cloud|sheets)|amazon\s+web\s+services|aws|zoom|webex|whatsapp|telegram)', re.I)
_PRODUCT_CONTEXT = re.compile(r'\b(?:skills?|proficien\w*|knowledge|using|via|on|platform|i?nterview\s+(?:mode|link)|online\s+(?:meeting|interview))\b', re.I)
_GENERIC = re.compile(r'\b(?:interviews?|walk[ -]?ins?|openings?|vacanc(?:y|ies)|positions?|qualifications?|requirements?|experience|salary|contact|location|department|technician|supervisor|engineer|developer|officer|freshers?|candidates?|opportunities|opportunity|recruitment|apply|register|hiring|careers?)\b', re.I)
_LEGAL = re.compile(r"\b([A-Za-z][A-Za-z0-9&.' \t-]{1,75}?[ \t]+(?:Pvt\.?[ \t]*Ltd\.?|Private[ \t]+Limited|Limited|Ltd\.?|LLP|Inc\.?|Corp\.?|Corporation|Pharmaceuticals?|Lifesciences?|Technologies|Technology|Solutions|Systems|Services|Industries|Enterprises|Consulting|Labs|Digital|Software|Infotech|Healthcare|Hospitals?|Clinic|Motors|Lifestyle|Pharmacy))\b", re.I)


def clean_name(value):
    value = re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', str(value or ''))
    value = re.sub(r'\s+', ' ', value).strip()
    value = re.split(r'[-–—]\s*we\s*are\s*hiring', value, flags=re.I)[0]
    value = re.sub(r'^(?:(?:we are|we.re)\s+hiring\s+(?:for|at)\s+|hiring\s+(?:for|at)\s+|careers\s+at\s+)', '', value, flags=re.I)
    value = re.split(r'\s+(?:is\s+)?(?:conducting|recruiting|hiring|invites|job\s+vacanc\w*|walk[ -]?in|we\s+are\s+hiring)\b|[|:–—]|\s+-\s+', value, flags=re.I)[0]
    return value.strip(" ,.-:!\t\n")


def employer_name_supported(name, text):
    """A platform/product mention cannot support its vendor as the employer."""
    name = clean_name(name)
    if not name or _PRODUCT.search(name):
        return False
    pattern = re.compile(r'(?<!\w)' + r'\s*'.join(re.escape(part) for part in name.split()) + r'(?!\w)', re.I)
    for line in str(text or '').splitlines():
        if not pattern.search(line):
            continue
        # Remove tools from the evidence before looking for the employer again.
        if pattern.search(_PRODUCT.sub('', line)) and not _PRODUCT_CONTEXT.search(line):
            return True
        if re.search(r'^\s*(?:company|employer|organization|organisation)\s*[:=]', line, re.I) and not _PRODUCT.search(line):
            return True
    return False


def valid_name(name):
    return bool(2 <= len(name) <= 90 and re.search(r'[A-Za-z]', name)
                and len(name.split()) <= 9 and not _PRODUCT.search(name)
                and not _PRODUCT_CONTEXT.search(name) and not _GENERIC.search(name)
                and not re.search(r'we\s*are\s*hiring|maintenance|virtual', name, re.I)
                and not re.fullmatch(r'India|Chennai|Bangalore|Bengaluru|Hyderabad|Ahmedabad|Pune|Mumbai|Delhi|Noida|Gujarat|Telangana|Karnataka|Tamil Nadu', name, re.I)
                and not re.search(r'@|https?://|\d{3}|\b(?:we|our|your|please|welcome|urgent|immediate|join|all|time|date)\b', name, re.I))


def detect_employer(text, boxes=None):
    lines = [line.strip() for line in str(text or '').splitlines() if line.strip()]

    def candidate(value, method, confidence):
        name = clean_name(value)
        if valid_name(name) and employer_name_supported(name, text):
            return dict(name=name, canonical=name, confidence=confidence, detection_method=method)
        return None

    # Explicit labels outrank both headlines and every technology mention.
    for line in lines:
        match = re.search(r'\b(?:company|employer|hiring\s+organization|organisation|organization)\s*[:=]\s*(.+)', line, re.I)
        if match:
            found = candidate(match[1], 'employer_label', .98)
            if found:
                return found
    for line in lines:
        match = re.search(r'^(.+?)\s+is\s+(?:conducting|hiring|recruiting)\b', line, re.I)
        if not match:
            match = re.search(r'\b(?:hiring\s+(?:for|at)|careers\s+at)\s+(.+)', line, re.I)
        if match:
            found = candidate(match[1], 'employer_context', .95)
            if found:
                return found
    # Full corporate names on headers or legal footers are direct name evidence.
    for line in lines:
        if _PRODUCT.search(line) or _PRODUCT_CONTEXT.search(line):
            continue
        for match in _LEGAL.finditer(line):
            found = candidate(match[1], 'employer_name', .93)
            if found:
                return found
    headers = [getattr(box, 'text', '') for box in boxes or []
               if getattr(box, 'relative_top', 1) <= .35 and getattr(box, 'confidence', 0) >= .6]
    headers += lines[:5]
    for line in headers:
        if re.search(r'we\s*are\s*hiring|walk[ -]?in|hiring\s+drive', line, re.I):
            name = clean_name(line)
            found = candidate(name, 'employer_headline', .88)
            if found:
                return found
    # Logos often OCR as a standalone brand on the bottom of a poster.
    for line in lines[-3:]:
        if re.fullmatch(r'[A-Z][a-z]{2,29}|[A-Z]{2,12}', line):
            found = candidate(line, 'employer_footer', .82)
            if found:
                return found
    # A standalone short top heading is useful evidence, but body text is not.
    for line in headers:
        if len(line) > 50 or len(line.split()) > 5:
            continue
        found = candidate(line, 'employer_header', .78)
        if found:
            return found
    return dict(name=None, confidence=0.0)
