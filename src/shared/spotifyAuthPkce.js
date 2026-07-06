import querystring from 'querystring';
import browser from './browserApi';
import SPOTIFY_CLIENT_ID from './spotifyClientId';

const SPOTIFY_AUTH_URI = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URI = 'https://accounts.spotify.com/api/token';
const SCOPES = 'user-read-private user-read-email user-read-playback-position user-read-playback-state user-modify-playback-state';

// Spotify accepts loopback URIs only in http://127.0.0.1:PORT/path form (not mozoauth2).
const FIREFOX_REDIRECT_URI = 'http://127.0.0.1:9876/callback';

function isFirefoxExtension() {
    return browser.identity.getRedirectURL().includes('.extensions.allizom.org');
}

export function getRedirectUri() {
    if (isFirefoxExtension()) {
        return FIREFOX_REDIRECT_URI;
    }
    return browser.identity.getRedirectURL();
}

export function formatRedirectUriHelp() {
    const redirectUri = getRedirectUri();
    return [
        'Add this Redirect URI to your Spotify Developer app:',
        '',
        redirectUri,
        '',
        'Steps:',
        '1. developer.spotify.com/dashboard → your app → Settings',
        '2. Redirect URIs → Add → paste the URI above exactly → Save',
        '3. Reload the extension and click the Sloooop icon again',
        '',
        'Note: Spotify requires the 127.0.0.1:PORT format for local apps.',
        'A brief "connection failed" page after login is normal — the extension reads the URL.'
    ].join('\n');
}

export function getSpotifySetupInstructions() {
    return [
        'Sloooop needs your own Spotify Developer app:',
        '1. Go to developer.spotify.com/dashboard and create an app',
        '2. ' + formatRedirectUriHelp().split('\n').slice(0, 3).join('\n   '),
        '3. Copy the Client ID into settings/ff-dev.json (spotifyClientId)',
        '4. Run: make extension-firefox',
        '5. Reload the extension in about:debugging'
    ].join('\n');
}

function formatAuthError(error, redirectUri) {
    const message = String(error);
    if (message.includes('redirect_uri')) {
        return formatRedirectUriHelp() + '\n\nSpotify error: ' + message;
    }
    return message + '\n\nRedirect URI in use: ' + redirectUri;
}

export function assertClientIdConfigured() {
    if (!SPOTIFY_CLIENT_ID || SPOTIFY_CLIENT_ID.trim() === '') {
        throw new Error(getSpotifySetupInstructions());
    }
}

function generateRandomString(length) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    let result = '';
    for (let i = 0; i < length; i++) {
        result += chars[bytes[i] % chars.length];
    }
    return result;
}

function base64UrlEncode(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createPkcePair() {
    const codeVerifier = generateRandomString(64);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
    return {codeVerifier, codeChallenge: base64UrlEncode(digest)};
}

function buildAuthUrl(codeChallenge, state, redirectUri) {
    const params = {
        response_type: 'code',
        client_id: SPOTIFY_CLIENT_ID,
        scope: SCOPES,
        redirect_uri: redirectUri,
        state: state,
        code_challenge_method: 'S256',
        code_challenge: codeChallenge,
        show_dialog: 'true'
    };
    return SPOTIFY_AUTH_URI + '?' + querystring.stringify(params);
}

async function exchangeCodeForToken(code, codeVerifier, redirectUri) {
    const body = querystring.stringify({
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: redirectUri,
        client_id: SPOTIFY_CLIENT_ID,
        code_verifier: codeVerifier
    });
    const response = await fetch(SPOTIFY_TOKEN_URI, {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: body
    });
    if (!response.ok) {
        const text = await response.text();
        throw new Error('Token exchange failed (' + response.status + '): ' + text);
    }
    return response.json();
}

function parseAuthRedirect(responseUrl, state, redirectUri) {
    const url = new URL(responseUrl);
    const error = url.searchParams.get('error');
    if (error) {
        throw new Error(formatAuthError('Spotify authorization failed: ' + error, redirectUri));
    }

    const code = url.searchParams.get('code');
    const returnedState = url.searchParams.get('state');
    if (!code) {
        throw new Error(formatAuthError('No authorization code in redirect URL: ' + responseUrl, redirectUri));
    }
    if (returnedState !== state) {
        throw new Error('OAuth state mismatch');
    }
    return code;
}

function authenticateWithSpotifyViaTab(authUrl, redirectUri, state, codeVerifier) {
    const redirectPrefix = redirectUri.split('?')[0];

    return new Promise((resolve, reject) => {
        let authTabId = -1;
        let settled = false;

        function cleanup() {
            browser.tabs.onUpdated.removeListener(onUpdated);
            browser.tabs.onRemoved.removeListener(onRemoved);
        }

        function finish(fn) {
            if (settled) {
                return;
            }
            settled = true;
            cleanup();
            fn();
        }

        function onRemoved(tabId) {
            if (tabId === authTabId) {
                finish(() => reject(new Error('Spotify login was cancelled.')));
            }
        }

        function onUpdated(tabId, changeInfo, tab) {
            const nextUrl = changeInfo.url || tab.url;
            if (tabId !== authTabId || !nextUrl || !nextUrl.startsWith(redirectPrefix)) {
                return;
            }

            let code;
            try {
                code = parseAuthRedirect(nextUrl, state, redirectUri);
            } catch (e) {
                finish(() => {
                    browser.tabs.remove(tabId).catch(() => {});
                    reject(e);
                });
                return;
            }

            finish(() => {
                exchangeCodeForToken(code, codeVerifier, redirectUri)
                    .then(resolve)
                    .catch((e) => reject(new Error(formatAuthError(e.message || e, redirectUri))))
                    .finally(() => browser.tabs.remove(tabId).catch(() => {}));
            });
        }

        browser.tabs.onRemoved.addListener(onRemoved);
        browser.tabs.onUpdated.addListener(onUpdated);
        browser.tabs.create({url: authUrl}).then((tab) => {
            authTabId = tab.id;
        }).catch((e) => {
            finish(() => reject(new Error(formatAuthError(e.message || e, redirectUri))));
        });
    });
}

async function authenticateWithSpotifyViaWebAuthFlow(authUrl, redirectUri, state, codeVerifier) {
    let responseUrl;
    try {
        responseUrl = await browser.identity.launchWebAuthFlow({
            url: authUrl,
            interactive: true
        });
    } catch (e) {
        throw new Error(formatAuthError('Spotify login was cancelled or blocked. ' + (e.message || e), redirectUri));
    }

    const code = parseAuthRedirect(responseUrl, state, redirectUri);
    return exchangeCodeForToken(code, codeVerifier, redirectUri);
}

export default async function authenticateWithSpotify() {
    assertClientIdConfigured();
    const redirectUri = getRedirectUri();
    console.log('Sloooop using redirect_uri:', redirectUri);
    const state = generateRandomString(16);
    const {codeVerifier, codeChallenge} = await createPkcePair();
    const authUrl = buildAuthUrl(codeChallenge, state, redirectUri);

    if (isFirefoxExtension()) {
        return authenticateWithSpotifyViaTab(authUrl, redirectUri, state, codeVerifier);
    }

    try {
        return await authenticateWithSpotifyViaWebAuthFlow(authUrl, redirectUri, state, codeVerifier);
    } catch (e) {
        throw new Error(formatAuthError(e.message || e, redirectUri));
    }
}
