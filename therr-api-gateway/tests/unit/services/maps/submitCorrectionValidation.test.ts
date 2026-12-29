import { expect } from 'chai';
import { validationResult } from 'express-validator';
import { submitCorrectionValidation } from '../../../../src/services/maps/validation/spaces';

const isAccepted = async (body: any) => {
    const req: any = { params: { spaceId: '550e8400-e29b-41d4-a716-446655440000' }, body };
    for (let i = 0; i < submitCorrectionValidation.length; i += 1) {
        await submitCorrectionValidation[i].run(req); // eslint-disable-line no-await-in-loop
    }
    return validationResult(req).isEmpty();
};

describe('submitCorrectionValidation - businessStatus', () => {
    it('accepts every status a visitor can report', async () => {
        expect(await isAccepted({ fieldName: 'businessStatus', value: 'open' })).to.equal(true);
        expect(await isAccepted({ fieldName: 'businessStatus', value: 'closed' })).to.equal(true);
        expect(await isAccepted({ fieldName: 'businessStatus', value: 'outdated' })).to.equal(true);
    });

    it('rejects an unknown status', async () => {
        expect(await isAccepted({ fieldName: 'businessStatus', value: 'haunted' })).to.equal(false);
        expect(await isAccepted({ fieldName: 'businessStatus', value: { status: 'closed' } })).to.equal(false);
    });

    it('still checks the other fields', async () => {
        expect(await isAccepted({ fieldName: 'phoneNumber', value: '(415) 555-1234' })).to.equal(true);
        expect(await isAccepted({ fieldName: 'phoneNumber', value: '' })).to.equal(false);
        expect(await isAccepted({ fieldName: 'fromUserId', value: 'user-1' })).to.equal(false);
    });
});
