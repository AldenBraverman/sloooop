import './jquery-global';
import 'jqueryui';
import querystring from "querystring";
import browser from '../shared/browserApi';
import playerSeek from '../shared/spotifyPlayer';
import {AREA_NAME, getTrack, saveTrack} from '../shared/Storage';

import {injectCssToHead} from "./headUtilities";
import showDialog from "./showDialog";
import {
    getPlaybackBarTop,
    getProgressBarRect,
    getProgressTimeElapsedElement,
    getTrackLinkElement,
    getTrackObserverTarget
} from "./spotifyDom";

console.log("start content.js");
const SPOTIFY_PLAYER_EP = 'https://api.spotify.com/v1/me/player';
//TODO: should have a state machine
var enabled = false;
var containerDiv;
var dialogDiv;
var bearertoken;
var currentTrackId;
var currentTrackName;
var rangeMin = 0;
var rangeMax = 1;
var sliderDisabled = false;
var currentPlayingPosition;
var currentTrackIdDuration;

var isNotPremium;

var trackChangeObserver;
var playbackPositionObserver;
var logoutBtnObserver;
var playBtnObserver;
var theLogoutBtn;

var positionPollInterval;
var adjustContainerInterval;
var suppressStorageSync = false;
var isDraggingSlider = false;
var userAdjustedSlider = false;
var lastSeekAt = 0;
var lastAdjustSignature = '';
const SEEK_COOLDOWN_MS = 2000;

function updateSliderHandleLabels(values) {
    if (!dialogDiv) {
        return;
    }
    $("#" + dialogDiv.id).find(".ui-slider-handle").each(function (index) {
        if (values[index] !== undefined) {
            this.innerText = secondsToTime(values[index]);
        }
    });
}

function rangeSliderStartHandler() {
    isDraggingSlider = true;
    userAdjustedSlider = true;
}

function rangeSliderSlideHandler(event, ui) {
    updateSliderHandleLabels(ui.values);
}

function rangeSliderChangeHandler(event, ui) {
    isDraggingSlider = false;
    updateSliderHandleLabels(ui.values);
    if (suppressStorageSync || !userAdjustedSlider) {
        userAdjustedSlider = false;
        return;
    }
    userAdjustedSlider = false;
    rangeMin = ui.values[0];
    rangeMax = ui.values[1];
    window.dispatchEvent(new CustomEvent("sloop_range_change", {
        detail: {
            min: ui.values[0],
            max: ui.values[1],
        }
    }));
}

function applySliderValues(min, max) {
    if (!dialogDiv) {
        return;
    }
    rangeMin = min;
    rangeMax = max;
    suppressStorageSync = true;
    $("#" + dialogDiv.id).slider("values", [min, max]);
    updateSliderHandleLabels([min, max]);
    suppressStorageSync = false;
}

function styleSliderHandles() {
    $("#" + dialogDiv.id).css({width: '100%', height: '100%'});
    $("#" + dialogDiv.id).find(".ui-slider-handle").each(function () {
        $(this).css({
            width: '2.4em',
            height: '22px',
            top: '-8px',
            'font-size': '10px',
            'line-height': '22px',
            'text-align': 'center',
            cursor: 'grab',
            'pointer-events': 'auto',
            'z-index': '10001'
        });
    });
    $("#" + dialogDiv.id).find(".ui-slider-range").css({height: '6px', 'pointer-events': 'none'});
    $("#" + dialogDiv.id).find(".ui-widget-content").css({height: '6px', 'pointer-events': 'auto'});
}

