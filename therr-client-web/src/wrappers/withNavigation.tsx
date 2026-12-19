/* eslint-disable arrow-body-style */
import * as React from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

const withNavigation = (Component: any) => {
    return (props: any): any => {
        const routeLocation = useLocation();

        return (
            <Component
                {...props}
                routeParams={useParams()}
                location={routeLocation}
                // Components whose redux props include a `location` (the user's coordinates) lose
                // the router's under that name, so it is passed again here.
                routeLocation={routeLocation}
                navigation={{
                    navigate: useNavigate(),
                }}
            />
        );
    };
};

export default withNavigation;
