import React from 'react';

/**
 * Starts a screen over when the route param naming what it shows changes.
 *
 * `navigation.navigate` to the screen already on top only swaps its `route.params`; React Navigation
 * keeps the mounted component. A screen that loads on mount then goes on showing the previous pact,
 * habit or chat under the new id, and its buttons act on the new one (#3745). Tapping a push while
 * the same kind of screen is open is the usual way there; the screen's own `setParams` is the other.
 *
 * Keying the screen by the param gives the new subject a fresh mount: one load, no leftover drafts
 * or open confirm dialogs, and a late answer for the old subject sets no state here. Navigation is
 * not covered: both mounts share one route, so check for unmount before `goBack` or `setParams`.
 * Changes to any other param do not remount.
 */
const remountOnParamChange = (Screen: React.ComponentType<any>, paramName: string): React.FC<any> => {
    const KeyedScreen: React.FC<any> = (props) => (
        <Screen key={`${props.route?.params?.[paramName] ?? ''}`} {...props} />
    );
    KeyedScreen.displayName = `remountOnParamChange(${Screen.displayName || Screen.name || 'Screen'})`;
    return KeyedScreen;
};

export default remountOnParamChange;
