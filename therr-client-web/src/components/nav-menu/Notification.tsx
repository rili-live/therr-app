import * as React from 'react';
import { MantineButton } from 'therr-react/components/mantine';
import { INotification } from 'therr-react/types';
import { UserConnectionTypes } from 'therr-js-utilities/constants';

// Regular component props
interface INotificationProps {
    key: number;
    errorMessage?: string;
    isAnswering?: boolean;
    notification: INotification;
    handleConnectionRequestAction: any;
    handleSetRead: any;
}

const Notification: React.FunctionComponent<INotificationProps> = ({
    errorMessage,
    isAnswering,
    notification,
    handleConnectionRequestAction,
    handleSetRead,
}: INotificationProps) => {
    const notificationClassNames = `notification ${!notification.isUnread ? 'read' : 'unread'}`;

    if (notification.type === 'CONNECTION_REQUEST_RECEIVED') {
        // The buttons' group stops clicks: one on a disabled button would reach the row and mark it as read
        return (
            <div className={notificationClassNames} onClick={(e) => handleSetRead(e, notification)}>
                <div className="notification-content">
                    <span>{notification.message}</span>
                    {
                        notification.userConnection.requestStatus === UserConnectionTypes.PENDING
                        && <div className="action-buttons text-right" onClick={(e) => e.stopPropagation()}>
                            <MantineButton
                                id="deny_connection_request_button"
                                className="action-button"
                                disabled={isAnswering}
                                text="Deny"
                                onClick={(e) => handleConnectionRequestAction(e, notification, false)}
                                variant="outline"
                                size="compact-sm"
                            />
                            <MantineButton
                                id="accept_connection_request_button"
                                className="action-button"
                                disabled={isAnswering}
                                text="Accept"
                                onClick={(e) => handleConnectionRequestAction(e, notification, true)}
                                size="compact-sm"
                            />
                        </div>
                    }
                    {errorMessage && <p className="notification-error" role="alert">{errorMessage}</p>}
                </div>
            </div>
        );
    }

    return (
        <div className={notificationClassNames} onClick={(e) => handleSetRead(e, notification)}>
            <div className="notification-content">
                <span>{notification.message}</span>
            </div>
        </div>
    );
};

export default Notification;
