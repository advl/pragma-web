import { describe, expect, it } from "vitest";
import buildUrl from "./buildUrl.js";
import createLocationState from "./createLocationState.js";

describe("createLocationState", () => {
  it("describes a URL and its status", () => {
    const url = buildUrl("/users/42?tab=a#top");
    const location = createLocationState(url, 404);

    expect(location).toMatchObject({
      hash: "#top",
      href: "/users/42?tab=a#top",
      pathname: "/users/42",
      status: 404,
    });
    expect(location.url).toBe(url);
    expect(location.searchParams.get("tab")).toBe("a");
  });

  it("copies the search params, so changing them leaves the URL alone", () => {
    const url = buildUrl("/users?tab=a");
    const location = createLocationState(url, 200);

    location.searchParams.set("tab", "b");

    expect(url.searchParams.get("tab")).toBe("a");
  });
});
