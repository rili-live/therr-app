import { expect } from 'chai';
import sinon from 'sinon';
import * as internalRestRequestModule from 'therr-js-utilities/internal-rest-request';
import { storage } from '../../src/api/aws';
import Store from '../../src/store';
import { deleteUser } from '../../src/handlers/users';
import * as publishModule from '../../src/store/publishGroupAccessEnded';
import * as handoverNotifications from '../../src/handlers/helpers/handoverNotifications';
import deleteUserMedia, { getUserMediaPrefix } from '../../src/handlers/helpers/deleteUserMedia';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const PUBLIC_BUCKET = 'test-public-bucket';
const PRIVATE_BUCKET = 'test-private-bucket';

const headersFor = (userId: any): any => ({
    'x-userid': userId,
    'x-platform': 'mobile',
    'x-brand-variation': 'therr',
    'x-localecode': 'en-us',
});

/** Fake buckets. `getFiles` returns whatever the test lists, so prefix filtering is really exercised. */
const stubStorage = (contents: Record<string, string[] | Error>, deleteErrors: Record<string, Error> = {}) => {
    const deleted: string[] = [];
    const prefixes: any[] = [];
    const bucketStub = sinon.stub(storage, 'bucket').callsFake(((name: string) => ({
        getFiles: (options: any) => {
            prefixes.push(options);
            const listing = contents[name] || [];
            if (listing instanceof Error) {
                return Promise.reject(listing);
            }
            return Promise.resolve([listing.map((path) => ({
                name: path,
                delete: () => {
                    if (deleteErrors[path]) {
                        return Promise.reject(deleteErrors[path]);
                    }
                    deleted.push(`${name}:${path}`);
                    return Promise.resolve();
                },
            }))]);
        },
    })) as any);
    return { bucketStub, deleted, prefixes };
};

const isMapsUrl = (url?: string) => !!url && (url.includes('maps-service') || url.includes('7773'));

/** Answers both referenced-paths endpoints. */
const stubReferences = ({ maps = [], messages = [] }: { maps?: string[]; messages?: string[] } = {}) => sinon
    .stub(internalRestRequestModule, 'internalRestRequest')
    .callsFake(((_config: any, { url, data }: any) => Promise.resolve({
        status: 200,
        data: { paths: (isMapsUrl(url) ? maps : messages).filter((path) => data?.paths?.includes(path)) },
    })) as any);

