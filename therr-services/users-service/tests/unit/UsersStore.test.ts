/* eslint-disable quotes, max-len */
import { expect } from 'chai';
import sinon from 'sinon';
import UsersStore from '../../src/store/UsersStore';

describe('UsersStore', () => {
    describe('getUsers', () => {
        it('selects with various OR conditions', () => {
            const expected = `select * from "main"."users" where "id" = 5 or ("userName" = 'test') or ("lastName" = 'test') order by "id" asc`;
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.getUsers({
                id: 5,
            }, {
                userName: 'test',
            }, {
                lastName: 'test',
            });

            expect(mockStore.read.query.args[0][0]).to.be.equal(expected);
        });
    });

    describe('searchUsers', () => {
        // Regression: the People/discovery list must not be gated on phone verification alone.
        // Phone verification is deferred under frictionless onboarding, so onlyVerified must
        // match EMAIL_VERIFIED or MOBILE_VERIFIED, otherwise nearly every user is filtered out.
        it('gates onlyVerified on email OR phone verification', () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.searchUsers('req-user-1', {
                limit: 50,
                offset: 0,
            }, false, true);

            const generatedSql = mockStore.read.query.args[0][0];
            // `?|` is an any-of match, so the order of the array literal is not significant —
            // assert on membership rather than the exact rendering.
            expect(generatedSql).to.contain('"accessLevels" ?| ARRAY[');
            expect(generatedSql).to.contain(`'user.verified.email'`);
            expect(generatedSql).to.contain(`'user.verified.mobile'`);
            // Must NOT fall back to the mobile-only single-key form that emptied the list.
            expect(generatedSql).to.not.contain(`"accessLevels" ? 'user.verified.mobile'`);
        });

        // Regression: discovery must be brand-scoped. main.users is identity-shared (no brand
        // column); enrollment lives in the brandVariations JSONB array. Without this filter,
        // every niche app leaked the full cross-brand user list (e.g. Habits showed Therr users).
        it('scopes results to the requesting brand when brandVariation is provided', () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.searchUsers('req-user-1', {
                limit: 50,
                offset: 0,
                brandVariation: 'habits',
            }, false, true);

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.contain(`"brandVariations" @> '[{"brand":"habits"}]'::jsonb`);
        });

        it('omits the brand filter when brandVariation is not provided', () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.searchUsers('req-user-1', {
                limit: 50,
                offset: 0,
            }, false, true);

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.not.contain('brandVariations');
        });

        it('omits the verification filter when onlyVerified is false', () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.searchUsers('req-user-1', {
                limit: 50,
                offset: 0,
            }, false, false);

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.not.contain('accessLevels');
        });
    });

    // Regression: People-You-May-Know reads through findUsers. It must be brand-scopable,
    // otherwise the mightKnow list leaks cross-brand accounts (contact-matched Therr users
    // surfacing inside Habits) even though searchUsers results are already scoped.
    describe('findUsers', () => {
        it('scopes to the requesting brand when brandVariation is provided', () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.findUsers({
                ids: ['user-1', 'user-2'],
                brandVariation: 'habits',
            });

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.contain(`"brandVariations" @> '[{"brand":"habits"}]'::jsonb`);
        });

        it('omits the brand filter when brandVariation is not provided (brand-agnostic lookups)', () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.findUsers({ ids: ['user-1', 'user-2'] });

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.not.contain('brandVariations');
        });
    });

    describe('findUsersByContactInfo', () => {
        it('scopes contact matches to the requesting brand when provided', () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.findUsersByContactInfo(
                [{ email: 'test@email.com' }, { phoneNumber: '+13176665849' }],
                ['id'],
                'habits',
            );

            const generatedSql = mockStore.read.query.args[0][0];
            // The email/phone OR must be grouped so the brand filter ANDs against the whole set.
            expect(generatedSql).to.contain(`"brandVariations" @> '[{"brand":"habits"}]'::jsonb`);
            expect(generatedSql).to.match(/where \(.*"email" in.*or "phoneNumber" in.*\) and/i);
        });

        it('omits the brand filter when brandVariation is not provided (e.g. invites)', () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.findUsersByContactInfo([{ email: 'test@email.com' }], ['id']);

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.not.contain('brandVariations');
        });
    });

    describe('searchUserSocials', () => {
        // Regression: influencer-pairing discovery leaked cross-brand accounts. Its sibling
        // searchUsers was brand-scoped during the Phase 5 isolation work but this one was
        // missed, so a niche dashboard paired its users against every brand's accounts.
        it('scopes results to the requesting brand when brandVariation is provided', () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })),
                },
            };
            const store = new UsersStore(mockStore);
            store.searchUserSocials('req-user-1', {
                limit: 50,
                offset: 0,
                brandVariation: 'habits',
            });

            const generatedSql = mockStore.read.query.args[0][0];
            // Must be table-qualified: this query joins socialSyncs, so a bare
            // "brandVariations" would be ambiguous if that table ever grows the column.
            expect(generatedSql).to.contain(`"main"."users"."brandVariations" @> '[{"brand":"habits"}]'::jsonb`);
        });

        it('omits the brand filter when brandVariation is not provided', () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })),
                },
            };
            const store = new UsersStore(mockStore);
            store.searchUserSocials('req-user-1', {
                limit: 50,
                offset: 0,
            });

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.not.contain('brandVariations');
        });
    });

    // A store-review / QA account must not be offered to real users as someone to connect with (#3073).
    describe('hideTestAccounts', () => {
        const filter = `NOT (COALESCE(main.users."accessLevels", '[]'::jsonb) @> '["user.test.account"]'::jsonb)`;
        const discoveryQueries: [string, (store: UsersStore, hideTestAccounts: boolean) => any][] = [
            ['searchUsers', (store, hideTestAccounts) => store.searchUsers('req-user-1', { hideTestAccounts })],
            ['searchUserSocials', (store, hideTestAccounts) => store.searchUserSocials('req-user-1', { hideTestAccounts })],
            ['findUsers', (store, hideTestAccounts) => store.findUsers({ ids: ['user-1'], hideTestAccounts })],
            ['findUsersByContactInfo', (store, hideTestAccounts) => store
                .findUsersByContactInfo([{ email: 'test@email.com' }], ['id'], 'habits', hideTestAccounts)],
        ];

        discoveryQueries.forEach(([name, run]) => {
            it(`${name} leaves test accounts out only when asked`, () => {
                const query = sinon.stub().resolves({ rows: [] });
                const store = new UsersStore({ read: { query } });
                run(store, true);
                run(store, false);

                expect(query.args[0][0]).to.contain(filter);
                expect(query.args[1][0]).to.not.contain('user.test.account');
            });
        });
    });

    describe('findUser', () => {
        it('finds user with variable username', () => {
            // The phone clause matches a candidate set rather than one exact string — see
            // `phoneNumberMatchCandidates`. '+3176665849' is not a parseable number, so
            // `normalizePhoneNumber` hands it back untouched and the set is just the two
            // compact spellings.
            const expected = `select * from "main"."users" where ("email" = 'test@email.com') or ("userName" = 'tests') or "phoneNumber" in ('+3176665849', '3176665849')`;
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.findUser({
                email: 'test@email.com',
                userName: 'tests',
                phoneNumber: '+3176665849',
            });

            expect(mockStore.read.query.args[0][0]).to.be.equal(expected);
        });

        it('normalizes email', () => {
            const expected = `select * from "main"."users" where ("email" = 'testabc@gmail.com')`;
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.findUser({
                email: 'test.a.b.c@gmail.com',
            });

            expect(mockStore.read.query.args[0][0]).to.be.equal(expected);
        });
    });

    // Should not allow updating email (for security purposes)
    describe('updatePasswordAndRevokeSessions', () => {
        // One statement, so there is no moment where the new password is live and the old
        // sessions still are, and nothing a concurrent change could interleave with.
        it('sets the hash, spends the one-time password and bumps tokenVersion in one UPDATE', () => {
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })),
                },
            };
            const store = new UsersStore(mockStore);
            store.updatePasswordAndRevokeSessions('user-1', 'new-hash');

            const sql = mockStore.write.query.args[0][0];
            expect(sql).to.match(/^update "main"\."users" set /);
            expect(sql).to.contain(`"password" = 'new-hash'`);
            expect(sql).to.contain(`"oneTimePassword" = NULL`);
            expect(sql).to.contain(`"tokenVersion" = "tokenVersion" + 1`);
            expect(sql).to.contain(`where "id" = 'user-1' returning *`);
        });

        it('refuses to run without a user id, rather than updating every row', () => {
            const store = new UsersStore({ write: { query: sinon.stub() } });

            expect(() => store.updatePasswordAndRevokeSessions('', 'new-hash')).to.throw();
        });
    });

    describe('revokeAllSessions', () => {
        it('bumps tokenVersion for one user and returns the new version', () => {
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })),
                },
            };
            const store = new UsersStore(mockStore);
            store.revokeAllSessions('user-1');

            const sql = mockStore.write.query.args[0][0];
            expect(sql).to.match(/^update "main"\."users" set /);
            expect(sql).to.contain(`"tokenVersion" = "tokenVersion" + 1`);
            expect(sql).not.to.contain('"password"');
            expect(sql).to.contain(`where "id" = 'user-1' returning "id", "tokenVersion"`);
        });

        it('refuses to run without a user id, rather than signing out every user', () => {
            const store = new UsersStore({ write: { query: sinon.stub() } });

            expect(() => store.revokeAllSessions('')).to.throw();
        });
    });

    describe('updateUser on a deactivation (#3880)', () => {
        const sqlFor = (settingsIsAccountSoftDeleted: any) => {
            const mockStore = { write: { query: sinon.stub().resolves({ rows: [] }) } };
            new UsersStore(mockStore).updateUser({ settingsIsAccountSoftDeleted, settingsBio: 'hi' }, { id: 'user-1' });
            return mockStore.write.query.args[0][0];
        };

        it('ends every session in the same statement', () => {
            const sql = sqlFor(true);

            expect(sql).to.contain('"settingsIsAccountSoftDeleted" = true');
            expect(sql).to.contain('"tokenVersion" = "tokenVersion" + 1');
        });

        it('also when the client sent the flag as text', () => {
            expect(sqlFor('true')).to.contain('"tokenVersion" = "tokenVersion" + 1');
        });

        it('leaves sessions alone on a reactivation and on any other save', () => {
            [false, null, undefined].forEach((value) => {
                expect(sqlFor(value)).not.to.contain('tokenVersion');
            });
        });
    });

    describe('updateUser', () => {
        it('only updates specific properties', () => {
            const expected = `update "main"."users" set "userName" = 'tests', "phoneNumber" = '+3176665849', "updatedAt" =`;
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.updateUser({
                email: 'test@email.com',
                userName: 'tests',
                createdAt: 'blah',
                phoneNumber: '+3176665849',
            }, {
                id: 5,
            });

            expect(mockStore.write.query.args[0][0].includes(expected)).to.be.equal(true);
        });

        // Guards against a host-timezone-dependent shift: knex renders a raw JS Date into the
        // Node process's local timezone with no offset, which Postgres then reads as UTC.
        // Asserting on the emitted SQL keeps this test meaningful regardless of the host's TZ.
        it('writes lastLoginAt as a UTC ISO-8601 literal', () => {
            const expected = `"lastLoginAt" = '2026-07-09T18:00:00.000Z'`;
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.updateUser({
                lastLoginAt: new Date('2026-07-09T18:00:00.000Z'),
            }, {
                id: 5,
            });

            expect(mockStore.write.query.args[0][0].includes(expected)).to.be.equal(true);
        });

        // Regression: the habits digest read `settingsPushHabitReminders` /
        // `settingsPushStreakAlerts` months before anything could write them, so the
        // mobile toggles built against those columns PUT the fields, got a 200, and had
        // the values dropped here. `false` is the only value that changes anything —
        // the digest mutes on an explicit `false` and treats null/undefined as "on" —
        // so a truthiness guard would have left the feature exactly as broken.
        it('writes an explicit false for the two habits push preferences', () => {
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.updateUser({
                settingsPushHabitReminders: false,
                settingsPushStreakAlerts: false,
            }, {
                id: 5,
            });

            const generatedSql = mockStore.write.query.args[0][0];
            expect(generatedSql.includes(`"settingsPushHabitReminders" = false`)).to.be.equal(true);
            expect(generatedSql.includes(`"settingsPushStreakAlerts" = false`)).to.be.equal(true);
        });

        it('writes an explicit false for the leaderboard race alerts preference', () => {
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.updateUser({ settingsPushLeaderboardAlerts: false }, { id: 5 });

            expect(mockStore.write.query.args[0][0].includes(`"settingsPushLeaderboardAlerts" = false`)).to.be.equal(true);
        });

        it('writes an explicit false for the mentions preference', () => {
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.updateUser({ settingsPushMentions: false }, { id: 5 });

            expect(mockStore.write.query.args[0][0].includes('"settingsPushMentions" = false')).to.be.equal(true);
        });

        it('omits the habits push preferences when they are not submitted', () => {
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            store.updateUser({
                userName: 'tests',
            }, {
                id: 5,
            });

            const generatedSql = mockStore.write.query.args[0][0];
            expect(generatedSql.includes('settingsPushHabitReminders')).to.be.equal(false);
            expect(generatedSql.includes('settingsPushStreakAlerts')).to.be.equal(false);
            expect(generatedSql.includes('settingsPushLeaderboardAlerts')).to.be.equal(false);
        });

        it('requires email or id', () => {
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            const update = () => store.updateUser({
                email: 'test@email.com',
                userName: 'tests',
                createdAt: 'blah',
                phoneNumber: '+3176665849',
            }, {});

            expect(update).to.throw('User ID or email is required to call updateUser');
        });
    });

    // Regression: `main.users.phoneNumber` holds mixed dialects because nothing normalizes on
    // write — `createUser`/`updateUser` store `req.body.phoneNumber` verbatim (compact E.164,
    // "+13175551234") while `updatePhoneVerification` stores the gateway's normalized display
    // format ("+1 317-555-1234"). These lookups previously normalized only the query side, so
    // they matched one dialect and silently missed the other. For passwordless sign-in — which
    // is enumeration-safe and therefore reports nothing when it finds nothing — that meant the
    // user simply never received an SMS.
    describe('phone number lookups', () => {
        const buildStore = () => {
            const mockStore = {
                read: {
                    query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })),
                },
            };

            return { mockStore, store: new UsersStore(mockStore) };
        };

        it('getAllByPhoneNumber matches a number stored as compact E.164', () => {
            const { mockStore, store } = buildStore();
            // What the gateway sends after canonicalization.
            store.getAllByPhoneNumber('+1 317-555-1234');

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.contain(`'+13175551234'`);
        });

        it('getAllByPhoneNumber still matches a number stored in display format', () => {
            const { mockStore, store } = buildStore();
            store.getAllByPhoneNumber('+13175551234');

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.contain(`'+1 317-555-1234'`);
        });

        it('getAllByPhoneNumber keeps excluding soft-deleted accounts', () => {
            const { mockStore, store } = buildStore();
            store.getAllByPhoneNumber('+13175551234');

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.contain('"settingsIsAccountSoftDeleted" = false');
        });

        it('getAllByPhoneNumber reads only the deactivated accounts when asked (#3849)', () => {
            const { mockStore, store } = buildStore();
            store.getAllByPhoneNumber('+13175551234', ['id'], true);

            expect(mockStore.read.query.args[0][0]).to.contain('"settingsIsAccountSoftDeleted" = true');
        });

        // The registration duplicate check. A miss here lets a second account onto a number
        // that already has one, so it has to see legacy compact-E.164 rows as well as the
        // canonical rows this store now writes.
        it('findUser matches both dialects when checking for a duplicate phone', () => {
            const { mockStore, store } = buildStore();
            store.findUser({ phoneNumber: '+13175551234' });

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.contain(`'+1 317-555-1234'`);
            expect(generatedSql).to.contain(`'+13175551234'`);
        });

        it('resolves an un-prefixed submission to both stored dialects', () => {
            const { mockStore, store } = buildStore();
            // `normalizePhoneNumber` returns "1 (317) 555-1234" for this input — no leading
            // `+` — so the compact candidate has to be derived rather than assumed.
            store.getAllByPhoneNumber('3175551234');

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.contain(`'+13175551234'`);
        });

        it('does not widen the match to a different handset', () => {
            const { mockStore, store } = buildStore();
            store.getAllByPhoneNumber('+13175551234');

            const generatedSql = mockStore.read.query.args[0][0];
            expect(generatedSql).to.not.contain('3175551235');
        });
    });

    // Writes are normalized so new rows stop diverging from the dialect the phone-verification
    // flow has always stored. The candidate matching above still has to cover legacy rows.
    describe('phone number normalization on write', () => {
        const buildWriteStore = () => {
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })),
                },
            };

            return { mockStore, store: new UsersStore(mockStore) };
        };

        it('createUser stores a compact E.164 submission in the canonical dialect', () => {
            const { mockStore, store } = buildWriteStore();
            store.createUser({
                accessLevels: '[]',
                email: 'test@email.com',
                hasAgreedToTerms: true,
                password: 'hashed',
                verificationCodes: '{}',
                phoneNumber: '+13175551234',
                userName: 'tester',
            });

            expect(mockStore.write.query.args[0][0]).to.contain(`'+1 317-555-1234'`);
        });

        it('updateUser stores a compact E.164 submission in the canonical dialect', () => {
            const { mockStore, store } = buildWriteStore();
            store.updateUser({ phoneNumber: '+13175551234' }, { id: 'user-1' });

            expect(mockStore.write.query.args[0][0]).to.contain(`'+1 317-555-1234'`);
        });

        // Apple SSO signups write this sentinel into `phoneNumber` (see createUserHelper).
        // `normalizePhoneNumber` returns unparseable input verbatim, which is what preserves it.
        it('passes the apple-sso sentinel through untouched', () => {
            const { mockStore, store } = buildWriteStore();
            store.createUser({
                accessLevels: '[]',
                email: 'test@email.com',
                hasAgreedToTerms: true,
                password: 'hashed',
                verificationCodes: '{}',
                phoneNumber: 'apple-sso',
                userName: 'tester',
            });

            expect(mockStore.write.query.args[0][0]).to.contain(`'apple-sso'`);
        });

        it('leaves an absent phone number absent rather than writing an empty string', () => {
            const { mockStore, store } = buildWriteStore();
            store.updateUser({ firstName: 'Test' }, { id: 'user-1' });

            expect(mockStore.write.query.args[0][0]).to.not.contain('phoneNumber');
        });
    });

    // Should not allow updating email (for security purposes)
    describe('deleteUsers', () => {
        it('requires email or id', () => {
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({})),
                },
            };
            const store = new UsersStore(mockStore);
            const delUser = () => store.deleteUsers({
                userName: 'tests',
                createdAt: 'blah',
                phoneNumber: '+3176665849',
            });

            expect(delUser).to.throw('User ID or email is required to call deleteUser');
        });
    });

    // What the handover keeps is covered on a real schema in deleteAccountSharedHabits.integration.test.ts.
    describe('deleteAccount', () => {
        const mockClient = (failOn?: RegExp, code = 'XX000', failures = Infinity) => {
            let failed = 0;
            return {
                query: sinon.stub().callsFake((sql: string) => {
                    if (failOn?.test(sql) && failed < failures) {
                        failed += 1;
                        return Promise.reject(Object.assign(new Error('query failed'), { code }));
                    }
                    return Promise.resolve({ rows: [{ id: 'user-1' }] });
                }),
                on: sinon.stub(),
                removeListener: sinon.stub(),
                release: sinon.stub(),
            };
        };
        const storeWith = (client: any) => new UsersStore({ write: { connect: () => Promise.resolve(client) } } as any);

        it('hands over shared habits before deleting the user, in one transaction', async () => {
            const client = mockClient();

            const deleted = await storeWith(client).deleteAccount('user-1');

            const statements = client.query.args.map(([sql]) => sql.trim());
            expect(deleted.deletedUser).to.deep.equal({ id: 'user-1' });
            expect(statements[0]).to.equal('BEGIN');
            expect(statements[statements.length - 2]).to.match(/^delete from "main"."users" where "id" = 'user-1'/);
            expect(statements[statements.length - 1]).to.equal('COMMIT');
            expect(client.release.calledOnce).to.equal(true);
        });

        it('deletes nothing when the handover fails', async () => {
            const client = mockClient(/UPDATE habits\.habit_goals/);

            const error = await storeWith(client).deleteAccount('user-1').catch((err) => err);

            const statements = client.query.args.map(([sql]) => sql.trim());
            expect(error.message).to.equal('query failed');
            expect(statements.some((sql) => sql.startsWith('delete from'))).to.equal(false);
            expect(statements[statements.length - 1]).to.equal('ROLLBACK');
            expect(client.release.calledOnce).to.equal(true);
        });

        it('tries once more after a deadlock', async () => {
            const once = mockClient(/UPDATE habits\.habit_goals/, '40P01', 1);
            expect((await storeWith(once).deleteAccount('user-1')).deletedUser).to.deep.equal({ id: 'user-1' });
            expect(once.release.calledTwice).to.equal(true);

            const always = mockClient(/UPDATE habits\.habit_goals/, '40P01');
            const error = await storeWith(always).deleteAccount('user-1').catch((err) => err);
            expect(error.code).to.equal('40P01');
            expect(always.release.calledTwice).to.equal(true);
        });
    });

    // main.users.deviceMobileFirebaseToken is NOT NULL DEFAULT ''. Writing null here
    // raised a not-null violation on every FCM NotRegistered callback, so dead tokens
    // were never cleared and kept being sent to.
    describe('clearDeviceToken', () => {
        it('clears to an empty string, never null, and only for the matching token', () => {
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })),
                },
            };
            const store = new UsersStore(mockStore);
            store.clearDeviceToken('user-1', 'dead-token');

            const generatedSql = mockStore.write.query.args[0][0];
            expect(generatedSql).to.contain(`"deviceMobileFirebaseToken" = ''`);
            expect(generatedSql).to.not.contain('"deviceMobileFirebaseToken" = NULL');
            expect(generatedSql).to.contain(`"deviceMobileFirebaseToken" = 'dead-token'`);
        });
    });

    // Regression: `now()::text` is not ISO 8601. Hermes cannot parse it, so the Habits companion
    // read the join date as missing and showed the account's whole age as "days together".
    describe('upsertBrandVariation', () => {
        it('writes firstSeenAt and lastSeenAt as ISO 8601', () => {
            const mockStore = {
                write: {
                    query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })),
                },
            };
            const store = new UsersStore(mockStore);
            store.upsertBrandVariation('user-1', 'habits');

            const generatedSql = mockStore.write.query.args[0][0];
            const isoNow = `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
            expect(generatedSql).to.contain(`'firstSeenAt', ${isoNow}`);
            expect(generatedSql).to.contain(`'lastSeenAt', ${isoNow}`);
            expect(generatedSql).to.contain(`'{lastSeenAt}', to_jsonb(${isoNow})`);
            expect(generatedSql).to.not.contain('now()::text');
        });
    });
});
