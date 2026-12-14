import 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect } from '@jest/globals';

import HabitCard, { formatSubtitleNames } from '../../main/components/Habits/HabitCard';
import { buildStyles as buildHabitsStyles } from '../../main/styles/habits';

const themeHabits = buildHabitsStyles('light') as any;

const translate = (key: string, params?: any) => (
    params ? `${key}(${Object.values(params).join(',')})` : key
);

const buildGoal = (overrides: any = {}) => ({
    id: 'goal-1',
    name: 'Workout',
    frequencyType: 'daily',
    frequencyCount: 1,
    ...overrides,
}) as any;

const renderCard = (props: any = {}) => {
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(
            <HabitCard
                habitGoal={buildGoal()}
                themeHabits={themeHabits}
                translate={translate}
                {...props}
            />,
        );
    });

    // @ts-ignore - assigned synchronously inside act
    return component as renderer.ReactTestRenderer;
};

// Walks the rendered JSON rather than `findAllByType(Text)` — app code resolves
// `react-native` through the local resolver proxy, so a `Text` imported here is a
// different module instance and never matches. Same reason as StreakWidget.test.tsx.
const getTextLines = (component: renderer.ReactTestRenderer): string[] => {
    const lines: string[] = [];

    const walk = (node: any) => {
        if (!node || typeof node === 'string') {
            return;
        }
        if (Array.isArray(node)) {
            node.forEach(walk);
            return;
        }
        const children = node.children || [];
        if (node.type === 'Text') {
            const line = children.filter((child: any) => typeof child === 'string').join('');
            if (line.trim()) {
                lines.push(line);
            }
        }
        children.forEach(walk);
    };

    walk(component.toJSON());

    return lines;
};

describe('HabitCard — cadence label', () => {
    /**
     * The two cases the label used to get wrong. It required `frequencyType === 'weekly'`
     * before honouring a weekday schedule, so a goal the server scheduled on Mon/Wed/Fri
     * rendered as either "3x per custom" or "Every day" depending on its `frequencyType` —
     * with nothing on screen to suggest the label and the schedule disagreed.
     */
    it('lets a weekday schedule win over frequencyType, in both directions', () => {
        const asCustom = getTextLines(renderCard({
            habitGoal: buildGoal({ frequencyType: 'custom', targetDaysOfWeek: [1, 3, 5] }),
        }));
        expect(asCustom).toContain(
            'pages.habits.daysOfWeekShort.mon, pages.habits.daysOfWeekShort.wed, pages.habits.daysOfWeekShort.fri',
        );

        const asDaily = getTextLines(renderCard({
            habitGoal: buildGoal({ frequencyType: 'daily', targetDaysOfWeek: [1, 3, 5] }),
        }));
        expect(asDaily).toContain(
            'pages.habits.daysOfWeekShort.mon, pages.habits.daysOfWeekShort.wed, pages.habits.daysOfWeekShort.fri',
        );
        expect(asDaily).not.toContain('pages.habits.frequency.daily');
    });

    it('reads a bare count as N per week, whatever the frequencyType spells it', () => {
        expect(getTextLines(renderCard({
            habitGoal: buildGoal({ frequencyType: 'custom', frequencyCount: 4 }),
        }))).toContain('pages.habits.frequency.weekly(4)');
    });

    it('keeps the daily label for a daily habit', () => {
        expect(getTextLines(renderCard())).toContain('pages.habits.frequency.daily');
    });
});

describe('HabitCard — week progress chip', () => {
    const weeklyGoal = buildGoal({ frequencyType: 'weekly', frequencyCount: 4 });

    it('renders the tally when the server sent one', () => {
        expect(getTextLines(renderCard({
            habitGoal: weeklyGoal,
            weekProgress: {
                done: 2, target: 4, daysLeft: 3, isRequiredToday: false, isMet: false,
            },
        }))).toContain('pages.habits.cadence.weekProgress(2,4)');
    });

    it('switches to the met copy once the week is discharged', () => {
        expect(getTextLines(renderCard({
            habitGoal: weeklyGoal,
            weekProgress: {
                done: 4, target: 4, daysLeft: 3, isRequiredToday: false, isMet: true,
            },
        }))).toContain('pages.habits.cadence.weekProgressMet(4,4)');
    });

    it('renders nothing at all when weekProgress is absent', () => {
        // Absent means *unknown* — the server could not resolve the user's week, or it
        // predates the field entirely. "0 of 4" shown to someone who trained four times is
        // worse than showing nothing, so there must be no chip rather than an empty one.
        const lines = getTextLines(renderCard({ habitGoal: weeklyGoal }));
        expect(lines.some((line) => line.startsWith('pages.habits.cadence.weekProgress'))).toBe(false);
    });

    it('stays quiet for a daily habit, whose progress is the streak', () => {
        expect(getTextLines(renderCard({
            weekProgress: {
                done: 3, target: 7, daysLeft: 4, isRequiredToday: true, isMet: false,
            },
        })).some((line) => line.startsWith('pages.habits.cadence.weekProgress'))).toBe(false);
    });
});

