import unittest

from extractor_utils import extract_experience
from scripts.experience_policy import extract_ocr_experience, sanitize_experience
from scripts.build_web_catalog import normalize
from scripts.company_ai import validate_facts
from scripts.company_job_details import details_from_record


class ExperiencePolicyTests(unittest.TestCase):
    def test_rejects_corrupt_amount_without_clamping_or_accepting_one_endpoint(self):
        for value in ('3506Years', '3506', '36 years', '3-3506 years', '36-40',
                      'Fresher / 3506 years', '-1 years', '421 months'):
            with self.subTest(value=value):
                self.assertEqual(sanitize_experience(value), '')
                self.assertEqual(normalize({'experience': value})['experience'], '')

    def test_boundary_and_months_preserve_units(self):
        for value in ('35 years', '35+', '30-35 years', '6-12 months', '420 months',
                      'Fresher', '3–6 Years', '4 to 8 years'):
            self.assertEqual(sanitize_experience(value), value)

    def test_arene_ranges_and_corrupted_ocr(self):
        self.assertEqual(extract_ocr_experience('Quality Control: 3–6 Years HPLC, GC'), '3-6 Years')
        self.assertEqual(extract_ocr_experience('R&D: 4–8 Years'), '4-8 Years')
        self.assertEqual(extract_ocr_experience('Production: 3 to 6 Years'), '3-6 Years')
        for text in ('Experience 3506Years', 'Experience 3–3506 Years',
                     'Experience -1 years', 'Experience 36–40 years'):
            self.assertEqual(extract_ocr_experience(text), '')
        # A distinct, legible requirement can still be used after a corrupt match.
        self.assertEqual(extract_ocr_experience('3506Years OCR noise. Production: 3–6 years'), '3-6 years')

    def test_shared_text_extractor_preserves_unicode_ranges_and_maximum(self):
        self.assertEqual(extract_experience('Required experience: 3–6 Years'), '3-6 Yrs')
        self.assertEqual(extract_experience('Required experience: 35 years'), '35 Yrs')
        for value in ('3506Years', '3–3506 Years', '3+3506 Years', '36 years'):
            self.assertEqual(extract_experience('Required experience: '+value), '')

    def test_ai_and_ats_cannot_publish_invalid_requirements(self):
        for value in ('3506', '36', '3-3506'):
            description = f'Required work experience: {value} years of experience.'
            raw = {'experience': {'value': value, 'evidence': description}}
            self.assertNotIn('experience', validate_facts(raw, description))
        self.assertEqual(details_from_record({'minimumExperienceInYears': 3506}).get('experience'), '')
        self.assertEqual(details_from_record({'minimumExperienceInYears': 3, 'maximumExperienceInYears': 6})['experience'], '3-6 years')


if __name__ == '__main__':
    unittest.main()
