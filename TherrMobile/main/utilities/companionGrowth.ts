import { isAchievementClassEnabledForBrand } from 'therr-js-utilities/config';

/**
 * Habit companion — a pixel-art chameleon that grows as the account does.
 *
 * Growth is derived, never stored: the stage is a pure function of two things the client
 * already holds, the user's completed achievements (`user.achievements`) and how long the
 * user has been in THIS app — "days together" (see getCompanionStartedAt). Nothing new is persisted or sent to the backend, so the
 * stage ladder below can be re-tuned freely and every user is re-evaluated on next render.
 *
 * Each stage past the first requires BOTH a number of completed achievements AND a minimum
 * account age. Achievements make growth reflect effort; the age floor makes it reflect
 * staying power, so a burst of first-week achievements cannot rush the chameleon to its
 * final form. Hatching is the exception — it has no age floor, so the egg hatches on the
 * user's very first win.
 *
 * To add stages later: append to COMPANION_STAGES (keep both thresholds non-decreasing),
 * add a sprite for the new id in components/HabitCompanion/sprites.ts, and add its
 * name/caption to the three locale dictionaries under `components.habitCompanion.stages`.
 *
 * Append — never insert or reorder. The stage-up celebration (utilities/companionCelebration.ts)
 * remembers the last stage each device showed by its INDEX in this list, so inserting a stage
 * mid-ladder would shift every stored index and replay or skip celebrations.
 *
 * Stages 6-10 (trailblazer → legend) are the long game past Change Champion: +5 achievements
 * and roughly two more months per stage, ending at a year together. A Friends with Habits
 * account can earn ~90 achievements in all, many of them far-off tiers (365-day streaks,
 * thousands of reactions), so 50 is a committed year rather than an unreachable one.
 */

export type CompanionStageId = 'egg' | 'hatchling' | 'juvenile' | 'adult' | 'champion'
    | 'trailblazer' | 'winged' | 'soaring' | 'dragonkin' | 'legend';

export interface ICompanionStage {
    id: CompanionStageId;
    minAchievements: number;
    minAccountAgeDays: number;
}

export const COMPANION_STAGES: ReadonlyArray<ICompanionStage> = [
    { id: 'egg', minAchievements: 0, minAccountAgeDays: 0 },
    { id: 'hatchling', minAchievements: 1, minAccountAgeDays: 0 },
    { id: 'juvenile', minAchievements: 4, minAccountAgeDays: 7 },
    { id: 'adult', minAchievements: 12, minAccountAgeDays: 30 },
    { id: 'champion', minAchievements: 25, minAccountAgeDays: 90 },
    { id: 'trailblazer', minAchievements: 30, minAccountAgeDays: 120 },
    { id: 'winged', minAchievements: 35, minAccountAgeDays: 180 },
    { id: 'soaring', minAchievements: 40, minAccountAgeDays: 240 },
    { id: 'dragonkin', minAchievements: 45, minAccountAgeDays: 300 },
    { id: 'legend', minAchievements: 50, minAccountAgeDays: 365 },
];

const MS_PER_DAY = 1000 * 60 * 60 * 24;

/** One entry of `user.details.brandVariations`, as the users-service writes it on login. */
export interface ICompanionBrandMembership {
    brand?: string;
    firstSeenAt?: string | null;
}

/**
 * Epoch ms, or NaN. The users-service has stored `firstSeenAt` as Postgres text
 * ("2026-12-01 18:32:09.123456+00"), which Node parses but Hermes does not: a space for the "T"
 * is fine there, an hours-only offset is not. Such dates are rewritten as ISO 8601 first.
 */
const toMs = (value: string | number | Date | undefined | null): number => {
    if (!value) return NaN;
    if (typeof value !== 'string') return new Date(value).getTime();
    const iso = value.replace(
        /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)([+-]\d{2})(:?\d{2})?$/,
        (_match, date, time, hours, minutes) => `${date}T${time}${hours}:${(minutes || '00').replace(':', '')}`,
    );
    return new Date(iso).getTime();
};

/**
 * When the buddy's clock starts: the day the user first used THIS app, not the day their
 * Therr account was made. One account spans every app in the family, so a Therr account
 * from years back that joins Friends with Habits today would otherwise show thousands of
 * "days together" and skip the age floor on every stage.
 *
 * The app's first-seen date lives in `user.details.brandVariations` (written by the
 * users-service on signup and login). It falls back to the account's creation date when
 * that entry is missing or unparseable — an older persisted session, or the first login
 * response, which is read before the login records the app — and it is never earlier
 * than the account's creation date.
 */
export const getCompanionStartedAt = (
    accountCreatedAt: string | number | Date | undefined | null,
    brandMemberships: ReadonlyArray<ICompanionBrandMembership | null | undefined> | undefined | null,
    brandVariation: string,
): string | number | Date | undefined | null => {
    const membership = Array.isArray(brandMemberships)
        ? brandMemberships.find((entry) => entry?.brand === brandVariation)
        : undefined;
    const firstSeenMs = toMs(membership?.firstSeenAt);
    if (!Number.isFinite(firstSeenMs)) return accountCreatedAt;
    const createdMs = toMs(accountCreatedAt);
    return Number.isFinite(createdMs) ? Math.max(firstSeenMs, createdMs) : firstSeenMs;
};