function setupRangeSlider() {
    injectCssToHead("css/jquery-ui.css");
    injectCssToHead("css/jquery-ui.structure.css");
    injectCssToHead("css/jquery-ui.theme.css");

    //how to change colour, theme of slider?
    //.ui-widget-header
    //
    //.ui-widget-header
    //width: 2.2em;

    let options = {
        range: true,
        min: 0,
        max: 1,
        step: 1,
        values: [0, 1],
        start: rangeSliderStartHandler,
        slide: rangeSliderSlideHandler,
        change: rangeSliderChangeHandler
    };
    containerDiv = document.createElement("DIV");
    containerDiv.style.cssText = "position: fixed; top:0px; z-index: 10000; height: 28px; pointer-events: auto;";
    containerDiv.id = "sloopContainer";

    dialogDiv = document.createElement("DIV");
    dialogDiv.id = "looperSelection";
    dialogDiv.setAttribute("width", "100%");
    dialogDiv.setAttribute("height", "100%");

    containerDiv.appendChild(dialogDiv);
    document.body.appendChild(containerDiv);
    try {
        $("#" + dialogDiv.id).slider(options);
        styleSliderHandles();

    } catch (e) {
        console.log(e);
    }
    //.ui-widget.ui-widget-content
}

function setupOverlay() {
    return new Promise((resolve, reject) => {
        //setupWinJsDialog();
        //FIXME: BAD
        if (enabled === false || enabled === undefined) {
            setupRangeSlider();
        } else {
            console.log("DEBUG setupOverlay calling after overlay has been set up");
        }
        resolve();
        //FIXME reject?

    });
}

function teardownOverlay(sendResponse) {
    document.body.removeChild(containerDiv);
    if (sendResponse != undefined) {
        sendResponse(true);
    }
}

//TODO: add window or document change to reposition resize container
function adjustContainer() {
    if (!containerDiv) {
        return;
    }
    try {
        const progressRect = getProgressBarRect();
        if (!progressRect) {
            return;
        }
        const playbarTop = getPlaybackBarTop();
        const signature = progressRect.left + "|" + progressRect.width + "|" + playbarTop;
        if (signature === lastAdjustSignature) {
            return;
        }
        lastAdjustSignature = signature;
        containerDiv.style.left = progressRect.left + "px";
        containerDiv.style.width = progressRect.width + "px";
        const h = Number.parseFloat(containerDiv.style.height) || 28;
        containerDiv.style.top = ((playbarTop || progressRect.top) - h + 8) + "px";
    } catch (e) {
        console.log('adjustContainer failed', e);
    }
}

function startAdjustContainerLoop() {
    if (adjustContainerInterval) {
        return;
    }
    adjustContainer();
    adjustContainerInterval = setInterval(adjustContainer, 2000);
}

function stopAdjustContainerLoop() {
    if (adjustContainerInterval) {
        clearInterval(adjustContainerInterval);
        adjustContainerInterval = undefined;
    }
}

//decided not to use momentjs
function timeToSeconds(timeStr) {
    //expects something like xx:xx
    //no milliseconds
    let minutes;
    let seconds;
    let totalSeconds;
    let timeArr = timeStr.split(":");
    if (timeArr.length == 2) {
        minutes = Number.parseInt(timeArr[0]);
        seconds = Number.parseInt(timeArr[1]);
        totalSeconds = (minutes * 60) + seconds;
    } else {
        //assert, how?
    }
    return totalSeconds;
}

function secondsToTime(seconds) {
    const total = Math.floor(Number(seconds) || 0);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return mins + ":" + String(secs).padStart(2, '0');
}


//FIXME: some redundant
const moinit = {
    characterData: true,
    characterDataOldValue: true,
    childList: true,
    attributes: true,
    subtree: true
};
const moinit2 = {
    attributes: true
};

function playButtonMutationCallback(mutationList, observer) {
    if (currentTrackId !== undefined) {
        observer.disconnect();
        return;
    }
    mutationList.forEach((mutation) => {
        const label = mutation.target.getAttribute && mutation.target.getAttribute('aria-label');
        if (label && label.indexOf('Pause') !== -1 && bearertoken) {
            spotifyInitTrack(bearertoken).then(() => {
                observer.disconnect();
            }).catch(() => {});
        }
    });
}

function trackMutationCallback(mutationList, observer) {
    // mutatation.target.data
    // mutatation.target.nodeType
    // mutatation.target.nodeValue
    // mutatation.target.wholeText
    // mutatation.target.textContent
    //currentTrackId = undefined;

    let nowt1 = getTrackLinkElement();
    if (!nowt1) {
        return;
    }
    let trackName = nowt1.innerText;
    console.log("DEBUG TRACK CHANGE trackMutationCallback " + trackName);
    spotifyInitTrack(bearertoken).then((res) => {
        console.log(res);

    }).catch((e) => {
        console.log(e);
    });
}

