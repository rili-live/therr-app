import React from 'react';

const getSubjectKey = (params: any, paramPath: string): string => {
    const subject = paramPath.split('.').reduce((value, name) => value?.[name], params);
    return `${subject ?? ''}`;
};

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
 *
 * `paramPath` may be dotted, for a subject handed over inside an object ('connectionDetails.id').
 * Name the id and not the object: a new object with the same id must not start the screen over.
 */
const remountOnParamChange = (Screen: React.ComponentType<any>, paramPath: string): React.FC<any> => {
    const KeyedScreen: React.FC<any> = (props) => (
        <Screen key={getSubjectKey(props.route?.params, paramPath)} {...props} />
    );
    KeyedScreen.displayName = `remountOnParamChange(${Screen.displayName || Screen.name || 'Screen'})`;
    return KeyedScreen;
};

export default remountOnParamChange;
