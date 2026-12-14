"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), Module = require("module");
const root = path.resolve(__dirname, "../..");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "native-live-channels-"));
process.env.CONFIG_SECRET = "native-live-channel-test-secret-not-a-deployment-secret";
process.env.PERSISTENT_DATA_DIR = directory;
process.env.LOG_LEVEL = "error";
process.env.CATALOG_PREFETCH_NEXT_PAGE = "false";
for (const key of ["TMDB_API_KEY", "OMDB_API_KEY", "REDIS_URL", "CATALOG_META_CACHE_DIR", "SERIES_INFO_CACHE_DIR"]) delete process.env[key];
const safety = require(path.join(root, "urlSafety"));
safety.safeFetch = async () => { throw new Error("No provider network requests are allowed in this probe"); };
const createAddon = require(path.join(root, "addon"));
const instances = [];
const now = Date.now();
createAddon.M3UEPGAddon.prototype.loadFromCache = async function () {
    const host = new URL(this.config.xtreamUrl || this.config.m3uUrl).hostname;
    const isXtream = this.config.provider === "xtream";
    const base = isXtream ? this.config.xtreamUrl : "https://" + host;
    const credentials = isXtream ? `${encodeURIComponent(this.config.xtreamUsername)}/${encodeURIComponent(this.config.xtreamPassword)}` : "demo/demo";
    this.channels = [{ id: "iptv_live_1", type: "tv", name: host + " Channel", category: "News",
        url: `${base}/live/${credentials}/1.m3u8`, attributes: { "tvg-id": "one" } }];
    this.movies = []; this.series = [];
    if (isXtream) {
        this.movies = [{ id: "iptv_vod_1", type: "movie", name: "Movie", category: "Movies", url: `${base}/movie/${credentials}/1.mp4` }];
        this.series = [{ id: "iptv_series_1", type: "series", name: "Series", category: "Series" }];
        this.seriesEpisodeCache.set("iptv_series_ep_1", { seriesId: "iptv_series_1", expires: now + 3600000,
            video: { id: "iptv_series_ep_1", title: "Episode", season: 1, episode: 1, url: `${base}/series/${credentials}/1.mkv` } });
    }
    this.lastUpdate = now; this.lastEpgUpdate = now;
    this.epgData = { one: [
        { title: "Previous programme", desc: "Previous synopsis", start: new Date(now - 7200000).toISOString(), stop: new Date(now - 3600000).toISOString() },
        { title: "Current programme", desc: host + " current synopsis", start: new Date(now - 3600000).toISOString(), stop: new Date(now + 3600000).toISOString() },
        { title: "Next programme", desc: "Next synopsis", start: new Date(now + 3600000).toISOString(), stop: new Date(now + 7200000).toISOString() }
    ] };
    instances.push(this);
};
createAddon.M3UEPGAddon.prototype.startScheduledRefresh = function () {};
createAddon.M3UEPGAddon.prototype.startConfiguredCatalogPrefetch = function () {};

const serverPath = path.join(root, "server.js");
const mod = new Module(serverPath, module);
mod.filename = serverPath; mod.paths = Module._nodeModulePaths(root);
const source = fs.readFileSync(serverPath, "utf8").replace(/const server = app\.listen\(port, \(\) => \{[\s\S]*?\n\}\);/,
    "const server = { close(resolve) { resolve(); } };");
mod._compile(source + "\nmodule.exports = { app, interfaceCache, storageReadyPromise };", serverPath);
const { app, interfaceCache, storageReadyPromise } = mod.exports;
const { encryptConfig } = require(path.join(root, "cryptoConfig"));
const request = (token, suffix, agent = "Stremio Windows") => new Promise((resolve, reject) => {
    const req = new http.IncomingMessage({ remoteAddress: "127.0.0.1" });
    req.method = "GET"; req.url = "/" + encodeURIComponent(token) + suffix;
    req.headers = { host: "addon.example", "user-agent": agent, "accept-encoding": "identity" };
    const res = new http.ServerResponse(req);
    res.end = function (chunk) {
        try {
            this.finished = true; this.emit("finish");
            resolve({ status: this.statusCode, headers: this.getHeaders(), body: JSON.parse(String(chunk)) });
        } catch (error) { reject(error); }
        return this;
    };
    app.handle(req, res, reject);
});
const route = (resource, id, extra = "") => "/" + resource + "/tv/" + encodeURIComponent(id) + extra + ".json";
const settings = host => ({ provider: "direct", m3uUrl: "https://" + host + "/list.m3u", enableEpg: true,
    includeLive: true, includeMovies: false, includeSeries: false });
const xtreamSettings = host => ({ provider: "xtream", xtreamUrl: "https://" + host + "/panel", xtreamUsername: "demo+user", xtreamPassword: "pass:/",
    enableEpg: true, includeLive: true, includeMovies: true, includeSeries: true });

