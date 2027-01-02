/* eslint-disable class-methods-use-this */
import axios from 'axios';
import { ILogLevel } from 'therr-js-utilities/constants';
import { getSearchQueryString } from 'therr-js-utilities/http';
import { ISearchQuery } from '../types';
import { IReportForumBody } from './ForumsService';

class MessagesService {
    sendAppLog = (data: { [key: string]: string }, logLevel?: ILogLevel) => {
        const url = `/messages-service/app-logs?logLevel=${logLevel || 'info'}`;

        return axios({
            method: 'post',
            url,
            data,
        }).catch((err) => console.log(`Failed to send app log likely due to bad connection: ${err.message}`));
    };

    searchDMs = (query: ISearchQuery) => {
        let queryString = getSearchQueryString(query);

        if (query.shouldCheckReverse) {
            queryString = `${queryString}&shouldCheckReverse=true`;
        }

        return axios({
            method: 'get',
            url: `/messages-service/direct-messages${queryString}`,
        });
    };

    searchMyDMs = (query: ISearchQuery) => {
        const queryString = getSearchQueryString(query);

        return axios({
            method: 'get',
            url: `/messages-service/direct-messages/me${queryString}`,
        });
    };

    /**
     * Sets, replaces or clears (`emoji: null`) the viewer's one reaction on a direct message.
     * Resolves with `{ directMessageId, reactions }` — the message's reactions as they now stand.
     */
    setDMReaction = (directMessageId: string, emoji: string | null) => axios({
        method: 'put',
        url: `/messages-service/direct-messages/${directMessageId}/reaction`,
        data: { emoji },
    });

    /** Reports one direct message. Resolves the same way when the viewer already reported it. */
    reportDirectMessage = (directMessageId: string, data: IReportForumBody = {}) => axios({
        method: 'post',
        url: `/messages-service/direct-messages/${directMessageId}/report`,
        data,
    });

    /** Reports one group message. Resolves the same way when the viewer already reported it. */
    reportForumMessage = (forumMessageId: string, data: IReportForumBody = {}) => axios({
        method: 'post',
        url: `/messages-service/forums-messages/${forumMessageId}/report`,
        data,
    });

    searchForumMessages = (forumId: string, query: ISearchQuery) => {
        const queryString = getSearchQueryString(query);

        return axios({
            method: 'get',
            url: `/messages-service/forums-messages/${forumId}${queryString}`,
        });
    };
}

export default new MessagesService();
