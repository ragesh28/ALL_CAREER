"""Employer detection from the poster itself; no company-dataset lookup."""
from typing import Optional, List
from scripts.flyer_employer import detect_employer, valid_name
from ..schema.job_schema import CompanyResult, OCRBoundingBox


class CompanyDetector:
    @classmethod
    def is_blacklisted(cls, name: str) -> bool:
        return not valid_name(name)

    @classmethod
    def detect_company(cls, text: str, boxes: Optional[List[OCRBoundingBox]] = None) -> CompanyResult:
        return CompanyResult(**detect_employer(text, boxes))
