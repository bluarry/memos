import { fromJson } from "@bufbuild/protobuf";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { newResourceId } from "@/lib/offline/ids";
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
interface Page {
  items: GatewayItem[];
  next: number;
}
interface Receipt {
  key: string;
  album?: string;
}
interface Status {
  storage: string;
  catalog: "pending" | "indexed";
  album: "pending" | "none" | "confirmed" | "unknown";
}

async function request(path: string, init?: RequestInit) {
  const response = await fnosFetch(path, init);
  if (!response.ok) throw new Error("fnOS gateway unavailable", { cause: response.status });
  return response;
}

const photoParams = (dir: string, item: GatewayItem) =>
  new URLSearchParams({ [item.variant ? "album" : "dir"]: dir, name: item.name, ref: item.ref });

function remembered(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, value?: string) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    /* Storage can be disabled. */
  }
}
function receipt(key: string): Receipt | undefined {
  try {
    const value = JSON.parse(remembered(key) ?? "null");
    if (value && typeof value.key === "string" && (!value.album || typeof value.album === "string")) return value;
  } catch {
    /* Discard an incomplete receipt. */
  }
  return undefined;
}

// Retain only the operation ID. A different file must never inherit a partially uploaded prefix.
export async function fnosUploadId(user: string, file: File) {
  let fingerprint: string | undefined;
  if (globalThis.crypto?.subtle && file.size <= 64 * 1024 * 1024) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    fingerprint = Array.from(digest, (x) => x.toString(16).padStart(2, "0")).join("");
  }
  if (!fingerprint) return { id: newResourceId(), done: () => undefined };
  const key = `fnos:upload:${user}:${fingerprint}:${encodeURIComponent(file.name)}`;
  const id = remembered(key) ?? newResourceId();
  remember(key, id);
  return { id, done: () => remember(key) };
}

export function useFnOSGateway(directory: string, offset: number, selectedScope?: PhotoScope) {
  const user = useCurrentUser();
  const client = useQueryClient();
  const key = ["fnos", user?.name, "gateway"];
  const common = { gcTime: 0, retry: false };
  const capabilities = useQuery({
    ...common,
    queryKey: [...key, "capabilities"],
    queryFn: async ({ signal }): Promise<{ bound: boolean; writable: boolean; albums?: string }> =>
      (await request("capabilities", { signal })).json(),
  });
  const configured = capabilities.data?.albums === "configured";
  const scope = selectedScope ?? (configured ? "mine" : "directories");
  const enabled = !!capabilities.data?.bound;
  const receiptKey = `fnos:receipt:${user?.name}`;
  const [last, setLast] = useState(() => receipt(receiptKey));
  const track = (job?: Receipt) => {
    setLast(job);
    remember(receiptKey, job ? JSON.stringify(job) : undefined);
  };
  const bind = useMutation({
    networkMode: "always",
    mutationFn: async (code: string) => {
      await request(
        code ? "bindings" : "bindings/current",
        code ? { method: "POST", body: JSON.stringify({ code }) } : { method: "DELETE" },
      );
    },
    onSuccess: async () => {
      track();
      client.removeQueries({ queryKey: key, type: "inactive" });
      await client.invalidateQueries({ queryKey: key });
    },
  });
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
  const status = useQuery({
    ...common,
    enabled: enabled && configured && !!last,
    queryKey: [...key, "catalog", last],
    queryFn: async ({ signal }): Promise<Status> => {
      if (!last) throw Error("No upload");
      const params = new URLSearchParams({ key: last.key });
      if (last.album) params.set("album", last.album);
      return (await request("catalog?" + params, { method: "POST", signal })).json();
    },
    refetchInterval: ({ state }) =>
      state.status === "success" && state.dataUpdateCount < 40 && (state.data?.catalog === "pending" || state.data?.album === "pending")
        ? 15000
        : false,
  });
  return { capabilities, bind, folders, photos, scope, configured, status, track, subject: user?.name ?? "" };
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
