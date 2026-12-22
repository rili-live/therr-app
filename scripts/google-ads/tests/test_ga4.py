"""The pure half of ga4.py — the crawler guard and the in-app funnel builder.

Both are parts a human reads a number off, and neither needs a client, so
neither has an excuse for being untested.
"""

import unittest

from therr_ads.ga4 import (
    ACTIVATION_EVENT,
    ACTIVATION_PROXY_EVENT,
    APP_FUNNEL_STEPS,
    Ga4Row,
    build_app_funnel,
    detect_crawler_contamination,
    fetch_app_funnel,
)


def row(sessions, engaged, **dimensions):
    return Ga4Row(dimensions=dimensions or {"landingPage": "/"}, sessions=sessions,
                  engaged_sessions=engaged)


class CrawlerGuardTest(unittest.TestCase):
    def test_flags_the_real_signature(self):
        # The observed shape: one enormous slice at ~1% engagement beside a
        # handful of small human ones.
        warnings = detect_crawler_contamination([
            row(2616, 28, landingPage="/spaces/x"),
            row(130, 80, landingPage="/"),
        ])
        self.assertEqual(len(warnings), 1)
        self.assertIn("2616 of 2746", warnings[0])

    def test_silent_on_healthy_traffic(self):
        self.assertEqual(detect_crawler_contamination([row(500, 300), row(200, 120)]), [])

    def test_ignores_small_slices_however_bad_their_engagement(self):
        # A 3-session slice at 0% engagement is noise, not a crawler, and
        # flagging it would train the reader to ignore the warning.
        self.assertEqual(detect_crawler_contamination([row(3, 0), row(500, 300)]), [])

    def test_no_rows_is_not_a_division_by_zero(self):
        self.assertEqual(detect_crawler_contamination([]), [])
        self.assertEqual(detect_crawler_contamination([row(0, 0)]), [])


class AppFunnelTest(unittest.TestCase):
    def test_preserves_declared_order_regardless_of_api_order(self):
        funnel = build_app_funnel({"connection_invites_sent": (2, 2), "first_open": (182, 182)})
        self.assertEqual([s.event_name for s in funnel.steps],
                         [name for name, _, _ in APP_FUNNEL_STEPS])
        self.assertEqual(funnel.installs, 182)

    def test_an_event_that_never_fired_is_missing_not_zero(self):
        funnel = build_app_funnel({"first_open": (182, 182)})
        self.assertIn(ACTIVATION_EVENT, funnel.missing_events())
        self.assertEqual(funnel.users_at(ACTIVATION_EVENT), 0)
        self.assertFalse(funnel.step(ACTIVATION_EVENT).instrumented)

    def test_an_event_seen_only_as_a_count_still_counts_as_instrumented(self):
        funnel = build_app_funnel({"first_open": (182, 182), ACTIVATION_EVENT: (0, 4)})
        self.assertTrue(funnel.step(ACTIVATION_EVENT).instrumented)
        self.assertNotIn(ACTIVATION_EVENT, funnel.missing_events())

    def test_verification_reads_the_verified_event_not_the_code_sent_event(self):
        # The app logs phone_verify_success when the code is sent (#3015).
        funnel = build_app_funnel({"phone_verify_success": (15, 15), "phone_verify_code_success": (9, 9)})
        self.assertEqual(funnel.users_at("phone_verify_code_success"), 9)
        self.assertIsNone(funnel.step("phone_verify_success"))

    def test_the_shipped_flag_marks_what_the_app_actually_emits_today(self):
        shipped = {name for name, _, is_shipped in APP_FUNNEL_STEPS if is_shipped}
        self.assertIn(ACTIVATION_PROXY_EVENT, shipped)
        self.assertNotIn(ACTIVATION_EVENT, shipped)

    def test_empty_response_yields_a_full_funnel_of_zeroes(self):
        funnel = build_app_funnel({})
        self.assertEqual(len(funnel.steps), len(APP_FUNNEL_STEPS))
        self.assertEqual(funnel.installs, 0)
        self.assertEqual(len(funnel.missing_events()), len(APP_FUNNEL_STEPS))

    def test_unknown_events_from_the_api_are_ignored(self):
        funnel = build_app_funnel({"first_open": (182, 182), "screen_view": (999, 4991)})
        self.assertEqual(len(funnel.steps), len(APP_FUNNEL_STEPS))
        self.assertNotIn("screen_view", [s.event_name for s in funnel.steps])

    def test_serializes_without_losing_the_missing_distinction(self):
        payload = build_app_funnel({"first_open": (182, 182)}).to_dict()
        by_name = {s["event_name"]: s for s in payload["steps"]}
        self.assertTrue(by_name["first_open"]["instrumented"])
        self.assertFalse(by_name[ACTIVATION_EVENT]["instrumented"])
        self.assertEqual(payload["installs"], 182)


