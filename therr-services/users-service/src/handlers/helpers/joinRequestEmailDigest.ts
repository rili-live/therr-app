/**
 * The join-request email: one pass inside the daily habits digest.
 *
 * Asking to join an open pact (handlers/pactJoinRequests.ts) tells the creator in-app and by a
 * `pactJoinRequested` push, and that is all. A push to someone who has turned notifications off,
 * or who has stopped opening the app, reports success and is never seen — and the requester, who
 * is waiting on that answer, gives up. A stranger asking to do a habit with you is a strong reason
 * to come back, and it was being spent on a channel we cannot tell is dead.
 *
 * So this emails the creator about requests still unanswered a day later. The delay is the
 * signal: we cannot see whether a push was displayed, but a creator who saw it usually answers
 * within the day, and one who answered is never emailed.
 *
 * Bounded so it stays a fallback rather than another stream of mail:
 *   - only pending requests JOIN_REQUEST_EMAIL_MIN_AGE_HOURS..MAX_AGE_DAYS old, on pacts that can
 *     still take the requester;
 *   - once per request ever (the `emailReminderSentAt` claim), and one email per creator per run
 *     however many requests it covers;
 *   - only creators with a usable email who have not turned off `settingsEmailReminders`.
 *
 * The same email also warns a creator who has gone quiet that their open pact may pass to someone else
 * (openPactHandoff.ts), while they can still stop it (#3872). By email because a push has stopped
 * reaching them. The warning joins the email about the request when both are due. When that one went
 * out earlier, the warning goes on its own, once per pact and quiet spell (the `hostWarnedAt` claim).
 */

import { BrandVariations } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import { IPactNearingHandoffRow, IUnansweredJoinRequestRow } from '../../store/PactJoinRequestsStore';
import sendPactJoinRequestEmail from '../../api/email/for-social/sendPactJoinRequestEmail';
import { formatLocalDateForLocale } from '../../utilities/habitPause';
import {
    canStillPassOn, getEarliestHandoffAt, JOINABLE_PACT_STATUSES, OPEN_PACT_HOST_WARNING_QUIET_DAYS,
} from '../../utilities/openPacts';
import { isOpenPactHandoffEnabled } from './openPactHandoff';

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

/** Long enough that the push has had its chance; a creator who saw it usually answers within the day. */
export const JOIN_REQUEST_EMAIL_MIN_AGE_HOURS = 24;

/**
 * A request older than this is not worth an email: the requester has likely moved on. It also
 * bounds the first run after deploy, when every request ever made is still unclaimed.
 */
export const JOIN_REQUEST_EMAIL_MAX_AGE_DAYS = 7;

/** Upper bound per run. Reported via `requestsCapped` rather than silently truncated. */
export const JOIN_REQUEST_EMAIL_MAX_REQUESTS = 500;

/** Upper bound per run, like the one above. The pacts left out are read again by the next run. */
export const HOST_WARNING_MAX_PACTS = 200;

/**
 * Kill switch. Defaults **on**: the volume is bounded at one email per unanswered request. It stays
 * a flag because it is still a send, and this is the lever that stops it without a deploy.
 */
export const areJoinRequestEmailsEnabled = (): boolean => process.env.HABIT_JOIN_REQUEST_EMAILS_ENABLED !== 'false';

export interface IJoinRequestEmailCounters {
    /** Unanswered requests in the window, not yet emailed about. */
    requestsEvaluated: number;
    creatorsEmailed: number;
    /** Requests covered by the emails sent. Higher than `creatorsEmailed` when requests were rolled up. */
    requestsEmailed: number;
    /** The creator has no usable email, or turned email reminders off. Left unclaimed. */
    requestsNoChannel: number;
    /** Claimed by an overlapping run, or answered between the read and the claim. */
    requestsDeduped: number;
    /** Open pacts whose creator was warned that they may pass to someone else. */
    pactsWarned: number;
    /** The pacts to warn about couldn't be read or claimed. The emails about requests still go out. */
    warningErrors: number;
    emailErrors: number;
    requestsCapped: boolean;
}

export const EMPTY_JOIN_REQUEST_EMAIL_COUNTERS: IJoinRequestEmailCounters = {
    requestsEvaluated: 0,
    creatorsEmailed: 0,
    requestsEmailed: 0,
    requestsNoChannel: 0,
    requestsDeduped: 0,
    pactsWarned: 0,
    warningErrors: 0,
    emailErrors: 0,
    requestsCapped: false,
};

export interface IJoinRequestEmailContext {
    /** Pinned by the digest. Selects the email's host context. */
    brandVariation: BrandVariations;
    whiteLabelOrigin: string;
}

type ICreatorRow = IUnansweredJoinRequestRow | IPactNearingHandoffRow;

const canEmail = (row: ICreatorRow) => !!row.creatorEmail
    && !row.creatorIsUnclaimed
    && row.creatorSettingsEmailReminders !== false;

interface ICreatorEmail {
    creator: ICreatorRow;
    requests: IUnansweredJoinRequestRow[];
    pactsNearingHandoff: IPactNearingHandoffRow[];
}

