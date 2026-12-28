/**
 * The room that holds every verified socket of one person, on any device and in either app.
 *
 * Only for finding those sockets on the server. The id must come from the verified token, and nothing
 * joins it on a client's request (`joinRoom` always adds the brand and `FORUM:` to a room id).
 */
const getUserRoomKey = (userId: string) => `USER:${userId}`;

export default getUserRoomKey;
