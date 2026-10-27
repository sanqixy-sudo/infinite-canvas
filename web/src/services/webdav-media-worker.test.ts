import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../../public/webdav-media-sw.js", import.meta.url), "utf8");

function worker() {
    const handlers: Record<string, (event: any) => void> = {};
    const clients = new Map<string, { postMessage: (data: any) => void }>();
    const calls: { url: string; init: RequestInit }[] = [];
    runInNewContext(source, {
        self: { location: { origin: "https://canvas.example" }, addEventListener: (name: string, fn: (event: any) => void) => { handlers[name] = fn; }, clients: { get: async (id: string) => clients.get(id) } },
        URL, Headers, Response, setTimeout, clearTimeout,
        fetch: async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response("media", { status: 206 }); },
    });
    const message = (clientId: string, data: object) => handlers.message({ source: { id: clientId }, data });
    const read = (clientId: string, method = "GET", path = "/webdav-media/shared/folder%2Fclip.mp4") => {
        let result: Promise<Response> | undefined;
        handlers.fetch({ clientId, request: new Request("https://canvas.example" + path, { method, headers: { Range: "bytes=0-9" } }), respondWith: (value: Promise<Response>) => { result = value; } });
        assert.ok(result);
        return result;
    };
    const configure = (clientId: string, authorization = "Basic test-only") => message(clientId, { type: "webdav-media-config", id: "shared", config: { endpoint: "https://dav.example/files", authorization } });
    return { calls, clients, message, read, configure };
}

test("WebDAV media keeps Range and only uses the requesting page's credentials", async () => {
    const sw = worker();
    sw.configure("page-a", "Basic account-a");
    assert.equal((await sw.read("page-b")).status, 503);
    assert.equal(sw.calls.length, 0);
    sw.configure("page-b", "Basic account-b");
    assert.equal((await sw.read("page-b")).status, 206);
    assert.equal(new Headers(sw.calls[0].init.headers).get("Authorization"), "Basic account-b");
    assert.equal(new Headers(sw.calls[0].init.headers).get("Range"), "bytes=0-9");
    assert.equal(sw.calls[0].url, "https://dav.example/files/folder/clip.mp4");
});

test("clearing one page invalidates its old URL without removing other pages", async () => {
    const sw = worker();
    sw.configure("page-a"); sw.configure("page-b");
    sw.message("page-a", { type: "webdav-media-clear" });
    assert.equal((await sw.read("page-a")).status, 503);
    assert.equal((await sw.read("page-b")).status, 206);
    assert.equal(sw.calls.length, 1);
});

test("logout resolves pending configuration requests without reading a file", { timeout: 1500 }, async () => {
    const sw = worker();
    sw.clients.set("page-a", { postMessage: () => { sw.message("page-a", { type: "webdav-media-clear" }); } });
    assert.equal((await sw.read("page-a")).status, 503);
    assert.equal(sw.calls.length, 0);
});

test("worker restart can recover a configuration from its originating page", { timeout: 1500 }, async () => {
    const sw = worker();
    sw.clients.set("page-a", { postMessage: () => sw.configure("page-a") });
    assert.equal((await sw.read("page-a")).status, 206);
    assert.equal(sw.calls.length, 1);
});

test("concurrent Range requests share configuration recovery after worker restart", { timeout: 1500 }, async () => {
    const sw = worker();
    let requests = 0;
    sw.clients.set("page-a", { postMessage: () => { requests++; setTimeout(() => sw.configure("page-a"), 0); } });
    const results = await Promise.all([sw.read("page-a"), sw.read("page-a")]);
    assert.deepEqual(results.map((response) => response.status), [206, 206]);
    assert.equal(requests, 1);
    assert.equal(sw.calls.length, 2);
});

test("media proxy refuses unbound clients, writes and malformed paths", async () => {
    const sw = worker(); sw.configure("page-a");
    assert.equal((await sw.read("")).status, 403);
    assert.equal((await sw.read("page-a", "POST")).status, 405);
    assert.equal((await sw.read("page-a", "GET", "/webdav-media/shared/%zz")).status, 400);
    assert.equal(sw.calls.length, 0);
});
