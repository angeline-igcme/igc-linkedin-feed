// Vercel Serverless Function: GET /api/linkedin-latest
export default async function handler(req, res) {
  // CORS — set to your live domain later; "*" is fine for first test
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const ACCESS_TOKEN = process.env.LINKEDIN_ACCESS_TOKEN;
  const ORG_ID = process.env.LINKEDIN_ORG_ID;
  if (!ACCESS_TOKEN || !ORG_ID) {
    return res.status(500).json({ error: "Missing LinkedIn env vars" });
  }

  // cache 15 min at the edge
  res.setHeader("Cache-Control", "public, s-maxage=900, stale-while-revalidate=300");

  const headers = {
    Authorization: `Bearer ${ACCESS_TOKEN}`,
    "X-Restli-Protocol-Version": "2.0.0",
  };
  const urnOrg = (id) => `urn:li:organization:${id}`;
  const permalink = (id) => `https://www.linkedin.com/feed/update/${id}`;
  const textFromUGC = (ugc) =>
    ugc?.specificContent?.["com.linkedin.ugc.ShareContent"]?.shareCommentary?.text || "";
  const imageFromUGC = (ugc) => {
    const media = ugc?.specificContent?.["com.linkedin.ugc.ShareContent"]?.media;
    if (!Array.isArray(media) || media.length === 0) return null;
    const m = media[0];
    return (
      m?.thumbnails?.[0]?.url ||
      m?.thumbnails?.[0]?.fileIdentifyingUrlPathSegment ||
      null
    );
  };

  try {
    // 1) grab latest 3 org-authored posts
    const ugcUrl = `https://api.linkedin.com/v2/ugcPosts?q=authors&authors=List(${encodeURIComponent(
      urnOrg(ORG_ID)
    )})&sortBy=LAST_MODIFIED&count=3`;
    const ugcRes = await fetch(ugcUrl, { headers });
    if (!ugcRes.ok) {
      const msg = await ugcRes.text();
      return res.status(ugcRes.status).json({ error: "UGC fetch failed", msg });
    }
    const ugc = await ugcRes.json();
    const elements = ugc?.elements || [];

    // 2) add social metrics
    const posts = await Promise.all(
      elements.map(async (p) => {
        const id = p.id; // e.g. urn:li:ugcPost:XXXXXXXX
        let likes = 0, comments = 0, shares = 0;
        try {
          const sRes = await fetch(
            `https://api.linkedin.com/v2/socialActions/${encodeURIComponent(id)}`,
            { headers }
          );
          if (sRes.ok) {
            const s = await sRes.json();
            likes = s?.likesSummary?.totalLikes ?? 0;
            comments = s?.commentsSummary?.totalFirstLevelComments ?? 0;
            shares = s?.sharesSummary?.totalShares ?? 0;
          }
        } catch {}
        return {
          id,
          createdAt: new Date(
            Number(p?.created?.time || p?.lastModified?.time || Date.now())
          ).toISOString(),
          text: textFromUGC(p),
          image: imageFromUGC(p),
          permalink: permalink(id),
          metrics: { likes, comments, shares },
        };
      })
    );

    return res.status(200).json(posts);
  } catch (e) {
    return res.status(500).json({ error: "API error", detail: String(e) });
  }
}
