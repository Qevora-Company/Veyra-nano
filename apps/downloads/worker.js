// Serves the Veyra app files. Each is stored in parts, because one stored file can be 25 MiB at most.
const PART = 24 * 1024 * 1024;
const FILES = {
  "SHA256SUMS.txt": {size: 417, parts: 1, sha256: "42a96a7e4f5b8233459b0f7c2404f9e072a2aea0a4905b200f3de3dc6c3ce5d9"},
  "Veyra-Android.apk": {size: 343841, parts: 1, sha256: "51a010f47a19efed1b74f28226424af840b10daacf41dcf7005986b4b0020501"},
  "Veyra-Linux.AppImage": {size: 126289302, parts: 6, sha256: "98bdfa20d7e2ed3536af690d8d73eec036ca0e334319cc3c70f9af0a7c583435"},
  "Veyra-Linux.deb": {size: 102154180, parts: 5, sha256: "9c6ebad5abbadfdf497b7931fce3853c41ae0a6eb3c7d99a81fb97e29e4a90d2"},
  "Veyra-Mac.dmg": {size: 224996135, parts: 9, sha256: "c2f2fe0113b64295b843c3ab2d4dacab11a67d7c9dc7330a83f8891cbfc581da"},
  "Veyra-Windows.exe": {size: 121684629, parts: 5, sha256: "b52f8059e69c9ad7d090376274f2f0c06f868d8f188362c26c1181f277b38afe"}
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
