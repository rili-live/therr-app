import Contacts from 'react-native-contacts';
import { getAnalytics, logEvent } from '@react-native-firebase/analytics';
import { UserConnectionsService } from 'therr-react/services';
import permissions from './permissionsOrchestrator';
import { getContactPhoneNumber } from './inviteContacts';

interface IMatchedUser {
    id: string;
    email?: string;
    phoneNumber?: string;
    firstName?: string;
    lastName?: string;
    userName?: string;
}

interface ISyncResult {
    contacts: Contacts.Contact[];
    matchedUsers: IMatchedUser[];
    /** The contacts were read but the server lookup failed, so an empty `matchedUsers` does not mean "nobody is here". */
    isMatchingFailed?: boolean;
}

const MAX_CONTACTS = 10000;
const CONTACTS_PER_LOOKUP = 500; // keeps each payload small
const PARALLEL_LOOKUPS = 2;

/**
 * Two lookups at a time: each has its own time limit (`REQUEST_TIMEOUT_MS`), and twenty at once would share a slow
 * connection until they all ran out of time. Stops when a lookup gets no answer at all, because the rest would each
 * wait just as long.
 */
const lookUpInBatches = async (contacts: any[]): Promise<PromiseSettledResult<any>[]> => {
    const outcomes: PromiseSettledResult<any>[] = [];

    for (let start = 0; start < contacts.length; start += CONTACTS_PER_LOOKUP * PARALLEL_LOOKUPS) {
        const lookups: Promise<any>[] = [];
        for (let i = 0; i < PARALLEL_LOOKUPS; i += 1) {
            const batchStart = start + i * CONTACTS_PER_LOOKUP;
            const batch = contacts.slice(batchStart, batchStart + CONTACTS_PER_LOOKUP);
            if (batch.length) {
                lookups.push(UserConnectionsService.findPeopleYouKnow({ contacts: batch }));
            }
        }

        const settled = await Promise.allSettled(lookups);
        outcomes.push(...settled);

        if (settled.some((outcome) => outcome.status === 'rejected' && !outcome.reason?.statusCode)) {
            break;
        }
    }

    return outcomes;
};

const synceMobileContacts = ({
    storePermissions,
    user,
}): Promise<ISyncResult> => permissions.request('contacts', {
    trigger: 'findFriendsTap',
    storePermissionsResponse: storePermissions,
}).then((result) => {
    if (result.status === 'granted') {
        logEvent(getAnalytics(),'phone_contacts_perm_granted', {
            userId: user.details.id,
        }).catch((err) => console.log(err));
        return Contacts.getAllWithoutPhotos().then(contacts => {
            // contacts returned

            const contactsFiltered = contacts.map((contact) => {
                // Send at most one number per contact — the server caps the lookup at 500
                // phone entries per batch, so a contact with several numbers would crowd
                // out later contacts. Previously this only accepted a 'mobile' label,
                // which silently skipped anyone whose cell was saved as 'home' or 'other'.
                const phoneNumber = getContactPhoneNumber(contact);

                return {
                    emailAddresses: contact.emailAddresses.filter((address) => address.label.toLowerCase() !== 'work'),
                    phoneNumbers: phoneNumber ? [{ number: phoneNumber }] : [],
                    isStarred: contact.isStarred,
                };
            }).filter((c) => c.emailAddresses.length || c.phoneNumbers.length);

            // Collect matched users from every batch that answered. One failed batch must not discard the
            // others' matches, and a failure is flagged so callers do not read an empty list as "nobody is here".
            return lookUpInBatches(contactsFiltered.slice(0, MAX_CONTACTS)).then((outcomes) => {
                const allMatchedUsers: IMatchedUser[] = [];
                let isMatchingFailed = false;
                outcomes.forEach((outcome) => {
                    if (outcome.status === 'rejected') {
                        console.log(outcome.reason);
                        isMatchingFailed = true;
                    } else if (outcome.value?.data?.matchedUsers) {
                        allMatchedUsers.push(...outcome.value.data.matchedUsers);
                    }
                });

                return {
                    contacts,
                    matchedUsers: allMatchedUsers,
                    ...(isMatchingFailed ? { isMatchingFailed: true } : {}),
                };
            });
        });
    } else {
        logEvent(getAnalytics(),'phone_contacts_perm_denied', {
            userId: user.details.id,
        }).catch((err) => console.log(err));

        // `isDeniedByOS` separates a system refusal, which only Settings can undo, from "Not now"
        // on our own explainer.
        throw Object.assign(new Error('permissions-denied'), {
            isDeniedByOS: result.source === 'os' || result.status === 'blocked',
        });
    }
});

export  {
    synceMobileContacts,
};

export type { IMatchedUser, ISyncResult };
