import { useEffect, useRef, useState } from 'react';
import { IPact } from 'therr-react/types';
import {
    claimPactMoments,
    getCheckedInPartnerIds,
    isEveryoneCheckedInToday,
} from '../../utilities/pactMoments';

export interface IPactMoments {
    /** Partners whose check-in should play its arrival animation now. */
    arrivalIds: string[];
    /** Every active member is checked in today (the settled "together" state). */
    isTogether: boolean;
    /** The "together" moment should animate now (first time today on this device). */
    playTogether: boolean;
    /**
     * Everyone is done, but the device has not yet said whether the moment already played today.
     * The badge stays hidden until it has, or it would be standing still before it animates in.
     */
    isTogetherPending: boolean;
    /**
     * The set was completed while this screen was open (most often by the user's own check-in),
     * so the moment waits for the check-in animation to finish instead of playing over it.
     */
    isTogetherJustCompleted: boolean;
}

/**
 * Which partner moments a pact should play on this render (#3423). Claims are made against the
 * device's once-per-day memory (`utilities/pactMoments`), so whichever surface shows a moment
 * first plays it and every later surface shows it settled.
 *
 * Pass `enabled: false` where the pact is not the signed-in user's own (another user's profile):
 * claiming there would spend the moment on the wrong screen.
 */
const usePactMoments = (pact: IPact, currentUserId: string, enabled = true): IPactMoments => {
    const isTogether = enabled && isEveryoneCheckedInToday(pact);
    const checkedInIds = enabled ? getCheckedInPartnerIds(pact, currentUserId) : [];
    // A stable key, so a re-render with the same state does not re-claim.
    const claimKey = `${pact?.id}|${checkedInIds.join(',')}|${isTogether}`;

    const [arrivalIds, setArrivalIds] = useState<string[]>([]);
    const [playTogether, setPlayTogether] = useState(false);
    const [answeredClaimKey, setAnsweredClaimKey] = useState('');
    const wasTogetherRef = useRef<boolean | null>(null);
    const [isTogetherJustCompleted, setIsTogetherJustCompleted] = useState(false);

    useEffect(() => {
        // Seen not-together earlier in this mount, together now: the set completed on screen.
        if (wasTogetherRef.current === false && isTogether) {
            setIsTogetherJustCompleted(true);
        }
        wasTogetherRef.current = isTogether;
    }, [isTogether]);

    useEffect(() => {
        if (!enabled || !currentUserId || (!checkedInIds.length && !isTogether)) {
            return undefined;
        }
        let isMounted = true;
        claimPactMoments(pact, currentUserId).then((claim) => {
            if (!isMounted) {
                return;
            }
            if (claim.newArrivalIds.length) {
                setArrivalIds((previous) => [...previous, ...claim.newArrivalIds]);
            }
            if (claim.playTogether) {
                setPlayTogether(true);
            }
            setAnsweredClaimKey(claimKey);
        });
        return () => {
            isMounted = false;
        };
        // claimKey carries everything the claim depends on.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [claimKey, enabled, currentUserId]);

    return {
        arrivalIds,
        isTogether,
        playTogether: isTogether && playTogether,
        isTogetherPending: isTogether && !!currentUserId && answeredClaimKey !== claimKey,
        isTogetherJustCompleted,
    };
};

export default usePactMoments;

interface IPactMomentsObserverProps {
    pact: IPact;
    currentUserId: string;
    onChange: (moments: IPactMoments) => void;
}

/**
 * `usePactMoments` for a class screen (`PactDetail`): renders nothing and reports the moments up
 * whenever they change, so one claim serves the member rows and the comparison card alike.
 */
export const PactMomentsObserver = ({ pact, currentUserId, onChange }: IPactMomentsObserverProps): null => {
    const moments = usePactMoments(pact, currentUserId);
    const key = [
        moments.arrivalIds.join(','),
        moments.isTogether,
        moments.playTogether,
        moments.isTogetherPending,
        moments.isTogetherJustCompleted,
    ].join('|');
    useEffect(() => {
        onChange(moments);
        // `key` captures every field of `moments`; `onChange` is a stable class method.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    return null;
};
