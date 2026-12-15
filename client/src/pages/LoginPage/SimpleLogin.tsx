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
import React, { useEffect, useState } from 'react';

// API
import { AuthError } from '@/api/auth.ts';
import { useAuth } from '@/api/AuthContext.tsx';

// Components
import { TeaButton } from '@teatype/components/input/TeaButton';
import { TeaInput } from '@teatype/components/input/TeaInput';
import CollisionParticles from '@/components/Particles/CollisionParticles.tsx';

// Hooks
import useCountdown, { formatCountdown } from '@/util/useCountdown.ts';

// Settings
import { updateSettings, useHubSettings } from '@/settings/hubSettings.ts';

// Style
import './_style/SimpleLogin.scss';

const PASSWORD_ID = 'simple-login-password';

/**
 * The plain login: username, password and a button, in a real form with the attributes that make the password manager of
 * the browser save and fill the login. An alternative to the lockscreen (setting of the hub, per device).
 */
const SimpleLogin: React.FC = (): React.JSX.Element => {
    const { login } = useAuth(); // Logging in flips the platform to the authenticated routes
    const { rememberUsername, savedUsername } = useHubSettings();

    const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);
    const [blockedSeconds, startBlock] = useCountdown();
    const [failed, setFailed] = useState<string | null>(null);
    const [password, setPassword] = useState<string>('');
    const [submitting, setSubmitting] = useState<boolean>(false);
    const [username, setUsername] = useState<string>(savedUsername);

    useEffect(() => {
        if (blockedSeconds === 0) {
            setFailed((message) => (message === 'blocked' ? null : message));
        }
    }, [blockedSeconds]);

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (submitting || blockedSeconds > 0 || !username || !password) {
            return;
        }
        setSubmitting(true);
        setFailed(null);
        try {
            if (rememberUsername) {
                updateSettings({ savedUsername: username });
            }
            await login(username, password);
        } catch (error) {
            setPassword('');
            if (error instanceof AuthError && error.blockedFor !== null) {
                setFailed('blocked');
                startBlock(error.blockedFor);
            } else if (error instanceof AuthError && error.failure === 'invalid') {
                setAttemptsLeft(error.attemptsLeft);
                setFailed('invalid');
            } else {
                setFailed(error instanceof AuthError && error.failure === 'rate-limited' ? 'rate-limited' : 'unreachable');
            }
            document.getElementById(PASSWORD_ID)?.focus();
        } finally {
            setSubmitting(false);
        }
    };

    const message =
        blockedSeconds > 0
            ? `Too many attempts. Try again in ${formatCountdown(blockedSeconds)}.`
            : failed === 'invalid'
              ? `Wrong username or password${attemptsLeft !== null ? ` (${attemptsLeft} ${attemptsLeft === 1 ? 'attempt' : 'attempts'} left)` : ''}.`
              : failed === 'rate-limited'
                ? 'Too many requests, wait a moment.'
                : failed === 'unreachable'
                  ? 'The server cannot be reached.'
                  : null;

    return (
        <div id='simple-login'>
            <CollisionParticles effectGap={20} effectRadius={3000} mouseTracking particleEase={0.2} particleFriction={0.95} />
            <form id='simple-login-form' onSubmit={(event) => void submit(event)}>
                <h1>homepie</h1>
                <TeaInput
                    autoCapitalize='off'
                    autoComplete='username'
                    autoCorrect='off'
                    autoFocus={!savedUsername}
                    label='Username'
                    maxLength={64}
                    name='username'
                    onChange={(event) => setUsername(event.target.value)}
                    spellCheck={false}
                    type='text'
                    value={username}
                />
                <TeaInput
                    autoComplete='current-password'
                    autoFocus={!!savedUsername}
                    id={PASSWORD_ID}
                    label='Password'
                    name='password'
                    onChange={(event) => setPassword(event.target.value)}
                    type='password'
                    value={password}
                />
                {message && (
                    <p id='simple-login-message' role='alert'>
                        {message}
                    </p>
                )}
                <TeaButton
                    disabled={blockedSeconds > 0 || !username || !password}
                    fullWidth
                    loading={submitting}
                    size='large'
                    theme='filled'
                    type='submit'
                >
                    Log in
                </TeaButton>
                <TeaButton fullWidth onClick={() => updateSettings({ simpleLogin: false })} size='small' type='button' variant='borderless'>
                    Use the lockscreen
                </TeaButton>
            </form>
        </div>
    );
};

export default SimpleLogin;
