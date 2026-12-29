import * as React from 'react';
import { Alert, Anchor, Text } from '@mantine/core';
import { SpaceBusinessStatuses } from 'therr-js-utilities/constants';

interface ISpaceStatusNoticeProps {
    businessStatus?: string | null;
    onReportWrong: () => void;
    translate: (key: string, params?: any) => string;
}

/** Tells visitors when others have agreed that a space has closed or its listing is out of date. */
const SpaceStatusNotice: React.FC<ISpaceStatusNoticeProps> = ({ businessStatus, onReportWrong, translate }) => {
    if (businessStatus !== SpaceBusinessStatuses.CLOSED && businessStatus !== SpaceBusinessStatuses.OUTDATED) {
        return null;
    }

    return (
        <Alert
            color={businessStatus === SpaceBusinessStatuses.CLOSED ? 'red' : 'orange'}
            radius="md"
            title={translate(`pages.viewSpace.statusNotice.${businessStatus}.title`)}
        >
            <Text size="sm">{translate(`pages.viewSpace.statusNotice.${businessStatus}.body`)}</Text>
            <Anchor component="button" type="button" size="sm" onClick={onReportWrong}>
                {translate('pages.viewSpace.statusNotice.reportWrong')}
            </Anchor>
        </Alert>
    );
};

export default SpaceStatusNotice;
