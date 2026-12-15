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

/**
 * An app that is reverse-proxied by nginx at https://<name>.homepie.net. Each app is its own origin, so it can be added
 * to the iOS home screen as a separate web app.
 * Every app listed here also needs a line in nginx/conf.d/00-homepie-apps.conf.
 */
interface ExternalApp {
    readonly description: string;
    readonly displayName: string;
    /** 6-digit hex color of the tile: border, icon and the fill while hovered. The icon is public/static/icon/apps/<name>.svg. */
    readonly color: string;
    /** Two 6-digit hex colors, used for the bulge behind the tile and the Hub background while it is hovered. */
    readonly gradient: readonly [string, string];
    /** Subdomain of the app, the same as in 00-homepie-apps.conf. */
    readonly name: string;
}

const EXTERNAL_APPS: readonly ExternalApp[] = [
    {
        description: 'A powerful and convenient web text editor',
        displayName: 'Lockkliye',
        // The accent of Lockkliye (light orange) and its lighter hover shade
        color: '#ff9500',
        gradient: ['#ffaa33', '#ff9500'],
        name: 'lockkliye',
    },
    {
        description: 'Workout plans, weekly schedule and training log',
        displayName: 'Tickfit',
        // The accent of Tickfit (green) and its lighter hover shade
        color: '#30d158',
        gradient: ['#5ae07f', '#30d158'],
        name: 'tickfit',
    },
    {
        description: 'Your digital wardrobe, outfits and what to wear today',
        displayName: 'Knitpick',
        // The accent of Knitpick (purple) and its lighter hover shade
        color: '#bf5af2',
        gradient: ['#d08bf6', '#bf5af2'],
        name: 'knitpick',
    },
];

const BASE_DOMAIN = 'homepie.net';

const getExternalAppUrl = (app: ExternalApp): string => `https://${app.name}.${BASE_DOMAIN}/`;

export { EXTERNAL_APPS, getExternalAppUrl };
export type { ExternalApp };
