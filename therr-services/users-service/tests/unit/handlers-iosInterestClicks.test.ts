import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { createIosInterestClick, sanitizeIosInterestLocation } from '../../src/handlers/subscribers';

/**
 * Server-side iOS demand clicks (#3542). GA4 recorded a click for only one of the five people
 * who joined the iOS waitlist, so the landing pages also post each dialog opening here. The row
 * must say which app's page it came from, must never hold personal data, and a bad value from
 * the (unauthenticated) caller must be normalised rather than stored or turned into a 500.
 */
describe('createIosInterestClick', () => {
    afterEach(() => {
        sinon.restore();
    });

    const buildRes = () => {
        const res: any = { statusCode: null };
        res.status = (code: number) => {
            res.statusCode = code;
            return res;
        };
        res.send = () => res;
        return res;
    };

    const buildReq = (body: any, brandVariation?: string) => ({
        headers: {
            'x-localecode': 'en-us',
            ...(brandVariation ? { 'x-brand-variation': brandVariation } : {}),
        },
        body,
    });

    it('records the brand, location and attribution, and answers 204', async () => {
        const createStub = sinon.stub(Store.iosInterestClicks, 'create').resolves({} as any);
        const res = buildRes();

        await createIosInterestClick(buildReq({
            location: 'hero',
            userAcquisition: { utmSource: 'instagram', utmMedium: 'social' },
        }, 'habits') as any, res, () => undefined);

        expect(res.statusCode).to.equal(204);
        expect(createStub.calledOnce).to.equal(true);
        const params = createStub.firstCall.args[0];
        expect(params.brandVariation).to.equal('habits');
        expect(params.location).to.equal('hero');
        expect(JSON.parse(params.acquisition as string)).to.deep.equal({ utmSource: 'instagram', utmMedium: 'social' });
    });

    it('stores no acquisition when the session had none', async () => {
        const createStub = sinon.stub(Store.iosInterestClicks, 'create').resolves({} as any);

        await createIosInterestClick(buildReq({ location: 'home_hero' }, 'therr') as any, buildRes(), () => undefined);

        expect(createStub.firstCall.args[0]).to.deep.equal({ brandVariation: 'therr', location: 'home_hero' });
    });

    it('falls back to therr for a missing or unknown brand header', async () => {
        const createStub = sinon.stub(Store.iosInterestClicks, 'create').resolves({} as any);

        await createIosInterestClick(buildReq({ location: 'faq' }) as any, buildRes(), () => undefined);
        await createIosInterestClick(buildReq({ location: 'faq' }, 'x'.repeat(200)) as any, buildRes(), () => undefined);

        expect(createStub.firstCall.args[0].brandVariation).to.equal('therr');
        expect(createStub.secondCall.args[0].brandVariation).to.equal('therr');
    });

    it('ignores any email the caller sends', async () => {
        const createStub = sinon.stub(Store.iosInterestClicks, 'create').resolves({} as any);

        await createIosInterestClick(buildReq({ location: 'hero', email: 'a@example.com' }, 'habits') as any, buildRes(), () => undefined);

        expect(Object.keys(createStub.firstCall.args[0])).to.not.include('email');
    });

    describe('sanitizeIosInterestLocation', () => {
        it('keeps a short slug, lowercased', () => {
            expect(sanitizeIosInterestLocation('Closer')).to.equal('closer');
            expect(sanitizeIosInterestLocation('home_hero')).to.equal('home_hero');
        });

        it('stores anything else as unknown', () => {
            expect(sanitizeIosInterestLocation(undefined)).to.equal('unknown');
            expect(sanitizeIosInterestLocation(42)).to.equal('unknown');
            expect(sanitizeIosInterestLocation('<script>')).to.equal('unknown');
            expect(sanitizeIosInterestLocation('a'.repeat(33))).to.equal('unknown');
        });
    });
});
