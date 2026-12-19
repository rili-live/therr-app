/**
 * @jest-environment jsdom
 */
import serializeJsonLd from '../serializeJsonLd';

describe('serializeJsonLd', () => {
    it('cannot be closed early by a script tag in user-supplied text', () => {
        const output = serializeJsonLd({ name: 'Cafe</script><script>alert(1)</script>', review: [{ reviewBody: '<!--<script>' }] });

        expect(output).not.toContain('<');
    });

    it('parses back to the same value', () => {
        const schema = { '@type': 'Restaurant', name: 'Tom & Jerry\'s <3 "Diner"', image: ['https://example.com/a.jpg'] };

        expect(JSON.parse(serializeJsonLd(schema))).toEqual(schema);
    });
});
