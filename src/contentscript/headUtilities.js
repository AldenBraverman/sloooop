'use strict';

import browser from '../shared/browserApi';

export function injectCssToHead(cssFile) {
    injectLinkToHead(cssFile, "text/css").rel = "stylesheet";
}

export function injectLinkToHead(filePath, type) {
    let link = document.createElement("LINK");

    link.type = type;
    link.href = browser.runtime.getURL(filePath);
    document.head.appendChild(link);
    return link;
}
