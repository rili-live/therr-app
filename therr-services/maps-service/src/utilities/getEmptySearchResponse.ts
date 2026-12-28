/**
 * The body of a search that can match nothing, in the shape the search handlers answer with.
 */
const getEmptySearchResponse = (itemsPerPage: unknown, pageNumber: unknown) => ({
    results: [],
    pagination: {
        totalItems: 0,
        itemsPerPage: Number(itemsPerPage),
        pageNumber: Number(pageNumber),
    },
});

export default getEmptySearchResponse;