/**
 * #2961. The server's `done` excludes today by design, so without folding today in the chip sat
 * one check-in behind exactly when the user looked at it — "3 of 4" right after the check-in
 * that finished the week.
 */
describe('HabitCard — week progress chip counts today once checked in', () => {
    const weeklyGoal = buildGoal({ frequencyType: 'weekly', frequencyCount: 4 });
    const threeOfFour = {
        done: 3, target: 4, daysLeft: 3, isRequiredToday: false, isMet: false,
    };

    it('reads "week complete" the moment today\'s check-in lands, with no refetch', () => {
        const lines = getTextLines(renderCard({
            habitGoal: weeklyGoal,
            weekProgress: threeOfFour,
            todayCheckin: { id: 'c1', status: 'completed' },
        }));
        expect(lines).toContain('pages.habits.cadence.weekProgressMet(4,4)');
    });

    it('drops back by one when today is not (or no longer) checked in', () => {
        expect(getTextLines(renderCard({
            habitGoal: weeklyGoal,
            weekProgress: threeOfFour,
        }))).toContain('pages.habits.cadence.weekProgress(3,4)');
        expect(getTextLines(renderCard({
            habitGoal: weeklyGoal,
            weekProgress: threeOfFour,
            todayCheckin: { id: 'c1', status: 'skipped' },
        }))).toContain('pages.habits.cadence.weekProgress(3,4)');
    });

    it('still renders no chip for a daily habit or an absent weekProgress', () => {
        const todayCheckin = { id: 'c1', status: 'completed' };
        expect(getTextLines(renderCard({
            todayCheckin,
            weekProgress: {
                done: 3, target: 7, daysLeft: 4, isRequiredToday: true, isMet: false,
            },
        })).some((line) => line.startsWith('pages.habits.cadence.weekProgress'))).toBe(false);
        expect(getTextLines(renderCard({ habitGoal: weeklyGoal, todayCheckin }))
            .some((line) => line.startsWith('pages.habits.cadence.weekProgress'))).toBe(false);
    });
});

/**
 * A habit whose pact is still waiting on a partner (#3010). The server always took a check-in on
 * it and the detail screen always offered one; the card hid it, so a creator could not tell
 * whether day 1 counted and their first check-in waited on someone else installing the app.
 */
describe('HabitCard — a partner has not accepted yet', () => {
    it('still offers the check-in, and says day 1 counts', () => {
        const lines = getTextLines(renderCard({
            isAwaitingPartner: true,
            awaitingPartnerNames: ['Sam'],
            onCheckin: () => undefined,
        }));

        expect(lines).toContain('pages.habits.checkin');
        expect(lines).toContain('pages.habits.awaitingAnyPartnerAcceptance');
    });

    it('names who it is waiting on in the subtitle, not a line of its own (#3462)', () => {
        const lines = getTextLines(renderCard({
            isAwaitingPartner: true,
            awaitingPartnerNames: ['Chris'],
            onCheckin: () => undefined,
        }));

        expect(lines).toContain('pages.habits.cardSubtitle.invited(pages.habits.frequency.daily,Chris)');
    });

    it('drops the day-1 reassurance once today is checked in', () => {
        const lines = getTextLines(renderCard({
            isAwaitingPartner: true,
            awaitingPartnerNames: ['Chris'],
            todayCheckin: { status: 'completed' },
            onCheckin: () => undefined,
        }));

        expect(lines).not.toContain('pages.habits.awaitingAnyPartnerAcceptance');
    });
});

