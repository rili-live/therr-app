/**
 * Serializes a schema.org object for a `<script type="application/ld+json">` block.
 *
 * The views print these with triple braces, so Handlebars does not escape them, and plain
 * JSON.stringify leaves `<` alone: a space named `</script><script>…` would close the block and
 * run. `\u003c` is the same character to any JSON parser, so crawlers read an unchanged value.
 */
const serializeJsonLd = (schema: any): string => JSON.stringify(schema).replace(/</g, '\\u003c');

export default serializeJsonLd;