/** One email per creator, keeping each read's order within and across creators. */
const groupByCreator = (requests: IUnansweredJoinRequestRow[], pactsNearingHandoff: IPactNearingHandoffRow[]) => {
    const groups = new Map<string, ICreatorEmail>();
    const groupOf = (creator: ICreatorRow): ICreatorEmail => {
        const group = groups.get(creator.creatorUserId) || { creator, requests: [], pactsNearingHandoff: [] };
        groups.set(creator.creatorUserId, group);
        return group;
    };
    requests.forEach((row) => groupOf(row).requests.push(row));
    pactsNearingHandoff.forEach((row) => groupOf(row).pactsNearingHandoff.push(row));
    return groups;
};

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * MS_PER_DAY);

const logWarningError = (err: any, message: string) => logSpan({
    level: 'error',
    messageOrigin: 'API_SERVER',
    messages: [err?.message, message],
});

export const runJoinRequestEmailPass = async (
    context: IJoinRequestEmailContext,
    now: Date = new Date(),
): Promise<IJoinRequestEmailCounters> => {
    const counters: IJoinRequestEmailCounters = { ...EMPTY_JOIN_REQUEST_EMAIL_COUNTERS };

    if (!areJoinRequestEmailsEnabled()) {
        return counters;
    }

    const rows = await Store.pactJoinRequests.getUnansweredForEmailReminder(
        new Date(now.getTime() - JOIN_REQUEST_EMAIL_MIN_AGE_HOURS * MS_PER_HOUR),
        new Date(now.getTime() - JOIN_REQUEST_EMAIL_MAX_AGE_DAYS * MS_PER_DAY),
        JOINABLE_PACT_STATUSES,
        JOIN_REQUEST_EMAIL_MAX_REQUESTS,
        now,
    );
    counters.requestsEvaluated = rows.length;
    counters.requestsCapped = rows.length >= JOIN_REQUEST_EMAIL_MAX_REQUESTS;

    // Nothing passes on while the handoff is switched off, so there is nothing to warn about.
    const pactsNearingHandoff = !isOpenPactHandoffEnabled() ? [] : await Store.pactJoinRequests.getPactsNearingHandoff(
        new Date(now.getTime() - JOIN_REQUEST_EMAIL_MIN_AGE_HOURS * MS_PER_HOUR),
        daysBefore(now, OPEN_PACT_HOST_WARNING_QUIET_DAYS),
        JOINABLE_PACT_STATUSES,
        HOST_WARNING_MAX_PACTS,
        now,
    ).then((pacts) => pacts.filter((pact) => canStillPassOn(pact, now))).catch((err: any) => {
        counters.warningErrors += 1;
        logWarningError(err, 'Habits digest: failed to read the open pacts that may soon pass on');
        return [];
    });

    // Sequential rather than concurrent: each creator is a claim and a send, and the population is
    // small. It also keeps the claim order deterministic for a reader of the logs.
    // eslint-disable-next-line no-restricted-syntax
    for (const [creatorUserId, group] of groupByCreator(rows, pactsNearingHandoff)) {
        const { creator, requests } = group;
        if (!canEmail(creator)) {
            counters.requestsNoChannel += requests.length;
            // eslint-disable-next-line no-continue
            continue;
        }

        try {
            // Claimed before sending, so a failed send is not retried: one missing email costs less
            // than a creator emailed twice about the same person.
            // eslint-disable-next-line no-await-in-loop
            const claimedIds = new Set(requests.length ? await Store.pactJoinRequests.claimEmailReminders(
                requests.map((request) => request.requestId),
            ) : []);
            const claimed = requests.filter((request) => claimedIds.has(request.requestId));
            counters.requestsDeduped += requests.length - claimed.length;

            // eslint-disable-next-line no-await-in-loop
            const warnedPactIds = new Set(group.pactsNearingHandoff.length ? await Store.pactJoinRequests.claimHostWarnings(
                group.pactsNearingHandoff.map((pact) => pact.pactId),
                creatorUserId,
                daysBefore(now, OPEN_PACT_HOST_WARNING_QUIET_DAYS),
                now,
            ).catch((err: any) => {
                counters.warningErrors += 1;
                logWarningError(err, 'Habits digest: failed to claim a warning to a quiet pact host');
                return [];
            }) : []);
            const warned = group.pactsNearingHandoff.filter((pact) => warnedPactIds.has(pact.pactId));
            if (!claimed.length && !warned.length) {
                // eslint-disable-next-line no-continue
                continue;
            }

            const locale = creator.creatorSettingsLocale || 'en-us';
            const today = now.toISOString().slice(0, 10);
            // eslint-disable-next-line no-await-in-loop
            await sendPactJoinRequestEmail({
                locale,
                toAddresses: [creator.creatorEmail as string],
                agencyDomainName: context.whiteLabelOrigin,
                brandVariation: context.brandVariation,
            }, {
                toName: creator.creatorFirstName || creator.creatorUserName || '',
                requests: claimed.map((request) => ({
                    requesterUserName: request.requesterUserName || '',
                    habitName: request.habitGoalName || '',
                })),
                mayPassOn: warned.map((pact) => ({
                    habitName: pact.habitGoalName || '',
                    date: formatLocalDateForLocale(
                        getEarliestHandoffAt(pact.oldestRequestAt, pact.creatorLastActiveAt, now).toISOString().slice(0, 10),
                        locale,
                        today,
                    ),
                })),
            });
            counters.creatorsEmailed += 1;
            counters.requestsEmailed += claimed.length;
            counters.pactsWarned += warned.length;
        } catch (err: any) {
            counters.emailErrors += 1;
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: [err?.message, 'Habits digest: join request email failed'],
                traceArgs: { 'user.id': creatorUserId, requestCount: requests.length },
            });
        }
    }

    return counters;
};
