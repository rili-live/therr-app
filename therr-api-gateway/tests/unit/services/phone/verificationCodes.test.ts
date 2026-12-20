/**
 * Unit tests for one-time code generation and the per-destination-number SMS budget.
 *
 * Both exist to blunt specific attacks on the passwordless phone routes, and both fail
 * silently if they regress — a predictable code still looks like a code, and a missing budget
 * still sends. These assertions are the only thing that would notice.
 */
import { expect } from 'chai';
import {
    AUTH_SMS_MAX_SENDS_PER_NUMBER,
    AUTH_SMS_SEND_WINDOW_SECONDS,
    chargeExtendedSmsBudget,
    chargeGlobalSmsBudget,
    chargeSmsSendBudget,
    chargeUnattestedSmsBudget,
    chargeVerifiedSmsBudget,
    DEFAULT_SMS_VERIFIED_HOURLY_CAP,
    getSmsVerifiedHourlyCap,
    isRecentlyVerifiedSmsNumber,
    rememberVerifiedSmsNumber,
    SMS_VERIFIED_BUDGET_KEY,
    SMS_VERIFIED_NUMBER_SECONDS,
    verifiedSmsNumberKey,
    DEFAULT_SMS_GLOBAL_HOURLY_CAP,
    DEFAULT_SMS_UNATTESTED_HOURLY_CAP,
    generateVerificationCode,
    DEFAULT_SMS_EXTENDED_HOURLY_CAP,
    getSmsExtendedHourlyCap,
    getSmsGlobalHourlyCap,
    getSmsUnattestedHourlyCap,
    SMS_EXTENDED_BUDGET_KEY,
    SMS_GLOBAL_BUDGET_KEY,
    SMS_UNATTESTED_BUDGET_KEY,
} from '../../../../src/services/phone/verificationCodes';

/** In-memory stand-in for the counter half of the Redis client. */
const fakeStore = () => {
    const counters: Record<string, number> = {};
    const expiries: Record<string, number> = {};

    return {
        counters,
        expiries,
        incr: (key: string) => {
            counters[key] = (counters[key] || 0) + 1;
            return Promise.resolve(counters[key]);
        },
        // Mirrors Redis `EXPIRE key seconds NX`: sets a TTL only where none exists.
        expire: (key: string, seconds: number, mode: 'NX') => {
            if (mode === 'NX' && expiries[key] !== undefined) {
                return Promise.resolve(0);
            }
            expiries[key] = seconds;
            return Promise.resolve(1);
        },
    };
};

describe('generateVerificationCode', () => {
    it('always produces a 6-digit code', () => {
        for (let i = 0; i < 2000; i += 1) {
            const code = generateVerificationCode();

            expect(code).to.be.at.least(100000);
            expect(code).to.be.at.most(999999);
            expect(`${code}`).to.have.lengthOf(6);
        }
    });

    it('does not draw from a predictable sequence', () => {
        // A weak generator is not provable by sampling, but a *broken* one — a constant, a
        // counter, a stub left behind — is. This catches that class outright.
        const codes = new Set<number>();
        for (let i = 0; i < 1000; i += 1) {
            codes.add(generateVerificationCode());
        }

        // 1000 draws from 900k values collide rarely; anything under 900 distinct means the
        // source is not behaving like a uniform random draw.
        expect(codes.size).to.be.greaterThan(900);
    });

    it('is not affected by seeding Math.random', () => {
        // Guards the actual regression: reverting to Math.random would make codes derivable
        // from the engine's PRNG state.
        const original = Math.random;
        try {
            Math.random = () => 0.5;
            const codes = new Set<number>();
            for (let i = 0; i < 50; i += 1) {
                codes.add(generateVerificationCode());
            }

            expect(codes.size).to.be.greaterThan(1);
        } finally {
            Math.random = original;
        }
    });
});

