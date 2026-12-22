/**
 * habits.therr.com/llms.txt (#3290).
 *
 * `_static/habits-llms.txt` is a Handlebars template, not a finished file. AI assistants quote it,
 * so the facts in it that change with config are filled in from the same constants the landing
 * page and users-service use, and the Founder Pass lines render only while the pass is on sale:
 * the file is permanent and the pass stops being sold on a fixed date.
 *
 * Kept out of server-client.tsx so it is unit-testable: importing that file starts an
 * Express listener.
 */
import Handlebars from 'handlebars';
import { isFounderPassOnSale } from 'therr-js-utilities/constants';

export interface IHabitsLlmsTxtVars {
    freeHabitLimit: number | string;
    referralFriendCount: number | string;
    referralActiveDays: number | string;
    now?: Date;
}

const compiled = new Map<string, HandlebarsTemplateDelegate>();

export const renderHabitsLlmsTxt = (template: string, {
    freeHabitLimit,
    referralFriendCount,
    referralActiveDays,
    now = new Date(),
}: IHabitsLlmsTxtVars): string => {
    let render = compiled.get(template);
    if (!render) {
        // Plain text, not HTML: nothing to escape, and `strict` turns a misspelled placeholder
        // into an error in the unit test rather than a blank in production.
        render = Handlebars.compile(template, { noEscape: true, strict: true });
        compiled.set(template, render);
    }
    return render({
        freeHabitLimit,
        referralFriendCount,
        referralActiveDays,
        founderOnSale: isFounderPassOnSale(now.getTime()),
    });
};
