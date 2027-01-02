import { existsSync, readFileSync } from "node:fs";
import type { APIRoute } from "astro";
import {
  cachedImageExists,
  cachedImageKnown,
  isSafeImageId,
  PLACEHOLDER_SVG,
  resolveImagePath,
} from "../../../lib/images";

const ALLOWED = new Set([200, 400, 800]);

function placeholderResponse(cacheControl: string): Response {
  return new Response(PLACEHOLDER_SVG, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": cacheControl,
    },
  });
}

export const GET: APIRoute = ({ params, url }) => {
  const id = params.id ?? "";
  if (id === "placeholder") {
    return placeholderResponse("public, max-age=86400");
  }
  if (!isSafeImageId(id)) {
    return new Response("Not found", { status: 404 });
  }

  const imageId = Number(id);
  if (!cachedImageKnown(imageId)) {
    return new Response("Not found", { status: 404 });
  }

  const requested = Number(url.searchParams.get("w") ?? "400");
  const width = ALLOWED.has(requested) ? requested : 400;
  const file = resolveImagePath(imageId, width);
  if (!file || !cachedImageExists(imageId, width) || !existsSync(file)) {
    // Known catalog rows can still lack a cached file. Keep the placeholder so
    // templates that already resolved a cover id do not render a broken image.
    return placeholderResponse("public, max-age=60");
  }

  return new Response(readFileSync(file), {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
};