/** True when the app's own first-seen date is known, so "days together" is not a fallback. */
export const hasCompanionStartDate = (
    brandMemberships: ReadonlyArray<ICompanionBrandMembership | null | undefined> | undefined | null,
    brandVariation: string,
): boolean => Array.isArray(brandMemberships)
    && brandMemberships.some((entry) => entry?.brand === brandVariation && Number.isFinite(toMs(entry?.firstSeenAt)));

export interface ICompanionRequirementProgress {
    current: number;
    required: number;
    isMet: boolean;
}

export interface ICompanionGrowth {
    stage: ICompanionStage;
    stageIndex: number;
    stageCount: number;
    completedAchievements: number;
    // Days since the user started THIS app ("days together"), not the account's age.
    accountAgeDays: number;
    nextStage: ICompanionStage | null;
    // Absent at the final stage.
    nextAchievements?: ICompanionRequirementProgress;
    nextAccountAge?: ICompanionRequirementProgress;
    // 0..1 progress from the current stage toward the next; 1 at the final stage. The slower
    // of the two requirements decides it, so the bar never claims more than is actually done.
    progressToNext: number;
}

/**
 * Whole days since the account was created. An unknown or unparseable date counts as a
 * brand-new account (0) rather than throwing — the card must render for a user whose
 * `details` have not loaded yet.
 */
export const getAccountAgeDays = (createdAt: string | number | Date | undefined | null, now: number = Date.now()): number => {
    if (!createdAt) return 0;
    const createdMs = new Date(createdAt).getTime();
    if (!Number.isFinite(createdMs)) return 0;
    return Math.max(0, Math.floor((now - createdMs) / MS_PER_DAY));
};

/**
 * Counts completed achievements in classes this brand can earn. The list the backend
 * returns is already brand-scoped; the class check is a second guard so a cached row from
 * another brand (the `user` slice is persisted) can never feed the companion.
 */
export const countCompletedAchievements = (
    achievements: { [key: string]: any } | undefined | null,
    brandVariation: string,
): number => Object.values(achievements || {})
    .filter((ach: any) => !!ach?.completedAt
        && !!ach?.achievementClass
        && isAchievementClassEnabledForBrand(ach.achievementClass, brandVariation))
    .length;

const ratioBetween = (value: number, from: number, to: number): number => {
    if (to <= from) return 1;
    return Math.max(0, Math.min(1, (value - from) / (to - from)));
};

export const getCompanionGrowth = ({
    achievements,
    accountCreatedAt,
    brandMemberships,
    brandVariation,
    now = Date.now(),
}: {
    achievements: { [key: string]: any } | undefined | null;
    accountCreatedAt: string | number | Date | undefined | null;
    // `user.details.brandVariations`. Pass it everywhere: without it the clock falls back
    // to the account's age, which for an account older than this app is far too high.
    brandMemberships?: ReadonlyArray<ICompanionBrandMembership | null | undefined> | null;
    brandVariation: string;
    now?: number;
}): ICompanionGrowth => {
    const completedAchievements = countCompletedAchievements(achievements, brandVariation);
    const accountAgeDays = getAccountAgeDays(getCompanionStartedAt(accountCreatedAt, brandMemberships, brandVariation), now);

    // Stages are climbed in order, so a user who somehow meets a later stage's bar but not
    // an earlier one's stays at the earlier one. Thresholds are non-decreasing, so in
    // practice this is the same as "highest stage met".
    let stageIndex = 0;
    for (let i = 1; i < COMPANION_STAGES.length; i += 1) {
        const candidate = COMPANION_STAGES[i];
        if (completedAchievements >= candidate.minAchievements && accountAgeDays >= candidate.minAccountAgeDays) {
            stageIndex = i;
        } else {
            break;
        }
    }

    const stage = COMPANION_STAGES[stageIndex];
    const nextStage = COMPANION_STAGES[stageIndex + 1] || null;

    if (!nextStage) {
        return {
            stage,
            stageIndex,
            stageCount: COMPANION_STAGES.length,
            completedAchievements,
            accountAgeDays,
            nextStage: null,
            progressToNext: 1,
        };
    }

    const nextAchievements = {
        current: completedAchievements,
        required: nextStage.minAchievements,
        isMet: completedAchievements >= nextStage.minAchievements,
    };
    const nextAccountAge = {
        current: accountAgeDays,
        required: nextStage.minAccountAgeDays,
        isMet: accountAgeDays >= nextStage.minAccountAgeDays,
    };

    return {
        stage,
        stageIndex,
        stageCount: COMPANION_STAGES.length,
        completedAchievements,
        accountAgeDays,
        nextStage,
        nextAchievements,
        nextAccountAge,
        progressToNext: Math.min(
            ratioBetween(completedAchievements, stage.minAchievements, nextStage.minAchievements),
            ratioBetween(accountAgeDays, stage.minAccountAgeDays, nextStage.minAccountAgeDays),
        ),
    };
};
