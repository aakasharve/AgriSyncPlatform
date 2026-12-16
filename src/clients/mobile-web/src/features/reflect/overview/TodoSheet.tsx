/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L1, P4, founder 16 Dec 2026) - "करायची कामे" as a full-screen sheet, opened by the
 * amber card at the top of "पूर्ण शेतीचा आढावा". It holds the same list as the section it replaced (`TodoSection`, every prop and action
 * unchanged: tick, add, "बोलून सांगा", remove); only where it opens changed. Same frame as "आजचा आढावा" (`Sheet`).
 */
import React from 'react';
import { Sheet } from '../day/DaySheets';
import { TodoSection } from './TodoSection';
import type { NewTodo, TodoItem, TodoList } from './todoModel';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { TOP_CARD_WORDS } from './TopCards';

export const TodoSheet: React.FC<{
    list: TodoList;
    onToggle: (t: TodoItem) => void;
    onAdd?: () => void;
    onAddTodo?: (todo: Omit<NewTodo, 'place'>) => void;
    onTell?: () => void;
    onRemove?: (t: TodoItem) => void;
    onClose: () => void;
}> = ({ list, onToggle, onAdd, onAddTodo, onTell, onRemove, onClose }) => {
    const language = useOptionalLanguage()?.language;
    const words = TOP_CARD_WORDS[language === 'en' ? 'en' : 'mr'];
    return (
        <Sheet testId="rf-todo" label={words.todoTitle} z="z-[55]" onBack={onClose}>
            <h3 className="m-0 px-1 text-[20px] font-extrabold tracking-tight text-stone-900" data-testid="rf-todo-title">{words.todoTitle}</h3>
            <p className="m-0 px-1 text-[13px] font-semibold text-stone-600">{words.todoSubtitle}</p>
            <TodoSection list={list} onToggle={onToggle} onAdd={onAdd} onAddTodo={onAddTodo} onTell={onTell} onRemove={onRemove} />
        </Sheet>
    );
};
