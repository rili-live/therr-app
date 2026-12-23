# Friends with Habits — brand glossary (EN / es-MX / fr-CA)

Added 2026-11-29 for #3280. One vocabulary across the landing page, the Play listing, the app, the
push copy and the challenge guides, so the product reads as native in Mexico and Québec rather than
translated. **Status: draft. Needs a fluent es-MX and Québécois sign-off** (record it at the bottom).

## Positioning line

> For people who keep starting habits and quietly letting them slide, Friends with Habits is the
> habit app you do with a friend. You make a pact, you each check in with a photo or a note, and you
> share one streak, so someone you like sees when you show up. You can start on your own today; it
> gets better the moment your friend joins.

Write toward **"built for two"** (a benefit), never "a partner is required" (no longer true: the first
habit runs solo for a week, `SOLO_GRACE_DAYS`). Keep the motto: *Friends don't let friends give up on
change.*

## Terms

| English | Español (MX) | Français (CA) | Notes |
|---|---|---|---|
| pact | pacto | pacte | |
| check in (verb) | hacer tu registro / registrar | faire ton suivi | Never "hacer check-in". FR: one term, `suivi`, chosen 2026-11-29 to match #3268's draft. |
| check-in (noun) | registro | suivi | |
| streak | racha | série | |
| accountability partner | compañero de pacto | partenaire de pacte | Not "compañero de responsabilidad", "rendición de cuentas" (reads as auditing) or "partenaire de responsabilisation". |
| habit tracker / habit app | app de hábitos | appli d'habitudes | Not "rastreador". |
| pact buddy | compañero de pacto | partenaire de pacte | |
| open pact | pacto abierto | pacte ouvert | |
| challenge | reto | défi | |
| Plus (paid tier) | Plus | Plus | Product name; not translated. |
| Founder Pass | Pase de Fundador | Passe Fondateur | One-time $20 SKU: "Plus for life" / "Plus de por vida" / "Plus à vie". |
| free | gratis | gratuit(e) | Only for things that cost nothing: the free tier and the referral grant. Never for a paid SKU (#3270). |

## Register and style

- **Spanish:** *tú* to the reader; *ustedes* when addressing the two people in a pact ("hagan su
  registro"). Prices as "$20 USD".
- **French:** *tu* everywhere — the app majority and the Play listing already use it. The landing
  page moved from *vous* to *tu* on 2026-11-29 and the challenge guides on 2026-12-22. *Vous* is right only
  where the sentence is about both partners ("vous comptez tous les deux", "votre série commune"). Prices as
  "20 $ US".
- **English push titles:** sentence case ("Keep your streak going"), not Title Case.

## Claims (all locales)

- Every claim is true of the product today. No outcome or health claims ("proven", "science-backed",
  "guaranteed") and no percentage without a source that can be linked.
- No "No subscription" while a subscription (`habits_premium_monthly`) exists in the product.

## Where it has been applied

| Surface | Branch | Status |
|---|---|---|
| Landing `habitsLocales/{es,fr-ca}`, invite page, `habits-llms.txt` | `general` | Applied 2026-11-29 |
| Push copy `push-notifications-service/src/locales` (habits keys) | `general` | Applied 2026-11-29 |
| Challenge guides (`habitsChallengeLocales`) | `general` | Applied 2026-12-22 (partner term 2026-11-29) |
| Web app `habitsAppLocales/{es,fr-ca}` (`/app`) | `general` | Applied 2026-12-22 |
| Challenge page and card `/c/<token>` (`habitsLocales` → `challengePage`) | `general` | Applied 2026-12-23 |
| Account pages `/register`, `/login`, `/verify-account`, `/verify-phone`, `/logout` (`habitsLocales` → `auth`) | `general` | Applied 2026-12-23 |
| App strings, Fastlane listing | `niche/HABITS-general` | Separate PR |

## Sign-off

- es-MX: _pending_ (name, date)
- fr-CA: _pending_ (name, date)
