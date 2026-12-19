/**
 * @jest-environment jsdom
 */

import axios from 'axios';
import recordIosInterest from '../utilities/recordIosInterest';

jest.mock('axios');

/**
 * therr.com's iOS click, recorded server-side (#3542). It must send no personal data and must
 * never throw or reject into the click handler, which opens the waitlist dialog right after it.
 */
describe('recordIosInterest', () => {
    const axiosMock = axios as unknown as jest.Mock;

    beforeEach(() => {
        axiosMock.mockReset();
        window.sessionStorage.clear();
    });

    it('posts the location and the session attribution', () => {
        axiosMock.mockResolvedValue({ status: 204 });
        const attribution = { utmSource: 'google', landingPath: '/', surface: 'web' };
        window.sessionStorage.setItem('therrUserAcquisition', JSON.stringify(attribution));

        recordIosInterest('home_hero');

        expect(axiosMock).toHaveBeenCalledWith({
            method: 'post',
            url: '/users-service/subscribers/ios-interest',
            data: { location: 'home_hero', userAcquisition: attribution },
        });
    });

    it('sends no attribution field when the session has none', () => {
        axiosMock.mockResolvedValue({ status: 204 });

        recordIosInterest('home_hero');

        expect(axiosMock.mock.calls[0][0].data).toEqual({ location: 'home_hero', userAcquisition: undefined });
    });

    it('swallows a failed request', async () => {
        axiosMock.mockRejectedValue(new Error('blocked'));

        expect(() => recordIosInterest('home_hero')).not.toThrow();
        await new Promise((resolve) => { setTimeout(resolve, 0); });
    });

    it('swallows a synchronous throw', () => {
        axiosMock.mockImplementation(() => { throw new Error('no adapter'); });

        expect(() => recordIosInterest('home_hero')).not.toThrow();
    });
});
