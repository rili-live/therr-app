import { expect } from 'chai';
import { maskUnsafeText } from '../../src/utilities/contentSafety';

describe('Content Safety Utility', () => {
    describe('maskUnsafeText', () => {
        it('masks only the objectionable words and keeps spacing and punctuation', () => {
            expect(maskUnsafeText('Well,  shit. FUCKING  great!')).to.equal('Well,  ****. *******  great!');
        });

        it('leaves ordinary words alone', () => {
            const texts = ['Oh god, what the hell', "On se voit aujourd'hui", 'Scunthorpe class assessment', 'pawn to e4'];
            texts.forEach((text) => expect(maskUnsafeText(text)).to.equal(text));
        });

        it('leaves emoji, non-Latin and empty text as it is', () => {
            ['😀😀', '你好', ''].forEach((text) => expect(maskUnsafeText(text)).to.equal(text));
            expect(maskUnsafeText(undefined)).to.equal(undefined);
        });

        it('does not break links or mentions', () => {
            const text = 'see https://example.com/shit and @shit_happens';
            expect(maskUnsafeText(text)).to.equal(text);
        });
    });
});