function positionMutationCallback(mutationList, observer) {
    //hard to figure out the source
    mutationList.forEach((mutation) => {
        let position = timeToSeconds(mutation.target.textContent);
        console.log("mutationCallback " + mutation.type + " " + mutation.target + " " + mutation.target.textContent + " " + mutation.target.nodeValue);
        //change the range values

        //FIXME: are these events being triggered multiple times?
        var event = new CustomEvent("sloop_position_change", {
            detail: {
                position: position
            }
        });
        window.dispatchEvent(event);
    });
}

function logoutBtnHandler(e) {
    console.log("DEBUG logoutBtnHandler " + e.target + " " + e.target.innerText);
    //send message to bg
    browser.runtime.sendMessage({type: "user_logout"}).then(function (response) {
        console.log("DEBUG prevClick=" + prevClick);
        prevClick.apply();
    });
}

function logoutClickedCallback(mutationList, observer) {
    mutationList.forEach((mutation) => {
        let data_test_id = mutation.target.getAttribute('aria-expanded');
        console.log("mutationCallback " + mutation.type + " " + mutation.target + " " + mutation.target.textContent + " " + mutation.target.nodeValue + " data_test_id=" + data_test_id);
        //change the range values
        if (data_test_id == 'true') {
            let logoutBtns = $('button:contains("Log out")');
            try {
                if (logoutBtns != undefined) {


                    for (let logoutBtn of logoutBtns) {
                        if (logoutBtn.innerText == 'Log out') {
                            prevClick = logoutBtn.click;
                            console.log("DEBUG " + logoutBtn + " logoutBtn.innerText=" + logoutBtn.innerText + " " + prevClick);

                            //logoutBtn.addEventListener("click", logoutBtnHandler);
                            logoutBtn.onclick = logoutBtnHandler;
                            theLogoutBtn = logoutBtn;
                            console.log("DEBUG logoutBtn" + logoutBtn + " " + logoutBtn.click + " " + prevClick);

                            break;
                        }
                    }

                } else {
                    alert("logoutBtn is undefined");
                }
            } catch (e) {
                console.log("logout mutation error  " + e);
            }
        }
    });
}

function observePlayStart() {
    let obs = document.querySelectorAll("button[data-testid='control-button-playpause']")[0];
    //if undefined, it could mean that it is already playing
    //how to do compound or fallback css selector?

    // if (obs == undefined) {
    //     obs = document.querySelectorAll("button[data-testid='control-button-pause']")[0];
    // }
    //if its still undefined, we try this again
    if (obs != undefined) {
        playBtnObserver = new MutationObserver(playButtonMutationCallback);
        playBtnObserver.observe(obs, moinit2);
    } else {
        console.log("ASSERT obs undefined ");
        setTimeout(observePlayStart, 1000);
    }
}

function observeLogout() {
    let obs = document.querySelectorAll('button[data-testid="user-widget-link"]')[0];
    if (obs != undefined) {
        logoutBtnObserver = new MutationObserver(logoutClickedCallback);
        logoutBtnObserver.observe(obs, moinit2);
    } else {
        console.log("ASSERT obs undefined ");
        setTimeout(observeLogout, 1000);
    }
}

function startPositionPolling() {
    if (positionPollInterval) {
        return;
    }
    positionPollInterval = setInterval(() => {
        if (!enabled || !bearertoken) {
            return;
        }
        fetch(SPOTIFY_PLAYER_EP, {
            headers: {
                'Accept': 'application/json',
                'Authorization': 'Bearer ' + bearertoken
            }
        }).then((result) => {
            if (result.status === 200) {
                return result.json();
            }
            return null;
        }).then((resp) => {
            if (!resp) {
                return;
            }
            if (resp.progress_ms != null) {
                const position = Math.floor(resp.progress_ms / 1000);
                window.dispatchEvent(new CustomEvent("sloop_position_change", {
                    detail: {position: position}
                }));
            }
            if (resp.item && resp.item.id && resp.item.id !== currentTrackId && resp.currently_playing_type === 'track') {
                spotifyInitTrack(bearertoken).catch((e) => console.log(e));
            }
        }).catch(() => {});
    }, 1000);
}

