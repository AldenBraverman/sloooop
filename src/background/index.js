//pageAction
//show content dialog

import browser from "../shared/browserApi";
import authenticateWithSpotify, {getRedirectUri, getSpotifySetupInstructions, formatRedirectUriHelp} from "../shared/spotifyAuthPkce";
import setupDeclarativeRules from "./installRules";
import checkUserAccount from "../shared/spotifyMe";

//console.log("start bg.js");
const VALID_HOST = 'open.spotify.com';

export default function init() {
    //alert("bg init");
}
var enabledMap = {};

var bearerUserMap = {};
var lastTabId = -1;
var lastWindowId = -1;
var lastTabIndex = -1;
var bearerFetchTimeStamp;
var bearerFetchTimeStampExpire;
var bearerToken;
var currentUser;
var bearerTimeout;

function hasToken() {
    let res = false;
    if ((bearerToken !== undefined && bearerToken !== '')) {

        //check if date expired
        let diff = (bearerFetchTimeStampExpire - Date.now());
        if (diff > 0) {
            res = true;
        }
    }
    return res;
}

function isTokenValid() {
    let res = false;
    //check if date expired
    let diff = tokenTimeLeft();
    if (diff > 0) {
        res = true;
    }
    return res;
}

function tokenTimeLeft() {
    return (bearerFetchTimeStampExpire - Date.now());
}

function installExtension() {
    setupDeclarativeRules(VALID_HOST);
    console.log(formatRedirectUriHelp());
}

function notifyAuthError(tabId, message) {
    console.error('Sloooop auth error:', message);
    browser.notifications.create({
        type: 'basic',
        iconUrl: 'images/48_activate.png',
        title: 'Sloooop authentication failed',
        message: message.split('\n')[0]
    }).catch(() => {});
    if (tabId !== undefined && tabId !== -1) {
        browser.tabs.sendMessage(tabId, {
            text: 'display_auth_error',
            payload: {message: message}
        }).catch(() => {});
    }
}

function showPageActionForTab(tab) {
    browser.pageAction.show(tab.id).catch(() => {});
    updateIcon(tab);
}

//NB: always expects that the url is VALID_HOST but we do this rather redundant check anyways?
function updateIcon(thistab) {
    let u1 = new URL(thistab.url);
    if (u1.host === VALID_HOST) {
        if (enabledMap[thistab.id] === false || enabledMap[thistab.id] === undefined) {
            //FIXME make const maps
            browser.pageAction.setIcon({tabId: thistab.id, path: "images/32_1_inactive.png"}).then((r) => {
                console.log("setIcon " + r);
            });
        } else if (enabledMap[thistab.id] === true) {
            browser.pageAction.setIcon({tabId: thistab.id, path: "images/32_2_active.png"}).then((r) => {
                console.log("setIcon " + r);
            });
        }
    } else {
        alert("ASSERT " + u1.host);
    }

    // else {
    //     console.log("updateIcon " + thistab.id + " " + thistab.url);
    //     chrome.pageAction.setIcon({tabId: thistab.id, path: "images/32_0_unavailable.png"}, (r) => {
    //         console.log("setIcon " + r);
    //     });
    // }
}

function setBearerToken(tokenData) {
    bearerToken = tokenData.access_token;
    bearerFetchTimeStamp = Date.now();
    let expires_ms = (Number.parseFloat(tokenData.expires_in) * 1000);
    bearerFetchTimeStampExpire = bearerFetchTimeStamp + expires_ms;
    console.log("DEBUG bearer timeout expires_ms=" + expires_ms);
    if (bearerTimeout !== undefined) {
        clearTimeout(bearerTimeout);
    }
    bearerTimeout = setTimeout(handleBearerTimeout, expires_ms);
}

function startAuthFlow(thistab) {
    return authenticateWithSpotify()
        .then((tokenData) => {
            setBearerToken(tokenData);
            return checkUserAccount(tokenData.access_token)
                .then((result) => result.json())
                .then((body) => {
                    bearerUserMap[tokenData.access_token] = body.id;
                    currentUser = body;
                    return enableExtensionFlow(tokenData.access_token);
                });
        })
        .then(() => {
            updateIcon(thistab);
        })
        .catch((e) => {
            const message = e && e.message ? e.message : String(e);
            notifyAuthError(thistab.id, message);
        });
}

