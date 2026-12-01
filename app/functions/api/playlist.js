const PROVIDER_HOSTS = ["ss.bsn12.online", "bsn12.online", "cdn4k.net"];
const STREAM_HOST = "bsn12.online";

function rewriteMediaUrl(value, base, origin) {
  let target;
  try {
    target = new URL(value, base);
  } catch (_) {
    return value;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return value;
  const host = target.hostname.toLowerCase();
  if (PROVIDER_HOSTS.indexOf(host) >= 0 && target.pathname.toLowerCase() === "/get.php") {
    return origin + "/api/playlist?url=" + encodeURIComponent(target.href);
  }
  if (host === STREAM_HOST) {
    target.protocol = "https:";
    return target.href;
  }
  return value;
}

function rewriteLine(line, base, origin) {
  if (!line) return line;
  if (line.charAt(0) === "#") {
    return line.replace(/URI=(['"])(.*?)\1/g, function (all, quote, uri) {
      return "URI=" + quote + rewriteMediaUrl(uri, base, origin) + quote;
    });
  }
  return rewriteMediaUrl(line.trim(), base, origin);
}

function rewritePlaylistStream(body, base, origin) {
  let pending = "";
  return body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new TransformStream({
      transform(chunk, controller) {
        const lines = (pending + chunk).split("\n");
        pending = lines.pop();
        for (const line of lines) controller.enqueue(rewriteLine(line.replace(/\r$/, ""), base, origin) + "\n");
      },
      flush(controller) {
        if (pending) controller.enqueue(rewriteLine(pending.replace(/\r$/, ""), base, origin));
      },
    }))
    .pipeThrough(new TextEncoderStream());
}

async function validM3U(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let prefix = "";
  try {
    while (prefix.length < 4096) {
      const part = await reader.read();
      if (part.done) break;
      prefix += decoder.decode(part.value, { stream: true });
    }
  } finally {
    reader.cancel().catch(function () {});
  }
  return /#EXTM3U|#EXTINF/i.test(prefix.slice(0, 4096));
}

export async function onRequestGet({ request }) {
  const requestUrl = new URL(request.url);
  let target;
  try {
    target = new URL(requestUrl.searchParams.get("url") || "");
  } catch (_) {
    return new Response("Invalid playlist URL", { status: 400 });
  }

  if (target.protocol !== "http:" || PROVIDER_HOSTS.indexOf(target.hostname.toLowerCase()) < 0 || target.pathname.toLowerCase() !== "/get.php") {
    return new Response("Playlist host not allowed", { status: 403 });
  }
  const query = target.searchParams;
  if (!query.get("username") || !query.get("password") || !["ss", "m3u_plus", "m3u"].includes((query.get("type") || "").toLowerCase())) {
    return new Response("Invalid playlist request", { status: 400 });
  }

  try {
    const upstream = await fetch(target.href, {
      headers: { Accept: "audio/x-mpegurl, application/vnd.apple.mpegurl, */*", "User-Agent": "IPTVSmartersPro" },
      redirect: "follow",
    });
    const type = upstream.headers.get("content-type") || "";
    if (!upstream.ok) return new Response("Playlist provider returned HTTP " + upstream.status, { status: upstream.status });
    if (!/mpegurl|audio|octet-stream|text\//i.test(type)) return new Response("Provider did not return a playlist", { status: 502 });

    if (!upstream.body) return new Response("Provider returned an empty playlist", { status: 502 });
    const [check, playlist] = upstream.body.tee();
    if (!(await validM3U(check))) return new Response("Provider response is not an M3U playlist", { status: 502 });
    const body = rewritePlaylistStream(playlist, upstream.url || target.href, requestUrl.origin);
    return new Response(body, {
      status: 200,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Cache-Control": "no-store",
        "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (_) {
    return new Response("Could not reach the playlist provider", { status: 502 });
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
    },
  });
}