function stopPositionPolling() {
    if (positionPollInterval) {
        clearInterval(positionPollInterval);
        positionPollInterval = undefined;
    }
}

function observePlaybackPosition() {
    startPositionPolling();
}

function observeTracksParent() {
    let trackInfoParent = getTrackObserverTarget();
    if (trackInfoParent != undefined) {
        trackChangeObserver = new MutationObserver(trackMutationCallback);
        trackChangeObserver.observe(trackInfoParent, moinit2);
    } else {
        console.log("track observer target not found, retrying");
        setTimeout(observeTracksParent, 1000);
    }
}

function observeTracks() {


    //a[data-testid="nowplaying-track-link"]
    //FIXME: unsure what the second one is
    let nowt1 = getTrackLinkElement();
    console.log("POOP observeTracks");
    if (nowt1 != undefined) {
        trackChangeObserver = new MutationObserver(trackMutationCallback);
        trackChangeObserver.observe(nowt1, moinit);
    } else {
        console.log("ASSERT nowt undefined ");
        setTimeout(observeTracks, 1000);
    }
}

function setupObservers() {
    observePlaybackPosition();
    observeTracksParent();
    //observeTracks();

    observeLogout();
    observePlayStart();
}

function teardownObservers() {
    stopPositionPolling();
    stopAdjustContainerLoop();
    if (playbackPositionObserver != undefined) {
        playbackPositionObserver.disconnect();
    }
    if (trackChangeObserver != undefined) {
        trackChangeObserver.disconnect();
    }
}

function normalizeSliderRange(duration, min, max) {
    let normalizedMin = min;
    let normalizedMax = max;
    if (duration !== undefined && duration > 1) {
        if (normalizedMax <= 1 || normalizedMax > duration) {
            normalizedMax = duration;
        }
        if (normalizedMin < 0 || normalizedMin >= normalizedMax) {
            normalizedMin = 0;
        }
    }
    return {min: normalizedMin, max: normalizedMax};
}

function handleDurationChange(event) {
    const duration = event.detail.duration;
    let min = event.detail.min !== undefined ? event.detail.min : 0;
    let max = event.detail.max !== undefined ? event.detail.max : (duration !== undefined ? duration : rangeMax);
    const normalized = normalizeSliderRange(duration, min, max);
    min = normalized.min;
    max = normalized.max;

    if (!dialogDiv) {
        return;
    }

    let currentSliderMax = 1;
    try {
        currentSliderMax = $("#" + dialogDiv.id).slider("option", "max");
    } catch (e) {
        currentSliderMax = 1;
    }

    const needsFullInit = duration !== undefined && currentSliderMax !== duration;

    if (needsFullInit) {
        currentTrackIdDuration = duration;
        suppressStorageSync = true;
        $("#" + dialogDiv.id).slider({
            range: true,
            min: 0,
            max: duration,
            step: 1,
            values: [min, max],
            start: rangeSliderStartHandler,
            slide: rangeSliderSlideHandler,
            change: rangeSliderChangeHandler
        });
        styleSliderHandles();
        rangeMin = min;
        rangeMax = max;
        updateSliderHandleLabels([min, max]);
        suppressStorageSync = false;
        console.log("DEBUG SLIDER INIT duration=" + duration + " range=" + min + "-" + max);
    } else if (min !== rangeMin || max !== rangeMax) {
        applySliderValues(min, max);
    }
    adjustContainer();
    startAdjustContainerLoop();
}

function handlePositionChange(event) {
    currentPlayingPosition = event.detail.position;
    if (!isDraggingSlider) {
        checkPlayingPosition();
    }
}