function pageActionClick(thistab) {

    console.log("DEBUG pageActionClick " + thistab.id);
    //does this trigger for unavailable

    if (enabledMap[thistab.id] == undefined) {
        enabledMap[thistab.id] = false;
    }

    if (enabledMap[thistab.id] == false) {

        lastTabId = thistab.id;
        lastTabIndex = thistab.index;
        lastWindowId = thistab.windowId;
        if (currentUser === undefined && !hasToken()) {
            startAuthFlow(thistab);
        } else {
            //do we actually have the token?
            //theres no way ot know whether we have the token here at all
            //we should just check the global
            //FIXME: dupe
            console.log("hasToken=" + hasToken() + " isTokenValid=" + isTokenValid());
            console.log("tokenTimeLeft=" + tokenTimeLeft());
            enableExtensionFlow(bearerToken)
                .then((r) => {
                    console.log(r);
                    updateIcon(thistab);
                })
                .catch((e) => {
                    console.log(e);
                });
            //FIXME: redundant?

        }

    } else {
        disableExtensionWrapper(thistab);
    }


}

function disableExtensionWrapper(thistab) {
    browser.tabs.sendMessage(thistab.id,
        {
            "text": 'disable_extension'
        }).then((result2) => {
            console.log("finished disabling message " + result2);
            enabledMap[thistab.id] = false;
            updateIcon(thistab);
        });
}

function injectScriptPath(tabId, scriptFilePath, runAt) {
    //console.log("injectScriptPath " + tabId + "\n" + scriptFilePath);
    if (runAt === undefined) {
        runAt = "document_start";
    }
    return new Promise((resolve, reject) => {
        browser.tabs.executeScript(tabId, {"file": scriptFilePath, "runAt": runAt}).then((result) => {
            console.log(result);
            resolve(result);
        });
    });
}

function handleBearerTimeout() {
    console.log("DEBUG bearer handleBearerTimeout");
    browser.tabs.sendMessage(lastTabId,
        {
            "text": 'notify_bearer_expire'
        }).then((result2) => {
            console.log("finished set bearer" + result2);
        });
    //no tab id how
}

function cachedCheckUserAccount(token) {
    return new Promise((resolve, reject) => {
        if (currentUser === undefined) {
            checkUserAccount(token)
                .then((result) => {
                    result.json().then(body => {
                        currentUser = body;
                        resolve(currentUser);
                    }).catch((e) => {
                        reject(e);
                    });

                })
                .catch((e) => {
                    //FIXME: when can this happen and how to handle and retry?
                    reject(e);
                });

        } else {
            resolve(currentUser);
        }
    });
}

function enableExtensionFlow(bearerToken) {
    return new Promise((resolve, reject) => {
        //FIXME: how to resolve successive user calls?
        cachedCheckUserAccount(bearerToken)

            .then((resp) => {
                //check premium
                let userId = resp.id;

                if (bearerUserMap[bearerToken] === undefined || bearerUserMap[bearerToken] !== userId) {
                    console.log("DEBUG USER the current user=" + userId + " token is empty");
                    //TODO: do something, what?
                    alert("DEBUG USER the current user=" + userId + " token is empty");
                } else {
                    console.log("DEBUG USER current user=" + userId + " token is " + bearerUserMap[bearerToken]);
                }
                if (resp.product === 'premium') {
                    browser.tabs.sendMessage(lastTabId,
                        {
                            "text": 'set_bearer',
                            "payload": {bearer: bearerToken}
                        }).then((result2) => {
                            console.log("finished set bearer" + result2);
                            browser.tabs.highlight({windowId: lastWindowId, tabs: lastTabIndex}).then((window) => {
                                console.log("DEBUG  focused lastTabId=" + lastTabId + " lastWindowId=" + lastWindowId + " " + lastTabIndex);
                                browser.tabs.sendMessage(lastTabId,
                                    {
                                        "text": 'enable_extension'
                                    }).then((result2) => {
                                        console.log("finished enabling message " + result2);
                                        resolve(true);
                                    });
                                enabledMap[lastTabId] = true;

                            });
                        });
                } else {
                    //FIXME: bad
                    clearTimeout(bearerTimeout);
                    enabledMap[lastTabId] = false;

                    browser.tabs.highlight({windowId: lastWindowId, tabs: lastTabIndex}).then((window) => {
                        console.log("DEBUG not premium! focused lastTabId=" + lastTabId + " lastWindowId=" + lastWindowId + " " + lastTabIndex);
                        currentUser = undefined;
                        browser.tabs.sendMessage(lastTabId,
                            {
                                "text": 'display_premium_warning'
                            }).then((result2) => {
                                console.log("finished enabling message " + result2);
                                resolve(true);
                            });

                    });
                }
            })
            .catch((e) => {
                reject(e);
            });
        //FIXME: where to call reject?
    });
}

