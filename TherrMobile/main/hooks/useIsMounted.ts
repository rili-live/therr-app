import { useCallback, useEffect, useRef } from 'react';

/**
 * Tells a late answer whether its screen is still the one on the route.
 *
 * Needed with `remountOnParamChange`: the old and the new screen share one `navigation`, so an
 * answer for the old one must not call `setOptions`, `setParams` or `navigate`. `setState` needs no
 * check, since React ignores it after an unmount.
 */
const useIsMounted = (): (() => boolean) => {
    const isMountedRef = useRef(true);

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    return useCallback(() => isMountedRef.current, []);
};

export default useIsMounted;
