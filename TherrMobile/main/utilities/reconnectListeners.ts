/**
 * Listeners for "the connection came back" — what the offline check-in queue drains on (#3282).
 *
 * Kept apart from networkService, which imports NetInfo's native module at load time: a screen
 * that only wants to hear about reconnects must not pull that in (it fails every Jest suite that
 * imports the screen). networkService calls `notifyReconnect`; screens call `onReconnect`.
 */
const listeners = new Set<() => void>();

/** Returns an unsubscribe for the component's cleanup. */
export const onReconnect = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

export const notifyReconnect = (): void => {
    listeners.forEach((listener) => {
        try {
            listener();
        } catch {
            // One listener's failure must not stop the others.
        }
    });
};