describe('chargeSmsSendBudget', () => {
    it('allows exactly the allowance and then refuses', async () => {
        const store = fakeStore();
        const results: boolean[] = [];

        for (let i = 0; i < AUTH_SMS_MAX_SENDS_PER_NUMBER + 2; i += 1) {
            results.push(await chargeSmsSendBudget(store, 'phone-login-sends:+13175551234')); // eslint-disable-line no-await-in-loop
        }

        expect(results.slice(0, AUTH_SMS_MAX_SENDS_PER_NUMBER)).to.deep.equal(
            new Array(AUTH_SMS_MAX_SENDS_PER_NUMBER).fill(true),
        );
        expect(results.slice(AUTH_SMS_MAX_SENDS_PER_NUMBER)).to.deep.equal([false, false]);
    });

    it('sets the window TTL on the first send', async () => {
        const store = fakeStore();
        const key = 'phone-login-sends:+13175551234';

        await chargeSmsSendBudget(store, key);

        expect(store.expiries[key]).to.equal(AUTH_SMS_SEND_WINDOW_SECONDS);
    });

    it('never re-arms a TTL that is already running', async () => {
        // Re-arming on every send would let a steady trickle hold the window open forever,
        // turning a rate limit into a permanent block.
        const store = fakeStore();
        const key = 'phone-login-sends:+13175551234';

        await chargeSmsSendBudget(store, key);
        store.expiries[key] = 42; // stand in for a TTL partway through its countdown
        await chargeSmsSendBudget(store, key);

        expect(store.expiries[key]).to.equal(42);
    });

    it('repairs a missing TTL rather than leaving the key immortal', async () => {
        // A crash between INCR and EXPIRE would otherwise strand the counter with no TTL, and
        // since a spent budget makes /auth/start go silent, that number could never receive a
        // sign-in code again.
        const store = fakeStore();
        const key = 'phone-login-sends:+13175551234';

        await chargeSmsSendBudget(store, key);
        delete store.expiries[key]; // the TTL that the crash never got to set
        await chargeSmsSendBudget(store, key);

        expect(store.expiries[key]).to.equal(AUTH_SMS_SEND_WINDOW_SECONDS);
    });

    it('keeps counting once over budget, so pumping does not let the window lapse', async () => {
        const store = fakeStore();
        const key = 'phone-login-sends:+13175551234';

        for (let i = 0; i < AUTH_SMS_MAX_SENDS_PER_NUMBER + 3; i += 1) {
            await chargeSmsSendBudget(store, key); // eslint-disable-line no-await-in-loop
        }

        expect(store.counters[key]).to.equal(AUTH_SMS_MAX_SENDS_PER_NUMBER + 3);
    });

    it('budgets each phone number independently', async () => {
        const store = fakeStore();

        for (let i = 0; i < AUTH_SMS_MAX_SENDS_PER_NUMBER; i += 1) {
            await chargeSmsSendBudget(store, 'phone-login-sends:+13175551234'); // eslint-disable-line no-await-in-loop
        }

        expect(await chargeSmsSendBudget(store, 'phone-login-sends:+13175551234')).to.equal(false);
        expect(await chargeSmsSendBudget(store, 'phone-login-sends:+13175559999')).to.equal(true);
    });

    it('budgets sign-in and sign-up separately for the same number', async () => {
        const store = fakeStore();

        for (let i = 0; i < AUTH_SMS_MAX_SENDS_PER_NUMBER; i += 1) {
            await chargeSmsSendBudget(store, 'phone-login-sends:+13175551234'); // eslint-disable-line no-await-in-loop
        }

        expect(await chargeSmsSendBudget(store, 'phone-login-sends:+13175551234')).to.equal(false);
        expect(await chargeSmsSendBudget(store, 'phone-register-sends:+13175551234')).to.equal(true);
    });
});

