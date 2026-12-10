import { Easing } from 'react-native-reanimated';

/**
 * Shared timing for the small, everyday motion (a press, a count, a bar filling). The one-off
 * scenes keep their own spec next to them (`Celebrations/ChameleonCatch/motion.ts`); these are
 * the values the rest of the app agrees on, so a check-in and a streak bump feel like one app.
 */

/** Press-in squash: quick, so the control answers the finger before the finger lifts. */
export const PRESS_IN_MS = 80;
export const PRESS_SCALE = 0.96;
/** The release springs back with a small overshoot. */
export const PRESS_SPRING = { damping: 12, stiffness: 320, mass: 0.6 };

/** A count of 1 still gets a visible beat; a large jump is capped so it never drags. */
const COUNT_MIN_MS = 320;
const COUNT_PER_STEP_MS = 40;
const COUNT_MAX_MS = 900;
export const getCountUpDuration = (delta: number): number => Math.min(
    COUNT_MAX_MS,
    COUNT_MIN_MS + Math.max(0, Math.abs(delta) - 1) * COUNT_PER_STEP_MS,
);

export const PROGRESS_MS = 450;
/** Crossing a milestone fills the bar to the end, holds, then refills toward the next one. */
export const PROGRESS_FULL_HOLD_MS = 180;

/** A number that just changed pops, then settles. */
export const POP_SCALE = 1.14;
export const POP_IN_MS = 110;
export const POP_SPRING = { damping: 9, stiffness: 260, mass: 0.7 };

/** A list row travelling to its new place when the list re-orders. */
export const ROW_MOVE_MS = 320;

/** Colour and opacity changes: the part of a transition kept even with reduced motion. */
export const FADE_MS = 200;

export const ease = {
    outQuad: Easing.out(Easing.quad),
    outCubic: Easing.out(Easing.cubic),
    inOutCubic: Easing.inOut(Easing.cubic),
    /** An elastic overshoot of about 10% (the CSS "ease-out-back" curve). */
    outBack: Easing.bezier(0.34, 1.56, 0.64, 1),
};
