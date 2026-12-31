// Serves the Veyra app files. Each is stored in parts, because one stored file can be 25 MiB at most.
const PART = 24 * 1024 * 1024;
const FILES = {
  "SHA256SUMS.txt": {size: 417, parts: 1, sha256: "d11460c1871aa434249f064cdf5f7d76efba10860e225d837f186f48343d8a09"},
  "Veyra-Android.apk": {size: 131627, parts: 1, sha256: "5ffdd0286b9971e992af041dd3e1b7af617b15ec8ab268d56cdfc5bfacaccc12"},
  "Veyra-Linux.AppImage": {size: 125625092, parts: 5, sha256: "c9dc27b1ec8136f70a1096dac801b8e63f4d638fa17f387553cb503e0aaa7bdc"},
  "Veyra-Linux.deb": {size: 101590848, parts: 5, sha256: "18c59f2813fb6389214626bae5b7bf163c80c81953984ae6b2cd6b1c8f68dae3"},
  "Veyra-Mac.dmg": {size: 224759041, parts: 9, sha256: "4aa35b89ee09dc25201898a5bb039c8119b505e73a59cc595c0ebc35a7961d1c"},
  "Veyra-Windows.exe": {size: 121554781, parts: 5, sha256: "3a0ae3fb0b5ac5edaa285af475acf9b86f6baa727fa77291ab3db8538c8dafc9"}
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
