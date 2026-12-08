# Claude Code Instructions - therr-react

> ⚠️ **Shared code — only edit from the `general` branch. Niche branches cannot deploy.**
> Changes under `therr-public-library/` committed to a `niche/*` branch will never reach production. See root `CLAUDE.md` → "Deployment reality".

## Package Overview

- **Type**: Shared React library
- **Purpose**: Components, Redux state, API services shared between web and mobile
- **Consumers**: therr-client-web, therr-client-web-dashboard, TherrMobile

## Directory Structure

```
src/
├── components/
│   ├── forms/              # Form inputs with validation
│   │   ├── Input.tsx
│   │   ├── ButtonPrimary.tsx
│   │   ├── CheckBox.tsx
│   │   └── ...
│   ├── routing/            # Auth-aware route components
│   │   ├── AuthRoute.tsx
│   │   └── RedirectWithStatus.tsx
│   ├── AccessControl.tsx   # Permission-based rendering
│   └── PaginationControls.tsx
├── redux/
│   ├── actions/            # Async action creators
│   │   ├── UsersActions.ts
│   │   ├── ContentActions.ts
│   │   ├── CampaignActions.ts
│   │   ├── Habits.ts       # HABITS: Goals, pacts, checkins, streaks
│   │   └── ...
│   └── reducers/           # State reducers
│       ├── user.ts
│       ├── content.ts
│       ├── habits.ts       # HABITS: State for habits feature
│       └── index.ts        # combineReducers
├── services/               # API service clients
│   ├── UsersService.ts
│   ├── MapsService.ts
│   ├── MessagesService.ts
│   ├── HabitGoalsService.ts    # HABITS: Habit templates/goals
│   ├── PactsService.ts         # HABITS: Accountability pacts
│   ├── HabitCheckinsService.ts # HABITS: Daily check-ins
│   ├── StreaksService.ts       # HABITS: Streak tracking
│   └── ...
├── types/                  # TypeScript definitions
│   └── redux/              # State shape types
├── constants/              # Validation rules
├── svg-icons/              # SVG icon library
├── wrappers/               # HOCs
└── index.js                # Export configuration
```

## Key Patterns

### Redux Actions

Actions are classes with methods that dispatch async thunks:

```typescript
import { UsersActions } from 'therr-react/redux/actions';

// Actions receive socket instance for real-time updates
const usersActions = new UsersActions(socketIO);

// In component
dispatch(usersActions.login(credentials));
dispatch(usersActions.search({ query: 'john' }));
```

### Redux Reducers

Combined reducer factory for consistent state shape:

```typescript
import getCombinedReducers from 'therr-react/redux/reducers';

// Returns combined reducer with: user, content, map, notifications, etc.
const rootReducer = getCombinedReducers();
```

### API Services

Singleton service classes using axios:

```typescript
import { UsersService, MapsService } from 'therr-react/services';

// Services export singleton instances
UsersService.authenticate(credentials);
MapsService.searchSpaces({ query: 'coffee' });
```

### Form Components

Class components with built-in validation:

```typescript
import { Input, ButtonPrimary } from 'therr-react/components';

<Input
    type="email"
    validations={['email', 'isRequired']}
    onChange={handleChange}
/>
```

Available validations: `email`, `isRequired`, `lettersOnly`, `numbersOnly`, `password`, `mobilePhoneNumber`

### Access Control

Render components conditionally based on user access:

```typescript
import { AccessControl } from 'therr-react/components';
import { AccessCheckType } from 'therr-react/types';

<AccessControl
    isAuthorized={isAdmin}
    publicComponent={<LoginPrompt />}
>
    <AdminPanel />
</AccessControl>
```

### Auth Routes (Web)

Protected routes with redirect:

```typescript
import { AuthRoute } from 'therr-react/components/routing';

<AuthRoute
    path="/dashboard"
    isAuthorized={user.isAuthenticated}
    redirectPath="/login"
>
    <Dashboard />
</AuthRoute>
```

## State Shape

Key state slices:

