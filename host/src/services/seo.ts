const PUBLIC_PATHS = ["/", "/about", "/skill"];

const CACHE_CONTROL = "public, max-age=14400, s-maxage=300";

export function buildRobotsTxt(origin: string): string {
  return [
    "# https://www.robotstxt.org/robotstxt.html",
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

export function buildSitemapXml(origin: string): string {
  const entries = PUBLIC_PATHS.map((path) => `  <url><loc>${origin}${path}</loc></url>`).join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    entries,
    "</urlset>",
    "",
  ].join("\n");
}

export function seoResponse(pathname: string, requestUrl: string): Response {
  const origin = new URL(requestUrl).origin;
  const isRobots = pathname === "/robots.txt";
  const body = isRobots ? buildRobotsTxt(origin) : buildSitemapXml(origin);
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": isRobots ? "text/plain; charset=utf-8" : "application/xml; charset=utf-8",
      "cache-control": CACHE_CONTROL,
    },
  });
}
