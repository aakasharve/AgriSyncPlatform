/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane GRP-1b; register F305) - the words of the plot group screens. Marathi mode
 * Marathi only, English mode English only. Every string here is PROPOSED: the founder has not seen these screens.
 */
import { digitsFor } from '../../shared/utils/marathiDigits';
import type { PlotGroupFailure } from './plotGroupClient';

export type PlotGroupLanguage = 'mr' | 'en';

export interface PlotGroupWords {
    heading: string;
    about: string;
    needTwo: string;
    make: string;
    newTitle: string;
    editTitle: string;
    nameLabel: string;
    namePlaceholder: string;
    pick: string;
    plotCount: (count: number) => string;
    edit: string;
    save: string;
    saving: string;
    cancel: string;
    remove: string;
    removeAsk: string;
    removeYes: string;
    removeNo: string;
    needNet: string;
    saved: string;
    removed: string;
    moves: (plot: string, otherGroup: string) => string;
    joins: (group: string) => string;
    partly: (done: number, total: number) => string;
    reason: Record<PlotGroupFailure, string>;
    /** Team: a group is only a shortcut. Access is the ticked plots and does not follow a group. */
    shortcutOnly: string;
}

const MR: PlotGroupWords = {
    heading: 'गट',
    about: 'काही प्लॉटना एक नाव द्या. निवडताना ते एका टॅपमध्ये निवडा.',
    needTwo: 'दोन किंवा जास्त प्लॉट झाले की गट बनवता येतात.',
    make: 'नवीन गट बनवा',
    newTitle: 'नवीन गट',
    editTitle: 'गट बदला',
    nameLabel: 'गटाचं नाव',
    namePlaceholder: 'उदा. वरचा भाग',
    pick: 'या गटातले प्लॉट निवडा',
    plotCount: c => `${digitsFor(c, 'mr')} प्लॉट`,
    edit: 'बदला',
    save: 'गट जतन करा',
    saving: 'जतन होत आहे…',
    cancel: 'रद्द',
    remove: 'गट काढा',
    removeAsk: 'गट काढायचा? प्लॉट आणि नोंदी तशाच राहतील.',
    removeYes: 'हो, गट काढा',
    removeNo: 'नको',
    needNet: 'गट जतन करायला नेट लागतं.',
    saved: 'गट जतन झाला.',
    removed: 'गट काढला.',
    moves: (plot, other) => `${plot} आत्ता "${other}" गटात आहे. जतन केल्यावर या गटात येईल.`,
    joins: group => `"${group}" गट आधीच आहे. निवडलेले प्लॉट त्यात येतील.`,
    partly: (done, total) => `${digitsFor(total, 'mr')} पैकी ${digitsFor(done, 'mr')} प्लॉटचा बदल जतन झाला; बाकीचा झाला नाही.`,
    reason: {
        offline: 'नेट नाही, म्हणून जतन झालं नाही.',
        not_allowed: 'शेताची रचना बदलायची परवानगी तुम्हाला नाही.',
        not_found: 'हा प्लॉट सर्व्हरवर सापडला नाही, म्हणून जतन झालं नाही.',
        old_server: 'सर्व्हर अजून गट स्वीकारत नाही, म्हणून जतन झालं नाही.',
        failed: 'जतन झालं नाही. पुन्हा प्रयत्न करा.',
    },
    shortcutOnly: 'गट दाबला की आत्ता त्यात असलेले प्लॉट निवडले जातात. नंतर गटात आलेला प्लॉट आपोआप मिळत नाही.',
};

const EN: PlotGroupWords = {
    heading: 'Groups',
    about: 'Give some plots one name. When choosing, one tap picks them.',
    needTwo: 'With two or more plots, you can make groups.',
    make: 'Make a new group',
    newTitle: 'New group',
    editTitle: 'Change group',
    nameLabel: 'Group name',
    namePlaceholder: 'e.g. Upper part',
    pick: 'Choose the plots of this group',
    plotCount: c => `${c} ${c === 1 ? 'plot' : 'plots'}`,
    edit: 'Change',
    save: 'Save group',
    saving: 'Saving...',
    cancel: 'Cancel',
    remove: 'Remove group',
    removeAsk: 'Remove this group? The plots and records stay as they are.',
    removeYes: 'Yes, remove group',
    removeNo: 'No',
    needNet: 'Saving a group needs the net.',
    saved: 'Group saved.',
    removed: 'Group removed.',
    moves: (plot, other) => `${plot} is in "${other}" now. Saving moves it into this group.`,
    joins: group => `A group "${group}" already exists. The chosen plots will join it.`,
    partly: (done, total) => `${done} of ${total} plot changes were saved; the rest were not.`,
    reason: {
        offline: 'No net, so it was not saved.',
        not_allowed: 'You do not have permission to change the farm setup.',
        not_found: 'This plot was not found on the server, so it was not saved.',
        old_server: 'The server does not take groups yet, so it was not saved.',
        failed: 'It was not saved. Try again.',
    },
    shortcutOnly: 'Tapping a group ticks the plots it holds now. A plot added to the group later is not included.',
};

export const plotGroupWords = (language: string | null | undefined): PlotGroupWords => (language === 'en' ? EN : MR);
