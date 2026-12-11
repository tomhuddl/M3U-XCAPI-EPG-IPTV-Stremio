"use strict";
const assert = require("assert");
const path = require("path");
const { spawnSync } = require("child_process");
const { usesSimpleLiveChannels, currentProgrammeDescription, programmeChannelId, xtreamTsLiveStream } = require("../nativeLiveChannels");
const { projectResponse } = require("../publicMetadata");

function testNativeLiveClientDetectionPreservesDesktopAndBrowsers() {
    for (const agent of ["Stremio iOS iPhone", "Stremio/2.2.0 (iPad; iOS 26)",
        "apple-ios/2.1.4 (iPhone14, 7; iOS 27.2.1)",
        "Stremio/1.14.0 (Android TV)", "Stremio Android", "okhttp/4.12 Android TV",
        "Stremio/1.14.0 (Linux; AndroidTV)", "Stremio Fire TV Linux",
        "Dalvik/2.1.0 (Linux; U; Android 11; AFTMM Build/test)",
        "Needle/1.1.2 (Node.js v12.19.0; android arm)"]) {
        assert.strictEqual(usesSimpleLiveChannels(agent), true, agent);
    }
    for (const agent of ["", "unknown", "Stremio Windows", "Stremio Linux", "Stremio macOS",
        "apple-macos/2.1.4 (Macintosh; macOS 27.2.1)",
        "Stremio/2.2 CFNetwork/3860 Darwin/25", "okhttp/4.12",
        "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0) AppleWebKit/605.1.15 Safari/604.1",
        "Mozilla/5.0 (Linux; Android 14; Android TV) AppleWebKit/537.36 Chrome/140 Safari/537.36",
        "Mozilla/5.0 Stremio iOS iPhone", "Mozilla/5.0 (Windows NT 10.0) Chrome/140"]) {
        assert.strictEqual(usesSimpleLiveChannels(agent), false, agent);
    }
}

function testNativeLiveDescriptionUsesOnlyTheCurrentSynopsis() {
    const now = Date.parse("2026-12-10T12:00:00.000Z");
    const programme = (start, end, overview) => ({ startTime: new Date(now + start).toISOString(),
        endTime: new Date(now + end).toISOString(), overview });
    const videos = [programme(-120000, 0, "Expired synopsis"), programme(0, 60000, " Current synopsis "),
        programme(60000, 120000, "Future synopsis")];
    assert.strictEqual(currentProgrammeDescription(videos, now), "Current synopsis");
    assert.strictEqual(currentProgrammeDescription(videos, now + 60000), "Future synopsis");
    assert.strictEqual(currentProgrammeDescription(videos, now + 120000), "");
    videos[1].overview = "  ";
    assert.strictEqual(currentProgrammeDescription(videos, now), "", "do not use an expired or future description");
    videos.push(programme(1, 50000, "Later overlapping programme"));
    assert.strictEqual(currentProgrammeDescription(videos, now + 2), "Later overlapping programme");
    assert.strictEqual(currentProgrammeDescription([{ startTime: "invalid", endTime: "invalid", overview: "Wrong" }], now), "");
}

function testNativeLiveProjectionDoesNotMutateSharedEpgOrMovieMetadata() {
    const now = Date.now();
    const meta = { id: "iptv_src_aaaaaaaaaaaa_iptv_live_1", type: "tv", name: "Channel name",
        poster: "https://example.com/channel.png", description: "Stale description",
        behaviorHints: { isLive: true, hasScheduledVideos: true }, videos: [
            { id: "programme", title: "Programme title", overview: "Only the current synopsis",
                released: new Date(now - 60000).toISOString(), startTime: new Date(now - 60000).toISOString(),
                endTime: new Date(now + 60000).toISOString(), runtime: "2 min" }
        ] };
    const original = structuredClone({ meta });
    const desktopBefore = projectResponse(original, {});
    const native = projectResponse(original, { simpleLiveChannels: true });
    assert.strictEqual(native.meta.name, meta.name);
    assert.strictEqual(native.meta.description, "Only the current synopsis");
    assert.strictEqual(native.meta.behaviorHints.defaultVideoId, meta.id);
    assert.strictEqual(native.meta.behaviorHints.hasScheduledVideos, undefined);
    assert.strictEqual(native.meta.videos, undefined);
    assert.strictEqual(native.cacheMaxAge, 60);
    assert.deepStrictEqual(original, { meta });
    assert.deepStrictEqual(projectResponse(original, {}), desktopBefore);
    assert.strictEqual(desktopBefore.meta.videos.length, 1);
    assert.strictEqual(desktopBefore.meta.behaviorHints.hasScheduledVideos, true);
    const blank = projectResponse({ meta: { ...meta, videos: [] } }, { simpleLiveChannels: true });
    assert.strictEqual(blank.meta.description, undefined);
    for (const type of ["movie", "series"]) {
        const body = { meta: { ...meta, type, links: [{ name: "Writer", category: "Writers", url: "https://example.com/writer" }] } };
        for (const ios of [false, true]) {
            assert.deepStrictEqual(projectResponse(body, { ios, simpleLiveChannels: true }), projectResponse(body, { ios }));
        }
    }
}

