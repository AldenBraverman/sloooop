'use strict';

import browser from './browserApi';

export const AREA_NAME = 'local';

//IDEA: best is to have a framework where we bind a runtime variable to a storage key
//Storage.bind(localVar, storageKey);
//bindMap[key] = Array()
//bindMap['rangeMin'] = ['']
// for(const i of bindMap){
//     for(const j in bindMap[i])
//         }


export function saveTrack(trackId, min, max) {
    let trackValues = {
        min: min,
        max: max
    };
    console.log("DEBUG  SAVE TRACK! " + trackId + " " + min + " " + max);
    let item = {};
    item[trackId] = trackValues;
    return browser.storage.local.set(item).then(function () {
        console.log('SAVE TRACK Value for ' + trackId + ' is set to ' + trackValues.min + " " + trackValues.max);
    });
}

export function getTrack(trackId) {
    return new Promise((resolve, reject) => {
        browser.storage.local.get(trackId).then(function (trackValues) {
                console.log("DEBUG  GOT VALUES " + trackId + " trackValues[trackId]=" + trackValues[trackId]);
                resolve(trackValues[trackId]);
        }).catch(() => {
                reject();
        });
    });
}
