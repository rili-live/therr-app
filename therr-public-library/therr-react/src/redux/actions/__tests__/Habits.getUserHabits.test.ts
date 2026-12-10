jest.mock('axios', () => ({
    __esModule: true,
    default: jest.fn(),
}));

// eslint-disable-next-line import/first
import axios from 'axios';
// eslint-disable-next-line import/first
import HabitActions from '../Habits';
// eslint-disable-next-line import/first
import { HabitsActionTypes } from '../../../types/redux/habits';

/**
 * Rest days and weekly targets are decided by the service for the user's own "today", which it can
 * only work out from the device zone when the account has none saved.
 */
describe('HabitActions.getUserHabits', () => {
    const mockAxios = axios as unknown as jest.Mock;
    const data = { userHabits: [{ id: 'uh-1' }] };
    const requestedUrl = () => mockAxios.mock.calls[0][0].url;

    beforeEach(() => {
        mockAxios.mockReset();
        mockAxios.mockResolvedValue({ data });
    });

    it('sends the device zone, encoded, next to the status', async () => {
        const dispatch = jest.fn();

        await HabitActions.getUserHabits('active', 'Pacific/Auckland')(dispatch);

        expect(requestedUrl()).toBe('/users-service/habits/user-habits?status=active&timeZone=Pacific%2FAuckland');
        expect(dispatch).toHaveBeenCalledWith({ type: HabitsActionTypes.GET_USER_HABITS, data });
    });

    it('sends the zone without a status', async () => {
        await HabitActions.getUserHabits(undefined, 'Pacific/Auckland')(jest.fn());

        expect(requestedUrl()).toBe('/users-service/habits/user-habits?timeZone=Pacific%2FAuckland');
    });

    it('sends neither when the caller has neither', async () => {
        await HabitActions.getUserHabits()(jest.fn());

        expect(requestedUrl()).toBe('/users-service/habits/user-habits');
    });
});
