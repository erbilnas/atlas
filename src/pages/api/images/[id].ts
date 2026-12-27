import { existsSync, readFileSync } from "node:fs";
import type { APIRoute } from "astro";
import { cachedImageExists, isSafeImageId, PLACEHOLDER_SVG, resolveImagePath } from "../../../lib/images";

const ALLOWED = new Set([200, 400, 800]);

export const GET: APIRoute = ({ params, url }) => {
  const id = params.id ?? "";
  if (id === "placeholder") {
    return new Response(PLACEHOLDER_SVG, {
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
      },
    });
  }
  if (!isSafeImageId(id)) {
    return new Response("Not found", { status: 404 });
  }

  const imageId = Number(id);
  const requested = Number(url.searchParams.get("w") ?? "400");
  const width = ALLOWED.has(requested) ? requested : 400;
  const file = resolveImagePath(imageId, width);
  if (!file || !cachedImageExists(imageId, width) || !existsSync(file)) {
    return new Response(PLACEHOLDER_SVG, {
      status: 200,
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=60",
      },
    });
  }

  return new Response(readFileSync(file), {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
};
