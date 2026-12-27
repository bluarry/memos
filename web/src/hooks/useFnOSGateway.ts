import { fromJson } from "@bufbuild/protobuf";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AttachmentSchema } from "@/types/proto/api/attachment_service_pb";
import type { Translations } from "@/utils/i18n";
import useCurrentUser from "./useCurrentUser";
import { fnosFetch } from "./useFnOSPhotos";

export interface GatewayItem {
  name: string;
  ref: string;
  variant?: "original" | "preview";
}
export interface FnOSCapabilities {
  bound: boolean;
  writable: boolean;
  albums?: "configured" | "unavailable";
  albumsSource?: "index" | "delegated" | "";
  library?: boolean;
  direct?: boolean;
  durableDirect?: boolean;
  resume?: boolean;
}
interface Page {
  items: GatewayItem[];
  next: number;
}

async function request(path: string, init?: RequestInit) {
  const response = await fnosFetch(path, init);
  if (!response.ok) {
    // Keep the server's public message so the UI can tell an expired pairing
    // code from an unreachable gateway or a missing saved address.
    let message = "";
    try {
      const body = (await response.json()) as { message?: unknown };
      if (typeof body?.message === "string") message = body.message;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(message || "fnOS gateway unavailable", { cause: response.status });
  }
  return response;
}

// fnosErrorKey maps a gateway failure onto something actionable: a pairing code
// that is invalid or expired, an address that was never saved, an unreachable
// gateway, or access that was revoked each need a different next step.
export function fnosErrorKey(error: unknown, context: "bind" | "request" = "request"): Translations {
  const status = error instanceof Error ? error.cause : undefined;
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (context === "bind" && (status === 400 || status === 403 || status === 409)) {
    return "fnos.error-code-invalid";
  }
  if (status === 503 && message.includes("not saved")) return "fnos.error-address-missing";
  switch (status) {
    case 403:
      return "fnos.error-forbidden";
    case 404:
      return "fnos.error-not-found";
    case 413:
      return "fnos.error-too-large";
    case 429:
      return "fnos.error-busy";
    case 503:
      return "fnos.error-unreachable";
    default:
      return "common.error-occurred";
  }
}

// Capabilities belong to the signed-in user: bound/writable describe that
// user's fnOS account, not the instance.
export function useFnOSCapabilities(enabled = true) {
  const user = useCurrentUser();
  return useQuery({
    queryKey: ["fnos", user?.name, "capabilities"],
    enabled: enabled && Boolean(user?.name),
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }): Promise<FnOSCapabilities> => (await request("capabilities", { signal })).json(),
  });
}

// Linking is per account. Refresh the picker and storage panel after a change.
export function useFnOSBinding() {
  const client = useQueryClient();
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ["fnos"] });
  };
  const bind = useMutation({
    networkMode: "always",
    mutationFn: async (code: string) => {
      await request("bindings", { method: "POST", body: JSON.stringify({ code }) });
    },
    onSuccess: refresh,
  });
  const unbind = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      await request("bindings/current", { method: "DELETE" });
    },
    onSuccess: refresh,
  });
  return { bind, unbind };
}

// The picker lists every visible image of this fnOS user as one timeline,
// newest first. Albums and folders stay available from the gateway API for
// other clients, but the picker does not split by them.
export function useFnOSLibrary() {
  const user = useCurrentUser();
  const capabilities = useFnOSCapabilities();
  const bound = !!capabilities.data?.bound;
  const library = useInfiniteQuery({
    queryKey: ["fnos", user?.name, "gateway", "library"],
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    enabled: bound,
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }): Promise<Page> =>
      (await request("library?" + new URLSearchParams({ offset: String(pageParam) }), { signal })).json(),
    getNextPageParam: (page, _pages, offset) => (page.next > offset ? page.next : undefined),
  });
  return { capabilities, library, bound };
}

const photoParams = (item: GatewayItem) => new URLSearchParams({ name: item.name, ref: item.ref });

export function useFnOSPreview(item: GatewayItem) {
  const user = useCurrentUser();
  return useQuery({
    queryKey: ["fnos", user?.name, "gateway", item.name, item.ref],
    gcTime: 0,
    retry: (count, error) => count < 2 && error instanceof Error && (error.cause === 429 || error.cause === 503),
    retryDelay: (attempt) => 300 * (attempt + 1),
    queryFn: async ({ signal }) => (await request("preview?" + photoParams(item), { signal })).blob(),
  });
}

// A direct link keeps the picture on fnOS: the memo stores the URL and the
// gateway serves the bytes under its own signature. Durable links carry no
// expiry so a saved memo keeps showing the image.
export async function referenceFnOSDirect(item: GatewayItem) {
  const response = await request("direct", { method: "POST", body: JSON.stringify({ ref: item.ref, durable: true }) });
  return (await response.json()) as { url: string; expiresAt: number };
}

// The same link for a file this user just uploaded: the gateway serves that
// stored file. Uploaded files never switch to a photos-index record.
export async function referenceFnOSAttachmentDirect(attachment: string) {
  const response = await request("direct", { method: "POST", body: JSON.stringify({ attachment, durable: true }) });
  return (await response.json()) as { url: string; expiresAt: number };
}

export async function referenceFnOSPhoto(item: GatewayItem) {
  const resp = await request("resolve?" + photoParams(item), { method: "POST" });
  return fromJson(AttachmentSchema, await resp.json());
}
