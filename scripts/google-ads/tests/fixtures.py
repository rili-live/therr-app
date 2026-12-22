"""Hand-built report objects for the analysis tests.

Deliberately NOT mocks of the Google Ads client: the analysis layer is pure and
takes plain report objects, so the tests construct those directly. That keeps
the tests meaningful without the google-ads package installed, which is also
what lets them run in CI.
"""

from decimal import Decimal

from therr_ads.ga4 import Ga4Report, Ga4Row, build_app_funnel
from therr_ads.product import FunnelReport, FunnelRow
from therr_ads.reporting import AdGroupRow, AdsReport, CampaignRow, SearchTermRow

WINDOW = ("2026-08-01", "2026-08-14")


def ads_report(campaigns=None, ad_groups=None, search_terms=None) -> AdsReport:
    return AdsReport(
        start_date=WINDOW[0],
        end_date=WINDOW[1],
        campaigns=campaigns or [],
        ad_groups=ad_groups or [],
        search_terms=search_terms or [],
    )


def app_campaign(cost="200", installs=100, clicks=800, impressions=40000) -> CampaignRow:
    return CampaignRow(
        campaign_id=1,
        campaign_name="FwH-App-US-Installs-2026Q3",
        status="ENABLED",
        sub_type="APP_CAMPAIGN",
        impressions=impressions,
        clicks=clicks,
        cost=Decimal(cost),
        conversions=Decimal(installs),
        installs=Decimal(installs),
    )


def web_campaign(cost="140", conversions=20, clicks=200) -> CampaignRow:
    return CampaignRow(
        campaign_id=2,
        campaign_name="FwH-Web-US-Search-2026Q3",
        status="ENABLED",
        sub_type="SEARCH",
        impressions=4000,
        clicks=clicks,
        cost=Decimal(cost),
        conversions=Decimal(conversions),
    )


def ad_group(name, cost, conversions, clicks=100) -> AdGroupRow:
    return AdGroupRow(
        campaign_name="FwH-Web-US-Search-2026Q3",
        ad_group_id=abs(hash(name)) % 10000,
        ad_group_name=name,
        impressions=clicks * 20,
        clicks=clicks,
        cost=Decimal(str(cost)),
        conversions=Decimal(str(conversions)),
    )


def search_term(term, clicks, cost, conversions=0) -> SearchTermRow:
    return SearchTermRow(
        campaign_name="FwH-Web-US-Search-2026Q3",
        ad_group_name="accountability-partner",
        search_term=term,
        match_type="PHRASE",
        impressions=clicks * 12,
        clicks=clicks,
        cost=Decimal(str(cost)),
        conversions=Decimal(str(conversions)),
    )


def funnel_report(rows=None, notes=None) -> FunnelReport:
    return FunnelReport(
        start_date=WINDOW[0], end_date=WINDOW[1], rows=rows or [], notes=notes or []
    )


def funnel_row(
    campaign="fwh-web-us-search-2026q3",
    signups=100,
    activated=40,
    unlocked=12,
    checked_in=55,
    payers=3,
    revenue="60",
    invites_sent=50,
    invites_accepted=20,
) -> FunnelRow:
    return FunnelRow(
        campaign=campaign,
        source="google",
        medium="cpc",
        signups=signups,
        activated=activated,
        unlocked=unlocked,
        checked_in=checked_in,
        checkins=checked_in * 4,
        payers=payers,
        revenue=Decimal(revenue),
        invites_sent=invites_sent,
        invites_accepted=invites_accepted,
    )


def ga4_report(warnings=None) -> Ga4Report:
    return Ga4Report(
        property_id="549794383",
        start_date=WINDOW[0],
        end_date=WINDOW[1],
        warnings=warnings or [],
    )


def app_funnel(
    installs=182,
    profile_starts=75,
    phone_verified=14,
    invites_sent=2,
    pacts_created=None,
    checkins=None,
    purchases=None,
) -> "object":
    """The in-app funnel, defaulting to the real organic shape.

    The defaults are the actual Friends with Habits numbers for 5 Jun - 2 Sep
    2026, so a test that changes nothing is asserting on the situation the
    campaign is really walking into. `None` means the event does not exist in
    the app yet, which is a different state from zero and the rules treat it so.
    """
    counts = {
        "first_open": (installs, installs),
        "profile_create_start": (profile_starts, profile_starts),
        "phone_verify_code_success": (phone_verified, phone_verified),
        "connection_invites_sent": (invites_sent, invites_sent),
    }
    for name, value in (
        ("habit_pact_create", pacts_created),
        ("habit_checkin_complete", checkins),
        ("habits_founder_unlock_purchase", purchases),
    ):
        if value is not None:
            counts[name] = (value, value)
    return build_app_funnel(
        counts, property_id="267810693", stream_name="Friends with Habits",
        start_date=WINDOW[0], end_date=WINDOW[1],
    )
