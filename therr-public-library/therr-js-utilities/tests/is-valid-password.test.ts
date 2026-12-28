import { expect } from 'chai';
import { PasswordRegex } from '../src/constants';
import isValidPassword from '../src/is-valid-password';

// The server checks isValidPassword; the mobile app and the dashboard check PasswordRegex
const rules: [string, (password: string) => boolean][] = [
    ['isValidPassword', isValidPassword],
    ['PasswordRegex', (password) => PasswordRegex.test(password)],
];

rules.forEach(([name, isAccepted]) => {
    describe(name, () => {
        it('accepts any symbol', () => {
            [...'!@#$%^&*-_.,?+=/\\|~`\'"()[]{}<>:;£€'].forEach((symbol) => {
                expect(isAccepted(`Abcdefg1${symbol}`), symbol).to.equal(true);
            });
        });

        it('accepts a password suggested by Safari', () => {
            expect(isAccepted('tyqmax-3sepXe-nobxyw')).to.equal(true);
        });

        it('accepts capitals only, since no message asks for a lowercase letter', () => {
            expect(isAccepted('ABCDEFG1!')).to.equal(true);
        });

        it('still needs a symbol, a number, an uppercase letter and 8 characters', () => {
            ['Abcdefg12', 'Abcdefg1 ', 'Abcdefg--', 'abcdefg1-', 'Abcde1-', ''].forEach((password) => {
                expect(isAccepted(password), password).to.equal(false);
            });
        });
    });
});
