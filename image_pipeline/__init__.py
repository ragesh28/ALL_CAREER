from .schema.job_schema import JobExtractionResult, CompanyResult, RoleResult, LocationResult, QRCodeResult
from .config import MIN_JOB_SIGNAL_SCORE

__all__ = [
    "ImageToJobPipeline",
    "JobExtractionResult",
    "CompanyResult",
    "RoleResult",
    "LocationResult",
    "QRCodeResult",
    "MIN_JOB_SIGNAL_SCORE",
]


def __getattr__(name):
    # Metadata validation does not need OCR engines or native QR libraries.
    if name == "ImageToJobPipeline":
        from .pipeline import ImageToJobPipeline
        globals()[name] = ImageToJobPipeline
        return ImageToJobPipeline
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
