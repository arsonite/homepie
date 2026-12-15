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
import React, { useEffect, useState } from 'react';

// API
import { useAuth } from '@/api/AuthContext.tsx';

// Apps
import { EXTERNAL_APPS, ExternalApp } from '@/apps/registry.ts';

// Components
import { TeaButton } from '@teatype/components/input/TeaButton';
import { TeaSidebar, TeaSidebarSettings, TeaSidebarToggle } from '@teatype/components/TeaSidebar';
import { SettingsIcon } from '@teatype/icons';
import AppTile from '@/components/AppTile.tsx';
import CollisionParticles from '@/components/Particles/CollisionParticles.tsx';
import { ParticleFocus } from '@/components/Particles/Effect.tsx';

// Settings
import { updateSettings, useHubSettings } from '@/settings/hubSettings.ts';

// Style
import './_style/Hub.scss';

const Hub: React.FC = () => {
    const { keepSignedIn, logout, setKeepSignedIn, username } = useAuth();
    const { rememberUsername, simpleLogin } = useHubSettings();
    const [settingsOpen, setSettingsOpen] = useState<boolean>(false);

    // React 18 drops the boolean `inert` prop of the Tea sidebar, so keep the closed sheet unfocusable here
    useEffect(() => {
        const sheet = document.querySelector('#hub-settings .tea-sidebar');
        if (sheet) sheet.toggleAttribute('inert', !settingsOpen);
    }, [settingsOpen]);

    const [hoveredApp, setHoveredApp] = useState<ExternalApp | null>(null);
    const [focus, setFocus] = useState<ParticleFocus | undefined>(undefined);

    const hover = (app: ExternalApp | null, where?: ParticleFocus) => {
        setHoveredApp(app);
        setFocus(where);
    };

    return (
        <div id='hub'>
            <div id='hub-backdrop'>
                {EXTERNAL_APPS.map((app) => (
                    <div
                        className={`hub-backdrop-layer${hoveredApp === app ? ' active' : ''}`}
                        key={app.name}
                        style={{
                            background: `radial-gradient(circle at 50% 50%, ${app.gradient[0]}, ${app.gradient[1]} 75%)`,
                        }}
                    />
                ))}
            </div>

            <CollisionParticles
                focus={focus}
                focusColors={hoveredApp?.gradient}
                mouseTracking
                effectGap={20}
                effectRadius={3000}
                particleEase={0.2}
                particleFriction={0.95}
            />

            <div id='hub-session'>
                <span id='hub-username'>{username}</span>
                <TeaButton iconOnly onClick={() => setSettingsOpen(true)} size='small' title='Settings' variant='borderless'>
                    <SettingsIcon />
                </TeaButton>
                <button id='hub-logout' onClick={() => void logout()} type='button'>
                    Log out
                </button>
            </div>

            <div id='hub-settings'>
                <TeaSidebar expanded={settingsOpen} hubHref={false} mobile onToggle={() => setSettingsOpen((open) => !open)} title='Settings'>
                    <TeaSidebarSettings
                        isOpen
                        sections={[
                            {
                                id: 'login',
                                label: 'Login',
                                children: (
                                    <>
                                        <TeaSidebarToggle
                                            checked={simpleLogin}
                                            label='Username and password instead of the lockscreen'
                                            onChange={(checked) => updateSettings({ simpleLogin: checked })}
                                        />
                                        <TeaSidebarToggle
                                            checked={rememberUsername}
                                            label='Remember my username on this device'
                                            onChange={(checked) => updateSettings({ rememberUsername: checked, savedUsername: checked ? username ?? '' : '' })}
                                        />
                                    </>
                                ),
                            },
                            {
                                id: 'session',
                                label: 'Session',
                                children: (
                                    <TeaSidebarToggle
                                        checked={keepSignedIn}
                                        label='Keep me signed in until I log out'
                                        onChange={(checked) => void setKeepSignedIn(checked)}
                                    />
                                ),
                            },
                            {
                                id: 'account',
                                label: username ?? 'Account',
                                children: (
                                    <TeaButton fullWidth onClick={() => void logout()} size='small' theme='danger'>
                                        Log out
                                    </TeaButton>
                                ),
                            },
                        ]}
                    />
                </TeaSidebar>
            </div>

            <div id='hub-apps'>
                {EXTERNAL_APPS.map((app) => (
                    <AppTile key={app.name} app={app} onHover={hover} />
                ))}
            </div>
        </div>
    );
};

export default Hub;
