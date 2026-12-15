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
import React from 'react';

// Pages
import LockScreen from '@/pages/LoginPage/LockScreen.tsx';
import SimpleLogin from '@/pages/LoginPage/SimpleLogin.tsx';

// Settings
import { useHubSettings } from '@/settings/hubSettings.ts';

/**
 * The login: the lockscreen, or the plain form if the hub setting of this device asks for it.
 */
const LoginPage: React.FC = (): React.JSX.Element => {
    const { simpleLogin } = useHubSettings();
    return simpleLogin ? <SimpleLogin /> : <LockScreen />;
};

export default LoginPage;