function handleRangeChange(event) {
    rangeMin = event.detail.min;
    rangeMax = event.detail.max;

    if (currentTrackId !== undefined && !suppressStorageSync) {
        suppressStorageSync = true;
        saveTrack(currentTrackId, rangeMin, rangeMax).finally(() => {
            suppressStorageSync = false;
        });
    }
}

function checkPlayingPosition() {


    let nowt1 = getTrackLinkElement();
    let tempTrackName;
    if (nowt1 != undefined) {
        tempTrackName = nowt1.innerText;
    }
    //FIXME: this might call while
    if (tempTrackName == currentTrackName) {
        //if rangeMax is default or unset then dont care
        if (!(rangeMin == 0 && (rangeMax == currentTrackIdDuration || rangeMax == 1))) {
            //NB: if the max is not set but the min is, the playback cant seek back if it reaches the end
            //so we have to offset against 1second, however this is a bit iffy and buggy
            let offset = 0;
            if (rangeMax == currentTrackIdDuration) {
                offset = 1;
            }
            if (currentPlayingPosition < rangeMin || currentPlayingPosition >= (rangeMax - offset)) {
                const now = Date.now();
                if (now - lastSeekAt < SEEK_COOLDOWN_MS) {
                    return;
                }
                lastSeekAt = now;
                seek(Number.parseInt(rangeMin) * 1000);
            }
        } else {
            if (currentPlayingPosition < rangeMin || currentPlayingPosition > rangeMax) {
                console.log("DEBUG ASSERT shouldnt happen tempTrackName=" + tempTrackName + " currentTrackName=" + currentTrackName + " currentTrackId=" + currentTrackId + " currentTrackIdDuration=" + currentTrackIdDuration + " pos=" + currentPlayingPosition + " " + rangeMin + " " + rangeMax);
            }
        }
    } else {
        console.log("DEBUG track changed! tempTrackName=" + tempTrackName + " currentTrackName=" + currentTrackName + " currentTrackId=" + currentTrackId + " currentTrackIdDuration=" + currentTrackIdDuration + " pos=" + currentPlayingPosition + " " + rangeMin + " " + rangeMax);
    }

}

function handleEpisode(resp, resolve, reject) {
    //FIXME: probably make into a global constant
    let nowTrack = getTrackLinkElement();
    if (nowTrack !== undefined) {
        //FIXME: the correct and only way to do this
        //is ot fetch the url and extract the id from the current url
        let trackid = nowTrack.innerText;
        let trackname = trackid;
        let trackprogress = resp.progress_ms;
        //fetch the duration from the player
        let pbpos = getProgressTimeElapsedElement();

        if (pbpos !== undefined) {
            let trackduration_s = timeToSeconds(pbpos.innerText);

            //FIXME: duplicated code
            currentTrackId = trackid;
            currentTrackName = trackname;
            currentTrackIdDuration = trackduration_s;
            let status;
            getTrack(trackid).then((result) => {
                let detail = {
                    duration: trackduration_s,
                    min: 0,
                    max: trackduration_s
                };

                if (result !== undefined) {
                    console.log(result.min + " " + result.max);
                    //emit event
                    if (result.min !== undefined) {
                        detail.min = result.min;
                    }
                    if (result.max !== undefined) {
                        detail.max = result.max;
                    }
                }

                let event = new CustomEvent("sloop_slider_init", {detail: detail});
                window.dispatchEvent(event);
                status = result.status;
            }).catch((error) => {
                //FIXME: necessary?
                saveTrack(trackid, 0, trackduration_s);
            }).finally(() => {
                resolve({trackId: currentTrackId, trackName: currentTrackName, status: status});
            });
        } else {
            reject();
        }

    } else {
        reject();
    }

}

