/**
 * @license
 * Copyright (C) 2024-2025 Burak Günaydin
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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

// API
import { AuthError } from '@/api/auth.ts';
import { useAuth } from '@/api/AuthContext.tsx';

// Hooks
import useCountdown, { formatCountdown } from '@/util/useCountdown.ts';

// Components
import CollisionParticles from '@/components/Particles/CollisionParticles.tsx';
import Icon from '@/components/Icon.tsx';

// Types
import Color from '@/util/Color.ts';

// Utility
import Keys from '@/util/Keys.ts';
import Sound from '@/util/Sound.ts';

// Style
import './_style/LoginPage.scss';

const MAX_ATTEMPTS = 3; // Hearts shown, matches HOMEPIE_AUTH_MAX_FAILED_ATTEMPTS
const MAX_FONT_SIZE_IN_REM = 7; // Maximum font size in rem units
const MAX_LETTERS_PER_LINE = 12; // Max letters allowed per line
const MAX_LINES = 3; // Maximum number of lines
const MIN_FONT_SIZE_IN_REM = 2.5; // Minimum font size in rem units

/**
 * LoginPage component handles user login interactions, input display,
 * error handling, and visual effects.
 */
// TODO: Fix particles performance issues on rerender/make proper deconstruction
// TODO: Implement different display box for username, so that i can shift to the top and also fix spacing
// Implement parallax effect
const LockScreen: React.FC = (): React.JSX.Element => {
    const { login } = useAuth(); // Logging in flips the platform to the authenticated routes

    // State to track active input
    const [activeInput, setActiveInput] = useState<boolean>(false);
    // State to store displayed text as an array of characters
    const [displayText, setDisplayText] = useState<string[]>([]);
    // State to track the number of input errors
    const [errorCount, setErrorCount] = useState<number>(0);
    // State to keep the current input string
    const [input, setInput] = useState<string>('');
    // State to indicate if there's an error in input
    const [isError, setIsError] = useState<boolean>(false);
    // State to indicate if the password input is active
    const [passwordMode, setPasswordMode] = useState<boolean>(false);
    // State to store the current username input
    const [username, setUsername] = useState<string>('');
    // Seconds left of the block after the last failed attempt, 0 when nothing blocks the login
    const [blockedSeconds, startBlock] = useCountdown();

    // Memoized Sound instance for error feedback
    const error_sound = useMemo(() => new Sound('error'), []);
    // Memoized array of Sound instances for keyboard clicks
    const keyboard_sounds = useMemo(
        () => [
            new Sound('clicks/creamy-click-1'),
            new Sound('clicks/creamy-click-2'),
            new Sound('clicks/creamy-click-3'),
        ],
        []
    );

    // Ref that prevents a second request while the first one is still pending
    const submittingRef = useRef<boolean>(false);

    // Ref to the invisible input that opens the on-screen keyboard on touch devices
    const hiddenInputRef = useRef<HTMLInputElement>(null);

    // Ref to the container displaying the input text
    const displayTextContainerRef = useRef<HTMLDivElement>(null);
    // Ref array to store individual letter elements
    const letterRefs = useRef<(HTMLDivElement | null)[]>([]);

    // The hearts are full again when the block is over
    useEffect(() => {
        if (blockedSeconds === 0) {
            setErrorCount((count) => (count >= MAX_ATTEMPTS ? 0 : count));
        }
    }, [blockedSeconds]);

    const showError = useCallback(() => {
        setIsError(true); // Trigger error state
        setTimeout(() => setIsError(false), 250); // Reset error state after delay
        error_sound.play(); // Play error sound
    }, [error_sound]);

    // Function to perform login based on username and password
    const performLogin = useCallback(async () => {
        if (submittingRef.current) {
            return;
        }
        if (input.length === 0 || blockedSeconds > 0) {
            showError();
            return;
        }

        submittingRef.current = true;
        try {
            // On success the platform switches to the authenticated routes and redirects from /login
            await login(username, input);
        } catch (error) {
            // Wrong credentials, too many attempts and an unreachable server all look the same to the user
            if (!(error instanceof AuthError)) {
                console.error(error);
            } else if (error.blockedFor !== null) {
                // The server blocks the user for a while (nobody is deleted), so reloading the page does not help either
                setErrorCount(MAX_ATTEMPTS);
                startBlock(error.blockedFor);
            } else if (error.attemptsLeft !== null) {
                // The server counts, so reloading the page does not give new attempts
                setErrorCount(Math.min(MAX_ATTEMPTS, Math.max(MAX_ATTEMPTS - error.attemptsLeft, 0)));
            }
            setInput('');
            setDisplayText([]);
            showError();
        } finally {
            submittingRef.current = false;
        }
    }, [blockedSeconds, input, login, showError, startBlock, username]);

    const handleUsername = useCallback(() => {
        if (input.length === 0) {
            showError();
            return;
        }
        setPasswordMode(true);
        setUsername(input);
        setInput('');
        setDisplayText([]);
    }, [input, showError]);

    // Goes back from the password to the username, so that a typo in the username can be corrected
    const handleBack = useCallback(() => {
        setPasswordMode(false);
        setInput(username);
        setDisplayText(Array.from(username));
        setUsername('');
    }, [username]);

    const playKeyboardSound = useCallback(() => {
        keyboard_sounds[Math.floor(Math.random() * keyboard_sounds.length)].play();
    }, [keyboard_sounds]);

    // Touch devices send no usable key events, the text comes from the hidden input instead
    const handleHiddenInputChange = useCallback(
        (event: React.ChangeEvent<HTMLInputElement>) => {
            const value = Array.from(event.target.value).slice(0, MAX_LETTERS_PER_LINE * MAX_LINES);
            playKeyboardSound();
            setInput(value.join(''));
            setDisplayText(value);
        },
        [playKeyboardSound]
    );

    // Tapping the logo (or anywhere else on the page) opens the keyboard
    const focusHiddenInput = useCallback(() => hiddenInputRef.current?.focus(), []);

    const handleKeyPress = useCallback(
        (event: KeyboardEvent) => {
            const fromHiddenInput = event.target === hiddenInputRef.current;
            if (fromHiddenInput && event.key !== 'Enter' && event.key !== 'Escape') {
                return; // Characters and Backspace are handled by handleHiddenInputChange
            }

            if (event.key === 'Escape' && passwordMode) {
                handleBack();
                return;
            }

            // Ignore specific key presses based on utility function
            if (Keys.pressed(event.key, null, true, true, true)) {
                return;
            }

            // Handle Enter key press
            if (Keys.pressed(event.key, 'Enter')) {
                if (passwordMode) {
                    performLogin();
                } else {
                    handleUsername();
                }
            } else if (Keys.pressed(event.key, 'Backspace')) {
                // Handle Backspace key press
                setDisplayText((prev) => prev.slice(0, -1)); // Remove last character from displayText
                setInput((prev) => prev.slice(0, -1)); // Remove last character from input
                // Play a random keyboard click soundw
                const randomSound = keyboard_sounds[Math.floor(Math.random() * keyboard_sounds.length)];
                randomSound.play();
            } else {
                // Handle regular character input
                const container = displayTextContainerRef.current;
                const letters = container ? (Array.from(container.children) as HTMLDivElement[]) : [];
                const totalLetters = letters.length;
                // Prevent adding more letters than the maximum allowed
                if (totalLetters >= MAX_LETTERS_PER_LINE * MAX_LINES) {
                    return;
                }
                // Play a random keyboard click sound
                const randomSound = keyboard_sounds[Math.floor(Math.random() * keyboard_sounds.length)];
                randomSound.play();
                // Add the new character to displayText and input
                setDisplayText((prev) => [...prev, event.key]);
                setInput((prev) => prev + event.key);
            }
        },
        [keyboard_sounds, passwordMode, handleBack, handleUsername, performLogin]
    );

    /**
     * Effect to handle key press events for user input.
     */
    useEffect(() => {
        /**
         * Handles key press events.
         * @param event - Keyboard event object
         */

        // Attach the keydown event listener
        window.addEventListener('keydown', handleKeyPress);
        // Cleanup the event listener on component unmount
        return () => {
            window.removeEventListener('keydown', handleKeyPress);
        };
        /* By adding handleKeyPress to the dependency array, the useEffect will re-run whenever handleKeyPress changes.
         * Since handleKeyPress is memoized with useCallback, it only updates when one of its dependencies
         * (passwordMode, performLogin, handleUsername, keyboard_sounds) changes, minimizing unnecessary effect executions.
         */
    }, [handleKeyPress]);

    /**
     * Effect to update the display text container and letter styles
     * whenever displayText changes.
     */
    useEffect(() => {
        const container = displayTextContainerRef.current;
        if (container) {
            const letters = Array.from(container.children) as HTMLDivElement[];
            const totalLetters = letters.length;

            if (totalLetters > 0) {
                const lines = Math.ceil(totalLetters / MAX_LETTERS_PER_LINE); // Calculate number of lines
                const lettersPerLine = Math.min(totalLetters, MAX_LETTERS_PER_LINE); // Letters in the current line
                const containerWidth = container.clientWidth; // Width of the container
                const letterWidth = Math.min(containerWidth / lettersPerLine, MAX_FONT_SIZE_IN_REM * 16); // Calculate letter width
                // The smallest letter size must still fit MAX_LETTERS_PER_LINE letters (and their gaps) into the container
                const gap = parseFloat(getComputedStyle(container).columnGap) || 0;
                const minLetterWidth = Math.min(
                    MIN_FONT_SIZE_IN_REM * 16,
                    (containerWidth - gap * (MAX_LETTERS_PER_LINE - 1)) / MAX_LETTERS_PER_LINE
                );

                letters.forEach((letter) => {
                    if (!letter.style.fill) {
                        const randomColor = Color.HEX.random(); // Generate random color
                        letter.style.color = randomColor;
                        letter.style.fill = randomColor;
                    }
                    if (totalLetters >= MAX_LETTERS_PER_LINE) {
                        letter.style.fontSize = `${minLetterWidth}px`; // Set minimum font size
                        letter.style.flexBasis = `${minLetterWidth}px`; // Set minimum font size
                    } else {
                        letter.style.fontSize = `${letterWidth}px`; // Set dynamic font size based on container
                        letter.style.flexBasis = `${letterWidth}px`; // Set dynamic font size based on container
                    }
                });

                // Set flex wrapping based on the number of lines
                container.style.flexWrap = lines > 1 ? 'wrap' : 'nowrap';
            }
        }
        if (!passwordMode) {
            setActiveInput(displayText.length > 0); // Set active input state based on displayText length
        }
        // Intended behaviour
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [displayText]);

    return (
        <div id='login-page' className={isError ? 'error' : ''} onClick={focusHiddenInput}>
            <input
                aria-label={passwordMode ? 'Password' : 'Username'}
                autoCapitalize='off'
                autoComplete='off'
                autoCorrect='off'
                enterKeyHint={passwordMode ? 'go' : 'next'}
                id='login-hidden-input'
                onChange={handleHiddenInputChange}
                ref={hiddenInputRef}
                spellCheck={false}
                type={passwordMode ? 'password' : 'text'}
                value={input}
            />
            {/* Logo Icon */}
            <Icon
                className={`logo${activeInput ? ' active-input' : ''}`}
                is_image
                id='homepie-logo'
                positioning='absolute'
                src={['homepie-logo']}
            />
            <Icon
                className={`logo${activeInput ? ' active-input' : ''}`}
                is_image
                id='homepie-logo-with-font'
                positioning='absolute'
                src={['homepie-logo-with-font']}
            />

            {/* Display current letter count */}
            <div className={activeInput ? 'active-input' : ''} id='letter-count'>
                <p>{displayText.length}</p>
                <p>/</p>
                <p>{MAX_LETTERS_PER_LINE * MAX_LINES}</p>
            </div>

            {/* Health indicators showing error status */}
            <div id='health' className={`${activeInput ? 'active-input' : ''}`}>
                {[3, 2, 1].map((level) => (
                    <Icon
                        className={`heart${errorCount >= level ? ' broken' : ''}`}
                        key={`heart-${level}-${errorCount}`}
                        src={['common', errorCount >= level ? 'heart-broken' : 'heart']}
                    />
                ))}
            </div>

            {blockedSeconds > 0 && (
                <div id='login-blocked' role='status'>
                    Locked, try again in {formatCountdown(blockedSeconds)}
                </div>
            )}

            {passwordMode && (
                <div id='username-display'>
                    <p>{username}</p>
                </div>
            )}

            {passwordMode ? (
                <div
                    className={`display-text-container${isError ? ' error' : ''}`}
                    id='display-text-password-container'
                    ref={displayTextContainerRef}
                    style={{ display: 'flex', flexWrap: 'wrap' }}
                >
                    {/* Container for displaying password asterisks */}
                    {displayText.map((_, index) => (
                        <div
                            className={`display-text-letter unintialized${isError ? ' error' : ''}`}
                            key={index}
                            ref={(element) => {
                                letterRefs.current[index] = element;
                            }}
                        >
                            <Icon src={['common', 'asterisk']} />
                        </div>
                    ))}
                </div>
            ) : (
                <div
                    className='display-text-container'
                    id='display-text-username-container'
                    ref={displayTextContainerRef}
                    style={{ display: 'flex', flexWrap: 'wrap' }}
                >
                    {/* Container for displaying username input text */}
                    {displayText.map((letter, index) => (
                        <div
                            className={`display-text-letter unintialized${isError ? ' error' : ''}`}
                            key={index}
                            ref={(element) => {
                                letterRefs.current[index] = element;
                            }}
                        >
                            {letter}
                        </div>
                    ))}
                </div>
            )}

            {/* Particle effects component */}
            <CollisionParticles
                activeInput={activeInput}
                mouseTracking
                effectGap={20}
                effectRadius={3000}
                particleEase={0.2}
                particleFriction={0.95}
            />
        </div>
    );
};

export default LockScreen;