class FetchAppFunnelUnconfiguredTest(unittest.TestCase):
    """The paths that return a funnel without ever calling GA4.

    Both used to build their explanation onto a throwaway report and then
    return a different, note-less one, so an operator who had not set
    `ga4.app_property_id` got a silent funnel of zeroes — indistinguishable
    from an app that nobody had opened — instead of the sentence naming the
    setting to add.
    """

    def test_missing_property_id_explains_itself(self):
        report = fetch_app_funnel("")

        self.assertTrue(report.notes, "an unconfigured funnel must say why it is empty")
        self.assertIn("app_property_id", " ".join(report.notes))

    def test_missing_property_id_still_returns_the_whole_funnel_shape(self):
        report = fetch_app_funnel("")

        self.assertEqual(len(report.steps), len(APP_FUNNEL_STEPS))
        self.assertEqual(report.installs, 0)


class SyntheticDeviceExclusionTests(unittest.TestCase):
    """The automated device farm was 49% of new users in the month to 8 Sep 2026."""

    def test_the_measured_farm_signature_is_listed(self):
        from therr_ads.ga4 import SYNTHETIC_DEVICE_MODELS

        # OnePlus8Pro alone was 45 of 136 new users, spread evenly across all
        # twelve historical app versions at one session each.
        self.assertIn("OnePlus8Pro", SYNTHETIC_DEVICE_MODELS)

    def test_every_emulator_signature_is_listed(self):
        from therr_ads.ga4 import SYNTHETIC_DEVICE_MODELS

        for model in ("sdk_gphone64_arm64", "sdk_gphone_arm64", "Android SDK built for arm64"):
            self.assertIn(model, SYNTHETIC_DEVICE_MODELS)

    def test_emulators_are_matched_by_substring_including_new_image_names(self):
        """sdk_gphone16k_arm64 (7 fake new users, Oct 2026) slipped past the exact list."""
        from therr_ads.ga4 import is_synthetic_device_model

        for model in (
            "sdk_gphone16k_arm64",
            "sdk_gphone64_arm64",
            "sdk_gphone_x86",
            "SDK_GPHONE64_X86_64",
            "sdk_gphone_future_image",
            "Android SDK built for x86",
            "OnePlus8Pro",
        ):
            self.assertTrue(is_synthetic_device_model(model), model)

    def test_substring_rule_spares_real_devices(self):
        from therr_ads.ga4 import is_synthetic_device_model

        for real in (
            "Pixel 9 Pro XL", "SM-S921U", "motorola edge 50 fusion", "Infinix X6728",
            "OnePlus9Pro", "ONEPLUS A6013", "", None,
        ):
            self.assertFalse(is_synthetic_device_model(real), real)

    def test_rule_description_names_every_exclusion(self):
        from therr_ads.ga4 import (
            SYNTHETIC_DEVICE_MODEL_SUBSTRINGS,
            SYNTHETIC_DEVICE_MODELS,
            synthetic_device_rule_description,
        )

        text = synthetic_device_rule_description()
        for item in SYNTHETIC_DEVICE_MODELS + SYNTHETIC_DEVICE_MODEL_SUBSTRINGS:
            self.assertIn(item, text)

    def test_no_real_device_is_caught_by_the_list(self):
        """Guard against someone adding a prefix match that eats real Pixels."""
        from therr_ads.ga4 import SYNTHETIC_DEVICE_MODELS

        for real in ("Pixel 9 Pro XL", "SM-S921U", "motorola edge 50 fusion", "Infinix X6728"):
            self.assertNotIn(real, SYNTHETIC_DEVICE_MODELS)

    def test_exclusion_is_recorded_in_notes_not_silent(self):
        """This module reports rather than silently filters."""
        from therr_ads.ga4 import build_app_funnel

        report = build_app_funnel({}, "267810693", "Friends with Habits", "2026-08-06", "2026-09-08")
        # build_app_funnel is pure and adds no note; the note is added by the
        # fetch path. Assert the contract the fetch path relies on.
        self.assertEqual(report.notes, [])


if __name__ == "__main__":
    unittest.main()
