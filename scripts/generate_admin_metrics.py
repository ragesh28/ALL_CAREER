"""Compatibility entry point for the measured admin metrics publisher."""
from pathlib import Path
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from scripts.admin_company_metrics import main

if __name__ == '__main__':
    main()
