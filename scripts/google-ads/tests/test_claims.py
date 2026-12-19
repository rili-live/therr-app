"""No retired product claim can ship in a Friends with Habits campaign (#3290).

Several public claims drifted away from the product after it changed: "No
subscription" beside a subscription, a partner described as required after solo
habits shipped, a paid unlock called "free for life", the untraced 95% / 10%
accountability statistics, and a Play listing that told people to verify their
phone before installing. habits.therr.com and habits-llms.txt are pinned by
therr-client-web/src/__tests__/habitsLandingClaims.test.ts. This file pins the
ad copy: every headline and description in campaigns/*.yaml, and the line and
kicker burned into every generated frame a campaign actually serves.

A frame that no campaign lists is not checked, because it never reaches an ad.
Add it to a campaign's images and its copy is held to the same list.
"""

import importlib.util
import re
import unittest
from pathlib import Path

from therr_ads.spec import load_spec

ROOT = Path(__file__).resolve().parent.parent
CAMPAIGNS = sorted((ROOT / "campaigns").glob("*.yaml"))
FRAMES_SCRIPT = ROOT / "assets" / "build_frames.py"

# Each pattern is a claim the product has stopped making. Keep the Spanish and
# French forms beside the English one: a localized campaign drifts the same way.
RETIRED_CLAIMS = {
    "no subscription": re.compile(r"no subscription|sin suscripci[oó]n|aucun abonnement|sans abonnement", re.I),
    "partner required": re.compile(
        r"partner (?:is )?required|requires an? (?:accountability )?partner|compañero obligatorio|partenaire obligatoire",
        re.I,
    ),
    "one active pact": re.compile(r"\b1 active pact|\bone active pact", re.I),
    "free for life": re.compile(r"free for life|gratis de por vida|gratuit à vie", re.I),
    "95% statistic": re.compile(r"\b95\s?%"),
    "verify your phone": re.compile(r"verify your phone|verifica tu tel[eé]fono|vérifiez votre téléphone", re.I),
}


def retired_claims_in(text: str) -> list[str]:
    plain = re.sub(r"<[^>]+>", " ", text)
    return [name for name, pattern in RETIRED_CLAIMS.items() if pattern.search(plain)]


def load_frame_concepts() -> dict:
    # assets/ is a folder of scripts, not a package; load the module by path. It
    # imports only the standard library at the top, so nothing renders here.
    spec = importlib.util.spec_from_file_location("build_frames", FRAMES_SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.CONCEPTS


FRAME_NAME = re.compile(r"assets/habits/(?:landscape|square|portrait)-\d+x\d+-(?P<concept>[a-z]+)\.png$")


class RetiredClaimsTest(unittest.TestCase):
    def test_patterns_catch_each_retired_claim(self):
        # Guards the list itself: a pattern that stops matching passes every campaign.
        for sample, expected in (
            ("Pay once. No subscription.", "no subscription"),
            ("Sin suscripción", "no subscription"),
            ("A partner is required to start", "partner required"),
            ("Free for life for the first 500", "free for life"),
            ("95% more likely to succeed", "95% statistic"),
            ("Before you install: verify your phone", "verify your phone"),
            ("Only 1 active pact on the free plan", "one active pact"),
        ):
            with self.subTest(sample=sample):
                self.assertIn(expected, retired_claims_in(sample))

    def test_patterns_leave_current_claims_alone(self):
        for sample in ("Free to start", "Built for two", "Pay once.<br>Keep it for life.", "Start solo, invite later"):
            with self.subTest(sample=sample):
                self.assertEqual(retired_claims_in(sample), [])

    def test_campaign_copy_makes_no_retired_claim(self):
        self.assertTrue(CAMPAIGNS, "no campaign specs found")
        for path in CAMPAIGNS:
            spec = load_spec(path)
            for field_name in ("headlines", "descriptions"):
                for i, text in enumerate(getattr(spec.assets, field_name)):
                    with self.subTest(campaign=path.name, field=f"{field_name}[{i}]"):
                        self.assertEqual(retired_claims_in(text), [], f"{path.name} {field_name}[{i}]: {text!r}")

    def test_served_frames_make_no_retired_claim(self):
        concepts = load_frame_concepts()
        served = set()
        for path in CAMPAIGNS:
            for image in load_spec(path).assets.images:
                match = FRAME_NAME.search(image)
                if match:
                    served.add((path.name, match.group("concept")))
        for campaign, concept in sorted(served):
            with self.subTest(campaign=campaign, concept=concept):
                self.assertIn(concept, concepts, f"{campaign} serves a frame build_frames.py has no concept for")
                copy = f"{concepts[concept]['line']} {concepts[concept]['kicker']}"
                self.assertEqual(retired_claims_in(copy), [], f"{campaign} serves the {concept!r} frame: {copy!r}")


if __name__ == "__main__":
    unittest.main()
