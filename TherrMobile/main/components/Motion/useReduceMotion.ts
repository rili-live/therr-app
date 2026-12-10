import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Whether the user has asked the OS for less motion (Android "Remove animations", iOS "Reduce
 * Motion"), kept current if they change it while the screen is open.
 *
 * Reanimated already honours the setting for any animation left at its default
 * `ReduceMotion.System`: the animation jumps to its end value. This hook is for the screens that
 * must *choose* a different presentation (a cross-fade in place of a strike, a static sprite in
 * place of an idle loop), which an animation config cannot express.
 *
 * Starts as `false`, the default experience, and corrects itself when the query answers. An
 * unavailable accessibility bridge is treated the same way: no answer is not a request for less
 * motion.
 */
const useReduceMotion = (): boolean => {
    const [isReduceMotion, setIsReduceMotion] = useState(false);

    useEffect(() => {
        let isMounted = true;
        AccessibilityInfo.isReduceMotionEnabled()
            .then((enabled) => {
                if (isMounted) {
                    setIsReduceMotion(!!enabled);
                }
            })
            .catch(() => { /* Treat an unanswered query as motion allowed. */ });
        const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
            if (isMounted) {
                setIsReduceMotion(!!enabled);
            }
        });
        return () => {
            isMounted = false;
            subscription?.remove?.();
        };
    }, []);

    return isReduceMotion;
};

export default useReduceMotion;
