import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { FnOSGatewayDialog } from "@/components/MemoEditor/edit/Toolbar/FnOSGatewayDialog";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useCurrentUser", () => ({ default: () => ({ name: "users/demo" }) }));
vi.mock("@/hooks/useFnOSPhotos", () => ({ fnosFetch: request }));
vi.mock("@/hooks/useReachability", () => ({ useReachability: () => "online" }));
vi.mock("@/utils/i18n", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/i18n")>()),
  useTranslate: () => (key: string) => key,
}));

test("distinguishes denied personal albums from shared albums and references a preview", async () => {
  const add = vi.fn();
  request.mockImplementation(async (path: string) => {
    const url = new URL(path, "https://memos.example/");
    switch (url.pathname) {
      case "/capabilities":
        return Response.json({ bound: true, writable: true, albums: "configured" });
      case "/albums":
        return url.searchParams.get("scope") === "mine"
          ? new Response("", { status: 403 })
          : Response.json({ items: [{ name: "Shared trip", ref: "album-a", supported: true }], next: 0 });
      case "/album-photos":
        return Response.json({ items: [{ name: "preview.png", ref: "photo1", variant: "preview" }], next: 0 });
      case "/preview":
        return new Response("preview");
      case "/resolve":
        return Response.json({ name: "attachments/test", filename: "preview.png", type: "image/png", size: "7" });
      default:
        throw new Error("Unexpected request");
    }
  });
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:preview");
      static revokeObjectURL = vi.fn();
    },
  );
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <FnOSGatewayDialog onAdd={add} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  try {
    await screen.findByText("fnos.unavailable");
    expect(screen.queryByText("message.no-data")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "fnos.shared" }));
    fireEvent.click(await screen.findByText("Shared trip"));
    fireEvent.click(await screen.findByText("fnos.preview"));
    fireEvent.click(screen.getByText("common.add (1)"));
    await waitFor(() => expect(add).toHaveBeenCalledOnce());
    expect(request.mock.calls.some(([path]) => path.startsWith("resolve?album=album-a&"))).toBe(true);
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
      case "/directories":
        return Response.json([{ ref: "folder", name: "Travel" }]);
      case "/photos":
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
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:preview");
      static revokeObjectURL = vi.fn();
    },
  );
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <FnOSGatewayDialog onAdd={add} onClose={close} />
    </QueryClientProvider>,
  );
  try {
    fireEvent.click(await screen.findByText("Travel"));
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

test("shows unavailable fallback when a directory preview fails", async () => {
  request.mockImplementation(async (path: string) => {
    const url = new URL(path, "https://memos.example/");
    switch (url.pathname) {
      case "/capabilities":
        return Response.json({ bound: true, writable: true });
      case "/directories":
        return Response.json([{ ref: "folder", name: "Broken" }]);
      case "/photos":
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
      <FnOSGatewayDialog onAdd={vi.fn()} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  try {
    fireEvent.click(await screen.findByText("Broken"));
    expect(await screen.findByText("broken.png")).toBeTruthy();
    expect(await screen.findByText("fnos.unavailable")).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});
