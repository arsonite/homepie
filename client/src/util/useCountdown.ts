/**
 * @license
 * Copyright (C) 2024-2026 Burak Günaydin
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

// React imports
import { useCallback, useEffect, useState } from 'react';

/** "9:05" for 545 seconds */
const formatCountdown = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * A countdown in whole seconds that ticks by itself. It is based on the clock and not on counting the ticks, so a phone
 * that sleeps in between does not show a block that is long over.
 *
 * @returns The seconds left (0 when idle or done) and the function that starts it.
 */
const useCountdown = (): [number, (seconds: number) => void] => {
    const [until, setUntil] = useState<number>(0);
    const [now, setNow] = useState<number>(() => Date.now());

    useEffect(() => {
        if (until <= Date.now()) {
            return;
        }
        const timer = setInterval(() => {
            setNow(Date.now());
            if (Date.now() >= until) {
                clearInterval(timer);
            }
        }, 500);
        return () => clearInterval(timer);
    }, [until]);

    const start = useCallback((seconds: number) => {
        setNow(Date.now());
        setUntil(Date.now() + seconds * 1000);
    }, []);

    return [Math.max(0, Math.ceil((until - now) / 1000)), start];
};

export { formatCountdown };
export default useCountdown;
