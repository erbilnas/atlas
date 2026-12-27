import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "8.8.8.8", family: 4 }]),
}));

vi.mock("../src/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/http")>();
  return {
    ...actual,
    chromeFetch: vi.fn(async () => new Response(null, { status: 404 })),
  };
});

import { cacheImage, isPrivateIp, isSafeRemoteImageUrl } from "../src/lib/images";
import { getDb, schema } from "../src/db";

describe("image URL safety", () => {
  it("rejects non-http schemes and private targets", async () => {
    expect(await isSafeRemoteImageUrl("file:///etc/passwd")).toBe(false);
    expect(await isSafeRemoteImageUrl("ftp://example.com/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://localhost/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://127.0.0.1/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://10.0.0.8/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://192.168.1.20/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://169.254.169.254/latest/meta-data")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://[::1]/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://[::ffff:127.0.0.1]/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://[::ffff:7f00:1]/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://[fe90::1]/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://[::7f00:1]/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://[64:ff9b::7f00:1]/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://[2002:7f00:1::]/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://224.0.0.1/cover.jpg")).toBe(false);
    expect(await isSafeRemoteImageUrl("http://[ff02::1]/cover.jpg")).toBe(false);
    expect(isPrivateIp("::ffff:7f00:1")).toBe(true);
    expect(isPrivateIp("fe80::1")).toBe(true);
    expect(isPrivateIp("64:ff9b::7f00:1")).toBe(true);
    expect(isPrivateIp("2002:7f00:0001::1")).toBe(true);
    expect(isPrivateIp("224.0.0.1")).toBe(true);
    expect(isPrivateIp("ff02::1")).toBe(true);
    expect(isPrivateIp("8.8.8.8")).toBe(false);
    expect(isPrivateIp("2001:4860:4860::8888")).toBe(false);
  });
});

describe("image cache resilience", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env.ATLAS_SKIP_IMAGE_FETCH = "1";
  });

  it("records a failed cover and does not throw for corrupt image bytes", async () => {
    process.env.ATLAS_SKIP_IMAGE_FETCH = "0";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("not-an-image-body-that-is-long-enough", { status: 200 })),
    );

    await expect(cacheImage("https://covers.example/corrupt.jpg", "manual")).resolves.toBeNull();

    const row = getDb()
      .select()
      .from(schema.cachedImages)
      .all()
      .find((image) => image.sourceUrl === "https://covers.example/corrupt.jpg");
    expect(row?.status).toBe("failed");
  });

  it("aborts a streamed download once it exceeds 10 MB", async () => {
    process.env.ATLAS_SKIP_IMAGE_FETCH = "0";
    const chunk = new Uint8Array(1024 * 1024);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        let sent = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent >= 11) {
              controller.close();
              return;
            }
            sent += 1;
            controller.enqueue(chunk);
          },
        });
        return new Response(stream, { status: 200 });
      }),
    );

    await expect(cacheImage("https://covers.example/huge.jpg", "manual")).resolves.toBeNull();
  });

  it("refuses a fourth image redirect", async () => {
    process.env.ATLAS_SKIP_IMAGE_FETCH = "0";
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      const hop = Number(url.split("/").pop());
      return new Response(null, {
        status: 302,
        headers: { location: `https://covers.example/hop/${hop + 1}` },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(cacheImage("https://covers.example/hop/0", "manual")).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("refuses redirects to private or multicast targets", async () => {
    process.env.ATLAS_SKIP_IMAGE_FETCH = "0";
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      const location = url.includes("private")
        ? "http://127.0.0.1/secret"
        : "http://224.0.0.1/cover.jpg";
      return new Response(null, { status: 302, headers: { location } });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(cacheImage("https://covers.example/private", "manual")).resolves.toBeNull();
    await expect(cacheImage("https://covers.example/multicast", "manual")).resolves.toBeNull();
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      "https://covers.example/private",
      "https://covers.example/multicast",
    ]);
  });
});
