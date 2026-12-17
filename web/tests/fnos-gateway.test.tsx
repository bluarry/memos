import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { FnOSGatewayDialog } from "@/components/MemoEditor/edit/Toolbar/FnOSGatewayDialog";
import { fnosErrorKey } from "@/hooks/useFnOSGateway";

const request = vi.hoisted(() => vi.fn());
const links = vi.fn();
vi.mock("@/hooks/useCurrentUser", () => ({ default: () => ({ name: "users/demo" }) }));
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
