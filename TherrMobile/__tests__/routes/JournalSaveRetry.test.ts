import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * An entry whose answer never arrived may be stored already. Saving it again has to name the same
 * entry, or the server stores it twice (#3818).
 */

jest.mock('therr-react/redux/actions', () => ({ HabitActions: {} }));
jest.mock('react-native-vector-icons/MaterialIcons', () => 'MaterialIcon');
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => 'MainButtonMenu');
jest.mock('../../main/components/Habits', () => ({ HabitsListLoader: 'HabitsListLoader' }));
jest.mock('../../main/routes/Journal/JournalEntryRow', () => 'JournalEntryRow');
jest.mock('../../main/routes/Journal/JournalComposer', () => 'JournalComposer');
jest.mock('../../main/routes/Journal/JournalCreateMenu', () => 'JournalCreateMenu');
jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn(), success: jest.fn() } }));

import { Journal } from '../../main/routes/Journal';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const createJournalEntry = jest.fn<any>();
const updateJournalEntry = jest.fn<any>();

const buildJournal = () => {
    const journal: any = new Journal({
        createJournalEntry,
        updateJournalEntry,
        habits: {},
        user: { settings: { locale: 'en-us' }, details: { id: 'me' } },
        navigation: {},
    } as any);
    journal.setState = (next: any) => { journal.state = { ...journal.state, ...next }; };
    return journal;
};
const sentIds = () => createJournalEntry.mock.calls.map(([entry]: any) => entry.clientEntryId);

describe('saving a journal entry again', () => {
    beforeEach(() => {
        createJournalEntry.mockReset().mockResolvedValue({});
        updateJournalEntry.mockReset().mockResolvedValue({});
    });

    it('sends the same id when a save that failed is tried again, also after a change', async () => {
        createJournalEntry.mockRejectedValueOnce(new Error('timeout'));
        const journal = buildJournal();
        journal.openComposer();

        await journal.handleSave('Good day', null);
        expect(journal.state.isComposerVisible).toBe(true);
        await journal.handleSave('Good day, all of it', null);

        expect(sentIds()[0]).toMatch(UUID);
        expect(sentIds()[1]).toBe(sentIds()[0]);
        expect(journal.state.isComposerVisible).toBe(false);
    });

    it('gives the next entry an id of its own', async () => {
        const journal = buildJournal();
        journal.openComposer();
        await journal.handleSave('Good day', null);
        journal.openComposer();
        await journal.handleSave('Good day', null);

        expect(sentIds()[1]).toMatch(UUID);
        expect(sentIds()[1]).not.toBe(sentIds()[0]);
    });

    it('sends no id when an entry is edited', async () => {
        const journal = buildJournal();
        journal.openComposer({ id: 'entry-1', type: 'note' });
        await journal.handleSave('Edited', null);

        expect(createJournalEntry).not.toHaveBeenCalled();
        expect(updateJournalEntry).toHaveBeenCalledWith('entry-1', { body: 'Edited', habitGoalId: null });
    });
});
