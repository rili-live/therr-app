import logSpan from 'therr-js-utilities/log-or-update-span';

// Longer than a recipient lookup that times out on another pod (5 seconds) plus the save after it
const MAX_TURN_MS = 10 * 1000;

export interface ITurn {
    /** Resolves when every turn taken earlier has ended. Never rejects. */
    hasStarted: Promise<void>;
    end: () => void;
}

/**
 * Hands out turns that start one after another, in the order they were taken.
 *
 * Call it when the work arrives, before anything is awaited: that is the moment that decides the order.
 * A turn that is not ended is ended for it after `maxTurnMs`, so work that hangs delays the rest but
 * can't stop it. The late work is not cancelled.
 */
const createTurnTaker = (maxTurnMs = MAX_TURN_MS) => {
    let lastTurnEnded = Promise.resolve();

    return (): ITurn => {
        const hasStarted = lastTurnEnded;
        let timer: NodeJS.Timeout | undefined;
        let resolveEnded: () => void;
        lastTurnEnded = new Promise<void>((resolve) => {
            resolveEnded = resolve;
        });
        let hasEnded = false;
        const end = () => {
            hasEnded = true;
            clearTimeout(timer);
            // A turn can end before it starts (a refused message). The next one still waits for those before it.
            hasStarted.then(resolveEnded);
        };
        hasStarted.then(() => {
            if (!hasEnded) {
                timer = setTimeout(() => {
                    logSpan({
                        level: 'warn',
                        messageOrigin: 'SOCKET_IO_LOGS',
                        messages: 'A chat message took too long; going on with the next one',
                        traceArgs: { source: 'createTurnTaker', maxTurnMs },
                    });
                    end();
                }, maxTurnMs);
            }
        });

        return { hasStarted, end };
    };
};

export default createTurnTaker;
