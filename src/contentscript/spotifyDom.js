'use strict';

function firstMatch(selectors) {
    for (const selector of selectors) {
        const el = document.querySelector(selector);
        if (el) {
            return el;
        }
    }
    return undefined;
}

export function getProgressBarElement() {
    return firstMatch([
        '[data-testid="playback-progressbar"]',
        'div[data-testid="progress-bar-background"]',
        '.playback-progressbar-container',
        '.playback-bar'
    ]);
}

export function getPlaybackFooter() {
    return firstMatch([
        'footer[data-testid="now-playing-bar"]',
        'footer'
    ]);
}

export function getProgressTimeElapsedElement() {
    const byTestId = firstMatch([
        '[data-testid="playback-position"]',
        '.playback-bar__progress-time-elapsed'
    ]);
    if (byTestId) {
        return byTestId;
    }

    const footer = getPlaybackFooter();
    if (!footer) {
        return undefined;
    }

    const timePattern = /^\d+:\d{2}$/;
    for (const el of footer.querySelectorAll('span, div, time')) {
        if (el.children.length > 0) {
            continue;
        }
        const text = (el.textContent || '').trim();
        if (timePattern.test(text)) {
            return el;
        }
    }
    return undefined;
}

export function getTrackLinkElement() {
    return firstMatch([
        'a[data-testid="context-item-link"]',
        '[data-testid="now-playing-widget"] a[href*="/track/"]',
        '[data-testid="now-playing-widget"] a',
        'footer a[data-testid="context-item-link"]'
    ]);
}

export function getTrackObserverTarget() {
    const trackLink = getTrackLinkElement();
    if (trackLink) {
        return trackLink.parentElement || trackLink;
    }
    return firstMatch([
        '[data-testid="now-playing-widget"]',
        'footer [data-testid="now-playing-widget"]',
        'div[role="contentinfo"]',
        getPlaybackFooter()
    ]);
}

export function getProgressBarRect() {
    const progressEl = getProgressBarElement();
    if (!progressEl) {
        return undefined;
    }
    const rect = progressEl.getBoundingClientRect();
    if (rect.width <= 0) {
        return undefined;
    }
    return rect;
}

export function getPlaybackBarTop() {
    const footer = getPlaybackFooter();
    const progressEl = getProgressBarElement();
    const rect = progressEl?.getBoundingClientRect() || footer?.getBoundingClientRect();
    return rect ? rect.top : undefined;
}
