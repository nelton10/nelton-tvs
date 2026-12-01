const PROVIDER_HOST = "ss.bsn12.online";
const STREAM_HOST = "bsn12.online";

function rewriteMediaUrl(value, base, origin) {
  let target;
  try {
    target = new URL(value, base);
  } catch (_) {
    return value;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return value;
  if (target.hostname.toLowerCase() === STREAM_HOST) {
    target.protocol = "https:";
    return target.href;
  }
  if (target.hostname.toLowerCase() === PROVIDER_HOST && target.pathname.toLowerCase() === "/get.php") {
    return origin + "/api/playlist?url=" + encodeURIComponent(target.href);
  }
  return value;
}

function rewritePlaylist(text, base, origin) {
  return text.split(/\r?\n/).map(function (line) {
    if (!line) return line;
    if (line.charAt(0) === "#") {
      return line.replace(/URI=(['"])(.*?)\1/g, function (all, quote, uri) {
        return "URI=" + quote + rewriteMediaUrl(uri, base, origin) + quote;
      });
    }
    return rewriteMediaUrl(line.trim(), base, origin);
  }).join("\n");
}

export async function onRequestGet({ request }) {
  const requestUrl = new URL(request.url);
  let target;
  try {
    target = new URL(requestUrl.searchParams.get("url") || "");
  } catch (_) {
    return new Response("Invalid playlist URL", { status: 400 });
  }

  if (target.protocol !== "http:" || target.hostname.toLowerCase() !== PROVIDER_HOST || target.pathname.toLowerCase() !== "/get.php") {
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

    const text = await upstream.text();
    if (!/#EXTM3U|#EXTINF/i.test(text.slice(0, 4096))) return new Response("Provider response is not an M3U playlist", { status: 502 });
    const body = rewritePlaylist(text, upstream.url || target.href, requestUrl.origin);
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