function handleTrack(resp, resolve) {
    let trackid = resp.item.id;
    let trackname = resp.item.name;
    let trackduration = resp.item.duration_ms;
    let trackduration_s = Math.ceil(Number.parseInt(resp.item.duration_ms) / 1000);
    let trackprogress = resp.progress_ms;
    console.log("DEBUG  API CALLED " + trackid + " " + trackname + " " + trackduration + " " + trackprogress);

    currentTrackId = trackid;
    currentTrackName = trackname;
    currentTrackIdDuration = trackduration_s;
    let status;
    getTrack(trackid).then((result) => {
        let detail = {
            duration: trackduration_s,
            min: 0,
            max: trackduration_s
        };

        if (result !== undefined) {
            if (result.min !== undefined) {
                detail.min = result.min;
            }
            if (result.max !== undefined) {
                detail.max = result.max;
            }
        }
        const normalized = normalizeSliderRange(trackduration_s, detail.min, detail.max);
        detail.min = normalized.min;
        detail.max = normalized.max;

        let event = new CustomEvent("sloop_slider_init", {detail: detail});
        window.dispatchEvent(event);
        status = result.status;
    }).catch((error) => {
        //FIXME: necessary?
        saveTrack(trackid, 0, trackduration_s);
    }).finally(() => {
        resolve({trackId: currentTrackId, trackName: currentTrackName, status: status});
    });

}

function spotifyInitTrack(token) {
    return new Promise((resolve, reject) => {
        let qs = {};
        let fetchOptions = {
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'Authorization': 'Bearer ' + token
            }

        };
        let uri = SPOTIFY_PLAYER_EP + querystring.stringify(qs);
        fetch(uri, fetchOptions).then((result) => {

            console.log(result.status);
            switch (result.status) {
                case 200:
                    result.json().then(resp => {
                        //FIXME: theres still the possibility of reject in the switch

                        if (sliderDisabled === true) {
                            $(".ui-slider-handle").css('background', '#f6f6f6');
                            $(".ui-widget-content").css('background', '#f6f6f6');
                            $(".ui-widget-header").css('background', '#f6a828');
                            sliderDisabled = false;
                        }
                        switch (resp.currently_playing_type) {
                            case 'track':
                                handleTrack(resp, resolve);
                                break;
                            case 'episode':
                                handleEpisode(resp, resolve);
                                //NB: #46
                                //get the current tab url
                                console.log("POOP episode");

                                reject();
                                break;
                            default:
                                alert("ASSERT! ");
                                reject();
                                break;
                        }
                    });
                    break;
                case 403:
                    console.log(" user is not premium" + result.status);
                    //FIXME: move this out
                    isNotPremium = true;
                    reject(result.status);
                    //fetch value from playbar
                    break;
                case 204:
                    //there was nothing playing in the player
                    sliderDisabled = true;

                    //FIXME: unsure where to best put this
                    $(".ui-slider-handle").css('background', '#aaa');
                    $(".ui-widget-content").css('background', '#aaa');
                    $(".ui-widget-header").css('background', '#aaa');
                    break;
                default:
                    console.log(" " + result.status);
                    //fetch value from playbar
                    //this would mean there was no playback
                    reject(result.status);
                    break;
            }

        }).catch((e) => {
            console.log("spotifyInitTrack failed", e);
            reject(e);
        });
    });
}

function seek(ms) {
    console.log("seeking to " + ms + " bearertoken=" + bearertoken);
    if (isNotPremium == false &&
        (bearertoken != undefined && bearertoken != '')) {
        if (ms != undefined) {
            playerSeek(bearertoken, ms).then((result) => {
                console.log(result);
            }).catch((e) => {
                console.log(e);
            });
        } else {
            console.log("ASSERT seek ms=" + ms);
        }
    } else {
        console.log("User is not premium");
    }
}

browser.runtime.onMessage.addListener(onMessageHandler);
browser.storage.onChanged.addListener(handleStorageChanged);

window.addEventListener('resize', adjustContainer);
window.addEventListener('sloop_position_change', handlePositionChange, false);
window.addEventListener('sloop_range_change', handleRangeChange, false);
window.addEventListener('sloop_slider_init', handleDurationChange, false);

function handleStorageChanged(changes, areaName) {
    if (suppressStorageSync || areaName !== AREA_NAME) {
        return;
    }
    for (let key in changes) {
        if (key !== currentTrackId) {
            continue;
        }
        let storageChange = changes[key];
        let newValue = storageChange.newValue;
        if (!newValue || newValue.min === undefined || newValue.max === undefined) {
            continue;
        }
        if (newValue.min === rangeMin && newValue.max === rangeMax) {
            continue;
        }
        if (currentTrackIdDuration > 1 && newValue.max <= 1) {
            continue;
        }
        applySliderValues(newValue.min, newValue.max);
    }
}

