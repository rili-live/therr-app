import { createBackgroundLocationAuth, MIN_REFRESH_INTERVAL_MS } from '../../main/utilities/backgroundLocationAuth';

describe('backgroundLocationAuth', () => {
    let applyToken: jest.Mock;
    let refreshSession: jest.Mock;
    let auth: ReturnType<typeof createBackgroundLocationAuth>;

    beforeEach(() => {
        jest.useFakeTimers();
        applyToken = jest.fn().mockResolvedValue(undefined);
        refreshSession = jest.fn().mockResolvedValue(undefined);
        auth = createBackgroundLocationAuth({ applyToken, refreshSession });
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('gives the tracker a token that was refreshed after it started', () => {
        auth.onTrackerReady('old', 'old');
        expect(applyToken).not.toHaveBeenCalled();

        auth.onTokenChange('new');
        auth.onTokenChange('new');
        expect(applyToken).toHaveBeenCalledTimes(1);
    });

    it('catches up when the token changed while the tracker was starting', () => {
        auth.onTokenChange('new');
        expect(applyToken).not.toHaveBeenCalled();

        auth.onTrackerReady('old', 'new');
        expect(applyToken).toHaveBeenCalledTimes(1);
    });

    it('refreshes the session when an upload is refused, once per interval', () => {
        auth.onTrackerReady('old', 'old');
        auth.onUploadStatus(401);
        auth.onUploadStatus(401);
        expect(refreshSession).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(MIN_REFRESH_INTERVAL_MS);
        auth.onUploadStatus(401);
        expect(refreshSession).toHaveBeenCalledTimes(2);
    });

    it('does not refresh for a late refusal of the old token', () => {
        auth.onTrackerReady('old', 'old');
        auth.onTokenChange('new');
        auth.onUploadStatus(401);
        expect(refreshSession).not.toHaveBeenCalled();
    });

    it('does not refresh for uploads that worked or failed for another reason', () => {
        auth.onTrackerReady('old', 'old');
        [200, 0, 403, 500].forEach((status) => auth.onUploadStatus(status));
        expect(refreshSession).not.toHaveBeenCalled();
    });

    it('leaves a stopped tracker alone', () => {
        auth.onTrackerReady('old', 'old');
        auth.onTrackerStopped();
        auth.onTokenChange('new');
        expect(applyToken).not.toHaveBeenCalled();
    });
});
