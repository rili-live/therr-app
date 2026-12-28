import { expect } from 'chai';
import sinon from 'sinon';
import opentelemetry from '@opentelemetry/api';
import { body } from 'express-validator';
import { validate } from '../../../src/validation';

const run = async (requestBody: any) => {
    const setAttribute = sinon.stub();
    sinon.stub(opentelemetry.trace, 'getActiveSpan').returns({ setAttribute } as any);
    const req: any = { headers: {}, body: requestBody };
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    const next = sinon.stub();

    await body('email').isEmail().run(req);
    await body('phoneNumber').isMobilePhone('any').run(req);
    validate(req, res, next);

    return { setAttribute, res, next };
};

describe('validate', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('records the refused field names on the span, never their values', async () => {
        const { setAttribute, res, next } = await run({ email: 'secret-email', phoneNumber: 'secret-phone' });

        expect(res.status.calledOnceWith(400)).to.be.eq(true);
        expect(next.called).to.be.eq(false);
        expect(setAttribute.args).to.deep.eq([['validation.parameters', 'email,phoneNumber']]);
    });

    it('records nothing for a valid request', async () => {
        const { setAttribute, next } = await run({ email: 'ada@example.com', phoneNumber: '+14155552671' });

        expect(next.calledOnce).to.be.eq(true);
        expect(setAttribute.called).to.be.eq(false);
    });
});