function handleUserLogout(tabId) {
    if (bearerTimeout !== undefined) {
        clearTimeout(bearerTimeout);
    }

    currentUser = undefined;
    bearerToken = undefined;
    enabledMap[tabId] = false;
}

function handleRefreshBearer(tabId) {

}

function onTabCreated(tab) {
    console.log("onTabCreated " + tab.id + " " + tab.url + " " + tab.pendingUrl);
}

function onTabUpdated(tabId, changeInfo, tab) {
    if (changeInfo.status === 'complete') {
        console.log("DEBUG onTabUpdated currentUser=" + currentUser + " tab.id=" + tab.id + " " + tab.url + " " + changeInfo.status);

        let u1;
        if (tab.url !== undefined && tab.url !== "") {
            u1 = new URL(tab.url);
        }

        if (u1 && u1.host === VALID_HOST) {
            showPageActionForTab(tab);
            isUserLoggedIn(tabId).then((result) => {
                console.log(result.accountName + " is logged in");
            }).catch(() => {
                console.log("user logged out");
                handleUserLogout(tabId);
                updateIcon(tab);
            });
        }
    }
}

function isUserLoggedIn(tabId) {
    return new Promise((resolve, reject) => {
        browser.tabs.sendMessage(tabId,
            {
                "text": 'is_user_logged_in'
            }).then((result) => {
                if (result === undefined || result === false) {
                    reject(false);
                } else {
                    resolve(result);
                }
            });
    });
}

function onTabRemoved(tabId, removeInfo) {
    if (enabledMap[tabId] !== undefined && enabledMap[tabId] === true) {
        enabledMap[tabId] = false;
        //currentUser = undefined;
    }
}

function backgroundMessageHandler(request, sender, sendResponse) {
    console.log(sender.tab ?
        "from a content script:" + sender.tab.url :
        "from the extension");
    if (request.type == "user_logout") {
        console.log("DEBUG " + request.type + " " + request.tab + " " + sender.tab.id);
        browser.tabs.sendMessage(sender.tab.id,
            {
                "text": 'disable_extension'
            }).then((result2) => {
                console.log("finished disabling message " + result2);
            });
        enabledMap[sender.tab.id] = false;
        handleUserLogout(sender.tab.id);
        sendResponse();
    }

    if (request.type == "refresh_bearer") {
        console.log("DEBUG " + request.type + " " + request.tab + " " + sender.tab.id);
        currentUser = undefined;
        bearerToken = undefined;
        enabledMap[sender.tab.id] = false;
        //FIXME: change to logical naming
        pageActionClick(sender.tab);
        sendResponse();
    }
}

browser.tabs.onCreated.addListener(onTabCreated);
browser.tabs.onRemoved.addListener(onTabRemoved);
browser.tabs.onUpdated.addListener(onTabUpdated);
browser.runtime.onInstalled.addListener(installExtension);
browser.runtime.onMessage.addListener(backgroundMessageHandler);
browser.pageAction.onClicked.addListener(pageActionClick);
//console.log("end bg.js");
