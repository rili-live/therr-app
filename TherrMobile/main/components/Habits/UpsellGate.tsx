import React, { useCallback, useEffect, useState } from 'react';
import { logAppEvent } from '../../utilities/analyticsEvents';
import {
    UpsellMoment,
    recordUpsellDismissal,
    requestUpsellSlot,
} from '../../utilities/upsellPolicy';

interface IUpsellGateProps {
    moment: UpsellMoment;
    /** `capacity` only: at the limit rather than near it. */
    isAtWall?: boolean;
    /** False while the surface has nothing to offer — no slot is claimed then. */
    isEligible: boolean;
    /** Render prop: receives a dismiss handler for the surface's close control. */
    children: (onDismiss: () => void) => React.ReactNode;
}

/**
 * Renders an upsell only when `utilities/upsellPolicy.ts` allows it (#3276), and
 * records a dismissal toward the "3 dismissals → 30 quiet days" rule. Renders
 * nothing while the decision is pending, so an ask never flashes and vanishes.
 */
const UpsellGate: React.FC<IUpsellGateProps> = ({
    moment, isAtWall, isEligible, children,
}) => {
    const [isAllowed, setIsAllowed] = useState(false);
    const [isDismissed, setIsDismissed] = useState(false);

    useEffect(() => {
        let isMounted = true;
        if (!isEligible) {
            setIsAllowed(false);
            return () => { isMounted = false; };
        }
        requestUpsellSlot(moment, { isAtWall })
            .then((allowed) => { if (isMounted) { setIsAllowed(allowed); } })
            .catch(() => { if (isMounted) { setIsAllowed(false); } });
        return () => { isMounted = false; };
    }, [moment, isAtWall, isEligible]);

    const onDismiss = useCallback(() => {
        setIsDismissed(true);
        logAppEvent('habits_upgrade_nudge_dismiss', { source: moment });
        recordUpsellDismissal(moment).catch(() => null);
    }, [moment]);

    if (!isEligible || !isAllowed || isDismissed) {
        return null;
    }

    return <>{children(onDismiss)}</>;
};

export default UpsellGate;
