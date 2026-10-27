const configs = new Map();
const waiters = new Map();

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", (event) => {
    const clientId = event.source?.id;
    if (!clientId) return;
    if (event.data?.type === "webdav-media-clear") {
        for (const key of configs.keys()) if (key.startsWith(clientId + "\n")) configs.delete(key);
        for (const [key, waiter] of waiters) if (key.startsWith(clientId + "\n")) waiter.resolve(null);
        return;
    }
    if (event.data?.type !== "webdav-media-config") return;
    const id = String(event.data.id || "");
    if (!id || typeof event.data.config?.endpoint !== "string" || typeof event.data.config?.authorization !== "string") return;
    const key = clientId + "\n" + id;
    configs.set(key, event.data.config);
    waiters.get(key)?.resolve(event.data.config);
});
self.addEventListener("fetch", (event) => {
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin || !url.pathname.startsWith("/webdav-media/")) return;
    event.respondWith(streamWebDAVMedia(event, url));
});

async function streamWebDAVMedia(event, url) {
    if (!event.clientId) return new Response("WebDAV 播放页面不可用", { status: 403 });
    if (!["GET", "HEAD"].includes(event.request.method)) return new Response("仅支持读取媒体", { status: 405 });
    const parts = url.pathname.slice("/webdav-media/".length).split("/");
    let id, objectKey;
    try {
        id = decodeURIComponent(parts.shift() || "");
        objectKey = decodeURIComponent(parts.join("/"));
    } catch { return new Response("媒体路径无效", { status: 400 }); }
    const config = configs.get(event.clientId + "\n" + id) || await requestConfig(event.clientId, id);
    if (!config || !objectKey) return new Response("WebDAV 配置不可用", { status: 503 });
    const headers = new Headers({ Authorization: config.authorization });
    const range = event.request.headers.get("Range");
    if (range) headers.set("Range", range);
    try {
        return await fetch(config.endpoint.replace(/\/+$/, "") + "/" + objectKey.split("/").map(encodeURIComponent).join("/"), {
            method: event.request.method,
            headers,
        });
    } catch {
        return new Response("WebDAV 连接失败", { status: 502 });
    }
}

async function requestConfig(clientId, id) {
    const key = clientId + "\n" + id;
    if (waiters.has(key)) return waiters.get(key).promise;
    const client = await self.clients.get(clientId);
    if (!client) return null;
    if (configs.has(key)) return configs.get(key);
    if (waiters.has(key)) return waiters.get(key).promise;
    let resolveConfig;
    const promise = new Promise((resolve) => {
        const timeout = setTimeout(() => {
            waiters.delete(key);
            resolve(null);
        }, 3000);
        resolveConfig = (value) => {
            clearTimeout(timeout);
            waiters.delete(key);
            resolve(value);
        };
    });
    waiters.set(key, { promise, resolve: resolveConfig });
    client.postMessage({ type: "webdav-media-config-request", id });
    return promise;
}
