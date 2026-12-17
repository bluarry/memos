import { fromJson } from "@bufbuild/protobuf";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AttachmentSchema } from "@/types/proto/api/attachment_service_pb";
import useCurrentUser from "./useCurrentUser";
import { fnosFetch } from "./useFnOSPhotos";

export type PhotoScope = "mine" | "shared" | "directories";
export interface GatewayItem {
  name: string;
  ref: string;
  variant?: "original" | "preview";
  add?: boolean;
  supported?: boolean;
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
  if (!response.ok) throw new Error("fnOS gateway unavailable", { cause: response.status });
  return response;
}

const photoParams = (dir: string, item: GatewayItem) =>
  new URLSearchParams({ [item.variant ? "album" : "dir"]: dir, name: item.name, ref: item.ref });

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

// Linking is per account and happens in Settings; the picker only reads it.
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

// A direct link keeps the picture on fnOS: the memo stores the URL and the
// gateway serves the bytes under its own signature. Durable links carry no
// expiry so a saved memo keeps showing the image.
export async function referenceFnOSDirect(dir: string, item: GatewayItem) {
  const query = new URLSearchParams({ [item.variant ? "album" : "dir"]: dir, name: item.name, ref: item.ref });
  const response = await request("direct?" + query, { method: "POST", body: JSON.stringify({ ref: item.ref, durable: true }) });
  return (await response.json()) as { url: string; expiresAt: number };
}

// The same link for a file this user just uploaded: the gateway serves the
// stored file until the photos index picks it up, then follows the index.
export async function referenceFnOSAttachmentDirect(attachment: string) {
  const response = await request("direct", { method: "POST", body: JSON.stringify({ attachment, durable: true }) });
  return (await response.json()) as { url: string; expiresAt: number };
}

export function useFnOSGateway(directory: string, offset: number, selectedScope?: PhotoScope) {
  const user = useCurrentUser();
  const key = ["fnos", user?.name, "gateway"];
  const common = { gcTime: 0, retry: false };
  const capabilities = useFnOSCapabilities();
  const configured = capabilities.data?.albums === "configured";
  const scope = selectedScope ?? (configured ? "mine" : "directories");
  const enabled = !!capabilities.data?.bound;
  const folders = useQuery({
    ...common,
    enabled: enabled && !directory,
    queryKey: [...key, "folders", scope, directory ? 0 : offset],
    queryFn: async ({ signal }): Promise<Page> => {
      if (scope === "directories") return { items: await (await request("directories", { signal })).json(), next: 0 };
      return (await request("albums?" + new URLSearchParams({ scope, offset: String(offset) }), { signal })).json();
    },
  });
  const photos = useQuery({
    ...common,
    enabled: !!directory && enabled,
    queryKey: [...key, "photos", scope, directory, offset],
    queryFn: async ({ signal }): Promise<Page> => {
      const album = scope !== "directories";
      return (
        await request(
          (album ? "album-photos?" : "photos?") + new URLSearchParams({ [album ? "album" : "dir"]: directory, offset: String(offset) }),
          { signal },
        )
      ).json();
    },
  });
  return { capabilities, folders, photos, scope, configured };
}

export function useFnOSPreview(dir: string, item: GatewayItem) {
  const user = useCurrentUser();
  return useQuery({
    queryKey: ["fnos", user?.name, "gateway", dir, item.name, item.ref],
    gcTime: 0,
    retry: (count, error) => count < 2 && error instanceof Error && (error.cause === 429 || error.cause === 503),
    retryDelay: (attempt) => 300 * (attempt + 1),
    queryFn: async ({ signal }) => (await request("preview?" + photoParams(dir, item), { signal })).blob(),
  });
}

export async function referenceFnOSPhoto(dir: string, item: GatewayItem) {
  const resp = await request("resolve?" + photoParams(dir, item), { method: "POST" });
  return fromJson(AttachmentSchema, await resp.json());
}
