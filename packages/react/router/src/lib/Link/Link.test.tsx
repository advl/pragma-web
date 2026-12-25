import {
  createMemoryAdapter,
  createRouter,
  route,
  StatusResponse,
} from "@canonical/router-core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Outlet from "../Outlet/Outlet.js";
import RouterProvider from "../RouterProvider/Provider.js";
import Link from "./Link.js";

const preloadSpy = vi.fn(async () => ({ default: "UsersPage" }));
const warmSpy = vi.fn(async () => {});

const routes = {
  home: route({
    url: "/",
    content: () => "home",
  }),
  users: route({
    url: "/users",
    warm: warmSpy,
    content: Object.assign(() => "users", {
      preload: preloadSpy,
    }),
  }),
};

describe("Link", () => {
  it("renders hrefs, warms on hover, and navigates on click", async () => {
    const router = createRouter(routes, {
      adapter: createMemoryAdapter("/"),
    });

    render(
      <RouterProvider router={router}>
        <Link<typeof routes> to="users">Users</Link>
        <Outlet />
      </RouterProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("home")).toBeTruthy();
    });

    const link = screen.getByRole("link", { name: "Users" });

    expect(link.getAttribute("href")).toBe("/users");

    fireEvent.mouseEnter(link);

    await waitFor(() => {
      expect(preloadSpy).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(link);

    await waitFor(() => {
      expect(screen.getByText("users")).toBeTruthy();
    });

    expect(preloadSpy).toHaveBeenCalledTimes(1);
  });

  it("preserves default browser behavior for modified clicks", () => {
    const router = createRouter(routes, {
      adapter: createMemoryAdapter("/"),
    });

    render(
      <RouterProvider router={router}>
        <Link<typeof routes> to="users">Users</Link>
      </RouterProvider>,
    );

    const link = screen.getByRole("link", { name: "Users" });

    fireEvent.click(link, { metaKey: true });

    expect(router.getState().location.href).toBe("/");
  });

  it("does not intercept clicks with altKey, ctrlKey, or shiftKey modifiers", () => {
    const router = createRouter(routes, {
      adapter: createMemoryAdapter("/"),
    });

    render(
      <RouterProvider router={router}>
        <Link<typeof routes> to="users">Users</Link>
      </RouterProvider>,
    );

    const link = screen.getByRole("link", { name: "Users" });

    for (const modifier of ["altKey", "ctrlKey", "shiftKey"] as const) {
      fireEvent.click(link, { [modifier]: true });
      expect(router.getState().location.href).toBe("/");
    }
  });

  it("does not intercept clicks when target is _blank", () => {
    const router = createRouter(routes, {
      adapter: createMemoryAdapter("/"),
    });

    render(
      <RouterProvider router={router}>
        <Link<typeof routes> target="_blank" to="users">
          Users
        </Link>
      </RouterProvider>,
    );

    const link = screen.getByRole("link", { name: "Users" });

    fireEvent.click(link);

    expect(router.getState().location.href).toBe("/");
  });

  it("forwards native anchor attributes to the rendered element", () => {
    const router = createRouter(routes, {
      adapter: createMemoryAdapter("/"),
    });

    render(
      <RouterProvider router={router}>
        <Link<typeof routes>
          aria-label="Users page"
          data-testid="users-link"
          to="users"
        >
          Users
        </Link>
      </RouterProvider>,
    );

    const link = screen.getByTestId("users-link");

    expect(link.getAttribute("data-testid")).toBe("users-link");
    expect(link.getAttribute("aria-label")).toBe("Users page");
  });

  it("marks the link to the current path, unless the caller sets aria-current", () => {
    const unset: "page" | undefined = undefined;
    const router = createRouter(routes, {
      adapter: createMemoryAdapter("/"),
    });

    render(
      <RouterProvider router={router}>
        <Link<typeof routes> to="home">Home</Link>
        <Link<typeof routes> aria-current="true" to="users">
          Users
        </Link>
        <Link<typeof routes> aria-current="false" to="home">
          Start
        </Link>
        <Link<typeof routes> aria-current={unset} to="home">
          Again
        </Link>
      </RouterProvider>,
    );

    expect(
      screen.getByRole("link", { name: "Home" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(
      screen.getByRole("link", { name: "Users" }).getAttribute("aria-current"),
    ).toBe("true");
    expect(
      screen.getByRole("link", { name: "Start" }).getAttribute("aria-current"),
    ).toBe("false");
    // `undefined` is no value: the mark stays. Only "false" turns it off.
    expect(
      screen.getByRole("link", { name: "Again" }).getAttribute("aria-current"),
    ).toBe("page");
  });

  it("passes params, search, and hash to navigation helpers and skips prevented hovers", async () => {
    const optionPreloadSpy = vi.fn(async () => ({ default: "UserPage" }));
    const optionWarmSpy = vi.fn(async () => {});
    const parameterizedRoutes = {
      user: route({
        url: "/users/:id",
        warm: optionWarmSpy,
        content: Object.assign(
          ({ params }: { params: { id: string } }) => `user:${params.id}`,
          {
            preload: optionPreloadSpy,
          },
        ),
      }),
    };
    const router = createRouter(parameterizedRoutes, {
      adapter: createMemoryAdapter("/"),
    });

    render(
      <RouterProvider router={router}>
        <Link<typeof parameterizedRoutes>
          onMouseEnter={(event) => {
            event.preventDefault();
          }}
          params={{ id: "42" }}
          to="user"
        >
          Prevented user
        </Link>
        <Link<typeof parameterizedRoutes>
          hash="details"
          params={{ id: "42" }}
          to="user"
        >
          User
        </Link>
      </RouterProvider>,
    );

    const preventedLink = screen.getByRole("link", { name: "Prevented user" });
    const link = screen.getByRole("link", { name: "User" });

    expect(link.getAttribute("href")).toBe("/users/42#details");

    fireEvent.mouseEnter(preventedLink);

    await waitFor(() => {
      expect(optionPreloadSpy).toHaveBeenCalledTimes(0);
    });

    fireEvent.click(link);

    await waitFor(() => {
      expect(router.getState().location.pathname).toBe("/users/42");
      expect(router.getState().location.hash).toBe("#details");
      expect(router.getState().location.searchParams.toString()).toBe("");
    });

    expect(optionPreloadSpy).toHaveBeenCalledTimes(1);

    const preloadCallCount = optionPreloadSpy.mock.calls.length;

    fireEvent.mouseEnter(link);

    await waitFor(() => {
      expect(optionPreloadSpy).toHaveBeenCalledTimes(preloadCallCount);
    });
  });

  it("leaves no unhandled rejection when a hovered route fails to preload, and loads it again on click", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const failingPreloadSpy = vi.fn(async () => {
        throw new Error("Failed to fetch dynamically imported module");
      });
      const failingRoutes = {
        home: route({ url: "/", content: () => "home" }),
        users: route({
          url: "/users",
          content: Object.assign(() => "users", {
            preload: failingPreloadSpy,
          }),
        }),
      };
      const router = createRouter(failingRoutes, {
        adapter: createMemoryAdapter("/"),
      });

      render(
        <RouterProvider router={router}>
          <Link<typeof failingRoutes> to="users">Users</Link>
        </RouterProvider>,
      );

      const link = screen.getByRole("link", { name: "Users" });

      fireEvent.mouseEnter(link);

      await waitFor(() => {
        expect(failingPreloadSpy).toHaveBeenCalledTimes(1);
      });
      // Node reports an unhandled rejection only once the microtasks drain.
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(unhandled).toEqual([]);
      expect(router.getState().location.href).toBe("/");

      fireEvent.click(link);

      await waitFor(() => {
        expect(router.getState().location.pathname).toBe("/users");
        expect(router.getState().location.status).toBe(500);
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(failingPreloadSpy).toHaveBeenCalledTimes(2);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("leaves no unhandled rejection when a hovered route's warm hook throws synchronously, and runs it again on click", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const throwingWarmSpy = vi.fn();
      throwingWarmSpy.mockImplementationOnce(() => {
        throw new StatusResponse(503, "unavailable");
      });
      const throwingRoutes = {
        home: route({ url: "/", content: () => "home" }),
        users: route({
          url: "/users",
          warm: throwingWarmSpy,
          content: () => "users",
        }),
      };
      const router = createRouter(throwingRoutes, {
        adapter: createMemoryAdapter("/"),
      });

      render(
        <RouterProvider router={router}>
          <Link<typeof throwingRoutes> to="users">Users</Link>
        </RouterProvider>,
      );

      const link = screen.getByRole("link", { name: "Users" });

      fireEvent.mouseEnter(link);

      await waitFor(() => {
        expect(throwingWarmSpy).toHaveBeenCalledTimes(1);
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(unhandled).toEqual([]);
      expect(router.getState().location.href).toBe("/");

      fireEvent.click(link);

      await waitFor(() => {
        expect(router.getState().location.pathname).toBe("/users");
      });

      expect(throwingWarmSpy).toHaveBeenCalledTimes(2);
      expect(router.getState().location.status).toBe(200);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("commits the status an async warm hook rejected with on hover, without running it again on click", async () => {
    const rejectingWarmSpy = vi.fn(async () => {});
    rejectingWarmSpy.mockRejectedValueOnce(
      new StatusResponse(503, "unavailable"),
    );
    const rejectingRoutes = {
      home: route({ url: "/", content: () => "home" }),
      users: route({
        url: "/users",
        warm: rejectingWarmSpy,
        content: () => "users",
      }),
    };
    const router = createRouter(rejectingRoutes, {
      adapter: createMemoryAdapter("/"),
    });

    render(
      <RouterProvider router={router}>
        <Link<typeof rejectingRoutes> to="users">Users</Link>
      </RouterProvider>,
    );

    const link = screen.getByRole("link", { name: "Users" });

    fireEvent.mouseEnter(link);

    await waitFor(() => {
      expect(rejectingWarmSpy).toHaveBeenCalledTimes(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    fireEvent.click(link);

    await waitFor(() => {
      expect(router.getState().location.pathname).toBe("/users");
    });

    expect(rejectingWarmSpy).toHaveBeenCalledTimes(1);
    expect(router.getState().location.status).toBe(503);
  });
});