describe('global SMS budget', () => {
    const originalCap = process.env.TWILIO_SMS_GLOBAL_HOURLY_CAP;

    afterEach(() => {
        if (originalCap === undefined) {
            delete process.env.TWILIO_SMS_GLOBAL_HOURLY_CAP;
        } else {
            process.env.TWILIO_SMS_GLOBAL_HOURLY_CAP = originalCap;
        }
    });

    it('falls back to the default cap when the override is unset or not a positive integer', () => {
        expect(getSmsGlobalHourlyCap(undefined)).to.equal(DEFAULT_SMS_GLOBAL_HOURLY_CAP);
        expect(getSmsGlobalHourlyCap('abc')).to.equal(DEFAULT_SMS_GLOBAL_HOURLY_CAP);
        expect(getSmsGlobalHourlyCap('0')).to.equal(DEFAULT_SMS_GLOBAL_HOURLY_CAP);
        expect(getSmsGlobalHourlyCap('250')).to.equal(250);
    });

    it('refuses once the hourly cap is spent, across every destination number', async () => {
        // Regression for the 2026-10-20/21 pumping run: thousands of distinct numbers from 151
        // IPs, each comfortably inside its own per-number and per-IP allowance.
        process.env.TWILIO_SMS_GLOBAL_HOURLY_CAP = '3';
        const store = fakeStore();

        expect(await chargeGlobalSmsBudget(store)).to.equal(true);
        expect(await chargeGlobalSmsBudget(store)).to.equal(true);
        expect(await chargeGlobalSmsBudget(store)).to.equal(true);
        expect(await chargeGlobalSmsBudget(store)).to.equal(false);
        expect(store.expiries[SMS_GLOBAL_BUDGET_KEY]).to.equal(60 * 60);
    });
});

describe('extended-tier SMS budget', () => {
    const originalCap = process.env.TWILIO_SMS_EXTENDED_HOURLY_CAP;

    afterEach(() => {
        if (originalCap === undefined) {
            delete process.env.TWILIO_SMS_EXTENDED_HOURLY_CAP;
        } else {
            process.env.TWILIO_SMS_EXTENDED_HOURLY_CAP = originalCap;
        }
    });

    it('defaults well below the global cap', () => {
        expect(getSmsExtendedHourlyCap(undefined)).to.equal(DEFAULT_SMS_EXTENDED_HOURLY_CAP);
        expect(DEFAULT_SMS_EXTENDED_HOURLY_CAP).to.be.lessThan(getSmsGlobalHourlyCap(undefined));
    });

    it('refuses once spent, on a counter separate from the global budget', async () => {
        process.env.TWILIO_SMS_EXTENDED_HOURLY_CAP = '2';
        const store = fakeStore();

        expect(await chargeExtendedSmsBudget(store)).to.equal(true);
        expect(await chargeExtendedSmsBudget(store)).to.equal(true);
        expect(await chargeExtendedSmsBudget(store)).to.equal(false);
        expect(store.expiries[SMS_EXTENDED_BUDGET_KEY]).to.equal(60 * 60);
        expect(store.counters[SMS_GLOBAL_BUDGET_KEY]).to.equal(undefined);
    });
});

describe('unattested (strict-lane) SMS budget', () => {
    const originalCap = process.env.TWILIO_SMS_UNATTESTED_HOURLY_CAP;

    afterEach(() => {
        if (originalCap === undefined) {
            delete process.env.TWILIO_SMS_UNATTESTED_HOURLY_CAP;
        } else {
            process.env.TWILIO_SMS_UNATTESTED_HOURLY_CAP = originalCap;
        }
    });

    it('defaults below the global cap, so scripts cannot spend the allowance attested installs share', () => {
        expect(getSmsUnattestedHourlyCap(undefined)).to.equal(DEFAULT_SMS_UNATTESTED_HOURLY_CAP);
        expect(DEFAULT_SMS_UNATTESTED_HOURLY_CAP).to.be.lessThan(getSmsGlobalHourlyCap(undefined));
    });

    it('refuses once spent, on a counter separate from the global and extended budgets', async () => {
        process.env.TWILIO_SMS_UNATTESTED_HOURLY_CAP = '1';
        const store = fakeStore();

        expect(await chargeUnattestedSmsBudget(store)).to.equal(true);
        expect(await chargeUnattestedSmsBudget(store)).to.equal(false);
        expect(store.expiries[SMS_UNATTESTED_BUDGET_KEY]).to.equal(60 * 60);
        expect(store.counters[SMS_GLOBAL_BUDGET_KEY]).to.equal(undefined);
        expect(store.counters[SMS_EXTENDED_BUDGET_KEY]).to.equal(undefined);
    });
});