function checkUserLoggedIn() {
    return new Promise((resolve, reject) => {
        //data-testid="user-widget-name"
        let accountName = document.querySelectorAll("span[data-testid='user-widget-name']");
        if (accountName.length === 0) {
            reject(false);
        } else {
            resolve({accountName: accountName[0].innerText});
        }
    });
}

function onMessageHandler(msg, sender, sendResponse) {
    if (msg.text === 'enable_extension') {
        //open tab
        //1. setup overlay
        //2. check if playing
        //3. call api if playing
        // "is_playing": false

        // NB: at this stage it is assumed that user product is always 'Premium'
        // checkUserAccount(bearertoken).then((result) => {
        //     result.json().then(resp => {
        //         if (resp.product == 'premium') {
        setupOverlay().then(() => {
            startAdjustContainerLoop();
            if (enabled === false || enabled === undefined) {
                setupObservers();
            }

            //getPlaybackController();
            spotifyInitTrack(bearertoken).then((res) => {
                console.log(res)
            }).catch((e) => {
                console.log(e)
            });
            //if 204
            enabled = true;
            isNotPremium = false;
            sendResponse(true);
        });
    }

    if (msg.text === 'display_auth_error') {
        showDialog('Spotify setup required', msg.payload.message,
            {text: 'Ok', callback: dismissDialog})
            .then((dialog) => {
                dialog.winControl.show();
            }).catch((e) => {
            console.log(e);
        });
        sendResponse(true);
    }

    if (msg.text === 'display_premium_warning') {
        isNotPremium = false;

        showDialog('Not Premium', 'You need to be premium to use this extension',
            {text: 'Ok', callback: dismissDialog},
            {text: 'Upgrade', callback: forwardUpgrade})
            .then((dialog) => {
                dialog.winControl.show();
            }).catch((e) => {
            console.log(e);
        });
        sendResponse(true);
    }

    if (msg.text === 'is_user_logged_in') {
        checkUserLoggedIn().then((result) => {
            sendResponse(result);
        }).catch((e) => {
            sendResponse(false);
        });

    }

    if (msg.text === 'disable_extension') {
        if (enabled === true) {
            teardownOverlay(sendResponse);
            teardownObservers();
            enabled = false;
        }
    }

    //called by authflow
    if (msg.text === 'set_bearer') {
        console.log("DEBUG  msg.payload.bearer " + msg.payload.bearer);

        bearertoken = msg.payload.bearer;
        sendResponse(true);
    }

    if (msg.text === 'notify_bearer_expire') {
        showDialog('Bearer Expired', 'You need to refetch the bearer ',
            {text: 'Ok', callback: dismissDialog},
            {text: 'Refresh', callback: refreshBearer})
            .then((dialog) => {
                dialog.winControl.show();
            }).catch((e) => {
                console.log(e);
        });

        sendResponse(true);
    }
    return true;
}

function refreshBearer() {
    console.log("refreshBearer");
    browser.runtime.sendMessage({type: "refresh_bearer"}).then(function (response) {
        console.log("DEBUG refreshBearer=");
    });
}

function forwardUpgrade() {
    console.log("forwardUpgrade");
    window.open("https://www.spotify.com/premium/");
}

function dismissDialog() {
    console.log("dismissDialog");
}

console.log("end content.js");
// if (chrome != undefined && chrome.runtime != undefined) {
//     chrome.runtime.onMessage.addListener(onMessageHandler);
// } else if (browser != undefined && browser.runtime != undefined) {
//     browser.runtime.onMessage.addListener(onMessageHandler);
// } else {
//     alert("assert");
// }

// export default function SloopContentScript(){
//     function stuff(){
//         console.log("stuff");
//     }
// }
//somehow script starts but fetch not executing, try tab executeScript
//import './InterceptFetch';
