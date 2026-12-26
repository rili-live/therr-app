import { joinRoom, leaveRoom } from './rooms';
import { login, logout, markAwayOnDisconnect } from './auth';
import updateSession from './sessions';
import { relayDirectMessageReaction, sendDirectMessage, sendForumMessage } from './messages';
import updateNotification from './notifications';
import { sendReactionPushNotification } from './reactions';
import { createConnection, updateConnection, loadActiveConnections } from './userConnections';

export {
    // Auth
    login,
    logout,
    markAwayOnDisconnect,

    // Sessions
    updateSession,

    // Rooms
    joinRoom,
    leaveRoom,

    // Messages
    relayDirectMessageReaction,
    sendDirectMessage,
    sendForumMessage,

    // Notifications
    updateNotification,

    // Reactions
    sendReactionPushNotification,

    // Connections
    createConnection,
    updateConnection,
    loadActiveConnections,
};
