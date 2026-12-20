import axios from 'axios';
import { getStoredAttribution } from 'therr-react/utilities/attribution';

/**
 * Records an iOS waitlist dialog opening on our own server, beside GA4's `ios_interest_click`,
 * which missed most of them (#3542). The axios defaults (interceptors.ts) supply the gateway base
 * URL and the brand header.
 *
 * Fire and forget: it never throws and never rejects, so the dialog opens whatever happens here.
 * Sends no personal data, only where the click came from and the session's first-touch attribution.
 */
const recordIosInterest = (location: string): void => {
    try {
        axios({
            method: 'post',
            url: '/users-service/subscribers/ios-interest',
            data: {
                location,
                userAcquisition: getStoredAttribution() || undefined,
            },
        }).catch(() => undefined);
    } catch {
        // no-op: GA4 still has its event
    }
};

export default recordIosInterest;
