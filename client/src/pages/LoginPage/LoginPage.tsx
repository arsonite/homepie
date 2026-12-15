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
import { getRegistrationOptions, RegistrationOptions } from '@/api/auth.ts';

// Components
import { TeaButton } from '@teatype/components/input/TeaButton';

// Pages
import LockScreen from '@/pages/LoginPage/LockScreen.tsx';
import SimpleLogin from '@/pages/LoginPage/SimpleLogin.tsx';

// Settings
import { useHubSettings } from '@/settings/hubSettings.ts';

/**
 * The login: the lockscreen, or the plain form if the hub setting of this device asks for it. Creating an account
 * always uses the plain form (the lockscreen can not type a new password twice), where the server allows it.
 */
const LoginPage: React.FC = (): React.JSX.Element => {
    const { simpleLogin } = useHubSettings();
    const [registering, setRegistering] = useState<boolean>(false);
    const [registration, setRegistration] = useState<RegistrationOptions>({ invite_required: false, registration: false });

    useEffect(() => {
        void getRegistrationOptions().then(setRegistration);
    }, []);

    if (simpleLogin || registering) {
        return <SimpleLogin onRegistering={setRegistering} registering={registering} registration={registration} />;
    }
    return (
        <React.Fragment>
            <LockScreen />
            {registration.registration && (
                <div id='login-register-link'>
                    <TeaButton onClick={() => setRegistering(true)} size='small' type='button' variant='borderless'>
                        Register a new user
                    </TeaButton>
                </div>
            )}
        </React.Fragment>
    );
};

export default LoginPage;
