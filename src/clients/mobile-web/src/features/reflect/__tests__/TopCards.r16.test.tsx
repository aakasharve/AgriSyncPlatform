// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L1, P4) - the two cards at the top of "पूर्ण शेतीचा आढावा".
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TopCards } from '../overview/TopCards';
import type { TodoList } from '../overview/todoModel';

afterEach(cleanup);

const list = (over: Partial<TodoList> = {}): TodoList => ({ late: [], today: [], later: [], noDate: [], done: [], openCount: 0, total: 0, ...over });
const draw = (todo: TodoList, over: Partial<React.ComponentProps<typeof TopCards>> = {}) => {
    const props = { voiceCount: 2, voiceTitle: 'आज बोलून सांगितलेली कामे', voiceSubtitle: 'आणि त्यांचा आढावा', onOpenVoice: vi.fn(), todoList: todo, onOpenTodo: vi.fn(), ...over };
    render(<TopCards {...props} />);
    return props;
};

describe('TopCards', () => {
    it('two cards side by side: the voice card with its count, the to-do card with the red "N बाकी" badge', () => {
        draw(list({ total: 12, openCount: 11 }));
        expect(screen.getByTestId('activity-feed-button')).toHaveTextContent('आज बोलून सांगितलेली कामे');
        expect(screen.getByTestId('activity-feed-button')).toHaveTextContent('आणि त्यांचा आढावा');
        expect(screen.getByTestId('activity-feed-count')).toHaveTextContent('२');
        expect(screen.getByTestId('todo-card-button')).toHaveTextContent('करायची कामे');
        expect(screen.getByTestId('todo-card-button')).toHaveTextContent('नियोजित कामे व आठवणी');
        expect(screen.getByTestId('todo-card-count')).toHaveTextContent('११ बाकी');
        expect(screen.getByTestId('todo-card-count').className).toContain('bg-rose-600');
        expect(screen.getByTestId('top-cards').className).toContain('grid-cols-2');
    });

    it('each card opens its own thing', () => {
        const props = draw(list({ total: 1, openCount: 1 }));
        fireEvent.click(screen.getByTestId('activity-feed-button'));
        expect(props.onOpenVoice).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('todo-card-button'));
        expect(props.onOpenTodo).toHaveBeenCalledTimes(1);
    });

    it('nothing invented: no voice count at zero, no badge with no to-do at all, "सगळं झालं" when all are done', () => {
        draw(list(), { voiceCount: 0 });
        expect(screen.queryByTestId('activity-feed-count')).toBeNull();
        expect(screen.queryByTestId('todo-card-count')).toBeNull();
        cleanup();
        draw(list({ total: 3, openCount: 0 }));
        expect(screen.getByTestId('todo-card-count')).toHaveTextContent('सगळं झालं');
    });
});
