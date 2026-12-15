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
import React, { useRef } from 'react';
import { Link } from 'react-router-dom';

// Apps
import { ExternalApp, getExternalAppUrl } from '@/apps/registry.ts';

// Components
import { ParticleFocus } from '@/components/Particles/Effect.tsx';

// Utility
import Path from '@/util/Path.ts';

// Style
import './_style/AppTile.scss';

interface AppTileProps {
    app: ExternalApp;
    /** Called with the app and where the grid should bulge (behind the icon), or with null when the tile is left. */
    onHover?: (app: ExternalApp | null, focus?: ParticleFocus) => void;
}

/**
 * Clickable tile that navigates to an app on its own subdomain, or to a page of the hub.
 */
const AppTile: React.FC<AppTileProps> = ({ app, onHover }: AppTileProps): React.JSX.Element => {
    const iconRef = useRef<HTMLSpanElement>(null);
    // The icon is used as a mask, so it takes the color of the tile (also while hovered)
    const style = { '--app-color': app.color, '--app-icon': `url(${Path.getIconPath('apps', app.name)})` } as React.CSSProperties;

    const hover = () => {
        const rect = iconRef.current?.getBoundingClientRect();
        if (!rect) return onHover?.(app);
        onHover?.(app, {
            radius: rect.width * 5.5, // Wider than the bulge around the cursor (110px)
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
        });
    };

    const props = {
        className: 'app-tile',
        onBlur: () => onHover?.(null),
        onFocus: hover,
        onMouseEnter: hover,
        onMouseLeave: () => onHover?.(null),
        style,
        title: app.description,
    };
    const content = (
        <>
            <span className='app-tile-icon' ref={iconRef}><span className='app-tile-glyph' /></span>
            <span className='app-tile-name'>{app.displayName}</span>
        </>
    );

    return app.route ? (
        <Link {...props} to={app.route}>{content}</Link>
    ) : (
        <a {...props} href={getExternalAppUrl(app)}>{content}</a>
    );
};

export default AppTile;
