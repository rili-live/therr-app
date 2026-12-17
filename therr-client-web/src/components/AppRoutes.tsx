import * as React from 'react';
import { useRoutes } from 'react-router-dom';
import getRoutes from '../routes';

const Routes = ({ initMessaging, isAuthorized }) => (
    useRoutes(
        getRoutes({
            onInitMessaging: initMessaging,
            isAuthorized,
        }),
    )
);

// No Suspense boundary here: lazy routes carry their own (see lazyLoad in routes/index.tsx),
// so the server-rendered pages hydrate in one pass.
const AppRoutes = (props) => <Routes {...props} />;

export default AppRoutes;
