import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as sendEmailModule from '../../src/api/email/sendEmail';
import { runJoinRequestEmailPass } from '../../src/handlers/helpers/joinRequestEmailDigest';

describe('open pacts — the join request email pass', () => {
    const NOW = new Date('2026-11-07T14:00:00Z');
    const context = { brandVariation: BrandVariations.HABITS, whiteLabelOrigin: '' };

    const request = (overrides: any = {}) => ({
        requestId: 'req-1',
        pactId: 'pact-1',
        requesterUserName: 'sam',
        habitGoalName: 'Leer',
        creatorUserId: 'creator-1',
        creatorUserName: 'creator',
        creatorFirstName: 'Cam',
        creatorEmail: 'cam@example.com',
        creatorIsUnclaimed: false,
        creatorSettingsEmailReminders: true,
        creatorSettingsLocale: 'es',
        createdAt: new Date('2026-11-05T10:00:00Z'),
        ...overrides,
    });

    let read: sinon.SinonStub;
    let claim: sinon.SinonStub;
    let sendEmail: sinon.SinonStub;
    let readNearing: sinon.SinonStub;
    let claimWarnings: sinon.SinonStub;

    /** Quiet for 5 days on NOW, with a request older than that: the pact can pass on from 2026-11-09. */
    const nearing = (overrides: any = {}) => ({
        pactId: 'pact-1',
        habitGoalName: 'Leer',
        oldestRequestAt: new Date('2026-11-01T10:00:00Z'),
        newestRequestAt: new Date('2026-11-01T10:00:00Z'),
        endDate: null,
        creatorLastActiveAt: new Date('2026-11-02T10:00:00Z'),
        creatorUserId: 'creator-1',
        creatorUserName: 'creator',
        creatorFirstName: 'Cam',
        creatorEmail: 'cam@example.com',
        creatorIsUnclaimed: false,
        creatorSettingsEmailReminders: true,
        creatorSettingsLocale: 'es',
        ...overrides,
    });

    const stub = ({
        rows = [request()],
        nearingRows = [],
        claimed,
        emailFails = false,
    }: any = {}) => {
        readNearing = sinon.stub(Store.pactJoinRequests, 'getPactsNearingHandoff').resolves(nearingRows);
        claimWarnings = sinon.stub(Store.pactJoinRequests, 'claimHostWarnings').callsFake(async (ids: string[]) => ids);
        read = sinon.stub(Store.pactJoinRequests, 'getUnansweredForEmailReminder').resolves(rows);
        claim = sinon.stub(Store.pactJoinRequests, 'claimEmailReminders')
            .callsFake(async (ids: string[]) => (claimed ? ids.filter((id) => claimed.includes(id)) : ids));
        sendEmail = emailFails
            ? sinon.stub(sendEmailModule, 'default').rejects(new Error('SES down'))
            : sinon.stub(sendEmailModule, 'default').resolves({} as any);
    };

    afterEach(() => {
        sinon.restore();
        delete process.env.HABIT_JOIN_REQUEST_EMAILS_ENABLED;
        delete process.env.HABIT_OPEN_PACT_HANDOFF_ENABLED;
    });

    it('reads pending requests 1 to 7 days old, on pacts that can still take the requester', async () => {
        stub({ rows: [] });
        await runJoinRequestEmailPass(context, NOW);

        const [before, after, statuses] = read.firstCall.args;
        expect(before.toISOString()).to.equal('2026-11-06T14:00:00.000Z');
        expect(after.toISOString()).to.equal('2026-10-31T14:00:00.000Z');
        expect(statuses).to.deep.equal(['pending', 'active']);
    });

    it('emails the creator once, in their own locale, after claiming the request', async () => {
        stub();
        const counters = await runJoinRequestEmailPass(context, NOW);

        expect(counters).to.include({ requestsEvaluated: 1, creatorsEmailed: 1, requestsEmailed: 1 });
        expect(claim.calledOnceWith(['req-1'])).to.equal(true);
        expect(claim.calledBefore(sendEmail)).to.equal(true);
        const [emailConfig, htmlConfig] = sendEmail.firstCall.args;
        expect(emailConfig).to.include({ locale: 'es' });
        expect(emailConfig.toAddresses).to.deep.equal(['cam@example.com']);
        expect(emailConfig.subject).to.equal('sam pidió unirse a tu pacto de Leer');
        expect(htmlConfig.body1).to.contain('sam');
    });

    it('rolls several requests to one creator into a single email', async () => {
        stub({
            rows: [
                request(),
                request({
                    requestId: 'req-2', pactId: 'pact-2', requesterUserName: 'alex', habitGoalName: 'Run',
                }),
            ],
        });
        const counters = await runJoinRequestEmailPass(context, NOW);

        expect(counters).to.include({ creatorsEmailed: 1, requestsEmailed: 2 });
        expect(sendEmail.calledOnce).to.equal(true);
        const [emailConfig, htmlConfig] = sendEmail.firstCall.args;
        expect(emailConfig.subject).to.equal('2 personas pidieron unirse a tus pactos');
        expect(htmlConfig.body1).to.contain('sam (Leer), alex (Run)');
    });

    it('sends one email per creator when requests are waiting on different people', async () => {
        stub({
            rows: [
                request(),
                request({ requestId: 'req-2', creatorUserId: 'creator-2', creatorEmail: 'dee@example.com' }),
            ],
        });
        const counters = await runJoinRequestEmailPass(context, NOW);

        expect(counters.creatorsEmailed).to.equal(2);
        expect(sendEmail.secondCall.args[0].toAddresses).to.deep.equal(['dee@example.com']);
    });

    it('leaves a creator who turned email reminders off, or has no email, unclaimed and unsent', async () => {
        stub({
            rows: [
                request({ creatorSettingsEmailReminders: false }),
                request({ requestId: 'req-2', creatorUserId: 'creator-2', creatorEmail: null }),
                request({ requestId: 'req-3', creatorUserId: 'creator-3', creatorIsUnclaimed: true }),
            ],
        });
        const counters = await runJoinRequestEmailPass(context, NOW);

        expect(counters.requestsNoChannel).to.equal(3);
        expect(claim.called).to.equal(false);
        expect(sendEmail.called).to.equal(false);
    });

    it('emails only about the requests it claimed, and nothing when an overlapping run took them all', async () => {
        stub({
            rows: [request(), request({ requestId: 'req-2', requesterUserName: 'alex' })],
            claimed: ['req-2'],
        });
        let counters = await runJoinRequestEmailPass(context, NOW);
        expect(counters).to.include({ requestsDeduped: 1, requestsEmailed: 1 });
        expect(sendEmail.firstCall.args[0].subject).to.contain('alex');

        sinon.restore();
        stub({ claimed: [] });
        counters = await runJoinRequestEmailPass(context, NOW);
        expect(counters.requestsDeduped).to.equal(1);
        expect(sendEmail.called).to.equal(false);
    });

    it('counts a failed send and carries on with the next creator', async () => {
        stub({
            rows: [request(), request({ requestId: 'req-2', creatorUserId: 'creator-2' })],
            emailFails: true,
        });
        const counters = await runJoinRequestEmailPass(context, NOW);

        expect(counters.emailErrors).to.equal(2);
        expect(claim.calledTwice).to.equal(true);
    });

    it('does nothing at all when switched off', async () => {
        process.env.HABIT_JOIN_REQUEST_EMAILS_ENABLED = 'false';
        stub();
        const counters = await runJoinRequestEmailPass(context, NOW);

        expect(counters.requestsEvaluated).to.equal(0);
        expect(read.called).to.equal(false);
    });

    describe('warning a quiet creator that the pact may pass on (#3872)', () => {
        it('looks for creators quiet for 5 days with a request at least a day old', async () => {
            stub({ rows: [] });
            await runJoinRequestEmailPass(context, NOW);

            const [requestedBefore, quietBefore, statuses] = readNearing.firstCall.args;
            expect(requestedBefore.toISOString()).to.equal('2026-11-06T14:00:00.000Z');
            expect(quietBefore.toISOString()).to.equal('2026-11-02T14:00:00.000Z');
            expect(statuses).to.deep.equal(['pending', 'active']);
        });

        it('adds the warning to the email about the request when both are due', async () => {
            stub({ nearingRows: [nearing()] });
            const counters = await runJoinRequestEmailPass(context, NOW);

            expect(counters).to.include({ creatorsEmailed: 1, requestsEmailed: 1, pactsWarned: 1 });
            expect(sendEmail.calledOnce).to.equal(true);
            const [emailConfig, htmlConfig] = sendEmail.firstCall.args;
            expect(emailConfig.subject).to.equal('sam pidió unirse a tu pacto de Leer');
            expect(htmlConfig.body3).to.contain('Leer').and.to.contain('9 de noviembre');
        });

        it('sends it alone when the request was emailed about earlier, after claiming it', async () => {
            stub({ rows: [], nearingRows: [nearing()] });
            const counters = await runJoinRequestEmailPass(context, NOW);

            expect(counters).to.include({ creatorsEmailed: 1, requestsEmailed: 0, pactsWarned: 1 });
            expect(claimWarnings.calledBefore(sendEmail)).to.equal(true);
            expect(claimWarnings.firstCall.args.slice(0, 2)).to.deep.equal([['pact-1'], 'creator-1']);
            const [emailConfig, htmlConfig] = sendEmail.firstCall.args;
            expect(emailConfig.subject).to.equal('Tu pacto de Leer puede pasar a otra persona');
            expect(htmlConfig.body1).to.contain('9 de noviembre');
            expect(htmlConfig.body2).to.equal(undefined);
        });

        ['en-us', 'es', 'fr-ca'].forEach((creatorSettingsLocale) => {
            it(`rolls several pacts into one complete email (${creatorSettingsLocale})`, async () => {
                stub({
                    rows: [],
                    nearingRows: [
                        nearing({ creatorSettingsLocale }),
                        nearing({ creatorSettingsLocale, pactId: 'pact-2', habitGoalName: 'Run' }),
                    ],
                });
                await runJoinRequestEmailPass(context, NOW);

                expect(sendEmail.calledOnce).to.equal(true);
                const [{ subject }, htmlConfig] = sendEmail.firstCall.args;
                expect(subject).to.contain('2');
                expect(htmlConfig.body1).to.contain('Leer (').and.to.contain('Run (');
                expect(`${subject}${htmlConfig.body1}${htmlConfig.postBody1}`).to.not.match(/[{}]|emails\./);
            });
        });

        // NOW + 1 day at the earliest, and 9 November for this pact.
        [
            ['ends before it can pass on', { endDate: new Date('2026-11-09T09:00:00Z') }, 0],
            ['ends after it can pass on', { endDate: new Date('2026-11-10T10:00:00Z') }, 1],
            ['has only a request that will have expired by then', { newestRequestAt: new Date('2026-10-26T10:00:00Z') }, 0],
        ].forEach(([what, overrides, pactsWarned]: any) => {
            it(`${pactsWarned ? 'warns' : 'does not warn'} about a pact that ${what}`, async () => {
                stub({ rows: [], nearingRows: [nearing({ oldestRequestAt: new Date('2026-10-26T10:00:00Z'), ...overrides })] });

                expect(await runJoinRequestEmailPass(context, NOW)).to.include({ pactsWarned });
                expect(claimWarnings.called).to.equal(!!pactsWarned);
            });
        });

        it('never names a day before the next run, when the pact is only waiting for someone to host it', async () => {
            stub({ rows: [], nearingRows: [nearing({ creatorLastActiveAt: new Date('2026-10-01T10:00:00Z') })] });
            await runJoinRequestEmailPass(context, NOW);

            expect(sendEmail.firstCall.args[1].body1).to.contain('8 de noviembre');
        });

        it('sends nothing to a creator with email reminders off, or one already warned', async () => {
            stub({ rows: [], nearingRows: [nearing({ creatorSettingsEmailReminders: false })] });
            await runJoinRequestEmailPass(context, NOW);
            expect(claimWarnings.called).to.equal(false);
            expect(sendEmail.called).to.equal(false);

            sinon.restore();
            stub({ rows: [], nearingRows: [nearing()] });
            claimWarnings.resolves([]);
            await runJoinRequestEmailPass(context, NOW);
            expect(sendEmail.called).to.equal(false);
        });

        it('warns nobody while the handoff is switched off', async () => {
            process.env.HABIT_OPEN_PACT_HANDOFF_ENABLED = 'false';
            stub({ rows: [], nearingRows: [nearing()] });
            await runJoinRequestEmailPass(context, NOW);

            expect(readNearing.called).to.equal(false);
            expect(sendEmail.called).to.equal(false);
        });

        // New pods run before the migration that adds "hostWarnedAt".
        it('still emails about requests when the pacts to warn about cannot be read or claimed', async () => {
            stub();
            readNearing.rejects(new Error('column "hostWarnedAt" does not exist'));
            expect(await runJoinRequestEmailPass(context, NOW)).to.include({ requestsEmailed: 1, warningErrors: 1, emailErrors: 0 });

            sinon.restore();
            stub({ nearingRows: [nearing()] });
            claimWarnings.rejects(new Error('write failed'));
            expect(await runJoinRequestEmailPass(context, NOW)).to.include({
                requestsEmailed: 1, pactsWarned: 0, warningErrors: 1, emailErrors: 0,
            });
            expect(sendEmail.calledOnce).to.equal(true);
        });
    });
});