(async () => {
    try {
        await storageReadyPromise;
        assert.strictEqual((await request("robots.txt", "")).status, 404);
        assert.strictEqual((await request(".well-known", "/security.txt")).status, 404);
        assert.strictEqual((await request("unrelated", "/anything.json")).status, 404);
        const legacy = Buffer.from(JSON.stringify(settings("legacy.example"))).toString("base64url");
        assert.strictEqual((await request(legacy, "/manifest.json")).status, 400);
        assert.strictEqual(instances.length, 0);
        const single = encryptConfig(JSON.stringify(settings("single.example")));
        assert.strictEqual((await request(single, "/unknown.json")).status, 404);
        assert.strictEqual(instances.length, 0);
        const xtream = encryptConfig(JSON.stringify(xtreamSettings("xtream.example")));
        const multi = encryptConfig(JSON.stringify({ sources: [
            { ...xtreamSettings("a.example"), id: "aaaaaaaaaaaa", name: "Provider A" },
            { ...settings("b.example"), id: "bbbbbbbbbbbb", name: "Provider B" }
        ] }));
        for (const [token, id, host, catalogId, supportsTs] of [
            [single, "iptv_live_1", "single.example", "iptv_channels", false],
            [xtream, "iptv_live_1", "xtream.example", "iptv_channels", true],
            [multi, "iptv_src_aaaaaaaaaaaa_iptv_live_1", "a.example", "iptv_src_aaaaaaaaaaaa_iptv_channels", true],
            [multi, "iptv_src_bbbbbbbbbbbb_iptv_live_1", "b.example", "iptv_src_bbbbbbbbbbbb_iptv_channels", false]
        ]) {
            const nativeAgents = ["Stremio iOS iPhone", "Stremio Android TV", "Needle/1.1.2 (Node.js v12.19.0; android arm)",
                "apple-ios/2.1.4 (iPhone14, 7; iOS 27.2.1)"];
            const desktop = await request(token, route("meta", id));
            const desktopCatalog = await request(token, route("catalog", catalogId));
            assert.strictEqual(desktop.status, 200);
            assert.strictEqual(desktop.body.meta.videos.length, 3);
            assert.strictEqual(desktop.body.meta.behaviorHints.hasScheduledVideos, true);
            const programmeId = desktop.body.meta.videos[1].id;
            for (const agent of nativeAgents) {
                const catalog = await request(token, route("catalog", catalogId), agent);
                assert.strictEqual(catalog.body.metas[0].id, id);
                assert.strictEqual(catalog.body.metas[0].behaviorHints.defaultVideoId, id,
                    "Discover must link directly to the channel stream");
                const details = await request(token, route("meta", id), agent);
                assert.strictEqual(details.body.meta.description, host + " current synopsis");
                assert.strictEqual(details.body.meta.behaviorHints.defaultVideoId, id);
                assert.strictEqual(details.body.meta.videos, undefined);
                assert.match(details.headers.vary, /User-Agent/i);
                assert.match(details.headers["cache-control"], /max-age=60/);
                const stream = await request(token, route("stream", id), agent);
                const programmeStream = await request(token, route("stream", programmeId), agent);
                assert.strictEqual(stream.body.streams.length, 1);
                assert.deepStrictEqual(programmeStream.body.streams, stream.body.streams);
                assert.strictEqual(new URL(stream.body.streams[0].url).hostname, host);
                const absent = id.replace(/iptv_live_1$/, "iptv_live_999") + ":epg:" + new Date(now).toISOString();
                assert.deepStrictEqual((await request(token, route("stream", absent), agent)).body.streams, []);
            }
            const browser = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0) AppleWebKit/605.1.15 Safari/604.1";
            const androidBrowser = "Mozilla/5.0 (Linux; Android TV) AppleWebKit/537.36 Chrome/140 Safari/537.36";
            for (const agent of ["Stremio Windows", "Stremio macOS", browser, androidBrowser]) {
                assert.deepStrictEqual((await request(token, route("catalog", catalogId), agent)).body, desktopCatalog.body);
                assert.deepStrictEqual((await request(token, route("meta", id), agent)).body, desktop.body);
                assert.deepStrictEqual((await request(token, route("stream", programmeId), agent)).body.streams, []);
            }
            const guidePath = route("catalog", catalogId, "/date=" + new Date(now).toISOString().slice(0, 10));
            const guide = await request(token, guidePath);
            assert(guide.body.metasDetailed[0].videos.length > 0);
            await request(token, guidePath, nativeAgents[0]);
            assert.deepStrictEqual((await request(token, guidePath)).body, guide.body);

            // AIOStreams supplies its own identical User-Agent on all devices.
            // The explicit token suffix must isolate its upstream cache URLs
            // without creating another interface, provider or persistent cache.
            const proxyAgent = "AIOStreams/2.38.1";
            const simpleToken = token + "~simple";
            const providerCount = instances.length;
            const interfaceCount = interfaceCache.entries().length;
            assert.deepStrictEqual((await request(simpleToken, "/manifest.json", proxyAgent)).body,
                (await request(token, "/manifest.json", proxyAgent)).body);
            const [proxyEpg, proxySimple] = await Promise.all([
                request(token, route("meta", id), proxyAgent),
                request(simpleToken, route("meta", id), proxyAgent)
            ]);
            assert.deepStrictEqual(proxyEpg.body, desktop.body);
            assert.strictEqual(proxySimple.body.meta.description, host + " current synopsis");
            assert.strictEqual(proxySimple.body.meta.videos, undefined);
            assert.strictEqual(proxySimple.body.meta.behaviorHints.defaultVideoId, id);
            assert.match(proxySimple.headers["cache-control"], /max-age=60/);
            const simpleCatalog = await request(simpleToken, route("catalog", catalogId), proxyAgent);
            assert.strictEqual(simpleCatalog.body.metas[0].behaviorHints.defaultVideoId, id);
            assert.deepStrictEqual((await request(token, route("catalog", catalogId), proxyAgent)).body, desktopCatalog.body);
            const live = await request(simpleToken, route("stream", id), proxyAgent);
            assert.strictEqual(live.body.streams.length, 1);
            assert.strictEqual(new URL(live.body.streams[0].url).hostname, host);
            assert(live.body.streams[0].url.endsWith(".m3u8"));
            assert.deepStrictEqual((await request(simpleToken, route("stream", programmeId), proxyAgent)).body, live.body);
            assert.deepStrictEqual((await request(token, route("stream", programmeId), proxyAgent)).body.streams, []);
            assert.strictEqual((await request(simpleToken + "~simple", route("meta", id), proxyAgent)).status, 400);
            assert.strictEqual((await request("enc:invalid~simple", route("meta", id), proxyAgent)).status, 400);

            const tsToken = token + "~simple-ts";
            const tsMeta = await request(tsToken, route("meta", id), proxyAgent);
            assert.deepStrictEqual(tsMeta.body, { ...proxySimple.body, meta: { ...proxySimple.body.meta,
                poster: proxySimple.body.meta.poster.replace("~simple/", "~simple-ts/") } });
            assert.deepStrictEqual((await request(tsToken, "/manifest.json", proxyAgent)).body,
                (await request(token, "/manifest.json", proxyAgent)).body);
            const [tsStream, hlsStream, regularStream] = await Promise.all([
                request(tsToken, route("stream", id), proxyAgent),
                request(simpleToken, route("stream", id), proxyAgent),
                request(token, route("stream", id), proxyAgent)
            ]);
            const expectedTs = supportsTs
                ? { ...live.body.streams[0], url: live.body.streams[0].url.replace(/\.m3u8$/, ".ts") }
                : live.body.streams[0];
            assert.deepStrictEqual(tsStream.body.streams, [expectedTs]);
            assert.deepStrictEqual(hlsStream.body.streams, live.body.streams);
            assert.deepStrictEqual(regularStream.body.streams, live.body.streams);
            assert.deepStrictEqual((await request(tsToken, route("stream", programmeId), proxyAgent)).body, tsStream.body);
            assert.strictEqual((await request(tsToken + "~simple", route("meta", id), proxyAgent)).status, 400);
            assert.strictEqual((await request("enc:invalid~simple-ts", route("meta", id), proxyAgent)).status, 400);
            if (supportsTs) {
                const prefix = id.slice(0, -"iptv_live_1".length);
                for (const [type, mediaId, extension] of [["movie", "iptv_vod_1", ".mp4"], ["series", "iptv_series_ep_1", ".mkv"]]) {
                    const streamPath = `/stream/${type}/${prefix}${mediaId}.json`;
                    const original = await request(token, streamPath, proxyAgent);
                    assert.strictEqual(original.body.streams.length, 1);
                    assert(original.body.streams[0].url.endsWith(extension));
                    assert.deepStrictEqual((await request(tsToken, streamPath, proxyAgent)).body, original.body);
                }
            }
            assert.strictEqual(instances.length, providerCount);
            assert.strictEqual(interfaceCache.entries().length, interfaceCount);

            const alternating = await Promise.all([nativeAgents[0], "Stremio Windows", nativeAgents[1], browser]
                .map(agent => request(token, route("meta", id), agent)));
            assert.strictEqual(alternating[0].body.meta.videos, undefined);
            assert.deepStrictEqual(alternating[1].body, desktop.body);
            assert.strictEqual(alternating[2].body.meta.videos, undefined);
            assert.deepStrictEqual(alternating[3].body, desktop.body);
        }
        assert(instances.every(instance => instance.epgData.one.length === 3));
        console.log("PASS native live HTTP metadata, provider ownership, programme aliases, guide isolation and concurrent clients");
    } finally {
        for (const [, iface] of interfaceCache.entries()) await createAddon.disposeAddonInterface(iface);
        interfaceCache.clear();
        await createAddon.flushAddonDisposals();
        await createAddon.closeRedisClient();
        const resolved = path.resolve(directory);
        if (!resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(resolved).startsWith("native-live-channels-"))
            throw new Error("Refusing to clean an unexpected test directory");
        fs.rmSync(resolved, { recursive: true, force: true });
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
