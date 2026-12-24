interface IFocusNavigation {
    addListener: (event: any, callback: () => void) => (() => void) | void;
    isFocused?: () => boolean;
}

/**
 * Runs `onReturn` each time the user comes back to a screen that is already mounted, and not when
 * the screen first opens.
 *
 * React Navigation fires `focus` for a screen's own mount too, right after its mount effects. A
 * screen that loads on mount and again on `focus` therefore sends every request twice on each open.
 *
 * Call it from `componentDidMount` or an effect, next to the load that the mount itself does.
 */
const addScreenReturnListener = (navigation: IFocusNavigation, onReturn: () => void): (() => void) => {
    // Only when mounted in front: a screen mounted under another one gets no focus event now, and
    // its first one is a real return.
    let isAwaitingMountFocus = navigation.isFocused?.() === true;

    const unsubscribeFocus = navigation.addListener('focus', () => {
        if (isAwaitingMountFocus) {
            isAwaitingMountFocus = false;
            return;
        }
        onReturn();
    });
    // A listener added after the mount's focus event never sees it (an effect that re-runs when a
    // tab changes, for example). Leaving the screen settles that, so the next focus counts.
    const unsubscribeBlur = navigation.addListener('blur', () => {
        isAwaitingMountFocus = false;
    });

    return () => {
        unsubscribeFocus?.();
        unsubscribeBlur?.();
    };
};

export default addScreenReturnListener;
