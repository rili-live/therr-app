import { GroupRequestStatuses } from 'therr-js-utilities/constants';
import { internalRestRequest, InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import * as globalConfig from '../../../../global-config';

const baseUsersServiceRoute = globalConfig[process.env.NODE_ENV || 'development'].baseUsersServiceRoute;

const READER_STATUSES = [GroupRequestStatuses.APPROVED, GroupRequestStatuses.PENDING];

/**
 * The groups the caller belongs to or is invited to: the same people messages-service lets read a
 * private group (`getForumAccess`). Each row's own `id` is the membership's, not the group's.
 */
export const getReadableGroupIds = (headers: InternalConfigHeaders): Promise<string[]> => internalRestRequest({
    headers,
}, {
    method: 'get',
    url: `${baseUsersServiceRoute}/users-groups`,
}).then(({ data: result }) => (result?.userGroups || [])
    .filter((userGroup) => READER_STATUSES.includes(userGroup.status))
    .map((userGroup) => userGroup.groupId));

export default (groupId: string, headers: InternalConfigHeaders) => getReadableGroupIds(headers)
    .then((groupIds) => groupIds.includes(groupId))
    .catch((err) => {
        if (err?.response?.data?.statusCode === 403) {
            return false;
        }
        throw err;
    });