describe('deleteUserMedia', () => {
    const originalPublic = process.env.BUCKET_PUBLIC_USER_DATA;
    const originalPrivate = process.env.BUCKET_PRIVATE_USER_DATA;
    let infoStub: sinon.SinonStub;

    const loggedMessages = () => infoStub.args.map((args) => args.join(' '));

    const restoreEnv = (key: string, value?: string) => {
        if (value === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = value;
        }
    };

    beforeEach(() => {
        process.env.BUCKET_PUBLIC_USER_DATA = PUBLIC_BUCKET;
        process.env.BUCKET_PRIVATE_USER_DATA = PRIVATE_BUCKET;
        sinon.stub(console, 'error');
        infoStub = sinon.stub(console, 'info');
    });

    afterEach(() => {
        sinon.restore();
        restoreEnv('BUCKET_PUBLIC_USER_DATA', originalPublic);
        restoreEnv('BUCKET_PRIVATE_USER_DATA', originalPrivate);
    });

    describe('user id guard', () => {
        // An empty prefix matches every object in the bucket.
        [
            undefined, null, '', ' ', '/', 'undefined', 'user-1', USER_ID.slice(0, 8), `${USER_ID}/`, `${USER_ID} `,
            `${USER_ID}\n`, '../', '%', [USER_ID], {},
        ].forEach((badId) => {
            it(`touches neither storage nor the other services for ${JSON.stringify(badId)}`, async () => {
                const { bucketStub } = stubStorage({ [PUBLIC_BUCKET]: [`${USER_ID}/content/a.jpg`] });
                const requestStub = stubReferences();

                const result = await deleteUserMedia(headersFor(badId));

                expect(getUserMediaPrefix(badId)).to.equal(null);
                expect(bucketStub.called).to.equal(false);
                expect(requestStub.called).to.equal(false);
                expect(result).to.deep.equal({ deleted: 0, kept: 0, failed: 0 });
            });
        });

        it('ends the prefix with a separator', () => {
            expect(getUserMediaPrefix(USER_ID)).to.equal(`${USER_ID}/`);
        });
    });

    it('deletes everything under the user\'s prefix in both buckets', async () => {
        const { deleted, prefixes } = stubStorage({
            [PUBLIC_BUCKET]: [`${USER_ID}/content/a.jpg`, `${USER_ID}/profile/b.jpg`],
            [PRIVATE_BUCKET]: [`${USER_ID}/drops/c.jpg`],
        });
        stubReferences();

        const result = await deleteUserMedia(headersFor(USER_ID));

        expect(prefixes).to.deep.equal([{ prefix: `${USER_ID}/` }, { prefix: `${USER_ID}/` }]);
        expect(deleted).to.have.members([
            `${PUBLIC_BUCKET}:${USER_ID}/content/a.jpg`,
            `${PUBLIC_BUCKET}:${USER_ID}/profile/b.jpg`,
            `${PRIVATE_BUCKET}:${USER_ID}/drops/c.jpg`,
        ]);
        expect(result).to.deep.equal({ deleted: 3, kept: 0, failed: 0 });
    });

    it('never deletes a file outside the prefix, even if the listing returns one', async () => {
        const { deleted } = stubStorage({
            [PUBLIC_BUCKET]: [`${OTHER_USER_ID}/content/a.jpg`, `${USER_ID}-x/a.jpg`, `${USER_ID}/content/a.jpg`],
        });
        stubReferences();

        await deleteUserMedia(headersFor(USER_ID));

        expect(deleted).to.deep.equal([`${PUBLIC_BUCKET}:${USER_ID}/content/a.jpg`]);
    });

    it('keeps photos a surviving space or group still uses', async () => {
        const { deleted } = stubStorage({
            [PUBLIC_BUCKET]: [`${USER_ID}/content/space.jpg`, `${USER_ID}/content/group.jpg`, `${USER_ID}/content/moment.jpg`],
        });
        stubReferences({ maps: [`${USER_ID}/content/space.jpg`], messages: [`${USER_ID}/content/group.jpg`] });

        const result = await deleteUserMedia(headersFor(USER_ID));

        expect(deleted).to.deep.equal([`${PUBLIC_BUCKET}:${USER_ID}/content/moment.jpg`]);
        expect(result).to.deep.equal({ deleted: 1, kept: 2, failed: 0 });
    });

    it('checks every file, in batches the endpoints accept', async () => {
        const paths = Array.from({ length: 101 }, (_, i) => `${USER_ID}/content/${i}.jpg`);
        const last = paths[100];
        const { deleted } = stubStorage({ [PUBLIC_BUCKET]: paths });
        const requestStub = stubReferences({ maps: [last] });

        const result = await deleteUserMedia(headersFor(USER_ID));

        expect(requestStub.callCount).to.equal(4); // two batches, two services
        requestStub.args.forEach(([, config]) => expect((config.data as any).paths.length).to.be.at.most(100));
        expect(deleted).to.not.include(`${PUBLIC_BUCKET}:${last}`);
        expect(result).to.deep.equal({ deleted: 100, kept: 1, failed: 0 });
    });

    describe('when it cannot tell which files are in use', () => {
        it('deletes nothing if one service is unreachable', async () => {
            const { deleted } = stubStorage({ [PUBLIC_BUCKET]: [`${USER_ID}/content/a.jpg`] });
            sinon.stub(internalRestRequestModule, 'internalRestRequest').callsFake(((_config: any, { url }: any) => (
                isMapsUrl(url) ? Promise.resolve({ data: { paths: [] } }) : Promise.reject(new Error('ECONNREFUSED'))
            )) as any);

            const result = await deleteUserMedia(headersFor(USER_ID));

            expect(deleted).to.deep.equal([]);
            expect(result.deleted).to.equal(0);
            expect(loggedMessages().some((line) => line.includes(USER_ID))).to.equal(true);
        });

        it('deletes nothing if a response has no list of paths', async () => {
            const { deleted } = stubStorage({ [PUBLIC_BUCKET]: [`${USER_ID}/content/a.jpg`] });
            sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ status: 200, data: {} } as any);

            await deleteUserMedia(headersFor(USER_ID));

            expect(deleted).to.deep.equal([]);
        });
    });

    describe('storage failures', () => {
        it('still cleans the other bucket when one cannot be listed', async () => {
            const { deleted } = stubStorage({
                [PUBLIC_BUCKET]: new Error('storage.objects.list denied'),
                [PRIVATE_BUCKET]: [`${USER_ID}/drops/c.jpg`],
            });
            stubReferences();

            await deleteUserMedia(headersFor(USER_ID));

            expect(deleted).to.deep.equal([`${PRIVATE_BUCKET}:${USER_ID}/drops/c.jpg`]);
            expect(loggedMessages().some((line) => line.includes('Failed to list') && line.includes(USER_ID))).to.equal(true);
        });

        it('still cleans the other bucket when one is not configured', async () => {
            delete process.env.BUCKET_PUBLIC_USER_DATA;
            const { bucketStub, deleted } = stubStorage({ [PRIVATE_BUCKET]: [`${USER_ID}/drops/c.jpg`] });
            stubReferences();

            await deleteUserMedia(headersFor(USER_ID));

            expect(bucketStub.args.map(([name]) => name)).to.deep.equal([PRIVATE_BUCKET]);
            expect(deleted).to.have.lengthOf(1);
        });

        it('carries on past a file that cannot be deleted and does not reject', async () => {
            const { deleted } = stubStorage({
                [PUBLIC_BUCKET]: [`${USER_ID}/content/a.jpg`, `${USER_ID}/content/b.jpg`],
            }, { [`${USER_ID}/content/a.jpg`]: new Error('retentionPolicyNotMet') });
            stubReferences();

            const result = await deleteUserMedia(headersFor(USER_ID));

            expect(deleted).to.deep.equal([`${PUBLIC_BUCKET}:${USER_ID}/content/b.jpg`]);
            expect(result).to.deep.equal({ deleted: 1, kept: 0, failed: 1 });
            expect(loggedMessages().some((line) => line.includes('Failed to delete') && line.includes(USER_ID))).to.equal(true);
        });
    });

    describe('deleteUser', () => {
        let publishDeleted: sinon.SinonStub;

        beforeEach(() => {
            publishDeleted = sinon.stub(publishModule, 'publishUserDeleted').resolves();
        });

        const flush = async () => {
            for (let i = 0; i < 20; i += 1) {
                // eslint-disable-next-line no-await-in-loop
                await new Promise((resolve) => { setImmediate(resolve); });
            }
        };
        const mockRes = () => {
            const res: any = {};
            res.status = sinon.stub().returns(res);
            res.send = sinon.stub().returns(res);
            return res;
        };

        // Until the person's own content is gone, all of their photos still count as in use.
        it('deletes media only after every service has deleted its rows', async () => {
            sinon.stub(Store.users, 'deleteAccount').resolves({ deletedUser: { id: USER_ID }, handedOverPacts: [], handedOverChallenges: [] });
            sinon.stub(Store.notifications, 'deleteByUserId').resolves([] as any);
            sinon.stub(Store.notificationQueue, 'deleteByUserId').resolves([] as any);
            const eraseThoughts = sinon.stub(Store.thoughts, 'eraseByUserId').resolves({ blanked: 0, deleted: 1 });
            sinon.stub(Store.blacklistedEmails, 'get').resolves([]); // read by the admin notice email
            const { deleted } = stubStorage({ [PUBLIC_BUCKET]: [`${USER_ID}/content/a.jpg`] });
            const requestStub = stubReferences();
            const res = mockRes();

            await (deleteUser as any)({ headers: headersFor(USER_ID), params: { id: USER_ID } }, res);
            await flush();

            const urls = requestStub.args.map(([, config]) => config.url as string);
            const lastRowDelete = urls.map((url) => url.includes('/delete-user-data')).lastIndexOf(true);
            const firstMediaCheck = urls.findIndex((url) => url.includes('/media/referenced-paths'));
            expect(res.status.firstCall.args[0]).to.equal(200);
            expect(lastRowDelete).to.equal(3);
            expect(firstMediaCheck).to.be.greaterThan(lastRowDelete);
            expect(eraseThoughts.calledOnceWithExactly(USER_ID)).to.equal(true);
            expect(publishDeleted.calledOnceWithExactly({ userId: USER_ID })).to.equal(true);
            expect(deleted).to.deep.equal([`${PUBLIC_BUCKET}:${USER_ID}/content/a.jpg`]);
        });

        it('tells the people who took over a pact or challenge', async () => {
            const pact = {
                id: 'pact-1', habitGoalId: 'goal-1', creatorUserId: OTHER_USER_ID, status: 'active',
            };
            const challenge = {
                id: 'challenge-1', habitGoalId: 'goal-1', title: 'Run', joinToken: 'AbCdEf123456', creatorUserId: OTHER_USER_ID, isRunning: true,
            };
            sinon.stub(Store.users, 'deleteAccount')
                .resolves({ deletedUser: { id: USER_ID }, handedOverPacts: [pact], handedOverChallenges: [challenge] });
            sinon.stub(Store.notifications, 'deleteByUserId').resolves([] as any);
            sinon.stub(Store.notificationQueue, 'deleteByUserId').resolves([] as any);
            sinon.stub(Store.thoughts, 'eraseByUserId').resolves({ blanked: 0, deleted: 0 });
            sinon.stub(Store.blacklistedEmails, 'get').resolves([]);
            const tellPact = sinon.stub(handoverNotifications, 'notifyPactHandedOver').resolves();
            const tellChallenge = sinon.stub(handoverNotifications, 'notifyChallengeHandedOver').resolves();
            stubStorage({});
            stubReferences();
            const res = mockRes();

            await (deleteUser as any)({ headers: headersFor(USER_ID), params: { id: USER_ID } }, res);
            await flush();

            expect(res.status.firstCall.args[0]).to.equal(200);
            expect(tellPact.calledOnceWithExactly(pact, USER_ID, false)).to.equal(true);
            expect(tellChallenge.calledOnceWithExactly(challenge, USER_ID, false)).to.equal(true);
        });

        // A thought that could not be erased would be left pointing at a missing image.
        it('keeps the media when the thoughts could not be erased', async () => {
            sinon.stub(Store.users, 'deleteAccount').resolves({ deletedUser: { id: USER_ID }, handedOverPacts: [], handedOverChallenges: [] });
            sinon.stub(Store.notifications, 'deleteByUserId').resolves([] as any);
            sinon.stub(Store.notificationQueue, 'deleteByUserId').resolves([] as any);
            sinon.stub(Store.thoughts, 'eraseByUserId').rejects(new Error('timeout'));
            sinon.stub(Store.blacklistedEmails, 'get').resolves([]);
            const { bucketStub } = stubStorage({ [PUBLIC_BUCKET]: [`${USER_ID}/content/a.jpg`] });
            stubReferences();
            const res = mockRes();

            await (deleteUser as any)({ headers: headersFor(USER_ID), params: { id: USER_ID } }, res);
            await flush();

            expect(res.status.firstCall.args[0]).to.equal(200);
            expect(bucketStub.called).to.equal(false);
            expect(loggedMessages().some((line) => line.includes('Failed to erase user thoughts') && line.includes(USER_ID))).to.equal(true);
        });

        it('does nothing to storage when the requester is not the account being deleted', async () => {
            const { bucketStub } = stubStorage({});
            const res = mockRes();

            await (deleteUser as any)({ headers: headersFor(OTHER_USER_ID), params: { id: USER_ID } }, res);
            await flush();

            expect(res.status.firstCall.args[0]).to.equal(400);
            expect(bucketStub.called).to.equal(false);
            expect(publishDeleted.called).to.equal(false);
        });
    });
});
