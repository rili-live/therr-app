import connection, { IConnection } from './connection';
import CategoriesStore from './CategoriesStore';
import DirectMessageReactionsStore from './DirectMessageReactionsStore';
import DirectMessagesStore from './DirectMessagesStore';
import ForumsStore from './ForumsStore';
import ForumMessagesStore from './ForumMessagesStore';
import ForumReadStatesStore from './ForumReadStatesStore';
import ForumReportsStore from './ForumReportsStore';
import MessageReportsStore from './MessageReportsStore';

class Store {
    db: IConnection;

    categories: CategoriesStore;

    directMessages: DirectMessagesStore;

    directMessageReactions: DirectMessageReactionsStore;

    forums: ForumsStore;

    forumMessages: ForumMessagesStore;

    forumReadStates: ForumReadStatesStore;

    forumReports: ForumReportsStore;

    messageReports: MessageReportsStore;

    constructor(dbConnection) {
        this.db = dbConnection;

        this.categories = new CategoriesStore(this.db);
        this.directMessages = new DirectMessagesStore(this.db);
        this.directMessageReactions = new DirectMessageReactionsStore(this.db);
        this.forums = new ForumsStore(this.db);
        this.forumMessages = new ForumMessagesStore(this.db);
        this.forumReadStates = new ForumReadStatesStore(this.db);
        this.forumReports = new ForumReportsStore(this.db);
        this.messageReports = new MessageReportsStore(this.db);
    }
}

export default new Store(connection);
