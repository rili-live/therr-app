/**
 * `/emails/bounced` is public and turns off every email setting of the address in its body. These
 * tests sign messages with a real RSA key, the way SNS does, and drive the real middleware: only
 * the certificate download is stubbed.
 */
import axios from 'axios';
import { expect } from 'chai';
import * as crypto from 'crypto';
import * as sinon from 'sinon';
import authenticateSnsMessage from '../../../src/middleware/authenticateSnsMessage';
import usersServiceRouter from '../../../src/services/users/router';
import { clearSnsCertCache } from '../../../src/utilities/verifySnsMessage';

const TOPIC_ARN = 'arn:aws:sns:us-east-1:123456789012:ses-bounces';
const CERT_URL = 'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-9c6465fa7f48f5cacd23014631ec1136.pem';

const generateKeys = () => crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const awsKeys = generateKeys();
const attackerKeys = generateKeys();

const sign = (message: any, privateKey = awsKeys.privateKey) => {
    // Written out rather than imported, so a mistake in the source's field list fails here
    const fields = message.Type === 'Notification'
        ? ['Message', 'MessageId', ...('Subject' in message ? ['Subject'] : []), 'Timestamp', 'TopicArn', 'Type']
        : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
    const text = fields.map((field) => `${field}\n${message[field]}\n`).join('');
    const algorithm = message.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1';

    return { ...message, Signature: crypto.createSign(algorithm).update(text, 'utf8').sign(privateKey, 'base64') };
};

const buildNotification = (overrides = {}) => ({
    Type: 'Notification',
    MessageId: '22b80b92-fdea-4c2c-8f9d-bdfb0c7bf324',
    TopicArn: TOPIC_ARN,
    Message: JSON.stringify({ notificationType: 'Bounce', note: 'said "no" — à bientôt' }),
    Timestamp: '2026-12-22T21:00:00.000Z',
    SignatureVersion: '1',
    SigningCertURL: CERT_URL,
    ...overrides,
});

const run = async (body: any) => {
    const next = sinon.spy();
    const res: any = {
        statusCode: undefined,
        status(code: number) { res.statusCode = code; return res; },
        send() { return res; },
    };
    await authenticateSnsMessage({ body }, res, next);

    return { isAllowed: next.calledOnce, statusCode: res.statusCode };
};

describe('authenticateSnsMessage', () => {
    let getStub: sinon.SinonStub;

    beforeEach(() => {
        clearSnsCertCache();
        delete process.env.AWS_SES_SNS_TOPIC_ARNS;
        getStub = sinon.stub(axios, 'get').resolves({ data: awsKeys.publicKey });
    });

    afterEach(() => {
        sinon.restore();
        delete process.env.AWS_SES_SNS_TOPIC_ARNS;
    });

    it('lets a signed message through, for both signature versions', async () => {
        expect((await run(sign(buildNotification()))).isAllowed).to.equal(true);
        expect((await run(sign(buildNotification({ SignatureVersion: '2' })))).isAllowed).to.equal(true);
        expect((await run(sign(buildNotification({ Subject: 'Amazon SES' })))).isAllowed).to.equal(true);
    });

    it('lets a signed subscription confirmation through', async () => {
        const message = sign(buildNotification({
            Type: 'SubscriptionConfirmation',
            Message: 'You have chosen to subscribe to the topic.',
            SubscribeURL: 'https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription',
            Token: 'abc',
        }));
        expect((await run(message)).isAllowed).to.equal(true);
    });

    it('fetches the certificate once and reuses it', async () => {
        await run(sign(buildNotification()));
        await run(sign(buildNotification({ MessageId: 'another' })));
        expect(getStub.callCount).to.equal(1);
    });

    it('refuses the unsigned body anyone could post before', async () => {
        const result = await run({ Message: buildNotification().Message });
        expect(result).to.deep.equal({ isAllowed: false, statusCode: 403 });
        expect(getStub.called).to.equal(false);
    });

    it('refuses an empty or missing body', async () => {
        expect((await run({})).statusCode).to.equal(403);
        expect((await run(undefined)).statusCode).to.equal(403);
    });

    it('refuses a message changed after signing', async () => {
        const message = { ...sign(buildNotification()), Message: '{"notificationType":"Complaint"}' };
        expect(await run(message)).to.deep.equal({ isAllowed: false, statusCode: 403 });
    });

    it('refuses a message signed with another key', async () => {
        expect((await run(sign(buildNotification(), attackerKeys.privateKey))).statusCode).to.equal(403);
    });

    [
        'https://evil.example/SimpleNotificationService-abc.pem',
        'https://sns.us-east-1.amazonaws.com.evil.example/SimpleNotificationService-abc.pem',
        'https://sns.us-east-1.amazonaws.com@evil.example/SimpleNotificationService-abc.pem',
        'https://my-bucket.s3.amazonaws.com/SimpleNotificationService-abc.pem',
        'http://sns.us-east-1.amazonaws.com/SimpleNotificationService-abc.pem',
        'https://sns.us-east-1.amazonaws.com:8443/SimpleNotificationService-abc.pem',
        'https://sns.us-east-1.amazonaws.com/other/key.pem',
        'not a url',
    ].forEach((SigningCertURL) => {
        it(`never fetches a certificate from ${SigningCertURL}`, async () => {
            getStub.resolves({ data: attackerKeys.publicKey });
            const result = await run(sign(buildNotification({ SigningCertURL }), attackerKeys.privateKey));
            expect(result).to.deep.equal({ isAllowed: false, statusCode: 403 });
            expect(getStub.called).to.equal(false);
        });
    });

    it('refuses a validly signed message from a topic that is not ours, once topics are set', async () => {
        const foreign = sign(buildNotification({ TopicArn: 'arn:aws:sns:us-east-1:999999999999:attacker' }));
        expect((await run(foreign)).isAllowed).to.equal(true);

        process.env.AWS_SES_SNS_TOPIC_ARNS = `arn:aws:sns:us-east-1:123456789012:other, ${TOPIC_ARN}`;
        expect((await run(foreign)).statusCode).to.equal(403);
        expect((await run(sign(buildNotification()))).isAllowed).to.equal(true);
    });

    it('answers 503 when the certificate cannot be fetched, so SNS delivers again', async () => {
        getStub.rejects(new Error('timeout of 5000ms exceeded'));
        expect(await run(sign(buildNotification()))).to.deep.equal({ isAllowed: false, statusCode: 503 });

        getStub.resolves({ data: awsKeys.publicKey });
        expect((await run(sign(buildNotification()))).isAllowed).to.equal(true);
    });

    it('does not keep an unreadable certificate', async () => {
        getStub.resolves({ data: '<html>maintenance</html>' });
        expect((await run(sign(buildNotification()))).statusCode).to.equal(503);

        getStub.resolves({ data: awsKeys.publicKey });
        expect((await run(sign(buildNotification()))).isAllowed).to.equal(true);
    });

    it('refuses a certificate SNS says does not exist', async () => {
        getStub.rejects(Object.assign(new Error('Request failed'), { response: { status: 404 } }));
        expect((await run(sign(buildNotification()))).statusCode).to.equal(403);
    });

    it('guards the bounce route ahead of the proxy', () => {
        const layer = (usersServiceRouter as any).stack.find((item: any) => item.route?.path === '/emails/bounced');
        expect(layer.route.stack[0].handle).to.equal(authenticateSnsMessage);
    });
});
