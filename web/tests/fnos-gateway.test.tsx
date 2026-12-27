import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { FnOSGatewayDialog } from "@/components/MemoEditor/edit/Toolbar/FnOSGatewayDialog";
import { fnosErrorKey } from "@/hooks/useFnOSGateway";
import { User_Role } from "@/types/proto/api/user_service_pb";

const request = vi.hoisted(() => vi.fn());
const links = vi.fn();
vi.mock("@/hooks/useCurrentUser", () => ({ default: () => ({ name: "users/demo", role: User_Role.USER }) }));
vi.mock("@/hooks/useFnOSPhotos", () => ({ fnosFetch: request }));
vi.mock("@/hooks/useReachability", () => ({ useReachability: () => "online" }));
vi.mock("@/utils/i18n", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/i18n")>()),
  useTranslate: () => (key: string) => key,
}));

function stubObjectURL() {
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:preview");
      static revokeObjectURL = vi.fn();
    },
  );
}

function stubLibraryObserver() {
  const observers: LibraryObserver[] = [];
  class LibraryObserver {
    constructor(
      private callback: IntersectionObserverCallback,
      readonly options?: IntersectionObserverInit,
    ) {
      observers.push(this);
    }

    observe = vi.fn();
    disconnect = vi.fn();

    intersect(isIntersecting = true) {
      act(() => this.callback([{ isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
    }
  }
  vi.stubGlobal("IntersectionObserver", LibraryObserver);
  return observers;
}

test("lets a regular user link from the picker and opens the library without leaving it", async () => {
  request.mockClear();
  let bound = false;
  const code = "0123456789ABCDEF";
  request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "capabilities") return Response.json({ bound, writable: bound });
    if (path === "bindings" && init?.method === "POST") {
      if (init.body !== JSON.stringify({ code })) return new Response(null, { status: 403 });
      bound = true;
      return Response.json({});
    }
    if (path === "library?offset=0" && bound) return Response.json({ items: [], next: 0 });
    throw new Error("Unexpected request " + path);
  });
  const onClose = vi.fn();
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <FnOSGatewayDialog onAdd={vi.fn()} onInsertLinks={links} onClose={onClose} />
    </QueryClientProvider>,
  );
  try {
    const input = await screen.findByRole("textbox", { name: "fnos.pair" });
    const submit = screen.getByRole("button", { name: "fnos.bind" });
    expect(submit).toBeDisabled();
    expect(request.mock.calls.map(([path]) => path)).toEqual(["capabilities"]);
    fireEvent.change(input, { target: { value: "0000000000000000" } });
    fireEvent.click(submit);
    expect(await screen.findByText("fnos.error-code-invalid")).toBeVisible();

    fireEvent.change(input, { target: { value: code } });
    fireEvent.click(submit);
    expect(await screen.findByText("message.no-data")).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "fnos.pair" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(request.mock.calls.map(([path]) => path)).toEqual(["capabilities", "bindings", "bindings", "capabilities", "library?offset=0"]);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("lists the whole library as one timeline and references a preview-only item", async () => {
  const add = vi.fn();
  request.mockImplementation(async (path: string) => {
    const url = new URL(path, "https://memos.example/");
    switch (url.pathname) {
      case "/capabilities":
        return Response.json({ bound: true, writable: true, albums: "configured" });
      case "/library":
        return Response.json({ items: [{ name: "preview.png", ref: "photo1", variant: "preview" }], next: 0 });
      case "/preview":
        return new Response("preview");
      case "/resolve":
        return Response.json({ name: "attachments/test", filename: "preview.png", type: "image/png", size: "7" });
      default:
        throw new Error("Unexpected request " + url.pathname);
    }
  });
  stubObjectURL();
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <FnOSGatewayDialog onAdd={add} onInsertLinks={links} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  try {
    await screen.findByText("fnos.preview");
    expect(request.mock.calls.some(([path]) => String(path).startsWith("library?offset=0"))).toBe(true);
    expect(request.mock.calls.some(([path]) => String(path).startsWith("albums"))).toBe(false);
    fireEvent.click(screen.getByText("preview.png"));
    fireEvent.click(screen.getByText("common.add (1)"));
    await waitFor(() => expect(add).toHaveBeenCalledOnce());
    expect(request.mock.calls.some(([path]) => String(path).startsWith("resolve?name=preview.png&ref=photo1"))).toBe(true);
  } finally {
    view.unmount();
    client.clear();
    vi.unstubAllGlobals();
  }
});

test("appends library pages at the end of the scroll area and keeps selected photos", async () => {
  stubObjectURL();
  const observers = stubLibraryObserver();
  const secondPage = Promise.withResolvers<Response>();
  const libraryRequests = vi.fn();
  const first = { ref: "a", name: "first.jpg" };
  request.mockImplementation(async (path: string) => {
    if (path === "capabilities") return Response.json({ bound: true });
    if (path.startsWith("preview?")) return new Response("image");
    libraryRequests(path);
    switch (path) {
      case "library?offset=0":
        return Response.json({ items: [first], next: 24 });
      case "library?offset=24":
        return secondPage.promise;
      case "library?offset=48":
        return Response.json({ items: [], next: 72 });
      case "library?offset=72":
        return Response.json({ items: [{ ref: "c", name: "last.jpg" }], next: 0 });
      default:
        throw new Error("Unexpected request " + path);
    }
  });
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <FnOSGatewayDialog onAdd={vi.fn()} onInsertLinks={links} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  try {
    fireEvent.click(await screen.findByText("first.jpg"));
    await waitFor(() => expect(observers).toHaveLength(1));
    expect(observers[0].options?.root).toBe(screen.getByRole("region", { name: "fnos.timeline" }));
    observers[0].intersect(false);
    expect(libraryRequests).toHaveBeenCalledOnce();
    observers[0].intersect();
    observers[0].intersect();
    expect(libraryRequests.mock.calls).toEqual([["library?offset=0"], ["library?offset=24"]]);

    secondPage.resolve(Response.json({ items: [first, { ref: "b", name: "middle.jpg" }], next: 48 }));
    expect(await screen.findByText("middle.jpg")).toBeVisible();
    expect(screen.getAllByText("first.jpg")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "common.add (1)" })).toBeEnabled();
    await waitFor(() => expect(observers).toHaveLength(2));
    observers[1].intersect();
    await waitFor(() => expect(observers).toHaveLength(3));
    observers[2].intersect();

    expect(await screen.findByText("last.jpg")).toBeVisible();
    expect(screen.getByText("first.jpg")).toBeVisible();
    expect(screen.getByText("middle.jpg")).toBeVisible();
    expect(screen.queryByRole("button", { name: "common.next" })).toBeNull();
    expect(screen.queryByRole("button", { name: "common.previous" })).toBeNull();
    expect(libraryRequests.mock.calls).toEqual([["library?offset=0"], ["library?offset=24"], ["library?offset=48"], ["library?offset=72"]]);
    expect(observers).toHaveLength(3);
  } finally {
    view.unmount();
    client.clear();
    vi.unstubAllGlobals();
  }
});

test("retries only the failed next page without clearing earlier pages", async () => {
  stubObjectURL();
  const observers = stubLibraryObserver();
  const libraryRequests = vi.fn();
  let failed = false;
  request.mockImplementation(async (path: string) => {
    if (path === "capabilities") return Response.json({ bound: true });
    if (path.startsWith("preview?")) return new Response("image");
    libraryRequests(path);
    if (path === "library?offset=0") return Response.json({ items: [{ ref: "a", name: "first.jpg" }], next: 24 });
    if (path === "library?offset=24") {
      if (failed) return Response.json({ items: [{ ref: "b", name: "second.jpg" }], next: 24 });
      failed = true;
      return new Response(null, { status: 503 });
    }
    throw new Error("Unexpected request " + path);
  });
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <FnOSGatewayDialog onAdd={vi.fn()} onInsertLinks={links} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  try {
    fireEvent.click(await screen.findByText("first.jpg"));
    await waitFor(() => expect(observers).toHaveLength(1));
    observers[0].intersect();
    const retry = await screen.findByRole("button", { name: "common.retry" });
    expect(screen.getByText("first.jpg")).toBeVisible();
    expect(libraryRequests).toHaveBeenCalledTimes(2);
    fireEvent.click(retry);
    expect(await screen.findByText("second.jpg")).toBeVisible();
    expect(screen.getByRole("button", { name: "common.add (1)" })).toBeEnabled();
    expect(libraryRequests.mock.calls).toEqual([["library?offset=0"], ["library?offset=24"], ["library?offset=24"]]);
    expect(observers).toHaveLength(1);
  } finally {
    view.unmount();
    client.clear();
    vi.unstubAllGlobals();
  }
});

test("uses existing gateway attachments in selection order without re-uploading previews", async () => {
  const add = vi.fn();
  const close = vi.fn();
  request.mockImplementation(async (path: string) => {
    const url = new URL(path, "https://memos.example/");
    switch (url.pathname) {
      case "/capabilities":
        return Response.json({ bound: true, writable: true });
      case "/library":
        return Response.json({
          items: [
            { ref: "a", name: "a.png" },
            { ref: "b", name: "b.png" },
          ],
          next: 0,
        });
      case "/preview":
        return new Response("image");
      case "/resolve":
        return Response.json({
          name: "attachments/" + url.searchParams.get("ref"),
          filename: url.searchParams.get("name"),
          type: "image/png",
          size: "5",
        });
      default:
        throw new Error("unexpected operation");
    }
  });
  stubObjectURL();
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <FnOSGatewayDialog onAdd={add} onInsertLinks={links} onClose={close} />
    </QueryClientProvider>,
  );
  try {
    fireEvent.click(await screen.findByText("b.png"));
    fireEvent.click(screen.getByText("a.png"));
    fireEvent.click(screen.getByText("common.add (2)"));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(add.mock.calls[0][0].map((a: { name: string }) => a.name)).toEqual(["attachments/b", "attachments/a"]);
    expect(request.mock.calls.filter(([path]) => path.startsWith("resolve?"))).toHaveLength(2);
  } finally {
    view.unmount();
    client.clear();
    vi.unstubAllGlobals();
  }
});

