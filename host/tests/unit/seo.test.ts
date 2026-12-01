import { describe, expect, it } from "vitest";
import { buildRobotsTxt, buildSitemapXml, seoResponse } from "../../src/services/seo";

const ORIGIN = "https://tenant.example.dev";

describe("host SEO surfaces", () => {
  it("robots.txt scopes the sitemap to the requesting origin", () => {
    const body = buildRobotsTxt(ORIGIN);

    expect(body).toContain("User-agent: *");
    expect(body).toContain("Allow: /");
    expect(body).toContain("Disallow: /api/");
    expect(body).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  });

  it("sitemap.xml lists only core public paths on the requesting origin", () => {
    const body = buildSitemapXml(ORIGIN);

    expect(body).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(body).toContain(`<loc>${ORIGIN}/</loc>`);
    expect(body).toContain(`<loc>${ORIGIN}/about</loc>`);
    expect(body).toContain(`<loc>${ORIGIN}/skill</loc>`);
    expect(body).not.toContain("/api/");
    expect(body).not.toContain("/docs");
  });

  it("seoResponse returns robots as text and sitemap as xml", async () => {
    const robots = seoResponse("/robots.txt", `${ORIGIN}/robots.txt`);
    expect(robots.status).toBe(200);
    expect(robots.headers.get("content-type")).toContain("text/plain");
    expect(await robots.text()).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);

    const sitemap = seoResponse("/sitemap.xml", `${ORIGIN}/sitemap.xml`);
    expect(sitemap.status).toBe(200);
    expect(sitemap.headers.get("content-type")).toContain("application/xml");
    expect(await sitemap.text()).toContain(`<loc>${ORIGIN}/</loc>`);
  });
});
