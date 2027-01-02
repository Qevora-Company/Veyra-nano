// Serves the Veyra app files. Each is stored in parts, because one stored file can be 25 MiB at most.
const PART = 24 * 1024 * 1024;
const FILES = {
  "SHA256SUMS.txt": {size: 417, parts: 1, sha256: "912ae6f74726992829d073b90a8e629161c8525ea8b4698e5ad9ec25ee3e87d2"},
  "Veyra-Android.apk": {size: 346201, parts: 1, sha256: "c407681874875ea5b3d62bdc584547ce400661b226984d9cb5accd071dc12baa"},
  "Veyra-Linux.AppImage": {size: 126289279, parts: 6, sha256: "55d1f2dbfe7dc4d39c82611292bfcf567eebf176c7c65c72353c0ea639f6da0d"},
  "Veyra-Linux.deb": {size: 102157016, parts: 5, sha256: "3291f9ad6eea690d63876e57f7ba000019a607ce7e02e98b3e3daee88a3f9f40"},
  "Veyra-Mac.dmg": {size: 225003185, parts: 9, sha256: "de79063383fbf422af20986b055bc0ff0b83a1d4cb851587ef43508d1244bfc7"},
  "Veyra-Windows.exe": {size: 121686499, parts: 5, sha256: "f42ff1d8ea4a979ca014b03cfdfb18d0ead2a576ffe3b56b0e1de488197dd410"}
};
const TYPES = {exe: "application/vnd.microsoft.portable-executable", dmg: "application/x-apple-diskimage", deb: "application/vnd.debian.binary-package", AppImage: "application/vnd.appimage", apk: "application/vnd.android.package-archive", txt: "text/plain; charset=utf-8"};

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", {status: 405, headers: {allow: "GET, HEAD"}});
    const name = new URL(request.url).pathname.slice(1);
    if (!Object.hasOwn(FILES, name)) return new Response("Not found", {status: 404});
    const {size, parts, sha256} = FILES[name], etag = `"${sha256.slice(0, 32)}"`;
    const headers = new Headers({"content-type": TYPES[name.split(".").pop()], "accept-ranges": "bytes", etag, "cache-control": "public, max-age=300, no-transform", "x-content-type-options": "nosniff"});
    if (!name.endsWith(".txt")) headers.set("content-disposition", `attachment; filename="${name}"`);

    // A paused or broken download asks for the rest of the file from where it stopped.
    let start = 0, end = size - 1, status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") || ""), same = request.headers.get("if-range");
    if (range && (range[1] || range[2]) && (!same || same === etag)) {
      if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])); }
      else start = Math.max(0, size - Number(range[2]));
      if (start > end) return new Response(null, {status: 416, headers: {"content-range": `bytes */${size}`}});
      status = 206; headers.set("content-range", `bytes ${start}-${end}/${size}`);
    }
    headers.set("content-length", String(end - start + 1));
    if (request.method === "HEAD") return new Response(null, {status, headers});

    const part = i => env.ASSETS.fetch(new Request(`https://files/p/${encodeURIComponent(name)}/${String(i).padStart(2, "0")}.bin`));
    const from = Math.floor(start / PART), to = Math.min(parts - 1, Math.floor(end / PART));
    const first = await part(from);
    if (!first.ok) return new Response("This file is not available right now.", {status: 503});
    const {readable, writable} = new FixedLengthStream(end - start + 1);
    ctx.waitUntil((async () => {
      for (let i = from; i <= to; i++) {
        const got = i === from ? first : await part(i);
        if (!got.ok) throw new Error(`${name} part ${i}: ${got.status}`);
        const skip = Math.max(0, start - i * PART), stop = Math.min(PART, end + 1 - i * PART);
        const whole = !skip && (stop === PART || end === size - 1);
        if (whole) await got.body.pipeTo(writable, {preventClose: true});
        else await cut(got.body, writable, skip, stop);
      }
      await writable.close();
    })().catch(error => { console.log(String(error)); return writable.abort(error).catch(() => {}); }));
    return new Response(readable, {status, headers});
  }
};

async function cut(body, writable, skip, stop) {
  const reader = body.getReader(), writer = writable.getWriter();
  let at = 0;
  try {
    while (at < stop) {
      const {done, value} = await reader.read();
      if (done) break;
      const a = Math.max(0, skip - at), b = Math.min(value.length, stop - at);
      if (b > a) await writer.write(value.subarray(a, b));
      at += value.length;
    }
    await reader.cancel().catch(() => {});
  } finally { writer.releaseLock(); }
}
