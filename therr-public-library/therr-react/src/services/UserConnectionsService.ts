/* eslint-disable class-methods-use-this */
import axios from 'axios';
import { getSearchQueryString } from 'therr-js-utilities/http';
import { ISearchQuery } from '../types';

interface ICreateConnectionBody {
    requestingUserId: number;
    requestingUserEmail?: string;
    requestingUserFirstName?: string;
    requestingUserLastName?: string;
    acceptingUserEmail?: string;
    acceptingUserPhoneNumber?: string;
}

interface IInviteConnectionsBody {
    requestingUserId: number;
    requestingUserEmail?: string;
    requestingUserFirstName?: string;
    requestingUserLastName?: string;
    inviteList: {
        email?: string;
        phoneNumber?: string;
    }[]
}

interface IUpdateConnectionBody {
    interactionCount?: number;
    isConnectionBroken?: boolean;
    requestStatus?: string;
}

class UserConnectionsService {
    create = (data: ICreateConnectionBody) => axios({
        method: 'post',
        url: '/users-service/users/connections',
        data,
    });

    invite = (data: IInviteConnectionsBody) => axios({
        method: 'post',
        url: '/users-service/users/connections/multi-invite',
        data,
    });

    findPeopleYouKnow = (data: any) => axios({
        method: 'post',
        url: '/users-service/users/connections/find-people',
        data,
    });

    update = (otherUserId: string, data: IUpdateConnectionBody) => axios({
        method: 'put',
        url: '/users-service/users/connections',
        data: {
            ...data,
            otherUserId,
        },
    });

    updateType = (otherUserId: number, type: 1 | 2 | 3 | 4 | 5) => axios({
        method: 'put',
        url: '/users-service/users/connections/type',
        data: {
            type,
            otherUserId,
        },
    });

    search = (query: ISearchQuery) => {
        let queryString = getSearchQueryString(query);
        if (query.shouldCheckReverse) {
            queryString = `${queryString}&shouldCheckReverse=true`;
        }
        if (query.withMedia) {
            queryString = `${queryString}&withMedia=true`;
        }
        return axios({
            method: 'get',
            url: `/users-service/users/connections${queryString}`,
        });
    };
}

export default new UserConnectionsService();
