import * as React from 'react';

interface IClientOnlyProps {
    children: React.ReactNode;
    fallback?: React.ReactNode;
}

/**
 * Renders `fallback` on the server and on the client's first render, and `children` only
 * once mounted in the browser.
 *
 * For browser-only pieces of a server-rendered page (#3530), such as the Leaflet map.
 * `typeof window` cannot tell the two apart here: server-client.tsx defines a stub
 * `window` global, so a check on it is true during renderToString as well. Waiting for
 * mount also keeps the first client render equal to the server's, which hydrateRoot needs.
 */
const ClientOnly = ({ children, fallback = null }: IClientOnlyProps) => {
    const [hasMounted, setHasMounted] = React.useState(false);

    React.useEffect(() => {
        setHasMounted(true);
    }, []);

    return <>{hasMounted ? children : fallback}</>;
};

export default ClientOnly;
