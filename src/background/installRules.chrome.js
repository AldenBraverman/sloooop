export default function setupDeclarativeRules(validHost) {
    if (typeof chrome === 'undefined' || !chrome.declarativeContent || !chrome.declarativeContent.onPageChanged) {
        return;
    }

    chrome.declarativeContent.onPageChanged.removeRules(undefined, function () {
        chrome.declarativeContent.onPageChanged.addRules([
            {
                conditions: [
                    new chrome.declarativeContent.PageStateMatcher({
                        pageUrl: {hostEquals: validHost, schemes: ['https']}
                    })
                ],
                actions: [new chrome.declarativeContent.ShowPageAction()]
            }
        ]);
    });
}