```typescript
interface IUserState {
    details: IUser;
    settings: IUserSettings;
    isAuthenticated: boolean;
    achievements: Record<string, IAchievement>;
    thoughts: IThought[];
}

interface IContentState {
    areas: IArea[];
    events: IEvent[];
    thoughts: IThought[];
    activeMoments: IMoment[];
}

interface IMapState {
    spaces: ISpace[];
    searchResults: ISearchResult[];
}

interface IHabitsState {
    habitGoals: IHabitGoal[];
    templates: IHabitGoal[];
    pacts: IPact[];
    activePacts: IPact[];
    pendingInvites: IPact[];
    checkins: IHabitCheckin[];
    todayCheckins: IHabitCheckin[];
    streaks: IStreak[];
    activeStreaks: IStreak[];
    milestones: IStreakHistory[];
    isLoading: boolean;
}
```

## Build & Distribution

- Built via webpack into `/lib/` directory
- UMD modules for web and React Native compatibility
- CSS bundled for form components

```bash
npm run build        # Production build
npm run build:dev    # Development build
npm run build:watch  # Watch mode
```

### Import Patterns

```typescript
// Components
import { Input, ButtonPrimary } from 'therr-react/components';

// Redux
import { UsersActions } from 'therr-react/redux/actions';
import getCombinedReducers from 'therr-react/redux/reducers';

// Services
import { UsersService } from 'therr-react/services';

// Types
import { IUserState, AccessCheckType } from 'therr-react/types';
```

## Adding New Features

### New Action Class

```typescript
// src/redux/actions/NewFeatureActions.ts
export default class NewFeatureActions {
    constructor(socketIO?) {
        this.socketIO = socketIO;
    }

    fetch = (params) => (dispatch) => {
        dispatch({ type: 'FETCH_PENDING' });
        return NewFeatureService.fetch(params)
            .then((response) => {
                dispatch({ type: 'FETCH_SUCCESS', data: response.data });
            });
    };
}

// Export from src/redux/actions/index.ts
```

### New Service

```typescript
// src/services/NewFeatureService.ts
class NewFeatureService {
    fetch(params) {
        return axios.get('/api/new-feature', { params });
    }
}

export default new NewFeatureService();

// Export from src/services/index.ts
```

## Important Notes

- **Platform agnostic**: Components must work in both React (web) and React Native contexts, or have platform variants
- **Immer**: Redux reducers use `immer` (curried `produce`) for immutable state updates
- **Storage abstraction**: Supports localStorage (web) and AsyncStorage (mobile)
- Changes require rebuilding consuming packages (web, dashboard, mobile)
- **Socket handshake query**: must carry `brandVariation` and `platform` alongside the token (`buildLoginSocketQuery` in `actions/Users.ts`), and the socket must reconnect after every token refresh (mobile: `reconnectSocketWithToken` in `socket-io-middleware.ts`). Without the brand, websocket-service falls back to `therr` and writes niche DMs under the wrong brand; with a stale token it gets UNAUTHORIZED, never reconnects, and drops sends silently

### Adding a new Redux types slice (barrel re-export rule)

When you add a new state slice under `src/types/redux/<slice>.ts` (e.g. `network.ts`), you MUST re-export its public symbols from **both** barrels:

1. `src/types/redux/index.ts` — the inner barrel (consumed as `therr-react/types/redux`)
2. `src/types/index.ts` — the outer barrel (consumed as `therr-react/types`)

Leaving the outer barrel out silently works in code that happens to import from the inner path, but breaks any consumer importing from `therr-react/types` — mobile `networkService.ts` hit exactly this when `NetworkActionTypes` was only in the inner barrel. The typecheck error is clear but only surfaces after a rebuild of the lib.

Then rebuild so dependent packages (web, dashboard, mobile) pick up the updated `.d.ts`: `npm run pr:build:therr-react` from repo root.

## Code Quality

Before completing code changes, run linting and fix all errors:

```bash
npx eslint src/**/*.ts src/**/*.tsx --fix   # Auto-fix issues
npx eslint src/**/*.ts src/**/*.tsx         # Verify no errors remain
```

See root `CLAUDE.md` for full code quality requirements.