function testNativeProgrammeIdsRequireCanonicalTimestamps() {
    const suffix = ":epg:2026-12-10T12:00:00.000Z";
    for (const id of ["iptv_live_1", "iptv_tv_a1b2c3", "iptv_src_aaaaaaaaaaaa_iptv_live_1"]) {
        assert.strictEqual(programmeChannelId(id + suffix), id);
    }
    for (const id of [null, "iptv_live_1", "other" + suffix, "iptv_live_1:epg:invalid",
        "iptv_live_1:epg:2026-02-30T12:00:00.000Z", "iptv_live_1" + suffix + ":extra"]) {
        assert.strictEqual(programmeChannelId(id), null);
    }
}

function testTsSelectionOnlyChangesCanonicalXtreamLiveUrls() {
    const config = { provider: "xtream", xtreamUrl: "https://panel.example/base", xtreamUsername: "demo+user", xtreamPassword: "pass:/" };
    const url = "https://panel.example/base/live/demo%2Buser/pass%3A%2F/1.m3u8";
    const stream = Object.freeze({ url, title: "Live channel", behaviorHints: Object.freeze({ notWebReady: true }) });
    assert.deepStrictEqual(xtreamTsLiveStream(stream, config, "iptv_live_1"), { ...stream, url: url.replace(/\.m3u8$/, ".ts") });
    assert.strictEqual(stream.url, url);
    assert.strictEqual(xtreamTsLiveStream(stream, { ...config, provider: "direct" }, "iptv_live_1"), stream);
    assert.strictEqual(xtreamTsLiveStream(stream, { ...config, xtreamUseM3U: true }, "iptv_live_1"), stream);
    assert.strictEqual(xtreamTsLiveStream(stream, config, "iptv_vod_1"), stream);
    assert.strictEqual(xtreamTsLiveStream(stream, config, "iptv_series_ep_1"), stream);
    for (const other of ["https://different.example/live/demo%2Buser/pass%3A%2F/1.m3u8", url + "?signed=1", url.replace("/1.m3u8", "/2.m3u8")]) {
        const unrelated = { ...stream, url: other };
        assert.strictEqual(xtreamTsLiveStream(unrelated, config, "iptv_live_1"), unrelated);
    }
}

function testNativeLiveHttpViewsAndStreamsStayIsolatedAcrossProviders() {
    const result = spawnSync(process.execPath, [path.join(__dirname, "fixtures/nativeLiveChannelsProbe.js")], {
        encoding: "utf8", timeout: 20000, cwd: path.resolve(__dirname, ".."), env: process.env });
    assert.strictEqual(result.status, 0, result.stderr + "\n" + result.stdout);
}

module.exports = [testNativeLiveClientDetectionPreservesDesktopAndBrowsers,
    testNativeLiveDescriptionUsesOnlyTheCurrentSynopsis, testNativeLiveProjectionDoesNotMutateSharedEpgOrMovieMetadata,
    testNativeProgrammeIdsRequireCanonicalTimestamps, testTsSelectionOnlyChangesCanonicalXtreamLiveUrls,
    testNativeLiveHttpViewsAndStreamsStayIsolatedAcrossProviders];