describe('verified-number SMS allowance (#3130)', () => {
    const originalCap = process.env.TWILIO_SMS_VERIFIED_HOURLY_CAP;

    afterEach(() => {
        if (originalCap === undefined) {
            delete process.env.TWILIO_SMS_VERIFIED_HOURLY_CAP;
        } else {
            process.env.TWILIO_SMS_VERIFIED_HOURLY_CAP = originalCap;
        }
    });

    const verifiedStore = () => {
        const values: Record<string, string> = {};
        const store = fakeStore();

        return {
            ...store,
            values,
            exists: (key: string) => Promise.resolve(values[key] !== undefined ? 1 : 0),
            set: (key: string, value: string, _mode: 'EX', seconds: number) => {
                values[key] = value;
                store.expiries[key] = seconds;
                return Promise.resolve('OK');
            },
        };
    };

    it('remembers a verified number for the window, under one key for any dialect of it', async () => {
        const store = verifiedStore();

        expect(await isRecentlyVerifiedSmsNumber(store, '+13175551234')).to.equal(false);
        await rememberVerifiedSmsNumber(store, '+13175551234');

        expect(await isRecentlyVerifiedSmsNumber(store, '+13175551234')).to.equal(true);
        expect(await isRecentlyVerifiedSmsNumber(store, '+1 317-555-1234')).to.equal(true);
        expect(await isRecentlyVerifiedSmsNumber(store, '+13175559999')).to.equal(false);
        expect(store.expiries[verifiedSmsNumberKey('+13175551234')]).to.equal(SMS_VERIFIED_NUMBER_SECONDS);
    });

    it('never remembers or matches an empty number', async () => {
        const store = verifiedStore();

        await rememberVerifiedSmsNumber(store, '');
        expect(Object.keys(store.values)).to.deep.equal([]);
        expect(await isRecentlyVerifiedSmsNumber(store, '')).to.equal(false);
    });

    it('is still a ceiling, on a counter the global budget never touches', async () => {
        expect(getSmsVerifiedHourlyCap('')).to.equal(DEFAULT_SMS_VERIFIED_HOURLY_CAP);
        process.env.TWILIO_SMS_VERIFIED_HOURLY_CAP = '1';
        const store = fakeStore();

        expect(await chargeVerifiedSmsBudget(store)).to.equal(true);
        expect(await chargeVerifiedSmsBudget(store)).to.equal(false);
        expect(store.expiries[SMS_VERIFIED_BUDGET_KEY]).to.equal(60 * 60);
        expect(store.counters[SMS_GLOBAL_BUDGET_KEY]).to.equal(undefined);
    });

    it('is unaffected by a pumping run that spends the global budget', async () => {
        process.env.TWILIO_SMS_GLOBAL_HOURLY_CAP = '2';
        const store = fakeStore();

        await chargeGlobalSmsBudget(store);
        await chargeGlobalSmsBudget(store);
        expect(await chargeGlobalSmsBudget(store)).to.equal(false);
        expect(await chargeVerifiedSmsBudget(store)).to.equal(true);
        delete process.env.TWILIO_SMS_GLOBAL_HOURLY_CAP;
    });
});
