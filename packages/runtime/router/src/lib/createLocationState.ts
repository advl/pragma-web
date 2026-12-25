import type { RouterLocationState } from "./types.js";

/** Describe a resolved URL and its status as a router location. */
export default function createLocationState(
  url: URL,
  status: number,
): RouterLocationState {
  return {
    hash: url.hash,
    href: `${url.pathname}${url.search}${url.hash}`,
    pathname: url.pathname,
    searchParams: new URLSearchParams(url.searchParams),
    status,
    url,
  };
}
