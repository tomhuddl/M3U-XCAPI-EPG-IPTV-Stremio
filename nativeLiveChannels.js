"use strict";

// A proxy that hides the original device can explicitly select this view by
// adding the suffix to the existing configuration token in its manifest URL.
// The suffix is not part of the encrypted token or the provider cache identity.
const SIMPLE_LIVE_SUFFIX = "~simple";
function hasSimpleLiveSuffix(token) {
    return typeof token === "string" && token.endsWith(SIMPLE_LIVE_SUFFIX);
}

function unwrapLiveToken(token) {
    return hasSimpleLiveSuffix(token) ? token.slice(0, -SIMPLE_LIVE_SUFFIX.length) : token;
}

function usesSimpleLiveChannels(userAgent) {
    const agent = String(userAgent || "").toLowerCase();
    // Browsers (including mobile/PWA and the desktop WebView) keep native EPG.
    if (/mozilla\/|applewebkit\/|(?:chrome|crios|firefox|fxios|safari|edg|opr)\//.test(agent)) return false;
    const tvMarker = /android[\s_-]*tv|stremio[\s_-]*tv|fire[\s_-]*(?:tv|stick)|\baft[a-z0-9]+\b/.test(agent);
    const android = /\bandroid(?:[\s_-]*tv)?\b/.test(agent) || tvMarker;
    const ios = /^apple-ios\//.test(agent) || (agent.includes("stremio") && /iphone|ipad|ipod|\bios\b/.test(agent));
    if (/\bwindows\b|\bwin32\b|\bwin64\b|\bmacintosh\b|\bmacos\b|\bx11\b/.test(agent) ||
        (/\blinux\b/.test(agent) && !android) || (/mac os x/.test(agent) && !ios)) return false;
    if (ios) return true;
    const nativeTv = tvMarker && /stremio|okhttp|dalvik|needle\//.test(agent);
    // Some native Android builds share an Android-only network identity with TV.
    const nativeAndroid = android && (agent.includes("stremio") || /^needle\//.test(agent));
    return nativeTv || nativeAndroid;
}

function currentProgrammeDescription(videos, now = Date.now()) {
    let current = null;
    let latestStart = -Infinity;
    for (const video of Array.isArray(videos) ? videos : []) {
        const start = Date.parse(video?.startTime);
        const end = Date.parse(video?.endTime);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
            start > now || end <= now || start <= latestStart) continue;
        current = video;
        latestStart = start;
    }
    return typeof current?.overview === "string" ? current.overview.trim() : "";
}

function programmeChannelId(id) {
    if (typeof id !== "string") return null;
    const match = /^(iptv_[^:]+):epg:(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/.exec(id);
    if (!match) return null;
    const timestamp = Date.parse(match[2]);
    return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === match[2] ? match[1] : null;
}

module.exports = { usesSimpleLiveChannels, currentProgrammeDescription, programmeChannelId, hasSimpleLiveSuffix, unwrapLiveToken };