describe('HabitCard — subtitle names who the habit is shared with (#3462)', () => {
    it('reads "<cadence> · with <names>" for a live pact', () => {
        const lines = getTextLines(renderCard({ partnerNames: ['Sam'] }));

        expect(lines).toContain('pages.habits.cardSubtitle.withPartners(pages.habits.frequency.daily,Sam)');
        expect(lines.some((line) => line.startsWith('pages.habits.pactWithPartners'))).toBe(false);
    });

    it('says an invite is out when the invitee is unnamed', () => {
        expect(getTextLines(renderCard({ isAwaitingPartner: true, awaitingPartnerNames: [] })))
            .toContain('pages.habits.cardSubtitle.invitePending(pages.habits.frequency.daily)');
    });

    it('is only the cadence for a solo habit', () => {
        expect(getTextLines(renderCard())).toContain('pages.habits.frequency.daily');
    });

    it('collapses more than two names to "+N"', () => {
        expect(formatSubtitleNames(['Sam'])).toBe('Sam');
        expect(formatSubtitleNames(['Sam', 'Chris'])).toBe('Sam, Chris');
        expect(formatSubtitleNames(['Sam', 'Chris', 'Ana', 'Lu'])).toBe('Sam, Chris +2');
    });
});

/**
 * The solo-grace countdown (#3267). The Dashboard decides whether a card gets a number
 * (`getSoloGraceCountdownDays`, tested in utilities/soloGrace.test.ts: absent for entitled users
 * and pact-backed habits); the card renders exactly what it is given.
 */
describe('HabitCard — solo grace countdown', () => {
    it('renders the countdown at two days, tomorrow and today', () => {
        expect(getTextLines(renderCard({ soloGraceDaysLeft: 2 })))
            .toContain('pages.habits.soloGraceCountdown.card(2)');
        expect(getTextLines(renderCard({ soloGraceDaysLeft: 1 })))
            .toContain('pages.habits.soloGraceCountdown.cardTomorrow(1)');
        expect(getTextLines(renderCard({ soloGraceDaysLeft: 0 })))
            .toContain('pages.habits.soloGraceCountdown.cardToday(0)');
    });

    it('renders nothing when the card is given no countdown', () => {
        [undefined, null].forEach((soloGraceDaysLeft) => {
            const lines = getTextLines(renderCard({ soloGraceDaysLeft }));
            expect(lines.some((line) => line.includes('soloGraceCountdown'))).toBe(false);
        });
    });
});

// #3172: the at-risk line said "{count}-day streak" on weekly habits, whose streak counts check-ins.
describe('HabitCard — at-risk line unit', () => {
    const streak = (currentStreak: number) => ({ currentStreak, longestStreak: currentStreak, graceDaysRemaining: 1 });

    it('counts check-ins on a weekly quota habit', () => {
        const lines = getTextLines(renderCard({
            habitGoal: buildGoal({ frequencyType: 'weekly', frequencyCount: 5 }),
            streak: streak(3),
            risk: 'streakAtRisk',
        }));
        expect(lines).toContain('pages.habits.risk.streakAtRiskCheckins(3)');
        expect(lines).not.toContain('pages.habits.risk.streakAtRisk(3)');
    });

    it('counts check-ins on a fixed-weekday habit, singular at one', () => {
        expect(getTextLines(renderCard({
            habitGoal: buildGoal({ frequencyType: 'custom', targetDaysOfWeek: [1, 3, 5] }),
            streak: streak(1),
            risk: 'streakAtRisk',
        }))).toContain('pages.habits.risk.streakAtRiskCheckin(1)');
    });

    it('still reads in days on a daily habit', () => {
        expect(getTextLines(renderCard({
            streak: streak(4),
            risk: 'streakAtRisk',
        }))).toContain('pages.habits.risk.streakAtRisk(4)');
    });
});

describe('HabitCard — a broken streak (#3285)', () => {
    const streak = {
        id: 's-1', userId: 'u', habitGoalId: 'goal-1', currentStreak: 12, longestStreak: 12,
        gracePeriodDays: 1, graceDaysUsed: 0, isActive: true, createdAt: '', updatedAt: '',
    };

    it('shows a live streak and its risk line (control)', () => {
        const lines = getTextLines(renderCard({ streak, showStreak: true, risk: 'critical' })).join('\n');
        expect(lines).toContain('12');
    });

    it('hides a streak the server marks broken, and never warns it is at risk', () => {
        const lines = getTextLines(renderCard({
            streak: { ...streak, isBroken: true },
            showStreak: true,
            risk: 'critical',
        })).join('\n');
        expect(lines).not.toContain('12');
        expect(lines).not.toContain('pages.habits.risk.');
    });
});