test("shows unavailable fallback when a preview fails", async () => {
  request.mockImplementation(async (path: string) => {
    const url = new URL(path, "https://memos.example/");
    switch (url.pathname) {
      case "/capabilities":
        return Response.json({ bound: true, writable: true });
      case "/library":
        return Response.json({ items: [{ ref: "x", name: "broken.png" }], next: 0 });
      case "/preview":
        return new Response("", { status: 404 });
      default:
        throw new Error("unexpected operation");
    }
  });
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <FnOSGatewayDialog onAdd={vi.fn()} onInsertLinks={links} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  try {
    expect(await screen.findByText("broken.png")).toBeTruthy();
    expect(await screen.findByText("fnos.unavailable")).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});

test("inserts an external link that keeps the picture on fnOS", async () => {
  const add = vi.fn();
  const insert = vi.fn();
  const close = vi.fn();
  request.mockImplementation(async (path: string) => {
    const url = new URL(path, "https://memos.example/");
    switch (url.pathname) {
      case "/capabilities":
        return Response.json({ bound: true, writable: true, albums: "configured", albumsSource: "index", direct: true });
      case "/library":
        return Response.json({ items: [{ name: "IMG_0001.jpg", ref: "photo-1", variant: "original" }], next: 0 });
      case "/preview":
        return new Response("image");
      case "/direct":
        return Response.json({ url: "http://nas.lab.test:18543/d/signed-token", expiresAt: 0 });
      default:
        throw new Error("unexpected operation " + url.pathname);
    }
  });
  stubObjectURL();
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <FnOSGatewayDialog onAdd={add} onInsertLinks={insert} onClose={close} />
    </QueryClientProvider>,
  );
  try {
    fireEvent.click(await screen.findByText("IMG_0001.jpg"));
    fireEvent.click(screen.getByText("fnos.mode-links"));
    fireEvent.click(screen.getByText("common.add (1)"));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(add).not.toHaveBeenCalled();
    expect(insert).toHaveBeenCalledWith([{ name: "IMG_0001.jpg", url: "http://nas.lab.test:18543/d/signed-token" }]);
    const direct = request.mock.calls.find(([path]) => path === "direct");
    expect(direct).toBeTruthy();
    expect(JSON.parse(String(direct?.[1]?.body))).toEqual({ ref: "photo-1", durable: true });
  } finally {
    view.unmount();
    client.clear();
    vi.unstubAllGlobals();
  }
});

test("maps a gateway failure to the next step the user can take", () => {
  expect(fnosErrorKey(new Error("Forbidden", { cause: 403 }), "bind")).toBe("fnos.error-code-invalid");
  expect(fnosErrorKey(new Error("Forbidden", { cause: 403 }))).toBe("fnos.error-forbidden");
  expect(fnosErrorKey(new Error("fnOS gateway address is not saved; open Settings", { cause: 503 }))).toBe("fnos.error-address-missing");
  expect(fnosErrorKey(new Error("fnOS gateway unavailable", { cause: 503 }))).toBe("fnos.error-unreachable");
  expect(fnosErrorKey(new Error("busy", { cause: 429 }))).toBe("fnos.error-busy");
  expect(fnosErrorKey(new Error("gone", { cause: 404 }))).toBe("fnos.error-not-found");
});
