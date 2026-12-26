// On its own so tests can replace it: jsdom can't reload, and doesn't allow mocking `window.location`
const reloadPage = () => window.location.reload();

export default reloadPage;
