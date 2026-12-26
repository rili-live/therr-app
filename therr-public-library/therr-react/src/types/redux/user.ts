type IAccessLevel = Array<string>;

export type IMobileThemeName = 'light' | 'dark' | 'retro';

/**
 * Which algorithm ranks the user's content stream. Mirrors ContentAlgorithms in
 * therr-js-utilities `content-ranking`, restated here so this package (which is consumed by
 * both web and mobile) does not take a value import purely for a string union.
 *
 * 'wander' is intentionally present: the column can already hold it, so anything reading the
 * setting must be able to describe it. Only 'pulse' and 'focus' are user-selectable today —
 * SELECTABLE_CONTENT_ALGORITHMS is the authority on that, enforced at the API gateway.
 */
export type IContentAlgorithmName = 'pulse' | 'focus' | 'wander';

// Multi-app auth: which Therr-family apps a given user is active in. The backend appends to this
// array on every successful login under a given x-brand-variation. Used by the AccountCenter to
// render "Apps in your Therr account" and to gate cross-app handoff offers.
export interface IBrandMembership {
  brand: string;
  firstSeenAt: string;
  lastSeenAt: string;
  isActive: boolean;
}

export interface IUser {
  accessLevels: IAccessLevel;
  createdAt?: string;
  id: string;
  idToken: string;
  email: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  userName: string;
  media?: any;
  settingsTherrCoinTotal?: any;
  brandVariations?: IBrandMembership[];
  [key: string]: any;
}

export interface IUserSettings {
  locale: string;
  mobileThemeName: IMobileThemeName;
  // Keeps its DB column name through to redux, unlike settingsThemeName -> mobileThemeName.
  // That rename is the exception here; most settings pass straight through.
  settingsContentAlgorithm?: IContentAlgorithmName;
  navigationTourCount?: number;
  settingsTherrCoinTotal?: any;
  // Friends with Habits reminder settings, read by the users-service habits digest. The two
  // booleans mute only on an explicit `false`; the two times are Postgres `time` strings
  // ('HH:MM:SS') or null for "use the default".
  settingsPushHabitReminders?: boolean | null;
  settingsPushStreakAlerts?: boolean | null;
  // Leaderboard race alerts (rank lost / podium within reach); also mutes only on `false`.
  settingsPushLeaderboardAlerts?: boolean | null;
  // Tagged with @username in a post, reply or repost; also mutes only on `false`.
  settingsPushMentions?: boolean | null;
  settingsPreferredReminderTime?: string | null;
  settingsPreferredEveningReminderTime?: string | null;
  [key: string]: any;
}

export interface ISocketDetails {
  userName?: string;
  currentRoom?: string;
  session?: any;
}

export interface IAchievementsState { [key: string]: any }

export interface IUserState {
  achievements: IAchievementsState;
  details: IUser;
  settings: IUserSettings;
  socketDetails: ISocketDetails;
  isAuthenticated: boolean;
  userInView: IUser;
  thoughts: any;
  myThoughts: any;
  users: any;
  usersMightKnow: any;
  influencerPairings: any;
  myUserGroups: any;
}

export enum UserActionTypes {
  GET_MY_ACHIEVEMENTS = 'GET_MY_ACHIEVEMENTS',
  UPDATE_MY_ACHIEVEMENTS = 'UPDATE_MY_ACHIEVEMENTS',
  GET_USER = 'GET_USER',
  GET_USERS = 'GET_USERS',
  GET_USERS_REFETCH = 'GET_USERS_REFETCH',
  GET_USERS_UPDATE = 'GET_USERS_UPDATE',
  GET_USERS_PAIRINGS = 'GET_USERS_PAIRINGS',
  LOGIN = 'LOGIN',
  UPDATE_USER_TOUR = 'UPDATE_USER_TOUR',
  UPDATE_USER_FTUI = 'UPDATE_USER_FTUI',
  UPDATE_USER_POINTS = 'UPDATE_USER_POINTS',
  UPDATE_USER_IN_VIEW = 'UPDATE_USER_IN_VIEW',
  THOUGHT_CREATED = 'THOUGHT_CREATED',
  GET_THOUGHT_DETAILS = 'GET_THOUGHT_DETAILS',
  GET_THOUGHTS = 'GET_THOUGHTS',
  GET_MY_THOUGHTS = 'GET_MY_THOUGHTS',
  THOUGHT_DELETED = 'THOUGHT_DELETED',
  USER_GROUP_CREATED = 'USER_GROUP_CREATED',
  USER_GROUP_UPDATED = 'USER_GROUP_UPDATED',
  USER_GROUP_DELETED = 'USER_GROUP_DELETED',
  GET_USER_GROUPS = 'GET_USER_GROUPS',
  GET_USER_INTERESTS = 'GET_USER_INTERESTS',
  USER_INTERESTS_UPDATED = 'USER_INTERESTS_UPDATED',
}
