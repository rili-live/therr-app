import * as React from 'react';
import { ButtonPrimary } from 'therr-react/components';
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
                <span>{notification.message}</span>
                {
                    notification.userConnection.requestStatus === UserConnectionTypes.PENDING
                    && <div className="action-buttons text-right" onClick={(e) => e.stopPropagation()}>
                        <ButtonPrimary
                            id="deny_connection_request_button"
                            className="action-button"
                            disabled={isAnswering}
                            name="Deny"
                            text="Deny"
                            onClick={(e) => handleConnectionRequestAction(e, notification, false)}
                            buttonType="primary"
                        />
                        <ButtonPrimary
                            id="accept_connection_request_button"
                            className="action-button"
                            disabled={isAnswering}
                            name="Accept"
                            text="Accept"
                            onClick={(e) => handleConnectionRequestAction(e, notification, true)}
                            buttonType="primary"
                        />
                    </div>
                }
                {errorMessage && <p className="notification-error text-danger" role="alert">{errorMessage}</p>}
            </div>
        );
    }

    return (
        <div className={notificationClassNames} onClick={(e) => handleSetRead(e, notification)}>
            <span>{notification.message}</span>
        </div>
    );
};

export default Notification;
